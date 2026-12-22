"""STAND-IN storage: receipts kept in memory until Isaac's database.py exists.

RLock (a re-entrant lock) lets one request hold the lock while getting a number
and saving, so two clicks at the same moment can never get the same number.
"""

import threading

lock = threading.RLock()
receipts: dict[str, dict] = {}  # receipt_no -> the six fields + "signature"
