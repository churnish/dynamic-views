/**
 * Data transformation utilities
 * Converts Bases entries into normalized CardData format
 */

import {
  HTMLValue,
  TFile,
  getLinkpath,
  type App,
  type BasesEntry,
  type MetadataCache,
  type Reference,
} from 'obsidian';
import type { CardData } from './card-data';
import type { ImageOutcome, ResolvedSettings } from '../types';
import {
  getAllPropertyValues,
  getBasesPropertyValue,
  getFirstBasesPropertyValue,
} from './property-extraction';
import { getFirstImageCandidate } from './content-loader';
import { readHtmlValueText, toInlineValueMarker } from './inline-value-marker';
import { MARKER_SENTINEL } from './constants';
import { isCssColor } from './css-color';
import { resolveVisualValue } from './visual-value';
import {
  colorPropertyName,
  colorPropertyVar,
  VIEW_COLOR_SETTINGS,
} from './view-colors';
import {
  isCheckboxProperty,
  splitPropertyNames,
  stripNotePrefix,
  toDisplayName,
  toSyntaxName,
} from './property-display';
import { hasUriScheme, isDangerousUrl } from '../utils/link-parser';
import {
  formatTimestamp,
  extractTimestamp,
  isTimestampProperty,
  type TimestampFormatSettings,
} from './render-utils';
import {
  isCreatedTimeProperty,
  isFileBacklinksProperty,
  isFileEmbedsProperty,
  isFileLinksProperty,
  isFileProperty,
  isFolderProperty,
  isModifiedTimeProperty,
  isPathProperty,
  isTagProperty,
  resolveCreatedTimeProperty,
  resolveModifiedTimeProperty,
} from './property-helpers';

/** Validate if a string is a valid URI. Blocks dangerous schemes (javascript:, data:, vbscript:). */
function isValidUri(value: string): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (isDangerousUrl(trimmed)) return false;
  if (trimmed.length < 5 || trimmed.length > 2048) return false;
  if (!trimmed.includes('://')) return false;
  const uriPattern = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/.+$/;
  return uriPattern.test(trimmed);
}

/** The list marker the renderer draws as items with separators. */
function toListMarker(items: readonly string[]): string {
  return MARKER_SENTINEL + JSON.stringify({ type: 'array', items });
}

/** `text` with every `MARKER_SENTINEL` removed, so a note's plain text can never pass for a marker. */
function stripMarkerSentinel(text: string): string {
  return text.includes(MARKER_SENTINEL)
    ? text.split(MARKER_SENTINEL).join('')
    : text;
}

/**
 * What a value an `image()`, `icon()` or `html()` function made resolves to, or undefined for any other value, which the caller reads on.
 *
 * An `html()` value resolves to its plain text when `htmlAsPlainText` is set (`''` when it holds none), and otherwise to a marker, or to null when it holds neither text nor media, so its raw markup never prints.
 */
function resolveFunctionValue(
  value: unknown,
  htmlAsPlainText: boolean
): string | null | undefined {
  if (htmlAsPlainText && value instanceof HTMLValue) {
    return stripMarkerSentinel(readHtmlValueText(value));
  }
  const marker = toInlineValueMarker(value);
  if (marker) return marker;
  if (value instanceof HTMLValue) return null;
  return undefined;
}

/**
 * Resolve file.links or file.embeds property from metadataCache
 * Shared helper for resolving file link properties
 */
function resolveFileLinksProperty(
  app: App,
  filePath: string,
  type: 'links' | 'embeds'
): string | null {
  const file = app.vault.getAbstractFileByPath(filePath);
  if (!(file instanceof TFile)) return null;

  const cache = app.metadataCache.getFileCache(file);
  const source = type === 'links' ? cache?.links : cache?.embeds;
  const items = (source || [])
    .filter((l) => typeof l.link === 'string' && l.link.trim() !== '')
    .map((l) => `[[${l.link}]]`);

  return items.length === 0 ? null : toListMarker(items);
}

/** `MetadataCache.iterateAllRefs` (undocumented API, app.js 1.14.2): one callback per frontmatter link, link and embed in every Markdown file, then per reference in every canvas — the walk `getBacklinksForFile` makes to answer for a single file. Declared here, not in the shared augments, because only the backlink index reads it. */
interface MetadataCacheWithRefWalk extends MetadataCache {
  iterateAllRefs(
    callback: (sourcePath: string, reference: Reference) => void
  ): void;
}

