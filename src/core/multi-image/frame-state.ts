/**
 * Which frame each multi-image `<img>` shows, or is waiting for.
 *
 * The scrub pair and the Slide pair reuse two elements for every frame, so an element's `src` alone cannot say which entry of the image set it holds: the getter reads a raw URL back in serialized form, a cleared src names none, and an element waiting on a download still carries the previous frame's source. Every write to those elements' `src` goes through the three writers below, which keep this record in step with it — all but the image release's, which strips an unmounting or discarded card's pictures — and every read goes through the accessors after them.
 *
 * A module of its own because the display paths in `preload.ts`, the frame steps in `steps.ts` and both mode engines (`slide.ts`, `scrub.ts`) write through it or read it, while `steps.ts` must depend on nothing else in this folder — housing it in any one of them would make the rest depend on that module for this alone.
 */

/** One element's frame. `raw` is the image set's own entry, which is also the very source the element is given for it; `awaiting` holds while the frame waits on its download, its source not yet given. */
interface FrameEntry {
  raw: string;
  awaiting: boolean;
}

const frameState = new WeakMap<HTMLImageElement, FrameEntry>();

/** Show a frame: give the element its raw URL and record which entry it is. Always unhides the element and ends any loading state. */
export function assignFrame(el: HTMLImageElement, raw: string): void {
  el.src = raw;
  frameState.set(el, { raw, awaiting: false });
  el.classList.remove('dynamic-views-hidden');
  el.classList.remove('scrub-loading');
}

/** Mark an element as waiting on a frame whose download has not arrived. Its `src` is left alone, and the loading placeholder covers the element until the frame is assigned. */
export function awaitingFrame(el: HTMLImageElement, raw: string): void {
  frameState.set(el, { raw, awaiting: true });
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
  return entry?.raw === raw && entry.awaiting;
}

/**
 * The set entry an element holds, while the element still carries it as its source. Undefined for an element with no frame, one still waiting on a download, and one whose src has since moved on, as the image release's strip moves it.
 *
 * Compared through the attribute, never the `src` getter: the getter reports the serialized form, which a raw URL with a space or non-ASCII need not match, while the attribute reads back exactly what was assigned.
 */
export function heldFrame(el: HTMLImageElement): string | undefined {
  const entry = frameState.get(el);
  if (!entry || entry.awaiting) return undefined;
  return el.getAttribute('src') === entry.raw ? entry.raw : undefined;
}

/** A multi-image surface's two frame elements by role: the one on screen and the one a slide brings in. Null while either is missing. Re-read on every use, since a finished slide swaps the roles. */
export function roleElements(
  surface: ParentNode
): { currImg: HTMLImageElement; nextImg: HTMLImageElement } | null {
  const currImg = surface.querySelector<HTMLImageElement>(
    '.multi-image-frame-current'
  );
  const nextImg = surface.querySelector<HTMLImageElement>(
    '.multi-image-frame-next'
  );
  return currImg && nextImg ? { currImg, nextImg } : null;
}

/** A Slide cover's embed and its two frame elements by role. */
export interface SlideElements {
  imageEmbed: HTMLElement;
  currImg: HTMLImageElement;
  nextImg: HTMLImageElement;
}

/** A Slide cover's embed with its two frame elements by role, as the Slide navigator re-reads them on every use. Null while either element is missing. */
export function slideElementsOf(imageEmbed: HTMLElement): SlideElements | null {
  const roles = roleElements(imageEmbed);
  return roles ? { imageEmbed, ...roles } : null;
}
