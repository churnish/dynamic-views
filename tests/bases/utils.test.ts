import { vi, type Mock } from 'vitest';
import type { BasesEntry } from 'obsidian';
import {
  processGroups,
  serializeGroupKey,
  getSortMethod,
  setupBasesSwipePrevention,
  setupIndicatorRestoreTriggers,
  estimatePaneRange,
  getTopmostVisibleGroupIndex,
  scrollToGroupIndex,
  loadContentForEntries,
} from '../../src/bases/utils';
import {
  claimIndicator,
  restoreActiveIndicator,
} from '../../src/core/multi-image-icon';
import { App, TFile } from 'obsidian';

// Mock utils.ts's content-loading and navigation imports — the loadContentForEntries suite drives the loader mocks directly
vi.mock('../../src/core/data-transform', () => ({
  resolveTimestampProperty: vi.fn(),
  resolveCardTitle: vi.fn(() => ''),
}));
vi.mock('../../src/core/property-extraction', () => ({
  getBasesPropertyValue: vi.fn(),
  getAllPropertyValueStrings: vi.fn(),
}));
vi.mock('../../src/core/content-loader', () => ({
  loadTextPreviewsForEntries: vi.fn(),
  loadImagesForEntries: vi.fn(),
}));
vi.mock('../../src/core/render-utils', () => ({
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

  it('should use display name from config.getDisplayName()', () => {
    const config = {
      getSort: () => [{ property: 'file.mtime', direction: 'DESC' }],
      getDisplayName: (p: string) => (p === 'file.mtime' ? 'modified time' : p),
    };
    expect(getSortMethod(config)).toBe('modified time-desc');
  });
});

describe('setupBasesSwipePrevention', () => {
  /** Create a minimal mock App with isMobile */
  function createMockApp(isMobile: boolean) {
    return { isMobile } as unknown as Parameters<
      typeof setupBasesSwipePrevention
    >[1];
  }

  /** Create a minimal mock PluginSettings with preventSidebarSwipe */
  function createMockPluginSettings(preventSidebarSwipe: boolean) {
    return { preventSidebarSwipe } as unknown as Parameters<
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

describe('estimatePaneRange', () => {
  it('returns full range when ephemeral height is 0', () => {
    const [start, end] = estimatePaneRange({ top: 500, height: 0 }, 1000, 100);
    expect(start).toBe(0);
    expect(end).toBe(100);
  });

  it('clamps endIdx to totalCount', () => {
    const [start, end] = estimatePaneRange(
      { top: 9500, height: 10000 },
      1000,
      100
    );
    expect(end).toBeLessThanOrEqual(100);
    expect(start).toBeGreaterThanOrEqual(0);
  });

  it('estimates pane range for middle scroll position', () => {
    const [start, end] = estimatePaneRange(
      { top: 5000, height: 10000 },
      1000,
      1000
    );
    // startFraction = (5000-2000)/10000 = 0.3 → floor(300)
    // endFraction = (5000+3000)/10000 = 0.8 → ceil(800)
    expect(start).toBe(300);
    expect(end).toBe(800);
  });

  it('starts at 0 for top of scroll', () => {
    const [start, end] = estimatePaneRange(
      { top: 0, height: 10000 },
      1000,
      1000
    );
    expect(start).toBe(0);
    expect(end).toBeGreaterThan(0);
  });

  it('reaches totalCount for bottom of scroll', () => {
    const [, end] = estimatePaneRange({ top: 9000, height: 10000 }, 1000, 1000);
    expect(end).toBe(1000);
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

describe('loadContentForEntries — date-typed text preview', () => {
  it('formats a Bases DateValue text preview property instead of falling through to note content', async () => {
    const { getBasesPropertyValue } =
      (await import('../../src/core/property-extraction')) as any;
    const { extractTimestamp } =
      (await import('../../src/core/render-utils')) as any;
    const { loadTextPreviewsForEntries } =
      (await import('../../src/core/content-loader')) as any;

    const resolvedFile = new TFile();
    resolvedFile.path = 'note.md';

    const app = new App();
    app.vault.getAbstractFileByPath = vi.fn().mockReturnValue(resolvedFile);

    const dateValue = {
      icon: 'lucide-calendar',
      date: new Date(7777),
      time: true,
    };
    getBasesPropertyValue.mockReturnValue(dateValue);
    extractTimestamp.mockReturnValueOnce({
      timestamp: 7777,
      isDateOnly: false,
    });

    const entry: any = {
      file: { path: 'note.md', basename: 'note', stat: { ctime: 1, mtime: 2 } },
      getValue: vi.fn(),
    };
    const settings: any = {
      textPreviewProperty: 'due',
      showNoteContent: false,
      titleProperty: '',
      imageProperty: '',
      showFileImages: 'never',
    };

    await loadContentForEntries(
      [entry],
      settings,
      app,
      new WeakMap(),
      new WeakMap(),
      1
    );

    expect(loadTextPreviewsForEntries).toHaveBeenCalledTimes(1);
    const [textPreviewEntries] = loadTextPreviewsForEntries.mock.calls[0];
    expect(textPreviewEntries).toHaveLength(1);
    expect(textPreviewEntries[0].textPreviewData).toBe('formatted-7777');
  });
});

describe('loadContentForEntries — property lists', () => {
  it('walks the split text preview list', async () => {
    const { getBasesPropertyValue } =
      (await import('../../src/core/property-extraction')) as any;
    const { loadTextPreviewsForEntries } =
      (await import('../../src/core/content-loader')) as any;

    const resolvedFile = new TFile();
    resolvedFile.path = 'note.md';

    const app = new App();
    app.vault.getAbstractFileByPath = vi.fn().mockReturnValue(resolvedFile);

    getBasesPropertyValue.mockReset();
    getBasesPropertyValue.mockImplementation(
      (_app: unknown, _entry: unknown, name: string) =>
        name === 'note.summary' ? { data: 'Second wins' } : null
    );

    const entry: any = {
      file: { path: 'note.md', basename: 'note', stat: { ctime: 1, mtime: 2 } },
      getValue: vi.fn(),
    };
    const settings: any = {
      textPreviewProperty: ' note.blurb , , note.summary ',
      showNoteContent: false,
      titleProperty: 'note.title, file.name',
      imageProperty: '',
      showFileImages: 'never',
    };

    await loadContentForEntries(
      [entry],
      settings,
      app,
      new WeakMap(),
      new WeakMap(),
      1
    );

    // Trimmed, empties dropped, walked in order until one holds a value
    expect(
      getBasesPropertyValue.mock.calls.map((call: unknown[]) => call[2])
    ).toEqual(['note.blurb', 'note.summary']);
    const [textPreviewEntries] = loadTextPreviewsForEntries.mock.calls.at(-1);
    expect(textPreviewEntries[0].textPreviewData).toBe('Second wins');
  });
});

// The title feeds only the loader's first-line comparison, so it is resolved only for a note the loader will read under ifMatchesTitle
describe('loadContentForEntries — first-line title', () => {
  let resolveCardTitle: Mock;
  let getBasesPropertyValue: Mock;
  let loadTextPreviewsForEntries: Mock;

  beforeEach(async () => {
    vi.clearAllMocks();
    ({ resolveCardTitle } =
      (await import('../../src/core/data-transform')) as any);
    ({ getBasesPropertyValue } =
      (await import('../../src/core/property-extraction')) as any);
    ({ loadTextPreviewsForEntries } =
      (await import('../../src/core/content-loader')) as any);
    getBasesPropertyValue.mockReset();
    getBasesPropertyValue.mockReturnValue(null);
  });

  afterEach(() => {
    document.body.classList.remove('dynamic-views-omit-first-line-never');
  });

  /** One entry through the text preview branch: what the loader was handed, and the arguments that produced it. */
  const run = async (
    settingsOverrides: Record<string, unknown>,
    extension = 'md'
  ) => {
    const resolvedFile = new TFile();
    resolvedFile.path = `note.${extension}`;
    const app = new App();
    app.vault.getAbstractFileByPath = vi.fn().mockReturnValue(resolvedFile);
    const entry: any = {
      file: {
        path: `note.${extension}`,
        basename: 'note',
        extension,
        stat: { ctime: 1, mtime: 2 },
      },
      getValue: vi.fn(),
    };
    const settings: any = {
      textPreviewProperty: '',
      showNoteContent: true,
      titleProperty: 'note.title, file.name',
      imageProperty: '',
      showFileImages: 'never',
      ...settingsOverrides,
    };
    await loadContentForEntries(
      [entry],
      settings,
      app,
      new WeakMap(),
      new WeakMap(),
      1
    );
    const [textPreviewEntries] = loadTextPreviewsForEntries.mock.calls.at(-1)!;
    return { app, entry, settings, textPreviewEntry: textPreviewEntries[0] };
  };

  it('hands the title list over split for a note read under ifMatchesTitle', async () => {
    resolveCardTitle.mockReturnValueOnce('My Title');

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
    getBasesPropertyValue.mockReturnValue({ data: '   ' });

    await run({ textPreviewProperty: 'note.summary' });

    expect(resolveCardTitle).toHaveBeenCalledTimes(1);
  });

  it('skips the title when the text preview property holds a value', async () => {
    getBasesPropertyValue.mockReturnValue({ data: 'A summary' });

    const { textPreviewEntry } = await run({
      textPreviewProperty: 'note.summary',
    });

    expect(textPreviewEntry.textPreviewData).toBe('A summary');
    expect(textPreviewEntry.titleString).toBeUndefined();
    expect(resolveCardTitle).not.toHaveBeenCalled();
  });

  it('skips the title when note content is off', async () => {
    await run({ textPreviewProperty: 'note.summary', showNoteContent: false });

    expect(resolveCardTitle).not.toHaveBeenCalled();
  });

  it('skips the title when the first line is never compared', async () => {
    document.body.classList.add('dynamic-views-omit-first-line-never');

    await run({});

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

  /** A view container with its triggers set up, a tap target inside it, and an indicator a swipe has hidden. */
  const setUp = () => {
    const containerEl = document.createElement('div');
    const tapTarget = containerEl.createDiv('card-content');
    const indicator = document.createElement('div');
    indicator.classList.add('dynamic-views-icon-hidden');
    claimIndicator(indicator);
    setupIndicatorRestoreTriggers(containerEl, new App(), vi.fn(), vi.fn());
    return { tapTarget, indicator };
  };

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
