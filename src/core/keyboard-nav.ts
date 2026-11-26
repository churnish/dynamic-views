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

import { afterTwoFrames } from '../utils/after-two-frames';
import { parseCssTimeMs } from '../utils/css-time';
import { isEditableKeyTarget } from '../utils/editable-target';
import { getOwnerWindow } from '../utils/owner-window';
import { CONTENT_HIDDEN_CLASS } from './content-visibility';
import { hasOpenViewer } from './image-viewer';
import {
  clipPosterStaticOverflowBatch,
  hasStalePosterClip,
  isClippablePosterCard,
} from './poster';
import {
  hasStaleScrollGradients,
  initializeScrollGradientsForCards,
} from './scroll-gradient';
import { watchUserScrollIntent } from './user-scroll-intent';

const CARD_CLASS = 'card';
const CARD_SELECTOR = `.${CARD_CLASS}`;
const GROUP_SECTION_SELECTOR = '.dynamic-views-group-section';
const GROUP_HEADING_SELECTOR = '.bases-group-heading';
/** Ungrouped Masonry's flat card container, which its top row is measured against. */
const MASONRY_CONTAINER_SELECTOR = '.masonry-container';
const MASONRY_VIEW_SELECTOR = '.dynamic-views-masonry';
/** Either card view's container, the element that carries `_keyboardNavActive`. */
const CARD_VIEW_CONTAINER_SELECTOR = `${MASONRY_VIEW_SELECTOR}, .dynamic-views-grid`;
const MODAL_CONTAINER_SELECTOR = '.modal-container';
const OPEN_IMAGE_VIEWER_SELECTOR =
  '.dynamic-views-image-embed.is-zoomed:not([data-closing])';

const ARROW_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/** Tolerance in pixels for same-column detection (handles floating point variance) */
const COLUMN_TOLERANCE = 5;

/** Ceiling on the post-scroll correction's samples. The correction judges only a stopped scroll, so the window must outlast a smooth scroll and then cover the frames in which late mounts finish shifting content: long enough for the 27px drift measured after an instant reveal, short enough that a correction still reads as part of the same keypress. A landing that holds exits after SETTLED_SAMPLES_TO_EXIT, so only a scroll that keeps moving reaches the ceiling. */
const SCROLL_SETTLE_SAMPLES = 12;

/** Interval between the post-scroll correction's samples. */
const SCROLL_SETTLE_INTERVAL_MS = 120;

/** Consecutive settled, in-tolerance samples after which the correction stops watching: 360ms past the scroll's stop. Measured in both views after a 5000px smooth reveal, the target never moved once the scroll stopped, so a short window loses nothing while the ceiling still waits out a scroll that keeps moving. */
const SETTLED_SAMPLES_TO_EXIT = 3;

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

/**
 * Handle arrow key navigation between cards using 2D spatial positioning.
 *
 * Navigates the view's stored positions for every card, mounted or not, rather
 * than querying the DOM. If the target card is unmounted, calls `onMountItem`
 * to mount it before focusing.
 *
 * @param e - KeyboardEvent from keydown handler
 * @param currentCard - Currently focused card element
 * @param onNavigate - Callback when navigation occurs, before the target takes focus
 * @param virtualRects - Stored positions for all cards, from the view's getVirtualRects
 * @param onMountItem - Callback to mount an unmounted card (returns mounted element)
 */
