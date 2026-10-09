/**
 * Hand-rolled SVG charts (no chart library): a line/dot chart with a shared y axis, crosshair and
 * tooltip, and HTML horizontal bars. Colours come from CSS custom properties (--series-1..3).
 */
import { h } from './dom';

const SVG = 'http://www.w3.org/2000/svg';

function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text?: string): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

export interface XYPoint {
  x: number;
  y: number;
  /** extra text for the tooltip */
  note?: string;
}

export interface XYSeries {
  name: string;
  /** CSS colour, e.g. var(--series-1) */
  color: string;
  kind: 'line' | 'dots' | 'line+dots';
  points: XYPoint[];
  dashed?: boolean;
}

export interface XYChartOptions {
  series: XYSeries[];
  xFormat: (x: number) => string;
  yFormat: (y: number) => string;
  /** axis caption, e.g. "Indeks, wrz 2025 = 100" */
  yTitle: string;
  /** horizontal reference line (e.g. 100) */
  refY?: number;
  height?: number;
  /** x tick positions; default: ~5 evenly spaced data x values */
  xTicks?: number[];
  ariaLabel: string;
}

function niceTicks(min: number, max: number, count = 5): number[] {
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => st >= raw) ?? raw;
  const out: number[] = [];
  // extend to the enclosing nice bounds so every mark sits inside the gridlines
  for (let v = Math.floor(min / step + 1e-9) * step; v < max + step - 1e-9; v += step) out.push(Math.round(v / step) * step);
  return out;
}

