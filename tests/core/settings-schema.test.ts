import { vi } from 'vitest';
import { App, Platform } from 'obsidian';
import {
  readBasesSettings,
  extractBasesTemplate,
  getBasesViewOptions,
  claimTextRoles,
} from '../../src/core/settings-schema';
import { normalizeSettingsPropertyNames } from '../../src/core/property-display';
import {
  VIEW_BACKGROUND_PRESETS,
  COLOR_PROPERTY_KEYS,
} from '../../src/core/preset-values';
import { VIEW_DEFAULTS_RANGES } from '../../src/core/view-validation';
import {
  isConfigEmbedded,
  recordConfigEmbedded,
  recordConfigKind,
} from '../../src/bases/view-context';
import { PLUGIN_SETTINGS, VIEW_DEFAULTS } from '../../src/constants';
import type { PluginSettings, ViewDefaults, ViewKind } from '../../src/types';
import { createBasesConfigStub } from '../helpers/bases-config';

// Derived from the real module rather than hand-copied (same pattern as
// view-config-repair.test.ts): the schema's defaults, the shouldHide gates and
// extractBasesTemplate's sparse filter all read VIEW_DEFAULTS, so a key missing
// from a copied table makes a row disappear from the schema under test.
vi.mock('../../src/constants', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/constants')>();
  // One deliberate fixture deviation from the shipped defaults, so a row's
  // default is read from this table rather than matching it by coincidence.
  const deviations = {
    urlProperty: 'url',
  } as const;
  return {
    ...actual,
    VIEW_DEFAULTS: { ...actual.VIEW_DEFAULTS, ...deviations },
    // The schema reads its defaults through effectiveViewDefaults, whose own VIEW_DEFAULTS binding the override above cannot reach — urlProperty is not minimumColumns, so layering it last matches layering it first.
    effectiveViewDefaults: (viewKind?: ViewKind) => ({
      ...actual.effectiveViewDefaults(viewKind),
      ...deviations,
    }),
  };
});

/**
 * Minimal mock implementing the BasesConfig interface.
 *
 * Carries a `.base` file because the new-view predicate resolves one first and
 * answers "not new" without it — a fileless config is a ```base code block, which
 * has nowhere to persist the marker. Without the file every fixture here reads as
 * a code block and the `newView` and `id` clauses are never consulted.
 * `instanceof TFile` is the check, so a bare object will not do.
 */
function createMockConfig(values: Record<string, unknown>, order: string[]) {
  return createBasesConfigStub(values, { order });
}

/** The code-block form: parsed from note text, so it never gets a file. */
function createCodeBlockConfig(
  values: Record<string, unknown>,
  order: string[]
) {
  return createBasesConfigStub(values, { file: false, order });
}

/**
 * The order the roles `setSectionProperty` sets need to be in. `titleHidden()`
 * tests order membership as well as emptiness, so a fixture naming a title
 * property the order omits is a view that renders no title — which hides the very
 * rows these cases mean to open.
 */
const SECTION_ORDER = ['note.title', 'note.author'];

/**
 * Open the section a color row lives in by setting the property its gate reads.
 * The subtitle section needs the title set too — `subtitleHidden()` tests both.
 * Pair with `SECTION_ORDER` as the mock's order.
 */
function setSectionProperty(base: Record<string, unknown>, key: string): void {
  base.titleProperty = 'note.title';
  if (key === 'subtitleProperty') base.subtitleProperty = 'note.author';
}

/** Walks the schema groups to find a leaf item by key. */
function findItem(options: any[], key: string): any {
  for (const option of options) {
    if (option.key === key) return option;
    if (option.items) {
      const found = findItem(option.items, key);
      if (found) return found;
    }
  }
  return undefined;
}

const MOCK_PLUGIN_SETTINGS: PluginSettings = { ...PLUGIN_SETTINGS };

describe('readBasesSettings — title and subtitle properties', () => {
  it('reads titleProperty and subtitleProperty from config', () => {
    const config = createMockConfig(
      { titleProperty: 'note.director', subtitleProperty: 'note.year' },
      ['note.director', 'note.year', 'note.genre']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.titleProperty).toBe('note.director');
    expect(result.subtitleProperty).toBe('note.year');
  });

  it('falls back to the empty default when neither key is stored', () => {
    const config = createMockConfig({}, ['note.director', 'note.year']);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.titleProperty).toBe('');
    expect(result.subtitleProperty).toBe('');
  });

  it('blanks both when the named properties are absent from getOrder()', () => {
    const config = createMockConfig(
      { titleProperty: 'note.director', subtitleProperty: 'note.year' },
      ['note.genre']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.titleProperty).toBe('');
    expect(result.subtitleProperty).toBe('');
  });

  it('blanks a stored subtitle whenever no title resolves', () => {
    const config = createMockConfig({ subtitleProperty: 'note.year' }, [
      'note.year',
    ]);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.subtitleProperty).toBe('');
  });

  // The subtitle gate runs AFTER the order-set blanking, not at read time: a
  // title hidden from the view must take its subtitle with it.
  it('blanks the subtitle when the title is stored but hidden from the view', () => {
    const config = createMockConfig(
      { titleProperty: 'note.director', subtitleProperty: 'note.year' },
      ['note.year']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.titleProperty).toBe('');
    expect(result.subtitleProperty).toBe('');
  });

  it('takes the title from a template for a new view', () => {
    const config = createMockConfig({}, ['file.name']);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid', {
      templateOverrides: { titleProperty: 'file.name' },
    });
    expect(result.titleProperty).toBe('file.name');
  });
});

/** One property, one text role. readBasesSettings no longer de-duplicates on its own — the pass moved to readCurrentSettings, run via claimTextRoles AFTER property names are normalized, so a bare and a qualified spelling of one property compare equal by the time this runs. */
describe('claimTextRoles', () => {
  const roles = (over: Partial<Record<string, string>> = {}) => ({
    titleProperty: '',
    subtitleProperty: '',
    textPreviewProperty: '',
    ...over,
  });

  it('blanks a subtitle that duplicates the title', () => {
    const settings = roles({
      titleProperty: 'note.a',
      subtitleProperty: 'note.a',
    });
    claimTextRoles(settings);
    expect(settings.titleProperty).toBe('note.a');
    expect(settings.subtitleProperty).toBe('');
  });

  it('blanks a text preview property that duplicates the title', () => {
    const settings = roles({
      titleProperty: 'note.a',
      textPreviewProperty: 'note.a',
    });
    claimTextRoles(settings);
    expect(settings.titleProperty).toBe('note.a');
    expect(settings.textPreviewProperty).toBe('');
  });

  // The URL property is not a text role: one property may be both the title and the URL button's target.
  it('keeps a URL property naming the same property as the title', () => {
    const settings = {
      ...roles({ titleProperty: 'note.a' }),
      urlProperty: 'note.a',
    };
    claimTextRoles(settings);
    expect(settings.titleProperty).toBe('note.a');
    expect(settings.urlProperty).toBe('note.a');
  });

  // The exact route the picker filters cannot block: subtitle set, title
  // cleared, the same property taken as the title, then the title restored.
  it('leaves the title holding a property the subtitle also stored', () => {
    const settings = roles({
      titleProperty: 'note.b',
      subtitleProperty: 'note.b',
    });
    claimTextRoles(settings);
    expect(settings.titleProperty).toBe('note.b');
    expect(settings.subtitleProperty).toBe('');
  });

  // The bug F2 fixes: readBasesSettings alone compares raw stored ids, so a
  // bare title and a qualified subtitle of the same property survived as two
  // roles. Normalizing first collapses both to the syntax form the reverse map
  // resolves 'author' to, so this claim pass — run after normalization — is
  // what catches the collision.
  it('resolves a bare title and a qualified subtitle of the same property to one role, once normalized first', () => {
    const settings = roles({
      titleProperty: 'author',
      subtitleProperty: 'note.author',
    });
    normalizeSettingsPropertyNames(
      new App(),
      settings,
      { author: 'note.author' },
      {}
    );
    claimTextRoles(settings);
    expect(settings.titleProperty).toBe('note.author');
    expect(settings.subtitleProperty).toBe('');
  });
});

describe('readBasesSettings — hidden property visibility', () => {
  it('should clear textPreviewProperty when not in getOrder()', () => {
    const config = createMockConfig({ textPreviewProperty: 'note.summary' }, [
      'note.title',
      'note.author',
    ]);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.textPreviewProperty).toBe('');
  });

  it('keeps urlProperty when not in getOrder()', () => {
    const config = createMockConfig({ urlProperty: 'note.url' }, [
      'note.title',
      'note.author',
    ]);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.urlProperty).toBe('note.url');
  });

  it('should keep urlProperty and textPreviewProperty when in getOrder()', () => {
    const config = createMockConfig(
      { urlProperty: 'note.url', textPreviewProperty: 'note.summary' },
      ['note.title', 'note.url', 'note.summary']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.urlProperty).toBe('note.url');
    expect(result.textPreviewProperty).toBe('note.summary');
  });

  // isDisplayedProperty tolerates the bare/qualified split: a hand-edited or
  // pre-qualification .base may store the bare name while getOrder() reports
  // the qualified one.
  it('keeps a bare stored titleProperty when only the qualified form is displayed', () => {
    const config = createMockConfig({ titleProperty: 'director' }, [
      'note.director',
    ]);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.titleProperty).toBe('director');
  });

  it('still blanks a bare stored titleProperty when neither spelling is displayed', () => {
    const config = createMockConfig({ titleProperty: 'director' }, [
      'note.genre',
    ]);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.titleProperty).toBe('');
  });
});

