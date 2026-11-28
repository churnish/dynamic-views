/**
 * Which path both views' processDataUpdate takes for a config change: a Property color transition, a property shown or hidden, or a reorder forced through the full render takes the full render with the deep scroll and content caches kept, and a property reorder takes updatePropertyOrder only when the order is the one render input that moved. A fold drawn surgically leaves the next update on the early return or the in-place path, and a fold set changed without being drawn takes the full render, even after a later surgical toggle of another group. An update arriving while a full render loads waits for it and replays once it has drawn. A last suite runs Masonry's full render to its scroll restore, for where the end-of-view line lands.
 *
 * Driven off the prototype with a minimal stub as `this`, the pattern hidden-render-replay.test.ts uses, with the content load and the card data mocked and every tail step that measures or observes a spy, so a full render draws in jsdom. A case's first update draws in full, leaving claims for the next to compare against. Once `haltAtSort` is set, the stub's sortState throws on the first read past the batch reset, so the update under test stops there, into the render's own catch. updatePropertyOrder, updateCardsInPlace and consumeOrderingChange are spies: the first marks the reorder fast path, the second the in-place path, the third the full render. The waiting-update cases hold the content load instead, and read each update's path off chooseRenderPath.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { App, BasesEntry, TFile } from 'obsidian';
import {
  cancelLateConfigRechecks,
  chooseRenderPath,
  type RenderPath,
} from '../../src/bases/change-detection';
import { DynamicViewsGridView } from '../../src/bases/grid-view';
import { DynamicViewsMasonryView } from '../../src/bases/masonry-view';
import { PLUGIN_SETTINGS, VIEW_DEFAULTS } from '../../src/constants';
import { ScrollPreservation } from '../../src/core/scroll-preservation';
import type { ResolvedSettings, ViewKind } from '../../src/types';

/** Every full render's content load: settled at once, unless `hold` is set, which keeps each one waiting until the test settles it. */
const contentLoads = vi.hoisted(() => ({
  hold: false,
  waiting: [] as { resolve: () => void; reject: (error: Error) => void }[],
}));

vi.mock('../../src/bases/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/bases/utils')>()),
  loadContentForEntries: vi.fn(() =>
    contentLoads.hold
      ? new Promise<void>((resolve, reject) => {
          contentLoads.waiting.push({ resolve, reject });
        })
      : Promise.resolve()
  ),
}));

// The stub's entries carry only a path and an mtime, which is all the spied renderer reads
vi.mock('../../src/core/data-transform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/data-transform')>()),
  transformBasesEntries: vi.fn((_app: unknown, entries: BasesEntry[]) =>
    entries.map((entry) => ({ path: entry.file.path }))
  ),
}));

// Wrapped, not replaced, so a case can read each update's path straight off the decision
vi.mock('../../src/bases/change-detection', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/bases/change-detection')>();
  return { ...actual, chooseRenderPath: vi.fn(actual.chooseRenderPath) };
});

const RENDER_HALT = new Error('render halted past the batch reset');
const INITIAL_COUNT = 10;
const DEEP_ITEM_COUNT = 50;
const DEEP_SCROLL_TOP = 1200;

interface StubGroup {
  hasKey(): boolean;
  key?: string;
  entries: BasesEntry[];
}

interface StubItem {
  cardData: { path: string };
  y: number;
  height: number;
}

interface RenderPathStub {
  settings: ResolvedSettings;
  order: string[];
  shuffleGeneration: number;
  virtualItemCount: number;
  totalEntries: number;
  isLoading: boolean;
  scrollEl: HTMLElement;
  containerEl: HTMLElement;
  config: {
    query: { formulas?: Record<string, { text: string }> };
    groupBy?: { property: string };
  };
  data: { groupedData: StubGroup[]; data: BasesEntry[] };
  collapsedGroups: Set<string>;
  contentCache: {
    textPreviews: WeakMap<object, string>;
    images: WeakMap<object, unknown>;
  };
  lastDataUpdateTime: { value: number };
  renderState: {
    version: number;
    lastRenderHash: string;
    lastCollapsedHash: string | null;
    fullRenderPending: boolean;
    abortController: AbortController | null;
  };
  haltAtSort: boolean;
  pendingDataUpdate: boolean;
  pendingShuffleScroll: { groupIndex: number | null } | null;
  virtualItems: StubItem[];
  scrollPreservation: ScrollPreservation | null;
  cardRenderer: { cleanup: ReturnType<typeof vi.fn> };
  updatePropertyOrder: ReturnType<typeof vi.fn>;
  updateCardsInPlace: ReturnType<typeof vi.fn>;
  consumeOrderingChange: ReturnType<typeof vi.fn>;
  restoreEphemeralScroll: ReturnType<typeof vi.fn>;
  recordIdleTopLeft: ReturnType<typeof vi.fn>;
  appendBatch: ReturnType<typeof vi.fn>;
  onDataUpdated: ReturnType<typeof vi.fn>;
  invalidateRender(): void;
  claimDrawnFoldSet(collapseKey: string, folded: boolean): void;
  processDataUpdate(): void;
  checkAndLoadMore(settings: ResolvedSettings): void;
  shuffle(files: TFile[]): void;
}

