/** Hover and touch interaction detection and activation. */

import {
  SCRUB_DIRECTION_THRESHOLD,
  SWIPE_PRESS_DEFER_MS,
  TOUCH_PRESS_MIN_VISIBLE_MS,
  computeHoverScale,
} from './constants';
import { getOwnerWindow } from '../utils/owner-window';
import { hasBodyClass } from '../utils/body-class';
import { parseCssTimeMs } from '../utils/css-time';
import { CARD_SLOT_CLASS } from './virtual-scroll';

/** The Enlarge rule's scope in styles/_hover-and-touch.scss (`$bases-leaf` in styles/_selectors.scss). */
const BASES_LEAF_SELECTOR = ".workspace-leaf-content[data-type='bases']";

/** Whether the Enlarge rule can ever read this card's --hover-scale-x/y, so callers skip the writes (and Grid its layout reads) where nothing will. Mirrors the rule's own gate: body:not(.is-mobile) — the body class, not Platform.isMobile, because that is what the CSS selector itself tests, so a class toggled by hand (the only way the two can disagree) still matches — and a Bases leaf ancestor, which a card in a note — embedded or code block base — never has. Every card in one view shares the answer, so callers resolve it once per pass or batch — from any card, or the view container — rather than once per card. */
export function cardReadsHoverScale(cardEl: HTMLElement): boolean {
  return (
    !hasBodyClass('is-mobile') && cardEl.closest(BASES_LEAF_SELECTOR) !== null
  );
}

/** Write a card's hover scale factors from its laid-out box. Unconditional: callers skip it wherever cardReadsHoverScale is false for the pass. */
export function applyHoverScale(
  el: HTMLElement,
  width: number,
  height: number
): void {
  el.style.setProperty('--hover-scale-x', computeHoverScale(width));
  el.style.setProperty('--hover-scale-y', computeHoverScale(height));
}

/** Multi-image covers and thumbnails: the surfaces a hover scrubs and a touch swipes through their images. Here rather than in multi-image-nav.ts, which imports this module, so composing the selector below from it creates no import cycle. */
export const SCRUB_SURFACE_SELECTOR =
  '.card-thumbnail.multi-image, .card-cover.multi-image';

/**
 * Surfaces where touch navigates images instead of pressing the card.
 *
 * Slide-mode covers carry `card-cover-slideshow` rather than `multi-image`, so
 * both spellings belong here — listing only the latter let a Slide swipe hold
 * the press highlight for the whole gesture.
 */
const SWIPE_SURFACE_SELECTOR = `${SCRUB_SURFACE_SELECTOR}, .card-cover-slideshow`;

/** Whether any connected pointer supports hover, as `(any-hover: hover)` reports it. Popout-safe when element provided. An iPad with only an Apple Pencil reports this FALSE even though the Pencil hovers — measured on-device — so gate hover wiring that must reach the Pencil on canHoverInput() instead. */
export function canHover(el?: Element | null): boolean {
  return getOwnerWindow(el).matchMedia('(any-hover: hover)').matches;
}

/** Whether any connected input can deliver hover events: a mouse or trackpad (`any-hover`) or a fine pointer. The second clause is the Apple Pencil, which on iPad leaves `any-hover` false yet sends `pen` pointer events with pressure 0 while hovering, and makes `(any-pointer: fine)` true — a finger-only phone matches neither, so it stays free of hover listeners. Popout-safe when element provided. */
export function canHoverInput(el?: Element | null): boolean {
  const win = getOwnerWindow(el);
  return (
    win.matchMedia('(any-hover: hover)').matches ||
    win.matchMedia('(any-pointer: fine)').matches
  );
}

/** Whether the primary pointer supports hover (mouse/trackpad only, excludes pen). For sustained hover interactions like poster reveal where pen hover is too transient. */
export function canPrimaryHover(el?: Element | null): boolean {
  return getOwnerWindow(el).matchMedia('(hover: hover)').matches;
}

