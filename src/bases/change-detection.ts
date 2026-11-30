/** Shared render-pipeline logic for Grid and Masonry views: render-hash and
 *  entry-diff computation, the choice of render path an update takes, plus the
 *  DOM-mutating custom-class helpers and the late-config-recheck timer
 *  scheduling. Each path's body stays in the views. */
import { Value, type BasesEntry, type BasesPropertyId } from 'obsidian';
import type {
  DisplaySettings,
  PluginSettings,
  ResolvedSettings,
} from '../types';
import {
  DISPLAY_SETTING_KEYS,
  NON_COLOR_CSS_ONLY_SETTINGS_KEYS,
} from '../constants';
import {
  colorPropertyName,
  VIEW_BACKGROUND_SETTING,
  VIEW_COLOR_SETTINGS,
} from '../core/view-colors';
import { serializeGroupKey } from './utils';

/**
 * Settings that only change CSS custom properties — applied instantly via
 * applyCssOnlySettings() and excluded from the render hash so they never force
 * a full DOM rebuild. Color and shadow-depth keys are derived from
 * VIEW_COLOR_SETTINGS / VIEW_BACKGROUND_SETTING (key, customKey, propertyKey)
 * rather than re-spelled here, so an omission there cannot silently route a
 * color setting through a full render.
 */
export const CSS_ONLY_SETTINGS_KEYS: ReadonlySet<string> = new Set<string>([
  ...NON_COLOR_CSS_ONLY_SETTINGS_KEYS,
  ...[...VIEW_COLOR_SETTINGS, VIEW_BACKGROUND_SETTING].flatMap((setting) =>
    [setting.key, setting.customKey, setting.propertyKey].filter(
      (key): key is NonNullable<typeof key> => key !== undefined
    )
  ),
]);

/**
 * Plugin-level settings that never change card DOM — verified by grep against
 * shared-renderer.ts, card-data.ts and data-transform.ts, the files that build
 * card content. Excluded from the settings hash so toggling one does not force
 * a full re-render of every card.
 */
export const RENDER_INERT_PLUGIN_KEYS: ReadonlySet<string> = new Set<
  keyof PluginSettings
>([
  'fullScreen',
  'disableSidebarSwipe',
  'revealInNotebookNavigator',
  'openRandomFileInNewTab',
  'folderCommands',
]);

/** Every display key as a string — the settings hash filter walks ResolvedSettings' entries by string key. */
const DISPLAY_KEY_SET: ReadonlySet<string> = new Set<string>(
  DISPLAY_SETTING_KEYS
);

/**
 * Display settings a render reads, in DisplaySettings table order. They reach renderHash through its one displayHash component and never settingsHash — see computeRenderHashes.
 */
export const RENDERED_DISPLAY_KEYS: ReadonlySet<string> = new Set<
  keyof DisplaySettings
>([
  'omitFirstLineInTextPreview',
  'listSeparator',
  'hideMissingProperties',
  'hideEmptyProperties',
  'dateFormat',
  'timeFormat',
  'dateTimeFormat',
  'shortenRecentTimestamps',
  'shortenPastTimestamps',
  'disableImageViewer',
  'disableImageNavigation',
  'trimLetterboxBars',
  'coverNavigationMode',
]);

/** RENDERED_DISPLAY_KEYS as typed keys, in the same table order, for reading their values off ResolvedSettings. */
const RENDERED_DISPLAY_KEY_LIST = DISPLAY_SETTING_KEYS.filter((key) =>
  RENDERED_DISPLAY_KEYS.has(key)
);

/** Display settings only the stylesheet reads — display-styles.ts writes them onto the page, and no card DOM changes with them, so they reach no hash at all. */
export const CSS_ONLY_PLUGIN_KEYS: ReadonlySet<string> = new Set(
  DISPLAY_SETTING_KEYS.filter((key) => !RENDERED_DISPLAY_KEYS.has(key))
);

