import sqlite3
from datetime import date
from decimal import Decimal, InvalidOperation

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

import database
from pdf import make_pdf                                  # Adelaide
from security import generate_receipt_no, sign_receipt    # Lawrence

router = APIRouter()


class ReceiptIn(BaseModel):
    name: str
    amount: Decimal | str | int | float
    category: str
    reason: str


def validate(body: ReceiptIn) -> tuple[dict, int]:
    """Check input; return cleaned text fields and amount in pesewas."""
    errors = []
    clean = {}
    for field in ("name", "category", "reason"):
        value = (getattr(body, field) or "").strip()
        if not value:
            errors.append(f"{field} cannot be empty")
        clean[field] = value

    pesewas = None
    try:
        amount = Decimal(str(body.amount).strip())
        if not amount.is_finite():
            raise InvalidOperation
        if amount <= 0:
            errors.append("amount must be greater than zero")
        elif amount.as_tuple().exponent < -2 and amount != amount.quantize(Decimal("0.01")):
            errors.append("amount can have at most two decimal places")
        else:
            pesewas = int(amount * 100)
    except InvalidOperation:
        errors.append("amount must be a valid number")

    if errors:
        raise HTTPException(status_code=422, detail="; ".join(errors))
    return clean, pesewas


@router.post("/receipts", status_code=201)
def create_receipt(body: ReceiptIn):
    clean, pesewas = validate(body)                      # check input
    data = {**clean, "amount_pesewas": pesewas,
            "date": date.today().isoformat()}            # set the date
    data["receipt_no"] = generate_receipt_no()           # get number
    data["signature"] = sign_receipt(data)               # sign
    try:
        database.save_receipt(data)                      # save
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=500, detail="Receipt number clash, please retry")
    return data                                          # reply


@router.get("/receipts/{receipt_no}/pdf")
def download_pdf(receipt_no: str):
    receipt = database.get_receipt(receipt_no)
    if receipt is None:
        raise HTTPException(status_code=404, detail="Receipt not found")
    return Response(
        make_pdf(receipt),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{receipt_no}.pdf"'},
    )
