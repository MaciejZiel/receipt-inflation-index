"""Render SYNTHETIC "phone photos" of the 3 sample receipts for evaluating receipt detection.

Each sample receipt is placed on a procedurally generated table background, rotated and/or
perspective-distorted, lit unevenly, blurred, sprinkled with sensor noise and saved as JPEG,
like a hand-held phone photo. The ground truth JSON is the original one plus the receipt's
corners in the photo (TL, TR, BR, BL), so both corner detection and OCR can be scored.

Run from the repository root (output is gitignored):
    uv run python pwa/scripts/make_distorted_samples.py [--out pwa/eval/distorted]
"""

from __future__ import annotations

import argparse
import json
import math
import random
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

from receipt_index.config import SAMPLES_DIR

SAMPLES = ["synthetic_receipt_1_biedronka_clean", "synthetic_receipt_2_lidl_photo", "synthetic_receipt_3_zabka_noisy"]
CANVAS = (1200, 1600)  # 3:4 portrait, like a (downscaled) phone photo

# name: (rotation in degrees, keystone = how much narrower the far (top) edge is, receipt height
#        as a share of the photo height, background, lighting strength)
VARIANTS: dict[str, tuple[float, float, float, str, float]] = {
    "rot8": (8.0, 0.0, 0.78, "wood", 0.25),
    "rot20": (-20.0, 0.0, 0.70, "slate", 0.25),
    "persp": (0.0, 0.20, 0.82, "wood", 0.30),
    "persprot": (12.0, 0.14, 0.72, "slate", 0.45),
    "small": (-5.0, 0.08, 0.48, "wood", 0.30),
    # hard case: light-grey desk, little contrast between paper and background
    "lightbg": (6.0, 0.10, 0.75, "light", 0.25),
}


def homography(src: list[tuple[float, float]], dst: list[tuple[float, float]]) -> np.ndarray:
    """3x3 matrix H with dst ~ H @ src (4 point correspondences)."""
    a, b = [], []
    for (x, y), (u, v) in zip(src, dst):
        a.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        a.append([0, 0, 0, x, y, 1, -v * x, -v * y])
        b += [u, v]
    h = np.linalg.solve(np.array(a, float), np.array(b, float))
    return np.append(h, 1.0).reshape(3, 3)


