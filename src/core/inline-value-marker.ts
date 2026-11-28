/** Marker strings for Bases `image()`, `icon()` and `html()` values. `resolveBasesProperty` returns every value as a string, so these travel to the renderer as JSON markers led by `MARKER_SENTINEL`, as checkbox and list values do; it draws them in property rows and list items (the subtitle too, except `html()`, which it shows as plain text), and shows the value's text wherever nothing can be drawn. */

import { HTMLValue, IconValue, ImageValue } from 'obsidian';
import {
  INLINE_HTML_MARKER_PREFIX,
  INLINE_ICON_MARKER_PREFIX,
  INLINE_IMAGE_MARKER_PREFIX,
  MARKER_SENTINEL,
} from './constants';
import { analyzeHtmlValue } from './html-value';
import { toInlineImageReference } from './image';
import { resolveLucideIconName } from '../utils/icon-name';

/** A value a property row draws instead of its text. `text` is what the row shows when nothing can be drawn: the value's raw data, exactly as it rendered before values were drawn. An html value always draws, so its `text` is the raw HTML the renderer sanitizes. */
export type InlineValue =
  | { type: 'image'; reference: string; text: string }
  | { type: 'icon'; name: string; text: string }
  | { type: 'html'; text: string };

/** The raw data a Bases value holds. The public typings declare no `data`, and `toString()` differs from it for images (`![[path]]`, `![](url)`). */
function readValueData(value: ImageValue | IconValue | HTMLValue): unknown {
  return (value as { data?: unknown }).data;
}

function toMarker(value: InlineValue): string {
  return MARKER_SENTINEL + JSON.stringify(value);
}

/** The marker for an `image()` value naming an inline image, an `icon()` value naming a drawable icon, or an `html()` value holding text or media, else null. Anything else, `null` list items included, is returned null without being read: `instanceof` is false for `null`, and every read sits inside its branch. */
export function toInlineValueMarker(value: unknown): string | null {
  if (value instanceof ImageValue) {
    const text = readValueData(value);
    // All three classes extend StringValue, so anything but a string is a value holding nothing
    if (typeof text !== 'string') return null;
    const reference = toInlineImageReference(text);
    if (!reference) return null;
    return toMarker({ type: 'image', reference, text });
  }
  if (value instanceof IconValue) {
    const text = readValueData(value);
    if (typeof text !== 'string') return null;
    const name = resolveLucideIconName(text);
    if (!name) return null;
    return toMarker({ type: 'icon', name, text });
  }
  if (value instanceof HTMLValue) {
    const text = readValueData(value);
    if (typeof text !== 'string') return null;
    const content = analyzeHtmlValue(text);
    if (!content.text && !content.hasMedia) return null;
    return toMarker({ type: 'html', text });
  }
  return null;
}

/** The plain text an `html()` value shows once cleaned, or `''` for one holding none: what the subtitle shows in place of a marker. */
export function readHtmlValueText(value: HTMLValue): string {
  const html = readValueData(value);
  return typeof html === 'string' ? analyzeHtmlValue(html).text : '';
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** The inline value a marker string names, or null for any other string and for a malformed marker. Parses only strings carrying one of the marker prefixes, sentinel included, so ordinary values never reach `JSON.parse`. */
export function parseInlineValueMarker(value: string): InlineValue | null {
  if (
    !value.startsWith(INLINE_IMAGE_MARKER_PREFIX) &&
    !value.startsWith(INLINE_ICON_MARKER_PREFIX) &&
    !value.startsWith(INLINE_HTML_MARKER_PREFIX)
  ) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value.slice(MARKER_SENTINEL.length));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.text !== 'string') return null;
  if (record.type === 'image' && isNonEmptyString(record.reference)) {
    return { type: 'image', reference: record.reference, text: record.text };
  }
  if (record.type === 'icon' && isNonEmptyString(record.name)) {
    return { type: 'icon', name: record.name, text: record.text };
  }
  if (record.type === 'html' && record.text.length > 0) {
    return { type: 'html', text: record.text };
  }
  return null;
}
