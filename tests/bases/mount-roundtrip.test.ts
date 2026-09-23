/**
 * Round-trip tests for mountVirtualItem / unmountVirtualItem in masonry-view.ts,
 * plus the cull guard both views' unmountVirtualItem share and the index
 * bookkeeping Masonry's mount-by-index relies on.
 *
 * The methods are private but touch only a handful of instance fields, so they
 * are invoked off the prototype with a minimal stub as `this` — the same pattern
 * proportional-layout.test.ts uses. The point is to pin the state that has to
 * survive an unmount and be restored on the next mount; virtual scroll unmounts
 * and remounts the same item continuously, so a field dropped here shows up as a
 * card that silently loses its layout on scroll-back.
 */

import { describe, it, expect, vi } from 'vitest';
import type { TFile } from 'obsidian';
import { DynamicViewsMasonryView } from '../../src/bases/masonry-view';
import { DynamicViewsGridView } from '../../src/bases/grid-view';
import type { VirtualItem } from '../../src/core/virtual-scroll';
import type { CardHandle } from '../../src/bases/shared-renderer';
import type { ImageOutcome, ResolvedSettings } from '../../src/types';
import { CONTENT_HIDDEN_CLASS } from '../../src/core/content-visibility';

// ---------------------------------------------------------------------------
// Prototype access + stub
// ---------------------------------------------------------------------------

type MountVirtualItem = (
  this: MountStub,
  item: VirtualItem,
  container: HTMLElement,
  settings: ResolvedSettings
) => void;

type UnmountVirtualItem = (this: MountStub, item: VirtualItem) => void;

const proto = DynamicViewsMasonryView.prototype as unknown as {
  mountVirtualItem: MountVirtualItem;
  unmountVirtualItem: UnmountVirtualItem;
};
const mountVirtualItem = proto.mountVirtualItem;
const unmountVirtualItem = proto.unmountVirtualItem;

interface MountStub {
  contentCache: {
    textPreviews: WeakMap<TFile, string>;
    images: WeakMap<TFile, ImageOutcome>;
  };
  /** Path of an in-flight resize settle's anchor, which the cull guard spares. */
  settleAnchorPath: string | null;
  hasExplicitScrollHeights: boolean;
  newlyMountedEls: HTMLElement[];
  focusState: { cardIndex: number; hoveredEl: HTMLElement | null };
  cardRenderer: { abortCardRerenderControllers: (el: HTMLElement) => void };
  cardResizeObserver: { unobserve: (el: HTMLElement) => void } | null;
  cacheCardVerticalPadding: (el: HTMLElement) => void;
  renderCard: (
    container: HTMLElement,
    card: unknown,
    entry: unknown,
    index: number,
    settings: ResolvedSettings,
    renderOptions?: { skipImageFade?: boolean }
  ) => CardHandle;
  renderOptionsLog: Array<{ skipImageFade?: boolean } | undefined>;
}

function makeStub(): MountStub {
  const stub: MountStub = {
    contentCache: {
      textPreviews: new WeakMap(),
      images: new WeakMap(),
    },
    settleAnchorPath: null,
    hasExplicitScrollHeights: false,
    newlyMountedEls: [],
    focusState: { cardIndex: 0, hoveredEl: null },
    cardRenderer: { abortCardRerenderControllers: vi.fn() },
    cardResizeObserver: { unobserve: vi.fn() },
    cacheCardVerticalPadding: vi.fn(),
    renderOptionsLog: [],
    renderCard: (
      container,
      _card,
      _entry,
      _index,
      _settings,
      renderOptions
    ) => {
      stub.renderOptionsLog.push(renderOptions);
      const el = document.createElement('div');
      el.className = 'card';
      const img = document.createElement('img');
      img.setAttribute('src', 'app://local/cover.png');
      img.setAttribute('srcset', 'app://local/cover.png 2x');
      el.appendChild(img);
      container.appendChild(el);
      return { el, cleanup: vi.fn() };
    },
  };
  return stub;
}

