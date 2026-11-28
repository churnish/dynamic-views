/**
 * The one resolver behind the Icon property and the image property: what a
 * property value draws. A Bases function decides the kind outright — `icon()`
 * only an icon, `image()` only an image, `html()` only formatted text — and
 * plain text goes through the chain (color, icon, image, emoji or symbol),
 * then shows as text unless it is a link or URL. Each caller picks how to draw
 * what it returns — the image property draws a text value whole, the Icon
 * property the whole text at Top and Title and only its first glyph at Left.
 */

import { isCssColor } from './css-color';
import { analyzeHtmlValue } from './html-value';
import { toInlineImageReference } from './image';
import type { PropertyValueItem } from './property-extraction';
import { resolveGlyphText, type LeadingGlyph } from '../utils/emoji-value';
import { resolveLucideIconName } from '../utils/icon-name';
import { findLinksInText, hasUriScheme } from '../utils/link-parser';

/** What a property value draws. */
export type VisualValue =
  /** A CSS color, trimmed. */
  | { kind: 'color'; value: string }
  /** A registered icon id, in whichever form `setIcon()` resolves. */
  | { kind: 'icon'; value: string }
  /** An image reference: a serialized http(s) URL or a vault link path with an image extension, resolved against the vault by the caller. */
  | { kind: 'image'; value: string }
  /** An `html()` value with text once its media is dropped: the raw HTML, trimmed. */
  | { kind: 'html'; value: string }
  /** Any other text, trimmed: the whole value, with glued emoji in emoji presentation, and its first glyph. */
  | { kind: 'text'; value: string; lead: LeadingGlyph };

/**
 * Built once, inside a try/catch: a bare module-scope constructor would throw while `main.js` loads on an engine without `Intl.Segmenter` (Chrome and WebView before 87, Safari before 14.1) and fail the whole plugin. Without it the first glyph falls back to the first code point.
 */
const graphemeSegmenter: Intl.Segmenter | null = (() => {
  try {
    return new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  } catch {
    return null;
  }
})();

/** The first grapheme of non-empty text, as a symbol lead. A grapheme rather than a code point, so a decomposed accent stays on its letter (`école` → `é`, not `e`). */
function firstGraphemeLead(text: string): LeadingGlyph {
  if (graphemeSegmenter) {
    for (const { segment } of graphemeSegmenter.segment(text)) {
      return { kind: 'symbol', text: segment };
    }
  }
  // A string iterates by code point
  for (const codePoint of text) return { kind: 'symbol', text: codePoint };
  return { kind: 'symbol', text };
}

/** The glyph the Icon property draws for text at Left: the leading emoji or symbol, else the first grapheme as text. Null for empty text. */
export function leadGlyph(text: string): LeadingGlyph | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  return resolveGlyphText(trimmed)?.lead ?? firstGraphemeLead(trimmed);
}

/**
 * Whether text names a link or URL rather than reading as text: a whole wikilink, embed or Markdown link, or anything with a URI scheme.
 *
 * File paths are not excluded: a path cannot be told from intended text such as `x/y`. `hasUriScheme` needs `://`, so `mailto:`, `tel:`, `www.example.com` and `Read [[Dune]] today` read as text.
 */
export function isLinkOrUrl(text: string): boolean {
  const segments = findLinksInText(text);
  return (
    (segments.length === 1 && segments[0].type !== 'text') || hasUriScheme(text)
  );
}

/**
 * What a property value draws, or null for nothing (an empty value, a link or URL naming no image, a function value its kind cannot draw).
 *
 * The value's Bases function decides first: `icon()` resolves only as an icon, `image()` only as an image, `html()` only as html, each with no fallback, so `icon("wheat")` never paints a color and `html("red")` never fills one. An html value with no text once its media is dropped is nothing, so the card keeps its own images. A link or URL value resolves only as an image.
 *
 * Plain text runs the chain: color, then icon, then image, then emoji or symbol, then text. Color comes first and the order is permanent: Lucide gains icons steadily, so the names it shares with CSS color keywords (`menu` and `wheat` today) only grow, and color-first means a Lucide release can never flip an existing card from a swatch to a glyph. `lucide-<name>` forces the icon, since no color syntax carries that prefix. The image test runs before the glyph test because a path or URL can open with a symbol, such as `~` or `$`, and a path with an image extension resolves as an image even when its file is missing, so a missing cover never turns into text. Color, icon and image are disjoint for everything Obsidian ships: a Lucide id has no `.`, `/` or `:`, and no color ends in an image extension. `addIcon` stores a plugin's ids verbatim, so a plugin could register one that also reads as an image or a glyph and win it here — pathological, and not coded around. Icon pack ids from other plugins (`ph-folder`, `LiHome`) name no registered icon, so they show as text.
 */
export function resolveVisualValue(
  item: PropertyValueItem | null
): VisualValue | null {
  const text = item?.text.trim();
  if (!item || !text) return null;

  switch (item.type) {
    case 'icon': {
      const icon = resolveLucideIconName(text);
      return icon ? { kind: 'icon', value: icon } : null;
    }
    case 'image':
    case 'link': {
      const image = toInlineImageReference(text);
      return image ? { kind: 'image', value: image } : null;
    }
    case 'html':
      return analyzeHtmlValue(text).text ? { kind: 'html', value: text } : null;
  }

  if (isCssColor(text)) return { kind: 'color', value: text };

  const icon = resolveLucideIconName(text);
  if (icon) return { kind: 'icon', value: icon };

  const image = toInlineImageReference(text);
  if (image) return { kind: 'image', value: image };

  const glyph = resolveGlyphText(text);
  if (glyph) return { kind: 'text', value: glyph.text, lead: glyph.lead };

  // The glyph test found no leading emoji or symbol, so the lead is the first grapheme without asking it again
  return isLinkOrUrl(text)
    ? null
    : { kind: 'text', value: text, lead: firstGraphemeLead(text) };
}
