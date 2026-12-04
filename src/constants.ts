import type {
  PluginSettings,
  ViewDefaults,
  ViewKind,
  SettingsTemplate,
  DisplaySettings,
} from './types';

/** Valid image file extensions supported by the plugin: Obsidian's own image formats plus `.ico`, which Obsidian does not embed but which decodes in Chromium and WebKit. */
export const VALID_IMAGE_EXTENSIONS: string[] = [
  'avif',
  'bmp',
  'gif',
  'ico',
  'jpeg',
  'jpg',
  'png',
  'svg',
  'webp',
];

/** Dynamic Views Help, the site built from `help/`; keep in step with `baseUrl` in `help/site.yaml` and `help/quartz.config.yaml`. Opened by the Open help command and the Help row in the settings tab. */
export const HELP_URL = 'https://churnish.github.io/dynamic-views/';

/** Bases view type strings the plugin registers. Single source of truth —
 *  grid-view.ts and masonry-view.ts import these rather than declaring their own. */
export const GRID_VIEW_TYPE = 'dynamic-views-grid';
export const MASONRY_VIEW_TYPE = 'dynamic-views-masonry';

/** The class on the element each view's full render draws its cards into, which is also its keyboard-nav container: Grid's card feed, Masonry's masonry container. The stylesheet spells the same names out. */
export const GRID_CONTAINER_CLASS = 'dynamic-views-grid';
export const MASONRY_CONTAINER_CLASS = 'dynamic-views-masonry';

/** Whether `type` is Dynamic Views' Grid or Masonry view type. */
export function isCardViewType(
  type: string
): type is typeof GRID_VIEW_TYPE | typeof MASONRY_VIEW_TYPE {
  return type === GRID_VIEW_TYPE || type === MASONRY_VIEW_TYPE;
}

/** One card view's identity, as every site that names both views reads it. */
export interface CardViewDefinition<Kind extends ViewKind = ViewKind> {
  kind: Kind;
  type: typeof GRID_VIEW_TYPE | typeof MASONRY_VIEW_TYPE;
  /** A proper noun, never sentence-cased: the Bases view name, and the view's word in every ribbon, command, menu and notice. "Grid" rather than "Cards", which names the built-in Bases view. */
  label: string;
  icon: string;
}

/**
 * The card views the plugin registers — the one table registration, ribbons, commands, menus and notices all read.
 *
 * Keyed by kind, and the mapped type fails to compile when a kind is missing or a row names another. Iterated through `Object.values`, which keeps insertion order for these non-numeric keys, so Grid comes first everywhere the pair is listed.
 */
export const CARD_VIEWS: {
  readonly [Kind in ViewKind]: Readonly<CardViewDefinition<Kind>>;
} = {
  grid: {
    kind: 'grid',
    type: GRID_VIEW_TYPE,
    label: 'Grid',
    icon: 'lucide-grid-2x-2',
  },
  masonry: {
    kind: 'masonry',
    type: MASONRY_VIEW_TYPE,
    label: 'Masonry',
    icon: 'panels-right-bottom',
  },
};

/** Every view kind, in table order — for stores keyed by kind. */
export const VIEW_KINDS: readonly ViewKind[] = Object.values(CARD_VIEWS).map(
  (view) => view.kind
);

/**
 * Defaults for the display settings — see DisplaySettings (types.ts).
 */
export const DISPLAY_SETTINGS: DisplaySettings = {
  // Title
  showFileTypeBadge: false,
  // Text preview
  omitFirstLineInTextPreview: 'ifMatchesTitle',
  // Properties
  listSeparator: '',
  hideMissingProperties: false,
  hideEmptyProperties: 'names-hidden',
  truncateLongProperties: false,
  // Dates
  dateFormat: '',
  timeFormat: '',
  dateTimeFormat: '',
  shortenRecentTimestamps: false,
  shortenPastTimestamps: false,
  // Images
  disableImageViewer: false,
  dimImagesInDarkMode: false,
  disableImageNavigation: false,
  // Poster
  disableHoverZoom: false,
  trimLetterboxBars: 'masonry',
  // Cover
  coverNavigationMode: 'scrub',
};

/** Every DisplaySettings key, in table order. */
export const DISPLAY_SETTING_KEYS: readonly (keyof DisplaySettings)[] =
  Object.keys(DISPLAY_SETTINGS) as (keyof DisplaySettings)[];

