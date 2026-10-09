/**
 * Client-side image preprocessing before OCR (all on canvas, on the device).
 *
 * Mirrors the Python extractor (grayscale, upscale narrow images to 1200 px, autocontrast with
 * 1 % cut-off) and adds what phone photos need: downscaling of large photos, a simple
 * projection-profile deskew, and an optional adaptive threshold for uneven lighting.
 * The pixel functions work on plain arrays so they are unit-tested without a browser.
 */

export interface PreprocessOptions {
  /** Upscale images narrower than this (Python reference: 1200). */
  minWidth: number;
  /** Downscale images wider than this (phone photos are often 3000–4000 px). */
  maxWidth: number;
  deskew: boolean;
  /** Local-mean (Bradley) threshold; helps with shadows, can hurt on clean scans. */
  threshold: boolean;
}

export const DEFAULT_OPTIONS: PreprocessOptions = { minWidth: 1200, maxWidth: 2000, deskew: true, threshold: false };

export interface PreprocessResult {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  skewDeg: number;
  ms: number;
}

/** ITU-R 601 luma with the same fixed-point rounding as PIL `convert("L")`. */
export function toGray(rgba: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length / 4);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) {
    out[j] = (rgba[i] * 19595 + rgba[i + 1] * 38470 + rgba[i + 2] * 7471 + 0x8000) >> 16;
  }
  return out;
}

/** PIL `ImageOps.autocontrast(img, cutoff)`: clip `cutoffPct` % at both ends, stretch to 0–255. */
export function autocontrast(gray: Uint8ClampedArray, cutoffPct = 1): Uint8ClampedArray {
  const hist = new Uint32Array(256);
  for (const v of gray) hist[v]++;
  const cut = Math.floor((gray.length * cutoffPct) / 100);
  let lo = 0;
  let acc = 0;
  while (lo < 255 && acc + hist[lo] <= cut) acc += hist[lo++];
  let hi = 255;
  acc = 0;
  while (hi > 0 && acc + hist[hi] <= cut) acc += hist[hi--];
  if (hi <= lo) return gray.slice();
  const scale = 255 / (hi - lo);
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = Math.round((v - lo) * scale);
  return gray.map((v) => lut[v]);
}

/** Otsu threshold of a grayscale buffer. */
export function otsu(gray: Uint8ClampedArray): number {
  const hist = new Float64Array(256);
  for (const v of gray) hist[v]++;
  const total = gray.length;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let thr = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      thr = t;
    }
  }
  return thr;
}

/**
 * Estimate text skew in degrees (positive = text lines slope downwards to the right in image
 * coordinates; rotate by the negative value to straighten). Projection-profile method: the angle whose
 * row histogram of dark pixels has the highest variance (sharpest text lines) wins.
 */
export function estimateSkew(gray: Uint8ClampedArray, w: number, h: number, maxDeg = 5, stepDeg = 0.2): number {
  const thr = otsu(gray);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (gray[y * w + x] <= thr) { // Otsu: values <= threshold are the dark class
        xs.push(x);
        ys.push(y);
      }
    }
  }
  if (xs.length < 50) return 0;
  const n = xs.length;
  const diag = Math.ceil(Math.hypot(w, h)) + 2;
  const score = (deg: number) => {
    const a = (deg * Math.PI) / 180;
    const sin = Math.sin(a);
    const cos = Math.cos(a);
    const rows = new Float64Array(2 * diag);
    for (let i = 0; i < n; i++) rows[Math.round(ys[i] * cos - xs[i] * sin) + diag]++;
    let s = 0;
    for (const r of rows) s += r * r;
    return s;
  };
  let bestDeg = 0;
  let bestScore = score(0);
  for (let d = -maxDeg; d <= maxDeg + 1e-9; d += stepDeg) {
    const s = score(d);
    if (s > bestScore * 1.0001) {
      bestScore = s;
      bestDeg = d;
    }
  }
  return Math.round(bestDeg * 100) / 100;
}

/** Bradley–Roth adaptive threshold using an integral image. */
export function adaptiveThreshold(gray: Uint8ClampedArray, w: number, h: number, win = 0, t = 0.15): Uint8ClampedArray {
  const s = win || Math.max(15, Math.floor(w / 16) | 1);
  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 1; y <= h; y++) {
    let row = 0;
    for (let x = 1; x <= w; x++) {
      row += gray[(y - 1) * w + (x - 1)];
      integral[y * (w + 1) + x] = integral[(y - 1) * (w + 1) + x] + row;
    }
  }
  const out = new Uint8ClampedArray(gray.length);
  const r = Math.floor(s / 2);
  for (let y = 0; y < h; y++) {
    const y1 = Math.max(0, y - r);
    const y2 = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) {
      const x1 = Math.max(0, x - r);
      const x2 = Math.min(w - 1, x + r);
      const count = (x2 - x1 + 1) * (y2 - y1 + 1);
      const sum = integral[(y2 + 1) * (w + 1) + (x2 + 1)] - integral[y1 * (w + 1) + (x2 + 1)]
        - integral[(y2 + 1) * (w + 1) + x1] + integral[y1 * (w + 1) + x1];
      out[y * w + x] = gray[y * w + x] * count < sum * (1 - t) ? 0 : 255;
    }
  }
  return out;
}

