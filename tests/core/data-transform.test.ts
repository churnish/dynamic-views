import { vi } from 'vitest';
import {
  basesEntryToCardData,
  createCardDataContext,
  transformBasesEntries,
  resolveBasesProperty,
  applySmartTimestamp,
  titleSplitRow,
} from '../../src/core/data-transform';

import {
  App,
  HTMLValue,
  IconValue,
  ImageValue,
  ListValue,
  StringValue,
  TFile,
  UrlValue,
  getLinkpath,
} from 'obsidian';
import type { ImageOutcome } from '../../src/types';
import { MARKER_SENTINEL } from '../../src/core/constants';
import {
  getAllPropertyValues,
  getBasesPropertyValue,
  getFirstBasesPropertyValue,
  type PropertyValueItem,
} from '../../src/core/property-extraction';
import { toDisplayName } from '../../src/core/property-display';
import {
  PlaceholderUrlValue,
  placeholderAddress,
  placeholderList,
} from '../helpers/url-values';

// The shared mock has no getLinkpath; this one drops the subpath from the first `#` on, as Obsidian's does (Obsidian 1.14.2), and both the backlink index and getBacklinksForFile resolve links through it
vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  getLinkpath: (linktext: string) => {
    const hash = linktext.indexOf('#');
    return hash === -1 ? linktext : linktext.substring(0, hash);
  },
}));

// Mock dependencies
vi.mock('../../src/core/property-display', async (importOriginal) => {
  return {
    // Real: the context's lists come from it, and they decide which names the per-card reads are asked for
    splitPropertyNames: (
      await importOriginal<typeof import('../../src/core/property-display')>()
    ).splitPropertyNames,
    isCheckboxProperty: vi.fn().mockReturnValue(false),
    isSameProperty: vi.fn((a: string, b: string) => a === b),
    stripNotePrefix: vi.fn((s: string) => s),
    toDisplayName: vi.fn(),
    toSyntaxName: vi.fn(),
  };
});
vi.mock('../../src/core/property-extraction', async () => {
  return {
    getBasesPropertyValue: vi.fn(),
    getFirstBasesPropertyValue: vi.fn(),
    getAllPropertyValues: vi.fn(() => []),
  };
});
vi.mock('../../src/core/render-utils', async (importOriginal) => ({
  // Real: the title's list join reads it, and a stub would decide the separator the suites assert
  resolveListSeparator: (
    await importOriginal<typeof import('../../src/core/render-utils')>()
  ).resolveListSeparator,
  formatTimestamp: vi.fn((ts: number) =>
    ts != null ? `formatted-${ts}` : null
  ),
  extractTimestamp: vi.fn(() => null),
  isBasesDateValue: vi.fn(() => false),
  isTimestampProperty: vi.fn(() => false),
}));

// Real implementations for the pure property-display helpers smart-timestamp
// matching relies on — shared by every smart timestamp suite.
beforeEach(async () => {
  const { stripNotePrefix, toDisplayName, toSyntaxName } =
    (await import('../../src/core/property-display')) as any;
  stripNotePrefix.mockImplementation((name: string) =>
    name.startsWith('note.') ? name.slice(5) : name
  );
  const displayMap: Record<string, string> = {
    'file.ctime': 'created time',
    'file.mtime': 'modified time',
  };
  toDisplayName.mockImplementation((name: string) => displayMap[name] ?? name);
  const syntaxMap: Record<string, string> = {
    'created time': 'file.ctime',
    'modified time': 'file.mtime',
  };
  toSyntaxName.mockImplementation((name: string) => syntaxMap[name] ?? name);
});

function makeSettings(overrides: Record<string, unknown> = {}) {
  return {
    matchTimestampToSortOrder: true,
    createdTimeProperty: '',
    modifiedTimeProperty: '',
    ...overrides,
  } as any;
}

/** Plain values — note text with no Bases function behind it — as the typed reader returns them. */
function plain(...texts: string[]): PropertyValueItem[] {
  return texts.map((text) => ({ text, type: null }));
}

/** One card through a context of its own — what a batch of one builds. */
function cardDataFor(
  app: App,
  entry: any,
  settings: any,
  sortMethod: string,
  visibleProperties: string[],
  textPreview?: string,
  imageUrl?: string | string[]
) {
  return basesEntryToCardData(
    app,
    entry,
    createCardDataContext(settings, sortMethod, visibleProperties),
    textPreview,
    imageUrl
  );
}

