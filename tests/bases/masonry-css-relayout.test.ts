/**
 * Masonry's relayout after a css-change (relayoutAfterCssChange): a snippet, theme or font change resizes cards with no render to follow, and the card size observer drops its delivery inside the post-resize window, so the css-change listener re-measures and re-positions the cards itself. Pins when it runs at once, when it waits (hidden pane, blocked correction) and what serves it then, that unmounted items lose their stale measurements only when the mounted cards moved, and the follow-up pass once a loading font lands.
 *
 * Drives the real relayout, idle timer and container observer off the prototype, on a stub carrying only the fields they read — the pattern masonry-unpark.test.ts uses — with the remeasure itself a spy, since its layout math is covered elsewhere.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Mock } from 'vitest';
import { CardViewShared } from '../../src/bases/card-view-shared';
import { DynamicViewsMasonryView } from '../../src/bases/masonry-view';
import type { VirtualItem } from '../../src/core/virtual-scroll';
import type { LayoutSource, ResolvedSettings } from '../../src/types';
import { SCROLL_IDLE_SYNC_MS } from '../../src/core/constants';
import { deferred, flushMicrotasks } from '../helpers/async';
import { RecordingResizeObserver } from '../helpers/resize-observer';

const proto = DynamicViewsMasonryView.prototype as unknown as {
  setupMasonryLayout: (this: RelayoutStub, settings: ResolvedSettings) => void;
  relayoutAfterCssChange: (this: RelayoutStub) => void;
  forgetUnmountedMeasurements: (this: RelayoutStub) => void;
  armScrollIdleRemeasure: (this: RelayoutStub) => void;
  clearScrollIdleRemeasureTimer: (this: RelayoutStub) => void;
};

const SETTINGS = {
  minimumColumns: 1,
  cardSize: 300,
  compactBreakpoint: 0,
} as ResolvedSettings;

interface RelayoutStub {
  updateLayoutRef: { current: ((source?: LayoutSource) => void) | null };
  containerEl: HTMLElement;
  scrollEl: { clientHeight: number; clientWidth: number; scrollTop: number };
  virtualItems: VirtualItem[];
  remeasureAndReposition: Mock<(skipTransition?: boolean) => boolean>;
  syncVirtualScroll: Mock<() => void>;
  scheduleUnderfillCheck: Mock<() => void>;
  relayoutAfterCssChange: () => void;
  forgetUnmountedMeasurements: () => void;
  armScrollIdleRemeasure: () => void;
  clearScrollIdleRemeasureTimer: () => void;
  pendingCssRelayout: boolean;
  pendingUnparkRemeasure: boolean;
  scrollIdleRemeasureTimeout: number | null;
  batchLayoutPending: boolean;
  resizeCorrectionTimeout: number | null;
  postResizeScrollActive: boolean;
  lastLayoutCardWidth: number;
}

/** A measured item, mounted when `mounted`. */
function measuredItem(mounted: boolean): VirtualItem {
  return {
    el: mounted ? document.createElement('div') : null,
    height: 250,
    measuredHeight: 250,
    measuredAtWidth: 300,
    scalableHeight: 150,
    fixedHeight: 100,
    groupKey: undefined,
  } as unknown as VirtualItem;
}

/** A laid-out view in the document whose pane is visible, with one mounted and one unmounted item. Its remeasure is a spy reporting `drift`. */
function makeStub(drift = true): RelayoutStub {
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
    pendingCssRelayout: false,
    virtualItems: [measuredItem(true), measuredItem(false)],
    remeasureAndReposition: vi.fn(() => drift),
    syncVirtualScroll: vi.fn(),
    scheduleUnderfillCheck: vi.fn(),
  }) as RelayoutStub;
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

/** Stands in for the document's FontFaceSet, which jsdom lacks. */
function stubFonts(status: 'loaded' | 'loading', ready: Promise<unknown>) {
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { status, ready },
  });
}

