import { describe, it, expect } from 'vitest';
import {
  hasExpectedValueType,
  repairViewSettingsRecord,
  VALID_VIEW_VALUES,
  VIEW_DEFAULTS_RANGES,
  parseEmbeddedHeight,
  formatEmbeddedHeight,
} from '../../src/core/view-validation';
import {
  VIEW_BACKGROUND_SETTING,
  VIEW_COLOR_SETTINGS,
} from '../../src/core/view-colors';
import { VIEW_DEFAULTS } from '../../src/constants';
import type { ViewKind } from '../../src/types';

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
  it('exempts embeddedHeight as a YAML string but not a template string', () => {
    expect(hasExpectedValueType('embeddedHeight', '300', 'yaml')).toBe(true);
    expect(hasExpectedValueType('embeddedHeight', '300', 'template')).toBe(
      false
    );
  });

  it('requires embeddedHeight as a number in a template', () => {
    expect(hasExpectedValueType('embeddedHeight', 300, 'template')).toBe(true);
  });

  // The text control holds strings and a template numbers, so any other type is a hand edit the reader resolves to the default cap
  it.each([null, true, ['300'], {}])(
    'rejects a YAML embeddedHeight of %j',
    (value) => {
      expect(hasExpectedValueType('embeddedHeight', value, 'yaml')).toBe(false);
    }
  );

  it('passes through fields with no VIEW_DEFAULTS_TYPES entry', () => {
    expect(hasExpectedValueType('notARealKey', 'anything', 'yaml')).toBe(true);
  });

  it('checks ordinary fields against their VIEW_DEFAULTS type regardless of store', () => {
    expect(hasExpectedValueType('cardSize', 300, 'yaml')).toBe(true);
    expect(hasExpectedValueType('cardSize', '300', 'yaml')).toBe(false);
    expect(hasExpectedValueType('cardSize', '300', 'template')).toBe(false);
  });
});

// Each store's whole minimumColumns rule runs once, before the type, clamp and
// enum checks, none of which carry a minimumColumns exemption any more.
describe('repairViewSettingsRecord — minimumColumns per store', () => {
  /** A view's config record after repair — no retired keys, so only the rule under test can act. */
  const repairedConfig = (value: unknown): Record<string, unknown> => {
    const record: Record<string, unknown> = { minimumColumns: value };
    repairViewSettingsRecord(record, { store: 'yaml', retiredKeys: new Set() });
    return record;
  };

  /** A stored template after the cleanup persistence.ts runs on load. */
  const repairedTemplate = (
    value: unknown,
    viewType: ViewKind
  ): Record<string, unknown> => {
    const record: Record<string, unknown> = { minimumColumns: value };
    repairViewSettingsRecord(record, {
      store: 'template',
      allowedKeys: new Set(Object.keys(VIEW_DEFAULTS)),
      viewType,
      clampNumbers: true,
    });
    return record;
  };

  // The dropdown displays only its own strings, so a readable number is rewritten
  // rather than kept; neither spelling is ever stripped as default-equal.
  it.each([
    ['one', 'one'],
    ['two', 'two'],
    [1, 'one'],
    [2, 'two'],
  ])('a config keeps %j as %j', (stored, expected) => {
    expect(repairedConfig(stored)).toEqual({ minimumColumns: expected });
  });

  it.each([3, 'three', '2', true])('a config deletes %j', (stored) => {
    expect(repairedConfig(stored)).toEqual({});
  });

  it("a template keeps a number other than its view type's default", () => {
    expect(repairedTemplate(2, 'grid')).toEqual({ minimumColumns: 2 });
  });

  it("a template strips its view type's own default", () => {
    expect(repairedTemplate(2, 'masonry')).toEqual({});
  });

  it.each(['two', 3])('a template deletes %j', (stored) => {
    expect(repairedTemplate(stored, 'grid')).toEqual({});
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

describe('formatEmbeddedHeight', () => {
  it.each([
    [600, '600'],
    ['1,200px', '1200'],
    ['12.7', '13'],
  ])('writes the cap %j as %j', (value, expected) => {
    expect(formatEmbeddedHeight(value)).toBe(expected);
  });

  // An empty field, never 0: the 800 default makes a deleted key cap the embed again
  it.each([0, '', '0', '-5', 'abc'])(
    'writes no cap for %j as an empty field',
    (value) => {
      expect(formatEmbeddedHeight(value)).toBe('');
    }
  );
});
