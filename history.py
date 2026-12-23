"""Receipt history: find old receipts, newest first, a page at a time.

Karlson's part. Two ways in, one query:
    GET /receipts?q=ama&page=2   JSON, for scripts or a phone app later
    GET /history?q=ama&page=2    the History page (main.py renders it)

Reads Isaac's database through his own database.get_conn(), so his file doesn't
change. Amounts come out as "200.00", as the contract says.

Also keeps who made each receipt (their Nalo email), in a small table of its own:
Isaac's table and the six signed fields stay exactly as they were.
"""

import logging
import re
import sqlite3
from contextlib import closing
from datetime import date, timedelta

from fastapi import APIRouter
from markupsafe import Markup, escape

import database
from signing import receipt_code

router = APIRouter()
log = logging.getLogger("uvicorn.error")

PER_PAGE = 10
MAX_QUERY = 100

# "200", "1,200.50", "GHS 200" or "₵200" typed into the search box
AMOUNT = re.compile(r"(?:GHS|GH₵|₵)?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?", re.IGNORECASE)
# "12", "0012", "NALO-12" or "nalo 0012": a receipt number
NUMBER = re.compile(r"(?:NALO[-\s]?)?(\d{1,9})", re.IGNORECASE)


# The category tiles on the form: name -> (colour key in base.css, icon in partials/icons.html).
# A typed "Other" category such as "Training" uses Other's grey and dots.
CATEGORIES = {
    "Bulk SMS": ("bulk-sms", "sms"), "Bulk Email": ("bulk-email", "email"), "USSD": ("ussd", "ussd"),
    "Airtime": ("airtime", "airtime"), "Voice SMS": ("voice-sms", "voice"),
    "Payments": ("payments", "payments"), "Reseller": ("reseller", "reseller"),
}


def init_makers() -> None:
    with closing(database.get_conn()) as conn, conn:
        conn.execute("CREATE TABLE IF NOT EXISTS made_by (receipt_no TEXT PRIMARY KEY, email TEXT NOT NULL)")


def remember_maker(receipt_no: str, email: str) -> None:
    """Called by receipts.py once a receipt is saved. "" when sign-in is off (a laptop).

    The receipt already exists and is signed, so a problem here is logged and never
    turns into "your receipt was not created".
    """
    if not email:
        return
    try:
        with closing(database.get_conn()) as conn, conn:
            conn.execute("INSERT OR REPLACE INTO made_by VALUES (?, ?)", (receipt_no, email))
    except sqlite3.Error:
        log.exception("Could not save who made %s (%s)", receipt_no, email)


def maker(receipt_no: str) -> str:
    with closing(database.get_conn()) as conn:
        row = conn.execute("SELECT email FROM made_by WHERE receipt_no = ?", (receipt_no,)).fetchone()
    return row["email"] if row else ""


def category_look(category: str) -> tuple[str, str]:
    return CATEGORIES.get(category, ("other", "other"))


def money(pesewas: int) -> str:
    return f"{pesewas // 100:,}.{pesewas % 100:02d}"


def clean_query(q: str | None) -> str:
    return " ".join((q or "").split())[:MAX_QUERY]


def search(q: str) -> tuple[str, list, str]:
    """What was typed, as SQL: (WHERE clause, its values, exact receipt number or "").

    One box finds a name, a reason, a category, a receipt number or an amount.
    Values always go in as ? parameters, never into the SQL text itself.
    """
    if not q:
        return "", [], ""
    # In LIKE, % and _ are wildcards: escape them so "100%" means the text "100%"
    like = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    clauses = [f"{column} LIKE ? ESCAPE '\\'" for column in ("name", "reason", "category", "receipt_no")]
    values = [like] * 4
    exact = ""
    number = NUMBER.fullmatch(q)
    if number:
        exact = f"NALO-{int(number.group(1)):04d}"
        clauses.append("receipt_no = ?")
        values.append(exact)
    amount = AMOUNT.fullmatch(q)
    if amount:
        cedis = int(amount.group(1).replace(",", ""))
        pesewas = int((amount.group(2) or "0").ljust(2, "0"))
        clauses.append("amount_pesewas = ?")
        values.append(cedis * 100 + pesewas)
    # Brackets matter: day totals add "AND date IN (...)", and AND binds tighter than OR
    return "WHERE (" + " OR ".join(clauses) + ")", values, exact


