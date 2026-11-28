/**
 * Virtual scrolling for card views
 * Only renders cards within pane + buffer; unmounted cards are lightweight JS objects
 */

import type { BasesEntry } from 'obsidian';
import type { CardData, CardHandle } from './card-data';
import type { MountEstimateProfile } from '../types';
import {
  DIRECTION_ACCUM_THRESHOLD,
  EDGE_KEY_FILL_MS,
  SCROLL_INPUT_LEAD_MS,
  UNMEASURED_CARD_HEIGHT,
} from './constants';
import { median } from '../utils/median';

/** Each virtual item's permanent card parent in both card views; a card insert or removal inside it never schedules Chromium's container-wide sibling invalidation walk. */
export const CARD_SLOT_CLASS = 'dynamic-views-card-slot';

/** Lightweight representation of a card's position and data when unmounted */
export interface VirtualItem {
  /** Position in the flat card list (both views renumber it in rebuildGroupIndex) */
  index: number;
  /** X offset within group container */
  x: number;
  /** Y offset within group container */
  y: number;
  /** Card width */
  width: number;
  /** Current height (may be proportionally scaled or row-stretched for grid) */
  height: number;
  /** Height at original measurement width (or estimated height for unmounted items after resize) */
  measuredHeight: number;
  /** Card width when height was DOM-measured (not scaled) */
  measuredAtWidth: number;
  /** Height of scalable portion (top/bottom cover) at measurement width */
  scalableHeight: number;
  /** Height of fixed portion (header, properties, text preview) at measurement width */
  fixedHeight: number;
  /** Normalized card data for rendering */
  cardData: CardData;
  /** Bases entry for rendering */
  entry: BasesEntry;
  /** Column index (masonry: stable across same-column-count resize; grid: unused) */
  col: number;
  /** Group key (undefined for ungrouped) */
  groupKey: string | undefined;
  /** True after the card has been mounted at least once (distinguishes remount from first mount) */
  hasBeenMounted: boolean;
  /** DOM element when mounted, null when unmounted */
  el: HTMLElement | null;
  /** Cleanup handle when mounted, null when unmounted */
  handle: CardHandle | null;
  /** Grid only. The measured image ratio the card showed when it was last unmounted. A remount's row seed reads it for the card itself and for every unmounted neighbor, so a card mounting first in its row still learns the row's shape before the lane reads its height. A failed image's fallback ratio is never stored (see rememberedRatiosOf). */
  lastKnownImageRatio?: number;
  /** Grid only. The row ratio the card carried inline when it was last unmounted — the last equalize pass's row max. The weakest memory the seed consults: it may predate a column change, so every member's own ratio is tried first. */
  lastKnownRowRatio?: number;
}

export interface ScrollAnchor {
  // cardData.path — file identity
  path: string;
  // scrollTop - cardAbsoluteTop (px above pane top)
  offset: number;
  // position in virtualItems (for count expansion)
  index: number;
  // The item this anchor was taken from — lets a same-render caller read its new
  // y directly instead of re-scanning by path. Live reference, so it is only
  // valid while virtualItems is the same array; cross-render callers (config
  // change, ephemeral restore) must keep using getAnchorTop. Never persisted —
  // getEphemeralState copies the primitive fields one by one.
  item?: VirtualItem;
}

/** How getScrollAnchor picks its card, beyond the topmost visible one. No caller passes both. */
export interface ScrollAnchorOptions {
  /** A card that outranks the topmost visible one while mounted — the keyboard-focused card. */
  preferredPath?: string | null;
  /** Cards the change moved in the order or removed, so the anchor is the topmost card it left in place. */
  excludePaths?: ReadonlySet<string>;
}

