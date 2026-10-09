import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultCatalog } from '../src/core/catalog';
import { NO_PRODUCT } from '../src/core/enrich';
import { enrichReviewed, LearnedMatcher, learnFromCorrections, type LearnedAlias, type ReviewedLine } from '../src/core/learned';
import { lineItem } from '../src/core/models';
import {
  addReceipt, applyLearning, clearAll, deleteAlias, exportBackup, importBackup, listAliases, listReceipts,
  resetDbConnection,
} from '../src/storage/db';

const cat = defaultCatalog();
const NOW = '2026-10-10T10:00:00.000Z';
const line = (raw_name: string, product: string, manual: boolean, ocr_name = ''): ReviewedLine => ({ raw_name, product, manual, ocr_name });

/** Save one reviewed receipt: learn from it and return a matcher with the stored aliases. */
async function saveAndReload(lines: ReviewedLine[], m: LearnedMatcher): Promise<LearnedMatcher> {
  await applyLearning(learnFromCorrections(lines, m, NOW));
  return new LearnedMatcher(cat, await listAliases());
}

describe('learning from corrections (pure)', () => {
  it('remembers a product remap and uses it before the catalog, for any size or case', () => {
    expect(cat.match('KREM ORZECHOWY 350G').product).toBeNull();
    const plan = learnFromCorrections([line('KREM ORZECHOWY 350G', 'czekolada', true)], new LearnedMatcher(cat), NOW);
    expect(plan.upserts).toEqual([expect.objectContaining({ key: 'product:krem orzechowy', product_id: 'czekolada', uses: 0 })]);
    const m = new LearnedMatcher(cat, plan.upserts);
    expect(m.match('Krem orzechowy 400g')).toMatchObject({ product: { id: 'czekolada' }, method: 'learned', score: 100 });
    // unrelated names still go through the catalog
    expect(m.match('MLEKO UHT 3,2% 1L')).toMatchObject({ product: { id: 'mleko_1l' }, method: 'rule' });
  });

  it('remembers "not tracked" for a wrong automatic match', () => {
    const auto = cat.match('SER W PLASTRACH WEGANSKI');
    const raw = 'SER W PLASTRACH WEGANSKI';
    const plan = learnFromCorrections([line(raw, '', true)], new LearnedMatcher(cat), NOW);
    const m = new LearnedMatcher(cat, plan.upserts);
    expect(plan.upserts[0].product_id).toBe(NO_PRODUCT);
    expect(m.match(raw)).toEqual({ product: null, score: 0, method: 'learned' });
    expect(auto.method).not.toBe('learned');
  });

  it('does not learn when the user keeps the automatic product', () => {
    const plan = learnFromCorrections([line('MLEKO UHT 3,2% 1L', 'mleko_1l', false), line('MLEKO UHT 3,2% 1L', 'mleko_1l', true)],
      new LearnedMatcher(cat), NOW);
    expect(plan).toEqual({ upserts: [], deletes: [], used: [] });
  });

  it('remembers a name fix and applies it to the same OCR text', () => {
    const plan = learnFromCorrections([line('JOGURT NATURALNY 400G', 'jogurt_naturalny', false, 'J0GURT  NATURALNV 400G')], new LearnedMatcher(cat), NOW);
    const alias = plan.upserts.find((a) => a.kind === 'name')!;
    expect(alias).toMatchObject({ key: 'name:J0GURT NATURALNV 400G', corrected: 'JOGURT NATURALNY 400G' });
    const m = new LearnedMatcher(cat, plan.upserts);
    expect(m.fixName('j0gurt naturalnv 400g')?.corrected).toBe('JOGURT NATURALNY 400G');
    expect(m.fixName('JOGURT NATURALNY 400G')).toBeUndefined();
  });

  it('counts uses, updates a changed alias and forgets one the user reverted', () => {
    const alias: LearnedAlias = { key: 'product:krem orzechowy', kind: 'product', match: 'krem orzechowy', example: 'KREM ORZECHOWY',
      product_id: 'czekolada', created_at: NOW, updated_at: NOW, uses: 2 };
    const m = new LearnedMatcher(cat, [alias]);
    expect(learnFromCorrections([line('KREM ORZECHOWY 1KG', 'czekolada', false)], m, NOW).used).toEqual([alias.key]);
    const changed = learnFromCorrections([line('KREM ORZECHOWY 1KG', 'cukier', true)], m, NOW);
    expect(changed.upserts[0]).toMatchObject({ product_id: 'cukier', uses: 2, created_at: NOW });
    expect(learnFromCorrections([line('KREM ORZECHOWY 1KG', '', true)], m, NOW).deletes).toEqual([alias.key]);
  });

  it('ignores aliases for products that are no longer in the catalog', () => {
    const m = new LearnedMatcher(cat, [{ key: 'product:x', kind: 'product', match: 'x', example: 'X', product_id: 'gone', created_at: NOW, updated_at: NOW, uses: 0 }]);
    expect(m.size).toBe(0);
  });

  it('enriches reviewed lines with the learned method or as a manual override', () => {
    const m = new LearnedMatcher(cat, learnFromCorrections([line('KREM ORZECHOWY 350G', 'czekolada', true)], new LearnedMatcher(cat), NOW).upserts);
    expect(enrichReviewed(lineItem('KREM ORZECHOWY 350G', 1, 12, 12), m, 'czekolada')).toMatchObject({ product_id: 'czekolada', match_method: 'learned', match_score: 100 });
    expect(enrichReviewed(lineItem('KREM ORZECHOWY 350G', 1, 12, 12), m, 'cukier')).toMatchObject({ product_id: 'cukier', match_method: 'manual' });
    expect(enrichReviewed(lineItem('MLEKO UHT 3,2% 1L', 1, 3, 3), m, 'mleko_1l')).toMatchObject({ product_id: 'mleko_1l', match_method: 'rule' });
  });
});

