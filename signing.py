"""Signing and receipt numbers (Lawrence's part of the contract).

    next_receipt_no()           # "NALO-0001"
    sign_receipt(data)          # signature as text
    verify_receipt(data, sig)   # True or False
    receipt_code(receipt_no)    # the secret code in a receipt's link
    check_path(receipt_no)      # "/check/NALO-0001?code=..." for the QR code

What is signed: exactly the six receipt fields, as json.dumps(data, sort_keys=True),
with the amount in pesewas (20000 for GHS 200.00) and the date as YYYY-MM-DD, the
way Isaac's receipts.py saves them. Signing and checking build that text the same
way, so one changed character, one pesewa, makes the check fail.

The key (Ed25519). Where it comes from, first match wins:
1. NALO_SIGNING_KEY, a setting on the server: the key as one line of base64
   (make one with: python signing.py --new-key), or the PEM text.
2. A key file: NALO_SIGNING_KEY_FILE, or signing.key in the project folder.
   Git ignores *.key, so the file never reaches GitHub.
3. Neither: a new key is made and saved in that file, with a warning. The file must
   be kept: losing it turns every earlier receipt Invalid. If a server's key file
   goes missing while receipts exist, the app stops instead of making a new one.
"""

import base64
import binascii
import hashlib
import hmac
import json
import logging
import os
import sqlite3
import sys
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

import database

log = logging.getLogger("uvicorn.error")

FIELDS = ("receipt_no", "name", "amount", "category", "reason", "date")

PROJECT_DIR = Path(__file__).resolve().parent
KEY_FILE = Path(os.environ.get("NALO_SIGNING_KEY_FILE") or PROJECT_DIR / "signing.key")
OLD_STANDIN_KEY = PROJECT_DIR / "standin-signing.key"   # the key the stand-in used before 23 Dec


def _key_from_text(text: str) -> Ed25519PrivateKey:
    text = text.strip()
    if "BEGIN" in text:
        # PEM pasted into a one-line setting often arrives with "\n" written out
        return serialization.load_pem_private_key(text.replace("\\n", "\n").encode(), password=None)
    raw = base64.b64decode(text, validate=True)
    if len(raw) != 32:
        raise ValueError("NALO_SIGNING_KEY must be 32 bytes in base64 (python signing.py --new-key)")
    return Ed25519PrivateKey.from_private_bytes(raw)


def _raw_base64(key: Ed25519PrivateKey) -> str:
    raw = key.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw,
                            serialization.NoEncryption())
    return base64.b64encode(raw).decode()


def _has_receipts() -> bool:
    try:
        with database.get_conn() as conn:
            return conn.execute("SELECT 1 FROM receipts LIMIT 1").fetchone() is not None
    except sqlite3.OperationalError:   # no table yet: the app's very first start
        return False


def _load_key() -> Ed25519PrivateKey:
    setting = os.environ.get("NALO_SIGNING_KEY")
    if setting:
        return _key_from_text(setting)
    # Receipts made with the stand-in stay Valid: its key becomes the real key file
    if not KEY_FILE.exists() and OLD_STANDIN_KEY.exists() and "NALO_SIGNING_KEY_FILE" not in os.environ:
        OLD_STANDIN_KEY.rename(KEY_FILE)
    if KEY_FILE.exists():
        return _key_from_text(KEY_FILE.read_text())
    if "NALO_SIGNING_KEY_FILE" in os.environ and _has_receipts():
        # A server whose key went missing. A new key would turn every saved receipt
        # Invalid, so stop and say so instead.
        raise RuntimeError(f"There are saved receipts, but the key that signed them is missing: {KEY_FILE}. "
                           "Put it back from the backup before starting.")
    key = Ed25519PrivateKey.generate()
    KEY_FILE.touch(mode=0o600)   # only this user can read it, from before the key goes in
    KEY_FILE.write_text(_raw_base64(key) + "\n")
    log.warning("Made a new signing key in %s. Keep this file and a backup of it: "
                "without it, every receipt it signed turns Invalid.", KEY_FILE)
    return key


_private_key = _load_key()
_public_key = _private_key.public_key()


def next_receipt_no() -> str:
    """The next number: one more than the highest saved, as NALO-0001.

    One more than the highest, not the count of rows, so a deleted receipt can
    never make a number come round twice. receipts.py holds a lock from here until
    the receipt is saved, and the database refuses a number it already has, so two
    receipts can never share one.
    """
    with database.get_conn() as conn:
        highest = conn.execute(
            "SELECT MAX(CAST(SUBSTR(receipt_no, 6) AS INTEGER)) FROM receipts "
            "WHERE receipt_no GLOB 'NALO-[0-9]*'"
        ).fetchone()[0]
    return f"NALO-{(highest or 0) + 1:04d}"


def _signed_text(data: dict) -> bytes:
    # Only the six fields, keys sorted: the same text every time, whatever else
    # the dict carries (a saved receipt also has its signature in it).
    return json.dumps({key: data[key] for key in FIELDS}, sort_keys=True).encode()


def sign_receipt(data: dict) -> str:
    return base64.b64encode(_private_key.sign(_signed_text(data))).decode()


def verify_receipt(data: dict, sig: str) -> bool:
    try:
        _public_key.verify(base64.b64decode(sig, validate=True), _signed_text(data))
        return True
    except (InvalidSignature, binascii.Error, ValueError, TypeError, KeyError):
        return False


def secret_for(purpose: str) -> bytes:
    """A separate secret for one job, made from the signing key. It never leaves the
    server, and knowing one of them doesn't reveal the key or the others."""
    return hmac.new(base64.b64decode(_raw_base64(_private_key)), b"nalo " + purpose.encode(), "sha256").digest()


# ---------- The secret code in a receipt's link ----------
# Receipt numbers count up, so anyone could try NALO-0001, NALO-0002... and read
# customers' details. The QR code and Share add this code, which nobody can work out
# without our key. It is made from the number alone, never from the saved details, so a
# receipt that was changed still opens and shows Invalid.
_code_key = secret_for("receipt link code")


def receipt_code(receipt_no: str) -> str:
    """12 letters and digits: about a billion billion possibilities."""
    digest = hmac.new(_code_key, receipt_no.encode(), hashlib.sha256).digest()
    return base64.b32encode(digest).decode()[:12].lower()   # a-z and 2-7: no 0/o or 1/l mix-ups


def code_matches(receipt_no: str, code: str) -> bool:
    # compare_digest takes the same time however much is right, so timing gives no hints
    return hmac.compare_digest(receipt_code(receipt_no).encode(), code.strip().lower().encode())


def check_path(receipt_no: str) -> str:
    return f"/check/{receipt_no}?code={receipt_code(receipt_no)}"


if __name__ == "__main__":
    # python signing.py --new-key : a fresh key for the server's NALO_SIGNING_KEY setting
    if sys.argv[1:] == ["--new-key"]:
        print(_raw_base64(Ed25519PrivateKey.generate()))
    else:
        print("Usage: python signing.py --new-key")
