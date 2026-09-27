/**
 * Preset option lists — the single source for every string-preset view setting.
 *
 * Each family is spelled once here and reaches its three consumers by derivation:
 * types.ts builds the union from it, view-validation.ts uses the array itself as
 * the allowed-values list, and settings-schema.ts types its options map as
 * Record<union, string>. A value added here therefore fails to compile until
 * every consumer accounts for it, where three hand-maintained copies let one
 * drift silently.
 *
 * Order is the order the dropdowns present, and nothing else reads it.
 *
 * This module imports nothing, which is what lets types.ts pull the arrays in
 * without a cycle.
 */

/**
 * The eight theme colour names, spelled once and spread into every family
 * below at its own position. Order and values must stay identical across
 * families — this is what enforces that.
 */
export const THEME_COLOR_PRESETS = [
  'red',
  'orange',
  'yellow',
  'green',
  'cyan',
  'blue',
  'purple',
  'pink',
] as const;

/** Colour presets shared by every text element and by the card border */
export const TEXT_COLOR_PRESETS = [
  'faint',
  'muted',
  'normal',
  'accent',
  ...THEME_COLOR_PRESETS,
  'property',
  'custom',
] as const;

/** View background presets — theme colours plus the named colour schemes */
export const VIEW_BACKGROUND_PRESETS = [
  'default',
  'accent',
  ...THEME_COLOR_PRESETS,
  'flexoki',
  'ayu',
  'catppuccin',
  'everforest',
  'gruvbox',
  'nord',
  'rose-pine',
  'solarized',
  'custom',
] as const;

/** Card background presets — surface tiers plus the theme colours */
export const CARD_BACKGROUND_PRESETS = [
  'flat',
  'subtle',
  'strong',
  'accent',
  ...THEME_COLOR_PRESETS,
  'property',
  'custom',
] as const;

/** Card shadow depth tiers */
export const SHADOW_DEPTH_PRESETS = [
  'none',
  'subtle',
  'soft',
  'dramatic',
] as const;

/** Card shadow colour presets */
export const SHADOW_COLOR_PRESETS = [
  'default',
  'accent',
  ...THEME_COLOR_PRESETS,
  'property',
  'custom',
] as const;

/**
 * ViewDefaults keys whose value is one of the families above.
 *
 * Stated as a literal union rather than derived from ViewDefaults: every consumer
 * indexes ViewDefaults with it, so a key that stops existing there fails to
 * compile at the use site.
 */
export type PresetSettingKey =
  | 'titleColor'
  | 'iconColor'
  | 'subtitleColor'
  | 'textPreviewColor'
  | 'propertyNameColor'
  | 'propertyValueColor'
  | 'cardBackgroundColor'
  | 'cardBorderColor'
  | 'cardShadowDepth'
  | 'cardShadowDepthHover'
  | 'cardShadowColor'
  | 'viewBackgroundColor';

/** ViewDefaults keys holding the free-text colour paired with a preset dropdown */
export type CustomColorSettingKey =
  | 'titleColorCustom'
  | 'iconColorCustom'
  | 'subtitleColorCustom'
  | 'textPreviewColorCustom'
  | 'propertyNameColorCustom'
  | 'propertyValueColorCustom'
  | 'cardBackgroundColorCustom'
  | 'cardBorderColorCustom'
  | 'cardShadowColorCustom'
  | 'viewBackgroundColorCustom';

/**
 * ViewDefaults keys naming the property a per-card colour is read from.
 *
 * One per dropdown that offers `property` — view background is absent because it
 * paints one element for the whole view, so a per-card value has nowhere to go.
 *
 * An array rather than a bare union, unlike the two key types above: the schema
 * reader walks it to exclude every colour property from title derivation, and a
 * union alone cannot be iterated.
 */
export const COLOR_PROPERTY_KEYS = [
  'titleColorProperty',
  'iconColorProperty',
  'subtitleColorProperty',
  'textPreviewColorProperty',
  'propertyNameColorProperty',
  'propertyValueColorProperty',
  'cardBackgroundColorProperty',
  'cardBorderColorProperty',
  'cardShadowColorProperty',
] as const;

export type ColorPropertySettingKey = (typeof COLOR_PROPERTY_KEYS)[number];

/**
 * DisplaySettings option lists — typed plugin settings. Values are the
 * option's own spelling, not its class-select suffix
 * — display-styles.ts derives the class name by appending a value to the
 * setting's stem.
 */

/** Crop alignment for images that fit rather than fill their box — Cover, Poster and Backdrop each offer it. */
export const CROP_ALIGNMENT_PRESETS = ['top', 'center', 'bottom'] as const;

/** Which card views a setting applies to. */
export const VIEW_SCOPE_PRESETS = ['grid', 'masonry', 'both', 'none'] as const;

/** Where a cover's shadow falls. */
export const COVER_SHADOW_PRESETS = ['none', 'cover', 'content'] as const;

/** How multi-image covers move between images. */
export const COVER_NAVIGATION_PRESETS = ['scrub', 'slide'] as const;

/** How the file type is shown in the title of non-Markdown files. */
export const FILE_TYPE_INDICATOR_PRESETS = ['none', 'flair', 'icon'] as const;

/** When a note's first line is omitted from its text preview. */
export const OMIT_FIRST_LINE_PRESETS = [
  'always',
  'ifMatchesTitle',
  'never',
] as const;

/** When properties with empty values are hidden. */
export const HIDE_EMPTY_PROPERTIES_PRESETS = [
  'all',
  'names-hidden',
  'show',
] as const;

/** Alignment of a property's value against its inline name, when not shown side-by-side. */
export const PROPERTY_ALIGNMENT_PRESETS = ['left', 'right'] as const;

/** Visual appearance of tags. */
export const TAG_STYLE_PRESETS = [
  'outline',
  'fill',
  'plaintext',
  'theme',
] as const;

/** Which presses reveal in Notebook Navigator instead of the default file explorer — a plugin setting JS reads directly, so it has no page output. */
export const REVEAL_IN_NOTEBOOK_NAVIGATOR_PRESETS = [
  'files-folders',
  'tags',
  'all',
  'disable',
] as const;