// imageProperty, iconProperty and urlProperty are reduced to their first name via getFirstPropertyName and never blanked — a comma only ever reaches config through a hand-edited .base, since each picker writes one name.
describe('readBasesSettings — comma-list reduction for imageProperty, iconProperty and urlProperty', () => {
  it('reduces a comma-separated imageProperty to its first name', () => {
    const config = createMockConfig(
      { imageProperty: 'note.cover, note.backup' },
      ['note.cover', 'note.backup']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.imageProperty).toBe('note.cover');
  });

  it('reduces a comma-separated iconProperty to its first name', () => {
    const config = createMockConfig(
      { iconProperty: 'note.icon, note.backup-icon' },
      ['note.icon', 'note.backup-icon']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.iconProperty).toBe('note.icon');
  });

  it('keeps the reduced imageProperty when the first name is not displayed', () => {
    const config = createMockConfig(
      { imageProperty: 'note.cover, note.backup' },
      ['note.backup']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.imageProperty).toBe('note.cover');
  });

  it('keeps the reduced iconProperty when the first name is not displayed', () => {
    const config = createMockConfig(
      { iconProperty: 'note.icon, note.backup-icon' },
      ['note.backup-icon']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.iconProperty).toBe('note.icon');
  });

  it('keeps the reduced urlProperty when the first name is not displayed', () => {
    const config = createMockConfig(
      { urlProperty: 'note.link, note.backup-link' },
      ['note.backup-link']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.urlProperty).toBe('note.link');
  });
});

// Every color property picker stays outside the order-set gate the text roles (titleProperty, subtitleProperty, textPreviewProperty) go through — see colorPropertyRow's doc comment — so an empty getOrder() must not blank them.
describe('readBasesSettings — colour property keys', () => {
  it.each(COLOR_PROPERTY_KEYS)(
    'reads %s from config, ungated by getOrder()',
    (key) => {
      const config = createMockConfig({ [key]: 'note.swatch' }, []);
      const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
      expect(result[key]).toBe('note.swatch');
    }
  );
});

describe('readBasesSettings — posterDisplayMode', () => {
  it('should read posterDisplayMode from config', () => {
    const config = createMockConfig({ posterDisplayMode: 'overlay' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.posterDisplayMode).toBe('overlay');
  });

  it('should fall back to default for invalid posterDisplayMode', () => {
    const config = createMockConfig({ posterDisplayMode: 'invalid' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.posterDisplayMode).toBe('fade');
  });

  it('should fall back to default for stale posterDisplayMode "gradient"', () => {
    const config = createMockConfig({ posterDisplayMode: 'gradient' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.posterDisplayMode).toBe('fade');
  });
});

describe('readBasesSettings — tint', () => {
  it('should read tint from config', () => {
    const config = createMockConfig({ tint: 'dark' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.tint).toBe('dark');
  });

  it('should fall back to default for invalid tint', () => {
    const config = createMockConfig({ tint: 'invalid' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.tint).toBe('adapt');
  });

  // 'match' is the vocabulary a retired tint select used for what is now
  // Adapt, so it is what a hand-edited .base is most likely to hold.
  it('should fall back to default for stale tint "match"', () => {
    const config = createMockConfig({ tint: 'match' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.tint).toBe('adapt');
  });
});

describe('readBasesSettings — posterInteractToShowDetails', () => {
  it('should read posterInteractToShowDetails from config', () => {
    const config = createMockConfig({ posterInteractToShowDetails: true }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.posterInteractToShowDetails).toBe(true);
  });

  it('should default posterInteractToShowDetails to false', () => {
    const config = createMockConfig({}, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.posterInteractToShowDetails).toBe(false);
  });
});

describe('readBasesSettings — cardShadowHoverOnly', () => {
  it('reads cardShadowHoverOnly from config', () => {
    const config = createMockConfig({ cardShadowHoverOnly: true }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.cardShadowHoverOnly).toBe(true);
  });

  it('defaults cardShadowHoverOnly to false', () => {
    const config = createMockConfig({}, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.cardShadowHoverOnly).toBe(false);
  });

  it('falls back to false for a hand-edited non-boolean', () => {
    const config = createMockConfig({ cardShadowHoverOnly: 'true' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.cardShadowHoverOnly).toBe(false);
  });
});

describe('readBasesSettings — compactBreakpoint', () => {
  // A literal rather than COMPACT_BREAKPOINT, so a change to the breakpoint fails here instead of passing silently
  it('carries the fixed compact breakpoint', () => {
    const config = createMockConfig({}, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.compactBreakpoint).toBe(390);
  });
});

describe('readBasesSettings — subtitleLines', () => {
  it('should read subtitleLines from config', () => {
    const config = createMockConfig({ subtitleLines: 1 }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.subtitleLines).toBe(1);
  });

  it('should default subtitleLines to 2', () => {
    const config = createMockConfig({}, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.subtitleLines).toBe(2);
  });

  it('should ignore non-numeric subtitleLines', () => {
    const config = createMockConfig({ subtitleLines: '3' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.subtitleLines).toBe(2);
  });

  it('should use templateOverrides for subtitleLines', () => {
    const config = createMockConfig({}, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid', {
      templateOverrides: { subtitleLines: 4 },
    });
    expect(result.subtitleLines).toBe(4);
  });
});

describe('readBasesSettings — subtitlePosition', () => {
  it('reads the subtitle placement from config', () => {
    const config = createMockConfig({ subtitlePosition: 'above' }, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid').subtitlePosition
    ).toBe('above');
  });

  it('falls back to below when the subtitle placement is unset', () => {
    const config = createMockConfig({}, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid').subtitlePosition
    ).toBe('below');
  });

  // VALID_VIEW_VALUES is what catches this; without the registration an
  // out-of-list value would pass through untouched and become a class name.
  it('rejects an out-of-list subtitle placement', () => {
    const config = createMockConfig({ subtitlePosition: 'beside' }, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid').subtitlePosition
    ).toBe('below');
  });
});

describe('readBasesSettings — rightSidePropertyPosition', () => {
  it.each(['left', 'column', 'right'])(
    'reads the right-side property position %s from config',
    (rightSidePropertyPosition) => {
      const config = createMockConfig({ rightSidePropertyPosition }, []);
      expect(
        readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid')
          .rightSidePropertyPosition
      ).toBe(rightSidePropertyPosition);
    }
  );

  // The value becomes a container class name, so an out-of-list one must not pass through
  it('resolves an out-of-list position to column', () => {
    const config = createMockConfig(
      { rightSidePropertyPosition: 'center' },
      []
    );
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid')
        .rightSidePropertyPosition
    ).toBe('column');
  });
});

describe('readBasesSettings — numeric range clamping', () => {
  it('clamps a subtitleLines above the slider maximum', () => {
    const config = createMockConfig({ subtitleLines: 40 }, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid').subtitleLines
    ).toBe(5);
  });

  it('clamps a subtitleLines below the slider minimum', () => {
    const config = createMockConfig({ subtitleLines: 0 }, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid').subtitleLines
    ).toBe(1);
  });

  it('leaves an in-range subtitleLines untouched', () => {
    const config = createMockConfig({ subtitleLines: 3 }, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid').subtitleLines
    ).toBe(3);
  });

  it('rounds fractional line counts', () => {
    const config = createMockConfig({ subtitleLines: 2.5 }, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid').subtitleLines
    ).toBe(3);
  });

  it('clamps cardSize and thumbnailSize to their slider bounds', () => {
    const config = createMockConfig({ cardSize: 5000, thumbnailSize: 2 }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.cardSize).toBe(800);
    expect(result.thumbnailSize).toBe(64);
  });

  it('clamps imageRatio without rounding it', () => {
    expect(
      readBasesSettings(
        createMockConfig({ imageRatio: 1.35 }, []),
        MOCK_PLUGIN_SETTINGS,
        'grid'
      ).imageRatio
    ).toBe(1.35);
    expect(
      readBasesSettings(
        createMockConfig({ imageRatio: 9 }, []),
        MOCK_PLUGIN_SETTINGS,
        'grid'
      ).imageRatio
    ).toBe(2.5);
  });

  it('clamps card gap to the slider bounds', () => {
    const config = createMockConfig({ cardGap: 500 }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.cardGap).toBe(64);
  });

  // The lower bound used to be covered via the retired phone key; keep it
  // asserted now that cardGap is the only gap setting.
  it('clamps card gap up to the slider minimum', () => {
    const config = createMockConfig({ cardGap: -10 }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.cardGap).toBe(0);
  });
});

describe('getBasesViewOptions — title and subtitle rows', () => {
  it('offers a Title property and a Subtitle property picker', () => {
    const options = getBasesViewOptions(
      'grid',
      createMockConfig({}, []) as any
    );
    expect(findItem(options, 'titleProperty')).toBeDefined();
    expect(findItem(options, 'subtitleProperty')).toBeDefined();
  });

  it('shows the Title property picker unconditionally', () => {
    const options = getBasesViewOptions(
      'grid',
      createMockConfig({}, []) as any
    );
    expect(findItem(options, 'titleProperty').shouldHide).toBeUndefined();
  });

  it('hides the Subtitle property picker while no title property is set', () => {
    const options = getBasesViewOptions(
      'grid',
      createMockConfig({}, []) as any
    );
    expect(findItem(options, 'subtitleProperty').shouldHide()).toBe(true);
  });

  it('offers only properties present in the view order', () => {
    const options = getBasesViewOptions(
      'grid',
      createMockConfig({}, ['note.title']) as any
    );
    for (const key of ['titleProperty', 'subtitleProperty']) {
      const { filter } = findItem(options, key);
      expect(filter('note.title')).toBe(true);
      expect(filter('note.hidden')).toBe(false);
    }
  });

  // The gate reads through the schema's type-checked string reader, so a
  // hand-edited non-string falls back to the default rather than to truthiness.
  it('hides the title rows when titleProperty is a non-string', () => {
    const config = createMockConfig({ titleProperty: 42 }, []) as any;
    expect(
      findItem(getBasesViewOptions('grid', config), 'titleLines').shouldHide()
    ).toBe(true);
  });

  it('treats a whitespace-only title property as unset', () => {
    const config = createMockConfig({ titleProperty: '   ' }, []) as any;
    expect(
      findItem(getBasesViewOptions('grid', config), 'titleLines').shouldHide()
    ).toBe(true);
  });
});

describe('getBasesViewOptions — text role exclusivity', () => {
  const ORDER = ['note.a', 'note.b', 'note.c', 'note.d'];
  const ROLE_KEYS = [
    'titleProperty',
    'subtitleProperty',
    'textPreviewProperty',
  ];

  /** The three text-role pickers' filter functions, keyed by setting. */
  const filters = (
    over: Record<string, unknown> = {}
  ): Record<string, (prop: string) => boolean> => {
    const options = getBasesViewOptions(
      'grid',
      createMockConfig({ ...over }, ORDER) as any
    );
    return Object.fromEntries(
      ROLE_KEYS.map((key) => [key, findItem(options, key).filter])
    );
  };

  it('withholds the title property from the other two pickers', () => {
    const f = filters({ titleProperty: 'note.a' });
    expect(f.subtitleProperty('note.a')).toBe(false);
    expect(f.textPreviewProperty('note.a')).toBe(false);
  });

  it('returns the property to every picker once the title is cleared', () => {
    const f = filters({ titleProperty: '' });
    for (const key of ROLE_KEYS) expect(f[key]('note.a')).toBe(true);
  });

  it('withholds a live subtitle from the other two pickers', () => {
    const f = filters({ titleProperty: 'note.a', subtitleProperty: 'note.b' });
    expect(f.titleProperty('note.b')).toBe(false);
    expect(f.textPreviewProperty('note.b')).toBe(false);
  });

  // An inert role reserves nothing: with no title the subtitle renders nothing,
  // so it must not lock its property away from the other two.
  it('lets a subtitle stored without a title reserve nothing', () => {
    const f = filters({ titleProperty: '', subtitleProperty: 'note.b' });
    expect(f.titleProperty('note.b')).toBe(true);
    expect(f.textPreviewProperty('note.b')).toBe(true);
  });

  it('withholds the text preview property from the title picker', () => {
    const f = filters({ textPreviewProperty: 'note.c' });
    expect(f.titleProperty('note.c')).toBe(false);
    expect(f.titleProperty('note.a')).toBe(true);
  });

  // Obsidian looks the stored value up among the filtered candidates, so a rejected current value drops out of the list and the control shows it as an unknown property instead of as the selection.
  it('never withholds from a picker the value it currently holds', () => {
    const f = filters({
      titleProperty: 'note.a',
      subtitleProperty: 'note.b',
      textPreviewProperty: 'note.c',
    });
    expect(f.titleProperty('note.a')).toBe(true);
    expect(f.subtitleProperty('note.b')).toBe(true);
    expect(f.textPreviewProperty('note.c')).toBe(true);
  });

  it('still withholds properties absent from the view order', () => {
    const f = filters();
    for (const key of ROLE_KEYS) expect(f[key]('note.hidden')).toBe(false);
  });
});

describe('getBasesViewOptions — Image, Icon and URL property pickers', () => {
  const ORDER = ['note.a', 'note.b'];

  // Keyed by the lowercased name, as Obsidian's registry is (measured, 1.15.1).
  beforeEach(() => {
    (window as any).app = {
      metadataTypeManager: {
        getAllProperties: () => ({
          rating: { name: 'Rating', widget: 'number' },
          link: { name: 'link', widget: 'text' },
          links: { name: 'links', widget: 'multitext' },
        }),
      },
    };
  });

  afterEach(() => {
    delete (window as any).app;
  });

  const filterFor = (
    key: string,
    over: Record<string, unknown> = {}
  ): ((prop: string) => boolean) =>
    findItem(
      getBasesViewOptions('grid', createMockConfig({ ...over }, ORDER) as any),
      key
    ).filter;

  it.each(['imageProperty', 'iconProperty'])(
    '%s accepts any type, file properties and undisplayed properties',
    (key) => {
      const filter = filterFor(key);
      expect(filter('note.rating')).toBe(true);
      expect(filter('file.name')).toBe(true);
      expect(filter('note.hidden')).toBe(true);
    }
  );

  it.each(['imageProperty', 'iconProperty'])(
    '%s rejects the two file properties that never draw',
    (key) => {
      const filter = filterFor(key);
      expect(filter('file.file')).toBe(false);
      expect(filter('file.backlinks')).toBe(false);
    }
  );

  it('the URL picker accepts text, list and formula properties absent from the order', () => {
    const filter = filterFor('urlProperty');
    expect(filter('note.link')).toBe(true);
    expect(filter('note.links')).toBe(true);
    expect(filter('formula.site')).toBe(true);
  });

  it('the URL picker rejects file properties and a number property named with a capital letter', () => {
    const filter = filterFor('urlProperty');
    expect(filter('file.name')).toBe(false);
    expect(filter('note.Rating')).toBe(false);
  });

  // The URL property is no text role, so a text role and the URL button may share a property.
  it('the URL picker offers a property the title holds', () => {
    expect(
      filterFor('urlProperty', { titleProperty: 'note.a' })('note.a')
    ).toBe(true);
  });

  it('the title picker offers the property the URL button holds', () => {
    expect(
      filterFor('titleProperty', { urlProperty: 'note.b' })('note.b')
    ).toBe(true);
  });
});

describe('getBasesViewOptions — subtitleLines gate', () => {
  // A subtitle never renders without a title, and a subtitle property can stay
  // stored while the title one is cleared, so both have to be checked.
  const cases: Array<[string, string, boolean]> = [
    ['', '', true],
    ['', 'note.author', true],
    ['note.title', '', true],
    ['note.title', 'note.author', false],
  ];

  for (const [titleProperty, subtitleProperty, hidden] of cases) {
    const verb = hidden ? 'hides' : 'shows';
    it(`${verb} Subtitle lines for title="${titleProperty}", subtitle="${subtitleProperty}"`, () => {
      const config = createMockConfig(
        { titleProperty, subtitleProperty },
        [titleProperty, subtitleProperty].filter(Boolean)
      ) as any;
      const item = findItem(
        getBasesViewOptions('grid', config),
        'subtitleLines'
      );
      expect(item.shouldHide()).toBe(hidden);
    });
  }
});

describe('getBasesViewOptions — borderHidden and shadowHidden gates', () => {
  it('hides the border colour row at zero border thickness', () => {
    const config = createMockConfig({ cardBorderThickness: 0 }, []) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'cardBorderColor'
    );
    expect(item.shouldHide()).toBe(true);
  });

  it('shows the border colour row at the default (non-zero) thickness', () => {
    const config = createMockConfig({}, []) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'cardBorderColor'
    );
    expect(item.shouldHide()).toBe(false);
  });

  it('hides the shadow colour row when Shadow depth is None, the schema default', () => {
    const config = createMockConfig({}, []) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'cardShadowColor'
    );
    expect(item.shouldHide()).toBe(true);
  });

  it('shows the shadow colour row once the resting depth is non-none', () => {
    const config = createMockConfig({ cardShadowDepth: 'subtle' }, []) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'cardShadowColor'
    );
    expect(item.shouldHide()).toBe(false);
  });

  // An embed clips a card's shadow against its own overflow, so the row stays
  // hidden even with a non-none depth set.
  it('hides the shadow colour row inside an embed regardless of depth', () => {
    const config = createMockConfig({ cardShadowDepth: 'subtle' }, []) as any;
    recordConfigEmbedded(config, true);
    const item = findItem(
      getBasesViewOptions('grid', config),
      'cardShadowColor'
    );
    expect(item.shouldHide()).toBe(true);
  });

  it('hides the hover-only toggle while Shadow depth is None', () => {
    const config = createMockConfig({}, []) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'cardShadowHoverOnly'
    );
    expect(item.type).toBe('toggle');
    expect(item.shouldHide()).toBe(true);
  });

  it('shows the hover-only toggle once Shadow depth is non-none', () => {
    const config = createMockConfig({ cardShadowDepth: 'soft' }, []) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'cardShadowHoverOnly'
    );
    expect(item.shouldHide()).toBe(false);
  });

  it('hides the hover-only toggle inside an embed regardless of depth', () => {
    const config = createMockConfig({ cardShadowDepth: 'soft' }, []) as any;
    recordConfigEmbedded(config, true);
    const item = findItem(
      getBasesViewOptions('grid', config),
      'cardShadowHoverOnly'
    );
    expect(item.shouldHide()).toBe(true);
  });
});

