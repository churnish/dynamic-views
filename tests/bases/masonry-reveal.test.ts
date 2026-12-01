/**
 * Masonry's catch-up of the responsive classes the card size observer could not decide while a card was content-hidden: at the card's reveal in syncVirtualScroll, and under measuring in remeasureAndReposition. The gradient half of the same reveal is pinned in mount-roundtrip.test.ts.
 *
 * Drives the real methods off the prototype with a stub as `this`, every method they call a spy and every other field a neutral value — the pattern mount-roundtrip.test.ts uses. jsdom lays nothing out, so each card's width is pinned through a spy that also records whether it was read.
 */

import { describe, it, expect, vi, afterEach, type Mock } from 'vitest';
import { DynamicViewsMasonryView } from '../../src/bases/masonry-view';
import type { VirtualItem } from '../../src/core/virtual-scroll';
import type { ResolvedSettings } from '../../src/types';
import {
  CONTENT_HIDDEN_CLASS,
  hasStaleResponsiveClasses,
  markStaleResponsiveClasses,
} from '../../src/core/content-visibility';
import {
  COMPACT_BREAKPOINT,
  SCROLL_CORRECTION_INTERVAL_MS,
} from '../../src/core/constants';
import { isCorrectionBlocked } from '../../src/bases/correction-guards';
import { contentHiddenReveal } from '../helpers/card-view-harness';
import {
  hasStaleScrollGradients,
  initializeScrollGradientsForCards,
} from '../../src/core/scroll-gradient';

vi.mock('../../src/core/scroll-gradient', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/core/scroll-gradient')>();
  return {
    ...actual,
    hasStaleScrollGradients: vi.fn(() => false),
    initializeScrollGradientsForCards: vi.fn(),
  };
});

/** A mounted card, content-hidden with `compact-mode` left from a narrower width, whose `offsetWidth` reads `width` through a spy. */
function makeHiddenCard(width: number): { el: HTMLElement; widthRead: Mock } {
  const el = document.createElement('div');
  el.className = `card ${CONTENT_HIDDEN_CLASS} compact-mode`;
  const widthRead = vi.fn(() => width);
  Object.defineProperty(el, 'offsetWidth', {
    configurable: true,
    get: widthRead,
  });
  return { el, widthRead };
}

/** A measured item holding `el`, `y` pixels down a single column — inside the mount zone of the stub's 1000px pane at scrollTop 0. */
function makeItem(el: HTMLElement, y: number): VirtualItem {
  return {
    index: y,
    x: 0,
    y,
    width: 300,
    height: 250,
    measuredHeight: 250,
    measuredAtWidth: 300,
    scalableHeight: 0,
    fixedHeight: 0,
    col: 0,
    cardData: { path: 'note.md' } as unknown as VirtualItem['cardData'],
    entry: {} as VirtualItem['entry'],
    groupKey: undefined,
    hasBeenMounted: true,
    el,
    handle: null,
  };
}

function makeSyncStub(virtualItems: VirtualItem[]) {
  return {
    ...contentHiddenReveal,
    virtualItems,
    lastRenderedSettings: {
      compactBreakpoint: COMPACT_BREAKPOINT,
    } as ResolvedSettings,
    hasUserScrolled: true,
    scrollEl: { scrollTop: 0, clientHeight: 1000 },
    cachedGroupOffsets: new Map<string | undefined, number>([[undefined, 0]]),
    groupContainers: new Map<string | undefined, HTMLElement>(),
    masonryContainer: document.createElement('div'),
    lastLayoutCardWidth: 300,
    lastLayoutColumnCount: 0,
    lastSyncScrollTop: 0,
    scrollingDown: true,
    scrollDirectionAccum: 0,
    isEdgeJump: () => false,
    postResizeScrollActive: false,
    lastPostResizeIdleArm: 0,
    // Past the throttle, with correction unblocked, so the scroll-concurrent correction runs in this sync
    lastScrollCorrectionTime: 0,
    inMountRemeasure: false,
    cardVerticalPadding: null as number | null,
    newlyMountedEls: [] as HTMLElement[],
    correctionBlocked: vi.fn(
      (_postResize?: 'block' | 'require' | 'ignore') => false
    ),
    mountVirtualItem: vi.fn(),
    unmountVirtualItem: vi.fn(),
    writeHiddenCardHeight: vi.fn(),
    processNewlyMountedCards: vi.fn(),
    onMountRemeasure: vi.fn(),
    eagerPreMeasure: vi.fn(),
    armPostResizeIdle: vi.fn(),
    remeasureAndReposition: vi.fn((_skipTransition?: boolean) => false),
    clearPostResizeState: vi.fn(),
    scheduleVirtualScrollSync: vi.fn(),
  };
}

type SyncStub = ReturnType<typeof makeSyncStub>;

const syncVirtualScroll = (
  DynamicViewsMasonryView.prototype as unknown as {
    syncVirtualScroll: (this: SyncStub) => void;
  }
).syncVirtualScroll;

