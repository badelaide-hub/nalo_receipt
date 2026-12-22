"""Signing and receipt numbers (Lawrence's part of the contract).

    next_receipt_no()           # "NALO-0001"
    sign_receipt(data)          # signature as text
    verify_receipt(data, sig)   # True or False

What is signed: exactly the six receipt fields, as json.dumps(data, sort_keys=True),
with the amount in pesewas (20000 for GHS 200.00) and the date as YYYY-MM-DD, the
way Isaac's receipts.py saves them. Signing and checking build that text the same
way, so one changed character, one pesewa, makes the check fail.

The key (Ed25519). Where it comes from, first match wins:
1. NALO_SIGNING_KEY, a setting on the server: the key as one line of base64
   (make one with: python signing.py --new-key), or the PEM text.
2. A key file: NALO_SIGNING_KEY_FILE, or signing.key in the project folder.
   Git ignores *.key, so the file never reaches GitHub.
3. Neither: a new key is made and saved as signing.key, with a warning. Fine on a
   laptop. On a server, set NALO_SIGNING_KEY instead: a server that makes a new
   key on each restart would turn every earlier receipt Invalid.
"""

import base64
import binascii
import json
import logging
import os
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


def _load_key() -> Ed25519PrivateKey:
    setting = os.environ.get("NALO_SIGNING_KEY")
    if setting:
        return _key_from_text(setting)
    # Receipts made with the stand-in stay Valid: its key becomes the real key file
    if not KEY_FILE.exists() and OLD_STANDIN_KEY.exists() and "NALO_SIGNING_KEY_FILE" not in os.environ:
        OLD_STANDIN_KEY.rename(KEY_FILE)
    if KEY_FILE.exists():
        return _key_from_text(KEY_FILE.read_text())
    key = Ed25519PrivateKey.generate()
    KEY_FILE.write_text(_raw_base64(key) + "\n")
    os.chmod(KEY_FILE, 0o600)   # only this user can read it
    log.warning("Made a new signing key in %s. On a server, set NALO_SIGNING_KEY instead, "
                "or receipts turn Invalid when the server restarts.", KEY_FILE)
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


if __name__ == "__main__":
    # python signing.py --new-key : a fresh key for the server's NALO_SIGNING_KEY setting
    if sys.argv[1:] == ["--new-key"]:
        print(_raw_base64(Ed25519PrivateKey.generate()))
    else:
        print("Usage: python signing.py --new-key")
