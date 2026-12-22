"""STAND-IN for Lawrence's signing.py. Follows the contract.

The key pair is made fresh each time the app starts and is never written to
disk, so receipts from an earlier run will not verify. Lawrence's real version
keeps one key pair in a file that stays out of Git.
"""

import base64
import json

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

import _store

_private_key = Ed25519PrivateKey.generate()
_public_key = _private_key.public_key()


def next_receipt_no() -> str:
    with _store.lock:
        return f"NALO-{len(_store.receipts) + 1:04d}"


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
