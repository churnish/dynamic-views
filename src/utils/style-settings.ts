/**
 * Utility functions to read Style Settings values from CSS variables and body classes
 */

import {
  PHONE_CARD_GAP,
  TRIM_COVER_BARS_GRID,
  TRIM_COVER_BARS_NONE,
  TRIM_POSTER_BARS_GRID,
  TRIM_POSTER_BARS_NONE,
} from '../core/constants';
import { getBasesEmbedWrapper } from './bases-embed';

/**
 * Cache for CSS text variables to avoid repeated getComputedStyle calls.
 * Reading getComputedStyle forces layout recalculation - calling it per card
 * during render causes severe layout thrashing (1000+ forced layouts).
 * Cache is cleared at start of each render cycle.
 */
const cssTextCache = new Map<string, string>();

/** Per-container cache for getCardSpacing results. Cleared alongside cssTextCache.
 *  WeakMap, not Map: a strong Map kept every container it had ever seen alive,
 *  pinning detached containers and their whole card subtrees after the last leaf
 *  closed — until the next render cycle happened to clear it. */
let containerSpacingCache = new WeakMap<HTMLElement, number>();

/** Matches `dynamic-views-` prefixed class names on body */
const DYNAMIC_VIEWS_CLASS_PATTERN = /\bdynamic-views-\S+/g;

/**
 * Set on body once Style Settings has applied its per-setting classes.
 *
 * Style Settings adds `css-settings-manager` to body roughly a second before
 * `initClasses()` runs. CSS that means "Style Settings is installed AND the user
 * unchecked this toggle" cannot gate on `css-settings-manager` alone: during that
 * window the toggle's class is legitimately absent, so the rule fires and the
 * setting reads as switched off. Bold titles visibly dropped to regular weight
 * for the duration. Gate on this class instead.
 */
export const STYLE_SETTINGS_READY_CLASS = 'dynamic-views-ss-ready';

/**
 * Class prefixes Style Settings is guaranteed to have applied once `initClasses()`
 * has run — each belongs to a `class-select` with `allowEmpty: false` and a
 * `default:`, so a value is always emitted. Several are listed from different
 * setting groups so retiring any one setting cannot silently break the signal.
 */
const STYLE_SETTINGS_INITIALIZED_SENTINELS = [
  'dynamic-views-title-case-',
  'dynamic-views-title-size-',
  'dynamic-views-group-value-case-',
  'dynamic-views-tag-style-',
];

/**
 * Add or remove {@link STYLE_SETTINGS_READY_CLASS} on the given document's body to
 * match whether Style Settings has finished applying its classes.
 *
 * Idempotent: `classList.toggle` with an explicit force value mutates nothing when
 * the state already matches, so calling this from a body-class observer settles
 * after one extra no-op pass rather than looping.
 */
export function syncStyleSettingsReadyFlag(doc: Document): void {
  const { className } = doc.body;
  const ready = STYLE_SETTINGS_INITIALIZED_SENTINELS.some((prefix) =>
    className.includes(prefix)
  );
  doc.body.classList.toggle(STYLE_SETTINGS_READY_CLASS, ready);
}

/**
 * Matches Style Settings classes that change card geometry.
 *
 * Two kinds. Text metrics — font size presets, bold, italic, small caps and case
 * transforms — change how tall a text element measures. The File type indicator
 * decides whether a titleless card builds its promoted marker row at all, which
 * changes the card's DOM, not just its paint.
 *
 * Longer element stems precede their prefixes so `property-name` is not
 * consumed by `property`.
 */
const LAYOUT_HASH_CLASS_PATTERN =
  /\bdynamic-views-(?:(?:group-property|group-value|group-count|property-name|text-preview|subtitle|property|title|tag)-(?:size-\S+|case-\S+|bold|italic|small-caps)|file-type-\S+)\b/g;

/**
 * Matches Style Settings classes that move title or subtitle text metrics without
 * changing card DOM or text.
 *
 * Alignment and hyphenation are `class-select`/`class-toggle` and sit in neither
 * hash, so nothing re-renders for them — deliberately, since a re-render is far
 * more than they need. They do invalidate a measured poster clip.
 */