afterEach(() => {
  vi.mocked(hasStaleScrollGradients).mockReset();
  vi.mocked(initializeScrollGradientsForCards).mockReset();
});

// The card size observer leaves a hidden card it could not decide recorded, and a reveal that resizes nothing brings no delivery to catch it up
describe('Masonry syncVirtualScroll reveal — responsive classes a writer skipped while the card was hidden', () => {
  it('re-syncs a revealed card a writer skipped, ahead of the post-mount pass, the gradient pass it then joins and the correction that measures it, and reads no other', () => {
    const skipped = makeHiddenCard(676);
    const unmarked = makeHiddenCard(676);
    markStaleResponsiveClasses(skipped.el);
    const stub = makeSyncStub([
      makeItem(skipped.el, 0),
      makeItem(unmarked.el, 300),
    ]);
    let compactAtPostMountPass: boolean | undefined;
    stub.processNewlyMountedCards.mockImplementation(() => {
      compactAtPostMountPass = skipped.el.classList.contains('compact-mode');
    });
    let compactAtGradientPass: boolean | undefined;
    vi.mocked(initializeScrollGradientsForCards).mockImplementation((cards) => {
      compactAtGradientPass = cards[0]?.classList.contains('compact-mode');
    });
    let compactAtCorrection: boolean | undefined;
    stub.remeasureAndReposition.mockImplementation(() => {
      compactAtCorrection = skipped.el.classList.contains('compact-mode');
      return false;
    });

    syncVirtualScroll.call(stub);

    expect(skipped.el.classList.contains(CONTENT_HIDDEN_CLASS)).toBe(false);
    expect(skipped.el.classList.contains('compact-mode')).toBe(false);
    expect(hasStaleResponsiveClasses(skipped.el)).toBe(false);
    // Its width read forces the layout the post-mount pass's own reads then reuse
    expect(compactAtPostMountPass).toBe(false);
    // No gradient pass skipped it, but its pairs unstacked, so its fields changed width
    expect(initializeScrollGradientsForCards).toHaveBeenCalledTimes(1);
    expect(initializeScrollGradientsForCards).toHaveBeenCalledWith([
      skipped.el,
    ]);
    expect(compactAtGradientPass).toBe(false);
    // The correction later in the same sync reads the height the toggle gave it
    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(1);
    expect(compactAtCorrection).toBe(false);
    expect(unmarked.el.classList.contains(CONTENT_HIDDEN_CLASS)).toBe(false);
    expect(unmarked.el.classList.contains('compact-mode')).toBe(true);
    expect(unmarked.widthRead).not.toHaveBeenCalled();
  });

  it('leaves a re-synced card whose classes held out of the gradient pass', () => {
    const skipped = makeHiddenCard(336);
    markStaleResponsiveClasses(skipped.el);
    const stub = makeSyncStub([makeItem(skipped.el, 0)]);

    syncVirtualScroll.call(stub);

    expect(skipped.widthRead).toHaveBeenCalled();
    expect(skipped.el.classList.contains('compact-mode')).toBe(true);
    expect(hasStaleResponsiveClasses(skipped.el)).toBe(false);
    expect(initializeScrollGradientsForCards).not.toHaveBeenCalled();
  });

  it('hands the gradient pass a card once when a gradient pass skipped it as well', () => {
    const skipped = makeHiddenCard(676);
    markStaleResponsiveClasses(skipped.el);
    vi.mocked(hasStaleScrollGradients).mockImplementation(
      (card) => card === skipped.el
    );
    const stub = makeSyncStub([makeItem(skipped.el, 0)]);

    syncVirtualScroll.call(stub);

    expect(skipped.el.classList.contains('compact-mode')).toBe(false);
    expect(initializeScrollGradientsForCards).toHaveBeenCalledTimes(1);
    expect(initializeScrollGradientsForCards).toHaveBeenCalledWith([
      skipped.el,
    ]);
  });
});

/** A sync stub inside the post-resize window, with the real correction guard read from its own window flag, whose last scroll-concurrent correction ran at `lastScrollCorrectionTime`. */
function makePostResizeSyncStub(
  virtualItems: VirtualItem[],
  lastScrollCorrectionTime: number
) {
  const stub = makeSyncStub(virtualItems);
  stub.postResizeScrollActive = true;
  stub.lastScrollCorrectionTime = lastScrollCorrectionTime;
  stub.correctionBlocked.mockImplementation((postResize) =>
    isCorrectionBlocked(
      {
        connected: true,
        batchLayoutPending: false,
        resizeCorrectionActive: false,
        inMountRemeasure: stub.inMountRemeasure,
        postResizeScrollActive: stub.postResizeScrollActive,
        hasLayout: true,
      },
      postResize
    )
  );
  return stub;
}