function grayToImageData(gray: Uint8ClampedArray, w: number, h: number): ImageData {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    rgba[j] = rgba[j + 1] = rgba[j + 2] = gray[i];
    rgba[j + 3] = 255;
  }
  return new ImageData(rgba, w, h);
}

function canvas2d(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D niedostępny');
  return [c, ctx];
}

/** Decode a photo (honouring EXIF orientation) into a canvas, downscaled to at most `maxSide` px. */
export async function loadImage(file: Blob, maxSide = 3000): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  const [c, ctx] = canvas2d(w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  return c;
}

/** Grayscale copy of a canvas, downscaled so its long side is at most `maxSide` (for detection). */
export function grayCopy(src: HTMLCanvasElement, maxSide = Infinity): { gray: Uint8ClampedArray; w: number; h: number; scale: number } {
  const scale = Math.min(1, maxSide / Math.max(src.width, src.height));
  const w = Math.max(1, Math.round(src.width * scale));
  const h = Math.max(1, Math.round(src.height * scale));
  let ctx: CanvasRenderingContext2D;
  if (scale === 1) ctx = src.getContext('2d', { willReadFrequently: true })!;
  else {
    [, ctx] = canvas2d(w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(src, 0, 0, w, h);
  }
  return { gray: toGray(ctx.getImageData(0, 0, w, h).data), w, h, scale };
}

/** Canvas holding a grayscale buffer. */
export function grayCanvas(gray: Uint8ClampedArray, w: number, h: number): HTMLCanvasElement {
  const [c, ctx] = canvas2d(w, h);
  ctx.putImageData(grayToImageData(gray, w, h), 0, 0);
  return c;
}

/** Decode, then preprocess (see preprocessCanvas). */
export async function preprocess(file: Blob, opts: PreprocessOptions = DEFAULT_OPTIONS): Promise<PreprocessResult> {
  const t0 = performance.now();
  const res = preprocessCanvas(await loadImage(file), opts);
  return { ...res, ms: performance.now() - t0 };
}

/** Resize, grayscale, autocontrast, deskew, optional threshold. */
export function preprocessCanvas(src: HTMLCanvasElement, opts: PreprocessOptions = DEFAULT_OPTIONS): PreprocessResult {
  const t0 = performance.now();
  let scale = 1;
  if (src.width < opts.minWidth) scale = opts.minWidth / src.width;
  else if (src.width > opts.maxWidth) scale = opts.maxWidth / src.width;
  const w = Math.round(src.width * scale);
  const h = Math.round(src.height * scale);
  const [c1, ctx1] = canvas2d(w, h);
  ctx1.imageSmoothingEnabled = true;
  ctx1.imageSmoothingQuality = 'high';
  ctx1.drawImage(src, 0, 0, w, h);
  let gray = autocontrast(toGray(ctx1.getImageData(0, 0, w, h).data), 1);
  ctx1.putImageData(grayToImageData(gray, w, h), 0, 0);

  let skewDeg = 0;
  let out = c1;
  if (opts.deskew) {
    // estimate on a small copy (fast), rotate the full-size image
    const sw = Math.min(800, w);
    const sh = Math.round((h * sw) / w);
    const [, sctx] = canvas2d(sw, sh);
    sctx.drawImage(c1, 0, 0, sw, sh);
    skewDeg = estimateSkew(toGray(sctx.getImageData(0, 0, sw, sh).data), sw, sh);
    if (Math.abs(skewDeg) >= 0.3) {
      const a = (-skewDeg * Math.PI) / 180;
      const rw = Math.ceil(Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a)));
      const rh = Math.ceil(Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a)));
      const [c2, ctx2] = canvas2d(rw, rh);
      ctx2.fillStyle = '#fff';
      ctx2.fillRect(0, 0, rw, rh);
      ctx2.translate(rw / 2, rh / 2);
      ctx2.rotate(a);
      ctx2.drawImage(c1, -w / 2, -h / 2);
      out = c2;
    }
  }
  if (opts.threshold) {
    const ctx = out.getContext('2d', { willReadFrequently: true })!;
    gray = toGray(ctx.getImageData(0, 0, out.width, out.height).data);
    ctx.putImageData(grayToImageData(adaptiveThreshold(gray, out.width, out.height), out.width, out.height), 0, 0);
  }
  return { canvas: out, width: out.width, height: out.height, skewDeg, ms: performance.now() - t0 };
}