describe('getBasesViewOptions — tint gate', () => {
  const options = (over: Record<string, unknown> = {}) =>
    getBasesViewOptions(
      'grid',
      createMockConfig({ imageProperty: 'note.cover', ...over }, []) as any
    );

  // Only the two formats that paint over the image have anything to tint.
  const cases: Array<[string, boolean]> = [
    ['thumbnail', true],
    ['cover', true],
    ['poster', false],
    ['backdrop', false],
  ];

  for (const [imageFormat, hidden] of cases) {
    const verb = hidden ? 'hides' : 'shows';
    it(`${verb} Tint for the ${imageFormat} format`, () => {
      const item = findItem(options({ imageFormat }), 'tint');
      expect(item.shouldHide()).toBe(hidden);
    });
  }

  it('hides Tint when no card can show an image at all', () => {
    const item = findItem(
      options({
        imageFormat: 'poster',
        imageProperty: '',
        showFileImages: 'never',
      }),
      'tint'
    );
    expect(item.shouldHide()).toBe(true);
  });
});

describe('getBasesViewOptions — card gap platform branch', () => {
  afterEach(() => {
    Platform.isPhone = false;
  });

  it('shows the desktop gap slider off phone', () => {
    const item = findItem(getBasesViewOptions('grid'), 'cardGap');
    expect(item).toBeDefined();
    expect(item.shouldHide()).toBe(false);
  });

  it('hides the desktop gap slider on phone', () => {
    Platform.isPhone = true;
    const item = findItem(getBasesViewOptions('grid'), 'cardGap');
    expect(item).toBeDefined();
    expect(item.shouldHide()).toBe(true);
  });

  it('never emits the retired phone gap key', () => {
    expect(
      findItem(getBasesViewOptions('grid'), 'cardGapPhone')
    ).toBeUndefined();
  });
});

// The settings menu redraws for the new layout before the switched-to view's
// own repairConfig() has run, so with nothing stored yet it has to borrow the
// value that repair is about to carry over from the layout just left.
describe('getBasesViewOptions — minimumColumns default follows the last rendered kind', () => {
  it("shows the previous layout's default while nothing is stored yet", () => {
    const config = createMockConfig({}, []);
    recordConfigKind(config, 'masonry');
    const item = findItem(
      getBasesViewOptions('grid', config as any),
      'minimumColumns'
    );
    expect(item.default).toBe('two');
  });

  it("falls back to the view's own default when no kind was ever recorded", () => {
    const config = createMockConfig({}, []);
    const item = findItem(
      getBasesViewOptions('grid', config as any),
      'minimumColumns'
    );
    expect(item.default).toBe('one');
  });

  // Distinguishes "stored wins" from "previous kind wins" — Masonry's default
  // ('two') would win here if the stored-value check were missing.
  it('prefers a stored value over the last rendered kind', () => {
    const config = createMockConfig({ minimumColumns: 'one' }, []);
    recordConfigKind(config, 'masonry');
    const item = findItem(
      getBasesViewOptions('grid', config as any),
      'minimumColumns'
    );
    expect(item.default).toBe('one');
  });
});

