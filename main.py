"""NALO Receipts: joins everyone's parts into one app.

Run it with:
    uvicorn main:app --reload

For scanning the QR code with a phone, use the laptop's Wi-Fi address:
    BASE_URL=http://192.168.x.x:8000 uvicorn main:app --host 0.0.0.0
"""

import logging
import os
import re
import sys
from contextlib import asynccontextmanager
from pathlib import Path

import qrcode
import qrcode.image.svg
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from jinja2 import ChoiceLoader, FileSystemLoader

BASE_DIR = Path(__file__).resolve().parent
STANDINS_DIR = BASE_DIR / "standins"

# The address printed in QR codes. For phones, use the laptop's Wi-Fi address.
BASE_URL = os.environ.get("BASE_URL", "http://localhost:8000").rstrip("/")

# Stand-ins: while a teammate's file is not in the repo yet, a small copy that
# follows the contract lives in standins/. Python looks in the project folder
# first and in standins/ second, so the moment Isaac adds receipts.py (for
# example), his real file is used and the stand-in is ignored. Nothing here
# needs to change when that happens.
for path in (str(STANDINS_DIR), str(BASE_DIR)):
    if path in sys.path:
        sys.path.remove(path)
    sys.path.insert(0, path)

import database  # noqa: E402  Isaac: the SQLite file receipts.db
import receipts  # noqa: E402  Isaac: POST /receipts, GET /receipts/{no}/pdf
import verify  # noqa: E402  Lawrence: GET /verify/{no}

database.init_db()  # creates the receipts table the first time the app runs

log = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(app: FastAPI):
    in_use = stand_ins_in_use()
    if in_use:
        log.warning("Still using stand-ins for: %s", ", ".join(in_use))
    else:
        log.info("All parts are real. No stand-ins in use.")
    yield


app = FastAPI(title="NALO Receipts", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=BASE_DIR / "static"), name="static")

# Same idea for templates: templates/ first, then standins/templates/.
templates = Jinja2Templates(directory=BASE_DIR / "templates")
templates.env.loader = ChoiceLoader([
    FileSystemLoader(BASE_DIR / "templates"),
    FileSystemLoader(STANDINS_DIR / "templates"),
])

app.include_router(receipts.router)
app.include_router(verify.router)


@app.get("/", response_class=HTMLResponse)
def form_page(request: Request):
    return templates.TemplateResponse(request, "form.html")


@app.get("/check/{receipt_no}", response_class=HTMLResponse)
def check_page(request: Request, receipt_no: str):
    """Opened by the QR code. The page itself asks GET /verify/{receipt_no}."""
    return templates.TemplateResponse(request, "verify.html", {"receipt_no": receipt_no})


@app.get("/qr/{receipt_no}.svg")
def qr_code(receipt_no: str):
    """The QR code for the form's live receipt once it is signed.

    Opens the same address as the QR on the PDF: BASE_URL/check/{receipt_no}.
    Only well-formed receipt numbers get a code.
    """
    if not re.fullmatch(r"NALO-\d{4,}", receipt_no):
        raise HTTPException(404, "Receipt not found")
    image = qrcode.make(f"{BASE_URL}/check/{receipt_no}",
                        image_factory=qrcode.image.svg.SvgPathFillImage, border=4)
    return Response(image.to_string(), media_type="image/svg+xml")


def stand_ins_in_use() -> list[str]:
    """Names of the parts that are still stand-ins, so nobody forgets."""
    names = ["receipts", "verify", "signing", "pdf"]
    in_use = [
        name for name in names
        if name in sys.modules
        and Path(sys.modules[name].__file__).parent == STANDINS_DIR
    ]
    if not (BASE_DIR / "templates" / "verify.html").exists():
        in_use.append("templates/verify.html")
    return in_use
