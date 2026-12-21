/**
 * Rule-based parser for the text of Polish fiscal receipts ("paragon fiskalny").
 * TypeScript port of src/receipt_index/parser.py; the Python module is the reference and the
 * parity tests (tests/parity.test.ts) compare both on generated and OCR'd receipt text.
 *
 * Typical item lines (Biedronka / Lidl / Żabka style):
 *
 *     MLEKO UHT 3,2% 1L        2 x3,49   6,98C
 *     Rabat                              -1,00C
 *     POMIDORY LUZ         0,734 x12,99  9,53C
 */
import { itemsSum, lineItem, totalMatches, type LineItem, type ParsedReceipt } from './models';
import { pyRound } from './pyround';
import { B, NW, W } from './regex';
import { toFloat } from './units';

const PRICE = '-?\\d{1,5}[.,]\\s?\\d{2}';
const QTY = '\\d{1,4}(?:[.,]\\d{1,3})?';
const MUL = '[x×X*]';
const PL = 'A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż';

const ITEM_RE = new RegExp(
  `^(?<name>.*?\\S)\\s+(?<qty>${QTY})\\s*(?<qunit>szt\\.?|kg|op\\.?)?\\s*${MUL}\\s*` +
  `(?<up>${PRICE})\\s+(?<total>${PRICE})\\s*(?<ptu>[A-GZ])?\\s*$`, 'iu');
// Fallback when the multiplication sign was lost by OCR: NAME QTY UNIT_PRICE TOTAL [PTU]
const ITEM_LOOSE_RE = new RegExp(
  `^(?<name>.*?[${PL}].*?)\\s+(?<qty>${QTY})\\s+(?<up>${PRICE})\\s+` +
  `(?<total>${PRICE})\\s*(?<ptu>[A-GZ])?\\s*$`, 'u');
// Punctuation-tolerant fallback: OCR often inserts '.', ':', '-', "'" between the fields.
const ITEM_ROBUST_RE = new RegExp(
  `^(?<name>.*?[${PL}].*?)${NW}{0,4}(?<![\\d,])(?<qty>\\d{1,4}(?:,\\d{1,3})?)${NW}{0,3}[x×X*]${NW}{0,2}` +
  `(?<up>\\d{1,5},\\d{2})${NW}{1,3}(?<total>\\d{1,5}[.,]{1,2}\\d{2})${NW}{0,2}(?<ptu>[A-GZ])?${NW}*$`, 'u');
const DISCOUNT_RE = new RegExp(
  `^(?:rabat|upust|opust|obni[zż]ka|promocja|zni[zż]ka)${B}.*?(?<amt>${PRICE})\\s*(?<ptu>[A-GZ])?${NW}*$`, 'iu');
const TOTAL_RE = new RegExp(
  `^${NW}*(?:SUMA|RAZEM|DO\\s+ZAP[LŁ]ATY)${NW}*(?:PLN)?${NW}*(?<amt>(?:\\d{1,3}(?: \\d{3})+|\\d{1,5})[.,]{1,2}\\s?\\d{2})${B}`, 'iu');
const DATE_RES = [
  /(?<y>20\d{2})[-./](?<m>\d{2})[-./](?<d>\d{2})/g,
  /(?<d>\d{2})[-./](?<m>\d{2})[-./](?<y>20\d{2})/g,
];
const HEADER_END_RE = new RegExp(`PARAGON${NW}+FISKALNY`, 'iu');
const FOOTER_START_RE = new RegExp(
  `^\\s*(SPRZEDA[ZŻ]|SUMA|RAZEM|PTU${B}|PODATEK|KWOTA|ROZLICZENIE|GOT[OÓ]WKA|KARTA|RESZTA|NIEFISKALNY)`, 'iu');

