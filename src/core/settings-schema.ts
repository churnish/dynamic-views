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
  SettingsTemplate,
  TextColorPreset,
  ViewBackgroundPreset,
  CardBackgroundPreset,
  ShadowDepthPreset,
  ShadowColorPreset,
} from '../types';
import {
  carriedMinimumColumnsKind,
  effectiveViewDefaults,
  getMinimumColumnsDefault,
  fromMinimumColumnsYaml,
  toMinimumColumnsYaml,
} from '../constants';
import {
  VALID_VIEW_VALUES,
  VIEW_DEFAULTS_RANGES,
  FRACTIONAL_VIEW_DEFAULTS,
  keepNonDefaultValues,
  parseEmbeddedHeight,
  formatEmbeddedHeight,
} from './view-validation';
import {
  stripNotePrefix,
  isSameProperty,
  parsePropertyList,
} from './property-display';
import { isConfigEmbedded, lastRenderedKind } from '../bases/view-context';
import { getConfigBaseFile, newViewOverridesFor } from '../bases/base-file';
import { getFirstPropertyName } from './property-extraction';
import { COMPACT_BREAKPOINT, PHONE_CARD_GAP } from './constants';
import { COLOR_PROPERTY_KEYS } from './preset-values';
import type {
  ColorPropertySettingKey,
  CustomColorSettingKey,
  PresetSettingKey,
} from './preset-values';
import type { PersistenceManager } from '../persistence';

/** The part of BasesViewConfig the settings readers use. */
type BasesConfig = Pick<BasesViewConfig, 'get' | 'getOrder'>;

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
 * Called by Obsidian only when the settings panel is opened — NOT on view
 * creation, and not before the view constructor (invariant 11,
 * settings-resolution.md). Schema defaults determine what the settings GUI
 * shows for a new view. When a template exists, its values replace the
 * static defaults so the panel immediately reflects them.
 *
 * @param viewType - "grid" or "masonry" to look up the correct settings template
 * @param config - The view's config, as `BasesViewRegistration.options` hands it in
 * @param persistenceManager - Passed in from main.ts's registerBasesView options
 *   callback rather than reached through the global `window.app`, so this module
 *   has no runtime dependency on the plugin being registered under a fixed id.
 */
