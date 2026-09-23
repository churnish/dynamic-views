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
  ViewKind,
  ResolvedSettings,
  TextColorPreset,
  ViewBackgroundPreset,
  CardBackgroundPreset,
  ShadowDepthPreset,
  ShadowColorPreset,
  SettingsTemplate,
} from '../types';
import { VIEW_DEFAULTS, BASES_DEFAULTS, newViewOverrides } from '../constants';
import {
  VALID_VIEW_VALUES,
  VIEW_DEFAULTS_RANGES,
  FRACTIONAL_VIEW_DEFAULTS,
  parseEmbeddedHeight,
} from './view-validation';
import { stripNotePrefix, isSameProperty } from './property-display';
import { isConfigEmbedded } from '../bases/view-context';
import {
  getConfigBaseFile,
  isUninitializedViewConfig,
} from '../bases/base-file';
import { getFirstPropertyName } from './property-extraction';
import { COLOR_PROPERTY_KEYS } from './preset-values';
import type {
  ColorPropertySettingKey,
  CustomColorSettingKey,
  PresetSettingKey,
} from './preset-values';

/** Masonry defaults to 2 minimum columns; all other view types default to 1. */
export function getMinimumColumnsDefault(viewType?: ViewKind): 1 | 2 {
  return viewType === 'masonry' ? 2 : 1;
}

/** The one PersistenceManager method getBasesViewOptions() needs — stated
 *  structurally rather than imported, to stay out of the main.ts import cycle. */
interface SchemaPersistenceManager {
  getSettingsTemplate(viewType: ViewKind): SettingsTemplate | undefined;
}

/** The part of BasesViewConfig the settings readers use. */
type BasesConfig = Pick<BasesViewConfig, 'get' | 'getOrder'>;

/**
 * Read a boolean config value, falling back on anything non-boolean, so a
 * hand-edited YAML string like "true" resolves to the default rather than to
 * JavaScript truthiness.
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
 * as "pick one of these".
 */
const CUSTOM_COLOR_PLACEHOLDER = '#ff0000, rgb(255 0 0), red';

/** Labels for THEME_COLOR_PRESETS (preset-values.ts), spread into every option
 *  map below at its own position — one source for the eight theme colour names. */
const THEME_COLOR_LABELS = {
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  cyan: 'Cyan',
  blue: 'Blue',
  purple: 'Purple',
  pink: 'Pink',
} as const;

const TEXT_COLOR_OPTIONS: Record<TextColorPreset, string> = {
  faint: 'Faint',
  muted: 'Muted',
  normal: 'Normal',
  accent: 'Accent',
  ...THEME_COLOR_LABELS,
  property: 'Property',
  custom: 'Custom',
};

