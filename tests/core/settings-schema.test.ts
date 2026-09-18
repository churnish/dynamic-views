import { vi } from 'vitest';
import { Platform } from 'obsidian';
import {
  readBasesSettings,
  extractBasesTemplate,
  getBasesViewOptions,
} from '../../src/core/settings-schema';
import { VIEW_BACKGROUND_PRESETS } from '../../src/core/preset-values';
import { VIEW_DEFAULTS } from '../../src/constants';
import type { ViewDefaults } from '../../src/types';

// Derived from the real module rather than hand-copied (same pattern as
// cleanup.test.ts): the schema's defaults, the shouldHide gates and
// extractBasesTemplate's sparse filter all read VIEW_DEFAULTS, so a key missing
// from a copied table makes a row disappear from the schema under test.
vi.mock('../../src/constants', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/constants')>();
  return {
    ...actual,
    VIEW_DEFAULTS: {
      ...actual.VIEW_DEFAULTS,
      // Two deliberate fixture deviations from the shipped defaults, so a row's
      // default is read from this table rather than matching it by coincidence.
      rightPropertyPosition: 'right',
      urlProperty: 'url',
    },
  };
});

/** Minimal mock implementing the BasesConfig interface */
function createMockConfig(values: Record<string, unknown>, order: string[]) {
  return {
    get: (key: string) => values[key],
    getOrder: () => order,
  };
}

/**
 * The order the roles `setSectionProperty` sets need to be in. `titleHidden()`
 * tests order membership as well as emptiness, so a fixture naming a title
 * property the order omits is a view that renders no title — which hides the very
 * rows these cases mean to open.
 */
const SECTION_ORDER = ['note.title', 'note.author'];

/**
 * Open the section a colour row lives in by setting the property its gate reads.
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

/**
 * The same table the code under test reads, so the two cannot drift — a local
 * copy missing a key made extractBasesTemplate treat that key's default as
 * undefined and emit it as a non-default value.
 */
const MOCK_VIEW_DEFAULTS: ViewDefaults = VIEW_DEFAULTS;

const MOCK_PLUGIN_SETTINGS: any = {
  randomizeAction: 'shuffle',
  openOnTitle: false,
  smartTimestamp: true,
  createdTimeProperty: 'created time',
  modifiedTimeProperty: 'modified time',
  preventSidebarSwipe: true,
  revealInNotebookNavigator: 'disable',
  showYoutubeThumbnails: true,
  showCardLinkCovers: true,
};