describe('data-transform', () => {
  let mockSettings: any;
  let mockApp: App;

  beforeEach(() => {
    mockSettings = {
      titleProperty: 'title',
      textPreviewProperty: 'description',
      imageProperty: 'cover',
      matchTimestampToSortOrder: false,
      createdTimeProperty: '',
      modifiedTimeProperty: '',
      showNoteContentIfPropertyUnavailable: true,
      showFileImages: 'always',
      showPropertiesSideBySide: true,
    } as any;

    mockApp = new App();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('basesEntryToCardData', () => {
    it('should transform basic Bases entry to CardData', () => {
      const mockEntry: any = {
        file: {
          path: 'test/file.md',
          name: 'file.md',
          basename: 'file',
          stat: {
            ctime: 1000000,
            mtime: 2000000,
          },
        },
        getValue: vi.fn(),
      };

      const result = cardDataFor(
        mockApp,
        mockEntry,
        mockSettings,
        'alphabetical',
        []
      );

      expect(result.path).toBe('test/file.md');
      expect(result.name).toBe('file');
      expect(result.ctime).toBe(1000000);
      expect(result.mtime).toBe(2000000);
    });

    it('should extract folder path from file path', () => {
      const mockEntry: any = {
        file: {
          path: 'folder/subfolder/file.md',
          basename: 'file',
          stat: { ctime: 0, mtime: 0 },
        },
        getValue: vi.fn(),
      };

      const result = cardDataFor(
        mockApp,
        mockEntry,
        mockSettings,
        'alphabetical',
        []
      );

      expect(result.folderPath).toBe('folder/subfolder');
    });

    it('should handle root folder files', () => {
      const mockEntry: any = {
        file: {
          path: 'file.md',
          basename: 'file',
          stat: { ctime: 0, mtime: 0 },
        },
        getValue: vi.fn(),
      };

      const result = cardDataFor(
        mockApp,
        mockEntry,
        mockSettings,
        'alphabetical',
        []
      );

      expect(result.folderPath).toBe('');
    });

    it('should include textPreview and imageUrl when provided', () => {
      const mockEntry: any = {
        file: {
          path: 'file.md',
          basename: 'file',
          stat: { ctime: 0, mtime: 0 },
        },
        getValue: vi.fn(),
      };

      const result = cardDataFor(
        mockApp,
        mockEntry,
        mockSettings,
        'alphabetical',
        [],
        'test textPreview',
        ['img1.png', 'img2.png']
      );

      expect(result.textPreview).toBe('test textPreview');
      expect(result.imageUrl).toEqual(['img1.png', 'img2.png']);
    });

    // Bases DateValue objects carry .date/.time and no .data — a title property
    // resolving to one must be formatted, not read via the .data checks that
    // follow it (which would see nothing and render an empty title).
    it('should format a date-typed title value instead of rendering it empty', async () => {
      const { getBasesPropertyValue } =
        (await import('../../src/core/property-extraction')) as any;
      const { extractTimestamp } =
        (await import('../../src/core/render-utils')) as any;

      const dateValue = {
        icon: 'lucide-calendar',
        date: new Date(5000),
        time: true,
      };
      getBasesPropertyValue.mockReturnValueOnce(dateValue);
      extractTimestamp.mockReturnValueOnce({
        timestamp: 5000,
        isDateOnly: false,
      });

      const mockEntry: any = {
        file: {
          path: 'file.md',
          basename: 'file',
          stat: { ctime: 0, mtime: 0 },
        },
        getValue: vi.fn(),
      };

      const result = cardDataFor(
        mockApp,
        mockEntry,
        { ...mockSettings, titleProperty: 'due' },
        'alphabetical',
        []
      );

      expect(result.title).toBe('formatted-5000');
    });

    // The List separator property rows print, so a list reads the same in the title as in a row
    it.each([
      { listSeparator: ' · ', expected: 'Alpha · Beta · Gamma' },
      { listSeparator: '', expected: 'Alpha Beta Gamma' },
    ])(
      'should join an array-valued title with the List separator ($listSeparator)',
      async ({ listSeparator, expected }) => {
        const { getBasesPropertyValue } =
          (await import('../../src/core/property-extraction')) as any;
        getBasesPropertyValue.mockReturnValueOnce({
          data: ['Alpha', 'Beta', 'Gamma'],
        });

        const mockEntry: any = {
          file: {
            path: 'file.md',
            basename: 'file',
            stat: { ctime: 0, mtime: 0 },
          },
          getValue: vi.fn(),
        };

        const result = cardDataFor(
          mockApp,
          mockEntry,
          { ...mockSettings, titleProperty: 'authors', listSeparator },
          'alphabetical',
          []
        );

        expect(result.title).toBe(expected);
      }
    );
  });

  describe('URI validation (isValidUri)', () => {
    function createUrlEntry(): any {
      return {
        file: {
          path: 'test/file.md',
          basename: 'file',
          stat: { ctime: 0, mtime: 0 },
        },
        getValue: vi.fn(),
      };
    }

    function makeUrlSettings(overrides: Record<string, unknown> = {}): any {
      return {
        titleProperty: '',
        matchTimestampToSortOrder: false,
        createdTimeProperty: '',
        modifiedTimeProperty: '',
        urlProperty: 'url',
        ...overrides,
      };
    }

    it('should set hasValidUrl true for valid https URL', async () => {
      const { getFirstBasesPropertyValue } =
        (await import('../../src/core/property-extraction')) as any;
      getFirstBasesPropertyValue.mockReturnValueOnce({
        data: 'https://example.com',
      });

      const result = cardDataFor(
        mockApp,
        createUrlEntry(),
        makeUrlSettings(),
        'alphabetical',
        []
      );

      expect(result.hasValidUrl).toBe(true);
      expect(result.urlValue).toBe('https://example.com');
    });

    it('should set hasValidUrl true for obsidian:// scheme', async () => {
      const { getFirstBasesPropertyValue } =
        (await import('../../src/core/property-extraction')) as any;
      getFirstBasesPropertyValue.mockReturnValueOnce({
        data: 'obsidian://open?vault=test',
      });

      const result = cardDataFor(
        mockApp,
        createUrlEntry(),
        makeUrlSettings(),
        'alphabetical',
        []
      );

      expect(result.hasValidUrl).toBe(true);
    });

    it('should set hasValidUrl false for non-URI string', async () => {
      const { getFirstBasesPropertyValue } =
        (await import('../../src/core/property-extraction')) as any;
      getFirstBasesPropertyValue.mockReturnValueOnce({ data: 'not-a-uri' });

      const result = cardDataFor(
        mockApp,
        createUrlEntry(),
        makeUrlSettings(),
        'alphabetical',
        []
      );

      expect(result.hasValidUrl).toBe(false);
    });

    it('should set hasValidUrl false for dangerous javascript: scheme', async () => {
      const { getFirstBasesPropertyValue } =
        (await import('../../src/core/property-extraction')) as any;
      getFirstBasesPropertyValue.mockReturnValueOnce({
        data: 'javascript://alert(1)',
      });

      const result = cardDataFor(
        mockApp,
        createUrlEntry(),
        makeUrlSettings(),
        'alphabetical',
        []
      );

      expect(result.hasValidUrl).toBe(false);
    });

    it('should not set hasValidUrl when urlProperty value is empty', async () => {
      const { getFirstBasesPropertyValue } =
        (await import('../../src/core/property-extraction')) as any;
      getFirstBasesPropertyValue.mockReturnValueOnce({ data: '' });

      const result = cardDataFor(
        mockApp,
        createUrlEntry(),
        makeUrlSettings(),
        'alphabetical',
        []
      );

      expect(result.hasValidUrl).toBe(false);
    });

    it('should read the URL through the whole split list', () => {
      const entry = createUrlEntry();

      cardDataFor(
        mockApp,
        entry,
        makeUrlSettings({ urlProperty: ' url , ,link ' }),
        'alphabetical',
        []
      );

      expect(getFirstBasesPropertyValue).toHaveBeenCalledWith(mockApp, entry, [
        'url',
        'link',
      ]);
    });

    it('should not read a URL when no URL property is set', () => {
      cardDataFor(
        mockApp,
        createUrlEntry(),
        makeUrlSettings({ urlProperty: '' }),
        'alphabetical',
        []
      );

      expect(getFirstBasesPropertyValue).not.toHaveBeenCalled();
    });
  });

  describe('createCardDataContext', () => {
    const entryFor = (path: string): any => ({
      file: { path, basename: path, stat: { ctime: 1, mtime: 2 } },
      getValue: vi.fn(),
    });

    it('splits every list, and leaves the subtitle out of the swap', () => {
      const context = createCardDataContext(
        makeSettings({
          titleProperty: ' note.title , ,file.name',
          subtitleProperty: 'created time, note.author',
          urlProperty: 'note.url,note.link',
        }),
        'modified time-desc',
        ['note.tags', 'note.author', 'note.author', '']
      );

      expect(context.titleProperties).toEqual(['note.title', 'file.name']);
      expect(context.rowProperties).toEqual(['note.tags', 'note.author']);
      // Only rows switch: the subtitle keeps the timestamp it names
      expect(context.subtitleProperties).toEqual([
        'created time',
        'note.author',
      ]);
      expect(context.urlProperties).toEqual(['note.url', 'note.link']);
      expect(context.needsTags).toBe(true);
    });

    it('resolves the smart timestamp swap once, however many entries follow', () => {
      const settings = makeSettings({ titleProperty: '' });
      const context = createCardDataContext(settings, 'modified time-desc', [
        'created time',
      ]);
      const callsToBuildContext = vi.mocked(toDisplayName).mock.calls.length;
      expect(callsToBuildContext).toBeGreaterThan(0);

      const cards = ['a.md', 'b.md', 'c.md', 'd.md', 'e.md'].map((path) =>
        basesEntryToCardData(mockApp, entryFor(path), context)
      );

      expect(toDisplayName).toHaveBeenCalledTimes(callsToBuildContext);
      // Each card still shows the swapped row
      for (const card of cards) {
        expect(card.properties.map((p) => p.name)).toEqual(['file.mtime']);
      }
    });

    // Empty fields swap in the file's own property ids, which read the file's timestamps rather than a note property of that name
    it('prints the file timestamp under a swapped row when both fields are empty, and never swaps the subtitle', () => {
      const byModified = basesEntryToCardData(
        mockApp,
        entryFor('a.md'),
        createCardDataContext(
          makeSettings({ titleProperty: '', subtitleProperty: '' }),
          'modified time-desc',
          ['file.ctime']
        )
      );
      expect(byModified.properties).toEqual([
        { name: 'file.mtime', value: 'formatted-2', isDate: false },
      ]);

      const byCreated = basesEntryToCardData(
        mockApp,
        entryFor('a.md'),
        createCardDataContext(
          makeSettings({ titleProperty: '', subtitleProperty: 'file.mtime' }),
          'created time-asc',
          []
        )
      );
      expect(byCreated.subtitle).toBe('formatted-2');
    });

    // A switch would print the title's date twice and hide the other one
    it('holds rows still when the title already names the other timestamp', () => {
      const context = createCardDataContext(
        makeSettings({ titleProperty: 'file.ctime', subtitleProperty: '' }),
        'created time-asc',
        ['file.mtime']
      );
      expect(context.titleProperties).toEqual(['file.ctime']);
      expect(context.rowProperties).toEqual(['file.mtime']);
    });

    it('shortens a file timestamp in a property row but not in the subtitle', async () => {
      const { formatTimestamp } =
        (await import('../../src/core/render-utils')) as any;
      formatTimestamp.mockClear();
      basesEntryToCardData(
        mockApp,
        entryFor('a.md'),
        createCardDataContext(
          makeSettings({ titleProperty: '', subtitleProperty: 'file.ctime' }),
          '',
          ['file.mtime']
        )
      );
      // formatTimestamp(timestamp, format, isDateOnly, styled): styled is what applies the shortening settings
      const styledByTimestamp = new Map(
        formatTimestamp.mock.calls.map((call: unknown[]) => [call[0], call[3]])
      );
      expect(styledByTimestamp.get(2)).toBe(true);
      expect(styledByTimestamp.get(1)).toBe(false);
    });

    it('carries the title cut to every card', () => {
      const context = createCardDataContext(
        makeSettings({ titleProperty: 'note.title', subtitleProperty: '' }),
        '',
        ['note.a', 'note.title', 'note.b']
      );
      expect(context.titleRow).toBe(1);
      expect(
        basesEntryToCardData(mockApp, entryFor('a.md'), context).titleRow
      ).toBe(1);
    });
  });

  describe('titleSplitRow', () => {
    const split = (
      titleProperty: string,
      visibleProperties: string[],
      sortMethod = ''
    ) =>
      titleSplitRow(
        makeSettings({ titleProperty, subtitleProperty: '' }),
        sortMethod,
        visibleProperties
      );

    it('counts the rows above a title mid-order', () => {
      expect(split('note.title', ['note.a', 'note.title', 'note.b'])).toEqual({
        rows: ['note.a', 'note.title', 'note.b'],
        titleRow: 1,
      });
    });

    it('cuts at 0 when the title is first', () => {
      expect(split('note.title', ['note.title', 'note.a']).titleRow).toBe(0);
    });

    it('cuts nowhere when the Title property is not in the order, or unset', () => {
      expect(split('note.title', ['note.a', 'note.b']).titleRow).toBe(-1);
      expect(split('', ['note.a', 'note.b']).titleRow).toBe(-1);
    });

    // Match timestamp to sort order switches rows only, so the cut can land on a plain row
    it("cuts at the title's place when the smart timestamp swaps its row", () => {
      expect(
        split(
          'file.ctime',
          ['note.a', 'file.ctime', 'note.b'],
          'file.mtime-desc'
        )
      ).toEqual({ rows: ['note.a', 'file.mtime', 'note.b'], titleRow: 1 });
    });

    it('counts a duplicate above the title once', () => {
      const result = split('note.title', [
        'note.a',
        'note.a',
        'note.title',
        'note.b',
      ]);
      expect(result.rows).toEqual(['note.a', 'note.title', 'note.b']);
      expect(result.titleRow).toBe(1);
    });
  });

  describe('transformBasesEntries', () => {
    it('should transform array of Bases entries', () => {
      const mockEntries: any[] = [
        {
          file: {
            path: 'file1.md',
            basename: 'file1',
            stat: { ctime: 1000, mtime: 2000 },
          },
          getValue: vi.fn(),
        },
        {
          file: {
            path: 'file2.md',
            basename: 'file2',
            stat: { ctime: 3000, mtime: 4000 },
          },
          getValue: vi.fn(),
        },
      ];

      // Keyed by the entries' own TFile objects — the caches are identity-keyed,
      // so a path string would find nothing.
      const textPreviews = new WeakMap<TFile, string>([
        [mockEntries[0].file, 'textPreview 1'],
        [mockEntries[1].file, 'textPreview 2'],
      ]);

      const images = new WeakMap<TFile, ImageOutcome>([
        [
          mockEntries[0].file,
          {
            images: 'img1.png',
            reserveImages: null,
            hasImage: true,
            color: null,
            icon: null,
            text: null,
            html: null,
          },
        ],
        [
          mockEntries[1].file,
          {
            images: 'img2.png',
            reserveImages: null,
            hasImage: false,
            color: null,
            icon: null,
            text: null,
            html: null,
          },
        ],
      ]);

      const result = transformBasesEntries(
        mockApp,
        mockEntries,
        createCardDataContext(mockSettings, 'alphabetical', []),
        textPreviews,
        images
      );

      expect(result).toHaveLength(2);
      expect(result[0].path).toBe('file1.md');
      expect(result[0].textPreview).toBe('textPreview 1');
      expect(result[1].path).toBe('file2.md');
      expect(result[1].textPreview).toBe('textPreview 2');
    });

    it('should handle empty entries array', () => {
      const result = transformBasesEntries(
        mockApp,
        [],
        createCardDataContext(mockSettings, 'alphabetical', []),
        new WeakMap(),
        new WeakMap()
      );

      expect(result).toEqual([]);
    });

    // Positional, so a dropped argument would draw the card with no stand-in at open
    it('carries an html outcome to the card', () => {
      const entry: any = {
        file: {
          path: 'file1.md',
          basename: 'file1',
          stat: { ctime: 1, mtime: 2 },
        },
        getValue: vi.fn(),
      };
      const images = new WeakMap<TFile, ImageOutcome>([
        [
          entry.file,
          {
            images: null,
            reserveImages: null,
            hasImage: false,
            color: null,
            icon: null,
            text: null,
            html: '<b>Dune</b>',
          },
        ],
      ]);

      const [card] = transformBasesEntries(
        mockApp,
        [entry],
        createCardDataContext(mockSettings, 'alphabetical', []),
        new WeakMap(),
        images
      );

      expect(card.imageHtml).toBe('<b>Dune</b>');
      expect(card.imageText).toBeUndefined();
    });

    // Positional too, so a dropped argument would leave a failed slot nothing to refill from
    it('carries the reserve to the card', () => {
      const entry: any = {
        file: {
          path: 'file1.md',
          basename: 'file1',
          stat: { ctime: 1, mtime: 2 },
        },
        getValue: vi.fn(),
      };
      const images = new WeakMap<TFile, ImageOutcome>([
        [
          entry.file,
          {
            images: ['a.png', 'b.png'],
            reserveImages: ['c.png'],
            hasImage: true,
            color: null,
            icon: null,
            text: null,
            html: null,
          },
        ],
      ]);

      const [card] = transformBasesEntries(
        mockApp,
        [entry],
        createCardDataContext(mockSettings, 'alphabetical', []),
        new WeakMap(),
        images
      );

      expect(card.reserveImageUrls).toEqual(['c.png']);
    });
  });

  describe('resolveBasesProperty', () => {
    // A formula such as [image(favicon), published] puts a date in a list: its item has no .data, and must still print
    it('keeps a date item in a list value, formatted like a date row', async () => {
      const { getBasesPropertyValue } =
        (await import('../../src/core/property-extraction')) as any;
      const { extractTimestamp } =
        (await import('../../src/core/render-utils')) as any;
      const dateItem = {
        icon: 'lucide-calendar',
        date: new Date(7000),
        time: true,
      };
      getBasesPropertyValue.mockReturnValueOnce({ data: ['Alpha', dateItem] });
      extractTimestamp.mockImplementation((value: unknown) =>
        value === dateItem ? { timestamp: 7000, isDateOnly: false } : null
      );

      const mockCardData: any = {
        path: 'file.md',
        folderPath: '',
        tags: [],
        yamlTags: [],
        ctime: 0,
        mtime: 0,
      };
      const result = resolveBasesProperty(
        mockApp,
        'formula.site_logo',
        { file: { path: 'file.md' } } as any,
        mockCardData,
        mockSettings
      );
      extractTimestamp.mockImplementation(() => null);

      expect(result).toContain('"items":["Alpha","formatted-7000"]');
    });

    // A formula such as [image(favicon), duration], where duration is a list property, nests a list in the list
    it('adds a nested list value’s items to the outer list', async () => {
      const { getBasesPropertyValue } =
        (await import('../../src/core/property-extraction')) as any;
      const nestedList = {
        icon: 'lucide-list',
        data: [{ data: '03:05' }, { data: '04:10' }],
      };
      getBasesPropertyValue.mockReturnValueOnce({
        data: ['Alpha', nestedList, ['Beta']],
      });

      const result = resolveBasesProperty(
        mockApp,
        'formula.site_logo',
        { file: { path: 'file.md' } } as any,
        {
          path: 'file.md',
          folderPath: '',
          tags: [],
          yamlTags: [],
          ctime: 0,
          mtime: 0,
        } as any,
        mockSettings
      );

      expect(result).toContain('"items":["Alpha","03:05","04:10","Beta"]');
    });

    it('should resolve file.path property', () => {
      const mockEntry: any = {
        file: { path: 'test/folder/file.md' },
      };

      const mockCardData: any = {
        path: 'test/folder/file.md',
        folderPath: 'test/folder',
        tags: [],
        yamlTags: [],
        ctime: 1000000,
        mtime: 2000000,
      };

      const result = resolveBasesProperty(
        mockApp,
        'file.path',
        mockEntry,
        mockCardData,
        mockSettings
      );

      expect(result).toBe('test/folder/file.md');
    });

    // Bases qualifies a bare `path` to note.path, so it names a frontmatter property that shares the file property's short name
    it('reads a bare `path` as the frontmatter property it names, never as the file path', async () => {
      const { getBasesPropertyValue } =
        (await import('../../src/core/property-extraction')) as any;
      getBasesPropertyValue.mockReturnValueOnce({ data: 'docs/guide' });

      const mockEntry: any = {
        file: { path: 'test/folder/file.md' },
      };

      const mockCardData: any = {
        path: 'test/folder/file.md',
        folderPath: 'test/folder',
        tags: [],
        yamlTags: [],
        ctime: 1000000,
        mtime: 2000000,
      };

      const result = resolveBasesProperty(
        mockApp,
        'path',
        mockEntry,
        mockCardData,
        mockSettings
      );

      expect(result).toBe('docs/guide');
      expect(getBasesPropertyValue).toHaveBeenCalledWith(
        mockApp,
        mockEntry,
        'path'
      );
    });

    it('should return null for empty file.path', () => {
      const mockEntry: any = {
        file: { path: '' },
      };

      const mockCardData: any = {
        path: '',
        folderPath: '',
        tags: [],
        yamlTags: [],
        ctime: 1000000,
        mtime: 2000000,
      };

      const result = resolveBasesProperty(
        mockApp,
        'file.path',
        mockEntry,
        mockCardData,
        mockSettings
      );

      expect(result).toBeNull();
    });

    it('should resolve file.folder with nested path', () => {
      const mockEntry: any = {
        file: { path: 'folder/subfolder/file.md' },
      };

      const mockCardData: any = {
        path: 'folder/subfolder/file.md',
        folderPath: 'folder/subfolder',
        tags: [],
        yamlTags: [],
        ctime: 1000000,
        mtime: 2000000,
      };

      const result = resolveBasesProperty(
        mockApp,
        'file.folder',
        mockEntry,
        mockCardData,
        mockSettings
      );

      expect(result).toBe('folder/subfolder');
    });

    it("should resolve file.folder with root file (empty folderPath) as '/'", () => {
      const mockEntry: any = {
        file: { path: 'file.md' },
      };

      const mockCardData: any = {
        path: 'file.md',
        folderPath: '',
        tags: [],
        yamlTags: [],
        ctime: 1000000,
        mtime: 2000000,
      };

      const result = resolveBasesProperty(
        mockApp,
        'file.folder',
        mockEntry,
        mockCardData,
        mockSettings
      );

      expect(result).toBe('/');
    });

    // Same qualification as the bare `path` case: Bases reads `folder` as note.folder
    it('reads a bare `folder` as the frontmatter property it names, never as the file folder', async () => {
      const { getBasesPropertyValue } =
        (await import('../../src/core/property-extraction')) as any;
      getBasesPropertyValue.mockReturnValueOnce({ data: 'Archive' });

      const mockEntry: any = {
        file: { path: 'projects/readme.md' },
      };

      const mockCardData: any = {
        path: 'projects/readme.md',
        folderPath: 'projects',
        tags: [],
        yamlTags: [],
        ctime: 1000000,
        mtime: 2000000,
      };

      const result = resolveBasesProperty(
        mockApp,
        'folder',
        mockEntry,
        mockCardData,
        mockSettings
      );

      expect(result).toBe('Archive');
    });

    it('should resolve file.tags property', () => {
      mockApp.metadataCache.getFileCache = vi.fn().mockReturnValue({
        tags: [{ tag: '#tag1' }, { tag: '#tag2' }],
      });

      const mockEntry: any = {
        file: { path: 'file.md' },
      };

      const mockCardData: any = {
        folderPath: '',
        tags: ['tag1', 'tag2'],
        yamlTags: [],
        ctime: 1000000,
        mtime: 2000000,
      };

      const result = resolveBasesProperty(
        mockApp,
        'file.tags',
        mockEntry,
        mockCardData,
        mockSettings
      );

      expect(result).toBe('tags');
    });

    it('should handle null/undefined property values', () => {
      const mockEntry: any = {
        file: { path: 'file.md' },
        getValue: vi.fn().mockReturnValue(null),
      };

      const mockCardData: any = {
        folderPath: '',
        tags: [],
        yamlTags: [],
        ctime: 1000000,
        mtime: 2000000,
      };

      const result = resolveBasesProperty(
        mockApp,
        'customProp',
        mockEntry,
        mockCardData,
        mockSettings
      );

      // Should return null for missing property
      expect(result).toBeNull();
    });

    describe('empty vs missing property detection (Bases)', () => {
      it('should return null for missing property (not in frontmatter)', async () => {
        const { getBasesPropertyValue } =
          (await import('../../src/core/property-extraction')) as any;
        // Missing property returns null
        getBasesPropertyValue.mockReturnValue(null);

        const mockEntry: any = {
          file: { path: 'test.md' },
          getValue: vi.fn(),
        };

        const mockCardData: any = {
          path: 'test.md',
          folderPath: '',
          tags: [],
          yamlTags: [],
          ctime: 1000000,
          mtime: 2000000,
        };

        const result = resolveBasesProperty(
          mockApp,
          'nonExistentProp',
          mockEntry,
          mockCardData,
          mockSettings
        );

        // Missing property returns null
        expect(result).toBeNull();
      });

      it('should return empty string for property that exists but is empty', async () => {
        const { getBasesPropertyValue } =
          (await import('../../src/core/property-extraction')) as any;
        const { isCheckboxProperty } =
          (await import('../../src/core/property-display')) as any;
        // Property exists but has null data (empty value in frontmatter)
        getBasesPropertyValue.mockReturnValue({ data: null });
        // Not a checkbox
        isCheckboxProperty.mockReturnValue(false);

        const mockEntry: any = {
          file: { path: 'test.md' },
          getValue: vi.fn(),
        };

        const mockCardData: any = {
          path: 'test.md',
          folderPath: '',
          tags: [],
          yamlTags: [],
          ctime: 1000000,
          mtime: 2000000,
        };

        const result = resolveBasesProperty(
          mockApp,
          'emptyProp',
          mockEntry,
          mockCardData,
          mockSettings
        );

        // Empty property returns empty string to distinguish from missing
        expect(result).toBe('');
      });

      it('should return empty string for property with empty string value', async () => {
        const { getBasesPropertyValue } =
          (await import('../../src/core/property-extraction')) as any;
        const { isCheckboxProperty } =
          (await import('../../src/core/property-display')) as any;
        // Property exists with empty string data
        getBasesPropertyValue.mockReturnValue({ data: '' });
        isCheckboxProperty.mockReturnValue(false);

        const mockEntry: any = {
          file: { path: 'test.md' },
          getValue: vi.fn(),
        };

        const mockCardData: any = {
          path: 'test.md',
          folderPath: '',
          tags: [],
          yamlTags: [],
          ctime: 1000000,
          mtime: 2000000,
        };

        const result = resolveBasesProperty(
          mockApp,
          'emptyStringProp',
          mockEntry,
          mockCardData,
          mockSettings
        );

        expect(result).toBe('');
      });

      it('should return empty string for property with empty array', async () => {
        const { getBasesPropertyValue } =
          (await import('../../src/core/property-extraction')) as any;
        const { isCheckboxProperty } =
          (await import('../../src/core/property-display')) as any;
        // Property exists with empty array data
        getBasesPropertyValue.mockReturnValue({ data: [] });
        isCheckboxProperty.mockReturnValue(false);

        const mockEntry: any = {
          file: { path: 'test.md' },
          getValue: vi.fn(),
        };

        const mockCardData: any = {
          path: 'test.md',
          folderPath: '',
          tags: [],
          yamlTags: [],
          ctime: 1000000,
          mtime: 2000000,
        };

        const result = resolveBasesProperty(
          mockApp,
          'emptyArrayProp',
          mockEntry,
          mockCardData,
          mockSettings
        );

        // Empty arrays indicate property exists but is empty
        expect(result).toBe('');
      });

      describe('whitespace-only list items', () => {
        const mockEntry: any = {
          file: { path: 'test.md' },
          getValue: vi.fn(),
        };

        const mockCardData: any = {
          path: 'test.md',
          folderPath: '',
          tags: [],
          yamlTags: [],
          ctime: 1000000,
          mtime: 2000000,
        };

        const resolveList = async (data: unknown[]) => {
          const { getBasesPropertyValue } =
            (await import('../../src/core/property-extraction')) as any;
          getBasesPropertyValue.mockReturnValueOnce({ data });
          return resolveBasesProperty(
            mockApp,
            'aliases',
            mockEntry,
            mockCardData,
            mockSettings
          );
        };

        // Both item shapes: a bare string, and a Bases value carrying the string on .data
        it('resolves an all-blank list the way a list of empty items resolves, not as a marker', async () => {
          const blank = await resolveList([' ', { data: '\t' }]);

          expect(blank).toBeNull();
          expect(blank).toBe(await resolveList(['']));
        });

        it('drops blank items from a list that has others', async () => {
          expect(await resolveList(['alpha', ' ', 'beta'])).toBe(
            MARKER_SENTINEL +
              JSON.stringify({ type: 'array', items: ['alpha', 'beta'] })
          );
        });
      });
    });

    describe('checkbox property handling (Bases)', () => {
      it('should create checkbox marker for boolean true', async () => {
        const { getBasesPropertyValue } =
          (await import('../../src/core/property-extraction')) as any;
        getBasesPropertyValue.mockReturnValue({ data: true });

        const mockEntry: any = {
          file: { path: 'test.md' },
          getValue: vi.fn(),
        };

        const mockCardData: any = {
          path: 'test.md',
          folderPath: '',
          tags: [],
          yamlTags: [],
          ctime: 1000000,
          mtime: 2000000,
        };

        const result = resolveBasesProperty(
          mockApp,
          'done',
          mockEntry,
          mockCardData,
          mockSettings
        );

        expect(result).toBe(
          `${MARKER_SENTINEL}{"type":"checkbox","checked":true}`
        );
      });

      it('should create checkbox marker for boolean false', async () => {
        const { getBasesPropertyValue } =
          (await import('../../src/core/property-extraction')) as any;
        getBasesPropertyValue.mockReturnValue({ data: false });

        const mockEntry: any = {
          file: { path: 'test.md' },
          getValue: vi.fn(),
        };

        const mockCardData: any = {
          path: 'test.md',
          folderPath: '',
          tags: [],
          yamlTags: [],
          ctime: 1000000,
          mtime: 2000000,
        };

        const result = resolveBasesProperty(
          mockApp,
          'done',
          mockEntry,
          mockCardData,
          mockSettings
        );

        expect(result).toBe(
          `${MARKER_SENTINEL}{"type":"checkbox","checked":false}`
        );
      });

      it('should create indeterminate marker when checkbox property has null data', async () => {
        const { getBasesPropertyValue } =
          (await import('../../src/core/property-extraction')) as any;
        const { isCheckboxProperty } =
          (await import('../../src/core/property-display')) as any;
        // Property exists but has null data (empty value)
        getBasesPropertyValue.mockReturnValue({ data: null });
        // Property is registered as checkbox widget
        isCheckboxProperty.mockReturnValue(true);

        const mockEntry: any = {
          file: { path: 'test.md' },
          getValue: vi.fn(),
        };

        const mockCardData: any = {
          path: 'test.md',
          folderPath: '',
          tags: [],
          yamlTags: [],
          ctime: 1000000,
          mtime: 2000000,
        };

        const result = resolveBasesProperty(
          mockApp,
          'done',
          mockEntry,
          mockCardData,
          mockSettings
        );

        expect(result).toBe(
          `${MARKER_SENTINEL}{"type":"checkbox","indeterminate":true}`
        );
      });

      it('should return empty string for non-checkbox property with null data', async () => {
        const { getBasesPropertyValue } =
          (await import('../../src/core/property-extraction')) as any;
        const { isCheckboxProperty } =
          (await import('../../src/core/property-display')) as any;
        // Property exists but has null data (empty value)
        getBasesPropertyValue.mockReturnValue({ data: null });
        // Property is not a checkbox
        isCheckboxProperty.mockReturnValue(false);

        const mockEntry: any = {
          file: { path: 'test.md' },
          getValue: vi.fn(),
        };

        const mockCardData: any = {
          path: 'test.md',
          folderPath: '',
          tags: [],
          yamlTags: [],
          ctime: 1000000,
          mtime: 2000000,
        };

        const result = resolveBasesProperty(
          mockApp,
          'someProperty',
          mockEntry,
          mockCardData,
          mockSettings
        );

        // Empty string indicates property exists but is empty
        expect(result).toBe('');
      });
    });

    describe('file-typed values (Bases)', () => {
      const mockCardData: any = {
        path: 'test.md',
        folderPath: '',
        tags: [],
        yamlTags: [],
        ctime: 1000000,
        mtime: 2000000,
      };

      it('should render a file-typed value as a wikilink with basename display', async () => {
        const { getBasesPropertyValue } =
          (await import('../../src/core/property-extraction')) as any;
        const file = new TFile();
        file.path = 'Notes/Test.md';
        file.basename = 'Test';
        getBasesPropertyValue.mockReturnValue({
          icon: 'file',
          app: mockApp,
          file,
        });

        const mockEntry: any = {
          file: { path: 'test.md' },
          getValue: vi.fn(),
        };

        const result = resolveBasesProperty(
          mockApp,
          'formula.file',
          mockEntry,
          mockCardData,
          mockSettings
        );

        expect(result).toBe('[[Notes/Test.md|Test]]');
      });

      it('should leave values carrying .data unchanged', async () => {
        const { getBasesPropertyValue } =
          (await import('../../src/core/property-extraction')) as any;
        getBasesPropertyValue.mockReturnValue({ data: 'plain value' });

        const mockEntry: any = {
          file: { path: 'test.md' },
          getValue: vi.fn(),
        };

        const result = resolveBasesProperty(
          mockApp,
          'someProp',
          mockEntry,
          mockCardData,
          mockSettings
        );

        expect(result).toBe('plain value');
      });
    });

    // A wikilink value carries its target on .data and its alias on .display, null when it has none (Obsidian 1.16.0)
    describe('wikilink values (Bases)', () => {
      it.each([
        ['no display', null, '[[note#a]]'],
        ['an empty display', { data: '' }, '[[note#a|]]'],
        ['a whitespace display', { data: ' ' }, '[[note#a| ]]'],
        [
          'a display equal to the target',
          { data: 'note#a' },
          '[[note#a|note#a]]',
        ],
        ['an alias', { data: 'Alias' }, '[[note#a|Alias]]'],
      ])('wraps a link with %s as %j', async (_label, display, expected) => {
        const { getBasesPropertyValue } =
          (await import('../../src/core/property-extraction')) as any;
        getBasesPropertyValue.mockReturnValueOnce({
          data: 'note#a',
          sourcePath: 'test.md',
          display,
        });

        const result = resolveBasesProperty(
          mockApp,
          'related',
          { file: { path: 'test.md' }, getValue: vi.fn() } as any,
          {
            path: 'test.md',
            folderPath: '',
            tags: [],
            yamlTags: [],
            ctime: 0,
            mtime: 0,
          } as any,
          mockSettings
        );

        expect(result).toBe(expected);
      });
    });

    describe('date-typed values (Bases)', () => {
      it('should use styled formatting for a property isTimestampProperty recognizes', async () => {
        const { getBasesPropertyValue } =
          (await import('../../src/core/property-extraction')) as any;
        const { extractTimestamp, isTimestampProperty } =
          (await import('../../src/core/render-utils')) as any;

        const dateValue = { icon: 'lucide-calendar', date: new Date(9999) };
        getBasesPropertyValue.mockReturnValue(dateValue);
        extractTimestamp.mockReturnValueOnce({
          timestamp: 9999,
          isDateOnly: false,
        });
        isTimestampProperty.mockReturnValueOnce(true);

        const mockEntry: any = {
          file: { path: 'test.md' },
          getValue: vi.fn(),
        };
        const mockCardData: any = {
          path: 'test.md',
          folderPath: '',
          tags: [],
          yamlTags: [],
          ctime: 1000000,
          mtime: 2000000,
        };

        const meta: { isDate?: boolean } = {};
        const result = resolveBasesProperty(
          mockApp,
          'due',
          mockEntry,
          mockCardData,
          mockSettings,
          meta
        );

        expect(isTimestampProperty).toHaveBeenCalledWith('due', mockSettings);
        expect(result).toBe('formatted-9999');
        expect(meta.isDate).toBe(true);
      });
    });
  });

  describe('applySmartTimestamp', () => {
    /** Both fields holding the English display names, as a user may type them. */
    const DISPLAY_NAME_FIELDS = {
      createdTimeProperty: 'created time',
      modifiedTimeProperty: 'modified time',
    };

    it('should return props unchanged when matchTimestampToSortOrder is false', () => {
      const props = ['created time'];
      const result = applySmartTimestamp(
        props,
        'modified time-desc',
        makeSettings({ matchTimestampToSortOrder: false })
      );
      expect(result).toEqual(['created time']);
    });

    // An empty field names the file's own timestamp. getSortMethod spells the sort with the display name; the id spelling matches too.
    it.each(['modified time-desc', 'file.mtime-desc'])(
      'should swap a shown file.ctime to file.mtime under %s when both fields are empty',
      (sortMethod) => {
        const result = applySmartTimestamp(
          ['file.ctime'],
          sortMethod,
          makeSettings({ createdTimeProperty: '', modifiedTimeProperty: '' })
        );
        expect(result).toEqual(['file.mtime']);
      }
    );

    it.each(['created time-asc', 'file.ctime-asc'])(
      'should swap a shown file.mtime to file.ctime under %s when both fields are empty',
      (sortMethod) => {
        const result = applySmartTimestamp(
          ['file.mtime'],
          sortMethod,
          makeSettings({ createdTimeProperty: '', modifiedTimeProperty: '' })
        );
        expect(result).toEqual(['file.ctime']);
      }
    );

    it('should resolve each field on its own, an empty one to the file timestamp and a filled one to its property', () => {
      const result = applySmartTimestamp(
        ['file.ctime'],
        'touched-desc',
        makeSettings({
          createdTimeProperty: '',
          modifiedTimeProperty: 'touched',
        })
      );
      expect(result).toEqual(['touched']);
    });

    it("should return props unchanged when sortMethod is 'none'", () => {
      const props = ['created time'];
      const result = applySmartTimestamp(props, 'none', makeSettings());
      expect(result).toEqual(['created time']);
    });

    it("should return props unchanged when sortMethod is 'name-asc'", () => {
      const props = ['created time'];
      const result = applySmartTimestamp(props, 'name-asc', makeSettings());
      expect(result).toEqual(['created time']);
    });

    it("should replace 'created time' with file.mtime when sorting by modified time", () => {
      const props = ['created time'];
      const result = applySmartTimestamp(
        props,
        'modified time-desc',
        makeSettings()
      );
      expect(result).toEqual(['file.mtime']);
    });

    it("should replace 'modified time' with file.ctime when sorting by created time", () => {
      const props = ['modified time'];
      const result = applySmartTimestamp(
        props,
        'created time-asc',
        makeSettings()
      );
      expect(result).toEqual(['file.ctime']);
    });

    it('should not replace when both timestamps are in props', () => {
      const props = ['created time', 'modified time'];
      const result = applySmartTimestamp(
        props,
        'modified time-desc',
        makeSettings()
      );
      expect(result).toEqual(['created time', 'modified time']);
    });

    it('should not replace when neither timestamp is in props', () => {
      const props = ['tags', 'author'];
      const result = applySmartTimestamp(
        props,
        'modified time-desc',
        makeSettings()
      );
      expect(result).toEqual(['tags', 'author']);
    });

    it('should handle custom property names', () => {
      const props = ['updated'];
      const result = applySmartTimestamp(
        props,
        'created-desc',
        makeSettings({
          createdTimeProperty: 'created',
          modifiedTimeProperty: 'updated',
        })
      );
      expect(result).toEqual(['created']);
    });

    it('should not match bare ctime sort keyword with custom property names', () => {
      // Custom names don't match the default "file.ctime"/"created time" guard
      const props = ['updated'];
      const result = applySmartTimestamp(
        props,
        'ctime-desc',
        makeSettings({
          createdTimeProperty: 'created',
          modifiedTimeProperty: 'updated',
        })
      );
      expect(result).toEqual(['updated']);
    });

    it('should match note.-prefixed property via stripNotePrefix', () => {
      const props = ['created time'];
      const result = applySmartTimestamp(
        props,
        'modified time-desc',
        makeSettings({
          createdTimeProperty: 'note.created time',
          modifiedTimeProperty: 'note.modified time',
        })
      );
      // sortMethod "modified time-desc" matches stripped "modified time"
      // props contain "created time" which matches stripped "created time"
      // So "created time" gets replaced with "note.modified time" (the full prop)
      expect(result).toEqual(['note.modified time']);
    });

    it('should match sort by internal name when setting uses display name', () => {
      // Setting: "modified time", sort method: "file.mtime-desc" (alias match)
      const props = ['created time'];
      const result = applySmartTimestamp(
        props,
        'file.mtime-desc',
        makeSettings(DISPLAY_NAME_FIELDS)
      );
      expect(result).toEqual(['modified time']);
    });

    it('should match sort by display name when setting uses internal name', () => {
      // Setting: "file.mtime", sort method: "modified time-desc" (alias match)
      const props = ['file.ctime'];
      const result = applySmartTimestamp(
        props,
        'modified time-desc',
        makeSettings({
          createdTimeProperty: 'file.ctime',
          modifiedTimeProperty: 'file.mtime',
        })
      );
      expect(result).toEqual(['file.mtime']);
    });

    it('should replace internal-name prop when setting uses display name (Bases path)', () => {
      // Bases visible properties use internal names (file.mtime),
      // settings use display names (modified time)
      const props = ['file.mtime'];
      const result = applySmartTimestamp(
        props,
        'created time-asc',
        makeSettings(DISPLAY_NAME_FIELDS)
      );
      expect(result).toEqual(['created time']);
    });

    it('should detect both-present guard across name forms', () => {
      // Props contain internal names, settings use display names
      const props = ['file.ctime', 'file.mtime'];
      const result = applySmartTimestamp(
        props,
        'created time-asc',
        makeSettings(DISPLAY_NAME_FIELDS)
      );
      expect(result).toEqual(['file.ctime', 'file.mtime']);
    });

    it('should replace note.-prefixed prop from Bases getOrder()', () => {
      // Bases getOrder() returns "note.upd", setting stores "upd"
      const props = ['note.upd'];
      const result = applySmartTimestamp(
        props,
        'ctd-desc',
        makeSettings({
          createdTimeProperty: 'ctd',
          modifiedTimeProperty: 'upd',
        })
      );
      expect(result).toEqual(['ctd']);
    });
  });
});

describe('basesEntryToCardData — color overrides', () => {
  const entry: any = {
    file: {
      path: 'note.md',
      name: 'note.md',
      basename: 'note',
      stat: { ctime: 1, mtime: 2 },
    },
    getValue: vi.fn(),
  };

  const app = new App();

  /** Only the color settings matter here; everything else stays inert. */
  const settings = (over: Record<string, unknown> = {}): any => ({
    titleProperty: '',
    subtitleProperty: '',
    titleColor: 'normal',
    titleColorProperty: '',
    cardBackgroundColor: 'flat',
    cardBackgroundColorProperty: '',
    matchTimestampToSortOrder: false,
    ...over,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getAllPropertyValues).mockReturnValue([]);
    // The default stub in tests/setup.ts rejects everything. Values are unique
    // per test because isCssColor memoizes its verdict per string.
    (globalThis as any).CSS = {
      supports: (_prop: string, value: string) => value.startsWith('#'),
    };
  });

  it('carries the override when the dropdown reads property and the value is a color', () => {
    vi.mocked(getAllPropertyValues).mockReturnValue(plain('#111111'));

    const card = cardDataFor(
      app,
      entry,
      settings({
        cardBackgroundColor: 'property',
        cardBackgroundColorProperty: 'note.swatch',
      }),
      '',
      []
    );

    expect(card.colorOverrides).toEqual({
      '--dynamic-views-card-background-property': '#111111',
    });
  });

  it('carries nothing when the property value is not a color', () => {
    vi.mocked(getAllPropertyValues).mockReturnValue(plain('not a color'));

    const card = cardDataFor(
      app,
      entry,
      settings({
        cardBackgroundColor: 'property',
        cardBackgroundColorProperty: 'note.swatch',
      }),
      '',
      []
    );

    expect(card.colorOverrides).toBeUndefined();
  });

  // A Bases function decides the kind first, so html("#…") is formatted text, never a color
  it('carries nothing when the color is an html() value', () => {
    vi.mocked(getAllPropertyValues).mockReturnValue([
      { text: '#123123', type: 'html' },
    ]);

    const card = cardDataFor(
      app,
      entry,
      settings({
        cardBackgroundColor: 'property',
        cardBackgroundColorProperty: 'note.swatch',
      }),
      '',
      []
    );

    expect(card.colorOverrides).toBeUndefined();
  });

  it('carries nothing when the color is an icon() value', () => {
    vi.mocked(getAllPropertyValues).mockReturnValue([
      { text: '#321321', type: 'icon' },
    ]);

    const card = cardDataFor(
      app,
      entry,
      settings({
        cardBackgroundColor: 'property',
        cardBackgroundColorProperty: 'note.swatch',
      }),
      '',
      []
    );

    expect(card.colorOverrides).toBeUndefined();
  });

  it('carries nothing while the dropdown reads a preset, property key or not', () => {
    vi.mocked(getAllPropertyValues).mockReturnValue(plain('#222222'));

    const card = cardDataFor(
      app,
      entry,
      settings({
        cardBackgroundColor: 'accent',
        cardBackgroundColorProperty: 'note.swatch',
      }),
      '',
      []
    );

    expect(card.colorOverrides).toBeUndefined();
    expect(getAllPropertyValues).not.toHaveBeenCalled();
  });

  it('carries nothing in property mode with no property chosen', () => {
    const card = cardDataFor(
      app,
      entry,
      settings({
        cardBackgroundColor: 'property',
        cardBackgroundColorProperty: '',
      }),
      '',
      []
    );

    expect(card.colorOverrides).toBeUndefined();
    expect(getAllPropertyValues).not.toHaveBeenCalled();
  });

  it('reads each setting from its own property', () => {
    vi.mocked(getAllPropertyValues).mockImplementation(
      (_app, _entry, propertyString) =>
        propertyString === 'note.ink' ? plain('#333333') : plain('#444444')
    );

    const card = cardDataFor(
      app,
      entry,
      settings({
        titleColor: 'property',
        titleColorProperty: 'note.ink',
        cardBackgroundColor: 'property',
        cardBackgroundColorProperty: 'note.swatch',
      }),
      '',
      []
    );

    expect(card.colorOverrides).toEqual({
      '--dynamic-views-title-color-property': '#333333',
      '--dynamic-views-card-background-property': '#444444',
    });
  });

  it('reads a property two settings share once, writing it to both', () => {
    vi.mocked(getAllPropertyValues).mockReturnValue(plain('#555555'));

    const card = cardDataFor(
      app,
      entry,
      settings({
        titleColor: 'property',
        titleColorProperty: 'note.swatch',
        cardBackgroundColor: 'property',
        cardBackgroundColorProperty: 'note.swatch',
      }),
      '',
      []
    );

    expect(card.colorOverrides).toEqual({
      '--dynamic-views-title-color-property': '#555555',
      '--dynamic-views-card-background-property': '#555555',
    });
    expect(getAllPropertyValues).toHaveBeenCalledTimes(1);
  });
});

describe('basesEntryToCardData — icon property', () => {
  const entry: any = {
    file: {
      path: 'note.md',
      name: 'note.md',
      basename: 'note',
      stat: { ctime: 1, mtime: 2 },
    },
    getValue: vi.fn(),
  };

  const app = new App();

  const settings = (over: Record<string, unknown> = {}): any => ({
    titleProperty: '',
    subtitleProperty: '',
    iconProperty: '',
    matchTimestampToSortOrder: false,
    ...over,
  });

  const read = (over: Record<string, unknown>) =>
    cardDataFor(app, entry, settings(over), '', []);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getAllPropertyValues).mockReturnValue([]);
  });

  it('resolves a bare name to the registered id', () => {
    vi.mocked(getAllPropertyValues).mockReturnValue(plain('mails'));
    expect(read({ iconProperty: 'note.icon' }).icon).toBe('lucide-mails');
  });

  it('accepts the prefixed form', () => {
    vi.mocked(getAllPropertyValues).mockReturnValue(plain('lucide-star'));
    expect(read({ iconProperty: 'note.icon' }).icon).toBe('lucide-star');
  });

  it('carries nothing when no property is chosen', () => {
    vi.mocked(getAllPropertyValues).mockReturnValue(plain('mails'));
    expect(read({ iconProperty: '' }).icon).toBeUndefined();
    expect(getAllPropertyValues).not.toHaveBeenCalled();
  });

  it('carries prose as the icon text, not an icon', () => {
    vi.mocked(getAllPropertyValues).mockReturnValue(plain('prose'));
    const card = read({ iconProperty: 'note.icon' });
    expect(card.icon).toBeUndefined();
    expect(card.iconText).toEqual({
      text: 'prose',
      lead: { kind: 'symbol', text: 'p' },
    });
  });

  it('carries nothing when the property is empty', () => {
    vi.mocked(getAllPropertyValues).mockReturnValue(plain('', '  '));
    const card = read({ iconProperty: 'note.icon' });
    expect(card.icon).toBeUndefined();
    expect(card.iconText).toBeUndefined();
  });

  it('judges a list on its first non-empty entry', () => {
    vi.mocked(getAllPropertyValues).mockReturnValue(plain('', 'mails', 'star'));
    expect(read({ iconProperty: 'note.icon' }).icon).toBe('lucide-mails');
  });

  // Matches the color path exactly — walking on to the first VALID entry would
  // make the two disagree on the same data.
  it('reads only the first non-empty entry when it is prose', () => {
    vi.mocked(getAllPropertyValues).mockReturnValue(plain('prose', 'mails'));
    const card = read({ iconProperty: 'note.icon' });
    expect(card.icon).toBeUndefined();
    expect(card.iconText?.text).toBe('prose');
  });

  // As plain text `wheat` is a color; a Bases function decides the kind outright
  it('resolves an icon() value to the icon, never the color it names', () => {
    (globalThis as any).CSS = {
      supports: (_prop: string, value: string) => value === 'wheat',
    };
    vi.mocked(getAllPropertyValues).mockReturnValue([
      { text: 'wheat', type: 'icon' },
    ]);
    const card = read({ iconProperty: 'note.icon' });
    expect(card.icon).toBe('lucide-wheat');
    expect(card.iconSwatch).toBeUndefined();
  });

  it('resolves an html() value to the icon html alone', () => {
    (globalThis as any).CSS = {
      supports: (_prop: string, value: string) => value === 'orange',
    };
    vi.mocked(getAllPropertyValues).mockReturnValue([
      { text: 'orange', type: 'html' },
    ]);
    const card = read({ iconProperty: 'note.icon' });
    expect(card.iconHtml).toBe('orange');
    expect(card.iconSwatch).toBeUndefined();
    expect(card.iconText).toBeUndefined();
  });

  it('carries nothing for an html() value with no text', () => {
    vi.mocked(getAllPropertyValues).mockReturnValue([
      { text: '<img src=x>', type: 'html' },
    ]);
    const card = read({ iconProperty: 'note.icon' });
    expect(card.iconHtml).toBeUndefined();
    expect(card.iconText).toBeUndefined();
  });

  it('passes the view settings for dates', () => {
    vi.mocked(getAllPropertyValues).mockReturnValue(plain('mails'));
    const viewSettings = settings({ iconProperty: 'note.icon' });
    cardDataFor(app, entry, viewSettings, '', []);
    expect(getAllPropertyValues).toHaveBeenCalledWith(
      app,
      entry,
      'note.icon',
      viewSettings
    );
  });

  describe('emoji', () => {
    it('resolves an emoji to the icon text', () => {
      vi.mocked(getAllPropertyValues).mockReturnValue(plain('🎉'));
      expect(read({ iconProperty: 'note.icon' }).iconText).toEqual({
        text: '🎉',
        lead: { kind: 'emoji', text: '🎉' },
      });
    });

    // Only a glyph glued to a ZWJ is upgraded, so a lone heart stays the text glyph it was typed as and takes the icon color
    it('stores a bare glyph as typed', () => {
      vi.mocked(getAllPropertyValues).mockReturnValue(plain('❤'));
      expect(read({ iconProperty: 'note.icon' }).iconText?.lead).toEqual({
        kind: 'symbol',
        text: '❤',
      });
    });

    // The two markers are different elements, so a card carrying both would
    // render two of them
    it('never carries both an icon and an emoji', () => {
      vi.mocked(getAllPropertyValues).mockReturnValue(plain('mails'));
      const iconCard = read({ iconProperty: 'note.icon' });
      expect(iconCard.icon).toBe('lucide-mails');
      expect(iconCard.iconText).toBeUndefined();

      vi.mocked(getAllPropertyValues).mockReturnValue(plain('🎉'));
      const emojiCard = read({ iconProperty: 'note.icon' });
      expect(emojiCard.iconText?.text).toBe('🎉');
      expect(emojiCard.icon).toBeUndefined();
    });

    it('carries text that opens with a letter whole, led by the letter', () => {
      vi.mocked(getAllPropertyValues).mockReturnValue(plain('hi 🎉'));
      const card = read({ iconProperty: 'note.icon' });
      expect(card.iconText).toEqual({
        text: 'hi 🎉',
        lead: { kind: 'symbol', text: 'h' },
      });
      expect(card.icon).toBeUndefined();
    });

    // Which draws depends on the position, which the renderer resolves, so the whole text is kept with its first emoji
    it('carries the whole run with its first emoji', () => {
      vi.mocked(getAllPropertyValues).mockReturnValue(plain('🎉 🔥'));
      expect(read({ iconProperty: 'note.icon' }).iconText).toEqual({
        text: '🎉 🔥',
        lead: { kind: 'emoji', text: '🎉' },
      });
    });
  });

  describe('symbol', () => {
    it.each([
      ['★★★', '★'],
      ['★ Favorite', '★'],
      ['→', '→'],
    ])('carries %j whole, led by its first symbol', (value, symbol) => {
      vi.mocked(getAllPropertyValues).mockReturnValue(plain(value));
      expect(read({ iconProperty: 'note.icon' }).iconText).toEqual({
        text: value,
        lead: { kind: 'symbol', text: symbol },
      });
    });

    it('judges a list on its first non-empty entry', () => {
      vi.mocked(getAllPropertyValues).mockReturnValue(plain('→', 'mails'));
      expect(read({ iconProperty: 'note.icon' }).iconText?.text).toBe('→');
    });
  });

  describe('color', () => {
    beforeEach(() => {
      // Set here rather than inherited: the color override suite above replaces the global stub. `wheat` is both a color and an icon.
      (globalThis as any).CSS = {
        supports: (_prop: string, value: string) =>
          value.startsWith('#') || value === 'wheat',
      };
    });

    it('carries a color as the swatch alone', () => {
      vi.mocked(getAllPropertyValues).mockReturnValue(plain('#e06c75'));
      const card = read({ iconProperty: 'note.icon' });
      expect(card.iconSwatch).toBe('#e06c75');
      expect(card.icon).toBeUndefined();
      expect(card.iconText).toBeUndefined();
    });

    // The image property's order: a Lucide release must never flip an existing card from a swatch to a glyph
    it('lets a color win over a name that is also an icon', () => {
      vi.mocked(getAllPropertyValues).mockReturnValue(plain('wheat'));
      const card = read({ iconProperty: 'note.icon' });
      expect(card.iconSwatch).toBe('wheat');
      expect(card.icon).toBeUndefined();
    });

    it('forces the icon with the lucide- prefix', () => {
      vi.mocked(getAllPropertyValues).mockReturnValue(plain('lucide-wheat'));
      const card = read({ iconProperty: 'note.icon' });
      expect(card.icon).toBe('lucide-wheat');
      expect(card.iconSwatch).toBeUndefined();
    });
  });

  describe('image', () => {
    /** The Icon property fields, so each case states all of them at once. */
    const glyphFields = (card: {
      icon?: string;
      iconText?: { text: string };
      iconImage?: string;
      iconSwatch?: string;
    }) => ({
      icon: card.icon,
      iconText: card.iconText?.text,
      iconImage: card.iconImage,
      iconSwatch: card.iconSwatch,
    });

    it('carries a png link as the image reference alone', () => {
      vi.mocked(getAllPropertyValues).mockReturnValue(plain('[[icons/x.png]]'));
      expect(glyphFields(read({ iconProperty: 'note.icon' }))).toEqual({
        icon: undefined,
        iconText: undefined,
        iconImage: 'icons/x.png',
        iconSwatch: undefined,
      });
    });

    it('still resolves a Lucide name to the icon', () => {
      vi.mocked(getAllPropertyValues).mockReturnValue(plain('mails'));
      expect(glyphFields(read({ iconProperty: 'note.icon' }))).toEqual({
        icon: 'lucide-mails',
        iconText: undefined,
        iconImage: undefined,
        iconSwatch: undefined,
      });
    });

    it('still resolves an emoji to the icon text', () => {
      vi.mocked(getAllPropertyValues).mockReturnValue(plain('🎉'));
      expect(glyphFields(read({ iconProperty: 'note.icon' }))).toEqual({
        icon: undefined,
        iconText: '🎉',
        iconImage: undefined,
        iconSwatch: undefined,
      });
    });

    // `~` is a symbol, so the glyph test alone would claim this path
    it('carries a path that opens with a symbol as the image reference', () => {
      vi.mocked(getAllPropertyValues).mockReturnValue(plain('~icon.png'));
      expect(glyphFields(read({ iconProperty: 'note.icon' }))).toEqual({
        icon: undefined,
        iconText: undefined,
        iconImage: '~icon.png',
        iconSwatch: undefined,
      });
    });

    it('carries an https URL as the image reference', () => {
      vi.mocked(getAllPropertyValues).mockReturnValue(
        plain('https://example.com/favicon.ico')
      );
      expect(read({ iconProperty: 'note.icon' }).iconImage).toBe(
        'https://example.com/favicon.ico'
      );
    });

    it('carries prose as the icon text alone', () => {
      vi.mocked(getAllPropertyValues).mockReturnValue(plain('prose'));
      expect(glyphFields(read({ iconProperty: 'note.icon' }))).toEqual({
        icon: undefined,
        iconText: 'prose',
        iconImage: undefined,
        iconSwatch: undefined,
      });
    });

    it('carries none of them for a link naming no image', () => {
      vi.mocked(getAllPropertyValues).mockReturnValue(
        plain('[[Reading list]]')
      );
      expect(glyphFields(read({ iconProperty: 'note.icon' }))).toEqual({
        icon: undefined,
        iconText: undefined,
        iconImage: undefined,
        iconSwatch: undefined,
      });
    });
  });
});

