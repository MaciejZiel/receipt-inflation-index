/** Skanuj: photo -> preprocessing -> OCR -> editable review -> save to IndexedDB. */
import { learnFromCorrections, enrichReviewed } from '../core/learned';
import { paid } from '../core/models';
import type { Match } from '../core/normalize';
import { parseReceiptText, STORES } from '../core/parser';
import { pyRound, pySum } from '../core/pyround';
import { recognize, warmUp } from '../ocr/ocr';
import { isFullFrame, scaleQuad, warpSize, type Quad } from '../ocr/geometry';
import { grayCanvas, grayCopy, loadImage, preprocessCanvas } from '../ocr/preprocess';
import { detectInWorker, warpInWorker } from '../ocr/vision';
import { addReceipt, applyLearning } from '../storage/db';
import { currentMatcher, invalidateMatcher, loadMatcher } from '../storage/learning';
import { requestPersistence } from '../storage/persist';
import { confirmButton, fmt2, fmtMoney, h, toast, fill } from '../ui/dom';
import { getPrefs, setPrefs } from '../ui/prefs';
import { renderCrop } from './crop';

interface Row {
  raw_name: string;
  quantity: string;
  unit_price: string;
  total: string;
  discount: string;
  ptu: string;
  /** chosen product id, '' = not tracked */
  product: string;
  auto: Match;
  manual: boolean;
  /** the name as OCR read it ('' for rows typed by hand) */
  ocr_name: string;
  /** the name was replaced by a learned correction */
  nameFixed: boolean;
}

interface Draft {
  store: string;
  date: string;
  total: string;
  rows: Row[];
  rawText: string;
  warnings: string[];
  ocrMs: number;
  prepMs: number;
  skewDeg: number;
  /** the receipt was cropped and perspective-corrected before OCR */
  cropped: boolean;
  sourceName: string;
  isSynthetic: boolean;
  preview: HTMLCanvasElement | null;
}

export const SAMPLES = [
  { file: 'synthetic_receipt_1_biedronka_clean.png', label: 'Biedronka (czysty)' },
  { file: 'synthetic_receipt_2_lidl_photo.png', label: 'Lidl (zdjęcie)' },
  { file: 'synthetic_receipt_3_zabka_noisy.png', label: 'Żabka (zaszumiony)' },
];

let draft: Draft | null = null;

const num = (s: string): number => {
  const v = Number(String(s).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(v) ? v : NaN;
};
const str = (x: number | null | undefined, digits = 2) =>
  (x === null || x === undefined ? '' : x.toFixed(digits).replace('.', ','));
const qtyStr = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(3).replace('.', ','));
const today = () => new Date().toISOString().slice(0, 10);

function newRow(raw = '', qty = 1, up = 0, total = 0, discount = 0, ptu: string | null = null, fromOcr = false): Row {
  const matcher = currentMatcher();
  const fix = fromOcr ? matcher.fixName(raw) : undefined;
  const name = fix?.corrected ?? raw;
  const auto = matcher.match(name);
  return {
    raw_name: name, quantity: qtyStr(qty), unit_price: str(up), total: str(total), discount: discount ? str(discount) : '',
    ptu: ptu ?? '', product: auto.product?.id ?? '', auto, manual: false, ocr_name: fromOcr ? raw : '', nameFixed: !!fix,
  };
}

