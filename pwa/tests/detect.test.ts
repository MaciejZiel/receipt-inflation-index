import { describe, expect, it } from 'vitest';
import { detectReceipt, convexHull, fillHoles, largestComponent, morph } from '../src/ocr/detect';
import { applyH, dist, homography, isFullFrame, isReasonableQuad, orderQuad, warpGray, warpSize, type Quad } from '../src/ocr/geometry';
import { estimateSkew } from '../src/ocr/preprocess';

/** Deterministic PRNG (mulberry32). */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A synthetic "photo": a noisy dark table with a bright receipt (quad `q`) printed with dark text
 * lines, under a lighting gradient.
 */
function photo(w: number, h: number, q: Quad, seed = 1, bg = 70): Uint8ClampedArray {
  const rand = rng(seed);
  const toUnit = homography(q, [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]);
  const g = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = applyH(toUnit, { x: x + 0.5, y: y + 0.5 });
      let v = bg + 25 * Math.sin(x / 9) + (rand() - 0.5) * 30;
      if (u.x >= 0 && u.x <= 1 && u.y >= 0 && u.y <= 1) {
        v = 235 + (rand() - 0.5) * 12;
        const line = (u.y * 40) % 1;
        if (u.y > 0.05 && u.y < 0.95 && u.x > 0.08 && u.x < 0.92 && line < 0.35 && (Math.floor(u.x * 30) % 4) !== 3) v = 40;
      }
      g[y * w + x] = v * (1 - 0.25 * (x / w));
    }
  }
  return g;
}

const maxCornerErr = (a: Quad, b: Quad) => Math.max(...a.map((p, i) => dist(p, b[i])));

describe('geometry', () => {
  it('solves a homography that maps the 4 corners', () => {
    const src: Quad = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }];
    const dst: Quad = [{ x: 12, y: 30 }, { x: 95, y: 18 }, { x: 110, y: 190 }, { x: 5, y: 170 }];
    const m = homography(src, dst);
    src.forEach((p, i) => {
      const r = applyH(m, p);
      expect(r.x).toBeCloseTo(dst[i].x, 6);
      expect(r.y).toBeCloseTo(dst[i].y, 6);
    });
  });

  it('orders corners clockwise from the top-left and validates shapes', () => {
    const q = orderQuad([{ x: 90, y: 100 }, { x: 10, y: 5 }, { x: 5, y: 95 }, { x: 100, y: 10 }]);
    expect(q).toEqual([{ x: 10, y: 5 }, { x: 100, y: 10 }, { x: 90, y: 100 }, { x: 5, y: 95 }]);
    expect(isReasonableQuad(q)).toBe(true);
    expect(isReasonableQuad([q[0], q[2], q[1], q[3]])).toBe(false); // self-intersecting
    expect(isFullFrame([{ x: 1, y: 0 }, { x: 99, y: 1 }, { x: 100, y: 100 }, { x: 0, y: 99 }], 100, 100)).toBe(true);
    expect(isFullFrame(q, 100, 100)).toBe(false);
  });

  it('warps the full frame onto itself', () => {
    const w = 40;
    const h = 30;
    const src = new Uint8ClampedArray(w * h).map((_, i) => (i * 7) % 256);
    const out = warpGray(src, w, h, [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }], w, h);
    expect([...out]).toEqual([...src]);
  });

  it('straightens a rotated receipt so its text lines become horizontal', () => {
    const w = 400;
    const h = 500;
    const a = (15 * Math.PI) / 180;
    const c = { x: 200, y: 250 };
    const corners = [[-110, -170], [110, -170], [110, 170], [-110, 170]].map(([x, y]) => ({
      x: c.x + x * Math.cos(a) - y * Math.sin(a), y: c.y + x * Math.sin(a) + y * Math.cos(a),
    })) as Quad;
    const img = photo(w, h, corners);
    const { w: ow, h: oh } = warpSize(corners);
    expect(ow).toBe(220);
    expect(oh).toBe(340);
    const flat = warpGray(img, w, h, corners, ow, oh);
    expect(Math.abs(estimateSkew(flat, ow, oh))).toBeLessThanOrEqual(0.4);
  });
});

describe('morphology and components', () => {
  it('closes gaps, keeps the largest component and fills holes', () => {
    const w = 20;
    const h = 20;
    const m = new Uint8Array(w * h);
    for (let y = 2; y < 12; y++) for (let x = 2; x < 12; x++) if (!(x > 4 && x < 9 && y > 4 && y < 9)) m[y * w + x] = 1; // ring
    m[18 * w + 18] = 1; // speck
    const { comp, area } = largestComponent(m, w, h);
    expect(area).toBe(100 - 16);
    expect(comp[18 * w + 18]).toBe(0);
    const filled = fillHoles(comp, w, h);
    expect(filled.reduce((s, v) => s + v, 0)).toBe(100);
    const grown = morph(filled, w, h, 1, true);
    expect(grown.reduce((s, v) => s + v, 0)).toBe(144);
    expect(morph(grown, w, h, 1, false).reduce((s, v) => s + v, 0)).toBe(100);
  });

  it('computes a convex hull without interior or collinear points', () => {
    const pts = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 5, y: 5 }];
    expect(convexHull(pts)).toHaveLength(4);
  });
});

describe('receipt detection', () => {
  const W = 360;
  const H = 480;
  const cases: [string, Quad][] = [
    ['upright', [{ x: 80, y: 60 }, { x: 280, y: 60 }, { x: 280, y: 420 }, { x: 80, y: 420 }]],
    ['rotated 20°', [{ x: 122, y: 40 }, { x: 300, y: 105 }, { x: 205, y: 445 }, { x: 28, y: 380 }]],
    ['perspective', [{ x: 110, y: 50 }, { x: 250, y: 55 }, { x: 320, y: 440 }, { x: 40, y: 430 }]],
    ['small', [{ x: 140, y: 150 }, { x: 240, y: 160 }, { x: 230, y: 330 }, { x: 130, y: 320 }]],
  ];
  it.each(cases)('finds the corners of a %s receipt', (_, truth) => {
    const det = detectReceipt(photo(W, H, truth, 7), W, H);
    expect(det.found).toBe(true);
    expect(maxCornerErr(det.quad, truth)).toBeLessThan(0.015 * Math.hypot(W, H));
  });

  it('reports nothing to crop when the paper fills the photo', () => {
    const det = detectReceipt(photo(W, H, [{ x: -5, y: -5 }, { x: W + 5, y: -5 }, { x: W + 5, y: H + 5 }, { x: -5, y: H + 5 }]), W, H);
    expect(det.found).toBe(false);
    expect(isFullFrame(det.quad, W, H)).toBe(true);
  });

  it('reports nothing on a plain background', () => {
    const rand = rng(3);
    const g = new Uint8ClampedArray(W * H).map(() => 90 + rand() * 20);
    expect(detectReceipt(g, W, H).found).toBe(false);
  });
});
