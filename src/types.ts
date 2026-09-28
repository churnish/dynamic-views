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
  CROP_ALIGNMENT_PRESETS,
  VIEW_SCOPE_PRESETS,
  COVER_NAVIGATION_PRESETS,
  FILE_TYPE_INDICATOR_PRESETS,
  OMIT_FIRST_LINE_PRESETS,
  HIDE_EMPTY_PROPERTIES_PRESETS,
  TAG_STYLE_PRESETS,
  REVEAL_IN_NOTEBOOK_NAVIGATOR_PRESETS,
} from './core/preset-values';

/** The two Bases view types Dynamic Views registers. */
export type ViewKind = 'grid' | 'masonry';

/** Crop alignment for images that fit rather than fill their box */
export type CropAlignmentPreset = (typeof CROP_ALIGNMENT_PRESETS)[number];

/** Which card views a setting applies to */
export type ViewScopePreset = (typeof VIEW_SCOPE_PRESETS)[number];

/** How multi-image covers move between images */
export type CoverNavigationPreset = (typeof COVER_NAVIGATION_PRESETS)[number];

/** How the file type is shown in the title of non-Markdown files */
export type FileTypeIndicatorPreset =
  (typeof FILE_TYPE_INDICATOR_PRESETS)[number];

/** When a note's first line is omitted from its text preview */
export type OmitFirstLineMode = (typeof OMIT_FIRST_LINE_PRESETS)[number];

/** When properties with empty values are hidden */
export type HideEmptyMode = (typeof HIDE_EMPTY_PROPERTIES_PRESETS)[number];

/** Visual appearance of tags */
export type TagStylePreset = (typeof TAG_STYLE_PRESETS)[number];

/** Which presses reveal in Notebook Navigator instead of the default file explorer */
export type RevealInNotebookNavigatorPreset =
  (typeof REVEAL_IN_NOTEBOOK_NAVIGATOR_PRESETS)[number];

/**
 * Settings previously configured through a third-party settings plugin — now
 * typed plugin settings. JS reads these values directly;
 * src/core/display-styles.ts writes the body classes the stylesheet reads.
 */
export interface DisplaySettings {
  // Title
  fileTypeIndicator: FileTypeIndicatorPreset;
  // Text preview
  omitFirstLine: OmitFirstLineMode;
  textPreviewPreserveHeadings: boolean;
  // Properties
  listSeparator: string;
  hideMissingProperties: boolean;
  hideEmptyProperties: HideEmptyMode;
  truncatePropertyValues: boolean;
  tagStyle: TagStylePreset;
  // Dates
  dateFormat: string;
  timeFormat: string;
  datetimeFormat: string;
  timestampRecentShort: boolean;
  timestampPastShort: boolean;
  // Images
  imageViewerDisabled: boolean;
  disableImageHdr: boolean;
  dimImagesInDarkMode: boolean;
  // Backdrop
  backdropCrop: CropAlignmentPreset;
  backdropHoverZoom: boolean;
  // Poster
  posterCrop: CropAlignmentPreset;
  posterDisableRevealZoom: boolean;
  posterDisableScroll: boolean;
  posterOverlayBlur: boolean;
  trimPosterBars: ViewScopePreset;
  // Thumbnail
  thumbnailCrop: CropAlignmentPreset;
  thumbnailDisableNavigation: boolean;
  // Cover
  coverCrop: CropAlignmentPreset;
  trimCoverBars: ViewScopePreset;
  coverDisableHoverZoom: boolean;
  coverDisableNavigation: boolean;
  coverNavigation: CoverNavigationPreset;
  // View
  showGroupResultCount: boolean;
}

/** Plugin-level settings (settings tab only, not per-view) */
export interface PluginSettings extends DisplaySettings {
  openOnTitle: boolean;
  openRandomInNewTab: boolean;
  smartTimestamp: boolean;
  createdTimeProperty: string;
  modifiedTimeProperty: string;
  preventSidebarSwipe: boolean;
  revealInNotebookNavigator: RevealInNotebookNavigatorPreset;
  showYoutubeThumbnails: boolean;
  showCardLinkCovers: boolean;
  folderCommands: boolean;
  fullScreen: boolean;
}

/** Colour presets shared by every text element and by the card border */
export type TextColorPreset = (typeof TEXT_COLOR_PRESETS)[number];

