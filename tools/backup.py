"""Back up the receipts and the key that signs them, together. Karlson's part.

    python tools/backup.py               once
    python tools/backup.py --every-day   now, then every 24 hours (compose.yaml runs this)

Makes backups/2026-12-23/ next to the database, with receipts.db and signing.key: one
is no use without the other. SQLite's own backup is used, not a plain copy, so it is
safe while someone is making a receipt. Each copy is opened and checked before it
counts. The newest 30 days are kept.

These copies are on the same server as the original. They save you from a mistake or a
damaged file, not from losing the server: also copy them somewhere else (README).
"""

import os
import re
import shutil
import sqlite3
import sys
import time
from contextlib import closing
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB = Path(os.environ.get("NALO_DB_PATH") or ROOT / "receipts.db")
KEY = Path(os.environ.get("NALO_SIGNING_KEY_FILE") or ROOT / "signing.key")
FOLDER = Path(os.environ.get("NALO_BACKUP_DIR") or DB.parent / "backups")
KEEP = 30


def copy_to(new: Path) -> int:
    """Copy the receipts and the key into this new folder, checked. Says how many receipts."""
    os.umask(0o077)   # only this user can read the copies
    new.mkdir(parents=True)
    # mode=ro: a wrong path is an error, never a new, empty "backup"
    with closing(sqlite3.connect(f"file:{DB}?mode=ro", uri=True)) as live, closing(sqlite3.connect(new / "receipts.db")) as copy:
        live.backup(copy)
        if copy.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise RuntimeError("the copy is damaged")
        count = copy.execute("SELECT COUNT(*) FROM receipts").fetchone()[0]
    if KEY.exists():
        shutil.copy2(KEY, new / "signing.key")
    elif not os.environ.get("NALO_SIGNING_KEY"):
        raise RuntimeError(f"the signing key is missing: {KEY}")
    return count


def back_up() -> str:
    new = FOLDER / f".making-{date.today()}"
    shutil.rmtree(new, ignore_errors=True)
    count = copy_to(new)
    done = FOLDER / str(date.today())
    shutil.rmtree(done, ignore_errors=True)   # an earlier one from today
    new.rename(done)
    days = sorted(p for p in FOLDER.iterdir() if re.fullmatch(r"\d{4}-\d{2}-\d{2}", p.name))
    for old in days[:-KEEP]:
        shutil.rmtree(old)
    return f"{done}: {count} receipts, {min(len(days), KEEP)} days kept"


if __name__ == "__main__":
    every_day = "--every-day" in sys.argv[1:]
    while True:
        try:
            print("Backed up to", back_up(), flush=True)
        except (OSError, sqlite3.Error, RuntimeError) as problem:
            print("BACKUP FAILED:", problem, file=sys.stderr, flush=True)
            if not every_day:
                sys.exit(1)
        if not every_day:
            break
        time.sleep(24 * 3600)
