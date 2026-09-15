/**
 * Settings schema
 * Defines settings structure for Bases views
 */

import { Platform } from 'obsidian';
import type {
  BasesPropertyId,
  BasesViewConfig,
  BasesAllOptions,
} from 'obsidian';
import type {
  PluginSettings,
  ViewDefaults,
  ResolvedSettings,
  TextColorPreset,
  ViewBackgroundPreset,
  CardBackgroundPreset,
  ShadowDepthPreset,
  ShadowColorPreset,
} from '../types';
import { VIEW_DEFAULTS, BASES_DEFAULTS } from '../constants';
import {
  VALID_VIEW_VALUES,
  VIEW_DEFAULTS_RANGES,
  FRACTIONAL_VIEW_DEFAULTS,
  parseEmbeddedHeight,
} from './view-validation';
import { stripNotePrefix } from './property-display';
import type { CustomColorSettingKey, PresetSettingKey } from './preset-values';

/** Masonry defaults to 2 minimum columns; all other view types default to 1. */
export function getMinimumColumnsDefault(viewType?: string): 1 | 2 {
  return viewType === 'masonry' ? 2 : 1;
}

/** Minimal Bases config interface — subset of BasesViewConfig used by settings readers */
interface BasesConfig {
  get(key: string): unknown;
  getOrder(): string[];
}

/**
 * Read a boolean config value, falling back on anything non-boolean.
 * Shared by readBasesSettings and the schema's shouldHide closures so a
 * hand-edited YAML string like "true" hides the same rows it disables.
 */