describe('learned aliases in IndexedDB', () => {
  beforeEach(async () => clearAll());

  it('stores, reuses, counts and deletes aliases', async () => {
    let m = await saveAndReload([line('KREM ORZECHOWY 350G', 'czekolada', true)], new LearnedMatcher(cat));
    expect(m.match('KREM ORZECHOWY 350G').method).toBe('learned');
    m = await saveAndReload([line('KREM ORZECHOWY 350G', 'czekolada', false)], m);
    expect((await listAliases())[0].uses).toBe(1);
    await deleteAlias('product:krem orzechowy');
    expect(await listAliases()).toEqual([]);
  });

  it('includes aliases in the backup and restores them', async () => {
    await saveAndReload([line('KREM ORZECHOWY 350G', 'czekolada', true)], new LearnedMatcher(cat));
    const backup = JSON.parse(JSON.stringify(await exportBackup()));
    expect(backup.aliases).toHaveLength(1);
    await clearAll();
    await importBackup(backup, true);
    expect((await listAliases()).map((a) => a.key)).toEqual(['product:krem orzechowy']);
    // a backup from before aliases existed still imports
    await importBackup({ ...backup, aliases: undefined }, true);
    expect(await listAliases()).toEqual([]);
  });

  it('upgrades a version 1 database without losing receipts', async () => {
    await resetDbConnection();
    await new Promise<void>((resolve, reject) => {
      const del = indexedDB.deleteDatabase('receipt-inflation-index');
      del.onsuccess = () => resolve();
      del.onerror = () => reject(del.error);
    });
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('receipt-inflation-index', 1);
      req.onupgradeneeded = () => {
        const s = req.result.createObjectStore('receipts', { keyPath: 'id', autoIncrement: true });
        s.createIndex('purchase_date', 'purchase_date');
        s.createIndex('is_synthetic', 'is_synthetic');
        s.add({ store: 'Lidl', purchase_date: '2026-01-02', total: 1, extractor: 'manual', is_synthetic: false, source_name: null,
          created_at: NOW, items: [] });
      };
      req.onsuccess = () => {
        req.result.close();
        resolve();
      };
      req.onerror = () => reject(req.error);
    });
    expect((await listReceipts()).length).toBe(1);
    expect(await listAliases()).toEqual([]);
    await addReceipt({ store: null, purchase_date: '2026-01-03', total: null, extractor: 'manual', is_synthetic: false, source_name: null, created_at: NOW, items: [] });
    expect((await listReceipts()).length).toBe(2);
  });
});