/** Whether any key in `changedKeys` belongs to `keys` — every any-change test below is this against one set. */
function anyKeyIn(
  changedKeys: ReadonlySet<string>,
  keys: ReadonlySet<string>
): boolean {
  for (const key of changedKeys) {
    if (keys.has(key)) return true;
  }
  return false;
}

/** Whether every key in `changedKeys` is render-inert — the plugin-settings
 *  change handler skips its re-render when this is true,
 *  since RENDER_INERT_PLUGIN_KEYS never alters card DOM. */
export function allChangesRenderInert(
  changedKeys: ReadonlySet<keyof PluginSettings>
): boolean {
  // An every-key test, so not anyKeyIn: phrasing it as "no render-affecting key" needs a complement set, which would read a key outside PluginSettings as inert
  for (const key of changedKeys) {
    if (!RENDER_INERT_PLUGIN_KEYS.has(key)) return false;
  }
  return true;
}

/** Whether every key in `changedKeys` is a CSS-only display setting or render-inert, so no render hash can move — the plugin-settings change handler then leaves a hidden view's re-measure to its reveal rather than queueing a full rebuild there. */
export function allChangesCssOnlyOrRenderInert(
  changedKeys: ReadonlySet<keyof PluginSettings>
): boolean {
  // An every-key test, as in allChangesRenderInert
  for (const key of changedKeys) {
    if (!CSS_ONLY_PLUGIN_KEYS.has(key) && !RENDER_INERT_PLUGIN_KEYS.has(key))
      return false;
  }
  return true;
}

/** Whether any key in `changedKeys` is a CSS-only display setting — the plugin-settings change handler then re-measures the text metrics the new styles moved, since no render follows. */
export function anyChangeIsCssOnly(
  changedKeys: ReadonlySet<keyof PluginSettings>
): boolean {
  return anyKeyIn(changedKeys, CSS_ONLY_PLUGIN_KEYS);
}

/** Whether any key in `changedKeys` is a display setting a render reads — the plugin-settings change handler then drops the cached text previews, which the settings hash cannot do for it. */
export function anyChangeIsRenderedDisplay(
  changedKeys: ReadonlySet<keyof PluginSettings>
): boolean {
  return anyKeyIn(changedKeys, RENDERED_DISPLAY_KEYS);
}

/** A base's formula definitions as one order-independent key: each formula's `name` and source text, sorted so reordering formulas in the file moves nothing. A formula edit changes the values Bases hands the view but no file's mtime, so detectEntryChanges never sees it — this key is what does. */
export function formulaDefinitionsKey(
  formulas: Readonly<Record<string, { text?: string } | undefined>> | undefined
): string {
  if (!formulas) return '';
  return Object.entries(formulas)
    .map(([name, formula]) => `${name}\u0001${formula?.text ?? ''}`)
    .sort()
    .join('\0');
}

/** What detectFormulaResultChanges found among the entries Bases rebuilt for a loaded card. */
export interface FormulaResultComparison {
  /** Rebuilt entries whose results differ from the drawn entry's — their cards need a redraw. */
  changed: BasesEntry[];
  /** Rebuilt entries whose results all equal the drawn entry's — their cards can adopt them, so the next update finds the same object and compares nothing. */
  equal: BasesEntry[];
}

/**
 * The new entries whose formula results differ from those of the entry the view last drew for the same path, and those whose results do not.
 *
 * Bases caches each formula's result on the entry object and builds new entry objects only when it re-runs the query — the current file changing for `this`, which a standalone base does on every file open, or a filter edit — or when the note itself changes. So a formula reading `now()`, `today()` or `this` changes its result with no edit and no mtime move, but always on a new entry, and the old entry still holds what the card shows. Native views redraw from the new entry on every update; comparing the two finds the cards where that redraw would show something different.
 *
 * `drawnEntries` holds only the cards in the loaded window: a card past it is built from the current entry when a batch reaches it. `formulaIds` should name only the formulas the cards read, since Bases evaluates a formula on its first read and comparing an unshown one evaluates it for nothing.
 */