/** Whether a pointer event comes from a hover-capable input (mouse, trackpad, or pen in hover range — not touch or pen contact). */
export function isHoverPointer(e: PointerEvent): boolean {
  if (e.pointerType === 'touch') return false;
  // Pen with pressure > 0 means contact (drawing/tapping), not hover
  if (e.pointerType === 'pen' && e.pressure > 0) return false;
  return true;
}

/** Whether a pointer event comes from a touch input (finger or pen contact — not hover). */
export function isTouchPointer(e: PointerEvent): boolean {
  if (e.pointerType === 'touch') return true;
  if (e.pointerType === 'pen' && e.pressure > 0) return true;
  return false;
}

/**
 * Whether a pointer event may swipe a multi-image cover or thumbnail to
 * another image. On mobile, only a finger may swipe — a mouse, trackpad, or
 * pen already hover-scrubs the same surface there, and letting it swipe too
 * would fight the scrub. Off mobile, matches isTouchPointer exactly.
 */
export function canPointerSwipe(e: PointerEvent, mobile: boolean): boolean {
  if (mobile) return e.pointerType === 'touch';
  return isTouchPointer(e);
}

/** How long after the last touch lifts a mouse event still counts as synthesised from it — native's window. */
const TOUCH_SYNTHESIS_WINDOW_MS = 400;

/**
 * Whether a mouse event was synthesised from touch rather than made by a mouse, from the touches still down and the time since the last one lifted — native's test for a plain `MouseEvent`, which its image viewer's double-click handler uses to leave a double-tap to the touch path that already handled it.
 *
 * Native's `PointerEvent` branch is not ported: `dblclick` is a plain `MouseEvent` in both Chromium and WebKit (measured), so it is unreachable. Its third clause, a mouse event within 100ms of an iOS scroll, is moot for the image viewer: nothing scrolls under the full-window clone.
 */
export function isTouchSynthesizedMouseEvent(
  touchesDown: number,
  msSinceTouchEnd: number
): boolean {
  return touchesDown > 0 || msSinceTouchEnd < TOUCH_SYNTHESIS_WINDOW_MS;
}

/** The independent interactions that can hold a card in its `.interact` state. */
export type InteractSource = 'hover' | 'press' | 'reveal';

/**
 * One flag class per source. `interact-hover` predates the ownership model and
 * is read directly by CSS as the hover-only zoom gate, so it keeps its name —
 * the other two exist only as bookkeeping for the union below.
 */
const INTERACT_SOURCE_CLASSES: Record<InteractSource, string> = {
  hover: 'interact-hover',
  press: 'interact-press',
  reveal: 'interact-reveal',
};

const INTERACT_SOURCE_CLASS_LIST = Object.values(INTERACT_SOURCE_CLASSES);

/**
 * Record one source's claim on a card and recompute `.interact` from all of them.
 *
 * `.interact` means "hovered OR pressed OR revealed", and the three sources run
 * concurrently: a tablet with a trackpad wires hover intent and touch press to
 * the same card, so a finger tap and a stationary trackpad pointer can hold the
 * card at once. Writing `.interact` directly makes every exit unconditional —
 * the tap's release strips the class while the pointer still hovers, and the
 * card cannot recover because setupHoverIntent's `hasMoved` latch only re-arms
 * on a pointerleave/pointerenter round trip. Deriving the class as the union of
 * the source flags is what makes each exit answer for its own source only.
 *
 * `.interact` is never written anywhere else. `interact-restore` is unrelated —
 * it suppresses transitions, it is not a source.
 */
export function setInteractSource(
  el: Element,
  source: InteractSource,
  active: boolean
): void {
  el.classList.toggle(INTERACT_SOURCE_CLASSES[source], active);
  el.classList.toggle(
    'interact',
    INTERACT_SOURCE_CLASS_LIST.some((cls) => el.classList.contains(cls))
  );
}

/**
 * Hover activation that requires a pointermove after pointerenter.
 *
 * A card scrolling under a stationary pointer fires pointerenter without the
 * user having aimed at anything, so entry alone is not intent — the move is.
 * Entry and move are filtered through isHoverPointer, so a finger never
 * activates this path. onDeactivate fires on pointerleave and re-arms the next
 * entry.
 */