const TEXT_METRICS_CLASS_PATTERN =
  /\bdynamic-views-(?:title|subtitle)-(?:align-\S+|hyphenate)\b/g;

/**
 * Style Settings variables with the same property, delivered through the
 * stylesheet rather than a body class — the two fonts and the two custom sizes are
 * `variable-text`, so they reach only the stylesheet observer.
 */
const TEXT_METRICS_VARIABLES = [
  '--dynamic-views-title-font',
  '--dynamic-views-subtitle-font',
  '--dynamic-views-title-size-custom',
  '--dynamic-views-subtitle-size-custom',
];

/**
 * Snapshot of the four variables above, for a before/after comparison.
 *
 * Read from computed style directly and never through getCSSVariable or
 * getCSSTextVariable: those memoise into cssTextCache, which only
 * clearStyleSettingsCache() empties and which the stylesheet observer never calls
 * — so a before/after pair taken through them returns the same cached value twice
 * and can never fire.
 */
function readTextMetricsVariables(doc: Document): string {
  const win = doc.defaultView ?? window;
  const style = win.getComputedStyle(doc.body);
  return TEXT_METRICS_VARIABLES.map((name) =>
    style.getPropertyValue(name)
  ).join('\0');
}

/** Sorted `dynamic-views-` classes a pattern matches, for comparing two class strings. */
function matchClasses(className: string, pattern: RegExp): string {
  return (className.match(pattern) ?? []).sort().join(' ');
}

/** Matches every Dynamic Views custom-property declaration (name AND value) in a stylesheet's text. */
const DYNAMIC_VIEWS_DECLARATION_PATTERN = /--dynamic-views-[\w-]*:[^;]*/g;

/**
 * Snapshot of every Dynamic Views declaration in `text`, for a before/after
 * comparison against the whole `#css-settings-manager` stylesheet — which
 * Style Settings rewrites in full on every write of ANY plugin or theme, not
 * just this one. A presence-only check (`text.includes('--dynamic-views-')`)
 * is true forever once a single option is set, so it reruns the update
 * pipeline on every unrelated write; diffing the actual declarations catches
 * only genuine Dynamic Views changes.
 */
const SETTINGS_STYLE_ID = 'css-settings-manager';

/** Whether a <head> mutation touched the Style Settings stylesheet: its text changed, or an element carrying its id was added or removed. */
function isSettingsStyleMutation(mutation: MutationRecord): boolean {
  const target =
    mutation.target.nodeType === 1
      ? (mutation.target as Element)
      : mutation.target.parentElement;
  if (target?.closest(`#${SETTINGS_STYLE_ID}`)) return true;
  const touchesId = (node: Node): boolean =>
    node.nodeType === 1 && (node as Element).id === SETTINGS_STYLE_ID;
  return (
    Array.from(mutation.addedNodes).some(touchesId) ||
    Array.from(mutation.removedNodes).some(touchesId)
  );
}

function snapshotDynamicViewsDeclarations(text: string | null): string {
  return (text?.match(DYNAMIC_VIEWS_DECLARATION_PATTERN) ?? []).join(';');
}

/**
 * Clear the CSS variable cache.
 * Call at start of render cycle to pick up any style changes.
 */
export function clearStyleSettingsCache(): void {
  cssTextCache.clear();
  // WeakMap has no clear() — a fresh instance is the equivalent, and drops the
  // last references this module held to any container.
  containerSpacingCache = new WeakMap();
}

/**
 * Read a CSS variable value from the document body.
 * Uses cache to avoid repeated getComputedStyle calls during render.
 */
function getCSSVariable(name: string, defaultValue: string): string {
  // Check cache first
  const cacheKey = `var:${name}|${defaultValue}`;
  const cached = cssTextCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const value = getComputedStyle(document.body).getPropertyValue(name).trim();
  const result = value || defaultValue;
  cssTextCache.set(cacheKey, result);
  return result;
}

