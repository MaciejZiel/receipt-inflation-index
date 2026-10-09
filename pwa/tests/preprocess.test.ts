import { describe, expect, it } from 'vitest';
import { adaptiveThreshold, autocontrast, estimateSkew, otsu, toGray } from '../src/ocr/preprocess';

/** Synthetic "text page": dark horizontal bars on white, optionally sheared by `deg`. */
function page(w: number, h: number, deg: number): Uint8ClampedArray {
  const g = new Uint8ClampedArray(w * h).fill(240);
  const t = Math.tan((deg * Math.PI) / 180);
  for (let line = 20; line < h - 20; line += 18) {
    for (let x = 20; x < w - 20; x++) {
      if ((x >> 3) % 3 === 2) continue; // gaps between "words"
      for (let k = 0; k < 6; k++) {
        const y = Math.round(line + k + x * t);
        if (y >= 0 && y < h) g[y * w + x] = 20;
      }
    }
  }
  return g;
}

describe('image preprocessing', () => {
  it('converts RGBA to luma', () => {
    expect([...toGray(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]))]).toEqual([255, 0, 76]);
  });

  it('stretches contrast like PIL autocontrast', () => {
    const g = new Uint8ClampedArray(1000).map((_, i) => 100 + (i % 51));
    const out = autocontrast(g, 1);
    expect(Math.min(...out)).toBe(0);
    expect(Math.max(...out)).toBe(255);
  });

  it('finds an Otsu threshold between ink and paper', () => {
    const t = otsu(page(200, 200, 0));
    expect(t).toBeGreaterThanOrEqual(20);
    expect(t).toBeLessThan(240);
  });

  it.each([0, 1.5, -2.4, 4])('estimates skew of %s°', (deg) => {
    const w = 400;
    const h = 400;
    expect(Math.abs(estimateSkew(page(w, h, deg), w, h) - deg)).toBeLessThanOrEqual(0.3);
  });

  it('adaptive threshold keeps ink under a shadow gradient', () => {
    const w = 200;
    const h = 200;
    const g = page(w, h, 0).map((v, i) => Math.max(0, v - Math.floor((i % w) / 2))); // darker to the right
    const bin = adaptiveThreshold(g, w, h);
    expect(new Set(bin)).toEqual(new Set([0, 255]));
    expect(bin[25 * w + 190]).toBe(255); // shaded paper stays white
    expect(bin[22 * w + 170]).toBe(0); // ink stays black
  });
});