export function renderScan(root: HTMLElement): void {
  if (draft) {
    renderReview(root, draft);
    return;
  }
  warmUp();
  void loadMatcher();
  const prefs = getPrefs();
  const status = h('div', { class: 'scan-status', hidden: true, 'aria-live': 'polite' });
  const run = (file: Blob, name: string) => void runPipeline(root, status, file, name);

  const camera = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'visually-hidden', id: 'file-camera', 'data-testid': 'file-camera' });
  const gallery = h('input', { type: 'file', accept: 'image/*', class: 'visually-hidden', id: 'file-gallery', 'data-testid': 'file-gallery' });
  for (const inp of [camera, gallery]) {
    inp.addEventListener('change', () => {
      const f = inp.files?.[0];
      if (f) run(f, f.name);
      inp.value = '';
    });
  }

  const opt = (key: 'deskew' | 'threshold' | 'autoCrop', label: string, hint: string) => {
    const cb = h('input', { type: 'checkbox', checked: prefs[key] });
    cb.addEventListener('change', () => setPrefs({ [key]: cb.checked }));
    return h('label', { class: 'check' }, cb, h('span', {}, label, h('small', {}, hint)));
  };

  fill(root, 
    h('header', { class: 'page-head' },
      h('h1', {}, 'Skanuj paragon'),
      h('p', { class: 'lead' }, 'Zrób zdjęcie paragonu lub wybierz je z galerii. Tekst rozpoznawany jest na tym urządzeniu – zdjęcie nigdzie nie jest wysyłane.')),
    h('div', { class: 'scan-actions' },
      h('label', { class: 'btn btn-primary btn-big', for: 'file-camera' }, h('span', { class: 'icon', 'aria-hidden': 'true' }, '◉'), 'Zrób zdjęcie'),
      h('label', { class: 'btn btn-big', for: 'file-gallery' }, h('span', { class: 'icon', 'aria-hidden': 'true' }, '▤'), 'Wybierz z galerii'),
      camera, gallery),
    status,
    h('details', { class: 'card' },
      h('summary', {}, 'Ustawienia obróbki zdjęcia'),
      opt('autoCrop', 'Wykrywanie i kadrowanie paragonu', 'Znajduje paragon na zdjęciu, prostuje perspektywę i pozwala poprawić narożniki przed rozpoznaniem.'),
      opt('deskew', 'Prostowanie (deskew)', 'Wykrywa i koryguje lekkie przechylenie tekstu.'),
      opt('threshold', 'Próg adaptacyjny', 'Pomaga przy cieniach i nierównym świetle; na wyraźnych zdjęciach może pogorszyć wynik.')),
    h('section', { class: 'card' },
      h('h2', {}, 'Wypróbuj na przykładzie'),
      h('p', { class: 'muted' }, 'Wygenerowane, SYNTETYCZNE paragony (nie prawdziwe zakupy). Zapisane zostaną oznaczone jako dane demonstracyjne.'),
      h('div', { class: 'chips' }, SAMPLES.map((smp) => h('button', {
        class: 'chip', type: 'button', 'data-sample': smp.file,
        onclick: async () => {
          const res = await fetch(`samples/${smp.file}`);
          run(await res.blob(), smp.file);
        },
      }, smp.label)))),
    h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => {
      draft = emptyDraft('manual');
      renderReview(root, draft);
    } }, '＋ Wpisz paragon ręcznie'),
  );
}

function emptyDraft(sourceName: string): Draft {
  return { store: '', date: today(), total: '', rows: [newRow()], rawText: '', warnings: [], ocrMs: 0, prepMs: 0,
    skewDeg: 0, cropped: false, sourceName, isSynthetic: sourceName.startsWith('synthetic_'), preview: null };
}

async function runPipeline(root: HTMLElement, status: HTMLElement, file: Blob, name: string): Promise<void> {
  const label = h('div', { class: 'status-label' }, 'Wczytywanie zdjęcia…');
  status.replaceChildren(label);
  status.hidden = false;
  root.querySelectorAll<HTMLElement>('.scan-actions label, .chip').forEach((b) => b.classList.add('disabled'));
  try {
    const t0 = performance.now();
    const image = await loadImage(file);
    if (!getPrefs().autoCrop) {
      await recognizeStep(root, image, null, name, performance.now() - t0);
      return;
    }
    label.textContent = 'Szukanie paragonu na zdjęciu…';
    const small = grayCopy(image, 480);
    const det = await detectInWorker(small.gray, small.w, small.h);
    const detection = { ...det, quad: scaleQuad(det.quad, image.width / small.w, image.height / small.h) };
    const detectMs = performance.now() - t0;
    renderCrop(root, {
      image, detection,
      onCancel: () => renderScan(root),
      onConfirm: (quad) => void recognizeStep(root, image, quad, name, detectMs),
    });
  } catch (e) {
    showError(root, status, e);
  }
}

function showError(root: HTMLElement, status: HTMLElement, e: unknown): void {
  console.error(e);
  status.hidden = false;
  status.replaceChildren(h('div', { class: 'alert alert-error', role: 'alert' }, `Nie udało się rozpoznać paragonu: ${(e as Error).message}`));
  root.querySelectorAll<HTMLElement>('.disabled').forEach((b) => b.classList.remove('disabled'));
}

