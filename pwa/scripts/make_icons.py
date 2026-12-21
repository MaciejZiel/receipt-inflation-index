"""Render the PWA icons (pwa/public/icons/*.png) with Pillow.

A receipt with a rising price line on a blue tile: slightly tilted paper with a torn bottom edge,
a soft shadow, and a vertical gradient on the tile. Variants:

- icon-192/512: rounded tile with transparent corners ("any")
- icon-maskable-512: full-bleed tile, glyph inside the 80 % safe zone ("maskable")
- icon-monochrome-512: white glyph on transparent, for Android themed icons ("monochrome")
- apple-touch-icon (180, opaque, iOS rounds it itself) and favicon-32

Run from the repository root: uv run python pwa/scripts/make_icons.py
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

OUT = Path(__file__).resolve().parents[1] / "public" / "icons"
TOP = (44, 116, 222)
BOTTOM = (24, 78, 168)
PAPER = (255, 254, 251)
INK = (110, 107, 99)
TREND = (235, 104, 52)
SS = 4  # supersampling


def gradient(n: int) -> Image.Image:
    g = Image.new("RGB", (1, 256))
    for y in range(256):
        t = y / 255
        g.putpixel((0, y), tuple(round(a + (b - a) * t) for a, b in zip(TOP, BOTTOM)))
    return g.resize((n, n), Image.BICUBIC)


def glyph(n: int, scale: float, mono: bool = False) -> tuple[Image.Image, Image.Image]:
    """The tilted receipt (RGBA) and its alpha mask, centred in an n×n canvas."""
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    w, h = n * scale * 0.6, n * scale
    x0, y0 = (n - w) / 2, (n - h) / 2
    teeth = 6
    tw = w / teeth
    r = w * 0.08
    paper = (255, 255, 255, 255) if mono else PAPER + (255,)
    # rounded top, torn bottom
    d.rounded_rectangle([x0, y0, x0 + w, y0 + h - tw], radius=r, fill=paper, corners=(True, True, False, False))
    poly = [(x0, y0 + h - tw * 1.2), (x0 + w, y0 + h - tw * 1.2), (x0 + w, y0 + h)]
    for i in range(teeth, 0, -1):
        poly += [(x0 + (i - 0.5) * tw, y0 + h - tw * 0.6), (x0 + (i - 1) * tw, y0 + h)]
    d.polygon(poly, fill=paper)
    ink = (0, 0, 0, 0) if mono else INK + (255,)
    trend = (0, 0, 0, 0) if mono else TREND + (255,)
    lw = max(2, int(n * 0.024))
    for k, frac in enumerate((0.15, 0.25, 0.35)):
        y = y0 + h * frac
        right = x0 + w * (0.83 if k != 1 else 0.58)
        d.rounded_rectangle([x0 + w * 0.17, y - lw / 2, right, y + lw / 2], radius=lw / 2, fill=ink)
    pts = [(x0 + w * 0.16, y0 + h * 0.78), (x0 + w * 0.40, y0 + h * 0.60), (x0 + w * 0.60, y0 + h * 0.68),
           (x0 + w * 0.84, y0 + h * 0.46)]
    d.line(pts, fill=trend, width=int(lw * 1.9), joint="curve")
    for x, y in (pts[0],):
        d.ellipse([x - lw, y - lw, x + lw, y + lw], fill=trend)
    ex, ey = pts[-1]
    rr = lw * 1.9
    d.ellipse([ex - rr, ey - rr, ex + rr, ey + rr], fill=trend)
    img = img.rotate(-7, resample=Image.BICUBIC, center=(n / 2, n / 2))
    return img, img.getchannel("A")


def draw_icon(size: int, kind: str) -> Image.Image:
    n = size * SS
    if kind == "monochrome":
        img, _ = glyph(n, 0.6, mono=True)
        return img.resize((size, size), Image.LANCZOS)
    tile = gradient(n).convert("RGBA")
    scale = {"any": 0.74, "maskable": 0.58, "apple": 0.66, "favicon": 0.86}[kind]
    g, alpha = glyph(n, scale)
    shadow = Image.new("RGBA", (n, n), (8, 30, 70, 0))
    shadow.putalpha(alpha.point(lambda v: v * 0.35).filter(ImageFilter.GaussianBlur(n * 0.025)))
    tile.alpha_composite(shadow, (0, int(n * 0.018)))
    tile.alpha_composite(g)
    if kind in ("any", "favicon"):
        mask = Image.new("L", (n, n), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, n - 1, n - 1], radius=int(n * 0.22), fill=255)
        tile.putalpha(mask)
    out = tile.resize((size, size), Image.LANCZOS)
    return out.convert("RGB") if kind == "apple" else out


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    draw_icon(192, "any").save(OUT / "icon-192.png", optimize=True)
    draw_icon(512, "any").save(OUT / "icon-512.png", optimize=True)
    draw_icon(512, "maskable").save(OUT / "icon-maskable-512.png", optimize=True)
    draw_icon(512, "monochrome").save(OUT / "icon-monochrome-512.png", optimize=True)
    draw_icon(180, "apple").save(OUT / "apple-touch-icon.png", optimize=True)
    draw_icon(32, "favicon").save(OUT / "favicon-32.png", optimize=True)
    print("wrote", sorted(p.name for p in OUT.glob("*.png")))
