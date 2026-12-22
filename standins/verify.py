"""STAND-IN for Lawrence's verify.py. Follows the contract."""

from fastapi import APIRouter, HTTPException

import _store
from signing import verify_receipt

router = APIRouter()

FIELDS = ("receipt_no", "name", "amount", "category", "reason", "date")


@router.get("/verify/{receipt_no}")
def verify(receipt_no: str):
    saved = _store.receipts.get(receipt_no)
    if saved is None:
        raise HTTPException(404, "Receipt not found")
    data = {key: saved[key] for key in FIELDS}
    valid = verify_receipt(data, saved["signature"])
    pesewas = data["amount"]
    return {"valid": valid, **data, "amount": f"{pesewas // 100}.{pesewas % 100:02d}"}
