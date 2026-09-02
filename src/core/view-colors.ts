/**
 * Per-view colour settings.
 *
 * These presets used to be Style Settings body classes. They are per-view
 * settings now, so the class lands on the view's own element and two views in
 * one window can carry different colours.
 */

import type { ViewDefaults } from '../types';
import { VALID_VIEW_VALUES } from './view-validation';

/** One colour dropdown, plus the custom-colour text field it may pair with. */
export interface ViewColorSetting {
  /** Applied class is `dynamic-views-{stem}-{value}` */
  readonly stem: string;
  /** ViewDefaults key holding the preset — also names its option list in VALID_VIEW_VALUES */
  readonly key: keyof ViewDefaults;
  /** ViewDefaults key holding the custom colour; absent for dropdowns with no Custom option */
  readonly customKey?: keyof ViewDefaults;
  /** Custom colour variable. Stated rather than derived from the stem: cardColor's stem is `card-background` but its variable is `--dynamic-views-card-background-color-custom`. */
  readonly customVar?: string;
}

/** Colour settings that live on the `.dynamic-views` container. */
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
  const next = `dynamic-views-${setting.stem}-${value}`;
  // Runs on every onDataUpdated(), so compare before touching classList — an
  // unconditional remove+add invalidates style for every card below.
  if (!el.classList.contains(next)) {
    // Removed by exact option name, never by prefix: `dynamic-views-card-shadow-`
    // is a prefix of both `dynamic-views-card-shadow-hover-*` and
    // `dynamic-views-card-shadow-color-*`, so a prefix strip on one stem would
    // wipe two sibling settings and force them to be re-added on the same pass.
    for (const option of VALID_VIEW_VALUES[setting.key] ?? []) {
      if (option !== value) {
        el.classList.remove(`dynamic-views-${setting.stem}-${option}`);
      }
    }
    el.classList.add(next);
  }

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
