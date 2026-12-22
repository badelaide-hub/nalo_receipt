/* The signing moment, as a ready-made piece for the form page and the verify page.

   const run = NaloSeal.start(paperEl, sealEl);
     An orange dot travels once around the edge of paperEl, drawing a line.
     If the server has not answered when the loop ends, the dot waits and pulses.
   await run.finish("signed");   // the dot lands on the seal, the seal closes
   await run.finish("broken");   // the dot lands, the ring stays open (verify: invalid)
   run.stop();                    // something failed: the line stops where it is
   run.clear();                   // remove the line (for "Create another")

   Precision: the line follows paperEl's real outline, its own corner radius
   included, and is redrawn whenever paperEl changes size (fonts arriving, details
   filling in), so it never drifts off the edge. The loop starts and ends at the
   point of the edge nearest the seal, so the dot drops straight into it.

   Honesty rules: the seal only closes when finish("signed") is called, which
   the page does only after the server confirms. With prefers-reduced-motion
   there is no travel; the finished seal appears straight away. */

(function () {
  "use strict";

  const NS = "http://www.w3.org/2000/svg";
  const LOOP_MS = 700;   // one trip around the receipt
  const LAND_MS = 220;   // from the edge to the seal
  // Loop + land + the seal's own 260ms stays under about 1.2 seconds.

  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // The corner radius the element is actually drawn with. The form's .paper has
  // none itself; its rounded white sheet is the first child (.paper-clip).
  function radiusOf(el) {
    for (const node of [el, el.firstElementChild]) {
      if (!node) continue;
      const r = parseFloat(getComputedStyle(node).borderTopLeftRadius);
      if (r > 0) return r;
    }
    return 0;
  }

  // A rounded rectangle, clockwise from the top-left end of the top edge.
  function edgePath(w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    return [
      `M${r} 0`, `H${w - r}`, `A${r} ${r} 0 0 1 ${w} ${r}`,
      `V${h - r}`, `A${r} ${r} 0 0 1 ${w - r} ${h}`,
      `H${r}`, `A${r} ${r} 0 0 1 0 ${h - r}`,
      `V${r}`, `A${r} ${r} 0 0 1 ${r} 0`, "Z",
    ].join(" ");
  }

  // Distance along the path of the point nearest (x, y): a coarse pass every
  // 8px, then a fine pass around the best one.
  function nearestAlong(path, length, x, y) {
    const dist = (s) => { const p = path.getPointAtLength(s); return (p.x - x) ** 2 + (p.y - y) ** 2; };
    let best = 0, bestD = Infinity;
    for (let s = 0; s < length; s += 8) { const d = dist(s); if (d < bestD) { bestD = d; best = s; } }
    const coarse = best;
    for (let s = coarse - 8; s <= coarse + 8; s += 0.5) {
      const t = (s + length) % length, d = dist(t);
      if (d < bestD) { bestD = d; best = t; }
    }
    return best;
  }

  function start(paper, seal) {
    seal.dataset.state = "signing";

    if (reducedMotion()) {
      return {
        finish(kind, onLand) {
          if (onLand) onLand();
          seal.dataset.state = kind;
          return Promise.resolve();
        },
        stop() { seal.dataset.state = "empty"; },
        clear() {},
      };
    }

    // No viewBox: one unit is one CSS pixel, so the drawing can never be
    // squeezed or stretched when the element changes size.
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "trace");
    svg.setAttribute("aria-hidden", "true");
    const line = document.createElementNS(NS, "path");
    line.setAttribute("class", "trace-line");
    const dot = document.createElementNS(NS, "circle");
    dot.setAttribute("class", "trace-dot");
    dot.setAttribute("r", "6");
    svg.append(line, dot);
    paper.append(svg);

    // The seal's centre, in the element's own pixels.
    function sealCentre() {
      const p = paper.getBoundingClientRect(), s = seal.getBoundingClientRect();
      const sx = paper.clientWidth / (p.width || 1), sy = paper.clientHeight / (p.height || 1);
      return { x: (s.left + s.width / 2 - p.left) * sx, y: (s.top + s.height / 2 - p.top) * sy };
    }

    let length = 0;   // length of the outline now
    let origin = 0;   // where on the outline the loop starts and ends
    let drawn = 0;    // share of the loop drawn so far, 0 to 1
    let w = 0, h = 0;

    // (Re)build the outline at the element's current size.
    function shape() {
      const nw = paper.clientWidth, nh = paper.clientHeight;
      if (!nw || !nh || (nw === w && nh === h)) return;
      w = nw; h = nh;
      line.setAttribute("d", edgePath(w, h, radiusOf(paper)));
      length = line.getTotalLength();
      const c = sealCentre();
      origin = nearestAlong(line, length, c.x, c.y);
      paint();
    }

    // Draw the line from the origin for `drawn` of the way round, clockwise.
    // A dash one loop long, shifted to start at the origin, wraps past the
    // path's end on its own because the dash pattern repeats every loop.
    function paint() {
      const travelled = drawn * length;
      line.style.strokeDasharray = `${travelled} ${length - travelled + 0.01}`;
      line.style.strokeDashoffset = `${-origin}`;
    }

    function dotAt(share) {
      const p = line.getPointAtLength((origin + share * length) % length);
      moveDot(p.x, p.y);
    }

    function moveDot(x, y) {
      dot.setAttribute("cx", x.toFixed(2));
      dot.setAttribute("cy", y.toFixed(2));
    }

    shape();
    dotAt(0);

    // Stay on the edge while the element grows or shrinks.
    let following = true;
    const watcher = new ResizeObserver(() => {
      if (!following) return;
      shape();
      if (!landing) dotAt(drawn);
    });
    watcher.observe(paper);
    document.fonts && document.fonts.ready.then(() => following && shape());

    let stopped = false;
    let landing = false;
    let frame = 0;
    let loopEnded;
    const loop = new Promise((resolve) => { loopEnded = resolve; });
    const startTime = performance.now();

    function step(now) {
      if (stopped) return;
      const progress = Math.min((now - startTime) / LOOP_MS, 1);
      drawn = easeInOut(progress);
      paint();
      dotAt(drawn);
      if (progress < 1) {
        frame = requestAnimationFrame(step);
      } else {
        svg.classList.add("is-waiting");   // server not answered yet: wait, gently
        loopEnded();
      }
    }
    frame = requestAnimationFrame(step);

    function land() {
      landing = true;
      const from = line.getPointAtLength(origin % length);
      svg.classList.remove("is-waiting");
      const landStart = performance.now();
      return new Promise((resolve) => {
        function hop(now) {
          if (stopped) return resolve();
          const to = sealCentre();   // measured every frame, in case anything moves
          const e = easeOut(Math.min((now - landStart) / LAND_MS, 1));
          moveDot(from.x + (to.x - from.x) * e, from.y + (to.y - from.y) * e);
          if (e < 1) frame = requestAnimationFrame(hop); else resolve();
        }
        frame = requestAnimationFrame(hop);
      });
    }

    function done() {
      following = false;
      watcher.disconnect();
    }

    return {
      async finish(kind, onLand) {
        await loop;
        if (stopped) return;
        await land();
        if (onLand) onLand();
        dot.style.visibility = "hidden";   // the dot has become the seal's centre
        seal.dataset.state = kind;
        svg.classList.add("is-leaving");
        done();
        setTimeout(() => svg.remove(), 320);
      },
      stop() {
        stopped = true;
        cancelAnimationFrame(frame);
        svg.classList.remove("is-waiting");
        svg.classList.add("is-stopped");
        seal.dataset.state = "empty";
        // Keep following the edge so the grey line stays exactly where it stopped.
      },
      clear() {
        stopped = true;
        cancelAnimationFrame(frame);
        done();
        svg.remove();
      },
    };
  }

  window.NaloSeal = { start };
})();
