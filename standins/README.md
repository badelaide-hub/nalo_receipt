# Stand-ins

Small copies of teammates' parts that follow the contract, so the form page and
receipt template can be built and tested before the real parts arrive.

| Stand-in | Replaced by | Owner |
|---|---|---|
| `receipts.py` | `receipts.py` in the project folder | Isaac |
| `signing.py`, `verify.py` | `signing.py`, `verify.py` in the project folder | Lawrence |

Python looks in the project folder before this one, so a real file replaces its
stand-in just by existing. When the app starts it logs which stand-ins are still
in use. Once none are, delete this folder.

Adelaide's `pdf.py` and `templates/verify.html` are real now, so their stand-ins
are gone.

Stand-ins keep receipts in memory only, and the signing key is made fresh each
time the app starts. Nothing here is meant to ship.
