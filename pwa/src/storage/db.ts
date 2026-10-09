/**
 * On-device storage in IndexedDB (replaces the SQLite file of the Python app).
 * One object store `receipts`; each receipt embeds its enriched line items, which keeps
 * save/delete atomic and makes the JSON backup a plain dump of the store.
 */
import type { EnrichedItem } from '../core/enrich';
import type { IndexItem } from '../core/inflation';
import { defaultCatalog } from '../core/catalog';
import type { LearnedAlias, LearningPlan } from '../core/learned';
import type { Catalog } from '../core/normalize';
import { splitDuplicates, validateBackup } from './backup';

export interface StoredReceipt {
  id?: number;
  store: string | null;
  /** YYYY-MM-DD */
  purchase_date: string;
  total: number | null;
  extractor: string;
  is_synthetic: boolean;
  source_name: string | null;
  created_at: string;
  raw_text?: string;
  ocr_ms?: number;
  items: EnrichedItem[];
}

export interface Backup {
  format: 'receipt-inflation-index-backup';
  version: 1;
  exported_at: string;
  receipts: StoredReceipt[];
  /** learned corrections (optional: older backups have none) */
  aliases?: LearnedAlias[];
}

const DB_NAME = 'receipt-inflation-index';
const STORE = 'receipts';
const ALIASES = 'aliases';
const DB_VERSION = 2;

let dbPromise: Promise<IDBDatabase> | null = null;

function reqP<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });
}

export function openDb(factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = factory.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = req.result;
      if (e.oldVersion < 1) {
        const s = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        s.createIndex('purchase_date', 'purchase_date');
        s.createIndex('is_synthetic', 'is_synthetic');
      }
      // v2: learned corrections (receipts are kept)
      if (e.oldVersion < 2) db.createObjectStore(ALIASES, { keyPath: 'key' });
    };
    req.onsuccess = () => {
      const db = req.result;
      // another tab (a newer app version) wants to upgrade the schema: let it
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

/** For tests: close and forget the cached connection. */
export async function resetDbConnection(): Promise<void> {
  const p = dbPromise;
  dbPromise = null;
  if (p) (await p.catch(() => null))?.close();
}

async function store(mode: IDBTransactionMode, name = STORE) {
  const db = await openDb();
  const tx = db.transaction(name, mode);
  return { tx, s: tx.objectStore(name) };
}

export async function addReceipt(r: Omit<StoredReceipt, 'id'>): Promise<number> {
  if (!r.purchase_date) throw new Error('purchase date is required');
  const { tx, s } = await store('readwrite');
  const id = await reqP(s.add(r));
  await txDone(tx);
  return id as number;
}

export async function addReceipts(rs: Omit<StoredReceipt, 'id'>[]): Promise<number> {
  const { tx, s } = await store('readwrite');
  for (const r of rs) s.add(r);
  await txDone(tx);
  return rs.length;
}

export async function getReceipt(id: number): Promise<StoredReceipt | undefined> {
  const { s } = await store('readonly');
  return reqP(s.get(id));
}

/** All receipts, newest purchase first. */
export async function listReceipts(includeSynthetic = true): Promise<StoredReceipt[]> {
  const { s } = await store('readonly');
  const all = (await reqP(s.getAll())) as StoredReceipt[];
  return all
    .filter((r) => includeSynthetic || !r.is_synthetic)
    .sort((a, b) => b.purchase_date.localeCompare(a.purchase_date) || (b.id ?? 0) - (a.id ?? 0));
}

export async function deleteReceipt(id: number): Promise<void> {
  const { tx, s } = await store('readwrite');
  s.delete(id);
  await txDone(tx);
}

export async function deleteSynthetic(): Promise<number> {
  const all = await listReceipts(true);
  const ids = all.filter((r) => r.is_synthetic).map((r) => r.id!);
  const { tx, s } = await store('readwrite');
  for (const id of ids) s.delete(id);
  await txDone(tx);
  return ids.length;
}

/** Delete all receipts and learned corrections. */
export async function clearAll(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([STORE, ALIASES], 'readwrite');
  tx.objectStore(STORE).clear();
  tx.objectStore(ALIASES).clear();
  await txDone(tx);
}

export async function listAliases(): Promise<LearnedAlias[]> {
  const { s } = await store('readonly', ALIASES);
  const all = (await reqP(s.getAll())) as LearnedAlias[];
  return all.sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.key.localeCompare(b.key));
}

export async function putAliases(aliases: readonly LearnedAlias[]): Promise<void> {
  const { tx, s } = await store('readwrite', ALIASES);
  for (const a of aliases) s.put(a);
  await txDone(tx);
}

export async function deleteAlias(key: string): Promise<void> {
  const { tx, s } = await store('readwrite', ALIASES);
  s.delete(key);
  await txDone(tx);
}

export async function clearAliases(): Promise<void> {
  const { tx, s } = await store('readwrite', ALIASES);
  s.clear();
  await txDone(tx);
}

/** Apply a learning plan atomically (upserts, deletes, use counters). */
export async function applyLearning(plan: LearningPlan): Promise<void> {
  if (!plan.upserts.length && !plan.deletes.length && !plan.used.length) return;
  const { tx, s } = await store('readwrite', ALIASES);
  for (const a of plan.upserts) s.put(a);
  for (const k of plan.deletes) s.delete(k);
  for (const k of plan.used) {
    const r = s.get(k);
    r.onsuccess = () => {
      if (r.result) s.put({ ...r.result, uses: (r.result.uses ?? 0) + 1 });
    };
  }
  await txDone(tx);
}

export async function countReceipts(): Promise<{ total: number; synthetic: number }> {
  const all = await listReceipts(true);
  return { total: all.length, synthetic: all.filter((r) => r.is_synthetic).length };
}

export async function exportBackup(): Promise<Backup> {
  const receipts = await listReceipts(true);
  return { format: 'receipt-inflation-index-backup', version: 1, exported_at: new Date().toISOString(), receipts,
    aliases: await listAliases() };
}

export interface ImportResult {
  added: number;
  /** receipts skipped because the same receipt is already stored (append mode) */
  duplicates: number;
  aliases: number;
  warnings: string[];
}

/**
 * Import a backup (validated with `validateBackup`). `replace` clears existing data first;
 * otherwise receipts are appended and receipts that are already stored are skipped.
 */
export async function importBackup(data: unknown, replace: boolean, catalog: Catalog = defaultCatalog()): Promise<ImportResult> {
  const v = validateBackup(data, catalog);
  if (replace) await clearAll();
  const { fresh, duplicates } = replace ? { fresh: v.receipts, duplicates: 0 } : splitDuplicates(v.receipts, await listReceipts(true));
  if (v.aliases.length) await putAliases(v.aliases);
  await addReceipts(fresh);
  return { added: fresh.length, duplicates, aliases: v.aliases.length, warnings: v.warnings };
}

/** Flatten receipts into rows for the inflation index. */
export function indexItems(receipts: StoredReceipt[]): IndexItem[] {
  return receipts.flatMap((r) => r.items.map((i) => ({
    product_id: i.product_id, base_qty: i.base_qty, paid: i.paid, store: r.store, purchase_date: r.purchase_date,
  })));
}
