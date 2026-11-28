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
 * When showPropertiesSideBySide is OFF, compute which property indices should pair.
 * Single inverted props can trigger pairing (default: pair up).
 * `boundaryIndex` is the text preview property's index, or -1: it pairs with nothing and splits the list into two runs, each paired as if it were the whole list, so no pair straddles it and the first property after it pairs down, never up into it.
 */
export function computeInvertPairs(
  props: Array<{ name: string }>,
  invertPairingSet: Set<string>,
  boundaryIndex = -1
): Map<number, number> {
  const pairs = new Map<number, number>();
  const claimed = new Set<number>();
  const hasBoundary = boundaryIndex >= 0 && boundaryIndex < props.length;

  for (let i = 0; i < props.length; i++) {
    if (hasBoundary && i === boundaryIndex) continue;
    if (claimed.has(i)) continue;
    if (!invertPairingSet.has(props[i].name)) continue;

    const runStart = hasBoundary && i > boundaryIndex ? boundaryIndex + 1 : 0;
    const runEnd =
      hasBoundary && i < boundaryIndex ? boundaryIndex - 1 : props.length - 1;

    let partnerIdx: number;
    if (i === runStart) {
      partnerIdx = i + 1;
    } else if (i + 1 <= runEnd && invertPairingSet.has(props[i + 1].name)) {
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
