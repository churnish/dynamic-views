/**
 * updateCardsInPlace, the content-refresh path both views take instead of a
 * full re-render when only some files changed. Private but touches only a
 * handful of instance fields, so it is invoked off the prototype with a
 * minimal stub as `this` — the same pattern mount-roundtrip.test.ts uses. A
 * last suite drives updatePropertyOrder, the property reorder fast path, the
 * same way.
 *
 * loadContentForEntries, basesEntryToCardData and the trailing measurement
 * passes are mocked: the question here is only which entries the method hands
 * the loader, and whether a mounted card's content gets patched — not what any
 * of those functions do internally, which their own suites cover.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { TFile, BasesEntry } from 'obsidian';
import { CardViewShared } from '../../src/bases/card-view-shared';
import { DynamicViewsGridView } from '../../src/bases/grid-view';
import { DynamicViewsMasonryView } from '../../src/bases/masonry-view';
import { SharedCardRenderer } from '../../src/bases/shared-renderer';
import {
  CARD_SLOT_CLASS,
  type VirtualItem,
} from '../../src/core/virtual-scroll';
import type { ResolvedSettings } from '../../src/types';
import { isKeyboardNavActive } from '../../src/core/keyboard-nav/focus-state';
import { contentHiddenReveal } from '../helpers/card-view-harness';

const loadContentForEntries = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../../src/bases/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/bases/utils')>()),
  loadContentForEntries,
}));

const basesEntryToCardData = vi.hoisted(() =>
  vi.fn((_app: unknown, entry: BasesEntry) => ({ path: entry.file.path }))
);
vi.mock('../../src/core/data-transform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/data-transform')>()),
  basesEntryToCardData,
  createCardDataContext: vi.fn(() => ({})),
}));

// The trailing measurement/clamp passes all need layout jsdom cannot give — mocked so the question stays which cards updateCardsInPlace hands them, not what they do with the cards, which their own suites cover.
vi.mock('../../src/core/text-preview-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/text-preview-dom')>()),
  initializeTextPreviewClampForCards: vi.fn(),
}));
vi.mock('../../src/core/poster', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/poster')>()),
  clipPosterStaticOverflowBatch: vi.fn(),
}));
vi.mock('../../src/core/scroll-gradient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/scroll-gradient')>()),
  initializeScrollGradientsForCards: vi.fn(),
}));

interface UpdateStub {
  virtualItems: VirtualItem[];
  contentCache: {
    textPreviews: WeakMap<TFile, string>;
    images: WeakMap<TFile, { images?: unknown }>;
  };
  app: unknown;
  devicePixelRatio: number;
  containerEl: HTMLElement;
  cardNavMemory: { hoveredCard: HTMLElement | null };
  forgetHovered: (el: HTMLElement) => void;
  captureCardFocus: () => unknown;
  restoreCardFocus: (snapshot: unknown) => void;
  unhideFocusTarget: (el: HTMLElement) => void;
  focusCardWithRing: (el: HTMLElement) => void;
  showRingOn: (el: HTMLElement) => void;
  itemByPath: (path: string) => unknown;
  lastRenderedSettings: ResolvedSettings | null;
  focusedCardIn: () => unknown;
  sameControls: () => HTMLElement[];
  isKeyboardNavVisible: () => boolean;
  getKeyboardNavContainer: () => HTMLElement | null;
  mountVirtualItemByIndex: ReturnType<typeof vi.fn>;
  cardRenderer: {
    updateCardContent: ReturnType<typeof vi.fn>;
    abortCardRerenderControllers: ReturnType<typeof vi.fn>;
  };
  cardResizeObserver: null;
  renderCard: ReturnType<typeof vi.fn>;
  scheduleMountRemeasure: ReturnType<typeof vi.fn>;
  newlyMountedEls: HTMLElement[];
  correctionBlocked: () => boolean;
  remeasureAndReposition: ReturnType<typeof vi.fn>;
  seedRowRatiosFromModel: ReturnType<typeof vi.fn>;
}

type UpdateCardsInPlace = (
  this: UpdateStub,
  changedPaths: Set<string>,
  allEntries: BasesEntry[],
  settings: ResolvedSettings,
  sortMethod: string,
  visibleProperties: string[]
) => Promise<void>;

/** The shipped focus capture and restore, with the helpers they call, so a replaced card's focus is restored for real. */
const focusRestore = CardViewShared.prototype as unknown as Pick<
  UpdateStub,
  | 'captureCardFocus'
  | 'restoreCardFocus'
  | 'unhideFocusTarget'
  | 'focusCardWithRing'
  | 'showRingOn'
  | 'itemByPath'
  | 'focusedCardIn'
  | 'sameControls'
  | 'isKeyboardNavVisible'
