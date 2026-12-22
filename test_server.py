import os
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

from pdf import format_amount, make_pdf

app = FastAPI()
app.mount("/static", StaticFiles(directory="static"), name="static")  # css, fonts, seal.js
templates = Jinja2Templates(directory="templates")

# Same six fields as the contract: amount in pesewas, date as YYYY-MM-DD.
MOCK_RECEIPTS = {
    "NALO-0001": {
        "receipt_no": "NALO-0001",
        "name": "Baah Adelaide",
        "amount": 1000000,  # GHS 10,000.00
        "category": "Other",
        "reason": "Test receipt",
        "date": "2026-12-22",
        "valid": True,
    }
}


@app.get("/receipt.pdf")
def receipt_pdf(request: Request, receipt_no: str = "NALO-0001"):
    base_url = os.getenv("PUBLIC_BASE_URL") or str(request.base_url).rstrip("/")
    record = MOCK_RECEIPTS.get(receipt_no, {"receipt_no": receipt_no, "amount": 0})
    pdf_bytes = make_pdf(
        {
            **record,
            "items": [{"name": "Starter Plan", "qty": 1, "amount": 120.0}],
        },
        base_url=base_url,
    )
    return Response(content=pdf_bytes, media_type="application/pdf")


@app.get("/verify/{receipt_no}")
def verify_receipt(receipt_no: str):
    # Same reply shape as the contract's GET /verify/{receipt_no}.
    record = MOCK_RECEIPTS.get(receipt_no)
    if not record:
        raise HTTPException(status_code=404, detail="Receipt not found")
    return {**record, "amount": format_amount(record["amount"])}


@app.get("/check/{receipt_no}", response_class=HTMLResponse)
def check_receipt(request: Request, receipt_no: str):
    # The page asks /verify/{receipt_no} itself, like it does in main.py.
    return templates.TemplateResponse(
        request=request,
        name="verify.html",
        context={"receipt_no": receipt_no},
    )