export function getBasesViewOptions(
  viewType?: ViewKind,
  config?: BasesViewConfig,
  persistenceManager?: Pick<PersistenceManager, 'getSettingsTemplate'>
): BasesAllOptions[] {
  // Merge settings template into defaults for NEW views only.
  // Existing views (stamped `newView: false` by planViewConfigRepair) use plain
  // defaults — otherwise template-polluted defaults override user-cleared settings.
  const d = effectiveViewDefaults(viewType);
  // Apply view-type-specific defaults before template merge so template can override them.
  // The menu redraws for the new layout before the switched-to view's own repairConfig() has run, so with nothing stored yet, show the value that repair is about to carry over from the layout just left, rather than the new layout's own default.
  const carriedKind = carriedMinimumColumnsKind(
    viewType,
    lastRenderedKind(config),
    config?.get('minimumColumns')
  );
  if (carriedKind) d.minimumColumns = getMinimumColumnsDefault(carriedKind);

  // repairConfig() seeds the title into the config, but it may not have run
  // against this config yet — the picker can only read empty before the
  // view's first visible render, as when Add view switches the layout inside
  // the view settings menu. The overrides seed it and let a resolvable
  // template win over the seed.
  const overrides = newViewOverridesFor(config, viewType, persistenceManager);
  if (overrides) Object.assign(d, overrides);

  // Cache property registry once (used by the free-text property filter below)
  const propertyInfos = window.app?.metadataTypeManager?.getAllProperties?.();

  /**
   * Properties that can hold a free-text value — an image path, a URL or a CSS
   * colour. Shared by Image property and every colour property picker, so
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
   * hidden property is a value on screen that nothing can find. The colour
   * property pickers stay ungated for the same reason inverted — see colorPropertyRow.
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

  // Type-check-and-fallback readers shared with readBasesSettings/extractBasesTemplate.
  // Validation against VALID_VIEW_VALUES happens in readBasesSettings, not here.
  const { getString, getNumber, getBool } = createConfigGetters(config);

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
    const prop = getString('titleProperty', d.titleProperty).trim();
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
    const prop = getString(key, d[key]).trim();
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
    titleHidden() || !getString('subtitleProperty', d.subtitleProperty).trim();

  // A titleless view stores `Title` for Icon position but draws the icon at `Top` (resolveIconPosition), and the dropdown, which drops `Title` there, would show a blank value. Building the menu is the one moment Obsidian reads the stored value into the dropdown, so the stored value is reset to the default first and the dropdown and the cards agree. The user chose this over keeping `Title` stored and labelling it `Top`: adding a title later leaves the icon at `Top` until `Title` is picked again. A ```base code block is never written: its save rewrites the host note.
  if (
    config?.get('iconPosition') === 'title' &&
    titleHidden() &&
    getConfigBaseFile(config)
  ) {
    config.set('iconPosition', null);
  }

  /** Gate shared by the three border colour rows — a zero-thickness border draws nothing, so there is no colour to choose. */
  const borderHidden = (): boolean =>
    getNumber('cardBorderThickness', d.cardBorderThickness) === 0;

  /** Whether these rows are inert inside an embed: a card's shadow clips
   *  against the embed's own overflow, and the view background rule is scoped
   *  to a standalone bases leaf — in both cases the class is still written but
   *  paints nothing. Shared by the shadow and view-background rows below.
   *  Positive evidence only: a view never rendered leaves no note and keeps
   *  the rows. */
  const renderedInEmbed = (): boolean => isConfigEmbedded(config);

  /** Gate shared by the three shadow colour rows — with no shadow at rest and none on hover there is nothing to colour. Both depths are tested because either alone still paints one. */
  const shadowHidden = (): boolean =>
    renderedInEmbed() ||
    (getString('cardShadowDepth', d.cardShadowDepth) === 'none' &&
      getString('cardShadowDepthHover', d.cardShadowDepthHover) === 'none');

  /**
   * Gate shared by the text preview rows — hidden when the property resolves
   * to no rendered text (unset, hidden from the view's order, or already
   * claimed by a higher-precedence role — title or subtitle) AND the note
   * content fallback is off, so neither source can supply a preview.
   */
  const textPreviewHidden = (): boolean => {
    const prop = getString('textPreviewProperty', d.textPreviewProperty).trim();
    const claimedByHigherRole =
      !!prop && getTextRoleProps('textPreviewProperty').has(prop);
    const resolves =
      resolvesToDisplayedProperty('textPreviewProperty') &&
      !claimedByHigherRole;
    return !resolves && !getBool('showNoteContent', d.showNoteContent);
  };

  /** Gate shared by the property name rows — a hidden name has no colour to set. */
  const namesHidden = (): boolean =>
    getString('propertyNamePosition', d.propertyNamePosition) === 'hide';

  /**
   * The image format in force, type-checked but not enum-validated — a
   * hand-edited .base file can carry an invalid string, and every caller only
   * ever compares the result against a literal, so an invalid value simply
   * never matches. Enum validation happens in readBasesSettings, not here.
   */
  const currentImageFormat = (): string =>
    getString('imageFormat', d.imageFormat);

  /**
   * Gate shared by every row under Image property — with no image property
   * resolving to a displayed value and file images off, no card can show an
   * image, so nothing below has anything to act on.
   */
  const hasNoImageSource = (): boolean =>
    !resolvesToDisplayedProperty('imageProperty') &&
    getString('showFileImages', d.showFileImages) === 'never';

  /**
   * One custom-colour text field, shown only while its partner dropdown reads
   * Custom — and, where the partner itself is conditional, only while `hidden`
   * agrees. Every custom-colour row shares this shape, and a hand-written `shouldHide` that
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
      (hidden?.() ?? false) || getString(presetKey, d[presetKey]) !== 'custom',
  });

  /**
   * One colour property picker, shown only while its partner dropdown reads
   * Property — the same shape as customColorRow, and gated by the same `hidden`
   * closure where the partner itself is conditional.
   *
   * The colour property pickers are the only property rows with no `orderSet`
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
      getString(presetKey, d[presetKey]) !== 'property',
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
   * `self` is never included: a picker must not reject its own current value. Obsidian 1.14.2's `setValueById` looks the stored value up among the filtered candidates by exact id, so a rejected value drops out of the list and the control shows it as an unknown property — its name beside a question-mark icon — instead of as the selection.
   *
   * Deliberately unmemoized: every read goes through `config.get`, so a title
   * changed while the settings pane is open re-gates the other three pickers on
   * the spot rather than at the next `getBasesViewOptions` call.
   */
  function getTextRoleProps(self?: TextRoleKey): Set<string> {
    const held = new Set<string>();
    for (const key of TEXT_ROLE_KEYS) {
      if (key === self || isRoleInert(key)) continue;
      const value = getString(key, d[key]);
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

  /** Whether every card stays in compact mode, which stacks each pair, at every pane width — read from the card size, minimum columns and gap the menu shows, with the gap resolved as the renderer resolves it: fixed on phone, where the Card gap row is hidden. */
  const pairsAlwaysStack = (): boolean => {
    const minimumColumns =
      fromMinimumColumnsYaml(config?.get('minimumColumns')) ?? d.minimumColumns;
    const gap = Platform.isPhone
      ? PHONE_CARD_GAP
      : getNumber('cardGap', d.cardGap);
    const cardSize = getNumber('cardSize', d.cardSize);
    // Whole-pixel card size and gap put any bound above 390 at least 1/minimumColumns above it, which leaves a whole-pixel pane width giving a card exactly 390px wide; at or below 390 a card could only leave compact mode through offsetWidth's pixel snapping, so the rows stay hidden
    return (
      cardWidthUpperBound(cardSize, minimumColumns, gap) <= COMPACT_BREAKPOINT
    );
  };

  /** Gate shared by the two side-by-side rows — pairing needs two property rows to pair, and a card wide enough to leave compact mode at some pane width. */
  const sideBySideHidden = (): boolean =>
    getDisplayablePropertyCount() <= 1 || pairsAlwaysStack();

  /** Gate for the right-side position row — no pair can form with side by side off and no property listed to pair, so there is no right-hand field to place. The list is parsed as the renderer parses it, so a list of only separators counts as empty. */
  const pairPositionHidden = (): boolean =>
    sideBySideHidden() ||
    (!getBool('showPropertiesSideBySide', d.showPropertiesSideBySide) &&
      parsePropertyList(
        getString('invertPropertyPairing', d.invertPropertyPairing)
      ).size === 0);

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
          displayName: 'Property names',
          key: 'propertyNamePosition',
          options: {
            above: 'Above',
            inline: 'Inline',
            hide: 'Hidden',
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
          displayName: 'Show properties side by side',
          key: 'showPropertiesSideBySide',
          default: d.showPropertiesSideBySide,
          shouldHide: sideBySideHidden,
        },
        {
          type: 'text',
          displayName: 'Invert pairing for property',
          key: 'invertPropertyPairing',
          placeholder: 'Separate with commas',
          default: d.invertPropertyPairing,
          shouldHide: sideBySideHidden,
        },
        // Below the invert field, not above it: Obsidian re-runs shouldHide on every keystroke there, so a row it reveals above the field would push the field down mid-typing.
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
          shouldHide: pairPositionHidden,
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
          // Top, the default, leads (user-set order); nothing reads index position.
          // `Left` names a position on the card rather than a relation to the
          // title, and `Title` means "wherever the title is", so all three stay
          // accurate once later work makes the title repositionable.
          // `Title` is dropped when the view renders no title — the property unset,
          // or naming one the view stopped displaying. It is the one option a
          // titleless card cannot honour, and offering a choice that silently
          // resolves to `Top` is worse than not offering it. The other two are
          // card-relative and work without a title, which is why the row itself
          // stays visible. Note this list is built once, when the options are
          // requested — unlike `shouldHide`, which Obsidian re-evaluates — so
          // clearing the title property while the settings pane is open leaves
          // `Title` listed until the pane is reopened. A stored `Title` is reset
          // to the default before this list is built — see the reset above the
          // border gates — so the dropdown never opens on a blank value.
          options: titleHidden()
            ? { top: 'Top', left: 'Left' }
            : { top: 'Top', left: 'Left', title: 'Title' },
          default: d.iconPosition,
          // Gated on the Icon property alone: the setting governs only the glyph
          // that property supplies, never the extension badge, which stays
          // beside the title in every position.
          // Deliberately NOT also gated on `titleHidden()`, which it was while
          // only `Top` and `Title` existed and a titleless card therefore had one
          // possible position. Two of the three now work without a title;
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
          shouldHide: renderedInEmbed,
        },
        {
          type: 'dropdown',
          displayName: 'Shadow depth on hover',
          key: 'cardShadowDepthHover',
          options: SHADOW_DEPTH_OPTIONS,
          default: d.cardShadowDepthHover,
          shouldHide: renderedInEmbed,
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
          // Always visible: the embed record (isConfigEmbedded) is per config object, so gating on it would hide the row in a standalone base, whose config never renders in an embed, while the embeds of the same file still read the value. Outside an embed it simply has no effect.
          // Text rather than a slider: a slider at 0 reads as "zero height" with nothing on screen to convey the "no cap" sentinel, and any ceiling a slider needs is one a tall pane can legitimately exceed.
          type: 'text',
          displayName: 'Embedded height',
          key: 'embeddedHeight',
          placeholder: 'No limit',
          // Only the defaults table and stored templates hold a number; the YAML and this control both carry the string form, so the default is converted here. A template's no-cap 0 becomes an empty field, so the placeholder shows through.
          default: formatEmbeddedHeight(d.embeddedHeight),
        },
        {
          type: 'dropdown',
          displayName: 'Background color',
          key: 'viewBackgroundColor',
          options: VIEW_BACKGROUND_OPTIONS,
          default: d.viewBackgroundColor,
          shouldHide: renderedInEmbed,
        },
        customColorRow(
          'Custom background color',
          'viewBackgroundColorCustom',
          'viewBackgroundColor',
          renderedInEmbed
        ),
        {
          type: 'dropdown',
          displayName: 'Minimum columns',
          key: 'minimumColumns',
          options: {
            one: 'One',
            two: 'Two',
          },
          default: toMinimumColumnsYaml(d.minimumColumns), // d.minimumColumns is set above — the new layout's own default, or the layout just left's while nothing is stored yet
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

/**
 * Type-safe config value getters with fallback to defaults. `config` may be
 * undefined — the schema closures call this with a possibly-absent config,
 * where every getter simply falls back.
 *
 * `getString`/`getNumber` overload on whether a fallback is given: with one,
 * they always return a value (readBasesSettings, extractBasesTemplate, the
 * schema closures); without one, an unreadable key resolves to `undefined`
 * instead of substituting a default — the CSS fast path
 * (shared-renderer.ts's applyCssOnlySettings) relies on that to leave the
 * previous value in place rather than flashing a default on a stale duplicate
 * config read.
 */
export function createConfigGetters(config: BasesConfig | undefined) {
  function getString(key: string, fallback: string): string;
  function getString(key: string): string | undefined;
  function getString(key: string, fallback?: string): string | undefined {
    // Empty string "" is a valid user choice (intentionally cleared field)
    const value = config?.get(key);
    if (value !== undefined && value !== null) {
      return typeof value === 'string' ? value : fallback;
    }
    return fallback;
  }

  // Falls back on anything non-boolean, so a hand-edited YAML string like "true" resolves to the default rather than to JavaScript truthiness
  function getBool(key: string, fallback: boolean): boolean {
    const value = config?.get(key);
    return typeof value === 'boolean' ? value : fallback;
  }

  // Clamped to the schema's slider bounds whenever a valid number is read: a
  // hand-edited .base file can carry any number, and out-of-range values reach
  // CSS variables and layout math either way.
  function getNumber(key: string, fallback: number): number;
  function getNumber(key: string): number | undefined;
  function getNumber(key: string, fallback?: number): number | undefined {
    const value = config?.get(key);
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    const range = VIEW_DEFAULTS_RANGES[key];
    if (!range) return value;
    const clamped = Math.min(Math.max(value, range[0]), range[1]);
    return FRACTIONAL_VIEW_DEFAULTS.has(key) ? clamped : Math.round(clamped);
  }

  // Cannot go through getNumber: the Embedded height text control writes a string, which getNumber rejects outright. Any value the text control and a template cannot hold — absent, a hand-edited null or list — falls through to the caller's defaults, matching the repair that deletes it (hasExpectedValueType), so a template seats a new view.
  function getEmbeddedHeight(fallback: number): number {
    const value = config?.get('embeddedHeight');
    if (typeof value !== 'string' && typeof value !== 'number') return fallback;
    return parseEmbeddedHeight(value);
  }

  return { getString, getBool, getNumber, getEmbeddedHeight };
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
 * Whether the view displays `prop`, reading a bare stored name the way Obsidian's own `getAsPropertyId` does: as the note property of that name, or for a bare `file` the file itself.
 *
 * The same reading as `toBasesPropertyId` in `property-display.ts`, which the render path normalizes with, so a role this gate keeps is the property the card then reads. A bare name therefore never passes on a displayed `file.` or `formula.` property that shares it: the card would read the note property regardless.
 */
function isDisplayedProperty(prop: string, orderSet: Set<string>): boolean {
  if (BASES_PROPERTY_PREFIXES.some((prefix) => prop.startsWith(prefix))) {
    return orderSet.has(prop);
  }
  return orderSet.has(prop === 'file' ? 'file.file' : `note.${prop}`);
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

/** The width a card approaches but never reaches as the pane widens: Grid's calculateColumnCount and Masonry's calculateMasonryDimensions both fit n = max(minColumns, floor((W + gap) / (cardSize + gap))) columns of (W − (n − 1)·gap) / n on a pane W, which is widest at n = minColumns just before one more column fits. */
function cardWidthUpperBound(
  cardSize: number,
  minColumns: number,
  gap: number
): number {
  return cardSize + (cardSize + gap) / minColumns;
}

/**
 * Read every ViewDefaults key from Bases config against the given defaults,
 * with optional stale-config fallback for the two enum fields Obsidian's
 * duplicate onDataUpdated() calls can revert (imageFormat, propertyNamePosition).
 *
 * The single table readBasesSettings and extractBasesTemplate each used to
 * hand-maintain separately. Neither the property-role post-processing
 * (order-set blanking, subtitle gating — readBasesSettings) nor the sparse
 * filter (extractBasesTemplate) live here; both run on this function's result.
 */
function readViewDefaultsFromConfig(
  config: BasesConfig,
  defaults: ViewDefaults,
  previousSettings?: Partial<ResolvedSettings>
): ViewDefaults {
  const { getString, getBool, getNumber, getEmbeddedHeight } =
    createConfigGetters(config);

  const colorProperties = Object.fromEntries(
    COLOR_PROPERTY_KEYS.map((key) => [key, getString(key, defaults[key])])
  ) as Record<ColorPropertySettingKey, string>;

  return {
    cardSize: getNumber('cardSize', defaults.cardSize),
    titleProperty: getString('titleProperty', defaults.titleProperty),
    titleLines: getNumber('titleLines', defaults.titleLines),
    titleColor: getValidEnum(config, 'titleColor', defaults.titleColor),
    titleColorCustom: getString('titleColorCustom', defaults.titleColorCustom),
    iconProperty: getString('iconProperty', defaults.iconProperty),
    iconPosition: getValidEnum(config, 'iconPosition', defaults.iconPosition),
    iconColor: getValidEnum(config, 'iconColor', defaults.iconColor),
    iconColorCustom: getString('iconColorCustom', defaults.iconColorCustom),
    // Spread rather than listed one by one: re-reading each key here would be a
    // second source for one value.
    ...colorProperties,
    subtitleProperty: getString('subtitleProperty', defaults.subtitleProperty),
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
    textPreviewProperty: getString(
      'textPreviewProperty',
      defaults.textPreviewProperty
    ),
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
    imageProperty: getString('imageProperty', defaults.imageProperty),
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
    urlProperty: getString('urlProperty', defaults.urlProperty),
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
    // defaults already has template overrides merged — use it for both view types.
    minimumColumns:
      fromMinimumColumnsYaml(config.get('minimumColumns')) ??
      defaults.minimumColumns,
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
}

/** Optional inputs to `readBasesSettings`, both absent on a plain read. */
interface ReadBasesSettingsOptions {
  /**
   * Previous settings to use as fallback when config.get() returns undefined.
   * This prevents stale Obsidian updates from reverting user settings to
   * defaults. MUST come from the same Bases view: the fallback fires on an
   * ABSENT key as readily as an invalid one, so settings resolved for a
   * different view leak their omitted keys across the switch. Callers go
   * through `CardViewShared.staleConfigFallback()`.
   */
  previousSettings?: Partial<ResolvedSettings>;
  /** The overrides a view still lacking its initialization renders with — `newViewOverridesFor` (bases/base-file.ts). */
  templateOverrides?: Partial<ViewDefaults>;
}

/**
 * Read settings from Bases config. Resolution precedence, highest first (see
 * settings-resolution.md): `config.get()` -> `templateOverrides` -> the kind's
 * own `minimumColumns` default -> `VIEW_DEFAULTS`, the last two being
 * `effectiveViewDefaults(viewType)`. Plugin-level fields come from
 * `pluginSettings`, a separate key namespace with no overlap.
 */
export function readBasesSettings(
  config: BasesConfig,
  pluginSettings: PluginSettings,
  viewType: ViewKind,
  options: ReadBasesSettingsOptions = {}
): ResolvedSettings {
  const { previousSettings, templateOverrides } = options;
  // Template overrides serve as fallbacks for a new view, whose config holds none
  // of these keys yet: Obsidian creates the view with no data, and repairConfig()
  // may not have run against this config yet to fill them in.
  // View-type-specific defaults applied before template so template can override them.
  const defaults = {
    ...effectiveViewDefaults(viewType),
    ...templateOverrides,
  };

  const viewSettings = readViewDefaultsFromConfig(
    config,
    defaults,
    previousSettings
  );

  // Property role post-processing, on the built result: order-set blanking,
  // then image/icon normalization, then the subtitle's title-empty gate.
  const order = config.getOrder();
  const orderSet = new Set(order.map(String));

  // Properties hidden from the view remain in config but aren't resolved
  if (
    viewSettings.titleProperty &&
    !isDisplayedProperty(viewSettings.titleProperty, orderSet)
  )
    viewSettings.titleProperty = '';
  if (
    viewSettings.subtitleProperty &&
    !isDisplayedProperty(viewSettings.subtitleProperty, orderSet)
  )
    viewSettings.subtitleProperty = '';
  if (
    viewSettings.textPreviewProperty &&
    !isDisplayedProperty(viewSettings.textPreviewProperty, orderSet)
  )
    viewSettings.textPreviewProperty = '';
  if (
    viewSettings.urlProperty &&
    !isDisplayedProperty(viewSettings.urlProperty, orderSet)
  )
    viewSettings.urlProperty = '';

  // Reduced to one name before the gate, and the single place that happens:
  // both pickers write exactly one, so a comma can only come from a hand-edited
  // file, and resolving it as a list would be behaviour the UI can neither
  // produce nor show. Every downstream reader then gets a single property name.
  viewSettings.imageProperty = getFirstPropertyName(viewSettings.imageProperty);
  viewSettings.iconProperty = getFirstPropertyName(viewSettings.iconProperty);

  // Both gate on the same set as the text roles, for search rather than for
  // rendering: Bases' search box matches only displayed properties, so an image
  // path or an icon name held by a hidden one puts a value on the card that
  // nothing can find.
  if (
    viewSettings.imageProperty &&
    !isDisplayedProperty(viewSettings.imageProperty, orderSet)
  )
    viewSettings.imageProperty = '';
  if (
    viewSettings.iconProperty &&
    !isDisplayedProperty(viewSettings.iconProperty, orderSet)
  )
    viewSettings.iconProperty = '';

  // Last, and deliberately after the blanking above: a title that is stored but
  // hidden from the view blanks itself there, and a subtitle gated at read time
  // would outlive it. renderCard would then build a subtitle-only header, which
  // breaks the invariant that no card has a subtitle without a title.
  if (!viewSettings.titleProperty) viewSettings.subtitleProperty = '';

  // Role de-duplication (one property, one text role — see claimTextRoles)
  // happens in readCurrentSettings, AFTER property names are normalized. A
  // bare and a qualified spelling of the same property still compare unequal
  // as raw strings here, so de-duplicating on these values would let both
  // survive and print twice.

  // Merge: pluginSettings + config-derived ViewDefaults
  return {
    ...pluginSettings,
    ...viewSettings,
    compactBreakpoint: COMPACT_BREAKPOINT,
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
 * Mutates `settings` in place. Call from `readCurrentSettings`, AFTER
 * `normalizeSettingsPropertyNames` — comparing the raw values `readBasesSettings`
 * returns would let a bare and a qualified spelling of one property hold two
 * roles, since they compare unequal as strings.
 *
 * Resolution-time only: the correction is a derived view over stored keys, not
 * persisted.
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
 * Extract view-specific settings from Bases config for template storage.
 * Only extracts ViewDefaults keys. Returns a sparse object — only values that
 * differ from the effective default (`effectiveViewDefaults`: VIEW_DEFAULTS, with
 * the view-type-specific minimumColumns default layered on top).
 */
export function extractBasesTemplate(
  config: BasesConfig,
  viewType: ViewKind
): SettingsTemplate {
  // The effective defaults, so fallbacks and the sparse filter use actual Bases defaults.
  const mergedDefaults = effectiveViewDefaults(viewType);

  const full = readViewDefaultsFromConfig(config, mergedDefaults);

  // Filter to only non-default values (sparse). mergedDefaults.minimumColumns
  // already holds the view-type-specific default, so no special case is needed
  // for it here.
  return keepNonDefaultValues(full, mergedDefaults);
}
