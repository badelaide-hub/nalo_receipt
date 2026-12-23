# NALO Receipts

Make a signed PDF receipt in a few seconds, and let anyone check it is genuine by scanning its QR code.

Someone at NALO enters who paid, how much, the category and the reason. The app numbers the receipt, signs it with a digital signature, saves it and gives back a PDF. The PDF carries a QR code. Scanning it opens a page that checks the signature again and says **Valid**, **Invalid** or **Receipt not found**. If any saved detail is changed afterwards, even by one pesewa, the check fails.

Every receipt can be **shared** straight from the app: on phones and Macs, Share opens the device's own share drawer (WhatsApp, Mail, AirDrop and so on) with the PDF attached. **History** finds any earlier receipt by name, number, amount or reason, ten to a page, to download or share it again. On a phone the app can be added to the Home Screen and opens like an app.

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
- [Share and History](#share-and-history)
- [Install it like an app](#install-it-like-an-app)
- [Staff sign-in, and who can open what](#staff-sign-in-and-who-can-open-what)
- [Run it on your computer](#run-it-on-your-computer)
- [Scan the QR code with a phone](#scan-the-qr-code-with-a-phone)
- [Project layout and who owns what](#project-layout-and-who-owns-what)
- [The contract](#the-contract)
- [Who built what](#who-built-what)
- [The signing key](#the-signing-key)
- [Testing](#testing)
- [Put it online](#put-it-online)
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
| **Print** | The receipt template is filled in and **WeasyPrint** turns it into a one-page A4 PDF with a QR code pointing at `/check/NALO-0001?code=…`. The code is secret and different for every receipt. | `pdf.py`, `templates/receipt.html` |
| **Scan** | The QR opens the verify page, which asks `/verify/NALO-0001`. The server reloads the saved fields, checks the signature with the public key, and the page shows the result. | `verify.py`, `templates/verify.html` |

On the form page, the receipt's seal only closes after the server has confirmed the signature. An orange dot travels once around the receipt while it is being signed (under 1.2 seconds), and the download button appears as soon as the receipt exists. With *reduce motion* turned on in the phone or computer settings, the finished seal appears straight away.

The receipt shows the amount in a pale panel, written in words underneath ("Two hundred Ghana cedis"), with a worn **PAID** date stamp beside it. On the form page the stamp is pressed on only when the signature is confirmed, at the same moment the seal closes.

On a phone the form gets the whole screen. The live receipt waits as a small pill at the bottom that appears once a name or amount is typed, shows who paid and how much, steps aside while the keyboard is up, and opens the full receipt when tapped.

---

## Share and History

**Share** (`static/js/share.js`). After a receipt is made, and on any receipt in History, there are two buttons: **Download PDF** and **Share**.

- Where the browser can send files (Safari on iPhone, iPad and Mac; Chrome on Android, Windows and macOS), Share opens the device's own share drawer with the PDF file attached and a short message: who paid, how much, and the link to check it is genuine. The device decides which apps appear. On phones Share is the main button; on computers Download is.
- Where it cannot (Firefox on computers, Chrome on Linux), Share opens a row of three: **WhatsApp** and **Email** with a link to the PDF, and **Copy link**.
- Browsers only allow the share drawer on secure pages: `https`, or `localhost` on the same computer. Opened on a phone through `http://192.168.x.x:8000`, Share shows the row of three. To try the real drawer before the app is online, see *Try Share on a phone* below.

**History** (`/history`, `history.py`, `static/js/history.js`). Newest first, ten to a page, grouped by day with each day's count and total. One search box finds a name, a reason, a category, a receipt number (`12`, `NALO-12` or `NALO-0012`) or an amount (`200`, `1,200.50`, `GHS 200`). Each search and page has its own address, so Back works and a link can be shared. On a computer the chosen receipt shows beside the list; on a phone it opens as a sheet from the bottom that closes with a swipe down, the Back button or Escape. **Open the customer check page** shows what a customer sees when they scan, in the same window; staff get a **Back** button there, customers don't. Every receipt opened is checked against its signature again, so a receipt changed in the database shows as changed there too.

History shows customers' names and amounts, so on a server only signed-in staff can open it. Each receipt also shows which staff member made it.

---

## Install it like an app

NALO Receipts installs on phones and computers and opens from its own icon, without the browser around it (`static/js/app.js`, `templates/partials/app_extras.html`).

| Device | How |
|---|---|
| Android; Windows, Mac or Linux with Chrome or Edge | Press **Install** (phones: the card at the bottom; computers: **Install app** at the top), then confirm. On Android, Google Play adds it in the background, and on slow internet it can arrive late: look in the list of apps before trying again, or it may be added twice. If a second window asks, choose **Add to home screen** |
| Samsung's own browser (Samsung Internet) | Press **Open Chrome** and install from there. Installs from Samsung's browser are [widely reported to fail](https://github.com/SamsungInternet/support/issues/123) |
| iPhone and iPad | Press **See how** (iPad: **Install app**). Apple has no install prompt, so a short guide shows the steps: **Share**, **Add to Home Screen**, **Add** |
| Mac with Safari (macOS Sonoma or later) | Press **Install app**. The guide shows **File**, then **Add to Dock** |

When the installed app opens, a short intro plays: the NALO disc unfolds into a receipt, which is signed, sealed and opens into the app. A tap skips it, and it plays once per opening. The website plays a shorter version (1.4 seconds) once a day. Neither plays with "reduce motion" on, or on the check page customers open. To see them, add `?intro` or `?intro=short` to the address (`templates/partials/intro.html`, `static/css/intro.css`).

"Not now" hides the phone card for 14 days. Installing with the prompt needs `https`, or `localhost` on the same computer.

**It needs the internet, and says so.** A receipt is only real once the server has signed it, so the app never pretends to work without a connection:

- `static/js/sw.js` (served at `/sw.js`) keeps only the app's own files on the device: styles, scripts, fonts and logo. Pages, History, PDFs and checks always come live from the server.
- No internet when **Generate** is pressed: the button says "Waiting for internet…" and the receipt is made once the connection returns. Cancel, or changing any detail, stops the wait.
- No internet when opening a page: "Waiting for the internet" shows, and that page opens by itself once connected.

---

## Staff sign-in, and who can open what

Staff sign in with the Google account behind their `@nalosolutions.com` email (`auth.py`). There is no password of ours to remember, share or leak, and an account Nalo closes can no longer sign in. Google is asked again every 7 days.

| Who | Can open |
|---|---|
| **Signed-in staff** | Everything: make receipts, History, any PDF |
| **A customer with the receipt's link** (from the QR code or Share) | That one receipt: its check page and its PDF |
| **Anyone else** | The sign-in page, and nothing about any receipt |

- **The secret code.** Receipt numbers count up, so without it a stranger could try `NALO-0001`, `NALO-0002` and so on, and read every customer's details. Each link carries 12 characters that only our signing key can produce (`receipt_code()` in `signing.py`). They are worked out from the number alone, so a receipt changed in the database still opens and shows **Invalid**.
- **Locked by default.** Every request passes `guard()` in `auth.py`. An address added later is for staff only until someone adds it to `PUBLIC_PATHS`.
- **Signing out is real.** It cancels the sign-in on the server, so a copied cookie stops working too.
- **Other websites can't use a signed-in browser** to make receipts, and browsers are told to run only our own scripts.
- **Floods:** PDFs are made two at a time and the last 32 are remembered; repeated failed sign-ins from one address have to wait 10 minutes.
- **On your laptop, sign-in is off**, because there are no Google settings. Nothing changes for development. With an `https` `BASE_URL`, or in the Docker image, the app refuses to start without them.

After changing anything about access or security, run `python test_access.py`.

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

When the app starts, it logs "All parts are real. No stand-ins in use."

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

### Try Share on a phone

Phones only open their share drawer on `https` pages. To try it before the app is online, run a second copy of the server with a home-made certificate for the laptop's address (made once with Python's `cryptography` package, which the app already uses):

```bash
BASE_URL=https://192.168.1.50:8443 uvicorn main:app --host 0.0.0.0 --port 8443 --ssl-keyfile key.pem --ssl-certfile cert.pem
```

Keep `key.pem` and `cert.pem` outside the repo (Git ignores `*.pem` anyway). The phone warns that the certificate isn't trusted, because nobody vouched for it; accept it once for testing. A real host gives a proper certificate, and the warning goes away.

---

## Project layout and who owns what

```
nalo_receipt/
├── main.py                  Joins every part into one app; /check, /qr and /history       Karlson
├── auth.py                  Staff sign-in with Google, and who may open what              Karlson
├── history.py               Search and pages for History; GET /receipts (JSON list)       Karlson
├── receipts.py              POST /receipts, GET /receipts/{no}/pdf, input checks          Isaac
├── database.py              SQLite: save and load receipts                                Isaac
├── signing.py               Receipt numbers, Ed25519 sign and verify                      Lawrence
├── verify.py                GET /verify/{no}                                              Lawrence
├── pdf.py                   make_pdf(): fills the template, adds the QR, makes the PDF    Adelaide
├── test_access.py           Tries every address as a stranger, a customer and staff       Karlson
├── test_server.py           Small mock server for testing the PDF and verify page         Adelaide
├── templates/
│   ├── form.html            The form page with the live receipt                           Karlson
│   ├── history.html         The History page                                              Karlson
│   ├── receipt.html         The A4 receipt template used for the PDF                      Karlson
│   ├── verify.html          The page the QR code opens                                    Adelaide
│   ├── reconnect.html       "Waiting for the internet"                                    Karlson
│   ├── sign_in.html         Staff sign-in                                                 Karlson
│   ├── partials/seal.svg    The seal, made by tools/make_seal.py
│   ├── partials/stamp.svg   The PAID date stamp, made by tools/make_stamp.py
│   ├── partials/history_list.html   One page of History results (also sent alone when searching)
│   ├── partials/topbar.html, app_head.html, icons.html, share_options.html, app_extras.html, …
│   └── partials/words.html  Amount in words, shared by the PDF and History
├── static/
│   ├── css/base.css         Colours, fonts, spacing, buttons: shared by every page and the PDF
│   ├── css/app.css          The shell every app page shares: colour field, top bar, tabs, Share row
│   ├── css/form.css, history.css, receipt.css, seal.css
│   ├── js/form.js           Form checks, live receipt, sending, every state
│   ├── js/history.js        Search as you type, pages, the chosen receipt, the phone sheet
│   ├── js/share.js          Share: the device's share drawer, or WhatsApp / Email / Copy link
│   ├── js/app.js            Installing the app, and the "no internet" notes
│   ├── js/session.js        Back to sign-in when a staff sign-in runs out
│   ├── js/sw.js             Service worker: keeps the app's own files on the device, nothing else
│   ├── js/seal.js           The signing animation (window.NaloSeal), used by the form and verify page
│   ├── manifest.webmanifest The installed app's name, icon, colours and shortcuts
│   ├── fonts/               Geist, stored locally, so nothing comes from outside servers
│   └── img/                 NALO logo, the seal and the app icons
├── Dockerfile, compose.yaml, .env.example     The app packed for a server: see Put it online
├── deploy/Caddyfile.example The web server's part: https
└── tools/
    ├── backup.py            Copies the receipts and the signing key, checked, every day
    ├── start_fresh.py       Clears the test receipts, so the next one is NALO-0001
    ├── make_seal.py         Draws the seal's curved text as shapes, so it looks the same everywhere
    ├── make_stamp.py        Draws the worn PAID date stamp the same way (fixed seed, so every receipt matches)
    └── render_samples.py    Makes sample PDFs (normal, very long text, unknown category)
```

The app creates `receipts.db` (the database) and, on a laptop, `signing.key` (the signing key) the first time it runs; Git ignores both. See [The signing key](#the-signing-key) for servers.

The team: **Karlson** (overall design, form page, receipt template, joining the parts), **Isaac** (database, input checks, create and download), **Lawrence** (signing, receipt numbers, verify), **Adelaide** (PDF, QR code, verify page, final test, README).

---

## The contract

This is what lets four people build separately and still fit together. If it changes, update this section in the same commit.

### Addresses

| Address | Returns |
|---|---|
| `GET /` | The form page |
| `POST /receipts` | Takes JSON `name`, `amount`, `category`, `reason`. Returns `{"receipt_no": "NALO-0001", "pdf_url": "/receipts/NALO-0001/pdf", "code": "…"}`. Staff only |
| `GET /receipts/{receipt_no}/pdf?code=` | The PDF. For staff, or with the receipt's secret code |
| `GET /verify/{receipt_no}?code=` | JSON: `valid` (true or false) plus the six receipt fields. For staff, or with the code |
| `GET /check/{receipt_no}?code=` | The verify page, opened by the QR code. It passes the code on to `/verify` |
| `GET /qr/{receipt_no}.svg` | The QR code as an image, for the form's live receipt (extra, not in the original contract) |
| `GET /history?q=&page=&open=` | The History page. `q` searches, `page` picks the page (10 a page), `open` shows one receipt (extra) |
| `GET /receipts?q=&page=` | JSON list for History: `{"items": [...], "page": 1, "pages": 6, "total": 57, "per_page": 10, "q": "", "days": {...}}`. Each item has the six receipt fields, amount as `"200.00"`, plus `code` and `made_by`. Read only, staff only (extra) |
| `GET /sw.js` | The service worker for the installed app (extra) |
| `GET /reconnect` | "Waiting for the internet", shown by the service worker in place of a page (extra) |
| `GET /sign-in`, `/sign-in/google`, `/sign-in/done`; `POST /sign-out` | Staff sign-in with Google (extra) |
| `GET /healthz` | Tells the server the app is up (extra) |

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
kept_pdf(data)              # make_pdf, remembering the last 32 (receipts.py uses this)
receipt_code(receipt_no)    # the secret code in that receipt's links
check_path(receipt_no)      # "/check/NALO-0001?code=…", for the QR code
```

- **Order when creating:** check input → set date → get number → sign → save → reply.
- **Signed data:** exactly the six receipt fields, as `json.dumps(data, sort_keys=True)`. Signing and verifying must use identical data, or real receipts will show as Invalid.
- **Routers:** `receipts.py` and `verify.py` each expose a `router` that `main.py` includes.
- **Errors:** an unknown receipt, or a wrong code, is `404`. Not signed in is `401` (pages go to the sign-in page instead). A request sent from another website is `403`, too many failed sign-ins is `429`, and too many PDFs waiting is `503`. Bad input is `400` or `422` with a `detail` message. FastAPI's own `detail` can be a list, and the form handles both.

---

## Who built what

| Part | Built by |
|---|---|
| Form page, live receipt, signing animation, History, Share, app shell | Karlson |
| Receipt template and seal | Karlson |
| `pdf.py` (PDF and QR code), verify page | Adelaide |
| `receipts.py`, `database.py` (input checks, saving, download) | Isaac |
| `signing.py`, `verify.py` (numbers, signing, checking) | Lawrence's part, written by Karlson on 22 Dec |

Every part is real; there are no stand-ins left.

## The signing key

Receipts are signed with an Ed25519 private key. `signing.py` looks for it in this order:

1. **`NALO_SIGNING_KEY`**, an environment setting: the key as 44 characters of base64. Make one with:
   ```bash
   python signing.py --new-key
   ```
2. **A key file**: `NALO_SIGNING_KEY_FILE`, or `signing.key` in the project folder (Git ignores `*.key`).
3. **Neither**: the app makes that key file and logs a warning.

On a server the key file lives in the kept `data` folder and is backed up every day with the receipts. If it goes missing while receipts exist, the app stops and says so, instead of making a new key. If the key is lost or changed, every receipt signed before shows **Invalid**, and its links stop working, because a receipt can only be checked with the key that signed it. Never put the key in Git or in a chat.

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

**Who can open what** (takes a few seconds, uses its own database, key and stand-in for Google):

```bash
python test_access.py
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

## Put it online

The app runs on any Linux server with Docker. It needs a long-running server with a disk that keeps its files, because the receipts are a file. **Vercel does not fit:** it wipes its disk, so receipts would be lost, and it lacks the PDF libraries.

You need: the server, a web address pointing at it, and a Nalo Google account.

### 1. Choose the address, for good

It is printed inside every QR code. If it stops working, so does scanning every receipt made with it. Add a DNS record (type `A`) for it with the server's IP address.

### 2. Create the Google sign-in

At [console.cloud.google.com](https://console.cloud.google.com), signed in with a `@nalosolutions.com` account:

1. Create a project, such as *NALO Receipts*.
2. Open **Google Auth Platform** and press **Get started**. Name the app, and under **Audience** choose **Internal**, so Google itself only lets Nalo accounts through. If Internal isn't offered, the project isn't inside Nalo's Google organisation: ask whoever manages Nalo's Google accounts.
3. Open **Clients**, then **Create client**, type **Web application**. Under **Authorized redirect URIs** add your address followed by `/sign-in/done`, for example `https://receipts.example.com/sign-in/done`. It must match exactly. Google says a change here can take from five minutes to a few hours to work.
4. Copy the client ID and the client secret straight away: Google shows the full secret only once. Treat it like a password.

### 3. Start the app

On the server:

```bash
git clone https://github.com/badelaide-hub/nalo_receipt.git
cd nalo_receipt
cp .env.example .env && chmod 600 .env
mkdir -m 700 data
nano .env
docker compose up -d --build
```

In `.env`, set the address, the two Google values, and who owns the folder (`id -u` and `id -g`). `docker compose ps` should then say *healthy*. The app is not on the internet yet: only the server itself can reach it, on port 8020.

### 4. Put https in front

`deploy/Caddyfile.example` is the few lines [Caddy](https://caddyserver.com) needs. It gets and renews the certificate by itself. If Caddy runs in Docker, let its container join the `nalo-receipts` network.

### 5. Backups

A second small container copies the receipts and the signing key to `data/backups/` every day, checks the copy, and keeps 30 days. **Those copies are on the same server**, so also bring them somewhere else, for example to a laptop:

```bash
scp -r user@server:nalo_receipt/data/backups ./nalo-backups
```

To restore: `docker compose stop`, copy `receipts.db` and `signing.key` from one day's folder into `data/`, then `docker compose up -d`.

### Clearing the test receipts, and the official start

Both show what will go, ask you to type `START FRESH`, and keep a checked copy in `data/cleared/` before anything is deleted. Staff accounts are not touched: they live with Google. The next receipt is `NALO-0001` again. Run them in the app's folder on the server.

**While still testing:**

```bash
docker exec -it nalo-receipts python tools/start_fresh.py
```

**Once, on the day it goes into official use.** This also retires the signing key. A QR code's secret is made from the receipt number and the key, so with the old key the QR on a sample `NALO-0001` would open the first real customer's receipt. First put the final address and a new Google client secret in `.env`. Then, one at a time:

```bash
docker compose stop app
```

```bash
docker compose run --rm --no-deps app python tools/start_fresh.py --new-key
```

```bash
docker compose up -d
```

Samples then show **Receipt not found**, and staff sign in once more. **Never do this after real receipts exist:** customers' QR codes would stop working. If it was a mistake, restore the copy like any backup.

On a laptop: `python tools/start_fresh.py`.

### Updating, and closing access

- **New version:** `git pull && docker compose up -d --build`. Receipts and sign-ins are kept.
- **Only some staff:** list them in `NALO_STAFF_EMAILS` in `.env`. Taking a name out locks that person out at once.
- **Sign everyone out:** make a new client secret in Google, put it in `.env`. Then `docker compose up -d` applies any change to `.env`.
- **One copy only:** don't run several copies or `--workers`. Receipt numbers are handed out one at a time inside one process.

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
| Every old receipt says *Invalid* | The signing key changed (for example `signing.key` was deleted, or `NALO_SIGNING_KEY` was set to a new key). Receipts can only be checked with the key that signed them |
| Every receipt says *Receipt not found* | The app is reading a different or new `receipts.db`. Start it from the project folder, and don't delete that file |
| A real receipt says *Invalid* | Signing and verifying are not using identical data. Compare the six fields, the amount in pesewas and the date format on both sides |
| `Address already in use` | Another server is on port 8000. Stop it, or use `--port 8001` |
| Share shows WhatsApp, Email and Copy link instead of the phone's share drawer | The page is on plain `http`. Use the `https` address (see *Try Share on a phone*) or the live site |
| Installed on Android, but the icon isn't there | Look in the full list of apps, not only the Home Screen, and give it time: on slow internet it arrives late, and each new try can add another icon. If it never comes: Google Play does the installing, so open it, check a Google account is signed in, let its updates finish and free some space, then install again. To get an icon straight away: Chrome's menu, **Add to Home screen**, **Create shortcut** (opens in Chrome instead of its own window) |
| No Install button on an Android phone | The page is on plain `http`, the app is already installed, or "Not now" was pressed in the last 14 days |
| A change doesn't show on a phone | Pages ask for `form.js?v=...` with the time the file last changed, so a reload gets the new copy. If it still looks old, close the tab and open it again |

---

## Credits and licences

- **Font:** [Geist](https://github.com/vercel/geist-font) by Vercel, under the SIL Open Font License 1.1 (`static/fonts/OFL.txt`).
- **NALO logo:** belongs to NALO Solutions Limited. Use it only for NALO's own products.
- **Packages:** FastAPI, uvicorn, Jinja2, WeasyPrint, qrcode and cryptography (see `requirements.txt`).
