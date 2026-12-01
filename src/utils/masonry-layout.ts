/**
 * Masonry layout logic
 * Pure positioning calculations - no DOM manipulation
 */

import type { ViewScopePreset } from '../types';
import { median } from './median';
import { viewScopeIncludes } from './view-scope';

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

// Full assignment enumeration is columns^columns (6^6 = 46,656 — ~0.9ms per group in the Electron renderer, paid once per group per full layout or column-count change); 7^7 = 823k extrapolates to ~440ms cold-JIT (measured 2.7ms per 5k candidates) — a visible hitch on the ultrawide panes where 7 columns actually occurs — so 7 falls back to one-per-column permutations
export const MAX_TAIL_EXHAUSTIVE_COLUMNS = 6;
/** Fraction of the median card height at which a hole reads as a vacant card slot — the justified-gallery widow threshold. */
export const TAIL_WELL_RATIO = 0.75;

/** Interior columns ending a card-scale gap above BOTH neighbors — the vacant slot the tail pass exists to eliminate. */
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

/**
 * Assign the final `columns` cards to columns for a level bottom edge. Returns the column index for each tail card, or null when the pass does not apply (tail size mismatch, single column, above the brute-force ceiling, or plain greedy wins outright).
 *
 * Selection is deterministic: fewest card-scale mid-wells, then any spread within `TAIL_EDGE_SLACK_PX` of the minimum, then fewest ascending steps, with the reading-order tail winning ties and the first candidate enumerated otherwise. The exhaustive tier (up to `MAX_TAIL_EXHAUSTIVE_COLUMNS`) enumerates any-column assignments; the permutation tier enumerates one card per column, where the reading-order tail is kept only if it uses each column once.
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

  // Reading-order tail: each card in turn into the leftmost column within slack of the shortest, so near-tied columns fill left to right and the last row reads in card order
  const readingOrder = new Array(columns).fill(0) as number[];
  const readingBottoms = [...columnHeights];
  const columnUsed = new Array(columns).fill(false) as boolean[];
  let readingOrderOnePerColumn = true;
  for (let cardIndex = 0; cardIndex < columns; cardIndex++) {
    const reach = Math.min(...readingBottoms) + TAIL_EDGE_SLACK_PX;
    let column = 0;
    while (readingBottoms[column] > reach) column++;
    readingOrder[cardIndex] = column;
    if (columnUsed[column]) readingOrderOnePerColumn = false;
    columnUsed[column] = true;
    readingBottoms[column] += tailHeights[cardIndex] + gap;
  }
  const readingOrderInSpace = exhaustive || readingOrderOnePerColumn;
  const readingOrderWells = countMidWells(readingBottoms, wellThreshold);
  const readingOrderSpread = spreadOf(readingBottoms);
  const readingOrderSteps = countAscendingSteps(readingBottoms);

  // Seeding from the reading-order tail lets the buffer skip candidates it already beats
  let minWells = readingOrderInSpace ? readingOrderWells : Infinity;
  let minSpread = readingOrderInSpace ? readingOrderSpread : Infinity;

  // Candidates near the running minimum, filtered against the final minimum after the search; each assignment is encoded as Σ column × columns^cardIndex
  const bufferedCodes: number[] = [];
  const bufferedWells: number[] = [];
  const bufferedSpreads: number[] = [];
  const bufferedSteps: number[] = [];

  const bottoms = [...columnHeights];
  const taken = new Array(columns).fill(false) as boolean[];

  const search = (cardIndex: number, code: number, weight: number): void => {
    if (cardIndex === columns) {
      const wells = countMidWells(bottoms, wellThreshold);
      if (wells > minWells) return;
      const spread = spreadOf(bottoms);
      if (wells < minWells || spread < minSpread) {
        minWells = wells;
        minSpread = spread;
      }
      if (spread <= minSpread + TAIL_EDGE_SLACK_PX) {
        bufferedCodes.push(code);
        bufferedWells.push(wells);
        bufferedSpreads.push(spread);
        bufferedSteps.push(countAscendingSteps(bottoms));
      }
      return;
    }
    for (let column = 0; column < columns; column++) {
      if (!exhaustive) {
        if (taken[column]) continue;
        taken[column] = true;
      }
      bottoms[column] += tailHeights[cardIndex] + gap;
      search(cardIndex + 1, code + column * weight, weight * columns);
      bottoms[column] -= tailHeights[cardIndex] + gap;
      if (!exhaustive) taken[column] = false;
    }
  };
  search(0, 0, 1);

  // Steps decide among spreads up to TAIL_EDGE_SLACK_PX apart, which read as equally level
  let chosen = -1;
  for (let i = 0; i < bufferedCodes.length; i++) {
    if (
      bufferedWells[i] !== minWells ||
      bufferedSpreads[i] > minSpread + TAIL_EDGE_SLACK_PX
    ) {
      continue;
    }
    if (chosen === -1 || bufferedSteps[i] < bufferedSteps[chosen]) chosen = i;
  }
  const readingOrderQualifies =
    readingOrderInSpace &&
    readingOrderWells === minWells &&
    readingOrderSpread <= minSpread + TAIL_EDGE_SLACK_PX;

  let assignment: number[];
  let chosenSpread: number;
  if (
    readingOrderQualifies &&
    (chosen === -1 || readingOrderSteps <= bufferedSteps[chosen])
  ) {
    assignment = readingOrder;
    chosenSpread = readingOrderSpread;
  } else if (chosen !== -1) {
    assignment = new Array(columns).fill(0) as number[];
    let code = bufferedCodes[chosen];
    for (let cardIndex = 0; cardIndex < columns; cardIndex++) {
      assignment[cardIndex] = code % columns;
      code = Math.floor(code / columns);
    }
    chosenSpread = bufferedSpreads[chosen];
  } else {
    return null;
  }

  // Permutation tier only: a strict tail that stacks two cards in one column is outside the one-per-column space and can win — the exhaustive tier contains every greedy outcome, so the guard cannot fire there
  if (!exhaustive) {
    const strictBottoms = [...columnHeights];
    for (const tailHeight of tailHeights) {
      strictBottoms[findShortestColumn(strictBottoms)] += tailHeight + gap;
    }
    if (
      chosenSpread - spreadOf(strictBottoms) > TAIL_EDGE_SLACK_PX &&
      countMidWells(strictBottoms, wellThreshold) <= minWells
    ) {
      return null;
    }
  }

  return assignment;
}

/** Where `placeCards` put each card: its position, and the column it went to. */
interface CardPlacement {
  positions: MasonryPosition[];
  columnAssignments: number[];
}

