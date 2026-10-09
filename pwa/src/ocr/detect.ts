/**
 * Find the receipt (a bright paper quadrilateral) in a photo.
 *
 * Runs on a small grayscale copy (about 480 px on the long side) in a Web Worker. Two candidate
 * masks are built and the more plausible one wins:
 *
 *  1. brightness: blur, Otsu threshold, morphological closing (fills the printed text) and opening
 *     (cuts thin bridges to other bright things), largest connected component, holes filled;
 *  2. edges: Sobel gradient magnitude, threshold, dilation so the paper outline becomes a closed
 *     contour, holes filled (the inside of the outline), erosion back.
 *
 * The component's convex hull gives the 4 corners as the largest-area quadrilateral with vertices
 * on the hull. Each side is then refined with a total-least-squares line fit to the boundary pixels
 * near it, and neighbouring lines are intersected, which recovers corners that are rounded, torn or
 * shadowed. A candidate is accepted only if it is convex, not too small, and fills its quadrilateral
 * (solidity). Without a plausible candidate the whole image is returned with `found: false`.
 */
import { cross, dist, fullQuad, isReasonableQuad, orderQuad, polygonArea, type Pt, type Quad } from './geometry';

export interface Detection {
  quad: Quad;
  found: boolean;
  /** solidity of the winning candidate (component area / quadrilateral area), 0 if none */
  score: number;
  method: 'brightness' | 'edges' | 'none';
}

/** Box blur of radius r (separable, running sums). */
export function boxBlur(src: Uint8ClampedArray, w: number, h: number, r: number): Uint8ClampedArray {
  const tmp = new Float32Array(w * h);
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = -r; x <= r; x++) s += src[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = s / (2 * r + 1);
      s += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / (2 * r + 1);
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

function otsuOf(values: ArrayLike<number>, bins = 256): number {
  const hist = new Float64Array(bins);
  for (let i = 0; i < values.length; i++) hist[values[i]]++;
  const total = values.length;
  let sumAll = 0;
  for (let i = 0; i < bins; i++) sumAll += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = -1;
  let thr = bins >> 1;
  for (let t = 0; t < bins; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const between = wB * wF * (sumB / wB - (sumAll - sumB) / wF) ** 2;
    if (between > best) {
      best = between;
      thr = t;
    }
  }
  return thr;
}

/** Binary dilation (`grow`) or erosion with a (2r+1)² square, separable via running counts. */
export function morph(mask: Uint8Array, w: number, h: number, r: number, grow: boolean): Uint8Array {
  if (r <= 0) return mask.slice();
  const pass = (src: Uint8Array, len: number, lines: number, at: (line: number, i: number) => number) => {
    const out = new Uint8Array(src.length);
    for (let l = 0; l < lines; l++) {
      let count = 0; // number of set pixels in the window [i - r, i + r] (outside counts as unset for grow, set for shrink)
      const val = (i: number) => (i < 0 || i >= len ? (grow ? 0 : 1) : src[at(l, i)]);
      for (let i = -r; i <= r; i++) count += val(i);
      for (let i = 0; i < len; i++) {
        out[at(l, i)] = grow ? (count > 0 ? 1 : 0) : (count === 2 * r + 1 ? 1 : 0);
        count += val(i + r + 1) - val(i - r);
      }
    }
    return out;
  };
  const rows = pass(mask, w, h, (y, x) => y * w + x);
  return pass(rows, h, w, (x, y) => y * w + x);
}

/** Largest 4-connected component of a binary mask; returns the component mask and its area. */
export function largestComponent(mask: Uint8Array, w: number, h: number): { comp: Uint8Array; area: number } {
  const label = new Int32Array(w * h);
  const stack = new Int32Array(w * h);
  let bestLabel = 0;
  let bestArea = 0;
  let next = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || label[start]) continue;
    next++;
    let sp = 0;
    let area = 0;
    stack[sp++] = start;
    label[start] = next;
    while (sp) {
      const p = stack[--sp];
      area++;
      const x = p % w;
      const nbs = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w];
      for (const q of nbs) {
        if (q >= 0 && q < mask.length && mask[q] && !label[q]) {
          label[q] = next;
          stack[sp++] = q;
        }
      }
    }
    if (area > bestArea) {
      bestArea = area;
      bestLabel = next;
    }
  }
  const comp = new Uint8Array(w * h);
  for (let i = 0; i < comp.length; i++) comp[i] = label[i] === bestLabel && bestLabel ? 1 : 0;
  return { comp, area: bestArea };
}

