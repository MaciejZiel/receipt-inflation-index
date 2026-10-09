/** Ustawienia → Nauczone poprawki: review and delete the learned aliases. */
import { defaultCatalog } from '../core/catalog';
import { NO_PRODUCT } from '../core/enrich';
import type { LearnedAlias } from '../core/learned';
import { clearAliases, deleteAlias, listAliases } from '../storage/db';
import { invalidateMatcher } from '../storage/learning';
import { confirmButton, fill, h, toast } from '../ui/dom';
import { getPrefs, setPrefs } from '../ui/prefs';

export async function renderAliases(root: HTMLElement): Promise<void> {
  const aliases = await listAliases();
  const cat = defaultCatalog();
  const rerender = () => void renderAliases(root);
  const products = aliases.filter((a) => a.kind === 'product');
  const names = aliases.filter((a) => a.kind === 'name');

  const remove = (a: LearnedAlias) => async () => {
    await deleteAlias(a.key);
    invalidateMatcher();
    toast('Usunięto poprawkę.');
    rerender();
  };
  const row = (a: LearnedAlias, from: string, to: string) => h('li', { class: 'alias-row', 'data-testid': 'alias-row' },
    h('div', { class: 'alias-main' },
      h('div', { class: 'mono alias-from' }, from),
      h('div', { class: 'alias-to' }, h('span', { 'aria-hidden': 'true' }, '→ '), to),
      h('div', { class: 'muted small' }, `zapamiętano ${new Date(a.updated_at).toLocaleDateString('pl-PL')}${a.uses ? ` · użyto ${a.uses}×` : ''}`)),
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Usuń poprawkę: ${from}`, onclick: remove(a) }, '✕'));

  const learnToggle = h('input', { type: 'checkbox', checked: getPrefs().learn });
  learnToggle.addEventListener('change', () => {
    setPrefs({ learn: learnToggle.checked });
    invalidateMatcher();
  });

  fill(root,
    h('a', { href: '#/ustawienia', class: 'back' }, '← Ustawienia'),
    h('header', { class: 'page-head' }, h('h1', {}, 'Nauczone poprawki'),
      h('p', { class: 'lead' }, 'Gdy przypiszesz pozycję do innego produktu albo poprawisz nazwę odczytaną przez OCR, aplikacja zapamięta to na tym urządzeniu i zastosuje przy następnych paragonach.')),
    h('label', { class: 'check card' }, learnToggle, h('span', {}, 'Ucz się z moich poprawek',
      h('small', {}, 'Po wyłączeniu zapisane poprawki zostają, ale nie są używane ani uzupełniane.'))),
    h('section', { class: 'card' },
      h('h2', {}, `Przypisania produktów (${products.length})`),
      products.length
        ? h('ul', { class: 'alias-list', 'data-testid': 'alias-products' }, products.map((a) => row(a, a.example,
          a.product_id === NO_PRODUCT ? 'nieśledzony' : cat.byId.get(a.product_id!)?.name ?? `nieznany produkt (${a.product_id})`)))
        : h('p', { class: 'muted' }, 'Brak. Zmień produkt w pozycji podczas sprawdzania paragonu, a przypisanie pojawi się tutaj.')),
    h('section', { class: 'card' },
      h('h2', {}, `Poprawki nazw (${names.length})`),
      names.length
        ? h('ul', { class: 'alias-list', 'data-testid': 'alias-names' }, names.map((a) => row(a, a.example, a.corrected!)))
        : h('p', { class: 'muted' }, 'Brak. Popraw nazwę odczytaną przez OCR, a poprawka pojawi się tutaj.')),
    aliases.length ? confirmButton('Usuń wszystkie poprawki', 'Na pewno? Dotknij ponownie', async () => {
      await clearAliases();
      invalidateMatcher();
      toast('Usunięto wszystkie nauczone poprawki.');
      rerender();
    }) : null,
    h('p', { class: 'muted small' }, 'Usunięcie poprawki nie zmienia już zapisanych paragonów – dotyczy tylko kolejnych skanów. Poprawki są częścią kopii zapasowej (JSON).'),
  );
}