const VIEW_BACKGROUND_OPTIONS: Record<ViewBackgroundPreset, string> = {
  default: 'Default',
  accent: 'Accent',
  ...THEME_COLOR_LABELS,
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
  ...THEME_COLOR_LABELS,
  property: 'Property',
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
  ...THEME_COLOR_LABELS,
  property: 'Property',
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
  viewType?: ViewKind,
  config?: BasesViewConfig
): BasesAllOptions[] {
  // Merge settings template into defaults for NEW views only.
  // Existing views (stamped `newView: false` by cleanUpBaseFile) use plain
  // defaults — otherwise template-polluted defaults override user-cleared settings.
  const d = { ...VIEW_DEFAULTS, ...BASES_DEFAULTS };
  // Apply view-type-specific defaults before template merge so template can override them
  d.minimumColumns = getMinimumColumnsDefault(viewType);

  // No config at all is Obsidian asking for plain schema defaults, which is the new-view answer.
  const isNewView = !config || isUninitializedViewConfig(config);

  // cleanUpBaseFile seeds the title, but its `.base` write lands up to a save
  // debounce later, so the picker would read empty while the card already shows a
  // title. newViewOverrides seeds it and lets a resolvable template win over the
  // seed. The lookup is gated on viewType exactly like the call it wraps: a
  // structural shape rather than a `DynamicViews` type-only import, since this
  // module sits in the settings-schema -> masonry/grid-view -> main import
  // cycle, where a type-only import back to main.ts resolves to an error type
  // instead of the real class. No try/catch needed below — every step is
  // already optional-chained, so nothing here can throw.
  if (isNewView) {
    const template = viewType
      ? (
          window.app?.plugins?.plugins?.['dynamic-views'] as
            { persistenceManager?: SchemaPersistenceManager } | undefined
        )?.persistenceManager?.getSettingsTemplate(viewType)
      : undefined;
    Object.assign(d, newViewOverrides(template));
  }

  // Cache property registry once (used by the free-text property filter below)
  const propertyInfos = window.app?.metadataCache?.getAllPropertyInfos?.();

  /**
   * Properties that can hold a free-text value — an image path, a URL or a CSS
   * colour. Shared by Image property and the eight colour property pickers, so
   * a property offered for one is offered for all of them.
   */
  const freeTextPropertyFilter = (prop: BasesPropertyId): boolean => {
    if (prop.startsWith('file.')) return false;
    if (prop.startsWith('formula.')) return true;
    if (!propertyInfos) return true;
    const widget = propertyInfos[stripNotePrefix(prop)]?.widget;
    return !widget || widget === 'text' || widget === 'multitext';
  };

  /** Whether the view displays this property at all. */
  const inViewOrder = (prop: BasesPropertyId): boolean => {
    if (!config) return true;
    const id = String(prop);
    return config.getOrder().some((o) => String(o) === id);
  };

  /**
   * Image property and Icon property: free text, and displayed by the view.
   *
   * The order gate is about search, not rendering. Bases' search box matches only
   * the properties a view displays, so `party-popper` or `photo.jpg` held by a
   * hidden property is a value on screen that nothing can find. The eight colour
   * pickers stay ungated for the same reason inverted — see colorPropertyRow.
   */
  const displayedFreeTextFilter = (prop: BasesPropertyId): boolean =>
    freeTextPropertyFilter(prop) && inViewOrder(prop);

  /**
   * The four settings that render a property's own **text** somewhere on the
   * card. One property can fill only one of these roles, so each picker withholds
   * whatever the other three already hold.
   *
   * ORDER IS LOAD-BEARING. `readBasesSettings` de-duplicates along it, first
   * claim winning, and that is only fair because the subtitle is the sole row
   * carrying a `shouldHide` — so it is the only role that can hold a value the
   * user can neither see nor edit, and the only one that should lose a
   * collision. The pickers make a collision unreachable otherwise, leaving just
   * the hidden-subtitle path and a hand-edited file.
   *
   * Adding `shouldHide` to any other row breaks that: a hideable role later in
   * this list would start losing selections the user made in plain sight. Move
   * it ahead of `titleProperty` here, or give de-duplication a real
   * visible-wins rule, before doing so.
   */
  const TEXT_ROLE_KEYS = [
    'titleProperty',
    'subtitleProperty',
    'textPreviewProperty',
    'urlProperty',
  ] as const;
  type TextRoleKey = (typeof TEXT_ROLE_KEYS)[number];

  /** Raw numeric config value, defaulted on anything non-number. */
  const numberValue = (key: string, fallback: number): number => {
    const v = config?.get(key);
    return typeof v === 'number' ? v : fallback;
  };

  /** Raw string config value, defaulted on anything non-string. The schema's only string reader — `getString` is a `createConfigGetters` closure and is not in this scope. Type-check only: validation against VALID_VIEW_VALUES happens in readBasesSettings, not here. */
  const stringValue = (key: string, fallback: string): string => {
    const v = config?.get(key);
    return typeof v === 'string' ? v : fallback;
  };

  /** Raw boolean config value, defaulted on anything non-boolean — the schema's boolean counterpart to stringValue/numberValue. */
  const boolValue = (key: string, fallback: boolean): boolean =>
    getConfigBool(config, key, fallback);

  /**
   * Gate shared by the title rows — a title that does not render.
   *
   * Two ways to get there, and both must be tested. The property can be unset, and
   * it can name a property the view no longer displays: `readBasesSettings` blanks
   * the role in that case, so no title renders while `config` still holds the name.
   * Testing emptiness alone left the gate disagreeing with the card — measured on a
   * view storing `file.name` with it absent from `getOrder()`: 0 of 67 cards drew a
   * title, no card carried `has-title`, and every title row stayed on offer,
   * `Title` in the icon `Position` list included.
   *
   * Deliberately NOT memoised, unlike `getDisplayablePropertyCount()`: Obsidian
   * re-runs `shouldHide` per control on every config change, and the order is one of
   * the things that changes, so a cached set would answer for the previous order.
   *
   * `isDisplayedProperty` rather than `inViewOrder` so the tolerance for a bare vs
   * qualified spelling matches `readBasesSettings` exactly — a gate that disagrees
   * with the read path is the defect this fixes.
   */
  const titleHidden = (): boolean => {
    const prop = stringValue('titleProperty', d.titleProperty).trim();
    if (!prop) return true;
    if (!config) return false;
    return !isDisplayedProperty(prop, new Set(config.getOrder().map(String)));
  };

  /**
   * Whether the property `key` currently names is both set and displayed by
   * the view — the same test `titleHidden()` applies to `titleProperty`,
   * generalised so the icon, text preview and image gates agree with what
   * `readBasesSettings` actually blanks instead of testing presence alone.
   */
  const resolvesToDisplayedProperty = (
    key: 'iconProperty' | 'textPreviewProperty' | 'imageProperty'
  ): boolean => {
    const prop = stringValue(key, d[key]).trim();
    if (!prop) return false;
    if (!config) return true;
    return isDisplayedProperty(prop, new Set(config.getOrder().map(String)));
  };

  /**
   * Gate shared by the three icon colour rows — an unset Icon property renders
   * no custom icon, so its colour has nothing to tint.
   *
   * Deliberately NOT gated on `titleHidden()`, unlike the Title section's rows:
   * the Icon section stays visible with no title property set, so the rows can
   * be configured before the title that carries them exists.
   */
  const iconHidden = (): boolean =>
    !resolvesToDisplayedProperty('iconProperty');

  /** Gate shared by the subtitle rows. A subtitle never renders without a title, and a subtitle property can stay stored while the title one is cleared, so both are tested. */
  const subtitleHidden = (): boolean =>
    titleHidden() ||
    !stringValue('subtitleProperty', d.subtitleProperty).trim();

  /** Gate shared by the three border colour rows — a zero-thickness border draws nothing, so there is no colour to choose. */
  const borderHidden = (): boolean =>
    numberValue('cardBorderThickness', d.cardBorderThickness) === 0;

  /** An embed clips a card's shadow against its own overflow, so all three shadow rows are inert there. Positive evidence only, like the view background: a view never rendered leaves no note and keeps the rows. */
  const shadowsClippedInEmbed = (): boolean => isConfigEmbedded(config);

  /** Gate shared by the three shadow colour rows — with no shadow at rest and none on hover there is nothing to colour. Both depths are tested because either alone still paints one. */
  const shadowHidden = (): boolean =>
    shadowsClippedInEmbed() ||
    (stringValue('cardShadowDepth', d.cardShadowDepth) === 'none' &&
      stringValue('cardShadowDepthHover', d.cardShadowDepthHover) === 'none');

  /**
   * Gate shared by the text preview rows — hidden when the property resolves
   * to no rendered text (unset, hidden from the view's order, or already
   * claimed by a higher-precedence role — title or subtitle) AND the note
   * content fallback is off, so neither source can supply a preview.
   */
  const textPreviewHidden = (): boolean => {
    const prop = stringValue(
      'textPreviewProperty',
      d.textPreviewProperty
    ).trim();
    const claimedByHigherRole =
      !!prop && getTextRoleProps('textPreviewProperty').has(prop);
    const resolves =
      resolvesToDisplayedProperty('textPreviewProperty') &&
      !claimedByHigherRole;
    return !resolves && !boolValue('showNoteContent', d.showNoteContent);
  };

  /** Gate shared by the property name rows — a hidden name has no colour to set. */
  const namesHidden = (): boolean =>
    stringValue('propertyNamePosition', d.propertyNamePosition) === 'hide';

  /** The view background rule is scoped to a standalone bases leaf, so inside an
   *  embed the class is written but paints nothing — the row is not worth
   *  offering. Positive evidence only: a view never rendered leaves no note and
   *  keeps the row. */
  const viewBackgroundColorHidden = (): boolean => isConfigEmbedded(config);

  /**
   * The image format in force, type-checked but not enum-validated — a
   * hand-edited .base file can carry an invalid string, and every caller only
   * ever compares the result against a literal, so an invalid value simply
   * never matches. Enum validation happens in readBasesSettings, not here.
   */
  const currentImageFormat = (): string =>
    stringValue('imageFormat', d.imageFormat);

  /**
   * Gate shared by every row under Image property — with no image property
   * resolving to a displayed value and file images off, no card can show an
   * image, so nothing below has anything to act on.
   */
  const hasNoImageSource = (): boolean =>
    !resolvesToDisplayedProperty('imageProperty') &&
    stringValue('showFileImages', d.showFileImages) === 'never';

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
      (hidden?.() ?? false) ||
      stringValue(presetKey, d[presetKey]) !== 'custom',
  });

  /**
   * One colour property picker, shown only while its partner dropdown reads
   * Property — the same shape as customColorRow, and gated by the same `hidden`
   * closure where the partner itself is conditional.
   *
   * The eight colour pickers are now the only property rows with no `orderSet`
   * gate — the four text roles, Image property and Icon property all require a
   * displayed property. The distinguishing test is searchability, not rendering:
   * those six put a readable value on the card (`photo.jpg`, `party-popper`, a
   * title, a URL), and Bases' search box matches only displayed properties, so a
   * hidden one makes that value unfindable. Nobody searches for `#e63946`.
   * Gating a colour would also mean asking a user to keep a swatch property
   * visible just to tint a card, for a setting whose failure mode is invisible.
   */
  const colorPropertyRow = (
    displayName: string,
    key: ColorPropertySettingKey,
    presetKey: PresetSettingKey,
    hidden?: () => boolean
  ) => ({
    type: 'property',
    displayName,
    key,
    placeholder: 'Property',
    default: d[key],
    filter: freeTextPropertyFilter,
    shouldHide: () =>
      (hidden?.() ?? false) ||
      stringValue(presetKey, d[presetKey]) !== 'property',
  });

  /**
   * Count properties that render as property rows (excludes every live text
   * role — none of those renders as a property row).
   *
   * Deliberately NOT memoised: Obsidian rebuilds the schema once per menu open
   * but re-runs every `shouldHide` after each control change (app.js
   * `updateHiddenOptions`), and the excluded text-role set changes with those
   * edits — a cached count answered for the config as it stood when the menu
   * first opened, going stale within one session the moment a title changed.
   */
  function getDisplayablePropertyCount(): number {
    if (!config) return 0;
    const order = config.getOrder();
    const excluded = getTextRoleProps();
    return excluded.size
      ? order.filter((id) => !isPropertyInSet(String(id), excluded)).length
      : order.length;
  }

  /**
   * A role that cannot render reserves nothing. Only the subtitle is ever inert:
   * `readBasesSettings` blanks it whenever the title is empty, mirroring
   * `subtitleHidden()`, and a subtitle that never renders must not lock its
   * property away from the other three roles — or out of the property rows.
   */
  const isRoleInert = (key: TextRoleKey): boolean =>
    key === 'subtitleProperty' && titleHidden();

  /**
   * The properties the live text roles currently hold. Withheld from the other
   * pickers, and counted out of the displayable property count, because a
   * property already rendered as text is not also a row.
   *
   * `self` is never included: a picker must not reject its own current value, or
   * Obsidian — which seeds the control from `config.get(key) ?? default` and then
   * runs the filter over it — renders the control blank.
   *
   * Deliberately unmemoized: every read goes through `config.get`, so a title
   * changed while the settings pane is open re-gates the other three pickers on
   * the spot rather than at the next `getBasesViewOptions` call.
   */
  function getTextRoleProps(self?: TextRoleKey): Set<string> {
    const held = new Set<string>();
    for (const key of TEXT_ROLE_KEYS) {
      if (key === self || isRoleInert(key)) continue;
      const value = stringValue(key, d[key]);
      if (value) held.add(value);
    }
    return held;
  }

  /** One text-role picker's filter: a property the view shows, and that no other live role has claimed. */
  const roleFilter =
    (self: TextRoleKey) =>
    (prop: BasesPropertyId): boolean => {
      if (!config) return true;
      if (!inViewOrder(prop)) return false;
      return !isPropertyInSet(String(prop), getTextRoleProps(self));
    };

  const schema = [
    {
      type: 'slider',
      displayName: 'Card size',
      key: 'cardSize',
      min: VIEW_DEFAULTS_RANGES.cardSize[0],
      max: VIEW_DEFAULTS_RANGES.cardSize[1],
      step: 10,
      default: d.cardSize,
    },
    {
      type: 'group',
      displayName: 'Title',
      items: [
        {
          type: 'property',
          displayName: 'Title property',
          key: 'titleProperty',
          placeholder: 'Shown property',
          default: d.titleProperty,
          filter: roleFilter('titleProperty'),
        },
        {
          type: 'slider',
          displayName: 'Lines',
          key: 'titleLines',
          min: VIEW_DEFAULTS_RANGES.titleLines[0],
          max: VIEW_DEFAULTS_RANGES.titleLines[1],
          step: 1,
          default: d.titleLines,
          shouldHide: titleHidden,
        },
        {
          type: 'dropdown',
          displayName: 'Color',
          key: 'titleColor',
          options: TEXT_COLOR_OPTIONS,
          default: d.titleColor,
          shouldHide: titleHidden,
        },
        customColorRow(
          'Custom color',
          'titleColorCustom',
          'titleColor',
          titleHidden
        ),
        colorPropertyRow(
          'Color property',
          'titleColorProperty',
          'titleColor',
          titleHidden
        ),
      ],
    },
    {
      type: 'group',
      displayName: 'Subtitle',
      // The group gate enforces the standing rule that a subtitle never renders
      // without a title, so a row added here later cannot escape it. Obsidian
      // would hide the heading anyway once every item is hidden — it re-checks
      // `items.some(item => !item.shouldHide())` per group in
      // `updateHiddenOptions` — but that is emergent, and this is the invariant.
      shouldHide: titleHidden,
      items: [
        {
          type: 'property',
          displayName: 'Subtitle property',
          key: 'subtitleProperty',
          placeholder: 'Shown property',
          default: d.subtitleProperty,
          filter: roleFilter('subtitleProperty'),
          shouldHide: titleHidden,
        },
        {
          type: 'slider',
          displayName: 'Lines',
          key: 'subtitleLines',
          min: VIEW_DEFAULTS_RANGES.subtitleLines[0],
          max: VIEW_DEFAULTS_RANGES.subtitleLines[1],
          step: 1,
          default: d.subtitleLines,
          shouldHide: subtitleHidden,
        },
        {
          type: 'dropdown',
          displayName: 'Color',
          key: 'subtitleColor',
          options: TEXT_COLOR_OPTIONS,
          default: d.subtitleColor,
          shouldHide: subtitleHidden,
        },
        customColorRow(
          'Custom color',
          'subtitleColorCustom',
          'subtitleColor',
          subtitleHidden
        ),
        colorPropertyRow(
          'Color property',
          'subtitleColorProperty',
          'subtitleColor',
          subtitleHidden
        ),
        // Last, after the colour cluster: Custom color and Color property are conditional children of Color, so nothing may sit between them.
        {
          type: 'dropdown',
          displayName: 'Position',
          key: 'subtitlePosition',
          options: { above: 'Above', below: 'Below' },
          default: d.subtitlePosition,
          shouldHide: subtitleHidden,
        },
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
          placeholder: 'Shown property',
          default: d.textPreviewProperty,
          filter: roleFilter('textPreviewProperty'),
        },
        {
          type: 'toggle',
          displayName: 'Show note content if property unavailable',
          key: 'showNoteContent',
          default: d.showNoteContent,
        },
        {
          type: 'slider',
          displayName: 'Lines',
          key: 'textPreviewLines',
          min: VIEW_DEFAULTS_RANGES.textPreviewLines[0],
          max: VIEW_DEFAULTS_RANGES.textPreviewLines[1],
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
        colorPropertyRow(
          'Color property',
          'textPreviewColorProperty',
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
          placeholder: 'Shown property',
          default: d.imageProperty,
          filter: displayedFreeTextFilter,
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
          shouldHide: hasNoImageSource,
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
            currentImageFormat() !== 'poster' || hasNoImageSource(),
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
          shouldHide: () =>
            (currentImageFormat() !== 'poster' &&
              currentImageFormat() !== 'backdrop') ||
            hasNoImageSource(),
        },
        {
          type: 'toggle',
          displayName: 'Interact to show details',
          key: 'posterInteractToShowDetails',
          default: d.posterInteractToShowDetails,
          shouldHide: () =>
            currentImageFormat() !== 'poster' || hasNoImageSource(),
        },
        {
          type: 'slider',
          displayName: 'Size',
          key: 'thumbnailSize',
          min: VIEW_DEFAULTS_RANGES.thumbnailSize[0],
          max: VIEW_DEFAULTS_RANGES.thumbnailSize[1],
          step: 1,
          default: d.thumbnailSize,
          shouldHide: () =>
            currentImageFormat() !== 'thumbnail' || hasNoImageSource(),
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
            currentImageFormat() === 'poster' ||
            currentImageFormat() === 'backdrop' ||
            hasNoImageSource(),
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
            currentImageFormat() === 'backdrop' || hasNoImageSource(),
        },
        {
          type: 'slider',
          displayName: 'Ratio',
          key: 'imageRatio',
          min: VIEW_DEFAULTS_RANGES.imageRatio[0],
          max: VIEW_DEFAULTS_RANGES.imageRatio[1],
          step: 0.05,
          default: d.imageRatio,
          shouldHide: () =>
            currentImageFormat() === 'backdrop' || hasNoImageSource(),
        },
      ],
    },
    {
      type: 'group',
      displayName: 'Properties',
      items: [
        {
          type: 'dropdown',
          displayName: 'Property name position',
          key: 'propertyNamePosition',
          options: {
            above: 'Above',
            inline: 'Inline',
            hide: 'Hide',
          },
          default: d.propertyNamePosition,
        },
        {
          type: 'dropdown',
          displayName: 'Property name color',
          key: 'propertyNameColor',
          options: TEXT_COLOR_OPTIONS,
          default: d.propertyNameColor,
          shouldHide: namesHidden,
        },
        customColorRow(
          'Custom property name color',
          'propertyNameColorCustom',
          'propertyNameColor',
          namesHidden
        ),
        colorPropertyRow(
          'Property name color property',
          'propertyNameColorProperty',
          'propertyNameColor',
          namesHidden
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
        colorPropertyRow(
          'Property value color property',
          'propertyValueColorProperty',
          'propertyValueColor'
        ),
        {
          type: 'property',
          displayName: 'URL property',
          key: 'urlProperty',
          placeholder: 'Shown property',
          default: d.urlProperty,
          filter: roleFilter('urlProperty'),
        },
        {
          type: 'toggle',
          displayName: 'Show properties side-by-side',
          key: 'showPropertiesSideBySide',
          default: d.showPropertiesSideBySide,
          shouldHide: () => getDisplayablePropertyCount() <= 1,
        },
        {
          type: 'dropdown',
          displayName: 'Right-side property position',
          key: 'rightSidePropertyPosition',
          options: {
            left: 'Left',
            column: 'Column',
            right: 'Right',
          },
          default: d.rightSidePropertyPosition,
          shouldHide: () =>
            getDisplayablePropertyCount() <= 1 ||
            !boolValue('showPropertiesSideBySide', d.showPropertiesSideBySide),
        },
        {
          type: 'text',
          displayName: 'Invert pairing for property',
          key: 'invertPropertyPairing',
          placeholder: 'Separate with commas',
          default: d.invertPropertyPairing,
          shouldHide: () => getDisplayablePropertyCount() <= 1,
        },
      ],
    },
    {
      type: 'group',
      displayName: 'Icon',
      items: [
        {
          type: 'property',
          displayName: 'Icon property',
          key: 'iconProperty',
          placeholder: 'Shown property',
          default: d.iconProperty,
          filter: displayedFreeTextFilter,
        },
        {
          type: 'dropdown',
          displayName: 'Position',
          key: 'iconPosition',
          // Ordered as `Image` > `Position` already is, with `Title` appended:
          // two position dropdowns on one card should not disagree about how
          // positions are listed. Nothing reads index position, so this is free.
          // The four sides name positions on the card rather than relations to
          // the title, and `Title` means "wherever the title is", so all five
          // stay accurate once later work makes the title repositionable.
          // `Title` is dropped when the view renders no title — the property unset,
          // or naming one the view stopped displaying. It is the one option a
          // titleless card cannot honour, and offering a choice that silently
          // resolves to `Top` is worse than not offering it. The other four are
          // card-relative and work without a title, which is why the row itself
          // stays visible. Note this list is built once, when the options are
          // requested — unlike `shouldHide`, which Obsidian re-evaluates — so
          // clearing the title property while the settings pane is open leaves
          // `Title` listed until the pane is reopened.
          options: titleHidden()
            ? { left: 'Left', right: 'Right', top: 'Top', bottom: 'Bottom' }
            : {
                left: 'Left',
                right: 'Right',
                top: 'Top',
                bottom: 'Bottom',
                title: 'Title',
              },
          default: d.iconPosition,
          // Gated on the Icon property alone: the setting governs only the glyph
          // that property supplies, never the file-type icon, which stays beside
          // the title in every position.
          // Deliberately NOT also gated on `titleHidden()`, which it was while
          // only `Top` and `Title` existed and a titleless card therefore had one
          // possible position. Four of the five now work without a title;
          // `Title` is the only one that cannot, and it falls back to `Top`
          // rather than needing the whole row hidden — see resolveIconPosition.
          shouldHide: () => iconHidden(),
        },
        {
          type: 'dropdown',
          displayName: 'Color',
          key: 'iconColor',
          options: TEXT_COLOR_OPTIONS,
          default: d.iconColor,
          shouldHide: iconHidden,
        },
        customColorRow(
          'Custom color',
          'iconColorCustom',
          'iconColor',
          iconHidden
        ),
        colorPropertyRow(
          'Color property',
          'iconColorProperty',
          'iconColor',
          iconHidden
        ),
      ],
    },
    {
      type: 'group',
      displayName: 'Card',
      items: [
        {
          type: 'dropdown',
          displayName: 'Background color',
          key: 'cardBackgroundColor',
          options: CARD_BACKGROUND_OPTIONS,
          default: d.cardBackgroundColor,
        },
        customColorRow(
          'Custom background color',
          'cardBackgroundColorCustom',
          'cardBackgroundColor'
        ),
        colorPropertyRow(
          'Background color property',
          'cardBackgroundColorProperty',
          'cardBackgroundColor'
        ),
        {
          type: 'slider',
          displayName: 'Border thickness',
          key: 'cardBorderThickness',
          min: VIEW_DEFAULTS_RANGES.cardBorderThickness[0],
          max: VIEW_DEFAULTS_RANGES.cardBorderThickness[1],
          step: 1,
          default: d.cardBorderThickness,
        },
        {
          type: 'dropdown',
          displayName: 'Border color',
          key: 'cardBorderColor',
          options: TEXT_COLOR_OPTIONS,
          default: d.cardBorderColor,
          shouldHide: borderHidden,
        },
        customColorRow(
          'Custom border color',
          'cardBorderColorCustom',
          'cardBorderColor',
          borderHidden
        ),
        colorPropertyRow(
          'Border color property',
          'cardBorderColorProperty',
          'cardBorderColor',
          borderHidden
        ),
        {
          type: 'dropdown',
          displayName: 'Shadow depth',
          key: 'cardShadowDepth',
          options: SHADOW_DEPTH_OPTIONS,
          default: d.cardShadowDepth,
          shouldHide: shadowsClippedInEmbed,
        },
        {
          type: 'dropdown',
          displayName: 'Shadow depth on hover',
          key: 'cardShadowDepthHover',
          options: SHADOW_DEPTH_OPTIONS,
          default: d.cardShadowDepthHover,
          shouldHide: shadowsClippedInEmbed,
        },
        {
          type: 'dropdown',
          displayName: 'Shadow color',
          key: 'cardShadowColor',
          options: SHADOW_COLOR_OPTIONS,
          default: d.cardShadowColor,
          shouldHide: shadowHidden,
        },
        customColorRow(
          'Custom shadow color',
          'cardShadowColorCustom',
          'cardShadowColor',
          shadowHidden
        ),
        colorPropertyRow(
          'Shadow color property',
          'cardShadowColorProperty',
          'cardShadowColor',
          shadowHidden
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
          key: 'cardGap',
          min: VIEW_DEFAULTS_RANGES.cardGap[0],
          max: VIEW_DEFAULTS_RANGES.cardGap[1],
          step: 1,
          default: d.cardGap,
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
          displayName: 'Background color',
          key: 'viewBackgroundColor',
          options: VIEW_BACKGROUND_OPTIONS,
          default: d.viewBackgroundColor,
          shouldHide: viewBackgroundColorHidden,
        },
        customColorRow(
          'Custom background color',
          'viewBackgroundColorCustom',
          'viewBackgroundColor',
          viewBackgroundColorHidden
        ),
        {
          type: 'dropdown',
          displayName: 'Minimum columns',
          key: 'minimumColumns',
          options: {
            one: 'One',
            two: 'Two',
          },
          default: d.minimumColumns === 1 ? 'one' : 'two', // d.minimumColumns is set via getMinimumColumnsDefault(viewType) above
        },
        {
          type: 'text',
          displayName: 'CSS classes',
          key: 'cssclasses',
          placeholder: 'Separate with commas',
          default: d.cssclasses,
        },
        {
          type: 'toggle',
          displayName: 'Save as default settings',
          key: 'isTemplate',
          default: false,
          // A code block has no `.base` file for the toggle's config.set writes to land in — see CardViewShared.handleTemplateToggle.
          shouldHide: () => !getConfigBaseFile(config),
        },
      ],
    },
  ];
  // Schema objects use widened string types; assertion is safe because
  // the literal structure matches BasesAllOptions discriminated union members.
  return schema as BasesAllOptions[];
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
  const valid: readonly string[] = VALID_VIEW_VALUES[field];
  if (valid.includes(value as string)) return value as T;
  if (previousValue !== undefined) return previousValue;
  return defaultValue;
}

