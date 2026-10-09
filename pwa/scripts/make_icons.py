"""Render the PWA icons (pwa/public/icons/*.png) with Pillow.

Run from the repository root: uv run python pwa/scripts/make_icons.py
"""

from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[1] / "public" / "icons"
BG = (31, 95, 191)
PAPER = (255, 254, 251)
INK = (87, 85, 79)
TREND = (235, 104, 52)


def draw_icon(size: int, maskable: bool) -> Image.Image:
    s = 4  # supersample
    n = size * s
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if maskable:
        d.rectangle([0, 0, n, n], fill=BG)
        scale = 0.62  # keep the glyph inside the 80% safe zone
    else:
        d.rounded_rectangle([0, 0, n - 1, n - 1], radius=int(n * 0.22), fill=BG)
        scale = 0.78
    w, h = n * scale * 0.62, n * scale
    x0, y0 = (n - w) / 2, (n - h) / 2
    teeth = 6
    tw = w / teeth
    poly = [(x0, y0), (x0 + w, y0), (x0 + w, y0 + h)]
    for i in range(teeth, 0, -1):
        poly += [(x0 + (i - 0.5) * tw, y0 + h - tw * 0.6), (x0 + (i - 1) * tw, y0 + h)]
    d.polygon(poly, fill=PAPER)
    lw = max(2, int(n * 0.022))
    for k, frac in enumerate((0.16, 0.27, 0.38)):
        y = y0 + h * frac
        d.line([(x0 + w * 0.16, y), (x0 + w * (0.84 if k != 1 else 0.6), y)], fill=INK, width=lw)
    pts = [(x0 + w * 0.14, y0 + h * 0.80), (x0 + w * 0.40, y0 + h * 0.64), (x0 + w * 0.60, y0 + h * 0.71),
           (x0 + w * 0.86, y0 + h * 0.50)]
    d.line(pts, fill=TREND, width=int(lw * 1.8), joint="curve")
    r = lw * 1.6
    ex, ey = pts[-1]
    d.ellipse([ex - r, ey - r, ex + r, ey + r], fill=TREND)
    return img.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    draw_icon(192, False).save(OUT / "icon-192.png")
    draw_icon(512, False).save(OUT / "icon-512.png")
    draw_icon(512, True).save(OUT / "icon-maskable-512.png")
    print("wrote", sorted(p.name for p in OUT.glob("*.png")))
