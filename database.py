import os
import sqlite3
from pathlib import Path

# On a server, NALO_DB_PATH points at the folder that is kept and backed up
DB_PATH = Path(os.environ.get("NALO_DB_PATH") or Path(__file__).parent / "receipts.db")


def get_conn():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with get_conn() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS receipts (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                receipt_no   TEXT NOT NULL UNIQUE,
                name         TEXT NOT NULL,
                amount_pesewas INTEGER NOT NULL,
                category     TEXT NOT NULL,
                reason       TEXT NOT NULL,
                date         TEXT NOT NULL,
                signature    TEXT NOT NULL
            )
            """
        )


def save_receipt(data: dict) -> None:
    """Insert a receipt. Raises sqlite3.IntegrityError if receipt_no exists.

    data uses the contract's names: amount is in pesewas, stored in amount_pesewas.
    """
    with get_conn() as conn:
        conn.execute(
            """INSERT INTO receipts
               (receipt_no, name, amount_pesewas, category, reason, date, signature)
               VALUES (:receipt_no, :name, :amount, :category, :reason, :date, :signature)""",
            data,
        )


def get_receipt(receipt_no: str) -> dict | None:
    with get_conn() as conn:
        row = conn.execute(
            # Back to the contract's names: amount (pesewas), plus the signature.
            """SELECT receipt_no, name, amount_pesewas AS amount, category, reason, date, signature
               FROM receipts WHERE receipt_no = ?""", (receipt_no,)
        ).fetchone()
    return dict(row) if row else None
