/**
 * CSS time value parsing.
 */

/** A single CSS time value — `300ms` or `0.3s` — in milliseconds, or null for anything else: an empty or unset property, a unitless number, a keyword, a `calc()`. A theme may declare its durations in either unit, so reading only the leading digits would take `0.3s` for 0. */
export function parseCssTimeMs(value: string): number | null {
  const match = /^\s*([\d.]+)(ms|s)\s*$/i.exec(value);
  if (!match) return null;
  const amount = parseFloat(match[1]);
  if (!Number.isFinite(amount)) return null;
  return match[2].toLowerCase() === 's' ? amount * 1000 : amount;
}