export const STORES: [string, string][] = [
  ['biedronka', 'Biedronka'], ['jeronimo', 'Biedronka'], ['lidl', 'Lidl'], ['zabka', 'Żabka'],
  ['kaufland', 'Kaufland'], ['auchan', 'Auchan'], ['carrefour', 'Carrefour'], ['dino', 'Dino'],
  ['netto', 'Netto'], ['stokrotka', 'Stokrotka'], ['lewiatan', 'Lewiatan'], ['aldi', 'Aldi'],
  ['rossmann', 'Rossmann'], ['polomarket', 'POLOmarket'],
];

const CONFUSABLE: Record<string, string> = { O: '0', o: '0', l: '1', I: '1', S: '5' };
const NUM_TOKEN_RE = new RegExp(`(?<![A-WYZa-wyz0-9,.])(-?)([\\dOolIS]+)([.,])\\s?([\\dOo]{2})([A-GZ]?)(?!${W})`, 'gu');
const NOISE_RE = /[„“”"|`~]/gu;
const QTY_ONE_RE = /(?<=\s)[lI|!](?=\s*[x×X*]\s*\d)/gu;
const PY_WS = '\\s\\x1c-\\x1f\\x85';

const translate = (s: string) => s.replace(/[OolIS]/g, (c) => CONFUSABLE[c]);

/** Python `str.splitlines()` */
export function splitlines(text: string): string[] {
  const parts = text.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/u);
  if (parts.length && parts[parts.length - 1] === '') parts.pop();
  return parts;
}

const rstrip = (s: string) => s.replace(new RegExp(`[${PY_WS}]+$`, 'u'), '');
const strip = (s: string) => rstrip(s).replace(new RegExp(`^[${PY_WS}]+`, 'u'), '');

export function stripAccents(text: string): string {
  text = text.replace(/ł/g, 'l').replace(/Ł/g, 'L');
  return text.normalize('NFKD').replace(/\p{Mn}/gu, '');
}

/** Repair OCR letter/digit confusions inside price-like tokens (e.g. '6,9O' -> '6,90'). */
export function fixNumbers(line: string): string {
  return line.replace(NUM_TOKEN_RE, (m0, sign: string, whole: string, _sep: string, frac: string, ptu: string) => {
    if (!/\d/.test(whole + frac)) return m0;
    return `${sign}${translate(whole)},${translate(frac)}${ptu}`;
  });
}

function cleanName(name: string): string {
  name = name.replace(/\s{2,}/gu, ' ');
  name = name.replace(/[^\p{L}\p{N}_%)]+$/u, ''); // trailing OCR junk such as ' . *' or ':'
  return strip(name.replace(/^[^\p{L}\p{N}_]+/u, ''));
}

