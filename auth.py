"""Staff sign-in with a Nalo Google account, and who may open what. Karlson's part.

Every request passes guard() first. It refuses by default, so a page added later is
locked until someone opens it here on purpose. Without signing in, a person can open:
- the app's own files, the sign-in page and "Waiting for the internet"
- one receipt's check page, check and PDF, if the link carries that receipt's secret
  code (the QR code and Share put it there; signing.py makes it)

Signing in. Nalo's email runs on Google, so staff use the account they already have:
1. "Continue with Google" sends them to Google's own page. We never see a password.
2. Google sends them back with a one-time code. The server swaps it with Google,
   directly, for a note saying who they are.
3. Only an account that Google says belongs to nalosolutions.com gets in. Someone who
   makes a private Google account with a Nalo-looking address has no company on it.
4. A signed cookie remembers them for 7 days, then Google is asked again. So someone
   whose Nalo account is closed is out within a week, or at once: see NALO_STAFF_EMAILS.
   Signing out cancels that sign-in on the server too, so a copied cookie dies with it.

guard() also sends the browser its safety rules, refuses requests made by other
websites, and makes PDFs two at a time so a flood of downloads can't jam the app.

Settings, from Google Cloud (README, "Put it online"):
    GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
    NALO_STAFF_EMAILS   optional: only these people, separated by commas, instead of
                        everyone at Nalo. Taking a name out locks that person out.

On a laptop without these, sign-in is off, so the team can work as before. On a real
address (BASE_URL starts with https) or with NALO_SIGN_IN=required, the app refuses to
start without them: it can never go online unlocked by accident.
"""

import asyncio
import base64
import binascii
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import time
import urllib.error
import urllib.request
from contextlib import closing
from urllib.parse import quote, urlencode, urlsplit

from fastapi import Request
from fastapi.responses import JSONResponse, RedirectResponse, Response

import database
from signing import code_matches, secret_for

log = logging.getLogger("uvicorn.error")

STAFF_DOMAIN = "nalosolutions.com"
SESSION_DAYS = 7
SIGN_IN_MINUTES = 10       # how long someone may take on Google's page
FAILED_TRIES = 20          # failed sign-ins from one address in 10 minutes, then it must wait
PDFS_AT_ONCE = 2           # each takes about a second of hard work; the rest wait their turn
PDFS_WAITING = 40

GOOGLE_PAGE = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN = "https://oauth2.googleapis.com/token"
GOOGLE_NAMES = {"https://accounts.google.com", "accounts.google.com"}

CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
CLIENT_SECRET = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
STAFF_EMAILS = {email.strip().lower() for email in os.environ.get("NALO_STAFF_EMAILS", "").split(",") if email.strip()}
SIGN_IN_ON = bool(CLIENT_ID and CLIENT_SECRET)

PUBLIC_PATHS = {"/sign-in", "/sign-in/google", "/sign-in/done", "/sign-out",
                "/sw.js", "/reconnect", "/favicon.ico", "/healthz"}
CHECK_PAGE = re.compile(r"/check/[^/]+")                                 # shows nothing by itself: it asks /verify
RECEIPT_PATH = re.compile(r"/(?:verify/([^/]+)|receipts/([^/]+)/pdf)")   # needs the receipt's code, or staff
SAFE_NEXT = re.compile(r"/(?:history(?:\?[^\s#]*)?)?")                   # where sign-in may send people: our own pages only


class SignInProblem(Exception):
    """Why someone didn't get in, in words for the sign-in page, and where they were going."""

    def __init__(self, words: str, next_page: str = "/", status: int = 403):
        super().__init__(words)
        self.next_page = next_page
        self.status = status


def check_settings(base_url: str) -> None:
    """Called when the app starts. A server without sign-in stops here."""
    online = base_url.startswith("https://") or os.environ.get("NALO_SIGN_IN") == "required"
    if online and not SIGN_IN_ON:
        raise RuntimeError("Staff sign-in is not set up, so NALO Receipts won't start on a public address. "
                           "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (README, \"Put it online\").")
    if not SIGN_IN_ON:
        log.info("Sign-in is off: no Google settings. Fine on a laptop, never on a server.")