/** Each linked file's backlink sources, in the order `getBacklinksForFile` reports them. */
type BacklinkIndex = Map<TFile, Set<string>>;

/**
 * Every file's backlink sources, from one walk of the vault's references.
 *
 * The walk and the per-reference resolution are `getBacklinksForFile`'s own, so each file gets the same sources in the same order, canvas references included. Not `resolvedLinks`: it orders sources by when each was resolved rather than by this walk, and lags an edit until its resolver queue drains.
 */
function buildBacklinkIndex(app: App): BacklinkIndex {
  const metadataCache = app.metadataCache as MetadataCacheWithRefWalk;
  const index: BacklinkIndex = new Map();
  metadataCache.iterateAllRefs((sourcePath, reference) => {
    const target = metadataCache.getFirstLinkpathDest(
      getLinkpath(reference.link),
      sourcePath
    );
    if (!target) return;
    let sources = index.get(target);
    if (!sources) {
      sources = new Set();
      index.set(target, sources);
    }
    sources.add(sourcePath);
  });
  return index;
}

/** A batch's backlink index, built by the first card that reads it, so a batch showing no backlinks never walks the vault. */
type BacklinkIndexSource = (app: App) => BacklinkIndex;

function createBacklinkIndexSource(): BacklinkIndexSource {
  let index: BacklinkIndex | null = null;
  return (app) => (index ??= buildBacklinkIndex(app));
}

/** Resolve file.backlinks property from the batch's backlink index: the files that link TO this one. */
function resolveFileBacklinksProperty(
  app: App,
  filePath: string,
  backlinks: BacklinkIndexSource
): string | null {
  const file = app.vault.getAbstractFileByPath(filePath);
  if (!(file instanceof TFile)) return null;

  const sources = backlinks(app).get(file);
  if (!sources) return null;

  const items: string[] = [];
  for (const sourcePath of sources) {
    // Basename only — matches native Bases table column display
    const name = sourcePath.replace(/\.md$/, '').split('/').pop() || sourcePath;
    items.push(`[[${name}]]`);
  }

  return items.length === 0 ? null : toListMarker(items);
}

/**
 * Strip leading hash (#) from tag strings
 * @param tags Array of tag strings
 * @returns Array with hashes removed
 */