>;

function makeStub(): UpdateStub {
  const containerEl = document.createElement('div');
  const stub: UpdateStub = {
    ...contentHiddenReveal,
    virtualItems: [],
    contentCache: { textPreviews: new WeakMap(), images: new WeakMap() },
    app: {},
    devicePixelRatio: 1,
    containerEl,
    cardNavMemory: { hoveredCard: null },
    // The shipped hover reset both views run on a card they replace
    forgetHovered: (
      CardViewShared.prototype as unknown as Pick<UpdateStub, 'forgetHovered'>
    ).forgetHovered,
    captureCardFocus: focusRestore.captureCardFocus,
    restoreCardFocus: focusRestore.restoreCardFocus,
    unhideFocusTarget: focusRestore.unhideFocusTarget,
    focusCardWithRing: focusRestore.focusCardWithRing,
    showRingOn: focusRestore.showRingOn,
    itemByPath: focusRestore.itemByPath,
    lastRenderedSettings: null,
    focusedCardIn: focusRestore.focusedCardIn,
    sameControls: focusRestore.sameControls,
    isKeyboardNavVisible: focusRestore.isKeyboardNavVisible,
    getKeyboardNavContainer: () => containerEl,
    // As both views': a mounted item's card comes straight back
    mountVirtualItemByIndex: vi.fn(
      (index: number) => stub.virtualItems[index]?.el ?? null
    ),
    cardRenderer: {
      updateCardContent: vi.fn(),
      abortCardRerenderControllers: vi.fn(),
    },
    cardResizeObserver: null,
    renderCard: vi.fn(),
    scheduleMountRemeasure: vi.fn(),
    newlyMountedEls: [],
    // Height never changes under jsdom (offsetHeight is always 0), so Masonry's relayout branch is never reached — blocked here defensively either way.
    correctionBlocked: () => true,
    remeasureAndReposition: vi.fn(),
    // Grid's row seed on a replaced card; mount-roundtrip.test.ts drives the real one
    seedRowRatiosFromModel: vi.fn(),
  };
  return stub;
}

function makeEntry(path: string): BasesEntry {
  const file = { path } as unknown as TFile;
  return { file, getValue: vi.fn() };
}

/** A mounted virtual item at `path`, or unmounted when `el` is null. */
function makeItem(path: string, el: HTMLElement | null): VirtualItem {
  return {
    index: 0,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    measuredHeight: 0,
    measuredAtWidth: 0,
    scalableHeight: 0,
    fixedHeight: 0,
    col: 0,
    cardData: { path } as unknown as VirtualItem['cardData'],
    entry: { file: { path } } as unknown as VirtualItem['entry'],
    groupKey: undefined,
    hasBeenMounted: true,
    el,
    handle: el ? { el, cleanup: vi.fn() } : null,
  };
}

const SETTINGS = {} as ResolvedSettings;