# ---------- Signed cookies: anyone can read them, only this server can write them ----------

# From two secrets: ours, which never leaves the server, so someone who gets hold of
# Google's secret still can't write a cookie; and Google's, so making a new one signs
# every device out at once.
_cookie_key = hmac.new(secret_for("staff cookies"), CLIENT_SECRET.encode(), "sha256").digest()


def _pack(kind: str, minutes: float, **values) -> str:
    text = json.dumps({**values, "kind": kind, "until": int(time.time() + minutes * 60)}).encode()
    body = base64.urlsafe_b64encode(text).decode().rstrip("=")
    return f"{body}.{hmac.new(_cookie_key, body.encode(), 'sha256').hexdigest()}"


def _unpack(kind: str, cookie: str) -> dict | None:
    body, _, seal = cookie.partition(".")
    if not hmac.compare_digest(seal.encode(), hmac.new(_cookie_key, body.encode(), "sha256").hexdigest().encode()):
        return None
    values = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
    return values if values["kind"] == kind and values["until"] > time.time() else None


def _cookie_name(request: Request, name: str) -> str:
    # __Host-: the browser only accepts it over https and only for exactly this address
    return f"__Host-{name}" if request.url.scheme == "https" else name


def _put(request: Request, response: Response, name: str, value: str, minutes: float) -> None:
    response.set_cookie(_cookie_name(request, name), value, max_age=int(minutes * 60), path="/", httponly=True,
                        secure=request.url.scheme == "https", samesite="lax")


def _drop(request: Request, response: Response, name: str) -> None:
    response.delete_cookie(_cookie_name(request, name), path="/", httponly=True,
                           secure=request.url.scheme == "https", samesite="lax")


def _allowed(email: str) -> bool:
    return email.endswith("@" + STAFF_DOMAIN) and (not STAFF_EMAILS or email in STAFF_EMAILS)


# Sign-ins that were ended with Sign out. Kept in memory because every request asks, and
# in the database so a restart doesn't forget them.
_signed_out: set[str] = set()


def init_sign_outs() -> None:
    with closing(database.get_conn()) as conn, conn:
        conn.execute("CREATE TABLE IF NOT EXISTS signed_out (session TEXT PRIMARY KEY, until INTEGER NOT NULL)")
        conn.execute("DELETE FROM signed_out WHERE until < ?", (int(time.time()),))
        _signed_out.update(row["session"] for row in conn.execute("SELECT session FROM signed_out"))


def _session(request: Request) -> dict | None:
    session = _unpack("staff", request.cookies.get(_cookie_name(request, "nalo-staff"), ""))
    return session if session and session.get("id") and session["id"] not in _signed_out else None


def staff_email(request: Request) -> str:
    """Who is signed in, or "". The list of allowed people is checked again every time."""
    session = _session(request) if SIGN_IN_ON else None
    return session["email"] if session and _allowed(session["email"]) else ""


def sign_out(request: Request, response: Response) -> None:
    """Forget the cookie here, and cancel it on the server in case someone copied it."""
    session = _session(request)
    if session:
        _signed_out.add(session["id"])
        with closing(database.get_conn()) as conn, conn:
            conn.execute("INSERT OR IGNORE INTO signed_out VALUES (?, ?)", (session["id"], session["until"]))
    _drop(request, response, "nalo-staff")


def safe_next(address: str) -> str:
    """Only our own pages, so a link can't use our sign-in to send staff to another site."""
    return address if SAFE_NEXT.fullmatch(address or "") else "/"


# ---------- Google ----------

def go_to_google(request: Request, base_url: str, next_page: str) -> Response:
    # Three one-time values. state: the answer belongs to this browser. nonce: the note
    # was written for this sign-in. verifier: a stolen one-time code is useless.
    state, nonce, verifier = (secrets.token_urlsafe(32) for _ in range(3))
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    response = RedirectResponse(GOOGLE_PAGE + "?" + urlencode({
        "client_id": CLIENT_ID, "redirect_uri": f"{base_url}/sign-in/done", "response_type": "code",
        "scope": "openid email", "state": state, "nonce": nonce,
        "code_challenge": challenge, "code_challenge_method": "S256",
        "hd": STAFF_DOMAIN,             # Google offers Nalo accounts first (checked again below)
        "prompt": "select_account",     # shared computers: always ask which account
    }), 303)
    _put(request, response, "nalo-sign-in", _pack("sign-in", SIGN_IN_MINUTES, state=state, nonce=nonce,
                                                  verifier=verifier, next=safe_next(next_page)), SIGN_IN_MINUTES)
    return response


