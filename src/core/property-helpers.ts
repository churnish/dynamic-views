/**
 * Shared property type helpers
 */

import { isSameProperty } from './property-display';

/**
 * Check if a property is a tag property (tags or file tags)
 */
export function isTagProperty(propertyName: string | undefined): boolean {
  if (!propertyName) return false;
  return (
    propertyName === 'tags' ||
    propertyName === 'note.tags' ||
    propertyName === 'file.tags' ||
    propertyName === 'file tags'
  );
}

/**
 * Check if a property is the file's own path. Qualified id only: Bases qualifies a bare `path` to `note.path` (a frontmatter property), whose value must render as itself, never as the file's path.
 */
export function isPathProperty(propertyName: string | undefined): boolean {
  return propertyName === 'file.path';
}

/**
 * Check if a property is the file's own folder. Qualified id only, for the reason isPathProperty gives: a bare `folder` is the frontmatter property `note.folder`.
 */
export function isFolderProperty(propertyName: string | undefined): boolean {
  return propertyName === 'file.folder';
}

/**
 * Check if a property shows a note's created time: the file's own (`file.ctime`, or its display name), or `createdTimeProperty` — the Created time property setting — when one is set.
 *
 * Omit `createdTimeProperty` to ask about the file's own created time alone, the one a file's stat can answer.
 */
export function isCreatedTimeProperty(
  propertyName: string,
  createdTimeProperty = ''
): boolean {
  return (
    propertyName === 'file.ctime' ||
    propertyName === 'created time' ||
    (createdTimeProperty !== '' &&
      isSameProperty(propertyName, createdTimeProperty))
  );
}

/** Check if a property shows a note's modified time — `isCreatedTimeProperty`'s counterpart for `file.mtime` and the Modified time property setting. */
export function isModifiedTimeProperty(
  propertyName: string,
  modifiedTimeProperty = ''
): boolean {
  return (
    propertyName === 'file.mtime' ||
    propertyName === 'modified time' ||
    (modifiedTimeProperty !== '' &&
      isSameProperty(propertyName, modifiedTimeProperty))
  );
}

/**
 * The property the Created time property setting names: the setting when set, else the file's own created time as its Bases property id, `file.ctime` — never the display name, which changes with the app language.
 *
 * Trimmed because the settings tab saves a typed value untrimmed and trims it only when it closes, so a field holding nothing but spaces already reads as empty.
 */
export function resolveCreatedTimeProperty(
  createdTimeProperty: string
): string {
  return createdTimeProperty.trim() || 'file.ctime';
}

/** `resolveCreatedTimeProperty`'s counterpart for the Modified time property setting and `file.mtime`. */
export function resolveModifiedTimeProperty(
  modifiedTimeProperty: string
): string {
  return modifiedTimeProperty.trim() || 'file.mtime';
}

/** Check if a property is the file's outgoing links (`file.links`, or its display name). */
export function isFileLinksProperty(propertyName: string): boolean {
  return propertyName === 'file.links' || propertyName === 'file links';
}

/** Check if a property is the file's embeds (`file.embeds`, or its display name). */
export function isFileEmbedsProperty(propertyName: string): boolean {
  return propertyName === 'file.embeds' || propertyName === 'file embeds';
}

/** Check if a property is the files linking to this one (`file.backlinks`, or its display name). */
export function isFileBacklinksProperty(propertyName: string): boolean {
  return propertyName === 'file.backlinks' || propertyName === 'file backlinks';
}

/**
 * Check if a property is a file property (intrinsic, cannot be missing)
 */
export function isFileProperty(propertyName: string | undefined): boolean {
  if (!propertyName) return false;
  const normalized = propertyName.toLowerCase();
  return normalized.startsWith('file.') || normalized.startsWith('file ');
}

/**
 * Check if a property is a formula property (computed, cannot be missing)
 */
export function isFormulaProperty(propertyName: string | undefined): boolean {
  if (!propertyName) return false;
  return propertyName.startsWith('formula.');
}

/**
 * Whether a property is one of the note's own properties, the only kind a card may write back — formulas and file properties are computed by Bases, and the note's properties hold no key for them
 */
export function isNoteProperty(propertyName: string | undefined): boolean {
  if (!propertyName) return false;
  return !isFormulaProperty(propertyName) && !isFileProperty(propertyName);
}

/**
 * Determine if a property field should be collapsed (hidden from layout).
 * Unified logic for property field collapse.
 *
 * @param value - The resolved property value (string or null if missing)
 * @param propertyName - The property name
 * @param hideMissing - Whether to hide missing (null) properties
 * @param hideEmptyMode - How to handle empty values: "show" | "names-hidden" | "all"
 * @param propertyNamePosition - Name display mode: "hide" | "inline" | "above"
 */
export function shouldCollapseField(
  value: string | null,
  propertyName: string,
  hideMissing: boolean,
  hideEmptyMode: 'show' | 'names-hidden' | 'all',
  propertyNamePosition: 'hide' | 'inline' | 'above'
): boolean {
  // 1. FIRST: Missing handling (only YAML/note properties can be "missing")
  if (
    value === null &&
    hideMissing &&
    !isFileProperty(propertyName) &&
    !isFormulaProperty(propertyName) &&
    !isTagProperty(propertyName)
  ) {
    return true;
  }

  // 2. THEN: Empty handling - no displayable value
  const isEmpty = !value;
  if (isEmpty) {
    if (hideEmptyMode === 'all') return true;
    if (hideEmptyMode === 'names-hidden' && propertyNamePosition === 'hide')
      return true;
  }

  return false;
}

/**
 * When showPropertiesSideBySide is OFF, compute which rows should pair.
 * Single inverted props can trigger pairing (default: pair up).
 * `names` are the rows actually drawn, in order, and every index in and out is a position in it: a row that is not drawn (the title, the subtitle, the text preview, a collapsed row) would otherwise take an inverted row's partner and leave both unpaired.
 * A cut at `c` forbids any pair `(i, j)` with `i < c <= j`, so the rows between two cuts pair as if they were the whole list, and the first row after a cut pairs down, never up across it. The renderer cuts at the text preview property and at the title.
 */
export function computeInvertPairs(
  names: readonly string[],
  invertPairingSet: Set<string>,
  cuts: readonly number[] = []
): Map<number, number> {
  const pairs = new Map<number, number>();
  const claimed = new Set<number>();

  for (let i = 0; i < names.length; i++) {
    if (claimed.has(i)) continue;
    if (!invertPairingSet.has(names[i])) continue;

    // The run holding i: from the last cut at or before it to the row before the first cut after it
    let runStart = 0;
    let runEnd = names.length - 1;
    for (const cut of cuts) {
      if (cut <= i) runStart = Math.max(runStart, cut);
      else runEnd = Math.min(runEnd, cut - 1);
    }

    let partnerIdx: number;
    if (i === runStart) {
      partnerIdx = i + 1;
    } else if (i + 1 <= runEnd && invertPairingSet.has(names[i + 1])) {
      partnerIdx = i + 1;
    } else {
      partnerIdx = i - 1;
    }

    if (
      partnerIdx >= runStart &&
      partnerIdx <= runEnd &&
      !claimed.has(partnerIdx)
    ) {
      const leftIdx = Math.min(i, partnerIdx);
      const rightIdx = Math.max(i, partnerIdx);
      pairs.set(leftIdx, rightIdx);
      claimed.add(leftIdx);
      claimed.add(rightIdx);
    }
  }
  return pairs;
}
