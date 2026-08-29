/**
 * Round-trip tests for mountVirtualItem / unmountVirtualItem in masonry-view.ts.
 *
 * Both methods are private but touch only a handful of instance fields, so they
 * are invoked off the prototype with a minimal stub as `this` — the same pattern
 * proportional-layout.test.ts uses. The point is to pin the state that has to
 * survive an unmount and be restored on the next mount; virtual scroll unmounts
 * and remounts the same item continuously, so a field dropped here shows up as a
 * card that silently loses its layout on scroll-back.
 */

import { describe, it, expect, vi } from 'vitest';
import { DynamicViewsMasonryView } from '../../src/bases/masonry-view';
import type { VirtualItem } from '../../src/core/virtual-scroll';
import type { CardHandle } from '../../src/bases/shared-renderer';
import type { ResolvedSettings } from '../../src/types';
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
    textPreviews: Record<string, string>;
    images: Record<string, string>;
    hasImageAvailable: Record<string, boolean>;
  };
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
    contentCache: { textPreviews: {}, images: {}, hasImageAvailable: {} },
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
    entry: null as unknown as VirtualItem['entry'],
    groupKey: undefined,
    compactStacked: false,
    hasBeenMounted: false,
    el: null,
    handle: null,
    ...overrides,
  };
}

const SETTINGS = {} as ResolvedSettings;

function mount(stub: MountStub, item: VirtualItem, container: HTMLElement) {
  mountVirtualItem.call(stub, item, container, SETTINGS);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('mount/unmount round trip', () => {
  it('carries compactStacked across unmount and reapplies it on remount', () => {
    const stub = makeStub();
    const container = document.createElement('div');
    const item = makeItem();

    mount(stub, item, container);
    // Stand in for the batched responsive pass that stacks a narrow card
    item.el!.classList.add('compact-stacked');

    unmountVirtualItem.call(stub, item);
    expect(item.compactStacked).toBe(true);

    mount(stub, item, container);
    expect(item.el!.classList.contains('compact-stacked')).toBe(true);
  });

  it('does not resurrect compactStacked when the card was not stacked', () => {
    const stub = makeStub();
    const container = document.createElement('div');
    const item = makeItem({ compactStacked: true });

    mount(stub, item, container);
    expect(item.el!.classList.contains('compact-stacked')).toBe(true);

    item.el!.classList.remove('compact-stacked');
    unmountVirtualItem.call(stub, item);
    expect(item.compactStacked).toBe(false);

    mount(stub, item, container);
    expect(item.el!.classList.contains('compact-stacked')).toBe(false);
  });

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
    stub.contentCache.textPreviews['note.md'] = 'from cache';
    const container = document.createElement('div');
    const item = makeItem();

    mount(stub, item, container);
    expect(item.cardData.textPreview).toBe('from cache');

    unmountVirtualItem.call(stub, item);
    item.cardData.textPreview = '';
    stub.contentCache.textPreviews['note.md'] = 'newer cache';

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