describe('readBasesSettings — title and subtitle properties', () => {
  it('reads titleProperty and subtitleProperty from config', () => {
    const config = createMockConfig(
      { titleProperty: 'note.director', subtitleProperty: 'note.year' },
      ['note.director', 'note.year', 'note.genre']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.titleProperty).toBe('note.director');
    expect(result.subtitleProperty).toBe('note.year');
  });

  it('falls back to the empty default when neither key is stored', () => {
    const config = createMockConfig({}, ['note.director', 'note.year']);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.titleProperty).toBe('');
    expect(result.subtitleProperty).toBe('');
  });

  it('blanks both when the named properties are absent from getOrder()', () => {
    const config = createMockConfig(
      { titleProperty: 'note.director', subtitleProperty: 'note.year' },
      ['note.genre']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.titleProperty).toBe('');
    expect(result.subtitleProperty).toBe('');
  });

  it('blanks a stored subtitle whenever no title resolves', () => {
    const config = createMockConfig({ subtitleProperty: 'note.year' }, [
      'note.year',
    ]);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.subtitleProperty).toBe('');
  });

  // The subtitle gate runs AFTER the order-set blanking, not at read time: a
  // title hidden from the view must take its subtitle with it.
  it('blanks the subtitle when the title is stored but hidden from the view', () => {
    const config = createMockConfig(
      { titleProperty: 'note.director', subtitleProperty: 'note.year' },
      ['note.year']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.titleProperty).toBe('');
    expect(result.subtitleProperty).toBe('');
  });

  // The pickers cannot catch every collision — an inert subtitle reserves
  // nothing, and a hand-edited .base passes through no filter at all — so the
  // resolver de-duplicates in schema declaration order.
  it('blanks a subtitle that duplicates the title', () => {
    const config = createMockConfig(
      { titleProperty: 'note.a', subtitleProperty: 'note.a' },
      ['note.a']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.titleProperty).toBe('note.a');
    expect(result.subtitleProperty).toBe('');
  });

  it('blanks a text preview property that duplicates the title', () => {
    const config = createMockConfig(
      { titleProperty: 'note.a', textPreviewProperty: 'note.a' },
      ['note.a']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.titleProperty).toBe('note.a');
    expect(result.textPreviewProperty).toBe('');
  });

  it('blanks a URL property that duplicates the title', () => {
    const config = createMockConfig(
      { titleProperty: 'note.a', urlProperty: 'note.a' },
      ['note.a']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.titleProperty).toBe('note.a');
    expect(result.urlProperty).toBe('');
  });

  it('blanks a URL property that duplicates the text preview', () => {
    const config = createMockConfig(
      { textPreviewProperty: 'note.a', urlProperty: 'note.a' },
      ['note.a']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.textPreviewProperty).toBe('note.a');
    expect(result.urlProperty).toBe('');
  });

  // The exact route the picker filters cannot block: subtitle set, title
  // cleared, the same property taken as the title, then the title restored.
  it('leaves the title holding a property the subtitle also stored', () => {
    const config = createMockConfig(
      { titleProperty: 'note.b', subtitleProperty: 'note.b' },
      ['note.a', 'note.b']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.titleProperty).toBe('note.b');
    expect(result.subtitleProperty).toBe('');
  });

  it('takes the title from a template for a new view', () => {
    const config = createMockConfig({}, ['file.name']);
    const result = readBasesSettings(
      config,
      MOCK_PLUGIN_SETTINGS,
      'grid',
      undefined,
      { titleProperty: 'file.name' }
    );
    expect(result.titleProperty).toBe('file.name');
  });
});

describe('readBasesSettings — hidden property visibility', () => {
  it('should clear urlProperty and textPreviewProperty when not in getOrder()', () => {
    const config = createMockConfig(
      { urlProperty: 'note.url', textPreviewProperty: 'note.summary' },
      ['note.title', 'note.author']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.urlProperty).toBe('');
    expect(result.textPreviewProperty).toBe('');
  });

  it('should keep urlProperty and textPreviewProperty when in getOrder()', () => {
    const config = createMockConfig(
      { urlProperty: 'note.url', textPreviewProperty: 'note.summary' },
      ['note.title', 'note.url', 'note.summary']
    );
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.urlProperty).toBe('note.url');
    expect(result.textPreviewProperty).toBe('note.summary');
  });
});

