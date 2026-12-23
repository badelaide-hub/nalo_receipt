/* Share and Download a receipt. Share: the phone's or Mac's own share sheet with
   the PDF file in it, or, where the browser can't do that, a row of WhatsApp /
   Email / Copy link. Download: answers the tap at once and never saves twice.
   Used by the form page and the History page:

     const share = NaloShare.attach(button, optionsPanel);
     const download = NaloShare.attachDownload(link);
     share.set(receipt); download.set(receipt);   // { receipt_no, name, amount, code }

   Every link carries the receipt's secret code (signing.py), so a customer can open
   that one receipt without signing in, and nobody can guess their way to another.

   Why the PDF is fetched early: the server takes about a second and a half to
   make it. Fetched as soon as the receipt exists, it is waiting in memory when
   the tap comes, so Download saves it instantly, and an iPhone, which only opens
   the share sheet straight after a tap, accepts Share. */
(() => {
  "use strict";

  // Links point to the same address as the QR code (BASE_URL in main.py).
  const base = (document.body.dataset.baseUrl || location.origin).replace(/\/+$/, "");
  const platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
  const apple = /Mac|iPhone|iPad|iPod/i.test(platform) || /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const touch = window.matchMedia("(pointer: coarse)").matches;

  // Can this browser put a PDF file in its share sheet? Safari on iPhone, iPad
  // and Mac, Chrome on Android and Windows: yes. Chrome on Linux, Firefox on a
  // computer: no. Any browser on plain http (a phone on the laptop's Wi-Fi
  // address) has no share sheet at all: browsers keep it for https.
  const nativeShare = typeof navigator.share === "function";
  const fileShare = nativeShare && typeof navigator.canShare === "function" && (() => {
    try {
      return navigator.canShare({ files: [new File(["%PDF-1.7"], "test.pdf", { type: "application/pdf" })] });
    } catch {
      return false;
    }
  })();

  // Why the PDF file can't go into the share drawer here, in plain words. The note
  // above the WhatsApp / Email / Copy row says it, so staff, and we, can tell why.
  const noFileReason = !window.isSecureContext
    ? "This page isn't on a secure (https) address, so the browser keeps its share drawer closed. Send a link to the PDF instead."
    : !nativeShare
      ? "This browser has no share drawer, so send a link to the PDF instead."
      : !fileShare
        ? "This browser can share links but not files, so send a link to the PDF instead."
        : "The PDF couldn't be attached just now, so send a link to it instead.";

  const withCode = (path, r) => (r.code ? `${path}?code=${encodeURIComponent(r.code)}` : path);
  const pdfPath = (r) => withCode(`/receipts/${encodeURIComponent(r.receipt_no)}/pdf`, r);
  const checkPath = (r) => withCode(`/check/${encodeURIComponent(r.receipt_no)}`, r);
  const verifyPath = (r) => withCode(`/verify/${encodeURIComponent(r.receipt_no)}`, r);
  const links = (r) => ({ pdf: base + pdfPath(r), check: base + checkPath(r) });

  function message(r, withPdfLink) {
    const { pdf, check } = links(r);
    const lines = [`Receipt ${r.receipt_no} from NALO Solutions: GHS ${r.amount} received from ${r.name}.`];
    if (withPdfLink) lines.push(`PDF: ${pdf}`);
    lines.push(`Check it is genuine: ${check}`);
    return lines.join("\n");
  }

  // ---------- The PDF, fetched once per receipt ----------
  const ready = new Map();     // receipt_no -> File
  const pending = new Map();   // receipt_no -> Promise<File>
  const KEEP = 12;             // History can open many receipts; keep only the latest few in memory

  // Fetch a receipt's PDF once; a second call while it is on its way waits for the same one
  function fetchPdf(r) {
    const no = r.receipt_no;
    if (ready.has(no)) return Promise.resolve(ready.get(no));
    if (pending.has(no)) return pending.get(no);
    const job = fetch(pdfPath(r))
      .then((response) => {
        if (!response.ok) throw new Error(`The PDF answered ${response.status}`);
        return response.blob();
      })
      .then((blob) => {
        const file = new File([blob], `${no}.pdf`, { type: "application/pdf" });
        ready.set(no, file);
        while (ready.size > KEEP) ready.delete(ready.keys().next().value);
        return file;
      })
      .finally(() => pending.delete(no));
    pending.set(no, job);
    return job;
  }

  // Start fetching in the background. Every device, because Download uses it too.
  function prepare(r) {
    if (!r || !r.receipt_no) return;
    fetchPdf(r).catch(() => {});   // a failed fetch is handled when Share or Download is tapped
  }

  // ---------- Copy, with a fallback for plain http where the clipboard API is missing ----------
  async function copyText(text, near) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      /* fall through to the old way */
    }
    // The old way. The box goes next to the button so it works inside an open sheet too.
    const box = document.createElement("textarea");
    box.value = text;
    box.setAttribute("readonly", "");
    box.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
    near.append(box);
    box.select();
    box.setSelectionRange(0, text.length);
    let done = false;
    try {
      done = document.execCommand("copy");
    } catch {
      done = false;
    }
    box.remove();
    return done;
  }

  function announce(text) {
    let live = document.getElementById("share-live");
    if (!live) {
      live = document.createElement("p");
      live.id = "share-live";
      live.className = "visually-hidden";
      live.setAttribute("aria-live", "polite");
      document.body.append(live);
    }
    live.textContent = "";
    requestAnimationFrame(() => { live.textContent = text; });
  }

  // ---------- One Share button and its row of link options ----------
  function attach(button, panel) {
    let receipt = null;
    let copiedTimer = 0;
    const label = button.querySelector("span");
    const icon = button.querySelector("use");
    const whatsapp = panel.querySelector('[data-share="whatsapp"]');
    const email = panel.querySelector('[data-share="email"]');
    const copy = panel.querySelector('[data-share="copy"]');
    const note = panel.querySelector(".share-note");

    // Apple's own share icon on Apple devices, the usual three dots elsewhere
    if (apple && icon) icon.setAttribute("href", "#i-share-apple");

    function setOpen(open) {
      panel.hidden = !open;
      button.setAttribute("aria-expanded", String(open));
    }

    function showOptions() {
      const text = message(receipt, true);
      whatsapp.href = `https://wa.me/?text=${encodeURIComponent(text)}`;
      email.href = `mailto:?subject=${encodeURIComponent(`Receipt ${receipt.receipt_no} from NALO Solutions`)}&body=${encodeURIComponent(text)}`;
      if (note) note.textContent = noFileReason;
      setOpen(true);
    }

    async function shareFile() {
      const no = receipt.receipt_no;
      let file = ready.get(no);
      let waited = false;
      if (!file) {
        button.setAttribute("aria-busy", "true");
        try {
          file = await fetchPdf(receipt);
        } catch {
          file = null;
        }
        button.removeAttribute("aria-busy");
        waited = true;
        if (!receipt || receipt.receipt_no !== no) return;   // another receipt was opened meanwhile
        if (!file) { showOptions(); return; }
      }
      try {
        await navigator.share({ files: [file], title: `Receipt ${no}`, text: message(receipt, false) });
        label.textContent = "Share";
      } catch (error) {
        if (error.name === "AbortError") return;   // they closed the share sheet themselves
        if (error.name === "NotAllowedError" && waited) {
          // The file arrived after the moment of the tap; it is ready now.
          label.textContent = "Tap again";
          announce("The PDF is ready. Tap Share again.");
          return;
        }
        showOptions();
      }
    }

    button.addEventListener("click", async () => {
      if (!receipt || button.getAttribute("aria-busy") === "true") return;
      if (!panel.hidden) { setOpen(false); return; }
      if (fileShare) return shareFile();
      if (nativeShare) {
        try {
          await navigator.share({ title: `Receipt ${receipt.receipt_no}`, text: message(receipt, true) });
        } catch (error) {
          if (error.name !== "AbortError") showOptions();
        }
        return;
      }
      showOptions();
    });

    copy.addEventListener("click", async () => {
      if (!receipt) return;
      const link = links(receipt).pdf;
      if (await copyText(link, panel)) {
        copy.classList.add("is-copied");
        announce("Link copied");
        clearTimeout(copiedTimer);
        copiedTimer = setTimeout(() => copy.classList.remove("is-copied"), 2000);
      } else {
        window.prompt("Copy this link to the PDF:", link);
      }
    });

    return {
      // prefetch: false when the receipt is only being glanced at (History, while
      // arrowing through the list); call NaloShare.prepare(r) once they stop on it.
      set(r, { prefetch = true } = {}) {
        receipt = r;
        label.textContent = "Share";
        button.removeAttribute("aria-busy");
        copy.classList.remove("is-copied");
        setOpen(false);
        if (prefetch) prepare(r);
      },
      clear() {
        receipt = null;
        setOpen(false);
      },
    };
  }

  // ---------- Download: answers the tap at once, and one tap is one file ----------
  function saveFile(file) {
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    a.hidden = true;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);   // the browser has the file long before this
  }

  // "done" keeps no icon here: the drawn tick (.dl-tick) takes its place
  const DL_ICONS = { idle: "#i-download", busy: "#i-orbit", error: "#i-alert" };

  function attachDownload(link) {
    let receipt = null;
    let doneTimer = 0;
    const icon = link.querySelector("use");

    function setState(state) {
      link.dataset.dl = state;
      if (DL_ICONS[state]) icon.setAttribute("href", DL_ICONS[state]);
      if (state === "busy") link.setAttribute("aria-busy", "true");
      else link.removeAttribute("aria-busy");
    }

    link.addEventListener("click", async (event) => {
      // Ctrl/Cmd-click, middle-click: the browser's own "open in new tab" still works
      if (!receipt || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      // While it is preparing, and for a moment after saving, more taps do nothing,
      // so an impatient double tap never saves the file twice
      if (link.dataset.dl === "busy" || link.dataset.dl === "done") return;
      const no = receipt.receipt_no;
      let file = ready.get(no);
      if (!file) {
        setState("busy");
        announce(`Preparing ${no}.pdf`);
        try {
          file = await fetchPdf(receipt);
        } catch {
          file = null;
        }
        if (!receipt || receipt.receipt_no !== no) return;   // another receipt was opened meanwhile
        if (!file) {
          setState("error");
          announce("The PDF couldn't be fetched. Check the connection and tap Try again.");
          return;
        }
      }
      saveFile(file);
      setState("done");
      announce(`Downloaded ${no}.pdf`);
      clearTimeout(doneTimer);
      doneTimer = setTimeout(() => { if (link.dataset.dl === "done") setState("idle"); }, 2200);
    });

    return {
      set(r) {
        receipt = r;
        clearTimeout(doneTimer);
        setState("idle");
        link.href = pdfPath(r);   // the plain link, for no JavaScript and new tabs
        link.setAttribute("download", `${r.receipt_no}.pdf`);
      },
    };
  }

  // Which button leads: Share on phones and tablets that can send the file,
  // Download everywhere else (a computer usually wants the file saved).
  function rank(shareButton, downloadLink) {
    const shareFirst = fileShare && touch;
    shareButton.classList.toggle("btn-primary", shareFirst);
    shareButton.classList.toggle("btn-ghost", !shareFirst);
    downloadLink.classList.toggle("btn-primary", !shareFirst);
    downloadLink.classList.toggle("btn-ghost", shareFirst);
    return shareFirst;
  }

  window.NaloShare = { attach, attachDownload, rank, prepare, checkPath, verifyPath, shareFirst: fileShare && touch, canSendFile: fileShare };
})();
