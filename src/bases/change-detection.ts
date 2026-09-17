/** Shared render-pipeline change detection for Grid and Masonry views.
 *  Pure computation — fast-path dispatch stays in the views. */
import type { BasesEntry, TFile } from 'obsidian';
import type { ResolvedSettings } from '../types';
import { CSS_ONLY_SETTINGS_KEYS } from '../constants';
import { VIEW_COLOR_SETTINGS } from '../core/view-colors';
import { serializeGroupKey } from './utils';

export interface RenderHashes {
  settingsHash: string;
  propertySetHash: string;
  settingsHashExcludingOrder: string;
  renderHash: string;
}

// Use null byte delimiter (cannot appear in file paths) to avoid hash collisions
export function computeRenderHashes(params: {
  settings: ResolvedSettings;
  visibleProperties: string[];
  sortMethod: string;
  groupByProperty: string | undefined;
  // key is optional to match BasesEntryGroup — hasKey() gates every read
  groupedData: Array<{ hasKey(): boolean; key?: unknown }>;
  collapsedGroups: ReadonlySet<string>;
  isShuffled: boolean;
  shuffleOrder: TFile[];
  styleSettingsHash: string;
  styleSettingsLayoutHash: string;
}): RenderHashes {
  const {
    settings,
    visibleProperties,
    sortMethod,
    groupByProperty,
    groupedData,
    collapsedGroups,
    isShuffled,
    shuffleOrder,
    styleSettingsHash,
    styleSettingsLayoutHash,
  } = params;

  // Exclude CSS-only settings from hash — they're applied instantly via
  // applyCssOnlySettings() and don't need a full DOM rebuild
  const hashableSettings = Object.fromEntries(
    Object.entries(settings).filter(([k]) => !CSS_ONLY_SETTINGS_KEYS.has(k))
  );
  // Colour dropdowns and their property keys are CSS-only, but the per-card
  // overrides a Property dropdown produces are computed in data-transform, which
  // only the full render path runs. Re-add one derived token per setting —
  // the property name while that dropdown reads `property`, empty otherwise — so
  // entering, leaving and re-pointing property mode each move a hash, and a
  // colour edit that changes neither still moves none.
  //
  // Injected here, before settingsHash is built and before
  // orderIndependentSettings is derived from this same object, so BOTH hashes
  // carry the token. settingsHash alone would not do: both views gate
  // isPropertyReorderOnly on settingsHashExcludingOrder being unchanged, and a
  // property transition would then satisfy every condition and take
  // updatePropertyOrder, which calls neither renderCard nor updateCardContent.
  for (const setting of VIEW_COLOR_SETTINGS) {
    if (!setting.propertyKey) continue;
    // `?? ''` rather than the bare read: JSON.stringify drops an undefined
    // value outright, so an absent key would hash differently from a cleared
    // one even though both mean "no property chosen".
    hashableSettings[setting.propertyKey] =
      settings[setting.key] === 'property'
        ? (settings[setting.propertyKey] ?? '')
        : '';
  }
  const settingsHash =
    JSON.stringify(hashableSettings) +
    '\0\0' +
    JSON.stringify(visibleProperties) +
    '\0\0' +
    sortMethod +
    '\0\0' +
    (groupByProperty ?? '');
  const propertySetHash = [...visibleProperties].sort().join('\0');
  // No settings key is order-derived any more — title and subtitle are stored
  // property names, not positions — so this differs from settingsHash only in
  // omitting visibleProperties, which is what makes a pure reorder detectable.
  const settingsHashExcludingOrder =
    JSON.stringify(hashableSettings) +
    '\0\0' +
    sortMethod +
    '\0\0' +
    (groupByProperty ?? '');

  // Include sortMethod and group order in hash so sort/group changes trigger updates
  const collapsedHash = Array.from(collapsedGroups).sort().join('\0');
  const groupOrderHash = groupedData
    .map((g) => (g.hasKey() ? (serializeGroupKey(g.key) ?? '') : ''))
    .join('\0');
  // groupByProperty, sortMethod, and visibleProperties are already inside settingsHash — not re-appended.
  // Entry paths/mtimes are deliberately absent: detectEntryChanges() is the sole
  // authority on entry churn, and building an O(n) string here every update cycle
  // duplicated that work for nothing.
  const renderHash =
    settingsHash +
    '\0\0' +
    groupOrderHash +
    '\0\0' +
    styleSettingsHash +
    '\0\0' +
    styleSettingsLayoutHash +
    '\0\0' +
    collapsedHash +
    '\0\0' +
    String(isShuffled) +
    '\0\0' +
    // Mapped to paths explicitly. TAbstractFile.toString() also returns the
    // path, so a bare join would work by accident and break silently the day
    // that changes.
    shuffleOrder.map((file) => file.path).join('\0');

  return {
    settingsHash,
    propertySetHash,
    settingsHashExcludingOrder,
    renderHash,
  };
}

