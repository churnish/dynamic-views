// ============================================================================
// Settings Architecture: PluginSettings + ViewDefaults
// Rendering receives ResolvedSettings (the fully merged type).
// Storage types are used only at persistence and resolution boundaries.
// ============================================================================

// Type-only imports: the arrays are read through `typeof` alone and TFile is
// only ever a key type, so nothing is emitted and this file stays import-free
// at runtime.
import type { TFile } from 'obsidian';
import type {
  TEXT_COLOR_PRESETS,
  VIEW_BACKGROUND_PRESETS,
  CARD_BACKGROUND_PRESETS,
  SHADOW_DEPTH_PRESETS,
  SHADOW_COLOR_PRESETS,
  VIEW_SCOPE_PRESETS,
  COVER_NAVIGATION_PRESETS,
  OMIT_FIRST_LINE_PRESETS,
  HIDE_EMPTY_PROPERTIES_PRESETS,
  REVEAL_IN_NOTEBOOK_NAVIGATOR_PRESETS,
} from './core/preset-values';

/** The two Bases view types Dynamic Views registers. */
export type ViewKind = 'grid' | 'masonry';

/** Which card views a setting applies to */
export type ViewScopePreset = (typeof VIEW_SCOPE_PRESETS)[number];

/** How multi-image covers move between images */
export type CoverNavigationPreset = (typeof COVER_NAVIGATION_PRESETS)[number];

/** When a note's first line is omitted from its text preview */
export type OmitFirstLineMode = (typeof OMIT_FIRST_LINE_PRESETS)[number];

/** When properties with empty values are hidden */
export type HideEmptyMode = (typeof HIDE_EMPTY_PROPERTIES_PRESETS)[number];

/** Which presses reveal in Notebook Navigator instead of the default file explorer */
export type RevealInNotebookNavigatorPreset =
  (typeof REVEAL_IN_NOTEBOOK_NAVIGATOR_PRESETS)[number];

/**
 * Display settings. JS reads these values directly;
 * src/core/display-styles.ts writes the body classes and CSS variables the
 * stylesheet reads.
 */
export interface DisplaySettings {
  // Title
  showFileTypeBadge: boolean;
  // Text preview
  omitFirstLineInTextPreview: OmitFirstLineMode;
  // Properties
  listSeparator: string;
  hideMissingProperties: boolean;
  hideEmptyProperties: HideEmptyMode;
  truncateLongProperties: boolean;
  // Dates
  dateFormat: string;
  timeFormat: string;
  dateTimeFormat: string;
  shortenRecentTimestamps: boolean;
  shortenPastTimestamps: boolean;
  // Images
  disableImageViewer: boolean;
  dimImagesInDarkMode: boolean;
  disableImageNavigation: boolean;
  // Poster
  disableHoverZoom: boolean;
  trimLetterboxBars: ViewScopePreset;
  // Cover
  coverNavigationMode: CoverNavigationPreset;
}

/** Plugin-level settings (settings tab only, not per-view) */
export interface PluginSettings extends DisplaySettings {
  openFilesFromTitle: boolean;
  openRandomFileInNewTab: boolean;
  matchTimestampToSortOrder: boolean;
  createdTimeProperty: string;
  modifiedTimeProperty: string;
  disableSidebarSwipe: boolean;
  revealInNotebookNavigator: RevealInNotebookNavigatorPreset;
  showYouTubeThumbnails: boolean;
  showCardLinkImages: boolean;
  folderCommands: boolean;
  fullScreen: boolean;
}

/** Color presets shared by every text element and by the card border */
export type TextColorPreset = (typeof TEXT_COLOR_PRESETS)[number];

/** View background presets — theme colors plus the named color schemes */
export type ViewBackgroundPreset = (typeof VIEW_BACKGROUND_PRESETS)[number];

/** Card background presets — surface tiers plus the theme colors */
export type CardBackgroundPreset = (typeof CARD_BACKGROUND_PRESETS)[number];

