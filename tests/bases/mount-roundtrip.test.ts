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
 *
 * Also extended below to cover syncVirtualScroll's own post-mount pass: every mount it makes, not only a never-measured one, must run the deferred responsive-class, gradient and text-clamp batch before onMountRemeasure's synchronous remeasure runs.
 * The same harness covers its reveal of a content-hidden card, which must catch up the row fades a gradient pass skipped while the card was hidden.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { TFile } from 'obsidian';
import { CardViewShared } from '../../src/bases/card-view-shared';
import { DynamicViewsMasonryView } from '../../src/bases/masonry-view';
import { DynamicViewsGridView } from '../../src/bases/grid-view';
import {
  CARD_SLOT_CLASS,
  type VirtualItem,
} from '../../src/core/virtual-scroll';
import type { CardHandle } from '../../src/bases/shared-renderer';
import type { ImageOutcome, ResolvedSettings } from '../../src/types';
import { CONTENT_HIDDEN_CLASS } from '../../src/core/content-visibility';
import { SCROLL_IDLE_SYNC_MS } from '../../src/core/constants';
import { initializeScrollGradientsForCards } from '../../src/core/scroll-gradient';
import { contentHiddenReveal } from '../helpers/card-view-harness';
import {
  isPictureParked,
  parkPicture,
  resetPendingPicturesForTests,
} from '../../src/core/pending-picture';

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
type EnsureCardSlot = (
  this: MountStub,
  item: VirtualItem,
  container: HTMLElement
) => HTMLElement;
type CreateCardSlot = (this: MountStub, container: HTMLElement) => HTMLElement;

const proto = DynamicViewsMasonryView.prototype as unknown as {
  mountVirtualItem: MountVirtualItem;
  unmountVirtualItem: UnmountVirtualItem;
  ensureCardSlot: EnsureCardSlot;
  createCardSlot: CreateCardSlot;
};
const mountVirtualItem = proto.mountVirtualItem;
const unmountVirtualItem = proto.unmountVirtualItem;

type CullGuardMethods = {
  isCullExempt: (el: HTMLElement) => boolean;
  forgetHovered: (el: HTMLElement) => void;
};

/** The shipped cull guard and hover reset both views' unmountVirtualItem call, for stubs to carry, so the guard under test is the real one. */
const cullGuardMethods: CullGuardMethods = {
  isCullExempt: (CardViewShared.prototype as unknown as CullGuardMethods)
    .isCullExempt,
  forgetHovered: (CardViewShared.prototype as unknown as CullGuardMethods)
    .forgetHovered,
};