/**
 * Read a CSS text variable, stripping surrounding quotes
 * Style Settings wraps text values in quotes.
 *
 * Implemented through getCSSVariable(), passed an empty inner default so the
 * raw (still-quoted, un-defaulted) value is what gets cached and shared —
 * quote-stripping and the caller's own default both apply on top, per call.
 * The inner default must stay empty rather than becoming the caller's real
 * default: a quoted-empty value ('""') is truthy going in, so folding the real
 * default into the cached read would short-circuit past it and skip the
 * "empty after stripping falls back to default" case below.
 */
function getCSSTextVariable(name: string, defaultValue: string): string {
  let value = getCSSVariable(name, '');
  // Strip surrounding quotes if present (Style Settings adds them)
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  return value || defaultValue;
}

/**
 * Parse a CSS variable as a number (removing units like 'px')
 */
function getCSSVariableAsNumber(name: string, defaultValue: number): number {
  const value = getCSSVariable(name, '');
  if (value === '') return defaultValue;
  const parsed = parseFloat(value);
  return isNaN(parsed) ? defaultValue : parsed;
}

/**
 * Check if body has a specific class
 */
export function hasBodyClass(className: string): boolean {
  return document.body.classList.contains(className);
}

/**
 * Get compact mode breakpoint from CSS variable
 * Cards narrower than this value enter compact mode
 *
 * Read as text so a bare number and one carrying a unit both work: Style
 * Settings quotes text values, and a CSS snippet setting the variable directly
 * is just as likely to write `390` as `390px`.
 */
export function getCompactBreakpoint(): number {
  const raw = getCSSTextVariable('--dynamic-views-compact-breakpoint', '');
  const parsed = parseFloat(raw);
  return isNaN(parsed) ? 390 : parsed;
}

/**
 * Check if tag hash (#) prefix should be shown
 */
export function showTagHashPrefix(): boolean {
  return hasBodyClass('dynamic-views-show-tag-hash');
}

/**
 * Empty properties display mode from dropdown setting
 */
export type HideEmptyMode = 'show' | 'names-hidden' | 'all';

/**
 * Get empty properties display mode from Style Settings dropdown
 */
export function getHideEmptyMode(): HideEmptyMode {
  if (hasBodyClass('dynamic-views-empty-properties-show')) return 'show';
  if (hasBodyClass('dynamic-views-empty-properties-hide')) return 'all';
  return 'names-hidden'; // default
}

/**
 * Get card spacing from CSS variable.
 * Reads from containerEl first — the per-view gap setting is written there and
 * is authoritative everywhere, including embeds. Falls back to Obsidian's own
 * spacing inside embeds, and to the body-level value otherwise.
 * Any element inside the view container works — CSS variables inherit through the DOM tree.
 */
export function getCardSpacing(containerEl?: HTMLElement): number {
  if (containerEl) {
    const cached = containerSpacingCache.get(containerEl);
    if (cached !== undefined) return cached;
  }
  const isPhone = hasBodyClass('is-phone');
  const varName = isPhone
    ? '--dynamic-views-card-spacing-phone'
    : '--dynamic-views-card-spacing-desktop';

  // Container-local value wins everywhere, including embeds — the per-view
  // setting is authoritative and the CSS gap rules already apply in embeds.
  if (containerEl) {
    const value = getComputedStyle(containerEl)
      .getPropertyValue(varName)
      .trim();
    const parsed = parseFloat(value);
    if (value !== '' && !isNaN(parsed)) {
      containerSpacingCache.set(containerEl, parsed);
      return parsed;
    }
  }

  // Embeds otherwise follow Obsidian's own spacing rather than plugin defaults
  if (containerEl && getBasesEmbedWrapper(containerEl)) {
    const result = getCSSVariableAsNumber('--size-4-2', 8);
    containerSpacingCache.set(containerEl, result);
    return result;
  }

  const result = getCSSVariableAsNumber(varName, isPhone ? PHONE_CARD_GAP : 8);
  if (containerEl) containerSpacingCache.set(containerEl, result);
  return result;
}

