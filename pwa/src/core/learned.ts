/**
 * Learning from the user's corrections.
 *
 * Two kinds of locally stored aliases:
 *  - product: a receipt name (normalized with `cleanName`, so sizes, case and accents do not matter)
 *    → the product the user chose, or "not tracked". It takes precedence over the catalog rules.
 *  - name: a name exactly as OCR read it (whitespace and case normalized) → the name the user
 *    typed instead. Applied to new OCR results before product matching.
 *
 * Everything here is pure; storage/db.ts persists the aliases in IndexedDB.
 */
import { enrichItem, NO_PRODUCT, type EnrichedItem } from './enrich';
import type { LineItem } from './models';
import { cleanName, type Catalog, type Match } from './normalize';

export type AliasKind = 'product' | 'name';

export interface LearnedAlias {
  /** `${kind}:${match}` – primary key */
  key: string;
  kind: AliasKind;
  /** normalized lookup text */
  match: string;
  /** the receipt name as the user saw it when the alias was learned */
  example: string;
  /** product aliases: product id, or NO_PRODUCT for "not tracked" */
  product_id?: string;
  /** name aliases: the corrected name */
  corrected?: string;
  created_at: string;
  updated_at: string;
  /** how many saved lines used the alias */
  uses: number;
}

export const productKey = (raw: string): string => cleanName(raw);
export const nameKey = (raw: string): string => raw.trim().replace(/\s+/g, ' ').toUpperCase();
export const aliasKey = (kind: AliasKind, match: string): string => `${kind}:${match}`;

export class LearnedMatcher {
  private readonly products = new Map<string, LearnedAlias>();
  private readonly names = new Map<string, LearnedAlias>();

  constructor(readonly catalog: Catalog, aliases: readonly LearnedAlias[] = []) {
    for (const a of aliases) {
      if (a.kind === 'product' && a.product_id && (a.product_id === NO_PRODUCT || catalog.byId.has(a.product_id))) {
        this.products.set(a.match, a);
      } else if (a.kind === 'name' && a.corrected) this.names.set(a.match, a);
    }
  }

  get size(): number {
    return this.products.size + this.names.size;
  }

  productAlias(raw: string): LearnedAlias | undefined {
    const k = productKey(raw);
    return k ? this.products.get(k) : undefined;
  }

  /** Learned product alias first, then the catalog (rules, fuzzy). */
  match(raw: string): Match {
    const a = this.productAlias(raw);
    if (a) {
      const product = a.product_id === NO_PRODUCT ? null : this.catalog.byId.get(a.product_id!) ?? null;
      return { product, score: product ? 100 : 0, method: 'learned' };
    }
    return this.catalog.match(raw);
  }

  /** The user's correction of a name OCR read before, if any. */
  fixName(raw: string): LearnedAlias | undefined {
    return this.names.get(nameKey(raw));
  }
}

/**
 * Enrich a reviewed line. `chosen` is the product selected in the review ('' = not tracked).
 * If it equals the automatic match, the automatic method is kept ('learned', 'rule' or 'fuzzy');
 * otherwise the line is a manual override.
 */
export function enrichReviewed(item: LineItem, matcher: LearnedMatcher, chosen: string): EnrichedItem {
  const auto = matcher.match(item.raw_name);
  if (chosen !== (auto.product?.id ?? '')) return enrichItem(item, matcher.catalog, chosen || NO_PRODUCT);
  if (auto.method !== 'learned') return enrichItem(item, matcher.catalog, null);
  const row = enrichItem(item, matcher.catalog, auto.product?.id ?? NO_PRODUCT);
  return { ...row, match_method: 'learned', match_score: auto.score };
}

/** One reviewed line, as the review screen knows it at save time. */
export interface ReviewedLine {
  /** final name */
  raw_name: string;
  /** the name as OCR read it ('' for lines typed by hand) */
  ocr_name: string;
  /** final product ('' = not tracked) */
  product: string;
  /** the user changed the product selection */
  manual: boolean;
}

export interface LearningPlan {
  upserts: LearnedAlias[];
  deletes: string[];
  /** keys of aliases that were used by saved lines */
  used: string[];
}

/** Work out which aliases to add, update, delete or count as used after a receipt is saved. */
export function learnFromCorrections(lines: readonly ReviewedLine[], matcher: LearnedMatcher, now = new Date().toISOString()): LearningPlan {
  const upserts = new Map<string, LearnedAlias>();
  const deletes = new Set<string>();
  const used = new Set<string>();
  for (const l of lines) {
    const name = l.raw_name.trim();
    if (!name) continue;
    // name correction: OCR text → what the user typed
    if (l.ocr_name.trim()) {
      const nk = nameKey(l.ocr_name);
      const applied = matcher.fixName(l.ocr_name);
      if (nameKey(name) !== nk) {
        if (applied && nameKey(applied.corrected!) === nameKey(name)) used.add(applied.key);
        else {
          upserts.set(aliasKey('name', nk), {
            key: aliasKey('name', nk), kind: 'name', match: nk, example: l.ocr_name.trim(), corrected: name,
            created_at: applied?.created_at ?? now, updated_at: now, uses: applied?.uses ?? 0,
          });
        }
      } else if (applied) deletes.add(applied.key); // the user restored what OCR read
    }
    // product mapping
    const pk = productKey(name);
    if (!pk) continue;
    const existing = matcher.productAlias(name);
    const catalogAuto = matcher.catalog.match(name).product?.id ?? '';
    if (l.manual) {
      if (l.product === catalogAuto) {
        if (existing) deletes.add(existing.key); // back to what the catalog says: forget the alias
      } else if (!existing || existing.product_id !== (l.product || NO_PRODUCT)) {
        upserts.set(aliasKey('product', pk), {
          key: aliasKey('product', pk), kind: 'product', match: pk, example: name, product_id: l.product || NO_PRODUCT,
          created_at: existing?.created_at ?? now, updated_at: now, uses: existing?.uses ?? 0,
        });
      } else used.add(existing.key);
    } else if (existing && (existing.product_id === NO_PRODUCT ? '' : existing.product_id) === l.product) {
      used.add(existing.key);
    }
  }
  for (const k of upserts.keys()) deletes.delete(k);
  return { upserts: [...upserts.values()], deletes: [...deletes], used: [...used].filter((k) => !upserts.has(k)) };
}
