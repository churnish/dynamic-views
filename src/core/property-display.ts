/**
 * Property display and normalization utilities
 * Handles display names, label mapping, and settings normalization
 */

import type { App } from 'obsidian';
import { DEFAULT_DISPLAY_TO_SYNTAX } from './property-mapping';
import { COLOR_PROPERTY_KEYS } from './preset-values';

/** The prefixes Bases writes a property id with — a name carrying one is already in syntax form. */
export const BASES_PROPERTY_PREFIXES = ['note.', 'file.', 'formula.'] as const;

/**
 * A name map's own entry for `key`, or undefined. The maps are plain objects, so `in` and bare indexing also answer for inherited members — a property named `constructor` would otherwise resolve to Object's own function.
 */
function ownEntry(
  map: Readonly<Record<string, string>>,
  key: string
): string | undefined {
  // Not Object.hasOwn, an ES2022 built-in: esbuild's es2018 target lowers syntax only and supplies no missing built-in
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

/**
 * Strip "note." prefix from property name to get frontmatter key
 * Bases prefixes frontmatter properties with "note." in its syntax
 */
export function stripNotePrefix(propertyName: string): string {
  return propertyName.startsWith('note.')
    ? propertyName.slice(5)
    : propertyName;
}

/**
 * Check if two property names refer to the same property,
 * accounting for Bases "note." prefix variations
 */
export function isSameProperty(a: string, b: string): boolean {
  if (a === b) return true;
  const aStripped = stripNotePrefix(a);
  const bStripped = stripNotePrefix(b);
  return aStripped === bStripped || aStripped === b || a === bStripped;
}

/**
 * The names a comma-separated property setting lists, trimmed, empties dropped,
 * in fallback order — the one splitter every list-valued setting goes through.
 */
export function splitPropertyNames(propertyString: string): string[] {
  if (!propertyString) return [];
  return propertyString
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p);
}

/** Parse comma-separated property names into a Set for O(1) lookup */
export function parsePropertyList(csv: string): Set<string> {
  return new Set(splitPropertyNames(csv));
}

/** One entry of Obsidian's property registry, as the `metadataTypeManager` augment declares it. */
type PropertyRegistryEntry = ReturnType<
  App['metadataTypeManager']['getAllProperties']
>[string];

/**
 * Get property info from Obsidian's property registry
 * @param app - Obsidian App instance
 * @param propertyName - Property name (may include "note." prefix)
 * @returns The registry's entry for the property, or undefined if not found
 */
function getPropertyInfo(
  app: App,
  propertyName: string
): PropertyRegistryEntry | undefined {
  // The registry is keyed by the lowercased name (measured, Obsidian 1.15.1), so a property named with a capital letter would otherwise find no entry.
  const fmProp = stripNotePrefix(propertyName).toLowerCase();
  return app.metadataTypeManager.getAllProperties()[fmProp];
}

/**
 * Check if a property is a checkbox type using Obsidian's property registry
 * @param app - Obsidian App instance
 * @param propertyName - Property name (may include "note." prefix)
 * @returns true if property widget type is "checkbox"
 */
export function isCheckboxProperty(app: App, propertyName: string): boolean {
  return getPropertyInfo(app, propertyName)?.widget === 'checkbox';
}

/**
 * Normalize property name to Bases syntax format
 * Accepts both display names ("file name") and syntax names ("file.name")
 *
 * @param propertyName - User-entered property name
 * @param reverseMap - Optional displayName → syntaxName map from buildPropertyNameMaps (Bases path)
 * @returns Normalized syntax name for Bases getValue()
 */
export function normalizePropertyName(
  propertyName: string,
  reverseMap?: Record<string, string>
): string {
  if (!propertyName || !propertyName.trim()) return propertyName;

  const trimmed = propertyName.trim();

  // Already in syntax format - pass through
  if (BASES_PROPERTY_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
    return trimmed;
  }

  // A reverse map (the Bases path, documented API) replaces the hardcoded
  // defaults rather than adding to them; a name neither knows is a bare note
  // property, returned as-is
  return ownEntry(reverseMap ?? DEFAULT_DISPLAY_TO_SYNTAX, trimmed) ?? trimmed;
}

/**
 * A stored property id read the way Obsidian reads its own, mirroring `BasesViewConfig.getAsPropertyId` (1.14.2): an id carrying a Bases prefix is taken as is, a bare `file` is the file itself, and any other bare name is the note property of that name — never a file or formula property that happens to share it.
 */
export function toBasesPropertyId(name: string): string {
  if (BASES_PROPERTY_PREFIXES.some((prefix) => name.startsWith(prefix))) {
    return name;
  }
  return name === 'file' ? 'file.file' : `note.${name}`;
}

/**
 * Settings a Bases property picker writes. The picker stores the chosen property's id, never its display name, so a bare value can only come from a hand-edited or older `.base` and is read as Obsidian reads one (`toBasesPropertyId`) rather than through the display-name map, which could land it on a different property that shares the name.
 */
const PICKER_PROPERTY_KEYS = [
  'titleProperty',
  'subtitleProperty',
  'textPreviewProperty',
  'imageProperty',
  'iconProperty',
  'urlProperty',
  ...COLOR_PROPERTY_KEYS,
] as const;

