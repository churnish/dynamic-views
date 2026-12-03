import { vi } from 'vitest';
import type { BasesEntry } from 'obsidian';
import type { ResolvedSettings } from '../../src/types';
import {
  processGroups,
  serializeGroupKey,
  getSortMethod,
  setupBasesSwipePrevention,
  sidebarSwipeGuardApplies,
  setupIndicatorRestoreTriggers,
  getTopmostVisibleGroupIndex,
  scrollToGroupIndex,
  loadContentForEntries,
} from '../../src/bases/utils';
import {
  claimIndicator,
  restoreActiveIndicator,
} from '../../src/core/multi-image/icon';
import { SCROLL_THROTTLE_MS } from '../../src/core/constants';
import { resolveCardTitle } from '../../src/core/data-transform';
import { getBasesPropertyValue } from '../../src/core/property-extraction';
import { loadTextPreviewsForEntries } from '../../src/core/content-loader';
import { extractTimestamp } from '../../src/core/render-utils';
import { App, TFile } from 'obsidian';

// Mock utils.ts's content-loading and navigation imports — the loadContentForEntries suite drives the loader mocks directly
vi.mock('../../src/core/data-transform', () => ({
  resolveTimestampProperty: vi.fn(),
  resolveCardTitle: vi.fn(() => ''),
}));
vi.mock('../../src/core/property-extraction', () => ({
  getBasesPropertyValue: vi.fn(),
  getAllPropertyValues: vi.fn(),
}));
vi.mock('../../src/core/content-loader', () => ({
  loadTextPreviewsForEntries: vi.fn(),
  loadImagesForEntries: vi.fn(),
}));
vi.mock('../../src/core/render-utils', async (importOriginal) => ({
  // Real: the text preview's list join reads it, and a stub would decide the separator the suites assert
  resolveListSeparator: (
    await importOriginal<typeof import('../../src/core/render-utils')>()
  ).resolveListSeparator,
  extractTimestamp: vi.fn(() => null),
  formatTimestamp: vi.fn((ts: number) => `formatted-${ts}`),
  isTimestampProperty: vi.fn(() => false),
}));
vi.mock('../../src/core/notebook-navigator', () => ({
  shouldUseNotebookNavigator: vi.fn(),
  navigateToFolderInNotebookNavigator: vi.fn(),
  openTagSearch: vi.fn(),
}));