interface MountStub extends CullGuardMethods {
  clearContentHidden: (el: HTMLElement) => void;
  contentCache: {
    textPreviews: WeakMap<TFile, string>;
    images: WeakMap<TFile, ImageOutcome>;
  };
  /** Path of an in-flight resize settle's anchor, which the cull guard spares. */
  settleAnchorPath: string | null;
  /** The ring's visibility, which the cull guard reads before testing focus. */
  isKeyboardNavVisible: () => boolean;
  hasExplicitScrollHeights: boolean;
  armScrollIdleRemeasure: () => void;
  newlyMountedEls: HTMLElement[];
  cardNavMemory: {
    lastFocusedPath: string | null;
    hoveredCard: HTMLElement | null;
  };
  cardRenderer: { abortCardRerenderControllers: (el: HTMLElement) => void };
  cardResizeObserver: { unobserve: (el: HTMLElement) => void } | null;
  cacheCardVerticalPadding: (el: HTMLElement) => void;
  cardSlots: WeakMap<VirtualItem, HTMLElement>;
  ensureCardSlot: EnsureCardSlot;
  createCardSlot: CreateCardSlot;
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

/** `cardClasses` go on every card the render stub builds, standing in for the format and image-state classes the real renderCard sets. */
function makeStub(cardClasses: readonly string[] = []): MountStub {
  const stub: MountStub = {
    ...cullGuardMethods,
    clearContentHidden: contentHiddenReveal.clearContentHidden,
    contentCache: {
      textPreviews: new WeakMap(),
      images: new WeakMap(),
    },
    settleAnchorPath: null,
    isKeyboardNavVisible: () => false,
    hasExplicitScrollHeights: false,
    armScrollIdleRemeasure: vi.fn(),
    newlyMountedEls: [],
    cardNavMemory: { lastFocusedPath: null, hoveredCard: null },
    cardRenderer: { abortCardRerenderControllers: vi.fn() },
    cardResizeObserver: { unobserve: vi.fn() },
    cacheCardVerticalPadding: vi.fn(),
    cardSlots: new WeakMap(),
    ensureCardSlot: proto.ensureCardSlot,
    createCardSlot: proto.createCardSlot,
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
      el.classList.add(...cardClasses);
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

  // A mount can land after the last scroll event, so one that only the scroll listener armed would keep its explicit height until the next scroll.
  it('arms the scroll-idle remeasure once on a mount and once on a remount', () => {
    const stub = makeStub();
    const container = document.createElement('div');
    const item = makeItem();

    mount(stub, item, container);
    expect(stub.armScrollIdleRemeasure).toHaveBeenCalledTimes(1);

    unmountVirtualItem.call(stub, item);
    mount(stub, item, container);
    expect(stub.armScrollIdleRemeasure).toHaveBeenCalledTimes(2);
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

  // A deferred mount built its CardData before the images loaded, and a failed slot would have nothing to refill from
  it('back-fills the reserve from the cache on the first mount', () => {
    const stub = makeStub();
    stub.contentCache.images.set(NOTE_FILE, {
      images: ['a.png', 'b.png'],
      reserveImages: ['c.png'],
      hasImage: true,
      color: null,
      icon: null,
      text: null,
      html: null,
    });
    const item = makeItem();

    mount(stub, item, document.createElement('div'));

    expect(item.cardData.reserveImageUrls).toEqual(['c.png']);
  });

  it('detaches the element and drops both refs on unmount', () => {
    const stub = makeStub();
    const container = document.createElement('div');
    const item = makeItem();

    mount(stub, item, container);
    const handle = item.handle!;
    expect(container.querySelectorAll('.card').length).toBe(1);

    unmountVirtualItem.call(stub, item);
    expect(container.querySelectorAll('.card').length).toBe(0);
    expect(item.el).toBe(null);
    expect(item.handle).toBe(null);
    expect(handle.cleanup).toHaveBeenCalledTimes(1);
  });

  it('mounts the card inside a slot that is a child of the container', () => {
    const stub = makeStub();
    const container = document.createElement('div');
    const item = makeItem();

    mount(stub, item, container);

    const slot = item.el!.parentElement!;
    expect(slot.classList.contains(CARD_SLOT_CLASS)).toBe(true);
    expect(slot.parentElement).toBe(container);
  });

  it('unmount removes the card and leaves the empty slot', () => {
    const stub = makeStub();
    const container = document.createElement('div');
    const item = makeItem();

    mount(stub, item, container);
    const slot = item.el!.parentElement!;

    unmountVirtualItem.call(stub, item);

    expect(slot.children.length).toBe(0);
    expect(slot.parentElement).toBe(container);
  });

  it('reuses the same slot element across an unmount/remount cycle', () => {
    const stub = makeStub();
    const container = document.createElement('div');
    const item = makeItem();

    mount(stub, item, container);
    const slot = stub.cardSlots.get(item);

    unmountVirtualItem.call(stub, item);
    mount(stub, item, container);

    expect(stub.cardSlots.get(item)).toBe(slot);
    expect(item.el!.parentElement).toBe(slot);
  });

  it('creates a slot at first mount for an item with none yet', () => {
    const stub = makeStub();
    const container = document.createElement('div');
    const item = makeItem();

    expect(stub.cardSlots.has(item)).toBe(false);

    mount(stub, item, container);

    expect(stub.cardSlots.has(item)).toBe(true);
    expect(item.el!.parentElement).toBe(stub.cardSlots.get(item));
  });

  // A whole-pixel pin released at scroll idle would move a ratio-sized poster's bottom-aligned text by the fractional difference, and its ratio height has no content drift for a pin to absorb
  describe('ratio-sized poster', () => {
    const RATIO_SIZED_POSTER_CLASSES = [
      'image-format-poster',
      'has-poster',
      'image-ratio-known',
    ];

    it('mounts and remounts with no inline height, without raising the flag or arming the idle remeasure', () => {
      const stub = makeStub(RATIO_SIZED_POSTER_CLASSES);
      const container = document.createElement('div');
      const item = makeItem({ height: 287 });

      mount(stub, item, container);
      expect(item.el!.style.height).toBe('');
      // Still positioned: only the height is left to the ratio
      expect(item.el!.style.width).toBe('300px');
      expect(item.el!.style.left).toBe('40px');
      expect(item.el!.style.top).toBe('120px');

      unmountVirtualItem.call(stub, item);
      mount(stub, item, container);
      expect(item.el!.style.height).toBe('');

      expect(stub.hasExplicitScrollHeights).toBe(false);
      expect(stub.armScrollIdleRemeasure).not.toHaveBeenCalled();
    });

    it('still pins a plain card and raises the flag', () => {
      const stub = makeStub();
      const container = document.createElement('div');
      const item = makeItem({ height: 287 });

      mount(stub, item, container);

      expect(item.el!.style.height).toBe('287px');
      expect(stub.hasExplicitScrollHeights).toBe(true);
    });
  });
});

// ---------------------------------------------------------------------------
// Resize settle cull guard — both views
// ---------------------------------------------------------------------------

// A parked picture waits in the body-level holder, outside the card the unmount strips, and the card signal's abort releases it only after the discard delay, so both views drop it ahead of the card's cleanup
describe('unmount of a card whose picture is parked', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetPendingPicturesForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  /** Parks a cover picture on `item`'s card, and gives the item a handle whose cleanup aborts the card signal, as renderCard's does, recording whether the picture was already stripped then. */
  function parkCover(item: VirtualItem): {
    img: HTMLImageElement;
    strippedAtCleanup: boolean[];
  } {
    const el = item.el!;
    const img = el
      .createDiv('card-cover-wrapper')
      .createDiv('card-cover')
      .createEl('img', { attr: { src: 'https://example.com/parked.png' } });
    const controller = new AbortController();
    expect(parkPicture(el, controller.signal, () => {})).toBe(true);
    const strippedAtCleanup: boolean[] = [];
    item.handle = {
      el,
      cleanup: vi.fn(() => {
        strippedAtCleanup.push(!img.hasAttribute('src'));
        controller.abort();
      }),
    };
    return { img, strippedAtCleanup };
  }

  it('Masonry strips the parked picture at once, before the card cleanup', () => {
    const stub = makeStub();
    const container = document.body.createDiv();
    const item = makeItem();
    mount(stub, item, container);
    const el = item.el!;
    const { img, strippedAtCleanup } = parkCover(item);

    unmountVirtualItem.call(stub, item);

    expect(strippedAtCleanup).toEqual([true]);
    expect(img.isConnected).toBe(false);
    expect(isPictureParked(el)).toBe(false);
  });

  it('Grid strips the parked picture at once, before the card cleanup', () => {
    const gridUnmount = (
      DynamicViewsGridView.prototype as unknown as {
        unmountVirtualItem: (this: unknown, item: VirtualItem) => void;
      }
    ).unmountVirtualItem;
    const cardSlots = new WeakMap<VirtualItem, HTMLElement>();
    const stub = {
      ...cullGuardMethods,
      settleAnchorPath: null,
      isKeyboardNavVisible: () => false,
      cardNavMemory: { lastFocusedPath: null, hoveredCard: null },
      placeholderEls: new Map<VirtualItem, HTMLElement>(),
      cardSlots,
      cardRenderer: { abortCardRerenderControllers: vi.fn() },
      cardResizeObserver: { unobserve: vi.fn() },
      scrollMountLockedEls: new Set<HTMLElement>(),
    };
    const slot = document.body.createDiv(CARD_SLOT_CLASS);
    const el = slot.createDiv('card');
    const item = makeItem({ el });
    cardSlots.set(item, slot);
    const { img, strippedAtCleanup } = parkCover(item);

    gridUnmount.call(stub, item);

    expect(strippedAtCleanup).toEqual([true]);
    expect(img.isConnected).toBe(false);
    expect(isPictureParked(el)).toBe(false);
  });
});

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
    expect(container.querySelectorAll('.card').length).toBe(1);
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
    expect(container.querySelectorAll('.card').length).toBe(0);
  });

  const gridUnmount = (
    DynamicViewsGridView.prototype as unknown as {
      unmountVirtualItem: (this: unknown, item: VirtualItem) => void;
    }
  ).unmountVirtualItem;

  /** Only the fields Grid's unmount reads. */
  function gridStub(settleAnchorPath: string | null) {
    return {
      ...cullGuardMethods,
      settleAnchorPath,
      isKeyboardNavVisible: () => false,
      cardNavMemory: { lastFocusedPath: null, hoveredCard: null },
      placeholderEls: new Map<VirtualItem, HTMLElement>(),
      cardSlots: new WeakMap<VirtualItem, HTMLElement>(),
      cardRenderer: { abortCardRerenderControllers: vi.fn() },
      cardResizeObserver: { unobserve: vi.fn() },
      scrollMountLockedEls: new Set<HTMLElement>(),
    };
  }

  function mountedGridItem(
    container: HTMLElement,
    cardSlots: WeakMap<VirtualItem, HTMLElement>
  ): VirtualItem {
    const slot = document.createElement('div');
    slot.className = CARD_SLOT_CLASS;
    container.appendChild(slot);
    const el = document.createElement('div');
    el.className = 'card';
    el.dataset.path = 'note.md';
    slot.appendChild(el);
    const item = makeItem({ el, handle: { el, cleanup: vi.fn() } });
    cardSlots.set(item, slot);
    return item;
  }

  it('Grid keeps the settle anchor mounted', () => {
    const container = document.createElement('div');
    const stub = gridStub('note.md');
    const item = mountedGridItem(container, stub.cardSlots);

    gridUnmount.call(stub, item);

    expect(item.el).not.toBeNull();
    expect(stub.placeholderEls.size).toBe(0);
    expect(container.querySelector('.card')).toBe(item.el);
  });

  it('Grid still swaps every other card for a placeholder while a settle is in flight', () => {
    const container = document.createElement('div');
    const stub = gridStub('other.md');
    const item = mountedGridItem(container, stub.cardSlots);

    gridUnmount.call(stub, item);

    expect(item.el).toBeNull();
    const slot = stub.placeholderEls.get(item);
    expect(slot).toBe(stub.cardSlots.get(item));
    expect(slot!.classList.contains('dynamic-views-grid-placeholder')).toBe(
      true
    );
    expect(slot!.style.height).toBe(`${item.height}px`);
    expect(slot!.children.length).toBe(0);
    expect(container.children.length).toBe(1);
    expect(container.querySelector('.card')).toBeNull();
  });

  // A card holding DOM focus survives the cull only while the keyboard focus ring shows, since a clicked card, or one the image viewer's close handed focus to, has no ring to lose; the guard reads live DOM focus, so each card here sits in the document and is really focused.
  describe('card holding focus', () => {
    afterEach(() => document.body.replaceChildren());

    function connectedContainer(): HTMLElement {
      return document.body.appendChild(document.createElement('div'));
    }

    function focusCard(card: HTMLElement): void {
      card.tabIndex = -1;
      card.focus();
      expect(document.activeElement).toBe(card);
    }

    it('Masonry culls it while the ring is off', () => {
      const stub = Object.assign(makeStub(), {
        isKeyboardNavVisible: () => false,
      });
      const item = makeItem();
      mount(stub, item, connectedContainer());
      const el = item.el!;
      const slot = el.parentElement!;
      focusCard(el);

      unmountVirtualItem.call(stub, item);

      expect(item.el).toBeNull();
      expect(el.parentElement).toBeNull();
      expect(slot.children.length).toBe(0);
    });

    it('Masonry keeps it mounted while the ring shows', () => {
      const stub = Object.assign(makeStub(), {
        isKeyboardNavVisible: () => true,
      });
      const item = makeItem();
      mount(stub, item, connectedContainer());
      const el = item.el!;
      const slot = el.parentElement!;
      focusCard(el);

      unmountVirtualItem.call(stub, item);

      expect(item.el).toBe(el);
      expect(el.parentElement).toBe(slot);
      expect(document.activeElement).toBe(el);
    });

    it('Grid swaps it for the sized placeholder while the ring is off', () => {
      const stub = Object.assign(gridStub(null), {
        isKeyboardNavVisible: () => false,
      });
      const item = mountedGridItem(connectedContainer(), stub.cardSlots);
      focusCard(item.el!);

      gridUnmount.call(stub, item);

      expect(item.el).toBeNull();
      const slot = stub.placeholderEls.get(item);
      expect(slot).toBe(stub.cardSlots.get(item));
      expect(slot!.classList.contains('dynamic-views-grid-placeholder')).toBe(
        true
      );
      expect(slot!.style.height).toBe(`${item.height}px`);
      expect(slot!.children.length).toBe(0);
    });

    it('Grid keeps it mounted while the ring shows', () => {
      const stub = Object.assign(gridStub(null), {
        isKeyboardNavVisible: () => true,
      });
      const container = connectedContainer();
      const item = mountedGridItem(container, stub.cardSlots);
      const el = item.el!;
      focusCard(el);

      gridUnmount.call(stub, item);

      expect(item.el).toBe(el);
      expect(stub.placeholderEls.size).toBe(0);
      expect(container.querySelector('.card')).toBe(el);
      expect(document.activeElement).toBe(el);
    });
  });
});

