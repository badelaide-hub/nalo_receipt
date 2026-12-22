# Stand-ins

Small copies of teammates' parts that follow the contract, so the app works
from start to finish before every real part has arrived.

| Stand-in | Replaced by | Owner |
|---|---|---|
| `signing.py`, `verify.py` | `signing.py`, `verify.py` in the project folder | Lawrence |

Python looks in the project folder before this one, so a real file replaces its
stand-in just by existing. When the app starts it logs which stand-ins are still
in use. Once none are, delete this folder.

Isaac's `receipts.py` and `database.py`, and Adelaide's `pdf.py` and
`templates/verify.html`, are real now, so their stand-ins are gone.

The signing stand-in reads and saves receipts through Isaac's `database.py`, and
keeps its key in `standin-signing.key` in the project folder (Git ignores it).
Nothing here is meant to ship.
