import type { StoredReceipt } from '../storage/db';
import { defaultCatalog } from '../core/catalog';
import { demoReceipts } from '../core/demo';
import { addReceipts, deleteSynthetic } from '../storage/db';
import { h, plural, toast } from '../ui/dom';
import { setPrefs } from '../ui/prefs';

export function synthBanner(receipts: StoredReceipt[]): HTMLElement | null {
  const n = receipts.filter((r) => r.is_synthetic).length;
  if (!n) return null;
  const share = Math.round((n / receipts.length) * 100);
  return h('div', { class: 'alert alert-synth', 'data-testid': 'synth-banner' },
    h('b', {}, 'Dane demonstracyjne. '),
    `${share}% paragonów to SYNTETYCZNE dane wygenerowane do pokazu – ich ceny i trendy są zmyślone i nic nie mówią o prawdziwej inflacji. Usuniesz je w Ustawieniach.`);
}

const EMPTY = {
  receipts: {
    icon: 'M6 3h12v18l-2-1.5L14 21l-2-1.5L10 21l-2-1.5L6 21zM9 8h6M9 12h6M9 16h4',
    title: 'Nie masz jeszcze paragonów',
    text: 'Zeskanuj pierwszy paragon – pojawi się tutaj z datą, sklepem i sumą.',
  },
  products: {
    icon: 'M4 7l8-4 8 4-8 4zM4 7v10l8 4 8-4V7M12 11v10',
    title: 'Tu pojawią się ceny produktów',
    text: 'Po zapisaniu paragonów zobaczysz cenę za kilogram, litr lub sztukę i to, jak zmienia się w czasie.',
  },
  inflation: {
    icon: 'M4 19h16M5 15l4-4 3 3 6-7M15 7h3v3',
    title: 'Twój indeks jeszcze nie powstał',
    text: 'Indeks porównuje ceny tych samych produktów w kolejnych miesiącach. Skanuj paragony regularnie albo obejrzyj dane demonstracyjne.',
  },
  sparse: {
    icon: 'M4 19h16M5 15l4-4 3 3 6-7M15 7h3v3',
    title: 'Potrzebny jest drugi miesiąc',
    text: 'Masz już zakupy z jednego miesiąca. Indeks pojawi się, gdy zapiszesz paragony z co najmniej dwóch różnych miesięcy.',
  },
};

/** Empty state with an icon, a short explanation and the next step. */
export function emptyState(kind: keyof typeof EMPTY): HTMLElement {
  const e = EMPTY[kind];
  const art = h('div', { class: 'empty-icon', 'aria-hidden': 'true' });
  art.innerHTML = `<svg viewBox="0 0 24 24"><path d="${e.icon}"/></svg>`;
  const demo = h('button', { class: 'btn', type: 'button', 'data-testid': 'empty-demo' }, 'Pokaż dane demonstracyjne');
  demo.addEventListener('click', async () => {
    demo.disabled = true;
    await deleteSynthetic();
    const n = await addReceipts(demoReceipts(defaultCatalog()));
    setPrefs({ includeSynthetic: true });
    toast(`Wczytano ${n} ${plural(n, 'syntetyczny paragon', 'syntetyczne paragony', 'syntetycznych paragonów')}. Usuniesz je w Ustawieniach.`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  return h('div', { class: 'empty', 'data-testid': `empty-${kind}` },
    art,
    h('h2', {}, e.title),
    h('p', {}, e.text),
    h('div', { class: 'row-actions' },
      h('a', { class: 'btn btn-primary', href: '#/skanuj' }, 'Zeskanuj paragon'),
      kind === 'sparse' ? null : demo));
}

/** Polish label of a product match method. */
export function methodLabel(m: string): string {
  return { rule: 'reguła', fuzzy: 'podobieństwo', learned: 'zapamiętane', manual: 'ręcznie' }[m] ?? 'ręcznie';
}