// Find topmost-leftmost mounted card with >=1px visible
export function getScrollAnchor(
  virtualItems: VirtualItem[],
  cachedGroupOffsets: Map<string | undefined, number>,
  scrollTop: number,
  paneHeight: number,
  { preferredPath, excludePaths }: ScrollAnchorOptions = {}
): ScrollAnchor | null {
  // A keyboard-focused card outranks the topmost visible one: a reflow moves it
  // anywhere, and losing sight of the ring is worse than losing the scroll
  // position. offset 0 puts it at the pane's own top edge — callers add their
  // own gap so it does not sit flush against it.
  if (preferredPath) {
    for (const item of virtualItems) {
      if (item.el === null || item.cardData.path !== preferredPath) continue;
      return { path: item.cardData.path, offset: 0, index: item.index, item };
    }
  }

  const bottom = scrollTop + paneHeight;
  let bestY = Infinity;
  let bestX = Infinity;
  let bestItem: VirtualItem | null = null;

  for (const item of virtualItems) {
    if (item.el === null) continue;
    if (excludePaths?.has(item.cardData.path)) continue;
    const absoluteY = (cachedGroupOffsets.get(item.groupKey) ?? 0) + item.y;
    // Card is visible if at least 1px overlaps the pane
    if (absoluteY + item.height <= scrollTop || absoluteY >= bottom) continue;
    if (absoluteY < bestY || (absoluteY === bestY && item.x < bestX)) {
      bestY = absoluteY;
      bestX = item.x;
      bestItem = item;
    }
  }

  if (!bestItem) return null;
  return {
    path: bestItem.cardData.path,
    offset: scrollTop - bestY,
    index: bestItem.index,
    item: bestItem,
  };
}

/** The scrollTop that puts an anchor card back after a relayout: at its saved offset while the column count held, otherwise one gap below the pane top, since the saved offset belongs to a layout that no longer exists. */
export function anchorRestoreScrollTop(
  anchorTop: number,
  offset: number,
  columnsUnchanged: boolean,
  gap: number
): number {
  return columnsUnchanged ? anchorTop + offset : anchorTop - gap;
}

/** The card count a redraw the notes alone caused collects when it carries the previous render's count: grown to every entry when that count already covered every entry. Notes only: a search widened from ten results to thousands would collect all of them. Otherwise a note landing above pushes the last card past the window, and with it the end-of-view line, so at the bottom edge the scroll restore writes against content short by both and clamps for good: the batch append that brings them back restores nothing. A count of 0 is a fresh start, which keeps its own initial batch, and a previous total of 0 covered nothing: a view whose filter goes from no results to thousands would otherwise collect all of them. */
export function windowCountKeepingEnd(
  carriedCount: number,
  previousTotal: number,
  total: number
): number {
  if (carriedCount === 0 || previousTotal === 0 || carriedCount < previousTotal)
    return carriedCount;
  return Math.max(carriedCount, total);
}

// Find anchor card's current absolute Y by path
export function getAnchorTop(
  anchorPath: string,
  virtualItems: VirtualItem[],
  cachedGroupOffsets: Map<string | undefined, number>
): number | null {
  for (const item of virtualItems) {
    if (item.cardData.path === anchorPath) {
      return (cachedGroupOffsets.get(item.groupKey) ?? 0) + item.y;
    }
  }
  return null;
}

/** Which way a virtual-scroll pass fills: forward is top to bottom, left to right; reverse is bottom to top, right to left. */
export type FillOrder = 'forward' | 'reverse';

/** Scroll direction with hysteresis: `accum` is the signed travel since the last reversal, clamped to ±DIRECTION_ACCUM_THRESHOLD. */
export interface ScrollDirection {
  down: boolean;
  accum: number;
}

/** Next direction after a scroll delta. A reversal restarts the accumulator, and the direction flips only past DIRECTION_ACCUM_THRESHOLD, so trackpad micro-reversals of 19-39px during deceleration do not flip it. */
export function nextScrollDirection(
  state: ScrollDirection,
  delta: number
): ScrollDirection {
  let { down, accum } = state;
  if ((accum > 0 && delta < 0) || (accum < 0 && delta > 0)) {
    accum = 0;
  }
  accum += delta;
  if (accum > DIRECTION_ACCUM_THRESHOLD) {
    down = true;
    accum = DIRECTION_ACCUM_THRESHOLD;
  } else if (accum < -DIRECTION_ACCUM_THRESHOLD) {
    down = false;
    accum = -DIRECTION_ACCUM_THRESHOLD;
  }
  return { down, accum };
}

/** Home/End (any modifier), and ⌘↑/⌘↓: the keys that jump a scroller to its top or bottom edge. */
export function isEdgeKey(e: Pick<KeyboardEvent, 'key' | 'metaKey'>): boolean {
  if (e.key === 'Home' || e.key === 'End') return true;
  return e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown');
}

