from __future__ import annotations

import base64
import os
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from typing import Any

import qrcode
from jinja2 import Environment, FileSystemLoader, select_autoescape
from weasyprint import HTML

from signing import check_path

BASE_DIR = Path(__file__).resolve().parent
TEMPLATES_DIR = BASE_DIR / "templates"

_env = Environment(
    loader=FileSystemLoader(str(TEMPLATES_DIR)),
    autoescape=select_autoescape(["html", "xml"]),
)


def make_qr_data_uri(verify_url: str) -> str:
    qr = qrcode.QRCode(box_size=6, border=2)
    qr.add_data(verify_url)
    qr.make(fit=True)
    img = qr.make_image(fill_color="black", back_color="white")

    buf = BytesIO()
    img.save(buf, format="PNG")
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def format_amount(pesewas: int) -> str:
    # The contract saves pesewas (20000); people see cedis with two decimals (200.00).
    return f"{pesewas // 100:,}.{pesewas % 100:02d}"


def make_pdf(data: dict[str, Any], base_url: str | None = None) -> bytes:
    # Same BASE_URL setting as main.py, so the QR works from a phone when it is set.
    base_url = base_url or os.environ.get("BASE_URL", "http://127.0.0.1:8000")
    receipt_no = str(data["receipt_no"])
    # check_path adds the receipt's secret code, so only this paper opens its details.
    verify_url = base_url.rstrip("/") + check_path(receipt_no)

    context = {
        **data,
        "receipt_no": receipt_no,
        "amount": format_amount(data["amount"]),
        "verify_url": verify_url,
        "qr_code": make_qr_data_uri(verify_url),
    }

    template = _env.get_template("receipt.html")
    html_str = template.render(**context)
    # receipt.html links "static/css/..." from the project folder, not from templates/.
    return HTML(string=html_str, base_url=str(BASE_DIR)).write_pdf()


@lru_cache(maxsize=32)
def _make_once(fields: tuple) -> bytes:
    return make_pdf(dict(fields))


def kept_pdf(data: dict[str, Any]) -> bytes:
    """make_pdf(), but the last 32 are remembered, so asking again for the same receipt
    is instant and a flood of downloads costs nothing. Every field and the signature are
    compared, so a receipt that was changed gets a new PDF."""
    return _make_once(tuple(sorted(data.items())))
