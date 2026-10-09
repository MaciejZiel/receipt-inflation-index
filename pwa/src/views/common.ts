import type { StoredReceipt } from '../storage/db';
import { h } from '../ui/dom';

export function synthBanner(receipts: StoredReceipt[]): HTMLElement | null {
  const n = receipts.filter((r) => r.is_synthetic).length;
  if (!n) return null;
  const share = Math.round((n / receipts.length) * 100);
  return h('div', { class: 'alert alert-synth', 'data-testid': 'synth-banner' },
    h('b', {}, 'Dane demonstracyjne. '),
    `${share}% paragonów to SYNTETYCZNE dane wygenerowane do pokazu – ich ceny i trendy są zmyślone i nic nie mówią o prawdziwej inflacji. Usuniesz je w Ustawieniach.`);
}

export function emptyState(): HTMLElement {
  return h('div', { class: 'empty' },
    h('p', {}, 'Nie masz jeszcze żadnych paragonów.'),
    h('div', { class: 'row-actions' },
      h('a', { class: 'btn btn-primary', href: '#/skanuj' }, 'Zeskanuj paragon'),
      h('a', { class: 'btn', href: '#/ustawienia' }, 'Wczytaj dane demo')));
}

/** Polish label of a product match method. */
export function methodLabel(m: string): string {
  return { rule: 'reguła', fuzzy: 'podobieństwo', learned: 'zapamiętane', manual: 'ręcznie' }[m] ?? 'ręcznie';
}