describe('file.backlinks', () => {
  /** A vault's references in the order MetadataCache.iterateAllRefs visits them (Obsidian 1.14.2): each Markdown file's frontmatter links, links and embeds, then every canvas's references. */
  const REFS: Array<[sourcePath: string, link: string]> = [
    ['A.md', 'B'],
    ['A.md', 'B#Heading'],
    ['A.md', 'sub/C'],
    ['sub/C.md', 'B'],
    ['sub/C.md', 'Missing'],
    ['B.md', 'A'],
    ['E.md', 'sub/C#^block'],
    ['D.canvas', 'B.md'],
    ['D.canvas', 'sub/C.md#^block'],
  ];

  const makeFile = (path: string): TFile => {
    const file = new TFile();
    file.path = path;
    file.name = path.split('/').pop()!;
    file.basename = file.name.replace(/\.[^.]+$/, '');
    file.stat = { ctime: 1, mtime: 2, size: 0 };
    return file;
  };

  /** An app over REFS whose getBacklinksForFile is Obsidian's own: the whole walk, each reference resolved from its source, sources keyed in first-seen order. */
  const makeVault = () => {
    const files = new Map(
      ['A.md', 'B.md', 'sub/C.md', 'D.canvas', 'E.md'].map((path) => [
        path,
        makeFile(path),
      ])
    );
    const byLinkpath = new Map<string, TFile>([
      ['A', files.get('A.md')!],
      ['B', files.get('B.md')!],
      ['B.md', files.get('B.md')!],
      ['sub/C', files.get('sub/C.md')!],
      ['sub/C.md', files.get('sub/C.md')!],
    ]);
    const app = new App();
    app.vault.getAbstractFileByPath = (path: string) => files.get(path) ?? null;
    const metadataCache = app.metadataCache as any;
    metadataCache.getFirstLinkpathDest = (linkpath: string) =>
      byLinkpath.get(linkpath) ?? null;
    metadataCache.iterateAllRefs = vi.fn(
      (callback: (sourcePath: string, ref: { link: string }) => void) => {
        for (const [sourcePath, link] of REFS) {
          callback(sourcePath, { link });
        }
      }
    );
    metadataCache.getBacklinksForFile = (file: TFile) => {
      const data = new Map<string, unknown[]>();
      metadataCache.iterateAllRefs(
        (sourcePath: string, ref: { link: string }) => {
          const target = metadataCache.getFirstLinkpathDest(
            getLinkpath(ref.link),
            sourcePath
          );
          if (target !== file) return;
          data.set(sourcePath, [...(data.get(sourcePath) ?? []), ref]);
        }
      );
      return { data };
    };
    const entries = [...files.values()].map((file) => ({
      file,
      getValue: vi.fn(),
    }));
    return { app, entries, iterateAllRefs: metadataCache.iterateAllRefs };
  };

  /** What the per-card getBacklinksForFile call gave a card: its sources' basenames in the order Obsidian reports them. */
  const perCardBacklinks = (app: App, file: TFile): string | null => {
    // Through the fake rather than the augment, which production code does not read
    const { data } = (app.metadataCache as any).getBacklinksForFile(file) as {
      data: Map<string, unknown[]>;
    };
    const sources = [...data.keys()];
    if (sources.length === 0) return null;
    const items = sources.map(
      (path) => `[[${path.replace(/\.md$/, '').split('/').pop()}]]`
    );
    return MARKER_SENTINEL + JSON.stringify({ type: 'array', items });
  };

  const transform = (app: App, entries: any[], visibleProperties: string[]) =>
    transformBasesEntries(
      app,
      entries,
      createCardDataContext(
        makeSettings({ titleProperty: '' }),
        'none',
        visibleProperties
      ),
      new WeakMap(),
      new WeakMap()
    );

  it('gives every card of a batch the answer the per-card call gave, canvas references included', () => {
    const { app, entries } = makeVault();

    const cards = transform(app, entries, ['file.backlinks']);

    cards.forEach((card, index) => {
      expect(card.properties[0].value).toBe(
        perCardBacklinks(app, entries[index].file)
      );
    });
    // B: three sources, deduplicated, in walk order with the canvas last; E: none
    expect(
      JSON.parse(
        (cards[1].properties[0].value as string).slice(MARKER_SENTINEL.length)
      ).items
    ).toEqual(['[[A]]', '[[C]]', '[[D.canvas]]']);
    expect(cards[4].properties[0].value).toBeNull();
  });

  it('walks the vault references once for a whole batch', () => {
    const { app, entries, iterateAllRefs } = makeVault();

    transform(app, entries, ['file.backlinks']);

    expect(iterateAllRefs).toHaveBeenCalledTimes(1);
  });

  it('walks nothing for a batch that shows no backlinks', () => {
    const { app, entries, iterateAllRefs } = makeVault();

    transform(app, entries, ['file.links']);

    expect(iterateAllRefs).not.toHaveBeenCalled();
  });

  // A grouped view transforms each group separately, and hands every group of one render the same context
  it('walks the vault references once for every group sharing a context', () => {
    const { app, entries, iterateAllRefs } = makeVault();
    const context = createCardDataContext(
      makeSettings({ titleProperty: '' }),
      'none',
      ['file.backlinks']
    );

    const groups = [entries.slice(0, 2), entries.slice(2)];
    const cards = groups.flatMap((group) =>
      transformBasesEntries(app, group, context, new WeakMap(), new WeakMap())
    );

    expect(iterateAllRefs).toHaveBeenCalledTimes(1);
    cards.forEach((card, index) => {
      expect(card.properties[0].value).toBe(
        perCardBacklinks(app, entries[index].file)
      );
    });
  });
});