export const PLUGIN_SETTINGS: PluginSettings = {
  openFilesFromTitle: false,
  openRandomFileInNewTab: true,
  matchTimestampToSortOrder: false,
  // Empty reads as the file's own file.ctime and file.mtime (resolveCreatedTimeProperty, resolveModifiedTimeProperty), never a Bases display name, which changes with the app language
  createdTimeProperty: '',
  modifiedTimeProperty: '',
  disableSidebarSwipe: true,
  revealInNotebookNavigator: 'disable',
  showYouTubeThumbnails: true,
  showCardLinkImages: true,
  folderCommands: true,
  fullScreen: true,
  ...DISPLAY_SETTINGS,
};

/**
 * The title a brand-new view is seeded with.
 *
 * NOT `VIEW_DEFAULTS.titleProperty`, which is `''`: the empty default is what
 * makes a cleared picker mean "no title", so the starting value has to be
 * written into the view's config instead. `planViewConfigRepair` does that
 * once, in its uninitialized branch, before the view first reads its settings; both
 * views mirror it through `templateOverrides` for a config the pass has not
 * reached yet, so no paint is titleless.
 */
export const SEEDED_TITLE_PROPERTY = 'file.name';

/**
 * The overrides a genuinely new view renders with: the title seed, then a
 * resolvable saved template layered on top so a template naming its own title
 * wins. Built only by `newViewOverridesFor` (core/base-file.ts), which also
 * decides which views get it — the settings-panel schema defaults and the
 * render path's own fallback both read it there, so the seed-then-template
 * order and the new-view test are each written once.
 */
export function newViewOverrides(
  template?: SettingsTemplate
): Partial<ViewDefaults> {
  return {
    titleProperty: SEEDED_TITLE_PROPERTY,
    ...template,
  };
}

export const VIEW_DEFAULTS: ViewDefaults = {
  // Card size
  cardSize: 300,
  // Title
  titleProperty: '',
  titleLines: 2,
  titleColor: 'normal',
  titleCustomColor: '',
  titleColorProperty: '',
  iconProperty: '',
  iconPosition: 'top',
  // Matches titleColor: a deliberately colored title does not tint the icon
  // unless the icon is set to match.
  iconColor: 'normal',
  iconCustomColor: '',
  iconColorProperty: '',
  subtitleProperty: '',
  subtitlePosition: 'below',
  subtitleLines: 2,
  subtitleColor: 'faint',
  subtitleCustomColor: '',
  subtitleColorProperty: '',
  // Text preview
  textPreviewProperty: '',
  showNoteContentIfPropertyUnavailable: true,
  textPreviewLines: 5,
  textPreviewColor: 'muted',
  textPreviewCustomColor: '',
  textPreviewColorProperty: '',
  // Image
  imageProperty: '',
  showFileImages: 'always',
  imageFormat: 'thumbnail',
  imageDisplayMode: 'fade',
  tint: 'adapt',
  interactToShowDetails: false,
  imageSize: 80,
  imagePosition: 'right',
  imageFit: 'crop',
  imageRatio: 1.0,
  // Properties
  propertyNames: 'inline',
  propertyNameColor: 'faint',
  customPropertyNameColor: '',
  propertyNameColorProperty: '',
  propertyValueColor: 'muted',
  customPropertyValueColor: '',
  propertyValueColorProperty: '',
  showPropertiesSideBySide: false,
  invertPairingForProperty: '',
  urlProperty: '',
  // Card
  cardBackgroundColor: 'flat',
  cardCustomBackgroundColor: '',
  cardBackgroundColorProperty: '',
  cardBorderColor: 'faint',
  customBorderColor: '',
  cardBorderColorProperty: '',
  cardBorderThickness: 1,
  cardShadowDepth: 'none',
  showShadowOnHoverOnly: false,
  cardShadowColor: 'default',
  customShadowColor: '',
  cardShadowColorProperty: '',
  // View
  minimumColumns: 1 as const,
  cardGap: 8,
  // 800 matches Obsidian's own cap on embedded search queries (app.css `.internal-query .search-result-container`): a card list has no natural height, so an uncapped embed grows the note unbounded (#435). Clearing the field lifts the cap, matching native Bases embeds, which carry none
  embeddedHeight: 800,
  viewBackgroundColor: 'default',
  viewCustomBackgroundColor: '',
  cssClasses: '',
};

