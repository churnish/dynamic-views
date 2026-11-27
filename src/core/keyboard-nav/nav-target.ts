/** Which card an arrow key moves to, worked out from the rects a view stores for every card. Pure maths: nothing here reads the DOM. */

const ARROW_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/** Tolerance in pixels for same-column detection (handles floating point variance) */
const COLUMN_TOLERANCE = 5;

/** Weight applied to cross-axis distance in navigation calculations */
const CROSS_AXIS_WEIGHT = 0.5;

/** Multiplier that makes row order dominate column alignment in the relaxed
 *  vertical pass: a card in the nearest row always beats one further down,
 *  however much better its column lines up, and ties inside a row — every card
 *  in a Grid row shares a top — fall to the closest column, which is the
 *  rightmost card when the current column is past the row's end. Larger than
 *  any realistic cross-axis distance in pixels; the product stays far inside
 *  safe integer range. */
const ROW_PRIORITY = 1e4;

/** Positions the navigation maths works in. `top`/`bottom` exist so horizontal
 *  movement can tell which cards share a band — see overlapsVertically. */
interface NavRect {
  left: number;
  top: number;
  bottom: number;
  centerX: number;
  centerY: number;
  /** Display-order ordinal of the enclosing group. Undefined when group
   *  identity is unavailable — Grid never needs it, and an ungrouped Masonry
   *  view has only one implicit group, so there is nothing to walk into. */
  group?: number;
}

/** A card's navigation rect, mounted or not, in the view's own coordinates. Already in the shape the navigation maths reads, so a view's array is navigated as given. */
export interface VirtualCardRect extends NavRect {
  index: number;
  el: HTMLElement | null;
}

/** The box a view stores for every card, mounted or not, with `y` relative to the card's group. */
interface StoredCardBox {
  x: number;
  y: number;
  width: number;
  height: number;
  el: HTMLElement | null;
}

/** A view's stored card box as a navigation rect, the one derivation both views share. `offsetY` lifts the group-local `y` into the view's coordinates. */
export function toVirtualCardRect(
  box: StoredCardBox,
  index: number,
  offsetY: number,
  group?: number
): VirtualCardRect {
  const top = box.y + offsetY;
  return {
    index,
    el: box.el,
    left: box.x,
    top,
    bottom: top + box.height,
    centerX: box.x + box.width / 2,
    centerY: top + box.height / 2,
    group,
  };
}

/**
 * Calculate weighted distance between current position and target
 * Primary axis distance + weighted cross-axis distance
 */
function calculateDistance(primaryDist: number, crossAxisDist: number): number {
  return primaryDist + crossAxisDist * CROSS_AXIS_WEIGHT;
}

/**
 * Check if two cards are in the same column (within tolerance)
 */
function isSameColumn(leftA: number, leftB: number): boolean {
  return Math.abs(leftA - leftB) <= COLUMN_TOLERANCE;
}

/** Whether two cards share any vertical extent.
 *
 *  Left and Right are constrained to cards that do, because "the card to the right"
 *  means the one beside this card, not the nearest one anywhere to the right. Without
 *  it, a short final row sent Right up into the row above, since a card one row up and
 *  one column over scores better than nothing at all.
 *
 *  Overlap rather than a shared row: Masonry has no rows, its columns are staggered and
 *  its cards differ in height, so any center-line or top-edge test would leave Right and
 *  Left dead there. Neighboring columns still overlap vertically, which is the property
 *  that actually means "beside". A card with nothing overlapping it — the bottom of the
 *  tallest column — correctly goes nowhere. */
function overlapsVertically(a: NavRect, b: NavRect): boolean {
  return a.top < b.bottom && b.top < a.bottom;
}

/** Find index of best navigation target from a list of positional rects.
 *  Vertical navigation runs this twice — see findNavigationTarget. `requireSameColumn`
 *  is inert for the horizontal keys, which never constrained the cross axis.
 *  `groupFilter` restricts candidates to one group — used by Masonry's
 *  column-only vertical search, which must not cross a group boundary by
 *  accident; see findColumnOnlyVerticalTarget. */
