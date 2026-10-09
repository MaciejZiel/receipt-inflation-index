/** Produkty: per-product spend and price history (by store + pooled monthly average). */
import { COICOP_PL, defaultCatalog } from '../core/catalog';
import { type PricedItem, monthlyPooled, productSummaries } from '../core/products';
import { listReceipts, type StoredReceipt } from '../storage/db';
import { xyChart, type XYSeries } from '../ui/charts';
import { fmt2, fmtDate, fmtMoney, fmtMonth, fmtPct, h, fill } from '../ui/dom';
import { getPrefs } from '../ui/prefs';
import { emptyState, synthBanner } from './common';

const UNIT_PL: Record<string, string> = { kg: 'kg', l: 'l', szt: 'szt.' };

function pricedItems(receipts: StoredReceipt[]): PricedItem[] {
  return receipts.flatMap((r) => r.items.map((i) => ({
    product_id: i.product_id, price_per_unit: i.price_per_unit, base_qty: i.base_qty, paid: i.paid, store: r.store,
    purchase_date: r.purchase_date, raw_name: i.raw_name, match_method: i.match_method, receipt_id: r.id,
  })));
}

export async function renderProducts(root: HTMLElement): Promise<void> {
  const receipts = await listReceipts(getPrefs().includeSynthetic);
  const cat = defaultCatalog();
  if (!receipts.length) {
    fill(root, h('header', { class: 'page-head' }, h('h1', {}, 'Produkty')), emptyState());
    return;
  }
  const items = pricedItems(receipts);
  const rows = productSummaries(items, cat);
  const untracked = items.filter((i) => !i.product_id || i.price_per_unit === null);
  fill(root, 
    h('header', { class: 'page-head' }, h('h1', {}, 'Produkty'),
      h('p', { class: 'lead' }, 'Cena za kg, litr lub sztukę: pierwszy i ostatni miesiąc zakupów. Dotknij produktu, aby zobaczyć historię cen.')),
    synthBanner(receipts),
    h('ul', { class: 'product-list', 'data-testid': 'product-list' }, rows.map((r) =>
      h('li', {}, h('a', { href: `#/produkty/${r.id}`, class: 'product-row' },
        h('div', { class: 'pr-main' }, h('div', { class: 'pr-name' }, r.name),
          h('div', { class: 'pr-sub' }, `${COICOP_PL[r.coicop] ?? r.coicop} · ${r.purchases}× · ${fmtMoney(r.spend)}`)),
        h('div', { class: 'pr-price' },
          h('div', {}, `${fmt2(r.lastPrice)} zł/${UNIT_PL[r.unit] ?? r.unit}`),
          h('div', { class: `pr-change ${r.changePct > 0.05 ? 'up' : r.changePct < -0.05 ? 'down' : ''}` },
            r.firstMonth === r.lastMonth ? 'jeden miesiąc' : `${fmtPct(r.changePct)} od ${fmtMonth(r.firstMonth)}`)))))),
    untracked.length ? h('details', { class: 'card' }, h('summary', {}, `Pozycje nieśledzone (${untracked.length})`),
      h('p', { class: 'muted small' }, 'Spoza katalogu lub bez znanej ilości – nie wchodzą do indeksu.'),
      h('ul', { class: 'plain' }, untracked.slice(0, 200).map((i) => h('li', {}, h('span', { class: 'mono' }, i.raw_name), ` · ${fmtDate(i.purchase_date)} · ${fmtMoney(i.paid)}`)))) : null,
  );
}

export async function renderProductDetail(root: HTMLElement, pid: string): Promise<void> {
  const cat = defaultCatalog();
  const p = cat.byId.get(pid);
  const receipts = await listReceipts(getPrefs().includeSynthetic);
  const items = pricedItems(receipts).filter((i) => i.product_id === pid && i.price_per_unit !== null);
  if (!p || !items.length) {
    fill(root, h('a', { href: '#/produkty', class: 'back' }, '← Produkty'), h('p', {}, 'Brak danych o tym produkcie.'));
    return;
  }
  const day = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / 86400000;
  const stores = [...new Set(items.map((i) => i.store ?? '?'))].sort();
  const colors = ['var(--series-1)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)'];
  const series: XYSeries[] = stores.slice(0, 4).map((st, k) => ({
    name: st, color: colors[k], kind: 'dots',
    points: items.filter((i) => (i.store ?? '?') === st).map((i) => ({ x: day(i.purchase_date), y: i.price_per_unit!, note: i.raw_name })),
  }));
  const monthly = monthlyPooled(items);
  series.push({ name: 'średnia miesięczna (wszystkie sklepy)', color: 'var(--ink-2)', kind: 'line',
    points: [...monthly].map(([m, v]) => ({ x: day(`${m}-15`), y: v })) });
  const unit = UNIT_PL[p.unit] ?? p.unit;
  const fmtDay = (x: number) => {
    const d = new Date(x * 86400000);
    return `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(d.getUTCFullYear()).slice(2)}`;
  };
  const names = new Map<string, { n: number; method: string }>();
  for (const i of items) {
    const k = `${i.raw_name}|${i.match_method}`;
    names.set(k, { n: (names.get(k)?.n ?? 0) + 1, method: i.match_method });
  }
  fill(root, 
    h('a', { href: '#/produkty', class: 'back' }, '← Produkty'),
    h('header', { class: 'page-head' }, h('h1', {}, p.name),
      h('p', { class: 'lead' }, `${COICOP_PL[p.coicop] ?? p.coicop} · ${items.length} zakupów · ${fmtMoney(items.reduce((s, i) => s + i.paid, 0))}`)),
    synthBanner(receipts),
    h('section', { class: 'card' },
      xyChart({ series, xFormat: fmtDay, yFormat: (y) => fmt2(y), yTitle: `Cena, zł/${unit}`, ariaLabel: `Historia cen: ${p.name}` }),
      h('p', { class: 'muted small' }, 'Szara linia łączy wszystkie sklepy, więc rośnie też wtedy, gdy kupujesz w droższym sklepie. Indeks inflacji tego unika: porównuje produkt w tym samym sklepie.')),
    h('details', { class: 'card' }, h('summary', {}, 'Jak nazwy z paragonów zostały przypisane'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Nazwa na paragonie'), h('th', {}, 'Metoda'), h('th', { class: 'num' }, 'Linie'))),
        h('tbody', {}, [...names].map(([k, v]) => h('tr', {}, h('td', { class: 'mono' }, k.split('|')[0]),
          h('td', {}, v.method === 'rule' ? 'reguła' : v.method === 'fuzzy' ? 'podobieństwo' : 'ręcznie'), h('td', { class: 'num' }, String(v.n)))))))),
  );
}
