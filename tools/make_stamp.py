"""Draw the PAID stamp as one SVG: an oval cashier's date stamp with worn ink.

Run once after changing the wording or the look:
    venv/bin/python tools/make_stamp.py

Writes templates/partials/stamp.svg, a Jinja partial. It is included by
templates/receipt.html (the PDF, which fills in the date) and templates/form.html
(the live preview, where form.js fills in the date).

How it is built, and why:
- The words around the oval and the word PAID are letter outlines taken from the
  Geist font file, laid along the oval here in Python. WeasyPrint (the PDF maker)
  garbles SVG text bent along a path, and outlines look the same everywhere.
- The date is real SVG text, because it changes on every receipt. WeasyPrint and
  browsers both draw it in Geist.
- The worn look is drawn ON TOP of the ink in the paid panel's own colour:
  speckles, fine rubber streaks, and see-through patches where the pad was dry
  (more of all three on the lower left, where the hand pressed less). On the
  panel they read as missing ink. Tested 22 Dec: WeasyPrint ignores SVG filters,
  ignores masks on groups and on text, and drops shapes masked with a gradient,
  so a mask could not wear the date. Plain shapes on top work everywhere.
  The stamp must sit on the panel (--paid-panel), or the wear would show.
- The random wear uses a fixed seed, so every receipt carries exactly the same
  stamp, the PDF and the preview match, and running this again changes nothing.
"""

import math
import random
from pathlib import Path

from fontTools.misc.transform import Transform
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "templates/partials/stamp.svg"
BOLD = ROOT / "static/fonts/Geist-Bold.woff2"
HEAVY = ROOT / "static/fonts/Geist-ExtraBold.woff2"

INK = "#BA4F17"          # --stamp-ink in base.css: deep Nalo orange
PAPER = "#F2F6FE"        # --paid-panel in base.css: the wear is drawn in this colour
W, H = 260, 170           # viewBox
CX, CY = W / 2, H / 2
TILT = -9                 # degrees, like a stamp pressed by hand

TOP_TEXT = "NALO SOLUTIONS LTD"
BOTTOM_TEXT = "ACCRA"
WORD = "PAID"

random.seed(20261222)


# ---------- The oval ----------

def ellipse_points(a, b, wobble, n=240, phase=0.0):
    """Points round an oval, top first, clockwise, with a slightly uneven edge."""
    pts = []
    for i in range(n):
        t = 2 * math.pi * i / n
        # Two slow waves and one fast one: the edge is never perfectly smooth
        k = 1 + wobble * (0.55 * math.sin(3 * t + phase) + 0.3 * math.sin(7 * t + 2 * phase)
                          + 0.15 * math.sin(23 * t + 0.5 + phase))
        pts.append((CX + a * k * math.sin(t), CY - b * k * math.cos(t)))
    return pts


def closed(pts):
    return "M" + " L".join(f"{x:.2f} {y:.2f}" for x, y in pts) + " Z"


def ring(a_out, b_out, a_in, b_in, wobble, phase):
    """A filled ring between two uneven ovals, so its thickness varies a little."""
    return closed(ellipse_points(a_out, b_out, wobble, phase=phase)) + " " + \
        closed(ellipse_points(a_in, b_in, wobble, phase=phase + 1.7))


# ---------- Letters along the oval ----------

def arc_table(a, b, n=4000):
    """Cumulative length along the oval, from the top, clockwise."""
    table = [(0.0, 0.0)]
    px, py = CX, CY - b
    total = 0.0
    for i in range(1, n + 1):
        t = 2 * math.pi * i / n
        x, y = CX + a * math.sin(t), CY - b * math.cos(t)
        total += math.hypot(x - px, y - py)
        table.append((t, total))
        px, py = x, y
    return table


def angle_at(table, s):
    """The angle on the oval at arc length s (wraps round)."""
    total = table[-1][1]
    s %= total
    lo, hi = 0, len(table) - 1
    while lo < hi:
        mid = (lo + hi) // 2
        if table[mid][1] < s:
            lo = mid + 1
        else:
            hi = mid
    (t0, s0), (t1, s1) = table[max(lo - 1, 0)], table[lo]
    return t0 + (t1 - t0) * ((s - s0) / (s1 - s0) if s1 > s0 else 0)


