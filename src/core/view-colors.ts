/**
 * Per-view preset classes — the colour dropdowns and the two shadow depths.
 *
 * These presets used to be Style Settings body classes. They are per-view
 * settings now, so the class lands on the view's own element and two views in
 * one window can carry different values.
 */

import type { CustomColorSettingKey, PresetSettingKey } from './preset-values';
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
  /** Custom colour variable. Stated rather than derived from the stem: cardColor's stem is `card-background` but its variable is `--dynamic-views-card-background-color-custom`. */
  readonly customVar?: string;
}

/** Preset settings that live on the `.dynamic-views` container. */
export const VIEW_COLOR_SETTINGS: readonly ViewColorSetting[] = [
  {
    stem: 'title-color',
    key: 'titleColor',
    customKey: 'titleColorCustom',
    customVar: '--dynamic-views-title-color-custom',
  },
  {
    stem: 'subtitle-color',
    key: 'subtitleColor',
    customKey: 'subtitleColorCustom',
    customVar: '--dynamic-views-subtitle-color-custom',
  },
  {
    stem: 'text-preview-color',
    key: 'textPreviewColor',
    customKey: 'textPreviewColorCustom',
    customVar: '--dynamic-views-text-preview-color-custom',
  },
  {
    stem: 'property-name-color',
    key: 'propertyNameColor',
    customKey: 'propertyNameColorCustom',
    customVar: '--dynamic-views-property-name-color-custom',
  },
  {
    stem: 'property-value-color',
    key: 'propertyValueColor',
    customKey: 'propertyValueColorCustom',
    customVar: '--dynamic-views-property-value-color-custom',
  },
  {
    stem: 'card-background',
    key: 'cardColor',
    customKey: 'cardColorCustom',
    customVar: '--dynamic-views-card-background-color-custom',
  },
  {
    stem: 'card-border-color',
    key: 'cardBorderColor',
    customKey: 'cardBorderColorCustom',
    customVar: '--dynamic-views-card-border-color-custom',
  },
  { stem: 'card-shadow', key: 'cardShadowDepth' },
  { stem: 'card-shadow-hover', key: 'cardShadowDepthHover' },
  {
    stem: 'card-shadow-color',
    key: 'cardShadowColor',
    customKey: 'cardShadowColorCustom',
    customVar: '--dynamic-views-card-shadow-color-custom',
  },
];

/** View background — targets `.bases-view`, not the container, so it is applied separately. */
export const VIEW_BACKGROUND_SETTING: ViewColorSetting = {
  stem: 'view-background',
  key: 'viewBackground',
  customKey: 'viewBackgroundCustom',
  customVar: '--dynamic-views-view-background-custom',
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
    group = (VALID_VIEW_VALUES[setting.key] ?? []).map(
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
  // Empty-after-trim is the only rejected value: an empty custom property
  // substitutes as nothing, which makes `var(--x, fallback)` invalid instead of
  // falling back, so the property is removed rather than written empty.
  const trimmed = value === 'custom' ? custom.trim() : '';
  const current = el.style.getPropertyValue(setting.customVar);
  if (trimmed) {
    if (current !== trimmed) el.style.setProperty(setting.customVar, trimmed);
  } else if (current) {
    el.style.removeProperty(setting.customVar);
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
  if (setting.customVar) el.style.removeProperty(setting.customVar);
}
