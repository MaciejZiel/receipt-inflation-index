/**
 * Personal inflation index – TypeScript port of src/receipt_index/index.py (same method).
 *
 * 1. Elementary items are (canonical product, store) pairs – like-for-like comparison.
 *    Monthly unit price per item = sum(paid) / sum(base qty).
 * 2. Missing months are carried forward for at most `maxCarry` months; products enter the
 *    index from their first observation.
 * 3. Weights w_i = the user's own expenditure share of item i over the whole window.
 * 4. Chain-linked Laspeyres-type index: I_0 = 100,
 *    I_t = I_{t-1} · Σ w_i (p_i,t / p_i,t-1) / Σ w_i over items priced in t and t-1.
 */

export interface IndexItem {
  product_id: string | null;
  base_qty: number | null;
  paid: number;
  store: string | null;
  /** YYYY-MM-DD */
  purchase_date: string;
}

export interface IndexRow {
  month: string;
  index: number;
  /** share of weight used in the link (null for the first month) */
  coverage: number | null;
  n_products: number;
  mom_pct: number | null;
  yoy_pct: number | null;
}

/** month -> value */
export type Series = Map<string, number>;

export function monthOf(isoDate: string): string {
  return isoDate.slice(0, 7);
}

export function monthRange(first: string, last: string): string[] {
  const out: string[] = [];
  let y = Number(first.slice(0, 4));
  let m = Number(first.slice(5, 7));
  const end = Number(last.slice(0, 4)) * 12 + Number(last.slice(5, 7));
  while (y * 12 + m <= end) {
    out.push(`${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

function withKey(items: IndexItem[], byStore: boolean): (IndexItem & { key: string })[] {
  return items
    .filter((i) => i.product_id !== null && i.base_qty !== null && !Number.isNaN(i.base_qty) && i.base_qty > 0)
    .map((i) => ({ ...i, key: byStore ? `${i.product_id}@${i.store ?? '?'}` : (i.product_id as string) }));
}

/** Plain left-to-right sum (pandas may differ in the last ulp; parity tests use a 1e-9 tolerance). */
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export interface PriceTable {
  months: string[];
  keys: string[];
  /** prices[t][k], NaN where missing */
  prices: number[][];
}

/** Wide table: rows = months (full range), columns = item key, values = price per base unit. */
export function monthlyPrices(items: IndexItem[], byStore = true): PriceTable {
  const df = withKey(items, byStore);
  if (!df.length) return { months: [], keys: [], prices: [] };
  const groups = new Map<string, { paid: number; qty: number }>();
  const keys = new Set<string>();
  let first = '9999-99';
  let last = '0000-00';
  for (const r of df) {
    const month = monthOf(r.purchase_date);
    if (month < first) first = month;
    if (month > last) last = month;
    keys.add(r.key);
    const g = groups.get(`${month}|${r.key}`) ?? { paid: 0, qty: 0 };
    g.paid += r.paid;
    g.qty += r.base_qty as number;
    groups.set(`${month}|${r.key}`, g);
  }
  const months = monthRange(first, last);
  const sortedKeys = [...keys].sort();
  const prices = months.map((m) => sortedKeys.map((k) => {
    const g = groups.get(`${m}|${k}`);
    // a month where the item was only got for free is not a price observation
    return g && g.paid > 0 ? g.paid / g.qty : NaN;
  }));
  return { months, keys: sortedKeys, prices };
}

/** Expenditure share per product (or per product@store when byStore). */
export function expenditureWeights(items: IndexItem[], byStore = false): Map<string, number> {
  const spend = new Map<string, number>();
  for (const r of withKey(items, byStore)) spend.set(r.key, (spend.get(r.key) ?? 0) + r.paid);
  const positive = [...spend].filter(([, v]) => v > 0);
  const total = sum(positive.map(([, v]) => v));
  return new Map(positive.map(([k, v]) => [k, v / total]));
}

/** pandas `ffill(limit=n)` on each column. */
function ffill(prices: number[][], limit: number): number[][] {
  const out = prices.map((r) => r.slice());
  if (!out.length) return out;
  for (let k = 0; k < out[0].length; k++) {
    let lastVal = NaN;
    let gap = 0;
    for (let t = 0; t < out.length; t++) {
      if (!Number.isNaN(out[t][k])) {
        lastVal = out[t][k];
        gap = 0;
      } else if (!Number.isNaN(lastVal) && gap < limit) {
        out[t][k] = lastVal;
        gap += 1;
      } else {
        gap += 1;
      }
    }
  }
  return out;
}

export function chainIndex(table: PriceTable, weights: Map<string, number>, maxCarry = 2): IndexRow[] {
  if (!table.months.length) return [];
  const p = ffill(table.prices, maxCarry);
  const w = table.keys.map((k) => weights.get(k) ?? 0);
  const rows: IndexRow[] = [];
  let value = 100.0;
  rows.push({ month: table.months[0], index: value, coverage: null,
    n_products: p[0].filter((x) => !Number.isNaN(x)).length, mom_pct: null, yoy_pct: null });
  for (let t = 1; t < p.length; t++) {
    const prev = p[t - 1];
    const cur = p[t];
    let wsum = 0;
    let acc = 0;
    let n = 0;
    for (let k = 0; k < w.length; k++) {
      if (!Number.isNaN(prev[k]) && !Number.isNaN(cur[k]) && prev[k] > 0 && w[k] > 0) {
        wsum += w[k];
        acc += w[k] * (cur[k] / prev[k]);
        n += 1;
      }
    }
    const link = wsum === 0 ? 1.0 : acc / wsum;
    value *= link;
    rows.push({ month: table.months[t], index: value, coverage: wsum, n_products: n, mom_pct: null, yoy_pct: null });
  }
  for (let t = 1; t < rows.length; t++) rows[t].mom_pct = (rows[t].index / rows[t - 1].index - 1) * 100;
  for (let t = 12; t < rows.length; t++) rows[t].yoy_pct = (rows[t].index / rows[t - 12].index - 1) * 100;
  return rows;
}

export function personalIndex(items: IndexItem[], maxCarry = 2, byStore = true): IndexRow[] {
  return chainIndex(monthlyPrices(items, byStore), expenditureWeights(items, byStore), maxCarry);
}

/** One chain index per COICOP subgroup, same method as the headline index. */
export function categoryIndices(items: IndexItem[], productToGroup: Map<string, string>): Map<string, Series> {
  const byGroup = new Map<string, IndexItem[]>();
  for (const it of items) {
    const g = it.product_id ? productToGroup.get(it.product_id) : undefined;
    if (!g) continue;
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g)!.push(it);
  }
  const out = new Map<string, Series>();
  for (const g of [...byGroup.keys()].sort()) {
    const idx = personalIndex(byGroup.get(g)!);
    if (idx.length) out.set(g, new Map(idx.map((r) => [r.month, r.index])));
  }
  return out;
}

/** Rebase a series so that series[base] == 100. */
export function rebase(series: Series, base: string): Series {
  const b = series.get(base);
  if (b === undefined || Number.isNaN(b)) throw new Error(`base period ${base} not in series`);
  return new Map([...series].map(([k, v]) => [k, (v / b) * 100]));
}

export interface IndexSummary {
  start?: string;
  end?: string;
  personal_change_pct?: number;
  common_start?: string;
  common_end?: string;
  official_change_pct?: number;
  personal_change_common_pct?: number;
}

/** Cumulative change over the common window (personal vs official, rebased). */
export function summary(personal: IndexRow[], official: Series | null): IndexSummary {
  const res: IndexSummary = {};
  if (!personal.length) return res;
  res.start = personal[0].month;
  res.end = personal[personal.length - 1].month;
  res.personal_change_pct = personal[personal.length - 1].index - 100;
  if (official && official.size) {
    const common = personal.map((r) => r.month).filter((m) => official.has(m));
    if (common.length >= 2) {
      const off = rebase(new Map(common.map((m) => [m, official.get(m)!])), common[0]);
      const pers = rebase(new Map(personal.filter((r) => official.has(r.month)).map((r) => [r.month, r.index])), common[0]);
      res.common_start = common[0];
      res.common_end = common[common.length - 1];
      res.official_change_pct = off.get(res.common_end)! - 100;
      res.personal_change_common_pct = pers.get(res.common_end)! - 100;
    }
  }
  return res;
}