// Both tag properties go through one reader, so its rules hold for each
describe('basesEntryToCardData — tags', () => {
  const entryWith = (values: Record<string, unknown>): any => ({
    file: { path: 'note.md', basename: 'note', stat: { ctime: 1, mtime: 2 } },
    getValue: vi.fn((id: string) => {
      const value = values[id];
      if (value instanceof Error) throw value;
      return value ?? null;
    }),
  });

  const settings = makeSettings({ titleProperty: '' });

  it('strips hashes and drops blank and non-text items from either tag property', () => {
    const card = cardDataFor(
      new App(),
      entryWith({
        'note.tags': { data: ['#a', { data: '#b' }, 3, null, ''] },
        'file.tags': { data: '#solo' },
      }),
      settings,
      'none',
      ['note.tags']
    );

    expect(card.yamlTags).toEqual(['a', 'b', '3']);
    expect(card.tags).toEqual(['solo']);
  });

  it('reads a tag property Bases throws on as empty without losing the other', () => {
    const card = cardDataFor(
      new App(),
      entryWith({
        'note.tags': new Error('null in the tags array'),
        'file.tags': { data: ['#x'] },
      }),
      settings,
      'none',
      ['file.tags']
    );

    expect(card.yamlTags).toEqual([]);
    expect(card.tags).toEqual(['x']);
  });

  it('reads neither tag property when no row or subtitle can show tags', () => {
    const entry = entryWith({ 'note.tags': { data: ['#a'] } });

    const card = cardDataFor(new App(), entry, settings, 'none', ['file.name']);

    expect(card.yamlTags).toEqual([]);
    expect(entry.getValue).not.toHaveBeenCalled();
  });
});

