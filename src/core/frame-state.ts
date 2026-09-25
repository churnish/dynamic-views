/**
 * Which frame each multi-image `<img>` shows, or is waiting for.
 *
 * The scrub pair and the Slide pair reuse two elements for every frame, so an element's `src` alone cannot say which entry of the image set it holds: a blob URL, a raw URL and a cleared src all read differently from the entry itself. Every write to those elements' `src` goes through the three functions below, which keep this record in step with it.
 *
 * A module of its own because `slideshow.ts` and `multi-image-nav.ts` both write through it, and `multi-image-nav.ts` already imports `slideshow.ts` — housing it in either would make the other depend on it for this alone.
 */

/** One element's frame. `raw` is the image set's own entry; `src` is exactly what the element was given for it — a blob URL or the raw URL — or null while the frame waits on its download. */
interface FrameEntry {
  raw: string;
  src: string | null;
}

export const frameState = new WeakMap<HTMLImageElement, FrameEntry>();

/** Show a frame: give the element its source and record which entry it is. Always unhides the element, and ends any loading state unless `keepLoading`, which leaves the placeholder up for the caller's own `load` listener to take down. */
export function assignFrame(
  el: HTMLImageElement,
  raw: string,
  src: string,
  opts?: { keepLoading?: boolean }
): void {
  el.src = src;
  frameState.set(el, { raw, src });
  el.classList.remove('dynamic-views-hidden');
  if (!opts?.keepLoading) el.classList.remove('scrub-loading');
}

/** Mark an element as waiting on a frame whose download has not arrived. Its `src` is left alone, and the loading placeholder covers the element until the frame is assigned. */
export function awaitingFrame(el: HTMLImageElement, raw: string): void {
  frameState.set(el, { raw, src: null });
  el.classList.add('scrub-loading');
}

/** Empty an element and forget its frame. An element with no frame waits for nothing, so any loading state ends with it — or the placeholder of a frame that never arrived follows the element into its next role. */
export function clearFrame(el: HTMLImageElement): void {
  el.src = '';
  frameState.delete(el);
  el.classList.remove('scrub-loading');
}
