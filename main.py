"""NALO Receipts: joins everyone's parts into one app.

Run it with:
    uvicorn main:app --reload

For scanning the QR code with a phone, use the laptop's Wi-Fi address:
    BASE_URL=http://192.168.x.x:8000 uvicorn main:app --host 0.0.0.0
"""

import json
import logging
import os
import re
import sys
from contextlib import asynccontextmanager
from pathlib import Path

import qrcode
import qrcode.image.svg
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from jinja2 import ChoiceLoader, FileSystemLoader

BASE_DIR = Path(__file__).resolve().parent
STANDINS_DIR = BASE_DIR / "standins"

# The address printed in QR codes. For phones, use the laptop's Wi-Fi address.
BASE_URL = os.environ.get("BASE_URL", "http://localhost:8000").rstrip("/")

# Stand-ins: while a teammate's file is not in the repo yet, a small copy that
# follows the contract lives in standins/. Python looks in the project folder
# first and in standins/ second, so the moment Isaac adds receipts.py (for
# example), his real file is used and the stand-in is ignored. Nothing here
# needs to change when that happens.
for path in (str(STANDINS_DIR), str(BASE_DIR)):
    if path in sys.path:
        sys.path.remove(path)
    sys.path.insert(0, path)

import database  # noqa: E402  Isaac: the SQLite file receipts.db
import receipts  # noqa: E402  Isaac: POST /receipts, GET /receipts/{no}/pdf
import verify  # noqa: E402  Lawrence: GET /verify/{no}
import history  # noqa: E402  Karlson: GET /receipts?q=&page=, the History page
import auth  # noqa: E402  Karlson: staff sign-in, and who may open what
from signing import check_path  # noqa: E402  Lawrence: the QR code's link, with its secret code

auth.check_settings(BASE_URL)  # a server without staff sign-in stops here
database.init_db()  # creates the receipts table the first time the app runs
history.init_makers()  # and the list of who made each receipt
auth.init_sign_outs()  # and the sign-ins that were ended

log = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(app: FastAPI):
    in_use = stand_ins_in_use()
    if in_use:
        log.warning("Still using stand-ins for: %s", ", ".join(in_use))
    else:
        log.info("All parts are real. No stand-ins in use.")
    yield


# FastAPI's test page (/docs) helps on a laptop. A server doesn't need to describe itself.
app = FastAPI(title="NALO Receipts", lifespan=lifespan, redoc_url=None,
              docs_url=None if auth.SIGN_IN_ON else "/docs",
              openapi_url=None if auth.SIGN_IN_ON else "/openapi.json")
app.middleware("http")(auth.guard)  # every request passes the doorman first
app.mount("/static", StaticFiles(directory=BASE_DIR / "static"), name="static")

# Same idea for templates: templates/ first, then standins/templates/.
templates = Jinja2Templates(directory=BASE_DIR / "templates")
templates.env.loader = ChoiceLoader([
    FileSystemLoader(BASE_DIR / "templates"),
    FileSystemLoader(STANDINS_DIR / "templates"),
])
# Every page can build full links (for Share) from the same address as the QR code
templates.env.globals["base_url"] = BASE_URL
templates.env.filters["mark"] = history.mark
templates.env.globals["category_look"] = history.category_look


def asset(path: str) -> str:
    """/static/<path>?v=<when the file last changed>.

    A changed file gets a new address, so a phone or browser that kept an old
    copy of form.js or form.css fetches the new one instead of mixing old and new.
    """
    try:
        version = int((BASE_DIR / "static" / path).stat().st_mtime)
    except OSError:
        version = 0
    return f"/static/{path}?v={version}"


templates.env.globals["asset"] = asset

app.include_router(receipts.router)
app.include_router(verify.router)
app.include_router(history.router)


@app.get("/", response_class=HTMLResponse)
def form_page(request: Request):
    return templates.TemplateResponse(request, "form.html")


@app.get("/history", response_class=HTMLResponse)
def history_page(request: Request, q: str = "", page: str = "1", partial: str = "",
                 open_no: str = Query("", alias="open")):
    """Old receipts, 10 a page, newest first, with one search box.

    ?partial=1 sends only the list, which history.js swaps in while someone
    types. ?open=NALO-0012 opens that receipt's sheet when the page loads.
    """
    result = history.list_receipts(q, history.parse_page(page))
    context = {"result": result, "groups": history.group_by_day(result["items"]),
               "pages": history.page_numbers(result["page"], result["pages"])}
    if partial:
        return templates.TemplateResponse(request, "partials/history_list.html", context)
    opened = None
    if re.fullmatch(r"NALO-\d{4,}", open_no):
        found = database.get_receipt(open_no)
        if found:
            opened = history.as_item(found)
    return templates.TemplateResponse(request, "history.html", {**context, "opened": opened})


# ---------- The installable app: service worker and "Waiting for the internet" ----------

# The app's own files, which the service worker keeps on the device so the app opens
# fast. Pages and receipts are never kept: they always come live from the server.
# CSS and JS go by their ?v= addresses (asset()), so a changed file is a new entry.
SHELL_ASSETS = ["css/base.css", "css/app.css", "css/intro.css", "css/receipt.css", "css/seal.css", "css/form.css",
                "css/history.css", "js/seal.js", "js/session.js", "js/share.js", "js/form.js", "js/history.js",
                "js/app.js"]
