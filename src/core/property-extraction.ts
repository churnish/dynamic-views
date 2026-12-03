/**
 * Property value extraction from Bases entries
 * Retrieves one property's value, the first value across a property list, or
 * every value one property holds with the Bases function that made each
 */

import {
  HTMLValue,
  IconValue,
  ImageValue,
  LinkValue,
  TFile,
  UrlValue,
} from 'obsidian';
import type { App, BasesEntry, BasesPropertyId } from 'obsidian';
import { readWikilinkPath } from './image';
import { stripNotePrefix } from './property-display';
import { readListItemLink, readUrlValueLink } from './url-value';
import {
  extractTimestamp,
  formatTimestamp,
  type TimestampFormatSettings,
} from './render-utils';

/**
 * The value one property holds on a Bases entry, or null when it holds none.
 * Accepts any property type (text, number, checkbox, date, datetime, list).
 * `name` must already be trimmed.
 */
export function getBasesPropertyValue(
  app: App,
  entry: BasesEntry,
  name: string
): unknown {
  let value: unknown;
  try {
    value = entry.getValue(name as unknown as BasesPropertyId);
  } catch {
    // Obsidian's getValue can throw when entry's internal property data is null
    return null;
  }

  // Check for date/datetime values first - they have { icon, date, time } structure
  // Validate date is actually a Date object to avoid passing malformed values
  if (
    value &&
    typeof value === 'object' &&
    'date' in value &&
    value.date instanceof Date &&
    !isNaN((value as { date: Date }).date.getTime()) &&
    'time' in value
  ) {
    return value;
  }

  // File-typed values (e.g. `file.file` formulas) carry the file on `.file`, not `.data`
  // Must precede the empty-property check below, whose {icon} shape this would otherwise satisfy
  if (
    value &&
    typeof value === 'object' &&
    'file' in value &&
    value.file instanceof TFile
  ) {
    return value;
  }

  // Check for empty property BEFORE formula fallback
  // Bases returns {icon} for both missing and empty - use metadata cache to distinguish
  // Empty properties return {data: null}, missing properties return null
  if (
    value &&
    typeof value === 'object' &&
    'icon' in value &&
    !('data' in value)
  ) {
    const filePath = entry.file?.path;
    if (filePath) {
      const file = app.vault.getAbstractFileByPath(filePath);
      if (file instanceof TFile) {
        const cache = app.metadataCache.getFileCache(file);
        const fmProp = stripNotePrefix(name);
        if (cache?.frontmatter && fmProp in cache.frontmatter) {
          // Property exists in frontmatter but has no value - return empty marker
          return { data: null };
        }
      }
    }
  }

  // Both regular and formula properties use {data: value} structure
  if (value && typeof value === 'object' && 'data' in value) {
    return value;
  }

  return null;
}

/**
 * Get first non-empty property value across a list of names (Bases), each
 * already split and trimmed — `splitPropertyNames` in property-display.ts
 * produces the list, once per batch rather than once per entry.
 */
export function getFirstBasesPropertyValue(
  app: App,
  entry: BasesEntry,
  names: readonly string[]
): unknown {
  for (const name of names) {
    const value = getBasesPropertyValue(app, entry, name);
    if (value !== null) return value;
  }
  return null;
}

/**
 * The one property a setting names.
 *
 * Every picker that feeds these readers writes exactly one name, so a comma in a
 * stored value can only come from a hand-edited `.base`. The first name wins and
 * the rest are ignored, rather than the value resolving as a list the UI can
 * neither produce nor show — one setting, one property, everywhere.
 *
 * NOT `parsePropertyList`, which stays a real list parser for
 * `invertPairingForProperty`.
 */
export function getFirstPropertyName(propertyString: string): string {
  return propertyString.split(',')[0]?.trim() ?? '';
}

/** One value a property holds, with the Bases function that made it. */
export interface PropertyValueItem {
  /** The value as text; for a wikilink value, the file path it links. */
  text: string;
  /** `icon()`, `image()` or `html()`; `link` for a wikilink or URL value; else null (note text, a number, a date, a plain formula string). */
  type: 'icon' | 'image' | 'html' | 'link' | null;
}