/** View background presets — theme colours plus the named colour schemes */
export type ViewBackgroundPreset = (typeof VIEW_BACKGROUND_PRESETS)[number];

/** Card background presets — surface tiers plus the theme colours */
export type CardBackgroundPreset = (typeof CARD_BACKGROUND_PRESETS)[number];

/** Card shadow depth tiers */
export type ShadowDepthPreset = (typeof SHADOW_DEPTH_PRESETS)[number];

/** Card shadow colour presets */
export type ShadowColorPreset = (typeof SHADOW_COLOR_PRESETS)[number];

/** Per-view visual defaults */
export interface ViewDefaults {
  // Card size
  cardSize: number;
  // Title
  titleProperty: string;
  titleLines: number;
  titleColor: TextColorPreset;
  titleColorCustom: string;
  titleColorProperty: string;
  iconProperty: string;
  iconPosition: 'left' | 'top' | 'title';
  iconColor: TextColorPreset;
  iconColorCustom: string;
  iconColorProperty: string;
  subtitleProperty: string;
  subtitlePosition: 'above' | 'below';
  subtitleLines: number;
  subtitleColor: TextColorPreset;
  subtitleColorCustom: string;
  subtitleColorProperty: string;
  // Text preview
  textPreviewProperty: string;
  showNoteContent: boolean;
  textPreviewLines: number;
  textPreviewColor: TextColorPreset;
  textPreviewColorCustom: string;
  textPreviewColorProperty: string;
  // Image
  imageProperty: string;
  showFileImages: 'always' | 'if-unavailable' | 'never';
  imageFormat: 'thumbnail' | 'cover' | 'poster' | 'backdrop';
  posterDisplayMode: 'fade' | 'overlay';
  tint: 'dark' | 'light' | 'adapt';
  posterInteractToShowDetails: boolean;
  thumbnailSize: number;
  imagePosition: 'left' | 'right' | 'top' | 'bottom';
  imageFit: 'crop' | 'contain';
  imageRatio: number;
  // Properties
  propertyNamePosition: 'hide' | 'inline' | 'above';
  propertyNameColor: TextColorPreset;
  propertyNameColorCustom: string;
  propertyNameColorProperty: string;
  propertyValueColor: TextColorPreset;
  propertyValueColorCustom: string;
  propertyValueColorProperty: string;
  showPropertiesSideBySide: boolean;
  rightSidePropertyPosition: 'left' | 'column' | 'right';
  invertPropertyPairing: string;
  showPropertiesAbove: boolean;
  invertPropertyPosition: string;
  urlProperty: string;
  // Card
  cardBackgroundColor: CardBackgroundPreset;
  cardBackgroundColorCustom: string;
  cardBackgroundColorProperty: string;
  cardBorderColor: TextColorPreset;
  cardBorderColorCustom: string;
  cardBorderColorProperty: string;
  cardBorderThickness: number;
  cardShadowDepth: ShadowDepthPreset;
  cardShadowDepthHover: ShadowDepthPreset;
  cardShadowColor: ShadowColorPreset;
  cardShadowColorCustom: string;
  cardShadowColorProperty: string;
  // Other
  minimumColumns: 1 | 2;
  cardGap: number;
  embeddedHeight: number;
  viewBackgroundColor: ViewBackgroundPreset;
  viewBackgroundColorCustom: string;
  cssclasses: string;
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
  | 'card-disconnected-fallback';

// ============================================================================
// View State Interfaces (shared between grid-view.ts and masonry-view.ts)
// ============================================================================

/** What a file's image property resolved to. Written as one unit, because the
 *  five fields are decided together and any split lets a card read a colour
 *  that belongs to a different outcome. */
export interface ImageOutcome {
  images: string | string[] | null;
  hasImage: boolean;
  /** CSS colour the image property resolved to, or null when it named images. */
  color: string | null;
  /** Registered icon id the image property resolved to, or null. Never set alongside `color`. */
  icon: string | null;
  /** Emoji the image property resolved to, or null. Never set alongside `color` or `icon`. */
  emoji: string | null;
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

/** Render version and abort control */
export interface RenderState {
  version: number;
  abortController: AbortController | null;
  lastRenderHash: string;
  lastSettingsHash: string | null;
  lastPropertySetHash: string | null;
  lastSettingsHashExcludingOrder: string | null;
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

/** Keyboard focus state */
export interface FocusState {
  cardIndex: number;
  hoveredEl: HTMLElement | null;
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
