import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultCatalog } from '../src/core/catalog';
import { demoReceipts } from '../src/core/demo';
import { enrichItem, NO_PRODUCT } from '../src/core/enrich';
import { personalIndex } from '../src/core/inflation';
import { lineItem } from '../src/core/models';
import { productSummaries } from '../src/core/products';
import {
  addReceipt, addReceipts, clearAll, countReceipts, deleteReceipt, deleteSynthetic, exportBackup, getReceipt,
  importBackup, indexItems, listReceipts,
} from '../src/storage/db';
import { validateBackup } from '../src/storage/backup';

const cat = defaultCatalog();
const receipt = (date: string, synthetic = false) => ({
  store: 'Lidl', purchase_date: date, total: 6.98, extractor: 'manual', is_synthetic: synthetic, source_name: null,
  created_at: '2026-10-09T00:00:00Z', items: [enrichItem(lineItem('MLEKO UHT 3,2% 1L', 2, 3.49, 6.98), cat)],
});

describe('IndexedDB storage', () => {
  beforeEach(async () => clearAll());

  it('adds, lists newest first, gets and deletes', async () => {
    const a = await addReceipt(receipt('2026-01-05'));
    const b = await addReceipt(receipt('2026-03-01'));
    expect((await listReceipts()).map((r) => r.id)).toEqual([b, a]);
    expect((await getReceipt(a))?.items[0].product_id).toBe('mleko_1l');
    await deleteReceipt(a);
    expect((await listReceipts()).map((r) => r.id)).toEqual([b]);
  });

  it('requires a purchase date', async () => {
    await expect(addReceipt({ ...receipt('2026-01-01'), purchase_date: '' })).rejects.toThrow();
  });

  it('keeps synthetic data separate and removable', async () => {
    await addReceipt(receipt('2026-01-05'));
    await addReceipts(demoReceipts(cat));
    expect(await countReceipts()).toEqual({ total: 123, synthetic: 122 });
    expect((await listReceipts(false)).length).toBe(1);
    expect(await deleteSynthetic()).toBe(122);
    expect(await countReceipts()).toEqual({ total: 1, synthetic: 0 });
  });

  it('exports and re-imports a backup (append and replace)', async () => {
    await addReceipt(receipt('2026-01-05'));
    await addReceipt(receipt('2026-02-05', true));
    const backup = JSON.parse(JSON.stringify(await exportBackup()));
    // appending the same backup again adds nothing: every receipt is already stored
    expect(await importBackup(backup, false)).toMatchObject({ added: 0, duplicates: 2 });
    expect((await countReceipts()).total).toBe(2);
    await clearAll();
    expect(await importBackup(backup, false)).toMatchObject({ added: 2, duplicates: 0 });
    await importBackup(backup, true);
    expect(await countReceipts()).toEqual({ total: 2, synthetic: 1 });
    expect(() => validateBackup({ format: 'x' }, cat)).toThrow();
    expect(() => validateBackup({ format: 'receipt-inflation-index-backup', version: 1, receipts: [{ purchase_date: 'bad' }] }, cat)).toThrow();
  });

  it('feeds the index and the product summary from stored receipts', async () => {
    await addReceipts(demoReceipts(cat));
    const all = await listReceipts();
    const idx = personalIndex(indexItems(all));
    expect(idx.length).toBe(12);
    expect(idx[0].index).toBe(100);
    const items = all.flatMap((r) => r.items.map((i) => ({ ...i, store: r.store, purchase_date: r.purchase_date })));
    const rows = productSummaries(items, cat);
    expect(rows.length).toBeGreaterThan(20);
    expect(rows[0].spend).toBeGreaterThanOrEqual(rows[1].spend);
  });
});

describe('manual product overrides', () => {
  it('maps to a chosen product or to "not tracked"', () => {
    const it = lineItem('PRODUKT XYZ 1KG', 1, 10, 10);
    expect(enrichItem(it, cat, 'cukier')).toMatchObject({ product_id: 'cukier', match_method: 'manual', base_qty: 1, price_per_unit: 10 });
    expect(enrichItem(it, cat, NO_PRODUCT)).toMatchObject({ product_id: null, match_method: 'manual', base_qty: null });
  });
});