/** The Bases function behind a value, read from its class. Everything else, a note's raw list item included, is null. */
function readValueType(value: unknown): PropertyValueItem['type'] {
  if (value instanceof IconValue) return 'icon';
  if (value instanceof ImageValue) return 'image';
  if (value instanceof HTMLValue) return 'html';
  if (value instanceof LinkValue || value instanceof UrlValue) return 'link';
  return null;
}

/** A value's text and Bases function. A wikilink value's `data` is its link text before any alias as written, so `[[x.png\|100]]` holds `x.png\` and `[[x.png#h]]` holds `x.png#h` (measured); it is read to the file path Obsidian's metadata cache links, as `stripWikilinkSyntax` reads a wikilink in a list, so both forms of one link name the same file. A URL value's text is the address it draws, which can differ from its `data` (url-value.ts). */
function readValueItem(
  app: App,
  value: unknown,
  data: string | number
): PropertyValueItem {
  const text = readUrlValueLink(app, value)?.url ?? String(data);
  return value instanceof LinkValue
    ? { text: readWikilinkPath(text), type: 'link' }
    : { text, type: readValueType(value) };
}

/** A date value as text in the plugin's date settings, the read and format `resolveCardTitle` uses, or null for anything that is not a date. */
function readDateItem(
  value: unknown,
  dateFormat: TimestampFormatSettings
): PropertyValueItem | null {
  const timestampData = extractTimestamp(value);
  if (!timestampData) return null;
  return {
    text: formatTimestamp(
      timestampData.timestamp,
      dateFormat,
      timestampData.isDateOnly
    ),
    type: null,
  };
}

/** One list item, or null when it holds nothing to read. A note's list holds raw strings until something reads its items through `get()`; a formula's list holds Value objects, each carrying its text on `data`. A raw URL is read as the address its value draws (url-value.ts). */
function readListItem(
  app: App,
  list: unknown,
  index: number,
  item: unknown,
  dateFormat: TimestampFormatSettings
): PropertyValueItem | null {
  if (typeof item === 'string' || typeof item === 'number') {
    const text = readListItemLink(app, list, index, item)?.url ?? String(item);
    return { text, type: null };
  }
  const date = readDateItem(item, dateFormat);
  if (date) return date;
  if (item && typeof item === 'object' && 'data' in item) {
    const data = item.data;
    if (typeof data === 'string' || typeof data === 'number') {
      return readValueItem(app, item, data);
    }
  }
  return null;
}

/**
 * Get ALL values from the property a setting names (Bases), each with the Bases function that made it
 *
 * Reads text, number, date and list values without judging them, so the
 * result is whatever the property holds — image paths, URLs, a CSS color, or
 * an `icon()`, `image()` or `html()` value. A list-valued property therefore
 * still yields many items, a formula's list of Value objects and a list of
 * dates included; what it never does is read a second property. Unlike
 * `getFirstBasesPropertyValue` it neither stops at a present-but-empty
 * property nor returns raw `{data}`.
 *
 * @param dateFormat - The view's resolved settings: a date prints as the title prints it
 */
export function getAllPropertyValues(
  app: App,
  entry: BasesEntry,
  propertyString: string,
  dateFormat: TimestampFormatSettings
): PropertyValueItem[] {
  if (!propertyString || !propertyString.trim()) return [];

  const prop = getFirstPropertyName(propertyString);
  if (!prop) return [];
  const values: PropertyValueItem[] = [];

  let value: unknown;
  try {
    value = entry.getValue(prop as unknown as BasesPropertyId);
  } catch {
    // Obsidian's getValue can throw when entry's internal property data is
    // null. Callers run inside a per-entry map, so an uncaught throw here
    // would abort the whole batch rather than cost this one property.
    return values;
  }

  // Ahead of the `{data}` guard: a DateValue carries `date` and `time`, no `data`
  const date = readDateItem(value, dateFormat);
  if (date) return [date];

  // Extract data from {data: value} structure (both regular and formula properties use this)
  if (!value || !(typeof value === 'object' && 'data' in value)) return values;
  const data = value.data;
  if (data == null || data === '') return values;

  // Process data (array or single value)
  if (Array.isArray(data)) {
    data.forEach((item: unknown, index) => {
      const read = readListItem(app, value, index, item, dateFormat);
      if (read && read.text.trim()) values.push(read);
    });
  } else if (typeof data === 'string' || typeof data === 'number') {
    const item = readValueItem(app, value, data);
    if (item.text.trim()) values.push(item);
  }

  return values;
}
