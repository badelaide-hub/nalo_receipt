"""Who can open what? Tries every address as a stranger, as a customer with a
receipt's link, and as staff. Run it after changing anything about access:

    venv/bin/pip install -r requirements-dev.txt     (once)
    venv/bin/python test_access.py

Uses its own temporary database and key, never yours. Google is played by a small
stand-in here, so it proves our checks, not Google's own page.
"""

import base64
import hmac
import json
import os
import sqlite3
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

TMP = tempfile.TemporaryDirectory()
os.environ.update(
    NALO_DB_PATH=f"{TMP.name}/receipts.db", NALO_SIGNING_KEY_FILE=f"{TMP.name}/signing.key",
    BASE_URL="https://receipts.test", GOOGLE_CLIENT_ID="our-app", GOOGLE_CLIENT_SECRET="made-up-for-this-test",
    NALO_STAFF_EMAILS="")
os.environ.pop("NALO_SIGNING_KEY", None)

from fastapi.testclient import TestClient  # noqa: E402

import auth  # noqa: E402
import main  # noqa: E402
import pdf  # noqa: E402
import signing  # noqa: E402

PAGE = {"Accept": "text/html,application/xhtml+xml"}
AMA = {"name": "Ama Mensah", "amount": "200.00", "category": "Training", "reason": "Onboarding"}
failed = 0


def check(what: str, ok: bool, seen=""):
    global failed
    failed += not ok
    print(("  ok    " if ok else "  FAIL  ") + what + ("" if ok else f"   (got {seen})"))


def visitor() -> TestClient:
    return TestClient(main.app, base_url="https://receipts.test", follow_redirects=False)


def google_says(**changes):
    """Stand in for Google: the note it would send back, with some values changed."""
    def answer(code, verifier, base_url):
        note = {"iss": "https://accounts.google.com", "aud": "our-app", "exp": time.time() + 600, "nonce": nonce[0],
                "hd": "nalosolutions.com", "email_verified": True, "email": "ama@nalosolutions.com", **changes}
        return {key: value for key, value in note.items() if value is not None}
    auth._ask_google = answer


nonce = [""]


def sign_in(client: TestClient, next_page="/", **changes):
    google_says(**changes)
    sent_to = parse_qs(urlsplit(client.get(f"/sign-in/google?next={next_page}").headers["location"]).query)
    nonce[0] = sent_to["nonce"][0]
    return client.get("/sign-in/done", params={"code": "once", "state": sent_to["state"][0]}, headers=PAGE)


print("Signing in")
staff = visitor()
r = sign_in(staff, "/history")
check("a Nalo account gets in, and lands where they were going", r.status_code == 303 and r.headers["location"] == "/history", r.status_code)
check("the cookie is safe: https only, hidden from scripts", all(w in r.headers["set-cookie"] for w in ("__Host-nalo-staff", "Secure", "HttpOnly", "SameSite=lax")), r.headers.get("set-cookie"))
check("staff can then open the form", staff.get("/", headers=PAGE).status_code == 200)
for what, changes in {
    "a Gmail account": dict(email="ama@gmail.com", hd=None),
    "a private Google account with a Nalo-looking address": dict(hd=None),
    "another company's account": dict(email="ama@example.com", hd="example.com"),
    "an address that only ends like Nalo's": dict(email="ama@notnalosolutions.com"),
    "an address Google has not confirmed": dict(email_verified=False),
    "a note written for another app": dict(aud="someone-else"),
    "a note from someone who isn't Google": dict(iss="https://evil.example"),
    "a note that ran out": dict(exp=time.time() - 5),
    "a note from another sign-in": dict(nonce="old"),
}.items():
    client = visitor()
    r = sign_in(client, **changes)
    check(f"{what} is refused", r.status_code == 403 and client.get("/", headers=PAGE).status_code == 303, r.status_code)
client = visitor()
google_says()   # everything right except the state, so only that check can refuse it
nonce[0] = parse_qs(urlsplit(client.get("/sign-in/google").headers["location"]).query)["nonce"][0]
check("a wrong state is refused", client.get("/sign-in/done?code=x&state=wrong").status_code == 403)
check("arriving without having started is refused", visitor().get("/sign-in/done?code=x&state=y").status_code == 403)
client = visitor()
state = parse_qs(urlsplit(client.get("/sign-in/google").headers["location"]).query)["state"][0]
r = client.get("/sign-in/done", params={"error": "access_denied", "state": state})
check("pressing Cancel at Google explains itself", r.status_code == 403 and "was not completed" in r.text, r.status_code)
for address in ("https://evil.example", "//evil.example", "/\\evil.example", "/history?\r\nSet-Cookie:x", "javascript:alert(1)"):
    check(f"sign-in never sends people to {address!r}", auth.safe_next(address) == "/")