function makeEntry(path: string): BasesEntry {
  return { file: { path, stat: { mtime: 1 } } } as unknown as BasesEntry;
}

/** What processDataUpdate reads, through the full render's tail. `settings`, `order` and `shuffleGeneration` are read live, so a test changes them between updates. */
function renderPathStub(proto: object, viewKind: ViewKind): RenderPathStub {
  const scrollEl = document.createElement('div');
  const containerEl = document.createElement('div');
  scrollEl.appendChild(containerEl);
  // jsdom lays nothing out, so scrollTop needs a backing value of its own to show whether the render reset it
  let scrollTop = 0;
  Object.defineProperty(scrollEl, 'scrollTop', {
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value;
    },
  });
  // Obsidian's DOM helper, which tests/setup.ts does not polyfill
  Object.assign(containerEl, {
    setCssProps: (props: Record<string, string>) => {
      for (const [name, value] of Object.entries(props)) {
        containerEl.style.setProperty(name, value);
      }
    },
  });
  const entries = [makeEntry('a.md'), makeEntry('b.md')];
  let lastMethod: string | null = null;
  const stub: RenderPathStub = Object.assign(Object.create(proto), {
    settings: {
      ...PLUGIN_SETTINGS,
      ...VIEW_DEFAULTS,
    } as unknown as ResolvedSettings,
    order: ['note.a', 'note.b'],
    shuffleGeneration: 0,
    virtualItemCount: 0,
    totalEntries: entries.length,
    app: {
      plugins: {
        plugins: {
          'dynamic-views': {
            persistenceManager: { getSettingsTemplate: () => undefined },
          },
        },
      },
    },
    viewKind,
    scrollEl,
    containerEl,
    config: {
      name: undefined,
      query: {},
      get: () => undefined,
      getSort: () => [],
      getOrder: () => stub.order,
      getDisplayName: (id: string) => id,
    },
    data: {
      groupedData: [{ hasKey: () => false, entries }],
      data: entries,
    },
    isLoading: false,
    pendingDataUpdate: false,
    collapsedGroups: new Set<string>(),
    trailingUpdate: { timeoutId: null, callback: null },
    lastDataUpdateTime: { value: 0 },
    renderState: {
      version: 0,
      abortController: null,
      fullRenderPending: false,
      lastRenderHash: '',
      lastSettingsHash: null,
      lastPropertySetHash: null,
      lastSettingsHashExcludingOrder: null,
      lastRenderHashExcludingOrder: null,
      lastFormulasKey: null,
      lastCollapsedHash: null,
      lastMtimes: new Map(),
    },
    contentCache: { textPreviews: new WeakMap(), images: new WeakMap() },
    haltAtSort: false,
    sortState: {
      isShuffled: false,
      order: [],
      get lastMethod(): string | null {
        if (stub.haltAtSort) throw RENDER_HALT;
        return lastMethod;
      },
      set lastMethod(value: string | null) {
        lastMethod = value;
      },
    },
    virtualItems: [],
    pendingShuffleScroll: null,
    pendingDeleteFocus: null,
    scrollPreservation: null,
    scrollRestoreState: null,
    deferredMountState: null,
    feedContainerRef: { current: null },
    containerRef: { current: null },
    masonryContainer: null,
    lastColumnCount: 0,
    lastLayoutColumnCount: 0,
    loadCollapsedGroupsForView: vi.fn(),
    isPaneHidden: () => false,
    teardownHiddenRenderReveal: vi.fn(),
    repairConfig: vi.fn(),
    recalculateTotalEntries: vi.fn(),
    readCurrentSettings: () => stub.settings,
    orderingKey: () => 'file.name:ASC',
    shownFormulaIds: () => [],
    addFormulaResultChanges: vi.fn(),
    consumeSearchChange: () => false,
    consumeQueryScopeChange: () => false,
    takeDeletionOnlyChange: () => false,
    calculateInitialCount: () => INITIAL_COUNT,
    updatePropertyOrder: vi.fn(),
    updateCardsInPlace: vi.fn(() => Promise.resolve()),
    consumeOrderingChange: vi.fn(() => false),
    // The full render's tail: each card a bare element in its slot, every step that measures or observes a spy
    focusState: { cardIndex: 0, hoveredEl: null },
    keyboardNav: null,
    focusCleanup: null,
    groupContainers: new Map(),
    lastGroup: { key: undefined, container: null },
    cardSlots: new WeakMap(),
    cachedGroupOffsets: new Map(),
    skipImageFadeForRedraw: vi.fn(),
    resetVirtualState: vi.fn(() => {
      stub.virtualItems = [];
    }),
    cardRenderer: { cleanup: vi.fn(), clipPosterCards: vi.fn() },
    renderCard: vi.fn((slot: HTMLElement) => ({
      el: slot.createDiv('card'),
      cleanup: vi.fn(),
    })),
    rebuildGroupIndex: vi.fn(),
    updateCachedGroupOffsets: vi.fn(),
    seedRowRatiosForItems: vi.fn(),
    measureAllCardPositions: vi.fn(),
    refreshGroupOffsets: vi.fn(),
    setupCardResizeObserver: vi.fn(),
    cardResizeObserver: { observe: vi.fn() },
    // Grid's container observer, as the view's first render would have left it
    observerWindow: window,
    resizeObserver: {},
    setupMasonryLayout: vi.fn(),
    updateLayoutRef: { current: null },
    cardResizeRafId: null,
    scheduleInitialRemeasure: vi.fn(),
    setupInfiniteScroll: vi.fn(),
    restoreEphemeralScroll: vi.fn(() => false),
    recordIdleTopLeft: vi.fn(),
    appendBatch: vi.fn(() => Promise.resolve()),
    // As the views' own does, past the CSS fast path
    onDataUpdated: vi.fn(() => queueMicrotask(() => stub.processDataUpdate())),
  }) as RenderPathStub;
  return stub;
}