/**
 * Prefixes Bases puts on a property id in `getOrder()`.
 *
 * Frontmatter properties come back qualified (`note.swatch`), but a hand-written
 * or pre-qualification `.base` may store the bare name, so a raw string compare
 * blanks a setting whose property IS displayed and the cover or glyph silently
 * vanishes.
 */
const BASES_PROPERTY_PREFIXES = ['note.', 'file.', 'formula.'] as const;

/**
 * Whether the view displays `prop`, tolerating the bare/qualified spelling split.
 *
 * Only the STORED value is expanded, never the order entry: stripping both sides
 * would make a stored `note.name` match a displayed `file.name`, which are
 * different properties.
 */
function isDisplayedProperty(prop: string, orderSet: Set<string>): boolean {
  if (orderSet.has(prop)) return true;
  return BASES_PROPERTY_PREFIXES.some((prefix) => orderSet.has(prefix + prop));
}

/**
 * Whether `prop` matches any property in `held`, tolerating the bare/qualified
 * spelling split — a text-role picker (or the displayable-property count) must
 * withhold a property another role already holds even when the two names
 * differ only by the `note.` prefix, which two pickers reaching the same
 * property through different paths (a hand-edited `.base` vs. the property
 * picker) can otherwise produce.
 */
function isPropertyInSet(prop: string, held: ReadonlySet<string>): boolean {
  for (const value of held) {
    if (isSameProperty(prop, value)) return true;
  }
  return false;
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
  viewType?: ViewKind,
  previousSettings?: Partial<ResolvedSettings>,
  templateOverrides?: Partial<ViewDefaults>
): ResolvedSettings {
  // Template overrides serve as fallbacks for a new view, whose config holds none
  // of these keys yet: Obsidian creates the view with no data, and the values
  // cleanUpBaseFile writes reach `config` only on a later update.
  // View-type-specific defaults applied before template so template can override them.
  const defaults = {
    ...VIEW_DEFAULTS,
    ...BASES_DEFAULTS,
    minimumColumns: getMinimumColumnsDefault(viewType),
    ...templateOverrides,
  };

  const { getString, getBool, getNumber, getEmbeddedHeight } =
    createConfigGetters(config);

  // Every property setting is read up front so the order-set blanking below can
  // treat them as one group.
  let textPreviewProperty = getString(
    'textPreviewProperty',
    defaults.textPreviewProperty
  );
  let urlProperty = getString('urlProperty', defaults.urlProperty);
  let imageProperty = getString('imageProperty', defaults.imageProperty);
  let iconProperty = getString('iconProperty', defaults.iconProperty);
  const colorProperties = Object.fromEntries(
    COLOR_PROPERTY_KEYS.map((key) => [key, getString(key, defaults[key])])
  ) as Record<ColorPropertySettingKey, string>;

  let titleProperty = getString('titleProperty', defaults.titleProperty);
  let subtitleProperty = getString(
    'subtitleProperty',
    defaults.subtitleProperty
  );
  const order = config.getOrder();

  // Properties hidden from the view remain in config but aren't resolved
  const orderSet = new Set(order.map(String));
  if (titleProperty && !isDisplayedProperty(titleProperty, orderSet))
    titleProperty = '';
  if (subtitleProperty && !isDisplayedProperty(subtitleProperty, orderSet))
    subtitleProperty = '';
  if (
    textPreviewProperty &&
    !isDisplayedProperty(textPreviewProperty, orderSet)
  )
    textPreviewProperty = '';
  if (urlProperty && !isDisplayedProperty(urlProperty, orderSet))
    urlProperty = '';

  // Reduced to one name before the gate, and the single place that happens:
  // both pickers write exactly one, so a comma can only come from a hand-edited
  // file, and resolving it as a list would be behaviour the UI can neither
  // produce nor show. Every downstream reader then gets a single property name.
  imageProperty = getFirstPropertyName(imageProperty);
  iconProperty = getFirstPropertyName(iconProperty);

  // Both gate on the same set as the text roles, for search rather than for
  // rendering: Bases' search box matches only displayed properties, so an image
  // path or an icon name held by a hidden one puts a value on the card that
  // nothing can find.
  if (imageProperty && !isDisplayedProperty(imageProperty, orderSet))
    imageProperty = '';
  if (iconProperty && !isDisplayedProperty(iconProperty, orderSet))
    iconProperty = '';

  // Last, and deliberately after the blanking above: a title that is stored but
  // hidden from the view blanks itself there, and a subtitle gated at read time
  // would outlive it. renderCard would then build a subtitle-only header, which
  // breaks the invariant that no card has a subtitle without a title.
  if (!titleProperty) subtitleProperty = '';

  // Role de-duplication (one property, one text role — see claimTextRoles)
  // happens in readNormalizedSettings, AFTER property names are normalized. A
  // bare and a qualified spelling of the same property still compare unequal
  // as raw strings here, so de-duplicating on these values would let both
  // survive and print twice.

  // Read ViewDefaults from Bases config
  // Note: propertyNamePosition and imageFormat use previousSettings for stale config fallback
  const viewSettings: ViewDefaults = {
    cardSize: getNumber('cardSize', defaults.cardSize),
    titleProperty,
    titleLines: getNumber('titleLines', defaults.titleLines),
    titleColor: getValidEnum(config, 'titleColor', defaults.titleColor),
    titleColorCustom: getString('titleColorCustom', defaults.titleColorCustom),
    iconProperty,
    iconPosition: getValidEnum(config, 'iconPosition', defaults.iconPosition),
    iconColor: getValidEnum(config, 'iconColor', defaults.iconColor),
    iconColorCustom: getString('iconColorCustom', defaults.iconColorCustom),
    // Spread rather than listed one by one: re-reading each key here would be a
    // second source for one value.
    ...colorProperties,
    subtitleProperty,
    subtitlePosition: getValidEnum(
      config,
      'subtitlePosition',
      defaults.subtitlePosition
    ),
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
    textPreviewProperty,
    showNoteContent: getBool('showNoteContent', defaults.showNoteContent),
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
    posterInteractToShowDetails: getBool(
      'posterInteractToShowDetails',
      defaults.posterInteractToShowDetails
    ),
    imageRatio: getNumber('imageRatio', defaults.imageRatio),
    propertyNamePosition: getValidEnum(
      config,
      'propertyNamePosition',
      defaults.propertyNamePosition,
      previousSettings?.propertyNamePosition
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
    showPropertiesSideBySide: getBool(
      'showPropertiesSideBySide',
      defaults.showPropertiesSideBySide
    ),
    rightSidePropertyPosition: getValidEnum(
      config,
      'rightSidePropertyPosition',
      defaults.rightSidePropertyPosition
    ),
    invertPropertyPairing: getString(
      'invertPropertyPairing',
      defaults.invertPropertyPairing
    ),
    showPropertiesAbove: defaults.showPropertiesAbove,
    invertPropertyPosition: defaults.invertPropertyPosition,
    urlProperty,
    cardBackgroundColor: getValidEnum(
      config,
      'cardBackgroundColor',
      defaults.cardBackgroundColor
    ),
    cardBackgroundColorCustom: getString(
      'cardBackgroundColorCustom',
      defaults.cardBackgroundColorCustom
    ),
    cardBorderColor: getValidEnum(
      config,
      'cardBorderColor',
      defaults.cardBorderColor
    ),
    cardBorderColorCustom: getString(
      'cardBorderColorCustom',
      defaults.cardBorderColorCustom
    ),
    cardBorderThickness: getNumber(
      'cardBorderThickness',
      defaults.cardBorderThickness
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
    cardGap: getNumber('cardGap', defaults.cardGap),
    embeddedHeight: getEmbeddedHeight(defaults.embeddedHeight),
    viewBackgroundColor: getValidEnum(
      config,
      'viewBackgroundColor',
      defaults.viewBackgroundColor
    ),
    viewBackgroundColorCustom: getString(
      'viewBackgroundColorCustom',
      defaults.viewBackgroundColorCustom
    ),
    cssclasses: getString('cssclasses', defaults.cssclasses),
  };

  // Merge: pluginSettings + config-derived ViewDefaults
  return {
    ...pluginSettings,
    ...viewSettings,
  };
}

/**
 * One property can fill only one of the four text roles — titleProperty,
 * subtitleProperty, textPreviewProperty, urlProperty — in that fixed
 * precedence, the schema's declaration order. Only the stored values are
 * visible here, never the order they were set in, so there is no "most
 * recently chosen" to prefer; the first role to claim a property keeps it,
 * and a later role holding the same property resolves to ''.
 *
 * Mutates `settings` in place. Call from `readNormalizedSettings`, AFTER
 * `normalizeSettingsPropertyNames` — comparing the raw values `readBasesSettings`
 * returns would let a bare and a qualified spelling of one property hold two
 * roles, since they compare unequal as strings.
 *
 * Resolution-time only: the correction is never written back with
 * `config.set()`, which would be a write to a user's file from a render path.
 */
export function claimTextRoles(settings: {
  titleProperty: string;
  subtitleProperty: string;
  textPreviewProperty: string;
  urlProperty: string;
}): void {
  const claimed = new Set<string>();
  const claim = (value: string): string => {
    if (!value) return value;
    if (claimed.has(value)) return '';
    claimed.add(value);
    return value;
  };
  settings.titleProperty = claim(settings.titleProperty);
  settings.subtitleProperty = claim(settings.subtitleProperty);
  settings.textPreviewProperty = claim(settings.textPreviewProperty);
  settings.urlProperty = claim(settings.urlProperty);
}

/**
 * Extract view-specific settings from Bases config for template storage
 * Only extracts ViewDefaults keys
 * Returns sparse object — only includes values that differ from defaults
 */
export function extractBasesTemplate(
  config: BasesConfig,
  defaults: ViewDefaults,
  viewType: ViewKind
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
    titleProperty: getString('titleProperty', mergedDefaults.titleProperty),
    titleLines: getNumber('titleLines', mergedDefaults.titleLines),
    titleColor: getValidEnum(config, 'titleColor', mergedDefaults.titleColor),
    titleColorCustom: getString(
      'titleColorCustom',
      mergedDefaults.titleColorCustom
    ),
    iconProperty: getString('iconProperty', mergedDefaults.iconProperty),
    iconPosition: getValidEnum(
      config,
      'iconPosition',
      mergedDefaults.iconPosition
    ),
    iconColor: getValidEnum(config, 'iconColor', mergedDefaults.iconColor),
    iconColorCustom: getString(
      'iconColorCustom',
      mergedDefaults.iconColorCustom
    ),
    ...(Object.fromEntries(
      COLOR_PROPERTY_KEYS.map((key) => [
        key,
        getString(key, mergedDefaults[key]),
      ])
    ) as Record<ColorPropertySettingKey, string>),
    subtitleProperty: getString(
      'subtitleProperty',
      mergedDefaults.subtitleProperty
    ),
    subtitlePosition: getValidEnum(
      config,
      'subtitlePosition',
      mergedDefaults.subtitlePosition
    ),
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
    textPreviewProperty: getString(
      'textPreviewProperty',
      mergedDefaults.textPreviewProperty
    ),
    showNoteContent: getBool('showNoteContent', mergedDefaults.showNoteContent),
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
    posterInteractToShowDetails: getBool(
      'posterInteractToShowDetails',
      mergedDefaults.posterInteractToShowDetails
    ),
    imageRatio: getNumber('imageRatio', mergedDefaults.imageRatio),
    propertyNamePosition: getValidEnum(
      config,
      'propertyNamePosition',
      mergedDefaults.propertyNamePosition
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
    showPropertiesSideBySide: getBool(
      'showPropertiesSideBySide',
      mergedDefaults.showPropertiesSideBySide
    ),
    rightSidePropertyPosition: getValidEnum(
      config,
      'rightSidePropertyPosition',
      mergedDefaults.rightSidePropertyPosition
    ),
    invertPropertyPairing: getString(
      'invertPropertyPairing',
      mergedDefaults.invertPropertyPairing
    ),
    showPropertiesAbove: mergedDefaults.showPropertiesAbove,
    invertPropertyPosition: mergedDefaults.invertPropertyPosition,
    urlProperty: getString('urlProperty', mergedDefaults.urlProperty),
    cardBackgroundColor: getValidEnum(
      config,
      'cardBackgroundColor',
      mergedDefaults.cardBackgroundColor
    ),
    cardBackgroundColorCustom: getString(
      'cardBackgroundColorCustom',
      mergedDefaults.cardBackgroundColorCustom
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
    cardBorderThickness: getNumber(
      'cardBorderThickness',
      mergedDefaults.cardBorderThickness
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
    cardGap: getNumber('cardGap', mergedDefaults.cardGap),
    embeddedHeight: getEmbeddedHeight(mergedDefaults.embeddedHeight),
    viewBackgroundColor: getValidEnum(
      config,
      'viewBackgroundColor',
      mergedDefaults.viewBackgroundColor
    ),
    viewBackgroundColorCustom: getString(
      'viewBackgroundColorCustom',
      mergedDefaults.viewBackgroundColorCustom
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
