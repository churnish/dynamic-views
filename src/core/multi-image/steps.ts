/**
 * The frame steps both modes share — the Slide navigator and Scrub's touch swipe: where one step from the frame on screen lands, the skip past frames marked broken (which the image viewer's arrow and swipe steps run too), the step's animation and role swap, and the visibility reset that puts a cover or thumbnail back on its first frame when it returns into view.
 */

import {
  clearFrame,
  FRAME_CURRENT_CLASS,
  FRAME_NEXT_CLASS,
  frameRaw,
  roleElements,
} from './frame-state';
import { getOwnerWindow, type OwnerWindow } from '../../utils/owner-window';

/** The entries either side of a frame, by value, as they stood when it was shown — what still places the frame once a splice has taken it out of the set. */
export interface FrameNeighbors {
  before: string;
  after: string;
}

/** Where the successor of a frame spliced out of the set sits now: at the entry that followed it, or just past the one before it once that is gone too, and only with both gone at the stored index. */
function successorOfSplicedFrame(
  imageUrls: readonly string[],
  storedIndex: number,
  neighbors: FrameNeighbors | null
): number {
  if (neighbors) {
    const after = imageUrls.indexOf(neighbors.after);
    if (after !== -1) return after;
    const before = imageUrls.indexOf(neighbors.before);
    if (before !== -1) return before + 1;
  }
  return storedIndex;
}

/** Where the picture that took a shown frame's slot sits, when the frame was replaced rather than spliced out: with both neighbors still found, the slot between them holds a replacement exactly when they are no longer adjacent, and it is the index just before the later one. Null otherwise, and always without neighbors. */
function replacedSlotIndex(
  imageUrls: readonly string[],
  neighbors: FrameNeighbors | null
): number | null {
  if (!neighbors) return null;
  const after = imageUrls.indexOf(neighbors.after);
  const before = imageUrls.indexOf(neighbors.before);
  if (after === -1 || before === -1) return null;
  const length = imageUrls.length;
  const gap = (((after - before) % length) + length) % length;
  return gap === 1 ? null : after - 1;
}

/** The incoming frame's class for a slide toward the left, and toward the right. */
const ENTER_LEFT_CLASS = 'multi-image-enter-left';
const ENTER_RIGHT_CLASS = 'multi-image-enter-right';

/** The exit and enter animation classes for one slide: toward the left for a forward step, toward the right for a backward one. Shared by the Slide navigator and the touch swipe, so the two engines animate a frame change identically. */
export function stepClassesFor(slideLeft: boolean): {
  exitClass: string;
  enterClass: string;
} {
  return slideLeft
    ? {
        exitClass: 'multi-image-exit-left',
        enterClass: ENTER_LEFT_CLASS,
      }
    : {
        exitClass: 'multi-image-exit-right',
        enterClass: ENTER_RIGHT_CLASS,
      };
}

/** Whether `el` is the frame a running slide brings in: on screen beside the outgoing frame, which keeps the current role until the slide lands. */
export function isSlidingIn(el: HTMLImageElement): boolean {
  return (
    el.classList.contains(ENTER_LEFT_CLASS) ||
    el.classList.contains(ENTER_RIGHT_CLASS)
  );
}

/** Snap a finished slide to its end state: strip the animation classes, hand the current role to the incoming frame, and clear the outgoing element's src — it is now the hidden incoming slot, and the next slide gives it a fresh one. */
export function swapFrameRoles(
  currImg: HTMLImageElement,
  nextImg: HTMLImageElement,
  exitClass: string,
  enterClass: string
): void {
  if (exitClass) currImg.classList.remove(exitClass);
  if (enterClass) nextImg.classList.remove(enterClass);
  currImg.classList.remove(FRAME_CURRENT_CLASS);
  currImg.classList.add(FRAME_NEXT_CLASS);
  nextImg.classList.remove(FRAME_NEXT_CLASS);
  nextImg.classList.add(FRAME_CURRENT_CLASS);
  clearFrame(currImg);
}