export function detectFormulaResultChanges(
  drawnEntries: ReadonlyMap<string, BasesEntry>,
  allEntries: readonly BasesEntry[],
  formulaIds: readonly BasesPropertyId[]
): FormulaResultComparison {
  const comparison: FormulaResultComparison = { changed: [], equal: [] };
  if (formulaIds.length === 0 || drawnEntries.size === 0) return comparison;
  for (const entry of allEntries) {
    const drawn = drawnEntries.get(entry.file.path);
    // Same object: Bases has not rebuilt it, so its cached results are the ones drawn
    if (!drawn || drawn === entry) continue;
    const differs = formulaIds.some(
      (id) => !Value.equals(drawn.getValue(id), entry.getValue(id))
    );
    (differs ? comparison.changed : comparison.equal).push(entry);
  }
  return comparison;
}

export interface RenderHashes {
  settingsHash: string;
  propertySetHash: string;
  /** settingsHash without the property list — neither its order nor its labels, which name the shown set — so a reorder or a property shown or hidden leaves it unchanged. */
  settingsHashExcludingOrder: string;
  renderHash: string;
  /** renderHash without the property order: unchanged across a pure property reorder, moved by any other render input sharing its update. */
  renderHashExcludingOrder: string;
  /** The fold set as serializeCollapsedGroups() writes it. In no render hash: the surgical collapse and expand draw one group's fold without a full render and record that group alone in lastCollapsedHash, which both views compare beside renderHash, so the next note edit keeps the in-place path. */
  collapsedHash: string;
}

/** The fold set as one order-independent string — what computeRenderHashes() returns as collapsedHash and what toggleSerializedFold() writes back for a surgical collapse or expand, so the two always compare like with like. Each key is ended by a null byte rather than joined by one: getCollapseKey() sanitizes control characters out of every key, so the string parses back unambiguously, and a set holding only the empty-string key differs from the empty set. */
export function serializeCollapsedGroups(
  collapsedGroups: ReadonlySet<string>
): string {
  return Array.from(collapsedGroups)
    .sort()
    .map((key) => `${key}\0`)
    .join('');
}

