/**
 * Plane geometry for receipt cropping: quadrilaterals, homographies and perspective warping.
 * Pure functions on plain arrays (no DOM), so they run in a Web Worker and in unit tests.
 */

export interface Pt {
  x: number;
  y: number;
}

/** Corners in the order top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Pt, Pt, Pt, Pt];

export const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

/** z component of (b - a) × (c - a); > 0 when a, b, c turn clockwise in image coordinates (y down). */
export const cross = (a: Pt, b: Pt, c: Pt): number => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

/** Area of a simple polygon (shoelace formula). */
export function polygonArea(pts: readonly Pt[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

export function fullQuad(w: number, h: number): Quad {
  return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
}

export function scaleQuad(q: Quad, sx: number, sy = sx): Quad {
  return q.map((p) => ({ x: p.x * sx, y: p.y * sy })) as Quad;
}

/** True if every corner of `q` lies within `tol` (fraction of the diagonal) of the image corners. */
export function isFullFrame(q: Quad, w: number, h: number, tol = 0.015): boolean {
  const f = fullQuad(w, h);
  const d = Math.hypot(w, h) * tol;
  return q.every((p, i) => dist(p, f[i]) <= d);
}

/** Convex, clockwise, and every interior angle within [minDeg, 180 - minDeg]. */
export function isReasonableQuad(q: Quad, minDeg = 35): boolean {
  for (let i = 0; i < 4; i++) {
    const a = q[(i + 3) % 4];
    const b = q[i];
    const c = q[(i + 1) % 4];
    if (cross(a, b, c) <= 0) return false;
    const v1 = { x: a.x - b.x, y: a.y - b.y };
    const v2 = { x: c.x - b.x, y: c.y - b.y };
    const cos = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y) || 1);
    const deg = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
    if (deg < minDeg || deg > 180 - minDeg) return false;
  }
  return true;
}

/**
 * Order 4 points clockwise starting at the top-left one. "Top-left" is the corner with the smallest
 * x + y, which is right for receipts rotated by less than 45°.
 */
export function orderQuad(pts: readonly Pt[]): Quad {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const sorted = [...pts].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let start = 0;
  for (let i = 1; i < 4; i++) if (sorted[i].x + sorted[i].y < sorted[start].x + sorted[start].y) start = i;
  return [0, 1, 2, 3].map((k) => sorted[(start + k) % 4]) as Quad;
}

/** Size of the rectangle a quad is warped to: the longer of each pair of opposite edges. */
export function warpSize(q: Quad): { w: number; h: number } {
  return {
    w: Math.max(1, Math.round(Math.max(dist(q[0], q[1]), dist(q[3], q[2])))),
    h: Math.max(1, Math.round(Math.max(dist(q[0], q[3]), dist(q[1], q[2])))),
  };
}

/** Solve A x = b (n×n, Gaussian elimination with partial pivoting). */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-12) throw new Error('degenerate quadrilateral');
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      if (f) for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

/** Row-major 3×3 matrix H (h33 = 1) with dst ≈ H · src for the 4 correspondences. */
export function homography(src: readonly Pt[], dst: readonly Pt[]): number[] {
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(u, v);
  }
  return [...solve(a, b), 1];
}

export function applyH(m: readonly number[], p: Pt): Pt {
  const z = m[6] * p.x + m[7] * p.y + m[8];
  return { x: (m[0] * p.x + m[1] * p.y + m[2]) / z, y: (m[3] * p.x + m[4] * p.y + m[5]) / z };
}

/**
 * Perspective-warp the region `q` of a grayscale image to an upright `ow`×`oh` rectangle
 * (bilinear sampling; pixels outside the source become white paper).
 */
export function warpGray(src: Uint8ClampedArray, sw: number, sh: number, q: Quad, ow: number, oh: number): Uint8ClampedArray {
  const m = homography(fullQuad(ow, oh), q);
  const out = new Uint8ClampedArray(ow * oh);
  for (let y = 0; y < oh; y++) {
    const py = y + 0.5;
    // the homography is linear along a row before the perspective divide
    let X = m[0] * 0.5 + m[1] * py + m[2];
    let Y = m[3] * 0.5 + m[4] * py + m[5];
    let Z = m[6] * 0.5 + m[7] * py + m[8];
    for (let x = 0; x < ow; x++, X += m[0], Y += m[3], Z += m[6]) {
      const fx = X / Z - 0.5;
      const fy = Y / Z - 0.5;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      if (x0 < 0 || y0 < 0 || x0 >= sw - 1 || y0 >= sh - 1) {
        // clamp at the border instead of dropping the last row/column
        const cx = Math.min(sw - 1, Math.max(0, Math.round(fx)));
        const cy = Math.min(sh - 1, Math.max(0, Math.round(fy)));
        out[y * ow + x] = fx < -1 || fy < -1 || fx > sw || fy > sh ? 255 : src[cy * sw + cx];
        continue;
      }
      const ax = fx - x0;
      const ay = fy - y0;
      const i = y0 * sw + x0;
      const top = src[i] + (src[i + 1] - src[i]) * ax;
      const bot = src[i + sw] + (src[i + sw + 1] - src[i + sw]) * ax;
      out[y * ow + x] = top + (bot - top) * ay;
    }
  }
  return out;
}
