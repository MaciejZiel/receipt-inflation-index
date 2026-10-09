/**
 * Python-compatible `round(x, ndigits)`.
 *
 * Python rounds the exact binary value of a float to the nearest decimal with ties-to-even, then
 * parses the decimal back. `Math.round(x * 100) / 100` differs on values such as 1.125 or 2.675, so
 * the port uses the exact decimal expansion from `toFixed(100)` (exact for |x| >= 2^-46) instead.
 */
export function pyRound(x: number, ndigits = 0): number {
  if (!Number.isFinite(x) || x === 0) return x;
  const neg = x < 0;
  const exact = Math.abs(x).toFixed(100);
  const [intPart, frac] = exact.split('.');
  const kept = frac.slice(0, ndigits);
  const next = frac.charCodeAt(ndigits) - 48;
  const rest = frac.slice(ndigits + 1);
  let n = BigInt(intPart + kept);
  if (next > 5 || (next === 5 && /[1-9]/.test(rest))) {
    n += 1n;
  } else if (next === 5) {
    if (n % 2n === 1n) n += 1n; // exact tie: round half to even
  }
  let digits = n.toString();
  if (ndigits > 0) {
    digits = digits.padStart(ndigits + 1, '0');
    digits = `${digits.slice(0, -ndigits)}.${digits.slice(-ndigits)}`;
  }
  const v = Number(digits);
  return neg ? -v : v;
}

/**
 * Python 3.12+ built-in `sum()` over floats, which uses Neumaier compensated summation
 * (CPython gh-100425), so results match the reference implementation bit for bit.
 */
export function pySum(xs: Iterable<number>): number {
  let f = 0;
  let c = 0;
  for (const x of xs) {
    const t = f + x;
    if (Math.abs(f) >= Math.abs(x)) c += (f - t) + x;
    else c += (x - t) + f;
    f = t;
  }
  if (c && Number.isFinite(c)) f += c;
  return f;
}
