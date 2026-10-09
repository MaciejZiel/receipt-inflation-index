/**
 * Persistent storage (navigator.storage.persist): asks the browser not to evict the app's data
 * under storage pressure. Chrome decides without a prompt (installed apps and engaged sites get it);
 * Firefox may ask the user.
 */
export type PersistState = 'persisted' | 'not-persisted' | 'unsupported';

export async function persistState(): Promise<PersistState> {
  if (!navigator.storage?.persisted) return 'unsupported';
  try {
    return (await navigator.storage.persisted()) ? 'persisted' : 'not-persisted';
  } catch {
    return 'unsupported';
  }
}

export async function requestPersistence(): Promise<PersistState> {
  const now = await persistState();
  if (now !== 'not-persisted' || !navigator.storage.persist) return now;
  try {
    return (await navigator.storage.persist()) ? 'persisted' : 'not-persisted';
  } catch {
    return 'not-persisted';
  }
}
