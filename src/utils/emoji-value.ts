/**
 * Emoji detection for property values that may hold an emoji rather than a
 * path, a colour or an icon name. One detector, shared by the Icon property and
 * the image property.
 *
 * `\p{RGI_Emoji}` is the test rather than `\p{Extended_Pictographic}`: digits
 * carry `Emoji_Component`, so the looser class accepts `123`.
 */

/**
 * Variation Selector-16 — forces emoji presentation on a glyph that defaults to
 * text presentation. Also what stops a CSS `color` reaching the glyph, which is
 * why an emoji never takes an icon colour.
 */
const VARIATION_SELECTOR_16 = '\uFE0F';

interface EmojiPatterns {
  /** Whole value is emoji and whitespace — whitespace alone still passes, hence `presence`. */
  wholeValue: RegExp;
  /** At least one emoji, so `   ` cannot qualify. */
  presence: RegExp;
  /** The same test, global, for counting glyphs. */
  tally: RegExp;
  /** Pictographic glyphs that default to text presentation and carry no VS16 yet. */
  needsVariationSelector: RegExp;
  /** A VS16 that follows a glyph already in emoji presentation. */
  strayVariationSelector: RegExp;
}

/**
 * Built once, inside a try/catch.
 *
 * `\p{RGI_Emoji}` is a property of strings and the `[A--B]` subtraction is set
 * notation, so both need the `v` flag. On an engine without `unicodeSets` every
 * pattern throws at construction and the detector answers null for everything —
 * emoji simply do not resolve.
 *
 * Constructed with `new RegExp(source, 'v')` rather than a `/…/v` literal: the
 * literal is a TypeScript error below ES2024 and this project targets ES6.
 */
const patterns: EmojiPatterns | null = (() => {
  try {
    return {
      wholeValue: new RegExp('^(?:\\p{RGI_Emoji}|\\s)+$', 'v'),
      presence: new RegExp('\\p{RGI_Emoji}', 'v'),
      tally: new RegExp('\\p{RGI_Emoji}', 'gv'),
      // ZWJ is deliberately absent from the lookahead: `2764 200D 1F525`
      // normalises to `2764 FE0F 200D 1F525`, which is the RGI form of
      // heart-on-fire.
      needsVariationSelector: new RegExp(
        `([\\p{Extended_Pictographic}--\\p{Emoji_Presentation}])(?!${VARIATION_SELECTOR_16})`,
        'gv'
      ),
      strayVariationSelector: new RegExp(
        `(\\p{Emoji_Presentation})${VARIATION_SELECTOR_16}`,
        'gv'
      ),
    };
  } catch {
    return null;
  }
})();

/** Emoji and whitespace only, and at least one emoji among it. */
function isEmojiRun(value: string, active: EmojiPatterns): boolean {
  return active.wholeValue.test(value) && active.presence.test(value);
}

/**
 * Force emoji presentation on the glyphs that lack it, and drop it from the
 * glyphs that never needed it.
 *
 * The target class is the subtraction, not `\p{Extended_Pictographic}`:
 * appending to every pictographic produces `1F389 FE0F` and
 * `1F468 FE0F 200D …`, neither of which is an RGI string, so a value that both
 * needs normalising and contains an emoji-presentation glyph — `❤ 🎉`, `❤ 👨‍👩‍👧‍👦`
 * — would be rejected outright.
 *
 * The stray-selector pass exists because `1F44D FE0F` fails RGI raw and no
 * amount of appending repairs it; some editors and pickers emit exactly that.
 */
function normalizeEmojiPresentation(
  value: string,
  active: EmojiPatterns
): string {
  return value
    .replace(active.strayVariationSelector, '$1')
    .replace(active.needsVariationSelector, `$1${VARIATION_SELECTOR_16}`);
}

/**
 * The emoji string `value` holds, or null.
 *
 * Returns the form that matched, so a bare `❤` is stored — and rendered — as
 * the emoji-presentation `❤️`. Space-separated runs are accepted, so `🎉 🔥`
 * works as well as `🎉🔥`; anything mixing text with emoji does not.
 */
export function resolveEmojiValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  const active = patterns;
  if (!active) return null;

  if (isEmojiRun(trimmed, active)) return trimmed;

  const normalized = normalizeEmojiPresentation(trimmed, active);
  if (normalized !== trimmed && isEmojiRun(normalized, active)) {
    return normalized;
  }

  return null;
}

/**
 * How much horizontal room `value` needs, in multiples of the font size.
 *
 * An emoji advances almost exactly 1em — measured in a card cover, a glyph at
 * 151.43px occupies 151px — and that holds for ZWJ families, skin-tone
 * modifiers, flags and keycaps alike, each being one advance rather than one
 * per component codepoint. Counted with the same `\p{RGI_Emoji}` test that
 * accepted the value, so the count and the acceptance can never disagree.
 * `Intl.Segmenter` is deliberately not used: it splits a ZWJ family differently
 * and counts the space in a run as a grapheme of its own.
 *
 * Whitespace is the reason this returns an advance rather than a count. A space
 * measures about a fifth of an em, so `🎉 🔥` needs 2.2em, not 2 — sizing it as
 * two left the run all but touching the edges of its box. 0.25 per whitespace
 * run rounds that up, keeping the estimate an upper bound.
 *
 * Returns 0 when the value holds no emoji, and on an engine without the `v`
 * flag, where nothing resolves as emoji anyway.
 */
export function emojiAdvanceUnits(value: string): number {
  return layoutEmojiRun(value).reduce((sum, glyph) => sum + glyph.advance, 0);
}

/** Each glyph of an emoji run with its advance in glyph widths: 1, or 1.25 when whitespace separates it from the next glyph. */
export function layoutEmojiRun(
  value: string
): { text: string; advance: number }[] {
  const active = patterns;
  if (!active) return [];
  active.tally.lastIndex = 0;
  const matches = [...value.matchAll(active.tally)];
  return matches.map((match, i) => {
    const next = matches[i + 1];
    const end = match.index + match[0].length;
    // Only the text up to the NEXT glyph counts, so whitespace before the first glyph or after the last adds nothing.
    const separated = !!next && /\s/.test(value.slice(end, next.index));
    return { text: match[0], advance: separated ? 1.25 : 1 };
  });
}
