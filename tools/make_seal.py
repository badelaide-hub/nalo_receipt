"""Draw the NALO Receipts seal as SVG, with its curved text turned into shapes.

Run once after changing the wording or the look:
    venv/bin/python tools/make_seal.py

Why shapes instead of real text: WeasyPrint (the PDF maker) cannot be trusted to
bend text along a circle, and a browser would need the font loaded first. Letter
outlines taken from the Geist font file look the same everywhere.

Writes:
    static/img/seal.svg          finished seal, for the PDF and any <img>
    templates/partials/seal.svg  the same seal with class names, for pages that
                                 animate it (form page, verify page)
"""

import math
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.misc.transform import Transform
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
FONT = ROOT / "static/fonts/Geist-SemiBold.woff2"

TEXT = "DIGITALLY SIGNED · NALO SOLUTIONS · "
SIZE = 120            # viewBox is 0 0 120 120
C = SIZE / 2          # centre
RING_R = 57           # the ring that closes when signed
TEXT_R = 42.5         # baseline of the curved text
FONT_SIZE = 10.2
CORE_R = 29           # the orange centre the dot becomes

INK = "#121417"
ORANGE = "#FF812C"   # from the fill in Nalo's own logo SVG


def curved_text_path() -> str:
    font = TTFont(FONT)
    glyphs = font.getGlyphSet()
    cmap = font.getBestCmap()
    scale = FONT_SIZE / font["head"].unitsPerEm

    names = [cmap[ord(ch)] for ch in TEXT]
    widths = [glyphs[n].width * scale for n in names]

    # Spread the letters so the text fills the whole circle exactly.
    circumference = 2 * math.pi * TEXT_R
    tracking = (circumference - sum(widths)) / len(widths)

    pen = SVGPathPen(glyphs)
    distance = 0.0
    for name, width in zip(names, widths):
        centre = distance + width / 2
        angle = centre / circumference * 360          # 0 = top, clockwise
        # Move the letter to the top of the circle, then turn it into place.
        t = (Transform()
             .translate(C, C)
             .rotate(math.radians(angle))
             .translate(-width / 2, -TEXT_R)
             .scale(scale, -scale))                   # font units point up
        glyphs[name].draw(TransformPen(pen, t))
        distance += width + tracking
    return pen.getCommands()


def check_path() -> str:
    return f"M{C - 10.5} {C + 0.5} L{C - 3} {C + 8} L{C + 11} {C - 7.5}"


def cross_path() -> str:
    d = 8
    return f"M{C - d} {C - d} L{C + d} {C + d} M{C + d} {C - d} L{C - d} {C + d}"


def ring_path() -> str:
    # A circle drawn as a path that starts at the top and runs clockwise, so a
    # drawing animation starts where the receipt trace ends.
    top, bottom = C - RING_R, C + RING_R
    return (f"M{C} {top} A{RING_R} {RING_R} 0 1 1 {C} {bottom} "
            f"A{RING_R} {RING_R} 0 1 1 {C} {top}")


def static_svg(text_d: str) -> str:
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {SIZE} {SIZE}" width="{SIZE}" height="{SIZE}">
  <title>Digitally signed by NALO Solutions</title>
  <path d="{ring_path()}" fill="none" stroke="{INK}" stroke-width="1.6"/>
  <path d="{text_d}" fill="{INK}"/>
  <circle cx="{C}" cy="{C}" r="{CORE_R}" fill="{ORANGE}"/>
  <path d="{check_path()}" fill="none" stroke="{INK}" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
'''


def animated_svg(text_d: str) -> str:
    # Same drawing, with class names that static/css/seal.css animates.
    # pathLength="1" lets CSS draw the ring from 0 to 1 whatever its real length.
    return f'''<svg class="seal-svg" viewBox="0 0 {SIZE} {SIZE}" aria-hidden="true" focusable="false">
  <path class="seal-ring" d="{ring_path()}" pathLength="1" fill="none" stroke="{INK}" stroke-width="1.6"/>
  <path class="seal-text" d="{text_d}" fill="{INK}"/>
  <circle class="seal-core" cx="{C}" cy="{C}" r="{CORE_R}" fill="{ORANGE}"/>
  <path class="seal-check" d="{check_path()}" pathLength="1" fill="none" stroke="{INK}" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>
  <path class="seal-cross" d="{cross_path()}" fill="none" stroke="currentColor" stroke-width="4.2" stroke-linecap="round"/>
</svg>
'''


def main():
    text_d = curved_text_path()
    (ROOT / "static/img").mkdir(parents=True, exist_ok=True)
    (ROOT / "templates/partials").mkdir(parents=True, exist_ok=True)
    (ROOT / "static/img/seal.svg").write_text(static_svg(text_d))
    (ROOT / "templates/partials/seal.svg").write_text(animated_svg(text_d))
    print("Wrote static/img/seal.svg and templates/partials/seal.svg")


if __name__ == "__main__":
    main()