function makeItem(overrides: Partial<VirtualItem> = {}): VirtualItem {
  return {
    index: 0,
    x: 40,
    y: 120,
    width: 300,
    height: 250,
    measuredHeight: 250,
    measuredAtWidth: 300,
    scalableHeight: 0,
    fixedHeight: 0,
    col: 0,
    cardData: { path: 'note.md' } as unknown as VirtualItem['cardData'],
    entry: { file: NOTE_FILE } as unknown as VirtualItem['entry'],
    groupKey: undefined,
    hasBeenMounted: false,
    el: null,
    handle: null,
    ...overrides,
  };
}

const SETTINGS = {} as ResolvedSettings;

/** The cache back-fill reads `item.entry.file`, so the stub entry needs one. */
const NOTE_FILE = { path: 'note.md' } as TFile;

function mount(stub: MountStub, item: VirtualItem, container: HTMLElement) {
  mountVirtualItem.call(stub, item, container, SETTINGS);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('mount/unmount round trip', () => {
  it('sets an explicit height on mount and removes it on unmount', () => {
    const stub = makeStub();
    const container = document.createElement('div');
    const item = makeItem({ height: 250 });

    mount(stub, item, container);
    const el = item.el!;
    expect(el.style.height).toBe('250px');
    expect(el.style.width).toBe('300px');
    expect(el.style.left).toBe('40px');
    expect(el.style.top).toBe('120px');

    unmountVirtualItem.call(stub, item);
    expect(el.style.height).toBe('');
  });

  it('raises hasExplicitScrollHeights on mount and leaves it raised after unmount', () => {
    const stub = makeStub();
    const container = document.createElement('div');
    const item = makeItem();

    expect(stub.hasExplicitScrollHeights).toBe(false);
    mount(stub, item, container);
    expect(stub.hasExplicitScrollHeights).toBe(true);

    // Unmount removes the inline height but deliberately does not lower the
    // flag — remeasureAndReposition at scroll-idle is what clears it
    unmountVirtualItem.call(stub, item);
    expect(stub.hasExplicitScrollHeights).toBe(true);
  });

  it('clears the content-hidden class and contain-intrinsic-height on unmount', () => {
    const stub = makeStub();
    const container = document.createElement('div');
    const item = makeItem();

    mount(stub, item, container);
    const el = item.el!;
    el.classList.add(CONTENT_HIDDEN_CLASS);
    el.style.setProperty('contain-intrinsic-height', '250px');

    unmountVirtualItem.call(stub, item);
    expect(el.classList.contains(CONTENT_HIDDEN_CLASS)).toBe(false);
    expect(el.style.getPropertyValue('contain-intrinsic-height')).toBe('');
  });

  it('strips img src and srcset on unmount', () => {
    const stub = makeStub();
    const container = document.createElement('div');
    const item = makeItem();

    mount(stub, item, container);
    const el = item.el!;
    const img = el.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('app://local/cover.png');

    unmountVirtualItem.call(stub, item);
    expect(img.hasAttribute('src')).toBe(false);
    expect(img.hasAttribute('srcset')).toBe(false);
  });

  it('flips hasBeenMounted exactly once and marks later mounts as remounts', () => {
    const stub = makeStub();
    const container = document.createElement('div');
    const item = makeItem();

    expect(item.hasBeenMounted).toBe(false);
    mount(stub, item, container);
    expect(item.hasBeenMounted).toBe(true);
    // First mount is not a remount: no fade skip, no pre-set image-ready
    expect(stub.renderOptionsLog[0]).toBeUndefined();
    expect(item.el!.classList.contains('image-ready')).toBe(false);

    unmountVirtualItem.call(stub, item);
    expect(item.hasBeenMounted).toBe(true);

    mount(stub, item, container);
    expect(item.hasBeenMounted).toBe(true);
    expect(stub.renderOptionsLog[1]).toEqual({ skipImageFade: true });
    expect(item.el!.classList.contains('image-ready')).toBe(true);
  });

  it('only back-fills cached content on the first mount', () => {
    const stub = makeStub();
    stub.contentCache.textPreviews.set(NOTE_FILE, 'from cache');
    const container = document.createElement('div');
    const item = makeItem();

    mount(stub, item, container);
    expect(item.cardData.textPreview).toBe('from cache');

    unmountVirtualItem.call(stub, item);
    item.cardData.textPreview = '';
    stub.contentCache.textPreviews.set(NOTE_FILE, 'newer cache');

    mount(stub, item, container);
    // hasBeenMounted gates the back-fill — a remount trusts the existing CardData
    expect(item.cardData.textPreview).toBe('');
  });

  it('detaches the element and drops both refs on unmount', () => {
    const stub = makeStub();
    const container = document.createElement('div');
    const item = makeItem();

    mount(stub, item, container);
    const handle = item.handle!;
    expect(container.children.length).toBe(1);

    unmountVirtualItem.call(stub, item);
    expect(container.children.length).toBe(0);
    expect(item.el).toBe(null);
    expect(item.handle).toBe(null);
    expect(handle.cleanup).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// Resize settle cull guard — both views
// ---------------------------------------------------------------------------

/**
 * A settle in flight measures its anchor card rather than predicting it, and a
 * culled card never remounts on its own once the view has scrolled away — so
 * both views' unmountVirtualItem must spare the anchor's path, focused or not.
 */
describe('settle anchor cull guard', () => {
  it('Masonry keeps the settle anchor mounted', () => {
    const stub = makeStub();
    const container = document.createElement('div');
    const item = makeItem();
    mount(stub, item, container);
    item.el!.dataset.path = 'note.md';
    stub.settleAnchorPath = 'note.md';

    unmountVirtualItem.call(stub, item);

    expect(item.el).not.toBeNull();
    expect(container.children.length).toBe(1);
  });

  it('Masonry still culls every other card while a settle is in flight', () => {
    const stub = makeStub();
    const container = document.createElement('div');
    const item = makeItem();
    mount(stub, item, container);
    item.el!.dataset.path = 'note.md';
    stub.settleAnchorPath = 'other.md';

    unmountVirtualItem.call(stub, item);

    expect(item.el).toBeNull();
    expect(container.children.length).toBe(0);
  });

  const gridUnmount = (
    DynamicViewsGridView.prototype as unknown as {
      unmountVirtualItem: (this: unknown, item: VirtualItem) => void;
    }
  ).unmountVirtualItem;

  /** Only the fields Grid's unmount reads. */
  function gridStub(settleAnchorPath: string | null) {
    return {
      settleAnchorPath,
      focusState: { cardIndex: 0, hoveredEl: null },
      placeholderEls: new Map<VirtualItem, HTMLElement>(),
      cardRenderer: { abortCardRerenderControllers: vi.fn() },
      cardResizeObserver: { unobserve: vi.fn() },
      scrollMountLockedEls: new Set<HTMLElement>(),
    };
  }

  function mountedGridItem(container: HTMLElement): VirtualItem {
    const el = document.createElement('div');
    el.className = 'card';
    el.dataset.path = 'note.md';
    container.appendChild(el);
    return makeItem({ el, handle: { el, cleanup: vi.fn() } });
  }

  it('Grid keeps the settle anchor mounted', () => {
    const container = document.createElement('div');
    const item = mountedGridItem(container);
    const stub = gridStub('note.md');

    gridUnmount.call(stub, item);

    expect(item.el).not.toBeNull();
    expect(stub.placeholderEls.size).toBe(0);
    expect(container.querySelector('.card')).toBe(item.el);
  });

  it('Grid still swaps every other card for a placeholder while a settle is in flight', () => {
    const container = document.createElement('div');
    const item = mountedGridItem(container);
    const stub = gridStub('other.md');

    gridUnmount.call(stub, item);

    expect(item.el).toBeNull();
    expect(stub.placeholderEls.size).toBe(1);
    expect(container.querySelector('.card')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Masonry item indices across a collapse and a batch append
// ---------------------------------------------------------------------------

describe('Masonry item indices across collapse and append', () => {
  const masonryProto = DynamicViewsMasonryView.prototype as unknown as {
    rebuildGroupIndex: (this: IndexStub) => void;
    mountVirtualItemByIndex: (
      this: IndexStub,
      index: number
    ) => HTMLElement | null;
  };

  interface IndexStub {
    virtualItems: VirtualItem[];
    virtualItemsByGroup: Map<string | undefined, VirtualItem[]>;
    lastRenderedSettings: ResolvedSettings;
  }

  /** `count` mounted items of one group, numbered from `firstIndex` the way appendBatch numbers them. */
  function mountedGroup(
    groupKey: string,
    count: number,
    firstIndex: number
  ): VirtualItem[] {
    return Array.from({ length: count }, (_, i) => {
      const el = document.createElement('div');
      el.dataset.path = `${groupKey}-${i}.md`;
      return makeItem({
        index: firstIndex + i,
        groupKey,
        el,
        cardData: {
          path: `${groupKey}-${i}.md`,
        } as unknown as VirtualItem['cardData'],
      });
    });
  }

  // Collapse evicted a middle group and left the survivors' indices alone, and
  // appendBatch then numbered the next batch from the shrunken length — so a
  // surviving later group and the new batch shared indices, and keyboard
  // navigation, which mounts by index, focused the newer card.
  it('renumbers survivors so a later batch cannot reuse their indices', () => {
    const stub: IndexStub = {
      virtualItems: [
        ...mountedGroup('A', 3, 0),
        ...mountedGroup('B', 3, 3),
        ...mountedGroup('C', 3, 6),
      ],
      virtualItemsByGroup: new Map(),
      lastRenderedSettings: SETTINGS,
    };
    masonryProto.rebuildGroupIndex.call(stub);

    // Collapse B the way toggleGroupCollapse does
    stub.virtualItems = stub.virtualItems.filter((v) => v.groupKey !== 'B');
    masonryProto.rebuildGroupIndex.call(stub);

    // The collapse set previousVirtualItemCount to the shrunken length, which is
    // where appendBatch starts numbering
    stub.virtualItems.push(...mountedGroup('D', 2, stub.virtualItems.length));
    masonryProto.rebuildGroupIndex.call(stub);

    expect(stub.virtualItems.map((v) => v.index)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7,
    ]);
    // C's first card held index 6 before the collapse — the index D's first card was handed
    const cFirst = stub.virtualItems.find((v) => v.cardData.path === 'C-0.md')!;
    expect(masonryProto.mountVirtualItemByIndex.call(stub, cFirst.index)).toBe(
      cFirst.el
    );
    const dFirst = stub.virtualItems.find((v) => v.cardData.path === 'D-0.md')!;
    expect(masonryProto.mountVirtualItemByIndex.call(stub, dFirst.index)).toBe(
      dFirst.el
    );
  });

  it('keeps the per-group index in step with the renumbered array', () => {
    const stub: IndexStub = {
      virtualItems: [...mountedGroup('A', 2, 0), ...mountedGroup('C', 2, 5)],
      virtualItemsByGroup: new Map(),
      lastRenderedSettings: SETTINGS,
    };

    masonryProto.rebuildGroupIndex.call(stub);

    expect(stub.virtualItemsByGroup.get('C')!.map((v) => v.index)).toEqual([
      2, 3,
    ]);
  });
});

// ---------------------------------------------------------------------------
// Grid card observer attach — one frame per mount pass
// ---------------------------------------------------------------------------

describe('Grid observeAfterMount', () => {
  const observeAfterMount = (
    DynamicViewsGridView.prototype as unknown as {
      observeAfterMount: (this: unknown, el: HTMLElement) => void;
    }
  ).observeAfterMount;

  afterEach(() => vi.restoreAllMocks());

  // A mount pass can place dozens of cards; one frame per card was pure overhead
  it('attaches every card a pass mounts in a single frame, a frame after the mount', () => {
    const frames: FrameRequestCallback[] = [];
    const requestFrame = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((cb) => frames.push(cb));
    const observe = vi.fn();
    const stub = {
      observerWindow: null,
      pendingObserveEls: [] as HTMLElement[],
      observeRafId: null as number | null,
      cardResizeObserver: { observe },
      // The real getter resolves the observer window, falling back to the main one
      get win() {
        return window;
      },
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const cards = [0, 1, 2].map(() =>
      container.appendChild(document.createElement('div'))
    );

    for (const card of cards) observeAfterMount.call(stub, card);
    expect(requestFrame).toHaveBeenCalledTimes(1);
    expect(observe).not.toHaveBeenCalled();

    // A card culled before the frame is skipped, not observed detached
    cards[1].remove();
    frames[0](0);

    expect(observe.mock.calls.map(([el]) => el as HTMLElement)).toEqual([
      cards[0],
      cards[2],
    ]);
    expect(stub.pendingObserveEls).toHaveLength(0);
    expect(stub.observeRafId).toBeNull();
    container.remove();
  });
});