/** One surface's step animation: the lifecycle around `stepClassesFor` and `swapFrameRoles` that the Slide navigator and the touch swipe share. A slide starts, then finishes on its own timer or when a newer step or a teardown snaps it to its end state; the touch swipe can abandon it instead. */
export interface FrameStepAnimation {
  /** Whether a slide is running: its classes are on the elements and its timer is armed. */
  readonly isAnimating: boolean;
  /** Slide `nextImg` in over `currImg`, toward the left for a forward step, finish it after `durationMs`, then run `onLanded`. A slide still running must be finished first; a timer one left behind is cleared, since left armed it would cut this slide short. */
  start(
    currImg: HTMLImageElement,
    nextImg: HTMLImageElement,
    slideLeft: boolean,
    durationMs: number,
    onLanded?: () => void
  ): void;
  /** Snap the running slide to its end state: clear its timer, hand the current role to the incoming frame and empty the outgoing one, then run the factory's `onFinish` with that outgoing element. Nothing while no slide runs; with either element missing it only stops counting the slide as running. */
  finish(): void;
  /** Drop the running slide without finishing it: the outgoing frame keeps the current role and snaps back into place, and the incoming element is emptied as a finished slide would leave it. Losing its enter class is what hides it again. */
  abandon(currImg: HTMLImageElement, nextImg: HTMLImageElement): void;
  /** Stop counting the slide as running and drop its timer, leaving the elements as they stand — for a surface every frame failed on, which the renderer takes out whole. */
  halt(): void;
}

/** Build `surface`'s step animation. `onFinish` runs after every finished slide — on its timer, or snapped by a newer step or a teardown — with the outgoing element, now in the incoming role and emptied. */
export function createFrameStepAnimation(
  surface: ParentNode,
  onFinish?: (outgoing: HTMLImageElement) => void
): FrameStepAnimation {
  let animating = false;
  let timer: number | null = null;
  let exitClass = '';
  let enterClass = '';

  const clearTimer = (): void => {
    if (timer === null) return;
    window.clearTimeout(timer);
    timer = null;
  };

  // Timer first, so a surface missing an element cannot leave it armed
  const settle = (): void => {
    clearTimer();
    exitClass = '';
    enterClass = '';
    animating = false;
  };

  const finish = (): void => {
    if (!animating) return;
    const exit = exitClass;
    const enter = enterClass;
    settle();
    // Re-read: a finished slide swaps the roles, so neither element can be held across slides
    const roles = roleElements(surface);
    if (!roles) return;
    swapFrameRoles(roles.currImg, roles.nextImg, exit, enter);
    onFinish?.(roles.currImg);
  };

  return {
    get isAnimating() {
      return animating;
    },
    start(currImg, nextImg, slideLeft, durationMs, onLanded) {
      clearTimer();
      ({ exitClass, enterClass } = stepClassesFor(slideLeft));
      animating = true;
      currImg.classList.add(exitClass);
      nextImg.classList.add(enterClass);
      timer = window.setTimeout(() => {
        timer = null;
        finish();
        onLanded?.();
      }, durationMs);
    },
    finish,
    abandon(currImg, nextImg) {
      if (exitClass) currImg.classList.remove(exitClass);
      if (enterClass) nextImg.classList.remove(enterClass);
      clearFrame(nextImg);
      settle();
    },
    halt: settle,
  };
}

/**
 * Where one step from the frame on screen lands, wrapping at the ends. Shared by the Slide navigator and the touch swipe, which both step through a set spliced in place as frames prove broken.
 *
 * `shownIndex` is where the entry `currImg` holds or waits for sits in the set now, found by value. When the set no longer holds that entry it was spliced out as broken, or replaced in place by a picture from the note's reserve, and no index is the frame on screen: `shownIndex` is null. A replaced frame's step lands on the picture that took its slot, either way, or a forward step would skip it until the next lap; a spliced one's forward step lands on the frame's successor and a backward one just before it. `neighbors`, the entries either side of the frame when it was shown, place both by value. `storedIndex`, the engine's last known position, stands in only once both are gone too, or when the caller keeps none — a splice below the frame leaves it one past, and a replacement leaves it on the slot.
 *
 * `imageUrls` must not be empty.
 */
