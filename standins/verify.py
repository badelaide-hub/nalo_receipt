"""STAND-IN for Lawrence's verify.py. Follows the contract.

Loads the receipt from Isaac's database, rebuilds exactly the six signed fields
and checks the signature.
"""

from fastapi import APIRouter, HTTPException

import database
from signing import verify_receipt

router = APIRouter()

FIELDS = ("receipt_no", "name", "amount", "category", "reason", "date")


@router.get("/verify/{receipt_no}")
def verify(receipt_no: str):
    saved = database.get_receipt(receipt_no)
    if saved is None:
        raise HTTPException(404, "Receipt not found")
    data = {key: saved[key] for key in FIELDS}
    valid = verify_receipt(data, saved["signature"])
    pesewas = data["amount"]
    return {"valid": valid, **data, "amount": f"{pesewas // 100}.{pesewas % 100:02d}"}
