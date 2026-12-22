/* NALO Receipts service worker: makes the installed app open fast, and wait
   politely when there is no internet.

   Served at /sw.js by main.py, which fills in VERSION and PRECACHE. The browser
   keeps it running for the whole site and lets it answer the page's requests.

   What it does, and on purpose nothing more:
   - Keeps the app's own files on the device: styles, scripts, fonts, logo, and
     the "Waiting for the internet" page. They come from the device, so the app
     opens fast even on a weak connection.
   - Pages, History, PDFs and checks are never kept: they always come live from
     the server. The app never shows an old copy that could pass for the real
     thing, and a "Valid" can only ever come from NALO's server.
   - With no internet, opening any page shows "Waiting for the internet"
     (/reconnect), which carries on by itself once the connection is back.
   - A new version takes over straight away. Pages come live, so nothing old can
     mix with anything new and nobody has to press Refresh. */

const VERSION = "__VERSION__";
const PRECACHE = "__PRECACHE__";
const SHELL = `nalo-shell-${VERSION}`;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    // One file failing must not stop the rest being kept
    await Promise.all(PRECACHE.map((url) => cache.add(url).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name !== SHELL).map((name) => caches.delete(name)));
    // Start asking for the page while this worker wakes up, so pages aren't slower with it
    if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(page(event));
  } else if (url.pathname.startsWith("/static/")) {
    event.respondWith(appFile(request));
  }
  // Everything else (receipts, PDFs, History searches, /verify) goes to the server untouched
});

// A page: always live. With no internet: "Waiting for the internet".
async function page(event) {
  try {
    return (await event.preloadResponse) || (await fetch(event.request));
  } catch {
    const waiting = await caches.match("/reconnect", { cacheName: SHELL });
    return waiting || Response.error();
  }
}

// One of the app's own files: from the device if kept, otherwise from the server.
// Kept files go by their ?v= address, so a changed file is never served old.
async function appFile(request) {
  return (await caches.match(request, { cacheName: SHELL })) || fetch(request);
}
