import {
  applyColorSetting,
  VIEW_BACKGROUND_SETTING,
  VIEW_COLOR_SETTINGS,
  type ViewColorSetting,
} from '../../src/core/view-colors';

const titleColor = VIEW_COLOR_SETTINGS.find(
  (s) => s.key === 'titleColor'
) as ViewColorSetting;
const shadowDepth = VIEW_COLOR_SETTINGS.find(
  (s) => s.key === 'cardShadowDepth'
) as ViewColorSetting;
const shadowDepthHover = VIEW_COLOR_SETTINGS.find(
  (s) => s.key === 'cardShadowDepthHover'
) as ViewColorSetting;
const shadowColor = VIEW_COLOR_SETTINGS.find(
  (s) => s.key === 'cardShadowColor'
) as ViewColorSetting;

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
    applyColorSetting(el, shadowDepthHover, 'soft', '');
    applyColorSetting(el, shadowColor, 'red', '');
    // `dynamic-views-card-shadow-` prefixes both classes above, so a prefix-based
    // strip here would wipe them.
    applyColorSetting(el, shadowDepth, 'dramatic', '');
    expect(el.classList.contains('dynamic-views-card-shadow-hover-soft')).toBe(
      true
    );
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

describe('applyColorSetting — custom colour', () => {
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

describe('VIEW_COLOR_SETTINGS table', () => {
  it('gives every custom-capable setting both a key and a variable', () => {
    for (const setting of [...VIEW_COLOR_SETTINGS, VIEW_BACKGROUND_SETTING]) {
      expect(!!setting.customKey).toBe(!!setting.customVar);
    }
  });

  it('keeps the view background off the container list', () => {
    expect(VIEW_COLOR_SETTINGS).not.toContain(VIEW_BACKGROUND_SETTING);
  });
});