function findBestTargetIndex(
  key: string,
  current: NavRect,
  candidates: readonly NavRect[],
  currentIndex: number,
  requireSameColumn = true,
  groupFilter?: number
): number {
  let bestIndex = -1;
  let minDistance = Infinity;

  for (let i = 0; i < candidates.length; i++) {
    if (i === currentIndex) continue;
    if (groupFilter !== undefined && candidates[i].group !== groupFilter)
      continue;

    const candidate = candidates[i];
    let isValid = false;
    let distance = 0;

    switch (key) {
      case 'ArrowDown':
        if (
          candidate.centerY > current.centerY &&
          (!requireSameColumn || isSameColumn(candidate.left, current.left))
        ) {
          distance = requireSameColumn
            ? calculateDistance(
                candidate.centerY - current.centerY,
                Math.abs(candidate.centerX - current.centerX)
              )
            : reachFrom(key, current, candidate) * ROW_PRIORITY +
              Math.abs(candidate.centerX - current.centerX);
          isValid = true;
        }
        break;

      case 'ArrowUp':
        if (
          candidate.centerY < current.centerY &&
          (!requireSameColumn || isSameColumn(candidate.left, current.left))
        ) {
          distance = requireSameColumn
            ? calculateDistance(
                current.centerY - candidate.centerY,
                Math.abs(candidate.centerX - current.centerX)
              )
            : reachFrom(key, current, candidate) * ROW_PRIORITY +
              Math.abs(candidate.centerX - current.centerX);
          isValid = true;
        }
        break;

      case 'ArrowRight':
        if (
          candidate.centerX > current.centerX &&
          overlapsVertically(candidate, current)
        ) {
          distance = calculateDistance(
            candidate.centerX - current.centerX,
            Math.abs(candidate.centerY - current.centerY)
          );
          isValid = true;
        }
        break;

      case 'ArrowLeft':
        if (
          candidate.centerX < current.centerX &&
          overlapsVertically(candidate, current)
        ) {
          distance = calculateDistance(
            current.centerX - candidate.centerX,
            Math.abs(candidate.centerY - current.centerY)
          );
          isValid = true;
        }
        break;
    }

    if (isValid && distance < minDistance) {
      minDistance = distance;
      bestIndex = i;
    }
  }

  return bestIndex;
}

/** How far past the current card a candidate starts, in the direction of
 *  travel. Clamped at zero: a candidate whose band overlaps the current card
 *  has a negative raw distance, and both callers below rank on this value, so
 *  an unclamped overlap would outrank everything genuinely ahead. */
function reachFrom(key: string, current: NavRect, candidate: NavRect): number {
  const raw =
    key === 'ArrowDown'
      ? candidate.top - current.bottom
      : current.top - candidate.bottom;
  return Math.max(0, raw);
}

function isVerticalKey(key: string): boolean {
  return key === 'ArrowDown' || key === 'ArrowUp';
}

/** Tolerance for the bypass test, derived rather than tuned.
 *
 *  The invariant is `gap <= tolerance < gap + nextRowHeight`. The nearest row
 *  starts exactly one gap below the current card, so the smallest POSITIVE
 *  reach among the candidates IS that gap — no constant needed, and the
 *  invariant then holds by construction at any card gap and any row heights.
 *
 *  A fixed fraction of the card height cannot: the Card gap slider runs to
 *  64px, so a 200px card would give a tolerance of 50 and fail the lower
 *  bound, sending Masonry sideways on a straight-down press. Reaches that
 *  clamped to zero are excluded — an overlapping neighbor says nothing about
 *  the row spacing. */
function gapBelow(
  key: string,
  current: NavRect,
  candidates: readonly NavRect[]
): number {
  let smallest = Infinity;
  for (const candidate of candidates) {
    const reach = reachFrom(key, current, candidate);
    if (reach > 0 && reach < smallest) smallest = reach;
  }
  return smallest === Infinity ? 0 : smallest;
}