describe('readBasesSettings — posterDisplayMode', () => {
  it('should read posterDisplayMode from config', () => {
    const config = createMockConfig({ posterDisplayMode: 'overlay' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.posterDisplayMode).toBe('overlay');
  });

  it('should fall back to default for invalid posterDisplayMode', () => {
    const config = createMockConfig({ posterDisplayMode: 'invalid' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.posterDisplayMode).toBe('fade');
  });

  it('should fall back to default for stale posterDisplayMode "gradient"', () => {
    const config = createMockConfig({ posterDisplayMode: 'gradient' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.posterDisplayMode).toBe('fade');
  });
});

describe('readBasesSettings — tint', () => {
  it('should read tint from config', () => {
    const config = createMockConfig({ tint: 'dark' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.tint).toBe('dark');
  });

  it('should fall back to default for invalid tint', () => {
    const config = createMockConfig({ tint: 'invalid' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.tint).toBe('adapt');
  });

  // 'match' is the vocabulary the retired Style Settings tint selects used for
  // what is now Adapt, so it is what a hand-edited .base is most likely to hold.
  it('should fall back to default for stale tint "match"', () => {
    const config = createMockConfig({ tint: 'match' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.tint).toBe('adapt');
  });
});

describe('readBasesSettings — posterInteractToReveal', () => {
  it('should read posterInteractToReveal from config', () => {
    const config = createMockConfig({ posterInteractToReveal: true }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.posterInteractToReveal).toBe(true);
  });

  it('should default posterInteractToReveal to false', () => {
    const config = createMockConfig({}, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.posterInteractToReveal).toBe(false);
  });
});

describe('readBasesSettings — subtitleLines', () => {
  it('should read subtitleLines from config', () => {
    const config = createMockConfig({ subtitleLines: 1 }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.subtitleLines).toBe(1);
  });

  it('should default subtitleLines to 2', () => {
    const config = createMockConfig({}, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.subtitleLines).toBe(2);
  });

  it('should ignore non-numeric subtitleLines', () => {
    const config = createMockConfig({ subtitleLines: '3' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.subtitleLines).toBe(2);
  });

  it('should use templateOverrides for subtitleLines', () => {
    const config = createMockConfig({}, []);
    const result = readBasesSettings(
      config,
      MOCK_PLUGIN_SETTINGS,
      'grid',
      undefined,
      { subtitleLines: 4 }
    );
    expect(result.subtitleLines).toBe(4);
  });
});

describe('readBasesSettings — subtitlePosition', () => {
  it('reads the subtitle placement from config', () => {
    const config = createMockConfig({ subtitlePosition: 'inline' }, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS).subtitlePosition
    ).toBe('inline');
  });

  it('falls back to below when the subtitle placement is unset', () => {
    const config = createMockConfig({}, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS).subtitlePosition
    ).toBe('below');
  });

  // VALID_VIEW_VALUES is what catches this; without the registration an
  // out-of-list value would pass through untouched and become a class name.
  it('rejects an out-of-list subtitle placement', () => {
    const config = createMockConfig({ subtitlePosition: 'beside' }, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS).subtitlePosition
    ).toBe('below');
  });
});

describe('readBasesSettings — numeric range clamping', () => {
  it('clamps a subtitleLines above the slider maximum', () => {
    const config = createMockConfig({ subtitleLines: 40 }, []);
    expect(readBasesSettings(config, MOCK_PLUGIN_SETTINGS).subtitleLines).toBe(
      5
    );
  });

  it('clamps a subtitleLines below the slider minimum', () => {
    const config = createMockConfig({ subtitleLines: 0 }, []);
    expect(readBasesSettings(config, MOCK_PLUGIN_SETTINGS).subtitleLines).toBe(
      1
    );
  });

  it('leaves an in-range subtitleLines untouched', () => {
    const config = createMockConfig({ subtitleLines: 3 }, []);
    expect(readBasesSettings(config, MOCK_PLUGIN_SETTINGS).subtitleLines).toBe(
      3
    );
  });

  it('rounds fractional line counts', () => {
    const config = createMockConfig({ subtitleLines: 2.5 }, []);
    expect(readBasesSettings(config, MOCK_PLUGIN_SETTINGS).subtitleLines).toBe(
      3
    );
  });

  it('clamps cardSize and thumbnailSize to their slider bounds', () => {
    const config = createMockConfig({ cardSize: 5000, thumbnailSize: 2 }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.cardSize).toBe(800);
    expect(result.thumbnailSize).toBe(64);
  });

  it('clamps imageRatio without rounding it', () => {
    expect(
      readBasesSettings(
        createMockConfig({ imageRatio: 1.35 }, []),
        MOCK_PLUGIN_SETTINGS
      ).imageRatio
    ).toBe(1.35);
    expect(
      readBasesSettings(
        createMockConfig({ imageRatio: 9 }, []),
        MOCK_PLUGIN_SETTINGS
      ).imageRatio
    ).toBe(2.5);
  });

  it('clamps card gap to the slider bounds', () => {
    const config = createMockConfig({ cardGap: 500 }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.cardGap).toBe(64);
  });

  // The lower bound used to be covered via the retired phone key; keep it
  // asserted now that cardGap is the only gap setting.
  it('clamps card gap up to the slider minimum', () => {
    const config = createMockConfig({ cardGap: -10 }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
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
    'urlProperty',
  ];

  /** The four text-role pickers' filter functions, keyed by setting. */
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

  it('withholds the title property from the other three pickers', () => {
    const f = filters({ titleProperty: 'note.a' });
    expect(f.subtitleProperty('note.a')).toBe(false);
    expect(f.textPreviewProperty('note.a')).toBe(false);
    expect(f.urlProperty('note.a')).toBe(false);
  });

  it('returns the property to every picker once the title is cleared', () => {
    const f = filters({ titleProperty: '' });
    for (const key of ROLE_KEYS) expect(f[key]('note.a')).toBe(true);
  });

  it('withholds a live subtitle from the other three pickers', () => {
    const f = filters({ titleProperty: 'note.a', subtitleProperty: 'note.b' });
    expect(f.titleProperty('note.b')).toBe(false);
    expect(f.textPreviewProperty('note.b')).toBe(false);
    expect(f.urlProperty('note.b')).toBe(false);
  });

  // An inert role reserves nothing: with no title the subtitle renders nothing,
  // so it must not lock its property away from the other three.
  it('lets a subtitle stored without a title reserve nothing', () => {
    const f = filters({ titleProperty: '', subtitleProperty: 'note.b' });
    expect(f.titleProperty('note.b')).toBe(true);
    expect(f.textPreviewProperty('note.b')).toBe(true);
    expect(f.urlProperty('note.b')).toBe(true);
  });

  it('withholds the text preview and URL properties from the title picker', () => {
    const f = filters({ textPreviewProperty: 'note.c', urlProperty: 'note.d' });
    expect(f.titleProperty('note.c')).toBe(false);
    expect(f.titleProperty('note.d')).toBe(false);
    expect(f.titleProperty('note.a')).toBe(true);
  });

  // Obsidian seeds each control from config and then runs the control's own
  // filter over that value — reject it and the control renders blank.
  it('never withholds from a picker the value it currently holds', () => {
    const f = filters({
      titleProperty: 'note.a',
      subtitleProperty: 'note.b',
      textPreviewProperty: 'note.c',
      urlProperty: 'note.d',
    });
    expect(f.titleProperty('note.a')).toBe(true);
    expect(f.subtitleProperty('note.b')).toBe(true);
    expect(f.textPreviewProperty('note.c')).toBe(true);
    expect(f.urlProperty('note.d')).toBe(true);
  });

  it('still withholds properties absent from the view order', () => {
    const f = filters();
    for (const key of ROLE_KEYS) expect(f[key]('note.hidden')).toBe(false);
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

describe('readBasesSettings — templateOverrides', () => {
  it('should use templateOverrides when config has no value', () => {
    const config = createMockConfig({}, []);
    const result = readBasesSettings(
      config,
      MOCK_PLUGIN_SETTINGS,
      'grid',
      undefined,
      { cardSize: 500 }
    );
    expect(result.cardSize).toBe(500);
  });

  it('should prefer config values over templateOverrides', () => {
    const config = createMockConfig({ cardSize: 600 }, []);
    const result = readBasesSettings(
      config,
      MOCK_PLUGIN_SETTINGS,
      'grid',
      undefined,
      { cardSize: 500 }
    );
    expect(result.cardSize).toBe(600);
  });

  it('should apply templateOverrides to enum fallbacks', () => {
    const config = createMockConfig({}, []);
    const result = readBasesSettings(
      config,
      MOCK_PLUGIN_SETTINGS,
      'grid',
      undefined,
      { propertyNames: 'above' }
    );
    expect(result.propertyNames).toBe('above');
  });
});

describe('extractBasesTemplate', () => {
  // VIEW_DEFAULTS from mock: cardSize=300, propertyNames="hide"
  // BASES_DEFAULTS from mock: propertyNames="inline"
  // mergedDefaults: cardSize=300, propertyNames="inline"

  it('should return only non-default values (sparse)', () => {
    const config = createMockConfig({ cardSize: 400 }, []);
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result).toEqual({ cardSize: 400 });
  });

  it('should detect BASES_DEFAULTS differences from VIEW_DEFAULTS', () => {
    // propertyNames: "hide" in config — matches VIEW_DEFAULTS but differs from
    // mergedDefaults ("inline" from BASES_DEFAULTS)
    const config = createMockConfig({ propertyNames: 'hide' }, []);
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result.propertyNames).toBe('hide');
  });

  it('should snapshot the title and subtitle properties', () => {
    const config = createMockConfig(
      { titleProperty: 'note.title', subtitleProperty: 'note.author' },
      []
    );
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result.titleProperty).toBe('note.title');
    expect(result.subtitleProperty).toBe('note.author');
  });

  it('should return empty object when all values match defaults', () => {
    const config = createMockConfig({}, []);
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result).toEqual({});
  });

  it('should include non-default posterDisplayMode', () => {
    const config = createMockConfig({ posterDisplayMode: 'overlay' }, []);
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result.posterDisplayMode).toBe('overlay');
  });

  it('should include non-default subtitleLines', () => {
    const config = createMockConfig({ subtitleLines: 1 }, []);
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result.subtitleLines).toBe(1);
  });

  it('should omit default subtitleLines', () => {
    const config = createMockConfig({ subtitleLines: 2 }, []);
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result.subtitleLines).toBeUndefined();
  });

  it('should omit default posterDisplayMode', () => {
    const config = createMockConfig({ posterDisplayMode: 'fade' }, []);
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result.posterDisplayMode).toBeUndefined();
  });

  it('should include non-default tint', () => {
    const config = createMockConfig({ tint: 'light' }, []);
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result.tint).toBe('light');
  });

  it('should omit default tint', () => {
    const config = createMockConfig({ tint: 'adapt' }, []);
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result.tint).toBeUndefined();
  });

  it('should include non-default posterInteractToReveal', () => {
    const config = createMockConfig({ posterInteractToReveal: true }, []);
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result.posterInteractToReveal).toBe(true);
  });

  it('should omit default posterInteractToReveal', () => {
    const config = createMockConfig({ posterInteractToReveal: false }, []);
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result.posterInteractToReveal).toBeUndefined();
  });

  it('should coerce minimumColumns string to number', () => {
    const config = createMockConfig({ minimumColumns: 'two' }, []);
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result.minimumColumns).toBe(2);
  });

  it('should use masonry default (2) for minimumColumns', () => {
    const config = createMockConfig({ minimumColumns: 'two' }, []);
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'masonry');
    expect(result.minimumColumns).toBeUndefined();
  });
});

