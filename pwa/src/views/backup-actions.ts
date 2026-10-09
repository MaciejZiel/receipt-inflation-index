/** Export actions (JSON backup, CSV of items, share sheet) and the backup reminder banner. */
import { defaultCatalog } from '../core/catalog';
import { backupDue, itemsCsv } from '../storage/backup';
import { getBackupState, setBackupState } from '../storage/backup-state';
import { exportBackup, listReceipts } from '../storage/db';
import { h, plural, toast } from '../ui/dom';

// local calendar date (sv-SE formats as YYYY-MM-DD)
const stamp = () => new Date().toLocaleDateString('sv-SE');

function saveFile(blob: Blob, name: string): void {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function backupFile(): Promise<{ file: File; own: number }> {
  const data = await exportBackup();
  const own = data.receipts.filter((r) => !r.is_synthetic).length;
  const file = new File([JSON.stringify(data, null, 1)], `paragony-kopia-${stamp()}.json`, { type: 'application/json' });
  return { file, own };
}

function markBackedUp(own: number): void {
  setBackupState({ lastBackupAt: new Date().toISOString(), countAtBackup: own, snoozedAtCount: null });
}

export async function exportJson(): Promise<void> {
  const { file, own } = await backupFile();
  saveFile(file, file.name);
  markBackedUp(own);
  toast('Zapisano kopię zapasową w pobranych plikach.');
}

export function canShareFiles(): boolean {
  try {
    return typeof navigator.canShare === 'function'
      && navigator.canShare({ files: [new File(['{}'], 'x.json', { type: 'application/json' })] });
  } catch {
    return false;
  }
}

/** Send the backup through the system share sheet (e.g. to Google Drive or e-mail). */
export async function shareJson(): Promise<void> {
  const { file, own } = await backupFile();
  try {
    await navigator.share({ files: [file], title: 'Kopia zapasowa paragonów' });
    markBackedUp(own);
  } catch (e) {
    if ((e as Error).name !== 'AbortError') toast(`Nie udało się udostępnić: ${(e as Error).message}`, 'error');
  }
}

export async function exportCsv(): Promise<void> {
  const receipts = await listReceipts(true);
  const csv = itemsCsv(receipts, defaultCatalog());
  saveFile(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `paragony-pozycje-${stamp()}.csv`);
  toast(`Zapisano ${receipts.reduce((s, r) => s + r.items.length, 0)} pozycji do pliku CSV.`);
}

/** "Back up your data" banner, if a reminder is due for `own` (non-synthetic) receipts. */
export function backupBanner(own: number, onChange: () => void): HTMLElement | null {
  const n = backupDue(own, getBackupState());
  if (!n) return null;
  return h('section', { class: 'alert alert-backup', 'data-testid': 'backup-reminder', role: 'region', 'aria-label': 'Przypomnienie o kopii zapasowej' },
    h('p', {}, h('b', {}, `${n} ${plural(n, 'paragon', 'paragony', 'paragonów')} bez kopii zapasowej. `),
      'Dane są zapisane tylko na tym urządzeniu – wyczyszczenie danych przeglądarki lub utrata telefonu je usunie.'),
    h('div', { class: 'row-actions' },
      h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
        await (canShareFiles() ? shareJson() : exportJson());
        onChange();
      } }, canShareFiles() ? 'Zapisz kopię…' : 'Pobierz kopię'),
      h('button', { class: 'btn', type: 'button', onclick: () => {
        setBackupState({ snoozedAtCount: own });
        onChange();
      } }, 'Przypomnij później')));
}
