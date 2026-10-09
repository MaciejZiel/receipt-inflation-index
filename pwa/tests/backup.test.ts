import { describe, expect, it } from 'vitest';
import { defaultCatalog } from '../src/core/catalog';
import { enrichItem } from '../src/core/enrich';
import { lineItem } from '../src/core/models';
import {
  backupDue, BackupError, EMPTY_BACKUP_STATE, isIsoDate, itemsCsv, parseBackupText, receiptFingerprint, splitDuplicates,
  validateBackup,
} from '../src/storage/backup';
import type { StoredReceipt } from '../src/storage/db';

const cat = defaultCatalog();
const receipt = (date: string, extra: Partial<StoredReceipt> = {}): StoredReceipt => ({
  id: 1, store: 'Lidl', purchase_date: date, total: 6.98, extractor: 'manual', is_synthetic: false, source_name: null,
  created_at: '2026-10-09T00:00:00Z', items: [enrichItem(lineItem('MLEKO UHT 3,2% 1L', 2, 3.49, 6.98), cat)], ...extra,
});
const backup = (receipts: unknown[], extra: Record<string, unknown> = {}) =>
  ({ format: 'receipt-inflation-index-backup', version: 1, exported_at: '2026-10-09T12:00:00Z', receipts, ...extra });

describe('backup validation', () => {
  it('accepts a valid backup and fills optional fields', () => {
    const { id: _id, ...r } = receipt('2026-01-05');
    const v = validateBackup(backup([{ ...r, extractor: undefined, is_synthetic: undefined, created_at: undefined }]), cat);
    expect(v.receipts).toHaveLength(1);
    expect(v.receipts[0]).toMatchObject({ extractor: 'import', is_synthetic: false, store: 'Lidl' });
    expect(v.receipts[0].items[0]).toMatchObject({ product_id: 'mleko_1l', paid: 6.98 });
    expect(v.warnings).toEqual([]);
  });

  it.each([
    ['not JSON of this app', { foo: 1 }, 'To nie jest kopia'],
    ['a newer version', { ...backup([]), version: 2 }, 'Nieobsługiwana wersja'],
    ['an impossible date', backup([{ ...receipt('2026-02-30'), id: undefined }]), 'Paragon nr 1: brak poprawnej daty'],
    ['a receipt without items', backup([{ purchase_date: '2026-01-01' }]), 'brak listy pozycji'],
    ['a text total', backup([{ ...receipt('2026-01-01'), total: '12,00' }]), 'suma nie jest liczbą'],
    ['an item without a price', backup([{ ...receipt('2026-01-01'), items: [{ raw_name: 'X', quantity: 1, total: 1 }] }]), 'pozycja 1 („X”): pole unit_price'],
    ['an item with an infinite total', backup([receipt('2026-01-01'), { ...receipt('2026-01-02'), items: [{ raw_name: 'X', quantity: 1, unit_price: 1, total: null }] }]), 'Paragon nr 2, pozycja 1'],
    ['a negative quantity', backup([{ ...receipt('2026-01-01'), items: [{ raw_name: 'X', quantity: -1, unit_price: 1, total: 1 }] }]), 'ujemna ilość'],
    ['aliases that are not a list', backup([], { aliases: {} }), 'nauczonych poprawek'],
  ])('rejects %s with a clear message', (_, data, msg) => {
    expect(() => validateBackup(data, cat)).toThrow(BackupError);
    expect(() => validateBackup(data, cat)).toThrow(msg);
  });

  it('repairs unknown products and skips malformed learned corrections with warnings', () => {
    const r = receipt('2026-01-01');
    r.items[0] = { ...r.items[0], product_id: 'unicorn' };
    const v = validateBackup(backup([r], { aliases: [
      { kind: 'product', match: 'krem', example: 'KREM', product_id: 'czekolada' },
      { kind: 'product', match: 'x', example: 'X', product_id: 'unicorn' },
      'junk',
    ] }), cat);
    expect(v.receipts[0].items[0]).toMatchObject({ product_id: null, price_per_unit: null });
    expect(v.aliases.map((a) => a.key)).toEqual(['product:krem']);
    expect(v.warnings).toHaveLength(3);
  });

  it('gives a readable error for a file that is not JSON', () => {
    expect(() => parseBackupText('{"format": ')).toThrow('nie jest poprawnym plikiem JSON');
  });

  it('checks real calendar dates', () => {
    expect(isIsoDate('2024-02-29')).toBe(true);
    expect(isIsoDate('2025-02-29')).toBe(false);
    expect(isIsoDate('2025-1-01')).toBe(false);
  });
});

describe('duplicates', () => {
  it('skips receipts that are already stored or repeated in the file', () => {
    const a = receipt('2026-01-01');
    const b = receipt('2026-01-02');
    const c = receipt('2026-01-02', { created_at: '2026-10-10T00:00:00Z' });
    expect(receiptFingerprint(b)).not.toBe(receiptFingerprint(c));
    expect(splitDuplicates([a, b, b, c], [a])).toEqual({ fresh: [b, c], duplicates: 2 });
  });
});

describe('CSV export', () => {
  it('writes one row per item with Polish number format and quoting', () => {
    const r = receipt('2026-01-05', { id: 7, store: 'Sklep "Pod; Lipą"' });
    r.items.push(enrichItem(lineItem('JABŁKA LUZ', 1.572, 4.89, 7.69, 0.5, 'C'), cat));
    const csv = itemsCsv([r], cat);
    expect(csv.startsWith('\uFEFFparagon_id;data;sklep;')).toBe(true);
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe('7;2026-01-05;"Sklep ""Pod; Lipą""";nie;MLEKO UHT 3,2% 1L;2;3,49;6,98;0;6,98;;mleko_1l;mleko 1l;rule;2;l;3,49');
    expect(lines[2]).toContain(';JABŁKA LUZ;1,572;4,89;7,69;0,5;7,19;C;jablka;');
  });
});

describe('backup reminder', () => {
  it('reminds after 5 own receipts if never backed up, then every 10, and after a snooze 5 later', () => {
    expect(backupDue(4, EMPTY_BACKUP_STATE)).toBe(0);
    expect(backupDue(5, EMPTY_BACKUP_STATE)).toBe(5);
    const after = { lastBackupAt: '2026-10-01T00:00:00Z', countAtBackup: 5, snoozedAtCount: null };
    expect(backupDue(14, after)).toBe(0);
    expect(backupDue(15, after)).toBe(10);
    const snoozed = { ...after, snoozedAtCount: 15 };
    expect(backupDue(19, snoozed)).toBe(0);
    expect(backupDue(20, snoozed)).toBe(15);
    expect(backupDue(3, after)).toBe(0); // receipts were deleted
  });
});