/** Masonry defaults to 2 minimum columns; all other view types default to 1. */
export function getMinimumColumnsDefault(viewType?: ViewKind): 1 | 2 {
  return viewType === 'masonry' ? 2 : 1;
}

/**
 * The layout a Grid ↔ Masonry switch carries minimumColumns over from, or undefined when nothing is carried: no switch, no layout recorded, or a value already stored.
 *
 * minimumColumns is the one setting whose default differs by layout, so a view that never chose a column count would otherwise change it on every switch. Shared by the repair that writes the carried value (`planViewConfigRepair`) and the settings menu that shows it before that repair has run (`getBasesViewOptions`), so the two cannot disagree.
 */
export function carriedMinimumColumnsKind(
  viewKind: ViewKind | undefined,
  previousKind: ViewKind | undefined,
  storedValue: unknown
): ViewKind | undefined {
  if (storedValue !== undefined) return undefined;
  return previousKind !== viewKind ? previousKind : undefined;
}

/** Bases YAML's dropdown spelling for a resolved minimumColumns value. */
export function toMinimumColumnsYaml(value: 1 | 2): 'one' | 'two' {
  return value === 1 ? 'one' : 'two';
}

/**
 * The minimumColumns value a stored config value names, or undefined for anything else — which has no per-field default to repair it to, unlike every other enum field.
 *
 * Accepts Bases' own dropdown spelling ('one'/'two') and the bare number 1/2 — a hand-edited file can hold one, and so can a view whose template was injected before that injection converted it to the dropdown spelling. A ```base code block is never repaired, so there this reader is the only thing that honors a number.
 */
export function fromMinimumColumnsYaml(value: unknown): 1 | 2 | undefined {
  if (value === 'one' || value === 1) return 1;
  if (value === 'two' || value === 2) return 2;
  return undefined;
}

/**
 * The defaults a view of this kind resolves against: `VIEW_DEFAULTS`, then the kind's own minimumColumns default — the one setting whose default differs by layout.
 *
 * Shared by the settings menu's defaults, the settings reader and the template extractor, so all three layer the same table.
 */
export function effectiveViewDefaults(viewKind?: ViewKind): ViewDefaults {
  return {
    ...VIEW_DEFAULTS,
    minimumColumns: getMinimumColumnsDefault(viewKind),
  };
}

// interactToShowDetails excluded — toggling requires re-render to wire hover intent + tap handlers
// embeddedHeight excluded — although its cap is only a CSS variable, it resizes the pane, which Masonry's virtual scroll and Grid's content-visibility gating both read, so it needs the normal render path
// cardBorderThickness excluded — it resizes the CARD, feeding the cover, poster and backdrop insets, which Masonry's virtual scroll and Grid's content-visibility gating both read through card size, so it needs the normal render path. Measured: listing it here saved nothing anyway — a thickness change rebuilt every card either way, where a genuinely CSS-only key reuses them all.
// Members are typed so a typo fails to compile rather than silently routing that
// setting through the full render path; the annotation keeps .has() taking the
// plain strings Object.entries() hands the caller.
//
// Color and shadow-depth keys are NOT spelled here — they never alter card
// geometry or content either, but re-spelling the same ~30 keys view-colors.ts
// already tables would let the two lists drift apart.
// change-detection.ts derives them from VIEW_COLOR_SETTINGS / VIEW_BACKGROUND_SETTING
// (key, customKey, propertyKey) and unions them with this set into the
// CSS_ONLY_SETTINGS_KEYS it exports.
export const NON_COLOR_CSS_ONLY_SETTINGS_KEYS: ReadonlySet<string> = new Set<
  keyof ViewDefaults
>([
  'textPreviewLines',
  'imageRatio',
  'imageSize',
  'imageDisplayMode',
  'tint',
  'imageFit',
  // Both surviving values leave the subtitle a sibling of .card-title inside
  // .card-title-block and differ only by flex `order`, so the class swap alone
  // moves it — no card DOM changes.
  'subtitlePosition',
  // The class swap alone repaints every card's shadow — no card DOM changes.
  'showShadowOnHoverOnly',
]);

/** Custom event dispatched when plugin-level settings change */
export const PLUGIN_SETTINGS_CHANGE = 'dynamic-views-plugin-settings';

/** Custom event dispatched when a layout's saved default settings are saved or reset, carrying that layout's kind */
export const SETTINGS_TEMPLATE_CHANGE = 'dynamic-views-settings-template';