// A ```base code block is never repaired, so the reader alone decides what a
// hand-edited or older numeric minimumColumns means there. Every case reads a
// value other than its kind's own default, so a pass proves the stored value won.
describe('readBasesSettings — minimumColumns spellings', () => {
  it.each([
    ['one', 'masonry', 1],
    [1, 'masonry', 1],
    ['two', 'grid', 2],
    [2, 'grid', 2],
  ] as const)('reads %j on %s as %d', (stored, kind, expected) => {
    const config = createCodeBlockConfig({ minimumColumns: stored }, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, kind).minimumColumns
    ).toBe(expected);
  });

  it.each([3, 'three', '1', null])(
    "falls back to the kind's own default for %j",
    (stored) => {
      const config = createCodeBlockConfig({ minimumColumns: stored }, []);
      expect(
        readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'masonry')
          .minimumColumns
      ).toBe(2);
    }
  );
});

describe('readBasesSettings — templateOverrides', () => {
  it('should use templateOverrides when config has no value', () => {
    const config = createMockConfig({}, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid', {
      templateOverrides: { cardSize: 500 },
    });
    expect(result.cardSize).toBe(500);
  });

  it('should prefer config values over templateOverrides', () => {
    const config = createMockConfig({ cardSize: 600 }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid', {
      templateOverrides: { cardSize: 500 },
    });
    expect(result.cardSize).toBe(600);
  });

  it('should apply templateOverrides to enum fallbacks', () => {
    const config = createMockConfig({}, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid', {
      templateOverrides: { propertyNamePosition: 'above' },
    });
    expect(result.propertyNamePosition).toBe('above');
  });
});

describe('extractBasesTemplate', () => {
  // VIEW_DEFAULTS from mock: cardSize=300, propertyNamePosition="inline"
  // mergedDefaults: cardSize=300, propertyNamePosition="inline"

  it('should return only non-default values (sparse)', () => {
    const config = createMockConfig({ cardSize: 400 }, []);
    const result = extractBasesTemplate(config, 'grid');
    expect(result).toEqual({ cardSize: 400 });
  });

  it("keeps propertyNamePosition 'hide', which differs from the default 'inline'", () => {
    const config = createMockConfig({ propertyNamePosition: 'hide' }, []);
    const result = extractBasesTemplate(config, 'grid');
    expect(result.propertyNamePosition).toBe('hide');
  });

  it('should snapshot the title and subtitle properties', () => {
    const config = createMockConfig(
      { titleProperty: 'note.title', subtitleProperty: 'note.author' },
      []
    );
    const result = extractBasesTemplate(config, 'grid');
    expect(result.titleProperty).toBe('note.title');
    expect(result.subtitleProperty).toBe('note.author');
  });

  it('should return empty object when all values match defaults', () => {
    const config = createMockConfig({}, []);
    const result = extractBasesTemplate(config, 'grid');
    expect(result).toEqual({});
  });

  it('should include non-default posterDisplayMode', () => {
    const config = createMockConfig({ posterDisplayMode: 'overlay' }, []);
    const result = extractBasesTemplate(config, 'grid');
    expect(result.posterDisplayMode).toBe('overlay');
  });

  it('should include non-default subtitleLines', () => {
    const config = createMockConfig({ subtitleLines: 1 }, []);
    const result = extractBasesTemplate(config, 'grid');
    expect(result.subtitleLines).toBe(1);
  });

  it('should omit default subtitleLines', () => {
    const config = createMockConfig({ subtitleLines: 2 }, []);
    const result = extractBasesTemplate(config, 'grid');
    expect(result.subtitleLines).toBeUndefined();
  });

  it('should omit default posterDisplayMode', () => {
    const config = createMockConfig({ posterDisplayMode: 'fade' }, []);
    const result = extractBasesTemplate(config, 'grid');
    expect(result.posterDisplayMode).toBeUndefined();
  });

  it('should include non-default tint', () => {
    const config = createMockConfig({ tint: 'light' }, []);
    const result = extractBasesTemplate(config, 'grid');
    expect(result.tint).toBe('light');
  });

  it('should omit default tint', () => {
    const config = createMockConfig({ tint: 'adapt' }, []);
    const result = extractBasesTemplate(config, 'grid');
    expect(result.tint).toBeUndefined();
  });

  it('should include non-default posterInteractToShowDetails', () => {
    const config = createMockConfig({ posterInteractToShowDetails: true }, []);
    const result = extractBasesTemplate(config, 'grid');
    expect(result.posterInteractToShowDetails).toBe(true);
  });

  it('should omit default posterInteractToShowDetails', () => {
    const config = createMockConfig({ posterInteractToShowDetails: false }, []);
    const result = extractBasesTemplate(config, 'grid');
    expect(result.posterInteractToShowDetails).toBeUndefined();
  });

  it('should coerce minimumColumns string to number', () => {
    const config = createMockConfig({ minimumColumns: 'two' }, []);
    const result = extractBasesTemplate(config, 'grid');
    expect(result.minimumColumns).toBe(2);
  });

  it('should use masonry default (2) for minimumColumns', () => {
    const config = createMockConfig({ minimumColumns: 'two' }, []);
    const result = extractBasesTemplate(config, 'masonry');
    expect(result.minimumColumns).toBeUndefined();
  });
});

describe('readBasesSettings — getValidEnum branches', () => {
  it('should return valid enum value from config', () => {
    const config = createMockConfig({ imageFormat: 'cover' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.imageFormat).toBe('cover');
  });

  it('should return default for invalid enum value without previousSettings', () => {
    const config = createMockConfig({ imageFormat: 'invalid' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.imageFormat).toBe('thumbnail');
  });

  it('should return previousValue for invalid enum value with previousSettings', () => {
    const config = createMockConfig({ imageFormat: 'invalid' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid', {
      previousSettings: { imageFormat: 'poster' },
    });
    expect(result.imageFormat).toBe('poster');
  });

  it('should return valid enum value even when previousSettings provided', () => {
    const config = createMockConfig({ imageFormat: 'backdrop' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid', {
      previousSettings: { imageFormat: 'poster' },
    });
    expect(result.imageFormat).toBe('backdrop');
  });

  it('should return previousValue for propertyNamePosition with invalid config', () => {
    const config = createMockConfig({ propertyNamePosition: 'bogus' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid', {
      previousSettings: { propertyNamePosition: 'above' },
    });
    expect(result.propertyNamePosition).toBe('above');
  });

  it('should return default for enum field without previousValue path', () => {
    // showFileImages does NOT pass previousValue — always falls back to default
    const config = createMockConfig({ showFileImages: 'nonsense' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.showFileImages).toBe('always');
  });
});

describe('readBasesSettings — fallback applies to absent keys', () => {
  it('falls back to previousSettings when the key is absent, not only when invalid', () => {
    // The behaviour the view-scoping guard exists to contain: an omitted key is
    // indistinguishable from an empty duplicate update at this layer. The guard
    // itself is covered in tests/bases/card-view-shared.test.ts.
    const config = createMockConfig({}, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid', {
      previousSettings: { imageFormat: 'backdrop' },
    });
    expect(result.imageFormat).toBe('backdrop');
  });

  it('resolves an absent key to the default when no previousSettings is passed', () => {
    const config = createMockConfig({}, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.imageFormat).toBe('thumbnail');
  });

  it('resolves propertyNamePosition the same way for an absent key', () => {
    const config = createMockConfig({}, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid', {
        previousSettings: { propertyNamePosition: 'above' },
      }).propertyNamePosition
    ).toBe('above');
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid')
        .propertyNamePosition
    ).toBe('inline');
  });
});

describe('readBasesSettings — colour settings', () => {
  it('round-trips a valid colour preset', () => {
    const config = createMockConfig({ titleColor: 'purple' }, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid').titleColor
    ).toBe('purple');
  });

  it('falls back to the default for an invalid colour preset', () => {
    const config = createMockConfig({ titleColor: 'chartreuse' }, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid').titleColor
    ).toBe('normal');
  });

  it('reads every colour key back at its own default', () => {
    const result = readBasesSettings(
      createMockConfig({}, []),
      MOCK_PLUGIN_SETTINGS,
      'grid'
    );
    expect(result.subtitleColor).toBe('faint');
    expect(result.textPreviewColor).toBe('muted');
    expect(result.propertyNameColor).toBe('faint');
    expect(result.propertyValueColor).toBe('muted');
    expect(result.cardBackgroundColor).toBe('flat');
    expect(result.cardBorderColor).toBe('faint');
    expect(result.cardShadowDepth).toBe('none');
    expect(result.cardShadowColor).toBe('default');
    expect(result.viewBackgroundColor).toBe('default');
  });

  it('passes a custom colour string through untouched', () => {
    const config = createMockConfig(
      { titleColor: 'custom', titleColorCustom: 'var(--color-accent)' },
      []
    );
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid').titleColorCustom
    ).toBe('var(--color-accent)');
  });
});