function stripTagHashes(tags: string[]): string[] {
  return tags.map((tag) => tag.replace(/^#/, ''));
}

/** One tag property's values with their hashes stripped, read the same way for `note.tags` and `file.tags`. Empty when the property holds none. */
function readTagValues(
  entry: BasesEntry,
  propertyId: 'note.tags' | 'file.tags'
): string[] {
  // Bases getValue can throw on malformed property data (e.g. null in tags array)
  try {
    const value = entry.getValue(propertyId) as { data?: unknown } | null;
    if (!value || value.data == null) return [];
    const tagData = value.data;
    const rawTags = Array.isArray(tagData)
      ? tagData
          .map((t: unknown) => {
            if (t && typeof t === 'object' && 'data' in t) {
              return String(t.data);
            }
            return typeof t === 'string' || typeof t === 'number'
              ? String(t)
              : '';
          })
          .filter((t) => t)
      : typeof tagData === 'string' || typeof tagData === 'number'
        ? [String(tagData)]
        : [];
    return stripTagHashes(rawTags);
  } catch {
    // Obsidian's getValue can throw when tag data contains null values
    return [];
  }
}

/** The single substitution smart timestamps perform for one sort: every known
 *  name form of the timestamp NOT being sorted by, plus the property name they
 *  all collapse to. Held apart from both entry points so the row list and a
 *  lone title or subtitle resolve it identically. */
interface SmartTimestampSwap {
  targetProperty: string;
  replaceForms: Set<string>;
  createdForms: Set<string>;
  modifiedForms: Set<string>;
}

/**
 * Resolve the swap smart timestamps would perform, or null when there is
 * nothing to act on: the feature is off, or the sort is by neither timestamp.
 * An empty timestamp setting stands for the file's own timestamp.
 */
function resolveSmartTimestampSwap(
  sortMethod: string,
  settings: ResolvedSettings
): SmartTimestampSwap | null {
  // Only apply if smart timestamp is enabled
  if (!settings.matchTimestampToSortOrder) {
    return null;
  }

  const createdProp = resolveCreatedTimeProperty(settings.createdTimeProperty);
  const modifiedProp = resolveModifiedTimeProperty(
    settings.modifiedTimeProperty
  );
  const createdStripped = stripNotePrefix(createdProp);
  const modifiedStripped = stripNotePrefix(modifiedProp);

  // Collect all known name forms for each timestamp.
  // Bases getOrder() uses the "note." prefix for YAML properties, getSortMethod() the sorted property's id (file.mtime, note.created), and a setting holds either spelling, or resolves to the file's own id (file.mtime) when empty.
  const createdForms = new Set([
    createdProp,
    createdStripped,
    'note.' + createdProp,
    'note.' + createdStripped,
    toDisplayName(createdStripped),
    toSyntaxName(createdStripped),
  ]);
  const modifiedForms = new Set([
    modifiedProp,
    modifiedStripped,
    'note.' + modifiedProp,
    'note.' + modifiedStripped,
    toDisplayName(modifiedStripped),
    toSyntaxName(modifiedStripped),
  ]);

  const sortingByCtime = [...createdForms].some((f) =>
    sortMethod.startsWith(f + '-')
  );

  const sortingByMtime = [...modifiedForms].some((f) =>
    sortMethod.startsWith(f + '-')
  );

  if (!sortingByCtime && !sortingByMtime) {
    return null;
  }

  return {
    // Replace the non-sort timestamp with the sort timestamp
    targetProperty: sortingByCtime ? createdProp : modifiedProp,
    replaceForms: sortingByCtime ? modifiedForms : createdForms,
    createdForms,
    modifiedForms,
  };
}

/** `property` under an already resolved swap: the sorted timestamp when it names the other one, else unchanged — so a caller holding a swap never resolves it again. */
function swapTimestampProperty(
  property: string,
  swap: SmartTimestampSwap
): string {
  return swap.replaceForms.has(property) ? swap.targetProperty : property;
}

/**
 * The title and subtitle properties after substitution, resolved together.
 *
 * The pair has to be resolved as a pair, not one at a time. Substituting either
 * in isolation can land it on the property the other already holds — a title on
 * created beside a subtitle on modified, sorted by modified, gives two rows
 * showing the modified date. Role de-duplication cannot prevent it: that runs in
 * `readBasesSettings` against the STORED values, and this substitution happens
 * afterwards.
 *
 * The guard is `applySmartTimestamp`'s own rule, applied to the pair rather than
 * to the row list: when the two between them already name both timestamps, the
 * user can see both dates already and there is nothing for a substitution to
 * reveal — so neither moves.
 */
export function smartTimestampForTitlePair(
  titleProperty: string,
  subtitleProperty: string,
  sortMethod: string,
  settings: ResolvedSettings
): { titleProperty: string; subtitleProperty: string } {
  const swap = resolveSmartTimestampSwap(sortMethod, settings);
  if (!swap) return { titleProperty, subtitleProperty };

  const namesBoth =
    [titleProperty, subtitleProperty].some((p) => swap.createdForms.has(p)) &&
    [titleProperty, subtitleProperty].some((p) => swap.modifiedForms.has(p));
  if (namesBoth) return { titleProperty, subtitleProperty };

  return {
    titleProperty: swapTimestampProperty(titleProperty, swap),
    subtitleProperty: swapTimestampProperty(subtitleProperty, swap),
  };
}

/**
 * Apply smart timestamp logic to properties
 * If sorting by created/modified time, automatically show that timestamp
 * (unless both are already shown)
 */
export function applySmartTimestamp(
  props: string[],
  sortMethod: string,
  settings: ResolvedSettings
): string[] {
  const swap = resolveSmartTimestampSwap(sortMethod, settings);
  if (!swap) {
    return props;
  }

  const hasCreated = props.some((p) => swap.createdForms.has(p));
  const hasModified = props.some((p) => swap.modifiedForms.has(p));

  if (hasCreated && hasModified) {
    return props;
  }

  return props.map((prop) => swapTimestampProperty(prop, swap));
}

/**
 * Resolve timestamp property to formatted string
 * Shared by title, text preview, and property display
 * @param format - The date, time and shortening settings the timestamp prints with
 * @param styled - Apply the recent/past shortening rules (for styled property display)
 */
export function resolveTimestampProperty(
  propertyName: string,
  ctime: number,
  mtime: number,
  format: TimestampFormatSettings,
  styled: boolean = false
): string | null {
  if (!propertyName) return null;

  const prop = propertyName.trim();

  // The file's own timestamps only: a Created or Modified time setting naming a note property falls through to the caller's Bases read of that property's own value
  if (isCreatedTimeProperty(prop)) {
    return formatTimestamp(ctime, format, false, styled);
  }
  if (isModifiedTimeProperty(prop)) {
    return formatTimestamp(mtime, format, false, styled);
  }

  return null;
}

/**
 * Resolve the title Bases would show for a card: the first non-empty value
 * across the title property list, trying the timestamp shortcut first, then a
 * Bases DateValue, then an array join, then a scalar, for each property in
 * turn. Empty when the list is empty or every candidate resolves to nothing.
 *
 * Shared by `basesEntryToCardData` and `loadContentForEntries`'s first-line
 * comparison so the rendered title and the "does the first line already match
 * the title" check can never disagree.
 *
 * @param titleProperties - `titleProperty` through `splitPropertyNames`, split
 *   once per batch by the caller.
 */
export function resolveCardTitle(
  app: App,
  entry: BasesEntry,
  titleProperties: readonly string[],
  ctime: number,
  mtime: number,
  settings: ResolvedSettings
): string {
  for (const prop of titleProperties) {
    // Try timestamp property first
    const specialValue = resolveTimestampProperty(prop, ctime, mtime, settings);
    if (specialValue) return specialValue;

    // Try regular property via Bases API
    const titleValue = getBasesPropertyValue(app, entry, prop);

    // Bases DateValue objects carry .date/.time and no .data, so they must be
    // read here or a date-typed title falls through the .data checks below and
    // renders empty
    const timestampData = extractTimestamp(titleValue);
    if (timestampData) {
      return formatTimestamp(
        timestampData.timestamp,
        settings,
        timestampData.isDateOnly,
        isTimestampProperty(prop, settings)
      );
    }

    const titleData = (titleValue as { data?: unknown } | null)?.data;
    if (Array.isArray(titleData) && titleData.length > 0) {
      return titleData.map(String).join(', ');
    }
    if (
      titleData != null &&
      titleData !== '' &&
      (typeof titleData === 'string' || typeof titleData === 'number')
    ) {
      return String(titleData);
    }
  }

  return '';
}

/** One property the color settings on Property read, with the per-card variable of every setting that reads it. */
interface ColorPropertyRead {
  propertyName: string;
  variables: readonly string[];
}

/** The batch's color property reads, grouped by property so settings sharing one read it once per card. Empty in the common case, where no setting reads `property`. */
function groupColorPropertyReads(
  settings: ResolvedSettings
): ColorPropertyRead[] {
  const variablesByProperty = new Map<string, string[]>();
  for (const setting of VIEW_COLOR_SETTINGS) {
    const propertyName = colorPropertyName(setting, settings);
    if (!propertyName) continue;
    const variables = variablesByProperty.get(propertyName);
    if (variables) variables.push(colorPropertyVar(setting));
    else variablesByProperty.set(propertyName, [colorPropertyVar(setting)]);
  }
  return Array.from(variablesByProperty, ([propertyName, variables]) => ({
    propertyName,
    variables,
  }));
}

/**
 * Per-card color overrides for every dropdown currently reading `property`.
 *
 * Deliberately the same chain the image path runs — `getAllPropertyValues`
 * for the raw values, `getFirstImageCandidate` for the one that decides, and
 * `isCssColor` to judge it — so a value that paints a color cover cannot fail
 * to paint a color title. Only a plain value counts, as on the image path,
 * where a Bases function decides the kind: `html("red")` and `icon("wheat")`
 * never color a card. A property holding anything else contributes nothing,
 * so the card gets no marker and the view's fallback preset paints it.
 *
 * Returns undefined rather than an empty object so the common case allocates
 * nothing: this runs once per card on every full render.
 *
 * @param dateFormat - The view's resolved settings, which the reader formats a date with
 */
function resolveColorOverrides(
  app: App,
  entry: BasesEntry,
  reads: readonly ColorPropertyRead[],
  dateFormat: TimestampFormatSettings
): Record<string, string> | undefined {
  let overrides: Record<string, string> | undefined;

  for (const { propertyName, variables } of reads) {
    const candidate = getFirstImageCandidate(
      getAllPropertyValues(app, entry, propertyName, dateFormat)
    );
    if (candidate?.type !== null || !isCssColor(candidate.text)) continue;

    overrides ??= {};
    for (const variable of variables) overrides[variable] = candidate.text;
  }

  return overrides;
}

/**
 * Everything `basesEntryToCardData` derives from the settings, the sort and the
 * view's property order rather than from the entry — identical for every card in
 * a batch, so built once per batch by `createCardDataContext`.
 */
export interface CardDataContext {
  settings: ResolvedSettings;
  /** The title property list, in fallback order. */
  titleProperties: readonly string[];
  /** The property rows after the smart timestamp swap, de-duplicated. */
  rowProperties: readonly string[];
  /** The subtitle property list after the smart timestamp swap, in fallback order. */
  subtitleProperties: readonly string[];
  /** The URL property list, in fallback order. */
  urlProperties: readonly string[];
  /** Whether a row or the subtitle can show tags, so tag values are read at all. */
  needsTags: boolean;
  /** The batch's backlink index: one vault walk for every card that shows `file.backlinks`, where `getBacklinksForFile` walked it once per card. */
  backlinks: BacklinkIndexSource;
  /** Each property the color settings on Property read, once, with every setting's variable it feeds. */
  colorPropertyReads: readonly ColorPropertyRead[];
}

/** Derive a batch's `CardDataContext` — every list split and the smart timestamp swap resolved once, not once per card. */
export function createCardDataContext(
  settings: ResolvedSettings,
  sortMethod: string,
  visibleProperties: readonly string[]
): CardDataContext {
  // Resolve properties from config.getOrder() visible list. No leading slice:
  // the title and subtitle name their own properties now, and dropping their
  // rows is getPropertiesRenderedElsewhere's job, downstream of here.

  // Include subtitle properties for smart timestamp check
  const subtitlePropsList = splitPropertyNames(settings.subtitleProperty);

  // Apply smart timestamp logic (includes subtitle fallbacks)
  const props = applySmartTimestamp(
    [...visibleProperties, ...subtitlePropsList],
    sortMethod,
    settings
  );

  // Deduplicate (earlier properties take priority)
  const seen = new Set<string>();
  const rowProperties = props
    .slice(0, visibleProperties.length)
    .filter((prop) => {
      if (!prop || prop === '') return false;
      if (seen.has(prop)) return false;
      seen.add(prop);
      return true;
    });

  return {
    settings,
    titleProperties: splitPropertyNames(settings.titleProperty),
    rowProperties,
    // Extract processed subtitle props back out
    subtitleProperties: props.slice(visibleProperties.length),
    urlProperties: splitPropertyNames(settings.urlProperty),
    // Only fetch tags when needed for display or subtitle
    needsTags:
      visibleProperties.some(isTagProperty) ||
      isTagProperty(settings.subtitleProperty),
    backlinks: createBacklinkIndexSource(),
    colorPropertyReads: groupColorPropertyReads(settings),
  };
}

/**
 * Transform Bases entry into CardData
 * Handles Bases-specific API (entry.getValue(), entry.file.path, etc.)
 */
export function basesEntryToCardData(
  app: App,
  entry: BasesEntry,
  context: CardDataContext,
  textPreview?: string,
  imageUrl?: string | string[],
  imageColor?: string,
  imageIcon?: string,
  imageEmoji?: string,
  imageHtml?: string
): CardData {
  const { settings } = context;

  // Use file.basename directly (file name without extension)
  const fileName = entry.file.basename || entry.file.name;

  // Get folder path (without filename)
  const path = entry.file.path;
  const folderPath = path.split('/').slice(0, -1).join('/');

  // Get timestamps - needed for special property resolution
  const ctime = entry.file.stat.ctime;
  const mtime = entry.file.stat.mtime;

  // Get title from property (first available from the title list); empty when
  // the property is unset or every candidate resolves to nothing
  const title = resolveCardTitle(
    app,
    entry,
    context.titleProperties,
    ctime,
    mtime,
    settings
  );

  const yamlTags = context.needsTags ? readTagValues(entry, 'note.tags') : [];
  const tags = context.needsTags ? readTagValues(entry, 'file.tags') : [];

  // Create initial card data
  const cardData: CardData = {
    path,
    name: fileName,
    title,
    tags,
    yamlTags,
    ctime,
    mtime,
    folderPath,
    textPreview,
    imageUrl,
    imageColor,
    imageIcon,
    imageEmoji,
    imageHtml,
    properties: [],
  };

  // The same two-step the image and color paths run, so a list yields its
  // first non-empty entry and nothing else is tried — walking on to the first
  // *valid* entry would make this disagree with the color path on one value.
  if (settings.iconProperty) {
    // The image property's resolver, so both accept the same values in the same order
    const visual = resolveVisualValue(
      getFirstImageCandidate(
        getAllPropertyValues(app, entry, settings.iconProperty, settings)
      )
    );
    switch (visual?.kind) {
      case 'color':
        cardData.iconSwatch = visual.value;
        break;
      case 'icon':
        cardData.icon = visual.value;
        break;
      case 'image':
        cardData.iconImage = visual.value;
        break;
      // Any text that is not a link or URL, kept whole with its first glyph: the renderer draws the whole text at Top and Title and the first glyph at Left
      case 'text':
        cardData.iconText = { text: visual.value, lead: visual.lead };
        break;
      // The raw HTML, drawn as formatted text without media at Top and Title, and as its text's first glyph at Left
      case 'html':
        cardData.iconHtml = visual.value;
        break;
    }
  }

  const colorOverrides = resolveColorOverrides(
    app,
    entry,
    context.colorPropertyReads,
    settings
  );
  if (colorOverrides) cardData.colorOverrides = colorOverrides;

  cardData.properties = context.rowProperties.map((prop) => {
    const meta: { isDate?: boolean } = {};
    const value = resolveBasesProperty(
      app,
      prop,
      entry,
      cardData,
      settings,
      meta,
      context.backlinks
    );
    return { name: prop, value, isDate: meta.isDate === true };
  });

  // Resolve subtitle property (supports comma-separated list).
  // File timestamps are not special-cased here: resolveFileProperty already formats
  // them, so one resolution path covers every property type the subtitle can hold.
  for (const prop of context.subtitleProperties) {
    const meta: { isDate?: boolean } = {};
    const resolved = resolveBasesProperty(
      app,
      prop,
      entry,
      cardData,
      settings,
      meta,
      context.backlinks,
      true
    );
    if (resolved !== null && resolved !== '') {
      // Marker strings (tags, array JSON) are passed through untouched so the
      // renderer rebuilds pills and list separators exactly as it does for rows
      cardData.subtitle = resolved;
      cardData.subtitleIsDate = meta.isDate === true;
      break;
    }
  }

  // Resolve URL property
  if (context.urlProperties.length > 0) {
    const urlValue = getFirstBasesPropertyValue(
      app,
      entry,
      context.urlProperties
    );

    if (urlValue && typeof urlValue === 'object' && 'data' in urlValue) {
      let urlData = urlValue.data;
      if (Array.isArray(urlData)) {
        urlData = urlData.find((v): v is string => typeof v === 'string');
      }

      if (typeof urlData === 'string') {
        cardData.urlValue = urlData;
        cardData.hasValidUrl = isValidUri(urlData);
      }
    }
  }

  return cardData;
}

/**
 * Batch transform Bases entries to CardData array
 * @param context - Built once per render or append loop and shared by every group it transforms: a grouped view calls this once per group, and a context per call walked the vault's references once per group for `file.backlinks`
 */
export function transformBasesEntries(
  app: App,
  entries: BasesEntry[],
  context: CardDataContext,
  textPreviews: WeakMap<TFile, string>,
  images: WeakMap<TFile, ImageOutcome>
): CardData[] {
  return entries.map((entry) => {
    const outcome = images.get(entry.file);
    return basesEntryToCardData(
      app,
      entry,
      context,
      textPreviews.get(entry.file),
      outcome?.images ?? undefined,
      outcome?.color ?? undefined,
      outcome?.icon ?? undefined,
      outcome?.emoji ?? undefined,
      outcome?.html ?? undefined
    );
  });
}

/**
 * Resolve built-in file properties shared across both backends.
 * Returns string|null for matched properties, undefined if not a file property.
 */
function resolveFileProperty(
  propertyName: string,
  cardData: CardData,
  app: App,
  backlinks: BacklinkIndexSource,
  format: TimestampFormatSettings
): string | null | undefined {
  if (isPathProperty(propertyName)) {
    const path = cardData.path;
    return !path || path === '' ? null : path;
  }

  if (isFolderProperty(propertyName)) {
    return cardData.folderPath === '' ? '/' : cardData.folderPath || null;
  }

  // `file.tags` and `file tags` include tags written in the note body, `tags` and `note.tags` only the properties' own — the split the renderer's tag list makes
  if (isTagProperty(propertyName)) {
    const tags = isFileProperty(propertyName)
      ? cardData.tags
      : cardData.yamlTags;
    return tags.length > 0 ? 'tags' : null;
  }

  if (isFileLinksProperty(propertyName)) {
    return resolveFileLinksProperty(app, cardData.path, 'links');
  }

  if (isFileEmbedsProperty(propertyName)) {
    return resolveFileLinksProperty(app, cardData.path, 'embeds');
  }

  if (isFileBacklinksProperty(propertyName)) {
    return resolveFileBacklinksProperty(app, cardData.path, backlinks);
  }

  const timestamp = resolveTimestampProperty(
    propertyName,
    cardData.ctime,
    cardData.mtime,
    format,
    true
  );
  if (timestamp) return timestamp;

  return undefined;
}

/**
 * Resolve property value for Bases entry
 * Returns null for missing/empty properties
 * @param meta - Optional out-param: set `isDate` when the value is a formatted date. An out-param
 * keeps the `string | null` return that every caller and assertion already relies on.
 * @param backlinks - The batch's backlink index. A lone call builds its own, one vault walk, as each card's used to cost.
 * @param htmlAsPlainText - Resolve an `html()` value, alone or in a list, to its plain text instead of a marker: true for the subtitle only, which draws no markup. A value holding no text resolves to `''`, so the subtitle falls through to its next property
 */
export function resolveBasesProperty(
  app: App,
  propertyName: string,
  entry: BasesEntry,
  cardData: CardData,
  settings: ResolvedSettings,
  meta?: { isDate?: boolean },
  backlinks: BacklinkIndexSource = createBacklinkIndexSource(),
  htmlAsPlainText: boolean = false
): string | null {
  if (!propertyName || propertyName === '') {
    return null;
  }

  const fileResult = resolveFileProperty(
    propertyName,
    cardData,
    app,
    backlinks,
    settings
  );
  if (fileResult !== undefined) return fileResult;

  // Generic property: read from frontmatter
  const value = getBasesPropertyValue(app, entry, propertyName);

  // No value - property missing or empty
  if (!value) {
    return null;
  }

  // Ahead of the string branch, which would return a URL image() value as a bare URL, and an html() value as its raw markup
  const functionResult = resolveFunctionValue(value, htmlAsPlainText);
  if (functionResult !== undefined) return functionResult;

  // Check if it's a date/datetime value - format regardless of property type
  const timestampData = extractTimestamp(value);
  if (timestampData) {
    // Use styled formatting only for recognised timestamp properties — the Created and Modified time properties count whenever they are set, the same test the renderer applies
    const isCustomTimestamp = isTimestampProperty(propertyName, settings);
    if (meta) meta.isDate = true;
    return formatTimestamp(
      timestampData.timestamp,
      settings,
      timestampData.isDateOnly,
      isCustomTimestamp
    );
  }

  // File-typed values carry the file on `.file` and have no `.data`, so they must be handled
  // before the `data == null` guard below returns an empty value
  const fileValue = (value as { file?: unknown })?.file;
  if (fileValue instanceof TFile) {
    return `[[${fileValue.path}|${fileValue.basename}]]`;
  }

  // Extract .data for Bases properties
  const data = (value as { data?: unknown })?.data;

  // Handle empty values
  if (
    data == null ||
    data === '' ||
    (Array.isArray(data) && data.length === 0)
  ) {
    // Check if this is an empty checkbox property - show indeterminate state
    if (isCheckboxProperty(app, propertyName)) {
      return (
        MARKER_SENTINEL +
        JSON.stringify({ type: 'checkbox', indeterminate: true })
      );
    }

    // Return empty string for empty property (property exists but empty)
    // This distinguishes from null (missing property)
    return '';
  }

  // Handle checkbox/boolean properties - return special marker for renderer
  if (typeof data === 'boolean') {
    return (
      MARKER_SENTINEL + JSON.stringify({ type: 'checkbox', checked: data })
    );
  }

  // Convert to string
  if (typeof data === 'string' || typeof data === 'number') {
    const result =
      typeof data === 'string' ? stripMarkerSentinel(data) : String(data);
    // Treat whitespace-only strings as empty
    if (typeof data === 'string' && result.trim() === '') {
      return '';
    }
    // Check if this is an internal link (Bases strips [[]] for single link values)
    // Internal links: have sourcePath/display AND no URI scheme
    // External links: have URI scheme (https://, obsidian://, etc.)
    if (!hasUriScheme(result) && typeof data === 'string') {
      const valueObj = value as {
        sourcePath?: unknown;
        display?: { data?: string };
      };
      if (valueObj.sourcePath !== undefined || valueObj.display !== undefined) {
        // Wrap internal link in wikilink syntax for renderTextWithLinks
        const displayText = valueObj.display?.data;
        if (displayText && displayText !== result) {
          return `[[${result}|${displayText}]]`;
        }
        return `[[${result}]]`;
      }
    }
    return result;
  }

  // Handle arrays - join elements
  if (Array.isArray(data)) {
    const stringElements = data
      .map((item: unknown) => {
        // Safe ahead of the null-item guard: the marker reads an item only once it is an image(), icon() or html() value. Null and '' drop in the filter below.
        const itemResult = resolveFunctionValue(item, htmlAsPlainText);
        if (itemResult !== undefined) return itemResult;
        // Handle nested Bases objects with .data
        if (item && typeof item === 'object' && 'data' in item) {
          const nestedData = item.data;
          if (nestedData == null || nestedData === '') return null;
          if (typeof nestedData === 'string') {
            return stripMarkerSentinel(nestedData);
          }
          if (
            typeof nestedData === 'number' ||
            typeof nestedData === 'boolean'
          ) {
            return String(nestedData);
          }
          // Handle nested Link objects in .data
          // Check link first (original text), fall back to path (resolved)
          if (typeof nestedData === 'object' && nestedData !== null) {
            if ('link' in nestedData) {
              const linkValue = nestedData.link;
              if (typeof linkValue === 'string' && linkValue.trim() !== '') {
                return `[[${linkValue}]]`;
              }
            }
            if ('path' in nestedData) {
              const pathValue = nestedData.path;
              if (typeof pathValue === 'string' && pathValue.trim() !== '') {
                return `[[${pathValue}]]`;
              }
            }
          }
          return null; // Can't stringify complex nested objects
        }
        if (item == null || item === '') return null;
        // Bases preserves original YAML strings (including wikilinks)
        if (typeof item === 'string') return stripMarkerSentinel(item);
        if (typeof item === 'number' || typeof item === 'boolean') {
          return String(item);
        }
        return null; // Can't stringify complex objects
      })
      // Whitespace-only items drop here, as resolveFileLinksProperty drops them, so an all-blank list takes the all-empty branch below instead of reaching the renderer as a marker with nothing to show
      .filter((s): s is string => s !== null && s.trim().length > 0);

    if (stringElements.length === 0) {
      return null; // All elements were empty - treat as missing property
    }
    // Return array marker for special rendering
    return toListMarker(stringElements);
  }

  // For complex types (objects), return null (can't display)
  // Note: Bases preserves wikilinks as plain strings, no Link object handling needed
  return null;
}
