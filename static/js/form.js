/* Form page: live receipt, field checks, sending, the signing moment and every
   state (empty, typing, error, sending, success, server error, no connection). */

(function () {
  "use strict";
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Same limits as the server checks (Isaac's receipts.py). Keep them in step.
  const MAX_NAME = 100;
  const MAX_REASON = 200;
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
  const backdrop = $("#sheet-backdrop");
  const announcer = $("#announcer");
  const out = (name) => receipt.querySelector(`[data-out="${name}"]`);

  const inputs = {
    name: $("#name"),
    amount: $("#amount"),
    reason: $("#reason"),
  };
  const categoryInputs = Array.from(form.querySelectorAll('input[name="category"]'));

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

  // ---------- Checks, shown once the person leaves a field ----------

  function selectedCategory() {
    const checked = categoryInputs.find((input) => input.checked);
    return checked ? { value: checked.value, key: checked.dataset.key } : null;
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
      return selectedCategory() ? "" : "Choose a category.";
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
    const box = field.querySelector(".input");
    if (box) box.classList.toggle("is-invalid", Boolean(message));
    if (inputs[name]) inputs[name].setAttribute("aria-invalid", message ? "true" : "false");
    error.textContent = message;
  }

  function checkField(name) {
    const message = checks[name]();
    showError(name, message);
    return message;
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
    $("#preview-sum").textContent = `GHS ${shown || "0.00"}`;

    const category = selectedCategory();
    const chip = out("category");
    chip.innerHTML = "";
    if (category) {
      chip.textContent = category.value;
    } else {
      const empty = document.createElement("span");
      empty.className = "is-empty";
      empty.textContent = "Not chosen";
      chip.append(empty);
    }
    receipt.dataset.category = category ? category.key : "other";
    panel.dataset.category = category ? category.key : "none";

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
    banner.classList.toggle("is-offline", kind === "offline");
    banner.querySelector("use").setAttribute("href", kind === "offline" ? "#i-offline" : "#i-alert");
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
  function applyServerError(status, body) {
    const detail = body && body.detail;
    if (Array.isArray(detail)) {
      let placed = false;
      for (const item of detail) {
        const field = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : null;
        if (field && checks[field]) {
          showError(field, item.msg || "Check this field.");
          placed = true;
        }
      }
      showBanner("Check the highlighted details", placed ? "The server could not accept some of them." : "The server could not accept the form.", "error");
      return;
    }
    if (typeof detail === "string" && status < 500) {
      showBanner("The receipt was not created", detail, "error");
      return;
    }
    showBanner("The receipt was not created", "Something went wrong on the server. Your details are still here: press Generate receipt to try again.", "error");
  }

  // ---------- Phone: the receipt sheet ----------

  const phone = window.matchMedia("(max-width: 899px)");

  function setSheet(open) {
    if (!phone.matches) open = false;
    preview.classList.toggle("is-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    backdrop.hidden = !open;
  }

  toggle.addEventListener("click", () => setSheet(!preview.classList.contains("is-open")));
  backdrop.addEventListener("click", () => setSheet(false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && preview.classList.contains("is-open")) {
      setSheet(false);
      toggle.focus();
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
    for (const el of [...Object.values(inputs), ...categoryInputs]) el.readOnly = on;
    categoryInputs.forEach((input) => { input.disabled = on && !input.checked; });
  }

  function showSigned(created, verified) {
    const no = created.receipt_no;
    receipt.classList.add("is-signed");
    out("badge").hidden = true;
    out("number-top").textContent = no;
    out("number").textContent = no;
    if (verified && verified.date) out("date").textContent = verified.date;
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
    result.querySelector('[data-result="number"]').textContent = no;
    result.querySelector('[data-result="summary"]').textContent =
      `Signed and saved for ${inputs.name.value.trim()}, GHS ${amountText}. The download is ready now.`;
    for (const link of [$("#download"), $("#download-sheet")]) {
      link.href = created.pdf_url;
      link.setAttribute("download", `${no}.pdf`);
    }
    $("#check-link").href = `/check/${encodeURIComponent(no)}`;
    $("#preview-actions").hidden = false;
    setProof("checking", "Checking the signature…");
    announcer.textContent = `Receipt ${no} created.`;
    if (!phone.matches) result.focus();
  }

  function setProof(state, text) {
    const proof = $("#result-proof");
    proof.dataset.state = state;
    proof.textContent = text;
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
    out("qr-slot").hidden = false;
    if (out("qr")) out("qr").remove();
    $("#preview-actions").hidden = true;
    result.hidden = true;
    composeForm.hidden = false;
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
        "The receipt was not sent. Check your internet connection, then press Generate receipt again. Your details are still here.", "offline");
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (sending) return;   // a second click while sending does nothing

    for (const name of Object.keys(checks)) touched.add(name);
    const failed = Object.keys(checks).filter((name) => checkField(name));
    if (failed.length) {
      const first = failed[0] === "category" ? categoryInputs[0] : inputs[failed[0]];
      first.focus();
      return;
    }

    hideBanner();
    if (!navigator.onLine) {
      networkProblem();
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
      if (!response.ok || !body || !body.receipt_no) {
        run.stop();
        setSending(false);
        setSheet(false);
        applyServerError(response.status, body);
        return;
      }
      created = body;
    } catch (error) {
      run.stop();
      setSending(false);
      setSheet(false);
      networkProblem(error);
      return;
    }

    // The receipt exists: show the download straight away, then confirm the signature.
    setSending(false);
    const amountText = formatPesewas(amount.pesewas);
    showResult(created, amountText);

    let verified = null;
    try {
      const { response, body } = await fetchJSON(`/verify/${encodeURIComponent(created.receipt_no)}`);
      if (response.ok && body) verified = body;
    } catch (error) {
      verified = null;
    }

    if (verified && verified.valid === true) {
      await run.finish("signed", () => showSigned(created, verified));
      setProof("valid", "Signature checked: this receipt is genuine.");
    } else if (verified && verified.valid === false) {
      await run.finish("broken", () => showSigned(created, verified));
      setProof("invalid", "Saved, but the signature did not check out. Don’t hand this receipt out; tell the team.");
    } else {
      run.stop();
      showSigned(created, null);
      setProof("unknown", "Saved, but the signature could not be checked just now. Use “Check it like a customer” to try again.");
    }
  }

  // ---------- Wiring ----------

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

  categoryInputs.forEach((input) => input.addEventListener("change", () => {
    updatePreview();
    touched.add("category");
    checkField("category");
  }));

  // Warn before leaving with details typed but not yet sent, or while sending.
  window.addEventListener("beforeunload", (event) => {
    const typed = Object.values(inputs).some((input) => input.value.trim());
    if (sending || (!composeForm.hidden && typed)) {
      event.preventDefault();
      event.returnValue = "";
    }
  });

  form.addEventListener("submit", submit);
  $("#create-another").addEventListener("click", resetAll);

  new ResizeObserver(fitPaper).observe(paper);
  out("date").textContent = todayISO();
  updatePreview();
  fitPaper();
})();
