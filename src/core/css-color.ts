/**
 * CSS colour detection for property values that may hold a colour rather than
 * a path or a name. One detector, shared by every feature that lets a property
 * stand in for a colour.
 */

/** Parse as colours but mean nothing as one — a card painted `inherit` is a bug, not a feature. */
const CSS_WIDE_KEYWORDS = new Set([
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
  'currentcolor',
]);

/** Past this a value is prose, not a colour. Generous rather than tight: `color-mix()` nests. */
const MAX_COLOR_LENGTH = 200;

// Property values repeat across every card in a view and CSS.supports() reparses
// on every call, so the same handful of strings would be parsed hundreds of times.
const supportedColors = new Map<string, boolean>();

/** Memo size at which it starts over. Every image and Icon property value passes through here too, and those are mostly unique per note, so an uncapped memo would keep every one drawn this session; a full clear is enough, since only repeated values pay off. */
export const MAX_COLOR_MEMO_ENTRIES = 1000;

/**
 * True when the value is a string the browser accepts as a colour.
 *
 * `var()` is accepted unvalidated — CSS.supports() returns true for anything containing one, `var(--nope)` included. Such a value is invalid at computed-value time: the card background, border and shadow Property arms declare a fallback colour for it, and text takes a readable one by inheritance.
 */
export function isCssColor(value: unknown): value is string {
  if (typeof value !== 'string') return false;

  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_COLOR_LENGTH) return false;
  if (CSS_WIDE_KEYWORDS.has(trimmed.toLowerCase())) return false;

  // jsdom has no CSS object at all, so the guard is what keeps tests running
  if (typeof CSS === 'undefined' || !CSS.supports) return false;

  const cached = supportedColors.get(trimmed);
  if (cached !== undefined) return cached;

  const supported = CSS.supports('color', trimmed);
  if (supportedColors.size >= MAX_COLOR_MEMO_ENTRIES) supportedColors.clear();
  supportedColors.set(trimmed, supported);
  return supported;
}
