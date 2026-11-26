import { vi } from 'vitest';
import {
  smartTimestampForTitlePair,
  basesEntryToCardData,
  createCardDataContext,
  transformBasesEntries,
  resolveBasesProperty,
  applySmartTimestamp,
} from '../../src/core/data-transform';

import { App, IconValue, ImageValue, TFile, getLinkpath } from 'obsidian';
import type { ImageOutcome } from '../../src/types';
import {
  getAllPropertyValueStrings,
  getBasesPropertyValue,
  getFirstBasesPropertyValue,
} from '../../src/core/property-extraction';
import { toDisplayName } from '../../src/core/property-display';

// The shared mock has no getLinkpath; this is Obsidian's own (app.js 1.14.2), which both the backlink index and getBacklinksForFile resolve links through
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
    getAllPropertyValueStrings: vi.fn(() => []),
  };
});
vi.mock('../../src/core/render-utils', () => ({
  formatTimestamp: vi.fn((ts: number) =>
    ts != null ? `formatted-${ts}` : null
  ),
  extractTimestamp: vi.fn(() => null),
  isBasesDateValue: vi.fn(() => false),
  isTimestampProperty: vi.fn(() => false),
}));

// Real implementations for the pure property-display helpers smart-timestamp
// matching relies on — shared by every smart timestamp suite, which each ran an
// identical copy of this setup before it was hoisted here.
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
    smartTimestamp: true,
    createdTimeProperty: '',
    modifiedTimeProperty: '',
    ...overrides,
  } as any;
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
      smartTimestamp: false,
      createdTimeProperty: '',
      modifiedTimeProperty: '',
      showNoteContent: true,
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

    it('should join an array-valued title with commas', async () => {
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
        { ...mockSettings, titleProperty: 'authors' },
        'alphabetical',
        []
      );

      expect(result.title).toBe('Alpha, Beta, Gamma');
    });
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
        smartTimestamp: false,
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

    it('splits every list and resolves the swap into the row and subtitle lists', () => {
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
      // The rows name neither timestamp, so the subtitle's created time swaps to the sorted one
      expect(context.subtitleProperties).toEqual(['file.mtime', 'note.author']);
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
    it('prints the file timestamps under a swapped row and subtitle when both fields are empty', () => {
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
      expect(byCreated.subtitle).toBe('formatted-1');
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
            hasImage: true,
            color: null,
            icon: null,
            emoji: null,
          },
        ],
        [
          mockEntries[1].file,
          {
            images: 'img2.png',
            hasImage: false,
            color: null,
            icon: null,
            emoji: null,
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
  });

  describe('resolveBasesProperty', () => {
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

        expect(result).toBe('{"type":"checkbox","checked":true}');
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

        expect(result).toBe('{"type":"checkbox","checked":false}');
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

        expect(result).toBe('{"type":"checkbox","indeterminate":true}');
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

    describe('date-typed values (Bases)', () => {
      it('should use styled formatting for a property isTimestampProperty recognises', async () => {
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

    it('should return props unchanged when smartTimestamp is false', () => {
      const props = ['created time'];
      const result = applySmartTimestamp(
        props,
        'modified time-desc',
        makeSettings({ smartTimestamp: false })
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

describe('basesEntryToCardData — colour overrides', () => {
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

  /** Only the colour settings matter here; everything else stays inert. */
  const settings = (over: Record<string, unknown> = {}): any => ({
    titleProperty: '',
    subtitleProperty: '',
    titleColor: 'normal',
    titleColorProperty: '',
    cardBackgroundColor: 'flat',
    cardBackgroundColorProperty: '',
    smartTimestamp: false,
    ...over,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getAllPropertyValueStrings).mockReturnValue([]);
    // The default stub in tests/setup.ts rejects everything. Values are unique
    // per test because isCssColor memoises its verdict per string.
    (globalThis as any).CSS = {
      supports: (_prop: string, value: string) => value.startsWith('#'),
    };
  });

  it('carries the override when the dropdown reads property and the value is a colour', () => {
    vi.mocked(getAllPropertyValueStrings).mockReturnValue(['#111111']);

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

  it('carries nothing when the property value is not a colour', () => {
    vi.mocked(getAllPropertyValueStrings).mockReturnValue(['not a colour']);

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
    vi.mocked(getAllPropertyValueStrings).mockReturnValue(['#222222']);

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
    expect(getAllPropertyValueStrings).not.toHaveBeenCalled();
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
    expect(getAllPropertyValueStrings).not.toHaveBeenCalled();
  });

  it('reads each setting from its own property', () => {
    vi.mocked(getAllPropertyValueStrings).mockImplementation(
      (_app, _entry, propertyString) =>
        propertyString === 'note.ink' ? ['#333333'] : ['#444444']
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
    vi.mocked(getAllPropertyValueStrings).mockReturnValue(['#555555']);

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
    expect(getAllPropertyValueStrings).toHaveBeenCalledTimes(1);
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
    smartTimestamp: false,
    ...over,
  });

  const read = (over: Record<string, unknown>) =>
    cardDataFor(app, entry, settings(over), '', []);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getAllPropertyValueStrings).mockReturnValue([]);
  });

  it('resolves a bare name to the registered id', () => {
    vi.mocked(getAllPropertyValueStrings).mockReturnValue(['mails']);
    expect(read({ iconProperty: 'note.icon' }).icon).toBe('lucide-mails');
  });

  it('accepts the prefixed form', () => {
    vi.mocked(getAllPropertyValueStrings).mockReturnValue(['lucide-star']);
    expect(read({ iconProperty: 'note.icon' }).icon).toBe('lucide-star');
  });

  it('carries nothing when no property is chosen', () => {
    vi.mocked(getAllPropertyValueStrings).mockReturnValue(['mails']);
    expect(read({ iconProperty: '' }).icon).toBeUndefined();
    expect(getAllPropertyValueStrings).not.toHaveBeenCalled();
  });

  it('carries nothing when the value names no icon', () => {
    vi.mocked(getAllPropertyValueStrings).mockReturnValue(['prose']);
    expect(read({ iconProperty: 'note.icon' }).icon).toBeUndefined();
  });

  it('carries nothing when the property is empty', () => {
    vi.mocked(getAllPropertyValueStrings).mockReturnValue(['', '  ']);
    expect(read({ iconProperty: 'note.icon' }).icon).toBeUndefined();
  });

  it('judges a list on its first non-empty entry', () => {
    vi.mocked(getAllPropertyValueStrings).mockReturnValue([
      '',
      'mails',
      'star',
    ]);
    expect(read({ iconProperty: 'note.icon' }).icon).toBe('lucide-mails');
  });

  // Matches the colour path exactly — walking on to the first VALID entry would
  // make the two disagree on the same data.
  it('carries nothing when the first non-empty entry is prose', () => {
    vi.mocked(getAllPropertyValueStrings).mockReturnValue(['prose', 'mails']);
    expect(read({ iconProperty: 'note.icon' }).icon).toBeUndefined();
  });

  describe('emoji', () => {
    it('resolves an emoji to the emoji field', () => {
      vi.mocked(getAllPropertyValueStrings).mockReturnValue(['🎉']);
      expect(read({ iconProperty: 'note.icon' }).emoji).toBe('🎉');
    });

    // The value stored is the normalised form, so the title shows an emoji
    // heart rather than a monochrome text glyph
    it('stores the normalised form of a bare glyph', () => {
      vi.mocked(getAllPropertyValueStrings).mockReturnValue(['❤']);
      expect(read({ iconProperty: 'note.icon' }).emoji).toBe('❤️');
    });

    // The two markers are different elements, so a card carrying both would
    // render two of them
    it('never carries both an icon and an emoji', () => {
      vi.mocked(getAllPropertyValueStrings).mockReturnValue(['mails']);
      const iconCard = read({ iconProperty: 'note.icon' });
      expect(iconCard.icon).toBe('lucide-mails');
      expect(iconCard.emoji).toBeUndefined();

      vi.mocked(getAllPropertyValueStrings).mockReturnValue(['🎉']);
      const emojiCard = read({ iconProperty: 'note.icon' });
      expect(emojiCard.emoji).toBe('🎉');
      expect(emojiCard.icon).toBeUndefined();
    });

    it('carries nothing when text is mixed with an emoji', () => {
      vi.mocked(getAllPropertyValueStrings).mockReturnValue(['hi 🎉']);
      const card = read({ iconProperty: 'note.icon' });
      expect(card.emoji).toBeUndefined();
      expect(card.icon).toBeUndefined();
    });
  });

  describe('image', () => {
    /** The three Icon property fields, so each case states all of them at once. */
    const glyphFields = (card: {
      icon?: string;
      emoji?: string;
      iconImage?: string;
    }) => ({
      icon: card.icon,
      emoji: card.emoji,
      iconImage: card.iconImage,
    });

    it('carries a png link as the image reference alone', () => {
      vi.mocked(getAllPropertyValueStrings).mockReturnValue([
        '[[icons/x.png]]',
      ]);
      expect(glyphFields(read({ iconProperty: 'note.icon' }))).toEqual({
        icon: undefined,
        emoji: undefined,
        iconImage: 'icons/x.png',
      });
    });

    it('still resolves a Lucide name to the icon', () => {
      vi.mocked(getAllPropertyValueStrings).mockReturnValue(['mails']);
      expect(glyphFields(read({ iconProperty: 'note.icon' }))).toEqual({
        icon: 'lucide-mails',
        emoji: undefined,
        iconImage: undefined,
      });
    });

    it('still resolves an emoji to the emoji', () => {
      vi.mocked(getAllPropertyValueStrings).mockReturnValue(['🎉']);
      expect(glyphFields(read({ iconProperty: 'note.icon' }))).toEqual({
        icon: undefined,
        emoji: '🎉',
        iconImage: undefined,
      });
    });

    it('carries an https URL as the image reference', () => {
      vi.mocked(getAllPropertyValueStrings).mockReturnValue([
        'https://example.com/favicon.ico',
      ]);
      expect(read({ iconProperty: 'note.icon' }).iconImage).toBe(
        'https://example.com/favicon.ico'
      );
    });

    it('carries none of the three for prose', () => {
      vi.mocked(getAllPropertyValueStrings).mockReturnValue(['prose']);
      expect(glyphFields(read({ iconProperty: 'note.icon' }))).toEqual({
        icon: undefined,
        emoji: undefined,
        iconImage: undefined,
      });
    });
  });
});

describe('smartTimestampForTitlePair', () => {
  const settings = {
    smartTimestamp: true,
    createdTimeProperty: '',
    modifiedTimeProperty: '',
  } as never;

  it('substitutes the title when only one timestamp is named', () => {
    const r = smartTimestampForTitlePair(
      'created time',
      'note.author',
      'modified time-desc',
      settings
    );
    expect(r.titleProperty).toBe('file.mtime');
    expect(r.subtitleProperty).toBe('note.author');
  });

  it('substitutes a file.mtime title with file.ctime when both fields are empty', () => {
    const r = smartTimestampForTitlePair(
      'file.mtime',
      'note.author',
      'created time-asc',
      settings
    );
    expect(r.titleProperty).toBe('file.ctime');
    expect(r.subtitleProperty).toBe('note.author');
  });

  it('substitutes onto the custom properties when both fields name them', () => {
    const r = smartTimestampForTitlePair(
      'note.made',
      'file.name',
      'touched-desc',
      {
        smartTimestamp: true,
        createdTimeProperty: 'made',
        modifiedTimeProperty: 'touched',
      } as never
    );
    expect(r.titleProperty).toBe('touched');
    expect(r.subtitleProperty).toBe('file.name');
  });

  it('leaves BOTH alone when the pair already names both timestamps', () => {
    const r = smartTimestampForTitlePair(
      'created time',
      'modified time',
      'modified time-desc',
      settings
    );
    expect(r.titleProperty).toBe('created time');
    expect(r.subtitleProperty).toBe('modified time');
  });

  it('leaves both alone in the mirrored pairing too', () => {
    const r = smartTimestampForTitlePair(
      'modified time',
      'created time',
      'created time-asc',
      settings
    );
    expect(r.titleProperty).toBe('modified time');
    expect(r.subtitleProperty).toBe('created time');
  });

  it('substitutes the subtitle when the title is not a timestamp', () => {
    const r = smartTimestampForTitlePair(
      'file.name',
      'created time',
      'modified time-desc',
      settings
    );
    expect(r.titleProperty).toBe('file.name');
    expect(r.subtitleProperty).toBe('file.mtime');
  });

  it('never returns the same property for both', () => {
    for (const [t, sub, sort] of [
      ['created time', 'modified time', 'modified time-desc'],
      ['modified time', 'created time', 'created time-desc'],
      ['created time', 'modified time', 'created time-asc'],
    ] as const) {
      const r = smartTimestampForTitlePair(t, sub, sort, settings);
      expect(r.titleProperty).not.toBe(r.subtitleProperty);
    }
  });

  it('resolves the swap once for the pair', () => {
    const callsBefore = vi.mocked(toDisplayName).mock.calls.length;

    smartTimestampForTitlePair(
      'created time',
      'note.author',
      'modified time-desc',
      settings
    );

    // One resolution reads each timestamp's display form once
    expect(vi.mocked(toDisplayName).mock.calls.length - callsBefore).toBe(2);
  });
});

// getBacklinksForFile walks every reference in the vault on each call, so reading it per card cost one whole-vault walk per card
describe('file.backlinks', () => {
  /** A vault's references in the order MetadataCache.iterateAllRefs walks them (app.js 1.14.2): each Markdown file's frontmatter links, links and embeds, then every canvas's references. */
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
    // Through the fake rather than the augment, which production code no longer reads
    const { data } = (app.metadataCache as any).getBacklinksForFile(file) as {
      data: Map<string, unknown[]>;
    };
    const sources = [...data.keys()];
    if (sources.length === 0) return null;
    const items = sources.map(
      (path) => `[[${path.replace(/\.md$/, '').split('/').pop()}]]`
    );
    return JSON.stringify({ type: 'array', items });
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
    expect(JSON.parse(cards[1].properties[0].value as string).items).toEqual([
      '[[A]]',
      '[[C]]',
      '[[D.canvas]]',
    ]);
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
    JSON.stringify({ type: 'image', reference, text });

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
      JSON.stringify({ type: 'icon', name: 'lucide-mails', text: 'mails' })
    );
  });

  it('resolves a list of images to an array marker of image markers', () => {
    expect(
      resolve({ data: [new ImageValue('a.png'), new ImageValue('b.png')] })
    ).toBe(
      JSON.stringify({
        type: 'array',
        items: [imageMarker('a.png'), imageMarker('b.png')],
      })
    );
  });

  // The marker reads an item only once it is an image or icon value, so a null item reaches the existing guard
  it('resolves a list holding an image, a null and text without throwing', () => {
    expect(resolve({ data: [new ImageValue('a.png'), null, 'text'] })).toBe(
      JSON.stringify({ type: 'array', items: [imageMarker('a.png'), 'text'] })
    );
  });

  it('resolves an image value naming a non-image file to its text, as before', () => {
    expect(resolve(new ImageValue('note.md'))).toBe('note.md');
  });
});
