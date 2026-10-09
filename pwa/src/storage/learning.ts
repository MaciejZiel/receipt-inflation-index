/** The learned-corrections matcher used by the review screen (cached, reloaded after changes). */
import { defaultCatalog } from '../core/catalog';
import { LearnedMatcher } from '../core/learned';
import { getPrefs } from '../ui/prefs';
import { listAliases } from './db';

let cached: LearnedMatcher | null = null;
let loading: Promise<LearnedMatcher> | null = null;

/** Load the aliases from IndexedDB (once; again after `invalidateMatcher`). */
export function loadMatcher(): Promise<LearnedMatcher> {
  if (cached) return Promise.resolve(cached);
  loading ??= (async () => {
    const aliases = getPrefs().learn ? await listAliases().catch(() => []) : [];
    cached = new LearnedMatcher(defaultCatalog(), aliases);
    loading = null;
    return cached;
  })();
  return loading;
}

/** The loaded matcher, or the plain catalog if the aliases are not loaded yet. */
export function currentMatcher(): LearnedMatcher {
  return cached ?? new LearnedMatcher(defaultCatalog());
}

export function invalidateMatcher(): void {
  cached = null;
}
