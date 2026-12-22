/* The app around the pages: installs like an app on every device, and says so
   plainly when there is no internet. Loaded by the form page and the History page.

   - Service worker (sw.js): registered here, on https and on localhost only
     (browsers allow them nowhere else).
   - No internet: a plain note where it matters (under Generate, above History's
     list). The app never pretends to work without it. form.js waits and sends.
   - Install:
       Android, Windows, ChromeOS, Chrome or Edge on a Mac: the browser's own install
       prompt, opened by our Install button (beforeinstallprompt).
       iPhone and iPad: no prompt exists, so the button opens a short guide to
       Share → Add to Home Screen.
       Safari on a Mac (Sonoma and later): a guide to File → Add to Dock.
       Already installed, or a browser that can't install (Firefox on a computer):
       nothing is shown.
     Phones get a card at the bottom of the screen (where Safari's Share button is);
     tablets and computers get an Install app button in the top bar. "Not now"
     hides the card for 14 days; the top-bar button stays. */
(() => {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const root = document.documentElement;
  const ua = navigator.userAgent;
  const installed = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  // iPadOS says "Macintosh" but has a touch screen
  const iOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const safariVersion = Number((ua.match(/Version\/(\d+)/) || [])[1] || 0);
  const macSafari = !iOS && /Macintosh/.test(ua) && safariVersion >= 17 && !/Chrome|Chromium|Edg|Firefox|OPR/.test(ua);
  const iosSafari = iOS && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);

  const live = $("#app-live");
  function say(text) {
    if (!live) return;
    live.textContent = "";
    requestAnimationFrame(() => { live.textContent = text; });
  }

  // ---------- No internet ----------
  function showConnection() {
    const lost = navigator.onLine === false;
    for (const note of document.querySelectorAll("[data-net-note]")) note.hidden = !lost;
  }
  window.addEventListener("online", () => { showConnection(); say("Connected again."); });
  window.addEventListener("offline", () => { showConnection(); say("No internet connection."); });
  showConnection();

  // ---------- Service worker ----------
  // Keeps the app's own files on the device and shows "Waiting for the internet"
  // when there is none (sw.js). A new version takes over by itself.
  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  // ---------- Install ----------
  const card = $("#install-card");
  const topButton = $("#install-top");
  const guide = $("#install-guide");
  if (!card || !topButton || !guide) return;

  const SNOOZE = "nalo-install-not-now";
  const SNOOZE_DAYS = 14;
  let promptEvent = null;

  function snoozed() {
    try {
      return Date.now() - Number(localStorage.getItem(SNOOZE) || 0) < SNOOZE_DAYS * 864e5;
    } catch {
      return false;
    }
  }
  function notNow() {
    try { localStorage.setItem(SNOOZE, String(Date.now())); } catch { /* private mode: fine */ }
    card.hidden = true;
  }

  function offer(kind) {
    if (installed()) return;
    root.dataset.install = kind;           // "prompt", "ios" or "mac": which guide or prompt
    topButton.hidden = false;
    if (!snoozed()) card.hidden = false;
  }
  function withdraw() {
    topButton.hidden = true;
    card.hidden = true;
    delete root.dataset.install;
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();                // our button opens it, at a moment the person chooses
    promptEvent = event;
    offer("prompt");
  });
  window.addEventListener("appinstalled", () => {
    promptEvent = null;
    withdraw();
    say("Installed. Open NALO Receipts from your Home Screen or your apps.");
  });
  if (iOS) offer("ios");
  else if (macSafari) offer("mac");

  async function install() {
    if (promptEvent) {
      const event = promptEvent;
      promptEvent = null;                  // a prompt can only be shown once
      event.prompt();
      const choice = await event.userChoice;
      if (choice.outcome === "accepted") withdraw();
      else { notNow(); topButton.hidden = true; }   // the browser offers it again on a later visit
      return;
    }
    if (root.dataset.install === "ios" || root.dataset.install === "mac") openGuide();
  }

  function openGuide() {
    guide.dataset.variant = root.dataset.install === "mac" ? "mac" : iosSafari ? "ios" : "ios-other";
    if (typeof guide.showModal === "function") guide.showModal();
    else guide.setAttribute("open", "");
  }
  function closeGuide() {
    if (typeof guide.close === "function") guide.close();
    else guide.removeAttribute("open");
  }

  topButton.addEventListener("click", install);
  card.querySelector("[data-install]").addEventListener("click", install);
  card.querySelector("[data-not-now]").addEventListener("click", notNow);
  for (const button of guide.querySelectorAll("[data-close]")) button.addEventListener("click", closeGuide);
  guide.addEventListener("click", (event) => { if (event.target === guide) closeGuide(); });   // a tap outside
})();
