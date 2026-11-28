/**
 * Emoji and symbol detection for property values that open with an emoji or a
 * Unicode symbol rather than naming a path, a color or an icon. The glyph test
 * of the resolver the Icon property and the image property share
 * (`resolveVisualValue()` in core/visual-value.ts), which shows any other text
 * as it is.
 *
 * `\p{RGI_Emoji}` is the test rather than `\p{Extended_Pictographic}`: digits
 * carry `Emoji_Component`, so the looser class accepts `123`.
 */

/**
 * Variation Selector-16 — forces emoji presentation on a glyph that defaults to
 * text presentation. Also what stops a CSS `color` reaching the glyph, which is
 * why an emoji never takes an icon color. Added only where a glyph is glued to
 * a ZWJ; a lone `❤` keeps the text presentation it was typed in.
 */
const VARIATION_SELECTOR_16 = '\uFE0F';

interface EmojiPatterns {
  /** Exactly one emoji, nothing else. */
  singleEmoji: RegExp;
  /** An emoji at the very start. */
  leadingEmoji: RegExp;
  /** A Unicode symbol (`\p{S}`: ★, →, ♪, €) at the very start, with the marks and text presentation selector that belong to it. */
  leadingSymbol: RegExp;
  /** Pictographic glyphs that default to text presentation, glued to a ZWJ, and carry no presentation selector or skin-tone modifier yet. */
  gluedNeedsVariationSelector: RegExp;
  /** A VS16 that follows a glyph already in emoji presentation. */
  strayVariationSelector: RegExp;
}

/**
 * Built once, inside a try/catch.
 *
 * `\p{RGI_Emoji}` is a property of strings and the `[A--B]` subtraction is set
 * notation, so both need the `v` flag. On an engine without `unicodeSets` every
 * pattern throws at construction and the detector answers null for everything —
 * emoji and symbols simply do not resolve.
 *
 * Constructed with `new RegExp(source, 'v')` rather than a `/…/v` literal: the
 * literal is a TypeScript error below ES2024 and this project targets ES6.
 */
const patterns: EmojiPatterns | null = (() => {
  try {
    return {
      singleEmoji: new RegExp('^\\p{RGI_Emoji}$', 'v'),
      leadingEmoji: new RegExp('^\\p{RGI_Emoji}', 'v'),
      leadingSymbol: new RegExp('^\\p{S}[\\p{M}\\uFE0E]*', 'v'),
      // Only a glyph glued to a ZWJ, after or before it: a marker-less ZWJ sequence still combines into its emoji (`2764 200D 1F525` normalizes to `2764 FE0F 200D 1F525`, heart-on-fire), so Left draws what the rest of Obsidian shows — Apple Color Emoji draws marker-less `❤‍🔥` one glyph wide, as `❤️‍🔥`, where `❤️🔥` is two (measured). A glyph anywhere else stays as typed. After a ZWJ the lookahead skips one that already carries a selector, FE0E asking for text on purpose, or a skin-tone modifier, which is already the RGI form (`261D 1F3FB`); before a ZWJ the lookahead itself rules all three out.
      gluedNeedsVariationSelector: new RegExp(
        `(?<=\\u200D)([\\p{Extended_Pictographic}--\\p{Emoji_Presentation}])(?![\\uFE0E${VARIATION_SELECTOR_16}\\p{Emoji_Modifier}])|([\\p{Extended_Pictographic}--\\p{Emoji_Presentation}])(?=\\u200D)`,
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

/**
 * Force emoji presentation on the glyphs glued to a ZWJ that have an emoji
 * form, and drop it from the glyphs that never needed it. Every other glyph
 * keeps the presentation it was typed in: a lone `❤` stays text, `❤️` emoji.
 *
 * The target class is the subtraction, not `\p{Extended_Pictographic}`:
 * appending to every pictographic produces `1F389 FE0F` and
 * `1F468 FE0F 200D …`, neither of which is an RGI string. A glyph is upgraded
 * only when the upgrade names an emoji: `★` is pictographic but `★️` is no RGI
 * string, so it stays text rather than carrying a selector no font honours.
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
    .replace(active.gluedNeedsVariationSelector, (glyph: string) => {
      const upgraded = `${glyph}${VARIATION_SELECTOR_16}`;
      return active.singleEmoji.test(upgraded) ? upgraded : glyph;
    });
}

/** The first glyph of a text value: what the Icon property draws in the Left gutter, and at Top and Title for a value that is that one glyph. `emoji` for a leading emoji (`❤️`, `🎉`); `symbol` for anything drawn as text — a Unicode symbol (`★`, a lone `❤`) or, for text with no leading emoji or symbol, its first grapheme (`F`). */
export interface LeadingGlyph {
  kind: 'emoji' | 'symbol';
  text: string;
}

/** A value that opens with an emoji or a symbol: the whole value, which the image property draws and the Icon property draws at Top and Title, and its first glyph, which the Icon property draws at Left. */
export interface GlyphText {
  /** The whole value, trimmed, with each glyph glued to a ZWJ in emoji presentation and stray selectors dropped; every other glyph as typed. */
  text: string;
  lead: LeadingGlyph;
}

/**
 * What a value that opens with an emoji or a Unicode symbol draws, or null.
 *
 * The emoji test comes first, after normalization: `❤️` reads as an emoji, a lone `❤` as a symbol, and only glyphs glued to a ZWJ are upgraded, so marker-less `❤‍🔥` reads as `❤️‍🔥`. Otherwise a Unicode symbol (`\p{S}`), such as `★`, `→` or `♪`. Anything else at the start — a letter, digit or punctuation — gives null, so a Lucide name, a color or a path never reads as one, and `Favorite ★` is not glyph text (the resolver shows it as plain text). Whatever follows the first glyph is kept: `★★★`, `🎉 🔥` and `★ Favorite` are each the whole text, led by `★`, `🎉` and `★`.
 */
export function resolveGlyphText(value: unknown): GlyphText | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const active = patterns;
  if (!trimmed || !active) return null;

  const text = normalizeEmojiPresentation(trimmed, active);
  const emoji = text.match(active.leadingEmoji);
  if (emoji) return { text, lead: { kind: 'emoji', text: emoji[0] } };

  const symbol = text.match(active.leadingSymbol);
  return symbol ? { text, lead: { kind: 'symbol', text: symbol[0] } } : null;
}
