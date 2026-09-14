/**
 * Shared keyboard navigation utilities for card/Masonry views
 *
 * Focus terminology:
 * - "DOM focus": The browser's native focus (document.activeElement)
 * - "Visible focus": When _keyboardNavActive=true, showing focus ring via CSS
 *
 * A card can have DOM focus without visible focus (e.g., after mouse click).
 * Visible focus requires explicit activation via keyboard interaction.
 */

import { getOwnerWindow } from '../utils/owner-window';
import { CONTENT_HIDDEN_CLASS } from './content-visibility';
import { getViewerSourceEmbed, hasOpenViewer } from './image-viewer';

const CARD_SELECTOR = '.card';

/** Tolerance in pixels for same-column detection (handles floating point variance) */
const COLUMN_TOLERANCE = 5;

/** How the post-scroll correction watches for drift: this many samples at this
 *  interval, covering the frames in which late mounts finish shifting content.
 *  Long enough for the 27px drift measured after an instant reveal, short enough
 *  that a correction still reads as part of the same keypress. */
// Enough samples to outlast a smooth scroll, since the correction below now
// waits for the animation to stop before judging it. It exits early the moment
// the position settles correctly, so the ceiling costs nothing in the common case.
const SCROLL_SETTLE_SAMPLES = 12;
const SCROLL_SETTLE_INTERVAL_MS = 120;

/** How far a revealed element may drift from where the scroll left it before a
 *  correction is issued. Wide enough to ignore subpixel rounding, far below the
 *  27px drift measured when late mounting shifts the content. */
const SCROLL_DRIFT_TOLERANCE = 4;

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
}

interface CardRect extends NavRect {
  card: HTMLElement;
}