/** Set every unset pixel that cannot be reached from the image border through unset pixels. */
export function fillHoles(mask: Uint8Array, w: number, h: number): Uint8Array {
  const outside = new Uint8Array(w * h);
  const stack: number[] = [];
  const seed = (p: number) => {
    if (!mask[p] && !outside[p]) {
      outside[p] = 1;
      stack.push(p);
    }
  };
  for (let x = 0; x < w; x++) {
    seed(x);
    seed((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    seed(y * w);
    seed(y * w + w - 1);
  }
  while (stack.length) {
    const p = stack.pop()!;
    const x = p % w;
    if (x > 0) seed(p - 1);
    if (x < w - 1) seed(p + 1);
    if (p >= w) seed(p - w);
    if (p + w < w * h) seed(p + w);
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = outside[i] ? 0 : 1;
  return out;
}

/** Outer boundary samples of a filled component: first/last set pixel of every row and column. */
export function boundaryPoints(comp: Uint8Array, w: number, h: number): Pt[] {
  const pts: Pt[] = [];
  for (let y = 0; y < h; y++) {
    let a = -1;
    let b = -1;
    for (let x = 0; x < w; x++) {
      if (comp[y * w + x]) {
        if (a < 0) a = x;
        b = x;
      }
    }
    if (a >= 0) pts.push({ x: a, y: y + 0.5 }, { x: b + 1, y: y + 0.5 });
  }
  for (let x = 0; x < w; x++) {
    let a = -1;
    let b = -1;
    for (let y = 0; y < h; y++) {
      if (comp[y * w + x]) {
        if (a < 0) a = y;
        b = y;
      }
    }
    if (a >= 0) pts.push({ x: x + 0.5, y: a }, { x: x + 0.5, y: b + 1 });
  }
  return pts;
}

/** Convex hull (Andrew's monotone chain), clockwise in image coordinates, collinear points dropped. */
export function convexHull(points: readonly Pt[]): Pt[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const lower: Pt[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** The largest-area quadrilateral whose vertices are hull vertices (O(n³) on a capped hull). */
export function maxAreaQuad(hull: readonly Pt[]): Pt[] {
  let pts = hull;
  if (pts.length > 160) {
    const step = pts.length / 160;
    pts = Array.from({ length: 160 }, (_, i) => hull[Math.floor(i * step)]);
  }
  const n = pts.length;
  if (n <= 4) return [...pts];
  const tri = (a: Pt, b: Pt, c: Pt) => Math.abs(cross(a, b, c)) / 2;
  let best = -1;
  let bestIdx = [0, 1, 2, 3];
  for (let i = 0; i < n; i++) {
    for (let k = i + 2; k < n; k++) {
      // best j strictly between i and k, best l strictly between k and i (wrapping)
      let aj = -1;
      let j = -1;
      for (let t = i + 1; t < k; t++) {
        const a = tri(pts[i], pts[t], pts[k]);
        if (a > aj) [aj, j] = [a, t];
      }
      let al = -1;
      let l = -1;
      for (let t = k + 1; t < n + i; t++) {
        const a = tri(pts[k], pts[t % n], pts[i]);
        if (a > al) [al, l] = [a, t % n];
      }
      if (j >= 0 && l >= 0 && aj + al > best) {
        best = aj + al;
        bestIdx = [i, j, k, l];
      }
    }
  }
  return bestIdx.map((i) => pts[i]);
}

interface Line {
  /** point on the line */
  p: Pt;
  /** unit direction */
  d: Pt;
}

function fitLine(pts: readonly Pt[]): Line {
  const n = pts.length;
  const mx = pts.reduce((s, p) => s + p.x, 0) / n;
  const my = pts.reduce((s, p) => s + p.y, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of pts) {
    sxx += (p.x - mx) ** 2;
    sxy += (p.x - mx) * (p.y - my);
    syy += (p.y - my) ** 2;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy); // principal axis
  return { p: { x: mx, y: my }, d: { x: Math.cos(theta), y: Math.sin(theta) } };
}

function intersect(a: Line, b: Line): Pt | null {
  const den = a.d.x * b.d.y - a.d.y * b.d.x;
  if (Math.abs(den) < 1e-6) return null;
  const t = ((b.p.x - a.p.x) * b.d.y - (b.p.y - a.p.y) * b.d.x) / den;
  return { x: a.p.x + t * a.d.x, y: a.p.y + t * a.d.y };
}

/** Refine the corners by fitting a line to the boundary points along each side. */
export function refineQuad(q: Quad, boundary: readonly Pt[]): Quad {
  const diag = Math.max(dist(q[0], q[2]), dist(q[1], q[3]));
  const tol = 0.025 * diag;
  const lines: (Line | null)[] = [];
  for (let s = 0; s < 4; s++) {
    const a = q[s];
    const b = q[(s + 1) % 4];
    const len = dist(a, b);
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    const near = boundary.filter((p) => {
      const t = ((p.x - a.x) * ux + (p.y - a.y) * uy) / len;
      const off = Math.abs((p.x - a.x) * uy - (p.y - a.y) * ux);
      return t > 0.12 && t < 0.88 && off < tol;
    });
    lines.push(near.length >= 8 ? fitLine(near) : null);
  }
  const out = q.map((corner, i) => {
    const l1 = lines[(i + 3) % 4];
    const l2 = lines[i];
    const p = l1 && l2 ? intersect(l1, l2) : null;
    return p && dist(p, corner) < 0.08 * diag ? p : corner;
  }) as Quad;
  return isReasonableQuad(out) ? out : q;
}

interface Candidate {
  quad: Quad;
  solidity: number;
}

function candidateFrom(mask: Uint8Array, gray: Uint8ClampedArray, w: number, h: number): Candidate | null {
  const { comp, area } = largestComponent(mask, w, h);
  const imgArea = w * h;
  if (area < 0.06 * imgArea) return null;
  const filled = fillHoles(comp, w, h);
  let filledArea = 0;
  for (const v of filled) filledArea += v;
  if (filledArea > 0.985 * imgArea) return null; // the "paper" is the whole photo: nothing to crop
  // paper must be brighter than its surroundings (rejects e.g. the printed text block on a receipt
  // that fills the photo, whose edges also form a closed region)
  let inSum = 0;
  let outSum = 0;
  for (let i = 0; i < filled.length; i++) {
    if (filled[i]) inSum += gray[i];
    else outSum += gray[i];
  }
  if (inSum / filledArea < outSum / (imgArea - filledArea) + 12) return null;
  const boundary = boundaryPoints(filled, w, h);
  const hull = convexHull(boundary);
  if (hull.length < 4) return null;
  let quad = orderQuad(maxAreaQuad(hull));
  if (!isReasonableQuad(quad)) return null;
  quad = refineQuad(quad, boundary);
  const qArea = polygonArea(quad);
  if (qArea < 0.08 * imgArea) return null;
  const solidity = filledArea / qArea;
  if (solidity < 0.82 || solidity > 1.12) return null;
  // clamp corners to the image (a corner may lie slightly outside after the line fit)
  const clamped = quad.map((p) => ({ x: Math.min(w, Math.max(0, p.x)), y: Math.min(h, Math.max(0, p.y)) })) as Quad;
  return { quad: clamped, solidity };
}

function brightnessMask(blur: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const thr = otsuOf(blur);
  let mask: Uint8Array = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = blur[i] > thr ? 1 : 0;
  const r = Math.max(2, Math.round(Math.min(w, h) / 90));
  mask = morph(morph(mask, w, h, r, true), w, h, r, false); // close: fill printed text
  mask = morph(morph(mask, w, h, 2, false), w, h, 2, true); // open: cut thin bridges
  return mask;
}

function edgeMask(blur: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const mag = new Uint8ClampedArray(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = blur[i - w + 1] + 2 * blur[i + 1] + blur[i + w + 1] - blur[i - w - 1] - 2 * blur[i - 1] - blur[i + w - 1];
      const gy = blur[i + w - 1] + 2 * blur[i + w] + blur[i + w + 1] - blur[i - w - 1] - 2 * blur[i - w] - blur[i - w + 1];
      mag[i] = Math.min(255, Math.hypot(gx, gy) / 4);
    }
  }
  const thr = Math.max(12, otsuOf(mag));
  let mask: Uint8Array = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = mag[i] > thr ? 1 : 0;
  const r = Math.max(1, Math.round(Math.min(w, h) / 160));
  mask = morph(mask, w, h, r, true);
  mask = fillHoles(mask, w, h);
  return morph(mask, w, h, r + 1, false);
}

/** Detect the receipt in a small grayscale image (w×h). Corners are in that image's pixels. */
export function detectReceipt(gray: Uint8ClampedArray, w: number, h: number): Detection {
  const blur = boxBlur(gray, w, h, Math.max(1, Math.round(Math.min(w, h) / 200)));
  const candidates: [Detection['method'], Candidate | null][] = [
    ['brightness', candidateFrom(brightnessMask(blur, w, h), blur, w, h)],
    ['edges', candidateFrom(edgeMask(blur, w, h), blur, w, h)],
  ];
  let best: Detection = { quad: fullQuad(w, h), found: false, score: 0, method: 'none' };
  for (const [method, c] of candidates) {
    // prefer the candidate that fills its quadrilateral best (closest to solidity 1)
    if (c && (best.method === 'none' || Math.abs(1 - c.solidity) < Math.abs(1 - best.score))) {
      best = { quad: c.quad, found: true, score: c.solidity, method };
    }
  }
  return best;
}
