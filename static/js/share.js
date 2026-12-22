/* Share a receipt: the phone's or Mac's own share sheet with the PDF file in
   it, or, where the browser can't do that, a row of WhatsApp / Email / Copy link.
   Used by the form page and the History page:

     const share = NaloShare.attach(button, optionsPanel);
     share.set({ receipt_no: "NALO-0001", name: "Ama Mensah", amount: "200.00" });

   Why the PDF is fetched early: an iPhone only opens the share sheet straight
   after a tap. Fetching the file after the tap takes too long and the iPhone
   refuses, so the file is fetched as soon as the receipt exists and is ready
   in memory when the tap comes. */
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

  const pdfPath = (no) => `/receipts/${encodeURIComponent(no)}/pdf`;
  const links = (r) => ({ pdf: base + pdfPath(r.receipt_no), check: `${base}/check/${encodeURIComponent(r.receipt_no)}` });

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

  function prepare(r) {
    const no = r && r.receipt_no;
    if (!fileShare || !no || ready.has(no) || pending.has(no)) return;
    const job = fetch(pdfPath(no))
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
    job.catch(() => {});   // a failed fetch is handled when Share is tapped
    pending.set(no, job);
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
        prepare(receipt);
        button.setAttribute("aria-busy", "true");
        try {
          file = await pending.get(no);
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

  window.NaloShare = { attach, rank, prepare, shareFirst: fileShare && touch, canSendFile: fileShare };
})();
