/* The signing moment, as a ready-made piece for the form page and the verify page.

   const run = NaloSeal.start(paperEl, sealEl);
     An orange dot travels once around the edge of paperEl, drawing a line.
     If the server has not answered when the loop ends, the dot waits and pulses.
   await run.finish("signed");   // the dot lands on the seal, the seal closes
   await run.finish("broken");   // the dot lands, the ring stays open (verify: invalid)
   run.stop();                    // something failed: the line stops where it is
   run.clear();                   // remove the line (for "Create another")

   Honesty rules: the seal only closes when finish("signed") is called, which
   the page does only after the server confirms. With prefers-reduced-motion
   there is no travel; the finished seal appears straight away. */

(function () {
  "use strict";

  const NS = "http://www.w3.org/2000/svg";
  const LOOP_MS = 700;   // one trip around the receipt
  const LAND_MS = 220;   // from the corner to the seal
  // Loop + land + the seal's own 260ms stays under about 1.2 seconds.

  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // A rounded rectangle that starts at the bottom-left corner and runs clockwise,
  // so the loop ends near the seal, which sits low on the left of the receipt.
  function edgePath(w, h, r) {
    return [
      `M0 ${h - r}`, `V${r}`, `A${r} ${r} 0 0 1 ${r} 0`,
      `H${w - r}`, `A${r} ${r} 0 0 1 ${w} ${r}`,
      `V${h - r}`, `A${r} ${r} 0 0 1 ${w - r} ${h}`,
      `H${r}`, `A${r} ${r} 0 0 1 0 ${h - r}`,
    ].join(" ");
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

    const box = paper.getBoundingClientRect();
    const w = box.width, h = box.height;

    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "trace");
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.setAttribute("aria-hidden", "true");
    const line = document.createElementNS(NS, "path");
    line.setAttribute("class", "trace-line");
    line.setAttribute("d", edgePath(w, h, 6));
    const dot = document.createElementNS(NS, "circle");
    dot.setAttribute("class", "trace-dot");
    dot.setAttribute("r", "6");
    svg.append(line, dot);
    paper.append(svg);

    const length = line.getTotalLength();
    line.style.strokeDasharray = `${length}`;
    line.style.strokeDashoffset = `${length}`;

    let stopped = false;
    let frame = 0;
    let loopEnded;
    const loop = new Promise((resolve) => { loopEnded = resolve; });
    const startTime = performance.now();

    function moveDot(x, y) {
      dot.setAttribute("cx", x.toFixed(1));
      dot.setAttribute("cy", y.toFixed(1));
    }

    function step(now) {
      if (stopped) return;
      const progress = Math.min((now - startTime) / LOOP_MS, 1);
      const travelled = easeInOut(progress) * length;
      const point = line.getPointAtLength(travelled);
      moveDot(point.x, point.y);
      line.style.strokeDashoffset = `${length - travelled}`;
      if (progress < 1) {
        frame = requestAnimationFrame(step);
      } else {
        svg.classList.add("is-waiting");   // server not answered yet: wait, gently
        loopEnded();
      }
    }
    frame = requestAnimationFrame(step);

    function land() {
      // Where the seal is now, measured against the paper.
      const paperBox = paper.getBoundingClientRect();
      const sealBox = seal.getBoundingClientRect();
      const toX = (sealBox.left + sealBox.width / 2 - paperBox.left) * (w / paperBox.width);
      const toY = (sealBox.top + sealBox.height / 2 - paperBox.top) * (h / paperBox.height);
      const fromX = Number(dot.getAttribute("cx")) || 0;
      const fromY = Number(dot.getAttribute("cy")) || h;
      svg.classList.remove("is-waiting");
      const landStart = performance.now();
      return new Promise((resolve) => {
        function hop(now) {
          if (stopped) return resolve();
          const p = Math.min((now - landStart) / LAND_MS, 1);
          const e = easeOut(p);
          moveDot(fromX + (toX - fromX) * e, fromY + (toY - fromY) * e);
          if (p < 1) frame = requestAnimationFrame(hop); else resolve();
        }
        frame = requestAnimationFrame(hop);
      });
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
        setTimeout(() => svg.remove(), 320);
      },
      stop() {
        stopped = true;
        cancelAnimationFrame(frame);
        svg.classList.remove("is-waiting");
        svg.classList.add("is-stopped");
        seal.dataset.state = "empty";
      },
      clear() {
        stopped = true;
        cancelAnimationFrame(frame);
        svg.remove();
      },
    };
  }

  window.NaloSeal = { start };
})();
