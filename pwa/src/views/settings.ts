/** Ustawienia: backup export/import, demo data, clear data, privacy, about/method. */
import { defaultCatalog } from '../core/catalog';
import { demoReceipts } from '../core/demo';
import { BackupError, MAX_BACKUP_BYTES, parseBackupText, splitDuplicates, validateBackup } from '../storage/backup';
import { getBackupState } from '../storage/backup-state';
import { addReceipts, clearAll, countReceipts, deleteSynthetic, importBackup, listAliases, listReceipts } from '../storage/db';
import { persistState, requestPersistence, type PersistState } from '../storage/persist';
import { invalidateMatcher } from '../storage/learning';
import { confirmButton, h, plural, toast, fill } from '../ui/dom';
import { getPrefs, setPrefs } from '../ui/prefs';
import { installButton } from './install';
import { backupBanner, canShareFiles, exportCsv, exportJson, shareJson } from './backup-actions';
import { methodText, sourceNote } from './inflation';


export async function renderSettings(root: HTMLElement): Promise<void> {
  const counts = await countReceipts();
  const aliasCount = (await listAliases()).length;
  const prefs = getPrefs();
  const rerender = () => void renderSettings(root);

  const synthToggle = h('input', { type: 'checkbox', checked: prefs.includeSynthetic });
  synthToggle.addEventListener('change', () => setPrefs({ includeSynthetic: synthToggle.checked }));

  const importInput = h('input', { type: 'file', accept: 'application/json,.json', class: 'visually-hidden', tabIndex: -1, 'aria-hidden': 'true', 'data-testid': 'import-file' });
  const importSlot = h('div', { 'aria-live': 'polite' });
  importInput.addEventListener('change', async () => {
    const f = importInput.files?.[0];
    importInput.value = '';
    if (!f) return;
    try {
      if (f.size > MAX_BACKUP_BYTES) throw new BackupError('Plik jest za duży jak na kopię zapasową tej aplikacji.');
      const data = parseBackupText(await f.text());
      fill(importSlot, importPreview(data, f.name, () => importSlot.replaceChildren(), rerender, await listReceipts(true)));
    } catch (e) {
      fill(importSlot, h('div', { class: 'alert alert-error', role: 'alert', 'data-testid': 'import-error' },
        h('b', {}, 'Nie można zaimportować pliku. '), (e as Error).message));
    }
  });
  const own = counts.total - counts.synthetic;
  const backup = getBackupState();
  const persist = h('span', { 'data-testid': 'persist-state' }, '…');
  const showPersist = (st: PersistState) => fill(persist, ...persistLabel(st, async () => showPersist(await requestPersistence())));
  void persistState().then(showPersist);

  const offline = h('span', { class: 'muted' }, 'sprawdzanie…');
  void offlineStatus().then((t) => (offline.textContent = t));
  const storage = h('span', { class: 'muted' }, '');
  void navigator.storage?.estimate?.().then((e) => {
    if (e.usage !== undefined) storage.textContent = `${(e.usage / 1e6).toFixed(1).replace('.', ',')} MB (aplikacja i dane)`;
  });

  fill(root, 
    h('header', { class: 'page-head' }, h('h1', {}, 'Ustawienia')),
    h('section', { class: 'card privacy', 'data-testid': 'privacy' },
      h('h2', {}, 'Prywatność'),
      h('p', {}, 'Wszystko dzieje się na tym urządzeniu: rozpoznawanie tekstu, obliczenia i zapis danych (IndexedDB w przeglądarce). Aplikacja nigdzie nie wysyła zdjęć ani paragonów i nie łączy się z siecią poza pobraniem samej siebie. Po pierwszym uruchomieniu działa bez internetu.'),
      h('p', { class: 'small' }, 'Tryb offline: ', offline, h('br'), 'Zajęte miejsce: ', storage)),
    backupBanner(own, rerender),
    h('section', { class: 'card', 'data-testid': 'your-data' },
      h('h2', {}, 'Twoje dane'),
      h('p', {}, `${counts.total} ${plural(counts.total, 'paragon', 'paragony', 'paragonów')}`,
        counts.synthetic ? `, w tym ${counts.synthetic} syntetycznych` : '', '. Dane są zapisane tylko na tym urządzeniu.'),
      h('ul', { class: 'facts' },
        h('li', {}, 'Ostatnia kopia zapasowa: ', h('b', {}, backup.lastBackupAt ? new Date(backup.lastBackupAt).toLocaleDateString('pl-PL') : 'jeszcze nie było')),
        h('li', {}, 'Ochrona przed automatycznym usunięciem: ', persist)),
      h('div', { class: 'row-actions' },
        canShareFiles() ? h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
          await shareJson();
          rerender();
        } }, 'Zapisz kopię…') : null,
        h('button', { class: `btn ${canShareFiles() ? '' : 'btn-primary'}`, type: 'button', 'data-testid': 'export', onclick: async () => {
          await exportJson();
          rerender();
        } }, 'Pobierz kopię (JSON)'),
        h('button', { class: 'btn', type: 'button', onclick: () => importInput.click() }, 'Importuj kopię…'), importInput,
        h('button', { class: 'btn', type: 'button', 'data-testid': 'export-csv', onclick: () => void exportCsv() }, 'Pozycje do arkusza (CSV)')),
      h('p', { class: 'muted small' }, 'Kopia JSON zawiera paragony i nauczone poprawki – można ją zaimportować na innym telefonie. Plik CSV (średnik, przecinek dziesiętny) otworzysz w Excelu lub LibreOffice.'),
      importSlot),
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
          toast(`Wczytano ${n} ${plural(n, 'syntetyczny paragon', 'syntetyczne paragony', 'syntetycznych paragonów')}.`);
          rerender();
        } }, 'Wczytaj dane demo'),
        counts.synthetic ? confirmButton('Usuń dane demo', 'Dotknij ponownie', async () => {
          const n = await deleteSynthetic();
          toast(`Usunięto ${n} ${plural(n, 'syntetyczny paragon', 'syntetyczne paragony', 'syntetycznych paragonów')}.`);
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
      h('div', { class: 'row-actions' },
        installButton(),
        h('a', { class: 'btn', href: '#/witaj' }, 'Pokaż wprowadzenie')),
      h('p', {}, 'Indeks inflacji z paragonów: zdjęcie paragonu → OCR (Tesseract, model języka polskiego, w przeglądarce) → reguły dla polskich paragonów fiskalnych → ręczna weryfikacja → przypisanie do katalogu 32 produktów (reguły + dopasowanie przybliżone) → cena za kg / l / szt. → indeks.'),
      methodText(),
      sourceNote(),
      h('p', { class: 'muted small' }, `Wersja ${__APP_VERSION__}. Oprogramowanie open source; licencje komponentów: 3rdparty_licenses.md w repozytorium. Tesseract OCR i model pol (tessdata_fast) – Apache-2.0.`)),
  );
}

