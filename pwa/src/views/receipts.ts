/** Paragony: list, detail, delete. */
import { defaultCatalog } from '../core/catalog';
import { itemsSum } from '../core/models';
import { deleteReceipt, getReceipt, listReceipts } from '../storage/db';
import { confirmButton, fmt2, fmtDate, fmtMoney, h, plural, toast, fill } from '../ui/dom';
import { getPrefs } from '../ui/prefs';
import { backupBanner } from './backup-actions';
import { emptyState, methodLabel, synthBanner } from './common';

export async function renderReceipts(root: HTMLElement): Promise<void> {
  const all = await listReceipts(true);
  const shown = all.filter((r) => getPrefs().includeSynthetic || !r.is_synthetic);
  fill(root, 
    h('header', { class: 'page-head' }, h('h1', {}, 'Paragony'),
      shown.length > 0 && h('p', { class: 'lead' }, `${shown.length} ${plural(shown.length, 'zapisany paragon', 'zapisane paragony', 'zapisanych paragonów')}${all.length !== shown.length ? ` (ukryto ${all.length - shown.length} syntetycznych)` : ''}`)),
    backupBanner(all.filter((r) => !r.is_synthetic).length, () => void renderReceipts(root)),
    synthBanner(shown),
    shown.length ? h('ul', { class: 'receipt-list', 'data-testid': 'receipt-list' }, shown.map((r) =>
      h('li', {}, h('a', { href: `#/paragony/${r.id}`, class: 'receipt-row' },
        h('div', { class: 'rr-main' },
          h('div', { class: 'rr-store' }, r.store ?? 'Nieznany sklep', r.is_synthetic ? h('span', { class: 'badge badge-synth' }, 'syntetyczny') : null),
          h('div', { class: 'rr-sub' }, `${fmtDate(r.purchase_date)} · ${r.items.length} poz.`)),
        h('div', { class: 'rr-total' }, fmtMoney(r.total ?? itemsSum(r.items))))))) : emptyState('receipts'),
  );
}

export async function renderReceiptDetail(root: HTMLElement, id: number): Promise<void> {
  const r = await getReceipt(id);
  if (!r) {
    fill(root, h('p', {}, 'Nie znaleziono paragonu. '), h('a', { href: '#/paragony' }, 'Wróć do listy'));
    return;
  }
  const cat = defaultCatalog();
  const sum = itemsSum(r.items);
  const ok = r.total === null ? null : Math.abs(sum - r.total) < 0.011;
  fill(root, 
    h('a', { href: '#/paragony', class: 'back' }, '← Paragony'),
    h('header', { class: 'page-head' }, h('h1', {}, r.store ?? 'Nieznany sklep'),
      h('p', { class: 'lead' }, `${fmtDate(r.purchase_date)} · ${r.items.length} pozycji · ${fmtMoney(r.total ?? sum)}`)),
    r.is_synthetic ? h('div', { class: 'alert alert-synth' }, 'SYNTETYCZNY paragon (dane demonstracyjne) – nie są to prawdziwe zakupy.') : null,
    ok === false ? h('div', { class: 'alert alert-warn' }, `Suma pozycji (${fmtMoney(sum)}) różni się od sumy paragonu.`) : null,
    h('div', { class: 'table-wrap' }, h('table', { class: 'table', 'data-testid': 'receipt-items' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Pozycja'), h('th', { class: 'num' }, 'Ilość'), h('th', { class: 'num' }, 'Zapłacono'), h('th', { class: 'num' }, 'Cena / jedn.'))),
      h('tbody', {}, r.items.map((i) => {
        const p = i.product_id ? cat.byId.get(i.product_id) : null;
        return h('tr', {},
          h('td', {}, h('div', { class: 'mono' }, i.raw_name),
            h('div', { class: 'muted small' }, p ? `→ ${p.name} (${methodLabel(i.match_method)})` : '→ nieśledzony')),
          h('td', { class: 'num' }, i.quantity.toLocaleString('pl-PL', { maximumFractionDigits: 3 })),
          h('td', { class: 'num' }, fmt2(i.paid), i.discount ? h('div', { class: 'muted small' }, `rabat ${fmt2(i.discount)}`) : null),
          h('td', { class: 'num' }, i.price_per_unit !== null ? `${fmt2(i.price_per_unit)} zł/${i.base_unit}` : '–'));
      })))),
    r.raw_text ? h('details', { class: 'card' }, h('summary', {}, 'Rozpoznany tekst'), h('pre', { class: 'raw' }, r.raw_text)) : null,
    h('p', { class: 'muted small' }, `Źródło: ${r.extractor}${r.source_name ? ` · ${r.source_name}` : ''}${r.ocr_ms ? ` · OCR ${(r.ocr_ms / 1000).toFixed(1)} s` : ''}`),
    confirmButton('Usuń paragon', 'Dotknij ponownie, aby usunąć', async () => {
      await deleteReceipt(id);
      toast('Usunięto paragon.');
      location.hash = '#/paragony';
    }),
  );
}
