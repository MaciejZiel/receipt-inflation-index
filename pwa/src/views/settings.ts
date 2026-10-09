/** Ustawienia: backup export/import, demo data, clear data, privacy, about/method. */
import { defaultCatalog } from '../core/catalog';
import { demoReceipts } from '../core/demo';
import { addReceipts, clearAll, countReceipts, listAliases, deleteSynthetic, exportBackup, importBackup } from '../storage/db';
import { invalidateMatcher } from '../storage/learning';
import { confirmButton, h, plural, toast, fill } from '../ui/dom';
import { getPrefs, setPrefs } from '../ui/prefs';
import { methodText, sourceNote } from './inflation';


export async function renderSettings(root: HTMLElement): Promise<void> {
  const counts = await countReceipts();
  const aliasCount = (await listAliases()).length;
  const prefs = getPrefs();
  const rerender = () => void renderSettings(root);

  const synthToggle = h('input', { type: 'checkbox', checked: prefs.includeSynthetic });
  synthToggle.addEventListener('change', () => setPrefs({ includeSynthetic: synthToggle.checked }));

  const importInput = h('input', { type: 'file', accept: 'application/json,.json', class: 'visually-hidden', id: 'import-file' });
  const replaceCb = h('input', { type: 'checkbox' });
  importInput.addEventListener('change', async () => {
    const f = importInput.files?.[0];
    importInput.value = '';
    if (!f) return;
    try {
      const n = await importBackup(JSON.parse(await f.text()), replaceCb.checked);
      invalidateMatcher();
      toast(`Zaimportowano ${n} paragonów.`);
      rerender();
    } catch (e) {
      toast(`Import nieudany: ${(e as Error).message}`, 'error');
    }
  });

  const offline = h('span', { class: 'muted' }, 'sprawdzanie…');
  void offlineStatus().then((t) => (offline.textContent = t));
  const storage = h('span', { class: 'muted' }, '');
  void navigator.storage?.estimate?.().then((e) => {
    if (e.usage !== undefined) storage.textContent = `${(e.usage / 1e6).toFixed(1)} MB zajęte (aplikacja + dane)`;
  });

  fill(root, 
    h('header', { class: 'page-head' }, h('h1', {}, 'Ustawienia')),
    h('section', { class: 'card privacy', 'data-testid': 'privacy' },
      h('h2', {}, 'Prywatność'),
      h('p', {}, 'Wszystko dzieje się na tym urządzeniu: rozpoznawanie tekstu, obliczenia i zapis danych (IndexedDB w przeglądarce). Aplikacja nie wysyła zdjęć ani paragonów nigdzie i nie wykonuje żadnych połączeń sieciowych poza pobraniem samej aplikacji. Po pierwszym uruchomieniu działa bez internetu.'),
      h('p', { class: 'small' }, 'Tryb offline: ', offline, h('br'), 'Pamięć: ', storage)),
    h('section', { class: 'card' },
      h('h2', {}, 'Twoje dane'),
      h('p', {}, `${counts.total} paragonów, w tym ${counts.synthetic} syntetycznych.`),
      h('div', { class: 'row-actions' },
        h('button', { class: 'btn', type: 'button', 'data-testid': 'export', onclick: async () => {
          const data = await exportBackup();
          const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
          const a = h('a', { href: URL.createObjectURL(blob), download: `paragony-kopia-${new Date().toISOString().slice(0, 10)}.json` });
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        } }, 'Eksportuj kopię (JSON)'),
        h('label', { class: 'btn', for: 'import-file' }, 'Importuj kopię…'), importInput),
      h('label', { class: 'check' }, replaceCb, h('span', {}, 'Import zastępuje obecne dane', h('small', {}, 'Bez zaznaczenia paragony z kopii są dopisywane.')))),
    h('section', { class: 'card' },
      h('h2', {}, 'Nauka z poprawek'),
      h('p', {}, aliasCount
        ? `Aplikacja pamięta ${aliasCount} ${plural(aliasCount, 'poprawkę', 'poprawki', 'poprawek')} (przypisania produktów i nazwy) i stosuje je przy kolejnych paragonach.`
        : 'Gdy poprawisz produkt lub nazwę pozycji, aplikacja zapamięta to i zastosuje następnym razem.'),
      h('div', { class: 'row-actions' }, h('a', { class: 'btn', href: '#/ustawienia/poprawki', 'data-testid': 'open-aliases' }, 'Przejrzyj nauczone poprawki'))),
    h('section', { class: 'card' },
      h('h2', {}, 'Dane demonstracyjne'),
      h('p', {}, '122 SYNTETYCZNE paragony z 12 miesięcy, wygenerowane przez generator projektu. Ceny i trendy są zmyślone – służą tylko do pokazania, jak działa aplikacja. Są wyraźnie oznaczone i można je usunąć jednym przyciskiem.'),
      h('label', { class: 'check' }, synthToggle, h('span', {}, 'Uwzględniaj dane syntetyczne w listach i indeksie')),
      h('div', { class: 'row-actions' },
        h('button', { class: 'btn btn-primary', type: 'button', 'data-testid': 'load-demo', onclick: async () => {
          await deleteSynthetic();
          const n = await addReceipts(demoReceipts(defaultCatalog()));
          toast(`Wczytano ${n} syntetycznych paragonów.`);
          rerender();
        } }, 'Wczytaj dane demo'),
        counts.synthetic ? confirmButton('Usuń dane demo', 'Dotknij ponownie', async () => {
          const n = await deleteSynthetic();
          toast(`Usunięto ${n} syntetycznych paragonów.`);
          rerender();
        }, 'btn') : null)),
    h('section', { class: 'card' },
      h('h2', {}, 'Usuń wszystko'),
      h('p', {}, 'Trwale usuwa wszystkie paragony i nauczone poprawki z tego urządzenia. Najpierw wyeksportuj kopię, jeśli chcesz je zachować.'),
      confirmButton('Usuń wszystkie dane', 'Na pewno? Dotknij ponownie', async () => {
        await clearAll();
        invalidateMatcher();
        toast('Usunięto wszystkie dane.');
        rerender();
      })),
    h('section', { class: 'card' },
      h('h2', {}, 'O aplikacji i metodzie'),
      h('p', {}, 'Indeks inflacji z paragonów: zdjęcie paragonu → OCR (Tesseract, model języka polskiego, w przeglądarce) → reguły dla polskich paragonów fiskalnych → ręczna weryfikacja → przypisanie do katalogu 32 produktów (reguły + dopasowanie przybliżone) → cena za kg / l / szt. → indeks.'),
      methodText(),
      sourceNote(),
      h('p', { class: 'muted small' }, `Wersja ${__APP_VERSION__}. Oprogramowanie open source; licencje komponentów: 3rdparty_licenses.md w repozytorium. Tesseract OCR i model pol (tessdata_fast) – Apache-2.0.`)),
  );
}

async function offlineStatus(): Promise<string> {
  if (!('serviceWorker' in navigator)) return 'niedostępny w tej przeglądarce';
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return import.meta.env.DEV ? 'wyłączony w trybie deweloperskim' : 'jeszcze nie zainstalowany';
  const keys = await caches.keys();
  return keys.some((k) => k.startsWith('rii-')) && navigator.serviceWorker.controller ? 'gotowy – aplikacja działa bez internetu' : 'instalowanie…';
}
