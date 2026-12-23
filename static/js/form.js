/* Form page: live receipt, field checks, sending, the signing moment and every
   state (empty, typing, error, sending, success, server error, no connection). */

(function () {
  "use strict";
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Same limits as the server checks (Isaac's receipts.py). Keep them in step.
  const MAX_NAME = 100;
  const MAX_REASON = 200;
  const MAX_CATEGORY = 50;
  const MAX_PESEWAS = 99999999999;   // GHS 999,999,999.99
  const TIMEOUT_MS = 15000;

  const $ = (sel, root = document) => root.querySelector(sel);
  const form = $("#receipt-form");
  const composeForm = $("#compose-form");
  const panel = $(".panel");
  const preview = $("#preview");
  const receipt = $(".receipt.is-preview");
  const paper = $("#paper");
  const paperScale = $("#paper-scale");
  const seal = $("#seal");
  const generate = $("#generate");
  const generateLabel = $("#generate-label");
  const banner = $("#banner");
  const result = $("#result");
  const toggle = $("#preview-toggle");
  const pill = $("#preview-pill");
  const sheetTitle = $("#preview-title");
  const backdrop = $("#sheet-backdrop");
  const compose = $(".compose");
  const topbar = $(".topbar");
  const announcer = $("#announcer");
  const out = (name) => receipt.querySelector(`[data-out="${name}"]`);

  const inputs = {
    name: $("#name"),
    amount: $("#amount"),
    reason: $("#reason"),
  };
  const categoryInputs = Array.from(form.querySelectorAll('input[name="category"]'));
  const otherField = $("#other-field");
  const otherInput = $("#category-other");

  // Share buttons (share.js): the phone's own share sheet with the PDF in it
  const shares = [
    NaloShare.attach($("#share"), $("#share-options")),
    NaloShare.attach($("#share-sheet"), $("#share-options-sheet")),
  ];
  const actionPairs = [[$("#share"), $("#download")], [$("#share-sheet"), $("#download-sheet")]];
  // Download buttons (share.js): "Preparing PDF…" at once, then "Downloaded"
  const downloads = [NaloShare.attachDownload($("#download")), NaloShare.attachDownload($("#download-sheet"))];

  let sending = false;     // stops a second click making a second receipt
  let run = null;          // the current signing animation
  const touched = new Set();

  // ---------- Amount: accept "1,200.50", "GHS 200", "200"; send "1200.50" ----------

  function parseAmount(raw) {
    let text = raw.trim().replace(/^(GHS|GH₵|₵)\s*/i, "").replace(/[\s,]/g, "");
    if (text === "") return { error: "Enter the amount received." };
    if (text.startsWith(".")) text = "0" + text;
    if (/^\d*\.\d{3,}$/.test(text)) return { error: "Use at most two decimal places, like 200.50." };
    if (!/^\d+(\.\d{0,2})?$/.test(text)) return { error: "Enter the amount in numbers, like 200 or 1,200.50." };
    const [whole, part = ""] = text.split(".");
    const pesewas = Number(whole) * 100 + Number(part.padEnd(2, "0"));
    if (pesewas <= 0) return { error: "The amount must be more than GHS 0.00." };
    if (pesewas > MAX_PESEWAS) return { error: "The largest amount is GHS 999,999,999.99." };
    return { pesewas, text: `${Math.floor(pesewas / 100)}.${String(pesewas % 100).padStart(2, "0")}` };
  }

  function formatPesewas(pesewas) {
    const whole = Math.floor(pesewas / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return `${whole}.${String(pesewas % 100).padStart(2, "0")}`;
  }

  // The amount in words, as receipt books write it: 120050 pesewas becomes
  // "One thousand two hundred Ghana cedis and fifty pesewas". The PDF does the
  // same in receipt.html (amount_in_words); keep the two in step.
  // words:start
  const ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
  const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
  function sayUnder1000(x) {
    const h = Math.floor(x / 100), r = x % 100;
    const two = r < 20 ? ONES[r] : TENS[Math.floor(r / 10)] + (r % 10 ? `-${ONES[r % 10]}` : "");
    return [h ? `${ONES[h]} hundred` : "", h && r ? "and" : "", r ? two : ""].filter(Boolean).join(" ");
  }
  function sayNumber(n) {
    const m = Math.floor(n / 1e6), t = Math.floor(n / 1000) % 1000, u = n % 1000;
    const parts = [];
    if (m) parts.push(`${sayUnder1000(m)} million`);
    if (t) parts.push(`${sayUnder1000(t)} thousand`);
    if (u && (m || t) && u < 100) parts.push(`and ${sayUnder1000(u)}`);
    else if (u) parts.push(sayUnder1000(u));
    return parts.join(" ");
  }
  function amountInWords(pesewas) {
    const cedis = Math.floor(pesewas / 100), small = pesewas % 100;
    let said = cedis ? `${sayNumber(cedis)} Ghana ${cedis === 1 ? "cedi" : "cedis"}` : "";
    if (small) said += `${cedis ? " and " : ""}${sayNumber(small)} ${small === 1 ? "pesewa" : "pesewas"}`;
    return said.charAt(0).toUpperCase() + said.slice(1);
  }
  // words:end

  // "2026-12-22" becomes "22 DEC 2026" for the stamp, like a date stamper prints it
  const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const stampDate = (iso) => {
    const [y, m, d] = String(iso).split("-");
    return d ? `${d} ${MONTHS[Number(m) - 1]} ${y}` : "";
  };

  // ---------- Checks, shown once the person leaves a field ----------

  const otherChosen = () => categoryInputs.some((input) => input.checked && input.dataset.key === "other");

  // The category that will be sent. With "Other" it is what they typed; if that is
  // one of our own names ("airtime"), it becomes that tile ("Airtime"), so the
  // preview and the PDF give it the same colour.
  function selectedCategory() {
    const checked = categoryInputs.find((input) => input.checked);
    if (!checked) return null;
    if (checked.dataset.key !== "other") return { value: checked.value, key: checked.dataset.key, typed: null };
    const typed = otherInput.value.trim().replace(/\s+/g, " ");
    const known = categoryInputs.find((input) => input.dataset.key !== "other" && input.value.toLowerCase() === typed.toLowerCase());
    return known ? { value: known.value, key: known.dataset.key, typed } : { value: typed, key: "other", typed };
  }

  const checks = {
    name() {
      const value = inputs.name.value.trim();
      if (!value) return "Enter the name of the person who paid.";
      if (value.length > MAX_NAME) return `Use ${MAX_NAME} characters or fewer. This has ${value.length}.`;
      return "";
    },
    amount() {
      return parseAmount(inputs.amount.value).error || "";
    },
    category() {
      const category = selectedCategory();
      if (!category) return "Choose a category.";
      if (category.typed === "") return "Type the category, or choose one above.";
      if (category.typed && category.typed.length > MAX_CATEGORY) return `Use ${MAX_CATEGORY} characters or fewer. This has ${category.typed.length}.`;
      return "";
    },
    reason() {
      const value = inputs.reason.value.trim();
      if (!value) return "Say what the payment is for.";
      if (value.length > MAX_REASON) return `Shorten this by ${value.length - MAX_REASON} characters. The limit is ${MAX_REASON}.`;
      return "";
    },
  };

  function showError(name, message) {
    const field = form.querySelector(`[data-field="${name}"]`);
    const error = $(`#${name}-error`);
    field.classList.toggle("has-error", Boolean(message));
    // For the category, the problem is either the tiles (none chosen) or the typed text.
    const all = inputs[name] ? [inputs[name]] : [...categoryInputs, otherInput];
    const bad = !message ? [] : inputs[name] ? [inputs[name]] : otherChosen() ? [otherInput] : categoryInputs;
    for (const input of all) input.setAttribute("aria-invalid", String(bad.includes(input)));
    const box = field.querySelector(".input");
    if (box) box.classList.toggle("is-invalid", bad.includes(box.querySelector("input, textarea")));
    error.textContent = message;
  }

  // Bring a field fully into view, label included, then put the cursor in it.
  function focusField(name) {
    const target = name !== "category" ? inputs[name]
      : otherChosen() ? otherInput
      : (categoryInputs.find((input) => input.checked) || categoryInputs[0]);
    const field = form.querySelector(`[data-field="${name}"]`);
    field.scrollIntoView({ block: "center", behavior: reduceMotion ? "auto" : "smooth" });
    target.focus({ preventScroll: true });
  }

  function checkField(name) {
    const message = checks[name]();
    showError(name, message);
    return message;
  }

  // ---------- The background answers: category glow and the signing wave ----------
  // (the layers are in partials/field.html, the look in app.css)

  const fieldGlow = $("#field-glow");
  const fieldWave = $("#field-wave");
  let glowKey = "none";
  let glowTimer = 0;

  // Pick USSD and an orange warmth comes into the colour behind the page. The
  // colour is changed only while the glow is faded out, so it is never redrawn
  // while visible. "Other" and no choice have no glow.
  function setGlow(key) {
    if (!fieldGlow || key === glowKey) return;
    glowKey = key;
    clearTimeout(glowTimer);
    const colour = key === "none" || key === "other"
      ? ""
      : getComputedStyle(document.documentElement).getPropertyValue(`--cat-${key}`).trim();
    const fadeIn = () => {
      if (!colour) return;
      fieldGlow.style.setProperty("--glow", colour);
      fieldGlow.classList.add("is-on");
    };
    if (fieldGlow.classList.contains("is-on")) {
      fieldGlow.classList.remove("is-on");
      glowTimer = setTimeout(fadeIn, 400);   // fade out, swap unseen, fade in
    } else {
      fadeIn();
    }
  }

  // When the seal closes, one ring of light goes out from the receipt across the
  // colour, once (1.1s, while nothing waits on it). Not with reduce motion, and
  // not on phones: there the receipt sheet covers the colour, so nobody would see
  // it, and the phone would still have to draw a layer about 4000px square.
  function waveFrom(el) {
    if (!fieldWave || reduceMotion || phone.matches) return;
    const box = el.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    // half the square = distance from the receipt to the window's farthest corner
    const half = Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)));
    fieldWave.style.cssText = `left:${Math.round(x - half)}px;top:${Math.round(y - half)}px;width:${half * 2}px;height:${half * 2}px`;
    fieldWave.hidden = false;
    fieldWave.classList.remove("is-going");
    void fieldWave.offsetWidth;   // restarts the pulse if one is still running
    fieldWave.classList.add("is-going");
  }
  if (fieldWave) {
    fieldWave.addEventListener("animationend", () => {
      fieldWave.classList.remove("is-going");
      fieldWave.hidden = true;   // gone when not in use, so it costs nothing
    });
  }

  // ---------- The live receipt ----------

  function setText(el, text, placeholder) {
    el.textContent = text || placeholder;
    el.classList.toggle("is-empty", !text);
  }

  function updatePreview() {
    setText(out("name"), inputs.name.value.trim(), "Name of the person who paid");
    setText(out("reason"), inputs.reason.value.trim(), "What the payment is for");

    const amount = parseAmount(inputs.amount.value);
    const shown = amount.pesewas ? formatPesewas(amount.pesewas) : "";
    setText(out("amount"), shown, "0.00");
    out("amount").parentElement.style.setProperty("--amount-len", shown.length || 4);   // phone sheet sizing
    out("amount").parentElement.dataset.size = shown.length > 12 ? "s" : shown.length > 10 ? "m" : "l";   // same steps as the PDF
    setText(out("words"), amount.pesewas ? amountInWords(amount.pesewas) : "", "The amount in words");
    $("#preview-sum").textContent = `GHS ${shown || "0.00"}`;   // no line break inside an amount
    fillPill();

    const category = selectedCategory();
    otherField.hidden = !otherChosen();
    const chip = out("category");
    chip.innerHTML = "";
    if (category && category.value) {
      chip.textContent = category.value;
    } else {
      const empty = document.createElement("span");
      empty.className = "is-empty";
      empty.textContent = category ? "Other: type it" : "Not chosen";
      chip.append(empty);
    }
    receipt.dataset.category = category ? category.key : "other";
    panel.dataset.category = category ? category.key : "none";
    setGlow(panel.dataset.category);

    const used = inputs.reason.value.trim().length;
    $("#reason-used").textContent = used;
    const counter = $("#reason-count");
    counter.classList.toggle("is-near", used > MAX_REASON - 20 && used <= MAX_REASON);
    counter.classList.toggle("is-over", used > MAX_REASON);
  }

  function todayISO() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  // Fit the A4 receipt into whatever width the preview has.
  function fitPaper() {
    const width = paper.clientWidth;
    if (width) paperScale.style.setProperty("--paper-scale", (width / paperScale.offsetWidth).toFixed(4));
  }

  // ---------- Banner for server and connection problems ----------

  function showBanner(title, text, kind) {
    banner.hidden = false;
    banner.classList.toggle("is-offline", kind === "offline" || kind === "welcome");   // the calm grey look
    banner.querySelector("use").setAttribute("href", { offline: "#i-offline", welcome: "#i-check" }[kind] || "#i-alert");
    $("#banner-title").textContent = title;
    $("#banner-text").textContent = text;
    // It sits under the button, so bring it into view if it landed below the fold.
    // (On phones the receipt sheet covers the bottom; scroll-padding keeps it clear.)
    banner.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
  }

  function hideBanner() {
    banner.hidden = true;
  }

  // FastAPI's own errors send detail as a list; ours send a sentence.
  // Returns the first field the server pointed at, so the page can take the person there.
  function applyServerError(status, body) {
    const detail = body && body.detail;
    if (Array.isArray(detail)) {
      let first = null;
      for (const item of detail) {
        const field = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : null;
        if (field && checks[field]) {
          // Our own plain sentence if this page can tell what is wrong; FastAPI's
          // wording ("Input should be a valid decimal") is for programmers.
          showError(field, checks[field]() || "The server did not accept this. Check it and try again.");
          touched.add(field);
          first = first || field;
        }
      }
      showBanner("Check the highlighted details", first ? "The server could not accept some of them." : "The server could not accept the form.", "error");
      return first;
    }
    if (typeof detail === "string" && status < 500) {
      showBanner("The receipt was not created", detail, "error");
      return;
    }
    showBanner("The receipt was not created", "Something went wrong on the server. Your details are still here: press Generate receipt to try again.", "error");
    return null;
  }

  // ---------- Phone: the receipt sheet ----------

  const phone = window.matchMedia("(max-width: 899px)");

  // The sheet's title, and the pill's: "Receipt preview", "Making it happen…", "Receipt NALO-0001".
  // While a receipt is being signed or is signed, the pill shows its number instead of the name.
  let titleFixed = false;
  function setTitle(text) {
    sheetTitle.textContent = text;
    titleFixed = text !== "Receipt preview";
    fillPill();
  }

  // The pill is a tiny receipt. Its bold line is the amount, or the name until
  // there is an amount; the small line is the name, or the receipt number once
  // NALO is signing it. On a phone it waits off screen until there is something
  // to show, so an empty form has the whole screen.
  function fillPill() {
    const name = inputs.name.value.trim();
    const pesewas = parseAmount(inputs.amount.value).pesewas;
    const sum = pesewas ? `GHS ${formatPesewas(pesewas)}` : name;
    $("#pill-title").textContent = titleFixed ? sheetTitle.textContent : pesewas && name ? name : "Receipt preview";
    setText($("#pill-sum"), sum, "Fills in as you type");
    pill.classList.toggle("is-waiting", !(titleFixed || name || pesewas));
  }

  function setSheet(open) {
    if (!phone.matches) open = false;
    const focusInSheet = preview.contains(document.activeElement);
    preview.classList.toggle("is-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    pill.setAttribute("aria-expanded", String(open));
    backdrop.hidden = !open;
    // While the sheet covers the page, only the sheet can be used, by keyboard
    // and screen reader too. Focus moves into the sheet instead of getting lost,
    // and back to the pill when the sheet closes.
    compose.inert = open;
    topbar.inert = open;
    if (open && !focusInSheet) toggle.focus({ preventScroll: true });
    if (!open && focusInSheet && phone.matches) pill.focus({ preventScroll: true });
  }

  // Tap the bar to open or close it, or drag it with a finger. A quick flick is
  // enough; a slow drag has to go past 64px.
  let drag = null;
  let dragged = false;
  toggle.addEventListener("pointerdown", (event) => {
    if (!phone.matches || !event.isPrimary || event.button !== 0) return;
    drag = { y: event.clientY, time: performance.now(), open: preview.classList.contains("is-open"), moved: false, closed: 0 };
    dragged = false;
  });
  toggle.addEventListener("pointermove", (event) => {
    if (!drag) return;
    const dy = event.clientY - drag.y;
    if (!drag.moved) {
      if (Math.abs(dy) < 8) return;
      drag.moved = true;
      drag.closed = preview.offsetHeight;   // measured once per drag: closed is fully below the screen
      try { toggle.setPointerCapture(event.pointerId); } catch (error) { /* pointer already gone */ }
      preview.classList.add("is-dragging");
    }
    const y = Math.min(Math.max((drag.open ? 0 : drag.closed) + dy, 0), drag.closed);
    preview.style.transform = `translateY(${y}px)`;
  });
  function endDrag(event) {
    if (!drag) return;
    const { moved, y, time, open } = drag;
    drag = null;
    if (!moved) return;   // a plain tap: the click handler opens or closes it
    dragged = true;
    preview.classList.remove("is-dragging");
    preview.style.transform = "";
    const dy = event.clientY - y;
    const speed = dy / Math.max(performance.now() - time, 1);   // px per ms
    if (dy < -64 || speed < -0.3) setSheet(true);
    else if (dy > 64 || speed > 0.3) setSheet(false);
    else setSheet(open);
  }
  toggle.addEventListener("pointerup", endDrag);
  toggle.addEventListener("pointercancel", endDrag);

  toggle.addEventListener("click", () => {
    if (dragged) { dragged = false; return; }   // the drag already decided
    setSheet(!preview.classList.contains("is-open"));
  });
  backdrop.addEventListener("click", () => setSheet(false));
  pill.addEventListener("click", () => setSheet(true));

  // On a touch screen the pill steps aside while the keyboard is up, so the
  // fields get the whole screen; it comes back, with the new amount, when they finish.
  const touchScreen = window.matchMedia("(pointer: coarse)");
  const typesText = (el) => !!el && el.matches && el.matches('input:not([type="radio"]):not([type="checkbox"]), textarea');
  form.addEventListener("focusin", (event) => {
    if (touchScreen.matches && typesText(event.target)) document.body.classList.add("is-typing");
  });
  form.addEventListener("focusout", () => {
    // Moving from one box to the next keeps the keyboard up: wait a moment before deciding
    setTimeout(() => {
      if (!typesText(document.activeElement)) document.body.classList.remove("is-typing");
    }, 150);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && preview.classList.contains("is-open")) {
      setSheet(false);
    }
  });
  phone.addEventListener("change", () => { setSheet(false); fitPaper(); });

  // ---------- States ----------

  function setSending(on) {
    sending = on;
    document.body.classList.toggle("is-sending", on);
    generate.disabled = on;
    generate.setAttribute("aria-busy", String(on));
    generateLabel.textContent = on ? "Making it happen…" : "Generate receipt";
    if (on) setTitle("Making it happen…");   // on phones the button is behind the sheet
    for (const el of [...Object.values(inputs), ...categoryInputs, otherInput]) el.readOnly = on;
    categoryInputs.forEach((input) => { input.disabled = on && !input.checked; });
  }

  function showSigned(created, verified) {
    const no = created.receipt_no;
    receipt.classList.add("is-signed");
    out("badge").hidden = true;
    out("number-top").textContent = no;
    out("number").textContent = no;
    if (verified && verified.date) {
      out("date").textContent = verified.date;
      out("stamp-date").textContent = stampDate(verified.date);
    }
    const slot = out("qr-slot");
    const qr = document.createElement("img");
    qr.dataset.out = "qr";
    qr.src = `/qr/${encodeURIComponent(no)}.svg`;
    qr.alt = `QR code to verify receipt ${no}`;
    qr.width = 132;
    qr.height = 132;
    slot.hidden = true;
    slot.after(qr);
  }

  function showResult(created, amountText) {
    const no = created.receipt_no;
    composeForm.hidden = true;
    result.hidden = false;
    result.querySelector('[data-result="summary"]').textContent =
      `Signed and saved for ${inputs.name.value.trim()}, GHS ${amountText}. The download is ready now.`;
    // Share and Download get the receipt now, and the PDF starts coming in the
    // background, so it is ready by the time anyone taps either.
    const shared = { receipt_no: no, code: created.code, name: inputs.name.value.trim(), amount: amountText };
    $("#check-link").href = NaloShare.checkPath(shared);   // exactly what the customer's QR code opens
    for (const share of shares) share.set(shared);
    for (const download of downloads) download.set(shared);
    $("#preview-actions").hidden = false;
    setTitle(`Receipt ${no}`);
    setProof(no, "checking", "Checking the signature…");
    announcer.textContent = `Receipt ${no} created.`;
    if (phone.matches) $(NaloShare.shareFirst ? "#share-sheet" : "#download-sheet").focus({ preventScroll: true });
    else result.focus();
  }

  // The headline, the round mark and the proof line follow the signature check:
  // "saved" while checking, "ready" with the check mark only once it is confirmed.
  function setProof(no, state, text) {
    const number = document.createElement("span");
    number.className = "tnum";
    number.dataset.result = "number";
    number.textContent = no;
    const ending = { valid: " is ready", invalid: " is not safe to hand out" }[state] || " saved";
    $("#result-title").replaceChildren("Receipt ", number, ending);
    result.dataset.state = state;
    $("#result-mark use").setAttribute("href", state === "invalid" ? "#i-alert" : "#i-check");
    for (const proof of document.querySelectorAll("[data-proof]")) {
      proof.dataset.state = state;
      proof.textContent = text;
    }
    // Share leads on phones, Download on computers. A receipt that failed its
    // check should not look like the obvious next step, so then neither leads.
    for (const [shareButton, link] of actionPairs) {
      if (state === "invalid") {
        for (const el of [shareButton, link]) { el.classList.remove("btn-primary"); el.classList.add("btn-ghost"); }
      } else {
        NaloShare.rank(shareButton, link);
      }
    }
  }

  function resetAll() {
    if (run) { run.clear(); run = null; }
    form.reset();
    touched.clear();
    for (const name of Object.keys(checks)) showError(name, "");
    hideBanner();
    receipt.classList.remove("is-signed");
    seal.dataset.state = "empty";
    out("badge").hidden = false;
    out("number-top").textContent = "";
    out("number").innerHTML = '<span class="is-empty">Given when signed</span>';
    out("date").textContent = todayISO();
    out("stamp-date").textContent = stampDate(todayISO());
    receipt.classList.remove("is-paid");
    pill.classList.remove("is-signed");
    out("qr-slot").hidden = false;
    if (out("qr")) out("qr").remove();
    $("#preview-actions").hidden = true;
    for (const share of shares) share.clear();
    result.hidden = true;
    composeForm.hidden = false;
    setTitle("Receipt preview");
    setSheet(false);
    updatePreview();
    inputs.name.focus();
  }

  // ---------- Sending ----------

  async function fetchJSON(url, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      const body = await response.json().catch(() => null);
      return { response, body };
    } finally {
      clearTimeout(timer);
    }
  }

  function networkProblem(error) {
    if (error && error.name === "AbortError") {
      showBanner("The server took too long to answer",
        "The receipt may or may not have been created. Check the latest receipt number before trying again, so you don’t make it twice.", "offline");
    } else {
      showBanner("No connection",
        "We couldn’t reach the server. Your details are still here: check your internet, then press Generate receipt again. If the connection dropped while sending, look in History first, so you don’t make it twice.", "offline");
    }
  }

  // ---------- No internet: wait, then send by itself ----------
  // Only when the phone already knows there is no connection, so nothing has been
  // sent. A send that fails half-way is never repeated by itself, because it might
  // have reached the server (see networkProblem). Changing any detail, or Cancel,
  // stops the wait, so what is sent is always what they last checked and pressed.
  let queued = false;
  function setQueued(on, quiet) {
    if (queued === on) return;
    queued = on;
    document.body.classList.toggle("is-queued", on);
    generateLabel.textContent = on ? "Waiting for internet…" : "Generate receipt";
    if (quiet) return;
    announcer.textContent = on
      ? "No internet. Your receipt will be made as soon as you’re connected."
      : "Stopped waiting. Nothing was sent.";
  }
  window.addEventListener("online", () => {
    if (!queued) return;
    setQueued(false, true);
    form.requestSubmit();
  });
  $("#net-cancel").addEventListener("click", () => {
    setQueued(false);
    generate.focus({ preventScroll: true });
  });
  form.addEventListener("input", () => setQueued(false, true));

  async function submit(event) {
    event.preventDefault();
    if (sending) return;   // a second click while sending does nothing

    for (const name of Object.keys(checks)) touched.add(name);
    const failed = Object.keys(checks).filter((name) => checkField(name));
    if (failed.length) {
      focusField(failed[0]);
      return;
    }

    hideBanner();
    if (navigator.onLine === false) {
      setQueued(true);
      return;
    }

    const amount = parseAmount(inputs.amount.value);
    const payload = {
      name: inputs.name.value.trim(),
      amount: amount.text,                 // "1200.50", never "1,200.50"
      category: selectedCategory().value,
      reason: inputs.reason.value.trim(),
    };

    setSending(true);
    if (phone.matches) setSheet(true);
    if (run) run.clear();
    run = NaloSeal.start(paper, seal);

    let created;
    try {
      const { response, body } = await fetchJSON("/receipts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (response.status === 401) {   // signed out: nothing was made. Keep the details, sign in, come back
        sendFailed();
        keepDraft();
        NaloSession.signInAgain();
        return;
      }
      if (!response.ok || !body || !body.receipt_no) {
        sendFailed();
        const field = applyServerError(response.status, body);
        if (field) focusField(field); else generate.focus({ preventScroll: true });
        return;
      }
      created = body;
    } catch (error) {
      sendFailed();
      networkProblem(error);
      generate.focus({ preventScroll: true });
      return;
    }

    // The receipt exists: show the download straight away, then confirm the signature.
    setSending(false);
    const amountText = formatPesewas(amount.pesewas);
    showResult(created, amountText);

    let verified = null;
    try {
      const { response, body } = await fetchJSON(NaloShare.verifyPath(created));
      if (response.ok && body) verified = body;
    } catch (error) {
      verified = null;
    }

    const no = created.receipt_no;
    if (verified && verified.valid === true) {
      // The PAID stamp goes on only now, in the same moment the seal closes
      await run.finish("signed", () => {
        showSigned(created, verified);
        receipt.classList.add("is-paid");
        pill.classList.add("is-signed");
        waveFrom(paper);
      });
      setProof(no, "valid", "Signature checked: this receipt is genuine.");
    } else if (verified && verified.valid === false) {
      await run.finish("broken", () => showSigned(created, verified));
      setProof(no, "invalid", "Saved, but the signature did not check out. Don’t hand this receipt out; tell the team.");
    } else {
      run.stop();
      showSigned(created, null);
      setProof(no, "unknown", "Saved, but the signature could not be checked just now. Use “Check it like a customer” to try again.");
    }
  }

  // Sending failed: the line stops where it got to, the form comes back as it was.
  function sendFailed() {
    run.stop();
    setSending(false);
    setTitle("Receipt preview");
    setSheet(false);
  }

  // ---------- Signed out half-way: keep what was typed ----------
  // Only in this tab's own memory (sessionStorage), and only until the page is back.
  const DRAFT = "nalo-draft";
  let leaving = false;   // going to sign in on purpose: no "leave this page?" question
  function keepDraft() {
    const picked = categoryInputs.find((input) => input.checked);
    try {
      sessionStorage.setItem(DRAFT, JSON.stringify({
        name: inputs.name.value, amount: inputs.amount.value, reason: inputs.reason.value,
        key: picked ? picked.dataset.key : "", other: otherInput.value,
      }));
      leaving = true;
    } catch { /* no storage: the browser asks before leaving, as usual */ }
  }
  function bringBackDraft() {
    let draft = null;
    try {
      draft = JSON.parse(sessionStorage.getItem(DRAFT));
      sessionStorage.removeItem(DRAFT);
    } catch { /* nothing kept */ }
    if (!draft) return false;
    for (const name of Object.keys(inputs)) inputs[name].value = draft[name] || "";
    otherInput.value = draft.other || "";
    const tile = categoryInputs.find((input) => input.dataset.key === draft.key);
    if (tile) tile.checked = true;
    return true;
  }

  // ---------- Wiring ----------

  // The amount box takes only what an amount can hold: digits, commas and one dot.
  // Anything else is dropped as it is typed or pasted ("GHS 1,200.50" pasted
  // becomes "1,200.50"), the cursor stays where it was, and the hint says why for
  // a moment. Phones open their number pad because of inputmode="decimal".
  // Added before the listeners below, so the preview only ever sees clean text.
  const amountHint = $("#amount-hint");
  const amountHintText = amountHint.textContent;
  let hintTimer = 0;
  function amountChars(text) {
    let dot = false;
    let kept = "";
    for (const ch of text) {
      if ((ch >= "0" && ch <= "9") || ch === ",") kept += ch;
      else if (ch === "." && !dot) { kept += ch; dot = true; }
    }
    return kept;
  }
  function cleanAmount() {
    const el = inputs.amount;
    const raw = el.value;
    const clean = amountChars(raw);
    if (clean === raw) return;
    const caret = amountChars(raw.slice(0, el.selectionStart ?? raw.length)).length;
    el.value = clean;
    el.setSelectionRange(caret, caret);
    if (!amountHint.classList.contains("is-nudged")) announcer.textContent = "Numbers only in the amount.";
    amountHint.textContent = "Numbers only here, like 200 or 1,200.50";
    amountHint.classList.add("is-nudged");
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => {
      amountHint.textContent = amountHintText;
      amountHint.classList.remove("is-nudged");
    }, 2400);
  }
  inputs.amount.addEventListener("input", (event) => { if (!event.isComposing) cleanAmount(); });
  inputs.amount.addEventListener("compositionend", () => {
    cleanAmount();
    updatePreview();
  });

  for (const [name, input] of Object.entries(inputs)) {
    input.addEventListener("input", () => {
      updatePreview();
      if (touched.has(name)) checkField(name);   // once shown, errors update as they type
    });
    input.addEventListener("blur", () => {
      if (sending) return;
      if (input.value.trim() === "" && !touched.has(name)) return;   // don't scold an untouched field
      touched.add(name);
      checkField(name);
    });
  }

  // Tidy the amount when they leave it: "1200.5" becomes "1,200.50". Invalid text is left alone.
  inputs.amount.addEventListener("blur", () => {
    const amount = parseAmount(inputs.amount.value);
    if (amount.pesewas) inputs.amount.value = formatPesewas(amount.pesewas);
  });

  // Chose "Other" with a tap or click: put the cursor straight in the box to type.
  // With the keyboard, don't: arrow keys must keep moving between the tiles.
  let pickedByPointer = false;
  $(".tiles").addEventListener("pointerdown", () => { pickedByPointer = true; });
  categoryInputs.forEach((input) => input.addEventListener("change", () => {
    updatePreview();
    if (input.dataset.key === "other" && input.checked) {
      if (pickedByPointer) otherInput.focus();
      if (!otherInput.value.trim()) { pickedByPointer = false; showError("category", ""); return; }   // not typed yet: no scolding
    }
    pickedByPointer = false;
    touched.add("category");
    checkField("category");
  }));
  otherInput.addEventListener("input", () => {
    updatePreview();
    if (touched.has("category")) checkField("category");
  });
  otherInput.addEventListener("blur", () => {
    if (sending || !otherChosen()) return;
    touched.add("category");
    checkField("category");
  });

  // Warn before leaving with details typed but not yet sent, or while sending.
  window.addEventListener("beforeunload", (event) => {
    const typed = [...Object.values(inputs), otherInput].some((input) => input.value.trim());
    if (!leaving && (sending || (!composeForm.hidden && typed))) {
      event.preventDefault();
      event.returnValue = "";
    }
  });

  // Enter works like on a paper form: it moves to the next box that still needs
  // something (the phone keyboard's key says "next"), and only sends once all is
  // filled in. Cmd+Enter (Ctrl+Enter on Windows) sends from anywhere, even the reason box.
  const fieldOf = (el) => el === inputs.name ? "name" : el === inputs.amount ? "amount"
    : (el === otherInput || categoryInputs.includes(el)) ? "category" : null;
  form.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing || sending) return;
    if (event.metaKey || event.ctrlKey) {
      event.preventDefault();
      if (form.requestSubmit) form.requestSubmit(generate); else generate.click();
      return;
    }
    const current = fieldOf(event.target);
    if (!current) return;   // the reason box keeps Enter for a new line
    const next = ["name", "amount", "category", "reason"].find((name) => checks[name]());
    if (!next) return;      // everything is filled in: Enter sends
    event.preventDefault();
    if (next === current) {
      touched.add(current);
      checkField(current);
    } else {
      focusField(next);
    }
  });

  form.addEventListener("submit", submit);
  $("#create-another").addEventListener("click", resetAll);
  $("#create-another-sheet").addEventListener("click", resetAll);

  new ResizeObserver(fitPaper).observe(paper);
  out("date").textContent = todayISO();
  out("stamp-date").textContent = stampDate(todayISO());
  // Back from the customer's check page. The browser usually kept this page as it was. If it
  // didn't, the form would be empty and the new receipt look lost, so open it in History.
  const MADE = "nalo-just-made";
  $("#check-link").addEventListener("click", () => {
    try { sessionStorage.setItem(MADE, new URL($("#check-link").href).pathname.split("/").pop()); } catch { /* no storage: fine */ }
  });
  const forgetMade = () => {
    try { const no = sessionStorage.getItem(MADE); sessionStorage.removeItem(MADE); return no; } catch { return null; }
  };
  window.addEventListener("pageshow", (event) => { if (event.persisted) forgetMade(); });
  const made = forgetMade();
  if (made && performance.getEntriesByType("navigation")[0]?.type === "back_forward") {
    location.replace(`/history?open=${encodeURIComponent(made)}`);
    return;
  }

  const cameBack = bringBackDraft();
  updatePreview();
  fitPaper();
  // After the preview, so the page already leaves room for the floating receipt button
  if (cameBack) {
    requestAnimationFrame(() => showBanner("You’re signed in",
      "Your details have been kept. Press Generate receipt to continue.", "welcome"));
  }
})();