auth.STAFF_EMAILS = {"kofi@nalosolutions.com"}
check("taking someone off the list locks them out at once", staff.get("/", headers=PAGE).status_code == 303)
check("and they can't sign in again", sign_in(visitor()).status_code == 403)
auth.STAFF_EMAILS = set()
forged = visitor()
good = staff.cookies["__Host-nalo-staff"]
body = json.loads(base64.urlsafe_b64decode(good.split(".")[0] + "=="))
other = base64.urlsafe_b64encode(json.dumps({**body, "email": "boss@nalosolutions.com"}).encode()).decode().rstrip("=")
forged.cookies.set("__Host-nalo-staff", f"{other}.{good.split('.')[1]}")
check("a cookie edited by hand is refused", forged.get("/", headers=PAGE).status_code == 303)
old = visitor()
old.cookies.set("__Host-nalo-staff", auth._pack("staff", -1, email="ama@nalosolutions.com"))
check("a sign-in older than 7 days is refused", old.get("/", headers=PAGE).status_code == 303)
swapped = visitor()
swapped.cookies.set("__Host-nalo-staff", auth._pack("sign-in", 10, email="ama@nalosolutions.com"))
check("a half-finished sign-in is not a sign-in", swapped.get("/", headers=PAGE).status_code == 303)

print("Making a receipt")
stranger = visitor()
check("a stranger can't make one", stranger.post("/receipts", json=AMA).status_code == 401)
check("and nothing was saved", staff.get("/receipts").json()["total"] == 0)
made = staff.post("/receipts", json=AMA)
no, code = made.json().get("receipt_no"), made.json().get("code")
check("staff can", made.status_code == 201 and no == "NALO-0001", made.text)
item = staff.get("/receipts").json()["items"][0]
check("History says who made it", item["made_by"] == "ama@nalosolutions.com", item)

print("A customer with the receipt's link")
r = stranger.get(f"/verify/{no}", params={"code": code})
check("sees Valid and the six details", r.json() == {"valid": True, "receipt_no": no, "date": item["date"], **AMA}, r.text)
check("the check page opens", stranger.get(f"/check/{no}?code={code}", headers=PAGE).status_code == 200)
check("only staff get the Back button", ['id="back"' in who.get(f"/check/{no}?code={code}", headers=PAGE).text for who in (stranger, staff)] == [False, True])
check("the PDF opens", stranger.get(f"/receipts/{no}/pdf", params={"code": code}).content[:5] == b"%PDF-")
check("the code works typed in capitals", stranger.get(f"/verify/{no}", params={"code": code.upper()}).status_code == 200)
staff.post("/receipts", json={**AMA, "name": "Kofi Boateng"})
check("one receipt's code does not open another", stranger.get("/verify/NALO-0002", params={"code": code}).status_code == 404)

print("A stranger guessing")
for path in (f"/verify/{no}", f"/receipts/{no}/pdf"):
    check(f"{path} without a code shows nothing", stranger.get(path).status_code == 401)
    real, invented = (stranger.get(path.replace(no, n), params={"code": "aaaaaaaaaaaa"}) for n in (no, "NALO-9999"))
    check(f"{path} with a wrong code looks the same as a number that doesn't exist", (real.status_code, real.text) == (invented.status_code, invented.text) and real.status_code == 404)
check("a strange code does not crash it", stranger.get(f"/verify/{no}", params={"code": "é💥"}).status_code == 404)
page = stranger.get(f"/check/{no}", headers=PAGE).text
check("the check page alone gives no name or amount", "Ama" not in page and "200.00" not in page)

print("Every address, as a stranger")
OPEN = {"/sign-in", "/sign-in/google", "/sign-in/done", "/sign-out", "/sw.js", "/reconnect", "/favicon.ico", "/healthz", "/check/{receipt_no}"}
def every_route(routes):
    for route in routes:
        if hasattr(route, "methods") and hasattr(route, "path"):
            yield route.path, sorted(route.methods or [])
        elif hasattr(route, "original_router"):      # newer FastAPI keeps included routers whole
            yield from every_route(route.original_router.routes)
seen = {}
for path, methods in every_route(main.app.routes):
    seen.setdefault(path, set()).update(methods)
check("the app's addresses were all found", {"/", "/history", "/receipts", "/verify/{receipt_no}", "/receipts/{receipt_no}/pdf"} <= set(seen), sorted(seen))
for path, methods in sorted(seen.items()):
    for method in sorted(methods - {"HEAD", "OPTIONS"}):
        status = stranger.request(method, path.replace("{receipt_no}", no), headers=PAGE).status_code
        if path in OPEN:
            check(f"{method} {path} is open on purpose", status in (200, 303, 403), status)
        else:
            check(f"{method} {path} is locked", status in (303, 401), status)