/**
 * Check if recent timestamps should show time only
 * Returns true when user enables "Short recent timestamps"; full datetime is the default
 */
export function shouldShowRecentTimeOnly(): boolean {
  return hasBodyClass('dynamic-views-timestamp-recent-short');
}

/**
 * Check if older timestamps should show date only
 * Returns true when user enables "Short past timestamps"; full datetime is the default
 */
export function shouldShowOlderDateOnly(): boolean {
  return hasBodyClass('dynamic-views-timestamp-past-short');
}

/**
 * Get datetime format from Style Settings
 * Returns Moment.js format string for full datetime display.
 * Empty setting falls back to the locale's own date + time patterns.
 */
export function getDatetimeFormat(): string {
  return getCSSTextVariable('--dynamic-views-datetime-format', 'L, LT');
}

/**
 * Get date format from Style Settings
 * Returns Moment.js format string for date-only display (older timestamps).
 * Empty setting falls back to the locale's own date pattern.
 */
export function getDateFormat(): string {
  return getCSSTextVariable('--dynamic-views-date-format', 'L');
}

/**
 * Get time format from Style Settings
 * Returns Moment.js format string for time-only display (recent timestamps).
 * Empty setting falls back to the locale's own time pattern.
 */
export function getTimeFormat(): string {
  return getCSSTextVariable('--dynamic-views-time-format', 'LT');
}

/**
 * Get list separator from CSS variable
 * Returns the separator for list-type properties
 */
export function getListSeparator(): string {
  return getCSSTextVariable('--dynamic-views-list-separator', ' ');
}

/**
 * Get empty value marker from CSS variable
 * Returns the symbol for empty property values
 */
export function getEmptyValueMarker(): string {
  return getCSSTextVariable('--dynamic-views-empty-value-marker', '—');
}

/**
 * Check if missing properties should be hidden
 * Returns true if properties that don't exist on a file should not be displayed
 */
export function shouldHideMissingProperties(): boolean {
  return hasBodyClass('dynamic-views-hide-missing-properties');
}

/**
 * Whether a Masonry cover or poster has a height known without waiting for
 * the image to load.
 *
 * Crop has no trim gate — it renders at the slider ratio in every trim
 * state, so it is always fixed. Contain needs the image unless trimming is
 * off for Masonry, which is when the setting names Grid alone or neither
 * view; with trimming on, contain's height is min(actual aspect ratio,
 * slider) and only the image reveals the actual ratio.
 */
export function isFixedHeightForMasonry(
  body: Element,
  prefix: 'cover' | 'poster',
  imageFit: 'crop' | 'contain'
): boolean {
  if (imageFit === 'crop') return true;

  const cl = body.classList;
  return prefix === 'cover'
    ? cl.contains(TRIM_COVER_BARS_GRID) || cl.contains(TRIM_COVER_BARS_NONE)
    : cl.contains(TRIM_POSTER_BARS_GRID) || cl.contains(TRIM_POSTER_BARS_NONE);
}

/** Returns false when "Disable navigation" is enabled for covers. */
export function isSlideshowEnabled(): boolean {
  return !hasBodyClass('dynamic-views-cover-disable-navigation');
}

/** Cover navigation mode. Elimination fallback returns true — Style Settings
 *  applies the `-scrub` class for the default, but the plugin must behave
 *  correctly with Style Settings absent. */
export function isCoverScrubMode(): boolean {
  // Slide is desktop-only — mobile has no hover arrows or wheel gestures, so a scrub surface (swipe + pen hover) is what mobile uses regardless of the setting.
  return (
    hasBodyClass('is-mobile') ||
    !hasBodyClass('dynamic-views-cover-navigation-slide')
  );
}

/**
 * Check if slideshow icon should be shown (default behavior)
 * Returns false when user enables "Hide slideshow icon"
 */
export function isSlideshowIconEnabled(): boolean {
  return !hasBodyClass('dynamic-views-hide-cover-icon');
}

/**
 * Check if thumbnail navigation is disabled
 * Returns true when user enables "Disable navigation" for thumbnails
 */
