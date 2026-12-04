/**
 * Which frame each multi-image `<img>` shows, or is waiting for — and, for every other card picture and the image viewer's, which source it was given.
 *
 * The scrub pair and the Slide pair reuse two elements for every frame, so an element's `src` alone cannot say which entry of the image set it holds: the getter reads a raw URL back in serialized form, a cleared src names none, an element waiting on a download still carries the previous frame's source, and a YouTube entry is shown from the first rung not known missing and stepped down from there. Every write to those elements' `src`, and to every other card picture's (single cover and thumbnail, poster, backdrop) and the image viewer's, goes through the three writers below, which keep this record in step with it, and every read goes through the accessors after them.
 *
 * The writes outside the three writers, the one list of them: the image release, which strips an unmounting or discarded card's pictures (`image-release.ts`); the YouTube step-down, which reports each rung it moves to through `watchFrameStepDown`; `streamFrame`'s emptying of an element (`preload.ts`), followed at once by `assignFrame`; the image viewer's removal of its clone's src when it opens on a frame the card still awaits, which `clearFrame` cannot do since an empty write fires an `error`; and the image viewer's full-resolution YouTube upgrade.
 *
 * A module of its own because the display paths in `preload.ts`, the frame steps in `steps.ts` and both mode engines (`slide.ts`, `scrub.ts`) write through it or read it, while `steps.ts` must depend on nothing else in this folder — housing it in any one of them would make the rest depend on that module for this alone.
 */

import { isYouTubeThumbnailUrl, startThumbnailUrl } from '../youtube-preview';
import {
  endRungPending,
  RUNG_PENDING_CLASS,
  syncRungPending,
  watchThumbnailStepDown,
} from '../youtube-step-down';

/** One element's frame. `raw` is the image set's own entry; `shown` is the source the element holds for it, which equals `raw` except for a YouTube entry shown from a lower rung or stepped down since; `awaiting` holds while the frame waits on its download, its source not yet given. */
interface FrameEntry {
  raw: string;
  shown: string;
  awaiting: boolean;
}

const frameState = new WeakMap<HTMLImageElement, FrameEntry>();

/** Multi-image covers and thumbnails: the surfaces a hover scrubs and a touch swipes through their images. */
export const SCRUB_SURFACE_SELECTOR =
  '.card-thumbnail.multi-image, .card-cover.multi-image';
/** A multi-image surface's frame element on screen. */
export const FRAME_CURRENT_CLASS = 'multi-image-frame-current';
/** A multi-image surface's frame element a slide brings in, hidden while no slide runs. */
export const FRAME_NEXT_CLASS = 'multi-image-frame-next';
/** A frame element waiting on its download, hidden by `styles/card/_multi-image.scss` until the frame is assigned. */
const FRAME_LOADING_CLASS = 'scrub-loading';
/** The utility class that hides a card picture (`styles/_utilities.scss`): a failed frame while its move-on waits, or a picture every source of which failed. `assignFrame` drops it. */
export const HIDDEN_CLASS = 'dynamic-views-hidden';

/** Install the YouTube step-down on an element, with the callback that keeps its record's `shown` in step with each rung. The callback closes over the element alone and reads the record at step time: the step-down installs once per element and keeps its first callback, while a reused element's record is replaced on every frame, so one closing over a record would write into a dead object from the second frame on. Exported for the image viewer's clone, which inherits a card element's src but none of its listeners. */
export function watchFrameStepDown(el: HTMLImageElement): void {
  watchThumbnailStepDown(el, (url) => {
    const live = frameState.get(el);
    if (live && !live.awaiting) live.shown = url;
  });
}

/** Show a frame: give the element its source and record which entry it is. A YouTube entry is shown from the first rung not known missing, hidden until proven real, given up on past its time limit, and stepped down past a missing one. Always unhides the element and ends any loading state. */
export function assignFrame(el: HTMLImageElement, raw: string): void {
  const shown = startThumbnailUrl(raw);
  // An element still holding a stand-in would paint it until the new picture arrives (6 of 6, measured): emptied first, it paints nothing in between
  if (el.classList.contains(RUNG_PENDING_CLASS)) el.removeAttribute('src');
  el.src = shown;
  frameState.set(el, { raw, shown, awaiting: false });
  if (isYouTubeThumbnailUrl(shown)) {
    // Read right after the write, where a reused element can still report the old picture's width — see syncRungPending. Replaces the wait on any earlier rung.
    syncRungPending(el);
    watchFrameStepDown(el);
  } else {
    endRungPending(el);
  }
  el.classList.remove(HIDDEN_CLASS);
  el.classList.remove(FRAME_LOADING_CLASS);
}

/** Mark an element as waiting on a frame whose download has not arrived. Its `src` is left alone, and the loading placeholder covers the element until the frame is assigned. */
export function awaitingFrame(el: HTMLImageElement, raw: string): void {
  frameState.set(el, { raw, shown: raw, awaiting: true });
  el.classList.add(FRAME_LOADING_CLASS);
}

/** Empty an element and forget its frame. An element with no frame waits for nothing, so any loading state ends with it — or the placeholder of a frame that never arrived follows the element into its next role. One already empty is left alone: rewriting its empty src would fire another error for nothing. */
export function clearFrame(el: HTMLImageElement): void {
  if (!frameState.has(el) && !el.getAttribute('src')) return;
  el.src = '';
  frameState.delete(el);
  el.classList.remove(FRAME_LOADING_CLASS);
  endRungPending(el);
}

/** The set entry an element holds or waits on, or undefined when it has none. */
export function frameRaw(el: HTMLImageElement): string | undefined {
  return frameState.get(el)?.raw;
}

/** Whether an element waits on `raw`'s download: recorded for it, with no source yet. */
export function awaitsFrame(el: HTMLImageElement, raw: string): boolean {
  const entry = frameState.get(el);
  return entry?.raw === raw && entry.awaiting;
}

/**
 * The set entry an element holds, while the element still carries the source recorded for it — the entry itself, or the YouTube rung it was shown or stepped down to. Undefined for an element with no frame, one still waiting on a download, and one whose src has since moved on, as the image release's strip moves it.
 *
 * Compared through the attribute, never the `src` getter: the getter reports the serialized form, which a raw URL with a space or non-ASCII need not match, while the attribute reads back exactly what was assigned. Compared with `shown`, not `raw`: a stepped element holds a lower rung, and Slide and scrub would otherwise ignore its final failure.
 */
export function heldFrame(el: HTMLImageElement): string | undefined {
  const entry = frameState.get(el);
  if (!entry || entry.awaiting) return undefined;
  return el.getAttribute('src') === entry.shown ? entry.raw : undefined;
}

/** A multi-image surface's two frame elements by role: the one on screen and the one a slide brings in. Null while either is missing. Re-read on every use, since a finished slide swaps the roles. */
export function roleElements(
  surface: ParentNode
): { currImg: HTMLImageElement; nextImg: HTMLImageElement } | null {
  const currImg = surface.querySelector<HTMLImageElement>(
    `.${FRAME_CURRENT_CLASS}`
  );
  const nextImg = surface.querySelector<HTMLImageElement>(
    `.${FRAME_NEXT_CLASS}`
  );
  return currImg && nextImg ? { currImg, nextImg } : null;
}