/** Drop stray OCR punctuation (quotes, pipes, leading brackets) and fix 'l x3,49' -> '1 x3,49'. */
function denoise(line: string): string {
  line = line.replace(QTY_ONE_RE, '1');
  line = line.replace(NOISE_RE, ' ');
  line = strip(line).replace(/^[([{.,:;'\-_ ]+/u, '');
  return strip(line);
}

/**
 * A quantity such as '2,000' is a weight only with more evidence: some tills print piece counts the
 * same way. Accept it when 'kg' follows the quantity or the name marks loose goods ('LUZ').
 */
function printedAsWeight(qty: string, unit: string | undefined, name: string): boolean {
  if (!/[.,]/.test(qty)) return false;
  return (unit ?? '').toLowerCase() === 'kg' || /(?<![\p{L}\p{N}_])(luz|waga|wag)(?![\p{L}\p{N}_])/iu.test(stripAccents(name));
}

export function parseItemLine(line: string): LineItem | null {
  const fixed = fixNumbers(denoise(line));
  const m = ITEM_RE.exec(fixed) ?? ITEM_LOOSE_RE.exec(fixed) ?? ITEM_ROBUST_RE.exec(fixed);
  if (!m?.groups) return null;
  const g = m.groups;
  let qty: number;
  let up: number;
  let total: number;
  try {
    qty = toFloat(g.qty);
    up = toFloat(g.up);
    total = toFloat(g.total.replace(/[.,]{2}/g, ','));
  } catch {
    return null;
  }
  if (qty <= 0 || total <= 0) return null;
  // Cross-check qty * unit price against the line total; repair one bad field.
  if (Math.abs(qty * up - total) > 0.011) {
    const q = up > 0 ? total / up : 0;
    if (q > 0 && Math.abs(q - pyRound(q)) < 0.002) {
      qty = pyRound(q); // misread count, e.g. '7 x10,99 21,98'
    } else if (q > 0 && Math.abs(pyRound(q, 3) * up - total) <= 0.011) {
      qty = pyRound(q, 3); // misread weight
    } else if (qty > 0 && Math.abs(pyRound(total / qty, 2) * qty - total) <= 0.011) {
      up = pyRound(total / qty, 2); // misread unit price
    }
  }
  const name = cleanName(g.name);
  if (!name || !new RegExp(`[${PL}]{2,}`, 'u').test(name)) return null;
  const item = lineItem(name, qty, up, total, 0, g.ptu ? g.ptu.toUpperCase() : null);
  if (printedAsWeight(g.qty, g.qunit, name)) item.weighed = true;
  return item;
}

function validDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= dim;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** First valid date on the receipt as ISO YYYY-MM-DD. */
export function parseDate(text: string): string | null {
  for (const rx of DATE_RES) {
    for (const m of text.matchAll(rx)) {
      const y = Number(m.groups!.y);
      const mo = Number(m.groups!.m);
      const d = Number(m.groups!.d);
      if (validDate(y, mo, d)) return `${pad(y, 4)}-${pad(mo)}-${pad(d)}`;
    }
  }
  return null;
}

export function detectStore(text: string): string | null {
  const head = stripAccents(splitlines(text).slice(0, 10).join('\n')).toLowerCase();
  for (const [key, store] of STORES) {
    if (head.includes(key)) return store;
  }
  return null;
}

const fmt2 = (x: number) => pyRound(x, 2).toFixed(2);

export function parseReceiptText(text: string): ParsedReceipt {
  const lines = splitlines(text).map(rstrip);
  const receipt: ParsedReceipt = {
    store: detectStore(text), purchase_date: parseDate(text), total: null, items: [],
    raw_text: text, extractor: 'tesseract.js+rules', warnings: [],
  };

  let start = 0;
  for (let i = 0; i < lines.length; i++) {
    if (HEADER_END_RE.test(lines[i])) {
      start = i + 1;
      break;
    }
  }

  let inItems = true;
  for (const ln of lines.slice(start)) {
    if (!strip(ln)) continue;
    const fixed = fixNumbers(ln);
    const tm = TOTAL_RE.exec(fixed);
    if (tm?.groups && receipt.total === null) {
      receipt.total = Math.abs(toFloat(tm.groups.amt.replace(/[.,]{2}/g, ',')));
    }
    if (!inItems) continue;
    if (FOOTER_START_RE.test(stripAccents(ln))) {
      inItems = false;
      continue;
    }
    const dm = DISCOUNT_RE.exec(stripAccents(fixed));
    if (dm?.groups) {
      const last = receipt.items[receipt.items.length - 1];
      if (last) last.discount = pyRound(last.discount + Math.abs(toFloat(dm.groups.amt)), 2);
      else receipt.warnings.push(`Rabat bez poprzedzającej pozycji: „${ln}”`);
      continue;
    }
    const item = parseItemLine(ln);
    if (item) receipt.items.push(item);
    else if (new RegExp(PRICE, 'u').test(fixed)) receipt.warnings.push(`Nierozpoznana linia: „${strip(ln)}”`);
  }

  if (receipt.total !== null && totalMatches(receipt) === false) {
    receipt.warnings.push(`Suma pozycji ${fmt2(itemsSum(receipt.items))} różni się od sumy paragonu ${fmt2(receipt.total)}`);
  }
  return receipt;
}
