/**
 * Corner adjustment step between the photo and OCR: shows the detected receipt outline with four
 * draggable corner handles (pointer and keyboard), a magnifier while dragging, and lets the user
 * reset to the detection or use the whole photo.
 */
import type { Detection } from '../ocr/detect';
import { fullQuad, isReasonableQuad, type Quad } from '../ocr/geometry';
import { fill, h } from '../ui/dom';

const CORNER_LABELS = ['Lewy górny róg', 'Prawy górny róg', 'Prawy dolny róg', 'Lewy dolny róg'];
const SVG_NS = 'http://www.w3.org/2000/svg';

export interface CropOptions {
  image: HTMLCanvasElement;
  /** detection in `image` pixels */
  detection: Detection;
  onConfirm: (quad: Quad) => void;
  onCancel: () => void;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

/** A display copy of the photo, at most `maxSide` px (keeps dragging smooth on phones). */
function displayCopy(src: HTMLCanvasElement, maxSide = 1100): HTMLCanvasElement {
  const s = Math.min(1, maxSide / Math.max(src.width, src.height));
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * s);
  c.height = Math.round(src.height * s);
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

export function renderCrop(root: HTMLElement, o: CropOptions): void {
  const W = o.image.width;
  const H = o.image.height;
  const detected = o.detection.quad.map((p) => ({ ...p })) as Quad;
  // corners as fractions of the image size
  let q = (o.detection.found ? detected : fullQuad(W, H)).map((p) => ({ x: p.x / W, y: p.y / H }));

  const photo = displayCopy(o.image);
  photo.className = 'crop-photo';
  photo.setAttribute('role', 'img');
  photo.setAttribute('aria-label', 'Zdjęcie paragonu z zaznaczonym obszarem do rozpoznania');

  const overlay = svg('svg', { class: 'crop-overlay', viewBox: '0 0 1000 1000', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const shade = svg('path', { class: 'crop-shade', 'fill-rule': 'evenodd' });
  const outline = svg('polygon', { class: 'crop-outline', 'vector-effect': 'non-scaling-stroke' });
  overlay.append(shade, outline);

  const loupe = h('canvas', { class: 'crop-loupe', width: 220, height: 220, hidden: true, 'aria-hidden': 'true' });
  const stage = h('div', {
    class: 'crop-stage', 'data-testid': 'crop-stage', 'data-found': String(o.detection.found), 'data-method': o.detection.method,
    'data-quad': JSON.stringify(detected.map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10])),
  }, photo, overlay, loupe);
  const handles = q.map((_, i) => {
    const b = h('button', {
      type: 'button', class: 'crop-handle', 'data-corner': i,
      'aria-label': `${CORNER_LABELS[i]} paragonu. Przesuwaj strzałkami, z Shiftem szybciej.`,
    }, h('span', { class: 'crop-dot' }));
    stage.append(b);
    return b;
  });
  const warn = h('p', { class: 'crop-warn', role: 'status', 'aria-live': 'polite' });

  const draw = () => {
    const pts = q.map((p) => `${p.x * 1000},${p.y * 1000}`).join(' ');
    outline.setAttribute('points', pts);
    shade.setAttribute('d', `M0 0H1000V1000H0Z M${q.map((p) => `${p.x * 1000} ${p.y * 1000}`).join(' L')}Z`);
    handles.forEach((b, i) => {
      b.style.left = `${q[i].x * 100}%`;
      b.style.top = `${q[i].y * 100}%`;
    });
    const ok = isReasonableQuad(q.map((p) => ({ x: p.x * W, y: p.y * H })) as Quad, 15);
    warn.textContent = ok ? '' : 'Rogi tworzą nieprawidłowy kształt – ustaw je w kolejności jak na paragonie.';
    confirm.disabled = !ok;
  };

  const showLoupe = (i: number) => {
    const ctx = loupe.getContext('2d')!;
    const zoom = 3;
    const r = loupe.width / 2;
    const cx = q[i].x * photo.width;
    const cy = q[i].y * photo.height;
    ctx.clearRect(0, 0, loupe.width, loupe.height);
    ctx.save();
    ctx.beginPath();
    ctx.arc(r, r, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, loupe.width, loupe.height);
    const sz = 110 / zoom / (photo.clientWidth / photo.width || 1); // loupe is 110 CSS px wide
    ctx.drawImage(photo, cx - sz / 2, cy - sz / 2, sz, sz, 0, 0, loupe.width, loupe.height);
    ctx.restore();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(r - 14, r);
    ctx.lineTo(r + 14, r);
    ctx.moveTo(r, r - 14);
    ctx.lineTo(r, r + 14);
    ctx.stroke();
    // keep the loupe away from the finger: opposite horizontal half
    loupe.classList.toggle('right', q[i].x < 0.5);
    loupe.hidden = false;
  };

  handles.forEach((b, i) => {
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      b.classList.add('dragging');
      showLoupe(i);
    });
    b.addEventListener('pointermove', (e) => {
      if (!b.hasPointerCapture(e.pointerId)) return;
      const rect = photo.getBoundingClientRect();
      q[i] = {
        x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
        y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
      };
      draw();
      showLoupe(i);
    });
    const end = (e: PointerEvent) => {
      if (b.hasPointerCapture(e.pointerId)) b.releasePointerCapture(e.pointerId);
      b.classList.remove('dragging');
      loupe.hidden = true;
    };
    b.addEventListener('pointerup', end);
    b.addEventListener('pointercancel', end);
    b.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 0.02 : 0.004;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (!d) return;
      e.preventDefault();
      q[i] = { x: Math.min(1, Math.max(0, q[i].x + d[0])), y: Math.min(1, Math.max(0, q[i].y + d[1])) };
      draw();
    });
    b.addEventListener('blur', () => (loupe.hidden = true));
  });

  const confirm = h('button', { class: 'btn btn-primary btn-big', type: 'button', 'data-testid': 'crop-confirm' }, 'Rozpoznaj tekst');
  confirm.addEventListener('click', () => {
    confirm.disabled = true;
    o.onConfirm(q.map((p) => ({ x: p.x * W, y: p.y * H })) as Quad);
  });
  const setQuad = (src: Quad) => {
    q = src.map((p) => ({ x: p.x / W, y: p.y / H }));
    draw();
  };

  fill(root,
    h('header', { class: 'page-head' },
      h('h1', {}, 'Zaznacz paragon'),
      h('p', { class: 'lead', 'data-testid': 'crop-lead' }, o.detection.found
        ? 'Wykryto paragon. W razie potrzeby przeciągnij narożniki ramki na rogi paragonu.'
        : 'Nie udało się wykryć paragonu. Przeciągnij narożniki ramki na jego rogi albo użyj całego zdjęcia.')),
    h('div', { class: 'crop-wrap' }, stage),
    warn,
    h('div', { class: 'row-actions crop-tools' },
      o.detection.found ? h('button', { class: 'btn', type: 'button', onclick: () => setQuad(detected) }, 'Wykryty kadr') : null,
      h('button', { class: 'btn', type: 'button', 'data-testid': 'crop-full', onclick: () => setQuad(fullQuad(W, H)) }, 'Całe zdjęcie')),
    h('div', { class: 'sticky-actions' },
      h('button', { class: 'btn', type: 'button', onclick: o.onCancel }, 'Anuluj'),
      confirm),
  );
  draw();
}