/** Clears every spy on the view, keeping its implementation. */
function clearSpies(view: RenderPathStub): void {
  for (const value of Object.values(view)) {
    if (vi.isMockFunction(value)) value.mockClear();
  }
}

/** Swaps the early return's scroll restore for one that reports the restore done. Returns it: the spy that marks the early return. */
function withDrawnCards(view: RenderPathStub): ReturnType<typeof vi.fn> {
  const earlyReturnRestore = vi.fn(() => true);
  view.restoreEphemeralScroll = earlyReturnRestore;
  return earlyReturnRestore;
}

/** A note edit as Bases reports it: the same entry with its mtime moved. */
function editNote(view: RenderPathStub, path: string): void {
  const entry = view.data.data.find((e) => e.file.path === path);
  if (!entry) throw new Error(`no entry for ${path}`);
  entry.file.stat.mtime += 1;
}

/** Lets every microtask and the render's catch run. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** One processed update, past the throttle. */
async function update(view: RenderPathStub): Promise<void> {
  view.lastDataUpdateTime.value = 0;
  view.processDataUpdate();
  await settle();
}

/** A first render drawn in full to compare against, then a view scrolled deep with content cached, whose next full render stops at the halt. */
async function settledDeepView(view: RenderPathStub): Promise<void> {
  await update(view);
  clearSpies(view);
  view.haltAtSort = true;
  view.virtualItemCount = DEEP_ITEM_COUNT;
  view.scrollEl.scrollTop = DEEP_SCROLL_TOP;
  view.contentCache = { textPreviews: new WeakMap(), images: new WeakMap() };
}

function withSettings(
  view: RenderPathStub,
  overrides: Record<string, unknown>
): void {
  view.settings = { ...view.settings, ...overrides };
}

/** The same notes in two keyed groups, `first` heading the view, grouped by a property as Bases groups them. */
function inGroups(view: RenderPathStub, first: 'A' | 'B'): void {
  const [a, b] = view.data.data;
  const groups: StubGroup[] = [
    { hasKey: () => true, key: 'A', entries: [a] },
    { hasKey: () => true, key: 'B', entries: [b] },
  ];
  view.data.groupedData = first === 'A' ? groups : groups.reverse();
  view.config.groupBy = { property: 'note.group' };
}

/** Asserts the deep scroll, the batch count and both cache maps survived the update. */
function expectScrollAndCachesKept(
  view: RenderPathStub,
  caches: RenderPathStub['contentCache']
): void {
  expect(view.virtualItemCount).toBe(DEEP_ITEM_COUNT);
  expect(view.scrollEl.scrollTop).toBe(DEEP_SCROLL_TOP);
  expect(view.contentCache.textPreviews).toBe(caches.textPreviews);
  expect(view.contentCache.images).toBe(caches.images);
}

const VIEWS = [
  ['Grid', DynamicViewsGridView.prototype, 'grid'],
  ['Masonry', DynamicViewsMasonryView.prototype, 'masonry'],
] as const;