describe('serializeGroupKey', () => {
  describe('primitives', () => {
    it('should return undefined for null', () => {
      expect(serializeGroupKey(null)).toBeUndefined();
    });

    it('should return undefined for undefined', () => {
      expect(serializeGroupKey(undefined)).toBeUndefined();
    });

    it('should return string as-is', () => {
      expect(serializeGroupKey('test')).toBe('test');
      expect(serializeGroupKey('')).toBe('');
      expect(serializeGroupKey('hello world')).toBe('hello world');
    });

    it('should convert number to string', () => {
      expect(serializeGroupKey(123)).toBe('123');
      expect(serializeGroupKey(0)).toBe('0');
      expect(serializeGroupKey(-42)).toBe('-42');
      expect(serializeGroupKey(3.14)).toBe('3.14');
    });

    it('should convert boolean to string', () => {
      expect(serializeGroupKey(true)).toBe('true');
      expect(serializeGroupKey(false)).toBe('false');
    });
  });

  describe('Bases Value objects with .data', () => {
    it('should extract string from .data', () => {
      expect(serializeGroupKey({ icon: '📁', data: 'folder' })).toBe('folder');
      expect(serializeGroupKey({ data: 'value' })).toBe('value');
    });

    it('should extract number from .data and convert to string', () => {
      expect(serializeGroupKey({ icon: '🔢', data: 462 })).toBe('462');
      expect(serializeGroupKey({ data: 0 })).toBe('0');
      expect(serializeGroupKey({ data: -1 })).toBe('-1');
    });

    it('should extract boolean from .data and convert to string', () => {
      expect(serializeGroupKey({ icon: '✓', data: true })).toBe('true');
      expect(serializeGroupKey({ data: false })).toBe('false');
    });

    it('should return undefined for null .data', () => {
      expect(serializeGroupKey({ icon: '❌', data: null })).toBeUndefined();
    });

    it('should return undefined for undefined .data', () => {
      expect(
        serializeGroupKey({ icon: '❌', data: undefined })
      ).toBeUndefined();
    });

    it('should handle empty string in .data', () => {
      expect(serializeGroupKey({ data: '' })).toBe('');
    });

    it('should return undefined for empty arrays in .data', () => {
      expect(serializeGroupKey({ data: [] })).toBeUndefined();
    });

    it('should join primitive arrays in .data with comma separator', () => {
      const result = serializeGroupKey({ data: [1, 2, 3] });
      expect(result).toBe('1, 2, 3');
    });

    it('should stringify nested objects in .data', () => {
      const result = serializeGroupKey({ data: { nested: 'value' } });
      expect(result).toBe('{"nested":"value"}');
    });
  });

  describe('Bases date Value objects', () => {
    it('should format Date object to ISO string', () => {
      const date = new Date('2024-06-15T10:30:00Z');
      const result = serializeGroupKey({ date });
      expect(result).toBe('2024-06-15T10:30:00.000Z');
    });

    it('should format Date object with additional properties to ISO string', () => {
      // Additional properties like `time` are ignored - only .date matters
      const date = new Date('2024-06-15T00:00:00Z');
      const result = serializeGroupKey({ date, time: false, extra: 'ignored' });
      expect(result).toBe('2024-06-15T00:00:00.000Z');
    });
  });

  describe('plain objects and arrays', () => {
    it('should stringify plain objects', () => {
      expect(serializeGroupKey({ key: 'value' })).toBe('{"key":"value"}');
    });

    it('should return undefined for empty arrays', () => {
      expect(serializeGroupKey([])).toBeUndefined();
    });

    it('should join string arrays with comma separator', () => {
      expect(serializeGroupKey(['a', 'b', 'c'])).toBe('a, b, c');
    });

    it('should join number arrays with comma separator', () => {
      expect(serializeGroupKey([1, 2, 3])).toBe('1, 2, 3');
    });

    it('should extract .data from arrays of Bases Value objects (tags)', () => {
      const tags = [
        { icon: 'lucide-text', data: '#tag1' },
        { icon: 'lucide-text', data: '#tag2' },
      ];
      expect(serializeGroupKey(tags)).toBe('#tag1, #tag2');
    });
  });

  describe('edge cases', () => {
    it('should handle circular references gracefully', () => {
      const obj: Record<string, unknown> = {};
      obj.self = obj;
      const result = serializeGroupKey(obj);
      expect(result).toMatch(/^\[object:/);
    });

    it('should not confuse regular objects with .data as Bases Values', () => {
      // Object with .data that contains null should return undefined
      expect(serializeGroupKey({ data: null })).toBeUndefined();
      // Object with .data that contains a value should extract it
      expect(serializeGroupKey({ data: 'extracted' })).toBe('extracted');
    });

    it('should handle mixed primitive types in arrays', () => {
      expect(serializeGroupKey([1, 'two', true])).toBe('1, two, true');
    });

    it('should recursively process nested .data properties', () => {
      expect(serializeGroupKey({ data: { data: 'nested' } })).toBe('nested');
    });

    it('should convert NaN to string', () => {
      expect(serializeGroupKey(NaN)).toBe('NaN');
    });

    it('should convert Infinity to string', () => {
      expect(serializeGroupKey(Infinity)).toBe('Infinity');
    });

    it('should handle arrays with null elements', () => {
      // Arrays with null stringify to JSON
      expect(serializeGroupKey([1, null, 3])).toBe('[1,null,3]');
    });
  });
});

describe('getSortMethod', () => {
  it("should return 'property-direction' string from sort config", () => {
    const config = {
      getSort: () => [{ property: 'file.mtime', direction: 'DESC' }],
      getDisplayName: (p: string) => p,
    };
    expect(getSortMethod(config)).toBe('file.mtime-desc');
  });

  it("should return 'none' when getSort() returns null", () => {
    const config = {
      getSort: () => null,
      getDisplayName: (p: string) => p,
    };
    expect(getSortMethod(config)).toBe('none');
  });

  it("should return 'none' when getSort() returns empty array", () => {
    const config = {
      getSort: () => [],
      getDisplayName: (p: string) => p,
    };
    expect(getSortMethod(config)).toBe('none');
  });

  // A display name follows the app language, so a translated label must not leak into the sort string
  it('uses the property id, not its display name', () => {
    const config = {
      getSort: () => [{ property: 'file.mtime', direction: 'DESC' }],
      getDisplayName: (p: string) =>
        p === 'file.mtime' ? 'дата изменения' : p,
    };
    expect(getSortMethod(config)).toBe('file.mtime-desc');
  });
});

describe('setupBasesSwipePrevention', () => {
  /** Create a minimal mock App with isMobile */
  function createMockApp(isMobile: boolean) {
    return { isMobile } as unknown as Parameters<
      typeof setupBasesSwipePrevention
    >[1];
  }

  /** Create a minimal mock PluginSettings with disableSidebarSwipe */
  function createMockPluginSettings(disableSidebarSwipe: boolean) {
    return { disableSidebarSwipe } as unknown as Parameters<
      typeof setupBasesSwipePrevention
    >[2];
  }

  it('should set data-ignore-swipe when mobile + enabled', () => {
    const container = document.createElement('div');
    setupBasesSwipePrevention(
      container,
      createMockApp(true),
      createMockPluginSettings(true)
    );
    expect(container.dataset.ignoreSwipe).toBe('true');
  });

  it('should NOT set data-ignore-swipe when desktop', () => {
    const container = document.createElement('div');
    setupBasesSwipePrevention(
      container,
      createMockApp(false),
      createMockPluginSettings(true)
    );
    expect(container.dataset.ignoreSwipe).toBeUndefined();
  });

  it('should remove existing data-ignore-swipe when disabled', () => {
    const container = document.createElement('div');
    container.dataset.ignoreSwipe = 'true';

    setupBasesSwipePrevention(
      container,
      createMockApp(true),
      createMockPluginSettings(false)
    );
    expect(container.dataset.ignoreSwipe).toBeUndefined();
  });

  it('should remove existing data-ignore-swipe when switching from mobile to desktop', () => {
    const container = document.createElement('div');
    container.dataset.ignoreSwipe = 'true';

    setupBasesSwipePrevention(
      container,
      createMockApp(false),
      createMockPluginSettings(true)
    );
    expect(container.dataset.ignoreSwipe).toBeUndefined();
  });
});

/** jsdom does no layout, so every rect is zeros unless stubbed. */
function stubRectTop(el: HTMLElement, top: () => number): void {
  el.getBoundingClientRect = () => ({ top: top() }) as unknown as DOMRect;
}

/** Mirrors the real nesting — `.dynamic-views` > `.dynamic-views-grid` > sections.
 *  A flat stub would pass even against a `:scope >` query. The pane sits at viewport
 *  y=0, so each section reports its absolute top minus the current scroll. */
function buildGroupedView(
  sectionTops: number[],
  grouped = true
): { scrollEl: HTMLElement; container: HTMLElement } {
  const scrollEl = document.createElement('div');
  scrollEl.className = 'bases-view';
  stubRectTop(scrollEl, () => 0);

  const container = document.createElement('div');
  container.className = 'dynamic-views dynamic-views-bases-container';
  if (grouped) container.classList.add('is-grouped');
  scrollEl.appendChild(container);

  const layout = document.createElement('div');
  layout.className = 'dynamic-views-grid';
  container.appendChild(layout);

  for (const top of sectionTops) {
    const section = document.createElement('div');
    section.className = 'dynamic-views-group-section';
    stubRectTop(section, () => top - scrollEl.scrollTop);
    layout.appendChild(section);
  }

  return { scrollEl, container };
}

describe('getTopmostVisibleGroupIndex', () => {
  it('returns null when the container is not grouped', () => {
    const { scrollEl, container } = buildGroupedView([0, 1000], false);
    expect(getTopmostVisibleGroupIndex(scrollEl, container)).toBeNull();
  });

  it('returns null when a grouped container has no sections', () => {
    const { scrollEl, container } = buildGroupedView([]);
    expect(getTopmostVisibleGroupIndex(scrollEl, container)).toBeNull();
  });

  it('returns 0 when the pane is at the top', () => {
    const { scrollEl, container } = buildGroupedView([0, 1000, 2000]);
    scrollEl.scrollTop = 0;
    expect(getTopmostVisibleGroupIndex(scrollEl, container)).toBe(0);
  });

  it('returns 1 when the pane is scrolled into the second section', () => {
    const { scrollEl, container } = buildGroupedView([0, 1000, 2000]);
    scrollEl.scrollTop = 1200;
    expect(getTopmostVisibleGroupIndex(scrollEl, container)).toBe(1);
  });

  it('returns the last index when the pane is past the last section top', () => {
    const { scrollEl, container } = buildGroupedView([0, 1000, 2000]);
    scrollEl.scrollTop = 2500;
    expect(getTopmostVisibleGroupIndex(scrollEl, container)).toBe(2);
  });

  it('falls back to 0 when the pane sits above the first section top', () => {
    const { scrollEl, container } = buildGroupedView([40, 1000]);
    scrollEl.scrollTop = 0;
    expect(getTopmostVisibleGroupIndex(scrollEl, container)).toBe(0);
  });
});

describe('scrollToGroupIndex', () => {
  it('scrolls to the absolute top of a section in range', () => {
    const { scrollEl, container } = buildGroupedView([12, 1000, 2000]);
    scrollEl.scrollTop = 500;
    scrollToGroupIndex(scrollEl, container, 2);
    expect(scrollEl.scrollTop).toBe(2000);
  });

  it('leaves scrollTop untouched for an out-of-range index', () => {
    const { scrollEl, container } = buildGroupedView([12, 1000]);
    scrollEl.scrollTop = 500;
    scrollToGroupIndex(scrollEl, container, 5);
    expect(scrollEl.scrollTop).toBe(500);
  });
});

describe('processGroups', () => {
  interface StubGroup {
    entries: BasesEntry[];
    hasKey(): boolean;
    key?: unknown;
  }

  const makeFile = (path: string) => ({ path }) as TFile;
  const makeEntry = (file: TFile) => ({ file }) as BasesEntry;
  const makeGroup = (entries: BasesEntry[]): StubGroup => ({
    entries,
    hasKey: () => false,
  });

  const pathsOf = (result: Array<{ entries: BasesEntry[] }>) =>
    result[0].entries.map((e) => e.file.path);

  it('leaves entry order alone when the view is not shuffled', () => {
    const [a, b, c] = ['a.md', 'b.md', 'c.md'].map(makeFile);
    const group = makeGroup([a, b, c].map(makeEntry));

    const result = processGroups([group], false, [c, b, a]);

    expect(pathsOf(result)).toEqual(['a.md', 'b.md', 'c.md']);
  });

  it('orders entries by the position of their file in the shuffle', () => {
    const [a, b, c] = ['a.md', 'b.md', 'c.md'].map(makeFile);
    const group = makeGroup([a, b, c].map(makeEntry));

    const result = processGroups([group], true, [c, a, b]);

    expect(pathsOf(result)).toEqual(['c.md', 'a.md', 'b.md']);
  });

  it('keeps a file in its slot after a rename mutates its path', () => {
    const [a, b] = ['a.md', 'b.md'].map(makeFile);
    const group = makeGroup([a, b].map(makeEntry));
    const order = [b, a];

    // Obsidian mutates TFile.path in place rather than replacing the object
    b.path = 'renamed.md';

    const result = processGroups([group], true, order);

    expect(pathsOf(result)).toEqual(['renamed.md', 'a.md']);
  });

  it('sorts a file missing from the shuffle to the end', () => {
    const [a, b, c] = ['a.md', 'b.md', 'c.md'].map(makeFile);
    const group = makeGroup([a, b, c].map(makeEntry));

    const result = processGroups([group], true, [c, a]);

    expect(pathsOf(result)).toEqual(['c.md', 'a.md', 'b.md']);
  });

  it('sorts a different file at a vacated path to the end rather than inheriting the slot', () => {
    const original = makeFile('note.md');
    const replacement = makeFile('note.md');
    const other = makeFile('other.md');
    const group = makeGroup([replacement, other].map(makeEntry));

    // The shuffle still names the file that used to live at note.md
    const result = processGroups([group], true, [original, other]);

    expect(result[0].entries.map((e) => e.file)).toEqual([other, replacement]);
  });

  it('hands back the group entry array itself when nothing is shuffled', () => {
    const group = makeGroup(['a.md', 'b.md'].map(makeFile).map(makeEntry));

    expect(processGroups([group], false, [])[0].entries).toBe(group.entries);
  });

  it('leaves the caller group entry array unmutated', () => {
    const [a, b] = ['a.md', 'b.md'].map(makeFile);
    const entries = [a, b].map(makeEntry);
    const group = makeGroup(entries);

    processGroups([group], true, [b, a]);

    expect(entries.map((e) => e.file.path)).toEqual(['a.md', 'b.md']);
  });
});

/** A Bases entry carrying only what loadContentForEntries reads: the file's path, name, extension and timestamps. */
function makeLoaderEntry(extension = 'md'): BasesEntry {
  return {
    file: {
      path: `note.${extension}`,
      basename: 'note',
      extension,
      stat: { ctime: 1, mtime: 2 },
    },
    getValue: vi.fn(),
  } as unknown as BasesEntry;
}

/** The settings loadContentForEntries reads, with no image loading unless a suite asks for it. */
function makeLoaderSettings(
  overrides: Partial<ResolvedSettings> = {}
): ResolvedSettings {
  return {
    textPreviewProperty: '',
    showNoteContentIfPropertyUnavailable: false,
    titleProperty: '',
    imageProperty: '',
    showFileImages: 'never',
    ...overrides,
  } as ResolvedSettings;
}

/** An app whose vault resolves every path to one Markdown file. */
function makeLoaderApp(path: string): App {
  const resolvedFile = new TFile();
  resolvedFile.path = path;
  const app = new App();
  app.vault.getAbstractFileByPath = vi.fn().mockReturnValue(resolvedFile);
  return app;
}

/** The entries the last loadTextPreviewsForEntries call was handed. */
function lastTextPreviewEntries() {
  const call = vi.mocked(loadTextPreviewsForEntries).mock.calls.at(-1);
  expect(call).toBeDefined();
  return call![0];
}

describe('loadContentForEntries — date-typed text preview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('formats a Bases DateValue text preview property instead of falling through to note content', async () => {
    const dateValue = {
      icon: 'lucide-calendar',
      date: new Date(7777),
      time: true,
    };
    vi.mocked(getBasesPropertyValue).mockReturnValue(dateValue);
    vi.mocked(extractTimestamp).mockReturnValueOnce({
      timestamp: 7777,
      isDateOnly: false,
    });

    await loadContentForEntries(
      [makeLoaderEntry()],
      makeLoaderSettings({ textPreviewProperty: 'due' }),
      makeLoaderApp('note.md'),
      new WeakMap(),
      new WeakMap(),
      1
    );

    expect(loadTextPreviewsForEntries).toHaveBeenCalledTimes(1);
    const textPreviewEntries = lastTextPreviewEntries();
    expect(textPreviewEntries).toHaveLength(1);
    expect(textPreviewEntries[0].textPreviewData).toBe('formatted-7777');
  });
});

