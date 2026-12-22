"""PLACEHOLDER for Lawrence. Replace with real implementations (same names)."""
import uuid


def generate_receipt_no() -> str:
    return "NALO-" + uuid.uuid4().hex[:8].upper()


def sign_receipt(data: dict) -> str:
    return "fake-signature"