/** Pick the card an arrow key should move to.
 *
 *  Vertical keys prefer a card in the same column, so a straight run down a column
 *  stays in that column even when a neighboring one has a nearer card. But a column
 *  runs out — the last row is usually partial, and in Masonry the columns end at
 *  different heights — so both a strict same-column pass and a relaxed any-column
 *  pass always run for vertical keys, not only when the strict one finds nothing.
 *
 *  The strict pass's minimization has no cap on reach, so left alone it would prefer
 *  a same-column card several rows down over the nearest row's off-column card,
 *  bypassing every row and group between. The strict candidate wins only when it
 *  does not reach meaningfully further than the relaxed one — "meaningfully" past
 *  the gap to the next row, from gapBelow — otherwise the relaxed candidate does,
 *  landing on the nearest row's closest column rather than skipping past it.
 *
 *  A zero-height `current` collapses that gap to 0 and degenerates to "always
 *  nearest". Not reachable in practice — the focused card is always mounted and
 *  measured — so this is left unguarded rather than papered over. */
export function findNavigationTarget(
  key: string,
  current: NavRect,
  candidates: readonly NavRect[],
  currentIndex: number,
  rowLayout: boolean
): number {
  if (!isVerticalKey(key)) {
    // Row layouts keep the vertical-overlap gate — a real row has no height
    // mismatch between "columns" for it to work around. Column-only layouts
    // hop to the adjacent column instead; see findColumnOnlyHorizontalTarget
    // for why the gate does not serve them.
    return rowLayout
      ? findBestTargetIndex(key, current, candidates, currentIndex)
      : findColumnOnlyHorizontalTarget(key, current, candidates, currentIndex);
  }

  // Column-only layouts never leave the column on a vertical press, so the
  // relaxed pass below — which exists to find the nearest ROW — has nothing to
  // offer them. But a short group fills only its leftmost columns (Masonry
  // restarts every group at column 0), so a strict same-column search can
  // still jump straight past such a group to a later one that happens to
  // reach this column — findColumnOnlyVerticalTarget walks one group at a
  // time instead, so a group without this column is entered, never skipped.
  if (!rowLayout) {
    return findColumnOnlyVerticalTarget(key, current, candidates, currentIndex);
  }

  const sameColumn = findBestTargetIndex(
    key,
    current,
    candidates,
    currentIndex
  );
  const nearest = findBestTargetIndex(
    key,
    current,
    candidates,
    currentIndex,
    false
  );
  if (sameColumn < 0) return nearest;
  if (nearest < 0) return sameColumn;

  const tolerance = gapBelow(key, current, candidates);
  const sameColumnReach = reachFrom(key, current, candidates[sameColumn]);
  const nearestReach = reachFrom(key, current, candidates[nearest]);
  return sameColumnReach > nearestReach + tolerance ? nearest : sameColumn;
}

/** Vertical navigation for column-only layouts (Masonry). Rule order:
 *  1. Stay in this column while the current group still has a card ahead in it.
 *  2. Otherwise step to the nearest group ahead that has ANY candidate — never
 *     the nearest CARD, which could sit two groups away and skip a shorter one
 *     in between.
 *  3a. If that group has a card in this column, take it.
 *  3b. Otherwise take its column nearest by x, landing on the edge closest to
 *      the boundary just crossed (topmost going Down, bottommost going Up).
 *  No group ahead at all → no move.
 *
 *  Falls back to the plain strict same-column search when group identity is
 *  missing — an ungrouped Masonry view has exactly one implicit group, so
 *  there is nothing to walk into. */
function findColumnOnlyVerticalTarget(
  key: string,
  current: NavRect,
  candidates: readonly NavRect[],
  currentIndex: number
): number {
  if (current.group === undefined) {
    return findBestTargetIndex(key, current, candidates, currentIndex);
  }
  const forward = key === 'ArrowDown';

  const inGroup = findBestTargetIndex(
    key,
    current,
    candidates,
    currentIndex,
    true,
    current.group
  );
  if (inGroup >= 0) return inGroup;

  const targetGroup = nearestGroupAhead(current.group, forward, candidates);
  if (targetGroup === undefined) return -1;

  const sameColumnInTarget = findBestTargetIndex(
    key,
    current,
    candidates,
    currentIndex,
    true,
    targetGroup
  );
  if (sameColumnInTarget >= 0) return sameColumnInTarget;

  return nearestColumnEntry(current, candidates, targetGroup, forward);
}

