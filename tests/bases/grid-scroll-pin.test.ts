/**
 * Grid's scroll pin: the correction withScrollPin writes after a pass that moved the cards on screen, the guards that hold it back, and the reveal pass syncVirtualScroll runs inside it.
 *
 * Drives the real methods off the prototype with a stub as `this`, the pattern mount-roundtrip.test.ts uses. jsdom lays nothing out, so each mounted card's rect is read from a mutable box in content coordinates, offset by the stub pane's scrollTop the way a browser would. NATIVE_SCROLL_ANCHORING is false here, since tests/setup.ts stubs CSS.supports, so these cases run the WebKit branch.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { DynamicViewsGridView } from '../../src/bases/grid-view';
import type { VirtualItem } from '../../src/core/virtual-scroll';
import type { ResolvedSettings } from '../../src/types';
import {
  CONTENT_HIDDEN_CLASS,
  hasStaleResponsiveClasses,
  markStaleResponsiveClasses,
} from '../../src/core/content-visibility';
import { COMPACT_BREAKPOINT } from '../../src/core/constants';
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

const COLUMNS = 3;
const ROWS = 30;
const ROW_HEIGHT = 100;
const CARD_WIDTH = 300;
const PANE_HEIGHT = 300;
const PANE_WIDTH = 900;

/** Where a mounted card sits in the scroll content, which a test moves or resizes as a layout pass would. */
interface CardBox {
  top: number;
  height: number;
}

/** A pane at the top of the window that counts its scrollTop writes. */
interface ScrollElStub {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
  paneWidth: number;
  writes: number;
  getBoundingClientRect: () => DOMRect;
}

interface PinStub {
  virtualItems: VirtualItem[];
  virtualItemsByGroup: Map<string | undefined, VirtualItem[]>;
  cachedGroupOffsets: Map<string | undefined, number>;
  lastRenderedSettings: ResolvedSettings;
  hasUserScrolled: boolean;
  isLayoutBusy: boolean;
  isMountRemeasuring: boolean;
  isUpdatingColumns: boolean;
  scrollPinDepth: number;
  frameMountCount: number;
  lastColumnCount: number;
  scrollEl: ScrollElStub;
  lastSyncScrollTop: number;
  lastSyncTime: number;
  scrollingDown: boolean;
  scrollDirectionAccum: number;
  jumpPending: boolean;
  committedRow: unknown;
  hasCommittedAnyRow: boolean;
  compensatedScrollTop: number | null;
  cardVerticalPadding: number | null;
  measureLane: HTMLElement | null;
  touchActive: boolean;
  lastTouchEndTime: number;
  isKeyScrollRunning: () => boolean;
  isEdgeJump: (scrollTop: number) => boolean;
  mountVirtualItem: (item: VirtualItem) => void;
  unmountVirtualItem: (item: VirtualItem) => void;
  onMountRemeasure: () => void;
  scheduleVirtualScrollSync: () => void;
  pinCandidates: () => HTMLElement[];
  withScrollPin: <T>(work: () => T) => T;
  syncVirtualScroll: () => void;
}