/** Card shadow depth tiers */
export type ShadowDepthPreset = (typeof SHADOW_DEPTH_PRESETS)[number];

/** Card shadow color presets */
export type ShadowColorPreset = (typeof SHADOW_COLOR_PRESETS)[number];

/** Per-view visual defaults */
export interface ViewDefaults {
  // Card size
  cardSize: number;
  // Title
  titleProperty: string;
  titleLines: number;
  titleColor: TextColorPreset;
  titleCustomColor: string;
  titleColorProperty: string;
  iconProperty: string;
  iconPosition: 'left' | 'top' | 'title';
  iconColor: TextColorPreset;
  iconCustomColor: string;
  iconColorProperty: string;
  subtitleProperty: string;
  subtitlePosition: 'above' | 'below';
  subtitleLines: number;
  subtitleColor: TextColorPreset;
  subtitleCustomColor: string;
  subtitleColorProperty: string;
  // Text preview
  textPreviewProperty: string;
  showNoteContentIfPropertyUnavailable: boolean;
  textPreviewLines: number;
  textPreviewColor: TextColorPreset;
  textPreviewCustomColor: string;
  textPreviewColorProperty: string;
  // Image
  imageProperty: string;
  showFileImages: 'always' | 'if-unavailable' | 'never';
  imageFormat: 'thumbnail' | 'cover' | 'poster' | 'backdrop';
  imageDisplayMode: 'fade' | 'overlay';
  tint: 'dark' | 'light' | 'adapt';
  interactToShowDetails: boolean;
  imageSize: number;
  imagePosition: 'left' | 'right' | 'top' | 'bottom';
  imageFit: 'crop' | 'contain';
  imageRatio: number;
  // Properties
  propertyNames: 'hide' | 'inline' | 'above';
  propertyNameColor: TextColorPreset;
  customPropertyNameColor: string;
  propertyNameColorProperty: string;
  propertyValueColor: TextColorPreset;
  customPropertyValueColor: string;
  propertyValueColorProperty: string;
  showPropertiesSideBySide: boolean;
  invertPairingForProperty: string;
  urlProperty: string;
  // Card
  cardBackgroundColor: CardBackgroundPreset;
  cardCustomBackgroundColor: string;
  cardBackgroundColorProperty: string;
  cardBorderColor: TextColorPreset;
  customBorderColor: string;
  cardBorderColorProperty: string;
  cardBorderThickness: number;
  cardShadowDepth: ShadowDepthPreset;
  showShadowOnHoverOnly: boolean;
  cardShadowColor: ShadowColorPreset;
  customShadowColor: string;
  cardShadowColorProperty: string;
  // Other
  minimumColumns: 1 | 2;
  cardGap: number;
  embeddedHeight: number;
  viewBackgroundColor: ViewBackgroundPreset;
  viewCustomBackgroundColor: string;
  cssClasses: string;
}

/** Fully resolved settings — the merge of PluginSettings + ViewDefaults */
export type ResolvedSettings = PluginSettings &
  ViewDefaults & {
    /** syntaxName → displayName map from Bases config (set at normalization point, not persisted) */
    _displayNameMap?: Record<string, string>;
    /** Always COMPACT_BREAKPOINT (core/constants.ts), not a setting — it rides on resolved settings so the renderers' existing plumbing reads it. */
    compactBreakpoint: number;
  };

/** Saved settings snapshot applied as defaults to new views of the same type */
export type SettingsTemplate = Partial<ViewDefaults>;

export interface PluginData {
  pluginSettings: Partial<PluginSettings>;
  templates: Partial<Record<ViewKind, SettingsTemplate>>;
}

/** Median card-height profile split by image presence, captured at teardown so
 *  back-nav can size each deferred-mount card individually instead of applying
 *  one flat average. Declared here rather than in virtual-scroll.ts to keep
 *  types.ts import-free. */