/** Whether a scroll that has landed on an edge is an edge jump, which fills forward. Two cases count: an edge key pressed within EDGE_KEY_FILL_MS, or, when `inputlessCounts`, a scroll session that no user input started (a status-bar tap on iPhone or iPad, which no DOM event marks). Input "started" the session when it came no more than SCROLL_INPUT_LEAD_MS before the session's first scroll, or during it. */
export function isEdgeJumpScroll(
  timing: {
    now: number;
    edgeKeyAt: number;
    inputAt: number;
    sessionAt: number;
  },
  inputlessCounts: boolean
): boolean {
  return (
    timing.now - timing.edgeKeyAt <= EDGE_KEY_FILL_MS ||
    (inputlessCounts &&
      timing.inputAt < timing.sessionAt - SCROLL_INPUT_LEAD_MS)
  );
}

function byTopAscending(
  a: { top: number; x: number },
  b: { top: number; x: number }
): number {
  return a.top - b.top || a.x - b.x;
}

function byBottomDescending(
  a: { bottom: number; x: number },
  b: { bottom: number; x: number }
): number {
  return b.bottom - a.bottom || b.x - a.x;
}

/** Mount order for one fill pass. Cards intersecting the pane come first, then the leading side of the mount zone (below when forward, above when reverse), then the trailing side, nearest first. Forward sorts by top ascending then x ascending; reverse sorts by bottom descending then x descending. The trailing side sorts nearest first: above by bottom descending, below by top ascending. Masonry also orders its content-hidden-zone mounts with this — none of those intersect the pane. */
export function orderFillCandidates<
  T extends { top: number; bottom: number; x: number },
>(
  candidates: readonly T[],
  paneTop: number,
  paneBottom: number,
  order: FillOrder
): T[] {
  const visible: T[] = [];
  const above: T[] = [];
  const below: T[] = [];
  for (const candidate of candidates) {
    if (candidate.top < paneBottom && candidate.bottom > paneTop) {
      visible.push(candidate);
    } else if (candidate.bottom <= paneTop) {
      above.push(candidate);
    } else {
      below.push(candidate);
    }
  }
  // Each side's nearest-first order is the same comparator it leads with, so the two sides sort identically whichever way the pass fills
  above.sort(byBottomDescending);
  below.sort(byTopAscending);
  if (order === 'forward') {
    visible.sort(byTopAscending);
    return [...visible, ...below, ...above];
  }
  visible.sort(byBottomDescending);
  return [...visible, ...above, ...below];
}

/** Whether any observed card's height strays from its layout height by more than `tolerance` — the only deliveries that can change a re-measure's outcome. `layoutHeightOf` returns undefined for elements that are no longer virtual items, which cannot drift the layout. */
export function hasCardHeightDrift(
  entries: ReadonlyArray<{
    target: Element;
    borderBoxSize?: ReadonlyArray<{ blockSize: number }>;
  }>,
  layoutHeightOf: (el: Element) => number | undefined,
  tolerance: number
): boolean {
  for (const entry of entries) {
    const layoutHeight = layoutHeightOf(entry.target);
    if (layoutHeight === undefined) continue;
    const observedHeight =
      entry.borderBoxSize && entry.borderBoxSize.length > 0
        ? entry.borderBoxSize[0].blockSize
        : (entry.target as HTMLElement).offsetHeight;
    if (Math.abs(observedHeight - layoutHeight) > tolerance) return true;
  }
  return false;
}

/**
 * Measure the scalable portion of a card's height.
 * Only top/bottom covers scale linearly with card width (aspect ratio preserved).
 * Side covers, thumbnails, and backdrop are non-scalable. Poster cards with images
 * are fully scalable (CSS aspect-ratio determines entire height).
 */