describe.each(VIEWS)('%s render path choice', (_name, proto, viewKind) => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    // Every full render in these tests draws or stops at the halt; any other failure is a broken harness
    for (const call of consoleError.mock.calls) {
      expect(call).toEqual(['Dynamic Views: render failed', RENDER_HALT]);
    }
    consoleError.mockRestore();
  });

  // The control: proves the harness reaches the batch reset, so the test below it is not passing vacuously
  it('resets a deep scroll and drops the caches on a settings change', async () => {
    const view = renderPathStub(proto, viewKind);
    await settledDeepView(view);
    // The views replace the maps on the cache object rather than the object itself, so it is the maps that are compared
    const { textPreviews, images } = view.contentCache;

    withSettings(view, { cardSize: VIEW_DEFAULTS.cardSize + 40 });
    await update(view);

    expect(view.consumeOrderingChange).toHaveBeenCalledTimes(1);
    expect(view.virtualItemCount).toBe(0);
    expect(view.scrollEl.scrollTop).toBe(0);
    expect(view.contentCache.textPreviews).not.toBe(textPreviews);
    expect(view.contentCache.images).not.toBe(images);
  });

  it.each([
    [
      'entering Property mode',
      { titleColorProperty: 'note.swatch' },
      { titleColor: 'property' },
    ],
    [
      'leaving Property mode',
      { titleColor: 'property', titleColorProperty: 'note.swatch' },
      { titleColor: 'accent' },
    ],
    [
      're-pointing the Property',
      { titleColor: 'property', titleColorProperty: 'note.swatch' },
      { titleColorProperty: 'note.tint' },
    ],
  ])(
    '%s takes the full render and keeps the deep scroll and the caches',
    async (_change, before, after) => {
      const view = renderPathStub(proto, viewKind);
      withSettings(view, before);
      await settledDeepView(view);
      const { textPreviews, images } = view.contentCache;

      withSettings(view, after);
      await update(view);

      expect(view.consumeOrderingChange).toHaveBeenCalledTimes(1);
      expect(view.updatePropertyOrder).not.toHaveBeenCalled();
      expectScrollAndCachesKept(view, { textPreviews, images });
    }
  );

  // Neither cache depends on which properties are shown, so only the cards are rebuilt
  it.each([
    ['showing a property', ['note.a', 'note.b', 'note.c']],
    ['hiding a property', ['note.a']],
  ])(
    '%s takes the full render and keeps the deep scroll and the caches',
    async (_change, order) => {
      const view = renderPathStub(proto, viewKind);
      await settledDeepView(view);
      const caches = { ...view.contentCache };

      view.order = order;
      await update(view);

      expect(view.consumeOrderingChange).toHaveBeenCalledTimes(1);
      expectScrollAndCachesKept(view, caches);
    }
  );

  // readBasesSettings blanks an image property the order no longer holds, so the settings JSON moves with it
  it('drops the caches and resets a deep scroll when the image property leaves the order', async () => {
    const view = renderPathStub(proto, viewKind);
    view.order = ['note.a', 'note.b', 'note.cover'];
    withSettings(view, { imageProperty: 'note.cover' });
    await settledDeepView(view);
    const { textPreviews, images } = view.contentCache;

    view.order = ['note.a', 'note.b'];
    withSettings(view, { imageProperty: '' });
    await update(view);

    expect(view.virtualItemCount).toBe(0);
    expect(view.scrollEl.scrollTop).toBe(0);
    expect(view.contentCache.textPreviews).not.toBe(textPreviews);
    expect(view.contentCache.images).not.toBe(images);
  });

  it('takes the reorder fast path for a property reorder alone', async () => {
    const view = renderPathStub(proto, viewKind);
    await settledDeepView(view);

    view.order = ['note.b', 'note.a'];
    await update(view);

    expect(view.updatePropertyOrder).toHaveBeenCalledTimes(1);
    expect(view.consumeOrderingChange).not.toHaveBeenCalled();
  });

  // updatePropertyOrder redraws only property rows and then claims the render hash, so the other change would be lost
  it.each([
    [
      'a Property color',
      (view: RenderPathStub) =>
        withSettings(view, {
          titleColor: 'property',
          titleColorProperty: 'note.swatch',
        }),
    ],
    [
      'a rendered display setting',
      (view: RenderPathStub) =>
        withSettings(view, {
          imageViewerDisabled: !PLUGIN_SETTINGS.imageViewerDisabled,
        }),
    ],
    [
      'a reshuffle',
      (view: RenderPathStub) => {
        view.shuffleGeneration++;
      },
    ],
    ['a group order change', (view: RenderPathStub) => inGroups(view, 'B')],
    // The fold set rides in no render hash, so this row is what proves the reorder gate compares it on its own
    [
      'a fold set not drawn',
      (view: RenderPathStub) => {
        view.collapsedGroups.add('A');
      },
    ],
    [
      'a formula definition change',
      (view: RenderPathStub) => {
        view.config.query.formulas = { total: { text: 'price * 3' } };
      },
    ],
    [
      'an entry order change',
      (view: RenderPathStub) => {
        view.data.data = [...view.data.data].reverse();
      },
    ],
  ])(
    'takes the full render for a property reorder sharing its update with %s',
    async (_change, applyChange) => {
      const view = renderPathStub(proto, viewKind);
      inGroups(view, 'A');
      view.config.query.formulas = { total: { text: 'price * 2' } };
      await settledDeepView(view);

      view.order = ['note.b', 'note.a'];
      applyChange(view);
      await update(view);

      expect(view.updatePropertyOrder).not.toHaveBeenCalled();
      expect(view.consumeOrderingChange).toHaveBeenCalledTimes(1);
    }
  );

  it('takes the full render for a property reorder after a forced invalidation', async () => {
    const view = renderPathStub(proto, viewKind);
    await settledDeepView(view);

    view.order = ['note.b', 'note.a'];
    view.invalidateRender();
    await update(view);

    expect(view.updatePropertyOrder).not.toHaveBeenCalled();
    expect(view.consumeOrderingChange).toHaveBeenCalledTimes(1);
  });

  // A popout move invalidates and changes no render input, so a reorder sharing its update lands here with nothing else changed
  it('keeps the deep scroll and the caches for a property reorder forced through the full render', async () => {
    const view = renderPathStub(proto, viewKind);
    await settledDeepView(view);
    const caches = { ...view.contentCache };

    view.order = ['note.b', 'note.a'];
    view.invalidateRender();
    await update(view);

    expect(view.consumeOrderingChange).toHaveBeenCalledTimes(1);
    expectScrollAndCachesKept(view, caches);
  });

  // A surgical collapse or a finished surgical expand draws the fold and claims it, leaving nothing for a full render to repair
  it('returns early after a fold drawn surgically with nothing else changed', async () => {
    const view = renderPathStub(proto, viewKind);
    inGroups(view, 'A');
    const earlyReturnRestore = withDrawnCards(view);
    await settledDeepView(view);

    view.collapsedGroups.add('A');
    view.claimDrawnFoldSet('A', true);
    await update(view);

    expect(earlyReturnRestore).toHaveBeenCalledTimes(1);
    expect(view.consumeOrderingChange).not.toHaveBeenCalled();
    cancelLateConfigRechecks(view);
  });

  it('takes the in-place path for a note edit after a fold drawn surgically', async () => {
    const view = renderPathStub(proto, viewKind);
    inGroups(view, 'A');
    await settledDeepView(view);

    view.collapsedGroups.add('A');
    view.claimDrawnFoldSet('A', true);
    editNote(view, 'b.md');
    await update(view);

    expect(view.updateCardsInPlace).toHaveBeenCalledTimes(1);
    expect(view.consumeOrderingChange).not.toHaveBeenCalled();
  });

  it('takes the reorder fast path for a property reorder after a fold drawn surgically', async () => {
    const view = renderPathStub(proto, viewKind);
    inGroups(view, 'A');
    await settledDeepView(view);

    view.collapsedGroups.add('A');
    view.claimDrawnFoldSet('A', true);
    view.order = ['note.b', 'note.a'];
    await update(view);

    expect(view.updatePropertyOrder).toHaveBeenCalledTimes(1);
    expect(view.consumeOrderingChange).not.toHaveBeenCalled();
  });

  // Fold-all, unfold-all, a fold restore on a view switch and an expand that bailed before drawing all change the fold set without claiming it
  it.each([
    ['with nothing else changed', () => {}],
    [
      'sharing its update with a note edit',
      (view: RenderPathStub) => editNote(view, 'b.md'),
    ],
  ])(
    'takes the full render for a fold set not drawn %s',
    async (_change, applyChange) => {
      const view = renderPathStub(proto, viewKind);
      inGroups(view, 'A');
      const earlyReturnRestore = withDrawnCards(view);
      await settledDeepView(view);

      view.collapsedGroups.add('A');
      applyChange(view);
      await update(view);

      expect(view.consumeOrderingChange).toHaveBeenCalledTimes(1);
      expect(view.updateCardsInPlace).not.toHaveBeenCalled();
      expect(earlyReturnRestore).not.toHaveBeenCalled();
      cancelLateConfigRechecks(view);
    }
  );

  // A toggle that took an early exit leaves its fold to the next full render. A later surgical toggle of another group claims that group alone, so the earlier fold stays undrawn rather than riding along in a snapshot of the current set.
  it.each([
    [
      'a collapse left undrawn, then a collapse',
      [],
      (view: RenderPathStub) => view.collapsedGroups.add('A'),
      (view: RenderPathStub) => {
        view.collapsedGroups.add('B');
        view.claimDrawnFoldSet('B', true);
      },
    ],
    [
      'an expand that bailed, then a collapse',
      ['A'],
      (view: RenderPathStub) => view.collapsedGroups.delete('A'),
      (view: RenderPathStub) => {
        view.collapsedGroups.add('B');
        view.claimDrawnFoldSet('B', true);
      },
    ],
    [
      'a collapse left undrawn, then an expand',
      ['B'],
      (view: RenderPathStub) => view.collapsedGroups.add('A'),
      (view: RenderPathStub) => {
        view.collapsedGroups.delete('B');
        view.claimDrawnFoldSet('B', false);
      },
    ],
  ])(
    'takes the full render after %s of another group drawn surgically',
    async (_toggles, initialFolds, undrawnToggle, drawnToggle) => {
      const view = renderPathStub(proto, viewKind);
      inGroups(view, 'A');
      for (const key of initialFolds) view.collapsedGroups.add(key);
      const earlyReturnRestore = withDrawnCards(view);
      await settledDeepView(view);

      undrawnToggle(view);
      drawnToggle(view);
      await update(view);

      expect(
        vi.mocked(chooseRenderPath).mock.calls.at(-1)?.[0].foldSetDrawn
      ).toBe(false);
      expect(view.consumeOrderingChange).toHaveBeenCalledTimes(1);
      expect(earlyReturnRestore).not.toHaveBeenCalled();
      cancelLateConfigRechecks(view);
    }
  );

  it('claims no fold before a render has claimed a fold set', () => {
    const view = renderPathStub(proto, viewKind);

    view.claimDrawnFoldSet('A', true);

    expect(view.renderState.lastCollapsedHash).toBeNull();
  });
});

