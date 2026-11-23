/** Marker strings for Bases `image()` and `icon()` values. `resolveBasesProperty` returns every value as a string, so these travel to the renderer as JSON markers, as checkbox and list values do; it draws them in property rows, list items and the subtitle, and shows the value's text wherever nothing can be drawn. */

import { IconValue, ImageValue } from 'obsidian';
import {
  INLINE_ICON_MARKER_PREFIX,
  INLINE_IMAGE_MARKER_PREFIX,
} from './constants';
import { toInlineImageReference } from './image';
import { resolveLucideIconName } from '../utils/icon-name';

/** A value a property row draws instead of its text. `text` is what the row shows when nothing can be drawn: the value's raw data, exactly as it rendered before values were drawn. */
export type InlineValue =
  | { type: 'image'; reference: string; text: string }
  | { type: 'icon'; name: string; text: string };

/** The raw data a Bases value holds. The public typings declare no `data`, and `toString()` differs from it for images (`![[path]]`, `![](url)`). */
function readValueData(value: ImageValue | IconValue): unknown {
  return (value as { data?: unknown }).data;
}

/** The marker for an `image()` value naming an inline image, or an `icon()` value naming a drawable icon, else null. Anything else, `null` list items included, is returned null without being read: `instanceof` is false for `null`, and every read sits inside its branch. */
export function toInlineValueMarker(value: unknown): string | null {
  if (value instanceof ImageValue) {
    const text = readValueData(value);
    // Both classes extend StringValue, so anything but a string is a value holding nothing
    if (typeof text !== 'string') return null;
    const reference = toInlineImageReference(text);
    if (!reference) return null;
    const marker: InlineValue = { type: 'image', reference, text };
    return JSON.stringify(marker);
  }
  if (value instanceof IconValue) {
    const text = readValueData(value);
    if (typeof text !== 'string') return null;
    const name = resolveLucideIconName(text);
    if (!name) return null;
    const marker: InlineValue = { type: 'icon', name, text };
    return JSON.stringify(marker);
  }
  return null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** The inline value a marker string names, or null for any other string and for a malformed marker. Parses only strings carrying one of the two marker prefixes, so ordinary values never reach `JSON.parse`. */
export function parseInlineValueMarker(value: string): InlineValue | null {
  if (
    !value.startsWith(INLINE_IMAGE_MARKER_PREFIX) &&
    !value.startsWith(INLINE_ICON_MARKER_PREFIX)
  ) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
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
  return null;
}