export function setupHoverIntent(
  el: HTMLElement,
  onActivate: () => void,
  onDeactivate: (() => void) | undefined,
  signal: AbortSignal
): void {
  let hasMoved = false;

  el.addEventListener(
    'pointerenter',
    (e) => {
      if (!isHoverPointer(e)) return;
      hasMoved = false;
    },
    { signal }
  );

  el.addEventListener(
    'pointermove',
    (e) => {
      if (!isHoverPointer(e)) return;
      if (!hasMoved) {
        hasMoved = true;
        onActivate();
      }
    },
    { signal, passive: true }
  );

  if (onDeactivate) {
    el.addEventListener(
      'pointerleave',
      (e) => {
        // Touch only, not isHoverPointer: a pen that hovered onto the card and then touched down leaves with pressure > 0, which isHoverPointer rejects — filtering through it would drop the exit and leave the hover source claimed. A finger can never have claimed it.
        if (e.pointerType === 'touch') return;
        hasMoved = false;
        onDeactivate();
      },
      { signal }
    );
  }
}

/** The element that carries `.has-hover-card` — Masonry's positioning context, or a Grid card group. */
const HOVER_CARD_CONTAINER_SELECTOR = '.masonry-container, .bases-cards-group';

/** Whether the container raise in styles/_hover-and-touch.scss can ever read `.has-hover-card` for this card, so callers skip marking and dropping it where nothing will. Mirrors that rule's gate: the Enlarge or Lift body class, then cardReadsHoverScale's own. Never cache the answer across renders: both hover effects are CSS-only settings, so toggling one re-renders nothing and a cached answer would outlive the toggle. */
export function containerReadsHoverCard(el: HTMLElement): boolean {
  return (
    (hasBodyClass('dynamic-views-card-hover-enlarge') ||
      hasBodyClass('dynamic-views-card-hover-lift')) &&
    cardReadsHoverScale(el)
  );
}

/** Add .has-hover-card to a card's container, so the container can raise its stacking context while one of its cards is enlarged. Paired with deferContainerHoverDrop() for removal. */
export function markContainerHoverCard(cardEl: HTMLElement): void {
  cardEl
    .closest<HTMLElement>(HOVER_CARD_CONTAINER_SELECTOR)
    ?.classList.add('has-hover-card');
}

/** Out-transition length assumed when the card's own cannot be read — the default theme's --anim-duration-fast. */
const FALLBACK_HOVER_TRANSITION_MS = 140;

/** Slack past the out-transition, so the raise outlasts its final frame. */
const HOVER_DROP_BUFFER_MS = 10;

/** Remove .has-hover-card from a card's container after the card's scale/translate out-transition completes. Checks that no other card in the container is still hovered before removing — the hover class, since only hover raises the container. */
export function deferContainerHoverDrop(cardEl: HTMLElement): void {
  const container = cardEl.closest<HTMLElement>(HOVER_CARD_CONTAINER_SELECTOR);
  if (!container) return;
  // Read once per exit rather than hardcoded: the transition runs on --dynamic-views-anim-duration-fast, which follows the theme's --anim-duration-fast, so any fixed wait drops the raise mid-transition under a slower theme. From the card's own window, where its styles resolve.
  const transitionMs =
    parseCssTimeMs(
      getOwnerWindow(cardEl)
        .getComputedStyle(cardEl)
        .getPropertyValue('--dynamic-views-anim-duration-fast')
    ) ?? FALLBACK_HOVER_TRANSITION_MS;
  window.setTimeout(() => {
    // An earlier exit's drop already took it down
    if (!container.classList.contains('has-hover-card')) return;
    // Every card is its slot's first child, one level below the container in both views, so the scan reads the direct slots alone and never descends into a card
    for (const slot of container.children) {
      if (
        slot.classList.contains(CARD_SLOT_CLASS) &&
        slot.firstElementChild?.classList.contains('interact-hover')
      )
        return;
    }
    container.classList.remove('has-hover-card');
  }, transitionMs + HOVER_DROP_BUFFER_MS);
}