describe('readBasesSettings — getValidEnum branches', () => {
  it('should return valid enum value from config', () => {
    const config = createMockConfig({ imageFormat: 'cover' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.imageFormat).toBe('cover');
  });

  it('should return default for invalid enum value without previousSettings', () => {
    const config = createMockConfig({ imageFormat: 'invalid' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.imageFormat).toBe('thumbnail');
  });

  it('should return previousValue for invalid enum value with previousSettings', () => {
    const config = createMockConfig({ imageFormat: 'invalid' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid', {
      imageFormat: 'poster',
    });
    expect(result.imageFormat).toBe('poster');
  });

  it('should return valid enum value even when previousSettings provided', () => {
    const config = createMockConfig({ imageFormat: 'backdrop' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid', {
      imageFormat: 'poster',
    });
    expect(result.imageFormat).toBe('backdrop');
  });

  it('should return previousValue for propertyNames with invalid config', () => {
    const config = createMockConfig({ propertyNames: 'bogus' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid', {
      propertyNames: 'above',
    });
    expect(result.propertyNames).toBe('above');
  });

  it('should return default for enum field without previousValue path', () => {
    // showFileImages does NOT pass previousValue — always falls back to default
    const config = createMockConfig({ showFileImages: 'nonsense' }, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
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
      imageFormat: 'backdrop',
    });
    expect(result.imageFormat).toBe('backdrop');
  });

  it('resolves an absent key to the default when no previousSettings is passed', () => {
    const config = createMockConfig({}, []);
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid');
    expect(result.imageFormat).toBe('thumbnail');
  });

  it('resolves propertyNames the same way for an absent key', () => {
    const config = createMockConfig({}, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid', {
        propertyNames: 'above',
      }).propertyNames
    ).toBe('above');
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid').propertyNames
    ).toBe('inline');
  });
});

