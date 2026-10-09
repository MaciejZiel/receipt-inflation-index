/**
 * Backup file handling without IndexedDB: strict validation of imported JSON, duplicate detection,
 * the CSV export of line items, and the backup reminder rule. Pure functions (unit-tested).
 */
import { NO_PRODUCT } from '../core/enrich';
import type { EnrichedItem } from '../core/enrich';
import type { LearnedAlias } from '../core/learned';
import { paid } from '../core/models';
import type { Catalog, MatchMethod } from '../core/normalize';
import type { StoredReceipt } from './db';

export const BACKUP_FORMAT = 'receipt-inflation-index-backup';
/** larger files are refused before parsing (a year of receipts is well under 5 MB) */
export const MAX_BACKUP_BYTES = 50 * 1024 * 1024;

export class BackupError extends Error {}

export interface ValidatedBackup {
  exported_at: string | null;
  receipts: Omit<StoredReceipt, 'id'>[];
  aliases: LearnedAlias[];
  /** problems that were repaired or skipped (shown to the user) */
  warnings: string[];
}

export function parseBackupText(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new BackupError('Plik nie jest poprawnym plikiem JSON. Wybierz kopię wyeksportowaną z tej aplikacji.');
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStrOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';
const METHODS: MatchMethod[] = ['rule', 'fuzzy', 'none', 'manual', 'learned'];

/** A real calendar date in YYYY-MM-DD form. */
export function isIsoDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function validateItem(raw: unknown, where: string, catalog: Catalog, warn: (w: string) => void): EnrichedItem {
  if (!isObj(raw)) throw new BackupError(`${where}: pozycja nie jest obiektem.`);
  if (typeof raw.raw_name !== 'string' || !raw.raw_name.trim()) throw new BackupError(`${where}: brak nazwy pozycji.`);
  for (const k of ['quantity', 'unit_price', 'total'] as const) {
    if (!isNum(raw[k])) throw new BackupError(`${where} („${raw.raw_name}”): pole ${k} nie jest liczbą.`);
  }
  const discount = raw.discount === undefined || raw.discount === null ? 0 : raw.discount;
  if (!isNum(discount)) throw new BackupError(`${where} („${raw.raw_name}”): rabat nie jest liczbą.`);
  if ((raw.quantity as number) < 0) throw new BackupError(`${where} („${raw.raw_name}”): ujemna ilość.`);
  const item: EnrichedItem = {
    raw_name: raw.raw_name, quantity: raw.quantity as number, unit_price: raw.unit_price as number, total: raw.total as number,
    discount, ptu: typeof raw.ptu === 'string' ? raw.ptu : null,
    paid: isNum(raw.paid) ? raw.paid : paid({ total: raw.total as number, discount }),
    product_id: typeof raw.product_id === 'string' ? raw.product_id : null,
    match_method: METHODS.includes(raw.match_method as MatchMethod) ? raw.match_method as MatchMethod : 'manual',
    match_score: isNum(raw.match_score) ? raw.match_score : 0,
    base_qty: isNum(raw.base_qty) ? raw.base_qty : null,
    base_unit: typeof raw.base_unit === 'string' ? raw.base_unit : null,
    price_per_unit: isNum(raw.price_per_unit) ? raw.price_per_unit : null,
  };
  if (item.product_id !== null && !catalog.byId.has(item.product_id)) {
    warn(`${where}: nieznany produkt „${item.product_id}” – pozycja „${item.raw_name}” zapisana jako nieśledzona.`);
    Object.assign(item, { product_id: null, base_qty: null, base_unit: null, price_per_unit: null });
  }
  return item;
}

function validateAlias(raw: unknown, catalog: Catalog): LearnedAlias | null {
  if (!isObj(raw) || typeof raw.match !== 'string' || !raw.match || typeof raw.example !== 'string') return null;
  const now = new Date().toISOString();
  const base = {
    match: raw.match, example: raw.example, created_at: typeof raw.created_at === 'string' ? raw.created_at : now,
    updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : now, uses: isNum(raw.uses) ? raw.uses : 0,
  };
  if (raw.kind === 'product' && typeof raw.product_id === 'string'
    && (raw.product_id === NO_PRODUCT || catalog.byId.has(raw.product_id))) {
    return { ...base, key: `product:${raw.match}`, kind: 'product', product_id: raw.product_id };
  }
  if (raw.kind === 'name' && typeof raw.corrected === 'string' && raw.corrected.trim()) {
    return { ...base, key: `name:${raw.match}`, kind: 'name', corrected: raw.corrected };
  }
  return null;
}

/**
 * Check a parsed backup file. Structural problems (wrong format, a receipt without a valid date,
 * an item without numbers) reject the whole file with a message naming the receipt; repairable
 * ones (unknown product, malformed learned correction) are fixed and reported as warnings.
 */
export function validateBackup(data: unknown, catalog: Catalog): ValidatedBackup {
  if (!isObj(data) || data.format !== BACKUP_FORMAT || !Array.isArray(data.receipts)) {
    throw new BackupError('To nie jest kopia zapasowa tej aplikacji.');
  }
  if (data.version !== 1) throw new BackupError(`Nieobsługiwana wersja kopii (${String(data.version)}). Zaktualizuj aplikację.`);
  if (data.aliases !== undefined && !Array.isArray(data.aliases)) throw new BackupError('Uszkodzona kopia: nieprawidłowa lista nauczonych poprawek.');
  const warnings: string[] = [];
  const warn = (w: string) => warnings.push(w);
  const now = new Date().toISOString();
  const receipts = data.receipts.map((raw: unknown, k: number): Omit<StoredReceipt, 'id'> => {
    const where = `Paragon nr ${k + 1}`;
    if (!isObj(raw)) throw new BackupError(`${where}: nie jest obiektem.`);
    if (!isIsoDate(raw.purchase_date)) throw new BackupError(`${where}: brak poprawnej daty zakupu (RRRR-MM-DD).`);
    if (!Array.isArray(raw.items)) throw new BackupError(`${where}: brak listy pozycji.`);
    if (raw.total !== undefined && raw.total !== null && !isNum(raw.total)) throw new BackupError(`${where}: suma nie jest liczbą.`);
    if (raw.store !== undefined && !isStrOrNull(raw.store)) throw new BackupError(`${where}: nazwa sklepu nie jest tekstem.`);
    const r: Omit<StoredReceipt, 'id'> = {
      store: typeof raw.store === 'string' ? raw.store : null,
      purchase_date: raw.purchase_date,
      total: isNum(raw.total) ? raw.total : null,
      extractor: typeof raw.extractor === 'string' ? raw.extractor : 'import',
      is_synthetic: raw.is_synthetic === true,
      source_name: typeof raw.source_name === 'string' ? raw.source_name : null,
      created_at: typeof raw.created_at === 'string' ? raw.created_at : now,
      items: raw.items.map((it: unknown, j: number) => validateItem(it, `${where}, pozycja ${j + 1}`, catalog, warn)),
    };
    if (typeof raw.raw_text === 'string') r.raw_text = raw.raw_text;
    if (isNum(raw.ocr_ms)) r.ocr_ms = raw.ocr_ms;
    return r;
  });
  const aliases: LearnedAlias[] = [];
  for (const a of (data.aliases ?? []) as unknown[]) {
    const v = validateAlias(a, catalog);
    if (v) aliases.push(v);
    else warn('Pominięto nieprawidłową nauczoną poprawkę.');
  }
  return { exported_at: typeof data.exported_at === 'string' ? data.exported_at : null, receipts, aliases, warnings };
}

/** Identity of a receipt for duplicate detection on import. */
export function receiptFingerprint(r: Omit<StoredReceipt, 'id'>): string {
  return JSON.stringify([r.purchase_date, r.store, r.total, r.created_at, r.is_synthetic,
    r.items.map((i) => [i.raw_name, i.quantity, i.total, i.discount])]);
}

/** Split incoming receipts into new ones and ones already stored (or repeated in the file). */
export function splitDuplicates<T extends Omit<StoredReceipt, 'id'>>(incoming: T[], existing: Omit<StoredReceipt, 'id'>[]): { fresh: T[]; duplicates: number } {
  const seen = new Set(existing.map(receiptFingerprint));
  const fresh: T[] = [];
  for (const r of incoming) {
    const f = receiptFingerprint(r);
    if (seen.has(f)) continue;
    seen.add(f);
    fresh.push(r);
  }
  return { fresh, duplicates: incoming.length - fresh.length };
}

// ---------------------------------------------------------------- CSV export

const CSV_COLUMNS = ['paragon_id', 'data', 'sklep', 'syntetyczny', 'nazwa_na_paragonie', 'ilosc', 'cena_jedn', 'wartosc', 'rabat',
  'zaplacono', 'ptu', 'produkt_id', 'produkt', 'metoda_dopasowania', 'ilosc_bazowa', 'jednostka', 'cena_za_jednostke'];

function csvCell(v: string | number | boolean | null): string {
  if (v === null) return '';
  // decimal comma for Polish spreadsheets
  const s = typeof v === 'number' ? String(v).replace('.', ',') : typeof v === 'boolean' ? (v ? 'tak' : 'nie') : v;
  return /[;"\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * One row per line item, semicolon-separated with decimal commas and a UTF-8 BOM, so that the
 * file opens correctly in Excel or LibreOffice with Polish settings.
 */
export function itemsCsv(receipts: readonly StoredReceipt[], catalog: Catalog): string {
  const rows = [CSV_COLUMNS.join(';')];
  const sorted = [...receipts].sort((a, b) => a.purchase_date.localeCompare(b.purchase_date) || (a.id ?? 0) - (b.id ?? 0));
  for (const r of sorted) {
    for (const i of r.items) {
      rows.push([r.id ?? null, r.purchase_date, r.store, r.is_synthetic, i.raw_name, i.quantity, i.unit_price, i.total, i.discount,
        i.paid, i.ptu, i.product_id, i.product_id ? catalog.byId.get(i.product_id)?.name ?? null : null, i.match_method,
        i.base_qty, i.base_unit, i.price_per_unit].map(csvCell).join(';'));
    }
  }
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------- backup reminder

export interface BackupState {
  /** ISO time of the last export, null if never */
  lastBackupAt: string | null;
  /** number of own (non-synthetic) receipts at that export */
  countAtBackup: number;
  /** own receipts count when the user last chose "remind me later" */
  snoozedAtCount: number | null;
}

export const EMPTY_BACKUP_STATE: BackupState = { lastBackupAt: null, countAtBackup: 0, snoozedAtCount: null };
/** remind after this many new own receipts since the last backup */
export const REMIND_EVERY = 10;
/** first reminder (never backed up) and the delay after "remind me later" */
export const REMIND_FIRST = 5;

/** How many own receipts are not in any backup, if a reminder is due; otherwise 0. */
export function backupDue(ownCount: number, s: BackupState): number {
  const unsaved = ownCount - s.countAtBackup;
  if (unsaved <= 0) return 0;
  if (s.snoozedAtCount !== null && s.snoozedAtCount >= s.countAtBackup) {
    return ownCount - s.snoozedAtCount >= REMIND_FIRST ? unsaved : 0;
  }
  return unsaved >= (s.lastBackupAt ? REMIND_EVERY : REMIND_FIRST) ? unsaved : 0;
}