describe.each([
  ['Grid', DynamicViewsGridView.prototype],
  ['Masonry', DynamicViewsMasonryView.prototype],
] as const)('%s updateCardsInPlace', (_name, proto) => {
  const updateCardsInPlace = (
    proto as unknown as { updateCardsInPlace: UpdateCardsInPlace }
  ).updateCardsInPlace;

  beforeEach(() => {
    loadContentForEntries.mockClear();
    basesEntryToCardData.mockClear();
    vi.spyOn(SharedCardRenderer, 'hasImageChanged').mockReturnValue(false);
  });
  afterEach(() => document.body.replaceChildren());

  it('reloads content and updates the card for a changed file mounted in the loaded window', async () => {
    const stub = makeStub();
    const el = document.createElement('div');
    stub.virtualItems = [makeItem('note.md', el)];
    const entry = makeEntry('note.md');

    await updateCardsInPlace.call(
      stub,
      new Set(['note.md']),
      [entry],
      SETTINGS,
      '',
      []
    );

    expect(loadContentForEntries).toHaveBeenCalledWith(
      [entry],
      SETTINGS,
      stub.app,
      stub.contentCache.textPreviews,
      stub.contentCache.images,
      stub.devicePixelRatio
    );
    expect(stub.cardRenderer.updateCardContent).toHaveBeenCalledWith(
      el,
      expect.objectContaining({ path: 'note.md' }),
      entry,
      SETTINGS
    );
  });

  // Positional, so a dropped argument would leave a failed slot nothing to refill from
  it('rebuilds the card with the reserve its fresh outcome holds', async () => {
    const stub = makeStub();
    stub.virtualItems = [makeItem('note.md', document.createElement('div'))];
    const entry = makeEntry('note.md');
    stub.contentCache.images.set(entry.file, {
      images: ['a.png'],
      reserveImages: ['b.png'],
    } as { images?: unknown });

    await updateCardsInPlace.call(
      stub,
      new Set(['note.md']),
      [entry],
      SETTINGS,
      '',
      []
    );

    // The tenth argument, after the html stand-in
    expect((basesEntryToCardData.mock.calls[0] as unknown[])[9]).toEqual([
      'b.png',
    ]);
  });

  it('loads nothing for a changed file with no card in the loaded window', async () => {
    const stub = makeStub();
    const entry = makeEntry('other.md');

    await updateCardsInPlace.call(
      stub,
      new Set(['other.md']),
      [entry],
      SETTINGS,
      '',
      []
    );

    expect(loadContentForEntries).toHaveBeenCalledWith(
      [],
      SETTINGS,
      stub.app,
      stub.contentCache.textPreviews,
      stub.contentCache.images,
      stub.devicePixelRatio
    );
    expect(stub.cardRenderer.updateCardContent).not.toHaveBeenCalled();
    expect(basesEntryToCardData).not.toHaveBeenCalled();
  });

  it('replaces the card inside its slot when the image changed', async () => {
    vi.spyOn(SharedCardRenderer, 'hasImageChanged').mockReturnValue(true);
    const stub = makeStub();
    const slot = document.createElement('div');
    slot.className = CARD_SLOT_CLASS;
    stub.containerEl.appendChild(slot);
    const el = document.createElement('div');
    el.className = 'card';
    slot.appendChild(el);
    stub.virtualItems = [makeItem('note.md', el)];
    stub.renderCard.mockImplementation((container: HTMLElement) => {
      const newEl = document.createElement('div');
      newEl.className = 'card';
      container.appendChild(newEl);
      return { el: newEl, cleanup: vi.fn() };
    });
    const entry = makeEntry('note.md');

    await updateCardsInPlace.call(
      stub,
      new Set(['note.md']),
      [entry],
      SETTINGS,
      '',
      []
    );

    const item = stub.virtualItems[0];
    expect(item.el!.parentElement).toBe(slot);
    expect(slot.children.length).toBe(1);
  });

  // No pointerleave clears the record once the old card's listeners are aborted, so it would keep a detached card
  it('forgets the hovered card the image change replaced', async () => {
    vi.spyOn(SharedCardRenderer, 'hasImageChanged').mockReturnValue(true);
    const stub = makeStub();
    const slot = stub.containerEl.appendChild(document.createElement('div'));
    slot.className = CARD_SLOT_CLASS;
    const el = slot.appendChild(document.createElement('div'));
    el.className = 'card';
    stub.virtualItems = [makeItem('note.md', el)];
    stub.cardNavMemory.hoveredCard = el;
    stub.renderCard.mockImplementation((container: HTMLElement) => ({
      el: container.appendChild(document.createElement('div')),
      cleanup: vi.fn(),
    }));

    await updateCardsInPlace.call(
      stub,
      new Set(['note.md']),
      [makeEntry('note.md')],
      SETTINGS,
      '',
      []
    );

    expect(stub.cardNavMemory.hoveredCard).toBeNull();
  });

  // Removing the focused card drops focus to body; the restore puts it on the card that replaced it
  it('puts focus back on a focused card the image change replaced', async () => {
    vi.spyOn(SharedCardRenderer, 'hasImageChanged').mockReturnValue(true);
    const stub = makeStub();
    document.body.appendChild(stub.containerEl);
    const slot = stub.containerEl.appendChild(document.createElement('div'));
    slot.className = CARD_SLOT_CLASS;
    const el = slot.appendChild(document.createElement('div'));
    el.className = 'card';
    el.tabIndex = -1;
    el.dataset.path = 'note.md';
    el.focus();
    stub.virtualItems = [makeItem('note.md', el)];
    stub.renderCard.mockImplementation((container: HTMLElement) => {
      const newEl = container.appendChild(document.createElement('div'));
      newEl.className = 'card';
      newEl.tabIndex = -1;
      newEl.dataset.path = 'note.md';
      return { el: newEl, cleanup: vi.fn() };
    });

    await updateCardsInPlace.call(
      stub,
      new Set(['note.md']),
      [makeEntry('note.md')],
      SETTINGS,
      '',
      []
    );

    const fresh = stub.virtualItems[0].el;
    expect(fresh).not.toBe(el);
    expect(document.activeElement).toBe(fresh);
    expect(isKeyboardNavActive(stub.containerEl)).toBe(false);
  });
});

