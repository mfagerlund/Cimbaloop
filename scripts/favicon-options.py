"""Render the favicon candidates for `docs/artifacts/favicon-options.html`.

`BACKLOG.md` #1 — *"the cimbaloop logo has a black background which isn't very fetching as a
favicon"* — and the entry's own point is that **nothing about it is measured**: the first question is
whether the mark reads at all at 16px once the disc behind it goes, which is a look and not an
argument. This produces the four candidates so that question can be answered by looking.

    python scripts/favicon-options.py        # → docs/artifacts/favicon/*.png

❗**Python, which is out of family for `scripts/`.** Everything else here is `.mjs`, `.sh` or `.ps1`,
and the reason this is not is that the repo has no image library on the node side and this needs one
for about twenty lines of pixel work. An unreproducible artifact would be the worse trade: the four
PNGs are *generated*, and a generated file whose generator lives only in a transcript is a file
nobody can re-derive when the mark changes.

❗**Nothing here writes to `apps/prototype/public/`.** Producing candidates is not choosing one; the
chosen file is made by hand from the winner, and `apple-touch-icon.png` is deliberately excluded
either way — iOS composites it onto its own tile and renders transparency as black.
"""

import math
import os

from PIL import Image

SRC = "apps/prototype/public/cimbaloop-header-icon.png"
OUT = "docs/artifacts/favicon"
# The app's own background, `loop.css`'s `--ground`. Candidate D's whole question is whether the tab
# and the header should agree about what the logo sits on.
GROUND = (0x0E, 0x10, 0x0E, 255)
# Measured, not guessed: a radial max-luminance profile of the source puts the outer edge of the pad
# ring at r ≈ 0.79 of the half-width, with nothing but background beyond 0.80. So the mark occupies
# 79% of its own frame and a fifth of a 16px tab icon is spent on empty black.
EDGE = 0.795


def ring_mask(size: int, opaque: float, feather: float) -> Image.Image:
    """Alpha 255 inside `opaque` (a fraction of the half-width), 0 beyond `feather`.

    A *radial* mask rather than a luminance key, and that is not a preference: the cymbal's bell is
    nearly as dark as the background, so keying on brightness punches a hole through the middle of
    the mark. The shape is what is being cut out, not the colour.
    """
    mask = Image.new("L", (size, size), 0)
    px = mask.load()
    centre = (size - 1) / 2
    for y in range(size):
        for x in range(size):
            r = math.hypot(x - centre, y - centre) / centre
            if r <= opaque:
                px[x, y] = 255
            elif r >= feather:
                px[x, y] = 0
            else:
                px[x, y] = int(255 * (feather - r) / (feather - opaque))
    return mask


def main() -> None:
    src = Image.open(SRC).convert("RGBA")
    w, _ = src.size
    centre = (w - 1) / 2
    os.makedirs(OUT, exist_ok=True)

    # A — today, copied rather than re-encoded, so the control really is the shipping file.
    src.save(f"{OUT}/a-today.png")

    # B — the square goes and nothing else moves.
    b = src.copy()
    b.putalpha(ring_mask(w, EDGE, 0.86))
    b.save(f"{OUT}/b-transparent.png")

    # C — B, plus the empty frame cropped away, so every pixel of a 16px icon is the mark.
    side = int(w * 0.80)
    c = src.crop(
        (int(centre - side / 2), int(centre - side / 2), int(centre + side / 2), int(centre + side / 2))
    ).resize((w, w), Image.LANCZOS)
    c.putalpha(ring_mask(w, 0.965, 1.0))
    c.save(f"{OUT}/c-filled.png")

    # D — the square stays and becomes `--ground`.
    d = Image.new("RGBA", (w, w), GROUND)
    d.alpha_composite(b)
    d.save(f"{OUT}/d-ground.png")

    # ❗The comparison page draws these at 16 and 32 as *files*, not as a CSS-scaled 256. A browser
    # resampling on the fly is not what it does to a favicon, and the whole question is what survives
    # the downscale.
    for name in ("a-today", "b-transparent", "c-filled", "d-ground"):
        im = Image.open(f"{OUT}/{name}.png")
        for size in (16, 32):
            im.resize((size, size), Image.LANCZOS).save(f"{OUT}/{name}-{size}.png")

    print(f"→ {OUT}: " + ", ".join(sorted(os.listdir(OUT))))


if __name__ == "__main__":
    main()