/** Each update's path since the last clear, in order. */
function pathsTaken(): RenderPath[] {
  return vi
    .mocked(chooseRenderPath)
    .mock.results.map((result) => result.value as RenderPath);
}

/** A view drawn once in full, its spies cleared, with every later content load held until the test settles it. */
async function drawnView(
  proto: object,
  viewKind: ViewKind
): Promise<RenderPathStub> {
  const view = renderPathStub(proto, viewKind);
  await update(view);
  clearSpies(view);
  vi.mocked(chooseRenderPath).mockClear();
  contentLoads.hold = true;
  return view;
}

/** Starts a full render that stops at its held content load. Showing a property moves the render hash and keeps the scroll and the caches. */
async function startFullRender(view: RenderPathStub): Promise<void> {
  view.order = [...view.order, 'note.c'];
  await update(view);
  expect(view.renderState.fullRenderPending).toBe(true);
}

/** Lets the held load return, so the render draws and any update that waited replays. Later loads settle at once, so a replay that renders in full draws too. */
async function releaseLoad(): Promise<void> {
  contentLoads.hold = false;
  contentLoads.waiting.shift()?.resolve();
  await settle();
}

/** Runs `read` when the next replay begins, from the pending render's finally. */
function onNextReplay(view: RenderPathStub, read: () => void): void {
  view.onDataUpdated.mockImplementationOnce(() => {
    read();
    queueMicrotask(() => view.processDataUpdate());
  });
}