/** The nearest group strictly ahead of `fromGroup`, in travel order, that has
 *  at least one candidate. A card-distance search would instead find the
 *  nearest CARD, which can sit two or more groups away and skip a shorter
 *  group in between. */
function nearestGroupAhead(
  fromGroup: number,
  forward: boolean,
  candidates: readonly NavRect[]
): number | undefined {
  let nearest: number | undefined;
  for (const candidate of candidates) {
    const group = candidate.group;
    if (group === undefined) continue;
    if (forward ? group <= fromGroup : group >= fromGroup) continue;
    if (
      nearest === undefined ||
      (forward ? group < nearest : group > nearest)
    ) {
      nearest = group;
    }
  }
  return nearest;
}

/** Entry point into a group that lacks the current column: its own column
 *  nearest by x, then whichever of that column's cards sits at the boundary
 *  just crossed — topmost going Down, bottommost going Up. */
function nearestColumnEntry(
  current: NavRect,
  candidates: readonly NavRect[],
  targetGroup: number,
  forward: boolean
): number {
  let nearestLeft = 0;
  let nearestDist = Infinity;
  for (const candidate of candidates) {
    if (candidate.group !== targetGroup) continue;
    const dist = Math.abs(candidate.left - current.left);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearestLeft = candidate.left;
    }
  }

  let best = -1;
  let bestEdge = forward ? Infinity : -Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    if (candidate.group !== targetGroup) continue;
    if (!isSameColumn(candidate.left, nearestLeft)) continue;
    const edge = forward ? candidate.top : candidate.bottom;
    if (best < 0 || (forward ? edge < bestEdge : edge > bestEdge)) {
      best = i;
      bestEdge = edge;
    }
  }
  return best;
}

/** Horizontal navigation for column-only layouts (Masonry): hop to the
 *  adjacent column and land on whichever of its cards sits nearest
 *  vertically, rather than gating on vertical overlap the way the row-layout
 *  search does. That gate would refuse to move past the foot of a shorter
 *  neighboring column, which reads as a dead key at the bottom of every
 *  column but the tallest — a real row has no such height mismatch to work
 *  around, so Grid keeps the overlap gate as-is.
 *
 *  Restricted to the current card's group when one is known: a group starts
 *  its columns over at 0, so Left/Right must stop at its edge rather than
 *  reach into a neighbor's differently populated ones. */
function findColumnOnlyHorizontalTarget(
  key: string,
  current: NavRect,
  candidates: readonly NavRect[],
  currentIndex: number
): number {
  const forward = key === 'ArrowRight';

  let targetLeft: number | undefined;
  for (let i = 0; i < candidates.length; i++) {
    if (i === currentIndex) continue;
    const candidate = candidates[i];
    if (current.group !== undefined && candidate.group !== current.group)
      continue;
    if (isSameColumn(candidate.left, current.left)) continue;
    if (forward ? candidate.left < current.left : candidate.left > current.left)
      continue;
    if (
      targetLeft === undefined ||
      (forward ? candidate.left < targetLeft : candidate.left > targetLeft)
    ) {
      targetLeft = candidate.left;
    }
  }
  if (targetLeft === undefined) return -1; // Edge of the group's columns.

  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    if (i === currentIndex) continue;
    const candidate = candidates[i];
    if (current.group !== undefined && candidate.group !== current.group)
      continue;
    if (!isSameColumn(candidate.left, targetLeft)) continue;
    const dist = Math.abs(candidate.centerY - current.centerY);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

/**
 * Check if a key is an arrow key
 */
export function isArrowKey(key: string): boolean {
  return ARROW_KEYS.has(key);
}