describe('readBasesSettings — embeddedHeight', () => {
  /** The text control writes strings; a hand-edited .base file can carry numbers. */
  const read = (value: unknown): number =>
    readBasesSettings(
      createMockConfig({ embeddedHeight: value }, []),
      MOCK_PLUGIN_SETTINGS,
      'grid'
    ).embeddedHeight;

  it('caps at a whole number typed into the field', () => {
    expect(read('300')).toBe(300);
  });

  it('caps at a hand-edited numeric value', () => {
    expect(read(300)).toBe(300);
  });

  it('imposes no ceiling', () => {
    expect(read('5000')).toBe(5000);
  });

  it('rounds a fractional value', () => {
    expect(read('12.7')).toBe(13);
    expect(read(420.6)).toBe(421);
  });

  // A cleared field is stored as text, so it lifts the cap rather than falling back to the 800 default
  it.each([
    ['empty', ''],
    ['whitespace', '   '],
    ['a typed zero', '0'],
    ['a numeric zero', 0],
    ['a negative', '-5'],
    ['a fraction below one', '0.4'],
    ['free text', 'abc'],
  ])('lifts the cap for %s', (_label, value) => {
    expect(read(value)).toBe(0);
  });

  it('caps at the 800 default when the key is absent', () => {
    expect(read(undefined)).toBe(800);
  });

  // Neither the text control nor a template can hold one, so it reads as absent, matching the repair that deletes it
  it.each([
    ['a null', null],
    ['a list', ['300']],
    ['a boolean', true],
  ])('caps at the default for %s', (_label, value) => {
    expect(read(value)).toBe(800);
  });

  it('falls back to the template default when the key is absent', () => {
    const config = createMockConfig({}, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid', {
        templateOverrides: {
          embeddedHeight: 500,
        },
      }).embeddedHeight
    ).toBe(500);
  });
});

describe('getBasesViewOptions — custom colour row gates', () => {
  // Fourth element switches the row's section on where the row is itself gated:
  // the shadow color rows hide while Shadow depth reads none, so a depth has to
  // be set before the custom/property gate is the thing under test.
  const cases: Array<[string, string, string, Record<string, unknown>?]> = [
    ['titleColorCustom', 'titleColor', 'titleProperty'],
    ['textPreviewColorCustom', 'textPreviewColor', ''],
    ['propertyValueColorCustom', 'propertyValueColor', ''],
    ['cardBackgroundColorCustom', 'cardBackgroundColor', ''],
    ['cardBorderColorCustom', 'cardBorderColor', ''],
    [
      'cardShadowColorCustom',
      'cardShadowColor',
      '',
      { cardShadowDepth: 'subtle' },
    ],
    ['viewBackgroundColorCustom', 'viewBackgroundColor', ''],
  ];

  for (const [customKey, dropdownKey, extraKey, extraConfig] of cases) {
    it(`hides ${customKey} unless ${dropdownKey} reads custom`, () => {
      const base: Record<string, unknown> = { ...extraConfig };
      if (extraKey) setSectionProperty(base, extraKey);
      const hidden = findItem(
        getBasesViewOptions(
          'grid',
          createMockConfig(base, SECTION_ORDER) as any
        ),
        customKey
      );
      expect(hidden.shouldHide()).toBe(true);

      const shown = findItem(
        getBasesViewOptions(
          'grid',
          createMockConfig(
            { ...base, [dropdownKey]: 'custom' },
            SECTION_ORDER
          ) as any
        ),
        customKey
      );
      expect(shown.shouldHide()).toBe(false);
    });
  }

  it('keeps Custom subtitle color hidden when the subtitle is off', () => {
    const config = createMockConfig(
      {
        titleProperty: 'note.title',
        subtitleProperty: '',
        subtitleColor: 'custom',
      },
      []
    ) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'subtitleColorCustom'
    );
    expect(item.shouldHide()).toBe(true);
  });

  it('hides the property name colour rows when names are hidden', () => {
    const config = createMockConfig(
      { propertyNamePosition: 'hide', propertyNameColor: 'custom' },
      []
    ) as any;
    const options = getBasesViewOptions('grid', config);
    expect(findItem(options, 'propertyNameColor').shouldHide()).toBe(true);
    expect(findItem(options, 'propertyNameColorCustom').shouldHide()).toBe(
      true
    );
  });

  it('shows the property value colour dropdown unconditionally', () => {
    const config = createMockConfig(
      { propertyNamePosition: 'hide' },
      []
    ) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'propertyValueColor'
    );
    expect(item.shouldHide).toBeUndefined();
  });
});

describe('readBasesSettings — icon property', () => {
  it('reads the icon property without touching the title', () => {
    const config = createMockConfig(
      { iconProperty: 'note.icon', titleProperty: 'note.director' },
      ['note.icon', 'note.director']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.titleProperty).toBe('note.director');
    expect(result.iconProperty).toBe('note.icon');
  });

  it('reads the icon position from config', () => {
    const config = createMockConfig({ iconPosition: 'top' }, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid').iconPosition
    ).toBe('top');
  });

  it('falls back to top when the icon position is unset', () => {
    const config = createMockConfig({}, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid').iconPosition
    ).toBe('top');
  });

  // VALID_VIEW_VALUES is what catches this; without the registration an
  // out-of-list value would pass through untouched. `right` and `bottom` are
  // the two retired positions, now out of the list like any other stray value.
  it.each(['above', 'right', 'bottom'])(
    'rejects the out-of-list icon position %s',
    (iconPosition) => {
      const config = createMockConfig({ iconPosition }, []);
      expect(
        readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid').iconPosition
      ).toBe('top');
    }
  );
});

describe('getBasesViewOptions — icon rows', () => {
  // Order carries the title property a case sets, so a title named here renders, but never the icon property: the icon rows gate on the icon property being set, displayed or not, so every case here also runs with it absent from the order.
  const options = (over: Record<string, unknown> = {}) => {
    const order = [over.titleProperty].filter(
      (v): v is string => typeof v === 'string' && v.trim() !== ''
    );
    return getBasesViewOptions(
      'grid',
      createMockConfig({ ...over }, order) as any
    );
  };

  // Carries no gate at all: the Icon section stays visible with no title
  // property set, so it can be configured before the title that renders it.
  it.each(['note.title', ''])(
    'shows the icon property row with titleProperty "%s"',
    (titleProperty) => {
      expect(
        findItem(options({ titleProperty }), 'iconProperty').shouldHide
      ).toBeUndefined();
    }
  );

  // All three ride one gate: an unset Icon property renders no icon to tint.
  it.each(['iconColor', 'iconColorCustom', 'iconColorProperty'])(
    'hides %s while the icon property is empty',
    (key) => {
      const opts = options({
        titleProperty: 'note.title',
        iconProperty: '',
        iconColor: 'custom',
      });
      expect(findItem(opts, key).shouldHide()).toBe(true);
    }
  );

  // The color rows follow the icon property alone, never the title.
  it('shows the icon colour rows with the title off but a property set', () => {
    const opts = options({
      titleProperty: '',
      iconProperty: 'note.icon',
      iconColor: 'custom',
    });
    for (const key of ['iconColor', 'iconColorCustom']) {
      expect(findItem(opts, key).shouldHide()).toBe(false);
    }
    expect(findItem(opts, 'iconColorProperty').shouldHide()).toBe(true);
  });

  it('shows the icon colour dropdown once a property is set', () => {
    const opts = options({
      titleProperty: 'note.title',
      iconProperty: 'note.icon',
    });
    expect(findItem(opts, 'iconColor').shouldHide()).toBe(false);
    // The partner rows still need their own dropdown value.
    expect(findItem(opts, 'iconColorCustom').shouldHide()).toBe(true);
    expect(findItem(opts, 'iconColorProperty').shouldHide()).toBe(true);
  });

  it('shows the custom field only while the dropdown reads custom', () => {
    const opts = options({
      titleProperty: 'note.title',
      iconProperty: 'note.icon',
      iconColor: 'custom',
    });
    expect(findItem(opts, 'iconColorCustom').shouldHide()).toBe(false);
    expect(findItem(opts, 'iconColorProperty').shouldHide()).toBe(true);
  });

  it('shows the property picker only while the dropdown reads property', () => {
    const opts = options({
      titleProperty: 'note.title',
      iconProperty: 'note.icon',
      iconColor: 'property',
    });
    expect(findItem(opts, 'iconColorProperty').shouldHide()).toBe(false);
    expect(findItem(opts, 'iconColorCustom').shouldHide()).toBe(true);
  });

  // A whitespace-only value renders nothing, so it must not open the rows.
  it('treats a whitespace-only icon property as unset', () => {
    const opts = options({
      titleProperty: 'note.title',
      iconProperty: '   ',
      iconColor: 'custom',
    });
    expect(findItem(opts, 'iconColorCustom').shouldHide()).toBe(true);
  });

  // Gated on the Icon property alone. Two of the three positions are meaningful
  // on a titleless card, so the title half of the old gate is gone.
  it.each([
    [
      'a title and an icon property',
      { titleProperty: 'note.title', iconProperty: 'note.icon' },
    ],
    ['no title property', { titleProperty: '', iconProperty: 'note.icon' }],
  ])('shows the position row with %s', (_label, over) => {
    expect(findItem(options(over), 'iconPosition').shouldHide()).toBe(false);
  });

  it.each([
    ['a title', { titleProperty: 'note.title', iconProperty: '' }],
    ['no title', { titleProperty: '', iconProperty: '' }],
  ])('hides the position row with no icon property and %s', (_label, over) => {
    expect(findItem(options(over), 'iconPosition').shouldHide()).toBe(true);
  });

  // `Title` is the one position a titleless card cannot honour. A property the
  // view does not display renders no title either, so it has to drop the option
  // for the same reason an unset one does — the case that shipped broken.
  it.each([
    ['the title property is displayed', 'note.title', ['note.title'], true],
    ['the title property is not displayed', 'note.title', [], false],
    ['the title property is unset', '', [], false],
  ])('offers Title when %s', (_label, titleProperty, order, offered) => {
    const opts = getBasesViewOptions(
      'grid',
      createMockConfig(
        { titleProperty, iconProperty: 'note.icon' },
        order
      ) as any
    );
    expect('title' in findItem(opts, 'iconPosition').options).toBe(offered);
  });

  // A titleless view draws a stored `Title` at `Top`, and the dropdown, which has no `Title` there, would open blank. Building the menu resets the stored value so both show Top.
  it('resets a stored Title position when the view shows no title', () => {
    const config = createBasesConfigStub(
      { titleProperty: '', iconProperty: 'note.icon', iconPosition: 'title' },
      { order: ['note.icon'], live: true }
    );
    getBasesViewOptions('grid', config as any);
    expect(config.set).toHaveBeenCalledWith('iconPosition', null);
    expect(config.get('iconPosition')).toBeUndefined();
  });

  it.each([
    [
      'the view shows a title',
      { titleProperty: 'note.title', iconPosition: 'title' },
      {},
    ],
    [
      'the position is not Title',
      { titleProperty: '', iconPosition: 'left' },
      {},
    ],
    [
      'the view lives in a code block',
      { titleProperty: '', iconPosition: 'title' },
      { file: false as const },
    ],
  ])('keeps the stored position when %s', (_label, values, extra) => {
    const config = createBasesConfigStub(
      { iconProperty: 'note.icon', ...values },
      { order: ['note.title', 'note.icon'], live: true, ...extra }
    );
    getBasesViewOptions('grid', config as any);
    expect(config.set).not.toHaveBeenCalled();
  });
});