// ---------------------------------------------------------------------------
// Grid mountVirtualItem
// ---------------------------------------------------------------------------

describe('Grid mountVirtualItem', () => {
  interface GridMountStub extends CullGuardMethods {
    placeholderEls: Map<VirtualItem, HTMLElement>;
    cardSlots: WeakMap<VirtualItem, HTMLElement>;
    contentCache: {
      textPreviews: WeakMap<TFile, string>;
      images: WeakMap<TFile, ImageOutcome>;
    };
    measureLane: HTMLElement | null;
    lastMeasuredCardWidth: number;
    newlyMountedEls: HTMLElement[];
    observeAfterMount: (el: HTMLElement) => void;
    renderCard: (
      container: HTMLElement,
      card: unknown,
      entry: unknown,
      index: number,
      settings: ResolvedSettings,
      renderOptions?: { skipImageFade?: boolean }
    ) => CardHandle;
    settleAnchorPath: string | null;
    isKeyboardNavVisible: () => boolean;
    cardNavMemory: {
      lastFocusedPath: string | null;
      hoveredCard: HTMLElement | null;
    };
    cardRenderer: { abortCardRerenderControllers: (el: HTMLElement) => void };
    cardResizeObserver: { unobserve: (el: HTMLElement) => void } | null;
    scrollMountLockedEls: Set<HTMLElement>;
    virtualItemsByGroup: Map<string | undefined, VirtualItem[]>;
    lastColumnCount: number;
    containerEl: HTMLElement;
    seedRowRatiosFromModel: (
      item: VirtualItem,
      cardEl: HTMLElement,
      settings: ResolvedSettings
    ) => void;
    sliderRatioOf: (settings: ResolvedSettings) => number;
    imageUrlsOf: (item: VirtualItem) => readonly string[];
  }

  /** The row seed's helpers, shipped off the prototype so the seed under test is the real one. */
  const gridSeedMethods = DynamicViewsGridView.prototype as unknown as Pick<
    GridMountStub,
    'seedRowRatiosFromModel' | 'sliderRatioOf' | 'imageUrlsOf'
  >;

  const gridMount = (
    DynamicViewsGridView.prototype as unknown as {
      mountVirtualItem: (
        this: GridMountStub,
        item: VirtualItem,
        settings: ResolvedSettings
      ) => void;
    }
  ).mountVirtualItem;
  const gridUnmount = (
    DynamicViewsGridView.prototype as unknown as {
      unmountVirtualItem: (this: GridMountStub, item: VirtualItem) => void;
    }
  ).unmountVirtualItem;

  function makeGridMountStub(): GridMountStub {
    return {
      ...cullGuardMethods,
      placeholderEls: new Map(),
      cardSlots: new WeakMap(),
      contentCache: { textPreviews: new WeakMap(), images: new WeakMap() },
      measureLane: null,
      lastMeasuredCardWidth: 0,
      newlyMountedEls: [],
      observeAfterMount: vi.fn(),
      renderCard: (container) => {
        const el = document.createElement('div');
        el.className = 'card';
        container.appendChild(el);
        return { el, cleanup: vi.fn() };
      },
      settleAnchorPath: null,
      isKeyboardNavVisible: () => false,
      cardNavMemory: { lastFocusedPath: null, hoveredCard: null },
      cardRenderer: { abortCardRerenderControllers: vi.fn() },
      cardResizeObserver: { unobserve: vi.fn() },
      scrollMountLockedEls: new Set(),
      virtualItemsByGroup: new Map(),
      lastColumnCount: 0,
      containerEl: document.createElement('div'),
      seedRowRatiosFromModel: gridSeedMethods.seedRowRatiosFromModel,
      sliderRatioOf: gridSeedMethods.sliderRatioOf,
      imageUrlsOf: gridSeedMethods.imageUrlsOf,
    };
  }

  /** Contain covers that Grid trims — the settings under which the row seed applies. */
  const CONTAIN_COVER_SETTINGS = {
    imageFormat: 'cover',
    imageFit: 'contain',
    trimLetterboxBars: 'grid',
    imageRatio: 2.5,
  } as ResolvedSettings;

  it("seeds a mounting card with an unmounted row neighbor's remembered ratio, and nothing from another row", () => {
    const stub = makeGridMountStub();
    stub.lastColumnCount = 2;
    // The classes the cover config's matchCard needs
    stub.renderCard = (container) => {
      const el = document.createElement('div');
      el.className = 'card card-cover-top image-format-cover has-cover';
      container.appendChild(el);
      return { el, cleanup: vi.fn() };
    };
    const container = document.body.appendChild(document.createElement('div'));
    const slot = container.appendChild(document.createElement('div'));
    slot.className = `${CARD_SLOT_CLASS} dynamic-views-grid-placeholder`;
    const item = makeItem({ index: 2 });
    // Two columns: indices 0 and 1 are the row above, 2 and 3 the mounting card's row. The row above remembers a taller ratio, so any leak from it would win the max.
    stub.virtualItemsByGroup.set(item.groupKey, [
      makeItem({ index: 0, lastKnownImageRatio: 1.5 }),
      makeItem({ index: 1 }),
      item,
      makeItem({ index: 3, lastKnownImageRatio: 0.5625 }),
    ]);
    stub.cardSlots.set(item, slot);
    stub.placeholderEls.set(item, slot);

    gridMount.call(stub, item, CONTAIN_COVER_SETTINGS);

    expect(item.el!.style.getPropertyValue('--row-cover-aspect-ratio')).toBe(
      '0.5625'
    );
    container.remove();
  });

  it('leaves both ratio memories on the item of an unmounting cover', () => {
    const stub = makeGridMountStub();
    const container = document.body.appendChild(document.createElement('div'));
    const slot = container.appendChild(document.createElement('div'));
    slot.className = CARD_SLOT_CLASS;
    const el = slot.appendChild(document.createElement('div'));
    el.className =
      'card card-cover-top image-format-cover has-cover image-ratio-known';
    el.style.setProperty('--actual-aspect-ratio', '0.5625');
    el.style.setProperty('--row-cover-aspect-ratio', '0.75');
    const item = makeItem({ el, handle: { el, cleanup: vi.fn() } });
    stub.cardSlots.set(item, slot);

    gridUnmount.call(stub, item);

    expect(item.lastKnownImageRatio).toBe(0.5625);
    expect(item.lastKnownRowRatio).toBe(0.75);
    container.remove();
  });

  it('mounts the card inside the same slot, drops the placeholder class and clears placeholderEls', () => {
    const stub = makeGridMountStub();
    const container = document.body.appendChild(document.createElement('div'));
    const slot = container.appendChild(document.createElement('div'));
    slot.className = `${CARD_SLOT_CLASS} dynamic-views-grid-placeholder`;
    const item = makeItem();
    stub.cardSlots.set(item, slot);
    stub.placeholderEls.set(item, slot);

    gridMount.call(stub, item, SETTINGS);

    expect(item.el!.parentElement).toBe(slot);
    expect(slot.classList.contains('dynamic-views-grid-placeholder')).toBe(
      false
    );
    expect(stub.placeholderEls.has(item)).toBe(false);
    container.remove();
  });

  it('keeps the same slot element across an unmount/mount round trip, with the container holding one child throughout', () => {
    const stub = makeGridMountStub();
    const container = document.body.appendChild(document.createElement('div'));
    const slot = container.appendChild(document.createElement('div'));
    slot.className = CARD_SLOT_CLASS;
    const el = slot.appendChild(document.createElement('div'));
    el.className = 'card';
    const item = makeItem({ el, handle: { el, cleanup: vi.fn() } });
    stub.cardSlots.set(item, slot);

    expect(container.children.length).toBe(1);

    gridUnmount.call(stub, item);
    expect(container.children.length).toBe(1);
    expect(stub.cardSlots.get(item)).toBe(slot);

    gridMount.call(stub, item, SETTINGS);
    expect(container.children.length).toBe(1);
    expect(item.el!.parentElement).toBe(slot);
    expect(stub.cardSlots.get(item)).toBe(slot);
    container.remove();
  });
});