describe('resolveBasesProperty — image and icon values', () => {
  const entry = { file: { path: 'Note.md' } } as any;
  const cardData = {
    path: 'Note.md',
    folderPath: '',
    tags: [],
    yamlTags: [],
    ctime: 0,
    mtime: 0,
  } as any;

  /** The string `value` resolves to as the frontmatter property `favicon`. */
  const resolve = (value: unknown) => {
    vi.mocked(getBasesPropertyValue).mockReturnValueOnce(value);
    return resolveBasesProperty(
      new App(),
      'favicon',
      entry,
      cardData,
      makeSettings()
    );
  };

  const imageMarker = (reference: string, text = reference) =>
    MARKER_SENTINEL + JSON.stringify({ type: 'image', reference, text });
  const htmlMarker = (text: string) =>
    MARKER_SENTINEL + JSON.stringify({ type: 'html', text });
  const listMarker = (items: string[]) =>
    MARKER_SENTINEL + JSON.stringify({ type: 'array', items });

  it('resolves an image path to an image marker', () => {
    expect(resolve(new ImageValue('Fixtures/x/tall.png'))).toBe(
      imageMarker('Fixtures/x/tall.png')
    );
  });

  // The string branch would otherwise return it as a bare URL
  it('resolves an image URL to an image marker, not a bare URL', () => {
    const url = 'https://obsidian.md/favicon.ico';

    expect(resolve(new ImageValue(url))).toBe(imageMarker(url));
  });

  it('resolves an icon to an icon marker', () => {
    expect(resolve(new IconValue('mails'))).toBe(
      MARKER_SENTINEL +
        JSON.stringify({ type: 'icon', name: 'lucide-mails', text: 'mails' })
    );
  });

  it('resolves a list of images to an array marker of image markers', () => {
    expect(
      resolve({ data: [new ImageValue('a.png'), new ImageValue('b.png')] })
    ).toBe(listMarker([imageMarker('a.png'), imageMarker('b.png')]));
  });

  // The marker reads an item only once it is an image or icon value, so a null item reaches the existing guard
  it('resolves a list holding an image, a null and text without throwing', () => {
    expect(resolve({ data: [new ImageValue('a.png'), null, 'text'] })).toBe(
      listMarker([imageMarker('a.png'), 'text'])
    );
  });

  it('resolves an image value naming a non-image file to its text, as before', () => {
    expect(resolve(new ImageValue('note.md'))).toBe('note.md');
  });

  describe('html values', () => {
    /** The string `value` resolves to as the subtitle resolves it. */
    const resolveForSubtitle = (value: unknown) => {
      vi.mocked(getBasesPropertyValue).mockReturnValueOnce(value);
      return resolveBasesProperty(
        new App(),
        'favicon',
        entry,
        cardData,
        makeSettings(),
        undefined,
        undefined,
        false,
        true
      );
    };

    it('resolves an html value to an html marker carrying its raw HTML', () => {
      expect(resolve(new HTMLValue('<b>x</b>'))).toBe(htmlMarker('<b>x</b>'));
    });

    it('resolves html list items to html markers', () => {
      expect(
        resolve({
          data: [new HTMLValue('<b>x</b>'), new HTMLValue('<i>y</i>')],
        })
      ).toBe(listMarker([htmlMarker('<b>x</b>'), htmlMarker('<i>y</i>')]));
    });

    // Never the raw markup: an html value holding neither text nor media draws nothing
    it('resolves an html value with no text or media to nothing', () => {
      expect(resolve(new HTMLValue('<span></span>'))).toBeNull();
    });

    it('drops a list item that is an html value with no text or media', () => {
      expect(
        resolve({ data: [new HTMLValue('<button>Go</button>'), 'text'] })
      ).toBe(listMarker(['text']));
    });

    it('resolves an html value to its plain text for the subtitle', () => {
      expect(resolveForSubtitle(new HTMLValue('<b>x</b>'))).toBe('x');
    });

    it('resolves html list items to their plain text for the subtitle', () => {
      expect(
        resolveForSubtitle({
          data: [new HTMLValue('<b>x</b>'), new HTMLValue('<img src="a.png">')],
        })
      ).toBe(listMarker(['x']));
    });

    it("resolves an html value with no text to '' for the subtitle", () => {
      expect(resolveForSubtitle(new HTMLValue('<img src="a.png">'))).toBe('');
    });
  });

  // A note's plain text shaped like a marker, from a clipper or an import, must show as typed
  describe('marker sentinel in note text', () => {
    it.each([
      ['a string', { data: `${MARKER_SENTINEL}{"type":"html","text":"x"}` }],
      ['a string in .data', { data: `a${MARKER_SENTINEL}b` }],
    ])('strips every sentinel from %s', (_label, value) => {
      expect(resolve(value)).not.toContain(MARKER_SENTINEL);
    });

    it('strips the sentinel from list items, raw and on .data', () => {
      const shaped = `${MARKER_SENTINEL}{"type":"image","reference":"a.png","text":"a"}`;

      expect(resolve({ data: [shaped, { data: shaped }] })).toBe(
        listMarker([shaped.slice(1), shaped.slice(1)])
      );
    });

    it('leaves a marker-shaped string without the sentinel as typed', () => {
      expect(resolve({ data: '{"type":"html","text":"x"}' })).toBe(
        '{"type":"html","text":"x"}'
      );
    });
  });
});

