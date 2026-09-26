/**
 * Masonry layout logic
 * Pure positioning calculations - no DOM manipulation
 */

import type { ViewScopePreset } from '../types';

export interface MasonryPosition {
  left: number;
  top: number;
}

export interface MasonryLayoutParams {
  cards?: HTMLElement[]; // Card elements for the DOM-read height fallback — heights is required when absent
  count: number; // Number of cards to lay out
  containerWidth: number;
  cardSize: number; // Represents minimum width; actual width may be larger to fill space
  minColumns: number;
  gap: number;
  heights?: number[]; // Pre-measured heights — all production callers provide them; the DOM-read fallback is a safety net
  balancedTail?: boolean; // End of data reached — the last row of cards may be reassigned for a flat bottom edge
}

export interface IncrementalMasonryParams {
  newCards: HTMLElement[];
  columnHeights: number[]; // From previous layout result
  containerWidth: number; // For result continuity
  cardWidth: number;
  columns: number;
  gap: number;
  heights?: number[]; // Optional pre-measured heights to avoid reflows
  balancedTail?: boolean; // End of data reached — the last row of cards may be reassigned for a flat bottom edge
}

export interface MasonryLayoutResult {
  positions: MasonryPosition[];
  columnHeights: number[];
  containerHeight: number;
  containerWidth: number;
  cardWidth: number;
  columns: number;
  heights?: number[]; // Card heights used in this layout
  measuredAtCardWidth?: number; // cardWidth when heights were DOM-measured (not scaled)
  columnAssignments: number[]; // Column index for each card — authoritative source during stable resize
}

/**
 * Calculate grid dimensions (columns and card width) without measuring heights
 * Used to pre-set card widths before height measurement
 */
export function calculateMasonryDimensions(params: {
  containerWidth: number;
  cardSize: number;
  minColumns: number;
  gap: number;
}): { columns: number; cardWidth: number } {
  // Validate inputs - clamp negative values to 0
  const containerWidth = Math.max(0, params.containerWidth);
  const cardSize = Math.max(0, params.cardSize);
  const minColumns = Math.max(1, params.minColumns);
  const gap = Math.max(0, params.gap);

  const columns = Math.max(
    minColumns,
    Math.floor((containerWidth + gap) / (cardSize + gap))
  );

  // Clamp: degenerate panes (narrower than the gaps alone) must not yield negative widths
  const cardWidth = Math.max(
    0,
    columns > 0
      ? (containerWidth - gap * (columns - 1)) / columns
      : containerWidth
  );

  return { columns, cardWidth };
}

/** Index of the shortest column — the greedy placement target. */
function findShortestColumn(columnHeights: number[]): number {
  let shortest = 0;
  let minHeight = columnHeights[0];
  for (let i = 1; i < columnHeights.length; i++) {
    if (columnHeights[i] < minHeight) {
      minHeight = columnHeights[i];
      shortest = i;
    }
  }
  return shortest;
}

// Subtract the trailing gap after the last row; guard empty columns; round to avoid float accumulation
function finalizeContainerHeight(columnHeights: number[], gap: number): number {
  const maxHeight = columnHeights.length > 0 ? Math.max(...columnHeights) : 0;
  return Math.round(maxHeight > 0 ? maxHeight - gap : 0);
}

/** Spreads and steps within this many pixels count as tied — sub-card differences do not read as an uneven edge. */
export const TAIL_EDGE_SLACK_PX = 20;
/** Brute-force ceiling: 7! = 5,040 candidates of O(columns) work. Wider edges only occur on ultrawide panes, where the bottom row does not read as a row anyway. */
export const MAX_TAIL_PERMUTATION_COLUMNS = 7;

// Full assignment enumeration is columns^columns (6^6 = 46,656 — sub-ms warm); 7^7 = 823k extrapolates to ~440ms cold-JIT (measured 2.7ms per 5k candidates) — a visible hitch on the ultrawide panes where 7 columns actually occurs — so 7 falls back to one-per-column permutations
export const MAX_TAIL_EXHAUSTIVE_COLUMNS = 6;
/** Fraction of the median card height at which a hole reads as a vacant card slot — the justified-gallery widow threshold. */
export const TAIL_WELL_RATIO = 0.75;

