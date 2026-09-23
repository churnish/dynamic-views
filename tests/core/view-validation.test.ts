import { describe, it, expect } from 'vitest';
import {
  hasExpectedValueType,
  VALID_VIEW_VALUES,
  VIEW_DEFAULTS_RANGES,
  parseEmbeddedHeight,
} from '../../src/core/view-validation';
import {
  VIEW_BACKGROUND_SETTING,
  VIEW_COLOR_SETTINGS,
} from '../../src/core/view-colors';
import { VIEW_DEFAULTS } from '../../src/constants';

const colorSettings = [...VIEW_COLOR_SETTINGS, VIEW_BACKGROUND_SETTING];

describe('VALID_VIEW_VALUES — colour setting coverage', () => {
  // applyColorSetting removes the outgoing class by walking this list. A missing
  // entry makes that loop empty, so every preset the view ever carried stays on
  // the element and the last one to win is decided by CSS order, not settings.
  it.each(colorSettings.map((s) => s.key))('%s has an option list', (key) => {
    expect(VALID_VIEW_VALUES[key]?.length).toBeGreaterThan(0);
  });

  it('includes the default of every colour setting in its option list', () => {
    for (const setting of colorSettings) {
      expect(VALID_VIEW_VALUES[setting.key]).toContain(
        String(VIEW_DEFAULTS[setting.key])
      );
    }
  });
});

describe('hasExpectedValueType — per-store exemptions', () => {
  it('exempts minimumColumns as a YAML string but not a template string', () => {
    expect(hasExpectedValueType('minimumColumns', 'one', 'yaml')).toBe(true);
    expect(hasExpectedValueType('minimumColumns', 'two', 'template')).toBe(
      false
    );
  });

  it('requires minimumColumns as a number in a template', () => {
    expect(hasExpectedValueType('minimumColumns', 2, 'template')).toBe(true);
  });

  it('exempts embeddedHeight as a YAML string but not a template string', () => {
    expect(hasExpectedValueType('embeddedHeight', '300', 'yaml')).toBe(true);
    expect(hasExpectedValueType('embeddedHeight', '300', 'template')).toBe(
      false
    );
  });

  it('requires embeddedHeight as a number in a template', () => {
    expect(hasExpectedValueType('embeddedHeight', 300, 'template')).toBe(true);
  });

  it('passes through fields with no VIEW_DEFAULTS_TYPES entry', () => {
    expect(hasExpectedValueType('notARealKey', 'anything', 'yaml')).toBe(true);
  });

  it('checks ordinary fields against their VIEW_DEFAULTS type regardless of store', () => {
    expect(hasExpectedValueType('cardSize', 300, 'yaml')).toBe(true);
    expect(hasExpectedValueType('cardSize', '300', 'yaml')).toBe(false);
    expect(hasExpectedValueType('cardSize', '300', 'template')).toBe(false);
  });
});

describe('parseEmbeddedHeight', () => {
  // The cap is parsed here rather than clamped by getNumber's range table: a
  // range entry would silently reimpose a ceiling a tall pane can exceed.
  it('has no range entry to clamp against', () => {
    expect(VIEW_DEFAULTS_RANGES.embeddedHeight).toBeUndefined();
    expect(parseEmbeddedHeight('5000')).toBe(5000);
  });

  it('rounds to a whole pixel count', () => {
    expect(parseEmbeddedHeight('12.7')).toBe(13);
  });

  it.each([undefined, null, '', '   ', '0', 0, '-5', '0.4', 'abc', {}])(
    'resolves %j to the no-cap sentinel',
    (value) => {
      expect(parseEmbeddedHeight(value)).toBe(0);
    }
  );
});

describe('parseEmbeddedHeight — forgiving input', () => {
  it.each([
    ['a px unit', '400px', 400],
    ['an uppercase unit', '400PX', 400],
    ['a thousands separator', '1,200', 1200],
    ['spaced digits', '4 0 0', 400],
    ['a unit with a space', '250 px', 250],
  ])('accepts %s', (_label, raw, expected) => {
    expect(parseEmbeddedHeight(raw)).toBe(expected);
  });

  // Signs and decimal points stay with Number(): stripping every non-digit would
  // read 12.7 as 127 and -5 as a 5px cap
  it.each([
    ['a fraction', '12.7', 13],
    ['a negative', '-5', 0],
    ['free text', 'abc', 0],
    ['a bare unit', 'px', 0],
  ])('does not invent a value from %s', (_label, raw, expected) => {
    expect(parseEmbeddedHeight(raw)).toBe(expected);
  });
});