export interface EntryChanges {
  changedPaths: Set<string>;
  pathsUnchanged: boolean;
  orderUnchanged: boolean;
}

/** Read-only diff of current entries vs last-render mtimes.
 *
 *  Single pass: presence, position and mtime are all decided per entry. The
 *  positional check walks lastMtimes' key iterator in lockstep — its insertion
 *  order is the previous render's entry order, so no key array is materialised. */
export function detectEntryChanges(
  allEntries: BasesEntry[],
  lastMtimes: ReadonlyMap<string, number>
): EntryChanges {
  // Detect files with changed content (mtime changed but paths unchanged)
  const changedPaths = new Set<string>();
  const sameLength = allEntries.length === lastMtimes.size;
  let pathsUnchanged = sameLength;
  // Detect sort-order changes: when a sort-relevant property is edited,
  // Bases re-sorts allEntries AND updates mtime, so changedPaths is
  // non-empty and the renderHash early-exit is bypassed. This check is
  // the only gate that prevents the in-place path from preserving stale
  // DOM positions when the sort order has actually changed.
  let orderUnchanged = sameLength;
  const lastKeys = lastMtimes.keys();

  for (const entry of allEntries) {
    const path = entry.file.path;
    // has() rather than a get() undefined-test: presence and value are
    // separate questions, exactly as the two original passes had them
    if (pathsUnchanged && !lastMtimes.has(path)) pathsUnchanged = false;
    const lastMtime = lastMtimes.get(path);
    if (lastMtime !== undefined && lastMtime !== entry.file.stat.mtime) {
      changedPaths.add(path);
    }
    if (orderUnchanged && lastKeys.next().value !== path)
      orderUnchanged = false;
  }

  return { changedPaths, pathsUnchanged, orderUnchanged };
}

/** Clear + refill lastMtimes in allEntries order — insertion order feeds the
 *  next render's orderUnchanged check. */
export function commitMtimes(
  allEntries: BasesEntry[],
  lastMtimes: Map<string, number>
): void {
  lastMtimes.clear();
  for (const entry of allEntries) {
    lastMtimes.set(entry.file.path, entry.file.stat.mtime);
  }
}

/** Obsidian may fire onDataUpdated before config.getOrder() settles — re-check
 *  at 100/250/500ms and retrigger when the property order actually changed. */
export function scheduleLateConfigRechecks(
  getProps: () => string[],
  propsSnapshot: string,
  onStale: () => void
): void {
  const recheckDelays = [100, 250, 500];
  for (const delay of recheckDelays) {
    window.setTimeout(() => {
      const currentProps = getProps();
      const currentPropsStr = JSON.stringify(currentProps);
      if (currentPropsStr !== propsSnapshot) {
        onStale();
      }
    }, delay);
  }
}

/** Classes this plugin last wrote on a given scroller, so they can be released
 *  without the view having to carry the list. Keyed on the element rather than
 *  held per view because the element is what outlives the view — Obsidian reuses
 *  one .bases-view for whatever view type replaces this one. */
const appliedCustomClasses = new WeakMap<HTMLElement, string[]>();

/** Diff-apply comma- or space-separated cssclasses to scrollEl. */
export function applyCustomClasses(
  scrollEl: HTMLElement,
  cssclasses: string
): void {
  const previous = appliedCustomClasses.get(scrollEl) ?? [];
  // Whitespace splits as well as commas, matching Obsidian's own space-separated cssclasses frontmatter. Splitting on commas alone made `wide cards` one token, and classList.add throws InvalidCharacterError on whitespace — inside processDataUpdate's async IIFE that throw aborted the render with nothing to catch it, and every later update threw again.
  const customClasses = cssclasses.split(/[\s,]+/).filter(Boolean);

  // Only update if classes changed (prevents unnecessary DOM mutations)
  const classesChanged =
    previous.length !== customClasses.length ||
    !previous.every((cls, i) => cls === customClasses[i]);
  if (!classesChanged) return;

  for (const cls of previous) scrollEl.removeClass(cls);
  // Recorded before the writes, so releaseCustomClasses can always undo every token the loop attempts rather than only those it reached.
  appliedCustomClasses.set(scrollEl, customClasses);
  for (const cls of customClasses) scrollEl.addClass(cls);
}

/** Strip the custom classes this plugin wrote on scrollEl. Without it a Grid's
 *  `cssclasses: wide-cards` keeps restyling the native Table that reuses the
 *  same element. */
export function releaseCustomClasses(scrollEl: HTMLElement): void {
  const previous = appliedCustomClasses.get(scrollEl);
  if (!previous) return;
  for (const cls of previous) scrollEl.removeClass(cls);
  appliedCustomClasses.delete(scrollEl);
}
