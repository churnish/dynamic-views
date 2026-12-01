import {
  calculateMasonryLayout,
  calculateIncrementalMasonryLayout,
  calculateMasonryDimensions,
  repositionWithStableColumns,
  computeGreedyColumnHeights,
  computeSyntheticGroupOffsets,
  isFixedHeightForMasonry,
  mergeIncrementalResult,
  shouldRebalance,
  assignBalancedTail,
  assignMasonryColumns,
  IMBALANCE_RATIO,
  IMBALANCE_MIN_GAPS,
  MAX_TAIL_PERMUTATION_COLUMNS,
  TAIL_WELL_RATIO,
  type MasonryLayoutResult,
} from '../../src/utils/masonry-layout';

describe('masonry-layout', () => {
  describe('calculateMasonryLayout', () => {
    const createMockCard = (height: number): HTMLElement => {
      const card = document.createElement('div');
      Object.defineProperty(card, 'offsetHeight', {
        configurable: true,
        value: height,
      });
      return card;
    };

    it('should calculate correct number of columns based on container width', () => {
      const cards = [createMockCard(200), createMockCard(300)];
      const result = calculateMasonryLayout({
        cards,
        count: cards.length,
        containerWidth: 1000,
        cardSize: 200,
        minColumns: 2,
        gap: 16,
      });

      // (1000 + 16) / (200 + 16) = 4.7 => 4 columns
      expect(result.columns).toBe(4);
    });

    it('should respect minimum columns constraint', () => {
      const cards = [createMockCard(200)];
      const result = calculateMasonryLayout({
        cards,
        count: cards.length,
        containerWidth: 100,
        cardSize: 200,
        minColumns: 3,
        gap: 16,
      });

      expect(result.columns).toBe(3);
    });

    it('should calculate correct card width for given columns', () => {
      const cards = [createMockCard(200)];
      const result = calculateMasonryLayout({
        cards,
        count: cards.length,
        containerWidth: 1000,
        cardSize: 200,
        minColumns: 2,
        gap: 16,
      });

      // Card width should be calculated based on columns and gap
      expect(result.cardWidth).toBeGreaterThan(0);
      expect(result.cardWidth).toBeLessThanOrEqual(1000 / result.columns);
    });

    it('should position cards in shortest column (masonry algorithm)', () => {
      const cards = [
        createMockCard(100),
        createMockCard(200),
        createMockCard(150),
        createMockCard(300),
      ];

      const result = calculateMasonryLayout({
        cards,
        count: cards.length,
        containerWidth: 500,
        cardSize: 100,
        minColumns: 2,
        gap: 10,
      });

      // Should have at least 2 columns
      expect(result.columns).toBeGreaterThanOrEqual(2);

      // First card should be in first position
      expect(result.positions[0]).toEqual({ left: 0, top: 0 });

      // All positions should have been calculated
      expect(result.positions.length).toBe(4);

      // Positions should use masonry algorithm (shortest column)
      result.positions.forEach((pos) => {
        expect(pos.left).toBeGreaterThanOrEqual(0);
        expect(pos.top).toBeGreaterThanOrEqual(0);
      });
    });

    it('should handle single column layout', () => {
      const cards = [createMockCard(100), createMockCard(200)];
      const result = calculateMasonryLayout({
        cards,
        count: cards.length,
        containerWidth: 200,
        cardSize: 200,
        minColumns: 1,
        gap: 10,
      });

      expect(result.columns).toBe(1);
      expect(result.cardWidth).toBe(200);
      expect(result.positions[0]).toEqual({ left: 0, top: 0 });
      expect(result.positions[1]).toEqual({ left: 0, top: 110 }); // 100 + 10 gap
    });

    it('should handle empty cards array', () => {
      const result = calculateMasonryLayout({
        cards: [],
        count: 0,
        containerWidth: 1000,
        cardSize: 200,
        minColumns: 2,
        gap: 16,
      });

      expect(result.positions).toEqual([]);
      // Container height with empty array might be 0 or -Infinity depending on implementation
      expect(typeof result.containerHeight).toBe('number');
      expect(result.columns).toBeGreaterThan(0);
    });

    it('should calculate correct container height', () => {
      const cards = [
        createMockCard(100),
        createMockCard(200),
        createMockCard(150),
      ];

      const result = calculateMasonryLayout({
        cards,
        count: cards.length,
        containerWidth: 500,
        cardSize: 100,
        minColumns: 2,
        gap: 10,
      });

      // Container height should be the tallest column
      expect(result.containerHeight).toBeGreaterThan(0);
      expect(result.containerHeight).toBeGreaterThanOrEqual(200); // At least tallest card
    });

    it('should handle various gap sizes', () => {
      const cards = [createMockCard(100), createMockCard(100)];

      const resultNoGap = calculateMasonryLayout({
        cards,
        count: cards.length,
        containerWidth: 500,
        cardSize: 100,
        minColumns: 2,
        gap: 0,
      });

      const resultWithGap = calculateMasonryLayout({
        cards,
        count: cards.length,
        containerWidth: 500,
        cardSize: 100,
        minColumns: 2,
        gap: 20,
      });

      // Both should have calculated widths
      expect(resultNoGap.cardWidth).toBeGreaterThan(0);
      expect(resultWithGap.cardWidth).toBeGreaterThan(0);

      // With more columns possible, widths may vary - just ensure gap affects layout
      expect(resultNoGap.positions.length).toBe(2);
      expect(resultWithGap.positions.length).toBe(2);
    });

    it('should distribute cards evenly across columns', () => {
      // All cards same height - should alternate columns
      const cards = Array(6)
        .fill(null)
        .map(() => createMockCard(100));

      const result = calculateMasonryLayout({
        cards,
        count: cards.length,
        containerWidth: 600,
        cardSize: 100,
        minColumns: 3,
        gap: 10,
      });

      // Should have at least minimum columns
      expect(result.columns).toBeGreaterThanOrEqual(3);

      // All cards should be positioned
      expect(result.positions.length).toBe(6);

      // With same-height cards, columns should be relatively balanced
      const maxHeight = Math.max(...result.columnHeights);
      const minHeight = Math.min(...result.columnHeights);
      expect(maxHeight - minHeight).toBeLessThanOrEqual(200); // Within 2 cards difference
    });

    it('should return columnAssignments aligned with positions', () => {
      const cards = Array(6)
        .fill(null)
        .map(() => createMockCard(100));

      const result = calculateMasonryLayout({
        cards,
        count: cards.length,
        containerWidth: 630,
        cardSize: 200,
        minColumns: 1,
        gap: 10,
      });

      expect(result.columnAssignments).toHaveLength(6);
      // Equal heights → round-robin: [0, 1, 2, 0, 1, 2]
      expect(result.columnAssignments).toEqual([0, 1, 2, 0, 1, 2]);
      // Each assignment matches the position's column
      for (let i = 0; i < 6; i++) {
        const expectedLeft =
          result.columnAssignments[i] * (result.cardWidth + 10);
        expect(result.positions[i].left).toBeCloseTo(expectedLeft, 0);
      }
    });
  });

  describe('repositionWithStableColumns', () => {
    it('should preserve column assignments when heights change', () => {
      const gap = 8;
      const cardWidth = 194;
      const step = cardWidth + gap;
      const newHeights = [124, 120, 90, 110, 80, 95]; // card 0 grew 24px

      const result = repositionWithStableColumns({
        columnAssignments: [0, 1, 2, 0, 1, 2],
        newHeights,
        columns: 3,
        cardWidth,
        gap,
      });

      // Card 0: col0, top 0 (unchanged)
      expect(result.positions[0]).toEqual({ left: 0, top: 0 });
      // Card 1: col1, top 0 (unchanged — different column)
      expect(result.positions[1]).toEqual({ left: step, top: 0 });
      // Card 3: col0, top 132 (shifted +24 from card 0's growth)
      expect(result.positions[3]).toEqual({ left: 0, top: 132 });
      // Card 4: col1, top 128 (below card 1's 120px + 8px gap)
      expect(result.positions[4]).toEqual({ left: step, top: 128 });
    });

    it('should handle single column', () => {
      const result = repositionWithStableColumns({
        columnAssignments: [0, 0],
        newHeights: [124, 80],
        columns: 1,
        cardWidth: 400,
        gap: 8,
      });

      expect(result.positions[0]).toEqual({ left: 0, top: 0 });
      expect(result.positions[1]).toEqual({ left: 0, top: 132 });
    });

    it('should handle empty input', () => {
      const result = repositionWithStableColumns({
        columnAssignments: [],
        newHeights: [],
        columns: 3,
        cardWidth: 200,
        gap: 8,
      });

      expect(result.positions).toEqual([]);
      expect(result.containerHeight).toBe(0);
    });

    it('should use columnAssignments directly when provided', () => {
      const result = repositionWithStableColumns({
        columnAssignments: [0, 1, 2, 0, 1, 2],
        newHeights: [100, 120, 90, 110, 80, 95],
        columns: 3,
        cardWidth: 200,
        gap: 10,
      });

      expect(result.positions[0].left).toBe(0); // col 0
      expect(result.positions[1].left).toBe(210); // col 1
      expect(result.positions[2].left).toBe(420); // col 2
      expect(result.positions[3].left).toBe(0); // col 0
      expect(result.columnAssignments).toEqual([0, 1, 2, 0, 1, 2]);
    });

    it('should clamp columnAssignments when columns decrease', () => {
      const result = repositionWithStableColumns({
        columnAssignments: [0, 1, 2, 3],
        newHeights: [100, 100, 100, 100],
        columns: 3,
        cardWidth: 200,
        gap: 10,
      });

      expect(result.columnAssignments).toEqual([0, 1, 2, 2]);
      expect(result.positions[3].left).toBe(420); // clamped to col 2
    });
  });

  describe('mergeIncrementalResult', () => {
    const makeResult = (
      overrides: Partial<MasonryLayoutResult>
    ): MasonryLayoutResult => ({
      positions: [],
      columnHeights: [0, 0],
      containerHeight: 0,
      containerWidth: 400,
      cardWidth: 195,
      columns: 2,
      columnAssignments: [],
      ...overrides,
    });

    it('should concatenate arrays and take scalar fields from next', () => {
      const prev = makeResult({
        positions: [
          { left: 0, top: 0 },
          { left: 205, top: 0 },
        ],
        heights: [100, 120],
        columnAssignments: [0, 1],
        columnHeights: [110, 130],
        containerHeight: 122,
      });
      const next = makeResult({
        positions: [{ left: 0, top: 110 }],
        heights: [90],
        columnAssignments: [0],
        columnHeights: [210, 130],
        containerHeight: 202,
        measuredAtCardWidth: 195,
      });

      const merged = mergeIncrementalResult(prev, next);

      expect(merged.positions).toEqual([
        { left: 0, top: 0 },
        { left: 205, top: 0 },
        { left: 0, top: 110 },
      ]);
      expect(merged.heights).toEqual([100, 120, 90]);
      expect(merged.columnAssignments).toEqual([0, 1, 0]);
      // Scalars come from next
      expect(merged.containerHeight).toBe(202);
      expect(merged.columnHeights).toEqual([210, 130]);
      expect(merged.measuredAtCardWidth).toBe(195);
    });

    it('should keep heights index-aligned with positions when prev has no heights', () => {
      const prev = makeResult({
        positions: [
          { left: 0, top: 0 },
          { left: 205, top: 0 },
        ],
        heights: undefined,
        columnAssignments: [0, 1],
      });
      const next = makeResult({
        positions: [{ left: 0, top: 110 }],
        heights: [90],
        columnAssignments: [0],
      });

      const merged = mergeIncrementalResult(prev, next);

      expect(merged.positions).toHaveLength(3);
      expect(merged.heights).toHaveLength(3);
      // The new card's height lands at its position index
      expect(merged.heights![2]).toBe(90);
    });
  });

  describe('calculateIncrementalMasonryLayout', () => {
    const createMockCard = (height: number): HTMLElement => {
      const card = document.createElement('div');
      Object.defineProperty(card, 'offsetHeight', {
        configurable: true,
        value: height,
      });
      return card;
    };

    it('should place cards in shortest column from provided columnHeights', () => {
      // Column 1 is shortest (50), so first new card should go there
      const columnHeights = [100, 50, 75];
      const newCards = [createMockCard(80), createMockCard(60)];

      const result = calculateIncrementalMasonryLayout({
        newCards,
        columnHeights,
        containerWidth: 630,
        cardWidth: 200,
        columns: 3,
        gap: 10,
      });

      // First card → column 1 (height 50, the shortest)
      expect(result.columnAssignments[0]).toBe(1);
      expect(result.positions[0].left).toBe(210); // col 1 × (200 + 10)
      expect(result.positions[0].top).toBe(50);
    });

    it('should return correct positions, heights, and columnAssignments', () => {
      const columnHeights = [0, 0, 0];
      const newCards = [
        createMockCard(100),
        createMockCard(150),
        createMockCard(80),
      ];

      const result = calculateIncrementalMasonryLayout({
        newCards,
        columnHeights,
        containerWidth: 630,
        cardWidth: 200,
        columns: 3,
        gap: 10,
      });

      expect(result.positions).toHaveLength(3);
      expect(result.heights).toHaveLength(3);
      expect(result.columnAssignments).toHaveLength(3);

      // With equal starting heights, cards placed round-robin
      expect(result.columnAssignments).toEqual([0, 1, 2]);
      expect(result.positions[0]).toEqual({ left: 0, top: 0 });
      expect(result.positions[1]).toEqual({ left: 210, top: 0 });
      expect(result.positions[2]).toEqual({ left: 420, top: 0 });
      expect(result.heights).toEqual([100, 150, 80]);
    });

    it('should update columnHeights correctly', () => {
      const columnHeights = [100, 50, 75];
      const gap = 10;
      const newCards = [createMockCard(80)];

      const result = calculateIncrementalMasonryLayout({
        newCards,
        columnHeights,
        containerWidth: 630,
        cardWidth: 200,
        columns: 3,
        gap,
      });

      // Card went to col 1 (shortest, height 50); new height = 50 + 80 + 10 = 140
      expect(result.columnHeights[0]).toBe(100); // unchanged
      expect(result.columnHeights[1]).toBe(140); // 50 + 80 + 10
      expect(result.columnHeights[2]).toBe(75); // unchanged
    });

    it('should calculate containerHeight as max of columnHeights minus trailing gap', () => {
      const columnHeights = [200, 100, 150];
      const gap = 10;
      const newCards = [createMockCard(50)];

      const result = calculateIncrementalMasonryLayout({
        newCards,
        columnHeights,
        containerWidth: 630,
        cardWidth: 200,
        columns: 3,
        gap,
      });

      // Card goes to col 1 (shortest, 100) → new height = 100 + 50 + 10 = 160
      // Max of [200, 160, 150] = 200; containerHeight = 200 - 10 = 190
      expect(result.containerHeight).toBe(190);
    });

    it('should set measuredAtCardWidth to the input cardWidth', () => {
      const cardWidth = 194;
      const newCards = [createMockCard(100)];

      const result = calculateIncrementalMasonryLayout({
        newCards,
        columnHeights: [0],
        containerWidth: 194,
        cardWidth,
        columns: 1,
        gap: 8,
      });

      expect(result.measuredAtCardWidth).toBe(cardWidth);
    });
  });

  describe('computeGreedyColumnHeights', () => {
    it('should distribute heights evenly across columns', () => {
      // 6 cards of equal height across 3 columns → balanced
      const heights = [100, 100, 100, 100, 100, 100];
      const result = computeGreedyColumnHeights(heights, 3, 10);
      expect(result).toEqual([220, 220, 220]);
    });

    it('should place each card in shortest column', () => {
      // Heights: 300, 100, 200, 150 across 2 columns, gap=10
      // Card 0 (300) → col 0: 310. Card 1 (100) → col 1: 110.
      // Card 2 (200) → col 1: 320. Card 3 (150) → col 0: 470.
      const heights = [300, 100, 200, 150];
      const result = computeGreedyColumnHeights(heights, 2, 10);
      expect(result).toEqual([470, 320]);
    });

    it('should handle single column', () => {
      const heights = [100, 200, 150];
      const result = computeGreedyColumnHeights(heights, 1, 10);
      // Each card adds height+gap: (100+10)+(200+10)+(150+10) = 480
      expect(result).toEqual([480]);
    });

    it('should handle empty heights', () => {
      const result = computeGreedyColumnHeights([], 3, 10);
      expect(result).toEqual([0, 0, 0]);
    });
  });

  describe('shouldRebalance (stable vs greedy imbalance threshold)', () => {
    const gap = 8;
    const columns = 3;

    function computeImbalance(
      stableHeights: number[],
      columnAssignments: number[]
    ): { stableRange: number; greedyRange: number; shouldUseGreedy: boolean } {
      // Stable: place cards into assigned columns
      const stableCols = new Array(columns).fill(0) as number[];
      for (let i = 0; i < stableHeights.length; i++) {
        stableCols[columnAssignments[i]] += stableHeights[i] + gap;
      }
      const stableRange = Math.max(...stableCols) - Math.min(...stableCols);

      const greedyCols = computeGreedyColumnHeights(
        stableHeights,
        columns,
        gap
      );
      const greedyRange = Math.max(...greedyCols) - Math.min(...greedyCols);

      return {
        stableRange,
        greedyRange,
        shouldUseGreedy: shouldRebalance(stableCols, greedyCols, gap),
      };
    }

    it('should NOT trigger greedy when stable matches greedy assignment', () => {
      // Round-robin matches greedy for equal heights — ranges identical
      const heights = [100, 100, 100, 100, 100, 100];
      const assignments = [0, 1, 2, 0, 1, 2];
      const { stableRange, greedyRange, shouldUseGreedy } = computeImbalance(
        heights,
        assignments
      );
      expect(stableRange).toBe(greedyRange);
      expect(shouldUseGreedy).toBe(false);
    });

    it('should NOT trigger greedy when the ratio is exceeded but the absolute delta is not', () => {
      const heights = [100, 100, 100, 100, 60, 60];
      const assignments = [0, 0, 1, 1, 2, 2];
      const { stableRange, greedyRange, shouldUseGreedy } = computeImbalance(
        heights,
        assignments
      );
      expect(stableRange).toBeGreaterThan(greedyRange * IMBALANCE_RATIO);
      expect(stableRange - greedyRange).toBeLessThanOrEqual(
        gap * IMBALANCE_MIN_GAPS
      );
      expect(shouldUseGreedy).toBe(false);
    });

    it('should NOT trigger greedy when the absolute delta is exceeded but the ratio is not', () => {
      // One very tall card dominates greedy's range too, so the ratio stays low
      const heights = [500, 100, 100];
      const assignments = [0, 1, 1];
      const { stableRange, greedyRange, shouldUseGreedy } = computeImbalance(
        heights,
        assignments
      );
      expect(stableRange).toBeLessThanOrEqual(greedyRange * IMBALANCE_RATIO);
      expect(stableRange - greedyRange).toBeGreaterThan(
        gap * IMBALANCE_MIN_GAPS
      );
      expect(shouldUseGreedy).toBe(false);
    });

    it('should trigger greedy when stable assignment creates severe imbalance', () => {
      // All tall cards assigned to column 0, short cards to 1 and 2
      const heights = [300, 300, 50, 300, 50, 50];
      const assignments = [0, 0, 1, 0, 1, 2];
      const { stableRange, greedyRange, shouldUseGreedy } = computeImbalance(
        heights,
        assignments
      );
      // Stable piles 3×300 in col0 vs 2×50 in col1 — massive imbalance
      expect(stableRange).toBeGreaterThan(greedyRange * IMBALANCE_RATIO);
      expect(stableRange - greedyRange).toBeGreaterThan(
        gap * IMBALANCE_MIN_GAPS
      );
      expect(shouldUseGreedy).toBe(true);
    });
  });

  describe('computeSyntheticGroupOffsets', () => {
    it('should shift subsequent groups by cumulative height deltas', () => {
      const keys = ['a', 'b', 'c'];
      const cached = new Map([
        ['a', 0],
        ['b', 100],
        ['c', 300],
      ]);
      const oldH = new Map([
        ['a', 100],
        ['b', 200],
        ['c', 150],
      ]);
      // Group a grew by 20, group b shrank by 50
      const newH = new Map([
        ['a', 120],
        ['b', 150],
        ['c', 150],
      ]);

      const result = computeSyntheticGroupOffsets(keys, cached, oldH, newH);

      expect(result).not.toBeNull();
      expect(result!.get('a')).toBe(0); // First group: no shift
      expect(result!.get('b')).toBe(120); // 100 + 20 (a's delta)
      expect(result!.get('c')).toBe(270); // 300 + (20 - 50) = 270
    });

    it('should return null when cached offsets are empty', () => {
      const result = computeSyntheticGroupOffsets(
        ['a'],
        new Map(),
        new Map([['a', 100]]),
        new Map([['a', 120]])
      );
      expect(result).toBeNull();
    });

    it('should return null when a group key has no cached offset', () => {
      const result = computeSyntheticGroupOffsets(
        ['a', 'b'],
        new Map([['a', 0]]), // 'b' missing
        new Map([
          ['a', 100],
          ['b', 200],
        ]),
        new Map([
          ['a', 120],
          ['b', 200],
        ])
      );
      expect(result).toBeNull();
    });

    it('should not mutate cached offsets on bail', () => {
      const cached = new Map([['a', 0]]);
      computeSyntheticGroupOffsets(
        ['a', 'unknown'],
        cached,
        new Map([['a', 100]]),
        new Map([['a', 120]])
      );
      expect(cached.get('a')).toBe(0); // Unchanged
    });

    it('should handle single group (ungrouped mode)', () => {
      const cached = new Map([[undefined, 12]]);
      const result = computeSyntheticGroupOffsets(
        [undefined],
        cached,
        new Map([[undefined, 500]]),
        new Map([[undefined, 600]])
      );
      expect(result).not.toBeNull();
      expect(result!.get(undefined)).toBe(12); // Single group — no shift
    });

    it('should return unchanged offsets when heights did not change', () => {
      const cached = new Map([
        ['a', 0],
        ['b', 100],
        ['c', 300],
      ]);
      const heights = new Map([
        ['a', 100],
        ['b', 200],
        ['c', 150],
      ]);

      const result = computeSyntheticGroupOffsets(
        ['a', 'b', 'c'],
        cached,
        heights,
        heights // Same old and new
      );

      expect(result).not.toBeNull();
      expect(result!.get('a')).toBe(0);
      expect(result!.get('b')).toBe(100);
      expect(result!.get('c')).toBe(300);
    });

    it('should default missing heights to 0', () => {
      const cached = new Map([
        ['a', 0],
        ['b', 50],
      ]);
      // oldH missing 'a', newH missing 'b' — both default to 0
      const result = computeSyntheticGroupOffsets(
        ['a', 'b'],
        cached,
        new Map([['b', 100]]),
        new Map([['a', 80]])
      );
      expect(result).not.toBeNull();
      // a: 0 + 0 = 0. delta for a: 80 - 0 = 80
      // b: 50 + 80 = 130
      expect(result!.get('a')).toBe(0);
      expect(result!.get('b')).toBe(130);
    });
  });

  describe('calculateMasonryDimensions — degenerate widths', () => {
    it('clamps cardWidth to 0 when the container is narrower than the gaps', () => {
      // 2 columns × 16px gap needs 16px between columns; a 10px container
      // makes the raw per-column width negative
      const { columns, cardWidth } = calculateMasonryDimensions({
        containerWidth: 10,
        cardSize: 200,
        minColumns: 2,
        gap: 16,
      });
      expect(columns).toBe(2);
      expect(cardWidth).toBe(0);
    });
  });

  describe('computeSyntheticGroupOffsets — key order precondition', () => {
    it('produces stacking-order deltas ONLY when keys arrive in visual order', () => {
      // Caller invariant (updateGroupOffsetsSynthetic): groupKeys MUST iterate
      // in visual stacking order. Reversed keys mis-assign the cumulative
      // delta — pinned here so the contract stays visible.
      const cached = new Map([
        ['top', 0],
        ['bottom', 100],
      ]);
      const oldH = new Map([
        ['top', 90],
        ['bottom', 50],
      ]);
      const newH = new Map([
        ['top', 140], // top grew 50px — bottom must shift down by 50
        ['bottom', 50],
      ]);
      const correct = computeSyntheticGroupOffsets(
        ['top', 'bottom'],
        cached,
        oldH,
        newH
      );
      expect(correct!.get('bottom')).toBe(150);
      const reversed = computeSyntheticGroupOffsets(
        ['bottom', 'top'],
        cached,
        oldH,
        newH
      );
      // Wrong order: bottom sees no delta and top absorbs bottom's zero delta
      expect(reversed!.get('bottom')).toBe(100);
      expect(reversed!.get('top')).toBe(0);
    });
  });

  describe('assignBalancedTail', () => {
    // Mirrors the module's mid-well definition so fixtures assert in the same terms
    const countMidWells = (bottoms: number[], median: number): number => {
      const threshold = TAIL_WELL_RATIO * median;
      let wells = 0;
      for (let i = 1; i < bottoms.length - 1; i++) {
        if (
          bottoms[i] + threshold < bottoms[i - 1] &&
          bottoms[i] + threshold < bottoms[i + 1]
        ) {
          wells++;
        }
      }
      return wells;
    };

    const bottomsFor = (
      columnHeights: number[],
      tailHeights: number[],
      gap: number,
      assignment: number[]
    ): number[] => {
      const bottoms = [...columnHeights];
      assignment.forEach((column, i) => {
        bottoms[column] += tailHeights[i] + gap;
      });
      return bottoms;
    };

    it('eliminates a card-scale mid-well left behind by greedy placement', () => {
      // Greedy takes the tail in order: the 800 lands on col0, the 100 drops into
      // col1 and leaves it a card-scale gap below both neighbors
      const columnHeights = [500, 800, 900];
      const tailHeights = [800, 100, 300];
      const median = 300;
      expect(countMidWells([1308, 908, 1208], median)).toBe(1);

      const assignment = assignBalancedTail(
        columnHeights,
        tailHeights,
        8,
        median
      );
      expect(assignment).toEqual([0, 2, 1]);

      const bottoms = bottomsFor(columnHeights, tailHeights, 8, assignment!);
      expect(bottoms).toEqual([1308, 1108, 1008]);
      expect(countMidWells(bottoms, median)).toBe(0);
      // Flatter than greedy's 400px spread into the bargain
      expect(Math.max(...bottoms) - Math.min(...bottoms)).toBe(300);
    });

    it('picks the minimum-spread arrangement among zero-well candidates', () => {
      // Heads descend by 200 while the tail heights descend by 200 in the opposite
      // direction, so exactly one pairing levels every column — and it is the LAST
      // permutation enumerated, which no first-candidate shortcut would reach
      const columnHeights = [1000, 800, 600, 400];
      const tailHeights = [700, 500, 300, 100];

      const assignment = assignBalancedTail(columnHeights, tailHeights, 0, 400);
      expect(assignment).toEqual([3, 2, 1, 0]);
      expect(bottomsFor(columnHeights, tailHeights, 0, assignment!)).toEqual([
        1100, 1100, 1100, 1100,
      ]);
    });

    it('breaks a wells-and-spread tie on ascending steps', () => {
      // Empty columns and heights {100, 100, 300}: every arrangement is zero wells
      // at 200px spread, so only the step count separates them
      const columnHeights = [0, 0, 0];
      const tailHeights = [100, 100, 300];

      const tied = bottomsFor(columnHeights, tailHeights, 0, [0, 1, 2]);
      expect(tied).toEqual([100, 100, 300]);
      expect(countMidWells(tied, 100)).toBe(0);
      expect(Math.max(...tied) - Math.min(...tied)).toBe(200);

      const assignment = assignBalancedTail(columnHeights, tailHeights, 0, 100);
      // The tall card leads, giving the only edge with no ascending step
      expect(assignment).toEqual([1, 2, 0]);
      expect(bottomsFor(columnHeights, tailHeights, 0, assignment!)).toEqual([
        300, 100, 100,
      ]);
    });

    it('stacks the whole tail into a deep hole when that is the flattest edge (exhaustive tier)', () => {
      // col1's hole is 1000px deep — three cards stacked into it leave a 100px
      // spread, while one-per-column cannot get within 1000px of that
      const assignment = assignBalancedTail(
        [1000, 0, 1000],
        [100, 400, 400],
        0,
        400
      );
      expect(assignment).toEqual([1, 1, 1]);
      expect(
        bottomsFor([1000, 0, 1000], [100, 400, 400], 0, assignment!)
      ).toEqual([1000, 900, 1000]);
    });

    it('stacks tail cards when one-per-column cannot approach the flat edge (note-60 case)', () => {
      // Deep hole in col1: any one-per-column deal leaves col1 at most 500 vs
      // 1000+ everywhere else (spread >= 520); stacking the tail into the hole
      // flattens to <= 100
      const columnHeights = [1000, 0, 1000, 1000];
      const tailHeights = [500, 480, 30, 20];
      const assignment = assignBalancedTail(columnHeights, tailHeights, 0, 400);
      expect(assignment).not.toBeNull();
      const bottoms = bottomsFor(columnHeights, tailHeights, 0, assignment!);
      expect(Math.max(...bottoms) - Math.min(...bottoms)).toBeLessThanOrEqual(
        100
      );
      // Some column received multiple tail cards — the one-per-column constraint is gone
      const counts = new Array(columnHeights.length).fill(0) as number[];
      assignment!.forEach((c) => counts[c]++);
      expect(Math.max(...counts)).toBeGreaterThan(1);
    });

    it('returns null in the permutation tier when stacking beats every permutation (7 columns)', () => {
      // Same deep-hole shape at 7 columns, where the exhaustive tier is off:
      // one-per-column cannot approach the stacked spread, so the guard fires
      const columnHeights = [1000, 0, 1000, 1000, 1000, 1000, 1000];
      const tailHeights = [100, 400, 400, 30, 30, 30, 30];
      expect(assignBalancedTail(columnHeights, tailHeights, 0, 400)).toBe(null);
    });

    it('returns null when the tail size does not match the column count', () => {
      expect(assignBalancedTail([100, 200, 300], [50, 50], 8, 300)).toBe(null);
    });

    it('returns null for a single column', () => {
      expect(assignBalancedTail([100], [50], 8, 300)).toBe(null);
    });

    it('returns null above the brute-force column ceiling', () => {
      // Descending heads against descending tail heights: exactly one pairing
      // levels every column, so the search has an unmistakable answer to find
      const columnHeights = [1200, 1000, 800, 600, 400, 200, 0];
      const tailHeights = [1300, 1100, 900, 700, 500, 300, 100];
      expect(columnHeights).toHaveLength(MAX_TAIL_PERMUTATION_COLUMNS);

      // The ceiling itself still runs
      expect(assignBalancedTail(columnHeights, tailHeights, 0, 400)).toEqual([
        6, 5, 4, 3, 2, 1, 0,
      ]);
      // One column more and the pass bails rather than enumerating 40,320 candidates
      expect(
        assignBalancedTail(
          [1400, ...columnHeights],
          [1500, ...tailHeights],
          0,
          400
        )
      ).toBe(null);
    });

    it('packs a lone last card left in reading order when a column is only pixels shorter', () => {
      // col1 is 2px short of col0, so strict greedy fills it first and leaves the lone last card in the middle column
      expect(
        assignBalancedTail([1732, 1730, 2000], [260, 260, 260], 8, 260)
      ).toEqual([0, 1, 0]);
    });

    it('keeps the reading-order tail across near-tied columns (resize repro)', () => {
      expect(
        assignBalancedTail(
          [3484, 3216, 3484, 3216, 3216],
          [260, 260, 260, 260, 260],
          8,
          260
        )
      ).toEqual([1, 3, 4, 0, 1]);
    });

    it('fills near-tied columns left to right on a scrambled resize frame', () => {
      // col3 is 1px short of the rest, which strict greedy would fill first
      expect(
        assignBalancedTail(
          [2522, 2522, 2773, 2521, 2522, 2522],
          [244, 244, 244, 244, 244, 244],
          8,
          244
        )
      ).toEqual([0, 1, 3, 4, 5, 0]);
    });
  });

  describe('assignMasonryColumns', () => {
    // The calculateMasonryLayout balanced-tail fixture: 4 columns of 200px, no gap
    const heights = [300, 500, 900, 500, 400, 800, 800, 600];

    it.each([true, false])(
      'matches calculateMasonryLayout column assignments (balancedTail %s)',
      (balancedTail) => {
        const layout = calculateMasonryLayout({
          containerWidth: 800,
          cardSize: 200,
          minColumns: 1,
          gap: 0,
          count: heights.length,
          heights,
          balancedTail,
        });
        expect(layout.columns).toBe(4);

        expect(
          assignMasonryColumns({ heights, columns: 4, gap: 0, balancedTail })
        ).toEqual(layout.columnAssignments);
      }
    );
  });

  describe('calculateMasonryLayout — balanced tail', () => {
    // 800px container, 200px cards, no gap → 4 columns of exactly 200px
    const grid = {
      containerWidth: 800,
      cardSize: 200,
      minColumns: 1,
      gap: 0,
    };
    // First four cards seed one column each; the last four are the tail
    const heights = [300, 500, 900, 500, 400, 800, 800, 600];

    it('matches plain greedy when the flag is off or omitted', () => {
      const omitted = calculateMasonryLayout({
        ...grid,
        count: heights.length,
        heights,
      });
      const off = calculateMasonryLayout({
        ...grid,
        count: heights.length,
        heights,
        balancedTail: false,
      });

      expect(omitted.columnAssignments).toEqual([0, 1, 2, 3, 0, 1, 3, 0]);
      expect(omitted.columnHeights).toEqual([1300, 1300, 900, 1300]);
      expect(off).toEqual(omitted);
    });

    it('reassigns the final row for a flatter bottom edge when the flag is on', () => {
      const result = calculateMasonryLayout({
        ...grid,
        count: heights.length,
        heights,
        balancedTail: true,
      });

      // Head placements are untouched; every column takes exactly one tail card
      expect(result.columnAssignments).toEqual([0, 1, 2, 3, 2, 0, 1, 3]);
      expect(result.columnHeights).toEqual([1100, 1300, 1300, 1100]);
      // Greedy's 400px spread halves, and the col2 hole is gone
      expect(
        Math.max(...result.columnHeights) - Math.min(...result.columnHeights)
      ).toBe(200);
      expect(result.containerHeight).toBe(1300);
      // Positions follow the assigned columns
      expect(result.positions[4]).toEqual({ left: 400, top: 900 });
      expect(result.positions[5]).toEqual({ left: 0, top: 300 });
    });

    it('keeps plain greedy when the card count does not exceed the column count', () => {
      const shortRun = [300, 500, 900, 500];
      const on = calculateMasonryLayout({
        ...grid,
        count: shortRun.length,
        heights: shortRun,
        balancedTail: true,
      });
      const off = calculateMasonryLayout({
        ...grid,
        count: shortRun.length,
        heights: shortRun,
        balancedTail: false,
      });

      expect(on.columnAssignments).toEqual([0, 1, 2, 3]);
      expect(on).toEqual(off);
    });
  });

  describe('calculateIncrementalMasonryLayout — balanced tail', () => {
    it('levels the bottom edge of the merged result on the final slice', () => {
      const head = calculateMasonryLayout({
        containerWidth: 800,
        cardSize: 200,
        minColumns: 1,
        gap: 0,
        count: 4,
        heights: [300, 500, 900, 500],
      });
      expect(head.columnHeights).toEqual([300, 500, 900, 500]);

      const sliceHeights = [200, 200, 400, 800, 800, 600];
      const newCards = sliceHeights.map(() => document.createElement('div'));
      const appended = calculateIncrementalMasonryLayout({
        newCards,
        columnHeights: head.columnHeights,
        containerWidth: head.containerWidth,
        cardWidth: head.cardWidth,
        columns: head.columns,
        gap: 0,
        heights: sliceHeights,
        balancedTail: true,
      });

      // The slice's first two cards deepen col0 greedily; its last four take one
      // column each and land dead level
      expect(appended.columnAssignments).toEqual([0, 0, 2, 1, 3, 0]);
      expect(appended.columnHeights).toEqual([1300, 1300, 1300, 1300]);

      const merged = mergeIncrementalResult(head, appended);
      expect(merged.columnAssignments).toEqual([0, 1, 2, 3, 0, 0, 2, 1, 3, 0]);
      expect(merged.containerHeight).toBe(1300);
    });
  });

  describe('isFixedHeightForMasonry', () => {
    it.each(['grid', 'masonry', 'both', 'none'] as const)(
      'should return true for crop whatever Trim letterbox bars says (%s)',
      (trimBars) => {
        expect(isFixedHeightForMasonry(trimBars, 'crop')).toBe(true);
      }
    );

    // The setting names the views that trim, so one leaving Masonry out keeps the full slider height there
    it.each(['grid', 'none'] as const)(
      'should return true for contain when trimming is off for Masonry (%s)',
      (trimBars) => {
        expect(isFixedHeightForMasonry(trimBars, 'contain')).toBe(true);
      }
    );

    it.each(['masonry', 'both'] as const)(
      'should return false for contain when trimming is on for Masonry (%s)',
      (trimBars) => {
        expect(isFixedHeightForMasonry(trimBars, 'contain')).toBe(false);
      }
    );
  });
});
