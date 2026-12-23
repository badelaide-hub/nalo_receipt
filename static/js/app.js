/* The app around the pages: installs like an app on every device, and says so
   plainly when there is no internet. Loaded by the form page and the History page.

   - Service worker (sw.js): registered here, on https and on localhost only
     (browsers allow them nowhere else).
   - No internet: a plain note where it matters (under Generate, above History's
     list). The app never pretends to work without it. form.js waits and sends.
   - Install:
       Android, Windows, ChromeOS, Chrome or Edge on a Mac: the browser's own install
       prompt, opened by our Install button (beforeinstallprompt). On Android, Google
       builds the app and Google Play adds it in the background. If Play is busy or the
       internet is slow, nothing shows and it arrives late; if Play refuses, a second window offers a plain shortcut. Chrome says
       "appinstalled" even then (seen in Chrome 145), so the card never claims it worked.
       Samsung's own browser: its installs are widely reported to fail without a word
       (github.com/SamsungInternet/support/issues/123), so the button opens Chrome.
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
  const android = /Android/.test(ua);
  const samsungBrowser = android && /SamsungBrowser/.test(ua);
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
  const ACCEPTED = "nalo-install-accepted";   // when an Android phone last said yes
  const MINUTE = 6e4;
  let promptEvent = null;

  function since(key) {                    // how long ago, or for ever if never
    try { return Date.now() - Number(localStorage.getItem(key) || 0); } catch { return Infinity; }
  }
  function remember(key) {
    try { localStorage.setItem(key, String(Date.now())); } catch { /* private mode: fine */ }
  }
  const snoozed = () => since(SNOOZE) < SNOOZE_DAYS * 864e5;
  function notNow() {
    remember(SNOOZE);
    card.hidden = true;
  }
  function cardSays(title, text, button) {
    card.querySelector(".install-title").textContent = title;
    card.querySelector(".install-sub").textContent = text;
    card.querySelector("[data-install]").textContent = button || "";
    card.querySelector("[data-install]").hidden = !button;
    card.classList.toggle("is-tall", Boolean(button));
  }

  function offer(kind) {
    if (installed()) return;
    root.dataset.install = kind;           // "prompt", "samsung", "ios" or "mac": what the button does
    // An iPhone can't be asked to install: the button only shows how, so it says so
    if (kind === "ios") card.querySelector("[data-install]").textContent = "See how";
    topButton.hidden = false;
    if (!snoozed()) card.hidden = false;
  }
  function withdraw() {
    topButton.hidden = true;
    card.hidden = true;
    delete root.dataset.install;
  }

  // Android said yes. The page is never told if it fails, so: what may come next, and where to look
  function showAdding(title = "Your phone is adding Receipts", text = "If another window asks, choose Add to home screen. On slow internet it can take a while, so look in your list of apps before trying again.") {
    withdraw();
    card.classList.add("is-adding");
    cardSays(title, text);
    card.querySelector("[data-not-now]").setAttribute("aria-label", "Close");
    card.hidden = false;
    say(title + ". " + text);
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();                // our button opens it, at a moment the person chooses
    if (samsungBrowser) return;
    promptEvent = event;
    // The browser only asks while the app isn't there. After a yes it can still be on its way,
    // and on slow internet each new try can add one more icon (Karlson's Samsung got three).
    // So don't offer again for a while; after that, for a day, ask them to look first
    if (android && since(ACCEPTED) < 15 * MINUTE) return;
    if (android && since(ACCEPTED) < 24 * 60 * MINUTE) {
      cardSays("Is Receipts on your phone yet?", "Look in your list of apps first. On slow internet it arrives late, and trying again can add it twice.", "Try again");
    }
    offer("prompt");
  });
  window.addEventListener("appinstalled", () => {
    promptEvent = null;
    if (android) { showAdding(); return; }
    withdraw();
    say("Installed. Open NALO Receipts from your Home Screen or your apps.");
  });
  if (iOS) offer("ios");
  else if (macSafari) offer("mac");
  else if (samsungBrowser) {
    cardSays("Install Receipts with Chrome", "Samsung’s browser often can’t finish installing apps.", "Open Chrome");
    offer("samsung");
  }

  // Android's own way to open an address in a chosen app; without Chrome, its Play Store page
  function openChrome() {
    notNow();                              // Chrome takes it from here
    const store = encodeURIComponent("https://play.google.com/store/apps/details?id=com.android.chrome");
    location.href = `intent://${location.host}/#Intent;scheme=${location.protocol.slice(0, -1)};package=com.android.chrome;S.browser_fallback_url=${store};end`;
  }

  async function install() {
    if (promptEvent) {
      const event = promptEvent;
      promptEvent = null;                  // a prompt can only be shown once
      let choice;
      try {
        await event.prompt();
        choice = await event.userChoice;
      } catch {                            // the browser wouldn't show its prompt: say how to do it by hand
        if (android) showAdding("Install from your browser’s menu", "Your browser didn’t open its install window. Open its menu and choose Add to Home screen.");
        return;
      }
      if (choice.outcome === "accepted") {
        if (android) { remember(ACCEPTED); showAdding(); } else withdraw();
      }
      else { notNow(); topButton.hidden = true; }   // the browser offers it again on a later visit
      return;
    }
    if (root.dataset.install === "samsung") { openChrome(); return; }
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
  card.querySelector("[data-not-now]").addEventListener("click", () => {
    if (card.classList.contains("is-adding")) card.hidden = true;
    else notNow();
  });
  for (const button of guide.querySelectorAll("[data-close]")) button.addEventListener("click", closeGuide);
  guide.addEventListener("click", (event) => { if (event.target === guide) closeGuide(); });   // a tap outside
})();