describe('loadContentForEntries — property lists', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('walks the split text preview list', async () => {
    vi.mocked(getBasesPropertyValue).mockReset();
    vi.mocked(getBasesPropertyValue).mockImplementation((_app, _entry, name) =>
      name === 'note.summary' ? { data: 'Second wins' } : null
    );

    await loadContentForEntries(
      [makeLoaderEntry()],
      makeLoaderSettings({
        textPreviewProperty: ' note.blurb , , note.summary ',
        titleProperty: 'note.title, file.name',
      }),
      makeLoaderApp('note.md'),
      new WeakMap(),
      new WeakMap(),
      1
    );

    // Trimmed, empties dropped, walked in order until one holds a value
    expect(
      vi.mocked(getBasesPropertyValue).mock.calls.map(([, , name]) => name)
    ).toEqual(['note.blurb', 'note.summary']);
    expect(lastTextPreviewEntries()[0].textPreviewData).toBe('Second wins');
  });

  it.each([{ blank: '   ' }, { blank: [''] }, { blank: [] }])(
    'moves past a blank text preview value ($blank) to the next property',
    async ({ blank }) => {
      vi.mocked(getBasesPropertyValue).mockReset();
      vi.mocked(getBasesPropertyValue).mockImplementation(
        (_app, _entry, name) =>
          name === 'note.blurb' ? { data: blank } : { data: 'Second wins' }
      );

      await loadContentForEntries(
        [makeLoaderEntry()],
        makeLoaderSettings({ textPreviewProperty: 'note.blurb, note.summary' }),
        makeLoaderApp('note.md'),
        new WeakMap(),
        new WeakMap(),
        1
      );

      expect(lastTextPreviewEntries()[0].textPreviewData).toBe('Second wins');
    }
  );

  // The List separator property rows print, so a list reads the same in the text preview as in a row
  it.each([
    { listSeparator: ' · ', expected: 'First · Second' },
    { listSeparator: '', expected: 'First Second' },
  ])(
    'joins a list text preview with the List separator ($listSeparator)',
    async ({ listSeparator, expected }) => {
      vi.mocked(getBasesPropertyValue).mockReset();
      vi.mocked(getBasesPropertyValue).mockReturnValue({
        data: ['First', 'Second'],
      });

      await loadContentForEntries(
        [makeLoaderEntry()],
        makeLoaderSettings({
          textPreviewProperty: 'note.summary',
          listSeparator,
        }),
        makeLoaderApp('note.md'),
        new WeakMap(),
        new WeakMap(),
        1
      );

      expect(lastTextPreviewEntries()[0].textPreviewData).toBe(expected);
    }
  );
});