// A reveal's class change never skips the throttle: a skip made each such reveal a correction of its own, measured as 8–13 one-column jumps within 600ms of a scroll-up. The change waits for the next throttled correction instead.
describe('Masonry syncVirtualScroll reveal — the scroll-concurrent correction throttle', () => {
  it('leaves the throttle closed when the re-sync changes a class', () => {
    const skipped = makeHiddenCard(676);
    markStaleResponsiveClasses(skipped.el);
    // Half an interval ago, so the throttle is closed for the rest of the test
    const stub = makePostResizeSyncStub(
      [makeItem(skipped.el, 0)],
      Date.now() - SCROLL_CORRECTION_INTERVAL_MS / 2
    );
    const throttledAt = stub.lastScrollCorrectionTime;

    syncVirtualScroll.call(stub);

    expect(skipped.el.classList.contains('compact-mode')).toBe(false);
    expect(stub.remeasureAndReposition).not.toHaveBeenCalled();
    expect(stub.lastScrollCorrectionTime).toBe(throttledAt);
  });

  // The throttle is the recursion guard (#358 constraint 20)
  it('keeps the one recursive sync after a correction that repositioned, the throttle holding it from correcting again', () => {
    const skipped = makeHiddenCard(676);
    markStaleResponsiveClasses(skipped.el);
    // Open, so this sync's own correction runs
    const stub = makePostResizeSyncStub([makeItem(skipped.el, 0)], 0);
    stub.remeasureAndReposition.mockReturnValueOnce(true);
    const recursiveSync = vi.fn(() => syncVirtualScroll.call(stub));
    const stubWithRecursion = Object.assign(stub, {
      syncVirtualScroll: recursiveSync,
    });

    syncVirtualScroll.call(stubWithRecursion);

    expect(recursiveSync).toHaveBeenCalledTimes(1);
    expect(stub.remeasureAndReposition).toHaveBeenCalledTimes(1);
  });
});

/** A stub carrying what remeasureAndReposition reads up to its drift check, whose setMeasuring spy keeps `measuring` current. */
function makeRemeasureStub(
  virtualItems: VirtualItem[],
  measuring: { on: boolean }
) {
  return {
    virtualItems,
    lastLayoutWidth: 1000,
    lastLayoutCardWidth: 300,
    lastLayoutGap: 8,
    lastRenderedSettings: {
      compactBreakpoint: COMPACT_BREAKPOINT,
      minimumColumns: 1,
    } as ResolvedSettings,
    containerEl: document.createElement('div'),
    isPaneHidden: () => false,
    groupOffsetsDirty: false,
    updateCachedGroupOffsets: vi.fn(),
    hasExplicitScrollHeights: false,
    setMeasuring: vi.fn((on: boolean) => {
      measuring.on = on;
    }),
  };
}

type RemeasureStub = ReturnType<typeof makeRemeasureStub>;

const remeasureAndReposition = (
  DynamicViewsMasonryView.prototype as unknown as {
    remeasureAndReposition: (
      this: RemeasureStub,
      skipTransition?: boolean
    ) => boolean;
  }
).remeasureAndReposition;

// Every correction runs through remeasureAndReposition, so a card the card size observer could not decide while hidden is synced there, before any height it measures, positions or baselines
describe('Masonry remeasureAndReposition — cards the card size observer recorded while hidden', () => {
  it('syncs a recorded card once measuring is on, ahead of the first height read, and reads no unrecorded card', () => {
    const recorded = makeHiddenCard(676);
    const unrecorded = makeHiddenCard(676);
    markStaleResponsiveClasses(recorded.el);
    const measuring = { on: false };
    const stub = makeRemeasureStub(
      [makeItem(recorded.el, 0), makeItem(unrecorded.el, 300)],
      measuring
    );
    let measuringAtWidthRead: boolean | undefined;
    recorded.widthRead.mockImplementation(() => {
      measuringAtWidthRead = measuring.on;
      return 676;
    });
    let compactAtFirstHeightRead: boolean | undefined;
    for (const { el } of [recorded, unrecorded]) {
      // Each card at its stored height, so the pass finds no drift and ends at its check
      Object.defineProperty(el, 'offsetHeight', {
        configurable: true,
        get: () => {
          if (compactAtFirstHeightRead === undefined) {
            compactAtFirstHeightRead =
              recorded.el.classList.contains('compact-mode');
          }
          return 250;
        },
      });
    }

    const didWork = remeasureAndReposition.call(stub, true);

    expect(measuringAtWidthRead).toBe(true);
    expect(compactAtFirstHeightRead).toBe(false);
    expect(recorded.el.classList.contains('compact-mode')).toBe(false);
    expect(hasStaleResponsiveClasses(recorded.el)).toBe(false);
    // A pass with no record reads no width: the observer already wrote this card
    expect(unrecorded.widthRead).not.toHaveBeenCalled();
    expect(unrecorded.el.classList.contains('compact-mode')).toBe(true);
    expect(didWork).toBe(false);
    expect(measuring.on).toBe(false);
  });
});