def _ask_google(code: str, verifier: str, base_url: str) -> dict:
    """Swap the one-time code for Google's note about who this is."""
    sent = urlencode({"code": code, "client_id": CLIENT_ID, "client_secret": CLIENT_SECRET, "code_verifier": verifier,
                      "redirect_uri": f"{base_url}/sign-in/done", "grant_type": "authorization_code"}).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(GOOGLE_TOKEN, sent), timeout=10) as answer:
            note = json.load(answer)["id_token"].split(".")[1]
        # Straight from Google over https, so its signature needn't be checked again (Google's own advice)
        return json.loads(base64.urlsafe_b64decode(note + "=" * (-len(note) % 4)))
    except urllib.error.HTTPError as error:
        log.warning("Google refused a sign-in: %s %s", error.code, error.read(300).decode("utf-8", "replace"))
    except (OSError, KeyError, IndexError, ValueError, binascii.Error) as error:
        log.warning("Google's answer could not be read: %r", error)
    raise SignInProblem("Google couldn’t confirm it was you. Please try again.")


_tries: dict[str, list[float]] = {}     # address -> when its unfinished or failed sign-ins were


def _too_many_tries(address: str) -> bool:
    """Note one more try, and say whether this address has to wait.

    Each try makes our server ask Google, so without this a flood of made-up codes
    could keep the app busy and make Google turn us away.
    """
    since = time.time() - 600
    if len(_tries) > 5000:      # forget old ones, so a long attack can't fill the memory
        for old in [key for key, times in list(_tries.items()) if times[-1] < since]:
            _tries.pop(old, None)
    recent = [when for when in _tries.get(address, []) if when > since][-FAILED_TRIES:]
    if len(recent) >= FAILED_TRIES:
        return True
    _tries[address] = recent + [time.time()]
    return False


def come_back(request: Request, base_url: str) -> Response:
    """Google sent them back. Check everything, then sign them in or say why not."""
    started = _unpack("sign-in", request.cookies.get(_cookie_name(request, "nalo-sign-in"), ""))
    asked = request.query_params
    if not started or not hmac.compare_digest(asked.get("state", "").encode(), started["state"].encode()):
        raise SignInProblem("That sign-in took too long or was started somewhere else. Please try again.")
    if asked.get("error") or not asked.get("code"):
        raise SignInProblem("You didn’t finish signing in with Google. Please try again.", started["next"])

    address = request.client.host if request.client else ""
    if _too_many_tries(address):
        raise SignInProblem("Too many sign-ins failed from here. Please wait 10 minutes and try again.", started["next"], 429)
    who = _ask_google(asked["code"], started["verifier"], base_url)
    _tries.pop(address, None)       # Google knew them: start counting again from nothing
    if (who.get("iss") not in GOOGLE_NAMES or who.get("aud") != CLIENT_ID or who.get("nonce") != started["nonce"]
            or float(who.get("exp", 0)) < time.time()):
        raise SignInProblem("Google couldn’t confirm it was you. Please try again.")
    email = str(who.get("email", "")).lower()
    # hd is the company Google says the account belongs to; a private account has none
    if who.get("hd") != STAFF_DOMAIN or who.get("email_verified") is not True or not email.endswith("@" + STAFF_DOMAIN):
        raise SignInProblem(f"{email or 'That account'} isn’t a Nalo account. Choose your @{STAFF_DOMAIN} one.", started["next"])
    if not _allowed(email):
        raise SignInProblem(f"{email} hasn’t been given access to NALO Receipts yet. Ask whoever looks after it.", started["next"])

    response = RedirectResponse(started["next"], 303)
    _put(request, response, "nalo-staff", _pack("staff", SESSION_DAYS * 1440, email=email, id=secrets.token_urlsafe(16)), SESSION_DAYS * 1440)
    _drop(request, response, "nalo-sign-in")
    return response