function rect(top: number, height: number, left: number, width: number) {
  return {
    top,
    bottom: top + height,
    left,
    right: left + width,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

function makeScrollEl(scrollTop: number): ScrollElStub {
  let value = scrollTop;
  return {
    get scrollTop() {
      return value;
    },
    set scrollTop(next: number) {
      this.writes++;
      value = next;
    },
    clientHeight: PANE_HEIGHT,
    scrollHeight: ROWS * ROW_HEIGHT,
    paneWidth: PANE_WIDTH,
    writes: 0,
    getBoundingClientRect() {
      return rect(0, PANE_HEIGHT, 0, this.paneWidth);
    },
  };
}

/**
 * A 3-column grid of 100px rows whose rows `firstMountedRow` to `lastMountedRow` are mounted, with the pane at `scrollTop` and a committed row standing.
 */
function makeView(options: {
  scrollTop: number;
  firstMountedRow: number;
  lastMountedRow: number;
}): { stub: PinStub; boxes: Map<HTMLElement, CardBox> } {
  const scrollEl = makeScrollEl(options.scrollTop);
  const boxes = new Map<HTMLElement, CardBox>();
  const items: VirtualItem[] = Array.from(
    { length: COLUMNS * ROWS },
    (_, index) => {
      const row = Math.floor(index / COLUMNS);
      const column = index % COLUMNS;
      let el: HTMLElement | null = null;
      if (row >= options.firstMountedRow && row <= options.lastMountedRow) {
        const card = document.createElement('div');
        card.className = 'card';
        document.body.appendChild(card);
        const box = { top: row * ROW_HEIGHT, height: ROW_HEIGHT };
        boxes.set(card, box);
        card.getBoundingClientRect = () =>
          rect(
            box.top - scrollEl.scrollTop,
            box.height,
            column * CARD_WIDTH,
            CARD_WIDTH
          );
        el = card;
      }
      return {
        index,
        x: column * CARD_WIDTH,
        y: row * ROW_HEIGHT,
        width: CARD_WIDTH,
        height: ROW_HEIGHT,
        measuredHeight: ROW_HEIGHT,
        measuredAtWidth: CARD_WIDTH,
        scalableHeight: 0,
        fixedHeight: ROW_HEIGHT,
        col: column,
        cardData: {} as VirtualItem['cardData'],
        entry: {} as VirtualItem['entry'],
        groupKey: undefined,
        hasBeenMounted: el !== null,
        el,
        handle: null,
      };
    }
  );
  const stub = Object.assign(
    Object.create(DynamicViewsGridView.prototype) as PinStub,
    {
      virtualItems: items,
      virtualItemsByGroup: new Map([[undefined, items]]),
      cachedGroupOffsets: new Map([[undefined, 0]]),
      lastRenderedSettings: {} as ResolvedSettings,
      hasUserScrolled: true,
      isLayoutBusy: false,
      isMountRemeasuring: false,
      isUpdatingColumns: false,
      scrollPinDepth: 0,
      frameMountCount: 0,
      lastColumnCount: COLUMNS,
      scrollEl,
      lastSyncScrollTop: options.scrollTop,
      // One frame ago with no movement since, so the sync reads no velocity
      lastSyncTime: performance.now() - 16,
      scrollingDown: true,
      scrollDirectionAccum: 0,
      jumpPending: false,
      committedRow: { groupKey: undefined, rowStart: 0, reverse: false },
      hasCommittedAnyRow: true,
      compensatedScrollTop: null,
      cardVerticalPadding: 0,
      measureLane: null,
      touchActive: false,
      lastTouchEndTime: 0,
      isKeyScrollRunning: vi.fn(() => false),
      isEdgeJump: vi.fn(() => false),
      mountVirtualItem: vi.fn(),
      unmountVirtualItem: vi.fn(),
      onMountRemeasure: vi.fn(),
      scheduleVirtualScrollSync: vi.fn(),
    }
  );
  return { stub, boxes };
}

/** Grow the content above the pane by `px`: every mounted card moves down by as much, heights unchanged. */
function growAbove(boxes: Map<HTMLElement, CardBox>, px: number): void {
  for (const box of boxes.values()) box.top += px;
}

afterEach(() => {
  document.body.replaceChildren();
  vi.mocked(hasStaleScrollGradients).mockReset();
  vi.mocked(initializeScrollGradientsForCards).mockReset();
});

describe('Grid withScrollPin', () => {
  it('writes the drift of the pinned card back into scrollTop and records the write', () => {
    const { stub, boxes } = makeView({
      scrollTop: 1000,
      firstMountedRow: 9,
      lastMountedRow: 13,
    });

    const result = stub.withScrollPin(() => {
      growAbove(boxes, 7);
      return 'done';
    });

    expect(result).toBe('done');
    expect(stub.scrollEl.scrollTop).toBe(1007);
    expect(stub.scrollEl.writes).toBe(1);
    expect(stub.compensatedScrollTop).toBe(1007);
    expect(stub.lastSyncScrollTop).toBe(1007);
    expect(stub.committedRow).toBeNull();
  });

  it('writes nothing while a key scroll is running', () => {
    const { stub, boxes } = makeView({
      scrollTop: 1000,
      firstMountedRow: 9,
      lastMountedRow: 13,
    });
    stub.isKeyScrollRunning = vi.fn(() => true);

    stub.withScrollPin(() => growAbove(boxes, 7));

    expect(stub.scrollEl.writes).toBe(0);
    expect(stub.compensatedScrollTop).toBeNull();
    expect(stub.committedRow).not.toBeNull();
  });

  // Both guards read no layout, so a pass they hold back skips the capture's candidate walk and rect reads altogether
  describe('capture skipped while a write guard holds', () => {
    function heldBackView(hold: (stub: PinStub) => void) {
      const view = makeView({
        scrollTop: 1000,
        firstMountedRow: 9,
        lastMountedRow: 13,
      });
      hold(view.stub);
      return {
        ...view,
        pinCandidates: vi.spyOn(view.stub, 'pinCandidates'),
        paneRectReads: vi.spyOn(view.stub.scrollEl, 'getBoundingClientRect'),
      };
    }

    const holdKeyScroll = (stub: PinStub) => {
      stub.isKeyScrollRunning = vi.fn(() => true);
    };

    it('takes no capture while a key scroll is running', () => {
      const { stub, boxes, pinCandidates, paneRectReads } =
        heldBackView(holdKeyScroll);

      const result = stub.withScrollPin(() => {
        growAbove(boxes, 7);
        return 'done';
      });

      expect(result).toBe('done');
      expect(pinCandidates).not.toHaveBeenCalled();
      expect(paneRectReads).not.toHaveBeenCalled();
      expect(stub.scrollEl.writes).toBe(0);
    });

    it('takes no capture during WebKit momentum', () => {
      const { stub, boxes, pinCandidates, paneRectReads } = heldBackView(
        (held) => {
          held.measureLane = document.createElement('div');
          held.touchActive = false;
          held.lastTouchEndTime = performance.now();
        }
      );

      stub.withScrollPin(() => growAbove(boxes, 7));

      expect(pinCandidates).not.toHaveBeenCalled();
      expect(paneRectReads).not.toHaveBeenCalled();
      expect(stub.scrollEl.writes).toBe(0);
    });

    it('still counts the pass, so one nested in it captures nothing either', () => {
      const { stub, boxes, pinCandidates } = heldBackView(holdKeyScroll);
      let depthInside = 0;

      stub.withScrollPin(() => {
        depthInside = stub.scrollPinDepth;
        stub.withScrollPin(() => growAbove(boxes, 7));
      });

      expect(depthInside).toBe(1);
      expect(pinCandidates).not.toHaveBeenCalled();
      expect(stub.scrollPinDepth).toBe(0);
    });
  });

  // The column-change path keeps its model correction, so it takes no pin at all
  it('captures and writes nothing during a column change', () => {
    const { stub, boxes } = makeView({
      scrollTop: 1000,
      firstMountedRow: 9,
      lastMountedRow: 13,
    });
    stub.isUpdatingColumns = true;
    const pinCandidates = vi.spyOn(stub, 'pinCandidates');

    stub.withScrollPin(() => growAbove(boxes, 7));

    expect(pinCandidates).not.toHaveBeenCalled();
    expect(stub.scrollEl.writes).toBe(0);
  });

  it('writes nothing when the pane width changed during the pass', () => {
    const { stub, boxes } = makeView({
      scrollTop: 1000,
      firstMountedRow: 9,
      lastMountedRow: 13,
    });

    stub.withScrollPin(() => {
      stub.scrollEl.paneWidth = 700;
      growAbove(boxes, 7);
    });

    expect(stub.scrollEl.writes).toBe(0);
  });

  it('corrects once for a pass nested in another, which captures nothing of its own', () => {
    const { stub, boxes } = makeView({
      scrollTop: 1000,
      firstMountedRow: 9,
      lastMountedRow: 13,
    });
    const pinCandidates = vi.spyOn(stub, 'pinCandidates');

    stub.withScrollPin(() => {
      stub.withScrollPin(() => growAbove(boxes, 7));
      expect(stub.scrollEl.writes).toBe(0);
    });

    expect(pinCandidates).toHaveBeenCalledTimes(1);
    expect(stub.scrollEl.writes).toBe(1);
    expect(stub.scrollEl.scrollTop).toBe(1007);
    expect(stub.scrollPinDepth).toBe(0);
  });

  it('leaves a pane at the top edge there, even when the pinned card drifted', () => {
    const { stub, boxes } = makeView({
      scrollTop: 0,
      firstMountedRow: 0,
      lastMountedRow: 5,
    });

    // The top row grows by 40, pushing every row below it down by as much
    stub.withScrollPin(() => {
      for (const box of boxes.values()) {
        if (box.top === 0) box.height += 40;
        else box.top += 40;
      }
    });

    expect(stub.scrollEl.writes).toBe(0);
    expect(stub.scrollEl.scrollTop).toBe(0);
  });
});

// A reveal changes no size, so no card size observer delivery re-runs a gradient pass the card skipped while hidden — the reveal itself has to
describe('Grid syncVirtualScroll reveal from content-hidden', () => {
  it('refreshes the gradients of a revealed card a pass skipped while it was hidden, and of no other', () => {
    const { stub } = makeView({
      scrollTop: 1000,
      firstMountedRow: 7,
      lastMountedRow: 15,
    });
    const onScreen = stub.virtualItems.filter(
      (item) => item.el && item.y === 1000
    );
    const stale = onScreen[0].el!;
    const fresh = onScreen[1].el!;
    stale.classList.add(CONTENT_HIDDEN_CLASS);
    fresh.classList.add(CONTENT_HIDDEN_CLASS);
    vi.mocked(hasStaleScrollGradients).mockImplementation(
      (card) => card === stale
    );

    stub.syncVirtualScroll();

    expect(stale.classList.contains(CONTENT_HIDDEN_CLASS)).toBe(false);
    expect(fresh.classList.contains(CONTENT_HIDDEN_CLASS)).toBe(false);
    expect(initializeScrollGradientsForCards).toHaveBeenCalledTimes(1);
    expect(initializeScrollGradientsForCards).toHaveBeenCalledWith([stale]);
  });

  // The responsive class writers skip a hidden card too, and a reveal that resizes nothing brings no card size observer delivery to catch it up
  describe('responsive classes a writer skipped while the card was hidden', () => {
    /** Two on-screen cards, content-hidden with `compact-mode` left from a narrower width, each reading `width` through a spy. Only the first is recorded as skipped. */
    function revealPair(width: number) {
      const { stub } = makeView({
        scrollTop: 1000,
        firstMountedRow: 7,
        lastMountedRow: 15,
      });
      stub.lastRenderedSettings = {
        compactBreakpoint: COMPACT_BREAKPOINT,
      } as ResolvedSettings;
      const [skipped, unmarked] = stub.virtualItems
        .filter((item) => item.el && item.y === 1000)
        .map((item) => item.el!);
      const widthReads = new Map<HTMLElement, ReturnType<typeof vi.fn>>();
      for (const el of [skipped, unmarked]) {
        el.classList.add(CONTENT_HIDDEN_CLASS, 'compact-mode');
        const read = vi.fn(() => width);
        Object.defineProperty(el, 'offsetWidth', {
          configurable: true,
          get: read,
        });
        widthReads.set(el, read);
      }
      markStaleResponsiveClasses(skipped);
      return { stub, skipped, unmarked, widthReads };
    }

    it('re-syncs a revealed card a writer skipped, ahead of the gradient pass it then joins, and reads no other', () => {
      const { stub, skipped, unmarked, widthReads } = revealPair(676);
      let compactAtGradientPass: boolean | undefined;
      vi.mocked(initializeScrollGradientsForCards).mockImplementation(
        (cards) => {
          compactAtGradientPass = cards[0]?.classList.contains('compact-mode');
        }
      );

      stub.syncVirtualScroll();

      expect(skipped.classList.contains('compact-mode')).toBe(false);
      expect(hasStaleResponsiveClasses(skipped)).toBe(false);
      // No gradient pass skipped it, but its pairs unstacked, so its fields changed width
      expect(initializeScrollGradientsForCards).toHaveBeenCalledTimes(1);
      expect(initializeScrollGradientsForCards).toHaveBeenCalledWith([skipped]);
      expect(compactAtGradientPass).toBe(false);
      expect(unmarked.classList.contains(CONTENT_HIDDEN_CLASS)).toBe(false);
      expect(unmarked.classList.contains('compact-mode')).toBe(true);
      expect(widthReads.get(unmarked)).not.toHaveBeenCalled();
    });

    it('leaves a re-synced card whose classes held out of the gradient pass', () => {
      const { stub, skipped } = revealPair(336);

      stub.syncVirtualScroll();

      expect(skipped.classList.contains('compact-mode')).toBe(true);
      expect(hasStaleResponsiveClasses(skipped)).toBe(false);
      expect(initializeScrollGradientsForCards).not.toHaveBeenCalled();
    });
  });
});
