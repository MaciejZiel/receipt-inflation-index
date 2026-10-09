/** Inflacja: personal chain-linked index vs official Eurostat HICP (food, Poland), per group. */
import cpi from '../generated/cpi.json';
import { COICOP_PL, defaultCatalog } from '../core/catalog';
import { categoryIndices, expenditureWeights, personalIndex, rebase, summary, type Series } from '../core/inflation';
import { indexItems, listReceipts } from '../storage/db';
import { barList, monthToX, xToMonth, xyChart, type XYSeries } from '../ui/charts';
import { fmt1, fmtMonth, fmtPct, fmtPp, h, fill } from '../ui/dom';
import { getPrefs } from '../ui/prefs';
import { emptyState, synthBanner } from './common';

type CpiJson = { source: string; eurostat_updated: string; fetched_at: string; series: Record<string, Record<string, Record<string, number>>> };
const CPI = cpi as CpiJson;

export function officialSeries(code: string): Series | null {
  const s = CPI.series[code]?.I25;
  return s ? new Map(Object.entries(s).sort(([a], [b]) => a.localeCompare(b))) : null;
}

export function sourceNote(): HTMLElement {
  return h('p', { class: 'source small' },
    'Dane oficjalne: Eurostat, HICP (ECOICOP ver.2), zbiór ',
    h('span', { class: 'mono' }, 'prc_hicp_minr'), ', Polska, żywność CP011 i podgrupy, indeks 2025 = 100. HICP dla Polski opracowuje GUS, publikuje Eurostat. © Unia Europejska, Eurostat. ',
    `Aktualizacja Eurostatu ${CPI.eurostat_updated.slice(0, 10)}, pobrano ${CPI.fetched_at.slice(0, 10)} (dane dołączone do aplikacji, bez połączenia z siecią).`);
}

const fmtX = (x: number) => fmtMonth(xToMonth(x));

