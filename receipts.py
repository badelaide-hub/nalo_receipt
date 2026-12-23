import re
import sqlite3
import threading
import unicodedata
from datetime import date
from decimal import Decimal, InvalidOperation

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel

import database
from history import remember_maker                       # Karlson
from pdf import kept_pdf                                  # Adelaide
from signing import next_receipt_no, receipt_code, sign_receipt   # Lawrence (contract: signing.py)

router = APIRouter()

# Same limits as the form page, so both sides agree.
MAX_LENGTH = {"name": 100, "category": 50, "reason": 200}
MAX_PESEWAS = 99_999_999_999                             # GHS 999,999,999.99
# Plain digits only. Decimal() alone also accepts "1e3" (= 1000), "NaN" and "Infinity".
AMOUNT_PATTERN = re.compile(r"-?[0-9]+(\.[0-9]+)?")
# One receipt at a time from number to save, so two clicks can't get the same number.
_lock = threading.Lock()


class ReceiptIn(BaseModel):
    name: str
    amount: Decimal | str | int | float
    category: str
    reason: str


def tidy(text: str) -> str:
    """Line breaks and double spaces become one space; invisible characters go.

    Some invisible characters make the text after them read backwards, so a receipt
    could look different from what was signed.
    """
    seen = (c for c in text if c.isspace() or unicodedata.category(c) not in ("Cc", "Cf", "Cs", "Co"))
    return " ".join("".join(seen).split())


def validate(body: ReceiptIn) -> tuple[dict, int]:
    """Check input; return cleaned text fields and amount in pesewas."""
    errors = []
    clean = {}
    for field in ("name", "category", "reason"):
        value = tidy(getattr(body, field) or "")
        if not value:
            errors.append(f"{field} cannot be empty")
        elif len(value) > MAX_LENGTH[field]:
            errors.append(f"{field} can be at most {MAX_LENGTH[field]} characters")
        clean[field] = value

    pesewas = None
    try:
        text = str(body.amount).strip()
        if not AMOUNT_PATTERN.fullmatch(text):
            raise InvalidOperation
        amount = Decimal(text)
        if not amount.is_finite():
            raise InvalidOperation
        if amount <= 0:
            errors.append("amount must be greater than zero")
        elif amount.as_tuple().exponent < -2 and amount != amount.quantize(Decimal("0.01")):
            errors.append("amount can have at most two decimal places")
        elif amount * 100 > MAX_PESEWAS:
            errors.append("amount can be at most 999,999,999.99")
        else:
            pesewas = int(amount * 100)
    except InvalidOperation:
        errors.append("amount must be a valid number")

    if errors:
        raise HTTPException(status_code=422, detail="; ".join(errors))
    return clean, pesewas


@router.post("/receipts", status_code=201)
def create_receipt(body: ReceiptIn, request: Request):
    clean, pesewas = validate(body)                      # check input
    data = {**clean, "amount": pesewas,                  # contract name: amount, in pesewas
            "date": date.today().isoformat()}            # set the date
    with _lock:
        data["receipt_no"] = next_receipt_no()           # get number
        data["signature"] = sign_receipt(data)           # sign exactly the six fields
        try:
            database.save_receipt(data)                  # save
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=500, detail="Receipt number clash, please retry")
    no = data["receipt_no"]
    remember_maker(no, request.state.email)              # who was signed in; kept beside the receipt
    return {"receipt_no": no, "pdf_url": f"/receipts/{no}/pdf",   # reply (the contract)
            "code": receipt_code(no)}                             # for the links customers get


@router.get("/receipts/{receipt_no}/pdf")
def download_pdf(receipt_no: str):
    receipt = database.get_receipt(receipt_no)
    if receipt is None:
        raise HTTPException(status_code=404, detail="Receipt not found")
    return Response(
        kept_pdf(receipt),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{receipt_no}.pdf"'},
    )