/** `drawn`, a fold set as serializeCollapsedGroups() wrote it, with the one group `collapseKey` folded or unfolded — what a surgical collapse or expand claims. Applied to the claimed set rather than serializing collapsedGroups afresh, so a fold another toggle changed without drawing stays unclaimed. */
export function toggleSerializedFold(
  drawn: string,
  collapseKey: string,
  folded: boolean
): string {
  // Every key ends in a null byte, so the last piece is the empty tail — the only piece when the set is empty
  const keys = new Set(drawn.split('\0').slice(0, -1));
  if (folded) keys.add(collapseKey);
  else keys.delete(collapseKey);
  return serializeCollapsedGroups(keys);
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
  // CardViewShared's count of shuffle-order writes: a reshuffle moves the hash without an O(n) string of every path
  shuffleGeneration: number;
  // Group-by property:direction plus every sort entry's property:direction, from
  // CardViewShared.orderingKey() — unlike sortMethod/groupByProperty below, it carries
  // direction and every sort entry past the first, so it is what lets a direction flip or
  // a secondary-sort change reach a full render (see consumeOrderingChange for the anchor
  // side of this).
  orderingKey: string;
  // From CardViewShared.propertyLabelsKey(): the labels a render prints for property names, read from the base's config.
  propertyLabels: string;
  // From formulaDefinitionsKey(): the base's formula definitions. In renderHash only, never settingsHash, which would reset a deep scroll to the first batch.
  formulasKey: string;
}): RenderHashes {
  const {
    settings,
    visibleProperties,
    sortMethod,
    groupByProperty,
    groupedData,
    collapsedGroups,
    isShuffled,
    shuffleGeneration,
    orderingKey,
    propertyLabels,
    formulasKey,
  } = params;

  // The filter keeps settings that need no full re-render out of the hash — CSS-only ones, which applyCssOnlySettings() (grid-view.ts / masonry-view.ts) applies instantly by naming each setting rather than reading CSS_ONLY_SETTINGS_KEYS, and render-inert plugin keys, which touch no card DOM. It is CSS_ONLY_SETTINGS_KEYS' only reader; RENDER_INERT_PLUGIN_KEYS has a second in allChangesRenderInert(), which lets the plugin-settings listener skip the re-render outright.
  // _displayNameMap is left out too: it names every property present in the view's notes, so a property appearing on or vanishing from any note moved this hash and passed for a settings change, restarting a deep scroll from the first batch. The labels a render actually prints ride in propertyLabels instead.
  // Every display key is left out as well, rendered ones included: one in settingsHash sets settingsChanged, which drops every image outcome and — in any view scrolled past its first batch — resets virtualItemCount and scrollTop to 0 (the "Reset to initial batch if settings changed" block in both views). The rendered ones reach renderHash through displayHash below instead, which re-renders without either.
  const hashableSettings = Object.fromEntries(
    Object.entries(settings).filter(
      ([k]) =>
        !CSS_ONLY_SETTINGS_KEYS.has(k) &&
        !RENDER_INERT_PLUGIN_KEYS.has(k) &&
        !DISPLAY_KEY_SET.has(k) &&
        k !== '_displayNameMap'
    )
  );
  const hashableSettingsJson = JSON.stringify(hashableSettings);
  // Every settingsHash input but the property list, shared by both settings hashes so a new input cannot reach one and miss the other
  const settingsInputsBeyondProperties =
    sortMethod + '\0\0' + (groupByProperty ?? '') + '\0\0' + orderingKey;
  const settingsHash =
    hashableSettingsJson +
    '\0\0' +
    JSON.stringify(visibleProperties) +
    '\0\0' +
    propertyLabels +
    '\0\0' +
    settingsInputsBeyondProperties;
  const propertySetHash = [...visibleProperties].sort().join('\0');
  // What both views' cache drop and batch reset read: neither cached text previews nor images depend on which properties are shown, so the labels stay out with the order. No settings key is order-derived any more — title and subtitle are stored property names, not positions — and the text preview property a hidden property blanks moves the settings JSON itself.
  const settingsHashExcludingOrder =
    hashableSettingsJson + '\0\0' + settingsInputsBeyondProperties;

  // Include sortMethod and group order in hash so sort/group changes trigger updates
  const groupOrderHash = groupedData
    .map((g) => (g.hasKey() ? (serializeGroupKey(g.key) ?? '') : ''))
    .join('\0');
  const displayHash = JSON.stringify(
    RENDERED_DISPLAY_KEY_LIST.map((key) => settings[key])
  );
  // Color dropdowns and their property keys are CSS-only, but the per-card colors a Property dropdown produces are resolved in data-transform, which only the full render runs: one colorPropertyName() token per setting, the rule groupColorPropertyReads() builds the card data's reads from, moves renderHash on entering, leaving or re-pointing property mode, while a color edit that changes neither still moves nothing.
  // Kept out of settingsHash like displayHash: a settings change drops the text preview and image caches and, past the first batch, resets virtualItemCount and scrollTop, and a card's color depends on none of them.
  const colorPropertyHash = JSON.stringify(
    VIEW_COLOR_SETTINGS.map((setting) => colorPropertyName(setting, settings))
  );
  // Every renderHash input settingsHash does not already carry. None is the property order, so it is shared by renderHash and renderHashExcludingOrder alike.
  const renderInputsBeyondSettings =
    groupOrderHash +
    '\0\0' +
    displayHash +
    '\0\0' +
    colorPropertyHash +
    '\0\0' +
    formulasKey +
    '\0\0' +
    String(isShuffled) +
    '\0\0' +
    String(shuffleGeneration);
  // groupByProperty, sortMethod, and visibleProperties are already inside settingsHash — not re-appended.
  // Entry paths/mtimes are deliberately absent: detectEntryChanges() is the sole
  // authority on entry churn, and building an O(n) string here every update cycle
  // duplicated that work for nothing.
  const renderHash = settingsHash + '\0\0' + renderInputsBeyondSettings;
  // What both views' property reorder fast path compares: updatePropertyOrder redraws only property rows, so it may run only when the order is the one render input that moved. The labels ride here though settingsHashExcludingOrder leaves them out: a rename sharing an update with a reorder must keep it off that path.
  const renderHashExcludingOrder =
    settingsHashExcludingOrder +
    '\0\0' +
    propertyLabels +
    '\0\0' +
    renderInputsBeyondSettings;

  return {
    settingsHash,
    propertySetHash,
    settingsHashExcludingOrder,
    renderHash,
    renderHashExcludingOrder,
    collapsedHash: serializeCollapsedGroups(collapsedGroups),
  };
}

