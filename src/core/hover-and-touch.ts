/** Hover and touch interaction detection and activation. */

import {
  SCRUB_DIRECTION_THRESHOLD,
  TOUCH_PRESS_DEFER_MS,
  TOUCH_PRESS_MIN_VISIBLE_MS,
  computeHoverScale,
} from './constants';
import { isViewerDismissing, VIEWER_ACTIVE_CLASS } from './viewer-dismissal';
import { getOwnerWindow } from '../utils/owner-window';
import { hasBodyClass } from '../utils/body-class';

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

/** Multi-image covers and thumbnails: the surfaces a hover scrubs and a touch swipes through their images. Here rather than in multi-image/scrub.ts, which imports this module, so importing it here creates no cycle. */
export const SCRUB_SURFACE_SELECTOR =
  '.card-thumbnail.multi-image, .card-cover.multi-image';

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
 * Whether a pointer event may swipe a multi-image cover or thumbnail to another image. On mobile, only a finger may swipe — a mouse, trackpad, or pen already hover-scrubs the same surface there, and letting it swipe too would fight the scrub. Off mobile, matches isTouchPointer exactly.
 */
export function canPointerSwipe(e: PointerEvent, mobile: boolean): boolean {
  if (mobile) return e.pointerType === 'touch';
  return isTouchPointer(e);
}

/** How long after the last touch lifts a mouse event still counts as synthesized from it. Measured on the native image viewer on Android: a `dblclick` 381ms after a tap's `touchend` is ignored, one 422ms after zooms. */
const TOUCH_SYNTHESIS_WINDOW_MS = 400;

/**
 * Whether a mouse event was synthesized from touch rather than made by a mouse, from the touches still down and the time since the last one lifted, so the image viewer's double-click leaves a double-tap to the touch path that already handled it.
 *
 * No `PointerEvent` test: `dblclick` is a plain `MouseEvent` in both Chromium and WebKit (measured), so one would be unreachable.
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
 * One flag class per source. `interact-hover` is also read directly by CSS as the hover-only zoom gate — the other two exist only as bookkeeping for the union below.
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
 * `.interact` means "hovered OR pressed OR revealed", and the three sources run concurrently: a tablet with a trackpad wires hover intent and touch press to the same card, so a finger tap and a stationary trackpad pointer can hold the card at once. Writing `.interact` directly makes every exit unconditional — the tap's release strips the class while the pointer still hovers, and the card cannot recover because setupHoverIntent's `hasMoved` latch only re-arms on a pointerleave/pointerenter round trip. Deriving the class as the union of the source flags is what makes each exit answer for its own source only.
 *
 * `.interact` is never written anywhere else. `interact-restore` is unrelated — it suppresses transitions, it is not a source.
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
 * A card scrolling under a stationary pointer fires pointerenter without the user having aimed at anything, so entry alone is not intent — the move is. Entry and move are filtered through isHoverPointer, so a finger never activates this path. onDeactivate fires on pointerleave and re-arms the next entry.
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

/** What a card's hover intent drives besides its own hover source: run in subscription order on the first hover move after entry, and on the leave the intent honors. */
export interface CardHoverSubscriber {
  onActivate: () => void;
  onDeactivate?: () => void;
}

/** One card's hover intent: the renderer's own end hook and the surfaces subscribed to it. */
interface CardHoverRecord {
  onEnd: () => void;
  subscribers: CardHoverSubscriber[];
}

const cardHoverRecords = new WeakMap<HTMLElement, CardHoverRecord>();

/** The card's one hover intent: claims and releases the hover source, runs `onStart`/`onEnd`, then fans out to every subscriber. The leave the open image viewer's overlay fires is not an end: the card keeps its hover source, and a Slide cover keeps its wheel listener, so a wheel gesture right after the image viewer closes still navigates. */
export function setupCardHoverIntent(
  cardEl: HTMLElement,
  hooks: { onStart: () => void; onEnd: () => void },
  signal: AbortSignal
): void {
  const record: CardHoverRecord = { onEnd: hooks.onEnd, subscribers: [] };
  cardHoverRecords.set(cardEl, record);
  setupHoverIntent(
    cardEl,
    () => {
      // interact-hover is the hover-only half of interact, and setupHoverIntent filters every event through isHoverPointer, so reaching here proves a mouse or a pen in hover range — never a finger; image zoom keys on that class so the gate is the input, not the device: a tablet's trackpad zooms, a finger on that same tablet does not, because the press source never claims 'hover'.
      setInteractSource(cardEl, 'hover', true);
      hooks.onStart();
      for (const subscriber of record.subscribers) subscriber.onActivate();
    },
    () => {
      if (cardEl.classList.contains(VIEWER_ACTIVE_CLASS)) return;
      endCardHover(cardEl);
    },
    signal
  );
}

/** Subscribe to `cardEl`'s hover intent. A card with no intent wired (no hover-capable input) takes no subscriber, since nothing would ever run it. Every subscriber is made in the same render as the card's intent and shares its signal, so the list needs no removal. */
export function subscribeCardHoverIntent(
  cardEl: HTMLElement,
  subscriber: CardHoverSubscriber
): void {
  cardHoverRecords.get(cardEl)?.subscribers.push(subscriber);
}

/** End `cardEl`'s hover as its leave would, for an exit that produces no leave. */
export function endCardHover(cardEl: HTMLElement): void {
  const record = cardHoverRecords.get(cardEl);
  setInteractSource(cardEl, 'hover', false);
  if (!record) return;
  record.onEnd();
  for (const subscriber of record.subscribers) subscriber.onDeactivate?.();
}

