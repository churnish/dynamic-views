/** Fixtures the multi-image suites share: pointer dispatch, microtask draining, and the dual-image embed every navigator and swipe runs on. */

import { assignFrame } from '../../src/core/frame-state';

/** Dispatch a bubbling, cancelable pointer event — the PointerEvent tests/setup.ts polyfills, carrying `pointerId`, `pointerType`, `pressure` and `isPrimary`. */
export function firePointer(
  el: Element,
  type: string,
  init?: PointerEventInit
): void {
  el.dispatchEvent(
    new PointerEvent(type, { bubbles: true, cancelable: true, ...init })
  );
}

/**
 * Let `hops` microtasks run, one per await. Microtasks only, so it also advances a promise chain under fake timers.
 *
 * The default is enough for a blob-cache download to resolve, validate and cache, and for the display path waiting on it to follow.
 */
export async function flushMicrotasks(hops = 50): Promise<void> {
  for (let i = 0; i < hops; i++) await Promise.resolve();
}

/**
 * A `.dynamic-views-image-embed` holding the two frame elements by role, appended to `parent` in the shape renderSlideshow and renderImage build.
 *
 * `firstFrame`, when given, is recorded on the current element as the renderer shows it: a step finds the frame on screen through that record.
 */
export function mountDualImageEmbed(
  parent: HTMLElement,
  firstFrame?: string
): {
  embed: HTMLElement;
  currImg: HTMLImageElement;
  nextImg: HTMLImageElement;
} {
  const embed = document.createElement('div');
  embed.className = 'dynamic-views-image-embed';
  const currImg = document.createElement('img');
  currImg.className = 'slideshow-img slideshow-img-current';
  if (firstFrame !== undefined) assignFrame(currImg, firstFrame, firstFrame);
  const nextImg = document.createElement('img');
  nextImg.className = 'slideshow-img slideshow-img-next';
  embed.append(currImg, nextImg);
  parent.appendChild(embed);
  return { embed, currImg, nextImg };
}
