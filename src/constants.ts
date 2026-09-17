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
  smartTimestamp: false,
  createdTimeProperty: 'created time',
  modifiedTimeProperty: 'modified time',
  preventSidebarSwipe: true,
  revealInNotebookNavigator: 'disable',
  showYoutubeThumbnails: true,
  showCardLinkCovers: true,
  folderCommands: true,
  fullScreen: true,
};

/**
 * The title a brand-new view is seeded with.
 *
 * NOT `VIEW_DEFAULTS.titleProperty`, which is `''`: the empty default is what
 * makes a cleared picker mean "no title", so the starting value has to be
 * written into the view's YAML instead. `cleanUpBaseFile` does that once, in
 * its `isNew` branch, and both views mirror it through `templateOverrides` so
 * the first paint is already titled rather than titleless.
 */
export const SEEDED_TITLE_PROPERTY = 'file.name';

export const VIEW_DEFAULTS: ViewDefaults = {
  // Card size
  cardSize: 300,
  // Title
  titleProperty: '',
  titleLines: 2,
  titleColor: 'normal',
  titleColorCustom: '',
  titleColorProperty: '',
  iconProperty: '',
  iconPosition: 'top',
  // Matches titleColor: a deliberately coloured title no longer tints the icon
  // unless the icon is set to match.
  iconColor: 'normal',
  iconColorCustom: '',
  iconColorProperty: '',
  subtitleProperty: '',
  subtitlePosition: 'below',
  subtitleLines: 2,
  subtitleColor: 'faint',
  subtitleColorCustom: '',
  subtitleColorProperty: '',
  // Text preview
  textPreviewProperty: '',
  showNoteContent: true,
  textPreviewLines: 5,
  textPreviewColor: 'muted',
  textPreviewColorCustom: '',
  textPreviewColorProperty: '',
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
  propertyNameColorCustom: '',
  propertyNameColorProperty: '',
  propertyValueColor: 'muted',
  propertyValueColorCustom: '',
  propertyValueColorProperty: '',
  pairProperties: false,
  rightPropertyPosition: 'column',
  invertPropertyPairing: '',
  showPropertiesAbove: false,
  invertPropertyPosition: '',
  urlProperty: '',
  // Card
  cardBackgroundColor: 'flat',
  cardBackgroundColorCustom: '',
  cardBackgroundColorProperty: '',
  cardBorderColor: 'faint',
  cardBorderColorCustom: '',
  cardBorderColorProperty: '',
  cardBorderThickness: 1,
  cardShadowDepth: 'none',
  cardShadowDepthHover: 'none',
  cardShadowColor: 'default',
  cardShadowColorCustom: '',
  cardShadowColorProperty: '',
  // Other
  minimumColumns: 1 as const,
  cardGap: 8,
  // 0 means "no cap", matching a native Bases embed, which carries none: the
  // field is left empty and the cap is cleared rather than written as 0px. A
  // card list has no natural height, so a cap has to be asked for (#435).
  embeddedHeight: 0,
  viewBackground: 'default',
  viewBackgroundCustom: '',
  cssclasses: '',
};

export const BASES_DEFAULTS: BasesDefaults = {
  propertyNames: 'inline',
};

/** Default Bases UI state (collapsedGroups only) */
export const DEFAULT_BASES_STATE = {
  collapsedGroups: [] as string[],
};

// posterInteractToReveal excluded — toggling requires re-render to wire hover intent + tap handlers
// embeddedHeight excluded — it resizes the pane, which Masonry's virtual scroll and
// Grid's content-visibility gating both read, so it needs the normal render path
// cardBorderThickness excluded for the same reason one level down: it resizes the
// CARD, feeding the cover, poster and backdrop insets and the in-flow title
// divider. Measured: listing it here saved nothing anyway — a thickness change
// rebuilt every card either way, where a genuinely CSS-only key reuses them all.
// Members are typed so a typo fails to compile rather than silently routing that
// setting through the full render path; the annotation keeps .has() taking the
// plain strings Object.entries() hands the caller.
export const CSS_ONLY_SETTINGS_KEYS: ReadonlySet<string> = new Set<
  keyof ViewDefaults
>([
  'textPreviewLines',
  'imageRatio',
  'thumbnailSize',
  'posterDisplayMode',
  'tint',
  'imageFit',
  // Colour and shadow depth never alter card geometry or content, so they stay out of the render hash
  // The *Property keys are listed for the same reason, but they are NOT inert:
  // computeRenderHashes re-adds a derived token per setting so that entering,
  // leaving and re-pointing property mode still take the full render path, where
  // data-transform computes the per-card overrides. Listing them here is what
  // keeps a stored-but-unused property key from triggering a render on its own.
  'titleColor',
  'titleColorCustom',
  'titleColorProperty',
  // iconProperty is deliberately absent — it changes card DOM, so it takes the
  // normal render path
  'iconColor',
  'iconColorCustom',
  'iconColorProperty',
  'subtitleColor',
  'subtitleColorCustom',
  'subtitleColorProperty',
  'textPreviewColor',
  'textPreviewColorCustom',
  'textPreviewColorProperty',
  'propertyNameColor',
  'propertyNameColorCustom',
  'propertyNameColorProperty',
  'propertyValueColor',
  'propertyValueColorCustom',
  'propertyValueColorProperty',
  'cardBackgroundColor',
  'cardBackgroundColorCustom',
  'cardBackgroundColorProperty',
  'cardBorderColor',
  'cardBorderColorCustom',
  'cardBorderColorProperty',
  'cardShadowDepth',
  'cardShadowDepthHover',
  'cardShadowColor',
  'cardShadowColorCustom',
  'cardShadowColorProperty',
  'viewBackground',
  'viewBackgroundCustom',
]);

/** Custom event dispatched when plugin-level settings change */
export const PLUGIN_SETTINGS_CHANGE = 'dynamic-views-plugin-settings';
