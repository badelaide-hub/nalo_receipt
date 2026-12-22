# NALO Receipts

Make a signed PDF receipt in a few seconds, and let anyone check it is genuine by scanning its QR code.

Someone at NALO enters who paid, how much, the category and the reason. The app numbers the receipt, signs it with a digital signature, saves it and gives back a PDF. The PDF carries a QR code. Scanning it opens a page that checks the signature again and says **Valid**, **Invalid** or **Receipt not found**. If any saved detail is changed afterwards, even by one pesewa, the check fails.

<!-- Screenshots taken down for now. To show them again:
1. Add the three files in docs/screenshots/ back to the repo.
2. Remove the comment markers around this table.
3. Add docs/screenshots/ back as the last folder in "Project layout".

| Create a receipt | The PDF | Scan to verify |
|---|---|---|
| ![The form page after signing: Receipt NALO-0003 is ready, with Download PDF and the signed live receipt](docs/screenshots/form-desktop.jpg) | ![The A4 PDF receipt for Ama Mensah, GHS 200.00, Training, with the seal and QR code](docs/screenshots/receipt-pdf.png) | ![The verify page on a phone showing Valid with the receipt details](docs/screenshots/verify-phone.jpg) |
-->

---

## Contents

- [How a receipt moves through the app](#how-a-receipt-moves-through-the-app)
- [Run it on your computer](#run-it-on-your-computer)
- [Scan the QR code with a phone](#scan-the-qr-code-with-a-phone)
- [Project layout and who owns what](#project-layout-and-who-owns-what)
- [The contract](#the-contract)
- [What is real and what is still a stand-in](#what-is-real-and-what-is-still-a-stand-in)
- [Testing](#testing)
- [Putting it online](#putting-it-online)
- [Working on this repo](#working-on-this-repo)
- [Troubleshooting](#troubleshooting)
- [Credits and licences](#credits-and-licences)

---

## How a receipt moves through the app

Example: **Ama Mensah** pays **GHS 200.00** for **Training**.

| Step | What happens | Where |
|---|---|---|
| **Fill** | The form page shows a live receipt that fills in as she types. The amount accepts `200`, `1,200.50` or a pasted `GHS 200`, and is sent as `"200.00"`. | `templates/form.html`, `static/js/form.js` |
| **Check** | The server refuses empty names, zero or negative amounts, letters and more than two decimals, then converts `"200.00"` to **20000 pesewas** (a whole number, so there are no rounding errors). | `receipts.py` |
| **Sign** | The receipt gets the next number (`NALO-0001`). The six receipt fields are signed with an **Ed25519** private key. | `signing.py` |
| **Save** | The fields and the signature are saved. | `database.py` |
| **Print** | The receipt template is filled in and **WeasyPrint** turns it into a one-page A4 PDF with a QR code pointing at `/check/NALO-0001`. | `pdf.py`, `templates/receipt.html` |
| **Scan** | The QR opens the verify page, which asks `/verify/NALO-0001`. The server reloads the saved fields, checks the signature with the public key, and the page shows the result. | `verify.py`, `templates/verify.html` |

On the form page, the receipt's seal only closes after the server has confirmed the signature. An orange dot travels once around the receipt while it is being signed (under 1.2 seconds), and the download button appears as soon as the receipt exists. With *reduce motion* turned on in the phone or computer settings, the finished seal appears straight away.

The receipt shows the amount in a pale panel, written in words underneath ("Two hundred Ghana cedis"), with a worn **PAID** date stamp beside it. On the form page the stamp is pressed on only when the signature is confirmed, at the same moment the seal closes.

---

## Run it on your computer

### 1. What you need

- **Python 3.11 or newer** (FastAPI and uvicorn need 3.11).
- **Git.**
- **The libraries WeasyPrint uses to draw PDFs** (Pango). Python's `pip` cannot install these, so add them once with your system's installer:

  | System | Command |
  |---|---|
  | Ubuntu / Debian | `sudo apt install libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz-subset0` |
  | macOS (Homebrew) | `brew install pango` |
  | Windows | Follow the Windows section of [WeasyPrint's install guide](https://doc.courtbouillon.org/weasyprint/stable/first_steps.html) |

### 2. Get the code and install

```bash
git clone https://github.com/badelaide-hub/nalo_receipt.git
cd nalo_receipt
python3 -m venv venv
source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -r requirements.txt
```

### 3. Start it

```bash
uvicorn main:app --reload
```

Open **http://localhost:8000**. `--reload` restarts the server when you save a file.

When the app starts, it prints which parts are still stand-ins (see [below](#what-is-real-and-what-is-still-a-stand-in)), so nobody forgets.

---

## Scan the QR code with a phone

A phone cannot open `localhost`, because on a phone that means the phone itself. Run the app so other devices on the same Wi-Fi can reach it, and tell it the laptop's address so the QR code points there:

1. Find the laptop's Wi-Fi address: `ip addr` (Linux), `ipconfig getifaddr en0` (macOS) or `ipconfig` (Windows). It looks like `192.168.1.50`.
2. Start the app with that address:

   ```bash
   BASE_URL=http://192.168.1.50:8000 uvicorn main:app --host 0.0.0.0 --port 8000
   ```

   On Windows PowerShell: `$env:BASE_URL="http://192.168.1.50:8000"; uvicorn main:app --host 0.0.0.0 --port 8000`

3. Put the phone on the **same Wi-Fi**, make a new receipt, open its PDF and scan the QR code.

`BASE_URL` is read by `main.py` (for the QR on the form page) and by `pdf.py` (for the QR on the PDF), so both always point to the same place. Receipts made before you changed `BASE_URL` keep the old address in their QR code.

---

## Project layout and who owns what

```
nalo_receipt/
├── main.py                  Joins every part into one app; the /check and /qr routes      Karlson
├── receipts.py              POST /receipts, GET /receipts/{no}/pdf, input checks          Isaac
├── database.py              SQLite: save and load receipts                                Isaac
├── signing.py               Receipt numbers, Ed25519 sign and verify                      Lawrence
├── verify.py                GET /verify/{no}                                              Lawrence
├── pdf.py                   make_pdf(): fills the template, adds the QR, makes the PDF    Adelaide
├── test_server.py           Small mock server for testing the PDF and verify page         Adelaide
├── templates/
│   ├── form.html            The form page with the live receipt                           Karlson
│   ├── receipt.html         The A4 receipt template used for the PDF                      Karlson
│   ├── verify.html          The page the QR code opens                                    Adelaide
│   ├── partials/seal.svg    The seal, made by tools/make_seal.py
│   └── partials/stamp.svg   The PAID date stamp, made by tools/make_stamp.py
├── static/
│   ├── css/base.css         Colours, fonts, spacing, buttons: shared by every page and the PDF
│   ├── css/form.css, receipt.css, seal.css
│   ├── js/form.js           Form checks, live receipt, sending, every state
│   ├── js/seal.js           The signing animation (window.NaloSeal), used by the form and verify page
│   ├── fonts/               Geist, stored locally so the app and PDF work offline
│   └── img/                 NALO logo and the seal
├── standins/                Temporary copies of parts not pushed yet (see below)
└── tools/
    ├── make_seal.py         Draws the seal's curved text as shapes, so it looks the same everywhere
    ├── make_stamp.py        Draws the worn PAID date stamp the same way (fixed seed, so every receipt matches)
    └── render_samples.py    Makes sample PDFs (normal, very long text, unknown category)
```

`signing.py` and `verify.py` are not in the repo yet. Until they are, the app uses the stand-ins in `standins/`. The app creates `receipts.db` (the database) and `standin-signing.key` the first time it runs; Git ignores both.

The team: **Karlson** (overall design, form page, receipt template, joining the parts), **Isaac** (database, input checks, create and download), **Lawrence** (signing, receipt numbers, verify), **Adelaide** (PDF, QR code, verify page, final test, README).

---

## The contract

This is what lets four people build separately and still fit together. If it changes, update this section in the same commit.

### Addresses

| Address | Returns |
|---|---|
| `GET /` | The form page |
| `POST /receipts` | Takes JSON `name`, `amount`, `category`, `reason`. Returns `{"receipt_no": "NALO-0001", "pdf_url": "/receipts/NALO-0001/pdf"}` |
| `GET /receipts/{receipt_no}/pdf` | The PDF |
| `GET /verify/{receipt_no}` | JSON: `valid` (true or false) plus the six receipt fields |
| `GET /check/{receipt_no}` | The verify page, opened by the QR code |
| `GET /qr/{receipt_no}.svg` | The QR code as an image, for the form's live receipt (extra, not in the original contract) |

Example of creating a receipt from the command line:

```bash
curl -X POST http://localhost:8000/receipts \
  -H "Content-Type: application/json" \
  -d '{"name": "Ama Mensah", "amount": "200.00", "category": "Training", "reason": "Bulk SMS onboarding session"}'
```

### Receipt fields

`receipt_no`, `name`, `amount`, `category`, `reason`, `date`

- **Amount:** the form sends text (`"200.00"`). It is converted to **pesewas as a whole number** (`20000`), and that is what gets saved and signed. People, pages and API replies always see `200.00`.
- **Date:** `YYYY-MM-DD` text, for example `2026-12-22`, saved, signed and printed the same way.
- **Category:** the form offers Bulk SMS, Bulk Email, USSD, Airtime, Voice SMS, Payments, Reseller and Other. **Other** opens a box to type the category (for example `Training`); the typed text is what gets sent, saved and signed. The server accepts any category text up to 50 characters.
- **Limits** (the form and the server must agree): name up to 100 characters, reason up to 200, largest amount GHS 999,999,999.99.

### Functions

```python
next_receipt_no()           # "NALO-0001"
sign_receipt(data)          # signature as text
verify_receipt(data, sig)   # True or False
make_pdf(data)              # PDF as bytes; takes pesewas, shows 200.00
```

- **Order when creating:** check input → set date → get number → sign → save → reply.
- **Signed data:** exactly the six receipt fields, as `json.dumps(data, sort_keys=True)`. Signing and verifying must use identical data, or real receipts will show as Invalid.
- **Routers:** `receipts.py` and `verify.py` each expose a `router` that `main.py` includes.
- **Errors:** an unknown receipt is `404`. Bad input is `400` or `422` with a `detail` message. FastAPI's own `detail` can be a list, and the form handles both.

---

## What is real and what is still a stand-in

| Part | Status |
|---|---|
| Form page, live receipt, signing animation | Real |
| Receipt template and seal | Real |
| `pdf.py` (PDF and QR code) | Real |
| Verify page | Real |
| `receipts.py`, `database.py` (input checks, saving, download) | Real |
| `signing.py`, `verify.py` | **Stand-in**, waiting for Lawrence |

Stand-ins live in `standins/` and follow the contract, so the app works from start to finish today. Python looks in the project folder first, so **a real file replaces its stand-in just by being added**. No other change is needed.

What the signing stand-in does, so nobody mistakes it for the finished part:
- Numbers are one more than the highest receipt number saved in the database.
- The signing key is kept in `standin-signing.key` in the project folder, readable only by your user and ignored by Git, so receipts stay **Valid** after a restart. Delete that file and every receipt made before shows as **Invalid**. Lawrence's `signing.py` decides how the real key is kept.

---

## Testing

**The full journey, by hand:**
1. Make a receipt on the form page.
2. Download the PDF and check it is one page and matches the preview.
3. Scan the QR with a phone (see above). The page should say **Valid**.
4. Change that receipt's amount directly in the database, then scan again. It must say **Invalid**:

   ```bash
   python -c "import sqlite3; c = sqlite3.connect('receipts.db'); c.execute(\"UPDATE receipts SET amount_pesewas = 200000 WHERE receipt_no = 'NALO-0001'\"); c.commit()"
   ```

   Set it back to `20000` and it says **Valid** again.

**Sample PDFs** (a normal receipt, a very long name and reason with the largest amount, and an unknown category):

```bash
python tools/render_samples.py /tmp/nalo-samples
```

**Test-only packages** (`httpx` for FastAPI's test client, `zxing-cpp` to read QR codes from images) are in a separate file, so the app itself stays small:

```bash
pip install -r requirements-dev.txt
```

**Adelaide's mock server**, for working on the PDF and verify page with fixed data:

```bash
uvicorn test_server:app --port 8001
```

Then open http://localhost:8001/receipt.pdf and http://localhost:8001/check/NALO-0001.

---

## Putting it online

Most hosting services can publish whatever is on the **`main`** branch automatically, so keep `main` working: pull, run the app and make one receipt before every push.

This app needs four things from a host:

1. **A normal Python web server that keeps running**, started with:

   ```bash
   uvicorn main:app --host 0.0.0.0 --port $PORT
   ```
2. **WeasyPrint's system libraries** (Pango), to make PDFs.
3. **A disk that keeps its files**, because the SQLite database is a file. If the disk is wiped, every receipt is lost and every QR code says *Receipt not found*.
4. **Two settings kept outside Git:**
   - `BASE_URL`: the public address, such as `https://receipts.example.com`, so QR codes point to the live site.
   - The **private signing key**. If the key changes, every old receipt shows as Invalid. If it leaks, anyone can make receipts that pass the check.

**Vercel is not a good fit as it stands.** Vercel runs Python as short-lived functions:
- Only a temporary folder can be written, and it is wiped, so the SQLite file would not survive.
- WeasyPrint's system libraries are not included by default.

A host that runs a long-lived server with a lasting disk fits better: for example Render, Railway or Fly.io (each with a persistent disk or volume), or a small virtual server. The alternative is to keep the host and move the data to a hosted database. That is a change to `database.py`, so decide it with Isaac first.

---

## Working on this repo

The team pushes straight to `main`, so `main` is what everyone pulls and what a host would publish. Keep it working:

- **Pull before you start, and again before you push:** `git pull origin main`. If Git reports a conflict, sort it out on your computer, never by uploading over someone's file on GitHub.
- **Run the app and make one receipt before you push.** If it fails on your computer, it fails for everyone.
- **Change only your own files.** If someone else's file needs fixing, tell them, or fix it in a commit of its own that says what changed and why.
- **Never force-push** to `main`. It deletes other people's work.
- **Never commit** the signing key, `.db` files, `.env` or `venv/`. `.gitignore` already blocks `*.pem`, `*.key`, `*.db`, `*.sqlite`, `*.sqlite3`, `.env` and `venv/`. If a key is ever pushed, deleting the file is not enough: tell the team, because a new key is needed.
- **Added a package?** Put it in `requirements.txt` with its version, or in `requirements-dev.txt` if only tests use it.
- **Changing the contract?** Agree it with the team, then update [The contract](#the-contract) above in the same commit.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `OSError: cannot load library 'libpango…'` or a similar WeasyPrint error | Install WeasyPrint's system libraries (step 1 of *Run it on your computer*) |
| The QR opens `localhost` on the phone and fails | Start the app with `BASE_URL` set to the laptop's Wi-Fi address and `--host 0.0.0.0`, then make a **new** receipt |
| The phone cannot reach the laptop at all | Check both are on the same Wi-Fi, and that the laptop's firewall allows port 8000 |
| Every old receipt says *Invalid* | The signing key changed (for example `standin-signing.key` was deleted). Receipts can only be checked with the key that signed them |
| Every receipt says *Receipt not found* | The app is reading a different or new `receipts.db`. Start it from the project folder, and don't delete that file |
| A real receipt says *Invalid* | Signing and verifying are not using identical data. Compare the six fields, the amount in pesewas and the date format on both sides |
| `Address already in use` | Another server is on port 8000. Stop it, or use `--port 8001` |

---

## Credits and licences

- **Font:** [Geist](https://github.com/vercel/geist-font) by Vercel, under the SIL Open Font License 1.1 (`static/fonts/OFL.txt`).
- **NALO logo:** belongs to NALO Solutions Limited. Use it only for NALO's own products.
- **Packages:** FastAPI, uvicorn, Jinja2, WeasyPrint, qrcode and cryptography (see `requirements.txt`).