SHELL_FILES = [f"/static/fonts/Geist-{w}.woff2" for w in ("Regular", "Medium", "SemiBold", "Bold", "ExtraBold")] + [
    "/static/img/nalo-logo.svg", "/static/img/seal.svg", "/static/img/grain.png", "/static/img/icon-32.png",
    "/static/img/icon-192.png", "/static/manifest.webmanifest"]


def app_version() -> str:
    """When any page, style, script or picture last changed. A new number makes the
    browser fetch the new service worker, which keeps the new files and takes over."""
    newest = max(int(path.stat().st_mtime) for folder in ("static", "templates")
                 for path in (BASE_DIR / folder).rglob("*") if path.is_file())
    return str(newest)


@app.get("/sw.js", include_in_schema=False)
def service_worker():
    """Served from the top of the site, so it may look after every page (/, /history, /check/...)."""
    precache = ["/reconnect"] + [asset(path) for path in SHELL_ASSETS] + SHELL_FILES
    code = (BASE_DIR / "static" / "js" / "sw.js").read_text()
    code = code.replace("__VERSION__", app_version()).replace('"__PRECACHE__"', json.dumps(precache))
    return Response(code, media_type="text/javascript",
                    headers={"Cache-Control": "no-cache", "Service-Worker-Allowed": "/"})


@app.get("/reconnect", response_class=HTMLResponse, include_in_schema=False)
def reconnect_page(request: Request):
    """"Waiting for the internet": the service worker shows it in place of any page
    opened with no connection, and it opens that page by itself once connected."""
    return templates.TemplateResponse(request, "reconnect.html")


# ---------- Staff sign-in (auth.py decides; these are its pages) ----------

@app.get("/sign-in", response_class=HTMLResponse, include_in_schema=False)
def sign_in_page(request: Request, next_page: str = Query("/", alias="next"), again: str = ""):
    next_page = auth.safe_next(next_page)
    if request.state.staff:   # signed in already, or sign-in is off on this laptop
        return RedirectResponse(next_page, 303)
    return templates.TemplateResponse(request, "sign_in.html", {
        "next": next_page, "again": bool(again), "domain": auth.STAFF_DOMAIN})


@app.get("/sign-in/google", include_in_schema=False)
def sign_in_google(request: Request, next_page: str = Query("/", alias="next")):
    if request.state.staff:
        return RedirectResponse(auth.safe_next(next_page), 303)
    return auth.go_to_google(request, BASE_URL, next_page)


@app.get("/sign-in/done", response_class=HTMLResponse, include_in_schema=False)
def sign_in_done(request: Request):
    """Google sends people back here."""
    if request.state.staff:   # Refresh or Back after signing in
        return RedirectResponse("/", 303)
    try:
        return auth.come_back(request, BASE_URL)
    except auth.SignInProblem as problem:
        return templates.TemplateResponse(request, "sign_in.html", {
            "next": problem.next_page, "error": str(problem), "domain": auth.STAFF_DOMAIN}, status_code=problem.status)


@app.post("/sign-out", include_in_schema=False)
def sign_out(request: Request):
    response = RedirectResponse("/sign-in", 303)
    auth.sign_out(request, response)
    return response


@app.get("/healthz", include_in_schema=False)
def healthz():
    """For the server's own check that the app is up and can reach its database."""
    with database.get_conn() as conn:
        conn.execute("SELECT 1 FROM receipts LIMIT 1")
    return {"ok": True}


@app.get("/favicon.ico", include_in_schema=False)
def favicon():
    return FileResponse(BASE_DIR / "static" / "img" / "icon-32.png", media_type="image/png")


@app.get("/check/{receipt_no}", response_class=HTMLResponse)
def check_page(request: Request, receipt_no: str):
    """Opened by the QR code. The page itself asks GET /verify/{receipt_no}, passing on
    the secret code from its own address, so it shows nothing without it."""
    return templates.TemplateResponse(request, "verify.html", {"receipt_no": receipt_no})


@app.get("/qr/{receipt_no}.svg")
def qr_code(receipt_no: str):
    """The QR code for the form's live receipt once it is signed.

    Opens the same address as the QR on the PDF: BASE_URL/check/{receipt_no}?code=...
    Only well-formed receipt numbers get a code.
    """
    if not re.fullmatch(r"NALO-\d{4,}", receipt_no):
        raise HTTPException(404, "Receipt not found")
    image = qrcode.make(BASE_URL + check_path(receipt_no),
                        image_factory=qrcode.image.svg.SvgPathFillImage, border=4)
    return Response(image.to_string(), media_type="image/svg+xml")


def stand_ins_in_use() -> list[str]:
    """Names of the parts that are still stand-ins, so nobody forgets."""
    names = ["receipts", "verify", "signing", "pdf"]
    in_use = [
        name for name in names
        if name in sys.modules
        and Path(sys.modules[name].__file__).parent == STANDINS_DIR
    ]
    if not (BASE_DIR / "templates" / "verify.html").exists():
        in_use.append("templates/verify.html")
    return in_use
