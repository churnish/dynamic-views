/**
 * The step-down every element given a YouTube thumbnail URL carries: when YouTube answers a rung with its 120x90 "missing" stand-in, the element is cleared and given the next rung before any other handler sees the event, and a stand-in on the last rung becomes an ordinary `error`. A rung left unanswered past its time limit becomes that same `error`.
 *
 * Imports from `youtube-preview.ts` and the leaf `constants.ts` alone, so `multi-image/frame-state.ts` can install it without an import cycle.
 */

import { YOUTUBE_RUNG_TIMEOUT_MS } from './constants';
import {
  isThumbnailStandIn,
  isYouTubeThumbnailUrl,
  MIN_THUMBNAIL_WIDTH,
  nextUnknownThumbnailUrl,
  recordMissingRung,
} from './youtube-preview';

/** Hides an element while it holds a rung not yet proven real. A rendering update can land between a picture completing and its `load`, so the stand-in can paint before any listener runs (15 of 51 trials on a visible card, measured); hidden, it painted in none of 70 on desktop and 14 on the Pixel. */
export const RUNG_PENDING_CLASS = 'dynamic-views-rung-pending';

/** Elements already carrying the step-down, so a reused element gets one pair of listeners however many frames it is given. */
const watchedElements = new WeakSet<HTMLImageElement>();

/** One element's wait on the ladder URL it was given: the timer that gives up on it, null once fired, and whether the request was abandoned, which only the expiry sets. */
interface RungWait {
  url: string;
  timer: number | null;
  abandoned: boolean;
}

/** Each element's wait on its current request. Every later write replaces or drops the record, so it never describes a request the element has moved off. */
const rungWaits = new WeakMap<HTMLImageElement, RungWait>();

/** Stop the element's wait and forget a request it abandoned: the element proved its rung, failed, or was written again. */
function endRungWait(img: HTMLImageElement): void {
  const wait = rungWaits.get(img);
  if (!wait) return;
  if (wait.timer !== null) window.clearTimeout(wait.timer);
  rungWaits.delete(img);
}

/** Whether `src` is a request the element's time limit gave up on. Every handler already heard it fail, so its own late outcome must reach none: a late real load would re-show a card already settled as failed. */
function isAbandonedRung(img: HTMLImageElement, src: string | null): boolean {
  const wait = rungWaits.get(img);
  return wait !== undefined && wait.abandoned && wait.url === src;
}

/**
 * Give the ladder URL the element holds `YOUTUBE_RUNG_TIMEOUT_MS` to answer, replacing any earlier wait. Only while the request is still running: a complete element has its answer, a stand-in among them, whose `load` steps on and arms the next rung.
 *
 * Unanswered at the limit, it is a network failure for this draw: no rung is recorded missing (the next draw asks again), and the synthetic `error` the last rung's stand-in uses runs every existing error handler. The pending class stays, so nothing paints.
 *
 * The main window's timer, whichever window holds the element: a timer scheduled on a popout window is destroyed with it (docs/patterns/popout-window-safety.md).
 */
export function armRungTimeout(img: HTMLImageElement): void {
  endRungWait(img);
  const url = img.getAttribute('src');
  if (url === null || !isYouTubeThumbnailUrl(url) || img.complete) return;
  const wait: RungWait = { url, timer: null, abandoned: false };
  wait.timer = window.setTimeout(() => {
    wait.timer = null;
    // Answered in time — a decoded width (a real rung streaming, or the stand-in, whose load steps on) or a network error — or moved on by a write outside the writers, as the image release's strip
    if (
      img.getAttribute('src') !== url ||
      img.naturalWidth > 0 ||
      img.complete
    ) {
      rungWaits.delete(img);
      return;
    }
    img.dispatchEvent(new Event('error'));
    // A handler that moved the element on during the dispatch replaced or dropped this record, and its new request is no abandoned one
    if (rungWaits.get(img) === wait) wait.abandoned = true;
  }, YOUTUBE_RUNG_TIMEOUT_MS);
  rungWaits.set(img, wait);
}