def text_on_oval(text, font_file, size, a, b, centre_angle, tracking, upright_bottom=False):
    """Letter outlines along an oval, centred on centre_angle (0 = top).

    On the top the letters stand on the line with their tops outward. On the
    bottom (upright_bottom) they are read left to right with their tops toward
    the middle, as on a real stamp.
    """
    font = TTFont(font_file)
    glyphs = font.getGlyphSet()
    cmap = font.getBestCmap()
    scale = size / font["head"].unitsPerEm
    names = [cmap[ord(ch)] for ch in text]
    widths = [glyphs[name].width * scale for name in names]
    run = sum(widths) + tracking * (len(widths) - 1)

    table = arc_table(a, b)
    total = table[-1][1]
    start = (centre_angle / (2 * math.pi)) * total
    pen = SVGPathPen(glyphs)
    s = -run / 2
    for name, width in zip(names, widths):
        mid = s + width / 2
        # Top: walk clockwise (left to right). Bottom: walk anticlockwise (left to right).
        t = angle_at(table, start + (-mid if upright_bottom else mid))
        x, y = CX + a * math.sin(t), CY - b * math.cos(t)
        tx, ty = a * math.cos(t), b * math.sin(t)          # direction of travel, clockwise
        if upright_bottom:
            tx, ty = -tx, -ty
        turn = math.atan2(ty, tx)
        m = (Transform().translate(x, y).rotate(turn)
             .translate(-width / 2, 0).scale(scale, -scale))
        glyphs[name].draw(TransformPen(pen, m))
        s += width + tracking
    return pen.getCommands()


def word_outline(text, font_file, size, baseline, tracking):
    """A straight word as outlines, centred on the stamp."""
    font = TTFont(font_file)
    glyphs = font.getGlyphSet()
    cmap = font.getBestCmap()
    scale = size / font["head"].unitsPerEm
    names = [cmap[ord(ch)] for ch in text]
    widths = [glyphs[name].width * scale for name in names]
    run = sum(widths) + tracking * (len(widths) - 1)
    pen = SVGPathPen(glyphs)
    x = CX - run / 2
    for name, width in zip(names, widths):
        glyphs[name].draw(TransformPen(pen, Transform().translate(x, baseline).scale(scale, -scale)))
        x += width + tracking
    return pen.getCommands()


def star(cx, cy, r):
    pts = []
    for i in range(10):
        rr = r if i % 2 == 0 else r * 0.45
        t = math.pi * i / 5
        pts.append((cx + rr * math.sin(t), cy - rr * math.cos(t)))
    return closed(pts)


# ---------- The worn ink ----------

def inside(x, y, grow=1.04):
    """Is the point on the stamp (inside its outer oval, before the tilt)?"""
    return ((x - CX) / (123 * grow)) ** 2 + ((y - CY) / (79 * grow)) ** 2 <= 1


def light(x, y):
    """0 where the hand pressed hard (upper right), 1 where it pressed least."""
    return min(1.0, max(0.0, (CX + 123 - x) / 246 * 0.6 + (y - CY + 79) / 158 * 0.4))


