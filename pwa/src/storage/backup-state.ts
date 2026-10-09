/** When the user last exported a backup (localStorage, guarded), for the backup reminder. */
import { EMPTY_BACKUP_STATE, type BackupState } from './backup';

const KEY = 'rii-backup';

export function getBackupState(): BackupState {
  try {
    return { ...EMPTY_BACKUP_STATE, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { ...EMPTY_BACKUP_STATE };
  }
}

export function setBackupState(p: Partial<BackupState>): BackupState {
  const next = { ...getBackupState(), ...p };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
  return next;
}
