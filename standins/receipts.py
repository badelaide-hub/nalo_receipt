"""STAND-IN for Isaac's receipts.py. Follows the contract.

Order when creating: check input -> set date -> get number -> sign -> save -> reply
"""

import re
from datetime import date
from decimal import Decimal

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

import _store
from pdf import make_pdf
from signing import next_receipt_no, sign_receipt

router = APIRouter()

FIELDS = ("receipt_no", "name", "amount", "category", "reason", "date")

# Guesses for the stand-in. Isaac's real limits win; the form uses the same.
MAX_NAME = 100
MAX_REASON = 200
MAX_PESEWAS = 99_999_999_999  # GHS 999,999,999.99


class ReceiptIn(BaseModel):
    name: str
    amount: str
    category: str
    reason: str


# Plain digits, an optional point and at most two decimals. Decimal() alone
# would also accept "1e3", "NaN" and "Infinity", so check the shape first.
AMOUNT = re.compile(r"[0-9]+(\.[0-9]{1,2})?")
TOO_MANY_DECIMALS = re.compile(r"[0-9]*\.[0-9]{3,}")


def to_pesewas(text: str) -> int:
    text = text.strip()
    if TOO_MANY_DECIMALS.fullmatch(text):
        raise HTTPException(400, "Amount can have at most two decimal places")
    if not AMOUNT.fullmatch(text):
        raise HTTPException(400, "Amount must be a number, like 200.00")
    pesewas = int(Decimal(text) * 100)
    if pesewas <= 0:
        raise HTTPException(400, "Amount must be more than zero")
    if pesewas > MAX_PESEWAS:
        raise HTTPException(400, "Amount is too large")
    return pesewas


@router.post("/receipts")
def create_receipt(body: ReceiptIn):
    # 1. Check input
    name, category, reason = body.name.strip(), body.category.strip(), body.reason.strip()
    if not name:
        raise HTTPException(400, "Enter the name of the person who paid")
    if len(name) > MAX_NAME:
        raise HTTPException(400, f"Name can be at most {MAX_NAME} characters")
    if not category:
        raise HTTPException(400, "Choose a category")
    if not reason:
        raise HTTPException(400, "Enter what the payment is for")
    if len(reason) > MAX_REASON:
        raise HTTPException(400, f"Reason can be at most {MAX_REASON} characters")
    pesewas = to_pesewas(body.amount)

    # 2. Set date (ISO text, the same in the database, the signature and the PDF)
    data = {"name": name, "amount": pesewas, "category": category,
            "reason": reason, "date": date.today().isoformat()}

    with _store.lock:  # number and save happen together, so no duplicates
        data["receipt_no"] = next_receipt_no()        # 3. Get number
        signature = sign_receipt(data)                # 4. Sign
        _store.receipts[data["receipt_no"]] = {**data, "signature": signature}  # 5. Save

    # 6. Reply
    return {"receipt_no": data["receipt_no"],
            "pdf_url": f"/receipts/{data['receipt_no']}/pdf"}


@router.get("/receipts/{receipt_no}/pdf")
def download_pdf(receipt_no: str):
    saved = _store.receipts.get(receipt_no)
    if saved is None:
        raise HTTPException(404, "Receipt not found")
    pdf = make_pdf({key: saved[key] for key in FIELDS})
    return Response(pdf, media_type="application/pdf",
                    headers={"Content-Disposition": f'inline; filename="{receipt_no}.pdf"'})