export interface EntryChanges {
  /** Paths whose mtime moved. The views add formula-result changes to this set afterwards, so read the mtime changes alone from movedMtimes. */
  changedPaths: Set<string>;
  /** The new mtime of every path whose mtime moved — what applyMovedMtimes writes back. */
  movedMtimes: Map<string, number>;
  pathsUnchanged: boolean;
  /** Implies pathsUnchanged: same length, same path at every index. */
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
  const movedMtimes = new Map<string, number>();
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
      movedMtimes.set(path, entry.file.stat.mtime);
    }
    if (orderUnchanged && lastKeys.next().value !== path)
      orderUnchanged = false;
  }

  return { changedPaths, movedMtimes, pathsUnchanged, orderUnchanged };
}

/** Clear + refill lastMtimes in allEntries order — insertion order feeds the
 *  next render's orderUnchanged check. Only needed when the path set or the
 *  order changed; otherwise applyMovedMtimes does the same work in place. */
export function commitMtimes(
  allEntries: BasesEntry[],
  lastMtimes: Map<string, number>
): void {
  lastMtimes.clear();
  for (const entry of allEntries) {
    lastMtimes.set(entry.file.path, entry.file.stat.mtime);
  }
}

/** Write the moved mtimes onto lastMtimes in place, for an update that kept every path in its position — set() on an existing key keeps its insertion position, so the order the next orderUnchanged check reads survives without commitMtimes' clear and refill. */
export function applyMovedMtimes(
  movedMtimes: ReadonlyMap<string, number>,
  lastMtimes: Map<string, number>
): void {
  for (const [path, mtime] of movedMtimes) lastMtimes.set(path, mtime);
}

/** Paths of the previous cards that left their place in the order, which no scroll anchor may land on: every card the update removed, and every surviving card outside the longest run that kept its previous relative order. A note added or removed, or one card moved, leaves the rest in this run, so they stay valid scroll anchors even when their content changed.
 *  Pass the previous render's order (lastMtimes' keys) before commitMtimes replaces it. */
export function findMovedPaths(
  previousOrder: Iterable<string>,
  allEntries: readonly BasesEntry[]
): Set<string> {
  const previousRank = new Map<string, number>();
  // Kept by rank, since previousOrder may be a one-shot iterator: the removed cards are read back from it below
  const previousPaths: string[] = [];
  for (const path of previousOrder) {
    previousRank.set(path, previousPaths.length);
    previousPaths.push(path);
  }
  const survived = new Uint8Array(previousPaths.length);
  const survivorPaths: string[] = [];
  const survivorRanks: number[] = [];
  for (const entry of allEntries) {
    const survivorRank = previousRank.get(entry.file.path);
    if (survivorRank === undefined) continue;
    survived[survivorRank] = 1;
    survivorPaths.push(entry.file.path);
    survivorRanks.push(survivorRank);
  }
  // Longest increasing run of previous ranks by patience sorting, O(n log n): tails[k] indexes the smallest last rank of any increasing run of length k + 1
  const tails: number[] = [];
  const predecessor: number[] = [];
  for (let i = 0; i < survivorRanks.length; i++) {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (survivorRanks[tails[middle]] < survivorRanks[i]) low = middle + 1;
      else high = middle;
    }
    predecessor.push(low > 0 ? tails[low - 1] : -1);
    tails[low] = i;
  }
  const kept = new Set<number>();
  for (
    let i = tails.length > 0 ? tails[tails.length - 1] : -1;
    i !== -1;
    i = predecessor[i]
  ) {
    kept.add(i);
  }
  const movedPaths = new Set<string>();
  for (let i = 0; i < survivorPaths.length; i++) {
    if (!kept.has(i)) movedPaths.add(survivorPaths[i]);
  }
  // A removed card is still in the previous render's items, so getScrollAnchor would pick it and then find it nowhere in the new entries
  for (let r = 0; r < previousPaths.length; r++) {
    if (!survived[r]) movedPaths.add(previousPaths[r]);
  }
  return movedPaths;
}