export function xyChart(opts: XYChartOptions): HTMLElement {
  const W = 360;
  const H = opts.height ?? 230;
  const M = { l: 40, r: 10, t: 12, b: 26 };
  const all = opts.series.flatMap((se) => se.points);
  const wrap = h('figure', { class: 'chart' });
  if (!all.length) {
    wrap.append(h('p', { class: 'muted' }, 'Brak danych do wykresu.'));
    return wrap;
  }
  const xs = all.map((p) => p.x);
  const ys = all.map((p) => p.y).concat(opts.refY !== undefined ? [opts.refY] : []);
  let [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  if (x0 === x1) {
    x0 -= 1;
    x1 += 1;
  }
  const yt = niceTicks(Math.min(...ys), Math.max(...ys));
  const [y0, y1] = [Math.min(yt[0], Math.min(...ys)), Math.max(yt[yt.length - 1], Math.max(...ys))];
  const sx = (x: number) => M.l + ((x - x0) / (x1 - x0)) * (W - M.l - M.r);
  const sy = (y: number) => H - M.b - ((y - y0) / (y1 - y0 || 1)) * (H - M.t - M.b);

  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': opts.ariaLabel, class: 'chart-svg' });
  const grid = s('g', { class: 'grid' });
  for (const t of yt) {
    grid.append(s('line', { x1: M.l, x2: W - M.r, y1: sy(t), y2: sy(t) }));
    grid.append(s('text', { x: M.l - 6, y: sy(t) + 3.5, 'text-anchor': 'end', class: 'tick' }, opts.yFormat(t)));
  }
  const uniqX = [...new Set(xs)].sort((a, b) => a - b);
  const xTicks = opts.xTicks ?? (uniqX.length <= 5 ? uniqX
    : [0, 1, 2, 3, 4].map((i) => uniqX[Math.round((i * (uniqX.length - 1)) / 4)]));
  xTicks.forEach((t, i) => {
    const anchor = i === 0 && xTicks.length > 1 ? 'start' : i === xTicks.length - 1 && xTicks.length > 1 ? 'end' : 'middle';
    grid.append(s('text', { x: sx(t), y: H - 8, 'text-anchor': anchor, class: 'tick' }, opts.xFormat(t)));
  });
  svg.append(grid);
  if (opts.refY !== undefined) {
    svg.append(s('line', { x1: M.l, x2: W - M.r, y1: sy(opts.refY), y2: sy(opts.refY), class: 'ref' }));
  }
  for (const se of opts.series) {
    const pts = [...se.points].sort((a, b) => a.x - b.x);
    if (se.kind !== 'dots' && pts.length > 1) {
      svg.append(s('path', {
        d: pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(''),
        fill: 'none', stroke: se.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
        ...(se.dashed ? { 'stroke-dasharray': '5 4' } : {}),
      }));
    }
    if (se.kind !== 'line' || pts.length === 1) {
      for (const p of pts) {
        svg.append(s('circle', { cx: sx(p.x), cy: sy(p.y), r: se.kind === 'dots' ? 3.5 : 3, fill: se.color, class: 'dot' }));
      }
    }
  }
  const cross = s('line', { y1: M.t, y2: H - M.b, class: 'cross', visibility: 'hidden' });
  const marks = s('g');
  svg.append(cross, marks);

  const tip = h('div', { class: 'chart-tip', hidden: true });
  const plot = h('div', { class: 'chart-plot' }, svg, tip);
  const show = (clientX: number) => {
    const r = svg.getBoundingClientRect();
    const vx = ((clientX - r.left) / r.width) * W;
    let best = uniqX[0];
    for (const x of uniqX) if (Math.abs(sx(x) - vx) < Math.abs(sx(best) - vx)) best = x;
    cross.setAttribute('x1', String(sx(best)));
    cross.setAttribute('x2', String(sx(best)));
    cross.setAttribute('visibility', 'visible');
    marks.replaceChildren();
    tip.replaceChildren(h('div', { class: 'tip-title' }, opts.xFormat(best)));
    for (const se of opts.series) {
      for (const p of se.points.filter((q) => q.x === best)) {
        marks.append(s('circle', { cx: sx(p.x), cy: sy(p.y), r: 5, fill: se.color, class: 'hover-dot' }));
        tip.append(h('div', { class: 'tip-row' }, h('span', { class: 'swatch', style: `background:${se.color}` }),
          `${se.name}: `, h('b', {}, opts.yFormat(p.y)), p.note ? h('span', { class: 'muted' }, ` · ${p.note}`) : null));
      }
    }
    tip.hidden = false;
    const px = (sx(best) / W) * r.width;
    tip.style.left = `${Math.min(Math.max(px, 120), r.width - 120)}px`;
  };
  const hide = () => {
    tip.hidden = true;
    cross.setAttribute('visibility', 'hidden');
    marks.replaceChildren();
  };
  svg.addEventListener('pointermove', (e) => show(e.clientX));
  svg.addEventListener('pointerdown', (e) => show(e.clientX));
  // touch: keep the tooltip after the finger lifts (pointerleave fires right after pointerup)
  svg.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') hide(); });

  const legend = opts.series.length > 1 ? h('div', { class: 'legend' }, opts.series.map((se) =>
    h('span', { class: 'legend-item' }, h('span', { class: `swatch${se.kind === 'dots' ? ' round' : ''}${se.dashed ? ' dashed' : ''}`, style: `background:${se.color}` }), se.name))) : null;
  wrap.append(h('figcaption', { class: 'chart-title' }, opts.yTitle), legend ?? '', plot);
  return wrap;
}

export interface Bar {
  label: string;
  value: number;
  text: string;
}

/** Horizontal bars as plain HTML (labels always visible, no hover needed). */
export function barList(bars: Bar[], ariaLabel: string): HTMLElement {
  const max = Math.max(...bars.map((b) => b.value), 0) || 1;
  return h('div', { class: 'bars', role: 'list', 'aria-label': ariaLabel }, bars.map((b) =>
    h('div', { class: 'bar-row', role: 'listitem' },
      h('div', { class: 'bar-label' }, b.label),
      h('div', { class: 'bar-track' }, h('div', { class: 'bar-fill', style: `width:${(b.value / max) * 100}%` })),
      h('div', { class: 'bar-value' }, b.text))));
}

/** Month string "YYYY-MM" <-> sequential number for the x axis. */
export const monthToX = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
export const xToMonth = (x: number) => `${Math.floor(x / 12)}-${String((x % 12) + 1).padStart(2, '0')}`;
