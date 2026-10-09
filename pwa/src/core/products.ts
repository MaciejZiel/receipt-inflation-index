/** Per-product price summary (port of the "Products & prices" page of the Streamlit app). */
import type { Catalog } from './normalize';
import { monthOf } from './inflation';

export interface PricedItem {
  product_id: string | null;
  price_per_unit: number | null;
  base_qty: number | null;
  paid: number;
  store: string | null;
  purchase_date: string;
  raw_name: string;
  match_method: string;
  receipt_id?: number;
}

export interface ProductSummary {
  id: string;
  name: string;
  coicop: string;
  unit: string;
  purchases: number;
  spend: number;
  firstMonth: string;
  lastMonth: string;
  firstPrice: number;
  lastPrice: number;
  changePct: number;
}

/** Monthly unit price pooled over stores: Σ paid / Σ base qty. */
export function monthlyPooled(items: PricedItem[]): Map<string, number> {
  const acc = new Map<string, { paid: number; qty: number }>();
  for (const i of items) {
    if (i.base_qty === null || i.price_per_unit === null) continue;
    const m = monthOf(i.purchase_date);
    const a = acc.get(m) ?? { paid: 0, qty: 0 };
    a.paid += i.paid;
    a.qty += i.base_qty;
    acc.set(m, a);
  }
  return new Map([...acc].sort(([a], [b]) => a.localeCompare(b)).map(([m, a]) => [m, a.paid / a.qty]));
}

export function productSummaries(items: PricedItem[], catalog: Catalog): ProductSummary[] {
  const tracked = items.filter((i) => i.product_id && i.price_per_unit !== null);
  const byProduct = new Map<string, PricedItem[]>();
  for (const i of tracked) {
    if (!byProduct.has(i.product_id!)) byProduct.set(i.product_id!, []);
    byProduct.get(i.product_id!)!.push(i);
  }
  const rows: ProductSummary[] = [];
  for (const [pid, g] of byProduct) {
    const p = catalog.byId.get(pid);
    if (!p) continue;
    const monthly = [...monthlyPooled(g)];
    const [firstMonth, firstPrice] = monthly[0];
    const [lastMonth, lastPrice] = monthly[monthly.length - 1];
    rows.push({
      id: pid, name: p.name, coicop: p.coicop, unit: p.unit, purchases: g.length,
      spend: g.reduce((s, i) => s + i.paid, 0), firstMonth, lastMonth, firstPrice, lastPrice,
      changePct: (lastPrice / firstPrice - 1) * 100,
    });
  }
  return rows.sort((a, b) => b.spend - a.spend);
}
