/** Fixtures the multi-image suites share: pointer dispatch, microtask draining, the dual-image embed every navigator and swipe runs on, and the card's preload state and broken handler. */

import { assignFrame } from '../../src/core/frame-state';
import {
  createPreloadBrokenHandler,
  createPreloadState,
  markShownNatively,
  type PreloadState,
} from '../../src/core/slideshow';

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

/** A card's preload state on the main window — the only one jsdom has, so the one every card these suites build lives in. `onBroken` defaults to ignoring breaks, for a case that reads the broken set instead. */
export function mainWindowPreloadState(
  urls: string[],
  signal: AbortSignal,
  onBroken: (url: string) => void = () => {}
): PreloadState {
  return createPreloadState(urls, signal, onBroken, window);
}

/** A preload state with every frame already shown natively, as on a card whose every frame an element has been given raw: each shows from its raw URL at once, and a claim finds nothing left to load. For cases that pin the navigation rather than the preload. */
export function drainedPreloadState(
  urls: string[],
  signal: AbortSignal
): PreloadState {
  const state = mainWindowPreloadState(urls, signal);
  for (const url of urls) markShownNatively(state, url);
  return state;
}

/** The broken handler the renderer builds for a card, on a detached card with nothing to degrade — for cases that need only its splice. */
export function detachedBrokenHandler(urls: string[]): (url: string) => void {
  return createPreloadBrokenHandler(
    urls,
    document.createElement('div'),
    () => {}
  );
}