export function measureScalableHeight(cardEl: HTMLElement): number {
  // Poster cards with images: entire height is scalable — aspect-ratio sizes the card whether or not letterbox bars are trimmed, so its height always tracks card width.
  if (
    cardEl.classList.contains('image-format-poster') &&
    cardEl.querySelector('.card-poster')
  ) {
    return cardEl.offsetHeight;
  }
  if (
    !cardEl.classList.contains('card-cover-top') &&
    !cardEl.classList.contains('card-cover-bottom')
  ) {
    return 0;
  }
  // Measured whether or not the view trims letterbox bars: every top/bottom cover arm is height 0 plus a padding-top percentage, which resolves against card width, so an untrimmed cover scales with width exactly like a trimmed one.
  const wrapper = cardEl.querySelector<HTMLElement>(
    ':scope > .card-cover-wrapper'
  );
  return wrapper ? wrapper.offsetHeight : 0;
}

/**
 * Estimate the height of an unmounted card using split proportional scaling.
 * Cover area scales linearly with card width (aspect ratio preserved).
 * Text content (header, properties, text preview) scales as sqrt(widthRatio).
 * k=0.5 minimizes average absolute error empirically — text reflow is discrete
 * (lines wrap at specific thresholds), so lower k avoids overpredicting growth
 * for items that don't reflow at a given width change.
 */
export function estimateUnmountedHeight(
  item: Pick<
    VirtualItem,
    'scalableHeight' | 'fixedHeight' | 'measuredAtWidth' | 'height'
  >,
  cardWidth: number
): number {
  // Whole pixels in both branches: a fractional estimate becomes a fractional placeholder height or card top, which a scrollTop correction (device pixels) can never land on exactly
  if (item.measuredAtWidth > 0 && cardWidth > 0) {
    // Rationale for the linear + sqrt split and k=0.5 lives in the JSDoc above
    const widthRatio = item.measuredAtWidth / cardWidth;
    // Floor at 1 — corrupted baselines (negative fixedHeight) must degrade to a
    // bounded error, never to 0, which syncVirtualScroll treats as unmeasured-skip
    return Math.max(
      1,
      Math.round(
        item.scalableHeight * (cardWidth / item.measuredAtWidth) +
          item.fixedHeight * Math.sqrt(widthRatio)
      )
    );
  }
  // Floored at 1 for the same reason: a stored height under half a pixel would round to the unmeasured-skip 0
  return item.height > 0
    ? Math.max(1, Math.round(item.height))
    : UNMEASURED_CARD_HEIGHT;
}

/** Each item's recorded height by file path, skipping items with none — read before a re-render discards the items, so its unmounted placeholders can keep their cards' heights. */
export function measuredHeightsByPath(
  items: readonly Pick<VirtualItem, 'cardData' | 'height'>[]
): Map<string, number> {
  const heightsByPath = new Map<string, number>();
  for (const item of items) {
    if (item.height > 0) heightsByPath.set(item.cardData.path, item.height);
  }
  return heightsByPath;
}

/** Median of the recorded heights, or UNMEASURED_CARD_HEIGHT when there are none — median() alone returns 0 there, which mountDeferredCards skips as never measured. */
export function medianMeasuredHeight(
  heightsByPath: ReadonlyMap<string, number>
): number {
  return heightsByPath.size > 0
    ? median([...heightsByPath.values()])
    : UNMEASURED_CARD_HEIGHT;
}

/** Below this the medians are noise, and a bad profile is worse than the flat
 *  average it replaces. */
const MIN_ESTIMATE_SAMPLES = 3;

/** A card counts as having an image when imageUrl holds at least one URL, or
 *  when a colour, an icon, text or an html value stands in for one — each
 *  occupies exactly the box an image would, so they all belong in the same
 *  height group.
 *  Single definition — the profile builder and the deferred-mount caller must
 *  partition identically or the per-card estimate reads the wrong group. */
export function hasCardImage(
  cardData: Pick<
    CardData,
    'imageUrl' | 'imageColor' | 'imageIcon' | 'imageEmoji' | 'imageHtml'
  >
): boolean {
  if (
    cardData.imageColor ||
    cardData.imageIcon ||
    cardData.imageEmoji ||
    cardData.imageHtml
  ) {
    return true;
  }
  const url = cardData.imageUrl;
  return Array.isArray(url) ? url.length > 0 : !!url;
}

/**
 * Build a median height profile from DOM-measured items, split by image presence.
 * Returns null when there is not enough measured data to be worth trusting.
 */