export function stepFromShownFrame(
  currImg: HTMLImageElement,
  imageUrls: readonly string[],
  storedIndex: number,
  direction: 1 | -1,
  neighbors: FrameNeighbors | null = null
): { shownIndex: number | null; landingIndex: number } {
  const raw = frameRaw(currImg);
  const found = raw === undefined ? -1 : imageUrls.indexOf(raw);
  const shownIndex = found === -1 ? null : found;
  let target: number;
  if (shownIndex !== null) {
    target = shownIndex + direction;
  } else {
    const replaced = replacedSlotIndex(imageUrls, neighbors);
    if (replaced !== null) {
      target = replaced;
    } else {
      const successor = successorOfSplicedFrame(
        imageUrls,
        storedIndex,
        neighbors
      );
      target = direction === 1 ? successor : successor - 1;
    }
  }
  const length = imageUrls.length;
  return { shownIndex, landingIndex: ((target % length) + length) % length };
}

/**
 * The first entry from `start` on, stepping by `direction` and wrapping at the ends, that is not broken — `start` itself included. The skip loop of the Slide navigator, Scrub's first frame and the image viewer's steps.
 * @returns that entry's index, or -1 when every entry is broken or the entry found is `stop`
 */
export function firstUnbrokenIndex(
  start: number,
  direction: 1 | -1,
  urls: readonly string[],
  isBroken: (url: string) => boolean,
  stop: number | null = null
): number {
  const length = urls.length;
  let index = start;
  for (let checked = 0; checked < length; checked++) {
    if (!isBroken(urls[index])) return index === stop ? -1 : index;
    index = (index + direction + length) % length;
  }
  return -1;
}

/**
 * Next index, wrapping at the ends and skipping broken entries — the image viewer's arrow and swipe step.
 * @returns the next index, or -1 when no move is possible
 */
export function getNextImageIndex(
  current: number,
  direction: 1 | -1,
  urls: readonly string[],
  isBroken: (url: string) => boolean
): number {
  if (urls.length <= 1) return -1;
  // Stopping at the start point: a scan that wraps all the way back to it found no other entry to move to
  return firstUnbrokenIndex(
    (current + direction + urls.length) % urls.length,
    direction,
    urls,
    isBroken,
    current
  );
}

// ── Shared IntersectionObserver for visibility reset ─────────────

const resetObservers = new WeakMap<Window, IntersectionObserver>();
const resetState = new WeakMap<
  HTMLElement,
  {
    wasHidden: boolean;
    onReset: () => void;
  }
>();

/** Get or create a shared per-window IO for visibility reset. */
function getResetObserver(win: OwnerWindow): IntersectionObserver {
  let observer = resetObservers.get(win);
  if (observer) return observer;

  observer = new win.IntersectionObserver(
    (entries) => {
      // Shared IO fires with batched entries — iterate ALL, not just [0]
      for (const entry of entries) {
        const state = resetState.get(entry.target as HTMLElement);
        if (!state) continue;
        if (!entry.isIntersecting) {
          state.wasHidden = true;
        } else if (state.wasHidden) {
          state.wasHidden = false;
          state.onReset();
        }
      }
    },
    { threshold: 0 }
  );
  resetObservers.set(win, observer);
  return observer;
}

/** Start observing a multi-image cover or thumbnail, running `onReset` each time it comes back into view after leaving it — never on the first intersection. Serves Scrub surfaces and Slide covers alike. */
export function observeVisibilityReset(
  el: HTMLElement,
  onReset: () => void
): void {
  resetState.set(el, { wasHidden: false, onReset });
  getResetObserver(getOwnerWindow(el)).observe(el);
}

/** Stop observing an element registered with `observeVisibilityReset`. */
export function unobserveVisibilityReset(el: HTMLElement): void {
  const win = getOwnerWindow(el);
  const observer = resetObservers.get(win);
  if (observer) observer.unobserve(el);
  resetState.delete(el);
}
