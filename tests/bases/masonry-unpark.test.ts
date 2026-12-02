/**
 * Masonry's relayout for a card whose parked picture returned to it ('picture-unpark'): a scroll-idle remeasure in 'ignore' mode that survives the unmounted-items guard, the batch return and the post-resize window, retries only while blocked, and is re-armed when the pane returns.
 *
 * Drives the real layout closure and container observer, built by setupMasonryLayout on a stub carrying only the fields they read, and the real idle timer and remeasure off the prototype — the pattern mount-roundtrip.test.ts uses. The idle timer runs on fake timers.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DynamicViewsMasonryView } from '../../src/bases/masonry-view';
import type { VirtualItem } from '../../src/core/virtual-scroll';
import type { LayoutSource, ResolvedSettings } from '../../src/types';
import { SCROLL_IDLE_SYNC_MS } from '../../src/core/constants';
import { RecordingResizeObserver } from '../helpers/resize-observer';

const proto = DynamicViewsMasonryView.prototype as unknown as {
  setupMasonryLayout: (this: UnparkStub, settings: ResolvedSettings) => void;
  remeasureAndReposition: (
    this: UnparkStub,
    skipTransition?: boolean
  ) => boolean;
  armScrollIdleRemeasure: (this: UnparkStub) => void;
  clearScrollIdleRemeasureTimer: (this: UnparkStub) => void;
};

const SETTINGS = {
  minimumColumns: 1,
  cardSize: 300,
  compactBreakpoint: 0,
} as ResolvedSettings;

/** An item a scroll culled: unmounted, with a measured height. */
const UNMOUNTED_ITEM = {
  el: null,
  height: 250,
  groupKey: undefined,
} as unknown as VirtualItem;

interface UnparkStub {
  updateLayoutRef: { current: ((source?: LayoutSource) => void) | null };
  containerEl: HTMLElement;
  scrollEl: { clientHeight: number; clientWidth: number; scrollTop: number };
  cardRenderer: { refreshImageChangesWhileHidden: () => void };
  replayHiddenRender: (keepsLayout: boolean) => void;
  remeasureAndReposition: (skipTransition?: boolean) => boolean;
  armScrollIdleRemeasure: () => void;
  clearScrollIdleRemeasureTimer: () => void;
  pendingUnparkRemeasure: boolean;
  pendingHiddenRender: boolean;
  hasExplicitScrollHeights: boolean;
  scrollIdleRemeasureTimeout: number | null;
  batchLayoutPending: boolean;
  postResizeScrollActive: boolean;
}

/** A laid-out view in the document whose pane is visible, with one item culled and no scroll pin outstanding. Its remeasure is the real one, under a spy. */
function makeStub(): UnparkStub {
  const containerEl = document.body.createDiv('dynamic-views');
  const masonryContainer = containerEl.createDiv();
  const stub = Object.assign(Object.create(DynamicViewsMasonryView.prototype), {
    containerEl,
    cardContainerRef: { current: masonryContainer },
    scrollEl: { clientHeight: 800, clientWidth: 600, scrollTop: 0 },
    updateLayoutRef: { current: null },
    cardVerticalPadding: null,
    layoutResizeObserver: null,
    cardResizeObserver: null,
    observerWindow: null,
    register: vi.fn(),
    scheduleResizeSettle: vi.fn(),
    // The idle pass ends in the top-left record and tab stop placement, which these plain-object panes cannot measure
    onLayoutSettled: vi.fn(),
    flushRevealCssChanges: vi.fn(() => false),
    replayHiddenRender: vi.fn(),
    cardRenderer: { refreshImageChangesWhileHidden: vi.fn() },
    pendingHiddenRender: false,
    lastLayoutWidth: 600,
    lastLayoutCardWidth: 300,
    lastLayoutGap: 8,
    lastRenderedSettings: SETTINGS,
    batchLayoutPending: false,
    resizeCorrectionTimeout: null,
    inMountRemeasure: false,
    postResizeScrollActive: false,
    hasExplicitScrollHeights: false,
    scrollIdleRemeasureTimeout: null,
    pendingUnparkRemeasure: false,
    groupOffsetsDirty: false,
    virtualItems: [UNMOUNTED_ITEM],
    virtualItemsByGroup: new Map(),
  }) as UnparkStub;
  stub.remeasureAndReposition = vi.fn((skipTransition?: boolean) =>
    proto.remeasureAndReposition.call(stub, skipTransition)
  );
  proto.setupMasonryLayout.call(stub, SETTINGS);
  return stub;
}

/** The container observer setupMasonryLayout built, delivering `width`. */
function deliverContainerWidth(width: number): void {
  const [layoutObserver] = RecordingResizeObserver.instances;
  layoutObserver.callback(
    [{ contentRect: { width } } as ResizeObserverEntry],
    layoutObserver
  );
}

const unpark = (stub: UnparkStub) =>
  stub.updateLayoutRef.current?.('picture-unpark');

