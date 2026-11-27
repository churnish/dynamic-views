/**
 * Tests for grid-view infinite scroll logic:
 *   - getBatchSize calculation (columns × ROWS_PER_COLUMN, capped at MAX_BATCH_SIZE)
 *   - checkAndLoadMore guard conditions (isLoading, virtualItemCount, distanceFromBottom)
 *   - compensating-write echo (noteCompensatingWrite, takeCompensationEcho)
 *   - expandGroup data-derived start index
 *   - remeasureMountedCards collapsed-pane guard
 *
 * All of these are private on DynamicViewsGridView. Most are covered by
 * replicating the same pure arithmetic here — those replicas can drift from the
 * source silently, so they document behaviour rather than pin it. The
 * collapsed-pane guard is the exception: it drives the real method off the
 * prototype with a minimal stub as `this`, the pattern mount-roundtrip.test.ts
 * uses, so removing the guard fails the test.
 */

import { describe, it, expect, vi } from 'vitest';
import { DynamicViewsGridView } from '../../src/bases/grid-view';
import type { VirtualItem } from '../../src/core/virtual-scroll';
import {
  ROWS_PER_COLUMN,
  MAX_BATCH_SIZE,
  PANE_MULTIPLIER,
  SCROLL_IDLE_SYNC_MS,
  SCROLL_THROTTLE_MS,
} from '../../src/core/constants';

// ---------------------------------------------------------------------------
// Helpers mirroring getBatchSize internal logic
// ---------------------------------------------------------------------------

/** Replicates the getBatchSize logic from grid-view.ts */
function computeBatchSize(
  containerWidth: number,
  cardSize: number,
  gap: number,
  minimumColumns: number
): number {
  if (containerWidth === 0) {
    return MAX_BATCH_SIZE;
  }
  const calculatedColumns = Math.floor(
    (containerWidth + gap) / (cardSize + gap)
  );
  const columns = Math.max(minimumColumns, calculatedColumns);
  const rawCount = columns * ROWS_PER_COLUMN;
  return Math.min(rawCount, MAX_BATCH_SIZE);
}

// ---------------------------------------------------------------------------
// getBatchSize tests
// ---------------------------------------------------------------------------

describe('getBatchSize calculation', () => {
  const GAP = 8;
  const CARD_SIZE = 300;

  it('returns columns × ROWS_PER_COLUMN for normal container width', () => {
    // 3 columns: floor((940 + 8) / (300 + 8)) = floor(948 / 308) = 3
    const result = computeBatchSize(940, CARD_SIZE, GAP, 1);
    expect(result).toBe(3 * ROWS_PER_COLUMN);
  });

  it('returns MAX_BATCH_SIZE when container width is 0', () => {
    const result = computeBatchSize(0, CARD_SIZE, GAP, 1);
    expect(result).toBe(MAX_BATCH_SIZE);
  });

  it('respects minimumColumns floor when calculated columns are lower', () => {
    // Very wide cards in a narrow container gives 1 column; minimumColumns=3 overrides
    const result = computeBatchSize(200, 600, GAP, 3);
    expect(result).toBe(3 * ROWS_PER_COLUMN);
  });

  it('caps result at MAX_BATCH_SIZE', () => {
    // Very large container fits many columns — raw count exceeds MAX_BATCH_SIZE
    const result = computeBatchSize(10_000, 100, GAP, 1);
    expect(result).toBe(MAX_BATCH_SIZE);
  });

  it('uses calculated columns when they exceed minimumColumns', () => {
    // 4 columns: floor((1240 + 8) / (300 + 8)) = floor(1248 / 308) = 4
    const result = computeBatchSize(1240, CARD_SIZE, GAP, 2);
    expect(result).toBe(4 * ROWS_PER_COLUMN);
  });
});

// ---------------------------------------------------------------------------
// checkAndLoadMore guard tests (behavioral)
// ---------------------------------------------------------------------------

