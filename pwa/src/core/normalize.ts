/**
 * Map raw receipt product names to the canonical catalog (rules first, then fuzzy).
 * TypeScript port of src/receipt_index/normalize.py. The catalog is generated from
 * ../data/catalog.yaml by scripts/generate-data.mjs (single source of truth stays the YAML).
 */
import { extractOne } from './fuzz';
import { stripAccents } from './parser';
import { B } from './regex';

export const FUZZY_CUTOFF = 80.0;

const SIZE_TOKENS = new RegExp(`\\d+(?:[.,]\\d+)?\\s*(?:%|kg|g|ml|l|szt|sz|x)?${B}`, 'giu');
// store-specific noise that never identifies a product
const STOPWORDS = new Set(['luz', 'op', 'opak', 'szt', 'promo', 'pl', 'kg', 'bio', 'eko', 'duzy', 'maly', 'mini',
  'maxi', 'a', 'b', 'c', 'd']);

export interface Product {
  id: string;
  name: string;
  /** kg | l | szt */
  unit: string;
  coicop: string;
  aliases: string[];
  size: number | null;
}

export interface CatalogData {
  coicop_groups: Record<string, string>;
  products: Product[];
}

export type MatchMethod = 'rule' | 'fuzzy' | 'none' | 'manual' | 'learned';

export interface Match {
  product: Product | null;
  score: number;
  method: MatchMethod;
}

export function cleanName(raw: string): string {
  let s = stripAccents(raw).toLowerCase();
  s = s.replace(/[.\-_/,;:()"'*+]/g, ' ');
  s = s.replace(SIZE_TOKENS, ' ');
  s = s.replace(/[^a-z ]/g, ' ');
  return s.split(/\s+/).filter((w) => w && !STOPWORDS.has(w)).join(' ');
}

export class Catalog {
  readonly products: Product[];
  readonly byId: Map<string, Product>;
  readonly coicopGroups: Record<string, string>;
  private readonly aliasIndex: { alias: string; words: Set<string>; product: Product }[] = [];
  private readonly choices: string[];

  constructor(data: CatalogData) {
    this.products = data.products;
    this.byId = new Map(data.products.map((p) => [p.id, p]));
    this.coicopGroups = data.coicop_groups;
    for (const p of data.products) {
      // Python builds a set here (iteration order depends on string hashing); the port keeps
      // first-occurrence order so the result is deterministic. See README "Differences".
      const aliases = [...new Set([...p.aliases, p.name].map(cleanName))];
      for (const alias of aliases) {
        if (alias) this.aliasIndex.push({ alias, words: new Set(alias.split(' ')), product: p });
      }
    }
    // stable sort: longest alias first
    this.aliasIndex.sort((a, b) => b.alias.length - a.alias.length);
    this.choices = this.aliasIndex.map((a) => a.alias);
  }

  match(rawName: string): Match {
    const name = cleanName(rawName);
    if (!name) return { product: null, score: 0, method: 'none' };
    const words = new Set(name.split(' '));
    // 1) rules: every word of the alias present as a word of the name; longest alias wins
    for (const { words: aw, product } of this.aliasIndex) {
      if ([...aw].every((w) => words.has(w))) return { product, score: 100, method: 'rule' };
    }
    // 1b) prefix rule for abbreviations such as "jog natur" / "pomid"
    for (const { words: aw, product } of this.aliasIndex) {
      if ([...aw].every((a) => [...words].some((w) => w.length >= 3 && a.startsWith(w)))) {
        return { product, score: 95, method: 'rule' };
      }
    }
    // 2) fuzzy against all aliases
    const best = extractOne(name, this.choices, FUZZY_CUTOFF);
    if (best === null) return { product: null, score: 0, method: 'none' };
    return { product: this.aliasIndex[best.index].product, score: best.score, method: 'fuzzy' };
  }
}