describe('readBasesSettings — colour settings', () => {
  it('round-trips a valid colour preset', () => {
    const config = createMockConfig({ titleColor: 'purple' }, []);
    expect(readBasesSettings(config, MOCK_PLUGIN_SETTINGS).titleColor).toBe(
      'purple'
    );
  });

  it('falls back to the default for an invalid colour preset', () => {
    const config = createMockConfig({ titleColor: 'chartreuse' }, []);
    expect(readBasesSettings(config, MOCK_PLUGIN_SETTINGS).titleColor).toBe(
      'normal'
    );
  });

  it('reads every colour key back at its own default', () => {
    const result = readBasesSettings(
      createMockConfig({}, []),
      MOCK_PLUGIN_SETTINGS
    );
    expect(result.subtitleColor).toBe('faint');
    expect(result.textPreviewColor).toBe('muted');
    expect(result.propertyNameColor).toBe('faint');
    expect(result.propertyValueColor).toBe('muted');
    expect(result.cardBackgroundColor).toBe('flat');
    expect(result.cardBorderColor).toBe('faint');
    expect(result.cardShadowDepth).toBe('none');
    expect(result.cardShadowDepthHover).toBe('none');
    expect(result.cardShadowColor).toBe('default');
    expect(result.viewBackground).toBe('default');
  });

  it('passes a custom colour string through untouched', () => {
    const config = createMockConfig(
      { titleColor: 'custom', titleColorCustom: 'var(--color-accent)' },
      []
    );
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS).titleColorCustom
    ).toBe('var(--color-accent)');
  });
});