export interface MountEstimateProfile {
  withImage: { scalable: number; fixed: number };
  withoutImage: { scalable: number; fixed: number };
  measuredAtWidth: number;
  /** Cover wrapper width at measuredAtWidth; 0 if unknown */
  coverWidth: number;
}

export interface AnchorScrollState {
  anchorPath: string;
  anchorOffset: number;
  anchorIndex: number;
  columns: number;
  count: number;
  height: number;
  /** Optional — legacy saved state predates the profile */
  estimate?: MountEstimateProfile;
}
export interface LegacyScrollState {
  top: number;
  count: number;
  height: number;
}
export type ScrollRestoreState = AnchorScrollState | LegacyScrollState | null;

export type LayoutSource =
  | 'initial-render'
  | 'resize-observer'
  | 'image-load'
  | 'expand-group'
  | 'queued-update'
  | 'card-disconnected-fallback'
  | 'picture-unpark';

// ============================================================================
// View State Interfaces (shared between grid-view.ts and masonry-view.ts)
// ============================================================================

/** What a file's image property resolved to. Written as one unit, because the
 *  seven fields are decided together and any split lets a card read a color
 *  that belongs to a different outcome. */
export interface ImageOutcome {
  images: string | string[] | null;
  /** The pictures past `images`' cap, in order — the property images first, then the note's embeds — which refill a slot whose picture fails at runtime. Null when there are none. */
  reserveImages: string[] | null;
  hasImage: boolean;
  /** CSS color the image property resolved to, or null when it named images. */
  color: string | null;
  /** Registered icon id the image property resolved to, or null. Never set alongside `color`. */
  icon: string | null;
  /** Text the image property resolved to — any plain text that is not a link or URL, kept whole and trimmed, with glued emoji in emoji presentation — or null. Never set alongside `color`, `icon` or `html`. */
  text: string | null;
  /** Raw HTML of an `html()` value the image property resolved to, trimmed, or null. Set only when the value holds text once its media is dropped. Never set alongside `color`, `icon` or `text`. */
  html: string | null;
}

/** Content text preview/image cache.
 *
 *  Keyed by TFile, not by path: Obsidian mutates `TFile.path` in place on
 *  rename, so a path key orphans its entry and can later be served to whatever
 *  different file moves into the vacated path.
 *
 *  Two maps rather than one: loadContentForEntries fills each from its own
 *  cache misses (one .has() gate per map), so a file already resolved for one
 *  kind of content is not blocked from loading whichever kind it still misses. */
export interface ContentCache {
  textPreviews: WeakMap<TFile, string>;
  images: WeakMap<TFile, ImageOutcome>;
}

