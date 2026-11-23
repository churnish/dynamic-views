/**
 * Property name mapping utilities
 * Builds bidirectional maps between display names and syntax names
 */

import type { BasesViewConfig, BasesPropertyId } from 'obsidian';

/**
 * Hardcoded fallback map: display name → syntax name
 */
export const DEFAULT_DISPLAY_TO_SYNTAX: Record<string, string> = {
  'file name': 'file.name',
  'file backlinks': 'file.backlinks',
  'file base name': 'file.basename',
  'created time': 'file.ctime',
  'file embeds': 'file.embeds',
  'file extension': 'file.ext',
  folder: 'file.folder',
  'file full name': 'file.fullname',
  'file links': 'file.links',
  'modified time': 'file.mtime',
  'file path': 'file.path',
  'file size': 'file.size',
  'file tags': 'file.tags',
};

/** Both directions of the display name ↔ syntax name mapping. */
export interface PropertyNameMaps {
  /** displayName → syntaxName, including custom user-set display names */
  displayToSyntax: Record<string, string>;
  /** syntaxName → displayName, read by getPropertyDisplayName for the names shown on cards */
  syntaxToDisplay: Record<string, string>;
}

/**
 * Build both lookup maps from the documented Bases API: BasesViewConfig.getDisplayName() over BasesView.allProperties and the view's shown properties from BasesViewConfig.getOrder() (all since 1.10.0).
 *
 * One pass for both because the settings read that calls this runs on every data update, and a pass per map asked getDisplayName twice for every property.
 */
export function buildPropertyNameMaps(
  config: BasesViewConfig,
  allProperties: BasesPropertyId[]
): PropertyNameMaps {
  const displayToSyntax: Record<string, string> = {};
  const syntaxToDisplay: Record<string, string> = {};
  // allProperties lists only properties present in the view's notes, so a shown property no note carries yet would print its raw name.
  for (const propertyId of new Set([...allProperties, ...config.getOrder()])) {
    const displayName = config.getDisplayName(propertyId);
    if (!displayName) continue;
    displayToSyntax[displayName] = propertyId;
    syntaxToDisplay[propertyId] = displayName;
  }
  return { displayToSyntax, syntaxToDisplay };
}