describe('checkAndLoadMore guards', () => {
  /** Simulates the guard checks in checkAndLoadMore */
  function shouldLoad(opts: {
    isLoading: boolean;
    fullRenderPending: boolean;
    virtualItemCount: number;
    totalEntries: number;
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
  }): boolean {
    const {
      isLoading,
      fullRenderPending,
      virtualItemCount,
      totalEntries,
      scrollTop,
      scrollHeight,
      clientHeight,
    } = opts;

    // Guard 1: already loading or all items displayed
    if (isLoading || virtualItemCount >= totalEntries) return false;
    // Guard 2: a full render still loading, whose version a batch would bump
    if (fullRenderPending) return false;

    const distanceFromBottom = scrollHeight - (scrollTop + clientHeight);
    const threshold = clientHeight * PANE_MULTIPLIER;

    // Guard 3: not near enough to the bottom
    return distanceFromBottom < threshold;
  }

  const BASE = {
    isLoading: false,
    fullRenderPending: false,
    virtualItemCount: 10,
    totalEntries: 100,
    scrollTop: 900,
    scrollHeight: 1000,
    clientHeight: 200,
  };

  it('does not advance virtualItemCount when isLoading is true', () => {
    expect(shouldLoad({ ...BASE, isLoading: true })).toBe(false);
  });

  it('does not advance virtualItemCount while a full render is pending', () => {
    expect(shouldLoad({ ...BASE, fullRenderPending: true })).toBe(false);
  });

  it('does not advance virtualItemCount when virtualItemCount >= totalEntries', () => {
    expect(shouldLoad({ ...BASE, virtualItemCount: 100 })).toBe(false);
  });

  it('does not advance virtualItemCount when distanceFromBottom >= threshold', () => {
    // distanceFromBottom = 1000 - (0 + 200) = 800; threshold = 200 * 3 = 600 → not near bottom
    expect(shouldLoad({ ...BASE, scrollTop: 0 })).toBe(false);
  });

  it('advances virtualItemCount when near bottom with items remaining', () => {
    // distanceFromBottom = 1000 - (900 + 200) = -100 (negative = past bottom); threshold = 600
    expect(shouldLoad(BASE)).toBe(true);
  });

  it('triggers at exactly the threshold boundary', () => {
    // distanceFromBottom = threshold - 1 → should load
    const clientHeight = 200;
    const threshold = clientHeight * PANE_MULTIPLIER; // 600
    const scrollHeight = 1000;
    const scrollTop = scrollHeight - clientHeight - (threshold - 1); // 199
    expect(shouldLoad({ ...BASE, scrollTop, scrollHeight, clientHeight })).toBe(
      true
    );
  });

  it('does not trigger when distanceFromBottom equals threshold exactly', () => {
    // distanceFromBottom = threshold → not strictly less than, should not load
    const clientHeight = 200;
    const threshold = clientHeight * PANE_MULTIPLIER; // 600
    const scrollHeight = 1000;
    const scrollTop = scrollHeight - clientHeight - threshold; // 200
    expect(shouldLoad({ ...BASE, scrollTop, scrollHeight, clientHeight })).toBe(
      false
    );
  });
});

describe('SCROLL_IDLE_SYNC_MS', () => {
  it('must exceed SCROLL_THROTTLE_MS', () => {
    expect(SCROLL_IDLE_SYNC_MS).toBeGreaterThan(SCROLL_THROTTLE_MS);
  });
});

// ---------------------------------------------------------------------------
// Compensating-write echo
// ---------------------------------------------------------------------------

