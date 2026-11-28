/**
 * updateCardsInPlace, the content-refresh path both views take instead of a
 * full re-render when only some files changed. Private but touches only a
 * handful of instance fields, so it is invoked off the prototype with a
 * minimal stub as `this` — the same pattern mount-roundtrip.test.ts uses.
 *
 * loadContentForEntries, basesEntryToCardData and the trailing measurement
 * passes are mocked: the question here is only which entries the method hands
 * the loader, and whether a mounted card's content gets patched — not what any
 * of those functions do internally, which their own suites cover.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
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
  focusState: { hoveredEl: HTMLElement | null };
  forgetHovered: (el: HTMLElement) => void;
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

function makeStub(): UpdateStub {
  return {
    virtualItems: [],
    contentCache: { textPreviews: new WeakMap(), images: new WeakMap() },
    app: {},
    devicePixelRatio: 1,
    containerEl: document.createElement('div'),
    focusState: { hoveredEl: null },
    // The shipped hover reset Masonry runs on a card it replaces
    forgetHovered: (
      CardViewShared.prototype as unknown as Pick<UpdateStub, 'forgetHovered'>
    ).forgetHovered,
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
});