/** The path an update takes, in the order chooseRenderPath tests them: the early return, the in-place content update, the property reorder fast path, or the full render. */
export type RenderPath = 'skip' | 'in-place' | 'reorder' | 'full';

/** What chooseRenderPath reads — comparisons each view has already made against the claims of its last full render or property reorder (`renderState.last*`). */
export interface RenderPathInputs {
  /** renderHash equals lastRenderHash. */
  hashUnchanged: boolean;
  /** renderHashExcludingOrder equals lastRenderHashExcludingOrder, which invalidateRender() clears. */
  hashExcludingOrderUnchanged: boolean;
  /** collapsedHash equals lastCollapsedHash. The fold set rides in no render hash, since a surgical collapse or expand draws it without a full render, and every path short of the full render keeps the drawn groups, so each requires it. */
  foldSetDrawn: boolean;
  /** changedPaths is non-empty, read after addFormulaResultChanges so a formula result that moved with no edit counts. */
  hasChangedPaths: boolean;
  /** detectEntryChanges' orderUnchanged: the same path at every index, which implies the same path set. */
  orderUnchanged: boolean;
  /** The view's card container holds drawn children. */
  containerHasChildren: boolean;
  /** settingsHash moved from lastSettingsHash; false before the first claim. */
  settingsChanged: boolean;
  /** propertySetHash equals lastPropertySetHash; false before the first claim. */
  propertySetUnchanged: boolean;
  /** The resolved invertPairingForProperty setting names a property, so pairing depends on position. */
  invertPairingForProperty: boolean;
  /** formulaDefinitionsKey() moved from lastFormulasKey; false before the first full render. */
  formulasChanged: boolean;
  /** The view's changedCardsKeepGroups() for this update. Called only once every other in-place term holds, since it walks the loaded cards. */
  changedCardsKeepGroups: () => boolean;
}

/** Which path an update takes — the one decision both views' processDataUpdate switch on, with each path's body left in the view. */
export function chooseRenderPath(i: RenderPathInputs): RenderPath {
  // Nothing the cards show moved. Entry churn feeds no render hash, so the entry terms are tested directly — detectEntryChanges is the only thing that sees it.
  if (
    i.hashUnchanged &&
    i.foldSetDrawn &&
    i.orderUnchanged &&
    !i.hasChangedPaths &&
    i.containerHasChildren
  ) {
    return 'skip';
  }
  // Only content moved, not paths, settings or order: redraw the changed cards in place. Any other render hash movement — a forced full render, a shuffle, a display setting — needs the full render even when a note edit shares its update, and so do a fold set not drawn and a card whose group the edit changed.
  if (
    i.hasChangedPaths &&
    i.hashUnchanged &&
    i.foldSetDrawn &&
    !i.settingsChanged &&
    !i.formulasChanged &&
    i.orderUnchanged &&
    i.changedCardsKeepGroups()
  ) {
    return 'in-place';
  }
  // The property order is the one render input that moved. Card heights are invariant under a reorder, so neither a full render nor a layout pass is needed.
  // Compared on renderHashExcludingOrder, not the order-excluding settings hash: updatePropertyOrder redraws only the property rows of mounted cards and then claims renderHash, so any other input sharing the update — a display setting, a Property color, a shuffle, a group order change — would be lost. A title or subtitle property change needs no term of its own: both ride in renderHashExcludingOrder.
  // invertPairingForProperty makes pairing position-dependent.
  // orderUnchanged, not just the path set: updatePropertyOrder keeps the cards where they are, and commitMtimes has already recorded a new entry order. A forced full render (popout move, fold-all, hidden replay) needs no term of its own: invalidateRender() cleared lastRenderHashExcludingOrder, so the comparison fails. A fold set not drawn does, since collapsedHash rides in no render hash.
  if (
    i.settingsChanged &&
    i.propertySetUnchanged &&
    !i.invertPairingForProperty &&
    i.orderUnchanged &&
    !i.hasChangedPaths &&
    !i.formulasChanged &&
    i.foldSetDrawn &&
    i.hashExcludingOrderUnchanged
  ) {
    return 'reorder';
  }
  return 'full';
}