export function isThumbnailScrubbingDisabled(): boolean {
  return hasBodyClass('dynamic-views-thumbnail-disable-navigation');
}

/**
 * Check if heading text should be kept in text previews
 * Returns true when user enables "Preserve headings"
 */
export function preserveTextPreviewHeadings(): boolean {
  return hasBodyClass('dynamic-views-text-preview-preserve-headings');
}

/**
 * Check if newlines should be preserved in text previews
 * Returns true when user enables "Preserve line breaks"
 */
export function preserveTextPreviewNewlines(): boolean {
  return hasBodyClass('dynamic-views-text-preview-preserve-line-breaks');
}

/**
 * Which File type indicator mode is active.
 *
 * `none` covers both the explicit option and Style Settings being absent — the
 * setting's default is None, and the plugin never adds the default class itself.
 */
export function getFileTypeIndicatorMode(): 'none' | 'flair' | 'icon' {
  if (hasBodyClass('dynamic-views-file-type-flair')) return 'flair';
  if (hasBodyClass('dynamic-views-file-type-icon')) return 'icon';
  return 'none';
}

export type OmitFirstLineMode = 'always' | 'ifMatchesTitle' | 'never';

/**
 * Which first-line omission mode is active.
 * Returns 'ifMatchesTitle' as default when neither explicit class is present
 * (Style Settings applies `dynamic-views-omit-first-line-match` which is
 * handled as the elimination fallback, not an explicit check).
 */
export function getOmitFirstLineMode(): OmitFirstLineMode {
  if (hasBodyClass('dynamic-views-omit-first-line-always')) return 'always';
  if (hasBodyClass('dynamic-views-omit-first-line-never')) return 'never';
  return 'ifMatchesTitle'; // default
}

/**
 * Get a hash of Style Settings that affect card rendering
 * Used to detect when cards need re-rendering due to Style Settings changes
 */
export function getStyleSettingsHash(): string {
  return [
    // Timestamp formatting
    shouldShowRecentTimeOnly(),
    shouldShowOlderDateOnly(),
    getDatetimeFormat(),
    getDateFormat(),
    getTimeFormat(),
    // Property display
    getListSeparator(),
    getEmptyValueMarker(),
    shouldHideMissingProperties(),
    getHideEmptyMode(),
    showTagHashPrefix(),
    // Slideshow
    isSlideshowEnabled(),
    isCoverScrubMode(),
    isThumbnailScrubbingDisabled(),
    // Layout
    getCompactBreakpoint(),
    // Body classes for overflow and layout modes
    hasBodyClass('dynamic-views-title-overflow-scroll'),
    hasBodyClass('dynamic-views-subtitle-overflow-scroll'),
    // Text preview content options (affect stripped text output)
    preserveTextPreviewHeadings(),
    preserveTextPreviewNewlines(),
    getOmitFirstLineMode(),
  ].join('|');
}

/**
 * Hash of Style Settings that change card geometry but not card text content.
 * Kept separate from getStyleSettingsHash so a size change relayouts without
 * discarding cached text previews. The File type indicator lives here for the
 * same reason: it rebuilds card DOM, but no card's extracted text changes.
 */
export function getStyleSettingsLayoutHash(): string {
  return (document.body.className.match(LAYOUT_HASH_CLASS_PATTERN) ?? [])
    .sort()
    .join(',');
}

/**
 * Setup MutationObserver for Dynamic Views settings changes
 * Watches body class changes (plugin + Style Settings) and Style Settings stylesheet changes
 * @param onMeasureOnlyChange - Fired for settings that move text metrics without
 * changing card DOM, which need a re-measure but must never trigger a re-render.
 * @returns Cleanup function to disconnect observer
 */
