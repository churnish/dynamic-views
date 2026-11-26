/**
 * Per-view preset classes — the colour dropdowns and the two shadow depths.
 *
 * Each class lands on the view's own element, so two views in one window can carry different values.
 */

import type {
  ColorPropertySettingKey,
  CustomColorSettingKey,
  PresetSettingKey,
} from './preset-values';
import type { ResolvedSettings, SettingsTemplate } from '../types';
import { VIEW_DEFAULTS } from '../constants';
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
  /** Class marking a view whose Custom field holds a usable colour, for arms that must not fire on an empty one. Custom is one value for the whole view, so the marker lands on the container, unlike the per-card `colorPropertyMarkerClass()`. */
  readonly customMarkerClass?: string;
}

/**
 * The per-card variable this setting's Property option writes.
 *
 * Derived rather than stated, unlike `customVar`: every name here follows the stem, and one derivation site keeps the writer, the clearer and the SCSS arms from disagreeing.
 */
export function colorPropertyVar(setting: ViewColorSetting): string {
  return `--dynamic-views-${setting.stem}-property`;
}

/** The container class marking a view whose dropdown reads `property`. Not one of the exclusive preset classes: it sits beside the fallback preset's class, which paints every card the property leaves uncoloured, and the Property arms gate on it together with the card's own marker. */
export function colorPropertyClass(setting: ViewColorSetting): string {
  return `dynamic-views-${setting.stem}-property`;
}

/** The class marking a card that resolved a Property colour; only a marked card leaves the fallback preset for the colour its note names. */
export function colorPropertyMarkerClass(setting: ViewColorSetting): string {
  return `has-${setting.stem}-property`;
}

/** The property this setting reads a per-card colour from: the picked name while its dropdown reads `property`, else `''`. One rule for the card data that resolves the colours and the render hash that must move exactly when they would change. `''` rather than undefined for an unpicked name too, since the hash serializes the result and JSON.stringify drops an undefined value outright. */
export function colorPropertyName(
  setting: ViewColorSetting,
  settings: ResolvedSettings
): string {
  if (!setting.propertyKey || settings[setting.key] !== 'property') return '';
  return settings[setting.propertyKey] ?? '';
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
    customMarkerClass: 'has-card-shadow-color-custom',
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
    // No ?? [] fallback needed: PresetSettingKey is a subset of VALID_VIEW_VALUES's own key type, so every setting.key indexes a real entry.
    // `property` is left out: its class rides beside the fallback preset's rather than replacing it, so applyColorSetting() toggles it on its own.
    group = VALID_VIEW_VALUES[setting.key]
      .filter((option) => option !== 'property')
      .map((option) => `dynamic-views-${setting.stem}-${option}`);
    classGroups.set(setting, group);
  }
  return group;
}

/** The preset and custom colour a Property setting paints the cards its property leaves uncoloured with: the layout's saved default settings, else the built-in default. */
export function resolvePropertyFallback(
  setting: ViewColorSetting,
  template: SettingsTemplate | undefined
): { value: string; custom: string } {
  const templateValue = template?.[setting.key];
  const allowed: readonly string[] = VALID_VIEW_VALUES[setting.key];
  // Screened against the option list where the value becomes a class name, though load cleanup already resets an invalid stored enum: a string outside the list would stick as a class nothing removes, or throw out of classList.add. Screened against `property` itself because a fallback that reads the property again would leave those cards with no colour at all.
  if (
    templateValue !== undefined &&
    templateValue !== 'property' &&
    allowed.includes(templateValue)
  ) {
    const custom = setting.customKey ? template?.[setting.customKey] : '';
    return { value: templateValue, custom: custom ?? '' };
  }
  return { value: VIEW_DEFAULTS[setting.key], custom: '' };
}

/**
 * Swap the `dynamic-views-{stem}-*` class on `el` and write the custom colour.
 *
 * The trimmed colour is screened by isCssColor() (CSS.supports), and only a value that passes is written — hex, rgb(), hsl(), a named colour and var(--token) all do, var() unvalidated. An empty or unparseable value removes the variable instead, so the arm's declared fallback renders.
 *
 * `property` writes the fallback's preset class and custom colour instead, read from `template` by resolvePropertyFallback(), plus the Property class beside them.
 */
export function applyColorSetting(
  el: HTMLElement,
  setting: ViewColorSetting,
  value: string,
  custom: string,
  template?: SettingsTemplate
): void {
  const readsProperty = value === 'property' && !!setting.propertyKey;
  const fallback = readsProperty
    ? resolvePropertyFallback(setting, template)
    : undefined;
  const paintedValue = fallback?.value ?? value;
  const paintedCustom = fallback?.custom ?? custom;

  swapExclusiveClass(
    el,
    classGroup(setting),
    `dynamic-views-${setting.stem}-${paintedValue}`
  );
  // A forced toggle writes no class attribute when the class already matches, so no compare is needed to keep an unchanged pass from dirtying the tree.
  if (setting.propertyKey)
    el.classList.toggle(colorPropertyClass(setting), readsProperty);

  if (!setting.customVar) return;
  // Empty and unparseable are both rejected, for different reasons. An empty
  // custom property substitutes as nothing, which makes `var(--x, fallback)`
  // invalid rather than triggering the fallback. An unparseable one substitutes
  // fine and poisons the consumer at computed-value time instead — which for the
  // shadow tiers means no shadow at all rather than a wrong colour. Screening
  // both here lets every arm's declared fallback be what actually renders.
  const candidate = paintedValue === 'custom' ? paintedCustom.trim() : '';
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
  markerClass: string;
}[] = VIEW_COLOR_SETTINGS.flatMap((setting) =>
  setting.propertyKey
    ? [
        {
          variable: colorPropertyVar(setting),
          markerClass: colorPropertyMarkerClass(setting),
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
 * Every variable travels with its marker class: the Property arms are gated on the marker as well as on the container's Property class, so a card whose property holds no colour carries no marker and keeps the fallback preset the container paints every card with.
 */
export function applyCardColorOverrides(
  cardEl: HTMLElement,
  overrides: Readonly<Partial<Record<string, string>>> | undefined
): void {
  for (const { variable, markerClass } of CARD_OVERRIDE_TARGETS) {
    const value = overrides?.[variable];
    if (value) cardEl.style.setProperty(variable, value);
    else cardEl.style.removeProperty(variable);
    cardEl.classList.toggle(markerClass, !!value);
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
 *
 * The Property class is removed beside that list, since applyColorSetting() toggles it outside it.
 */
export function clearColorSetting(
  el: HTMLElement,
  setting: ViewColorSetting
): void {
  for (const cls of classGroup(setting)) el.classList.remove(cls);
  if (setting.propertyKey) el.classList.remove(colorPropertyClass(setting));
  if (setting.customMarkerClass) el.classList.remove(setting.customMarkerClass);
  if (setting.customVar) el.style.removeProperty(setting.customVar);
}