/** Pending recheck timer ids per caller. Scoped by owner so a burst of no-op
 *  updates cannot stack timers without bound, and so a torn-down view's
 *  onStale cannot fire up to 500ms after unload — see cancelLateConfigRechecks. */
const pendingLateConfigRechecks = new WeakMap<object, number[]>();

/** Obsidian may fire onDataUpdated before config.getOrder() settles — re-check
 *  at 100/250/500ms and retrigger when the property order actually changed.
 *  `owner` identifies the calling view: scheduling again for the same owner
 *  cancels its previous trio first, and `cancelLateConfigRechecks(owner)`
 *  drops them on unload. */
export function scheduleLateConfigRechecks(
  owner: object,
  getProps: () => string[],
  propsSnapshot: string,
  onStale: () => void
): void {
  cancelLateConfigRechecks(owner);
  const recheckDelays = [100, 250, 500];
  const ids = recheckDelays.map((delay) =>
    window.setTimeout(() => {
      const currentProps = getProps();
      const currentPropsStr = JSON.stringify(currentProps);
      if (currentPropsStr !== propsSnapshot) {
        onStale();
      }
    }, delay)
  );
  pendingLateConfigRechecks.set(owner, ids);
}

/** Cancel any late-config-recheck timers still pending for `owner`. Call from
 *  onunload — without it a view torn down mid-window can still have onStale
 *  call processDataUpdate() on it up to 500ms later. */
export function cancelLateConfigRechecks(owner: object): void {
  const ids = pendingLateConfigRechecks.get(owner);
  if (!ids) return;
  for (const id of ids) window.clearTimeout(id);
  pendingLateConfigRechecks.delete(owner);
}

/** Classes this plugin last wrote on a given scroller, so they can be released
 *  without the view having to carry the list. Keyed on the element rather than
 *  held per view because the element is what outlives the view — Obsidian reuses
 *  one .bases-view for whatever view type replaces this one. */
const appliedCustomClasses = new WeakMap<HTMLElement, string[]>();

/** Diff-apply the comma- or space-separated CSS classes setting to scrollEl. */
export function applyCustomClasses(
  scrollEl: HTMLElement,
  cssClasses: string
): void {
  const previous = appliedCustomClasses.get(scrollEl) ?? [];
  // Whitespace splits as well as commas, matching Obsidian's own space-separated cssclasses frontmatter. Splitting on commas alone made `wide cards` one token, and classList.add throws InvalidCharacterError on whitespace — inside processDataUpdate's async IIFE that throw aborted the render with nothing to catch it, and every later update threw again.
  const customClasses = cssClasses.split(/[\s,]+/).filter(Boolean);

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
 *  `cssClasses: wide-cards` keeps restyling the native Table that reuses the
 *  same element. */
export function releaseCustomClasses(scrollEl: HTMLElement): void {
  const previous = appliedCustomClasses.get(scrollEl);
  if (!previous) return;
  for (const cls of previous) scrollEl.removeClass(cls);
  appliedCustomClasses.delete(scrollEl);
}
