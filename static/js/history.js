/* History page: search as you type, change page without reloading, and open
   a receipt to check its signature, share it or download it again.

   The list itself is built by the server (partials/history_list.html). This
   file asks for it with ?partial=1 and swaps it in, and keeps the address bar
   in step (?q=ama&page=2&open=NALO-0012) so Back, Refresh and links all work. */
(() => {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const panel = $(".history-panel");
  const results = $("#results");
  const status = $("#results-status");
  const form = $("#search-form");
  const input = $("#q");
  const clearButton = $("#search-clear");
  const detail = $("#detail");
  const empty = $("#detail-empty");
  const ticket = $("#ticket");
  const sheet = $("#sheet");
  const grab = $("#sheet-grab");
  const seal = $("#ticket-seal");
  const proof = $("#ticket-proof");
  const stampDate = ticket.querySelector('[data-out="stamp-date"]');
  const download = $("#ticket-download");
  const shareButton = $("#ticket-share");
  const share = NaloShare.attach(shareButton, $("#share-options-ticket"));
  const downloader = NaloShare.attachDownload(download);   // "Preparing PDF…", then "Downloaded"

  const phone = window.matchMedia("(max-width: 899px)");
  const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  const bodyOf = () => results.firstElementChild;
  const state = {
    q: input.value.trim(),
    page: Number((bodyOf() && bodyOf().dataset.page) || 1),
    open: null,        // receipt number on show
    receipt: null,     // its details
    auto: false,       // shown by the page itself (newest, or top match), not chosen
  };
  let pushedOpen = false;   // did opening the sheet add a Back step we must remove?
  let lastRow = null;       // where focus goes back to when the sheet closes

  // A receipt the page picked by itself stays out of the address bar
  function urlFor({ q = state.q, page = state.page, open = state.auto ? null : state.open } = {}) {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (page > 1) params.set("page", String(page));
    if (open) params.set("open", open);
    const query = params.toString();
    return `/history${query ? `?${query}` : ""}`;
  }
  const snapshot = () => ({ q: state.q, page: state.page, open: state.auto ? null : state.open });

  // ---------- The list ----------
  let loading = null;
  let lastRequest = null;

  async function load(q, page, { push = false, focusList = false } = {}) {
    if (loading) loading.abort();
    const controller = new AbortController();
    loading = controller;
    lastRequest = { q, page };
    results.setAttribute("aria-busy", "true");
    // Dim the old list only if the answer is slow, so a fast answer doesn't flicker
    const dim = setTimeout(() => results.classList.add("is-loading"), 160);
    try {
      const params = new URLSearchParams({ partial: "1" });
      if (q) params.set("q", q);
      if (page > 1) params.set("page", String(page));
      const response = await fetch(`/history?${params}`, { signal: controller.signal, headers: { Accept: "text/html" } });
      if (response.status === 401) { NaloSession.signInAgain(); return; }   // the sign-in ran out
      if (!response.ok) throw new Error(`The server answered ${response.status}`);
      // Built and escaped by Jinja on the server, so names can't turn into code here
      results.innerHTML = await response.text();
      const body = bodyOf();
      state.q = q;
      state.page = Number(body.dataset.page);
      history[push ? "pushState" : "replaceState"](snapshot(), "", urlFor());
      document.title = `${q ? `“${q}” in ` : ""}Receipt history – NALO Receipts`;
      status.textContent = body.dataset.status;
      panel.classList.toggle("is-empty", body.dataset.total === "0" && !q);
      markChosen();
      showFirstIfNone();
      if (focusList) {
        const count = $(".results-count", results) || $(".state-title", results);
        if (count) {
          count.tabIndex = -1;
          count.focus({ preventScroll: true });
        }
        const top = $(".ledger").getBoundingClientRect().top;
        if (top < 0) $(".ledger").scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
      }
    } catch (error) {
      if (error.name === "AbortError") return;
      showLoadError();
    } finally {
      clearTimeout(dim);
      if (loading === controller) {
        loading = null;
        results.classList.remove("is-loading");
        results.removeAttribute("aria-busy");
      }
    }
  }

  function showLoadError() {
    const old = $(".load-error", results);
    if (old) old.remove();
    const box = document.createElement("div");
    box.className = "load-error";
    box.setAttribute("role", "alert");
    box.innerHTML = '<svg class="line" aria-hidden="true"><use href="#i-offline"/></svg><span></span><button type="button">Try again</button>';
    box.querySelector("span").textContent = navigator.onLine
      ? "The receipts could not be loaded. The server did not answer."
      : "No connection. The list below may be out of date.";
    box.querySelector("button").addEventListener("click", () => load(lastRequest.q, lastRequest.page));
    results.prepend(box);
  }

  // ---------- Search ----------
  let typingTimer = 0;
  const cleanQuery = () => input.value.replace(/\s+/g, " ").trim();
  function syncClear() { clearButton.hidden = input.value === ""; }

  input.addEventListener("input", () => {
    syncClear();
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => {
      if (cleanQuery() !== state.q) load(cleanQuery(), 1);
    }, 220);
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    clearTimeout(typingTimer);
    if (cleanQuery() !== state.q) load(cleanQuery(), 1);
    if (phone.matches) input.blur();   // put the keyboard away so the results show
  });
  function clearSearch({ focus = true } = {}) {
    input.value = "";
    syncClear();
    clearTimeout(typingTimer);
    if (state.q !== "") load("", 1);
    if (focus) input.focus();
  }
  clearButton.addEventListener("click", () => clearSearch());
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && input.value) {
      event.preventDefault();
      clearSearch();
    } else if (event.key === "ArrowDown" && !phone.matches) {
      const first = $(".row", results);
      if (first) { event.preventDefault(); first.focus(); }
    }
  });

  // "/" jumps to the search box, as on many web apps
  document.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || sheet.open) return;
    const typing = event.target.closest("input, textarea, select, [contenteditable]");
    if (typing) return;
    event.preventDefault();
    input.focus();
    input.select();
  });

  // ---------- Clicks inside the list: pages, rows, "Show all" ----------
  const plainClick = (event) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

  results.addEventListener("click", (event) => {
    if (!plainClick(event)) return;   // Cmd-click still opens a new tab, as on any link
    const pageLink = event.target.closest("a[data-page]");
    if (pageLink) {
      event.preventDefault();
      load(state.q, Number(pageLink.dataset.page), { push: true, focusList: true });
      return;
    }
    if (event.target.closest("[data-clear-search]")) {
      event.preventDefault();
      clearSearch();
      return;
    }
    const row = event.target.closest("a.row");
    if (row) {
      event.preventDefault();
      choose(row);
    }
  });

  // Up and down arrows move through the list on a computer, opening each receipt
  results.addEventListener("keydown", (event) => {
    if (phone.matches || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    const row = event.target.closest("a.row");
    if (!row) return;
    const rows = Array.from(results.querySelectorAll("a.row"));
    const next = rows[rows.indexOf(row) + (event.key === "ArrowDown" ? 1 : -1)];
    event.preventDefault();
    if (next) {
      next.focus();
      choose(next, { quiet: true });
    } else if (event.key === "ArrowUp") {
      input.focus();
    }
  });

  function markChosen() {
    for (const row of results.querySelectorAll("a.row")) {
      const chosen = !!state.open && JSON.parse(row.dataset.receipt).receipt_no === state.open;
      if (chosen) row.setAttribute("aria-current", "true");
      else row.removeAttribute("aria-current");
    }
  }

  // ---------- The chosen receipt ----------
  function longDate(iso) {
    const [y, m, d] = String(iso).split("-").map(Number);
    return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : String(iso || "");
  }

  function choose(row, { quiet = false, auto = false } = {}) {
    lastRow = row;
    show(JSON.parse(row.dataset.receipt), { quiet, auto });
  }

  // On a computer the right-hand column is never left empty: it shows the newest
  // receipt, or the top match while searching, until someone picks another.
  function showFirstIfNone() {
    if (phone.matches) return;
    const rows = Array.from(results.querySelectorAll("a.row"));
    if (!rows.length) return;
    const shown = state.open && rows.some((row) => JSON.parse(row.dataset.receipt).receipt_no === state.open);
    if (!shown) choose(rows[0], { quiet: true, auto: true });
  }

  let checkTimer = 0;
  function show(receipt, { quiet = false, initial = false, auto = false } = {}) {
    state.open = receipt.receipt_no;
    state.receipt = receipt;
    state.auto = auto;
    const no = receipt.receipt_no;

    const values = { ...receipt, date_long: longDate(receipt.date) };
    for (const el of ticket.querySelectorAll("[data-t]")) el.textContent = values[el.dataset.t] ?? "";
    // Receipts made before staff sign-in have no maker. A long address breaks before its @
    $("#ticket-maker").hidden = !receipt.made_by;
    const [who, company] = (receipt.made_by || "").split("@");
    $("#ticket-maker dd").replaceChildren(who, document.createElement("wbr"), company ? `@${company}` : "");
    const amount = ticket.querySelector(".ticket-amount");
    amount.style.setProperty("--len", String(receipt.amount.length));
    if (stampDate) stampDate.textContent = longDate(receipt.date).toUpperCase();
    detail.dataset.category = receipt.key || "other";
    sheet.dataset.category = receipt.key || "other";
    downloader.set(receipt);
    $("#ticket-check").href = NaloShare.checkPath(receipt);
    NaloShare.rank(shareButton, download);
    share.set(receipt, { prefetch: false });

    // Nothing says "genuine" until the server has checked this receipt again now
    ticket.classList.remove("is-paid");
    seal.dataset.state = "signing";
    setProof("checking", "Checking the signature…");
    clearTimeout(checkTimer);
    // Arrowing quickly through the list asks the server only for the one they stop on
    checkTimer = setTimeout(() => {
      check(receipt);
      NaloShare.prepare(receipt);   // the PDF, ready for Share and Download
    }, quiet ? 180 : 0);

    empty.hidden = true;
    ticket.hidden = false;
    markChosen();

    if (phone.matches) {
      openSheet({ initial });
    } else {
      history.replaceState(snapshot(), "", urlFor());
    }
  }

  function setProof(kind, text) {
    proof.dataset.state = kind;
    proof.textContent = text;
  }

  let checking = 0;
  async function check(receipt) {
    const token = ++checking;
    try {
      const response = await fetch(NaloShare.verifyPath(receipt), { headers: { Accept: "application/json" } });
      if (token !== checking) return;   // they moved on to another receipt
      if (response.status === 404) {
        seal.dataset.state = "broken";
        setProof("invalid", "This receipt is no longer in NALO's records. Do not send it.");
        return;
      }
      if (!response.ok) throw new Error(`The server answered ${response.status}`);
      const data = await response.json();
      if (token !== checking) return;
      if (data.valid === true) {
        seal.dataset.state = "signed";
        ticket.classList.add("is-paid");
        setProof("valid", "Genuine. NALO signed it and nothing has changed since.");
        NaloShare.rank(shareButton, download);
      } else {
        seal.dataset.state = "broken";
        setProof("invalid", "Changed after it was signed. Do not send or print this receipt.");
        for (const el of [shareButton, download]) { el.classList.remove("btn-primary"); el.classList.add("btn-ghost"); }
      }
    } catch {
      if (token !== checking) return;
      seal.dataset.state = "empty";
      setProof("unknown", navigator.onLine
        ? "The signature could not be checked right now. Try again in a moment."
        : "No connection, so the signature could not be checked.");
    }
  }

  function hideTicket() {
    state.open = null;
    state.receipt = null;
    state.auto = false;
    checking++;
    share.clear();
    ticket.hidden = true;
    empty.hidden = false;
    detail.dataset.category = "none";
    markChosen();
  }

  // ---------- Phone: the sheet ----------
  function openSheet({ initial = false } = {}) {
    if (!sheet.open) {
      sheet.append(ticket);
      sheet.classList.remove("is-closing");
      sheet.style.transform = "";
      sheet.showModal();
      sheet.scrollTop = 0;
      // Back closes the sheet instead of leaving the page. A link that opened the
      // page with the sheet already open has no step to go back to, so none is added.
      if (initial) {
        pushedOpen = false;
        history.replaceState(snapshot(), "", urlFor());
      } else {
        pushedOpen = true;
        history.pushState(snapshot(), "", urlFor());
      }
    } else {
      history.replaceState(snapshot(), "", urlFor());
    }
  }

  let closing = false;
  function closeSheet({ fromBack = false, instant = false } = {}) {
    if (!sheet.open || closing) return;
    closing = true;
    const finish = () => {
      clearTimeout(fallback);
      sheet.close();
      sheet.classList.remove("is-closing");
      sheet.style.transition = "";
      sheet.style.transform = "";
      detail.append(ticket);
      closing = false;
      hideTicket();
      const no = lastRow && JSON.parse(lastRow.dataset.receipt).receipt_no;
      const again = no && Array.from(results.querySelectorAll("a.row"))
        .find((row) => JSON.parse(row.dataset.receipt).receipt_no === no);
      if (again) again.focus({ preventScroll: true });
    };
    const fallback = setTimeout(finish, 400);
    if (instant || reducedMotion()) {
      finish();
    } else {
      sheet.classList.add("is-closing");
      sheet.style.transition = "transform 220ms cubic-bezier(0.32, 0.72, 0, 1)";
      sheet.style.transform = "translateY(100%)";
      sheet.addEventListener("transitionend", finish, { once: true });
    }
    // Take away the Back step that opening added, or tidy the address if there was none
    if (!fromBack) {
      if (pushedOpen) {
        pushedOpen = false;
        ignoreNextPop = true;
        history.back();
      } else {
        state.open = null;
        history.replaceState(snapshot(), "", urlFor());
      }
    }
  }

  $("#detail-close").addEventListener("click", () => closeSheet());
  sheet.addEventListener("cancel", (event) => {   // Escape
    event.preventDefault();
    closeSheet();
  });
  // A tap on the dimmed page above the sheet closes it
  sheet.addEventListener("click", (event) => {
    if (event.target !== sheet) return;
    const box = sheet.getBoundingClientRect();
    const outside = event.clientY < box.top || event.clientY > box.bottom || event.clientX < box.left || event.clientX > box.right;
    if (outside) closeSheet();
  });

  // Swipe down on the handle or the receipt's top to close, like any phone sheet.
  // A quick flick is enough; a slow drag has to pass a third of the way.
  let drag = null;
  function startDrag(event) {
    if (!sheet.open || event.button !== 0 || closing) return;
    if (event.target.closest("button, a")) return;
    drag = { y: event.clientY, t: performance.now(), dy: 0, id: event.pointerId, from: event.currentTarget };
    event.currentTarget.setPointerCapture(event.pointerId);
    sheet.style.transition = "none";
  }
  function moveDrag(event) {
    if (!drag || event.pointerId !== drag.id) return;
    const raw = event.clientY - drag.y;
    // Upwards it barely moves (it is already fully open), downwards it follows the finger
    drag.dy = raw < 0 ? raw * 0.15 : raw;
    sheet.style.transform = `translateY(${drag.dy}px)`;
  }
  function endDrag(event) {
    if (!drag || event.pointerId !== drag.id) return;
    const { dy, t } = drag;
    drag = null;
    const speed = dy / Math.max(1, performance.now() - t);   // pixels per millisecond
    if (dy > sheet.offsetHeight / 3 || (dy > 24 && speed > 0.45)) {
      closeSheet();
    } else {
      sheet.style.transition = "transform 260ms cubic-bezier(0.32, 0.72, 0, 1)";
      sheet.style.transform = "";
    }
  }
  for (const handle of [grab, ticket.querySelector(".ticket-head")]) {
    handle.addEventListener("pointerdown", startDrag);
    handle.addEventListener("pointermove", moveDrag);
    handle.addEventListener("pointerup", endDrag);
    handle.addEventListener("pointercancel", endDrag);
  }

  // Turning a tablet or resizing a window across the phone/computer line
  phone.addEventListener("change", () => {
    if (!phone.matches && sheet.open) {
      const receipt = state.receipt;
      closeSheet({ instant: true, fromBack: true });
      pushedOpen = false;
      if (receipt) show(receipt);
    } else if (phone.matches && state.receipt && !sheet.open) {
      hideTicket();
      history.replaceState(snapshot(), "", urlFor());
    } else if (!phone.matches) {
      showFirstIfNone();
    }
  });

  // ---------- Back and Forward ----------
  let ignoreNextPop = false;
  window.addEventListener("popstate", (event) => {
    if (ignoreNextPop) { ignoreNextPop = false; return; }
    const url = new URL(location.href);
    const q = (url.searchParams.get("q") || "").trim();
    const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
    const open = url.searchParams.get("open");

    if (!open && sheet.open) closeSheet({ fromBack: true });

    if (q !== state.q || page !== state.page) {
      input.value = q;
      syncClear();
      load(q, page);
    }
    if (open && open !== state.open) {
      const row = Array.from(results.querySelectorAll("a.row")).find((r) => JSON.parse(r.dataset.receipt).receipt_no === open);
      if (row) choose(row);
    }
    void event;
  });

  // ---------- Start ----------
  history.replaceState(snapshot(), "", urlFor());
  if (detail.dataset.opened) {
    try {
      show(JSON.parse(detail.dataset.opened), { initial: true });
    } catch {
      /* a bad ?open= value just shows the list */
    }
  }
  showFirstIfNone();
  syncClear();
})();