describe('basesEntryToCardData — html subtitle', () => {
  const entry = {
    file: { path: 'Note.md', basename: 'Note', stat: { ctime: 1, mtime: 2 } },
    getValue: vi.fn(),
  } as any;

  /** The card's subtitle with `values` keyed by property name. */
  const subtitleOf = (values: Record<string, unknown>, subtitle: string) => {
    vi.mocked(getBasesPropertyValue).mockImplementation(
      (_app, _entry, name) => values[name] ?? null
    );
    return cardDataFor(
      new App(),
      entry,
      makeSettings({ titleProperty: '', subtitleProperty: subtitle }),
      'none',
      []
    ).subtitle;
  };

  it('shows an html value as its plain text', () => {
    expect(subtitleOf({ a: new HTMLValue('<b>Dune</b>') }, 'a')).toBe('Dune');
  });

  it('falls through to the next subtitle property when an html value holds no text', () => {
    expect(
      subtitleOf(
        { a: new HTMLValue('<img src="a.png">'), b: { data: 'Next' } },
        'a, b'
      )
    ).toBe('Next');
  });
});

describe('URL values drawn from other data', () => {
  const entry = {
    file: { path: 'Note.md', basename: 'Note', stat: { ctime: 1, mtime: 2 } },
    getValue: vi.fn(),
  } as any;
  const cardData = {
    path: 'Note.md',
    folderPath: '',
    tags: [],
    yamlTags: [],
    ctime: 0,
    mtime: 0,
  } as any;
  const listMarker = (items: string[]) =>
    MARKER_SENTINEL + JSON.stringify({ type: 'array', items });
  const webLink = () =>
    new PlaceholderUrlValue(
      placeholderAddress(1),
      'https://obsidian.md',
      'Obsidian'
    );

  /** The string `value` resolves to as the frontmatter property `site`. */
  const resolve = (value: unknown) => {
    vi.mocked(getBasesPropertyValue).mockReturnValueOnce(value);
    return resolveBasesProperty(
      new App(),
      'site',
      entry,
      cardData,
      makeSettings()
    );
  };

  /** The card `values`, keyed by property name, make under `settings`. */
  const cardOf = (
    values: Record<string, unknown>,
    settings: Record<string, unknown>
  ) => {
    vi.mocked(getBasesPropertyValue).mockImplementation(
      (_app, _entry, name) => values[name] ?? null
    );
    vi.mocked(getFirstBasesPropertyValue).mockImplementation(
      (_app, _entry, names) => values[names[0]] ?? null
    );
    return cardDataFor(
      new App(),
      entry,
      makeSettings({ titleProperty: '', ...settings }),
      'none',
      []
    );
  };

  afterEach(() => {
    vi.mocked(getBasesPropertyValue).mockReset();
    vi.mocked(getFirstBasesPropertyValue).mockReset();
  });

  it('resolves a row to the link the value draws, not its placeholder data', () => {
    expect(resolve(webLink())).toBe('[Obsidian](<https://obsidian.md>)');
  });

  it('resolves a URL value drawn as its own address to that address', () => {
    expect(resolve(new UrlValue('https://obsidian.md'))).toBe(
      'https://obsidian.md'
    );
  });

  it('resolves each raw placeholder in a list to the link its value draws', () => {
    const list = placeholderList([
      { url: 'https://obsidian.md', caption: 'A' },
      { url: 'https://obsidian.md/help', caption: 'B' },
    ]);

    expect(resolve(list)).toBe(
      listMarker([
        '[A](<https://obsidian.md>)',
        '[B](<https://obsidian.md/help>)',
      ])
    );
  });

  it('keeps raw text in a list as written', () => {
    expect(resolve(new ListValue(['[[note]]', 'plain']))).toBe(
      listMarker(['[[note]]', 'plain'])
    );
  });

  it('shows the drawn link in the subtitle', () => {
    expect(
      cardOf({ site: webLink() }, { subtitleProperty: 'site' }).subtitle
    ).toBe('[Obsidian](<https://obsidian.md>)');
  });

  it('points the URL button at the drawn address', () => {
    const card = cardOf({ site: webLink() }, { urlProperty: 'site' });

    expect(card.urlValue).toBe('https://obsidian.md');
    expect(card.hasValidUrl).toBe(true);
  });

  it('points the URL button at the first raw address of a list as drawn', () => {
    const list = placeholderList([
      { url: 'https://obsidian.md/help', caption: 'Help' },
    ]);

    expect(cardOf({ site: list }, { urlProperty: 'site' }).urlValue).toBe(
      'https://obsidian.md/help'
    );
  });

  // A row reading the list first turns its raw items into URL values in place, and Bases hands the same list to the URL button
  it('points the URL button at the first address of a list a row has already read', () => {
    const list = new ListValue([
      new UrlValue('https://obsidian.md/help'),
      'https://obsidian.md',
    ]);

    expect(cardOf({ site: list }, { urlProperty: 'site' }).urlValue).toBe(
      'https://obsidian.md/help'
    );
  });

  it('skips a list item that names no address for the URL button', () => {
    const list = new ListValue([null, 'https://obsidian.md']);

    expect(cardOf({ site: list }, { urlProperty: 'site' }).urlValue).toBe(
      'https://obsidian.md'
    );
  });

  // A formula's list holds its text items as values, which a note's list holds as raw text
  it('points the URL button at a text value in a formula list', () => {
    const list = new ListValue([new StringValue('https://obsidian.md')]);

    expect(cardOf({ site: list }, { urlProperty: 'site' }).urlValue).toBe(
      'https://obsidian.md'
    );
  });

  it('titles the card with the drawn address', () => {
    expect(cardOf({ site: webLink() }, { titleProperty: 'site' }).title).toBe(
      'https://obsidian.md'
    );
  });
});