/** Interior columns ending a card-scale gap above BOTH neighbours — the vacant slot the tail pass exists to eliminate. */
function countMidWells(bottoms: number[], wellThreshold: number): number {
  let wells = 0;
  for (let i = 1; i < bottoms.length - 1; i++) {
    if (
      bottoms[i] + wellThreshold < bottoms[i - 1] &&
      bottoms[i] + wellThreshold < bottoms[i + 1]
    ) {
      wells++;
    }
  }
  return wells;
}

/** Vertical distance between the deepest and shallowest column bottom. */
function spreadOf(bottoms: number[]): number {
  return Math.max(...bottoms) - Math.min(...bottoms);
}

/** Left-to-right rises in the bottom edge — a descending edge reads as intentional flow, a rising one as broken. */
function countAscendingSteps(bottoms: number[]): number {
  let steps = 0;
  for (let i = 0; i < bottoms.length - 1; i++) {
    if (bottoms[i] + TAIL_EDGE_SLACK_PX < bottoms[i + 1]) steps++;
  }
  return steps;
}

/** Median over a copy — the input is the caller's live heights array and must not be reordered. */
function medianCardHeightOf(heights: number[]): number {
  if (heights.length === 0) return 0;
  const sorted = [...heights].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

/**
 * Assign the final `columns` cards one-per-column by exhaustive permutation search.
 * Returns the column index for each tail card, or null when the pass does not apply
 * (tail size mismatch, single column, above the brute-force ceiling, or plain greedy
 * wins outright). Selection is lexicographic with first-found winning every tie, so
 * the result is deterministic: fewest card-scale mid-wells, then minimum spread, then
 * fewest ascending steps.
 */
export function assignBalancedTail(
  columnHeights: number[],
  tailHeights: number[],
  gap: number,
  medianCardHeight: number
): number[] | null {
  const columns = columnHeights.length;
  if (
    columns < 2 ||
    columns > MAX_TAIL_PERMUTATION_COLUMNS ||
    tailHeights.length !== columns
  ) {
    return null;
  }

  const wellThreshold = TAIL_WELL_RATIO * medianCardHeight;
  // Any-column assignments beat one-per-column permutations (a tiny last card stacking onto the shallowest column is often the flattest edge) — permutations only where the exhaustive space explodes
  const exhaustive = columns <= MAX_TAIL_EXHAUSTIVE_COLUMNS;

  const bottoms = [...columnHeights];
  const taken = new Array(columns).fill(false) as boolean[];
  const candidate = new Array(columns).fill(0) as number[];

  let bestAssignment: number[] = [];
  let bestWells = Infinity;
  let bestSpread = Infinity;
  let bestSteps = Infinity;

  const consider = (): void => {
    const wells = countMidWells(bottoms, wellThreshold);
    if (wells > bestWells) return;
    const spread = spreadOf(bottoms);
    if (wells === bestWells && spread > bestSpread) return;
    const steps = countAscendingSteps(bottoms);
    // Ascending steps only break a tie — the reading-flow objective never overrides wells or spread
    if (wells === bestWells && spread === bestSpread && steps >= bestSteps) {
      return;
    }
    bestWells = wells;
    bestSpread = spread;
    bestSteps = steps;
    bestAssignment = candidate.slice();
  };

  const search = (cardIndex: number): void => {
    if (cardIndex === columns) {
      consider();
      return;
    }
    for (let column = 0; column < columns; column++) {
      if (!exhaustive) {
        if (taken[column]) continue;
        taken[column] = true;
      }
      candidate[cardIndex] = column;
      bottoms[column] += tailHeights[cardIndex] + gap;
      search(cardIndex + 1);
      bottoms[column] -= tailHeights[cardIndex] + gap;
      if (!exhaustive) taken[column] = false;
    }
  };
  search(0);

  if (bestAssignment.length === 0) return null;

  // Permutation tier only: a strict tail that stacks two cards in one column is outside the one-per-column space and can win — the exhaustive tier contains every greedy outcome, so the guard cannot fire there
  if (!exhaustive) {
    const strictBottoms = [...columnHeights];
    for (const tailHeight of tailHeights) {
      strictBottoms[findShortestColumn(strictBottoms)] += tailHeight + gap;
    }
    if (
      bestSpread - spreadOf(strictBottoms) > TAIL_EDGE_SLACK_PX &&
      countMidWells(strictBottoms, wellThreshold) <= bestWells
    ) {
      return null;
    }
  }

  return bestAssignment;
}

/**
 * Calculate masonry layout positions for cards
 * IMPORTANT: Cards should already have their width set via style.width
 * to ensure accurate height measurements (text wrapping depends on width)
 */
export function calculateMasonryLayout(
  params: MasonryLayoutParams
): MasonryLayoutResult {
  const { cards, count, heights: preHeights } = params;
  // Validate inputs - clamp negative values to 0 (calculateMasonryDimensions clamps its own inputs)
  const containerWidth = Math.max(0, params.containerWidth);
  const gap = Math.max(0, params.gap);
  const { columns, cardWidth } = calculateMasonryDimensions({
    containerWidth: params.containerWidth,
    cardSize: params.cardSize,
    minColumns: params.minColumns,
    gap: params.gap,
  });

  // Initialize column heights
  const columnHeights: number[] = new Array(columns).fill(0) as number[];
  const positions: MasonryPosition[] = [];
  const columnAssignments: number[] = [];

  // Use pre-measured heights if provided and valid (avoids reflow in grouped mode),
  // otherwise batch read all card heights in single pass
  const heights =
    preHeights && preHeights.length === count
      ? preHeights
      : cards
        ? cards.map((card) => card.offsetHeight)
        : null;
  // A heightless call without elements has nothing to measure — caller bug
  if (!heights) {
    throw new Error(
      'calculateMasonryLayout: heights (length === count) required when cards is absent'
    );
  }

  // At end of data the last `columns` cards get an exhaustive assignment instead of greedy placement; `count <= columns` has no head to seed the pass, so it stays plain greedy
  const tailStart =
    params.balancedTail && count > columns ? count - columns : count;

  for (let index = 0; index < tailStart; index++) {
    const shortestColumn = findShortestColumn(columnHeights);

    // Calculate position
    const left = shortestColumn * (cardWidth + gap);
    const top = columnHeights[shortestColumn];

    positions.push({ left, top });
    columnAssignments.push(shortestColumn);

    // Update column height using pre-measured height
    const cardHeight = heights[index];
    columnHeights[shortestColumn] += cardHeight + gap;
  }

  // Null assignment (pass not applicable, or greedy wins) falls through to greedy for the tail too
  const tailAssignment =
    tailStart < count
      ? assignBalancedTail(
          columnHeights,
          heights.slice(tailStart, count),
          gap,
          medianCardHeightOf(heights)
        )
      : null;

  for (let index = tailStart; index < count; index++) {
    const column = tailAssignment
      ? tailAssignment[index - tailStart]
      : findShortestColumn(columnHeights);

    const left = column * (cardWidth + gap);
    const top = columnHeights[column];

    positions.push({ left, top });
    columnAssignments.push(column);
    columnHeights[column] += heights[index] + gap;
  }

  const containerHeight = finalizeContainerHeight(columnHeights, gap);

  return {
    positions,
    columnHeights,
    containerHeight,
    containerWidth,
    cardWidth,
    columns,
    heights,
    columnAssignments,
  };
}

/**
 * Calculate incremental masonry layout for newly appended cards
 * Continues from previous column heights - existing cards don't move
 */
export function calculateIncrementalMasonryLayout(
  params: IncrementalMasonryParams
): MasonryLayoutResult {
  const {
    newCards,
    columnHeights: prevColumnHeights,
    containerWidth,
    cardWidth,
    columns,
    gap,
    heights: preHeights,
  } = params;

  // Clone column heights to avoid mutating previous state
  const columnHeights = [...prevColumnHeights];
  const positions: MasonryPosition[] = [];
  const columnAssignments: number[] = [];

  // Use pre-measured heights if provided and valid, otherwise batch read
  const heights =
    preHeights && preHeights.length === newCards.length
      ? preHeights
      : newCards.map((card) => card.offsetHeight);

  // Terminal slice: its last `columns` cards close the view, seeded by the prior columns' heights. A final slice no larger than the column count keeps the plain greedy edge — accepted limitation
  const tailStart =
    params.balancedTail && newCards.length > columns
      ? newCards.length - columns
      : newCards.length;

  for (let index = 0; index < tailStart; index++) {
    const shortestColumn = findShortestColumn(columnHeights);

    // Calculate position
    const left = shortestColumn * (cardWidth + gap);
    const top = columnHeights[shortestColumn];

    positions.push({ left, top });
    columnAssignments.push(shortestColumn);

    // Update column height
    const cardHeight = heights[index];
    columnHeights[shortestColumn] += cardHeight + gap;
  }

  // Null assignment (pass not applicable, or greedy wins) falls through to greedy for the tail too
  const tailAssignment =
    tailStart < newCards.length
      ? assignBalancedTail(
          columnHeights,
          heights.slice(tailStart, newCards.length),
          gap,
          medianCardHeightOf(heights)
        )
      : null;

  for (let index = tailStart; index < newCards.length; index++) {
    const column = tailAssignment
      ? tailAssignment[index - tailStart]
      : findShortestColumn(columnHeights);

    const left = column * (cardWidth + gap);
    const top = columnHeights[column];

    positions.push({ left, top });
    columnAssignments.push(column);
    columnHeights[column] += heights[index] + gap;
  }

  const containerHeight = finalizeContainerHeight(columnHeights, gap);

  return {
    positions,
    columnHeights,
    containerHeight,
    containerWidth,
    cardWidth,
    columns,
    heights,
    measuredAtCardWidth: cardWidth,
    columnAssignments,
  };
}

export interface StableRepositionParams {
  /** Updated heights (DOM-measured for mounted, proportional for unmounted) */
  newHeights: number[];
  columns: number;
  cardWidth: number;
  gap: number;
  /** Authoritative column assignments from prior layout */
  columnAssignments: number[];
}

/**
 * Reposition cards with stable column assignment — only vertical positions change.
 * Uses the stored column assignments directly.
 */
export function repositionWithStableColumns(params: StableRepositionParams): {
  positions: MasonryPosition[];
  containerHeight: number;
  columnHeights: number[];
  columnAssignments: number[];
} {
  const {
    newHeights,
    columns,
    cardWidth,
    gap,
    columnAssignments: priorCols,
  } = params;
  const columnHeights = new Array(columns).fill(0) as number[];
  const positions: MasonryPosition[] = [];
  const columnAssignments: number[] = [];

  const heightCount = Math.min(priorCols.length, newHeights.length);
  for (let i = 0; i < heightCount; i++) {
    // Authoritative: stored column index — immune to width/rounding changes; clamp absorbs column-count decreases
    const col = Math.min(priorCols[i], columns - 1);
    const left = col * (cardWidth + gap);
    const top = columnHeights[col];
    positions.push({ left, top });
    columnAssignments.push(col);
    columnHeights[col] += newHeights[i] + gap;
  }

  const containerHeight = finalizeContainerHeight(columnHeights, gap);

  return { positions, containerHeight, columnHeights, columnAssignments };
}

/**
 * Merge an incremental layout result onto the previous full result for a group.
 * Positions/heights/columnAssignments concatenate; scalar fields come from `next`.
 */
export function mergeIncrementalResult(
  prev: MasonryLayoutResult,
  next: MasonryLayoutResult
): MasonryLayoutResult {
  // Pad a heightless prev with zeros so heights stays index-aligned with positions — offset-indexed consumers (applyCardPositions, updateVirtualItemPositions) rely on shared indices
  const prevHeights =
    prev.heights ?? (new Array(prev.positions.length).fill(0) as number[]);
  return {
    ...next,
    positions: [...prev.positions, ...next.positions],
    heights: [...prevHeights, ...(next.heights ?? [])],
    columnAssignments: [...prev.columnAssignments, ...next.columnAssignments],
  };
}

/**
 * Compute greedy shortest-column heights without allocating positions.
 * Used to check if repositionWithStableColumns introduced excessive imbalance.
 */
export function computeGreedyColumnHeights(
  heights: number[],
  columns: number,
  gap: number
): number[] {
  const columnHeights = new Array(columns).fill(0) as number[];
  for (let i = 0; i < heights.length; i++) {
    columnHeights[findShortestColumn(columnHeights)] += heights[i] + gap;
  }
  return columnHeights;
}

// Stable-column imbalance thresholds — empirically tuned against grouped-batch column drift.
/** Greedy relayout triggers when the stable column-height range exceeds the greedy range by this ratio. */
export const IMBALANCE_RATIO = 1.5;
/** ...and by at least this many gap-widths in absolute terms. */
export const IMBALANCE_MIN_GAPS = 8;

/**
 * Whether stable column assignments are imbalanced enough to be worth
 * discarding for a fresh greedy layout. Both thresholds must be exceeded:
 * the ratio filters out near-equal layouts, the absolute delta filters out
 * cases too small for the user to notice.
 */
export function shouldRebalance(
  stableColumnHeights: number[],
  greedyColumnHeights: number[],
  gap: number
): boolean {
  const stableRange =
    Math.max(...stableColumnHeights) - Math.min(...stableColumnHeights);
  const greedyRange =
    Math.max(...greedyColumnHeights) - Math.min(...greedyColumnHeights);
  return (
    stableRange > greedyRange * IMBALANCE_RATIO &&
    stableRange - greedyRange > gap * IMBALANCE_MIN_GAPS
  );
}

/** Compute group offsets from cumulative container height deltas — zero DOM reads.
 *  Returns updated offsets map on success, or null if any group offset is unknown
 *  (caller should fall back to DOM-based offset computation). */
export function computeSyntheticGroupOffsets(
  groupKeys: Iterable<string | undefined>,
  cachedOffsets: ReadonlyMap<string | undefined, number>,
  oldContainerHeights: ReadonlyMap<string | undefined, number>,
  newContainerHeights: ReadonlyMap<string | undefined, number>
): Map<string | undefined, number> | null {
  if (cachedOffsets.size === 0) return null;
  const updated = new Map<string | undefined, number>();
  let cumulativeDelta = 0;
  for (const groupKey of groupKeys) {
    const oldOffset = cachedOffsets.get(groupKey);
    if (oldOffset === undefined) return null;
    updated.set(groupKey, oldOffset + cumulativeDelta);
    const oldH = oldContainerHeights.get(groupKey) ?? 0;
    const newH = newContainerHeights.get(groupKey) ?? 0;
    cumulativeDelta += newH - oldH;
  }
  return updated;
}

/**
 * Whether a Masonry cover or poster has a height known without waiting for the image to load.
 *
 * Crop has no trim gate — it renders at the slider ratio in every trim state, so it is always fixed. Contain needs the image unless trimming is off for Masonry, which is when the Trim letterbox bars setting names Grid alone or neither view; with trimming on, contain's height is min(actual aspect ratio, slider) and only the image reveals the actual ratio.
 *
 * @param trimBars - The format's Trim letterbox bars setting: `trimCoverBars` for covers, `trimPosterBars` for posters.
 */
export function isFixedHeightForMasonry(
  trimBars: ViewScopePreset,
  imageFit: 'crop' | 'contain'
): boolean {
  if (imageFit === 'crop') return true;
  return trimBars === 'grid' || trimBars === 'none';
}