// The title feeds only the loader's first-line comparison, so it is resolved only for a note the loader will read under ifMatchesTitle
describe('loadContentForEntries — first-line title', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getBasesPropertyValue).mockReset();
    vi.mocked(getBasesPropertyValue).mockReturnValue(null);
  });

  /** One entry through the text preview branch: what the loader was handed, and the arguments that produced it. */
  const run = async (
    settingsOverrides: Partial<ResolvedSettings>,
    extension = 'md'
  ) => {
    const app = makeLoaderApp(`note.${extension}`);
    const entry = makeLoaderEntry(extension);
    const settings = makeLoaderSettings({
      showNoteContentIfPropertyUnavailable: true,
      omitFirstLineInTextPreview: 'ifMatchesTitle',
      titleProperty: 'note.title, file.name',
      ...settingsOverrides,
    });
    await loadContentForEntries(
      [entry],
      settings,
      app,
      new WeakMap(),
      new WeakMap(),
      1
    );
    return {
      app,
      entry,
      settings,
      textPreviewEntry: lastTextPreviewEntries()[0],
    };
  };

  it('hands the title list over split for a note read under ifMatchesTitle', async () => {
    vi.mocked(resolveCardTitle).mockReturnValueOnce('My Title');

    const { app, entry, settings, textPreviewEntry } = await run({});

    expect(resolveCardTitle).toHaveBeenCalledWith(
      app,
      entry,
      ['note.title', 'file.name'],
      1,
      2,
      settings
    );
    expect(textPreviewEntry.titleString).toBe('My Title');
  });

  it('resolves the title when the property holds only whitespace, which falls back to the note', async () => {
    vi.mocked(getBasesPropertyValue).mockReturnValue({ data: '   ' });

    await run({ textPreviewProperty: 'note.summary' });

    expect(resolveCardTitle).toHaveBeenCalledTimes(1);
  });

  it('skips the title when the text preview property holds a value', async () => {
    vi.mocked(getBasesPropertyValue).mockReturnValue({ data: 'A summary' });

    const { textPreviewEntry } = await run({
      textPreviewProperty: 'note.summary',
    });

    expect(textPreviewEntry.textPreviewData).toBe('A summary');
    expect(textPreviewEntry.titleString).toBeUndefined();
    expect(resolveCardTitle).not.toHaveBeenCalled();
  });

  it('skips the title when note content is off', async () => {
    await run({
      textPreviewProperty: 'note.summary',
      showNoteContentIfPropertyUnavailable: false,
    });

    expect(resolveCardTitle).not.toHaveBeenCalled();
  });

  it('skips the title when the first line is never compared', async () => {
    await run({ omitFirstLineInTextPreview: 'never' });

    expect(resolveCardTitle).not.toHaveBeenCalled();
  });

  it('skips the title for a file that is not Markdown', async () => {
    await run({}, 'pdf');

    expect(resolveCardTitle).not.toHaveBeenCalled();
  });
});

