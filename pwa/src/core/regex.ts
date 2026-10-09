/**
 * Unicode-aware replacements for Python `re` shorthands.
 *
 * In Python 3, `\w`, `\W` and `\b` are Unicode-aware for str patterns (Polish letters are word
 * characters). In JavaScript they are ASCII-only even with the `u` flag, so the port spells them out.
 */
export const W = '[\\p{L}\\p{N}_]';
export const NW = '[^\\p{L}\\p{N}_]';
/** Python `\b` */
export const B = `(?:(?<=${W})(?!${W})|(?<!${W})(?=${W}))`;
