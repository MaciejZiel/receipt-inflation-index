/**
 * On-device storage in IndexedDB (replaces the SQLite file of the Python app).
 * One object store `receipts`; each receipt embeds its enriched line items, which keeps
 * save/delete atomic and makes the JSON backup a plain dump of the store.
 */
import type { EnrichedItem } from '../core/enrich';
import type { IndexItem } from '../core/inflation';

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
}

const DB_NAME = 'receipt-inflation-index';
const STORE = 'receipts';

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
    const req = factory.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      const s = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
      s.createIndex('purchase_date', 'purchase_date');
      s.createIndex('is_synthetic', 'is_synthetic');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

/** For tests: forget the cached connection. */
export function resetDbConnection(): void {
  dbPromise = null;
}

async function store(mode: IDBTransactionMode) {
  const db = await openDb();
  const tx = db.transaction(STORE, mode);
  return { tx, s: tx.objectStore(STORE) };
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

export async function clearAll(): Promise<void> {
  const { tx, s } = await store('readwrite');
  s.clear();
  await txDone(tx);
}

export async function countReceipts(): Promise<{ total: number; synthetic: number }> {
  const all = await listReceipts(true);
  return { total: all.length, synthetic: all.filter((r) => r.is_synthetic).length };
}

export async function exportBackup(): Promise<Backup> {
  const receipts = await listReceipts(true);
  return { format: 'receipt-inflation-index-backup', version: 1, exported_at: new Date().toISOString(), receipts };
}

export function validateBackup(data: unknown): Backup {
  const b = data as Backup;
  if (!b || b.format !== 'receipt-inflation-index-backup' || !Array.isArray(b.receipts)) {
    throw new Error('To nie jest kopia zapasowa tej aplikacji.');
  }
  for (const r of b.receipts) {
    if (typeof r.purchase_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.purchase_date) || !Array.isArray(r.items)) {
      throw new Error('Uszkodzona kopia: paragon bez poprawnej daty lub pozycji.');
    }
  }
  return b;
}

/** Import a backup. `replace` clears existing data first; otherwise receipts are appended. */
export async function importBackup(data: unknown, replace: boolean): Promise<number> {
  const b = validateBackup(data);
  if (replace) await clearAll();
  return addReceipts(b.receipts.map(({ id: _id, ...r }) => r));
}

/** Flatten receipts into rows for the inflation index. */
export function indexItems(receipts: StoredReceipt[]): IndexItem[] {
  return receipts.flatMap((r) => r.items.map((i) => ({
    product_id: i.product_id, base_qty: i.base_qty, paid: i.paid, store: r.store, purchase_date: r.purchase_date,
  })));
}