def background(kind: str, rng: np.random.Generator) -> Image.Image:
    w, h = CANVAS
    low = Image.fromarray((rng.random((12, 9)) * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)
    low = np.asarray(low, float) / 255 - 0.5
    fine = rng.normal(0, 1, (h, w))
    if kind == "wood":
        base = np.array([132, 94, 62], float)
        # wood grain: stretched noise along x
        grain = Image.fromarray(((rng.random((h // 4, 24)) * 255)).astype(np.uint8)).resize((w, h), Image.BICUBIC)
        g = np.asarray(grain, float) / 255 - 0.5
        lum = 1 + 0.25 * g + 0.15 * low + 0.03 * fine
    elif kind == "light":
        base = np.array([196, 194, 188], float)
        lum = 1 + 0.08 * low + 0.03 * fine
    else:
        base = np.array([62, 70, 78], float)
        lum = 1 + 0.2 * low + 0.05 * fine
    rgb = np.clip(base[None, None, :] * lum[:, :, None], 0, 255).astype(np.uint8)
    return Image.fromarray(rgb, "RGB")


def place(receipt: Image.Image, rot: float, keystone: float, height_share: float,
          rng: random.Random) -> list[tuple[float, float]]:
    """Corners (TL, TR, BR, BL) of the receipt in the photo."""
    w, h = receipt.size
    cw, ch = CANVAS
    s = height_share * ch / h
    hw, hh = w * s / 2, h * s / 2
    # keystone: the far (top) edge is shorter, as when the phone is tilted towards the user
    quad = [(-hw * (1 - keystone), -hh), (hw * (1 - keystone), -hh), (hw, hh), (-hw, hh)]
    a = math.radians(rot)
    quad = [(x * math.cos(a) - y * math.sin(a), x * math.sin(a) + y * math.cos(a)) for x, y in quad]
    xs, ys = [p[0] for p in quad], [p[1] for p in quad]
    # shrink until it fits with a margin, then shift randomly within the free space
    fit = min(1.0, 0.94 * cw / (max(xs) - min(xs)), 0.94 * ch / (max(ys) - min(ys)))
    quad = [(x * fit, y * fit) for x, y in quad]
    xs, ys = [p[0] for p in quad], [p[1] for p in quad]
    free_x = (cw - (max(xs) - min(xs))) / 2 * 0.7
    free_y = (ch - (max(ys) - min(ys))) / 2 * 0.7
    cx, cy = cw / 2 + rng.uniform(-free_x, free_x), ch / 2 + rng.uniform(-free_y, free_y)
    return [(x + cx, y + cy) for x, y in quad]


def render(png: Path, variant: str, seed: int) -> tuple[Image.Image, list[tuple[float, float]]]:
    rot, keystone, share, bg_kind, light = VARIANTS[variant]
    rng = random.Random(seed)
    nrng = np.random.default_rng(seed)
    receipt = Image.open(png).convert("RGB")
    w, h = receipt.size
    corners = place(receipt, rot, keystone, share, rng)
    # PIL wants the inverse mapping (photo -> receipt) as 8 coefficients
    hinv = homography(corners, [(0, 0), (w, 0), (w, h), (0, h)])
    coeffs = (hinv / hinv[2, 2]).flatten()[:8]
    warped = receipt.transform(CANVAS, Image.PERSPECTIVE, tuple(coeffs), Image.BICUBIC, fillcolor=(0, 0, 0))
    mask = Image.new("L", (w, h), 255).transform(CANVAS, Image.PERSPECTIVE, tuple(coeffs), Image.BILINEAR, fillcolor=0)
    photo = background(bg_kind, nrng)
    # soft drop shadow below the paper
    shadow = mask.filter(ImageFilter.GaussianBlur(14))
    shadow = Image.eval(shadow, lambda v: int(v * 0.45))
    photo = Image.composite(Image.new("RGB", CANVAS, (0, 0, 0)), photo,
                            shadow.transform(CANVAS, Image.AFFINE, (1, 0, -6, 0, 1, -10)))
    photo = Image.composite(warped, photo, mask)
    # uneven light: brighter towards a random corner, slightly warm
    cw, ch = CANVAS
    yy, xx = np.mgrid[0:ch, 0:cw]
    lx, ly = rng.uniform(0, cw), rng.uniform(0, ch * 0.5)
    dist = np.hypot(xx - lx, yy - ly) / math.hypot(cw, ch)
    lum = 1 - light * dist
    arr = np.asarray(photo, float) * lum[:, :, None] * np.array([1.0, 0.98, 0.93])
    arr += nrng.normal(0, 4.0, arr.shape)
    photo = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGB").filter(ImageFilter.GaussianBlur(0.7))
    return photo, corners


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(Path(__file__).resolve().parents[1] / "eval" / "distorted"))
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for k, stem in enumerate(SAMPLES, start=1):
        png = SAMPLES_DIR / f"{stem}.png"
        truth = json.loads(png.with_suffix(".json").read_text(encoding="utf-8"))
        # the undistorted original too, so the evaluation shows that cropping does not hurt it
        (out / png.name).write_bytes(png.read_bytes())
        (out / f"{stem}.json").write_text(json.dumps({**truth, "variant": "original"}, ensure_ascii=False, indent=2),
                                          encoding="utf-8")
        for j, variant in enumerate(VARIANTS):
            photo, corners = render(png, variant, seed=100 * k + j)
            name = f"{stem}__{variant}"
            photo.save(out / f"{name}.jpg", quality=88)
            (out / f"{name}.json").write_text(json.dumps(
                {**truth, "source": png.name, "variant": variant, "photo_size": list(CANVAS),
                 "corners": [[round(x, 1), round(y, 1)] for x, y in corners]}, ensure_ascii=False, indent=2),
                encoding="utf-8")
            print("wrote", out / f"{name}.jpg")


if __name__ == "__main__":
    main()