/** The previous render's hashes and version, which both views' processDataUpdate compares to choose a render path, and the abort control of the render in flight. The hashes are written only by CardViewShared.claimRenderHashes() — lastDrawnFolds by claimDrawnFoldSet() too — and cleared only by invalidateRender(). */
export interface RenderState {
  version: number;
  abortController: AbortController | null;
  /** True from a full render's hash claim until its content load has returned and it begins drawing, or it stops. An update arriving meanwhile sets pendingDataUpdate and waits, replayed once the render has drawn, and no batch starts — either would let a later update match claims over cards the render never rebuilt. */
  fullRenderPending: boolean;
  /** renderHash of the last full render or property reorder. '' forces the next update to a full render (see invalidateRender()), since computeRenderHashes() never produces it; the early return and the in-place path run only while it is unchanged. */
  lastRenderHash: string;
  /** settingsHash of the last full render or property reorder, null before the first — a change keeps a note edit off the in-place path, and the reorder fast path runs only on one. */
  lastSettingsHash: string | null;
  /** propertySetHash of the last full render or property reorder, null before the first — the reorder fast path runs only while the shown set is unchanged. */
  lastPropertySetHash: string | null;
  /** settingsHashExcludingOrder of the last full render or property reorder, null before the first — a change drops every cached text preview and image and resets a deep scroll to the first batch, and so skips the formula-result comparison, whose per-file drops it supersedes. */
  lastSettingsHashExcludingOrder: string | null;
  /** renderHashExcludingOrder of the last full render or property reorder, null before the first or after invalidateRender() — the property reorder fast path runs only while it is unchanged. */
  lastRenderHashExcludingOrder: string | null;
  /** formulaDefinitionsKey() of the last full render, null before the first — a change drops the content caches, which hold formula results by file. */
  lastFormulasKey: string | null;
  /** The fold set the cards show, null before the first render: claimed whole (a copy of collapsedGroups) by the property reorder and by the full render, which claims it again as its tail begins drawing, since a heading toggled during its load moves the set the tail draws; and one group at a time (claimDrawnFoldSet()), changing only that group, by a surgical collapse, a finished surgical expand, or an expand below a group the render budget cut short, which leaves its cards to appendBatch. The early return, the in-place path and the reorder fast path run only while it holds the current fold set (sameFoldSet()), so a fold changed without being drawn — fold-all, unfold-all, a fold restore on a view switch, a toggle that bailed or was queued behind a load — reaches the full render, even after a later toggle draws another group. invalidateRender() leaves it: its cleared lastRenderHash already forces that render. */
  lastDrawnFolds: Set<string> | null;
  lastMtimes: Map<string, number>;
}

/** Group tracking for batch append */
export interface LastGroupState {
  key: string | undefined;
  container: HTMLElement | null;
}

/** Scroll throttle state */
export interface ScrollThrottleState {
  listener: (() => void) | null;
  timeoutId: number | null;
}

/** Sort/shuffle state */
export interface SortState {
  isShuffled: boolean;
  /** Files, not paths: a rename must not drop a card to the end of the shuffle. */
  order: TFile[];
  lastMethod: string | null;
}

/** What keyboard navigation remembers about a view's cards between presses: where Tab re-enters the view, and which card the pointer holds hover intent on. The ring, its fade and the delete hold are per-container state in keyboard-nav/focus-state.ts instead. */
export interface CardNavMemory {
  /** Path of the note a card last took focus on, or null before any has: its card keeps the view's one tab stop (tabindex 0) while any of it shows in the pane. A path rather than an item index, which a render or a group collapse renumbers. Written by each card's focus listener, through the card hooks' onFocusChange. */
  lastFocusedPath: string | null;
  /** The card holding hover intent, which an arrow press starts navigation from, or null. Set and cleared by the card hooks' onHoverStart and onHoverEnd, and dropped once its card leaves the DOM. */
  hoveredCard: HTMLElement | null;
}

/** What a view remembers about a card being deleted, so the render that
 *  follows can put the ring on whichever card takes its place.
 *
 *  Captured before the delete reaches the vault, because afterwards the card is
 *  gone from both the DOM and the entry list. */
export interface PendingDeleteFocus {
  /** Identity of the deleted card. An index captured here would not survive the
   *  render, which renumbers items from scratch. */
  path: string;
  /** The deleted card's pre-render index, for Grid's successor-by-order rule. */
  index: number;
  /** The search starts in this group and leaves it only when the delete emptied it. */
  groupKey: string | undefined;
  /** Keys of the groups below and above `groupKey`, nearest first. An emptied group is gone from the render that follows, so its neighbors can only be found from here. */
  groupsBelow: (string | undefined)[];
  groupsAbove: (string | undefined)[];
  /** Group-LOCAL position, for Masonry's nearest-card rule. Candidates are
   *  compared in the same space, since the absolute group offsets are stale at
   *  the render tail. */
  x: number;
  y: number;
  /** Where the pane sat before the delete — a delete must not move it. */
  scrollTop: number;
  /** Whether promptForDeletion has resolved. It resolves only once Obsidian's unlinked-attachment question closes, and that question opens before the delete's render, so a render can find the record still unsettled. */
  settled: boolean;
}
