/**
 * Per-view preset classes — the colour dropdowns and the two shadow depths.
 *
 * These presets used to be another plugin's body classes. They are per-view
 * settings now, so the class lands on the view's own element and two views in
 * one window can carry different values.
 */

import type {
  ColorPropertySettingKey,
  CustomColorSettingKey,
  PresetSettingKey,
} from './preset-values';
import { isCssColor } from './css-color';
import { VALID_VIEW_VALUES } from './view-validation';
import { swapExclusiveClass } from '../utils/class-swap';

/** One preset dropdown, plus the custom-colour text field it may pair with. */
export interface ViewColorSetting {
  /** Applied class is `dynamic-views-{stem}-{value}` */
  readonly stem: string;
  /** ViewDefaults key holding the preset — also names its option list in VALID_VIEW_VALUES */
  readonly key: PresetSettingKey;
  /** ViewDefaults key holding the custom colour; absent for dropdowns with no Custom option */
  readonly customKey?: CustomColorSettingKey;
  /** Custom colour variable. Stated rather than derived from the stem: cardBackgroundColor's stem is `card-background` but its variable is `--dynamic-views-card-background-color-custom`. */
  readonly customVar?: string;
  /** ViewDefaults key naming the property a per-card colour is read from; absent for dropdowns with no Property option */
  readonly propertyKey?: ColorPropertySettingKey;
  /** Class marking a card that actually resolved a Property colour. Only shadow needs it: its arm rebuilds the shadow geometry rather than recolouring it, so a card with no colour must be excluded from the rebuild entirely to keep the theme's own shadow. */
  readonly propertyMarkerClass?: string;
  /** Container counterpart of `propertyMarkerClass`, marking a view whose Custom field holds a usable colour. Custom is one value for the whole view, so the marker lands on the container rather than the card. */
  readonly customMarkerClass?: string;
}

/**
 * The per-card variable this setting's Property option writes.
 *
 * Derived rather than stated, unlike `customVar`: these names are new, so they
 * were coined to follow the stem, and one derivation site keeps the writer, the
 * clearer and the SCSS arms from disagreeing.
 */
export function colorPropertyVar(setting: ViewColorSetting): string {
  return `--dynamic-views-${setting.stem}-property`;
}

/** Preset settings that live on the `.dynamic-views` container. */
export const VIEW_COLOR_SETTINGS: readonly ViewColorSetting[] = [
  {
    stem: 'title-color',
    key: 'titleColor',
    customKey: 'titleColorCustom',
    customVar: '--dynamic-views-title-color-custom',
    propertyKey: 'titleColorProperty',
  },
  {
    stem: 'icon-color',
    key: 'iconColor',
    customKey: 'iconColorCustom',
    customVar: '--dynamic-views-icon-color-custom',
    propertyKey: 'iconColorProperty',
  },
  {
    stem: 'subtitle-color',
    key: 'subtitleColor',
    customKey: 'subtitleColorCustom',
    customVar: '--dynamic-views-subtitle-color-custom',
    propertyKey: 'subtitleColorProperty',
  },
  {
    stem: 'text-preview-color',
    key: 'textPreviewColor',
    customKey: 'textPreviewColorCustom',
    customVar: '--dynamic-views-text-preview-color-custom',
    propertyKey: 'textPreviewColorProperty',
  },
  {
    stem: 'property-name-color',
    key: 'propertyNameColor',
    customKey: 'propertyNameColorCustom',
    customVar: '--dynamic-views-property-name-color-custom',
    propertyKey: 'propertyNameColorProperty',
  },
  {
    stem: 'property-value-color',
    key: 'propertyValueColor',
    customKey: 'propertyValueColorCustom',
    customVar: '--dynamic-views-property-value-color-custom',
    propertyKey: 'propertyValueColorProperty',
  },
  {
    stem: 'card-background',
    key: 'cardBackgroundColor',
    customKey: 'cardBackgroundColorCustom',
    customVar: '--dynamic-views-card-background-color-custom',
    propertyKey: 'cardBackgroundColorProperty',
  },
  {
    stem: 'card-border-color',
    key: 'cardBorderColor',
    customKey: 'cardBorderColorCustom',
    customVar: '--dynamic-views-card-border-color-custom',
    propertyKey: 'cardBorderColorProperty',
  },
  { stem: 'card-shadow', key: 'cardShadowDepth' },
  { stem: 'card-shadow-hover', key: 'cardShadowDepthHover' },
  {
    stem: 'card-shadow-color',
    key: 'cardShadowColor',
    customKey: 'cardShadowColorCustom',
    customVar: '--dynamic-views-card-shadow-color-custom',
    propertyKey: 'cardShadowColorProperty',
    propertyMarkerClass: 'has-shadow-color-property',
    customMarkerClass: 'has-shadow-color-custom',
  },
];