describe('scroll compensation echo', () => {
  /** Scroll container that clamps and pixel-rounds writes, as browsers do. */
  function makeScrollEl(scrollTop: number, maxScrollTop: number) {
    let value = scrollTop;
    return {
      get scrollTop() {
        return value;
      },
      set scrollTop(next: number) {
        value = Math.round(Math.min(Math.max(next, 0), maxScrollTop));
      },
    };
  }

  interface EchoStub {
    scrollEl: { scrollTop: number };
    compensatedScrollTop: number | null;
    lastSyncScrollTop: number;
  }

  const shared = DynamicViewsGridView.prototype as unknown as {
    noteCompensatingWrite: (this: EchoStub, from: number) => void;
    takeCompensationEcho: (this: EchoStub) => boolean;
  };

  /** The compensation write every caller makes: move, then record through noteCompensatingWrite. */
  function compensate(stub: EchoStub, delta: number): void {
    const from = stub.scrollEl.scrollTop;
    stub.scrollEl.scrollTop = from + delta;
    shared.noteCompensatingWrite.call(stub, from);
  }

  function makeStub(scrollTop: number, maxScrollTop: number): EchoStub {
    return {
      scrollEl: makeScrollEl(scrollTop, maxScrollTop),
      compensatedScrollTop: null,
      lastSyncScrollTop: -1,
    };
  }

  it('records a write that actually moved scrollTop, and its echo is taken once', () => {
    const stub = makeStub(500, 2000);
    compensate(stub, 40);
    expect(stub.compensatedScrollTop).toBe(540);
    expect(stub.lastSyncScrollTop).toBe(540);
    expect(shared.takeCompensationEcho.call(stub)).toBe(true);
    expect(stub.compensatedScrollTop).toBeNull();
    expect(shared.takeCompensationEcho.call(stub)).toBe(false);
  });

  it('records nothing for a write clamped at a boundary, which fires no scroll event', () => {
    const bottom = makeStub(2000, 2000);
    compensate(bottom, 40);
    expect(bottom.compensatedScrollTop).toBeNull();
    const top = makeStub(0, 2000);
    compensate(top, -40);
    expect(top.compensatedScrollTop).toBeNull();
  });

  it('records nothing for a sub-pixel write rounded back to the same value, but still rebases the sync baseline', () => {
    const stub = makeStub(500, 2000);
    compensate(stub, 0.2);
    expect(stub.compensatedScrollTop).toBeNull();
    expect(stub.lastSyncScrollTop).toBe(500);
  });

  it('lets a genuine scroll through when the pane has moved off the compensated position', () => {
    // A stale record left behind must not swallow the next real event: only an event landing exactly on the compensated position is its echo
    const stub = makeStub(500, 2000);
    compensate(stub, 40);
    stub.scrollEl.scrollTop = 5000;
    expect(shared.takeCompensationEcho.call(stub)).toBe(false);
    expect(stub.compensatedScrollTop).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// expandGroup data-derived start index
// ---------------------------------------------------------------------------

describe('expandGroup start index', () => {
  /** Replicates the data-derived start index from expandGroup */
  function computeStartIndex(
    groups: { collapseKey: string; count: number }[],
    targetKey: string,
    collapsed: Set<string>,
    virtualItemsLength: number
  ): number {
    let precedingEntries = 0;
    for (const g of groups) {
      if (g.collapseKey === targetKey) break;
      if (!collapsed.has(g.collapseKey)) {
        precedingEntries += g.count;
      }
    }
    return Math.min(precedingEntries, virtualItemsLength);
  }

  const GROUPS = [
    { collapseKey: 'a', count: 10 },
    { collapseKey: 'b', count: 5 },
    { collapseKey: 'c', count: 7 },
  ];

  it('returns 0 for the first group', () => {
    expect(computeStartIndex(GROUPS, 'a', new Set(), 100)).toBe(0);
  });

  it('sums entry counts of all preceding groups', () => {
    expect(computeStartIndex(GROUPS, 'c', new Set(), 100)).toBe(15);
  });

  it('skips collapsed preceding groups', () => {
    expect(computeStartIndex(GROUPS, 'c', new Set(['a']), 100)).toBe(5);
  });

  it('counts entries, not mounted cards — virtual scroll does not shift the index', () => {
    // A DOM walk over mounted .card elements would return far less than 15 here
    expect(computeStartIndex(GROUPS, 'c', new Set(), 100)).toBe(15);
  });

  it('clamps to virtualItems length when a preceding group was budget-truncated', () => {
    expect(computeStartIndex(GROUPS, 'c', new Set(), 12)).toBe(12);
  });
});

// ---------------------------------------------------------------------------
// remeasureMountedCards collapsed-pane guard
// ---------------------------------------------------------------------------

describe('remeasureMountedCards collapsed-pane guard', () => {
  const GAP = 8;

  interface Item {
    y: number;
    height: number;
    offsetHeight: number;
  }

  /** Replicates the bail-out at the top of remeasureMountedCards */
  function shouldRemeasure(paneClientHeight: number): boolean {
    return paneClientHeight !== 0;
  }

  /** Replicates the anchor loop and scroll compensation of remeasureMountedCards.
   *  Single-column projection — one card per row — which is why the poisoned
   *  fixture's y values step by the gap alone rather than by a row height. */
  function computeCompensatedScrollTop(
    items: Item[],
    groupOffsetBefore: number,
    groupOffsetAfter: number,
    scrollTop: number
  ): number {
    let anchorIndex = -1;
    let anchorOldY = 0;
    for (let i = 0; i < items.length; i++) {
      const absY = groupOffsetBefore + items[i].y;
      if (absY + items[i].height > scrollTop) {
        anchorIndex = i;
        anchorOldY = absY;
        break;
      }
    }
    if (anchorIndex === -1) return scrollTop;
    // Remeasure: heights become the real DOM heights, y recomputed per row
    const measured = items.map((it) => ({ ...it, height: it.offsetHeight }));
    let y = 0;
    for (let i = 0; i < measured.length; i++) {
      measured[i].y = y;
      y += measured[i].height + GAP;
    }
    const delta = groupOffsetAfter + measured[anchorIndex].y - anchorOldY;
    return Math.abs(delta) > 1 ? scrollTop + delta : scrollTop;
  }

  /** Geometry a hidden tab leaves behind: every height zeroed, rows flattened */
  const POISONED: Item[] = [
    { y: 0, height: 0, offsetHeight: 208 },
    { y: 8, height: 0, offsetHeight: 208 },
    { y: 16, height: 0, offsetHeight: 208 },
  ];

  /** The same cards with their real pre-hide geometry intact */
  const INTACT: Item[] = [
    { y: 0, height: 208, offsetHeight: 208 },
    { y: 216, height: 208, offsetHeight: 208 },
    { y: 432, height: 208, offsetHeight: 208 },
  ];

  it('skips remeasure when the pane is collapsed', () => {
    expect(shouldRemeasure(0)).toBe(false);
  });

  it('remeasures when the pane has height', () => {
    expect(shouldRemeasure(784)).toBe(true);
  });

  it('poisoned geometry anchors past the first row and shifts a full row down', () => {
    // The zero-height first row fails `absY + height > scrollTop` at the top,
    // so the anchor lands on row 2 and compensation pushes the view down.
    expect(computeCompensatedScrollTop(POISONED, 0, 12, 0)).toBe(220);
  });

  it('intact geometry leaves a top-scrolled view at the top', () => {
    expect(computeCompensatedScrollTop(INTACT, 12, 12, 0)).toBe(0);
  });

  it('intact geometry preserves a mid-scroll position', () => {
    expect(computeCompensatedScrollTop(INTACT, 12, 12, 300)).toBe(300);
  });
});

// ---------------------------------------------------------------------------
// remeasureMountedCards — the shipped method, driven off the prototype
// ---------------------------------------------------------------------------

describe('remeasureMountedCards collapsed-pane guard (real method)', () => {
  interface RemeasureStub {
    feedContainerRef: { current: { isConnected: boolean } | null };
    scrollEl: { clientHeight: number; scrollTop: number };
    virtualItems: VirtualItem[];
    cachedGroupOffsets: Map<string | undefined, number>;
    placeholderEls: Map<VirtualItem, HTMLElement>;
    measureLane: HTMLElement | null;
    touchActive: boolean;
    lastTouchEndTime: number;
    committedRow: number | null;
    recomputeYPositions: () => void;
    refreshGroupOffsets: () => void;
    syncVirtualScroll: () => void;
    checkAndLoadMore: () => void;
  }

  const remeasureMountedCards = (
    DynamicViewsGridView.prototype as unknown as {
      remeasureMountedCards: (this: RemeasureStub) => void;
    }
  ).remeasureMountedCards;

  /** A mounted card whose real box differs from the height the layout recorded. */
  function mountedItem(recordedHeight: number, domHeight: number): VirtualItem {
    const el = document.createElement('div');
    Object.defineProperty(el, 'offsetHeight', { value: domHeight });
    Object.defineProperty(el, 'offsetWidth', { value: 300 });
    return {
      el,
      height: recordedHeight,
      y: 0,
      x: 0,
      groupKey: undefined,
    } as unknown as VirtualItem;
  }

  function makeStub(clientHeight: number, items: VirtualItem[]): RemeasureStub {
    return {
      feedContainerRef: { current: { isConnected: true } },
      scrollEl: { clientHeight, scrollTop: 0 },
      virtualItems: items,
      cachedGroupOffsets: new Map([[undefined, 0]]),
      placeholderEls: new Map(),
      measureLane: null,
      touchActive: false,
      lastTouchEndTime: 0,
      committedRow: null,
      recomputeYPositions: vi.fn(),
      refreshGroupOffsets: vi.fn(),
      syncVirtualScroll: vi.fn(),
      checkAndLoadMore: vi.fn(),
    };
  }

  it('leaves item geometry untouched when the pane is collapsed', () => {
    // A hidden tab reports clientHeight 0 and every card offsetHeight 0. Without
    // the guard the drift check reads that as real shrinkage and zeroes heights.
    const items = [mountedItem(208, 0), mountedItem(208, 0)];
    const stub = makeStub(0, items);

    remeasureMountedCards.call(stub);

    expect(items[0].height).toBe(208);
    expect(items[1].height).toBe(208);
    expect(stub.recomputeYPositions).not.toHaveBeenCalled();
    expect(stub.refreshGroupOffsets).not.toHaveBeenCalled();
    expect(stub.syncVirtualScroll).not.toHaveBeenCalled();
  });

  it('remeasures normally when the pane has height', () => {
    // Same drift, laid-out pane: the guard must not block legitimate work.
    const items = [mountedItem(208, 240), mountedItem(208, 240)];
    const stub = makeStub(784, items);

    remeasureMountedCards.call(stub);

    expect(items[0].height).toBe(240);
    expect(items[1].height).toBe(240);
    expect(stub.recomputeYPositions).toHaveBeenCalled();
    expect(stub.syncVirtualScroll).toHaveBeenCalled();
  });

  it('does no work when the pane has height but nothing drifted', () => {
    const items = [mountedItem(208, 208)];
    const stub = makeStub(784, items);

    remeasureMountedCards.call(stub);

    expect(stub.recomputeYPositions).not.toHaveBeenCalled();
  });

  it('bails before the guard when the feed container is gone', () => {
    const items = [mountedItem(208, 0)];
    const stub = makeStub(784, items);
    stub.feedContainerRef.current = null;

    remeasureMountedCards.call(stub);

    expect(items[0].height).toBe(208);
    expect(stub.recomputeYPositions).not.toHaveBeenCalled();
  });
});