def list_receipts(q: str = "", page: int = 1, per_page: int = PER_PAGE) -> dict:
    """One page of receipts, newest first. An exact receipt number comes first."""
    q = clean_query(q)
    where, values, exact = search(q)
    with closing(database.get_conn()) as conn:
        total = conn.execute(f"SELECT COUNT(*) FROM receipts {where}", values).fetchone()[0]
        pages = max(1, -(-total // per_page))
        page = min(max(1, page), pages)
        rows = conn.execute(
            f"""SELECT receipt_no, name, amount_pesewas, category, reason, date, email
                FROM receipts LEFT JOIN made_by USING (receipt_no) {where}
                ORDER BY receipt_no = ? DESC, id DESC
                LIMIT ? OFFSET ?""",
            [*values, exact, per_page, (page - 1) * per_page],
        ).fetchall()
        # Each day's count and total, over every receipt that matches, not just this page
        days = sorted({row["date"] for row in rows})
        totals = {}
        if days:
            marks = ",".join("?" * len(days))
            day_filter = f"{where} AND" if where else "WHERE"
            for row in conn.execute(
                f"""SELECT date, COUNT(*) AS count, SUM(amount_pesewas) AS pesewas
                    FROM receipts {day_filter} date IN ({marks}) GROUP BY date""",
                [*values, *days],
            ):
                totals[row["date"]] = {"count": row["count"], "amount": money(row["pesewas"])}
    items = [
        {"receipt_no": row["receipt_no"], "name": row["name"], "amount": money(row["amount_pesewas"]),
         "category": row["category"], "reason": row["reason"], "date": row["date"],
         "code": receipt_code(row["receipt_no"]),   # for the links Share gives customers
         "made_by": row["email"] or ""}
        for row in rows
    ]
    return {"items": items, "page": page, "pages": pages, "total": total,
            "per_page": per_page, "q": q, "days": totals}


def as_item(row: dict) -> dict:
    """A receipt from database.get_receipt() in the same shape as list_receipts() items."""
    return {"receipt_no": row["receipt_no"], "name": row["name"], "amount": money(row["amount"]),
            "category": row["category"], "reason": row["reason"], "date": row["date"],
            "code": receipt_code(row["receipt_no"]), "made_by": maker(row["receipt_no"])}


def mark(text: str, q: str) -> Markup:
    """Wrap what was searched for in <mark>, safely.

    The text is split on the matches first and each piece escaped on its own,
    so a name like "<b>Ama</b>" shows as typed and can never become HTML.
    """
    text, q = str(text or ""), clean_query(q)
    if not q:
        return escape(text)
    found = re.compile(re.escape(q), re.IGNORECASE)
    out, last = [], 0
    for match in found.finditer(text):
        out += [escape(text[last:match.start()]), Markup("<mark>"), escape(match.group()), Markup("</mark>")]
        last = match.end()
    out.append(escape(text[last:]))
    return Markup("").join(out)


def day_label(iso: str, today: date | None = None) -> str:
    """"Today", "Yesterday", "21 Dec", or "21 Dec 2025" for another year."""
    today = today or date.today()
    try:
        day = date.fromisoformat(iso)
    except ValueError:
        return iso
    if day == today:
        return "Today"
    if day == today - timedelta(days=1):
        return "Yesterday"
    return f"{day.day} {day.strftime('%b')}" + ("" if day.year == today.year else f" {day.year}")


def group_by_day(items: list[dict]) -> list[dict]:
    """Receipts in days, keeping the newest-first order."""
    groups: list[dict] = []
    for item in items:
        if not groups or groups[-1]["date"] != item["date"]:
            groups.append({"date": item["date"], "label": day_label(item["date"]), "items": []})
        groups[-1]["items"].append(item)
    return groups


def page_numbers(page: int, pages: int) -> list[int | None]:
    """Page links to show: 1 … 4 5 6 … 10 (None is a gap)."""
    wanted = {1, pages, page - 1, page, page + 1}
    shown: list[int | None] = []
    for number in sorted(n for n in wanted if 1 <= n <= pages):
        if shown and number - shown[-1] > 1:
            shown.append(None)
        shown.append(number)
    return shown


@router.get("/receipts")
def receipts_json(q: str = "", page: str = "1"):
    """JSON: {items: [...], page, pages, total, per_page, q, days}."""
    return list_receipts(q, parse_page(page))


def parse_page(value: str | None) -> int:
    """A bad page number ("abc", "-3") means page 1, not an error page."""
    try:
        return max(1, int(value or 1))
    except ValueError:
        return 1