/** Touch press feedback: activates TOUCH_PRESS_DEFER_MS after pointerdown (touch/pen contact) unless the contact moves or is canceled first, or at once on a lift that comes sooner; deactivates on pointerup/cancel — or the pressed pointer leaving the card — after TOUCH_PRESS_MIN_VISIBLE_MS. */
export function setupTouchPress(
  el: HTMLElement,
  onActivate: () => void,
  onDeactivate: () => void,
  signal: AbortSignal,
  shouldActivate?: (e: PointerEvent) => boolean
): void {
  let activatedAt = 0;
  let timer: number | null = null;
  // Pending press, held until the gesture reveals itself
  let deferTimer: number | null = null;
  // The pending press's activation, for a tap that lifts before the defer elapses
  let pendingActivate: (() => void) | null = null;
  let startX = 0;
  let startY = 0;
  // The pointer the press follows, so its own pointerleave can end the press: a finger is captured by the element it presses, so its lift always reaches the card, but a pen is not, and one slid off the card and lifted elsewhere sends the card no pointerup
  let pressPointerId: number | null = null;

  const cancelPendingPress = () => {
    pendingActivate = null;
    if (deferTimer === null) return;
    window.clearTimeout(deferTimer);
    deferTimer = null;
  };

  // A held press that turns into a scroll ends at the scroll's first step, while the finger is still down, skipping the minimum visible time: ended at the lift instead, the highlight's class change stopped the flick's momentum on iPad (measured in Grid). Any scroller the card sits in counts, the pane or the note around an embed; capture, because scroll does not bubble.
  const onScrollWhilePressed = (e: Event) => {
    const target = e.target as Node | null;
    if (!target?.contains?.(el)) return;
    pressPointerId = null;
    cancelPendingPress();
    endPressNow();
  };
  let scrollWatchDoc: Document | null = null;
  const stopScrollWatch = () => {
    scrollWatchDoc?.removeEventListener('scroll', onScrollWhilePressed, true);
    scrollWatchDoc = null;
  };
  const endPressNow = () => {
    stopScrollWatch();
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    if (!activatedAt) return;
    activatedAt = 0;
    onDeactivate();
  };

  el.addEventListener(
    'pointerdown',
    (e) => {
      if (!isTouchPointer(e)) return;
      // Suppress interact from image viewer dismiss tap (cooldown set by closeImageViewer)
      if (isViewerDismissing(el)) return;
      // Caller may restrict which part of the element responds to a press
      if (shouldActivate && !shouldActivate(e)) return;
      pressPointerId = e.pointerId;

      const activate = () => {
        // A press landing inside the previous press's min-visible window finds that window's timer still pending. Only deactivate() clears it, and a press does not go through deactivate, so without this the old timer fires on schedule and strips the new press's highlight almost immediately.
        if (timer !== null) {
          window.clearTimeout(timer);
          timer = null;
        }
        activatedAt = Date.now();
        onActivate();
        // The card's own document, popout-safe
        if (!scrollWatchDoc) {
          scrollWatchDoc = el.ownerDocument;
          scrollWatchDoc.addEventListener('scroll', onScrollWhilePressed, {
            capture: true,
            passive: true,
          });
        }
      };

      // A press, a scroll of the pane and a swipe through a card's images are identical at pointerdown. Activating now would switch the highlight on for every scroll and off as its finger lifts, which on iPad stopped the flick's momentum (measured in Grid); never activating would deny a genuine long press its feedback. Waiting lets a scroll or swipe declare itself by moving or being canceled, which cancels the pending press below.
      startX = e.clientX;
      startY = e.clientY;
      cancelPendingPress();
      pendingActivate = activate;
      deferTimer = window.setTimeout(() => {
        deferTimer = null;
        pendingActivate = null;
        activate();
      }, TOUCH_PRESS_DEFER_MS);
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
    pressPointerId = null;
    // A cancel, a leave or a drag before the defer elapsed means the press never happened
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
        endPressNow();
      }, remaining);
    } else {
      endPressNow();
    }
  };

  el.addEventListener(
    'pointerup',
    () => {
      // A tap that lifts before the defer elapsed, unmoved, still shows its highlight for the minimum time: no momentum follows a tap for the class change to stop
      const tap = pendingActivate;
      cancelPendingPress();
      tap?.();
      deactivate();
    },
    { signal, passive: true }
  );
  el.addEventListener('pointercancel', deactivate, { signal, passive: true });
  // Only the pressed pointer's own leave: any other pointer leaving — a trackpad pointer on a hybrid device — says nothing about the press. A finger's leave arrives after its lift, which already ended the press.
  el.addEventListener(
    'pointerleave',
    (e) => {
      if (e.pointerId === pressPointerId) deactivate();
    },
    { signal, passive: true }
  );
  // A press that turns into a drag of the card or its links ends there: once the drag takes the pointer, Chromium sends a pen no pointerleave, pointerup or pointercancel, so nothing else would clear the press
  el.addEventListener('dragstart', deactivate, { signal, passive: true });
  // Once, so a signal something still holds after the abort — an open image viewer holds the card's — does not keep this closure, and the card with it, reachable
  signal.addEventListener(
    'abort',
    () => {
      if (timer) window.clearTimeout(timer);
      cancelPendingPress();
      stopScrollWatch();
    },
    { once: true }
  );
}
