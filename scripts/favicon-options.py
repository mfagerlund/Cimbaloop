"""Render the favicon candidates for `docs/artifacts/favicon-options.html`.

`BACKLOG.md` #1 — *"the cimbaloop logo has a black background which isn't very fetching as a
favicon"* — and the entry's own point is that **nothing about it is measured**: the first question is
whether the mark reads at all at 16px once the disc behind it goes, which is a look and not an
argument. This produces the four candidates so that question can be answered by looking.

    python scripts/favicon-options.py            # → docs/artifacts/favicon/*.png
    python scripts/favicon-options.py --install  # → apps/prototype/public/, the chosen one

**C was chosen, 2026-08-28**: the square goes *and* the mark fills the box. `--install` is how the
shipped files were made, and exists so that re-deriving them when the mark changes is a command
rather than an archaeology exercise.

❗**Python, which is out of family for `scripts/`.** Everything else here is `.mjs`, `.sh` or `.ps1`,
and the reason this is not is that the repo has no image library on the node side and this needs one
for about twenty lines of pixel work. An unreproducible artifact would be the worse trade: the four
PNGs are *generated*, and a generated file whose generator lives only in a transcript is a file
nobody can re-derive when the mark changes.

🛑 **Two files are deliberately *not* the chosen candidate, and both asymmetries need their reason
written beside them or somebody will make all five consistent.**

  * **`apple-touch-icon.png` is not touched at all.** iOS composites it onto its own tile and renders
    transparency as black, so it must stay opaque — and it masks the tile to a squircle, which clips
    the corners, so the 21% of padding that C removes is *load-bearing* there. Both halves of C are
    wrong for this one file.
  * **`cimbaloop-header-icon.png` gets B, not C** — transparency, same framing. The header draws it
    at `2.2rem` with `object-fit: contain` on `--ground`, so B changes nothing anybody can see and
    buys the agreement `BACKLOG.md` #1 asks for (the tab and the header on the same ground). C would
    make the header mark a fifth larger, which is a layout change nobody asked for.
"""

import math
import os
import sys

from PIL import Image

# 🛑 **The master, and it is deliberately not a file this script writes.** `SRC` was
# `public/cimbaloop-header-icon.png` for one run, which is the file `--install` *overwrites* — so the
# second run would have read its own output, cropped an already-cropped mark and masked an already
# transparent one, degrading a little each time with nothing to compare against. A generator whose
# input is one of its outputs is the "never let a conversion be its own evidence" shape with a
# ratchet on it. `assets/` exists for exactly this: the one hand-made image everything else derives
# from.
SRC = "assets/cimbaloop-mark.png"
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
    # ❗The control that the master is the master: a run that had eaten its own output would find a
    # transparent corner here, and every candidate below would be derived from the wrong image.
    assert src.getpixel((0, 0))[3] == 255, f"{SRC} is not the opaque master — see the note beside SRC"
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
    if "--install" in sys.argv:
        install(b, c)


def install(b: Image.Image, c: Image.Image) -> None:
    """Write the chosen candidate into `apps/prototype/public/`. See the module docblock."""
    public = "apps/prototype/public"
    c.resize((16, 16), Image.LANCZOS).save(f"{public}/favicon-16x16.png")
    c.resize((32, 32), Image.LANCZOS).save(f"{public}/favicon-32x32.png")
    # ❗The same four sizes the file has always carried. A browser picks from what is inside the
    # `.ico`, so dropping one is a smaller icon somewhere nobody is looking.
    c.save(f"{public}/favicon.ico", sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])
    b.save(f"{public}/cimbaloop-header-icon.png")
    print(f"→ {public}: favicon.ico, favicon-16x16.png, favicon-32x32.png, cimbaloop-header-icon.png")
    print("  apple-touch-icon.png deliberately untouched — see the module docblock")


if __name__ == "__main__":
    main()