# ---------- The doorman ----------

def _wants_page(request: Request) -> bool:
    return (request.method == "GET" and "text/html" in request.headers.get("accept", "")
            and "partial" not in request.query_params)      # ?partial=1 is history.js asking, not a person


def _from_another_site(request: Request) -> bool:
    """A form or script on someone else's website, using our staff's signed-in browser."""
    origin = request.headers.get("origin")      # browsers add it themselves; a page can't fake it
    return (request.method not in ("GET", "HEAD", "OPTIONS") and origin is not None
            and urlsplit(origin).netloc != request.headers.get("host"))


def _refusal(request: Request) -> Response | None:
    """None if this visitor may go on, otherwise the answer to give instead."""
    path = request.scope["path"]
    if _from_another_site(request):
        return JSONResponse({"detail": "This was sent from another website, so it was refused."}, 403)
    if path in PUBLIC_PATHS or path.startswith("/static/") or CHECK_PAGE.fullmatch(path):
        return None
    if request.state.staff:
        return None
    receipt = RECEIPT_PATH.fullmatch(path)
    code = request.query_params.get("code")
    if receipt and code is not None and request.method == "GET":
        if code_matches(receipt.group(1) or receipt.group(2), code):
            return None
        # The same answer whether or not that number exists, so nobody can count our receipts
        return JSONResponse({"detail": "Receipt not found"}, 404)
    if _wants_page(request):
        here = path + (f"?{request.url.query}" if request.url.query else "")
        return RedirectResponse(f"/sign-in?next={quote(safe_next(here), safe='')}", 303)
    return JSONResponse({"detail": "Sign in to continue."}, 401)


_pdf_desk = asyncio.Semaphore(PDFS_AT_ONCE)
_pdfs_asked = 0


async def _take_turns(request: Request, call_next) -> Response:
    """PDFs two at a time. Waiting here costs nothing, so every other page stays quick."""
    global _pdfs_asked
    if _pdfs_asked >= PDFS_AT_ONCE + PDFS_WAITING:
        return JSONResponse({"detail": "Too many downloads right now. Please try again in a minute."}, 503,
                            headers={"Retry-After": "60"})
    _pdfs_asked += 1
    try:
        async with _pdf_desk:
            return await call_next(request)
    finally:
        _pdfs_asked -= 1


def _browser_rules(nonce: str) -> str:
    """Content-Security-Policy: run our own scripts only, load nothing from outside.

    If a receipt's text ever did get into a page as code, the browser would refuse to
    run it. A script written inside a page needs this answer's one-time nonce.
    """
    return (f"default-src 'self'; script-src 'self' 'nonce-{nonce}'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")


async def guard(request: Request, call_next) -> Response:
    request.state.email = staff_email(request)                      # "" when sign-in is off
    request.state.staff = bool(request.state.email) or not SIGN_IN_ON
    request.state.nonce = secrets.token_urlsafe(16)                 # pages put it on their own <script>
    path = request.scope["path"]
    forward = _take_turns if path.endswith("/pdf") else lambda request, call_next: call_next(request)
    response = _refusal(request) or await forward(request, call_next)

    headers = response.headers
    if path != "/docs":                                             # FastAPI's test page, laptops only
        headers.setdefault("Content-Security-Policy", _browser_rules(request.state.nonce))
    headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
    headers.setdefault("X-Content-Type-Options", "nosniff")
    headers.setdefault("X-Frame-Options", "DENY")                   # no other site can show the app inside itself
    headers.setdefault("Referrer-Policy", "same-origin")            # a receipt's secret link is never told to other sites
    headers.setdefault("X-Robots-Tag", "noindex, nofollow")         # stay out of Google's search
    if not path.startswith("/static/"):
        # Customers' details are never kept by the browser, so Back after signing out shows nothing
        headers.setdefault("Cache-Control", "no-cache" if path in PUBLIC_PATHS | {"/"} else "no-store")
    return response