describe('getBasesViewOptions — property order and role-claim gates', () => {
  // A text-role property that is SET but absent from the view's displayed
  // order, or already claimed by a higher-precedence text role, must gate the
  // same way an empty property does — readBasesSettings blanks it in both
  // cases. The image and icon properties are never blanked, so their rows
  // follow presence alone.

  it('shows the icon colour rows and position row when the icon property is set but not displayed', () => {
    const config = createMockConfig(
      {
        titleProperty: 'note.title',
        iconProperty: 'note.icon',
        iconColor: 'custom',
      },
      ['note.title'] // note.icon absent from the displayed order
    ) as any;
    const options = getBasesViewOptions('grid', config);
    expect(findItem(options, 'iconColor').shouldHide()).toBe(false);
    expect(findItem(options, 'iconColorCustom').shouldHide()).toBe(false);
    expect(findItem(options, 'iconPosition').shouldHide()).toBe(false);
  });

  it('shows Tint when the image property is set but not displayed and file images are off', () => {
    const config = createMockConfig(
      {
        imageProperty: 'note.cover',
        showFileImages: 'never',
        imageFormat: 'poster',
      },
      [] // note.cover absent from the displayed order
    ) as any;
    const item = findItem(getBasesViewOptions('grid', config), 'tint');
    expect(item.shouldHide()).toBe(false);
  });

  it('shows Tint when the image property is displayed even with file images off', () => {
    const config = createMockConfig(
      {
        imageProperty: 'note.cover',
        showFileImages: 'never',
        imageFormat: 'poster',
      },
      ['note.cover']
    ) as any;
    const item = findItem(getBasesViewOptions('grid', config), 'tint');
    expect(item.shouldHide()).toBe(false);
  });

  it('hides the text preview rows when the property is set but not displayed and note content is off', () => {
    const config = createMockConfig(
      {
        textPreviewProperty: 'note.summary',
        showNoteContent: false,
        textPreviewColor: 'custom',
      },
      [] // note.summary absent from the displayed order
    ) as any;
    const options = getBasesViewOptions('grid', config);
    expect(findItem(options, 'textPreviewLines').shouldHide()).toBe(true);
    expect(findItem(options, 'textPreviewColor').shouldHide()).toBe(true);
  });

  it('shows the text preview rows when the note content fallback is on, even with no property', () => {
    const config = createMockConfig(
      { textPreviewProperty: '', showNoteContent: true },
      []
    ) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'textPreviewLines'
    );
    expect(item.shouldHide()).toBe(false);
  });

  it('hides the text preview rows when the property duplicates the title', () => {
    const config = createMockConfig(
      {
        titleProperty: 'note.a',
        textPreviewProperty: 'note.a',
        showNoteContent: false,
      },
      ['note.a']
    ) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'textPreviewLines'
    );
    expect(item.shouldHide()).toBe(true);
  });

  it('hides the text preview rows when the property duplicates the subtitle', () => {
    const config = createMockConfig(
      {
        titleProperty: 'note.title',
        subtitleProperty: 'note.a',
        textPreviewProperty: 'note.a',
        showNoteContent: false,
      },
      ['note.title', 'note.a']
    ) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'textPreviewLines'
    );
    expect(item.shouldHide()).toBe(true);
  });

  it('shows the text preview rows when the property is claimed by the title but note content is on', () => {
    const config = createMockConfig(
      {
        titleProperty: 'note.a',
        textPreviewProperty: 'note.a',
        showNoteContent: true,
      },
      ['note.a']
    ) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'textPreviewLines'
    );
    expect(item.shouldHide()).toBe(false);
  });

  // The picker's own filter compares through isSameProperty, so it withholds a property another role holds even across the bare/qualified split — a hand-edited .base can leave the title storing the bare form while the subtitle picker still lists the qualified spelling of it.
  it('withholds a qualified property from the subtitle picker when the title holds its bare form', () => {
    const config = createMockConfig({ titleProperty: 'author' }, [
      'author',
      'note.author',
    ]) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'subtitleProperty'
    );
    expect(item.filter('note.author')).toBe(false);
  });
});

describe('getBasesViewOptions — getDisplayablePropertyCount staleness', () => {
  // Obsidian rebuilds the schema once per menu open but re-runs every
  // shouldHide() after each control change without rebuilding it — a memoised
  // count would keep answering for the config as it stood when the menu opened.
  it('is not memoised: a title change between two shouldHide() calls changes the pairing row', () => {
    const values: Record<string, unknown> = {};
    const config = createBasesConfigStub(values, {
      order: ['note.a', 'note.b'],
    }) as any;

    const item = findItem(
      getBasesViewOptions('grid', config),
      'showPropertiesSideBySide'
    );

    // Neither property claimed by a text role yet — both count as property rows.
    expect(item.shouldHide()).toBe(false);

    values.titleProperty = 'note.a';
    expect(item.shouldHide()).toBe(true);
  });

  // The URL property is no text role, and its property renders as a row besides driving the button, so it pairs like any other row.
  it('counts the URL property as a row', () => {
    const config = createMockConfig({ urlProperty: 'note.b' }, [
      'note.a',
      'note.b',
    ]) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'showPropertiesSideBySide'
    );
    expect(item.shouldHide()).toBe(false);
  });
});

// A card narrower than the compact breakpoint stacks every pair, and no pane width widens a card to cardSize + (cardSize + gap) / minColumns, so at or below the breakpoint neither row can change anything.
describe('getBasesViewOptions — side-by-side rows when no card can leave compact mode', () => {
  afterEach(() => {
    Platform.isPhone = false;
  });

  /** Both side-by-side rows' shouldHide(), for a view showing two property rows unless `order` says otherwise. */
  const sideBySideRowsHidden = (
    values: Record<string, unknown>,
    kind: ViewKind = 'grid',
    order = ['note.a', 'note.b']
  ): boolean[] => {
    const options = getBasesViewOptions(
      kind,
      createMockConfig(values, order) as any
    );
    return ['showPropertiesSideBySide', 'invertPropertyPairing'].map((key) =>
      findItem(options, key).shouldHide()
    );
  };

  it.each([
    ['one', 190, true],
    ['one', 200, false],
    ['two', 250, true],
    ['two', 260, false],
  ] as const)(
    'with minimum columns %s at the default gap, card size %d hides them: %s',
    (minimumColumns, cardSize, hidden) => {
      expect(sideBySideRowsHidden({ minimumColumns, cardSize })).toEqual([
        hidden,
        hidden,
      ]);
    }
  );

  // A bound of exactly 390 is reachable only through pixel snapping; one step of gap above it leaves a pane width with a 390px card.
  it.each([
    ['one', 190, 10, true],
    ['one', 190, 12, false],
    ['two', 250, 30, true],
    ['two', 250, 32, false],
  ] as const)(
    'with minimum columns %s, card size %d and gap %d at the 390 boundary hides them: %s',
    (minimumColumns, cardSize, cardGap, hidden) => {
      expect(
        sideBySideRowsHidden({ minimumColumns, cardSize, cardGap })
      ).toEqual([hidden, hidden]);
    }
  );

  it.each([
    ['grid', 190, 200],
    ['masonry', 250, 260],
  ] as const)(
    "reads %s's own minimum columns default while nothing is stored",
    (kind, hiddenAt, shownAt) => {
      expect(sideBySideRowsHidden({ cardSize: hiddenAt }, kind)).toEqual([
        true,
        true,
      ]);
      expect(sideBySideRowsHidden({ cardSize: shownAt }, kind)).toEqual([
        false,
        false,
      ]);
    }
  );

  // Grid's own default of one column would put a 250 card's widest at 508 and show the rows.
  it('reads the minimum columns a switch from Masonry carries over', () => {
    const config = createMockConfig({ cardSize: 250 }, ['note.a', 'note.b']);
    recordConfigKind(config, 'masonry');
    const item = findItem(
      getBasesViewOptions('grid', config as any),
      'showPropertiesSideBySide'
    );
    expect(item.shouldHide()).toBe(true);
  });

  it('uses the fixed phone gap on phone, not the stored card gap', () => {
    const values = { minimumColumns: 'one', cardSize: 190, cardGap: 64 };
    expect(sideBySideRowsHidden(values)).toEqual([false, false]);
    Platform.isPhone = true;
    expect(sideBySideRowsHidden(values)).toEqual([true, true]);
  });

  it.each([
    ['one', 20, 180, 190],
    ['two', 40, 240, 250],
  ] as const)(
    'with minimum columns %s, a %dpx gap lowers the threshold to card size %d',
    (minimumColumns, cardGap, hiddenAt, shownAt) => {
      expect(
        sideBySideRowsHidden({ minimumColumns, cardGap, cardSize: hiddenAt })
      ).toEqual([true, true]);
      expect(
        sideBySideRowsHidden({ minimumColumns, cardGap, cardSize: shownAt })
      ).toEqual([false, false]);
    }
  );

  it('still hides them for a single property row at a card size that fits pairs', () => {
    expect(sideBySideRowsHidden({ cardSize: 800 }, 'grid', ['note.a'])).toEqual(
      [true, true]
    );
  });
});