describe('readBasesSettings — embeddedHeight', () => {
  /** The text control writes strings; a hand-edited .base file can carry numbers. */
  const read = (value: unknown): number =>
    readBasesSettings(
      createMockConfig({ embeddedHeight: value }, []),
      MOCK_PLUGIN_SETTINGS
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

  it('falls back to the template default when the key is absent', () => {
    const config = createMockConfig({}, []);
    expect(
      readBasesSettings(config, MOCK_PLUGIN_SETTINGS, 'grid', undefined, {
        embeddedHeight: 500,
      }).embeddedHeight
    ).toBe(500);
  });
});

describe('getBasesViewOptions — custom colour row gates', () => {
  // Fourth element switches the row's section on where the row is itself gated:
  // the shadow colour rows hide while both depths read none, so a depth has to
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
    ['viewBackgroundCustom', 'viewBackground', ''],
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
      { propertyNames: 'hide', propertyNameColor: 'custom' },
      []
    ) as any;
    const options = getBasesViewOptions('grid', config);
    expect(findItem(options, 'propertyNameColor').shouldHide()).toBe(true);
    expect(findItem(options, 'propertyNameColorCustom').shouldHide()).toBe(
      true
    );
  });

  it('shows the property value colour dropdown unconditionally', () => {
    const config = createMockConfig({ propertyNames: 'hide' }, []) as any;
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
    const result = readBasesSettings(config, MOCK_PLUGIN_SETTINGS);
    expect(result.titleProperty).toBe('note.director');
    expect(result.iconProperty).toBe('note.icon');
  });

  it('reads the icon position from config', () => {
    const config = createMockConfig({ iconPosition: 'top' }, []);
    expect(readBasesSettings(config, MOCK_PLUGIN_SETTINGS).iconPosition).toBe(
      'top'
    );
  });

  it('falls back to top when the icon position is unset', () => {
    const config = createMockConfig({}, []);
    expect(readBasesSettings(config, MOCK_PLUGIN_SETTINGS).iconPosition).toBe(
      'top'
    );
  });

  // VALID_VIEW_VALUES is what catches this; without the registration an
  // out-of-list value would pass through untouched.
  it('rejects an out-of-list icon position', () => {
    const config = createMockConfig({ iconPosition: 'above' }, []);
    expect(readBasesSettings(config, MOCK_PLUGIN_SETTINGS).iconPosition).toBe(
      'top'
    );
  });
});