/** Touch press feedback: activates on pointerdown (touch/pen contact), deactivates on pointerup/cancel after TOUCH_PRESS_MIN_VISIBLE_MS. */
export function setupTouchPress(
  el: HTMLElement,
  onActivate: () => void,
  onDeactivate: () => void,
  signal: AbortSignal,
  shouldActivate?: (e: PointerEvent) => boolean
): void {
  let activatedAt = 0;
  let timer: number | null = null;
  // Pending press on a swipe surface, held until the gesture reveals itself
  let deferTimer: number | null = null;
  let startX = 0;
  let startY = 0;

  const cancelPendingPress = () => {
    if (deferTimer === null) return;
    window.clearTimeout(deferTimer);
    deferTimer = null;
  };

  el.addEventListener(
    'pointerdown',
    (e) => {
      if (!isTouchPointer(e)) return;
      // Suppress interact from image viewer dismiss tap (cooldown set by closeImageViewer)
      if (el.dataset.viewerDismissing) return;
      // Caller may restrict which part of the element responds to a press
      if (shouldActivate && !shouldActivate(e)) return;

      const activate = () => {
        // A press landing inside the previous press's min-visible window finds that window's timer still pending. Only deactivate() clears it, and a press does not go through deactivate, so without this the old timer fires on schedule and strips the new press's highlight almost immediately.
        if (timer !== null) {
          window.clearTimeout(timer);
          timer = null;
        }
        activatedAt = Date.now();
        onActivate();
      };

      // On a surface that also swipes, a press and a swipe are identical at pointerdown. Activating now would flash the highlight on every swipe; never activating would deny a genuine long press its feedback. Waiting lets the swipe declare itself by moving, and the pointermove below cancels the pending press when it does.
      if (!(e.target as HTMLElement)?.closest?.(SWIPE_SURFACE_SELECTOR)) {
        activate();
        return;
      }
      startX = e.clientX;
      startY = e.clientY;
      cancelPendingPress();
      deferTimer = window.setTimeout(() => {
        deferTimer = null;
        activate();
      }, SWIPE_PRESS_DEFER_MS);
    },
    { signal, passive: true }
  );

  el.addEventListener(
    'pointermove',
    (e) => {
      if (deferTimer === null || !isTouchPointer(e)) return;
      // Either axis counts: a horizontal drag is a swipe, a vertical one is a scroll, and neither should read as a press.
      if (
        Math.abs(e.clientX - startX) > SCRUB_DIRECTION_THRESHOLD ||
        Math.abs(e.clientY - startY) > SCRUB_DIRECTION_THRESHOLD
      )
        cancelPendingPress();
    },
    { signal, passive: true }
  );

  const deactivate = () => {
    // A lift or cancel before the defer elapsed means the press never happened
    cancelPendingPress();
    if (!activatedAt) return;
    const remaining = Math.max(
      0,
      TOUCH_PRESS_MIN_VISIBLE_MS - (Date.now() - activatedAt)
    );
    // Two press-release cycles inside the min-visible window each schedule a timer. Overwriting the handle strands the first one, which then fires onDeactivate on a card the caller has already torn down. The early-strip half of that is handled in activate(), which a second press reaches and this does not.
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    if (remaining > 0) {
      timer = window.setTimeout(() => {
        timer = null;
        onDeactivate();
        activatedAt = 0;
      }, remaining);
    } else {
      onDeactivate();
      activatedAt = 0;
    }
  };

  el.addEventListener('pointerup', deactivate, { signal, passive: true });
  el.addEventListener('pointercancel', deactivate, { signal, passive: true });
  // Once, so a signal something still holds after the abort — an open image viewer holds the card's — does not keep this closure, and the card with it, reachable
  signal.addEventListener(
    'abort',
    () => {
      if (timer) window.clearTimeout(timer);
      cancelPendingPress();
    },
    { once: true }
  );
}
