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
} from './core/preset-values';

/** Plugin-level settings (settings tab only, not per-view) */
export interface PluginSettings {
  randomizeAction: string;
  openOnTitle: boolean;
  openRandomInNewTab: boolean;
  smartTimestamp: boolean;
  createdTimeProperty: string;
  modifiedTimeProperty: string;
  preventSidebarSwipe: boolean;
  revealInNotebookNavigator: 'disable' | 'files-folders' | 'tags' | 'all';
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
  iconPosition: 'left' | 'right' | 'top' | 'bottom' | 'title';
  iconColor: TextColorPreset;
  iconColorCustom: string;
  iconColorProperty: string;
  subtitleProperty: string;
  subtitlePosition: 'above' | 'inline' | 'below';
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
  posterInteractToReveal: boolean;
  thumbnailSize: number;
  imagePosition: 'left' | 'right' | 'top' | 'bottom';
  imageFit: 'crop' | 'contain';
  imageRatio: number;
  // Properties
  propertyNames: 'hide' | 'inline' | 'above';
  propertyNameColor: TextColorPreset;
  propertyNameColorCustom: string;
  propertyNameColorProperty: string;
  propertyValueColor: TextColorPreset;
  propertyValueColorCustom: string;
  propertyValueColorProperty: string;
  pairProperties: boolean;
  rightPropertyPosition: 'left' | 'column' | 'right';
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
  viewBackground: ViewBackgroundPreset;
  viewBackgroundCustom: string;
  cssclasses: string;
}

/** Bases-only defaults (overrides VIEW_DEFAULTS for Bases views) */
export interface BasesDefaults {
  propertyNames: 'hide' | 'inline' | 'above';
}

/** Fully resolved settings — the merge of PluginSettings + ViewDefaults */
export type ResolvedSettings = PluginSettings &
  ViewDefaults & {
    /** syntaxName → displayName map from Bases config (set at normalization point, not persisted) */
    _displayNameMap?: Record<string, string>;
  };

/** Bases-only UI state (persisted per .base file by view ID) */
export interface BasesUIState {
  collapsedGroups: string[];
}

/** Saved settings snapshot applied as defaults to new views of the same type */
export type SettingsTemplate = Partial<ViewDefaults>;

export interface PluginData {
  pluginSettings: Partial<PluginSettings>;
  templates: Partial<Record<'grid' | 'masonry', SettingsTemplate>>;
  basesStates: Record<string, BasesUIState>;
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
 *  Two maps rather than one, because the Style Settings invalidation drops text
 *  previews alone and must leave the image outcomes standing. */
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
  lastStyleSettingsHash: string | null;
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
