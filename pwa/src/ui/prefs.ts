/** Small per-device UI preferences (localStorage, guarded). */
const KEY = 'rii-prefs';

export interface Prefs {
  includeSynthetic: boolean;
  deskew: boolean;
  threshold: boolean;
  /** find the receipt in the photo, correct perspective, let the user adjust corners */
  autoCrop: boolean;
  /** remember product remaps and name fixes and use them next time */
  learn: boolean;
  /** the first-run introduction was completed or skipped */
  onboarded: boolean;
}

const DEFAULTS: Prefs = { includeSynthetic: true, deskew: true, threshold: false, autoCrop: true, learn: true, onboarded: false };

export function getPrefs(): Prefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export function setPrefs(p: Partial<Prefs>): Prefs {
  const next = { ...getPrefs(), ...p };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode: keep defaults */
  }
  return next;
}
