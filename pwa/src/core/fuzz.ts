/**
 * Fuzzy string scores with the semantics of rapidfuzz's `fuzz` module (MIT, Max Bachmann), which the
 * Python reference uses (`process.extractOne(..., scorer=fuzz.WRatio, score_cutoff=80)`).
 * Reimplemented here from the documented algorithms so that the TypeScript port picks the same
 * catalog product; tests/parity.test.ts compares the scores with values computed by rapidfuzz.
 *
 * Strings passed here are short (cleaned product names), so a plain O(n·m) LCS is fast enough.
 * Score cut-offs are not needed for correctness: they only prune work in rapidfuzz.
 */

/** Length of the longest common subsequence (Indel distance = len1 + len2 - 2·LCS). */
function lcs(a: string, b: string): number {
  if (!a.length || !b.length) return 0;
  let prev = new Uint16Array(b.length + 1);
  let cur = new Uint16Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      cur[j] = ca === b.charCodeAt(j - 1) ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

function indelDistance(a: string, b: string): number {
  return a.length + b.length - 2 * lcs(a, b);
}

/** Indel normalized similarity in [0, 1]. */
function indelNormSim(a: string, b: string): number {
  const lensum = a.length + b.length;
  if (!lensum) return 1;
  return 1.0 - indelDistance(a, b) / lensum;
}

function normDistance(dist: number, lensum: number): number {
  return lensum ? 100 - (100 * dist) / lensum : 100;
}

const split = (s: string) => s.split(/\s+/).filter(Boolean);
const sortedJoin = (tokens: Iterable<string>) => [...tokens].sort().join(' ');

export function ratio(s1: string, s2: string): number {
  return indelNormSim(s1, s2) * 100;
}

function partialRatioImpl(s1: string, s2: string): number {
  // s1 is the shorter string
  const len1 = s1.length;
  const len2 = s2.length;
  const chars = new Set(s1);
  let best = 0;
  for (let i = 1; i < len1; i++) {
    if (!chars.has(s2[i - 1])) continue;
    const r = indelNormSim(s1, s2.slice(0, i));
    if (r > best) {
      best = r;
      if (best === 1) return 100;
    }
  }
  for (let i = 0; i < len2 - len1; i++) {
    if (!chars.has(s2[i + len1 - 1])) continue;
    const r = indelNormSim(s1, s2.slice(i, i + len1));
    if (r > best) {
      best = r;
      if (best === 1) return 100;
    }
  }
  for (let i = Math.max(0, len2 - len1); i < len2; i++) {
    if (!chars.has(s2[i])) continue;
    const r = indelNormSim(s1, s2.slice(i));
    if (r > best) {
      best = r;
      if (best === 1) return 100;
    }
  }
  return best * 100;
}

export function partialRatio(s1: string, s2: string): number {
  if (!s1 && !s2) return 100;
  const [shorter, longer] = s1.length <= s2.length ? [s1, s2] : [s2, s1];
  let res = partialRatioImpl(shorter, longer);
  if (res !== 100 && s1.length === s2.length) {
    res = Math.max(res, partialRatioImpl(longer, shorter));
  }
  return res;
}

export function tokenSortRatio(s1: string, s2: string): number {
  return ratio(sortedJoin(split(s1)), sortedJoin(split(s2)));
}

export function tokenSetRatio(s1: string, s2: string): number {
  const a = new Set(split(s1));
  const b = new Set(split(s2));
  if (!a.size || !b.size) return 0;
  const intersect = [...a].filter((t) => b.has(t));
  const diffAB = [...a].filter((t) => !b.has(t));
  const diffBA = [...b].filter((t) => !a.has(t));
  if (intersect.length && (!diffAB.length || !diffBA.length)) return 100;
  const ab = sortedJoin(diffAB);
  const ba = sortedJoin(diffBA);
  const sectLen = intersect.join(' ').length;
  const sectAbLen = sectLen + (sectLen !== 0 ? 1 : 0) + ab.length;
  const sectBaLen = sectLen + (sectLen !== 0 ? 1 : 0) + ba.length;
  const result = normDistance(indelDistance(ab, ba), sectAbLen + sectBaLen);
  if (!sectLen) return result;
  const sectAbDist = (sectLen !== 0 ? 1 : 0) + ab.length;
  const sectBaDist = (sectLen !== 0 ? 1 : 0) + ba.length;
  return Math.max(result, normDistance(sectAbDist, sectLen + sectAbLen), normDistance(sectBaDist, sectLen + sectBaLen));
}

export function tokenRatio(s1: string, s2: string): number {
  return Math.max(tokenSetRatio(s1, s2), tokenSortRatio(s1, s2));
}

export function partialTokenRatio(s1: string, s2: string): number {
  const ta = split(s1);
  const tb = split(s2);
  const a = new Set(ta);
  const b = new Set(tb);
  if ([...a].some((t) => b.has(t))) return 100;
  const diffAB = [...a].filter((t) => !b.has(t));
  const diffBA = [...b].filter((t) => !a.has(t));
  const result = partialRatio(sortedJoin(ta), sortedJoin(tb));
  if (ta.length === diffAB.length && tb.length === diffBA.length) return result;
  return Math.max(result, partialRatio(sortedJoin(diffAB), sortedJoin(diffBA)));
}

/** rapidfuzz `fuzz.WRatio` (weighted combination of the scores above). */
export function WRatio(s1: string, s2: string): number {
  const UNBASE_SCALE = 0.95;
  if (!s1 || !s2) return 0;
  const len1 = s1.length;
  const len2 = s2.length;
  const lenRatio = len1 > len2 ? len1 / len2 : len2 / len1;
  let end = ratio(s1, s2);
  if (lenRatio < 1.5) return Math.max(end, tokenRatio(s1, s2) * UNBASE_SCALE);
  const PARTIAL_SCALE = lenRatio <= 8.0 ? 0.9 : 0.6;
  end = Math.max(end, partialRatio(s1, s2) * PARTIAL_SCALE);
  return Math.max(end, partialTokenRatio(s1, s2) * UNBASE_SCALE * PARTIAL_SCALE);
}

/** rapidfuzz `process.extractOne`: first choice with the highest score >= cutoff. */
export function extractOne(query: string, choices: string[], cutoff: number,
  scorer: (a: string, b: string) => number = WRatio): { choice: string; score: number; index: number } | null {
  let best: { choice: string; score: number; index: number } | null = null;
  for (let i = 0; i < choices.length; i++) {
    const score = scorer(query, choices[i]);
    if (score >= cutoff && (best === null || score > best.score)) best = { choice: choices[i], score, index: i };
    if (score === 100) break;
  }
  return best;
}

/** Normalized Levenshtein similarity (rapidfuzz `Levenshtein.normalized_similarity`), used in evaluation. */
export function levenshteinNormSim(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (!maxLen) return 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[b.length] / maxLen;
}