/** Asserts `spy` first ran after the pending render's tail, which ends with recordIdleTopLeft. */
function expectAfterTheDraw(
  view: RenderPathStub,
  spy: ReturnType<typeof vi.fn>
): void {
  const tailEnd = view.recordIdleTopLeft.mock.invocationCallOrder.at(-1);
  expect(tailEnd).toBeDefined();
  expect(spy.mock.invocationCallOrder[0]).toBeGreaterThan(tailEnd!);
}

/** A connected pane whose content ends well inside the fill threshold, with entries left to load. */
function underfilledPane(view: RenderPathStub): void {
  document.body.appendChild(view.scrollEl);
  Object.defineProperty(view.scrollEl, 'clientHeight', { value: 400 });
  Object.defineProperty(view.scrollEl, 'scrollHeight', { value: 500 });
  view.totalEntries = 100;
}

describe.each(VIEWS)(
  '%s update during a pending full render',
  (_name, proto, viewKind) => {
    let consoleError: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
      contentLoads.hold = false;
      contentLoads.waiting.length = 0;
      consoleError.mockRestore();
      document.body.empty();
    });

    it('waits without moving the render version, then replays once the render has drawn', async () => {
      const view = await drawnView(proto, viewKind);
      await startFullRender(view);
      const version = view.renderState.version;

      await update(view);

      expect(view.renderState.version).toBe(version);
      expect(view.pendingDataUpdate).toBe(true);
      expect(view.onDataUpdated).not.toHaveBeenCalled();
      expect(pathsTaken()).toEqual(['full']);

      await releaseLoad();

      expect(view.onDataUpdated).toHaveBeenCalledTimes(1);
      expect(view.pendingDataUpdate).toBe(false);
      expect(view.renderState.fullRenderPending).toBe(false);
      expect(consoleError).not.toHaveBeenCalled();
      cancelLateConfigRechecks(view);
    });

    // Matched against the claims of the render that drew, the same state has nothing left to draw
    it('replays the same state as the early return', async () => {
      const view = await drawnView(proto, viewKind);
      await startFullRender(view);
      await update(view);

      await releaseLoad();

      expect(pathsTaken()).toEqual(['full', 'skip']);
      cancelLateConfigRechecks(view);
    });

    it('replays a property reorder made during the load as the reorder fast path, over the cards the render drew', async () => {
      const view = await drawnView(proto, viewKind);
      await startFullRender(view);
      view.order = ['note.c', 'note.a', 'note.b'];
      await update(view);
      expect(view.updatePropertyOrder).not.toHaveBeenCalled();

      await releaseLoad();

      expect(pathsTaken()).toEqual(['full', 'reorder']);
      expect(view.updatePropertyOrder).toHaveBeenCalledTimes(1);
      expectAfterTheDraw(view, view.updatePropertyOrder);
    });

    it('replays a note edit made during the load in place, over the cards the render drew', async () => {
      const view = await drawnView(proto, viewKind);
      await startFullRender(view);
      editNote(view, 'b.md');
      await update(view);

      await releaseLoad();

      expect(pathsTaken()).toEqual(['full', 'in-place']);
      expect(view.updateCardsInPlace).toHaveBeenCalledTimes(1);
      expectAfterTheDraw(view, view.updateCardsInPlace);
    });

    it('collapses every update made during the load into one replay of the latest state', async () => {
      const view = await drawnView(proto, viewKind);
      await startFullRender(view);
      editNote(view, 'a.md');
      await update(view);
      editNote(view, 'b.md');
      await update(view);
      await update(view);

      await releaseLoad();

      expect(view.onDataUpdated).toHaveBeenCalledTimes(1);
      expect(pathsTaken()).toEqual(['full', 'in-place']);
      expect(view.updateCardsInPlace).toHaveBeenCalledTimes(1);
      expect(view.updateCardsInPlace.mock.calls[0][0]).toEqual(
        new Set(['a.md', 'b.md'])
      );
    });

    // Without the un-claim the same state would replay as the early return, over cards this render never drew
    it.each([
      [
        'its content load rejects',
        (view: RenderPathStub, failure: Error) => {
          void view;
          contentLoads.waiting.shift()?.reject(failure);
        },
      ],
      [
        'its tail throws',
        (view: RenderPathStub, failure: Error) => {
          view.cardRenderer.cleanup.mockImplementationOnce(() => {
            throw failure;
          });
          contentLoads.waiting.shift()?.resolve();
        },
      ],
    ])(
      'un-claims a render that throws when %s, and the replay renders in full',
      async (_how, fail) => {
        const failure = new Error('render threw past its claim');
        const view = await drawnView(proto, viewKind);
        await startFullRender(view);
        const claimed = view.renderState.lastRenderHash;
        await update(view);
        let state: { pending: boolean; hash: string } | undefined;
        onNextReplay(view, () => {
          state = {
            pending: view.renderState.fullRenderPending,
            hash: view.renderState.lastRenderHash,
          };
        });

        contentLoads.hold = false;
        fail(view, failure);
        await settle();

        expect(state).toEqual({ pending: false, hash: '' });
        expect(pathsTaken()).toEqual(['full', 'full']);
        expect(consoleError).toHaveBeenCalledWith(
          'Dynamic Views: render failed',
          failure
        );
        // The replay drew the same state and claimed it again
        expect(view.renderState.lastRenderHash).toBe(claimed);
        expect(view.renderState.fullRenderPending).toBe(false);
      }
    );

    it('replays nothing after an unload during the load', async () => {
      const view = await drawnView(proto, viewKind);
      await startFullRender(view);
      await update(view);

      // What both views' onunload does to the render in flight
      view.renderState.abortController?.abort();
      await releaseLoad();

      expect(view.onDataUpdated).not.toHaveBeenCalled();
      expect(view.renderState.fullRenderPending).toBe(false);
      expect(view.renderState.lastRenderHash).toBe('');
      expect(pathsTaken()).toEqual(['full']);
    });

    it("leaves a shuffle made during the load to the replay, which scrolls to the shuffle's target", async () => {
      const view = await drawnView(proto, viewKind);
      await startFullRender(view);
      view.scrollEl.scrollTop = DEEP_SCROLL_TOP;
      // Past the throttle, as update() goes
      view.lastDataUpdateTime.value = 0;
      view.shuffle([]);
      await settle();
      const target = view.pendingShuffleScroll;
      expect(target).not.toBeNull();
      expect(view.pendingDataUpdate).toBe(true);
      let targetAtReplay: RenderPathStub['pendingShuffleScroll'] = null;
      onNextReplay(view, () => {
        targetAtReplay = view.pendingShuffleScroll;
      });

      await releaseLoad();

      expect(targetAtReplay).toBe(target);
      expect(pathsTaken()).toEqual(['full', 'full']);
      expect(view.pendingShuffleScroll).toBeNull();
      // An ungrouped view's shuffle target is the top
      expect(view.scrollEl.scrollTop).toBe(0);
    });

    // The saved position follows a scroll a frame later, so without the render's own record the replay would put back the pre-render position
    it('keeps the scroll the render restored by anchor when a same-state update replays as the early return', async () => {
      const view = await drawnView(proto, viewKind);
      document.body.appendChild(view.scrollEl);
      Object.defineProperty(view.scrollEl, 'clientHeight', { value: 600 });
      Object.defineProperty(view.scrollEl, 'scrollHeight', { value: 5000 });
      view.scrollPreservation = new ScrollPreservation({
        leafId: 'leaf',
        scrollEl: view.scrollEl,
        registerEvent: () => {},
        register: () => {},
        app: { workspace: { on: () => ({}) } } as unknown as App,
      });
      // The drawn cards as measured: a.md spans the pane top, 200px above it
      Object.assign(view.virtualItems[0], { y: 1000, height: 400 });
      Object.assign(view.virtualItems[1], { y: 1400, height: 400 });
      view.scrollEl.scrollTop = DEEP_SCROLL_TOP;
      // Stands in for the scroll handler's save a frame after the user's scroll
      view.scrollPreservation.recordCurrentPosition();

      await startFullRender(view);
      await update(view);
      await releaseLoad();

      expect(pathsTaken()).toEqual(['full', 'skip']);
      // The rebuilt a.md sits at 0, so the anchor restore puts it back 200px above the pane top
      expect(view.scrollEl.scrollTop).toBe(200);
      cancelLateConfigRechecks(view);
    });

    it('starts no batch while the render is pending', async () => {
      const view = await drawnView(proto, viewKind);
      underfilledPane(view);
      await startFullRender(view);

      view.checkAndLoadMore(view.settings);

      expect(view.appendBatch).not.toHaveBeenCalled();
      expect(view.isLoading).toBe(false);
    });
  }
);