/** Stored card position for virtual scrolling keyboard navigation */
export interface VirtualCardRect {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  el: HTMLElement | null;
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
 *  its cards differ in height, so any centre-line or top-edge test would leave Right and
 *  Left dead there. Neighbouring columns still overlap vertically, which is the property
 *  that actually means "beside". A card with nothing overlapping it — the bottom of the
 *  tallest column — correctly goes nowhere. */
function overlapsVertically(a: NavRect, b: NavRect): boolean {
  return a.top < b.bottom && b.top < a.bottom;
}

/**
 * Handle arrow key navigation between cards using 2D spatial positioning.
 *
 * When `virtualRects` is provided, uses stored positions for all items
 * (including unmounted ones) instead of querying the DOM. If the target card
 * is unmounted, calls `onMountItem` to mount it before focusing.
 *
 * @param e - KeyboardEvent from keydown handler
 * @param currentCard - Currently focused card element
 * @param container - Parent container holding all cards
 * @param onNavigate - Optional callback when navigation occurs
 * @param virtualRects - Stored positions for all cards (virtual scrolling)
 * @param onMountItem - Callback to mount an unmounted card (returns mounted element)
 */
export function handleArrowNavigation(
  e: KeyboardEvent,
  currentCard: HTMLElement,
  container: HTMLElement,
  onNavigate?: (targetCard: HTMLElement, index: number) => void,
  virtualRects?: readonly VirtualCardRect[],
  onMountItem?: (index: number) => HTMLElement | null
): void {
  // Virtual scrolling path: use stored positions for all items
  if (virtualRects?.length) {
    handleVirtualArrowNavigation(
      e,
      currentCard,
      virtualRects,
      onNavigate,
      onMountItem
    );
    return;
  }

  // DOM-based path: query mounted cards
  const cards = Array.from(
    container.querySelectorAll<HTMLElement>(CARD_SELECTOR)
  );
  const currentIndex = cards.indexOf(currentCard);

  if (currentIndex === -1 || cards.length <= 1) return;

  // Batch all getBoundingClientRect calls to avoid layout thrashing
  const cardRects: CardRect[] = cards.map((card) => {
    const rect = card.getBoundingClientRect();
    return {
      card,
      left: rect.left,
      top: rect.top,
      bottom: rect.top + rect.height,
      centerX: rect.left + rect.width / 2,
      centerY: rect.top + rect.height / 2,
    };
  });

  const current = cardRects[currentIndex];
  const targetIdx = findNavigationTarget(
    e.key,
    current,
    cardRects,
    currentIndex,
    hasRowLayout(currentCard)
  );

  if (targetIdx >= 0) {
    const targetCard = cards[targetIdx];
    const block = planCardReveal(targetCard, e.key);
    onNavigate?.(targetCard, targetIdx);
    targetCard.classList.remove(CONTENT_HIDDEN_CLASS);
    targetCard.focus({ preventScroll: true });
    revealCard(targetCard, block);
  }
}

/** The scroll port a card sits in. Found by walking up rather than by naming a
 *  class, so this module stays free of the Bases DOM it renders into. */
function findScrollPort(el: HTMLElement): HTMLElement | null {
  const win = getOwnerWindow(el);
  let node = el.parentElement;
  while (node) {
    const overflowY = win.getComputedStyle(node).overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      node.scrollHeight > node.clientHeight
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

/** Where `scrollIntoView` should put a card the navigation just landed on.
 *
 *  A fully visible target always keeps the minimal `nearest` scroll. Otherwise
 *  the answer depends on the direction of travel — see the comments in the body.
 *  `start` honours the card's `scroll-margin-top`, which is where a grouped
 *  view's heading allowance already lives — the same offset a pane resize uses.
 *
 *  MUST be called before `focus()`, which scrolls the element itself unless
 *  passed `preventScroll` and would otherwise decide this question first. */
function planCardReveal(card: HTMLElement, key: string): ScrollLogicalPosition {
  const port = findScrollPort(card);
  if (!port) return 'nearest';
  const portRect = port.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();

  // Vertical movement aligns the target to the top whenever any of it is out of
  // view. `nearest` scrolls the bare minimum to fit the card, which for a
  // partly-visible target leaves it wherever that lands with the previous row
  // still on screen — measured at 79-99px down the port with the row above
  // ending 71-91px in. That reads as the view having stopped halfway.
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const fullyVisible =
      cardRect.top >= portRect.top && cardRect.bottom <= portRect.bottom;
    if (fullyVisible) return 'nearest';
    // A card taller than the port can show one edge or the other, never both.
    // The top edge wins — it is the invariant every other direction upholds, and
    // bottom-aligning an oversized card would push its title off the screen.
    if (cardRect.height > portRect.height) return 'start';
    // Otherwise align the edge the travel is heading towards, so the view opens
    // up ahead of the focus rather than throwing it to the opposite edge: moving
    // down parks the card's bottom at the pane's bottom, moving up its top at the
    // pane's top. `scroll-padding-block` supplies the gap at both ends.
    return key === 'ArrowDown' ? 'end' : 'start';
  }

  // Horizontal movement guarantees only that the card's TOP edge is visible.
  // `nearest` scrolls the minimum to fit the card, which already reveals a
  // top-clipped card's top edge and never hides it when only the bottom is
  // clipped — so the sole gap is a card TALLER than the port, where nothing
  // fits and `nearest` may settle on the bottom edge instead. Top-aligning only
  // when the top is actually out of view keeps a sideways press from scrolling
  // further than the invariant needs.
  return cardRect.top < portRect.top ? 'start' : 'nearest';
}

/** Run the planned scroll.
 *
 *  `start` differs from `nearest` twice over, both because its target starts
 *  outside the port.
 *
 *  It waits two frames: reaching an off-screen card on the virtualised path
 *  mounts it first, and the mount's own layout work — placeholder heights, row
 *  recomputation, the scroll compensation that keeps the anchor still — lands
 *  after this call and overrode an immediate scroll.
 *
 *  And it jumps rather than animating. A smooth scroll crossing thousands of
 *  pixels mounts every card it passes, which grows the content above the target
 *  and moves it while the animation is still running: measured, the card ended
 *  895px short with the mounted count up from 36 to 65. An instant scroll never
 *  traverses that region, so nothing mounts and the target cannot drift.
 *  `nearest` keeps its smooth scroll — its target is already in the port. */
/** What to align to the top of the port.
 *
 *  Normally the card. But a card that starts its group has a group heading just
 *  above it, and aligning the card alone leaves that heading off-screen with its
 *  cards apparently belonging to nothing. Aligning the whole group section puts
 *  the heading at the top and the card directly beneath it.
 *
 *  The SECTION rather than the heading itself, so this holds whether or not
 *  sticky headings are enabled: a stuck heading reports a rect at the port top
 *  rather than in flow, so both aligning to it and measuring from it would be
 *  wrong. Its section's rect never moves.
 *
 *  "Starts its group" is the card's offset within the section rather than a row
 *  index, because on the virtualised path a group's earlier rows may be
 *  unmounted and a row test would misread a card deep in the group as its
 *  first. One card height separates the two cases with room to spare —
 *  measured, a first-row card sits ~46px into its section and a second-row card
 *  ~344px, against card heights of 286px. */
function findRevealAnchor(card: HTMLElement): HTMLElement {
  const section = card.closest<HTMLElement>('.dynamic-views-group-section');
  if (!section?.querySelector('.bases-group-heading')) return card;
  const cardRect = card.getBoundingClientRect();
  const offsetInSection = cardRect.top - section.getBoundingClientRect().top;
  return offsetInSection >= 0 && offsetInSection <= cardRect.height
    ? section
    : card;
}

/** Whether any part of the card lies outside its scroll port. */
function isClipped(card: HTMLElement, port: HTMLElement): boolean {
  const portRect = port.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();
  // A card taller than the port can never fit; correcting it would fight the
  // smooth scroll forever.
  if (cardRect.height > portRect.height) return false;
  return cardRect.top < portRect.top || cardRect.bottom > portRect.bottom;
}

/** Re-assert a scroll after the layout around it settles, because the target
 *  moves underneath it. Scrolling mounts the cards it passes, and those mounts
 *  change the content above the target after the scroll has been issued.
 *
 *  Both reveal modes need it, for symptoms that look opposite. A smooth
 *  `nearest` settles SHORT — measured, a card 323px above the port stopped 35px
 *  clipped and stayed there. An instant `start` lands correctly and then DRIFTS
 *  — measured, a target that should sit 12px below the port top was left at
 *  39px, showing a 29px strip of the card above it.
 *
 *  Sampled over a short window rather than hooked to `scrollend`, which was the
 *  first attempt and does not work: content growing ABOVE the target moves it in
 *  viewport coordinates while `scrollTop` never changes, so no scroll event is
 *  emitted at all. Worse, the instant scroll's own `scrollend` arrives before
 *  the drift, finds nothing wrong and cancels the check.
 *
 *  `expectedOffset` is where the element sat immediately after the scroll, so
 *  the test is "has it moved since", needing no knowledge of scroll padding or
 *  margins. At most one correction, taken instantly so it cannot restart the
 *  race. */
/**
 * The correction scheduled by the most recent reveal, so the next reveal can
 * cancel it.
 *
 * A correction samples for up to SCROLL_SETTLE_SAMPLES intervals, which outlasts
 * a fast key repeat. Left running, it re-asserts the PREVIOUS card's edge in the
 * middle of the new card's scroll and the view visibly fights itself — the
 * "jumps around frantically" report. One reveal, one live correction.
 */
let pendingCorrection: { win: Window; id: number } | null = null;

function cancelPendingCorrection(): void {
  if (!pendingCorrection) return;
  pendingCorrection.win.clearTimeout(pendingCorrection.id);
  pendingCorrection = null;
}

function correctAfterScroll(
  el: HTMLElement,
  port: HTMLElement,
  block: ScrollLogicalPosition,
  expectedOffset: number
): void {
  const win = getOwnerWindow(el);
  let remaining = SCROLL_SETTLE_SAMPLES;
  let previousScrollTop = Number.NaN;
  const schedule = () => {
    pendingCorrection = {
      win,
      id: win.setTimeout(check, SCROLL_SETTLE_INTERVAL_MS),
    };
  };
  const check = () => {
    pendingCorrection = null;
    if (!el.isConnected) return;
    // Judge only a STOPPED scroll. Correcting mid-animation re-scrolls instantly
    // and the smooth scroll then carries on to its own target, overriding the
    // correction — which is why bottom-aligned cards kept settling 14-22px short
    // of the padding edge while the correction appeared to be working.
    const settled = port.scrollTop === previousScrollTop;
    previousScrollTop = port.scrollTop;
    if (!settled) {
      if (--remaining > 0) schedule();
      return;
    }
    const portRect = port.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    // `nearest` corrects only a card that genuinely does not fit; nudging one
    // that is merely off-centre would undo its deliberate minimal scroll. The
    // two aligned modes are held to their exact edge instead, because a smooth
    // scroll settling a few pixels short leaves a visible misalignment that
    // `isClipped` is happy with — measured at 14-23px below a `scroll-padding`
    // of 8 before this branch existed.
    let needed: boolean;
    if (block === 'start') {
      needed =
        Math.abs(elRect.top - portRect.top - expectedOffset) >
        SCROLL_DRIFT_TOLERANCE;
    } else if (block === 'end') {
      // An oversized card never reaches here — planCardReveal sends it to
      // `start` — so this can never fight a card that cannot fit.
      const padding =
        parseFloat(
          getOwnerWindow(el).getComputedStyle(port).scrollPaddingBottom
        ) || 0;
      needed =
        Math.abs(elRect.bottom - portRect.top - (portRect.height - padding)) >
        SCROLL_DRIFT_TOLERANCE;
    } else {
      needed = isClipped(el, port);
    }
    if (needed) {
      el.scrollIntoView({ block, behavior: 'auto' });
      return;
    }
    if (--remaining > 0) schedule();
  };
  schedule();
}

function revealCard(card: HTMLElement, block: ScrollLogicalPosition): void {
  cancelPendingCorrection();
  const port = findScrollPort(card);
  const offsetIn = (el: HTMLElement) =>
    Math.abs(
      el.getBoundingClientRect().top -
        (port as HTMLElement).getBoundingClientRect().top
    );

  if (block === 'nearest') {
    card.scrollIntoView({ block, behavior: 'smooth' });
    if (port) correctAfterScroll(card, port, 'nearest', offsetIn(card));
    return;
  }
  const win = getOwnerWindow(card);
  win.requestAnimationFrame(() => {
    win.requestAnimationFrame(() => {
      if (!card.isConnected) return;
      // The group-section anchor exists to pull a heading into view ABOVE the
      // card, which only means anything when the card is going to the top. A
      // bottom-aligned card leaves its heading on screen anyway, one card height
      // up, so anchoring the section there would scroll well past the target.
      const anchor = block === 'start' ? findRevealAnchor(card) : card;
      // Always animated. A wholly-off-screen target used to jump instantly, on
      // the theory that a smooth scroll would crawl across the distance, but the
      // branch keyed off whether the PREVIOUS card happened to leave the target a
      // pixel inside the pane or a pixel outside it — measured flipping between a
      // 32-frame animation and a 2-frame jump over a 4px difference, which reads
      // as random. Chromium caps smooth-scroll duration rather than scaling it
      // with distance, so the long case it protected costs little.
      anchor.scrollIntoView({ block, behavior: 'smooth' });
      if (port) correctAfterScroll(anchor, port, block, offsetIn(anchor));
    });
  });
}

/** Find index of best navigation target from a list of positional rects.
 *  Vertical navigation runs this twice — see findNavigationTarget. `requireSameColumn`
 *  is inert for the horizontal keys, which never constrained the cross axis. */
function findBestTargetIndex(
  key: string,
  current: NavRect,
  candidates: NavRect[],
  currentIndex: number,
  requireSameColumn = true
): number {
  let bestIndex = -1;
  let minDistance = Infinity;

  for (let i = 0; i < candidates.length; i++) {
    if (i === currentIndex) continue;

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
 *  clamped to zero are excluded — an overlapping neighbour says nothing about
 *  the row spacing. */
function gapBelow(
  key: string,
  current: NavRect,
  candidates: NavRect[]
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
 *  stays in that column even when a neighbouring one has a nearer card. But a column
 *  runs out — the last row is usually partial, and in Masonry the columns end at
 *  different heights — so both a strict same-column pass and a relaxed any-column
 *  pass always run for vertical keys, not only when the strict one finds nothing.
 *
 *  The strict pass's minimisation has no cap on reach, so left alone it would prefer
 *  a same-column card several rows down over the nearest row's off-column card,
 *  bypassing every row and group between. The strict candidate wins only when it
 *  does not reach meaningfully further than the relaxed one — "meaningfully" past
 *  the gap to the next row, from gapBelow — otherwise the relaxed candidate does,
 *  landing on the nearest row's closest column rather than skipping past it.
 *
 *  A zero-height `current` collapses that gap to 0 and degenerates to "always
 *  nearest". Not reachable in practice — the focused card is always mounted and
 *  measured — so this is left unguarded rather than papered over. */
/**
 * Whether the card's layout has genuine ROWS, which decides if vertical
 * navigation may leave its column.
 *
 * Grid does: every card belongs to a row, and the row below is the next thing
 * in reading order, so Down must fall back to it when the column itself ends —
 * without that fallback Down is a dead key over a partial last row (#329).
 *
 * Masonry does not. Its columns are independent streams of differing height, so
 * a card "below" in another column is a sideways jump that merely happens to sit
 * lower, and Down-then-Up does not return to where it started. There, the bottom
 * of a column is the end of the line; the rest is reached with Left/Right first.
 */
function hasRowLayout(card: HTMLElement): boolean {
  return !card.closest('.dynamic-views-masonry');
}

function findNavigationTarget(
  key: string,
  current: NavRect,
  candidates: NavRect[],
  currentIndex: number,
  rowLayout: boolean
): number {
  const sameColumn = findBestTargetIndex(
    key,
    current,
    candidates,
    currentIndex
  );
  // requireSameColumn is inert for Left/Right, so a second pass would only
  // repeat the first.
  if (!isVerticalKey(key)) return sameColumn;

  // Column-only layouts never leave the column on a vertical press, so the
  // relaxed pass below — which exists to find the nearest ROW — has nothing to
  // offer them and would only jump sideways. Returning the strict result also
  // covers the group boundary: columns line up across groups, so the next
  // group's card in this column is a same-column match.
  if (!rowLayout) return sameColumn;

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

/** Arrow navigation using stored virtual positions (works with unmounted cards) */
function handleVirtualArrowNavigation(
  e: KeyboardEvent,
  currentCard: HTMLElement,
  virtualRects: readonly VirtualCardRect[],
  onNavigate?: (targetCard: HTMLElement, index: number) => void,
  onMountItem?: (index: number) => HTMLElement | null
): void {
  // Find current card in virtual rects
  const currentIdx = virtualRects.findIndex((r) => r.el === currentCard);
  if (currentIdx === -1 || virtualRects.length <= 1) return;

  // Build card rects from stored positions (container-relative coordinates)
  const rects = virtualRects.map((r) => ({
    left: r.x,
    top: r.y,
    bottom: r.y + r.height,
    centerX: r.x + r.width / 2,
    centerY: r.y + r.height / 2,
  }));

  const current = rects[currentIdx];
  const targetIdx = findNavigationTarget(
    e.key,
    current,
    rects,
    currentIdx,
    hasRowLayout(currentCard)
  );
  if (targetIdx < 0) return;

  const targetVirt = virtualRects[targetIdx];

  // Mount if unmounted
  let targetEl = targetVirt.el;
  if (!targetEl && onMountItem) {
    targetEl = onMountItem(targetVirt.index);
  }
  if (!targetEl) return;

  const block = planCardReveal(targetEl, e.key);
  onNavigate?.(targetEl, targetVirt.index);
  targetEl.classList.remove(CONTENT_HIDDEN_CLASS);
  targetEl.focus({ preventScroll: true });
  revealCard(targetEl, block);
}

/**
 * Check if a key is an arrow key
 */
export function isArrowKey(key: string): boolean {
  return ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key);
}

/**
 * True when a modal is open in this document, so arrow keys belong to it.
 *
 * A plain `Modal` registers nothing for arrows, so Obsidian does not stop
 * propagation (`Keymap.onKeyEvent`, app.js:59570-59571, only fires on a literal
 * `false`) and this capture-phase listener would otherwise focus a card sitting
 * behind the modal. Suggest-type modals are already immune — `Suggest.moveUp`
 * and `Suggest.moveDown` return `false` (app.js:64096-64103), so the event
 * never reaches here.
 *
 * A DOM-presence test is sound for arrows, unlike for Escape: nothing detaches
 * `.modal-container` during an arrow dispatch, whereas `Modal.close` detaches it
 * synchronously on Escape before any document listener runs — which is why the
 * image viewer had to move onto Obsidian's keymap stack instead.
 *
 * Line numbers read against Obsidian 1.13.6; re-resolve by symbol.
 */
function isModalOpen(doc: Document): boolean {
  return !!doc.querySelector('.modal-container');
}

/** Check if image viewer should block keyboard navigation for a container. */
export function isImageViewerBlockingNav(
  container: HTMLElement | null
): boolean {
  // O(1) module state before a document-wide query: this runs on every arrow
  // keypress, once per open card view, and no viewer open is the common case
  if (!hasOpenViewer()) return false;
  const doc = container?.ownerDocument ?? document;
  // A closing clone stays mounted, and keeps `.is-zoomed`, for the length of its
  // close animation — but its keys are already gone, so it must not keep
  // blocking card navigation for those frames
  const viewer = doc.querySelector(
    '.dynamic-views-image-embed.is-zoomed:not([data-closing])'
  );
  if (!viewer) return false;
  // Fullscreen viewer → block all nav
  if (!viewer.classList.contains('dynamic-views-viewer-constrained'))
    return true;
  // Constrained viewer → block only if original embed is in the same view
  const originalEmbed = getViewerSourceEmbed(viewer);
  if (!originalEmbed || !container) return false;
  return container.contains(originalEmbed);
}

/**
 * Container element with focus management properties
 *
 * @property _keyboardNavActive - When true, shows focus ring on focused card.
 *   Set true on keyboard activation, false on mouse click, Escape, or focusout.
 * @property _intentionalFocus - Guards against focus event handlers rejecting
 *   programmatic focus changes. Set true before focus(), cleared on next frame.
 * @property _focusCleanup - Cleanup function for focusout listener, used to
 *   prevent duplicate handler registration on re-initialization.
 */
export interface FocusManagedContainer extends HTMLElement {
  _keyboardNavActive?: boolean;
  _intentionalFocus?: boolean;
  _focusCleanup?: () => void;
}

/**
 * Initialize focus management on a container element.
 * Sets up focusout handler and initializes state.
 * Call this when container is created/re-created.
 * @returns Cleanup function to remove handlers
 */
/** Class mirroring `_keyboardNavActive` so CSS can see it.
 *  The focus ring cannot key on `:focus-visible`: WebKit does not carry that
 *  state across a script-driven `focus()`, so arrow navigation — which is
 *  nothing but script-driven focus — drew no ring on iPadOS at all, except on
 *  cards at a grid edge where the arrow found no neighbour and focus never
 *  moved. Chromium carries it, which is why desktop looked correct. */
const KEYBOARD_NAV_CLASS = 'dynamic-views-keyboard-nav';

/** Single writer for keyboard-nav visibility: the property drives JS decisions,
 *  the class drives the ring, and they must never disagree. */
export function setKeyboardNavActive(
  container: HTMLElement | null,
  active: boolean
): void {
  if (!container) return;
  (container as FocusManagedContainer)._keyboardNavActive = active;
  container.classList.toggle(KEYBOARD_NAV_CLASS, active);
}

/** Whether an element holds DOM focus, or contains what does. Virtual scroll
 *  uses it to leave the focused card mounted. */
export function holdsFocus(el: HTMLElement | null): boolean {
  if (!el?.isConnected) return false;
  return el.contains(el.ownerDocument.activeElement);
}

export function initializeContainerFocus(container: HTMLElement): () => void {
  const el = container as FocusManagedContainer;

  // Skip if already initialized (avoid duplicate handlers)
  if (el._focusCleanup) {
    return el._focusCleanup;
  }

  // Initialize focus state
  setKeyboardNavActive(el, false);
  el._intentionalFocus = false;

  // Reset keyboard nav mode when focus leaves all cards
  const handleFocusout = (e: FocusEvent) => {
    const relatedTarget = e.relatedTarget as HTMLElement | null;
    // Only reset if focus is leaving to something that's not a card
    // Use optional chaining for defensive access to classList
    if (!relatedTarget?.classList?.contains('card')) {
      setKeyboardNavActive(el, false);
    }
  };

  // Tab-focus is the one keyboard path that does not go through an arrow key,
  // so it needs its own activation. :focus-visible is used as an INPUT here,
  // never as the ring's selector — as a selector it also fires for the focus
  // that lands on a card when an image viewer is dismissed with Escape, which
  // is a genuine key press the user did not aim at the card.
  const handleFocusin = (e: FocusEvent) => {
    const card = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(
      '.card'
    );
    if (!card) return;
    if (card.dataset.viewerDismissing) return;
    try {
      if (!card.matches(':focus-visible')) return;
    } catch {
      return;
    }
    setKeyboardNavActive(el, true);
  };

  container.addEventListener('focusin', handleFocusin);
  container.addEventListener('focusout', handleFocusout);

  // Store and return cleanup function
  el._focusCleanup = () => {
    container.removeEventListener('focusin', handleFocusin);
    container.removeEventListener('focusout', handleFocusout);
    delete el._focusCleanup;
  };

  return el._focusCleanup;
}

/**
 * Setup keyboard navigation for hover-to-start pattern.
 * Handles the initial activation of visible focus from arrow keys.
 *
 * Priority order:
 * 1. If any card is visibly focused, defer to that card's keydown handler
 * 2. If hovering over a card, visibly focus that card
 * 3. If a card has DOM focus (but not visible), activate visible focus
 * 4. Otherwise, do nothing (let arrow keys scroll the page, etc.)
 *
 * Uses capture phase to intercept before individual card handlers.
 * @returns Cleanup function to remove event listener
 */
export function setupHoverKeyboardNavigation(
  getHoveredCard: () => HTMLElement | null,
  getContainerRef: () => FocusManagedContainer | null,
  setFocusableIndex: (index: number) => void
): { cleanup: () => void; reattach: () => void } {
  const handleKeydown = (e: KeyboardEvent) => {
    // Cheapest test first: this listener is document-level and capture-phase,
    // one instance per open card view, so it sees every keystroke in the
    // window — including typing in an editor in another pane
    if (!isArrowKey(e.key)) return;

    const containerRef = getContainerRef();
    const doc = containerRef?.ownerDocument ?? document;
    if (isImageViewerBlockingNav(containerRef)) return;
    if (isModalOpen(doc)) return;

    const hoveredCard = getHoveredCard();
    const activeEl = doc.activeElement as HTMLElement | null;
    const isCardFocused = activeEl?.classList.contains('card');

    // Check the DOM-focused card's container for visible focus state
    const focusedCardContainer = activeEl?.closest<FocusManagedContainer>(
      '.dynamic-views-masonry, .dynamic-views-grid'
    );
    const isVisiblyFocused =
      focusedCardContainer?._keyboardNavActive && isCardFocused;

    // Case 1: Any card is visibly focused → let card's keydown handler navigate
    // Return early so the card's handler (in card-renderer/shared-renderer)
    // can call handleArrowNavigation() to move focus to an adjacent card
    if (isVisiblyFocused) return;

    // Case 2: Hovering over a card → visibly focus that card
    // Hover takes priority because user's cursor indicates intent
    if (hoveredCard?.isConnected) {
      e.preventDefault();
      e.stopImmediatePropagation();

      const container = getContainerRef();

      if (container?.isConnected) {
        container._intentionalFocus = true;
        setKeyboardNavActive(container, true);
      }

      hoveredCard.focus();

      if (container?.isConnected) {
        const allCards = container.querySelectorAll('.card');
        const index = Array.from(allCards).indexOf(hoveredCard);
        if (index >= 0) {
          setFocusableIndex(index);
        }
        // Capture container reference to prevent stale closure
        const containerSnapshot = container;
        getOwnerWindow(containerSnapshot).requestAnimationFrame(() => {
          if (containerSnapshot?.isConnected) {
            containerSnapshot._intentionalFocus = false;
          }
        });
      }
      return;
    }

    // Case 3: Not hovering but card has DOM focus → activate visible focus
    // and let the event propagate to the card's keydown handler for navigation.
    // Do NOT call preventDefault/stopImmediatePropagation — the card's own
    // keydown handler must receive this event to perform arrow navigation.
    // Only activate for cards in OUR container — when multiple views exist,
    // each registers this handler, and we must not activate focus cross-view.
    if (
      isCardFocused &&
      focusedCardContainer &&
      focusedCardContainer === getContainerRef()
    ) {
      setKeyboardNavActive(focusedCardContainer, true);
    }

    // Case 4: Not hovering and no card has DOM focus → do nothing
  };

  // Deferred attach — container ref is null at init for all 3 call sites.
  // Polls until mounted, then binds to the correct document (popout-safe).
  let listenerDoc: Document | null = null;
  let timeoutId: number | null = null;

  const attach = () => {
    const doc = getContainerRef()?.ownerDocument ?? document;
    if (listenerDoc === doc) return; // Already on correct document
    if (listenerDoc)
      listenerDoc.removeEventListener('keydown', handleKeydown, {
        capture: true,
      });
    doc.addEventListener('keydown', handleKeydown, { capture: true });
    listenerDoc = doc;
  };

  // Polls until the container mounts (typically <1 frame). Cleanup
  // cancels the timeout if the view is destroyed before mount.
  const waitForContainer = () => {
    if (getContainerRef()) {
      attach();
    } else {
      timeoutId = window.setTimeout(waitForContainer, 0);
    }
  };
  waitForContainer();

  return {
    cleanup: () => {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (listenerDoc)
        listenerDoc.removeEventListener('keydown', handleKeydown, {
          capture: true,
        });
    },
    reattach: attach,
  };
}