// The row places the right-hand field of a pair, so it shows only where a pair can form
describe('getBasesViewOptions — right-side property position row', () => {
  const positionRowHidden = (
    values: Record<string, unknown>,
    order = ['note.a', 'note.b']
  ): boolean =>
    findItem(
      getBasesViewOptions('grid', createMockConfig(values, order) as any),
      'rightSidePropertyPosition'
    ).shouldHide();

  it('shows with side by side on', () => {
    expect(positionRowHidden({ showPropertiesSideBySide: true })).toBe(false);
  });

  it('hides for at most one displayable property', () => {
    expect(
      positionRowHidden({ showPropertiesSideBySide: true }, ['note.a'])
    ).toBe(true);
  });

  it('hides when every card stays stacked', () => {
    expect(
      positionRowHidden({
        showPropertiesSideBySide: true,
        minimumColumns: 'one',
        cardSize: 190,
      })
    ).toBe(true);
  });

  it('hides with side by side off and no property listed to pair', () => {
    expect(positionRowHidden({ showPropertiesSideBySide: false })).toBe(true);
  });

  it('shows with side by side off and a property listed to pair', () => {
    expect(
      positionRowHidden({
        showPropertiesSideBySide: false,
        invertPropertyPairing: 'a',
      })
    ).toBe(false);
  });

  // Parsed as the renderer parses it: separators alone name no property
  it('hides with side by side off and a list of only separators', () => {
    expect(
      positionRowHidden({
        showPropertiesSideBySide: false,
        invertPropertyPairing: ' , ',
      })
    ).toBe(true);
  });
});

describe('getBasesViewOptions — slider bounds match VIEW_DEFAULTS_RANGES', () => {
  it.each(Object.keys(VIEW_DEFAULTS_RANGES))(
    '%s slider bounds equal its range entry',
    (key) => {
      const item = findItem(getBasesViewOptions('grid'), key);
      const [min, max] = VIEW_DEFAULTS_RANGES[key];
      expect(item.min).toBe(min);
      expect(item.max).toBe(max);
    }
  );
});

describe('getBasesViewOptions — typed boolean gate reads', () => {
  it('treats a hand-edited string "false" as the boolean default, not as truthy', () => {
    const config = createMockConfig(
      { showNoteContent: 'false', textPreviewProperty: '' },
      []
    ) as any;
    // showNoteContent's string "false" fails the type check and falls back to
    // the true default, so the text preview rows stay visible via the fallback.
    const item = findItem(
      getBasesViewOptions('grid', config),
      'textPreviewLines'
    );
    expect(item.shouldHide()).toBe(false);
  });
});

describe('getBasesViewOptions — subtitle placement row', () => {
  const options = (over: Record<string, unknown> = {}) =>
    getBasesViewOptions(
      'grid',
      createMockConfig({ ...over }, SECTION_ORDER) as any
    );

  it('shows the placement row with both a title and a subtitle property', () => {
    const opts = options({
      titleProperty: 'note.title',
      subtitleProperty: 'note.author',
    });
    expect(findItem(opts, 'subtitlePosition').shouldHide()).toBe(false);
  });

  // A subtitle never renders without a title, and a subtitle property can stay
  // stored while the title one is cleared — so both clear the row.
  it.each([
    [
      'no title property',
      { titleProperty: '', subtitleProperty: 'note.author' },
    ],
    ['no subtitle property', { titleProperty: 'note.title' }],
  ])('hides the placement row with %s', (_label, over) => {
    expect(findItem(options(over), 'subtitlePosition').shouldHide()).toBe(true);
  });

  it.each(['above', 'below'])(
    'shows the subtitle lines slider while the position is %s',
    (subtitlePosition) => {
      const opts = options({
        titleProperty: 'note.title',
        subtitleProperty: 'note.author',
        subtitlePosition,
      });
      expect(findItem(opts, 'subtitleLines').shouldHide()).toBe(false);
    }
  );

  it('hides the subtitle lines slider when there is no subtitle', () => {
    const opts = options({
      titleProperty: 'note.title',
      subtitleProperty: '',
      subtitlePosition: 'above',
    });
    expect(findItem(opts, 'subtitleLines').shouldHide()).toBe(true);
  });
});

describe('getBasesViewOptions — colour property row gates', () => {
  // Every row that offers Property, paired with its dropdown and the property
  // setting its whole section is gated on.
  const cases: Array<[string, string, string, Record<string, unknown>?]> = [
    ['titleColorProperty', 'titleColor', 'titleProperty'],
    ['subtitleColorProperty', 'subtitleColor', 'subtitleProperty'],
    ['textPreviewColorProperty', 'textPreviewColor', ''],
    ['propertyNameColorProperty', 'propertyNameColor', ''],
    ['propertyValueColorProperty', 'propertyValueColor', ''],
    ['cardBackgroundColorProperty', 'cardBackgroundColor', ''],
    ['cardBorderColorProperty', 'cardBorderColor', ''],
    [
      'cardShadowColorProperty',
      'cardShadowColor',
      '',
      { cardShadowDepth: 'subtle' },
    ],
  ];

  for (const [propertyKey, dropdownKey, extraKey, extraConfig] of cases) {
    it(`hides ${propertyKey} unless ${dropdownKey} reads property`, () => {
      const base: Record<string, unknown> = { ...extraConfig };
      if (extraKey) setSectionProperty(base, extraKey);
      const hidden = findItem(
        getBasesViewOptions(
          'grid',
          createMockConfig(base, SECTION_ORDER) as any
        ),
        propertyKey
      );
      expect(hidden.shouldHide()).toBe(true);

      const shown = findItem(
        getBasesViewOptions(
          'grid',
          createMockConfig(
            { ...base, [dropdownKey]: 'property' },
            SECTION_ORDER
          ) as any
        ),
        propertyKey
      );
      expect(shown.shouldHide()).toBe(false);
    });
  }

  it('keeps the title colour property row hidden when titles are off', () => {
    const config = createMockConfig(
      {
        titleProperty: '',
        titleColor: 'property',
      },
      []
    ) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'titleColorProperty'
    );
    expect(item.shouldHide()).toBe(true);
  });

  it('keeps the subtitle colour property row hidden when the subtitle is off', () => {
    const config = createMockConfig(
      {
        titleProperty: 'note.title',
        subtitleProperty: '',
        subtitleColor: 'property',
      },
      []
    ) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'subtitleColorProperty'
    );
    expect(item.shouldHide()).toBe(true);
  });

  it('keeps the text preview colour property row hidden with its section', () => {
    const config = createMockConfig(
      {
        textPreviewProperty: '',
        showNoteContent: false,
        textPreviewColor: 'property',
      },
      []
    ) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'textPreviewColorProperty'
    );
    expect(item.shouldHide()).toBe(true);
  });

  it('keeps the property name colour property row hidden when names are hidden', () => {
    const config = createMockConfig(
      { propertyNamePosition: 'hide', propertyNameColor: 'property' },
      []
    ) as any;
    const item = findItem(
      getBasesViewOptions('grid', config),
      'propertyNameColorProperty'
    );
    expect(item.shouldHide()).toBe(true);
  });

  // The view background paints one element for the whole view, so there is no
  // per-card value for a property to supply.
  it('offers no Property option on the view background dropdown', () => {
    expect(VIEW_BACKGROUND_PRESETS).not.toContain('property');
    const item = findItem(getBasesViewOptions('grid'), 'viewBackgroundColor');
    expect(Object.keys(item.options)).not.toContain('property');
    expect(
      findItem(getBasesViewOptions('grid'), 'viewBackgroundColorProperty')
    ).toBe(undefined);
  });
});

describe('getBasesViewOptions — Embedded height row', () => {
  afterEach(() => {
    Platform.isPhone = false;
  });

  it('is never hidden off phone', () => {
    const item = findItem(getBasesViewOptions('grid'), 'embeddedHeight');
    expect(item).toBeDefined();
    expect(item.shouldHide).toBeUndefined();
  });

  it('is never hidden on phone either', () => {
    Platform.isPhone = true;
    const item = findItem(getBasesViewOptions('grid'), 'embeddedHeight');
    expect(item).toBeDefined();
    expect(item.shouldHide).toBeUndefined();
  });

  // A cleared field means no cap, so the placeholder has to say so
  it('renders as a text field showing the 800 default and a placeholder naming the cleared state', () => {
    const item = findItem(getBasesViewOptions('grid'), 'embeddedHeight');
    expect(item.type).toBe('text');
    expect(item.default).toBe('800');
    expect(item.placeholder).toBe('No limit');
    // No max: a tall pane can legitimately exceed any ceiling worth picking
    expect(item.max).toBeUndefined();
  });

  it("shows a template's no cap as an empty field", () => {
    const persistenceManager = {
      getSettingsTemplate: vi.fn(() => ({ embeddedHeight: 0 })),
    };
    const item = findItem(
      getBasesViewOptions('grid', undefined, persistenceManager),
      'embeddedHeight'
    );
    expect(item.default).toBe('');
  });
});

describe('extractBasesTemplate — colour keys', () => {
  it('omits colours left at their defaults', () => {
    const config = createMockConfig(
      { titleColor: 'normal', viewBackgroundColor: 'default' },
      []
    );
    const result = extractBasesTemplate(config, 'grid');
    expect(result.titleColor).toBeUndefined();
    expect(result.viewBackgroundColor).toBeUndefined();
  });

  it('includes non-default colours and their custom values', () => {
    const config = createMockConfig(
      { titleColor: 'custom', titleColorCustom: '#ff0000' },
      []
    );
    const result = extractBasesTemplate(config, 'grid');
    expect(result.titleColor).toBe('custom');
    expect(result.titleColorCustom).toBe('#ff0000');
  });
});

describe('extractBasesTemplate — embedded height', () => {
  it('includes a non-default embedded height', () => {
    const config = createMockConfig({ embeddedHeight: 600 }, []);
    const result = extractBasesTemplate(config, 'grid');
    expect(result.embeddedHeight).toBe(600);
  });

  // Templates store the parsed number, never the string the text control writes
  it('parses an embedded height typed into the text field', () => {
    const config = createMockConfig({ embeddedHeight: '5000' }, []);
    const result = extractBasesTemplate(config, 'grid');
    expect(result.embeddedHeight).toBe(5000);
  });

  // No cap differs from the 800 default, so a new view seeded from the template stays uncapped
  it.each(['', '0', '-5', 'abc'])(
    'stores an embedded height of %j as the no-cap 0',
    (raw) => {
      const config = createMockConfig({ embeddedHeight: raw }, []);
      const result = extractBasesTemplate(config, 'grid');
      expect(result.embeddedHeight).toBe(0);
    }
  );

  it.each(['800', '800px'])(
    'omits an embedded height of %j, the default',
    (raw) => {
      const config = createMockConfig({ embeddedHeight: raw }, []);
      const result = extractBasesTemplate(config, 'grid');
      expect(result.embeddedHeight).toBeUndefined();
    }
  );
});