export function handleArrowNavigation(
  e: KeyboardEvent,
  currentCard: HTMLElement,
  onNavigate: (targetCard: HTMLElement, index: number) => void,
  virtualRects: readonly VirtualCardRect[],
  onMountItem: (index: number) => HTMLElement | null
): void {
  if (virtualRects.length <= 1) return;
  const currentIndex = virtualRects.findIndex((r) => r.el === currentCard);
  if (currentIndex === -1) return;

  const targetIndex = findNavigationTarget(
    e.key,
    virtualRects[currentIndex],
    virtualRects,
    currentIndex,
    hasRowLayout(currentCard)
  );
  if (targetIndex < 0) return;

  const target = virtualRects[targetIndex];
  const targetEl = target.el ?? onMountItem(target.index);
  if (!targetEl) return;

  const plan = planCardReveal(targetEl, e.key);
  // Un-hide before the callback, never after: under content-visibility: hidden
  // the card measures clientWidth 0, so any measurement the callback runs finds
  // nothing to measure.
  targetEl.classList.remove(CONTENT_HIDDEN_CLASS);
  // The view's own un-hide pass catches up only the cards it un-hides itself, so the rows a gradient pass skipped while this one was hidden are refreshed here
  if (hasStaleScrollGradients(targetEl)) {
    initializeScrollGradientsForCards([targetEl]);
  }
  // A poster clip skipped while it was hidden too, after the row fades as the views' reveals order it. Only while still clippable: the view can leave static mode while a card is hidden.
  if (hasStalePosterClip(targetEl) && isClippablePosterCard(targetEl)) {
    clipPosterStaticOverflowBatch([targetEl]);
  }
  onNavigate(targetEl, target.index);
  targetEl.focus({ preventScroll: true });
  revealCard(targetEl, plan, e.repeat);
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

/** Whether a card lies wholly inside the port, so revealing it needs no scroll. */
function isWhollyInside(cardRect: DOMRect, portRect: DOMRect): boolean {
  return cardRect.top >= portRect.top && cardRect.bottom <= portRect.bottom;
}

/** Where the vertical-reveal rules land a card that is not fully visible in
 *  `port` — the rule `planCardReveal`'s vertical branch and `revealIfClipped`
 *  both need, extracted so it lives in one place. Null means the card is
 *  already fully visible, so no scroll is needed at all; a caller that wants
 *  the browser's own minimal scroll for that case substitutes `nearest`, as
 *  revealCard does while an earlier reveal is still in flight. */
export function verticalRevealBlock(
  cardRect: DOMRect,
  portRect: DOMRect
): 'start' | 'end' | null {
  if (isWhollyInside(cardRect, portRect)) return null;
  // A card taller than the port can show one edge or the other, never both.
  // The top edge wins — it is the invariant every other direction upholds, and
  // bottom-aligning an oversized card would push its title off the screen.
  if (cardRect.height > portRect.height) return 'start';
  // Otherwise align to whichever edge the card is missing from — by its
  // POSITION, not the key that reached it. Once the previously focused card
  // has scrolled out of view, the key's direction says nothing about which
  // side of the port the target sits on: ArrowUp can land on a card below
  // the port, ArrowDown on one above it. Aligning by key sent the view past
  // the target to the far edge instead of the near one it needed.
  return cardRect.top < portRect.top ? 'start' : 'end';
}

/** Where a press's target lands, and the scroll port it lands in, found once per press. */
export interface CardRevealPlan {
  /** Where `scrollIntoView` puts the target, or null when it already lies wholly inside the port. */
  block: ScrollLogicalPosition | null;
  /** The target's scroll port, or null when no ancestor scrolls. */
  port: HTMLElement | null;
}

/** Where `scrollIntoView` should put a card the navigation just landed on.
 *
 *  A fully visible target needs no scroll and gets a null block, except a card
 *  arriving in the view's top row, which goes to the very top. Otherwise the
 *  answer depends on the direction of travel — see the comments in the body.
 *
 *  MUST be called before `focus()`, which scrolls the element itself unless
 *  passed `preventScroll` and would otherwise decide this question first. */
export function planCardReveal(card: HTMLElement, key: string): CardRevealPlan {
  const port = findScrollPort(card);
  // Nothing to measure against, so the browser's own minimal scroll is the only safe reveal
  if (!port) return { block: 'nearest', port };
  const portRect = port.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();

  // Vertical movement aligns the target to the top whenever any of it is out of
  // view. `nearest` scrolls the bare minimum to fit the card, which for a
  // partly-visible target leaves it wherever that lands with the previous row
  // still on screen — measured at 79-99px down the port with the row above
  // ending 71-91px in. That reads as the view having stopped halfway.
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    // Arriving in the view's top row always ends at the very top, even when the
    // card itself is already in view: revealCard scrolls to zero for it, and
    // stopping anywhere short leaves the heading or the view's inset clipped.
    if (key === 'ArrowUp' && port.scrollTop > 0 && isInViewTopRow(card)) {
      return { block: 'start', port };
    }
    return { block: verticalRevealBlock(cardRect, portRect), port };
  }

  // Horizontal movement guarantees only that the card's TOP edge is visible.
  // `nearest` scrolls the minimum to fit the card, which already reveals a
  // top-clipped card's top edge and never hides it when only the bottom is
  // clipped — so the sole gap is a card TALLER than the port, where nothing
  // fits and `nearest` may settle on the bottom edge instead. Top-aligning only
  // when the top is actually out of view keeps a sideways press from scrolling
  // further than the invariant needs.
  if (cardRect.top < portRect.top) return { block: 'start', port };
  return {
    block: isWhollyInside(cardRect, portRect) ? null : 'nearest',
    port,
  };
}

/** What to align to the top of the port.
 *
 *  Normally the card. But a card that starts its group has a group heading just
 *  above it, and aligning the card alone leaves that heading off-screen with its
 *  cards apparently belonging to nothing. Aligning the whole group section puts
 *  the heading at the top and the card directly beneath it.
 *
 *  The SECTION rather than the heading itself: the section's top edge is the
 *  heading's own, and aligning the wrapper takes the heading's margins with it.
 *
 *  "Starts its group" is the card's offset within the section rather than a row
 *  index, because on the virtualized path a group's earlier rows may be
 *  unmounted and a row test would misread a card deep in the group as its
 *  first. One card height separates the two cases with room to spare —
 *  measured, a first-row card sits ~46px into its section and a second-row card
 *  ~344px, against card heights of 286px. */
function findRevealAnchor(card: HTMLElement): HTMLElement {
  const section = card.closest<HTMLElement>(GROUP_SECTION_SELECTOR);
  if (!section?.querySelector(GROUP_HEADING_SELECTOR)) return card;
  return isInFirstRowOf(card, section) ? section : card;
}

/** Whether a card sits in the first row of `scope`, by its offset from the
 *  scope's top — see findRevealAnchor for why an offset and not a row index. */