/**
 * Place the first `count` cards onto `columnHeights`, advancing it in place: each card into the shortest column, or, at end of data, the last `columns` cards by `assignBalancedTail`'s exhaustive assignment. The one placement loop behind the full and incremental layouts and the resize frame's column assignment (`assignMasonryColumns`).
 *
 * `columns` sizes the tail, while `assignBalancedTail` sizes its search by `columnHeights.length` — kept apart so a caller whose two disagree falls back to greedy.
 */
function placeCards(params: {
  heights: readonly number[];
  count: number;
  columnHeights: number[];
  columns: number;
  cardWidth: number;
  gap: number;
  balancedTail: boolean | undefined;
}): CardPlacement {
  const { heights, count, columnHeights, columns, cardWidth, gap } = params;
  const positions: MasonryPosition[] = [];
  const columnAssignments: number[] = [];
  const place = (index: number, column: number): void => {
    positions.push({
      left: column * (cardWidth + gap),
      top: columnHeights[column],
    });
    columnAssignments.push(column);
    columnHeights[column] += heights[index] + gap;
  };

  // `count <= columns` has no head to seed the tail pass, so it stays plain greedy
  const tailStart =
    params.balancedTail && count > columns ? count - columns : count;

  for (let index = 0; index < tailStart; index++) {
    place(index, findShortestColumn(columnHeights));
  }

  // Null assignment (pass not applicable, or greedy wins) falls through to greedy for the tail too
  const tailAssignment =
    tailStart < count
      ? assignBalancedTail(
          columnHeights,
          heights.slice(tailStart, count),
          gap,
          median(heights)
        )
      : null;

  for (let index = tailStart; index < count; index++) {
    place(
      index,
      tailAssignment
        ? tailAssignment[index - tailStart]
        : findShortestColumn(columnHeights)
    );
  }

  return { positions, columnAssignments };
}

/** Column for each card under greedy placement, the last `columns` balanced at end of data — for callers that write positions themselves. */
export function assignMasonryColumns(params: {
  heights: readonly number[];
  columns: number;
  gap: number;
  balancedTail: boolean;
}): number[] {
  const { heights, columns, gap, balancedTail } = params;
  return placeCards({
    heights,
    count: heights.length,
    columnHeights: new Array(columns).fill(0) as number[],
    columns,
    cardWidth: 0,
    gap,
    balancedTail,
  }).columnAssignments;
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

  const columnHeights: number[] = new Array(columns).fill(0) as number[];
  // At end of data the last `columns` cards get an exhaustive assignment instead of greedy placement
  const { positions, columnAssignments } = placeCards({
    heights,
    count,
    columnHeights,
    columns,
    cardWidth,
    gap,
    balancedTail: params.balancedTail,
  });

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

  // Use pre-measured heights if provided and valid, otherwise batch read
  const heights =
    preHeights && preHeights.length === newCards.length
      ? preHeights
      : newCards.map((card) => card.offsetHeight);

  // Cloned so the previous result's column heights stay as they were
  const columnHeights = [...prevColumnHeights];
  // Terminal slice: its last `columns` cards close the view, seeded by the prior columns' heights. A final slice no larger than the column count keeps the plain greedy edge — accepted limitation
  const { positions, columnAssignments } = placeCards({
    heights,
    count: newCards.length,
    columnHeights,
    columns,
    cardWidth,
    gap,
    balancedTail: params.balancedTail,
  });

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
 * @param trimBars - The Trim letterbox bars setting (`trimLetterboxBars`), which covers and posters share.
 */
export function isFixedHeightForMasonry(
  trimBars: ViewScopePreset,
  imageFit: 'crop' | 'contain'
): boolean {
  if (imageFit === 'crop') return true;
  return !viewScopeIncludes(trimBars, 'masonry');
}