/** Every property id the picker settings name — the properties a card reads besides the shown ones. Pass settings already through normalizeSettingsPropertyNames, so each name is an id. */
export function pickerPropertyIds(settings: {
  [K in (typeof PICKER_PROPERTY_KEYS)[number]]?: string;
}): string[] {
  return PICKER_PROPERTY_KEYS.flatMap((key) =>
    splitPropertyNames(settings[key] ?? '')
  );
}

/** Settings holding typed property names, where a display name is as natural to write as an id, so they resolve through the display-name map. */
const TYPED_PROPERTY_KEYS = ['invertPairingForProperty'] as const;

/**
 * Settings fields that contain property names needing normalization.
 *
 * Every key naming a property belongs in one of the two lists above, the color pickers included, because `entry.getValue()` only answers to the syntax name. A key left out resolves to nothing, silently.
 */
type PropertySettingsKey =
  (typeof PICKER_PROPERTY_KEYS)[number] | (typeof TYPED_PROPERTY_KEYS)[number];

/**
 * Normalize all property name fields in settings: picker-written ids as Obsidian reads them, typed names through the reverse display-name map
 * Also attaches the forward display name map for property name rendering
 * Call once at the top of the render cycle; downstream code uses the pre-normalized values
 *
 * @param _app - Unread: kept only while a caller still passes it
 */
export function normalizeSettingsPropertyNames(
  _app: App,
  settings: {
    [K in PropertySettingsKey]?: string;
  } & { _displayNameMap?: Record<string, string> },
  reverseMap: Record<string, string>,
  displayNameMap: Record<string, string>
): void {
  for (const key of PICKER_PROPERTY_KEYS) {
    const value = settings[key];
    if (value) {
      settings[key] = splitPropertyNames(value)
        .map(toBasesPropertyId)
        .join(',');
    }
  }
  for (const key of TYPED_PROPERTY_KEYS) {
    const value = settings[key];
    if (value) {
      settings[key] = splitPropertyNames(value)
        .map((name) => normalizePropertyName(name, reverseMap))
        .join(',');
    }
  }
  settings._displayNameMap = displayNameMap;
}

/** `PROPERTY_LABEL_MAP`, built from `DEFAULT_DISPLAY_TO_SYNTAX` so its `file.*` pairs are written once: each syntax name maps to its label, and each label to itself. */
function buildPropertyLabelMap(): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const [label, syntaxName] of Object.entries(DEFAULT_DISPLAY_TO_SYNTAX)) {
    labels[syntaxName] = label;
    labels[label] = label;
  }
  // Bases's file-object property, labeled "file" as Bases labels it; absent from DEFAULT_DISPLAY_TO_SYNTAX, whose reverse lookup would read a bare `file` note property as it
  labels['file.file'] = 'file';
  labels.file = 'file';
  // `file.ext` under TFile's own field name — Bases never emits it, so only a hand-written name reaches here
  labels['file.extension'] = 'file extension';
  // Bare `path` for `file.path`, label only: kept out of DEFAULT_DISPLAY_TO_SYNTAX for the same reason as `file`
  labels.path = 'file path';
  // The frontmatter tags property — a note property, so DEFAULT_DISPLAY_TO_SYNTAX's `file.*` pairs have nothing to derive it from
  labels.tags = 'tags';
  labels['note.tags'] = 'tags';
  return labels;
}

/**
 * Map of technical property names to exact labels (no capitalization changes)
 */
const PROPERTY_LABEL_MAP: Readonly<Record<string, string>> =
  buildPropertyLabelMap();

/**
 * Normalize built-in property name to its display form.
 * E.g. "file.mtime" → "modified time", "file.ctime" → "created time".
 * Returns the input unchanged if no mapping exists.
 */
export function toDisplayName(property: string): string {
  return ownEntry(PROPERTY_LABEL_MAP, property) ?? property;
}

/**
 * Normalize built-in property name to its syntax form.
 * E.g. "modified time" → "file.mtime", "created time" → "file.ctime".
 * Returns the input unchanged if no mapping exists.
 */
export function toSyntaxName(property: string): string {
  return ownEntry(DEFAULT_DISPLAY_TO_SYNTAX, property) ?? property;
}

/**
 * Convert property name to readable display name
 * When displayNameMap is provided (Bases path), uses custom display names from .base YAML
 * Falls back to PROPERTY_LABEL_MAP for built-in properties, then prefix stripping
 */
export function getPropertyDisplayName(
  propertyName: string,
  displayNameMap?: Record<string, string>
): string {
  if (!propertyName) return '';

  // Custom display name from .base YAML takes priority
  const customName = displayNameMap && ownEntry(displayNameMap, propertyName);
  if (customName !== undefined) return customName;

  // Check if we have a mapped label
  const mappedLabel = ownEntry(PROPERTY_LABEL_MAP, propertyName.toLowerCase());
  if (mappedLabel) return mappedLabel;

  // Strip note. prefix from YAML properties
  // (note.formula.one → formula.one, preserving the actual property name)
  const stripped = stripNotePrefix(propertyName);
  if (stripped !== propertyName) {
    return stripped;
  }

  // Strip formula. prefix from formula properties
  if (propertyName.startsWith('formula.')) {
    return propertyName.slice(8); // Remove "formula."
  }

  // For custom properties, use exact capitalization as-is
  return propertyName;
}