function persistLabel(st: PersistState, request: () => void): (Node | string)[] {
  if (st === 'persisted') return [h('b', {}, 'włączona')];
  if (st === 'unsupported') return [h('b', {}, 'niedostępna w tej przeglądarce')];
  return [h('b', {}, 'wyłączona'), ' ', h('button', { class: 'link-btn', type: 'button', onclick: request }, 'Włącz'),
    h('small', { class: 'muted block' }, 'Przeglądarka może usunąć dane, gdy brakuje miejsca. Zainstalowanie aplikacji na ekranie głównym zwykle włącza ochronę.')];
}

/** Summary of a chosen backup file with append / replace actions. */
function importPreview(data: unknown, fileName: string, close: () => void, done: () => void, existing: Awaited<ReturnType<typeof listReceipts>>): HTMLElement {
  const v = validateBackup(data, defaultCatalog());
  const synthetic = v.receipts.filter((r) => r.is_synthetic).length;
  const { fresh, duplicates } = splitDuplicates(v.receipts, existing);
  const run = async (replace: boolean) => {
    const res = await importBackup(data, replace);
    invalidateMatcher();
    toast(`Zaimportowano ${res.added} ${plural(res.added, 'paragon', 'paragony', 'paragonów')}`
      + (res.duplicates ? `, pominięto ${res.duplicates} już zapisanych` : '') + (res.aliases ? `, poprawki: ${res.aliases}` : '') + '.');
    done();
  };
  return h('div', { class: 'import-preview', 'data-testid': 'import-preview' },
    h('h3', {}, 'Import kopii'),
    h('p', {}, h('span', { class: 'mono' }, fileName), v.exported_at ? ` – wykonana ${new Date(v.exported_at).toLocaleString('pl-PL')}` : ''),
    h('ul', { class: 'facts' },
      h('li', {}, `${v.receipts.length} ${plural(v.receipts.length, 'paragon', 'paragony', 'paragonów')}${synthetic ? ` (w tym ${synthetic} syntetycznych)` : ''}`),
      h('li', {}, `${v.aliases.length} ${plural(v.aliases.length, 'nauczona poprawka', 'nauczone poprawki', 'nauczonych poprawek')}`),
      duplicates ? h('li', {}, `${duplicates} ${plural(duplicates, 'paragon jest', 'paragony są', 'paragonów jest')} już na tym urządzeniu (zostaną pominięte przy dopisywaniu)`) : null),
    v.warnings.length ? h('details', { class: 'alert alert-warn' }, h('summary', {}, `Uwagi (${v.warnings.length})`),
      h('ul', {}, v.warnings.slice(0, 50).map((w) => h('li', {}, w)))) : null,
    h('div', { class: 'row-actions' },
      h('button', { class: 'btn btn-primary', type: 'button', 'data-testid': 'import-append', disabled: !fresh.length && !v.aliases.length,
        onclick: () => void run(false) }, fresh.length ? `Dopisz ${fresh.length} ${plural(fresh.length, 'paragon', 'paragony', 'paragonów')}` : v.aliases.length ? 'Dopisz tylko poprawki' : 'Nic nowego do dopisania'),
      confirmButton('Zastąp wszystkie dane', 'Na pewno zastąpić? Dotknij ponownie', () => run(true), 'btn btn-danger'),
      h('button', { class: 'btn', type: 'button', onclick: close }, 'Anuluj')));
}

async function offlineStatus(): Promise<string> {
  if (!('serviceWorker' in navigator)) return 'niedostępny w tej przeglądarce';
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return import.meta.env.DEV ? 'wyłączony w trybie deweloperskim' : 'jeszcze niegotowy (otwórz aplikację ponownie)';
  const keys = await caches.keys();
  return keys.some((k) => k.startsWith('rii:')) && navigator.serviceWorker.controller ? 'gotowy – aplikacja działa bez internetu' : 'instalowanie…';
}