/**
 * After a write of a ladder URL: hidden unless the write left a real rung complete, as a memory-cached one reads at once (160 of 160, measured). Hiding that one would blank one frame of every hover-scrub step onto a loaded frame. The rung's time limit is armed with it.
 *
 * `complete` and the width together, never the width alone: on Chromium a write of an uncached URL over a complete real picture still reads the old picture's width until the next microtask (12 of 12, measured), so a width-only test would leave a reused element unhidden. A stand-in still held in the document's memory cache reads complete at 120 and stays hidden.
 */
export function syncRungPending(img: HTMLImageElement): void {
  const proven = img.complete && img.naturalWidth >= MIN_THUMBNAIL_WIDTH;
  img.classList.toggle(RUNG_PENDING_CLASS, !proven);
  armRungTimeout(img);
}

/** Ends the hidden state once the element reports a real rung's width, which a real rung does at its first rows, well before `load` on a slow connection (measured), and the stand-in never does. A rung proven this way streams on past its time limit. An abandoned request stays hidden: its card already settled as failed. */
export function endRungPendingIfReal(img: HTMLImageElement): void {
  if (isAbandonedRung(img, img.getAttribute('src'))) return;
  if (img.naturalWidth >= MIN_THUMBNAIL_WIDTH) {
    img.classList.remove(RUNG_PENDING_CLASS);
    endRungWait(img);
  }
}

/** For a write of a source off the ladder, or none: the element shows no rung, so it is neither hidden nor waited on. */
export function endRungPending(img: HTMLImageElement): void {
  img.classList.remove(RUNG_PENDING_CLASS);
  endRungWait(img);
}

/**
 * Give `img` the step-down, once. `onStep` hears each rung the element is moved to, so the caller can record the source it now holds; an element already watched keeps its first callback.
 *
 * A capture-phase `load` listener: at the target, capture listeners run before `onload` and before every non-capture listener, `{ once: true }` ones included, which a stopped event does not consume (measured). It acts only on a ladder `src`. A capture-phase `error` listener ends the rung's wait on a network `error`, which passes through untouched, as for any external image; both listeners stop the late outcome of a request the time limit abandoned.
 */
export function watchThumbnailStepDown(
  img: HTMLImageElement,
  onStep: (url: string) => void
): void {
  if (watchedElements.has(img)) return;
  watchedElements.add(img);
  img.addEventListener(
    'load',
    (event) => {
      const src = img.getAttribute('src');
      if (src === null || !isYouTubeThumbnailUrl(src)) return;
      if (isAbandonedRung(img, src)) {
        // Kept hidden as well as unheard: the card already settled as failed
        event.stopImmediatePropagation();
        return;
      }
      if (img.naturalWidth >= MIN_THUMBNAIL_WIDTH) {
        img.classList.remove(RUNG_PENDING_CLASS);
        endRungWait(img);
        return;
      }
      if (!isThumbnailStandIn(img)) return;
      recordMissingRung(src);
      // No handler may read the stand-in as a picture: its 0.75 ratio would be cached as the card's
      event.stopImmediatePropagation();
      const next = nextUnknownThumbnailUrl(src);
      if (next === null) {
        endRungWait(img);
        // Every smaller rung is already known missing, so this ends the ladder without asking for one again. Synchronous, and every existing error handler's guards pass it. The pending class stays: the element still holds the decoded stand-in, and emptying it would break the readers of its src attribute (heldFrame, isClearedImageSrc, scheduleAllImagesFailed).
        img.dispatchEvent(new Event('error'));
        return;
      }
      // Emptied first, so the stand-in leaves the element rather than painting until the next rung arrives (6 of 6, measured)
      img.removeAttribute('src');
      img.src = next;
      // Re-arms the time limit for the next rung
      syncRungPending(img);
      onStep(next);
    },
    { capture: true }
  );
  img.addEventListener(
    'error',
    (event) => {
      const src = img.getAttribute('src');
      const wait = rungWaits.get(img);
      if (!wait || wait.url !== src) return;
      if (wait.abandoned) {
        // Its handlers already ran for this request at the time limit, and would run again
        event.stopImmediatePropagation();
        return;
      }
      // A null timer is the expiry's own dispatch, which must still find its record to mark the request abandoned after it
      if (wait.timer !== null) endRungWait(img);
    },
    { capture: true }
  );
}