// Masonry's fill check runs a frame after its render, from setupInfiniteScroll; Grid's runs at the end of the tail itself, so it must find the flag already down
describe('Grid full render — fill check', () => {
  afterEach(() => {
    contentLoads.hold = false;
    contentLoads.waiting.length = 0;
    document.body.empty();
  });

  it('starts a batch once a render that waited on its load draws underfilled', async () => {
    const view = await drawnView(DynamicViewsGridView.prototype, 'grid');
    underfilledPane(view);
    await startFullRender(view);

    await releaseLoad();

    expect(view.appendBatch).toHaveBeenCalledTimes(1);
    expect(view.isLoading).toBe(true);
  });
});

// The rebuild drops the old line, and a restore at the bottom edge against content short by its height clamps scrollTop a line up for good
describe('Masonry full render — end-of-view line', () => {
  /** renderPathStub run through to the restore with no cards to draw. One card already displayed stands in for the rebuilt window — resetVirtualState is a spy that leaves it, so it survives the rebuild — and its one entry is the whole result. */
  function fullRenderStub(): {
    view: RenderPathStub;
    lineAtRestore: () => boolean | undefined;
  } {
    const view = renderPathStub(DynamicViewsMasonryView.prototype, 'masonry');
    let lineAtRestore: boolean | undefined;
    Object.assign(view, {
      data: { groupedData: [{ hasKey: () => false, entries: [] }], data: [] },
      virtualItems: [
        { cardData: { path: 'a.md' }, height: 200, groupKey: undefined },
      ],
      // An ordering change keeps the redraw anchor out of the way, leaving the plain restore
      consumeOrderingChange: vi.fn(() => true),
      recalculateTotalEntries: vi.fn(() => {
        Object.assign(view, { totalEntries: 1 });
      }),
      isEmbedded: false,
      resetVirtualState: vi.fn(),
      scrollPreservation: {
        clearSavedPosition: vi.fn(),
        recordCurrentPosition: vi.fn(),
        restoreAfterRender: vi.fn(() => {
          lineAtRestore = !!view.containerEl.querySelector(
            '.dynamic-views-end-indicator'
          );
        }),
      },
    });
    // The line is only ever added to a connected container
    document.body.appendChild(view.scrollEl);
    return { view, lineAtRestore: () => lineAtRestore };
  }

  afterEach(() => {
    document.body.empty();
  });

  it('is in place by the time the render restores scroll', async () => {
    const consoleError = vi.spyOn(console, 'error');
    const { view, lineAtRestore } = fullRenderStub();

    await update(view);

    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
    expect(lineAtRestore()).toBe(true);
  });
});
