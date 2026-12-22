"""Make sample receipt PDFs to check the template by eye.

    venv/bin/python tools/render_samples.py OUTPUT_FOLDER

Uses the same make_pdf the app uses (Adelaide's pdf.py, or the stand-in until
hers exists), so what you see is what the app produces.
"""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "standins")]

from pdf import make_pdf  # noqa: E402

SAMPLES = {
    "ama": {"receipt_no": "NALO-0001", "name": "Ama Mensah", "amount": 20000,
            "category": "Training", "reason": "Bulk SMS onboarding session",
            "date": "2026-12-22"},
    "long": {"receipt_no": "NALO-0042",
             "name": "Nana Akosua Serwaa Boatemaa-Asantewaa Ofori-Atta Kwarteng Mensah-Bonsu Adjei",
             "amount": 99_999_999_999, "category": "Payments",
             "reason": ("Annual enterprise bundle covering Bulk SMS, USSD shortcode rental, "
                        "voice campaigns and staff training for the Kumasi, Takoradi and "
                        "Tamale branches, January to December 2027, as agreed"),
             "date": "2026-12-22"},
    "reseller": {"receipt_no": "NALO-0015", "name": "Kofi Boateng", "amount": 150000,
                 "category": "Reseller", "reason": "Reseller starter bundle",
                 "date": "2026-12-22"},
    "other": {"receipt_no": "NALO-0007", "name": "Kwame Asare", "amount": 5,
              "category": "Something new", "reason": "Test", "date": "2026-12-22"},
}


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    for key, data in SAMPLES.items():
        path = out / f"receipt-{key}.pdf"
        path.write_bytes(make_pdf(data))
        print("wrote", path)


if __name__ == "__main__":
    main()