// The gate reads the is-mobile body class the hiding swipe reads, so the mock's Platform.isMobile, false throughout, must not decide it
describe('setupIndicatorRestoreTriggers', () => {
  afterEach(() => {
    document.body.classList.remove('is-mobile');
    restoreActiveIndicator();
  });

  /** A view's scroll element and container with its triggers set up, a tap target inside it, and an indicator a swipe has hidden on one of its cards. */
  const setUp = () => {
    const scrollEl = document.createElement('div');
    const containerEl = scrollEl.createDiv('dynamic-views');
    const tapTarget = containerEl.createDiv('card-content');
    const indicator = containerEl.createDiv('thumbnail-indicator');
    indicator.classList.add('dynamic-views-icon-hidden');
    claimIndicator(indicator);
    const cleanups: Array<() => void> = [];
    setupIndicatorRestoreTriggers(
      containerEl,
      scrollEl,
      new App(),
      vi.fn(),
      (cleanup) => cleanups.push(cleanup)
    );
    return { scrollEl, tapTarget, indicator, cleanups };
  };

  const isHidden = (el: HTMLElement): boolean =>
    el.classList.contains('dynamic-views-icon-hidden');

  it('restores a swipe-hidden indicator on the next scroll of the view', () => {
    vi.useFakeTimers();
    try {
      const { scrollEl, indicator } = setUp();
      // Past the throttle window, which starts unset
      vi.advanceTimersByTime(SCROLL_THROTTLE_MS + 1);

      scrollEl.dispatchEvent(new Event('scroll'));

      expect(isHidden(indicator)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('throttles the scroll restore', () => {
    vi.useFakeTimers();
    try {
      const { scrollEl } = setUp();
      vi.advanceTimersByTime(SCROLL_THROTTLE_MS + 1);
      scrollEl.dispatchEvent(new Event('scroll'));

      // A swipe inside the throttle window keeps its icon hidden through the next scroll tick
      const next = scrollEl.createDiv('thumbnail-indicator');
      next.classList.add('dynamic-views-icon-hidden');
      claimIndicator(next);
      scrollEl.dispatchEvent(new Event('scroll'));
      expect(isHidden(next)).toBe(true);

      vi.advanceTimersByTime(SCROLL_THROTTLE_MS + 1);
      scrollEl.dispatchEvent(new Event('scroll'));
      expect(isHidden(next)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  // Another open view's swipe keeps its icon hidden while this view scrolls
  it('leaves an indicator another view hid alone on scroll', () => {
    vi.useFakeTimers();
    try {
      const { scrollEl } = setUp();
      const elsewhere = document.createElement('div');
      elsewhere.classList.add('dynamic-views-icon-hidden');
      claimIndicator(elsewhere);
      vi.advanceTimersByTime(SCROLL_THROTTLE_MS + 1);

      scrollEl.dispatchEvent(new Event('scroll'));

      expect(isHidden(elsewhere)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('removes the scroll listener with the view', () => {
    vi.useFakeTimers();
    try {
      const { scrollEl, indicator, cleanups } = setUp();
      cleanups.forEach((cleanup) => cleanup());
      vi.advanceTimersByTime(SCROLL_THROTTLE_MS + 1);

      scrollEl.dispatchEvent(new Event('scroll'));

      expect(isHidden(indicator)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('restores a swipe-hidden indicator on a tap elsewhere when the body carries is-mobile', () => {
    document.body.classList.add('is-mobile');
    const { tapTarget, indicator } = setUp();

    tapTarget.dispatchEvent(new Event('pointerdown', { bubbles: true }));

    expect(indicator.classList.contains('dynamic-views-icon-hidden')).toBe(
      false
    );
  });

  // A desktop touchscreen swipe hides the icon too (canPointerSwipe admits touch on every platform), so the restore trigger must not be gated on is-mobile
  it('restores a swipe-hidden indicator on a tap elsewhere without is-mobile', () => {
    const { tapTarget, indicator } = setUp();

    tapTarget.dispatchEvent(new Event('pointerdown', { bubbles: true }));

    expect(indicator.classList.contains('dynamic-views-icon-hidden')).toBe(
      false
    );
  });
});

describe('sidebarSwipeGuardApplies', () => {
  it('has nothing to guard when long properties are truncated and image navigation is off', () => {
    expect(
      sidebarSwipeGuardApplies({
        truncateLongProperties: true,
        disableImageNavigation: true,
      })
    ).toBe(false);
  });

  it('guards while either still lets a card move sideways', () => {
    expect(
      sidebarSwipeGuardApplies({
        truncateLongProperties: false,
        disableImageNavigation: true,
      })
    ).toBe(true);
    expect(
      sidebarSwipeGuardApplies({
        truncateLongProperties: true,
        disableImageNavigation: false,
      })
    ).toBe(true);
  });

  it('leaves sidebar swipes alone on mobile when there is nothing to guard', () => {
    const el = document.createElement('div');
    setupBasesSwipePrevention(
      el,
      { isMobile: true } as unknown as Parameters<
        typeof setupBasesSwipePrevention
      >[1],
      {
        disableSidebarSwipe: true,
        truncateLongProperties: true,
        disableImageNavigation: true,
      } as unknown as Parameters<typeof setupBasesSwipePrevention>[2]
    );
    expect(el.dataset.ignoreSwipe).toBeUndefined();
  });
});