def wear():
    """Missing ink, drawn in the paper's colour over the stamp."""
    specks, streaks, patches = [], [], []
    # Specks where the rubber didn't touch
    while len(specks) < 620:
        x, y = random.uniform(CX - 124, CX + 124), random.uniform(CY - 80, CY + 80)
        if not inside(x, y) or random.random() > 0.18 + 0.82 * light(x, y) ** 1.3:
            continue
        r = random.choice([0.3, 0.38, 0.45, 0.55, 0.65, 0.8, 1.0])
        specks.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r}"/>')
    # Fine streaks from the rubber's grain, roughly along the stamp
    while len(streaks) < 38:
        x, y = random.uniform(CX - 118, CX + 118), random.uniform(CY - 74, CY + 74)
        if not inside(x, y) or random.random() > 0.3 + 0.7 * light(x, y):
            continue
        length = random.uniform(3, 13)
        turn = math.radians(random.gauss(0, 12))
        x2, y2 = x + length * math.cos(turn), y + length * math.sin(turn)
        width = random.choice([0.3, 0.4, 0.5, 0.65])
        streaks.append(f'<path d="M{x:.1f} {y:.1f} L{x2:.1f} {y2:.1f}" stroke-width="{width}"/>')
    # Bites out of the ring edges and a few breaks in the thin inner ring: worn rubber
    for a, b, count, spread in [(123, 79, 150, 0.45), (117.5, 73.5, 70, 0.35), (100.7, 56.7, 9, 0.0)]:
        for _ in range(count):
            t = random.uniform(0, 2 * math.pi)
            x, y = CX + a * math.sin(t), CY - b * math.cos(t)
            if random.random() > 0.25 + 0.75 * light(x, y):
                continue
            r = random.uniform(1.2, 1.7) if spread == 0.0 else random.uniform(0.45, 1.25)
            x += random.uniform(-spread, spread)
            y += random.uniform(-spread, spread)
            specks.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r:.2f}"/>')
    # Patches where the ink pad was dry: see-through, so the ink shows paler there.
    # Three layers each, smaller and smaller, so a patch fades out instead of
    # ending on a hard edge.
    for cx, cy, size, fade in [(CX - 92, CY + 34, 26, 0.5), (CX - 58, CY + 58, 20, 0.42),
                               (CX - 104, CY - 6, 16, 0.38), (CX + 20, CY + 66, 16, 0.3),
                               (CX - 30, CY + 22, 14, 0.22), (CX + 62, CY - 52, 10, 0.18),
                               (CX - 70, CY - 50, 12, 0.25)]:
        shape = [random.uniform(0.6, 1.0) for _ in range(14)]
        for grow, part in [(1.25, 0.3), (0.95, 0.35), (0.6, 0.45)]:
            pts = []
            for i, k in enumerate(shape):
                t = 2 * math.pi * i / 14
                rr = size * k * grow
                pts.append((cx + rr * math.cos(t) * 1.5, cy + rr * math.sin(t)))
            patches.append(f'<path d="{closed(pts)}" fill-opacity="{fade * part:.3f}"/>')
    return "\n      ".join(patches), "\n      ".join(specks), "\n      ".join(streaks)


def build():
    outer = ring(123, 79, 117.5, 73.5, 0.006, 0.4)
    inner = ring(101.5, 57.5, 99.8, 55.8, 0.005, 2.1)
    top = text_on_oval(TOP_TEXT, BOLD, 12.6, 104.2, 60.2, 0.0, 1.6)
    bottom = text_on_oval(BOTTOM_TEXT, BOLD, 12.6, 113.2, 69.2, math.pi, 3.2, upright_bottom=True)
    stars = star(CX - 108.6, CY, 3.6) + " " + star(CX + 108.6, CY, 3.6)
    word = word_outline(WORD, HEAVY, 46, CY + 2, 4.5)
    patches, specks, streaks = wear()
    rules = (f"M{CX - 70} {CY + 9.2} H{CX + 70} V{CY + 10.6} H{CX - 70} Z "
             f"M{CX - 66} {CY + 32.2} H{CX + 66} V{CY + 33.6} H{CX - 66} Z")

    return f"""{{#- The PAID stamp. Made by tools/make_stamp.py: edit that, not this file.
    The PDF passes date ("2026-12-22") and the stamp shows "22 DEC 2026".
    On the form page there is no date here, so form.js fills [data-out="stamp-date"]. -#}}
{{%- set _d = (date or "").split("-") -%}}
{{%- set _months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"] -%}}
<svg class="stamp-art" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" aria-hidden="true" focusable="false">
  <g transform="rotate({TILT} {CX} {CY})">
    <g fill="{INK}">
    <path fill-rule="evenodd" d="{outer}"/>
    <path fill-rule="evenodd" d="{inner}"/>
    <path d="{top}"/>
    <path d="{bottom}"/>
    <path d="{stars}"/>
    <path d="{word}"/>
    <path d="{rules}"/>
    <text x="{CX}" y="{CY + 26.6}" text-anchor="middle" font-family="Geist, sans-serif" font-weight="700" font-size="15.5" data-out="stamp-date">{{{{ (_d[2] ~ " " ~ _months[_d[1] | int - 1] ~ " " ~ _d[0]) if _d | length == 3 else "" }}}}</text>
    </g>
    <g class="stamp-wear" fill="{PAPER}">
      {patches}
    </g>
    <g class="stamp-wear" fill="{PAPER}">
      {specks}
    </g>
    <g class="stamp-wear" fill="none" stroke="{PAPER}" stroke-linecap="round">
      {streaks}
    </g>
  </g>
</svg>
"""


if __name__ == "__main__":
    OUT.write_text(build())
    print("wrote", OUT.relative_to(ROOT))
