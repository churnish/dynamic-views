import type { PluginSettings, ViewDefaults, BasesDefaults } from './types';

/** Valid image file extensions supported by the plugin */
export const VALID_IMAGE_EXTENSIONS: string[] = [
  'avif',
  'bmp',
  'gif',
  'jpeg',
  'jpg',
  'png',
  'svg',
  'webp',
];

export const PLUGIN_SETTINGS: PluginSettings = {
  randomizeAction: 'shuffle',
  openOnTitle: false,
  openRandomInNewTab: true,
  smartTimestamp: true,
  createdTimeProperty: 'created time',
  modifiedTimeProperty: 'modified time',
  preventSidebarSwipe: true,
  revealInNotebookNavigator: 'disable',
  showYoutubeThumbnails: true,
  showCardLinkCovers: true,
  folderCommands: true,
  fullScreen: true,
};

export const VIEW_DEFAULTS: ViewDefaults = {
  // Card size
  cardSize: 300,
  // Title
  titleProperty: 'file.name',
  titleLines: 2,
  titleColor: 'normal',
  titleColorCustom: '',
  subtitleProperty: 'file.folder',
  subtitleLines: 2,
  subtitleColor: 'faint',
  subtitleColorCustom: '',
  // Position-based title/subtitle
  displayFirstAsTitle: false,
  displaySecondAsSubtitle: false,
  // Text preview
  textPreviewProperty: '',
  fallbackToContent: true,
  textPreviewLines: 5,
  textPreviewColor: 'muted',
  textPreviewColorCustom: '',
  // Image
  imageProperty: '',
  showFileImages: 'always',
  imageFormat: 'thumbnail',
  posterDisplayMode: 'fade',
  tint: 'adapt',
  posterInteractToReveal: false,
  thumbnailSize: 80,
  imagePosition: 'right',
  imageFit: 'crop',
  imageRatio: 1.0,
  // Properties
  propertyNames: 'hide',
  propertyNameColor: 'faint',
  propertyValueColor: 'muted',
  propertyNameColorCustom: '',
  propertyValueColorCustom: '',
  pairProperties: false,
  rightPropertyPosition: 'column',
  invertPropertyPairing: '',
  showPropertiesAbove: false,
  invertPropertyPosition: '',
  urlProperty: '',
  // Card
  cardColor: 'subtle',
  cardColorCustom: '',
  cardBorderColor: 'faint',
  cardBorderColorCustom: '',
  cardShadowDepth: 'none',
  cardShadowDepthHover: 'none',
  cardShadowColor: 'default',
  cardShadowColorCustom: '',
  // Other
  minimumColumns: 1 as const,
  cardGapDesktop: 8,
  // Matches obsidian-maps' DEFAULT_MAP_HEIGHT so both plugins cap embeds alike
  embeddedHeight: 0,
  viewBackground: 'default',
  viewBackgroundCustom: '',
  cssclasses: '',
};

export const BASES_DEFAULTS: BasesDefaults = {
  displayFirstAsTitle: true,
  displaySecondAsSubtitle: false,
  propertyNames: 'inline',
};

/** Default Bases UI state (collapsedGroups only) */
export const DEFAULT_BASES_STATE = {
  collapsedGroups: [] as string[],
};

// posterInteractToReveal excluded — toggling requires re-render to wire hover intent + tap handlers
// embeddedHeight excluded — it resizes the pane, which Masonry's virtual scroll and
// Grid's content-visibility gating both read, so it needs the normal render path
export const CSS_ONLY_SETTINGS_KEYS = new Set([
  'textPreviewLines',
  'imageRatio',
  'thumbnailSize',
  'posterDisplayMode',
  'tint',
  'imageFit',
  // Colour never alters card geometry or content, so it stays out of the render hash
  'titleColor',
  'titleColorCustom',
  'subtitleColor',
  'subtitleColorCustom',
  'textPreviewColor',
  'textPreviewColorCustom',
  'propertyNameColor',
  'propertyNameColorCustom',
  'propertyValueColor',
  'propertyValueColorCustom',
  'cardColor',
  'cardColorCustom',
  'cardBorderColor',
  'cardBorderColorCustom',
  'cardShadowDepth',
  'cardShadowDepthHover',
  'cardShadowColor',
  'cardShadowColorCustom',
  'viewBackground',
  'viewBackgroundCustom',
]);

export const ORDER_DERIVED_SETTINGS_KEYS = new Set([
  'titleProperty',
  'subtitleProperty',
  '_skipLeadingProperties',
]);

/** Custom event dispatched when plugin-level settings change */
export const PLUGIN_SETTINGS_CHANGE = 'dynamic-views-plugin-settings';
