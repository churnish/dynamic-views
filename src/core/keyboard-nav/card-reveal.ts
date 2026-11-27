/** Bringing a navigation target into view: where it lands, the scroll that takes it there, and the drift correction after. */

import { afterTwoFrames } from '../../utils/after-two-frames';
import { getOwnerWindow } from '../../utils/owner-window';
import { watchUserScrollIntent } from '../user-scroll-intent';

const GROUP_SECTION_SELECTOR = '.dynamic-views-group-section';
const GROUP_HEADING_SELECTOR = '.bases-group-heading';
/** Ungrouped Masonry's flat card container, which its top row is measured against. */
const MASONRY_CONTAINER_SELECTOR = '.masonry-container';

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
export function isOutsideScrollPort(card: HTMLElement): boolean {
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

/** Stop the reveal in flight only when its card sits inside `container`, so one view's ring switching off leaves another view's reveal running. */
export function cancelPendingRevealWithin(container: HTMLElement): void {
  if (inFlightReveal && container.contains(inFlightReveal.card)) {
    cancelPendingReveal();
  }
}

/** Whether `card`'s reveal is still bringing it into view. */
export function isRevealInFlight(card: HTMLElement): boolean {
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
export function revealCard(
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
