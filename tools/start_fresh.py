"""Clear every receipt, so the next one is NALO-0001. Karlson's part.

    python tools/start_fresh.py             for testing: clears the receipts
    python tools/start_fresh.py --new-key   for the official start: also retires the signing key

It shows what will go and asks first. A copy of the receipts and the key is kept in
cleared/<date and time>/ next to the database, checked before anything is deleted, so a
mistake can be undone. Staff accounts are not touched: they live with Google, not here.

Why the official start needs a new key: a QR code's secret is made from the receipt number
and the key. With the same key, the QR on an old sample NALO-0001 would open the first real
customer's receipt. With a new key, old samples say "Receipt not found". Staff sign in once
more. The app makes the new key itself when it next starts, so stop it first (README).
"""
import os
import sqlite3
import sys
from contextlib import closing
from datetime import datetime

from backup import DB, KEY, copy_to


def main() -> None:
    new_key = sys.argv[1:] == ["--new-key"]
    if sys.argv[1:] and not new_key:
        sys.exit("Usage: python tools/start_fresh.py [--new-key]")
    if new_key and os.environ.get("NALO_SIGNING_KEY"):
        sys.exit("The key is in the NALO_SIGNING_KEY setting. Change it there, then run this without --new-key.")

    # mode=rw: a wrong path is an error, never a new, empty database
    with closing(sqlite3.connect(f"file:{DB}?mode=rw", uri=True, isolation_level=None)) as db:
        rows = db.execute("SELECT receipt_no, name, amount_pesewas FROM receipts ORDER BY id DESC").fetchall()
        print(f"{DB} has {len(rows)} receipts." + (" The newest:" if rows else ""))
        for number, name, pesewas in rows[:5]:
            print(f"  {number}  {name}  GHS {pesewas / 100:,.2f}")
        print("They will all be cleared" + (", and the signing key retired." if new_key else "."), "A copy is kept.")
        if input("Type START FRESH to go on: ").strip().upper() != "START FRESH":
            sys.exit("Nothing was changed.")

        # Nobody can save a receipt between the copy and the clearing
        db.execute("BEGIN IMMEDIATE")
        kept = DB.parent / "cleared" / f"{datetime.now():%Y-%m-%d-%H%M%S}"
        count = copy_to(kept)
        db.execute("DELETE FROM receipts")
        if db.execute("SELECT 1 FROM sqlite_master WHERE name = 'made_by'").fetchone():
            db.execute("DELETE FROM made_by")        # which staff member made each one (history.py)
        db.execute("DELETE FROM sqlite_sequence WHERE name = 'receipts'")
        db.execute("COMMIT")
        print(f"Cleared {count} receipts. The next one is NALO-0001. The copy is in {kept}")
        if new_key:
            KEY.unlink()                             # the copy above has it
            print("The old signing key is retired. The app makes a new one when it starts.")
        db.execute("VACUUM")                         # so the old details don't linger inside the file


if __name__ == "__main__":
    try:
        main()
    except (OSError, sqlite3.Error, RuntimeError) as problem:
        sys.exit(f"STOPPED: {problem}\nIf it does not say \"Cleared\" above, nothing was changed.")
