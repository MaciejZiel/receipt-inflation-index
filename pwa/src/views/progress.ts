/**
 * OCR progress screen: the image being read, a list of stages (done / current / waiting), one
 * overall progress bar, elapsed time, and a cancel button. Stage changes are announced politely to
 * screen readers; percentages are not (they would be too chatty).
 */
import { fill, h } from '../ui/dom';

export type StageId = 'prepare' | 'engine' | 'read' | 'parse';

const STAGES: { id: StageId; label: string; weight: number }[] = [
  { id: 'prepare', label: 'Przygotowanie zdjęcia', weight: 0.1 },
  { id: 'engine', label: 'Uruchamianie rozpoznawania tekstu', weight: 0.15 },
  { id: 'read', label: 'Odczytywanie tekstu', weight: 0.7 },
  { id: 'parse', label: 'Wyszukiwanie pozycji i cen', weight: 0.05 },
];

export interface ProgressScreen {
  /** make `id` the current stage (earlier ones become done) */
  stage(id: StageId, detail?: string): void;
  /** progress within the current stage, 0..1 */
  progress(p: number): void;
  /** show the image that is being read */
  image(c: HTMLCanvasElement): void;
  /** stop the clock */
  stop(): void;
  readonly element: HTMLElement;
}

export function renderProgress(root: HTMLElement, onCancel: () => void): ProgressScreen {
  const bar = h('progress', { max: 100, value: 0, 'aria-label': 'Postęp rozpoznawania paragonu' });
  const percent = h('span', { class: 'ocr-percent' }, '0%');
  const elapsed = h('span', { class: 'muted' }, '0 s');
  const announce = h('p', { class: 'visually-hidden', 'aria-live': 'polite' });
  const items = new Map<StageId, HTMLLIElement>();
  const list = h('ol', { class: 'ocr-stages' }, STAGES.map((s) => {
    const li = h('li', { class: 'waiting', 'data-stage': s.id }, h('span', { class: 'stage-icon', 'aria-hidden': 'true' }),
      h('span', { class: 'stage-label' }, s.label), h('span', { class: 'stage-detail' }));
    items.set(s.id, li);
    return li;
  }));
  const thumb = h('div', { class: 'ocr-thumb', hidden: true });
  const el = h('div', { class: 'ocr-progress', 'data-testid': 'ocr-status' },
    thumb,
    h('div', { class: 'ocr-bar' }, bar, h('div', { class: 'ocr-bar-meta' }, percent, elapsed)),
    list, announce,
    h('button', { class: 'btn', type: 'button', 'data-testid': 'ocr-cancel', onclick: onCancel }, 'Anuluj'));
  fill(root,
    h('header', { class: 'page-head' }, h('h1', {}, 'Odczytywanie paragonu'),
      h('p', { class: 'lead' }, 'Tekst jest rozpoznawany na tym urządzeniu. Zwykle trwa to kilka sekund, na starszych telefonach dłużej.')),
    el);

  let current = -1;
  let within = 0;
  const t0 = performance.now();
  const timer = window.setInterval(() => (elapsed.textContent = `${Math.round((performance.now() - t0) / 1000)} s`), 500);
  const update = () => {
    const done = STAGES.slice(0, Math.max(0, current)).reduce((s, x) => s + x.weight, 0);
    const pct = Math.min(100, Math.round(100 * (done + (current >= 0 ? STAGES[current].weight * within : 0))));
    bar.value = pct;
    percent.textContent = `${pct}%`;
  };
  return {
    element: el,
    stage(id, detail) {
      const k = STAGES.findIndex((s) => s.id === id);
      if (k !== current) {
        current = k;
        within = 0;
        STAGES.forEach((s, i) => {
          const li = items.get(s.id)!;
          li.className = i < k ? 'done' : i === k ? 'current' : 'waiting';
          if (i < k) li.querySelector('.stage-detail')!.textContent = '';
          if (i === k) li.setAttribute('aria-current', 'step');
          else li.removeAttribute('aria-current');
        });
        announce.textContent = `${STAGES[k].label}…`;
      }
      items.get(id)!.querySelector('.stage-detail')!.textContent = detail ?? '';
      update();
    },
    progress(p) {
      within = Math.max(within, Math.min(1, p));
      if (current >= 0 && STAGES[current].id === 'read') items.get('read')!.querySelector('.stage-detail')!.textContent = `${Math.round(within * 100)}%`;
      update();
    },
    image(c) {
      const img = h('img', { alt: 'Przetworzone zdjęcie paragonu, które jest teraz odczytywane' });
      c.toBlob((b) => b && (img.src = URL.createObjectURL(b)), 'image/jpeg', 0.8);
      img.addEventListener('load', () => setTimeout(() => URL.revokeObjectURL(img.src), 0), { once: true });
      thumb.replaceChildren(img, h('span', { class: 'scan-line', 'aria-hidden': 'true' }));
      thumb.hidden = false;
    },
    stop() {
      clearInterval(timer);
    },
  };
}
