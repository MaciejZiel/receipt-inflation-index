/** Cases that the parity fixtures do not cover; each mirrors a Python test of the same behaviour. */
import { describe, expect, it } from 'vitest';
import { personalIndex, type IndexItem } from '../src/core/inflation';
import { parseItemLine, parseReceiptText } from '../src/core/parser';
import { baseQuantity, parseSize } from '../src/core/units';

describe('package sizes', () => {
  it.each([
    ['CHLEB ZYTNI 500GR', 0.5],
    ['SZYNKA WEDZONA 25DAG', 0.25],
    ['SER GOUDA 15 dag', 0.15],
    ['KAWA 250 gr.', 0.25],
  ])('%s', (name, kg) => {
    expect(parseSize(name)).toEqual({ value: kg, unit: 'kg' });
  });

  it('does not read a word starting with "gr" as grams', () => {
    expect(parseSize('BULKA 2 GRAHAMKI')).toBeNull();
  });
});

describe('weighed items with whole kilograms', () => {
  it('flags the line and gives the amount in kg', () => {
    const item = parseItemLine('JABLKA LUZ 2,000 x4,99 9,98C');
    expect(item?.weighed).toBe(true);
    expect(baseQuantity(2, null, 'kg', null, true)).toEqual([2, 'kg']);
    expect(baseQuantity(2, null, 'kg', null)).toBeNull();
  });

  it('never overrides a package size', () => {
    expect(baseQuantity(1, parseSize('MASLO 200G'), 'kg', 0.2, true)).toEqual([0.2, 'kg']);
    expect(parseItemLine('MLEKO UHT 3,2% 1L 2 x3,49 6,98C')?.weighed).toBeUndefined();
    expect(parseItemLine('FILET Z KURCZAKA 1,000 x18,99 18,99C')?.weighed).toBeUndefined();
    expect(parseItemLine('SCHAB 2,000 kg x21,99 43,98C')?.weighed).toBe(true);
  });
});

it('reads a receipt total with a thousands space', () => {
  const text = 'LIDL\n2026-03-04\nPARAGON FISKALNY\nKAWA 1KG 1 x89,00 89,00A\nSUMA PLN 1 089,00\n';
  expect(parseReceiptText(text).total).toBeCloseTo(1089, 9);
});

it('treats a month with only free items as missing, not as a price of 0', () => {
  const row = (d: string, id: string, paid: number): IndexItem =>
    ({ purchase_date: d, product_id: id, paid, base_qty: 1, store: 'X' });
  const idx = personalIndex([
    row('2026-01-05', 'a', 2.0), row('2026-02-05', 'a', 0), row('2026-03-05', 'a', 2.2),
    row('2026-01-05', 'b', 10), row('2026-02-05', 'b', 10), row('2026-03-05', 'b', 10),
  ]);
  const [wa, wb] = [4.2 / 34.2, 30 / 34.2];
  const values = idx.map((r) => r.index);
  expect(values[1]).toBeCloseTo(100, 9);
  expect(values[2]).toBeCloseTo(100 * (wa * 1.1 + wb), 9);
});