export function buildMountEstimateProfile(
  items: Pick<
    VirtualItem,
    | 'measuredAtWidth'
    | 'measuredHeight'
    | 'scalableHeight'
    | 'fixedHeight'
    | 'cardData'
  >[],
  referenceWidth: number,
  coverWidth: number
): MountEstimateProfile | null {
  if (referenceWidth <= 0) return null;

  const imaged: { scalable: number[]; fixed: number[] } = {
    scalable: [],
    fixed: [],
  };
  const plain: { scalable: number[]; fixed: number[] } = {
    scalable: [],
    fixed: [],
  };

  for (const item of items) {
    if (item.measuredHeight <= 0) continue;
    // Unmounted items keep the width they were last DOM-measured at, so after a
    // resize the population is mixed — blending widths would skew both medians.
    if (Math.abs(item.measuredAtWidth - referenceWidth) > 1) continue;
    const bucket = hasCardImage(item.cardData) ? imaged : plain;
    bucket.scalable.push(item.scalableHeight);
    bucket.fixed.push(item.fixedHeight);
  }

  if (imaged.scalable.length + plain.scalable.length < MIN_ESTIMATE_SAMPLES) {
    return null;
  }

  const withImage = {
    scalable: median(imaged.scalable),
    fixed: median(imaged.fixed),
  };
  const withoutImage = {
    scalable: median(plain.scalable),
    fixed: median(plain.fixed),
  };

  // An empty group borrows the other's text block, which is comparable, but
  // never its cover height. Both groups cannot be empty past the sample gate.
  if (imaged.scalable.length === 0) {
    withImage.scalable = 0;
    withImage.fixed = withoutImage.fixed;
  } else if (plain.scalable.length === 0) {
    withoutImage.scalable = 0;
    withoutImage.fixed = withImage.fixed;
  }

  // Rounded because the profile is JSON-persisted in ephemeral scroll state
  return {
    withImage: {
      scalable: Math.round(withImage.scalable),
      fixed: Math.round(withImage.fixed),
    },
    withoutImage: {
      scalable: Math.round(withoutImage.scalable),
      fixed: Math.round(withoutImage.fixed),
    },
    measuredAtWidth: Math.round(referenceWidth),
    coverWidth: Math.round(Math.max(0, coverWidth)),
  };
}

/**
 * Estimate one card's mount height from a saved profile.
 * Scales the same way estimateUnmountedHeight does — cover linear with width,
 * text as sqrt — but picks the median pair by whether this card has an image.
 * `coverRatio` (contain mode only) replaces the median cover with this card's own.
 */
export function estimateCardHeight(
  profile: MountEstimateProfile,
  hasImage: boolean,
  cardWidth: number,
  coverRatio: number
): number {
  const group = hasImage ? profile.withImage : profile.withoutImage;
  if (profile.measuredAtWidth <= 0 || cardWidth <= 0) {
    return group.fixed || UNMEASURED_CARD_HEIGHT;
  }
  const widthScale = cardWidth / profile.measuredAtWidth;
  const scalable =
    coverRatio > 0 && profile.coverWidth > 0
      ? coverRatio * profile.coverWidth * widthScale
      : group.scalable * widthScale;
  const fixed = group.fixed * Math.sqrt(profile.measuredAtWidth / cardWidth);
  // Whole pixels, as estimateUnmountedHeight: Masonry positions unmounted items from this, and a fractional top is one no correction can land on
  return Math.max(1, Math.round(scalable + fixed));
}

function isEstimateGroup(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const group = value as { scalable?: unknown; fixed?: unknown };
  return typeof group.scalable === 'number' && typeof group.fixed === 'number';
}

/** Shallow structural check for a restored profile — ephemeral state is JSON
 *  round-tripped by Obsidian, so a stale or malformed shape must be dropped
 *  rather than trusted. */
export function isMountEstimateProfile(
  value: unknown
): value is MountEstimateProfile {
  if (!value || typeof value !== 'object') return false;
  const profile = value as Partial<MountEstimateProfile>;
  return (
    isEstimateGroup(profile.withImage) &&
    isEstimateGroup(profile.withoutImage) &&
    typeof profile.measuredAtWidth === 'number' &&
    typeof profile.coverWidth === 'number'
  );
}