describe("Masonry 'picture-unpark'", () => {
  let resizeObserverBefore: unknown;

  beforeEach(() => {
    vi.useFakeTimers();
    RecordingResizeObserver.instances = [];
    resizeObserverBefore = (window as unknown as { ResizeObserver: unknown })
      .ResizeObserver;
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver =
      RecordingResizeObserver;
  });

  afterEach(() => {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver =
      resizeObserverBefore;
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  // An image-load delivery returns at the unmounted-items guard, and the idle pass alone is a no-op without a pin outstanding
  it('arms the idle remeasure with items culled and no pin, retries while blocked, and remeasures once unblocked in ignore mode', () => {
    const stub = makeStub();
    // Blocks an at-rest correction, but not an unpark's
    stub.postResizeScrollActive = true;
    stub.batchLayoutPending = true;

    unpark(stub);
    expect(stub.pendingUnparkRemeasure).toBe(true);
    expect(stub.scrollIdleRemeasureTimeout).not.toBeNull();

    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS);
    expect(stub.remeasureAndReposition).not.toHaveBeenCalled();
    expect(stub.scrollIdleRemeasureTimeout).not.toBeNull();

    stub.batchLayoutPending = false;
    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS);
    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(1);
    expect(stub.pendingUnparkRemeasure).toBe(false);
    expect(stub.scrollIdleRemeasureTimeout).toBeNull();
  });

  // At-rest corrections stay off, per the #358 comments
  it('keeps a scroll-armed pass from retrying while blocked', () => {
    const stub = makeStub();
    stub.hasExplicitScrollHeights = true;
    stub.batchLayoutPending = true;

    stub.armScrollIdleRemeasure();
    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS);

    expect(stub.remeasureAndReposition).not.toHaveBeenCalled();
    expect(stub.scrollIdleRemeasureTimeout).toBeNull();
  });

  it('drops the request once the container is disconnected', () => {
    const stub = makeStub();

    unpark(stub);
    stub.containerEl.remove();
    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS);

    expect(stub.remeasureAndReposition).not.toHaveBeenCalled();
    expect(stub.pendingUnparkRemeasure).toBe(false);
    expect(stub.scrollIdleRemeasureTimeout).toBeNull();
  });

  // The arm restarts the timer, so a stream of unparks would otherwise postpone the pass
  it('does not restart a pending idle timer', () => {
    const stub = makeStub();

    unpark(stub);
    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS - 50);
    unpark(stub);
    vi.advanceTimersByTime(50);

    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(1);
  });

  it('keeps the request through a pass that lands on a hidden pane, and arms it when the pane returns at the same width', () => {
    const stub = makeStub();
    stub.scrollEl.clientHeight = 0;
    stub.scrollEl.clientWidth = 0;

    unpark(stub);
    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS);
    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(1);
    expect(stub.pendingUnparkRemeasure).toBe(true);
    expect(stub.scrollIdleRemeasureTimeout).toBeNull();

    stub.scrollEl.clientHeight = 800;
    stub.scrollEl.clientWidth = 600;
    deliverContainerWidth(600);
    expect(stub.cardRenderer.refreshImageChangesWhileHidden).toHaveBeenCalled();
    expect(stub.scrollIdleRemeasureTimeout).not.toBeNull();

    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS);
    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(2);
    expect(stub.pendingUnparkRemeasure).toBe(false);
  });

  it('arms a request the tab-return refresh sends', () => {
    const stub = makeStub();
    stub.cardRenderer.refreshImageChangesWhileHidden = vi.fn(() =>
      unpark(stub)
    );

    deliverContainerWidth(600);

    expect(stub.pendingUnparkRemeasure).toBe(true);
    expect(stub.scrollIdleRemeasureTimeout).not.toBeNull();
  });

  it('arms a held request on the hidden-render replay path too', () => {
    const stub = makeStub();
    stub.pendingUnparkRemeasure = true;
    stub.pendingHiddenRender = true;

    deliverContainerWidth(600);

    expect(stub.scrollIdleRemeasureTimeout).not.toBeNull();
    expect(stub.replayHiddenRender).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('arms nothing at a return with nothing held', () => {
    const stub = makeStub();

    deliverContainerWidth(600);

    expect(stub.scrollIdleRemeasureTimeout).toBeNull();
  });

  it('does not restart a pending idle timer at a pane return', () => {
    const stub = makeStub();

    unpark(stub);
    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS - 50);
    deliverContainerWidth(600);
    vi.advanceTimersByTime(50);

    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(1);
  });

  // A full render discards the cards the request was for
  it('drops the request with the timer', () => {
    const stub = makeStub();

    unpark(stub);
    stub.clearScrollIdleRemeasureTimer();

    expect(stub.pendingUnparkRemeasure).toBe(false);
    expect(stub.scrollIdleRemeasureTimeout).toBeNull();
    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS);
    expect(stub.remeasureAndReposition).not.toHaveBeenCalled();
  });
});
