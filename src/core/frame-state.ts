/**
 * Which frame each multi-image `<img>` shows, or is waiting for.
 *
 * The scrub pair and the Slide pair reuse two elements for every frame, so an element's `src` alone cannot say which entry of the image set it holds: a blob URL, a raw URL and a cleared src all read differently from the entry itself. Every write to those elements' `src` goes through the three writers below, which keep this record in step with it, and every read goes through the accessors after them.
 *
 * A module of its own because `slideshow.ts` and `multi-image-nav.ts` both write through it, and `multi-image-nav.ts` already imports `slideshow.ts` — housing it in either would make the other depend on it for this alone.
 */

/** One element's frame. `raw` is the image set's own entry; `src` is exactly what the element was given for it — a blob URL or the raw URL — or null while the frame waits on its download. */
export interface FrameEntry {
  raw: string;
  src: string | null;
}

const frameState = new WeakMap<HTMLImageElement, FrameEntry>();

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

/** Empty an element and forget its frame. An element with no frame waits for nothing, so any loading state ends with it — or the placeholder of a frame that never arrived follows the element into its next role. One already empty is left alone: rewriting its empty src would fire another error for nothing. */
export function clearFrame(el: HTMLImageElement): void {
  if (!frameState.has(el) && !el.getAttribute('src')) return;
  el.src = '';
  frameState.delete(el);
  el.classList.remove('scrub-loading');
}

/** The set entry an element holds or waits on, or undefined when it has none. */
export function frameRaw(el: HTMLImageElement): string | undefined {
  return frameState.get(el)?.raw;
}

/** Whether an element waits on `raw`'s download: recorded for it, with no source yet. */
export function awaitsFrame(el: HTMLImageElement, raw: string): boolean {
  const entry = frameState.get(el);
  return entry?.raw === raw && entry.src === null;
}

/**
 * The frame an element holds: its record, while the element still carries the source recorded for it. Undefined for an element with no frame, one still waiting on a download, and one whose src has since moved on.
 *
 * Compared through the attribute, never the `src` getter: the getter reports the serialized form, which a raw URL with a space or non-ASCII need not match, while the attribute reads back exactly what was assigned.
 */
export function heldFrame(el: HTMLImageElement): FrameEntry | undefined {
  const entry = frameState.get(el);
  if (!entry || entry.src === null) return undefined;
  return el.getAttribute('src') === entry.src ? entry : undefined;
}

/** A multi-image surface's two frame elements by role: the one on screen and the one a slide brings in. Null while either is missing. Re-read on every use, since a finished slide swaps the roles. */
export function roleElements(
  surface: ParentNode
): { currImg: HTMLImageElement; nextImg: HTMLImageElement } | null {
  const currImg = surface.querySelector<HTMLImageElement>(
    '.slideshow-img-current'
  );
  const nextImg = surface.querySelector<HTMLImageElement>(
    '.slideshow-img-next'
  );
  return currImg && nextImg ? { currImg, nextImg } : null;
}

/** A Slide cover's embed and its two frame elements by role. */
export interface SlideshowElements {
  imageEmbed: HTMLElement;
  currImg: HTMLImageElement;
  nextImg: HTMLImageElement;
}

/** A Slide cover's embed with its two frame elements by role, as the Slide navigator re-reads them on every use. Null while either element is missing. */
export function slideshowElementsOf(
  imageEmbed: HTMLElement
): SlideshowElements | null {
  const roles = roleElements(imageEmbed);
  return roles ? { imageEmbed, ...roles } : null;
}