function isInFirstRowOf(card: HTMLElement, scope: HTMLElement): boolean {
  const cardRect = card.getBoundingClientRect();
  const offset = cardRect.top - scope.getBoundingClientRect().top;
  return offset >= 0 && offset <= cardRect.height;
}

/** Whether a card is in the view's top row: the first row of the first group,
 *  or of an ungrouped view, so that only the view's own inset lies above it.
 *  Read from the group structure rather than from which cards are mounted,
 *  because on the virtualized path a group above may simply have none mounted. */
function isInViewTopRow(card: HTMLElement): boolean {
  const section = card.closest<HTMLElement>(GROUP_SECTION_SELECTOR);
  // Ungrouped Masonry is flat: its cards sit straight in the container
  if (!section) {
    // Not parentElement — a Masonry card's parent is its slot, whose rect is 0,0,0x0.
    const scope = card.closest<HTMLElement>(MASONRY_CONTAINER_SELECTOR);
    return !!scope && isInFirstRowOf(card, scope);
  }
  // Any group above disqualifies it, a folded one included: scrolling to zero
  // would bring that folded header back on screen, and the first open group's
  // own header already comes in through the usual section anchor.
  for (
    let previous = section.previousElementSibling;
    previous;
    previous = previous.previousElementSibling
  ) {
    if (previous.matches(GROUP_SECTION_SELECTOR)) return false;
  }
  return isInFirstRowOf(card, section);
}