/** Crop/warp (if a quad is given), preprocess, OCR, parse, then show the review. */
async function recognizeStep(root: HTMLElement, image: HTMLCanvasElement, quad: Quad | null, name: string, earlierMs: number): Promise<void> {
  const label = h('div', { class: 'status-label' }, 'Przygotowanie obrazu…');
  const bar = h('progress', { max: 1, value: 0, 'aria-label': 'Postęp rozpoznawania' });
  const status = h('div', { class: 'scan-status', 'aria-live': 'polite', 'data-testid': 'ocr-status' }, label, bar);
  fill(root,
    h('header', { class: 'page-head' }, h('h1', {}, 'Rozpoznawanie'),
      h('p', { class: 'lead' }, 'Tekst jest odczytywany na tym urządzeniu. Może to potrwać kilka sekund.')),
    status);
  try {
    const t1 = performance.now();
    let src = image;
    let cropped = false;
    if (quad && !isFullFrame(quad, image.width, image.height)) {
      label.textContent = 'Prostowanie perspektywy…';
      const g = grayCopy(image);
      const { w, h: hh } = warpSize(quad);
      src = grayCanvas(await warpInWorker(g.gray, g.w, g.h, quad, w, hh), w, hh);
      cropped = true;
    }
    const prefs = getPrefs();
    const pre = preprocessCanvas(src, { minWidth: 1200, maxWidth: 2000, deskew: prefs.deskew, threshold: prefs.threshold });
    const prepMs = earlierMs + performance.now() - t1;
    const t0 = performance.now();
    const { text } = await recognize(pre.canvas, (p) => {
      label.textContent = `${p.label}… ${p.label.startsWith('Rozpozn') ? `${Math.round(p.progress * 100)}%` : ''}`;
      bar.value = p.progress;
    });
    const ocrMs = performance.now() - t0;
    const parsed = parseReceiptText(text);
    await loadMatcher();
    draft = {
      store: parsed.store ?? '', date: parsed.purchase_date ?? today(), total: str(parsed.total),
      rows: parsed.items.map((i) => newRow(i.raw_name, i.quantity, i.unit_price, i.total, i.discount, i.ptu, true)),
      rawText: text, warnings: parsed.warnings, ocrMs, prepMs, skewDeg: pre.skewDeg, cropped, sourceName: name,
      isSynthetic: name.startsWith('synthetic_'), preview: pre.canvas,
    };
    if (!draft.rows.length) draft.rows.push(newRow());
    renderReview(root, draft);
  } catch (e) {
    console.error(e);
    status.replaceChildren(h('div', { class: 'alert alert-error', role: 'alert' }, `Nie udało się rozpoznać paragonu: ${(e as Error).message}`),
      h('button', { class: 'btn', type: 'button', onclick: () => renderScan(root) }, 'Wróć'));
  }
}

function productSelect(row: Row, onChange: () => void): HTMLSelectElement {
  const cat = currentMatcher().catalog;
  const sel = h('select', { 'aria-label': 'Produkt w katalogu', class: 'product-select' },
    h('option', { value: '' }, '— nieśledzony —'),
    [...cat.products].sort((a, b) => a.name.localeCompare(b.name, 'pl')).map((p) =>
      h('option', { value: p.id, selected: p.id === row.product }, p.name)));
  sel.value = row.product;
  sel.addEventListener('change', () => {
    row.product = sel.value;
    row.manual = true;
    onChange();
  });
  return sel;
}

function matchBadge(row: Row): HTMLElement {
  if (row.manual) return h('span', { class: 'badge' }, 'ręcznie');
  const m = row.auto;
  if (m.method === 'learned') {
    return h('span', { class: 'badge badge-learned', title: 'Przypisanie zapamiętane z Twojej wcześniejszej poprawki' }, 'zapamiętane');
  }
  if (!m.product) return h('span', { class: 'badge badge-muted' }, 'brak dopasowania');
  return h('span', { class: `badge ${m.method === 'fuzzy' ? 'badge-warn' : ''}`, title: 'Metoda i wynik automatycznego dopasowania' },
    `${m.method === 'rule' ? 'reguła' : 'podobieństwo'} ${Math.round(m.score)}`);
}