type UpdatePropertyOrder = (
  this: object,
  visibleProperties: string[],
  settings: ResolvedSettings,
  sortMethod: string
) => void;

describe.each([
  ['Grid', DynamicViewsGridView.prototype],
  ['Masonry', DynamicViewsMasonryView.prototype],
] as const)('%s updatePropertyOrder', (_name, proto) => {
  const updatePropertyOrder = (
    proto as unknown as { updatePropertyOrder: UpdatePropertyOrder }
  ).updatePropertyOrder;

  afterEach(() => document.body.replaceChildren());

  // The reorder rebuilds CardData by hand, field by field, so a field it drops is gone until the next full render
  it('keeps each card’s reserve through the rebuild', () => {
    basesEntryToCardData.mockClear();
    const item = makeItem('note.md', null);
    item.cardData = {
      path: 'note.md',
      reserveImageUrls: ['b.png'],
    } as unknown as VirtualItem['cardData'];

    updatePropertyOrder.call(
      {
        virtualItems: [item],
        app: {},
        cardRenderer: { rerenderProperties: vi.fn() },
        cardContainerRef: { current: null },
        masonryContainer: null,
        restoreEphemeralScroll: () => true,
        scrollPreservation: null,
        deferredMountState: null,
      },
      [],
      SETTINGS,
      ''
    );

    // The tenth argument, after the html stand-in
    expect((basesEntryToCardData.mock.calls[0] as unknown[])[9]).toEqual([
      'b.png',
    ]);
  });

  // The row rebuild destroys the row carrying the URL clearance mark, so the structural classes are derived again for every rebuilt card
  it('marks the new first row of a card with a URL button after the rows are rebuilt', () => {
    const el = document.body.appendChild(document.createElement('div'));
    el.className = 'card';
    const contentEl = el.appendChild(document.createElement('div'));
    contentEl.className = 'card-content';
    const bodyEl = contentEl.appendChild(document.createElement('div'));
    bodyEl.className = 'card-body';
    const iconEl = el.appendChild(document.createElement('a'));
    iconEl.className = 'card-url-button';
    const buildRows = () => {
      const rowsEl = bodyEl.appendChild(document.createElement('div'));
      rowsEl.className = 'card-properties card-properties-bottom';
      const rowEl = rowsEl.appendChild(document.createElement('div'));
      rowEl.className = 'property property-1';
      return rowEl;
    };
    const oldRow = buildRows();
    oldRow.classList.add('url-clear');
    let newRow: HTMLElement | null = null;
    // What the real rebuild does to the DOM: the old containers go, new ones take their place
    const rerenderProperties = vi.fn(() => {
      bodyEl.replaceChildren();
      newRow = buildRows();
    });

    updatePropertyOrder.call(
      {
        virtualItems: [makeItem('note.md', el)],
        app: {},
        cardRenderer: { rerenderProperties },
        cardContainerRef: { current: null },
        masonryContainer: null,
        restoreEphemeralScroll: () => true,
        scrollPreservation: null,
        deferredMountState: null,
      },
      [],
      SETTINGS,
      ''
    );

    expect(rerenderProperties).toHaveBeenCalledTimes(1);
    expect(newRow!.classList.contains('url-clear')).toBe(true);
    expect(el.classList.contains('has-properties-bottom')).toBe(true);
  });
});
