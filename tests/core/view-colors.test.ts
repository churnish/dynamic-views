import { beforeAll, afterAll } from 'vitest';

import {
  applyCardColorOverrides,
  applyColorSetting,
  clearColorSetting,
  colorCustomMarkerClass,
  colorCustomVar,
  colorPropertyClass,
  colorPropertyMarkerClass,
  colorPropertyName,
  colorPropertyVar,
  resolvePropertyFallback,
  VIEW_BACKGROUND_SETTING,
  VIEW_COLOR_SETTINGS,
  type ViewColorSetting,
} from '../../src/core/view-colors';
import { VALID_VIEW_VALUES } from '../../src/core/view-validation';
import { VIEW_DEFAULTS } from '../../src/constants';
import type { ResolvedSettings, SettingsTemplate } from '../../src/types';

// applyColorSetting screens custom values through isCssColor, and the shared setup stub rejects everything. Recognize the shapes these tests use so the screen passes what it should and still rejects prose.
const realSupports = (globalThis as { CSS?: { supports?: unknown } }).CSS
  ?.supports;
beforeAll(() => {
  (globalThis as unknown as { CSS: { supports: unknown } }).CSS.supports = (
    _property: string,
    value: string
  ): boolean =>
    /^(#[0-9a-f]{3,8}|red|blue|teal|transparent)$/i.test(value) ||
    /^(rgb|hsl|color-mix|var|color)\(/i.test(value);
});
afterAll(() => {
  (globalThis as unknown as { CSS: { supports: unknown } }).CSS.supports =
    realSupports;
});

const titleColor = VIEW_COLOR_SETTINGS.find(
  (s) => s.key === 'titleColor'
) as ViewColorSetting;
const iconColor = VIEW_COLOR_SETTINGS.find(
  (s) => s.key === 'iconColor'
) as ViewColorSetting;
const shadowDepth = VIEW_COLOR_SETTINGS.find(
  (s) => s.key === 'cardShadowDepth'
) as ViewColorSetting;
const shadowColor = VIEW_COLOR_SETTINGS.find(
  (s) => s.key === 'cardShadowColor'
) as ViewColorSetting;
const cardBackground = VIEW_COLOR_SETTINGS.find(
  (s) => s.key === 'cardBackgroundColor'
) as ViewColorSetting;
const propertyCapable = VIEW_COLOR_SETTINGS.filter((s) => s.propertyKey);

function makeEl(): HTMLElement {
  return document.createElement('div');
}

describe('applyColorSetting — class swapping', () => {
  it('adds the class for the chosen preset', () => {
    const el = makeEl();
    applyColorSetting(el, titleColor, 'accent', '');
    expect(el.classList.contains('dynamic-views-title-color-accent')).toBe(
      true
    );
  });

  it('replaces the previous preset class', () => {
    const el = makeEl();
    applyColorSetting(el, titleColor, 'accent', '');
    applyColorSetting(el, titleColor, 'red', '');
    expect(el.classList.contains('dynamic-views-title-color-accent')).toBe(
      false
    );
    expect(el.classList.contains('dynamic-views-title-color-red')).toBe(true);
  });

  it('leaves unrelated classes alone', () => {
    const el = makeEl();
    el.classList.add('dynamic-views', 'is-grouped');
    applyColorSetting(el, titleColor, 'blue', '');
    expect(el.classList.contains('dynamic-views')).toBe(true);
    expect(el.classList.contains('is-grouped')).toBe(true);
  });

  it('does not strip sibling stems that share a prefix', () => {
    const el = makeEl();
    applyColorSetting(el, shadowColor, 'red', '');
    // `dynamic-views-card-shadow-` prefixes the class above, so a prefix-based
    // strip here would wipe it.
    applyColorSetting(el, shadowDepth, 'dramatic', '');
    expect(el.classList.contains('dynamic-views-card-shadow-color-red')).toBe(
      true
    );
    expect(el.classList.contains('dynamic-views-card-shadow-dramatic')).toBe(
      true
    );
  });

  it('is a no-op on a repeat call with the same value', () => {
    const el = makeEl();
    applyColorSetting(el, titleColor, 'green', '');
    const before = el.className;
    applyColorSetting(el, titleColor, 'green', '');
    expect(el.className).toBe(before);
  });
});

describe('applyColorSetting — custom color', () => {
  it.each([
    ['#aabbcc'],
    ['red'],
    ['rgb(1,2,3)'],
    ['var(--color-accent)'],
    ['color-mix(in srgb, red 50%, blue)'],
  ])('writes %s verbatim', (value) => {
    const el = makeEl();
    applyColorSetting(el, titleColor, 'custom', value);
    expect(
      el.style.getPropertyValue('--dynamic-views-title-color-custom')
    ).toBe(value);
  });

  it('trims surrounding whitespace', () => {
    const el = makeEl();
    applyColorSetting(el, titleColor, 'custom', '  #ff0000\n');
    expect(
      el.style.getPropertyValue('--dynamic-views-title-color-custom')
    ).toBe('#ff0000');
  });

  it('removes the property for a whitespace-only value', () => {
    const el = makeEl();
    applyColorSetting(el, titleColor, 'custom', '#ff0000');
    applyColorSetting(el, titleColor, 'custom', '   ');
    expect(
      el.style.getPropertyValue('--dynamic-views-title-color-custom')
    ).toBe('');
  });

  it('rejects a value the engine cannot parse', () => {
    const el = makeEl();
    applyColorSetting(el, titleColor, 'custom', 'banana');
    expect(
      el.style.getPropertyValue('--dynamic-views-title-color-custom')
    ).toBe('');
  });

  it('clears a previously written value once the field turns unparseable', () => {
    const el = makeEl();
    applyColorSetting(el, titleColor, 'custom', '#ff0000');
    applyColorSetting(el, titleColor, 'custom', 'banana');
    expect(
      el.style.getPropertyValue('--dynamic-views-title-color-custom')
    ).toBe('');
  });

  it('marks the container only while the shadow custom field holds a color', () => {
    const el = makeEl();
    applyColorSetting(el, shadowColor, 'custom', '#ff0000');
    expect(el.classList.contains('has-card-shadow-color-custom')).toBe(true);
    applyColorSetting(el, shadowColor, 'custom', 'banana');
    expect(el.classList.contains('has-card-shadow-color-custom')).toBe(false);
    applyColorSetting(el, shadowColor, 'custom', '   ');
    expect(el.classList.contains('has-card-shadow-color-custom')).toBe(false);
    applyColorSetting(el, shadowColor, 'custom', 'red');
    expect(el.classList.contains('has-card-shadow-color-custom')).toBe(true);
    applyColorSetting(el, shadowColor, 'accent', 'red');
    expect(el.classList.contains('has-card-shadow-color-custom')).toBe(false);
  });

  it('removes the property when the dropdown leaves Custom', () => {
    const el = makeEl();
    applyColorSetting(el, titleColor, 'custom', '#ff0000');
    applyColorSetting(el, titleColor, 'muted', '#ff0000');
    expect(
      el.style.getPropertyValue('--dynamic-views-title-color-custom')
    ).toBe('');
  });

  it('writes nothing for a setting with no custom field', () => {
    const el = makeEl();
    applyColorSetting(el, shadowDepth, 'soft', '#ff0000');
    expect(el.getAttribute('style')).toBeNull();
  });
});

describe('applyColorSetting — icon color', () => {
  it('swaps its own container class', () => {
    const el = makeEl();
    applyColorSetting(el, iconColor, 'accent', '');
    applyColorSetting(el, iconColor, 'red', '');
    expect(el.classList.contains('dynamic-views-icon-color-accent')).toBe(
      false
    );
    expect(el.classList.contains('dynamic-views-icon-color-red')).toBe(true);
  });

  it('writes its own custom variable', () => {
    const el = makeEl();
    applyColorSetting(el, iconColor, 'custom', '#aabbcc');
    expect(el.style.getPropertyValue('--dynamic-views-icon-color-custom')).toBe(
      '#aabbcc'
    );
  });

  it('leaves the title color alone', () => {
    const el = makeEl();
    applyColorSetting(el, titleColor, 'blue', '');
    applyColorSetting(el, iconColor, 'green', '');
    expect(el.classList.contains('dynamic-views-title-color-blue')).toBe(true);
    expect(el.classList.contains('dynamic-views-icon-color-green')).toBe(true);
  });
});

describe('colorPropertyName', () => {
  const settingsWith = (over: Record<string, unknown>): ResolvedSettings =>
    over as unknown as ResolvedSettings;

  it('names the picked property while the dropdown reads property', () => {
    expect(
      colorPropertyName(
        titleColor,
        settingsWith({ titleColor: 'property', titleColorProperty: 'swatch' })
      )
    ).toBe('swatch');
  });

  it('is empty while the dropdown reads a preset, property picked or not', () => {
    expect(
      colorPropertyName(
        titleColor,
        settingsWith({ titleColor: 'accent', titleColorProperty: 'swatch' })
      )
    ).toBe('');
  });

  // The render hash serializes the result, and JSON.stringify drops an undefined value outright
  it('is empty, not undefined, with no property picked', () => {
    expect(
      colorPropertyName(titleColor, settingsWith({ titleColor: 'property' }))
    ).toBe('');
  });

  it('is empty for a setting with no Property option', () => {
    expect(
      colorPropertyName(
        shadowDepth,
        settingsWith({ cardShadowDepth: 'property' })
      )
    ).toBe('');
  });
});

describe('resolvePropertyFallback', () => {
  it("takes the template's preset", () => {
    expect(
      resolvePropertyFallback(cardBackground, { cardBackgroundColor: 'red' })
    ).toEqual({ value: 'red', custom: '' });
  });

  it("carries the template's custom color with its Custom preset", () => {
    expect(
      resolvePropertyFallback(cardBackground, {
        cardBackgroundColor: 'custom',
        cardCustomBackgroundColor: 'rgb(250, 200, 0)',
      })
    ).toEqual({ value: 'custom', custom: 'rgb(250, 200, 0)' });
  });

  it('falls back to the built-in default when the template is on Property', () => {
    expect(
      resolvePropertyFallback(titleColor, { titleColor: 'property' })
    ).toEqual({ value: VIEW_DEFAULTS.titleColor, custom: '' });
  });

  it('falls back to the built-in default without a template', () => {
    expect(resolvePropertyFallback(cardBackground, undefined)).toEqual({
      value: VIEW_DEFAULTS.cardBackgroundColor,
      custom: '',
    });
  });

  it("falls back to the built-in default when the template doesn't set the setting", () => {
    expect(resolvePropertyFallback(titleColor, { cardSize: 400 })).toEqual({
      value: VIEW_DEFAULTS.titleColor,
      custom: '',
    });
  });

  it('falls back to the built-in default for a value outside the option list', () => {
    const template = {
      titleColor: 'chartreuse',
    } as unknown as SettingsTemplate;
    expect(resolvePropertyFallback(titleColor, template)).toEqual({
      value: VIEW_DEFAULTS.titleColor,
      custom: '',
    });
  });
});

describe('applyColorSetting — Property', () => {
  it("adds the fallback's class, the Property class and the template's custom color", () => {
    const el = makeEl();
    applyColorSetting(el, cardBackground, 'property', '', {
      cardBackgroundColor: 'custom',
      cardCustomBackgroundColor: '#aabbcc',
    });
    expect(el.classList.contains('dynamic-views-card-background-custom')).toBe(
      true
    );
    expect(el.classList.contains(colorPropertyClass(cardBackground))).toBe(
      true
    );
    expect(
      el.style.getPropertyValue('--dynamic-views-card-background-custom')
    ).toBe('#aabbcc');
  });

  it("ignores the view's own custom color while on Property", () => {
    const el = makeEl();
    applyColorSetting(el, titleColor, 'property', '#ff0000', {
      titleColor: 'accent',
    });
    expect(el.classList.contains('dynamic-views-title-color-accent')).toBe(
      true
    );
    expect(
      el.style.getPropertyValue('--dynamic-views-title-color-custom')
    ).toBe('');
  });

  it("paints the built-in default's class without a template", () => {
    const el = makeEl();
    applyColorSetting(el, titleColor, 'property', '');
    expect(
      el.classList.contains(
        `dynamic-views-title-color-${VIEW_DEFAULTS.titleColor}`
      )
    ).toBe(true);
    expect(el.classList.contains(colorPropertyClass(titleColor))).toBe(true);
  });

  it('removes the Property class and the fallback custom color on leaving Property', () => {
    const el = makeEl();
    applyColorSetting(el, shadowColor, 'property', '', {
      cardShadowColor: 'custom',
      customShadowColor: '#ff0000',
    });
    expect(el.classList.contains('has-card-shadow-color-custom')).toBe(true);
    applyColorSetting(el, shadowColor, 'blue', '');
    expect(el.classList.contains(colorPropertyClass(shadowColor))).toBe(false);
    expect(el.classList.contains('dynamic-views-card-shadow-color-blue')).toBe(
      true
    );
    expect(
      el.classList.contains('dynamic-views-card-shadow-color-custom')
    ).toBe(false);
    expect(el.classList.contains('has-card-shadow-color-custom')).toBe(false);
    expect(
      el.style.getPropertyValue('--dynamic-views-card-shadow-color-custom')
    ).toBe('');
  });

  it('follows a changed template on the next pass', () => {
    const el = makeEl();
    applyColorSetting(el, titleColor, 'property', '', { titleColor: 'red' });
    applyColorSetting(el, titleColor, 'property', '', { titleColor: 'green' });
    expect(el.classList.contains('dynamic-views-title-color-red')).toBe(false);
    expect(el.classList.contains('dynamic-views-title-color-green')).toBe(true);
    expect(el.classList.contains(colorPropertyClass(titleColor))).toBe(true);
  });
});

describe('applyCardColorOverrides', () => {
  // Cleared both ways a card can lose its overrides: no overrides at all, and an empty object
  it.each(
    propertyCapable.flatMap((setting) => [
      [setting.key, 'undefined', setting, undefined] as const,
      [setting.key, 'an empty object', setting, {}] as const,
    ])
  )(
    'toggles the %s marker class with its variable, clearing on %s',
    (_key, _clearedBy, setting, cleared) => {
      const el = makeEl();
      applyCardColorOverrides(el, { [colorPropertyVar(setting)]: '#ff0000' });
      expect(el.style.getPropertyValue(colorPropertyVar(setting))).toBe(
        '#ff0000'
      );
      expect(el.classList.contains(colorPropertyMarkerClass(setting))).toBe(
        true
      );
      applyCardColorOverrides(el, cleared);
      expect(el.style.getPropertyValue(colorPropertyVar(setting))).toBe('');
      expect(el.classList.contains(colorPropertyMarkerClass(setting))).toBe(
        false
      );
    }
  );

  it('never writes a variable for a setting with no propertyKey', () => {
    const el = makeEl();
    applyCardColorOverrides(el, { [colorPropertyVar(shadowDepth)]: '#ff0000' });
    expect(el.style.getPropertyValue(colorPropertyVar(shadowDepth))).toBe('');
    expect(el.classList.contains(colorPropertyMarkerClass(shadowDepth))).toBe(
      false
    );
  });
});

describe('clearColorSetting', () => {
  it('removes every class the setting can carry', () => {
    const el = makeEl();
    applyColorSetting(el, titleColor, 'accent', '');
    clearColorSetting(el, titleColor);
    expect(el.classList.contains('dynamic-views-title-color-accent')).toBe(
      false
    );
  });

  it('removes the custom variable and marker class', () => {
    const el = makeEl();
    applyColorSetting(el, shadowColor, 'custom', '#ff0000');
    clearColorSetting(el, shadowColor);
    expect(
      el.style.getPropertyValue('--dynamic-views-card-shadow-color-custom')
    ).toBe('');
    expect(el.classList.contains('has-card-shadow-color-custom')).toBe(false);
  });

  it('removes the Property class and its fallback class', () => {
    const el = makeEl();
    applyColorSetting(el, titleColor, 'property', '', { titleColor: 'red' });
    clearColorSetting(el, titleColor);
    expect(el.classList.contains(colorPropertyClass(titleColor))).toBe(false);
    expect(el.classList.contains('dynamic-views-title-color-red')).toBe(false);
  });

  it('leaves a sibling setting sharing a class prefix untouched', () => {
    const el = makeEl();
    applyColorSetting(el, shadowColor, 'red', '');
    clearColorSetting(el, shadowDepth);
    expect(el.classList.contains('dynamic-views-card-shadow-color-red')).toBe(
      true
    );
  });
});

describe('VIEW_COLOR_SETTINGS table', () => {
  // The marker says the Custom field holds a color, so a setting with no Custom field has nothing to mark
  it('marks Custom only on a setting with a Custom field', () => {
    for (const setting of [...VIEW_COLOR_SETTINGS, VIEW_BACKGROUND_SETTING]) {
      if (setting.marksCustom) expect(setting.customKey).toBeDefined();
    }
  });

  // The names the stylesheet reads, spelled out so a change to the derivation fails here
  it('derives each custom variable and marker from the stem', () => {
    expect(colorCustomVar(cardBackground)).toBe(
      '--dynamic-views-card-background-custom'
    );
    expect(colorCustomVar(VIEW_BACKGROUND_SETTING)).toBe(
      '--dynamic-views-view-background-custom'
    );
    expect(colorCustomMarkerClass(shadowColor)).toBe(
      'has-card-shadow-color-custom'
    );
    expect(colorCustomMarkerClass(VIEW_BACKGROUND_SETTING)).toBe(
      'has-view-background-custom'
    );
  });

  // The type check catches a missing entry at compile time, since PresetSettingKey is a subset of VALID_VIEW_VALUES's keys; this guards the runtime table against a cast or an `as const` regression, which would leave the dropdown validating against nothing and classGroup throwing.
  it('gives every setting an option list to validate against', () => {
    for (const setting of [...VIEW_COLOR_SETTINGS, VIEW_BACKGROUND_SETTING]) {
      expect(VALID_VIEW_VALUES[setting.key]).toBeDefined();
    }
  });

  it('keeps the view background off the container list', () => {
    expect(VIEW_COLOR_SETTINGS).not.toContain(VIEW_BACKGROUND_SETTING);
  });
});
