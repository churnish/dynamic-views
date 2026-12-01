/**
 * Tests for proportionalResizeLayout from masonry-view.ts.
 *
 * The method is private but self-contained (its only instance state is the
 * hasExplicitScrollHeights flag), so it is invoked directly off the prototype
 * with a minimal stub as `this`.
 *
 * eagerPreMeasure, the post-resize pre-measure whose only instance state is lastLayoutCardWidth, is covered the same way at the end.
 */

import { describe, it, expect } from 'vitest';
import { DynamicViewsMasonryView } from '../../src/bases/masonry-view';
import type { VirtualItem } from '../../src/core/virtual-scroll';
import type { MasonryLayoutResult } from '../../src/utils/masonry-layout';

// ---------------------------------------------------------------------------
// Prototype access + stub
// ---------------------------------------------------------------------------

interface ProportionalResult {
  containerHeight: number;
  columnHeights: number[];
  columnAssignments: number[];
}

type ProportionalResizeLayout = (
  this: LayoutStub,
  groupItems: VirtualItem[],
  cardWidth: number,
  columns: number,
  gap: number,
  priorColumns: number | undefined,
  reuse?: MasonryLayoutResult,
  balancedTail?: boolean
) => ProportionalResult;

const proportionalResizeLayout = (
  DynamicViewsMasonryView.prototype as unknown as {
    proportionalResizeLayout: ProportionalResizeLayout;
  }
).proportionalResizeLayout;

interface LayoutStub {
  hasExplicitScrollHeights: boolean;
}

function makeStub(): LayoutStub {
  return { hasExplicitScrollHeights: false };
}

// ---------------------------------------------------------------------------
// VirtualItem factory
// ---------------------------------------------------------------------------

// measuredAtWidth 0 makes estimateUnmountedHeight pass `height` through
// unscaled, keeping the column math exact.
function makeItem(overrides: Partial<VirtualItem> = {}): VirtualItem {
  return {
    index: 0,
    x: -1,
    y: -1,
    width: -1,
    height: 100,
    measuredHeight: 0,
    measuredAtWidth: 0,
    scalableHeight: 0,
    fixedHeight: 0,
    col: 0,
    cardData: null as unknown as VirtualItem['cardData'],
    entry: null as unknown as VirtualItem['entry'],
    groupKey: undefined,
    hasBeenMounted: false,
    el: null,
    handle: null,
    ...overrides,
  };
}

const CARD_WIDTH = 100;
const GAP = 10;

