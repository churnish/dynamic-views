/**
 * Which path both views' processDataUpdate takes for a config change: a Property color transition, a property shown or hidden, or a reorder forced through the full render takes the full render with the deep scroll and content caches kept, and a property reorder takes updatePropertyOrder only when the order is the one render input that moved. A fold drawn surgically leaves the next update on the early return or the in-place path, and a fold set changed without being drawn takes the full render, even after a later surgical toggle of another group. A heading click runs the shared fold handlers for real, with each view's card work a spy: a collapse claims its fold, an expand claims its unfold once drawn, claims it without drawing below a group the render budget cut short, and claims nothing when it bails during its content load, toggles during that load queue the update whose full render draws them, and a batch append heads a folded group the first render's budget left out. An update arriving while a full render loads waits for it and replays once it has drawn. An early return over an underfilled pane starts its batch in the update's own task. A suite runs Masonry's full render to its scroll restore, for where the end-of-view line lands. A note created at the front of the sort leaves a pane at the top there, unless a card holds focus before the content load, gives back the focus a card took during it, and a pane scrolled away from the top holds its cards in place. A last suite races folds against the three loads — a pending full render's, a batch's, an expand's: a toggle during any of them only flips the state and is drawn by the update it queues, every card once, in display order, after its load.
 *
 * Driven off the prototype with createViewStub as `this`, as hidden-render-replay.test.ts is, with the content load and the card data mocked and every tail step that measures or observes a spy, so a full render draws in jsdom. A case's first update draws in full, leaving claims for the next to compare against. Once `haltAtSort` is set, createViewStub's sortState throws on the first read past the batch reset, so the update under test stops there, into the render's own catch. updatePropertyOrder, updateCardsInPlace and consumeOrderingChange are spies: the first marks the reorder fast path, the second the in-place path, the third the full render. The waiting-update cases hold the content load instead, and read each update's path off chooseRenderPath. The race suite runs each view's own batch, expand and evict paths, group index and totals, and each card records whether a settled load covered it before it was drawn.
 */

import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type Mock,
} from 'vitest';
import type { App, BasesEntry, TFile } from 'obsidian';
import {
  cancelLateConfigRechecks,
  chooseRenderPath,
  type RenderPath,
} from '../../src/bases/change-detection';
import type { GroupExpansion } from '../../src/bases/card-view-shared';
import { DynamicViewsGridView } from '../../src/bases/grid-view';
import { DynamicViewsMasonryView } from '../../src/bases/masonry-view';
import { PLUGIN_SETTINGS, VIEW_DEFAULTS } from '../../src/constants';
import { ScrollPreservation } from '../../src/core/scroll-preservation';
import type { ResolvedSettings, ViewKind } from '../../src/types';
import { installFakeRaf, type FakeRaf } from '../helpers/frame-queue';
import {
  createViewStub,
  INITIAL_COUNT,
  RENDER_HALT,
  type StubGroup,
  type ViewStub,
} from '../helpers/view-stub';

/** Every content load: settled at once, unless `hold` is set, which keeps each one with entries waiting until the test settles it. A load of no entries settles at once either way, as the real one does within microtasks. `loaded` gathers the path of every entry a settled load covered. */
const contentLoads = vi.hoisted(() => ({
  hold: false,
  waiting: [] as { resolve: () => void; reject: (error: Error) => void }[],
  loaded: new Set<string>(),
}));

vi.mock('../../src/bases/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/bases/utils')>()),
  loadContentForEntries: vi.fn((entries: BasesEntry[]) => {
    const record = () => {
      for (const entry of entries) contentLoads.loaded.add(entry.file.path);
    };
    if (!contentLoads.hold || entries.length === 0) {
      record();
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      contentLoads.waiting.push({
        resolve: () => {
          record();
          resolve();
        },
        reject,
      });
    });
  }),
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

// Past the stub's first batch, so a settings change resets it
const DEEP_ITEM_COUNT = INITIAL_COUNT * 5;
const DEEP_SCROLL_TOP = 1200;

interface StubItem {
  cardData: { path: string };
  y: number;
  height: number;
}

interface RenderPathStub extends ViewStub {
  order: string[];
  virtualItemCount: number;
  totalEntries: number;
  contentCache: {
    textPreviews: WeakMap<object, string>;
    images: WeakMap<object, unknown>;
  };
  pendingShuffleScroll: { groupIndex: number | null } | null;
  virtualItems: StubItem[];
  scrollPreservation: ScrollPreservation | null;
  cardRenderer: { cleanup: ReturnType<typeof vi.fn> };
  updatePropertyOrder: ReturnType<typeof vi.fn>;
  updateCardsInPlace: ReturnType<typeof vi.fn>;
  consumeOrderingChange: ReturnType<typeof vi.fn>;
  restoreEphemeralScroll: ReturnType<typeof vi.fn>;
  onLayoutSettled: ReturnType<typeof vi.fn>;
  appendBatch: ReturnType<typeof vi.fn>;
  onDataUpdated: Mock<() => void>;
  invalidateRender(): void;
  toggleGroupCollapse(collapseKey: string, headerEl: HTMLElement): void;
  evictGroupItems: ReturnType<typeof vi.fn>;
  drawExpandedGroup: Mock<
    (groupEl: HTMLElement, expansion: GroupExpansion) => void
  >;
  checkAndLoadMore(settings: ResolvedSettings): void;
  shuffle(files: TFile[]): void;
}

function makeEntry(path: string): BasesEntry {
  return { file: { path, stat: { mtime: 1 } } } as unknown as BasesEntry;
}