/** View background — targets `.bases-view`, not the container, so it is applied separately. */
export const VIEW_BACKGROUND_SETTING: ViewColorSetting = {
  stem: 'view-background',
  key: 'viewBackgroundColor',
  customKey: 'viewBackgroundColorCustom',
  customVar: '--dynamic-views-view-background-custom',
  // The divider and end-of-view lines tint themselves from the view background,
  // and an empty Custom field leaves that background transparent — deriving a
  // line from it would make the line transparent too. The marker lets the tint
  // rule require a background that actually exists.
  customMarkerClass: 'has-view-background-custom',
};

/**
 * Every class this setting can carry, built once per setting object.
 *
 * The swap runs on every onDataUpdated() for eleven settings, so deriving the
 * list inline would re-concatenate ~140 option strings per render even on the
 * passes that change nothing.
 */
const classGroups = new Map<ViewColorSetting, readonly string[]>();

function classGroup(setting: ViewColorSetting): readonly string[] {
  let group = classGroups.get(setting);
  if (!group) {
    // No ?? [] fallback needed: PresetSettingKey is now a subset of
    // VALID_VIEW_VALUES's own key type, so every setting.key indexes a real entry.
    group = VALID_VIEW_VALUES[setting.key].map(
      (option) => `dynamic-views-${setting.stem}-${option}`
    );
    classGroups.set(setting, group);
  }
  return group;
}

/**
 * Swap the `dynamic-views-{stem}-*` class on `el` and write the custom colour.
 *
 * The colour string reaches CSS untouched — hex, rgb(), hsl(), a named colour
 * and var(--token) all work, and CSS is the only validator. An unparseable
 * value is invalid at computed-value time, so the element simply inherits.
 */
export function applyColorSetting(
  el: HTMLElement,
  setting: ViewColorSetting,
  value: string,
  custom: string
): void {
  swapExclusiveClass(
    el,
    classGroup(setting),
    `dynamic-views-${setting.stem}-${value}`
  );

  if (!setting.customVar) return;
  // Empty and unparseable are both rejected, for different reasons. An empty
  // custom property substitutes as nothing, which makes `var(--x, fallback)`
  // invalid rather than triggering the fallback. An unparseable one substitutes
  // fine and poisons the consumer at computed-value time instead — which for the
  // shadow tiers means no shadow at all rather than a wrong colour. Screening
  // both here lets every arm's declared fallback be what actually renders.
  const candidate = value === 'custom' ? custom.trim() : '';
  const usable = isCssColor(candidate) ? candidate : '';
  const current = el.style.getPropertyValue(setting.customVar);
  if (usable) {
    if (current !== usable) el.style.setProperty(setting.customVar, usable);
  } else if (current) {
    el.style.removeProperty(setting.customVar);
  }
  if (setting.customMarkerClass)
    el.classList.toggle(setting.customMarkerClass, !!usable);
}

/** Each Property-capable setting's per-card variable and marker class, derived once: the override walk below runs per card on every render and every surgical update. */
const CARD_OVERRIDE_TARGETS: readonly {
  variable: string;
  markerClass: string | undefined;
}[] = VIEW_COLOR_SETTINGS.flatMap((setting) =>
  setting.propertyKey
    ? [
        {
          variable: colorPropertyVar(setting),
          markerClass: setting.propertyMarkerClass,
        },
      ]
    : []
);

/**
 * Write the per-card colour overrides `data-transform` resolved, clearing any
 * the card no longer carries.
 *
 * Every Property-capable setting is walked rather than only the keys present,
 * because a surgical update reuses the card element: a variable left behind
 * from the previous data would keep painting after the property lost its value.
 *
 * Most settings need no class: the arm consuming the variable is gated on the
 * container's `dynamic-views-{stem}-property` class, so a card whose property
 * holds no colour falls through to the same fallback as an empty custom field.
 * A setting declaring `propertyMarkerClass` is the exception — see that field.
 */
export function applyCardColorOverrides(
  cardEl: HTMLElement,
  overrides: Readonly<Partial<Record<string, string>>> | undefined
): void {
  for (const { variable, markerClass } of CARD_OVERRIDE_TARGETS) {
    const value = overrides?.[variable];
    if (value) cardEl.style.setProperty(variable, value);
    else cardEl.style.removeProperty(variable);
    if (markerClass) cardEl.classList.toggle(markerClass, !!value);
  }
}

/**
 * Drop every class and variable this setting can carry.
 *
 * Teardown for the elements Obsidian owns and reuses for whatever view type
 * replaces this one. Walks the same option list applyColorSetting() adds from,
 * so the two can never disagree about what belongs to the setting — a prefix
 * strip cannot, because `dynamic-views-card-shadow-` also prefixes two sibling
 * settings.
 */
export function clearColorSetting(
  el: HTMLElement,
  setting: ViewColorSetting
): void {
  for (const cls of classGroup(setting)) el.classList.remove(cls);
  if (setting.customMarkerClass) el.classList.remove(setting.customMarkerClass);
  if (setting.customVar) el.style.removeProperty(setting.customVar);
}
