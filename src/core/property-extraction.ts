/**
 * Property value extraction from Bases entries
 * Retrieves one property's value, the first value across a property list, or
 * every value one property holds
 */

import { TFile } from 'obsidian';
import type { App, BasesEntry, BasesPropertyId } from 'obsidian';
import { stripNotePrefix } from './property-display';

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
 * `invertPropertyPairing`.
 */
export function getFirstPropertyName(propertyString: string): string {
  return propertyString.split(',')[0]?.trim() ?? '';
}

/**
 * Get ALL string values from the property a setting names (Bases)
 *
 * Stringifies text, number and list values without inspecting them, so the
 * result is whatever the property holds — image paths, URLs, or a CSS colour.
 * A list-valued property therefore still yields many strings; what it never
 * does is read a second property. Unlike `getFirstBasesPropertyValue` it
 * neither stops at a present-but-empty property nor returns raw `{data}`.
 */
export function getAllPropertyValueStrings(
  app: App,
  entry: BasesEntry,
  propertyString: string
): string[] {
  if (!propertyString || !propertyString.trim()) return [];

  const prop = getFirstPropertyName(propertyString);
  if (!prop) return [];
  const allImages: string[] = [];

  let value: unknown;
  try {
    value = entry.getValue(prop as unknown as BasesPropertyId);
  } catch {
    // Obsidian's getValue can throw when entry's internal property data is
    // null. Callers run inside a per-entry map, so an uncaught throw here
    // would abort the whole batch rather than cost this one property.
    return allImages;
  }

  // Extract data from {data: value} structure (both regular and formula properties use this)
  if (!value || !(typeof value === 'object' && 'data' in value))
    return allImages;
  const data = value.data;
  if (data == null || data === '') return allImages;

  // Process data (array or single value)
  if (Array.isArray(data)) {
    for (const item of data) {
      if (typeof item === 'string' || typeof item === 'number') {
        const str = String(item);
        if (str.trim()) allImages.push(str);
      }
    }
  } else if (typeof data === 'string' || typeof data === 'number') {
    const str = String(data);
    if (str.trim()) allImages.push(str);
  }

  return allImages;
}
