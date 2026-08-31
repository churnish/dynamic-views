/**
 * Tests for grid-view infinite scroll logic:
 *   - getBatchSize calculation (columns × ROWS_PER_COLUMN, capped at MAX_BATCH_SIZE)
 *   - checkAndLoadMore guard conditions (isLoading, virtualItemCount, distanceFromBottom)
 *   - remeasureMountedCards scroll-compensation read-back
 *   - expandGroup data-derived start index
 *
 * All four are private on DynamicViewsGridView and cannot be imported directly.
 * These tests verify the same pure arithmetic to ensure correctness and catch regressions.
 */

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
    virtualItemCount: number;
    totalEntries: number;
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
  }): boolean {
    const {
      isLoading,
      virtualItemCount,
      totalEntries,
      scrollTop,
      scrollHeight,
      clientHeight,
    } = opts;

    // Guard 1: already loading or all items displayed
    if (isLoading || virtualItemCount >= totalEntries) return false;

    const distanceFromBottom = scrollHeight - (scrollTop + clientHeight);
    const threshold = clientHeight * PANE_MULTIPLIER;

    // Guard 2: not near enough to the bottom
    return distanceFromBottom < threshold;
  }

  const BASE = {
    isLoading: false,
    virtualItemCount: 10,
    totalEntries: 100,
    scrollTop: 900,
    scrollHeight: 1000,
    clientHeight: 200,
  };

  it('does not advance virtualItemCount when isLoading is true', () => {
    expect(shouldLoad({ ...BASE, isLoading: true })).toBe(false);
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
// remeasureMountedCards scroll-compensation read-back
// ---------------------------------------------------------------------------

describe('scroll compensation read-back', () => {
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

  /** Replicates the compensation write + read-back from remeasureMountedCards */
  function compensate(
    scrollEl: { scrollTop: number },
    scrollTop: number,
    delta: number
  ): number {
    let compensatingScrollCount = 0;
    scrollEl.scrollTop = scrollTop + delta;
    if (scrollEl.scrollTop !== scrollTop) {
      compensatingScrollCount++;
    }
    return compensatingScrollCount;
  }

  it('counts a write that actually moved scrollTop', () => {
    const el = makeScrollEl(500, 2000);
    expect(compensate(el, 500, 40)).toBe(1);
    expect(el.scrollTop).toBe(540);
  });

  it('does not count a write clamped at the bottom boundary', () => {
    // Already at max — the write cannot move scrollTop, so no scroll event fires
    const el = makeScrollEl(2000, 2000);
    expect(compensate(el, 2000, 40)).toBe(0);
    expect(el.scrollTop).toBe(2000);
  });

  it('does not count a write clamped at the top boundary', () => {
    const el = makeScrollEl(0, 2000);
    expect(compensate(el, 0, -40)).toBe(0);
  });

  it('does not count a sub-pixel write rounded back to the same value', () => {
    const el = makeScrollEl(500, 2000);
    expect(compensate(el, 500, 0.2)).toBe(0);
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
  interface Item {
    y: number;
    height: number;
    offsetHeight: number;
  }

  /** Replicates the bail-out at the top of remeasureMountedCards */
  function shouldRemeasure(paneClientHeight: number): boolean {
    return paneClientHeight !== 0;
  }

  /** Replicates the anchor loop and scroll compensation of remeasureMountedCards */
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
      y += measured[i].height + 8;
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
