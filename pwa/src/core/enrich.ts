/** Attach canonical product and price per base unit (port of db.enrich_item). */
import { paid, type LineItem } from './models';
import type { Catalog, MatchMethod, Product } from './normalize';
import { pyRound } from './pyround';
import { baseQuantity, parseSize } from './units';

/** explicit "not a tracked product" chosen by the user */
export const NO_PRODUCT = '__none__';

export interface EnrichedItem extends LineItem {
  paid: number;
  product_id: string | null;
  match_method: MatchMethod;
  match_score: number;
  base_qty: number | null;
  base_unit: string | null;
  price_per_unit: number | null;
}

export function enrichItem(item: LineItem, catalog: Catalog, productId: string | null = null): EnrichedItem {
  let product: Product | null;
  let method: MatchMethod;
  let score: number;
  if (productId === NO_PRODUCT) {
    [product, method, score] = [null, 'manual', 0];
  } else if (productId) {
    [product, method, score] = [catalog.byId.get(productId) ?? null, 'manual', 100];
  } else {
    const m = catalog.match(item.raw_name);
    [product, method, score] = [m.product, m.method, m.score];
  }
  const row: EnrichedItem = {
    raw_name: item.raw_name, quantity: item.quantity, unit_price: item.unit_price, total: item.total,
    discount: item.discount, ptu: item.ptu, paid: paid(item), product_id: product ? product.id : null,
    match_method: method, match_score: score, base_qty: null, base_unit: null, price_per_unit: null,
  };
  if (product) {
    const bq = baseQuantity(item.quantity, parseSize(item.raw_name), product.unit, product.size, item.weighed ?? false);
    if (bq && bq[0] > 0) {
      row.base_qty = pyRound(bq[0], 4);
      row.base_unit = bq[1];
      row.price_per_unit = pyRound(row.paid / bq[0], 4);
    }
  }
  return row;
}