// ---------------------------------------------------------------------------
// Masonry item indices across a collapse and a batch append
// ---------------------------------------------------------------------------

describe('Masonry item indices across collapse and append', () => {
  const masonryProto = DynamicViewsMasonryView.prototype as unknown as {
    rebuildGroupIndex: (this: IndexStub) => void;
    evictGroupItems: (this: CollapseStub, groupKey: string) => void;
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

  /** An IndexStub with what a collapse's eviction reads and writes beyond the item lists. */
  interface CollapseStub extends IndexStub {
    previousVirtualItemCount: number;
    virtualItemCount: number;
    cardResizeObserver: null;
    groupLayoutResults: Map<string | undefined, unknown>;
    cachedGroupOffsets: Map<string | undefined, number>;
    forgetHovered(): void;
    recalculateTotalEntries(): void;
    rebuildGroupIndex(): void;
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
    const stub: CollapseStub = {
      virtualItems: [
        ...mountedGroup('A', 3, 0),
        ...mountedGroup('B', 3, 3),
        ...mountedGroup('C', 3, 6),
      ],
      virtualItemsByGroup: new Map(),
      lastRenderedSettings: SETTINGS,
      previousVirtualItemCount: 9,
      virtualItemCount: 9,
      cardResizeObserver: null,
      groupLayoutResults: new Map(),
      cachedGroupOffsets: new Map(),
      forgetHovered: () => {},
      recalculateTotalEntries: () => {},
      rebuildGroupIndex: () => masonryProto.rebuildGroupIndex.call(stub),
    };
    masonryProto.rebuildGroupIndex.call(stub);

    // The eviction a collapse of B runs once it has emptied the group
    masonryProto.evictGroupItems.call(stub, 'B');

    // The collapse set previousVirtualItemCount to the shrunken length, which is where appendBatch starts numbering
    expect(stub.previousVirtualItemCount).toBe(6);
    stub.virtualItems.push(
      ...mountedGroup('D', 2, stub.previousVirtualItemCount)
    );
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

// The redraw restore never scrolls, so no scroll sync follows its mount to run the deferred passes, as one does after arrow navigation or the delete restore
describe('Masonry mountVirtualItemByIndex', () => {
  const mountByIndex = (
    DynamicViewsMasonryView.prototype as unknown as {
      mountVirtualItemByIndex: (
        this: object,
        index: number
      ) => HTMLElement | null;
    }
  ).mountVirtualItemByIndex;

  function byIndexStub(item: VirtualItem) {
    const order: string[] = [];
    const stub = {
      virtualItems: [item],
      lastRenderedSettings: SETTINGS,
      groupContainers: new Map<string | undefined, HTMLElement>(),
      masonryContainer: document.createElement('div'),
      mountVirtualItem: vi.fn((mounted: VirtualItem) => {
        order.push('mount');
        mounted.el = document.createElement('div');
      }),
      processNewlyMountedCards: vi.fn(() => order.push('post-mount passes')),
    };
    return { stub, order };
  }

  it('runs the post-mount passes on the card it mounts before handing it back', () => {
    const item = makeItem({ el: null });
    const { stub, order } = byIndexStub(item);

    const el = mountByIndex.call(stub, 0);

    expect(el).toBe(item.el);
    expect(order).toEqual(['mount', 'post-mount passes']);
    expect(stub.processNewlyMountedCards).toHaveBeenCalledWith(SETTINGS);
  });

  it('hands back a mounted card as it is', () => {
    const el = document.createElement('div');
    const { stub } = byIndexStub(makeItem({ el }));

    expect(mountByIndex.call(stub, 0)).toBe(el);
    expect(stub.mountVirtualItem).not.toHaveBeenCalled();
    expect(stub.processNewlyMountedCards).not.toHaveBeenCalled();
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

  // A mount pass can place dozens of cards; one frame per card would be pure overhead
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

// ---------------------------------------------------------------------------
// invalidateCardMetrics — a CSS padding change re-sizes the hidden cards
// ---------------------------------------------------------------------------

// A padding change from a snippet or theme takes no render, so the padding both views cache from their first measured card went stale while content-hidden cards kept sizing themselves by it
describe.each([
  { view: 'Grid', proto: DynamicViewsGridView.prototype },
  { view: 'Masonry', proto: DynamicViewsMasonryView.prototype },
])('$view invalidateCardMetrics', ({ proto: viewProto }) => {
  interface MetricsStub {
    cardVerticalPadding: number | null;
    virtualItems: VirtualItem[];
    invalidateCardMetrics: () => void;
  }

  /** The real view methods over just the two fields they read. */
  function makeMetricsStub(
    items: VirtualItem[],
    cachedPadding: number | null
  ): MetricsStub {
    return Object.assign(Object.create(viewProto) as MetricsStub, {
      cardVerticalPadding: cachedPadding,
      virtualItems: items,
    });
  }

  /** A mounted card whose computed padding is `top` + `bottom`, as the stylesheet would give it. */
  function mountedCard(top: number, bottom: number, hidden: boolean) {
    const el = document.createElement('div');
    el.style.paddingTop = `${top}px`;
    el.style.paddingBottom = `${bottom}px`;
    if (hidden) {
      el.classList.add(CONTENT_HIDDEN_CLASS);
      el.style.setProperty('contain-intrinsic-height', '234px');
    }
    return makeItem({ el, height: 250 });
  }

  afterEach(() => vi.restoreAllMocks());

  it('re-sizes every content-hidden card from one fresh padding read', () => {
    const readStyle = vi.spyOn(window, 'getComputedStyle');
    // The new padding, 12 + 12, on every card; the old one was 8 + 8
    const hidden = [mountedCard(12, 12, true), mountedCard(12, 12, true)];
    const visible = mountedCard(12, 12, false);
    const stub = makeMetricsStub([visible, ...hidden], 16);

    stub.invalidateCardMetrics();

    expect(readStyle).toHaveBeenCalledTimes(1);
    expect(stub.cardVerticalPadding).toBe(24);
    for (const item of hidden) {
      expect(item.el!.style.getPropertyValue('contain-intrinsic-height')).toBe(
        '226px'
      );
    }
    expect(visible.el!.style.getPropertyValue('contain-intrinsic-height')).toBe(
      ''
    );
  });

  it('drops the cached padding for the next mount to read when no card is mounted', () => {
    const stub = makeMetricsStub([makeItem(), makeItem()], 16);

    stub.invalidateCardMetrics();

    expect(stub.cardVerticalPadding).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Masonry syncVirtualScroll post-mount pass
// ---------------------------------------------------------------------------

// syncVirtualScroll reads far more instance state than mountVirtualItem/unmountVirtualItem above, so every method it calls is stubbed as a spy and every other field gets a neutral value — the point is only to pin when processNewlyMountedCards runs relative to onMountRemeasure, not to exercise masonry-view's full layout math.
describe('Masonry syncVirtualScroll post-mount pass', () => {
  /** Three previously-measured, unmounted items — exactly SCROLL_MOUNT_BUDGET (3) with lastLayoutColumnCount left unset — so every one mounts inside the pane's own mount zone and none is deferred to a later frame. */
  function makeThreeItems(): VirtualItem[] {
    return [0, 1, 2].map((i) =>
      makeItem({ index: i, y: i * 100, hasBeenMounted: true })
    );
  }

  function makeSyncStub(
    virtualItems: VirtualItem[],
    correctionBlocked: () => boolean
  ) {
    const newlyMountedEls: HTMLElement[] = [];
    return {
      ...contentHiddenReveal,
      virtualItems,
      lastRenderedSettings: SETTINGS,
      hasUserScrolled: true,
      scrollEl: { scrollTop: 0, clientHeight: 1000 },
      cachedGroupOffsets: new Map<string | undefined, number>([[undefined, 0]]),
      groupContainers: new Map<string | undefined, HTMLElement>(),
      masonryContainer: document.createElement('div') as HTMLElement | null,
      lastLayoutCardWidth: 300,
      lastSyncScrollTop: 0,
      scrollingDown: true,
      scrollDirectionAccum: 0,
      isEdgeJump: () => false,
      postResizeScrollActive: false,
      lastPostResizeIdleArm: 0,
      inMountRemeasure: false,
      cardVerticalPadding: null as number | null,
      newlyMountedEls,
      correctionBlocked: vi.fn(correctionBlocked),
      // Real mountVirtualItem renders a card; the spy only needs the two effects syncVirtualScroll itself reads back afterward.
      mountVirtualItem: vi.fn((item: VirtualItem) => {
        const el = document.createElement('div');
        item.el = el;
        newlyMountedEls.push(el);
      }),
      unmountVirtualItem: vi.fn(),
      processNewlyMountedCards: vi.fn(),
      onMountRemeasure: vi.fn(),
      eagerPreMeasure: vi.fn(),
      armPostResizeIdle: vi.fn(),
      remeasureAndReposition: vi.fn(() => false),
      clearPostResizeState: vi.fn(),
      scheduleVirtualScrollSync: vi.fn(),
    };
  }

  const syncVirtualScroll = (
    DynamicViewsMasonryView.prototype as unknown as {
      syncVirtualScroll: (this: ReturnType<typeof makeSyncStub>) => void;
    }
  ).syncVirtualScroll;

  it('runs the post-mount pass once when every mount is a measured remount', () => {
    const stub = makeSyncStub(makeThreeItems(), () => false);

    syncVirtualScroll.call(stub);

    expect(stub.processNewlyMountedCards).toHaveBeenCalledTimes(1);
    expect(stub.onMountRemeasure).not.toHaveBeenCalled();
  });

  it('still runs the post-mount pass once while correction is blocked', () => {
    const stub = makeSyncStub(makeThreeItems(), () => true);

    syncVirtualScroll.call(stub);

    expect(stub.processNewlyMountedCards).toHaveBeenCalledTimes(1);
    expect(stub.onMountRemeasure).not.toHaveBeenCalled();
  });

  it('runs the post-mount pass before the never-measured remeasure', () => {
    const items = makeThreeItems();
    items[2].measuredAtWidth = 0;
    const stub = makeSyncStub(items, () => false);

    syncVirtualScroll.call(stub);

    expect(stub.onMountRemeasure).toHaveBeenCalledTimes(1);
    const processOrder =
      stub.processNewlyMountedCards.mock.invocationCallOrder[0];
    const remeasureOrder = stub.onMountRemeasure.mock.invocationCallOrder[0];
    expect(processOrder).toBeLessThan(remeasureOrder);
  });

  // Spaced so the lowest card's center sits past the pane's: a center-out scan would start there and mount bottom first
  it('mounts in-zone cards top first whatever their index order', () => {
    const items = [0, 1, 2]
      .map((i) => makeItem({ index: i, y: i * 300, hasBeenMounted: true }))
      .reverse();
    const stub = makeSyncStub(items, () => false);

    syncVirtualScroll.call(stub);

    expect(stub.mountVirtualItem.mock.calls.map(([item]) => item.y)).toEqual([
      0, 300, 600,
    ]);
  });

  // Phase 2's hidden-zone mounts wait for a full mount zone and follow orderFillCandidates instead of index order — these pin that gating and the resulting fill order. scrollEl.scrollTop 5000 + clientHeight 1000, with lastSyncScrollTop pinned to the same 5000, gives a mount zone of 4000-7000 and a hidden zone of 3000-8000.
  describe('hidden-zone mounts wait for a full mount zone', () => {
    /** Three above-mount-zone bands (bottoms 3900/3600/3200) plus one below-mount-zone card at 7200, listed in ascending index order that is deliberately NOT position order — pins that mount order follows fill order, not array index. */
    function makeHiddenZoneItems(): VirtualItem[] {
      return [
        makeItem({ index: 0, y: 3800, height: 100 }),
        makeItem({ index: 1, y: 3500, height: 100 }),
        makeItem({ index: 2, y: 3100, height: 100 }),
        makeItem({ index: 3, y: 7200, height: 100 }),
      ];
    }

    it('leaves hidden-zone cards unmounted while the mount zone still has unmounted work past budget, and reschedules', () => {
      const items = [
        // 4 unmounted cards in the pane itself — one past the mount budget of 3
        makeItem({ index: 0, y: 5000, height: 100 }),
        makeItem({ index: 1, y: 5100, height: 100 }),
        makeItem({ index: 2, y: 5200, height: 100 }),
        makeItem({ index: 3, y: 5300, height: 100 }),
        // 1 unmounted card in the hidden band above the mount zone
        makeItem({ index: 4, y: 3200, height: 100 }),
      ];
      const stub = makeSyncStub(items, () => false);
      stub.scrollEl = { scrollTop: 5000, clientHeight: 1000 };
      stub.lastSyncScrollTop = 5000;

      syncVirtualScroll.call(stub);

      expect(items[3].el).toBeNull();
      expect(items[4].el).toBeNull();
      expect(stub.scheduleVirtualScrollSync).toHaveBeenCalledTimes(1);
    });

    it('mounts hidden-zone cards nearest the pane first when scrolling up, once the mount zone is empty of work', () => {
      const items = makeHiddenZoneItems();
      const stub = makeSyncStub(items, () => false);
      stub.scrollEl = { scrollTop: 5000, clientHeight: 1000 };
      stub.lastSyncScrollTop = 5000;
      stub.scrollingDown = false;
      stub.scrollDirectionAccum = -50;

      syncVirtualScroll.call(stub);

      expect(stub.mountVirtualItem.mock.calls.map(([item]) => item.y)).toEqual([
        3800, 3500, 3100,
      ]);
      expect(items[3].el).toBeNull();
      expect(stub.scheduleVirtualScrollSync).toHaveBeenCalledTimes(1);
    });

    it('mounts the below card first when scrolling down, then the upper bands nearest first', () => {
      const items = makeHiddenZoneItems();
      const stub = makeSyncStub(items, () => false);
      stub.scrollEl = { scrollTop: 5000, clientHeight: 1000 };
      stub.lastSyncScrollTop = 5000;
      stub.scrollingDown = true;
      stub.scrollDirectionAccum = 0;

      syncVirtualScroll.call(stub);

      expect(stub.mountVirtualItem.mock.calls.map(([item]) => item.y)).toEqual([
        7200, 3800, 3500,
      ]);
      expect(items[2].el).toBeNull();
      expect(stub.scheduleVirtualScrollSync).toHaveBeenCalledTimes(1);
    });
  });

  // A reveal changes no size, so no card size observer delivery re-runs a gradient pass the card skipped while hidden — the reveal itself has to
  describe('reveal from content-hidden', () => {
    /** A content-hidden card whose one unpaired row overflows its 100px wrapper, the row pair measurement never refreshes. jsdom lays nothing out, so the widths a gradient pass reads are pinned. */
    function makeHiddenCardWithOverflowingRow(): {
      card: HTMLElement;
      wrapper: HTMLElement;
    } {
      const card = document.createElement('div');
      card.className = `card ${CONTENT_HIDDEN_CLASS}`;
      const field = document.createElement('div');
      field.className = 'property';
      const wrapper = document.createElement('div');
      wrapper.className = 'property-value-wrapper';
      Object.defineProperty(wrapper, 'clientWidth', { value: 100 });
      const content = document.createElement('div');
      content.className = 'property-value';
      Object.defineProperty(content, 'clientWidth', { value: 200 });
      Object.defineProperty(content, 'scrollWidth', { value: 200 });
      wrapper.appendChild(content);
      field.appendChild(wrapper);
      card.appendChild(field);
      return { card, wrapper };
    }

    it('refreshes the row fades a gradient pass skipped while the card was hidden', () => {
      const { card, wrapper } = makeHiddenCardWithOverflowingRow();
      // The in-place update's gradient pass, run while the card was hidden
      initializeScrollGradientsForCards([card]);
      const stub = makeSyncStub(
        [makeItem({ y: 0, hasBeenMounted: true, el: card })],
        () => false
      );

      syncVirtualScroll.call(stub);

      expect(card.classList.contains(CONTENT_HIDDEN_CLASS)).toBe(false);
      expect(wrapper.classList.contains('scroll-gradient-right')).toBe(true);
    });

    // Control for the case above: the fade comes from the skipped pass's record, so a card no pass skipped is revealed without a gradient read
    it('reads no gradients on a card no pass skipped while it was hidden', () => {
      const { card, wrapper } = makeHiddenCardWithOverflowingRow();
      const stub = makeSyncStub(
        [makeItem({ y: 0, hasBeenMounted: true, el: card })],
        () => false
      );

      syncVirtualScroll.call(stub);

      expect(card.classList.contains(CONTENT_HIDDEN_CLASS)).toBe(false);
      expect(wrapper.classList.contains('scroll-gradient-right')).toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------
// Scroll-idle remeasure timer
// ---------------------------------------------------------------------------

// The card size observer does not re-measure on its own no-op deliveries
// (hasCardHeightDrift gates it), so armScrollIdleRemeasure is the only thing
// that clears mountVirtualItem's explicit inline heights — one pass per scroll
// pause rather than one per frame.
describe('armScrollIdleRemeasure', () => {
  const armScrollIdleRemeasure = (
    DynamicViewsMasonryView.prototype as unknown as {
      armScrollIdleRemeasure: (this: IdleRemeasureStub) => void;
    }
  ).armScrollIdleRemeasure;

  interface IdleRemeasureStub {
    scrollIdleRemeasureTimeout: number | null;
    hasExplicitScrollHeights: boolean;
    correctionBlocked: () => boolean;
    remeasureAndReposition: () => boolean;
    onLayoutSettled: () => void;
  }

  function idleStub(
    hasExplicitScrollHeights: boolean,
    correctionBlocked: boolean
  ): IdleRemeasureStub {
    return {
      scrollIdleRemeasureTimeout: null,
      hasExplicitScrollHeights,
      correctionBlocked: vi.fn(() => correctionBlocked),
      remeasureAndReposition: vi.fn(() => false),
      onLayoutSettled: vi.fn(),
    };
  }

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs one remeasureAndReposition() pass after the scroll settles', () => {
    const stub = idleStub(true, false);
    armScrollIdleRemeasure.call(stub);

    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS);

    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(1);
    expect(stub.scrollIdleRemeasureTimeout).toBeNull();
  });

  // Masonry's layout settles at its scroll idle: the top-left record and the tab stop read the cards where the remeasure has just put them
  it('ends in the layout-settled step, after the remeasure', () => {
    const stub = idleStub(true, false);
    armScrollIdleRemeasure.call(stub);

    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS);

    expect(stub.onLayoutSettled).toHaveBeenCalledTimes(1);
    expect(
      vi.mocked(stub.onLayoutSettled).mock.invocationCallOrder[0]
    ).toBeGreaterThan(
      vi.mocked(stub.remeasureAndReposition).mock.invocationCallOrder[0]
    );
  });

  it('does nothing when no explicit heights are pending', () => {
    const stub = idleStub(false, false);
    armScrollIdleRemeasure.call(stub);

    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS);

    expect(stub.remeasureAndReposition).not.toHaveBeenCalled();
  });

  it('does nothing while a correction is blocked', () => {
    const stub = idleStub(true, true);
    armScrollIdleRemeasure.call(stub);

    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS);

    expect(stub.remeasureAndReposition).not.toHaveBeenCalled();
  });

  it('re-arming resets the timer instead of stacking a second one', () => {
    const stub = idleStub(true, false);
    armScrollIdleRemeasure.call(stub);
    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS - 1);
    armScrollIdleRemeasure.call(stub);
    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS - 1);

    expect(stub.remeasureAndReposition).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// Masonry remeasureAndReposition — hidden pane, explicit-height release and content-hidden cards
// ---------------------------------------------------------------------------

// The real method, where the suites above stub it: its no-drift return is what strips mountVirtualItem's explicit heights at scroll idle, and a pass that lands on a hidden pane, where every card reads 0 tall, must write nothing. A content-hidden card keeps the box it was hidden at until the pass re-sizes it.
describe('Masonry remeasureAndReposition', () => {
  const masonryProto = DynamicViewsMasonryView.prototype as unknown as {
    remeasureAndReposition: (this: RemeasureStub) => boolean;
    isPaneHidden: (this: RemeasureStub) => boolean;
  };

  interface RemeasureStub {
    lastLayoutWidth: number;
    lastLayoutCardWidth: number;
    lastLayoutGap: number;
    lastRenderedSettings: ResolvedSettings;
    containerEl: HTMLElement;
    scrollEl: { clientHeight: number; clientWidth: number; scrollTop: number };
    isPaneHidden: () => boolean;
    groupOffsetsDirty: boolean;
    updateCachedGroupOffsets: ReturnType<typeof vi.fn>;
    hasExplicitScrollHeights: boolean;
    virtualItems: VirtualItem[];
    setMeasuring: ReturnType<typeof vi.fn>;
    initialRemeasureTimeout: number | null;
    cardVerticalPadding: number;
    resizeContentHiddenCards: (verticalPadding: number) => void;
    writeHiddenCardHeight: (
      el: HTMLElement,
      layoutHeight: number,
      verticalPadding: number
    ) => void;
  }

  const sharedProto = CardViewShared.prototype as unknown as Pick<
    RemeasureStub,
    'resizeContentHiddenCards' | 'writeHiddenCardHeight'
  >;

  /** `item`'s card content-hidden at `stale`, the height it was hidden at. */
  function hideAt(item: VirtualItem, stale: string): void {
    item.el!.classList.add(CONTENT_HIDDEN_CLASS);
    item.el!.style.setProperty('contain-intrinsic-height', stale);
  }

  /** A mounted item carrying mountVirtualItem's explicit 250px height, whose card reads `offsetHeight` as `measured` — jsdom lays nothing out, so the read is defined per element. */
  function mountedItem(index: number, measured: number): VirtualItem {
    const el = document.createElement('div');
    el.style.top = `${index * 258}px`;
    el.style.height = '250px';
    Object.defineProperty(el, 'offsetHeight', {
      configurable: true,
      get: () => measured,
    });
    return makeItem({ index, y: index * 258, el, hasBeenMounted: true });
  }

  function remeasureStub(
    pane: { clientHeight: number; clientWidth: number },
    virtualItems: VirtualItem[]
  ): RemeasureStub {
    return {
      lastLayoutWidth: 800,
      lastLayoutCardWidth: 300,
      lastLayoutGap: 8,
      lastRenderedSettings: {
        minimumColumns: 2,
        cardSize: 300,
      } as ResolvedSettings,
      containerEl: document.createElement('div'),
      scrollEl: { ...pane, scrollTop: 0 },
      // The real one, so the hidden case is decided by the pane's own size
      isPaneHidden: masonryProto.isPaneHidden,
      groupOffsetsDirty: true,
      updateCachedGroupOffsets: vi.fn(),
      hasExplicitScrollHeights: true,
      virtualItems,
      setMeasuring: vi.fn(),
      initialRemeasureTimeout: null,
      cardVerticalPadding: 16,
      resizeContentHiddenCards: sharedProto.resizeContentHiddenCards,
      writeHiddenCardHeight: sharedProto.writeHiddenCardHeight,
    };
  }

  it('writes nothing and returns false on a hidden pane', () => {
    const items = [mountedItem(0, 0), mountedItem(1, 0)];
    const stub = remeasureStub({ clientHeight: 0, clientWidth: 0 }, items);

    expect(masonryProto.remeasureAndReposition.call(stub)).toBe(false);

    for (const [index, item] of items.entries()) {
      expect(item.height).toBe(250);
      expect(item.measuredHeight).toBe(250);
      expect(item.y).toBe(index * 258);
      expect(item.el!.style.top).toBe(`${index * 258}px`);
      // Left for the next idle pass, which the raised flag still arms
      expect(item.el!.style.height).toBe('250px');
    }
    expect(stub.hasExplicitScrollHeights).toBe(true);
    // Group offsets read from a hidden pane's zero rects would be cached as 0
    expect(stub.updateCachedGroupOffsets).not.toHaveBeenCalled();
    expect(stub.setMeasuring).not.toHaveBeenCalled();
  });

  it('strips the explicit heights, lowers the flag and returns false when no card drifted', () => {
    const items = [mountedItem(0, 250), mountedItem(1, 250)];
    const stub = remeasureStub({ clientHeight: 1000, clientWidth: 800 }, items);

    expect(masonryProto.remeasureAndReposition.call(stub)).toBe(false);

    for (const item of items) {
      expect(item.el!.style.height).toBe('');
      expect(item.height).toBe(250);
    }
    expect(stub.hasExplicitScrollHeights).toBe(false);
    expect(stub.setMeasuring).toHaveBeenLastCalledWith(false);
  });

  // A proportional resize sized the card through its explicit height; stripped, the box would fall back to the height it was hidden at
  it('re-sizes a content-hidden card to its layout height when it strips the explicit heights and no card drifted', () => {
    const items = [mountedItem(0, 250), mountedItem(1, 250)];
    hideAt(items[1], '300px');
    const stub = remeasureStub({ clientHeight: 1000, clientWidth: 800 }, items);

    expect(masonryProto.remeasureAndReposition.call(stub)).toBe(false);

    expect(
      items[1].el!.style.getPropertyValue('contain-intrinsic-height')
    ).toBe('234px');
  });

  it('leaves a content-hidden card alone when it stripped nothing and no card drifted', () => {
    const items = [mountedItem(0, 250), mountedItem(1, 250)];
    hideAt(items[1], '300px');
    const stub = remeasureStub({ clientHeight: 1000, clientWidth: 800 }, items);
    stub.hasExplicitScrollHeights = false;

    expect(masonryProto.remeasureAndReposition.call(stub)).toBe(false);

    expect(
      items[1].el!.style.getPropertyValue('contain-intrinsic-height')
    ).toBe('300px');
  });

  // Every relayout through this pass, not only the one after a CSS change: an image load or an in-place update that re-measures a hidden card would otherwise leave its box at the old height until it is shown
  it('re-sizes a content-hidden card to the height the relayout measured', () => {
    const items = [mountedItem(0, 250), mountedItem(1, 196)];
    hideAt(items[1], '234px');
    const stub = Object.assign(
      remeasureStub({ clientHeight: 1000, clientWidth: 800 }, items),
      {
        totalEntries: items.length,
        cachedGroupOffsets: new Map<string | undefined, number>(),
        virtualItemsByGroup: new Map([[undefined, items]]),
        // The layout math is covered elsewhere: this one only takes the measured heights
        layoutGroupAndApply: vi.fn(
          (opts: { groupItems: VirtualItem[]; heights: number[] }) => {
            opts.groupItems.forEach((item, i) => {
              item.height = opts.heights[i];
            });
            return false;
          }
        ),
        snapshotContainerHeights: vi.fn(() => new Map()),
        refreshGroupOffsets: vi.fn(),
        isKeyScrollRunning: vi.fn(() => false),
        noteCompensatingWrite: vi.fn(),
      }
    );

    expect(masonryProto.remeasureAndReposition.call(stub)).toBe(true);

    expect(items[1].height).toBe(196);
    expect(
      items[1].el!.style.getPropertyValue('contain-intrinsic-height')
    ).toBe('180px');
  });
});

// ---------------------------------------------------------------------------
// Masonry layout function — read-free early-outs
// ---------------------------------------------------------------------------

// A scroll-back remount of a memory-cached image calls the layout function with image-load from inside the mount loop, so a container rect read ahead of the early-outs forced a layout per remounted card and then returned anyway.
describe('Masonry layout function early-outs', () => {
  const setupMasonryLayout = (
    DynamicViewsMasonryView.prototype as unknown as {
      setupMasonryLayout: (
        this: LayoutStub,
        settings: ResolvedSettings
      ) => void;
    }
  ).setupMasonryLayout;

  interface LayoutStub {
    masonryContainer: HTMLElement;
    cardVerticalPadding: number | null;
    updateLayoutRef: { current: ((source?: string) => void) | null };
    batchLayoutPending: boolean;
    virtualItems: VirtualItem[];
    pendingImageRelayout: boolean;
    isWebKitCoasting: () => boolean;
    win: { requestAnimationFrame: (cb: FrameRequestCallback) => number };
    correctionBlocked: () => boolean;
    remeasureAndReposition: () => boolean;
    observerWindow: Window;
    layoutResizeObserver: { disconnect: () => void; observe: () => void };
    cardResizeObserver: object;
  }

  function layoutStub(virtualItems: VirtualItem[]): {
    stub: LayoutStub;
    frames: FrameRequestCallback[];
  } {
    const frames: FrameRequestCallback[] = [];
    const stub: LayoutStub = {
      masonryContainer: document.createElement('div'),
      cardVerticalPadding: null,
      updateLayoutRef: { current: null },
      batchLayoutPending: false,
      virtualItems,
      pendingImageRelayout: false,
      isWebKitCoasting: () => false,
      win: {
        requestAnimationFrame: vi.fn((cb: FrameRequestCallback) =>
          frames.push(cb)
        ),
      },
      correctionBlocked: () => false,
      remeasureAndReposition: vi.fn(() => false),
      // Observers already bound to this window, so setup constructs no ResizeObserver, which jsdom lacks
      observerWindow: window,
      layoutResizeObserver: { disconnect: vi.fn(), observe: vi.fn() },
      cardResizeObserver: {},
    };
    setupMasonryLayout.call(stub, { minimumColumns: 2 } as ResolvedSettings);
    return { stub, frames };
  }

  afterEach(() => vi.restoreAllMocks());

  it('returns on an unmounted item before reading the container rect', () => {
    const { stub } = layoutStub([makeItem({ el: null, height: 250 })]);
    const readRect = vi.spyOn(stub.masonryContainer, 'getBoundingClientRect');

    stub.updateLayoutRef.current!('image-load');

    expect(readRect).not.toHaveBeenCalled();
    expect(stub.win.requestAnimationFrame).not.toHaveBeenCalled();
    expect(stub.pendingImageRelayout).toBe(false);
  });

  it('coalesces image loads into one frame without reading the container rect', () => {
    const { stub, frames } = layoutStub([
      makeItem({ el: document.createElement('div') }),
    ]);
    const readRect = vi.spyOn(stub.masonryContainer, 'getBoundingClientRect');

    for (let i = 0; i < 3; i++) stub.updateLayoutRef.current!('image-load');

    expect(readRect).not.toHaveBeenCalled();
    expect(frames).toHaveLength(1);
    frames[0](0);
    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(1);
    expect(stub.pendingImageRelayout).toBe(false);
  });

  // A flag that survived a blocked frame would leave every later image load finding it set and scheduling nothing
  it('clears the pending flag on a blocked frame, so the next image load schedules a fresh one', () => {
    const { stub, frames } = layoutStub([
      makeItem({ el: document.createElement('div') }),
    ]);
    let blocked = true;
    stub.correctionBlocked = () => blocked;

    stub.updateLayoutRef.current!('image-load');
    frames[0](0);

    expect(stub.remeasureAndReposition).not.toHaveBeenCalled();
    expect(stub.pendingImageRelayout).toBe(false);

    blocked = false;
    stub.updateLayoutRef.current!('image-load');

    expect(frames).toHaveLength(2);
    frames[1](0);
    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(1);
  });
});