// ---------------------------------------------------------------------------
// Title property default — what the picker shows before the seed reaches config
// ---------------------------------------------------------------------------

/**
 * repairConfig() seeds `titleProperty` into the view's config, but it may not
 * have run against this config yet. Without a matching schema default the
 * picker reads empty while the card already shows a title, which is what the
 * user sees as "Title property stays blank until I reopen the view".
 *
 * These pass no persistence manager, so the template lookup is skipped — which
 * is the point: seeding a title must not depend on a template being reachable.
 */
describe('getBasesViewOptions title default', () => {
  // createMockConfig and createCodeBlockConfig now share one return shape
  // (createBasesConfigStub's), so a single reference covers both call sites.
  const titleDefault = (config?: ReturnType<typeof createMockConfig>) => {
    const flat: { key?: string; default?: unknown }[] = [];
    const walk = (rows: unknown[]) =>
      rows.forEach((r) => {
        const row = r as { items?: unknown[] };
        if (row?.items) walk(row.items);
        else flat.push(r as { key?: string; default?: unknown });
      });
    walk(getBasesViewOptions('grid', config as never));
    return flat.find((r) => r.key === 'titleProperty')?.default;
  };

  it('offers file.name to a view with neither marker', () => {
    expect(titleDefault(createMockConfig({}, ['file.name']))).toBe('file.name');
  });

  it('offers file.name when there is no config at all', () => {
    expect(titleDefault(undefined)).toBe('file.name');
  });

  it('offers nothing to an initialized view, whose own value applies', () => {
    expect(
      titleDefault(createMockConfig({ newView: false }, ['file.name']))
    ).toBe('');
  });

  // Re-seeding a view written before `newView` existed would overwrite a title the
  // user had cleared.
  it('offers nothing to a view carrying the retired id', () => {
    expect(
      titleDefault(createMockConfig({ id: 'oebzbo Masonry' }, ['file.name']))
    ).toBe('');
  });

  // A code block has no file to persist the marker into, so it would read as new
  // on every render and be re-seeded forever. It keeps whatever its own YAML says.
  it('offers nothing to a fileless code-block view', () => {
    expect(titleDefault(createCodeBlockConfig({}, ['file.name']))).toBe('');
  });
});

// ---------------------------------------------------------------------------
// View background row — the embed note the render path leaves for the schema
// ---------------------------------------------------------------------------

/**
 * `getBasesViewOptions` is handed a view type and a config and nothing else — no
 * element, leaf or container — so it cannot see for itself whether the view being
 * configured sits inside an embed. The render can, and records the answer against
 * the config object. Positive evidence only: a view that has never rendered leaves
 * no note, and keeps the row.
 */
describe('getBasesViewOptions — view background embed gate', () => {
  /** `custom` so the custom row is open on its own gate — only the embed note can close it. */
  const bgConfig = () =>
    createMockConfig({ viewBackgroundColor: 'custom' }, []) as never;

  const rows = (config: never) => {
    const options = getBasesViewOptions('grid', config);
    return {
      preset: findItem(options, 'viewBackgroundColor'),
      custom: findItem(options, 'viewBackgroundColorCustom'),
    };
  };

  it('offers the row for a config no render has reported on', () => {
    expect(isConfigEmbedded(bgConfig())).toBe(false);
    expect(rows(bgConfig()).preset.shouldHide()).toBe(false);
  });

  // The background paints `.bases-view`, which inside an embed the rule never
  // reaches — the class is written and nothing changes color.
  it('hides the preset and the custom field once a render reports an embed', () => {
    const config = bgConfig();
    recordConfigEmbedded(config, true);
    const { preset, custom } = rows(config);
    expect(preset.shouldHide()).toBe(true);
    expect(custom.shouldHide()).toBe(true);
  });

  it('keeps the row for a view a render reported standalone', () => {
    const config = bgConfig();
    recordConfigEmbedded(config, false);
    expect(rows(config).preset.shouldHide()).toBe(false);
  });

  // The note is keyed per config, and an embed parses its own query rather than
  // sharing the standalone one — so the same base open in a note and in a tab
  // holds two configs, and only the embedded one loses the row.
  it('answers per config, leaving the standalone view of the same base alone', () => {
    const embedded = bgConfig();
    const standalone = bgConfig();
    recordConfigEmbedded(embedded, true);

    expect(rows(embedded).preset.shouldHide()).toBe(true);
    expect(rows(standalone).preset.shouldHide()).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// isTemplate row — hidden for a code block, which has no `.base` file for handleTemplateToggle's config.set writes to land in
// ---------------------------------------------------------------------------

describe('getBasesViewOptions — isTemplate row', () => {
  it('offers the row for a standalone view backed by a .base file', () => {
    const config = createMockConfig({}, []) as never;
    const item = findItem(getBasesViewOptions('grid', config), 'isTemplate');
    expect(item.shouldHide()).toBe(false);
  });

  it('hides the row for a code block, which has no .base file', () => {
    const config = createCodeBlockConfig({}, []) as never;
    const item = findItem(getBasesViewOptions('grid', config), 'isTemplate');
    expect(item.shouldHide()).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Settings template merge — the defaults a NEW view is offered
// ---------------------------------------------------------------------------

/**
 * The merge runs only when a persistence manager is passed in — main.ts wires
 * this from the plugin instance's own; these tests pass a stub directly.
 *
 * Template values replace the static defaults for a new view only. An existing
 * view is stamped `newView: false`, and template-polluted defaults there would
 * override settings the user had deliberately cleared.
 */
describe('getBasesViewOptions — settings template merge', () => {
  const stubTemplate = (template: Partial<ViewDefaults> | undefined) => ({
    getSettingsTemplate: vi.fn(() => template),
  });

  /** The row default a new view of this type would be offered. */
  const defaultFor = (
    key: string,
    persistenceManager: ReturnType<typeof stubTemplate>,
    viewType: 'grid' | 'masonry' = 'grid'
  ) =>
    findItem(getBasesViewOptions(viewType, undefined, persistenceManager), key)
      ?.default;

  it('offers the template value in place of the static default', () => {
    const persistenceManager = stubTemplate({
      cardSize: 500,
      imageFormat: 'poster',
    });
    expect(defaultFor('cardSize', persistenceManager)).toBe(500);
    expect(defaultFor('imageFormat', persistenceManager)).toBe('poster');
  });

  it('looks the template up under the view type being configured', () => {
    const persistenceManager = stubTemplate({ cardSize: 500 });
    getBasesViewOptions('masonry', undefined, persistenceManager);
    expect(persistenceManager.getSettingsTemplate).toHaveBeenCalledWith(
      'masonry'
    );
  });

  // The merge lands after the per-view-type default, so a template that names a
  // column count overrides Masonry's two as well as Grid's one.
  it('overrides the view type’s own minimum column default', () => {
    const persistenceManager = stubTemplate({ minimumColumns: 2 });
    expect(defaultFor('minimumColumns', persistenceManager, 'grid')).toBe(
      'two'
    );
  });

  // The title seed is applied before the merge for exactly this reason.
  it('lets a template title beat the seeded file.name', () => {
    const persistenceManager = stubTemplate({ titleProperty: 'note.heading' });
    expect(defaultFor('titleProperty', persistenceManager)).toBe(
      'note.heading'
    );
  });

  it('falls back to the static defaults when no template is saved', () => {
    const persistenceManager = stubTemplate(undefined);
    expect(defaultFor('cardSize', persistenceManager)).toBe(
      VIEW_DEFAULTS.cardSize
    );
  });

  it('never consults the template for a view already initialized', () => {
    const persistenceManager = stubTemplate({ cardSize: 500 });
    const config = createMockConfig({ newView: false }, []) as never;

    expect(
      findItem(
        getBasesViewOptions('grid', config, persistenceManager),
        'cardSize'
      ).default
    ).toBe(VIEW_DEFAULTS.cardSize);
    expect(persistenceManager.getSettingsTemplate).not.toHaveBeenCalled();
  });

  // Re-stamping a view written before `newView` existed would hand it template
  // values over settings it already has.
  it('never consults the template for a view carrying the retired id', () => {
    const persistenceManager = stubTemplate({ cardSize: 500 });
    const config = createMockConfig({ id: 'oebzbo Masonry' }, []) as never;

    expect(
      findItem(
        getBasesViewOptions('grid', config, persistenceManager),
        'cardSize'
      ).default
    ).toBe(VIEW_DEFAULTS.cardSize);
    expect(persistenceManager.getSettingsTemplate).not.toHaveBeenCalled();
  });
});

// A bare stored name is read the way Obsidian's own getAsPropertyId reads it: the note property of that name, or the file itself for a bare `file`. Both the read path and the settings panel gate agree on it.
describe('readBasesSettings — bare property ids read as Obsidian reads them', () => {
  it('blanks a bare title whose only displayed namesake is a file property', () => {
    const config = createMockConfig({ titleProperty: 'name' }, ['file.name']);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.titleProperty).toBe('');
  });

  // The icon property is never blanked, so a bare name survives the read and normalizes to the note property, never to the displayed formula sharing it.
  it('keeps a bare icon property whose only displayed namesake is a formula, as the note property', () => {
    const config = createMockConfig({ iconProperty: 'glyph' }, [
      'formula.glyph',
    ]);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.iconProperty).toBe('glyph');
    normalizeSettingsPropertyNames(new App(), result, {}, {});
    expect(result.iconProperty).toBe('note.glyph');
  });

  it('keeps a bare `file` title when the file itself is displayed', () => {
    const config = createMockConfig({ titleProperty: 'file' }, ['file.file']);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.titleProperty).toBe('file');
  });

  it('hides the title rows exactly when the read path blanks the title', () => {
    const blanked = createMockConfig({ titleProperty: 'name' }, [
      'file.name',
    ]) as any;
    const kept = createMockConfig({ titleProperty: 'name' }, [
      'note.name',
    ]) as any;
    expect(
      findItem(getBasesViewOptions('grid', blanked), 'titleLines').shouldHide()
    ).toBe(true);
    expect(
      findItem(getBasesViewOptions('grid', kept), 'titleLines').shouldHide()
    ).toBe(false);
  });
});
