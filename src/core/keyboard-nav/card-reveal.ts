/** Bringing a navigation target into view: where it lands, the scroll that takes it there, and the drift correction after. */

import { afterTwoFrames } from '../../utils/after-two-frames';
import { getOwnerWindow } from '../../utils/owner-window';
import { watchUserScrollIntent } from '../user-scroll-intent';
import { isVerticalKey } from './nav-target';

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

/** How far a revealed element may drift from where the scroll left it before a correction is issued. Wide enough to ignore subpixel rounding, far below the 27px drift measured when late mounting shifts the content. */
const SCROLL_DRIFT_TOLERANCE = 4;

/** Where a reveal lands its target. `center` is never asked for, so the landing math leaves it out. */
type RevealBlock = 'start' | 'end' | 'nearest';

/** The scroll port a card sits in. Found by walking up rather than by naming a class, so this module stays free of the Bases DOM it renders into. `viewScroller`, the view's own scroller, counts whenever the walk reaches it and it overflows, whatever its computed overflow: a Tab's glide hold hides it while programmatic scrolls still move it, and a view that does not overflow still falls through to the note around it. */
function findScrollPort(
  el: HTMLElement,
  viewScroller: HTMLElement | null = null
): HTMLElement | null {
  const win = getOwnerWindow(el);
  let node = el.parentElement;
  while (node) {
    if (
      (node === viewScroller || hasScrollingOverflow(win, node)) &&
      node.scrollHeight > node.clientHeight
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

/** Whether `node`'s computed vertical overflow lets it scroll. */
function hasScrollingOverflow(win: Window, node: HTMLElement): boolean {
  const overflowY = win.getComputedStyle(node).overflowY;
  return overflowY === 'auto' || overflowY === 'scroll';
}

/** Every scroller above `port`, innermost first. Found once per reveal, with its port and before the reveal scrolls anything, since the walk reads each ancestor's computed style up to the document root and a held key's re-assert two frames later would repeat it. */
function findOuterScrollers(port: HTMLElement): HTMLElement[] {
  const scrollers: HTMLElement[] = [];
  for (let outer = findScrollPort(port); outer; outer = findScrollPort(outer)) {
    scrollers.push(outer);
  }
  return scrollers;
}

/** Whether a card lies wholly inside the port, so revealing it needs no scroll. */
function isWhollyInside(cardRect: DOMRect, portRect: DOMRect): boolean {
  return cardRect.top >= portRect.top && cardRect.bottom <= portRect.bottom;
}

/** Where the vertical-reveal rules land a card that is not fully visible in `port` — the rule `planCardReveal`'s vertical branch and `revealIfClipped` both need, extracted so it lives in one place. Null means the card is already fully visible, so no scroll is needed at all; a caller that wants the browser's own minimal scroll for that case substitutes `nearest`, as revealCard does while an earlier reveal is still in flight. */
export function verticalRevealBlock(
  cardRect: DOMRect,
  portRect: DOMRect
): 'start' | 'end' | null {
  if (isWhollyInside(cardRect, portRect)) return null;
  // A card taller than the port can show one edge or the other, never both. The top edge wins — it is the invariant every other direction upholds, and bottom-aligning an oversized card would push its title off the screen.
  if (cardRect.height > portRect.height) return 'start';
  // Otherwise align to whichever edge the card is missing from — by its POSITION, not the key that reached it. Once the previously focused card has scrolled out of view, the key's direction says nothing about which side of the port the target sits on: ArrowUp can land on a card below the port, ArrowDown on one above it. Aligning by key sent the view past the target to the far edge instead of the near one it needed.
  return cardRect.top < portRect.top ? 'start' : 'end';
}

/** Where a press's target lands, and the scroll port it lands in, found once per press. */
export interface CardRevealPlan {
  /** Where the reveal lands the target, or null when it already lies wholly inside the port. */
  block: RevealBlock | null;
  /** The target's scroll port, or null when no ancestor scrolls. */
  port: HTMLElement | null;
  /** Whether `port` is the view's own scroller, the only one the view's top row may scroll to the very top: a base in a note whose view does not overflow has the note's scroller as its port, and scrolling that to zero threw the note to its very top. */
  portIsViewScroller: boolean;
  /** The scrollers above `port`, innermost first, which the reveal keeps the target in sight of — see findOuterScrollers. */
  outerScrollers: readonly HTMLElement[];
}

/** A plan's outer scrollers when it has no port, shared so a press with nothing to scroll allocates nothing. */
const NO_SCROLLERS: readonly HTMLElement[] = [];

/** Where the reveal should put a card the navigation just landed on. `viewScroller` is the view's own scroller.
 *
 *  A fully visible target needs no scroll and gets a null block, except a card arriving in the view's top row, which goes to the very top. Otherwise the answer depends on the direction of travel — see the comments in the body.
 *
 *  MUST be called before `focus()`, which scrolls the element itself unless passed `preventScroll` and would otherwise decide this question first. */
export function planCardReveal(
  card: HTMLElement,
  key: string,
  viewScroller: HTMLElement | null
): CardRevealPlan {
  const port = findScrollPort(card, viewScroller);
  // Nothing to measure against, so the browser's own minimal scroll is the only safe reveal
  if (!port) {
    return {
      block: 'nearest',
      port,
      portIsViewScroller: false,
      outerScrollers: NO_SCROLLERS,
    };
  }
  const portIsViewScroller = port === viewScroller;
  const outerScrollers = findOuterScrollers(port);
  const portRect = port.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();

  // Vertical movement aligns the target to the top whenever any of it is out of view. `nearest` scrolls the bare minimum to fit the card, which for a partly-visible target leaves it wherever that lands with the previous row still on screen — measured at 79-99px down the port with the row above ending 71-91px in. That reads as the view having stopped halfway.
  if (isVerticalKey(key)) {
    // Arriving in the view's top row always ends at the very top, even when the card itself is already in view: revealCard scrolls to zero for it, and stopping anywhere short leaves the heading or the view's inset clipped.
    if (
      key === 'ArrowUp' &&
      portIsViewScroller &&
      port.scrollTop > 0 &&
      isInViewTopRow(card)
    ) {
      return { block: 'start', port, portIsViewScroller, outerScrollers };
    }
    return {
      block: verticalRevealBlock(cardRect, portRect),
      port,
      portIsViewScroller,
      outerScrollers,
    };
  }

  // Horizontal movement guarantees only that the card's TOP edge is visible. `nearest` scrolls the minimum to fit the card, which already reveals a top-clipped card's top edge and never hides it when only the bottom is clipped — so the sole gap is a card TALLER than the port, where nothing fits and `nearest` may settle on the bottom edge instead. Top-aligning only when the top is actually out of view keeps a sideways press from scrolling further than the invariant needs.
  if (cardRect.top < portRect.top) {
    return { block: 'start', port, portIsViewScroller, outerScrollers };
  }
  return {
    block: isWhollyInside(cardRect, portRect) ? null : 'nearest',
    port,
    portIsViewScroller,
    outerScrollers,
  };
}

/** What to align to the top of the port.
 *
 *  Normally the card. But a card that starts its group has a group heading just above it, and aligning the card alone leaves that heading off-screen with its cards apparently belonging to nothing. Aligning the whole group section puts the heading at the top and the card directly beneath it.
 *
 *  The SECTION rather than the heading itself: the section's top edge is the heading's own, and aligning the wrapper takes the heading's margins with it.
 *
 *  "Starts its group" is the card's offset within the section rather than a row index, because on the virtualized path a group's earlier rows may be unmounted and a row test would misread a card deep in the group as its first. One card height separates the two cases with room to spare — measured, a first-row card sits ~46px into its section and a second-row card ~344px, against card heights of 286px. */
function findRevealAnchor(card: HTMLElement): HTMLElement {
  const section = card.closest<HTMLElement>(GROUP_SECTION_SELECTOR);
  if (!section?.querySelector(GROUP_HEADING_SELECTOR)) return card;
  return isInFirstRowOf(card, section) ? section : card;
}

/** Whether a card sits in the first row of `scope`, by its offset from the scope's top — see findRevealAnchor for why an offset and not a row index. */
function isInFirstRowOf(card: HTMLElement, scope: HTMLElement): boolean {
  const cardRect = card.getBoundingClientRect();
  const offset = cardRect.top - scope.getBoundingClientRect().top;
  return offset >= 0 && offset <= cardRect.height;
}

/** Whether a card is in the view's top row: the first row of the first group, or of an ungrouped view, so that only the view's own inset lies above it. Read from the group structure rather than from which cards are mounted, because on the virtualized path a group above may simply have none mounted. */
function isInViewTopRow(card: HTMLElement): boolean {
  const section = card.closest<HTMLElement>(GROUP_SECTION_SELECTOR);
  // Ungrouped Masonry is flat: its cards sit straight in the container
  if (!section) {
    // Not parentElement — a Masonry card's parent is its slot, whose rect is 0,0,0x0.
    const scope = card.closest<HTMLElement>(MASONRY_CONTAINER_SELECTOR);
    return !!scope && isInFirstRowOf(card, scope);
  }
  // Any group above disqualifies it, a folded one included: scrolling to zero would bring that folded header back on screen, and the first open group's own header already comes in through the usual section anchor.
  for (
    let previous = section.previousElementSibling;
    previous;
    previous = previous.previousElementSibling
  ) {
    if (previous.matches(GROUP_SECTION_SELECTOR)) return false;
  }
  return isInFirstRowOf(card, section);
}

/** Whether no part of the card lies inside its scroll port, so its ring cannot be seen at all. `viewScroller` is the view's own scroller, as planCardReveal takes it. */
export function isOutsideScrollPort(
  card: HTMLElement,
  viewScroller: HTMLElement | null
): boolean {
  const port = findScrollPort(card, viewScroller);
  if (!port) return false;
  const portRect = port.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();
  return cardRect.bottom <= portRect.top || cardRect.top >= portRect.bottom;
}

/** Whether any part of the card lies outside its scroll port. */
function isClipped(card: HTMLElement, port: HTMLElement): boolean {
  const portRect = port.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();
  // A card taller than the port can never fit; correcting it would fight the smooth scroll forever.
  return (
    cardRect.height <= portRect.height && !isWhollyInside(cardRect, portRect)
  );
}

/** The lines a reveal lands an element on, in px down from the port's top edge — the ones `scrollIntoView` aligns to. */
interface LandingLines {
  /** Below the top scroll padding, moved by the element's own scroll margin, which a group section uses to cancel part of the padding. */
  start: number;
  /** Above the bottom scroll padding. */
  end: number;
}

function readLandingLines(el: HTMLElement, port: HTMLElement): LandingLines {
  const win = getOwnerWindow(el);
  const portStyle = win.getComputedStyle(port);
  return {
    start:
      (parseFloat(portStyle.scrollPaddingTop) || 0) +
      (parseFloat(win.getComputedStyle(el).scrollMarginTop) || 0),
    end:
      port.getBoundingClientRect().height -
      (parseFloat(portStyle.scrollPaddingBottom) || 0),
  };
}

/** How far `port` must scroll for `el` to land at `block` on `lines`. `start` and `end` go to their line; `nearest` goes the least distance that brings `el` between the two, as `scrollIntoView` would, so nowhere for an element already between them or one that covers both. One computation for the scroll and for the correction's judgment of it, so the two can never disagree about where the element belongs. */
function offsetToLanding(
  el: HTMLElement,
  port: HTMLElement,
  block: RevealBlock,
  lines: LandingLines
): number {
  const portTop = port.getBoundingClientRect().top;
  const elRect = el.getBoundingClientRect();
  const top = elRect.top - portTop;
  const bottom = elRect.bottom - portTop;
  if (block === 'start') return top - lines.start;
  if (block === 'end') return bottom - lines.end;
  const above = top < lines.start;
  const below = bottom > lines.end;
  if (above === below) return 0;
  // An element that fits aligns the edge it is missing, and one that does not aligns the other edge, as the CSSOM `nearest` rule does
  const fits = elRect.height <= lines.end - lines.start;
  return above === fits ? top - lines.start : bottom - lines.end;
}

/** Told of each smooth scroll a reveal issues that moves `scroller`. A scrollTop write cancels a running smooth scroll, so the view holds its compensating writes while one runs, and only the reveal knows whether a press animates. */
export type SmoothScrollReport = (scroller: HTMLElement) => void;

/** Scroll `scroller` to `top`, reporting the scroll when it animates. */
function scrollAndReport(
  scroller: HTMLElement,
  top: number,
  behavior: ScrollBehavior,
  onSmoothScroll: SmoothScrollReport | undefined
): void {
  scroller.scrollTo({ top, behavior });
  if (behavior === 'smooth') onSmoothScroll?.(scroller);
}

/** Scroll `port` to `top`, then each of `outerScrollers` by the least that keeps `card` in sight. The port alone takes the reveal's alignment: `scrollIntoView` aligns every scrolling ancestor, so in a base in a note it scrolled the note too, putting the card at the note pane's edge and the note text above the base out of view. An outer scroller moves only when the card would otherwise land outside it, as when the note has scrolled part of the base away. */
function scrollPortTo(
  card: HTMLElement,
  port: HTMLElement,
  outerScrollers: readonly HTMLElement[],
  top: number,
  behavior: ScrollBehavior,
  onSmoothScroll: SmoothScrollReport | undefined
): void {
  // Read before the scroll, which an instant one applies at once
  const cardRect = card.getBoundingClientRect();
  const landedTop = Math.min(
    Math.max(top, 0),
    Math.max(port.scrollHeight - port.clientHeight, 0)
  );
  const shift = landedTop - port.scrollTop;
  // A scroll to where the port already sits is still issued, since it replaces an earlier reveal's animation, but reported only when it moves: one that moves nothing fires no scrollend, so the view would hold its writes for the guard's whole ceiling
  port.scrollTo({ top: landedTop, behavior });
  if (behavior === 'smooth' && shift !== 0) onSmoothScroll?.(port);
  // Where the card will sit once the port's scroll lands, which a smooth scroll has not reached yet
  keepInOuterScrollers(
    outerScrollers,
    cardRect.top - shift,
    cardRect.bottom - shift,
    behavior,
    onSmoothScroll
  );
}

/** Scroll each of `outerScrollers`, innermost first, by the least that keeps a card whose edges will sit at `cardTop` and `cardBottom` on screen in sight. */
function keepInOuterScrollers(
  outerScrollers: readonly HTMLElement[],
  cardTop: number,
  cardBottom: number,
  behavior: ScrollBehavior,
  onSmoothScroll: SmoothScrollReport | undefined
): void {
  for (const outer of outerScrollers) {
    const outerRect = outer.getBoundingClientRect();
    let delta = 0;
    if (cardTop < outerRect.top) delta = cardTop - outerRect.top;
    else if (cardBottom > outerRect.bottom)
      delta = cardBottom - outerRect.bottom;
    if (delta === 0) continue;
    scrollAndReport(outer, outer.scrollTop + delta, behavior, onSmoothScroll);
    cardTop -= delta;
    cardBottom -= delta;
  }
}

/** Bring a card that already lies wholly inside its port into the view of the scrollers above it, which the port's plan cannot see: in a base in a note, the note may have scrolled it out of sight. */
function revealInOuterScrollers(
  card: HTMLElement,
  outerScrollers: readonly HTMLElement[],
  behavior: ScrollBehavior,
  onSmoothScroll: SmoothScrollReport | undefined
): void {
  if (outerScrollers.length === 0) return;
  const cardRect = card.getBoundingClientRect();
  keepInOuterScrollers(
    outerScrollers,
    cardRect.top,
    cardRect.bottom,
    behavior,
    onSmoothScroll
  );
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

/** The reveal still in flight — its two-frame step pending, or its scroll or drift correction still running — or null once it finishes or is canceled. Every deferred step checks this one token, so whatever supersedes or cancels a reveal stops all of it: a correction samples for up to SCROLL_SETTLE_SAMPLES intervals, which outlasts a fast key repeat, and left running it re-asserted the PREVIOUS card's edge in the middle of the new card's scroll, so the view visibly fought itself. A superseded two-frame step pulled the pane back to a card focus had left the same way. */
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

/** Re-assert a scroll after the layout around it settles, because the target moves underneath it. Scrolling mounts the cards it passes, and those mounts change the content above the target after the scroll has been issued.
 *
 *  Both reveal modes need it, for symptoms that look opposite. A smooth `nearest` settles SHORT — measured, a card 323px above the port stopped 35px clipped and stayed there. An instant `start` lands correctly and then DRIFTS — measured, a target that should sit 12px below the port top was left at 39px, showing a 29px strip of the card above it.
 *
 *  Sampled over a short window rather than hooked to `scrollend`, which does not work: content growing ABOVE the target moves it in viewport coordinates while `scrollTop` never changes, so no scroll event is emitted at all. Worse, the instant scroll's own `scrollend` arrives before the drift, finds nothing wrong and cancels the check.
 *
 *  The aligned modes are judged against the edge the scroll was aiming for, not against where the element sat when the scroll was issued: a first press's reveal is smooth, so at that moment it had not moved yet, and a "has it moved since" test fires after every smooth `start`, snapping a landing only 0.5px off — one device pixel, seen as an overshoot and snap back. At most one correction, taken instantly so it cannot restart the race.
 *
 *  A landing that holds for SETTLED_SAMPLES_TO_EXIT samples in a row ends the watch early. A null `block` judges nothing: the top row's scroll to zero is watched only so its reveal stays in flight until it stops. */
function correctAfterScroll(
  token: RevealToken,
  el: HTMLElement,
  port: HTMLElement,
  block: RevealBlock | null
): void {
  // Read once: scroll padding and margin do not change while one reveal runs, and each read resolves style
  const lines = readLandingLines(el, port);
  let remaining = SCROLL_SETTLE_SAMPLES;
  let settledInPlace = 0;
  let previousScrollTop = Number.NaN;
  const schedule = () => {
    // `window`, NOT the card's own window: a timer scheduled on a popout is destroyed when it closes, and check() already stands down once the card is gone
    token.sampleTimer = window.setTimeout(check, SCROLL_SETTLE_INTERVAL_MS);
  };
  const isOffTarget = (judged: RevealBlock): boolean => {
    // `nearest` corrects only a card that genuinely does not fit; nudging one that is merely off-center would undo its deliberate minimal scroll. The two aligned modes are held to their exact line instead, because a smooth scroll settling a few pixels short leaves a visible misalignment that `isClipped` is happy with — measured at 14-23px below a `scroll-padding` of 8 without this branch. An oversized card never reaches `end` — planCardReveal sends it to `start` — so this can never fight a card that cannot fit.
    if (judged === 'nearest') return isClipped(el, port);
    return (
      Math.abs(offsetToLanding(el, port, judged, lines)) >
      SCROLL_DRIFT_TOLERANCE
    );
  };
  const check = () => {
    token.sampleTimer = null;
    if (!el.isConnected) return endReveal(token);
    // Judge only a STOPPED scroll. Correcting mid-animation re-scrolls instantly and the smooth scroll then carries on to its own target, overriding the correction — which is why bottom-aligned cards kept settling 14-22px short of the padding edge while the correction appeared to be working.
    const settled = port.scrollTop === previousScrollTop;
    previousScrollTop = port.scrollTop;
    if (!settled) {
      settledInPlace = 0;
      if (--remaining > 0) schedule();
      else endReveal(token);
      return;
    }
    if (block !== null && isOffTarget(block)) {
      // The port alone, like the reveal's own scroll — see scrollPortTo
      port.scrollTo({
        top: port.scrollTop + offsetToLanding(el, port, block, lines),
        behavior: 'auto',
      });
      return endReveal(token);
    }
    if (++settledInPlace >= SETTLED_SAMPLES_TO_EXIT || --remaining <= 0) {
      return endReveal(token);
    }
    schedule();
  };
  // A genuine user scroll must abort the correction instantly rather than have it re-assert over the input — the scroll event itself can't tell the two apart (see user-scroll-intent.ts) — so this watches the port for the correction's whole lifetime, across every sample until it completes or its reveal is canceled.
  token.disposeIntentWatch = watchUserScrollIntent(port, () =>
    endReveal(token)
  );
  schedule();
}

/** Bring a card into view the way an arrow key would, but aligned by the card's POSITION rather than by a key — for a focus move whose target no arrow's direction picked: the delete restore's successor, the card a Tab landed on mid-glide, the hovered card an arrow press starts navigation from. One above the pane comes in top-aligned, one below comes in bottom-aligned, and a fully visible one — which includes every card that slid into a deleted slot — leaves the pane alone, though a note around a base still brings it into its own view. `viewScroller` is the view's own scroller, as planCardReveal takes it. */
export function revealIfClipped(
  card: HTMLElement,
  viewScroller: HTMLElement | null,
  {
    onSmoothScroll,
    instant = false,
  }: {
    onSmoothScroll?: SmoothScrollReport;
    /** Jump as a held arrow key's reveal does, for a reveal that only takes back a few pixels. */
    instant?: boolean;
  } = {}
): void {
  const port = findScrollPort(card, viewScroller);
  if (!port) return;
  const outerScrollers = findOuterScrollers(port);
  const block = verticalRevealBlock(
    card.getBoundingClientRect(),
    port.getBoundingClientRect()
  );
  if (!block) {
    revealInOuterScrollers(
      card,
      outerScrollers,
      instant ? 'instant' : 'smooth',
      onSmoothScroll
    );
    return;
  }
  // `instant` takes a held key's path: a jump in the same task, re-asserted two frames out
  revealCard(
    card,
    {
      block,
      port,
      portIsViewScroller: port === viewScroller,
      outerScrollers,
    },
    instant,
    onSmoothScroll
  );
}

/** Run a press's planned scroll. `held` marks a key-repeat press, and `onSmoothScroll` is told of each smooth scroll the reveal issues.
 *
 *  - **Held key**: jumps instantly in the same task as the focus, then re-asserts the jump instantly two frames out.
 *  - **First press, `nearest`**: scrolls smoothly at once.
 *  - **First press, `start` / `end`**: scrolls smoothly two frames out.
 *
 *  `start` and `end` wait two frames on the smooth path, and a held key's jump is re-asserted after them, because reaching an off-screen card on the virtualized path mounts it first, and the mount's own layout work — placeholder heights, row recomputation, the scroll compensation that keeps the anchor still — lands after the call and overrode an immediate scroll.
 *
 *  A target already wholly inside the port scrolls the port nowhere, unless an earlier reveal is still in flight. */
export function revealCard(
  card: HTMLElement,
  plan: CardRevealPlan,
  held = false,
  onSmoothScroll?: SmoothScrollReport
): void {
  const earlierRevealInFlight = !!inFlightReveal?.card.isConnected;
  // Superseded in every case, a target needing no scroll included: left running, an earlier reveal would pull the pane back to a card focus has left
  cancelPendingReveal();
  // An earlier reveal's smooth scroll keeps animating after its token is canceled and can carry a target that is in view now out of it, and only a fresh `nearest` scroll replaces that animation. With nothing in flight the pane is at rest, so a wholly visible target needs neither a port scroll nor a correction, only the scrollers above the port, which the plan never measured.
  if (plan.block === null && !earlierRevealInFlight) {
    revealInOuterScrollers(
      card,
      plan.outerScrollers,
      held ? 'instant' : 'smooth',
      onSmoothScroll
    );
    return;
  }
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
    const anchor = alignCardForReveal(
      card,
      plan,
      block,
      behavior,
      onSmoothScroll
    );
    if (!port) return endReveal(token);
    // A null anchor is the top row's scroll to zero, which has nothing to correct but is still watched until it stops, so its reveal stays in flight while it animates
    correctAfterScroll(token, anchor ?? card, port, anchor ? block : null);
  };

  if (held) {
    // A held key repeats every 30-80ms, and each repeat restarted the smooth scroll from rest before it gathered speed: measured at the 75ms macOS repeat, the pane gained ~35px per repeat against a ~140px row, leaving the ring 2310px below the pane in Grid and 201px in Masonry. Jumping in the same task as the focus lands every repeat before the next paint, so the ring never leaves the pane.
    alignCardForReveal(card, plan, block, 'instant', onSmoothScroll);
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
  plan: CardRevealPlan,
  block: RevealBlock,
  behavior: ScrollBehavior,
  onSmoothScroll: SmoothScrollReport | undefined
): HTMLElement | null {
  const { port, outerScrollers } = plan;
  // No scroller to measure against, so the browser's own scroll is the only reveal there is. Unreported: with no ancestor overflowing, it moves no scroller a view corrects
  if (!port) {
    card.scrollIntoView({ block, behavior });
    return card;
  }
  // The top row goes to the very top rather than to the scroll padding: only the view's inset lies above it, and the padding would leave a sliver of it hidden. No correction — mounts during the scroll land below the top, so nothing can move a scrollTop of zero. Only on the view's own scroller: any other is the note around a base whose view does not overflow, and its top is the note's.
  if (block === 'start' && plan.portIsViewScroller && isInViewTopRow(card)) {
    scrollPortTo(card, port, outerScrollers, 0, behavior, onSmoothScroll);
    return null;
  }
  // The group-section anchor exists to pull a heading into view ABOVE the card, which only means anything when the card is going to the top. A bottom-aligned card leaves its heading on screen anyway, one card height up, so anchoring the section there would scroll well past the target.
  const anchor = block === 'start' ? findRevealAnchor(card) : card;
  const offset = offsetToLanding(
    anchor,
    port,
    block,
    readLandingLines(anchor, port)
  );
  scrollPortTo(
    card,
    port,
    outerScrollers,
    port.scrollTop + offset,
    behavior,
    onSmoothScroll
  );
  return anchor;
}