export async function renderInflation(root: HTMLElement): Promise<void> {
  const receipts = await listReceipts(getPrefs().includeSynthetic);
  const head = h('header', { class: 'page-head' }, h('h1', {}, 'Twoja inflacja'),
    h('p', { class: 'lead' }, 'Indeks cen Twoich zakupów spożywczych (wagi = Twoje wydatki) na tle oficjalnej inflacji żywności HICP dla Polski.'));
  if (!receipts.length) {
    fill(root, head, emptyState(), sourceNote());
    return;
  }
  const cat = defaultCatalog();
  const items = indexItems(receipts);
  const idx = personalIndex(items);
  if (idx.length < 2) {
    fill(root, head, synthBanner(receipts) ?? '', h('div', { class: 'card' },
      h('p', {}, 'Potrzebne są zakupy z co najmniej dwóch różnych miesięcy, żeby policzyć indeks.')), sourceNote());
    return;
  }
  const official = officialSeries('CP011');
  const s = summary(idx, official);
  const base = idx[0].month;
  const nProducts = new Set(items.filter((i) => i.product_id).map((i) => i.product_id)).size;

  const tiles = h('div', { class: 'tiles' },
    tile('Twoja zmiana cen', fmtPct(s.personal_change_pct), `${fmtMonth(s.start!)} → ${fmtMonth(s.end!)}`, 'personal-change'),
    s.official_change_pct !== undefined
      ? tile('HICP żywność, ten sam okres', fmtPct(s.official_change_pct), `${fmtMonth(s.common_start!)} → ${fmtMonth(s.common_end!)}`, 'official-change')
      : tile('HICP żywność', '–', 'brak danych dla tego okresu', 'official-change'),
    s.official_change_pct !== undefined
      ? tile('Różnica', fmtPp(s.personal_change_common_pct! - s.official_change_pct), 'Ty − oficjalnie', 'gap') : null,
    tile('Miesiące / produkty', `${idx.length} / ${nProducts}`, 'w indeksie', 'counts'));

  const series: XYSeries[] = [{ name: 'Twój indeks', color: 'var(--series-1)', kind: 'line+dots',
    points: idx.map((r) => ({ x: monthToX(r.month), y: r.index, note: r.coverage !== null ? `pokrycie ${Math.round(r.coverage * 100)}%` : undefined })) }];
  let offRebased: Series | null = null;
  const notes: HTMLElement[] = [];
  if (official?.has(base)) {
    offRebased = rebase(new Map([...official].filter(([m]) => m >= base)), base);
    series.push({ name: 'HICP żywność (CP011), PL', color: 'var(--series-2)', kind: 'line+dots',
      points: [...offRebased].map(([m, v]) => ({ x: monthToX(m), y: v })) });
    const lastOff = [...official.keys()].pop()!;
    if (lastOff < idx[idx.length - 1].month) notes.push(h('p', { class: 'muted small' }, `Dane oficjalne kończą się na ${fmtMonth(lastOff)} – późniejsze miesiące nie są jeszcze opublikowane.`));
  } else {
    notes.push(h('p', { class: 'muted small' }, `Brak oficjalnej serii dla miesiąca bazowego ${fmtMonth(base)}.`));
  }

  // spending shares by COICOP group
  const w = expenditureWeights(items);
  const byGroup = new Map<string, number>();
  for (const [pid, share] of w) {
    const g = cat.byId.get(pid)?.coicop ?? '?';
    byGroup.set(g, (byGroup.get(g) ?? 0) + share * 100);
  }
  const bars = [...byGroup].sort((a, b) => b[1] - a[1]).map(([g, v]) => ({ label: COICOP_PL[g] ?? g, value: v, text: `${fmt1(v)}%` }));

  // per-group indices
  const groups = categoryIndices(items, new Map(cat.products.map((p) => [p.id, p.coicop])));
  const groupSel = h('select', { 'aria-label': 'Grupa produktów' }, [...groups.keys()].map((g) => h('option', { value: g }, `${COICOP_PL[g] ?? g} (${g})`)));
  const groupChart = h('div', {});
  const drawGroup = () => {
    const g = groupSel.value;
    const pers = groups.get(g)!;
    const gs: XYSeries[] = [{ name: 'Twój indeks', color: 'var(--series-1)', kind: 'line+dots',
      points: [...pers].map(([m, v]) => ({ x: monthToX(m), y: v })) }];
    const og = officialSeries(g);
    const gBase = [...pers.keys()][0];
    let note: HTMLElement | null = null;
    if (og?.has(gBase)) {
      const r = rebase(new Map([...og].filter(([m]) => m >= gBase)), gBase);
      gs.push({ name: `HICP ${g}`, color: 'var(--series-2)', kind: 'line+dots', points: [...r].map(([m, v]) => ({ x: monthToX(m), y: v })) });
    } else note = h('p', { class: 'muted small' }, `Brak oficjalnej serii ${g} dla ${fmtMonth(gBase)}.`);
    groupChart.replaceChildren(xyChart({ series: gs, xFormat: fmtX, yFormat: (y) => fmt1(y), yTitle: `Indeks, ${fmtMonth(gBase)} = 100`, refY: 100, ariaLabel: `Indeks grupy ${g}`, height: 200 }), note ?? '');
  };
  groupSel.addEventListener('change', drawGroup);
  if (groups.size) drawGroup();

  fill(root, 
    head,
    synthBanner(receipts) ?? '',
    tiles,
    h('section', { class: 'card', 'data-testid': 'index-chart' },
      xyChart({ series, xFormat: fmtX, yFormat: (y) => fmt1(y), yTitle: `Indeks, ${fmtMonth(base)} = 100`, refY: 100, ariaLabel: 'Twój indeks cen i HICP żywność' }),
      ...notes,
      h('details', {}, h('summary', {}, 'Tabela'), h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Miesiąc'), h('th', { class: 'num' }, 'Indeks'), h('th', { class: 'num' }, 'm/m'),
          h('th', { class: 'num' }, 'Pokrycie'), h('th', { class: 'num' }, 'Prod.'), h('th', { class: 'num' }, 'HICP'))),
        h('tbody', {}, idx.map((r) => h('tr', {}, h('td', {}, fmtMonth(r.month)), h('td', { class: 'num' }, fmt1(r.index)),
          h('td', { class: 'num' }, fmtPct(r.mom_pct)), h('td', { class: 'num' }, r.coverage === null ? '–' : `${Math.round(r.coverage * 100)}%`),
          h('td', { class: 'num' }, String(r.n_products)), h('td', { class: 'num' }, fmt1(offRebased?.get(r.month))))))))),
    ),
    h('section', { class: 'card' }, h('h2', {}, 'Na co wydajesz'), h('p', { class: 'muted small' }, 'Udział w śledzonych wydatkach – to są wagi Twojego indeksu.'),
      barList(bars, 'Udział grup produktów w wydatkach')),
    groups.size ? h('section', { class: 'card', 'data-testid': 'group-chart' }, h('h2', {}, 'Według grup'), groupSel, groupChart) : null,
    h('details', { class: 'card' }, h('summary', {}, 'Jak liczony jest indeks?'), methodText()),
    sourceNote(),
  );
}

function tile(label: string, value: string, sub: string, testid: string): HTMLElement {
  return h('div', { class: 'tile', 'data-testid': testid }, h('div', { class: 'tile-label' }, label), h('div', { class: 'tile-value' }, value), h('div', { class: 'tile-sub' }, sub));
}

export function methodText(): HTMLElement {
  return h('div', { class: 'prose' },
    h('ol', {},
      h('li', {}, h('b', {}, 'Pozycje elementarne'), ' to pary (produkt, sklep): mleko w Biedronce porównujemy z mlekiem w Biedronce. Miesiąc z większą liczbą zakupów w droższym sklepie nie jest więc liczony jako inflacja.'),
      h('li', {}, h('b', {}, 'Cena miesięczna'), ' = suma zapłacona / suma ilości w jednostkach bazowych (zł za kg, l lub sztukę), po rabatach.'),
      h('li', {}, h('b', {}, 'Wagi'), ' = Twój udział wydatków na daną pozycję w całym okresie (stały koszyk).'),
      h('li', {}, h('b', {}, 'Indeks łańcuchowy typu Laspeyresa'), ': I', h('sub', {}, 't'), ' = I', h('sub', {}, 't−1'), ' · Σ w·(p', h('sub', {}, 't'), '/p', h('sub', {}, 't−1'), ') / Σ w, po pozycjach z ceną w obu miesiącach. Brakujący miesiąc uzupełniamy ostatnią ceną przez maks. 2 miesiące.'),
      h('li', {}, 'Oficjalny HICP (2025 = 100) jest przeliczany do pierwszego miesiąca Twojego indeksu, więc obie linie startują od 100.')),
    h('p', {}, 'To ta sama metoda co w implementacji referencyjnej w Pythonie (src/receipt_index/index.py); testy zgodności sprawdzają, że wyniki są identyczne.'));
}
