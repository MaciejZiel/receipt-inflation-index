/** Package-size parsing and conversion to base units (port of src/receipt_index/units.py). */
import { pyRound } from './pyround';
import { B } from './regex';

export const BASE_UNITS = ['kg', 'l', 'szt'] as const;
export type BaseUnit = (typeof BASE_UNITS)[number];

export interface Size {
  /** in base unit */
  value: number;
  unit: string;
}

// number followed by a unit, e.g. "1L", "0,5 l", "500G", "500GR", "25DAG", "200ML", "10SZT", "1KG"
const SIZE_RE = new RegExp(`(?<![\\p{L}\\p{N}_,.])(?<num>\\d+(?:[.,]\\d+)?)\\s*(?<unit>kg|dag|gr|g|ml|l|szt|sz)${B}`, 'giu');
const MULTI_RE = new RegExp(`(?<n>\\d+)\\s*[x×]\\s*(?<num>\\d+(?:[.,]\\d+)?)\\s*(?<unit>kg|dag|gr|g|ml|l)${B}`, 'iu');

const TO_BASE: Record<string, [string, number]> = {
  kg: ['kg', 1.0], dag: ['kg', 0.01], gr: ['kg', 0.001], g: ['kg', 0.001], l: ['l', 1.0], ml: ['l', 0.001], szt: ['szt', 1.0], sz: ['szt', 1.0],
};

/** Python `float(s.replace(",", ".").replace(" ", ""))`; throws on invalid input like Python. */
export function toFloat(s: string): number {
  const t = s.replace(/,/g, '.').replace(/ /g, '');
  if (!/^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(t)) throw new Error(`could not convert string to float: '${s}'`);
  return Number(t);
}

/** Extract package size from a product name, converted to base units. */
export function parseSize(name: string): Size | null {
  const m = MULTI_RE.exec(name);
  if (m?.groups) {
    const [base, factor] = TO_BASE[m.groups.unit.toLowerCase()];
    return { value: pyRound(parseInt(m.groups.n, 10) * toFloat(m.groups.num) * factor, 6), unit: base };
  }
  SIZE_RE.lastIndex = 0;
  const s = SIZE_RE.exec(name);
  if (s?.groups) {
    const [base, factor] = TO_BASE[s.groups.unit.toLowerCase()];
    return { value: pyRound(toFloat(s.groups.num) * factor, 6), unit: base };
  }
  return null;
}

/** Fractional quantities on Polish receipts mean the item was sold by weight (kg). */
export function isWeighed(quantity: number): boolean {
  return Math.abs(quantity - pyRound(quantity)) > 1e-9;
}

/**
 * Total amount bought expressed in the catalog's base unit.
 * Priority: weighed items (qty in kg) > size parsed from the name > catalog default size.
 * `weighed` (a whole-number weight such as "JABLKA LUZ 2,000") is used only when nothing else gives the amount.
 */
export function baseQuantity(quantity: number, size: Size | null, catalogUnit: string | null,
  catalogSize: number | null, weighed = false): [number, string] | null {
  const unit = catalogUnit;
  if (isWeighed(quantity) && (unit === null || unit === 'kg')) return [quantity, 'kg'];
  if (size !== null && (unit === null || size.unit === unit)) return [quantity * size.value, size.unit];
  if (unit === 'szt') return [quantity, 'szt'];
  if (catalogSize && unit) return [quantity * catalogSize, unit];
  if (weighed && (unit === null || unit === 'kg')) return [quantity, 'kg'];
  return null;
}
