/**
 * The frame steps both modes share — the Slide navigator and Scrub's touch swipe: where one step from the frame on screen lands, the step's animation classes and role swap, and the visibility reset that puts a cover or thumbnail back on its first frame when it returns into view.
 */

import { clearFrame, frameRaw } from './frame-state';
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

/** The exit and enter animation classes for one slide: toward the left for a forward step, toward the right for a backward one. Shared by the Slide navigator and the touch swipe, so the two engines animate a frame change identically. */
export function stepClassesFor(slideLeft: boolean): {
  exitClass: string;
  enterClass: string;
} {
  return slideLeft
    ? {
        exitClass: 'multi-image-exit-left',
        enterClass: 'multi-image-enter-left',
      }
    : {
        exitClass: 'multi-image-exit-right',
        enterClass: 'multi-image-enter-right',
      };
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
  currImg.classList.remove('multi-image-frame-current');
  currImg.classList.add('multi-image-frame-next');
  nextImg.classList.remove('multi-image-frame-next');
  nextImg.classList.add('multi-image-frame-current');
  clearFrame(currImg);
}

/**
 * Where one step from the frame on screen lands, wrapping at the ends. Shared by the Slide navigator and the touch swipe, which both step through a set spliced in place as frames prove broken.
 *
 * `shownIndex` is where the entry `currImg` holds or waits for sits in the set now, found by value. When the set no longer holds that entry it was spliced out as broken, and no index is the frame on screen: `shownIndex` is null, a forward step lands on the frame's successor and a backward one just before it. `neighbors`, the entries either side of the frame when it was shown, place that successor by value. `storedIndex`, the engine's last known position, stands in only once both are gone too, or when the caller keeps none — a splice below the frame leaves it one past.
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
    const successor = successorOfSplicedFrame(
      imageUrls,
      storedIndex,
      neighbors
    );
    target = direction === 1 ? successor : successor - 1;
  }
  const length = imageUrls.length;
  return { shownIndex, landingIndex: ((target % length) + length) % length };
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