function getConfigBool(
  config: Pick<BasesConfig, 'get'> | undefined,
  key: string,
  fallback: boolean
): boolean {
  const value = config?.get(key);
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * Every example spells the SAME colour on purpose — three notations for red read
 * as "these are the accepted notations", where three different colours would read
 * as "pick one of these", the way the comma-separated placeholders on `Invert
 * pairing for property` and `CSS classes` do.
 */
const CUSTOM_COLOR_PLACEHOLDER = '#ff0000, rgb(255 0 0), red';

const TEXT_COLOR_OPTIONS: Record<TextColorPreset, string> = {
  faint: 'Faint',
  muted: 'Muted',
  normal: 'Normal',
  accent: 'Accent',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  cyan: 'Cyan',
  blue: 'Blue',
  purple: 'Purple',
  pink: 'Pink',
  custom: 'Custom',
};

const VIEW_BACKGROUND_OPTIONS: Record<ViewBackgroundPreset, string> = {
  default: 'Default',
  accent: 'Accent',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  cyan: 'Cyan',
  blue: 'Blue',
  purple: 'Purple',
  pink: 'Pink',
  flexoki: 'Flexoki',
  ayu: 'Ayu',
  catppuccin: 'Catppuccin',
  everforest: 'Everforest',
  gruvbox: 'Gruvbox',
  nord: 'Nord',
  'rose-pine': 'Rosé Pine',
  solarized: 'Solarized',
  custom: 'Custom',
};

const CARD_BACKGROUND_OPTIONS: Record<CardBackgroundPreset, string> = {
  flat: 'Flat',
  subtle: 'Subtle',
  strong: 'Strong',
  accent: 'Accent',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  cyan: 'Cyan',
  blue: 'Blue',
  purple: 'Purple',
  pink: 'Pink',
  custom: 'Custom',
};

const SHADOW_DEPTH_OPTIONS: Record<ShadowDepthPreset, string> = {
  none: 'None',
  subtle: 'Subtle',
  soft: 'Soft',
  dramatic: 'Dramatic',
};

const SHADOW_COLOR_OPTIONS: Record<ShadowColorPreset, string> = {
  default: 'Default',
  accent: 'Accent',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  cyan: 'Cyan',
  blue: 'Blue',
  purple: 'Purple',
  pink: 'Pink',
  custom: 'Custom',
};

/**
 * Bases view options for card/masonry views
 * These options appear in the Bases view configuration menu
 *
 * Called by Obsidian BEFORE the view constructor — schema defaults determine
 * what new views show in the settings GUI. When a template exists, its values
 * replace the static defaults so new views immediately reflect template settings.
 *
 * @param viewType - "grid" or "masonry" to look up the correct settings template
 * @param config - Runtime config passed by Obsidian (undocumented — official type says no param)
 */
export function getBasesViewOptions(
  viewType?: 'grid' | 'masonry',
  config?: BasesViewConfig
): BasesAllOptions[] {
  // Merge settings template into defaults for NEW views only.
  // Existing views (have an id from cleanUpBaseFile) use plain defaults —
  // otherwise template-polluted defaults override user-cleared settings.
  const d = { ...VIEW_DEFAULTS, ...BASES_DEFAULTS };
  // Apply view-type-specific defaults before template merge so template can override them
  d.minimumColumns = getMinimumColumnsDefault(viewType);
  if (viewType) {
    try {
      const plugin = window.app?.plugins?.plugins?.['dynamic-views'];
      const pm = (
        plugin as unknown as {
          persistenceManager?: {
            getSettingsTemplate(
              viewType: string
            ): { settings?: Record<string, unknown> } | undefined;
          };
        }
      )?.persistenceManager;
      if (pm) {
        // Must agree with readBasesSettings(templateOverrides) and
        // cleanUpBaseFile()'s YAML template injection on "new view" detection.
        const isNewView = !config || config.get('id') == null;
        if (isNewView) {
          const template = pm.getSettingsTemplate(viewType);
          if (template) {
            Object.assign(d, template);
          }
        }
      }
    } catch {
      // Plugin not ready yet — use static defaults
    }
  }

  // Cache property registry once (used by imageProperty filter)
  const propertyInfos = window.app?.metadataCache?.getAllPropertyInfos?.();

  /** Raw config value for a colour dropdown. Type-check only — validation against VALID_VIEW_VALUES happens in readBasesSettings, not here. */
  const colorValue = (key: string, fallback: string): string => {
    const v = config?.get(key);
    return typeof v === 'string' ? v : fallback;
  };

  /** Gate shared by the title rows — nothing renders a title without this toggle. */
  const titleHidden = (): boolean =>
    !getConfigBool(config, 'displayFirstAsTitle', d.displayFirstAsTitle);

  /** Gate shared by the subtitle rows. displaySecondAsSubtitle can stay stored as true while displayFirstAsTitle is off, so both are tested. */
  const subtitleHidden = (): boolean =>
    titleHidden() ||
    !getConfigBool(
      config,
      'displaySecondAsSubtitle',
      d.displaySecondAsSubtitle
    );

  /** Gate shared by the text preview rows — no source property and no content fallback means no preview. */
  const textPreviewHidden = (): boolean =>
    !(config?.get('textPreviewProperty') ?? d.textPreviewProperty) &&
    (config?.get('fallbackToContent') ?? d.fallbackToContent) === false;

  /** Gate shared by the property name rows — a hidden name has no colour to set. */
  const propertyNamesHidden = (): boolean =>
    (config?.get('propertyNames') ?? d.propertyNames) === 'hide';

  /**
   * One custom-colour text field, shown only while its partner dropdown reads
   * Custom — and, where the partner itself is conditional, only while `hidden`
   * agrees. Nine rows share this shape, and a hand-written `shouldHide` that
   * names the wrong partner leaves a field the view never reads.
   */
  const customColorRow = (
    displayName: string,
    key: CustomColorSettingKey,
    presetKey: PresetSettingKey,
    hidden?: () => boolean
  ) => ({
    type: 'text',
    displayName,
    key,
    placeholder: CUSTOM_COLOR_PLACEHOLDER,
    default: d[key],
    shouldHide: () =>
      (hidden?.() ?? false) || colorValue(presetKey, d[presetKey]) !== 'custom',
  });

  /** Count properties that render as property rows (excludes text preview, URL, and position-derived title/subtitle — none of these render as property rows). Memoized per getBasesViewOptions invocation. */
  let _displayableCountCache: number | null = null;
  function getDisplayablePropertyCount(): number {
    if (_displayableCountCache !== null) return _displayableCountCache;
    if (!config) return 0;
    const order = config.getOrder();
    const configStr = (key: string, fallback: string): string => {
      const v = config.get(key);
      return typeof v === 'string' ? v : fallback;
    };
    const excluded = new Set(
      [
        configStr('textPreviewProperty', d.textPreviewProperty),
        configStr('urlProperty', d.urlProperty),
      ].filter(Boolean)
    );
    for (const prop of getPositionTitleProps()) {
      excluded.add(prop);
    }
    _displayableCountCache = excluded.size
      ? order.filter((id) => !excluded.has(String(id))).length
      : order.length;
    return _displayableCountCache;
  }

  /** Properties currently displayed as title/subtitle (position-based). Memoized per getBasesViewOptions invocation. */
  let _positionTitlePropsCache: Set<string> | null = null;
  function getPositionTitleProps(): Set<string> {
    if (_positionTitlePropsCache) return _positionTitlePropsCache;
    if (!config) return new Set();
    const rawFirst = config.get('displayFirstAsTitle');
    const displayFirst =
      typeof rawFirst === 'boolean' ? rawFirst : d.displayFirstAsTitle;
    if (!displayFirst) return new Set();

    const order = config.getOrder();
    const configStr = (key: string, fallback: string): string => {
      const v = config.get(key);
      return typeof v === 'string' ? v : fallback;
    };
    const special = new Set(
      [
        configStr('textPreviewProperty', d.textPreviewProperty),
        configStr('urlProperty', d.urlProperty),
        configStr('imageProperty', d.imageProperty),
      ].filter(Boolean)
    );
    const candidates = special.size
      ? order.filter((id) => !special.has(String(id)))
      : order;

    const result = new Set<string>();
    if (candidates[0]) {
      result.add(String(candidates[0]));
      const rawSecond = config.get('displaySecondAsSubtitle');
      const displaySecond =
        typeof rawSecond === 'boolean' ? rawSecond : d.displaySecondAsSubtitle;
      if (displaySecond && candidates[1]) {
        result.add(String(candidates[1]));
      }
    }
    _positionTitlePropsCache = result;
    return result;
  }

  const schema = [
    {
      type: 'slider',
      displayName: 'Card size',
      key: 'cardSize',
      min: 50,
      max: 800,
      step: 10,
      default: d.cardSize,
    },
    {
      type: 'group',
      displayName: 'Title',
      items: [
        {
          type: 'toggle',
          displayName: 'Display first property as title',
          key: 'displayFirstAsTitle',
          default: d.displayFirstAsTitle,
        },
        {
          type: 'slider',
          displayName: 'Title lines',
          key: 'titleLines',
          min: 1,
          max: 5,
          step: 1,
          default: d.titleLines,
          shouldHide: titleHidden,
        },
        {
          type: 'dropdown',
          displayName: 'Title color',
          key: 'titleColor',
          options: TEXT_COLOR_OPTIONS,
          default: d.titleColor,
          shouldHide: titleHidden,
        },
        customColorRow(
          'Custom title color',
          'titleColorCustom',
          'titleColor',
          titleHidden
        ),
        {
          type: 'toggle',
          displayName: 'Display second property as subtitle',
          key: 'displaySecondAsSubtitle',
          default: d.displaySecondAsSubtitle,
          shouldHide: titleHidden,
        },
        {
          // Both toggles gate this: subtitleProperty is position-derived and only
          // set when both are on, and displaySecondAsSubtitle can stay stored as
          // true while displayFirstAsTitle is off (its own row is hidden then).
          type: 'slider',
          displayName: 'Subtitle lines',
          key: 'subtitleLines',
          min: 1,
          max: 5,
          step: 1,
          default: d.subtitleLines,
          shouldHide: subtitleHidden,
        },
        {
          type: 'dropdown',
          displayName: 'Subtitle color',
          key: 'subtitleColor',
          options: TEXT_COLOR_OPTIONS,
          default: d.subtitleColor,
          shouldHide: subtitleHidden,
        },
        customColorRow(
          'Custom subtitle color',
          'subtitleColorCustom',
          'subtitleColor',
          subtitleHidden
        ),
      ],
    },
    {
      type: 'group',
      displayName: 'Text preview',
      items: [
        {
          type: 'property',
          displayName: 'Text preview property',
          key: 'textPreviewProperty',
          placeholder: 'Visible property',
          default: d.textPreviewProperty,
          filter: (prop: BasesPropertyId) =>
            config
              ? config.getOrder().some((id) => String(id) === String(prop)) &&
                !getPositionTitleProps().has(String(prop))
              : true,
        },
        {
          type: 'toggle',
          displayName: 'Show note content if property unavailable',
          key: 'fallbackToContent',
          default: d.fallbackToContent,
        },
        {
          type: 'slider',
          displayName: 'Lines',
          key: 'textPreviewLines',
          min: 1,
          max: 10,
          step: 1,
          default: d.textPreviewLines,
          shouldHide: textPreviewHidden,
        },
        {
          type: 'dropdown',
          displayName: 'Color',
          key: 'textPreviewColor',
          options: TEXT_COLOR_OPTIONS,
          default: d.textPreviewColor,
          shouldHide: textPreviewHidden,
        },
        customColorRow(
          'Custom color',
          'textPreviewColorCustom',
          'textPreviewColor',
          textPreviewHidden
        ),
      ],
    },
    {
      type: 'group',
      displayName: 'Image',
      items: [
        {
          type: 'property',
          displayName: 'Image property',
          key: 'imageProperty',
          placeholder: 'Property',
          default: d.imageProperty,
          filter: (prop: BasesPropertyId) => {
            if (prop.startsWith('file.')) return false;
            if (prop.startsWith('formula.')) return true;
            if (!propertyInfos) return true;
            const widget = propertyInfos[stripNotePrefix(prop)]?.widget;
            return !widget || widget === 'text' || widget === 'multitext';
          },
        },
        {
          type: 'dropdown',
          displayName: 'Show file images',
          key: 'showFileImages',
          options: {
            always: 'Always',
            'if-unavailable': 'If property unavailable',
            never: 'Never',
          },
          default: d.showFileImages,
        },
        {
          type: 'dropdown',
          displayName: 'Format',
          key: 'imageFormat',
          options: {
            thumbnail: 'Thumbnail',
            cover: 'Cover',
            poster: 'Poster',
            backdrop: 'Backdrop',
          },
          default: d.imageFormat,
          shouldHide: () =>
            !(config?.get('imageProperty') || d.imageProperty) &&
            (config?.get('showFileImages') ?? d.showFileImages) === 'never',
        },
        {
          type: 'dropdown',
          displayName: 'Display mode',
          key: 'posterDisplayMode',
          options: {
            fade: 'Fade',
            overlay: 'Overlay',
          },
          default: d.posterDisplayMode,
          shouldHide: () =>
            (config?.get('imageFormat') ?? d.imageFormat) !== 'poster' ||
            (!(config?.get('imageProperty') || d.imageProperty) &&
              (config?.get('showFileImages') ?? d.showFileImages) === 'never'),
        },
        {
          type: 'dropdown',
          displayName: 'Tint',
          key: 'tint',
          options: {
            dark: 'Dark',
            light: 'Light',
            adapt: 'Adapt to color scheme',
          },
          default: d.tint,
          shouldHide: () => {
            const format = config?.get('imageFormat') ?? d.imageFormat;
            return (
              (format !== 'poster' && format !== 'backdrop') ||
              (!(config?.get('imageProperty') || d.imageProperty) &&
                (config?.get('showFileImages') ?? d.showFileImages) === 'never')
            );
          },
        },
        {
          type: 'toggle',
          displayName: 'Interact to show details',
          key: 'posterInteractToReveal',
          default: d.posterInteractToReveal,
          shouldHide: () =>
            (config?.get('imageFormat') ?? d.imageFormat) !== 'poster' ||
            (!(config?.get('imageProperty') || d.imageProperty) &&
              (config?.get('showFileImages') ?? d.showFileImages) === 'never'),
        },
        {
          type: 'slider',
          displayName: 'Size',
          key: 'thumbnailSize',
          min: 64,
          max: 128,
          step: 1,
          default: d.thumbnailSize,
          shouldHide: () =>
            (config?.get('imageFormat') ?? d.imageFormat) !== 'thumbnail' ||
            (!(config?.get('imageProperty') || d.imageProperty) &&
              (config?.get('showFileImages') ?? d.showFileImages) === 'never'),
        },
        {
          type: 'dropdown',
          displayName: 'Position',
          key: 'imagePosition',
          options: {
            left: 'Left',
            right: 'Right',
            top: 'Top',
            bottom: 'Bottom',
          },
          default: d.imagePosition,
          shouldHide: () =>
            (config?.get('imageFormat') ?? d.imageFormat) === 'poster' ||
            (config?.get('imageFormat') ?? d.imageFormat) === 'backdrop' ||
            (!(config?.get('imageProperty') || d.imageProperty) &&
              (config?.get('showFileImages') ?? d.showFileImages) === 'never'),
        },
        {
          type: 'dropdown',
          displayName: 'Fit',
          key: 'imageFit',
          options: {
            crop: 'Crop',
            contain: 'Contain',
          },
          default: d.imageFit,
          shouldHide: () =>
            (config?.get('imageFormat') ?? d.imageFormat) === 'backdrop' ||
            (!(config?.get('imageProperty') || d.imageProperty) &&
              (config?.get('showFileImages') ?? d.showFileImages) === 'never'),
        },
        {
          type: 'slider',
          displayName: 'Ratio',
          key: 'imageRatio',
          min: 0.25,
          max: 2.5,
          step: 0.05,
          default: d.imageRatio,
          shouldHide: () =>
            (config?.get('imageFormat') ?? d.imageFormat) === 'backdrop' ||
            (!(config?.get('imageProperty') || d.imageProperty) &&
              (config?.get('showFileImages') ?? d.showFileImages) === 'never'),
        },
      ],
    },
    {
      type: 'group',
      displayName: 'Properties',
      items: [
        {
          type: 'dropdown',
          displayName: 'Property names',
          key: 'propertyNames',
          options: {
            above: 'Above',
            inline: 'Inline',
            hide: 'Hide',
          },
          default: d.propertyNames,
        },
        {
          type: 'dropdown',
          displayName: 'Property name color',
          key: 'propertyNameColor',
          options: TEXT_COLOR_OPTIONS,
          default: d.propertyNameColor,
          shouldHide: propertyNamesHidden,
        },
        customColorRow(
          'Custom property name color',
          'propertyNameColorCustom',
          'propertyNameColor',
          propertyNamesHidden
        ),
        {
          type: 'dropdown',
          displayName: 'Property value color',
          key: 'propertyValueColor',
          options: TEXT_COLOR_OPTIONS,
          default: d.propertyValueColor,
        },
        customColorRow(
          'Custom property value color',
          'propertyValueColorCustom',
          'propertyValueColor'
        ),
        {
          type: 'property',
          displayName: 'URL property',
          key: 'urlProperty',
          placeholder: 'Visible property',
          default: d.urlProperty,
          filter: (prop: BasesPropertyId) =>
            config
              ? config.getOrder().some((id) => String(id) === String(prop)) &&
                !getPositionTitleProps().has(String(prop))
              : true,
        },
        {
          type: 'toggle',
          displayName: 'Pair properties',
          key: 'pairProperties',
          default: d.pairProperties,
          shouldHide: () => getDisplayablePropertyCount() <= 1,
        },
        {
          type: 'dropdown',
          displayName: 'Right property position',
          key: 'rightPropertyPosition',
          options: {
            left: 'Left',
            column: 'Column',
            right: 'Right',
          },
          default: d.rightPropertyPosition,
          shouldHide: () =>
            getDisplayablePropertyCount() <= 1 ||
            (config?.get('pairProperties') ?? d.pairProperties) === false,
        },
        {
          type: 'text',
          displayName: 'Invert pairing for property',
          key: 'invertPropertyPairing',
          placeholder: 'Comma-separated if multiple',
          default: d.invertPropertyPairing,
          shouldHide: () => getDisplayablePropertyCount() <= 1,
        },
      ],
    },
    {
      type: 'group',
      displayName: 'Card',
      items: [
        {
          type: 'dropdown',
          displayName: 'Color',
          key: 'cardColor',
          options: CARD_BACKGROUND_OPTIONS,
          default: d.cardColor,
        },
        customColorRow('Custom color', 'cardColorCustom', 'cardColor'),
        {
          type: 'dropdown',
          displayName: 'Border color',
          key: 'cardBorderColor',
          options: TEXT_COLOR_OPTIONS,
          default: d.cardBorderColor,
        },
        customColorRow(
          'Custom border color',
          'cardBorderColorCustom',
          'cardBorderColor'
        ),
        {
          type: 'dropdown',
          displayName: 'Shadow depth',
          key: 'cardShadowDepth',
          options: SHADOW_DEPTH_OPTIONS,
          default: d.cardShadowDepth,
        },
        {
          type: 'dropdown',
          displayName: 'Shadow depth on hover',
          key: 'cardShadowDepthHover',
          options: SHADOW_DEPTH_OPTIONS,
          default: d.cardShadowDepthHover,
        },
        {
          type: 'dropdown',
          displayName: 'Shadow color',
          key: 'cardShadowColor',
          options: SHADOW_COLOR_OPTIONS,
          default: d.cardShadowColor,
        },
        customColorRow(
          'Custom shadow color',
          'cardShadowColorCustom',
          'cardShadowColor'
        ),
      ],
    },
    {
      type: 'group',
      displayName: 'View',
      items: [
        {
          // Hidden on phone: a phone pane is too narrow for the gap to be worth tuning,
          // and the key is desktop/tablet only. Must hide rather than fall through —
          // otherwise a phone would edit the desktop value.
          type: 'slider',
          displayName: 'Card gap',
          key: 'cardGapDesktop',
          min: 0,
          max: 64,
          step: 1,
          default: d.cardGapDesktop,
          shouldHide: () => Platform.isPhone,
        },
        {
          // Always visible: getBasesViewOptions is handed no element, leaf or
          // container, so whether this view is embedded cannot be determined
          // when the schema is built. Outside an embed it simply has no effect.
          // Text rather than a slider: a slider at 0 reads as "zero height" with
          // nothing on screen to convey the "no cap" sentinel, and any ceiling a
          // slider needs is one a tall pane can legitimately exceed.
          type: 'text',
          displayName: 'Embedded height',
          key: 'embeddedHeight',
          placeholder: '600',
          // Only the defaults table and stored templates hold a number; the
          // YAML and this control both carry the string form, so the default
          // has to be converted here. The 0 default becomes an empty field so
          // the placeholder shows through.
          default: d.embeddedHeight > 0 ? String(d.embeddedHeight) : '',
        },
        {
          type: 'dropdown',
          displayName: 'Background',
          key: 'viewBackground',
          options: VIEW_BACKGROUND_OPTIONS,
          default: d.viewBackground,
        },
        customColorRow(
          'Custom background color',
          'viewBackgroundCustom',
          'viewBackground'
        ),
        {
          type: 'dropdown',
          displayName: 'Minimum columns',
          key: 'minimumColumns',
          options: {
            one: 'One',
            two: 'Two',
          },
          default: d.minimumColumns === 1 ? 'one' : 'two', // Set at line 51 via getMinimumColumnsDefault()
        },
        {
          type: 'text',
          displayName: 'CSS classes',
          key: 'cssclasses',
          placeholder: 'Comma-separated if multiple',
          default: d.cssclasses,
        },
        {
          type: 'toggle',
          displayName: 'Save as default settings',
          key: 'isTemplate',
          default: false,
        },
      ],
    },
  ];
  // Schema objects use widened string types; assertion is safe because
  // the literal structure matches BasesAllOptions discriminated union members.
  return schema as BasesAllOptions[];
}

/**
 * Additional options specific to Masonry view
 */
export function getMasonryViewOptions(
  config?: BasesViewConfig
): BasesAllOptions[] {
  return getBasesViewOptions('masonry', config);
}

/** Type-safe config value getters with fallback to defaults */
function createConfigGetters(config: BasesConfig) {
  return {
    // Empty string "" is a valid user choice (intentionally cleared field)
    getString: (key: string, fallback: string): string => {
      const value = config.get(key);
      if (value !== undefined && value !== null) {
        return typeof value === 'string' ? value : fallback;
      }
      return fallback;
    },
    getBool: (key: string, fallback: boolean): boolean =>
      getConfigBool(config, key, fallback),
    // Clamped to the schema's slider bounds: a hand-edited .base file can carry
    // any number, and out-of-range values reach CSS variables and layout math.
    getNumber: (key: string, fallback: number): number => {
      const value = config.get(key);
      if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
      const range = VIEW_DEFAULTS_RANGES[key];
      if (!range) return value;
      const clamped = Math.min(Math.max(value, range[0]), range[1]);
      return FRACTIONAL_VIEW_DEFAULTS.has(key) ? clamped : Math.round(clamped);
    },
    // Cannot go through getNumber: the Embedded height text control writes a
    // string, which getNumber rejects outright. An absent key still falls
    // through to the caller's defaults so a template seats a new view.
    getEmbeddedHeight: (fallback: number): number => {
      const value = config.get('embeddedHeight');
      if (value === undefined || value === null) return fallback;
      return parseEmbeddedHeight(value);
    },
  };
}

/** Validate a config value against VALID_VIEW_VALUES, with optional stale config fallback */
function getValidEnum<T extends string>(
  config: BasesConfig,
  field: keyof typeof VALID_VIEW_VALUES,
  defaultValue: T,
  previousValue?: T
): T {
  const value = config.get(field);
  const valid = VALID_VIEW_VALUES[field];
  if (valid?.includes(value as string)) return value as T;
  if (previousValue !== undefined) return previousValue;
  return defaultValue;
}

/**
 * Read settings from Bases config
 * Maps Bases config values to ResolvedSettings by merging:
 *   VIEW_DEFAULTS (overridden by config) + pluginSettings
 *
 * @param previousSettings - Optional previous settings to use as fallback when
 *   config.get() returns undefined. This prevents stale Obsidian updates from
 *   reverting user settings to defaults. MUST come from the same Bases view:
 *   the fallback fires on an ABSENT key as readily as an invalid one, so
 *   settings resolved for a different view leak their omitted keys across the
 *   switch. Callers go through `CardViewShared.staleConfigFallback()`.
 */
export function readBasesSettings(
  config: BasesConfig,
  pluginSettings: PluginSettings,
  viewType?: 'grid' | 'masonry',
  previousSettings?: Partial<ResolvedSettings>,
  templateOverrides?: Partial<ViewDefaults>
): ResolvedSettings {
  // Template overrides serve as fallbacks for new views whose config isn't populated yet.
  // View-type-specific defaults applied before template so template can override them.
  const defaults = {
    ...VIEW_DEFAULTS,
    ...BASES_DEFAULTS,
    minimumColumns: getMinimumColumnsDefault(viewType),
    ...templateOverrides,
  };

  const { getString, getBool, getNumber, getEmbeddedHeight } =
    createConfigGetters(config);

  // Read special-purpose properties first (needed to exclude from title/subtitle)
  let textPreviewProperty = getString(
    'textPreviewProperty',
    defaults.textPreviewProperty
  );
  let urlProperty = getString('urlProperty', defaults.urlProperty);
  const imageProperty = getString('imageProperty', defaults.imageProperty);

  // Position-based title/subtitle: derive from getOrder() positions
  // Skip properties with special roles (text preview, URL button, image)
  const displayFirstAsTitle = getBool(
    'displayFirstAsTitle',
    defaults.displayFirstAsTitle
  );
  const displaySecondAsSubtitle = getBool(
    'displaySecondAsSubtitle',
    defaults.displaySecondAsSubtitle
  );
  const order = config.getOrder();
  const specialProps = new Set(
    [textPreviewProperty, urlProperty, imageProperty].filter(Boolean)
  );
  const candidateOrder = specialProps.size
    ? order.filter((id) => !specialProps.has(String(id)))
    : order;
  let titleProperty = '';
  let subtitleProperty = '';
  let _skipLeadingProperties = 0;
  if (displayFirstAsTitle && candidateOrder[0]) {
    titleProperty = String(candidateOrder[0]);
    _skipLeadingProperties = order.indexOf(candidateOrder[0]) + 1;
    if (displaySecondAsSubtitle && candidateOrder[1]) {
      subtitleProperty = String(candidateOrder[1]);
      _skipLeadingProperties = order.indexOf(candidateOrder[1]) + 1;
    }
  }

  // Properties hidden from the view remain in config but aren't resolved
  const orderSet = new Set(order.map(String));
  if (textPreviewProperty && !orderSet.has(textPreviewProperty))
    textPreviewProperty = '';
  if (urlProperty && !orderSet.has(urlProperty)) urlProperty = '';

  // Read ViewDefaults from Bases config
  // Note: propertyNames and imageFormat use previousSettings for stale config fallback
  const viewSettings: ViewDefaults = {
    cardSize: getNumber('cardSize', defaults.cardSize),
    titleProperty,
    titleLines: getNumber('titleLines', defaults.titleLines),
    titleColor: getValidEnum(config, 'titleColor', defaults.titleColor),
    titleColorCustom: getString('titleColorCustom', defaults.titleColorCustom),
    subtitleProperty,
    subtitleLines: getNumber('subtitleLines', defaults.subtitleLines),
    subtitleColor: getValidEnum(
      config,
      'subtitleColor',
      defaults.subtitleColor
    ),
    subtitleColorCustom: getString(
      'subtitleColorCustom',
      defaults.subtitleColorCustom
    ),
    displayFirstAsTitle,
    displaySecondAsSubtitle,
    textPreviewProperty,
    fallbackToContent: getBool('fallbackToContent', defaults.fallbackToContent),
    textPreviewLines: getNumber('textPreviewLines', defaults.textPreviewLines),
    textPreviewColor: getValidEnum(
      config,
      'textPreviewColor',
      defaults.textPreviewColor
    ),
    textPreviewColorCustom: getString(
      'textPreviewColorCustom',
      defaults.textPreviewColorCustom
    ),
    imageProperty,
    showFileImages: getValidEnum(
      config,
      'showFileImages',
      defaults.showFileImages
    ),
    imageFormat: getValidEnum(
      config,
      'imageFormat',
      defaults.imageFormat,
      previousSettings?.imageFormat
    ),
    thumbnailSize: getNumber('thumbnailSize', defaults.thumbnailSize),
    imagePosition: getValidEnum(
      config,
      'imagePosition',
      defaults.imagePosition
    ),
    imageFit: getValidEnum(config, 'imageFit', defaults.imageFit),
    posterDisplayMode: getValidEnum(
      config,
      'posterDisplayMode',
      defaults.posterDisplayMode
    ),
    tint: getValidEnum(config, 'tint', defaults.tint),
    posterInteractToReveal: getBool(
      'posterInteractToReveal',
      defaults.posterInteractToReveal
    ),
    imageRatio: getNumber('imageRatio', defaults.imageRatio),
    propertyNames: getValidEnum(
      config,
      'propertyNames',
      defaults.propertyNames,
      previousSettings?.propertyNames
    ),
    propertyNameColor: getValidEnum(
      config,
      'propertyNameColor',
      defaults.propertyNameColor
    ),
    propertyNameColorCustom: getString(
      'propertyNameColorCustom',
      defaults.propertyNameColorCustom
    ),
    propertyValueColor: getValidEnum(
      config,
      'propertyValueColor',
      defaults.propertyValueColor
    ),
    propertyValueColorCustom: getString(
      'propertyValueColorCustom',
      defaults.propertyValueColorCustom
    ),
    pairProperties: getBool('pairProperties', defaults.pairProperties),
    rightPropertyPosition: getValidEnum(
      config,
      'rightPropertyPosition',
      defaults.rightPropertyPosition
    ),
    invertPropertyPairing: getString(
      'invertPropertyPairing',
      defaults.invertPropertyPairing
    ),
    showPropertiesAbove: defaults.showPropertiesAbove,
    invertPropertyPosition: defaults.invertPropertyPosition,
    urlProperty,
    cardColor: getValidEnum(config, 'cardColor', defaults.cardColor),
    cardColorCustom: getString('cardColorCustom', defaults.cardColorCustom),
    cardBorderColor: getValidEnum(
      config,
      'cardBorderColor',
      defaults.cardBorderColor
    ),
    cardBorderColorCustom: getString(
      'cardBorderColorCustom',
      defaults.cardBorderColorCustom
    ),
    cardShadowDepth: getValidEnum(
      config,
      'cardShadowDepth',
      defaults.cardShadowDepth
    ),
    cardShadowDepthHover: getValidEnum(
      config,
      'cardShadowDepthHover',
      defaults.cardShadowDepthHover
    ),
    cardShadowColor: getValidEnum(
      config,
      'cardShadowColor',
      defaults.cardShadowColor
    ),
    cardShadowColorCustom: getString(
      'cardShadowColorCustom',
      defaults.cardShadowColorCustom
    ),
    minimumColumns: (() => {
      const value = config.get('minimumColumns');
      if (value === 'one' || value === 1) return 1;
      if (value === 'two' || value === 2) return 2;
      // defaults already has template overrides merged — use it for both view types.
      return defaults.minimumColumns === 1 ? 1 : 2;
    })(),
    cardGapDesktop: getNumber('cardGapDesktop', defaults.cardGapDesktop),
    embeddedHeight: getEmbeddedHeight(defaults.embeddedHeight),
    viewBackground: getValidEnum(
      config,
      'viewBackground',
      defaults.viewBackground
    ),
    viewBackgroundCustom: getString(
      'viewBackgroundCustom',
      defaults.viewBackgroundCustom
    ),
    cssclasses: getString('cssclasses', defaults.cssclasses),
  };

  // Merge: pluginSettings + config-derived ViewDefaults + computed fields
  return {
    ...pluginSettings,
    ...viewSettings,
    _skipLeadingProperties,
  };
}

/**
 * Extract view-specific settings from Bases config for template storage
 * Only extracts ViewDefaults keys
 * Returns sparse object — only includes values that differ from defaults
 */
export function extractBasesTemplate(
  config: BasesConfig,
  defaults: ViewDefaults,
  viewType: 'grid' | 'masonry'
): Partial<ViewDefaults> {
  // Merge BASES_DEFAULTS so fallbacks and sparse filter use actual Bases defaults
  const mergedDefaults = { ...defaults, ...BASES_DEFAULTS };
  // Apply view-type-specific defaults before template merge
  mergedDefaults.minimumColumns = getMinimumColumnsDefault(viewType);

  const { getString, getBool, getNumber, getEmbeddedHeight } =
    createConfigGetters(config);

  // Extract all values with type coercion
  const full: ViewDefaults = {
    cardSize: getNumber('cardSize', mergedDefaults.cardSize),
    titleProperty: mergedDefaults.titleProperty,
    titleLines: getNumber('titleLines', mergedDefaults.titleLines),
    titleColor: getValidEnum(config, 'titleColor', mergedDefaults.titleColor),
    titleColorCustom: getString(
      'titleColorCustom',
      mergedDefaults.titleColorCustom
    ),
    subtitleProperty: mergedDefaults.subtitleProperty,
    subtitleLines: getNumber('subtitleLines', mergedDefaults.subtitleLines),
    subtitleColor: getValidEnum(
      config,
      'subtitleColor',
      mergedDefaults.subtitleColor
    ),
    subtitleColorCustom: getString(
      'subtitleColorCustom',
      mergedDefaults.subtitleColorCustom
    ),
    displayFirstAsTitle: getBool(
      'displayFirstAsTitle',
      mergedDefaults.displayFirstAsTitle
    ),
    displaySecondAsSubtitle: getBool(
      'displaySecondAsSubtitle',
      mergedDefaults.displaySecondAsSubtitle
    ),
    textPreviewProperty: getString(
      'textPreviewProperty',
      mergedDefaults.textPreviewProperty
    ),
    fallbackToContent: getBool(
      'fallbackToContent',
      mergedDefaults.fallbackToContent
    ),
    textPreviewLines: getNumber(
      'textPreviewLines',
      mergedDefaults.textPreviewLines
    ),
    textPreviewColor: getValidEnum(
      config,
      'textPreviewColor',
      mergedDefaults.textPreviewColor
    ),
    textPreviewColorCustom: getString(
      'textPreviewColorCustom',
      mergedDefaults.textPreviewColorCustom
    ),
    imageProperty: getString('imageProperty', mergedDefaults.imageProperty),
    showFileImages: getValidEnum(
      config,
      'showFileImages',
      mergedDefaults.showFileImages
    ),
    imageFormat: getValidEnum(
      config,
      'imageFormat',
      mergedDefaults.imageFormat
    ),
    thumbnailSize: getNumber('thumbnailSize', mergedDefaults.thumbnailSize),
    imagePosition: getValidEnum(
      config,
      'imagePosition',
      mergedDefaults.imagePosition
    ),
    imageFit: getValidEnum(config, 'imageFit', mergedDefaults.imageFit),
    posterDisplayMode: getValidEnum(
      config,
      'posterDisplayMode',
      mergedDefaults.posterDisplayMode
    ),
    tint: getValidEnum(config, 'tint', mergedDefaults.tint),
    posterInteractToReveal: getBool(
      'posterInteractToReveal',
      mergedDefaults.posterInteractToReveal
    ),
    imageRatio: getNumber('imageRatio', mergedDefaults.imageRatio),
    propertyNames: getValidEnum(
      config,
      'propertyNames',
      mergedDefaults.propertyNames
    ),
    propertyNameColor: getValidEnum(
      config,
      'propertyNameColor',
      mergedDefaults.propertyNameColor
    ),
    propertyNameColorCustom: getString(
      'propertyNameColorCustom',
      mergedDefaults.propertyNameColorCustom
    ),
    propertyValueColor: getValidEnum(
      config,
      'propertyValueColor',
      mergedDefaults.propertyValueColor
    ),
    propertyValueColorCustom: getString(
      'propertyValueColorCustom',
      mergedDefaults.propertyValueColorCustom
    ),
    pairProperties: getBool('pairProperties', mergedDefaults.pairProperties),
    rightPropertyPosition: getValidEnum(
      config,
      'rightPropertyPosition',
      mergedDefaults.rightPropertyPosition
    ),
    invertPropertyPairing: getString(
      'invertPropertyPairing',
      mergedDefaults.invertPropertyPairing
    ),
    showPropertiesAbove: mergedDefaults.showPropertiesAbove,
    invertPropertyPosition: mergedDefaults.invertPropertyPosition,
    urlProperty: getString('urlProperty', mergedDefaults.urlProperty),
    cardColor: getValidEnum(config, 'cardColor', mergedDefaults.cardColor),
    cardColorCustom: getString(
      'cardColorCustom',
      mergedDefaults.cardColorCustom
    ),
    cardBorderColor: getValidEnum(
      config,
      'cardBorderColor',
      mergedDefaults.cardBorderColor
    ),
    cardBorderColorCustom: getString(
      'cardBorderColorCustom',
      mergedDefaults.cardBorderColorCustom
    ),
    cardShadowDepth: getValidEnum(
      config,
      'cardShadowDepth',
      mergedDefaults.cardShadowDepth
    ),
    cardShadowDepthHover: getValidEnum(
      config,
      'cardShadowDepthHover',
      mergedDefaults.cardShadowDepthHover
    ),
    cardShadowColor: getValidEnum(
      config,
      'cardShadowColor',
      mergedDefaults.cardShadowColor
    ),
    cardShadowColorCustom: getString(
      'cardShadowColorCustom',
      mergedDefaults.cardShadowColorCustom
    ),
    minimumColumns: (() => {
      const value = config.get('minimumColumns');
      if (value === 'one' || value === 1) return 1;
      if (value === 'two' || value === 2) return 2;
      return mergedDefaults.minimumColumns;
    })(),
    cardGapDesktop: getNumber('cardGapDesktop', mergedDefaults.cardGapDesktop),
    embeddedHeight: getEmbeddedHeight(mergedDefaults.embeddedHeight),
    viewBackground: getValidEnum(
      config,
      'viewBackground',
      mergedDefaults.viewBackground
    ),
    viewBackgroundCustom: getString(
      'viewBackgroundCustom',
      mergedDefaults.viewBackgroundCustom
    ),
    cssclasses: getString('cssclasses', mergedDefaults.cssclasses),
  };

  // Filter to only non-default values (sparse)
  const result: Partial<ViewDefaults> = {};
  for (const key of Object.keys(full) as (keyof ViewDefaults)[]) {
    // minimumColumns has a view-type-specific default (masonry=2, grid=1)
    if (key === 'minimumColumns') {
      const minColDefault = getMinimumColumnsDefault(viewType);
      if (full[key] !== minColDefault) {
        (result as Record<string, unknown>)[key] = full[key];
      }
      continue;
    }
    if (full[key] !== mergedDefaults[key]) {
      (result as Record<string, unknown>)[key] = full[key];
    }
  }
  return result;
}
