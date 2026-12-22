"""STAND-IN for Adelaide's pdf.py. Follows the contract.

make_pdf(data) takes the six fields with the amount in pesewas and returns the
PDF as bytes. It fills Karlson's templates/receipt.html.
"""

import base64
import io
import os
from pathlib import Path

import qrcode
from jinja2 import Environment, FileSystemLoader, select_autoescape
from weasyprint import HTML

BASE_DIR = Path(__file__).resolve().parent.parent
BASE_URL = os.environ.get("BASE_URL", "http://localhost:8000").rstrip("/")

# autoescape: a name like <b>Ama</b> is printed as text, never run as HTML.
_env = Environment(loader=FileSystemLoader(BASE_DIR / "templates"),
                   autoescape=select_autoescape(["html"]))


def money(pesewas: int) -> str:
    """20000 -> "200.00", 120050 -> "1,200.50". Whole numbers only, no float."""
    return f"{pesewas // 100:,}.{pesewas % 100:02d}"


def qr_data_uri(text: str) -> str:
    qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M,
                       box_size=10, border=4)
    qr.add_data(text)
    buffer = io.BytesIO()
    qr.make_image(fill_color="black", back_color="white").save(buffer, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode()


def make_pdf(data: dict) -> bytes:
    fields = {
        **data,
        "amount": money(data["amount"]),  # pesewas in, "200.00" out
        "qr_code": qr_data_uri(f"{BASE_URL}/check/{data['receipt_no']}"),
    }
    html = _env.get_template("receipt.html").render(**fields)
    # base_url lets the template find static/css and static/fonts on disk.
    return HTML(string=html, base_url=str(BASE_DIR) + "/").write_pdf()
