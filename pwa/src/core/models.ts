/** Plain data structures (port of src/receipt_index/models.py). */
import { pyRound, pySum } from './pyround';

export interface LineItem {
  raw_name: string;
  quantity: number;
  unit_price: number;
  total: number;
  /** positive number, amount taken off `total` */
  discount: number;
  /** VAT letter (A, B, C, ...) */
  ptu: string | null;
  /** quantity printed as a weight, e.g. "2,000" */
  weighed?: boolean;
}

export interface ParsedReceipt {
  store: string | null;
  /** ISO date YYYY-MM-DD */
  purchase_date: string | null;
  total: number | null;
  items: LineItem[];
  raw_text: string;
  extractor: string;
  warnings: string[];
}

export function lineItem(raw_name: string, quantity: number, unit_price: number, total: number,
  discount = 0, ptu: string | null = null): LineItem {
  return { raw_name, quantity, unit_price, total, discount, ptu };
}

export function paid(item: Pick<LineItem, 'total' | 'discount'>): number {
  return pyRound(item.total - item.discount, 2);
}

export function itemsSum(items: Pick<LineItem, 'total' | 'discount'>[]): number {
  return pyRound(pySum(items.map(paid)), 2);
}

export function totalMatches(r: Pick<ParsedReceipt, 'total' | 'items'>, tol = 0.011): boolean | null {
  if (r.total === null) return null;
  return Math.abs(itemsSum(r.items) - r.total) <= tol;
}