export function setupStyleSettingsObserver(
  onStyleChange: () => void,
  containerEl: HTMLElement,
  onMeasureOnlyChange?: () => void
): () => void {
  // Derive document/window from containerEl so popout windows observe their own body,
  // not the main window's body (which updates ~51ms earlier, causing layout glitches)
  const doc = containerEl.ownerDocument;
  const win = doc.defaultView ?? window;
  const MO = win.MutationObserver ?? MutationObserver;

  // Hash of JS-relevant Style Settings — only fire callback when actual values change
  let prevHash = getStyleSettingsHash() + '\0' + getStyleSettingsLayoutHash();
  let prevTextMetricsVars = readTextMetricsVariables(doc);

  // Observer for body class changes (Style Settings class-toggle settings)
  const bodyObserver = new MO((mutations) => {
    for (const mutation of mutations) {
      if (
        mutation.type === 'attributes' &&
        mutation.attributeName === 'class'
      ) {
        // Before the diff below: the ready flag must land in the same frame Style
        // Settings applies its classes, or the gated rules flash their off state.
        syncStyleSettingsReadyFlag(doc);

        // Skip when no dynamic-views- class changed (e.g., is-grabbing, theme classes)
        const oldDV =
          (mutation.oldValue ?? '')
            .match(DYNAMIC_VIEWS_CLASS_PATTERN)
            ?.sort()
            .join(' ') ?? '';
        const newDV =
          doc.body.className
            .match(DYNAMIC_VIEWS_CLASS_PATTERN)
            ?.sort()
            .join(' ') ?? '';
        if (oldDV === newDV) break;

        // Alignment and hyphenation reach neither hash, so the block below never
        // fires for them — they get a poster re-clip instead of a render.
        if (
          matchClasses(mutation.oldValue ?? '', TEXT_METRICS_CLASS_PATTERN) !==
          matchClasses(doc.body.className, TEXT_METRICS_CLASS_PATTERN)
        ) {
          onMeasureOnlyChange?.();
        }

        // Only fire if JS-relevant settings actually changed
        clearStyleSettingsCache(); // Must clear before re-hashing
        const newHash =
          getStyleSettingsHash() + '\0' + getStyleSettingsLayoutHash();
        if (newHash !== prevHash) {
          prevHash = newHash;
          onStyleChange();
        }
        break;
      }
    }
  });

  // Seed the flag for views opened after Style Settings already settled — the
  // observer only fires on subsequent mutations
  syncStyleSettingsReadyFlag(doc);

  bodyObserver.observe(doc.body, {
    attributes: true,
    attributeOldValue: true,
    attributeFilter: ['class'],
  });

  // Observer for Style Settings stylesheet changes (slider/variable settings). Style Settings writes a <style id="css-settings-manager"> into <head>; the main window mutates that element in place, but a popout's copy is replaced by a new element on every write (measured), so the observer watches <head> and re-reads whichever element carries the id now. Watching <head> also catches the element being created after this view set up.
  const readSettingsCss = (): string | null =>
    doc.getElementById(SETTINGS_STYLE_ID)?.textContent ?? null;
  let prevDeclarations = snapshotDynamicViewsDeclarations(readSettingsCss());

  const styleObserver = new MO((mutations) => {
    if (!mutations.some(isSettingsStyleMutation)) return;
    const nextDeclarations =
      snapshotDynamicViewsDeclarations(readSettingsCss());
    if (nextDeclarations === prevDeclarations) return;
    prevDeclarations = nextDeclarations;

    // Compared rather than fired blind: this observer runs on any
    // `--dynamic-views-` mutation, so an unconditional measure here would run on
    // every slider tick of every setting.
    const nextVars = readTextMetricsVariables(doc);
    if (nextVars !== prevTextMetricsVars) {
      prevTextMetricsVars = nextVars;
      onMeasureOnlyChange?.();
    }
    // getStyleSettingsHash() reads its six text variables through
    // cssTextCache, so a genuine change must invalidate the cache before
    // onStyleChange() rebuilds the hash, or the rebuild reads the stale
    // cached value and early-returns.
    clearStyleSettingsCache();
    onStyleChange();
  });

  styleObserver.observe(doc.head, {
    childList: true,
    characterData: true,
    subtree: true,
  });

  return () => {
    bodyObserver.disconnect();
    styleObserver.disconnect();
  };
}