describe('Masonry relayoutAfterCssChange', () => {
  let resizeObserverBefore: unknown;

  beforeEach(() => {
    vi.useFakeTimers();
    RecordingResizeObserver.instances = [];
    resizeObserverBefore = (window as unknown as { ResizeObserver: unknown })
      .ResizeObserver;
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver =
      RecordingResizeObserver;
    stubFonts('loaded', Promise.resolve());
  });

  afterEach(() => {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver =
      resizeObserverBefore;
    vi.useRealTimers();
    delete (document as unknown as { fonts?: unknown }).fonts;
    document.body.replaceChildren();
  });

  // The window the card size observer drops its delivery in, which left the padding snippet's overlap in place
  it('re-measures at once inside the post-resize window, and forgets the unmounted measurements when the mounted cards moved', () => {
    const stub = makeStub();
    stub.postResizeScrollActive = true;
    const [mounted, unmounted] = stub.virtualItems;

    stub.relayoutAfterCssChange();

    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(1);
    expect(unmounted).toMatchObject({
      height: 250,
      measuredHeight: 0,
      measuredAtWidth: 0,
      scalableHeight: 0,
      fixedHeight: 0,
    });
    expect(mounted.measuredAtWidth).toBe(300);
    expect(stub.syncVirtualScroll).toHaveBeenCalledTimes(1);
    expect(stub.scheduleUnderfillCheck).toHaveBeenCalledTimes(1);
    expect(stub.pendingCssRelayout).toBe(false);
  });

  // css-change also fires through a slider drag in another plugin's settings, and never-measured items each force a remeasure as they mount
  it('keeps the unmounted measurements when no mounted card moved', () => {
    const stub = makeStub(false);
    const unmounted = stub.virtualItems[1];

    stub.relayoutAfterCssChange();

    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(1);
    expect(unmounted.measuredAtWidth).toBe(300);
    expect(stub.syncVirtualScroll).not.toHaveBeenCalled();
    expect(stub.scheduleUnderfillCheck).not.toHaveBeenCalled();
  });

  it('retries at scroll idle while a batch blocks it, then forgets the unmounted measurements', () => {
    const stub = makeStub();
    stub.batchLayoutPending = true;

    stub.relayoutAfterCssChange();
    expect(stub.remeasureAndReposition).not.toHaveBeenCalled();
    expect(stub.pendingCssRelayout).toBe(true);
    expect(stub.scrollIdleRemeasureTimeout).not.toBeNull();

    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS);
    expect(stub.remeasureAndReposition).not.toHaveBeenCalled();
    expect(stub.scrollIdleRemeasureTimeout).not.toBeNull();

    stub.batchLayoutPending = false;
    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS);
    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(1);
    expect(stub.virtualItems[1].measuredAtWidth).toBe(0);
    expect(stub.pendingCssRelayout).toBe(false);
    expect(stub.scrollIdleRemeasureTimeout).toBeNull();
  });

  // The card size observer's pass a frame after the return would take the drift first
  it('holds the relayout through a hidden pane and runs it in the container observer at the return', () => {
    const stub = makeStub();
    stub.scrollEl.clientHeight = 0;
    stub.scrollEl.clientWidth = 0;

    stub.relayoutAfterCssChange();
    expect(stub.remeasureAndReposition).not.toHaveBeenCalled();
    expect(stub.pendingCssRelayout).toBe(true);
    expect(stub.scrollIdleRemeasureTimeout).toBeNull();

    stub.scrollEl.clientHeight = 800;
    stub.scrollEl.clientWidth = 600;
    deliverContainerWidth(600);

    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(1);
    expect(stub.virtualItems[1].measuredAtWidth).toBe(0);
    expect(stub.pendingCssRelayout).toBe(false);
  });

  it('runs nothing at a return with no relayout held', () => {
    const stub = makeStub();

    deliverContainerWidth(600);

    expect(stub.remeasureAndReposition).not.toHaveBeenCalled();
  });

  it('drops the request once the container is disconnected', () => {
    const stub = makeStub();
    stub.batchLayoutPending = true;

    stub.relayoutAfterCssChange();
    stub.containerEl.remove();
    stub.batchLayoutPending = false;
    vi.advanceTimersByTime(SCROLL_IDLE_SYNC_MS);

    expect(stub.remeasureAndReposition).not.toHaveBeenCalled();
    expect(stub.pendingCssRelayout).toBe(false);
  });

  // The first layout measures every card, and a retry against no layout would re-arm forever
  it('does nothing before the first layout', () => {
    const stub = makeStub();
    stub.lastLayoutCardWidth = 0;

    stub.relayoutAfterCssChange();

    expect(stub.remeasureAndReposition).not.toHaveBeenCalled();
    expect(stub.pendingCssRelayout).toBe(false);
    expect(stub.scrollIdleRemeasureTimeout).toBeNull();
  });

  // A full render measures every card afresh
  it('drops a held relayout with the idle timer', () => {
    const stub = makeStub();
    stub.batchLayoutPending = true;

    stub.relayoutAfterCssChange();
    stub.clearScrollIdleRemeasureTimer();

    expect(stub.pendingCssRelayout).toBe(false);
  });

  // A snippet's @font-face file loads after the layout that needs it, and its reflow resizes the cards again
  it('runs once more when a loading font lands', async () => {
    const ready = deferred<void>();
    stubFonts('loading', ready.promise);
    const stub = makeStub(false);

    stub.relayoutAfterCssChange();
    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(1);

    stubFonts('loaded', ready.promise);
    ready.resolve();
    await flushMicrotasks();

    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(2);
  });
});

describe('css-change listener', () => {
  /** Real prototype, with the passes the handler runs stubbed so their order can be read. */
  function fireCssChange(connected: boolean): Record<string, Mock> {
    let listener: (() => void) | null = null;
    const fire = () => listener?.();
    const passes = {
      invalidateCardMetrics: vi.fn(),
      relayoutAfterCssChange: vi.fn(),
      reclipPostersForTextMetrics: vi.fn(),
    };
    const view = Object.assign(Object.create(CardViewShared.prototype), {
      containerEl: { isConnected: connected },
      app: {
        workspace: {
          on: vi.fn((name: string, callback: () => void) => {
            if (name === 'css-change') listener = callback;
            return {};
          }),
        },
      },
      ...passes,
    }) as { bindFontChangeRemeasure: () => void };
    view.bindFontChangeRemeasure();
    fire();
    return passes;
  }

  it('relays out after the card metrics are re-read and before the poster re-clip', () => {
    const passes = fireCssChange(true);

    const order = [
      passes.invalidateCardMetrics,
      passes.relayoutAfterCssChange,
      passes.reclipPostersForTextMetrics,
    ].map((pass) => pass.mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('leaves a detached view unlaid', () => {
    const passes = fireCssChange(false);

    expect(passes.relayoutAfterCssChange).not.toHaveBeenCalled();
  });
});
