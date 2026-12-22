from __future__ import annotations

import base64
from io import BytesIO
from pathlib import Path
from typing import Any

import qrcode
from jinja2 import Environment, FileSystemLoader, select_autoescape
from weasyprint import HTML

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


def make_pdf(data: dict[str, Any], base_url: str = "http://127.0.0.1:8000") -> bytes:
    receipt_no = str(data["receipt_no"])
    verify_url = f"{base_url.rstrip('/')}/check/{receipt_no}"

    context = {
        **data,
        "receipt_no": receipt_no,
        "verify_url": verify_url,
        "qr_data_uri": make_qr_data_uri(verify_url),
    }

    template = _env.get_template("receipt.html")
    html_str = template.render(**context)
    return HTML(string=html_str, base_url=str(TEMPLATES_DIR)).write_pdf()