/** createViewStub's view over two notes, with what the full render's tail reads. `settings`, `order` and `shuffleGeneration` are read live, so a test changes them between updates. */
function renderPathStub(proto: object, viewKind: ViewKind): RenderPathStub {
  // Loads settled for an earlier case's view must not mark this one's cards loaded
  contentLoads.loaded.clear();
  const view = createViewStub(proto, { viewKind });
  // jsdom lays nothing out, so scrollTop needs a backing value of its own to show whether the render reset it
  let scrollTop = 0;
  Object.defineProperty(view.scrollEl, 'scrollTop', {
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value;
    },
  });
  // Obsidian's DOM helper, which tests/setup.ts does not polyfill
  Object.assign(view.containerEl, {
    setCssProps: (props: Record<string, string>) => {
      for (const [name, value] of Object.entries(props)) {
        view.containerEl.style.setProperty(name, value);
      }
    },
  });
  const entries = [makeEntry('a.md'), makeEntry('b.md')];
  const stub: RenderPathStub = Object.assign(view, {
    order: ['note.a', 'note.b'],
    virtualItemCount: 0,
    totalEntries: entries.length,
    data: {
      groupedData: [{ hasKey: () => false, entries }],
      data: entries,
    },
    scrollRestoreState: null,
    deferredMountState: null,
    lastColumnCount: 0,
    lastLayoutColumnCount: 0,
    orderingKey: () => 'file.name:ASC',
    shownFormulaIds: () => [],
    addFormulaResultChanges: vi.fn(),
    updatePropertyOrder: vi.fn(),
    updateCardsInPlace: vi.fn(() => Promise.resolve()),
    consumeOrderingChange: vi.fn(() => false),
    // The full render's tail: each card a bare element in its slot, every step that measures or observes a spy
    cardNavMemory: { lastFocusedPath: null, hoveredCard: null },
    keyboardNav: null,
    focusCleanup: null,
    groupContainers: new Map(),
    lastGroup: { key: undefined, container: null },
    cardSlots: new WeakMap(),
    cachedGroupOffsets: new Map(),
    resetVirtualState: vi.fn(() => {
      stub.virtualItems = [];
    }),
    cardRenderer: { cleanup: vi.fn(), clipPosterCards: vi.fn() },
    // Each card records its note and whether a settled load covered it before it was drawn
    renderCard: vi.fn((slot: HTMLElement, card: { path: string }) => {
      const el = slot.createDiv('card');
      el.dataset.path = card.path;
      el.dataset.loaded = String(contentLoads.loaded.has(card.path));
      return { el, cleanup: vi.fn() };
    }),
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
    onLayoutSettled: vi.fn(),
    appendBatch: vi.fn(() => Promise.resolve()),
    // A heading click's card work, per view; the shared fold handlers around it run for real
    evictGroupItems: vi.fn(),
    drawExpandedGroup: vi.fn(),
    // As the views' own does, past the CSS fast path
    onDataUpdated: vi.fn(() => queueMicrotask(() => stub.processDataUpdate())),
  }) as unknown as RenderPathStub;
  stub.config.getOrder = () => stub.order;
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

/** The heading the last full render drew for the group `key`. */
function headingOf(view: RenderPathStub, key: string): HTMLElement {
  const heading = view.containerEl
    .querySelector(`.dynamic-views-group[data-group-key="${key}"]`)
    ?.parentElement?.querySelector<HTMLElement>('.bases-group-heading');
  if (!heading) throw new Error(`no heading for ${key}`);
  return heading;
}

/** A click on group `key`'s heading, through the view's own toggleGroupCollapse, with any expand it starts let run past its content load. The pane is connected first: an expand bails on a group no longer in the document. */
async function clickHeading(view: RenderPathStub, key: string): Promise<void> {
  if (!view.scrollEl.isConnected) document.body.appendChild(view.scrollEl);
  view.toggleGroupCollapse(key, headingOf(view, key));
  await settle();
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
    // A heading click connects the pane
    document.body.empty();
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
          disableImageViewer: !PLUGIN_SETTINGS.disableImageViewer,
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

    await clickHeading(view, 'A');
    await update(view);

    expect(earlyReturnRestore).toHaveBeenCalledTimes(1);
    expect(view.consumeOrderingChange).not.toHaveBeenCalled();
    cancelLateConfigRechecks(view);
  });

  it('takes the in-place path for a note edit after a fold drawn surgically', async () => {
    const view = renderPathStub(proto, viewKind);
    inGroups(view, 'A');
    await settledDeepView(view);

    await clickHeading(view, 'A');
    editNote(view, 'b.md');
    await update(view);

    expect(view.updateCardsInPlace).toHaveBeenCalledTimes(1);
    expect(view.consumeOrderingChange).not.toHaveBeenCalled();
  });

  it('takes the reorder fast path for a property reorder after a fold drawn surgically', async () => {
    const view = renderPathStub(proto, viewKind);
    inGroups(view, 'A');
    await settledDeepView(view);

    await clickHeading(view, 'A');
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
      (view: RenderPathStub) => clickHeading(view, 'B'),
    ],
    [
      'an expand that bailed, then a collapse',
      ['A'],
      (view: RenderPathStub) => view.collapsedGroups.delete('A'),
      (view: RenderPathStub) => clickHeading(view, 'B'),
    ],
    [
      'a collapse left undrawn, then an expand',
      ['B'],
      (view: RenderPathStub) => view.collapsedGroups.add('A'),
      (view: RenderPathStub) => clickHeading(view, 'B'),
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
      await drawnToggle(view);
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
    inGroups(view, 'A');
    const sectionEl = view.containerEl.createDiv('dynamic-views-group-section');
    const heading = sectionEl.createDiv('bases-group-heading');
    sectionEl.createDiv('dynamic-views-group');

    view.toggleGroupCollapse('A', heading);

    expect(view.renderState.lastDrawnFolds).toBeNull();
  });
});

/** Groups of `count` notes each, keyed and ordered as given and grouped by a property as Bases groups them, with `folded` folded before the first render draws them. */
function inSizedGroups(
  view: RenderPathStub,
  sizes: Record<string, number>,
  folded: string[]
): void {
  const groups: StubGroup[] = Object.entries(sizes).map(([key, count]) => ({
    hasKey: () => true,
    key,
    entries: Array.from({ length: count }, (_, i) =>
      makeEntry(`${key}-${i}.md`)
    ),
  }));
  view.data.groupedData = groups;
  view.data.data = groups.flatMap((group) => group.entries);
  view.config.groupBy = { property: 'note.group' };
  for (const key of folded) view.collapsedGroups.add(key);
}

