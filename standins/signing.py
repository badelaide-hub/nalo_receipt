"""STAND-IN for Lawrence's signing.py. Follows the contract.

Numbers come from Isaac's database: the next number after the receipts saved so
far. The key pair is kept in standin-signing.key in the project folder (Git
ignores *.key), so receipts stay Valid after a restart. Lawrence's real version
decides how numbers and the key are really handled; it replaces this file just
by being added to the project folder.
"""

import base64
import json
import os
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

import database

KEY_FILE = Path(__file__).resolve().parent.parent / "standin-signing.key"


def _load_or_make_key() -> Ed25519PrivateKey:
    if KEY_FILE.exists():
        return serialization.load_pem_private_key(KEY_FILE.read_bytes(), password=None)
    key = Ed25519PrivateKey.generate()
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                            serialization.NoEncryption())
    KEY_FILE.write_bytes(pem)
    os.chmod(KEY_FILE, 0o600)  # only this user can read it
    return key


_private_key = _load_or_make_key()
_public_key = _private_key.public_key()


def next_receipt_no() -> str:
    # One more than the highest number saved, not the count of rows, so a
    # deleted receipt can never make a number come round twice.
    # receipts.py holds a lock from here until the receipt is saved.
    with database.get_conn() as conn:
        highest = conn.execute(
            "SELECT MAX(CAST(SUBSTR(receipt_no, 6) AS INTEGER)) FROM receipts "
            "WHERE receipt_no GLOB 'NALO-[0-9]*'"
        ).fetchone()[0]
    return f"NALO-{(highest or 0) + 1:04d}"


def _as_text(data: dict) -> bytes:
    # The contract: exactly the six fields, keys sorted, so the text is the
    # same every time. One different character and a real receipt fails.
    return json.dumps(data, sort_keys=True).encode()


def sign_receipt(data: dict) -> str:
    return base64.b64encode(_private_key.sign(_as_text(data))).decode()


def verify_receipt(data: dict, sig: str) -> bool:
    try:
        _public_key.verify(base64.b64decode(sig), _as_text(data))
        return True
    except (InvalidSignature, ValueError):
        return False