describe('getBasesViewOptions — icon rows', () => {
  const options = (over: Record<string, unknown> = {}) =>
    getBasesViewOptions('grid', createMockConfig({ ...over }, []) as any);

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

  // The colour rows follow the icon property alone, never the title.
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

  // Gated on the Icon property alone. Four of the five positions are meaningful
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

  // Inline drives the slider through the title block's height cap rather than a
  // clamp, so the row stays operable in every position.
  it.each(['above', 'inline', 'below'])(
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
      subtitlePosition: 'inline',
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
      { propertyNames: 'hide', propertyNameColor: 'property' },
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
    const item = findItem(getBasesViewOptions('grid'), 'viewBackground');
    expect(Object.keys(item.options)).not.toContain('property');
    expect(
      findItem(getBasesViewOptions('grid'), 'viewBackgroundProperty')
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

  it('renders as an empty text field showing the 600 placeholder', () => {
    const item = findItem(getBasesViewOptions('grid'), 'embeddedHeight');
    expect(item.type).toBe('text');
    expect(item.default).toBe('');
    expect(item.placeholder).toBe('600');
    // No max: a tall pane can legitimately exceed any ceiling worth picking
    expect(item.max).toBeUndefined();
  });
});

describe('extractBasesTemplate — colour keys', () => {
  it('omits colours left at their defaults', () => {
    const config = createMockConfig(
      { titleColor: 'normal', viewBackground: 'default' },
      []
    );
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result.titleColor).toBeUndefined();
    expect(result.viewBackground).toBeUndefined();
  });

  it('includes non-default colours and their custom values', () => {
    const config = createMockConfig(
      { titleColor: 'custom', titleColorCustom: '#ff0000' },
      []
    );
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result.titleColor).toBe('custom');
    expect(result.titleColorCustom).toBe('#ff0000');
  });
});

describe('extractBasesTemplate — embedded height', () => {
  it('includes a non-default embedded height', () => {
    const config = createMockConfig({ embeddedHeight: 600 }, []);
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result.embeddedHeight).toBe(600);
  });

  // Templates store the parsed number, never the string the text control writes
  it('parses an embedded height typed into the text field', () => {
    const config = createMockConfig({ embeddedHeight: '5000' }, []);
    const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
    expect(result.embeddedHeight).toBe(5000);
  });

  it.each(['', '0', '-5', 'abc'])(
    'omits an embedded height of %j, which means no cap',
    (raw) => {
      const config = createMockConfig({ embeddedHeight: raw }, []);
      const result = extractBasesTemplate(config, MOCK_VIEW_DEFAULTS, 'grid');
      expect(result.embeddedHeight).toBeUndefined();
    }
  );
});

// ---------------------------------------------------------------------------
// Title property default — what the picker shows before the seed reaches config
// ---------------------------------------------------------------------------

/**
 * cleanUpBaseFile seeds `titleProperty` into the `.base` file, but that write lands
 * up to a save debounce later. Without a matching schema default the picker reads
 * empty while the card already shows a title, which is what the user sees as
 * "Title property stays blank until I reopen the view".
 *
 * These run with no `window.app`, so the persistence manager never resolves — which
 * is the point: seeding a title must not depend on a template being reachable.
 */
describe('getBasesViewOptions title default', () => {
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
});