function renderReview(root: HTMLElement, d: Draft): void {
  const check = h('div', { class: 'sum-check', 'aria-live': 'polite', 'data-testid': 'sum-check' });
  const list = h('div', { class: 'items' });

  const updateCheck = () => {
    const rows = d.rows.filter((r) => r.raw_name.trim());
    const sum = pyRound(pySum(rows.map((r) => paid({ total: num(r.total) || 0, discount: num(r.discount) || 0 }))), 2);
    const total = num(d.total);
    if (!d.total.trim() || Number.isNaN(total)) {
      check.className = 'sum-check';
      check.replaceChildren(`Suma pozycji po rabatach: `, h('b', {}, fmtMoney(sum)), ' · brak sumy z paragonu');
      return;
    }
    const diff = sum - total;
    const ok = Math.abs(diff) < 0.011;
    check.className = `sum-check ${ok ? 'ok' : 'bad'}`;
    check.replaceChildren(h('span', { class: 'sum-icon', 'aria-hidden': 'true' }, ok ? '✓' : '!'),
      h('span', {}, 'Pozycje: ', h('b', {}, fmtMoney(sum)), ' · SUMA PLN: ', h('b', {}, fmtMoney(total)),
        ok ? ' – zgadza się' : ` – różnica ${diff > 0 ? '+' : ''}${fmt2(diff)} zł`));
  };

  const renderRows = () => {
    list.replaceChildren(...d.rows.map((row, i) => {
      const badgeSlot = h('span', {}, matchBadge(row));
      const lineCheck = h('div', { class: 'line-check' });
      const refreshLine = () => {
        const q = num(row.quantity);
        const up = num(row.unit_price);
        const t = num(row.total);
        lineCheck.textContent = (Number.isFinite(q * up) && Number.isFinite(t) && Math.abs(q * up - t) > 0.011)
          ? `ilość × cena = ${fmt2(q * up)}, a wartość ${fmt2(t)}` : '';
      };
      const field = (key: 'quantity' | 'unit_price' | 'total' | 'discount', label: string) => {
        const inp = h('input', { type: 'text', inputMode: 'decimal', value: row[key], 'aria-label': label, placeholder: key === 'discount' ? '0' : '' });
        inp.addEventListener('input', () => {
          row[key] = inp.value;
          refreshLine();
          updateCheck();
        });
        return h('label', { class: 'field' }, h('span', {}, label), inp);
      };
      const nameInput = h('input', { type: 'text', value: row.raw_name, class: 'name-input', 'aria-label': `Nazwa na paragonie, pozycja ${i + 1}`, placeholder: 'Nazwa na paragonie' });
      const fixedNote = row.nameFixed
        ? h('div', { class: 'name-fixed' }, `Nazwa poprawiona według Twojej wcześniejszej poprawki (OCR: „${row.ocr_name}”).`) : null;
      const sel = productSelect(row, () => badgeSlot.replaceChildren(matchBadge(row)));
      nameInput.addEventListener('input', () => {
        row.raw_name = nameInput.value;
        if (row.nameFixed) {
          row.nameFixed = false;
          fixedNote?.remove();
        }
        row.auto = currentMatcher().match(row.raw_name);
        if (!row.manual) {
          row.product = row.auto.product?.id ?? '';
          sel.value = row.product;
        }
        badgeSlot.replaceChildren(matchBadge(row));
        updateCheck();
      });
      refreshLine();
      return h('article', { class: 'item-card', 'data-testid': 'item-row' },
        h('div', { class: 'item-top' }, h('span', { class: 'item-no' }, `${i + 1}`), nameInput,
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Usuń pozycję ${i + 1}`, onclick: () => {
            d.rows.splice(i, 1);
            renderRows();
            updateCheck();
          } }, '✕')),
        fixedNote,
        h('div', { class: 'item-product' }, sel, badgeSlot),
        h('div', { class: 'item-nums' }, field('quantity', 'Ilość'), field('unit_price', 'Cena jedn.'), field('total', 'Wartość'), field('discount', 'Rabat')),
        lineCheck);
    }));
  };

  const storeInput = h('input', { type: 'text', value: d.store, list: 'stores', 'aria-label': 'Sklep', placeholder: 'np. Biedronka' });
  storeInput.addEventListener('input', () => (d.store = storeInput.value));
  const dateInput = h('input', { type: 'date', value: d.date, 'aria-label': 'Data zakupu', required: true });
  dateInput.addEventListener('input', () => (d.date = dateInput.value));
  const totalInput = h('input', { type: 'text', inputMode: 'decimal', value: d.total, 'aria-label': 'Suma z paragonu (SUMA PLN)' });
  totalInput.addEventListener('input', () => {
    d.total = totalInput.value;
    updateCheck();
  });

  const save = h('button', { class: 'btn btn-primary btn-big', type: 'button', 'data-testid': 'save-receipt' }, 'Zapisz paragon');
  save.addEventListener('click', async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) {
      toast('Podaj datę zakupu.', 'error');
      return;
    }
    const matcher = currentMatcher();
    const items = [];
    for (const r of d.rows) {
      if (!r.raw_name.trim()) continue;
      const it = { raw_name: r.raw_name.trim(), quantity: num(r.quantity) || 0, unit_price: num(r.unit_price) || 0,
        total: num(r.total) || 0, discount: num(r.discount) || 0, ptu: r.ptu.trim().toUpperCase() || null };
      // as in the Streamlit app: keep the automatic mapping (and its method/score) if unchanged
      items.push(enrichReviewed(it, matcher, r.product));
    }
    if (!items.length) {
      toast('Paragon nie ma żadnej pozycji.', 'error');
      return;
    }
    save.disabled = true;
    const total = num(d.total);
    const id = await addReceipt({
      store: d.store.trim() || null, purchase_date: d.date, total: Number.isFinite(total) && d.total.trim() ? total : null,
      extractor: d.rawText ? 'tesseract.js+rules' : 'manual', is_synthetic: d.isSynthetic, source_name: d.sourceName,
      created_at: new Date().toISOString(), raw_text: d.rawText, ocr_ms: Math.round(d.ocrMs), items,
    });
    draft = null;
    // the user now has data worth keeping: ask the browser not to evict it (no prompt in Chrome)
    if (!d.isSynthetic) void requestPersistence();
    let learned = 0;
    if (getPrefs().learn) {
      const plan = learnFromCorrections(d.rows, matcher);
      learned = plan.upserts.length;
      try {
        await applyLearning(plan);
      } catch (e) {
        console.warn('could not store learned corrections', e);
      }
      invalidateMatcher();
    }
    toast(`Zapisano paragon (${items.length} poz.)${d.isSynthetic ? ' – oznaczony jako syntetyczny' : ''}`
      + (learned ? ` · zapamiętano poprawki: ${learned}` : ''));
    location.hash = `#/paragony/${id}`;
  });

  renderRows();
  updateCheck();

  fill(root, 
    h('header', { class: 'page-head' },
      h('h1', {}, 'Sprawdź i popraw'),
      h('p', { class: 'lead' }, 'Popraw nazwy, ilości i ceny, przypisz produkty. Nic nie jest zapisywane, dopóki nie naciśniesz „Zapisz paragon”.')),
    d.isSynthetic ? h('div', { class: 'alert alert-synth' }, 'SYNTETYCZNY paragon przykładowy – zostanie oznaczony jako dane demonstracyjne.') : null,
    d.rawText ? h('p', { class: 'meta', 'data-testid': 'ocr-meta', 'data-ocr-ms': Math.round(d.ocrMs), 'data-prep-ms': Math.round(d.prepMs), 'data-cropped': String(d.cropped) },
      `Rozpoznano ${d.rows.filter((r) => r.raw_name).length} poz. · OCR ${(d.ocrMs / 1000).toFixed(1)} s · obróbka ${(d.prepMs / 1000).toFixed(1)} s`,
      d.cropped ? ' · wykadrowano i skorygowano perspektywę' : '',
      Math.abs(d.skewDeg) >= 0.3 ? ` · wyprostowano o ${d.skewDeg.toFixed(1)}°` : '') : null,
    h('section', { class: 'card form-grid' },
      h('label', { class: 'field' }, h('span', {}, 'Sklep'), storeInput),
      h('label', { class: 'field' }, h('span', {}, 'Data zakupu'), dateInput),
      h('label', { class: 'field' }, h('span', {}, 'SUMA PLN'), totalInput),
      h('datalist', { id: 'stores' }, [...new Set(STORES.map(([, s]) => s))].map((s) => h('option', { value: s })))),
    check,
    d.warnings.length ? h('details', { class: 'card warn-list' }, h('summary', {}, `Uwagi parsera (${d.warnings.length})`),
      h('ul', {}, d.warnings.map((w) => h('li', {}, w)))) : null,
    list,
    h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => {
      d.rows.push(newRow());
      renderRows();
      (list.lastElementChild?.querySelector('.name-input') as HTMLInputElement | null)?.focus();
    } }, '＋ Dodaj pozycję'),
    d.rawText ? h('details', { class: 'card' }, h('summary', {}, 'Rozpoznany tekst (surowy)'), h('pre', { class: 'raw' }, d.rawText)) : null,
    d.preview ? h('details', { class: 'card' }, h('summary', {}, 'Obraz po obróbce'), previewImg(d.preview)) : null,
    h('div', { class: 'sticky-actions' },
      confirmButton('Odrzuć', 'Na pewno odrzucić?', () => {
        draft = null;
        renderScan(root);
      }, 'btn'),
      save),
  );
}

function previewImg(c: HTMLCanvasElement): HTMLElement {
  const img = h('img', { alt: 'Obraz paragonu po obróbce', class: 'preview' });
  c.toBlob((b) => b && (img.src = URL.createObjectURL(b)), 'image/png');
  return img;
}
