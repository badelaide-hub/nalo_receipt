"""GET /verify/{receipt_no} (Lawrence's part of the contract).

Loads the receipt from Isaac's database, rebuilds exactly the six signed fields
and checks the signature. Replies with valid (true or false) and the six fields,
the amount shown as "200.00". An unknown receipt is 404. The QR code opens
/check/{receipt_no} (main.py), whose page asks this address.
"""

from fastapi import APIRouter, HTTPException

import database
from signing import FIELDS, verify_receipt

router = APIRouter()


@router.get("/verify/{receipt_no}")
def verify(receipt_no: str):
    saved = database.get_receipt(receipt_no)
    if saved is None:
        raise HTTPException(404, "Receipt not found")
    data = {key: saved[key] for key in FIELDS}
    valid = verify_receipt(data, saved["signature"])
    pesewas = data["amount"]
    return {"valid": valid, **data, "amount": f"{pesewas // 100}.{pesewas % 100:02d}"}