/** A connected view over `sizes`, drawn once in full with `folded` folded, its spies cleared. The first render's budget is INITIAL_COUNT cards. */
async function foldView(
  proto: object,
  viewKind: ViewKind,
  sizes: Record<string, number>,
  folded: string[] = []
): Promise<RenderPathStub> {
  const view = renderPathStub(proto, viewKind);
  inSizedGroups(view, sizes, folded);
  document.body.appendChild(view.scrollEl);
  await update(view);
  clearSpies(view);
  return view;
}

/** Holds every content load from here, so an expand stops at its own. */
function holdLoads(): void {
  contentLoads.hold = true;
}

/** Lets every held load return in the order they started, then lets the expands waiting on them run. */
async function releaseLoads(): Promise<void> {
  contentLoads.hold = false;
  for (const load of contentLoads.waiting.splice(0)) {
    load.resolve();
    await settle();
  }
}

/** The expansion the view's drawExpandedGroup was handed, its only call. */
function drawnExpansion(view: RenderPathStub): GroupExpansion {
  expect(view.drawExpandedGroup).toHaveBeenCalledTimes(1);
  return view.drawExpandedGroup.mock.calls[0][1];
}

/** The group key of every section in the view, in page order, each marked when its heading reads folded. */
function sectionsShown(view: RenderPathStub): string[] {
  return Array.from(
    view.containerEl.querySelectorAll<HTMLElement>(
      '.dynamic-views-group-section'
    ),
    (section) => {
      const key =
        section.querySelector<HTMLElement>('.dynamic-views-group')?.dataset
          .groupKey ?? '?';
      const folded = section
        .querySelector('.bases-group-heading')
        ?.classList.contains('is-collapsed');
      return folded ? `${key} (folded)` : key;
    }
  );
}

/** The note of every card drawn under group `key`, in page order, across every section the group has. */
function cardsIn(view: RenderPathStub, key: string): string[] {
  return Array.from(
    view.containerEl.querySelectorAll<HTMLElement>(
      `.dynamic-views-group[data-group-key="${key}"] .card`
    ),
    (card) => card.dataset.path ?? '?'
  );
}

/** The view's own appendBatch over the window `previousVirtualItemCount` to `currCount`, as infinite scroll starts one. */
async function appendBatchTo(
  proto: object,
  view: RenderPathStub,
  currCount: number
): Promise<void> {
  const append = (
    proto as {
      appendBatch(this: RenderPathStub, settings: ResolvedSettings): unknown;
    }
  ).appendBatch;
  view.virtualItemCount = currCount;
  view.isLoading = true;
  await append.call(view, view.settings);
  await settle();
}