/** Whether no part of the card lies inside its scroll port, so its ring cannot be seen at all. */
function isOutsideScrollPort(card: HTMLElement): boolean {
  const port = findScrollPort(card);
  if (!port) return false;
  const portRect = port.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();
  return cardRect.bottom <= portRect.top || cardRect.top >= portRect.bottom;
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

/** One reveal, from its scroll's issue to the end of its drift correction. */
interface RevealToken {
  /** The card the reveal brings into view. */
  card: HTMLElement;
  /** The correction's next sample, or null while none is scheduled. */
  sampleTimer: number | null;
  /** Ends the correction's user-scroll-intent watch, or null while none runs. */
  disposeIntentWatch: (() => void) | null;
}

/** The reveal still in flight — its two-frame step pending, or its scroll or drift correction still running — or null once it finishes or is canceled. Every deferred step checks this one token, so whatever supersedes or cancels a reveal stops all of it: a correction samples for up to SCROLL_SETTLE_SAMPLES intervals, which outlasts a fast key repeat, and left running it re-asserted the PREVIOUS card's edge in the middle of the new card's scroll, so the view visibly fought itself (the "jumps around frantically" report). A superseded two-frame step pulled the pane back to a card focus had left the same way. */
let inFlightReveal: RevealToken | null = null;

/** End `token`'s reveal while it is still the one in flight, by cancellation or because it ran to a conclusion. A no-op for a superseded token, whose sample timer and watch were already cleared when it was superseded. */
function endReveal(token: RevealToken): void {
  if (inFlightReveal !== token) return;
  inFlightReveal = null;
  if (token.sampleTimer !== null) window.clearTimeout(token.sampleTimer);
  token.sampleTimer = null;
  token.disposeIntentWatch?.();
  token.disposeIntentWatch = null;
}

/** Stop the reveal in flight: its pending two-frame step, its scroll's re-assert and its drift correction alike. */
export function cancelPendingReveal(): void {
  if (inFlightReveal) endReveal(inFlightReveal);
}

/** Whether `card`'s reveal is still bringing it into view. */
function isRevealInFlight(card: HTMLElement): boolean {
  return inFlightReveal?.card === card;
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
 *  The aligned modes are judged against the edge the scroll was aiming for, not
 *  against where the element sat when the scroll was issued: a first press's
 *  reveal is smooth, so at that moment it had not moved yet, and the old "has it
 *  moved since" test fired after every smooth `start`, snapping a landing that was
 *  only 0.5px off — one device pixel, seen as an overshoot and snap back. At
 *  most one correction, taken instantly so it cannot restart the race.
 *
 *  A landing that holds for SETTLED_SAMPLES_TO_EXIT samples in a row ends the watch early. A null `block` judges nothing: the top row's scroll to zero is watched only so its reveal stays in flight until it stops. */
function correctAfterScroll(
  token: RevealToken,
  el: HTMLElement,
  port: HTMLElement,
  block: ScrollLogicalPosition | null
): void {
  const win = getOwnerWindow(el);
  // Read once: scroll padding and margin do not change while one reveal runs, and each read resolves style
  const portStyle = win.getComputedStyle(port);
  // `start` puts the top of the element's scroll-margin box on the port's
  // padding edge, so a group section, whose scroll margin cancels part of
  // the padding, is judged against its own landing line.
  const startLine =
    block === 'start'
      ? (parseFloat(portStyle.scrollPaddingTop) || 0) +
        (parseFloat(win.getComputedStyle(el).scrollMarginTop) || 0)
      : 0;
  const endPadding =
    block === 'end' ? parseFloat(portStyle.scrollPaddingBottom) || 0 : 0;
  let remaining = SCROLL_SETTLE_SAMPLES;
  let settledInPlace = 0;
  let previousScrollTop = Number.NaN;
  const schedule = () => {
    // `window`, NOT the card's own window: a timer scheduled on a popout is destroyed when it closes, and check() already stands down once the card is gone
    token.sampleTimer = window.setTimeout(check, SCROLL_SETTLE_INTERVAL_MS);
  };
  const isOffTarget = (judged: ScrollLogicalPosition): boolean => {
    const portRect = port.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    // `nearest` corrects only a card that genuinely does not fit; nudging one
    // that is merely off-center would undo its deliberate minimal scroll. The
    // two aligned modes are held to their exact edge instead, because a smooth
    // scroll settling a few pixels short leaves a visible misalignment that
    // `isClipped` is happy with — measured at 14-23px below a `scroll-padding`
    // of 8 before this branch existed.
    if (judged === 'start') {
      return (
        Math.abs(elRect.top - portRect.top - startLine) > SCROLL_DRIFT_TOLERANCE
      );
    }
    if (judged === 'end') {
      // An oversized card never reaches here — planCardReveal sends it to
      // `start` — so this can never fight a card that cannot fit.
      return (
        Math.abs(
          elRect.bottom - portRect.top - (portRect.height - endPadding)
        ) > SCROLL_DRIFT_TOLERANCE
      );
    }
    return isClipped(el, port);
  };
  const check = () => {
    token.sampleTimer = null;
    if (!el.isConnected) return endReveal(token);
    // Judge only a STOPPED scroll. Correcting mid-animation re-scrolls instantly
    // and the smooth scroll then carries on to its own target, overriding the
    // correction — which is why bottom-aligned cards kept settling 14-22px short
    // of the padding edge while the correction appeared to be working.
    const settled = port.scrollTop === previousScrollTop;
    previousScrollTop = port.scrollTop;
    if (!settled) {
      settledInPlace = 0;
      if (--remaining > 0) schedule();
      else endReveal(token);
      return;
    }
    if (block !== null && isOffTarget(block)) {
      el.scrollIntoView({ block, behavior: 'auto' });
      return endReveal(token);
    }
    if (++settledInPlace >= SETTLED_SAMPLES_TO_EXIT || --remaining <= 0) {
      return endReveal(token);
    }
    schedule();
  };
  // A genuine user scroll must abort the correction instantly rather than have
  // it re-assert over the input — the scroll event itself can't tell the two
  // apart (see user-scroll-intent.ts) — so this watches the port for the
  // correction's whole lifetime, across every sample until it completes or its
  // reveal is canceled.
  token.disposeIntentWatch = watchUserScrollIntent(port, () =>
    endReveal(token)
  );
  schedule();
}

/** Bring a card into view the way an arrow key would, but aligned by the
 *  card's POSITION rather than by a key — for a focus move whose target,
 *  unlike an arrow's, is not chosen from what is on screen. A successor above
 *  the pane comes in top-aligned, one below comes in bottom-aligned, and a
 *  fully visible one — which includes every card that slid into the deleted
 *  slot — leaves the view alone. */
export function revealIfClipped(card: HTMLElement): void {
  const port = findScrollPort(card);
  if (!port) return;
  const block = verticalRevealBlock(
    card.getBoundingClientRect(),
    port.getBoundingClientRect()
  );
  if (block) revealCard(card, { block, port });
}

/** Run a press's planned scroll. `held` marks a key-repeat press.
 *
 *  - **Held key**: jumps instantly in the same task as the focus, then re-asserts the jump instantly two frames out.
 *  - **First press, `nearest`**: scrolls smoothly at once.
 *  - **First press, `start` / `end`**: scrolls smoothly two frames out.
 *
 *  `start` and `end` wait two frames on the smooth path, and a held key's jump is re-asserted after them, because reaching an off-screen card on the virtualized path mounts it first, and the mount's own layout work — placeholder heights, row recomputation, the scroll compensation that keeps the anchor still — lands after the call and overrode an immediate scroll.
 *
 *  A target already wholly inside the port scrolls nowhere, unless an earlier reveal is still in flight. */
function revealCard(
  card: HTMLElement,
  plan: CardRevealPlan,
  held = false
): void {
  const earlierRevealInFlight = !!inFlightReveal?.card.isConnected;
  // Superseded in every case, a target needing no scroll included: left running, an earlier reveal would pull the pane back to a card focus has left
  cancelPendingReveal();
  // An earlier reveal's smooth scroll keeps animating after its token is canceled and can carry a target that is in view now out of it, and only a fresh `nearest` scroll replaces that animation. With nothing in flight the pane is at rest, so a wholly visible target needs neither scroll nor correction.
  if (plan.block === null && !earlierRevealInFlight) return;
  const block = plan.block ?? 'nearest';
  const { port } = plan;
  const token: RevealToken = {
    card,
    sampleTimer: null,
    disposeIntentWatch: null,
  };
  inFlightReveal = token;
  const frameOptions = {
    isStale: () => !card.isConnected || inFlightReveal !== token,
    onStale: () => endReveal(token),
  };
  const alignAndCorrect = (behavior: ScrollBehavior): void => {
    const anchor = alignCardForReveal(card, port, block, behavior);
    if (!port) return endReveal(token);
    // A null anchor is the top row's scroll to zero, which has nothing to correct but is still watched until it stops, so its reveal stays in flight while it animates
    correctAfterScroll(token, anchor ?? card, port, anchor ? block : null);
  };

  if (held) {
    // A held key repeats every 30-80ms, and each repeat restarted the smooth scroll from rest before it gathered speed: measured at the 75ms macOS repeat, the pane gained ~35px per repeat against a ~140px row, leaving the ring 2310px below the pane in Grid and 201px in Masonry. Jumping in the same task as the focus lands every repeat before the next paint, so the ring never leaves the pane.
    // So card-view-shared's key-scroll guard (onScrollKey) takes no stamp from a Left/Right repeat. An Up/Down repeat still stamps it: with no card focused, that repeat is a native smooth scroll
    alignCardForReveal(card, port, block, 'instant');
    // Re-asserted after two frames, for the mount layout work that lands after this call — see revealCard's docblock
    afterTwoFrames(
      getOwnerWindow(card),
      () => alignAndCorrect('instant'),
      frameOptions
    );
    return;
  }
  if (block === 'nearest') {
    alignAndCorrect('smooth');
    return;
  }
  afterTwoFrames(
    getOwnerWindow(card),
    // Always animated. A wholly-off-screen target used to jump instantly, on the theory that a smooth scroll would crawl across the distance, but the branch keyed off whether the PREVIOUS card happened to leave the target a pixel inside the pane or a pixel outside it — measured flipping between a 32-frame animation and a 2-frame jump over a 4px difference, which reads as random. Chromium caps smooth-scroll duration rather than scaling it with distance, so the long case it protected costs little.
    () => alignAndCorrect('smooth'),
    frameOptions
  );
}

/** Scroll the pane so `card` sits at `block`. Returns the element the scroll aligned, which the drift correction then watches, or null when the view's top row went to the very top. */
function alignCardForReveal(
  card: HTMLElement,
  port: HTMLElement | null,
  block: ScrollLogicalPosition,
  behavior: ScrollBehavior
): HTMLElement | null {
  if (block === 'nearest') {
    card.scrollIntoView({ block, behavior });
    return card;
  }
  // The top row goes to the very top rather than to the scroll padding: only the view's inset lies above it, and the padding would leave a sliver of it hidden. No correction — mounts during the scroll land below the top, so nothing can move a scrollTop of zero.
  if (block === 'start' && port && isInViewTopRow(card)) {
    port.scrollTo({ top: 0, behavior });
    return null;
  }
  // The group-section anchor exists to pull a heading into view ABOVE the card, which only means anything when the card is going to the top. A bottom-aligned card leaves its heading on screen anyway, one card height up, so anchoring the section there would scroll well past the target.
  const anchor = block === 'start' ? findRevealAnchor(card) : card;
  anchor.scrollIntoView({ block, behavior });
  return anchor;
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
  return !card.closest(MASONRY_VIEW_SELECTOR);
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
function findNavigationTarget(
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
  return !!doc.querySelector(MODAL_CONTAINER_SELECTOR);
}

/** Check if image viewer should block keyboard navigation for a container. */
export function isImageViewerBlockingNav(
  container: HTMLElement | null
): boolean {
  // O(1) module state before a document-wide query: this runs on every arrow
  // keypress, once per open Grid or Masonry view, and no image viewer open is the common case
  if (!hasOpenViewer()) return false;
  const doc = container?.ownerDocument ?? document;
  // A closing clone stays mounted, and keeps `.is-zoomed`, for the length of its
  // close animation — but its keys are already gone, so it must not keep
  // blocking card navigation for those frames.
  // Any open image viewer blocks every view in its document: it covers the whole
  // window, so no card behind it is reachable whichever view owns it.
  return !!doc.querySelector(OPEN_IMAGE_VIEWER_SELECTOR);
}

/**
 * Container element with focus management properties
 *
 * @property _keyboardNavActive - When true, shows focus ring on focused card.
 *   Set true on keyboard activation, false on mouse click, Escape, or focusout.
 * @property _focusCleanup - Cleanup function for focusout listener, used to
 *   prevent duplicate handler registration on re-initialization.
 * @property _ringFadeTimer - Closes the window in which the ring may animate in.
 * @property _navDeleteHold - True while a delete is in flight, which suppresses the focusout reset. See holdKeyboardNavAcrossDelete.
 * @property _navDeleteHoldTimer - Ceiling on a completed delete's hold. See lapseKeyboardNavHold.
 */
export interface FocusManagedContainer extends HTMLElement {
  _keyboardNavActive?: boolean;
  _focusCleanup?: () => void;
  _ringFadeTimer?: number;
  _navDeleteHold?: boolean;
  _navDeleteHoldTimer?: number;
}

/** Class mirroring `_keyboardNavActive` so CSS can see it.
 *  The focus ring cannot key on `:focus-visible`: WebKit does not carry that
 *  state across a script-driven `focus()`, so arrow navigation — which is
 *  nothing but script-driven focus — drew no ring on iPadOS at all, except on
 *  cards at a grid edge where the arrow found no neighbor and focus never
 *  moved. Chromium carries it, which is why desktop looked correct. */
const KEYBOARD_NAV_CLASS = 'dynamic-views-keyboard-nav';

/** Marks the window in which the ring is allowed to animate. The ring and the
 *  card border share one box-shadow on `.card::after`, so the CSS cannot give
 *  them separate timings — it suppresses the shared transition for as long as
 *  navigation is running, and this class lifts the suppression for the fade IN.
 *  The fade OUT needs no marker: deactivation removes KEYBOARD_NAV_CLASS, which
 *  stops the suppressing rule matching at all. */
const RING_FADE_CLASS = 'dynamic-views-keyboard-nav-fading';

/** Fallback for the fade window when the duration custom property is missing or
 *  unparseable — the same 140ms the stylesheet falls back to. */
const RING_FADE_FALLBACK_MS = 140;

/** Ceiling on a completed delete's hold, in case its render never replaces the container. Counted from the prompt settling, never from the keypress: Obsidian can follow the confirmation with a second prompt about unlinked attachments, and a ceiling that ran out while the user read the first let the second one's focusout switch navigation off. */
const NAV_DELETE_HOLD_MS = 2000;

/** The ring's fade length, in milliseconds, as the stylesheet resolves it. Read
 *  from the container rather than hardcoded so a theme overriding Obsidian's
 *  `--anim-duration-fast` moves the JS window with it. */
function readRingFadeMs(container: HTMLElement): number {
  const fadeMs = parseCssTimeMs(
    getOwnerWindow(container)
      .getComputedStyle(container)
      .getPropertyValue('--dynamic-views-anim-duration-fast')
  );
  return fadeMs !== null && fadeMs > 0 ? fadeMs : RING_FADE_FALLBACK_MS;
}

/** Single writer for keyboard-nav visibility: the property drives JS decisions,
 *  the class drives the ring, and they must never disagree. */
export function setKeyboardNavActive(
  container: HTMLElement | null,
  active: boolean,
  options?: { animate?: boolean }
): void {
  if (!container) return;
  const el = container as FocusManagedContainer;
  const wasActive = el._keyboardNavActive === true;
  el._keyboardNavActive = active;
  container.classList.toggle(KEYBOARD_NAV_CLASS, active);
  if (active === wasActive) return;

  // `window`, NOT getOwnerWindow(container): a timer scheduled on a popout window
  // dies with that window, so its callback silently never runs. Timers are
  // process-level and fire wherever they were scheduled from, so the main window
  // is both correct and safe — see docs/patterns/popout-window-safety.md.
  window.clearTimeout(el._ringFadeTimer);
  el._ringFadeTimer = undefined;
  // Moving the ring between cards never reaches here — the flag is already true
  // — so only the ring's first appearance opens a fade window. Removing the
  // class mid-transition would cancel the fade, so the window outlasts it.
  if (!active) {
    container.classList.remove(RING_FADE_CLASS);
    // A ring switched off has nothing left to reveal, so Escape, a click or focus leaving the view stops this view's pending scroll and correction from pulling the pane after a card the user has left. Another view's reveal is not this one's to stop.
    if (inFlightReveal && container.contains(inFlightReveal.card)) {
      cancelPendingReveal();
    }
    return;
  }
  // A ring restored under the user rather than summoned by them must not fade in:
  // after a delete the successor card is already where the eye is, and animating
  // reads as a second event.
  if (options?.animate === false) return;
  container.classList.add(RING_FADE_CLASS);
  el._ringFadeTimer = window.setTimeout(() => {
    container.classList.remove(RING_FADE_CLASS);
    el._ringFadeTimer = undefined;
  }, readRingFadeMs(container));
}

/** Keep keyboard-nav visibility alive across a delete's focus churn.
 *
 *  A confirmation modal takes focus off the card, and that focusout carries a
 *  null relatedTarget, so the container's own handler would deactivate nav —
 *  leaving a canceled delete's card ringless once the modal hands focus back.
 *  Holds for as long as the prompt is open. The cancel path releases it; a completed delete's render replaces the container instead, so completion only starts a ceiling — see lapseKeyboardNavHold. */
export function holdKeyboardNavAcrossDelete(
  container: HTMLElement | null
): void {
  if (!container) return;
  const el = container as FocusManagedContainer;
  window.clearTimeout(el._navDeleteHoldTimer);
  el._navDeleteHoldTimer = undefined;
  el._navDeleteHold = true;
}

/** Let a completed delete's hold run out. Its render normally replaces the container first, so this is only a ceiling. */
export function lapseKeyboardNavHold(container: HTMLElement | null): void {
  if (!container) return;
  const el = container as FocusManagedContainer;
  // Main window, never the popout's — see the note in setKeyboardNavActive.
  window.clearTimeout(el._navDeleteHoldTimer);
  el._navDeleteHoldTimer = window.setTimeout(() => {
    el._navDeleteHold = false;
    el._navDeleteHoldTimer = undefined;
  }, NAV_DELETE_HOLD_MS);
}

/** End the hold set by holdKeyboardNavAcrossDelete. */
export function releaseKeyboardNavHold(container: HTMLElement | null): void {
  if (!container) return;
  const el = container as FocusManagedContainer;
  window.clearTimeout(el._navDeleteHoldTimer);
  el._navDeleteHoldTimer = undefined;
  el._navDeleteHold = false;
}

/** Stands in for `:focus` in the ring's selector. Obsidian's delete confirmation takes focus the moment it opens, so a ring keyed on focus alone left the card being decided about ringless under the dialog. */
const RING_HELD_CLASS = 'dynamic-views-ring-held';

/** Keep drawing `card`'s ring while something else holds focus, or stop. Still shows only while nav is active, like the ring itself. */
export function setCardRingHeld(card: HTMLElement, held: boolean): void {
  card.classList.toggle(RING_HELD_CLASS, held);
}

/** The card that takes a deleted card's place inside its own group.
 *
 *  `groupIndices` are the group's POST-render indices, ascending; `deletedIndex`
 *  is the deleted card's PRE-render one. The two index spaces differ on purpose:
 *  a full render renumbers items from scratch, so the deleted index is never
 *  present afterwards and the first surviving index at or after it is exactly the
 *  card that shifted into the vacated slot.
 *
 *  When the deleted card was its group's last, nothing shifted up, so the last
 *  index below it — the group's new final card — takes focus instead. An empty
 *  group returns null: the delete emptied it, and `resolveEmptiedGroupSuccessor`
 *  looks beyond it. */
export function resolveSuccessorIndex(
  groupIndices: readonly number[],
  deletedIndex: number
): number | null {
  let previous: number | null = null;
  for (const index of groupIndices) {
    if (index >= deletedIndex) return index;
    previous = index;
  }
  return previous;
}

/** The card that takes focus when a delete empties its group: the first card of
 *  the nearest group below that still has one, else the last card of the nearest
 *  group above. Each entry holds one group's post-render indices, ascending, and
 *  both lists run nearest group first. A folded group renders no cards, so it
 *  arrives empty and is passed over. Null when no other group has a card. */
export function resolveEmptiedGroupSuccessor(
  below: readonly (readonly number[])[],
  above: readonly (readonly number[])[]
): number | null {
  for (const indices of below) {
    if (indices.length > 0) return indices[0];
  }
  for (const indices of above) {
    if (indices.length > 0) return indices[indices.length - 1];
  }
  return null;
}

/** The candidate nearest a point, by squared distance — monotonic in the real
 *  distance, so the square root would only cost time. Ties go to the first
 *  candidate, which in a group's item order is the earlier card. */
export function findNearestIndex(
  candidates: readonly { index: number; x: number; y: number }[],
  origin: { x: number; y: number }
): number | null {
  let nearest: number | null = null;
  let nearestDistance = Infinity;
  for (const candidate of candidates) {
    const dx = candidate.x - origin.x;
    const dy = candidate.y - origin.y;
    const distance = dx * dx + dy * dy;
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = candidate.index;
    }
  }
  return nearest;
}

/** Whether an element holds DOM focus, or contains what does. Virtual scroll
 *  uses it to leave the focused card mounted. */
export function holdsFocus(el: HTMLElement | null): boolean {
  if (!el?.isConnected) return false;
  return el.contains(el.ownerDocument.activeElement);
}

/**
 * Initialize focus management on a container element.
 * Sets up focusout handler and initializes state.
 * Call this when container is created/re-created.
 * @returns Cleanup function to remove handlers
 */
export function initializeContainerFocus(container: HTMLElement): () => void {
  const el = container as FocusManagedContainer;

  // Skip if already initialized (avoid duplicate handlers)
  if (el._focusCleanup) {
    return el._focusCleanup;
  }

  // Initialize focus state
  setKeyboardNavActive(el, false);

  // Reset keyboard nav mode when focus leaves this view's cards
  const handleFocusout = (e: FocusEvent) => {
    // A delete in flight has parked focus on one of its prompts, so this
    // would strip the ring from a card the user may yet decide to keep.
    if (el._navDeleteHold) return;
    const relatedTarget = e.relatedTarget as HTMLElement | null;
    // Only a card in THIS container keeps nav on: a card in another view is that view's to activate. `contains` rather than an `instanceof Node` test, which is false for a popout's elements; optional chaining on classList because a relatedTarget need not be an element.
    if (!(
      relatedTarget?.classList?.contains(CARD_CLASS) &&
      el.contains(relatedTarget)
    )) {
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
      CARD_SELECTOR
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
    window.clearTimeout(el._ringFadeTimer);
    el._ringFadeTimer = undefined;
    releaseKeyboardNavHold(container);
    container.classList.remove(RING_FADE_CLASS);
    delete el._focusCleanup;
  };

  return el._focusCleanup;
}

/**
 * Setup keyboard navigation for hover-to-start pattern.
 * Handles the initial activation of visible focus from arrow keys.
 *
 * Priority order:
 * 1. If any card is visibly focused, defer to that card's keydown handler —
 *    unless its ring lies wholly outside its scroll pane with no reveal of it
 *    still in flight, and another card holds hover intent: that card then takes
 *    the press as in 2
 * 2. If hovering over a card, visibly focus that card
 * 3. If a card has DOM focus (but not visible), activate visible focus
 * 4. Otherwise, do nothing (let arrow keys scroll the page, etc.)
 *
 * Uses capture phase to intercept before individual card handlers.
 * @returns `cleanup` to remove the event listener, and `reattach` — call once the container exists and again after the view changes document; idempotent.
 */
export function setupHoverKeyboardNavigation(
  getHoveredCard: () => HTMLElement | null,
  getContainerRef: () => FocusManagedContainer | null,
  /** Runs for the press that STARTS navigation from a hovered card. That press is
   *  swallowed here, so the card's own keydown branch — which handles the preview
   *  for every later press — never sees it. */
  onNavigationStart?: (e: KeyboardEvent, cardEl: HTMLElement) => void
): { cleanup: () => void; reattach: () => void } {
  const handleKeydown = (e: KeyboardEvent) => {
    // Cheapest test first: this listener is document-level and capture-phase,
    // one instance per open Grid or Masonry view, so it sees every keystroke in the
    // window — including typing in an editor in another pane
    if (!isArrowKey(e.key)) return;

    const containerRef = getContainerRef();
    const doc = containerRef?.ownerDocument ?? document;
    const hoveredCard = getHoveredCard();
    const activeEl = doc.activeElement as HTMLElement | null;
    const focusedCard = activeEl?.classList.contains(CARD_CLASS)
      ? activeEl
      : null;

    // Case 4: Not hovering and no card has DOM focus → do nothing. Settled before the guards below, which query the document, because it is the common case for an arrow pressed anywhere else in the window.
    if (!hoveredCard?.isConnected && !focusedCard) return;
    // An arrow typed into an editor or input belongs to it, even while a card holds hover intent
    if (isEditableKeyTarget(e.target)) return;
    if (isImageViewerBlockingNav(containerRef)) return;
    if (isModalOpen(doc)) return;

    // Check the DOM-focused card's container for visible focus state
    const focusedCardContainer =
      focusedCard?.closest<FocusManagedContainer>(
        CARD_VIEW_CONTAINER_SELECTOR
      ) ?? null;
    const isVisiblyFocused = focusedCardContainer?._keyboardNavActive === true;

    // Case 1: Any card is visibly focused → let card's keydown handler navigate
    // Return early so the card's handler (in shared-renderer) can call
    // handleArrowNavigation() to move focus to an adjacent card
    // Except when the ring has left the pane and a card here holds hover intent: the pointer then marks where the user is, and navigating from the unseen card scrolled the pane away from it — measured, from 3000 back to 266. A ring still partly in view keeps navigating, and so does one whose reveal is still in flight: a quick press lands while the previous press's scroll is still bringing the ring in, so only a user scroll can leave it unseen.
    const hoverTakesOverUnseenRing =
      focusedCard !== null &&
      isVisiblyFocused &&
      !!hoveredCard?.isConnected &&
      hoveredCard !== focusedCard &&
      !isRevealInFlight(focusedCard) &&
      isOutsideScrollPort(focusedCard);
    if (isVisiblyFocused && !hoverTakesOverUnseenRing) return;

    // Case 2: Hovering over a card → visibly focus that card
    // Hover takes priority because user's cursor indicates intent
    if (hoveredCard?.isConnected) {
      e.preventDefault();
      e.stopImmediatePropagation();
      onNavigationStart?.(e, hoveredCard);

      if (containerRef?.isConnected) {
        setKeyboardNavActive(containerRef, true);
      }

      // The roving tabindex follows from the card's own focus listener, which reports its item index; a count of mounted cards would misnumber every card past an unmounted one
      hoveredCard.focus();
      return;
    }

    // Case 3: Not hovering but card has DOM focus → activate visible focus
    // and let the event propagate to the card's keydown handler for navigation.
    // Do NOT call preventDefault/stopImmediatePropagation — the card's own
    // keydown handler must receive this event to perform arrow navigation.
    // Only activate for cards in OUR container — when multiple views exist,
    // each registers this handler, and we must not activate focus cross-view.
    if (focusedCardContainer && focusedCardContainer === containerRef) {
      setKeyboardNavActive(focusedCardContainer, true);
    }
  };

  // Binds to the container's own document (popout-safe), and only once the container exists: the view calls reattach() when it creates it. Never poll for it — a view Bases feeds no data never renders, and a zero-delay poll spun ~210 times a second for as long as such a view stayed loaded.
  let listenerDoc: Document | null = null;

  const attach = () => {
    const doc = getContainerRef()?.ownerDocument;
    if (!doc || listenerDoc === doc) return;
    if (listenerDoc)
      listenerDoc.removeEventListener('keydown', handleKeydown, {
        capture: true,
      });
    doc.addEventListener('keydown', handleKeydown, { capture: true });
    listenerDoc = doc;
  };
  attach();

  return {
    cleanup: () => {
      if (listenerDoc)
        listenerDoc.removeEventListener('keydown', handleKeydown, {
          capture: true,
        });
    },
    reattach: attach,
  };
}