for path in ("/something-new", "/static/../main.py", "/static/%2e%2e/signing.key", "/receipts/", "//history", "/History", "/verify/", "/data/receipts.db"):
    r = stranger.get(path, headers=PAGE)
    check(f"{path} gives nothing away", r.status_code in (303, 307, 401, 404) and "Ama" not in r.text, r.status_code)
check("history.js gets a 401, not the sign-in page", stranger.get("/history?partial=1", headers=PAGE).status_code == 401)
check("customers' pages are never kept by the browser", staff.get("/history", headers=PAGE).headers["cache-control"] == "no-store")

print("After signing out, and after tampering")
cookie_before = staff.cookies["__Host-nalo-staff"]
r = staff.post("/sign-out")
check("signing out locks the app", staff.get("/history", headers=PAGE).status_code == 303, r.status_code)
copied = visitor()
copied.cookies.set("__Host-nalo-staff", cookie_before)
check("a copied cookie dies with the sign-out", copied.get("/", headers=PAGE).status_code == 303)
auth._signed_out.clear()
auth.init_sign_outs()
check("and stays dead after a restart", copied.get("/", headers=PAGE).status_code == 303)

print("Attacks")
sign_in(staff)
for origin in ("https://evil.example", "https://other.nalosolutions.com", "null"):
    r = staff.post("/receipts", json=AMA, headers={"Origin": origin})
    check(f"a page on {origin} can't make a receipt with our staff's browser", r.status_code == 403, r.status_code)
r = staff.post("/receipts", json={**AMA, "name": "Ama\u200b \u202e00.005\x00\n Mensah"}, headers={"Origin": "https://receipts.test"})
check("our own page can", r.status_code == 201, r.text)
check("invisible characters are taken out", staff.get("/receipts").json()["items"][0]["name"] == "Ama 00.005 Mensah")
r = staff.post("/receipts", content=json.dumps({**AMA, "name": "\ud800"}), headers={"Content-Type": "application/json"})
check("a broken character is refused, not a crash", r.status_code == 422, r.status_code)
page = staff.get("/sign-in/done", headers=PAGE, follow_redirects=True)
policy = page.headers["content-security-policy"]
check("the browser is told to run only our scripts", "script-src 'self' 'nonce-" in policy and "unsafe-inline" not in policy.split("style-src")[0] and "default-src 'self'" in policy, policy)
signing_in = stranger.get("/sign-in", headers=PAGE)
nonce_used = signing_in.text.split('nonce="')[1].split('"')[0]
check("the page's own script carries this answer's nonce", f"'nonce-{nonce_used}'" in signing_in.headers["content-security-policy"])
check("and it is new every time", signing_in.headers["content-security-policy"] != stranger.get("/sign-in", headers=PAGE).headers["content-security-policy"])
check("the server doesn't describe itself", all(staff.get(p).status_code == 404 for p in ("/docs", "/redoc", "/openapi.json")))
real_key, auth._cookie_key = auth._cookie_key, hmac.new(b"", b"made-up-for-this-test", "sha256").digest()
written = auth._pack("staff", 60, email="ama@nalosolutions.com", id="x")
auth._cookie_key = real_key
thief = visitor()
thief.cookies.set("__Host-nalo-staff", written)
check("Google's secret alone can't write a sign-in", thief.get("/", headers=PAGE).status_code == 303)


def google_refuses(code, verifier, base_url):
    raise auth.SignInProblem("no")


flood = visitor()
state = parse_qs(urlsplit(flood.get("/sign-in/google").headers["location"]).query)["state"][0]
auth._ask_google = google_refuses
answers = [flood.get("/sign-in/done", params={"code": "junk", "state": state}).status_code for _ in range(auth.FAILED_TRIES + 5)]
check("a flood of failed sign-ins has to wait", answers == [403] * auth.FAILED_TRIES + [429] * 5, answers)
auth._tries.clear()
pdf._make_once.cache_clear()
for _ in range(5):
    stranger.get(f"/receipts/{no}/pdf", params={"code": code})
check("asking for one receipt's PDF 5 times makes it once", pdf._make_once.cache_info().misses == 1, pdf._make_once.cache_info())

with sqlite3.connect(os.environ["NALO_DB_PATH"]) as conn:
    conn.execute("UPDATE receipts SET amount_pesewas = 900000 WHERE receipt_no = ?", (no,))
r = stranger.get(f"/verify/{no}", params={"code": code})
check("a changed receipt still opens, and says Invalid", r.status_code == 200 and r.json()["valid"] is False, r.text)
Path(os.environ["NALO_SIGNING_KEY_FILE"]).unlink()
try:
    signing._load_key()
    check("a server that lost its key stops", False, "made a new key")
except RuntimeError:
    check("a server that lost its key stops instead of making a new one", True)

print(f"\n{failed} failed" if failed else "\nAll good")
sys.exit(bool(failed))