describe.each(VIEWS)('%s group fold handlers', (_name, proto, viewKind) => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
    contentLoads.hold = false;
    contentLoads.waiting.length = 0;
    document.body.empty();
  });

  it("collapse empties the group, evicts its items under the group's own key and claims its fold", async () => {
    const view = await foldView(proto, viewKind, { A: 2, B: 2 });
    const groupEl = headingOf(view, 'B').parentElement!.querySelector(
      '.dynamic-views-group'
    )!;

    await clickHeading(view, 'B');

    expect(groupEl.childElementCount).toBe(0);
    expect(view.evictGroupItems).toHaveBeenCalledExactlyOnceWith('B');
    expect(view.renderState.lastDrawnFolds).toEqual(new Set(['B']));
    expect(sectionsShown(view)).toEqual(['A', 'B (folded)']);
  });

  it('collapse with no group element under its heading evicts and claims nothing', async () => {
    const view = await foldView(proto, viewKind, { A: 2, B: 2 });

    view.toggleGroupCollapse('B', document.createElement('div'));

    expect(view.collapsedGroups.has('B')).toBe(true);
    expect(view.evictGroupItems).not.toHaveBeenCalled();
    expect(view.renderState.lastDrawnFolds).toEqual(new Set());
  });

  it("expand draws the group's entries into its container and claims the unfold", async () => {
    const view = await foldView(proto, viewKind, { A: 2, B: 3 }, ['B']);
    const groupEl = headingOf(view, 'B').parentElement!.querySelector(
      '.dynamic-views-group'
    );

    await clickHeading(view, 'B');

    const expansion = drawnExpansion(view);
    expect(view.drawExpandedGroup.mock.calls[0][0]).toBe(groupEl);
    expect(expansion.groupKey).toBe('B');
    expect(expansion.entries.map((entry) => entry.file.path)).toEqual([
      'B-0.md',
      'B-1.md',
      'B-2.md',
    ]);
    expect(expansion.cards).toHaveLength(3);
    expect(view.renderState.lastDrawnFolds).toEqual(new Set());
  });

  // The flat index of the group's first card, which numbers its cards, comes from the data: a walk over the page counts only the cards virtual scroll has mounted
  it.each([
    ['the first group', { A: 3, B: 2, C: 4 }, ['A'], 'A', 0],
    ['every unfolded group above', { A: 3, B: 2, C: 4 }, ['C'], 'C', 5],
    ['no folded group above', { A: 3, B: 2, C: 4 }, ['A', 'C'], 'C', 2],
  ])(
    'expand numbers its cards from %s',
    async (_case, sizes, folded, expanded, startIndex) => {
      const view = await foldView(proto, viewKind, sizes, folded);
      for (const card of view.containerEl.querySelectorAll('.card')) {
        card.remove();
      }

      await clickHeading(view, expanded);

      expect(drawnExpansion(view).startIndex).toBe(startIndex);
    }
  );

  // The first render's budget cuts A short at INITIAL_COUNT cards, and the folded heading below it is drawn regardless. Drawing C there would break the flat prefix the batches map their window onto.
  it('expand below a group the render budget cut short draws nothing, claims the unfold and recounts the total', async () => {
    const view = await foldView(proto, viewKind, { A: 12, C: 2 }, ['C']);

    await clickHeading(view, 'C');

    expect(view.drawExpandedGroup).not.toHaveBeenCalled();
    expect(
      (view as unknown as { recalculateTotalEntries: Mock })
        .recalculateTotalEntries
    ).toHaveBeenCalledTimes(1);
    expect(view.renderState.lastDrawnFolds).toEqual(new Set());
    expect(sectionsShown(view)).toEqual(['A', 'C']);
  });

  // The view's own drawing, past the spy: the index each card is rendered with is the one keyboard navigation and the mount order read
  it('expand renders its cards numbered on from the flat index', async () => {
    const view = await foldView(proto, viewKind, { A: 3, B: 2 }, ['B']);
    const drawExpandedGroup = (
      proto as unknown as {
        drawExpandedGroup: (
          groupEl: HTMLElement,
          expansion: GroupExpansion
        ) => void;
      }
    ).drawExpandedGroup;
    Object.assign(view, {
      drawExpandedGroup: vi.fn(drawExpandedGroup),
      virtualItemsByGroup: new Map(),
    });
    const renderCard = (view as unknown as { renderCard: Mock }).renderCard;
    renderCard.mockClear();

    await clickHeading(view, 'B');

    expect(renderCard.mock.calls.map((call) => call[3])).toEqual([3, 4]);
    expect(view.renderState.lastDrawnFolds).toEqual(new Set());
  });

  it.each([
    [
      'a new render started',
      (view: RenderPathStub) => {
        view.renderState.version++;
      },
    ],
    [
      'a full render replaced its group',
      (view: RenderPathStub) => {
        headingOf(view, 'B').parentElement!.remove();
      },
    ],
  ])(
    'expand draws and claims nothing when %s during its content load',
    async (_case, interrupt) => {
      const view = await foldView(proto, viewKind, { A: 2, B: 2 }, ['B']);
      holdLoads();
      await clickHeading(view, 'B');

      interrupt(view);
      await releaseLoads();

      expect(view.drawExpandedGroup).not.toHaveBeenCalled();
      expect(view.renderState.lastDrawnFolds).toEqual(new Set(['B']));
    }
  );

  it('expand draws nothing when the group is folded again during its content load', async () => {
    const view = await foldView(proto, viewKind, { A: 2, B: 2 }, ['B']);
    holdLoads();
    await clickHeading(view, 'B');

    await clickHeading(view, 'B');
    await releaseLoads();

    expect(view.drawExpandedGroup).not.toHaveBeenCalled();
    expect(view.collapsedGroups.has('B')).toBe(true);
    expect(view.renderState.lastDrawnFolds).toEqual(new Set(['B']));
    expect(sectionsShown(view)).toEqual(['A', 'B (folded)']);
  });

  // The second and third toggles only flip the state while the first expand loads, so the expand draws nothing and the update they queue draws the group in its full render
  it('an unfold, fold and unfold within one content load draw the group once, in the full render they queue', async () => {
    const view = await foldView(proto, viewKind, { A: 2, B: 2 }, ['B']);
    holdLoads();
    await clickHeading(view, 'B');
    await clickHeading(view, 'B');
    await clickHeading(view, 'B');
    expect(contentLoads.waiting).toHaveLength(1);
    expect(view.pendingDataUpdate).toBe(true);
    vi.mocked(chooseRenderPath).mockClear();

    await releaseLoads();

    expect(view.drawExpandedGroup).not.toHaveBeenCalled();
    expect(pathsTaken()).toEqual(['full']);
    expect(cardsIn(view, 'B')).toEqual(['B-0.md', 'B-1.md']);
    expect(view.renderState.lastDrawnFolds).toEqual(new Set());
    expect(sectionsShown(view)).toEqual(['A', 'B']);
  });

  // The first render stops at the first unfolded group past its budget, so a folded group further down has no heading until a batch reaches it
  it.each([
    [
      'between two unfolded groups',
      { A: 12, C: 1, B: 1, D: 1 },
      [15],
      ['A', 'C', 'B (folded)', 'D'],
    ],
    [
      'last, right below a group ending the window',
      { A: 12, C: 1, B: 1 },
      [13],
      ['A', 'C', 'B (folded)'],
    ],
    [
      'below a group the first batch cuts short',
      { A: 12, C: 5, B: 1, D: 1 },
      [15, 18],
      ['A', 'C', 'B (folded)', 'D'],
    ],
    // The first render drew this heading under the group its budget cut short
    [
      'already headed by the first render',
      { A: 12, B: 1, C: 1 },
      [13],
      ['A', 'B (folded)', 'C'],
    ],
  ])(
    'a batch heads a folded group %s',
    async (_case, sizes, windows, sections) => {
      const view = await foldView(proto, viewKind, sizes, ['B']);
      view.totalEntries = windows.at(-1)!;

      for (const currCount of windows) {
        await appendBatchTo(proto, view, currCount);
      }

      expect(sectionsShown(view)).toEqual(sections);
    }
  );

  it('a batch whose window ends inside a group heads no folded group below it', async () => {
    const view = await foldView(proto, viewKind, { A: 12, C: 5, B: 1, D: 1 }, [
      'B',
    ]);
    view.totalEntries = 18;

    await appendBatchTo(proto, view, 15);

    expect(sectionsShown(view)).toEqual(['A', 'C']);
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

/** Asserts `spy` first ran after the pending render's tail, which ends with onLayoutSettled. */
function expectAfterTheDraw(
  view: RenderPathStub,
  spy: ReturnType<typeof vi.fn>
): void {
  const tailEnd = view.onLayoutSettled.mock.invocationCallOrder.at(-1);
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

// Both views run it through CardViewShared.endSkipPath, in the update's own task: a frame's wait bought nothing, since the check's reads force no layout after the scroll restore
describe.each(VIEWS)(
  '%s early return — fill check',
  (_name, proto, viewKind) => {
    afterEach(() => {
      contentLoads.hold = false;
      contentLoads.waiting.length = 0;
      document.body.empty();
    });

    it("starts a batch over an underfilled pane in the update's own task", async () => {
      const view = await drawnView(proto, viewKind);
      underfilledPane(view);

      // No await: everything up to the early return runs synchronously, so a check deferred to a frame or a microtask has not run yet
      view.lastDataUpdateTime.value = 0;
      view.processDataUpdate();

      expect(pathsTaken()).toEqual(['skip']);
      expect(view.appendBatch).toHaveBeenCalledTimes(1);
      expect(view.isLoading).toBe(true);
      cancelLateConfigRechecks(view);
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

// Native Bases views keep a pane at the top there with the new note in view, as a feed does; away from the top the card views hold the cards on screen in place
describe.each(VIEWS)(
  '%s note created at the front of the sort',
  (_name, proto, viewKind) => {
    const CARD_HEIGHT = 300;

    /** A view drawn over a.md and b.md in one column of CARD_HEIGHT cards, its pane connected and scrolled to `scrollTop`. */
    async function drawnAt(scrollTop: number): Promise<RenderPathStub> {
      const view = renderPathStub(proto, viewKind);
      // Grid measures its rows, and Masonry lays out its cards through updateLayoutRef, each before the scroll restore reads where the anchor card went
      const layOut = (): void => {
        view.virtualItems.forEach((item, index) =>
          Object.assign(item, { y: index * CARD_HEIGHT, height: CARD_HEIGHT })
        );
      };
      const { renderCard } = view as unknown as {
        renderCard: (
          slot: HTMLElement,
          card: { path: string }
        ) => { el: HTMLElement };
      };
      Object.assign(view, {
        measureAllCardPositions: vi.fn(layOut),
        updateLayoutRef: { current: layOut },
        // The focus restore finds the item at its index, which the real index rebuild keeps equal to its array position
        rebuildGroupIndex: vi.fn(() => {
          view.virtualItems.forEach((item, index) =>
            Object.assign(item, { index })
          );
        }),
        // Focusable, as the renderer's cards are
        renderCard: vi.fn((slot: HTMLElement, card: { path: string }) => {
          const handle = renderCard(slot, card);
          handle.el.tabIndex = -1;
          return handle;
        }),
      });
      document.body.appendChild(view.scrollEl);
      Object.defineProperty(view.scrollEl, 'clientHeight', { value: 600 });
      Object.defineProperty(view.scrollEl, 'scrollHeight', { value: 5000 });
      await update(view);
      view.scrollEl.scrollTop = scrollTop;
      return view;
    }

    /** A note created now under a sort by created time, newest first: it heads the result. */
    function createAtFront(view: RenderPathStub): void {
      const entries = [makeEntry('new.md'), ...view.data.data];
      view.data = {
        groupedData: [{ hasKey: () => false, entries }],
        data: entries,
      };
    }

    function cardOf(view: RenderPathStub, path: string): HTMLElement {
      const card = view.containerEl.querySelector<HTMLElement>(
        `.card[data-path="${path}"]`
      );
      if (!card) throw new Error(`no card for ${path}`);
      return card;
    }

    afterEach(() => {
      contentLoads.hold = false;
      contentLoads.waiting.length = 0;
      document.body.empty();
    });

    it('keeps a pane at the top there, with the new note in view', async () => {
      const view = await drawnAt(0);
      createAtFront(view);

      await update(view);

      expect(view.virtualItems[0].cardData.path).toBe('new.md');
      expect(view.scrollEl.scrollTop).toBe(0);
      cancelLateConfigRechecks(view);
    });

    // The control: proves the harness reaches the anchor restore, so the case above is not passing vacuously
    it('holds the card on screen in place in a pane scrolled away from the top', async () => {
      const view = await drawnAt(150);
      createAtFront(view);

      await update(view);

      // a.md spanned the pane top 150px above it, and the new note above it moved it down one card
      expect(view.scrollEl.scrollTop).toBe(CARD_HEIGHT + 150);
      cancelLateConfigRechecks(view);
    });

    // The focus restore never scrolls, so dropping the anchor would leave the focused card wherever the new notes pushed it
    it('anchors at the top while a card holds focus, and gives the focus back', async () => {
      const view = await drawnAt(0);
      const focused = cardOf(view, 'a.md');
      focused.tabIndex = -1;
      focused.focus();
      createAtFront(view);

      await update(view);

      expect(view.scrollEl.scrollTop).toBe(CARD_HEIGHT);
      expect(document.activeElement).toBe(cardOf(view, 'a.md'));
      cancelLateConfigRechecks(view);
    });

    // The anchoring decision precedes the content load, so a card focused during it leaves the render unanchored, and the rebuild must still give its focus back
    it('stays at the top, and gives back the focus a card took during the content load', async () => {
      const view = await drawnAt(0);
      contentLoads.hold = true;
      createAtFront(view);
      await update(view);
      expect(view.renderState.fullRenderPending).toBe(true);
      const focused = cardOf(view, 'a.md');
      focused.focus();

      await releaseLoad();

      expect(focused.isConnected).toBe(false);
      expect(view.scrollEl.scrollTop).toBe(0);
      expect(document.activeElement).toBe(cardOf(view, 'a.md'));
      cancelLateConfigRechecks(view);
    });
  }
);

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

/** What a race view exposes past renderPathStub: the loading state and the per-group records its real batch, expand and evict paths keep. */
interface RaceView extends RenderPathStub {
  expandLoading: string | null;
  virtualItemsByGroup: Map<string | undefined, unknown[]>;
  trailingUpdate: { timeoutId: number | null };
  unfoldAllGroups(): void;
}

/** A pane 400px tall over content of `scrollHeight`: UNDERFILLED sits inside the fill threshold, FILLED far outside it. */
const UNDERFILLED = 500;
const FILLED = 50_000;

function setPane(view: RenderPathStub, scrollHeight: number): void {
  Object.defineProperty(view.scrollEl, 'clientHeight', {
    value: 400,
    configurable: true,
  });
  Object.defineProperty(view.scrollEl, 'scrollHeight', {
    value: scrollHeight,
    configurable: true,
  });
}

/** `count` notes of group `key`, in order. */
function notesOf(key: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${key}-${i}.md`);
}

function duplicateCards(view: RenderPathStub): string[] {
  const seen = new Set<string>();
  const twice: string[] = [];
  for (const card of view.containerEl.querySelectorAll<HTMLElement>('.card')) {
    const path = card.dataset.path ?? '?';
    if (seen.has(path)) twice.push(path);
    seen.add(path);
  }
  return twice;
}

function cardsDrawnBeforeTheirLoad(view: RenderPathStub): string[] {
  return Array.from(
    view.containerEl.querySelectorAll<HTMLElement>(
      '.card[data-loaded="false"]'
    ),
    (card) => card.dataset.path ?? '?'
  );
}

function hasEndLine(view: RenderPathStub): boolean {
  return !!view.containerEl.querySelector('.dynamic-views-end-indicator');
}

/** Asserts the cards on the page, and the view's items, are the unfolded notes in display order from the first: none drawn twice, none skipped. */
function expectDrawnInDisplayOrder(view: RenderPathStub): void {
  const shown = view.data.groupedData
    .filter((group) => !view.collapsedGroups.has(group.key ?? ''))
    .flatMap((group) => group.entries.map((entry) => entry.file.path));
  const onPage = Array.from(
    view.containerEl.querySelectorAll<HTMLElement>('.card'),
    (card) => card.dataset.path
  );
  expect(onPage).toEqual(shown.slice(0, onPage.length));
  expect(view.virtualItems.map((item) => item.cardData.path)).toEqual(onPage);
}

const LOAD_FAILURE = new Error('content load failed');

// The three loads a fold can race — a pending full render's, a batch's, a surgical expand's — driven through each view's own batch, expand and evict paths, its group index and its totals, with every layout read and write jsdom cannot make a spy
describe.each(VIEWS)(
  '%s group folds racing loads',
  (_name, proto, viewKind) => {
    let raf: FakeRaf;
    let consoleError: ReturnType<typeof vi.spyOn>;
    const views: RaceView[] = [];

    /** A connected view over `sizes`, drawn once in full with `folded` folded, its spies cleared. drawExpandedGroup and evictGroupItems are the view's own behind a spy. */
    async function raceView(
      sizes: Record<string, number>,
      folded: string[] = []
    ): Promise<RaceView> {
      const view = renderPathStub(proto, viewKind) as unknown as RaceView;
      inSizedGroups(view, sizes, folded);
      document.body.appendChild(view.scrollEl);
      const own = proto as unknown as Record<
        string,
        (...args: never[]) => unknown
      >;
      const stubbed = view as unknown as Record<string, unknown>;
      delete stubbed.recalculateTotalEntries;
      delete stubbed.rebuildGroupIndex;
      delete stubbed.appendBatch;
      Object.assign(view, {
        drawExpandedGroup: vi.fn(own.drawExpandedGroup),
        evictGroupItems: vi.fn(own.evictGroupItems),
        placeholderEls: new Map(),
        groupLayoutResults: new Map(),
        cardResizeObserver: { observe: vi.fn(), unobserve: vi.fn() },
        // Masonry's batch layout and the passes after it read layout jsdom does not have
        setMeasuring: vi.fn(),
        applyCardPositions: vi.fn(),
        writeContainerHeight: vi.fn(),
        updateVirtualItemPositions: vi.fn(),
        remeasureAndReposition: vi.fn(),
        correctionBlocked: () => true,
        syncVirtualScroll: vi.fn(),
        forgetHovered: vi.fn(),
        lastLayoutCardWidth: 200,
        lastLayoutWidth: 800,
        lastLayoutColumnCount: 4,
        isEmbedded: false,
        // As Masonry's own: positions measured in layout, then the end-of-view check a frame out
        layoutExpandedGroup: vi.fn(() => {
          window.requestAnimationFrame(() =>
            (
              view as unknown as { showEndIndicatorIfComplete(n: number): void }
            ).showEndIndicatorIfComplete(view.virtualItems.length)
          );
          return true;
        }),
        // As both views' own: the group records go with the items
        resetVirtualState: vi.fn(() => {
          Object.assign(view, { virtualItems: [] });
          const records = view as unknown as Record<
            string,
            Map<unknown, unknown>
          >;
          for (const name of [
            'virtualItemsByGroup',
            'groupContainers',
            'placeholderEls',
            'cachedGroupOffsets',
            'groupLayoutResults',
          ]) {
            records[name].clear();
          }
          if (viewKind === 'masonry') {
            Object.assign(view, {
              previousVirtualItemCount: 0,
              lastGroup: { key: undefined, container: null },
            });
          }
        }),
        // Masonry's ends in a fill check a frame out; Grid's tail runs its own
        setupInfiniteScroll: vi.fn(() => {
          if (viewKind !== 'masonry') return;
          window.requestAnimationFrame(() => {
            if (view.containerEl.isConnected)
              view.checkAndLoadMore(view.settings);
          });
        }),
      });
      // The real scroll listener's fill check
      view.scrollEl.addEventListener('scroll', () =>
        view.checkAndLoadMore(view.settings)
      );
      await update(view);
      clearSpies(view);
      vi.mocked(chooseRenderPath).mockClear();
      views.push(view);
      return view;
    }

    /** Lets microtasks run, then three frames each followed by microtasks: Masonry's batch layout waits two. */
    async function frames(): Promise<void> {
      await settle();
      for (let i = 0; i < 3; i++) {
        raf.flush();
        await settle();
      }
    }

    /** Lets every load return, the held ones and every one they start, until the view settles. */
    async function drain(): Promise<void> {
      contentLoads.hold = false;
      for (let i = 0; i < 20; i++) {
        for (const load of contentLoads.waiting.splice(0)) load.resolve();
        await frames();
      }
    }

    function toggle(view: RaceView, key: string): void {
      view.toggleGroupCollapse(key, headingOf(view, key));
    }

    /** Starts a batch over an underfilled pane and holds its load. */
    async function startBatch(view: RaceView): Promise<void> {
      setPane(view, UNDERFILLED);
      holdLoads();
      view.checkAndLoadMore(view.settings);
      await settle();
      expect(view.isLoading).toBe(true);
    }

    beforeEach(() => {
      raf = installFakeRaf();
      consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
      // Only the cases that fail a load on purpose log, through the render's own catch
      for (const call of consoleError.mock.calls) {
        expect(call).toEqual(['Dynamic Views: render failed', LOAD_FAILURE]);
      }
      consoleError.mockRestore();
      for (const view of views.splice(0)) {
        cancelLateConfigRechecks(view);
        if (view.trailingUpdate.timeoutId !== null) {
          window.clearTimeout(view.trailingUpdate.timeoutId);
        }
      }
      raf.restore();
      contentLoads.hold = false;
      contentLoads.waiting.length = 0;
      document.body.empty();
    });

    it("an unfold during a full render's load is drawn by that render, its content loaded first", async () => {
      const view = await raceView({ A: 3, B: 3 }, ['B']);
      holdLoads();
      await startFullRender(view);

      toggle(view, 'B');
      await settle();

      expect(view.pendingDataUpdate).toBe(true);
      expect(view.drawExpandedGroup).not.toHaveBeenCalled();
      expect(cardsIn(view, 'B')).toEqual([]);

      await drain();

      expect(cardsIn(view, 'B')).toEqual(notesOf('B', 3));
      expect(cardsDrawnBeforeTheirLoad(view)).toEqual([]);
      expect(view.drawExpandedGroup).not.toHaveBeenCalled();
      expect(view.renderState.lastDrawnFolds).toEqual(new Set());
      // The tail claimed the set it drew, so the queued update has nothing left to draw
      expect(pathsTaken().slice(0, 2)).toEqual(['full', 'skip']);
      expectDrawnInDisplayOrder(view);
    });

    it("a fold during a full render's load is drawn by that render, with nothing evicted from the cards it replaces", async () => {
      const view = await raceView({ A: 3, B: 3 });
      holdLoads();
      await startFullRender(view);
      const count = view.virtualItemCount;

      toggle(view, 'B');
      await settle();

      expect(view.evictGroupItems).not.toHaveBeenCalled();
      expect(view.virtualItemCount).toBe(count);
      expect(cardsIn(view, 'B')).toEqual(notesOf('B', 3));

      await drain();

      expect(sectionsShown(view)).toEqual(['A', 'B (folded)']);
      expect(cardsIn(view, 'A')).toEqual(notesOf('A', 3));
      expect(cardsIn(view, 'B')).toEqual([]);
      expect(cardsDrawnBeforeTheirLoad(view)).toEqual([]);
      expect(view.renderState.lastDrawnFolds).toEqual(new Set(['B']));
      expect(pathsTaken().slice(0, 2)).toEqual(['full', 'skip']);
    });

    // The first render's budget draws G and 6 of P's 20 notes, then B's folded heading
    it('an expand below a group the render budget cut short leaves its cards to the batches, which draw both groups once each under one heading', async () => {
      const view = await raceView({ G: 4, P: 20, B: 3 }, ['B']);
      setPane(view, FILLED);

      toggle(view, 'B');
      await frames();

      expect(view.drawExpandedGroup).not.toHaveBeenCalled();
      expect(cardsIn(view, 'B')).toEqual([]);
      expect(view.renderState.lastDrawnFolds).toEqual(new Set());
      expect(view.totalEntries).toBe(27);
      expect(view.isLoading).toBe(false);

      // The user scrolls near the end of the drawn cards
      setPane(view, UNDERFILLED);
      view.scrollEl.dispatchEvent(new Event('scroll'));
      await drain();

      expect(sectionsShown(view)).toEqual(['G', 'P', 'B']);
      expect(cardsIn(view, 'P')).toEqual(notesOf('P', 20));
      expect(cardsIn(view, 'B')).toEqual(notesOf('B', 3));
      expectDrawnInDisplayOrder(view);
      expect(hasEndLine(view)).toBe(true);
    });

    // The batch draws its window under the fold set it read at its start, and the full render its settle replays redraws the window under the new one. A batch the settle chained in the same task instead would draw against the old cards before the replay ran.
    it.each([
      ['an unfold', 'B', ['B'], ['G', 'P', 'B', 'C']],
      ['a fold', 'G', [], ['G (folded)', 'P', 'B', 'C']],
    ])(
      "%s during a batch's load is drawn by the full render the batch's settle replays, with no card drawn twice or skipped",
      async (_toggle, key, folded, sections) => {
        const view = await raceView({ G: 4, P: 20, B: 3, C: 60 }, folded);
        await startBatch(view);

        toggle(view, key);
        await settle();

        expect(view.pendingDataUpdate).toBe(true);
        expect(view.drawExpandedGroup).not.toHaveBeenCalled();
        expect(view.evictGroupItems).not.toHaveBeenCalled();

        // The batch settles over a pane still underfilled
        contentLoads.waiting.shift()!.resolve();
        await frames();

        expect(pathsTaken()).toEqual(['full']);
        expect(duplicateCards(view)).toEqual([]);
        expect(cardsDrawnBeforeTheirLoad(view)).toEqual([]);

        // The next held load is the replay's
        contentLoads.waiting.shift()!.resolve();
        await frames();

        expect(duplicateCards(view)).toEqual([]);
        expectDrawnInDisplayOrder(view);

        await drain();

        expect(sectionsShown(view)).toEqual(sections);
        expect(duplicateCards(view)).toEqual([]);
        expect(cardsDrawnBeforeTheirLoad(view)).toEqual([]);
        expectDrawnInDisplayOrder(view);
        expect(view.renderState.lastDrawnFolds).toEqual(
          new Set(view.collapsedGroups)
        );
      }
    );

    it("a second unfold during an expand's load queues the update: the first expand draws nothing, and the full render draws both groups", async () => {
      const view = await raceView({ A: 3, X: 2, B: 2, C: 60 }, ['X', 'B']);
      holdLoads();
      toggle(view, 'X');
      await settle();
      expect(view.expandLoading).toBe('X');

      toggle(view, 'B');
      await settle();

      expect(view.pendingDataUpdate).toBe(true);
      expect(contentLoads.waiting).toHaveLength(1);

      setPane(view, UNDERFILLED);
      contentLoads.waiting.shift()!.resolve();
      await frames();

      expect(view.drawExpandedGroup).not.toHaveBeenCalled();
      expect(view.expandLoading).toBeNull();
      expect(duplicateCards(view)).toEqual([]);

      setPane(view, FILLED);
      await drain();

      expect(cardsIn(view, 'X')).toEqual(notesOf('X', 2));
      expect(cardsIn(view, 'B')).toEqual(notesOf('B', 2));
      expectDrawnInDisplayOrder(view);
      expect(view.renderState.lastDrawnFolds).toEqual(new Set());
    });

    it("starts no batch during an expand's load, and the expand's end starts it with no scroll event", async () => {
      const view = await raceView({ A: 3, B: 3, C: 60 }, ['B']);
      setPane(view, FILLED);
      let scrollEvents = 0;
      view.scrollEl.addEventListener('scroll', () => scrollEvents++);
      holdLoads();
      toggle(view, 'B');
      await settle();

      setPane(view, UNDERFILLED);
      view.checkAndLoadMore(view.settings);

      expect(view.isLoading).toBe(false);

      // Loads stay held, so the batch the expand's end starts waits on its own
      contentLoads.waiting.shift()!.resolve();
      await frames();

      expect(cardsIn(view, 'B')).toEqual(notesOf('B', 3));
      expect(view.isLoading).toBe(true);
      expect(scrollEvents).toBe(0);

      await drain();

      expect(duplicateCards(view)).toEqual([]);
      expectDrawnInDisplayOrder(view);
    });

    // Without the forced render, the cleared set equals the claimed empty one, and the update returns early with X's heading folded over its cards
    it('unfold all after a fold queued during a batch redraws the folded heading unfolded', async () => {
      const view = await raceView({ A: 3, X: 4, P: 60 });
      await startBatch(view);
      toggle(view, 'X');
      await settle();
      expect(sectionsShown(view)).toContain('X (folded)');

      view.lastDataUpdateTime.value = 0;
      view.unfoldAllGroups();
      await settle();
      setPane(view, FILLED);
      await drain();

      expect(sectionsShown(view)).toEqual(['A', 'X', 'P']);
      expect(cardsIn(view, 'X')).toEqual(notesOf('X', 4));
      expectDrawnInDisplayOrder(view);
    });

    it.each([
      ['a fold', [], ['A', 'B (folded)', 'C'], []],
      ['an unfold', ['B'], ['A', 'B', 'C'], notesOf('B', 3)],
    ])(
      '%s during a full render whose load throws is drawn by that render’s own replay',
      async (_toggle, folded, sections, cardsOfB) => {
        const view = await raceView({ A: 3, B: 3, C: 30 }, folded);
        setPane(view, FILLED);
        holdLoads();
        await startFullRender(view);
        toggle(view, 'B');
        await settle();

        contentLoads.hold = false;
        contentLoads.waiting.shift()!.reject(LOAD_FAILURE);
        await drain();

        expect(consoleError).toHaveBeenCalledWith(
          'Dynamic Views: render failed',
          LOAD_FAILURE
        );
        expect(sectionsShown(view)).toEqual(sections);
        expect(cardsIn(view, 'B')).toEqual(cardsOfB);
        expectDrawnInDisplayOrder(view);
        expect(view.renderState.lastDrawnFolds).toEqual(
          new Set(view.collapsedGroups)
        );
      }
    );

    // Two throws leave B's heading folded over its old cards with nothing queued, so the click unfolds a group that still holds drawn items
    it('an unfold after a fold flipped under two full renders that threw draws no card twice', async () => {
      const view = await raceView({ A: 3, B: 3 });
      holdLoads();
      await startFullRender(view);
      toggle(view, 'B');
      await settle();
      contentLoads.waiting.shift()!.reject(LOAD_FAILURE);
      await settle();
      contentLoads.waiting.shift()!.reject(LOAD_FAILURE);
      await settle();
      expect(view.renderState.fullRenderPending).toBe(false);
      expect(view.pendingDataUpdate).toBe(false);
      contentLoads.hold = false;

      toggle(view, 'B');
      await frames();

      expect(view.drawExpandedGroup).not.toHaveBeenCalled();
      expect(cardsIn(view, 'B')).toEqual(notesOf('B', 3));
      expect(duplicateCards(view)).toEqual([]);
    });

    it('a result change during a batch draws no card twice', async () => {
      const view = await raceView({ G: 4, P: 20, C: 60 });
      await startBatch(view);
      // Bases hands the view a new result: one more note at the head of the first group
      const [first, ...rest] = view.data.groupedData;
      const groupedData = [
        { ...first, entries: [makeEntry('G-new.md'), ...first.entries] },
        ...rest,
      ];
      view.data = {
        groupedData,
        data: groupedData.flatMap((group) => group.entries),
      };
      view.lastDataUpdateTime.value = 0;
      view.onDataUpdated();
      await settle();
      expect(view.pendingDataUpdate).toBe(true);

      // The batch settles over a pane still underfilled, then the next held load returns: the replay's, or a batch chained against the old result
      contentLoads.waiting.shift()!.resolve();
      await frames();
      contentLoads.waiting.shift()!.resolve();
      await frames();

      expect(duplicateCards(view)).toEqual([]);

      setPane(view, FILLED);
      await drain();

      expect(cardsIn(view, 'G')[0]).toBe('G-new.md');
      expect(duplicateCards(view)).toEqual([]);
      expectDrawnInDisplayOrder(view);
    });

    // Every group folded leaves no result, so no line until the expand
    it('an expand that completes the view shows the end-of-view line', async () => {
      const view = await raceView({ A: 3, B: 2 }, ['A', 'B']);
      setPane(view, FILLED);
      expect(hasEndLine(view)).toBe(false);

      toggle(view, 'A');
      await frames();

      expect(cardsIn(view, 'A')).toEqual(notesOf('A', 3));
      expect(hasEndLine(view)).toBe(true);
    });

    it('a collapse that leaves every remaining note drawn shows the end-of-view line', async () => {
      const view = await raceView({ A: 3, B: 20 });
      setPane(view, FILLED);
      expect(hasEndLine(view)).toBe(false);

      toggle(view, 'B');
      await frames();

      expect(hasEndLine(view)).toBe(true);
    });
  }
);