/** A Masonry poster card with its image, whose height its image ratio sets rather than its content. */
function makeRatioSizedPoster(): HTMLElement {
  const el = document.createElement('div');
  el.classList.add(
    'card',
    'image-format-poster',
    'has-poster',
    'image-ratio-known'
  );
  const posterEl = document.createElement('div');
  posterEl.className = 'card-poster';
  el.appendChild(posterEl);
  return el;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('proportionalResizeLayout', () => {
  it('reuses stored column assignments when priorColumns === columns', () => {
    const items = [
      makeItem({ height: 100, col: 1 }),
      makeItem({ height: 50, col: 0 }),
      makeItem({ height: 80, col: 1 }),
    ];

    const result = proportionalResizeLayout.call(
      makeStub(),
      items,
      CARD_WIDTH,
      2,
      GAP,
      2
    );

    // Greedy would assign [0, 1, 1] — stable reuse keeps the stored columns
    expect(result.columnAssignments).toEqual([1, 0, 1]);
    expect(result.columnHeights).toEqual([60, 200]);
    // Items stack within their stored column
    expect(items[0].y).toBe(0);
    expect(items[2].y).toBe(110);
  });

  it('falls back to greedy shortest-column when the column count changed', () => {
    const items = [
      makeItem({ height: 100, col: 1 }),
      makeItem({ height: 50, col: 0 }),
      makeItem({ height: 80, col: 1 }),
    ];

    const result = proportionalResizeLayout.call(
      makeStub(),
      items,
      CARD_WIDTH,
      2,
      GAP,
      3
    );

    expect(result.columnAssignments).toEqual([0, 1, 1]);
    expect(result.columnHeights).toEqual([110, 150]);
    expect(result.containerHeight).toBe(140);
  });

  it('falls back to greedy when priorColumns is undefined', () => {
    const items = [
      makeItem({ height: 100, col: 1 }),
      makeItem({ height: 50, col: 1 }),
    ];

    const result = proportionalResizeLayout.call(
      makeStub(),
      items,
      CARD_WIDTH,
      2,
      GAP,
      undefined
    );

    expect(result.columnAssignments).toEqual([0, 1]);
  });

  it('clamps stale column indices to the last column', () => {
    const items = [makeItem({ height: 100, col: 5 })];

    const result = proportionalResizeLayout.call(
      makeStub(),
      items,
      CARD_WIDTH,
      2,
      GAP,
      2
    );

    expect(result.columnAssignments).toEqual([1]);
    expect(items[0].col).toBe(1);
    expect(items[0].x).toBe(CARD_WIDTH + GAP);
  });

  it('reports container height as the tallest column minus the trailing gap', () => {
    const items = [
      makeItem({ height: 120, col: 0 }),
      makeItem({ height: 40, col: 1 }),
    ];

    const result = proportionalResizeLayout.call(
      makeStub(),
      items,
      CARD_WIDTH,
      2,
      GAP,
      2
    );

    // Tallest column: 120 + gap → containerHeight strips the trailing gap
    expect(result.columnHeights).toEqual([130, 50]);
    expect(result.containerHeight).toBe(120);
  });

  it('updates VirtualItem x/y/width/height/col in place', () => {
    const item = makeItem({ height: 75, col: 1 });

    proportionalResizeLayout.call(makeStub(), [item], CARD_WIDTH, 2, GAP, 2);

    expect(item.x).toBe(CARD_WIDTH + GAP);
    expect(item.y).toBe(0);
    expect(item.width).toBe(CARD_WIDTH);
    expect(item.height).toBe(75);
    expect(item.col).toBe(1);
  });

  it('writes explicit styles to mounted cards and flags hasExplicitScrollHeights', () => {
    const el = document.createElement('div');
    const items = [
      makeItem({ height: 90, col: 0, el }),
      makeItem({ height: 60, col: 1 }),
    ];
    const stub = makeStub();

    proportionalResizeLayout.call(stub, items, CARD_WIDTH, 2, GAP, 2);

    expect(el.style.width).toBe(`${CARD_WIDTH}px`);
    expect(el.style.left).toBe('0px');
    expect(el.style.top).toBe('0px');
    expect(el.style.height).toBe('90px');
    // Locks the explicit-height tracking: the at-rest correction must see
    // these heights to clear them before its drift check
    expect(stub.hasExplicitScrollHeights).toBe(true);
  });

  it('leaves hasExplicitScrollHeights untouched when no item is mounted', () => {
    const items = [
      makeItem({ height: 90, col: 0 }),
      makeItem({ height: 60, col: 1 }),
    ];
    const stub = makeStub();

    proportionalResizeLayout.call(stub, items, CARD_WIDTH, 2, GAP, 2);

    expect(stub.hasExplicitScrollHeights).toBe(false);
  });

  // A ratio-sized poster's height follows its image ratio, and a whole-pixel pin released at scroll idle would move its bottom-aligned text by the fractional difference
  describe('ratio-sized poster', () => {
    it('positions a mounted ratio-sized poster without pinning its height, while other cards keep theirs', () => {
      const poster = makeRatioSizedPoster();
      const plain = document.createElement('div');
      const items = [
        makeItem({ height: 90, col: 0, el: poster }),
        makeItem({ height: 60, col: 1, el: plain }),
      ];
      const stub = makeStub();

      proportionalResizeLayout.call(stub, items, CARD_WIDTH, 2, GAP, 2);

      expect(poster.style.width).toBe(`${CARD_WIDTH}px`);
      expect(poster.style.left).toBe('0px');
      expect(poster.style.top).toBe('0px');
      expect(poster.style.height).toBe('');
      expect(plain.style.height).toBe('60px');
      expect(stub.hasExplicitScrollHeights).toBe(true);
    });

    // The pin a mount wrote before the poster's ratio was known
    it('clears a stale inline height from a ratio-sized poster', () => {
      const poster = makeRatioSizedPoster();
      poster.style.height = '287px';

      proportionalResizeLayout.call(
        makeStub(),
        [makeItem({ height: 90, col: 0, el: poster })],
        CARD_WIDTH,
        2,
        GAP,
        2
      );

      expect(poster.style.height).toBe('');
    });

    it('leaves hasExplicitScrollHeights down when only ratio-sized posters are mounted', () => {
      const items = [
        makeItem({ height: 90, col: 0, el: makeRatioSizedPoster() }),
        makeItem({ height: 60, col: 1, el: makeRatioSizedPoster() }),
      ];
      const stub = makeStub();

      proportionalResizeLayout.call(stub, items, CARD_WIDTH, 2, GAP, 2);

      expect(stub.hasExplicitScrollHeights).toBe(false);
    });
  });

  describe('balanced tail', () => {
    // After six cards col1 is 1px short of both neighbors, so strict greedy drops the last card into the middle column
    const tailFixture = (): VirtualItem[] =>
      [100, 99, 100, 100, 100, 100, 100].map((height) => makeItem({ height }));

    it('balances the tail on a column-count change when the flag is on', () => {
      const items = tailFixture();

      const result = proportionalResizeLayout.call(
        makeStub(),
        items,
        CARD_WIDTH,
        3,
        0,
        2,
        undefined,
        true
      );

      expect(result.columnAssignments).toEqual([0, 1, 2, 1, 0, 2, 0]);
      expect(items.map((item) => item.col)).toEqual([0, 1, 2, 1, 0, 2, 0]);
    });

    it('keeps plain greedy on a column-count change when the flag is off', () => {
      const result = proportionalResizeLayout.call(
        makeStub(),
        tailFixture(),
        CARD_WIDTH,
        3,
        0,
        2,
        undefined,
        false
      );

      expect(result.columnAssignments).toEqual([0, 1, 2, 1, 0, 2, 1]);
    });

    it('keeps stored columns on a same-count frame', () => {
      const items = [
        makeItem({ height: 100, col: 1 }),
        makeItem({ height: 50, col: 0 }),
        makeItem({ height: 80, col: 1 }),
      ];

      const result = proportionalResizeLayout.call(
        makeStub(),
        items,
        CARD_WIDTH,
        2,
        GAP,
        2,
        undefined,
        true
      );

      expect(result.columnAssignments).toEqual([1, 0, 1]);
    });

    it('places every card in column 0 with one column', () => {
      const items = [
        makeItem({ height: 100, col: 2 }),
        makeItem({ height: 50, col: 1 }),
        makeItem({ height: 80, col: 0 }),
      ];

      const result = proportionalResizeLayout.call(
        makeStub(),
        items,
        CARD_WIDTH,
        1,
        GAP,
        1,
        undefined,
        true
      );

      expect(result.columnAssignments).toEqual([0, 0, 0]);
      expect(items.map((item) => item.col)).toEqual([0, 0, 0]);
    });
  });
});

describe('proportionalResizeLayout array reuse', () => {
  function makeReuse(itemCount: number, columns: number): MasonryLayoutResult {
    return {
      positions: Array.from({ length: itemCount }, () => ({
        left: -1,
        top: -1,
      })),
      heights: new Array(itemCount).fill(-1),
      columnHeights: new Array(columns).fill(999),
      containerHeight: 0,
      containerWidth: 0,
      cardWidth: 0,
      columns,
      columnAssignments: new Array(itemCount).fill(-1),
    };
  }

  it('refills the supplied arrays in place instead of allocating', () => {
    const items = [
      makeItem({ height: 100, col: 1 }),
      makeItem({ height: 50, col: 0 }),
    ];
    const reuse = makeReuse(2, 2);
    const heightsRef = reuse.columnHeights;
    const assignmentsRef = reuse.columnAssignments;

    const result = proportionalResizeLayout.call(
      makeStub(),
      items,
      CARD_WIDTH,
      2,
      GAP,
      2,
      reuse
    );

    expect(result.columnHeights).toBe(heightsRef);
    expect(result.columnAssignments).toBe(assignmentsRef);
    // Stale 999 seeds are zeroed before accumulation
    expect(result.columnHeights).toEqual([60, 110]);
    expect(result.columnAssignments).toEqual([1, 0]);
  });

  it('allocates fresh arrays when the item count no longer matches', () => {
    const items = [makeItem({ height: 100, col: 0 })];
    const reuse = makeReuse(5, 2);
    const assignmentsRef = reuse.columnAssignments;

    const result = proportionalResizeLayout.call(
      makeStub(),
      items,
      CARD_WIDTH,
      2,
      GAP,
      2,
      reuse
    );

    expect(result.columnAssignments).not.toBe(assignmentsRef);
    expect(result.columnAssignments).toEqual([0]);
  });

  it('allocates a fresh column-height array when the column count changed', () => {
    const items = [makeItem({ height: 100, col: 0 })];
    const reuse = makeReuse(1, 2);
    const heightsRef = reuse.columnHeights;

    const result = proportionalResizeLayout.call(
      makeStub(),
      items,
      CARD_WIDTH,
      3,
      GAP,
      2,
      reuse
    );

    expect(result.columnHeights).not.toBe(heightsRef);
    expect(result.columnHeights).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------
// eagerPreMeasure
// ---------------------------------------------------------------------------

interface PreMeasureStub {
  lastLayoutCardWidth: number;
}

type EagerPreMeasure = (this: PreMeasureStub, items: VirtualItem[]) => void;

const eagerPreMeasure = (
  DynamicViewsMasonryView.prototype as unknown as {
    eagerPreMeasure: EagerPreMeasure;
  }
).eagerPreMeasure;

describe('eagerPreMeasure', () => {
  /** jsdom lays nothing out, so the natural height the read batch takes is pinned here. */
  function withNaturalHeight(el: HTMLElement, height: number): HTMLElement {
    Object.defineProperty(el, 'offsetHeight', { value: height });
    return el;
  }

  // A ratio-sized poster stays unpinned for the same reason proportionalResizeLayout leaves it so
  it('leaves a ratio-sized poster unpinned and restores the estimate on other cards, updating both baselines', () => {
    const poster = withNaturalHeight(makeRatioSizedPoster(), 286);
    poster.style.height = '287px';
    const plain = withNaturalHeight(document.createElement('div'), 130);
    plain.style.height = '120px';
    const items = [
      makeItem({ height: 287, el: poster }),
      makeItem({ height: 120, el: plain }),
    ];

    eagerPreMeasure.call({ lastLayoutCardWidth: CARD_WIDTH }, items);

    expect(poster.style.height).toBe('');
    expect(plain.style.height).toBe('120px');
    expect(items[0].measuredHeight).toBe(286);
    expect(items[0].measuredAtWidth).toBe(CARD_WIDTH);
    expect(items[0].scalableHeight).toBe(286);
    expect(items[0].fixedHeight).toBe(0);
    expect(items[1].measuredHeight).toBe(130);
    expect(items[1].measuredAtWidth).toBe(CARD_WIDTH);
    expect(items[1].scalableHeight).toBe(0);
    expect(items[1].fixedHeight).toBe(130);
  });
});
