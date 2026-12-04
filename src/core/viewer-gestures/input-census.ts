/**
 * Counts every contact on the clone, whatever makes it and wherever on the clone it lands, so the routes can tell a finger from a pen and a real mouse event from one a touch made.
 *
 * Dynamic Views Help's image viewer (`plugins/image-viewer/dist/index.js` in the `quartz-help-kit` repository) carries a hand copy of this module: apply a fix there too.
 */

import { TOUCH_SYNTHESIS_WINDOW_MS } from './tuning';

/** lib.dom declares `touchType` only on `TouchInit`, though WebKit sets it on every `Touch`; Chromium leaves it undefined. */
export type TouchWithType = Touch & { readonly touchType?: TouchType };

/**
 * Whether a mouse event was synthesized from touch rather than made by a mouse, from the touches still down and the time since the last one lifted, so the image viewer's double-click leaves a double-tap to the touch route that already handled it.
 *
 * No `PointerEvent` test: `dblclick` is a plain `MouseEvent` in both Chromium and WebKit (measured), so one would be unreachable.
 */
export function isTouchSynthesizedMouseEvent(
  touchesDown: number,
  msSinceTouchEnd: number
): boolean {
  return touchesDown > 0 || msSinceTouchEnd < TOUCH_SYNTHESIS_WINDOW_MS;
}

export interface InputCensus {
  /** Whether a mouse event now came from a touch of any type, Pencil included: one still down, or one lifted moments ago. */
  isTouchMadeMouse(): boolean;
  /** Whether a touch is one of the untyped touches Chromium sends alongside a pen, which belong to the pointer route. */
  isPenTouch(identifier: number): boolean;
}

/** Listens on `container` until `signal` aborts. */
export function watchInputCensus(
  container: HTMLElement,
  signal: AbortSignal
): InputCensus {
  let touchesDown = 0;
  let lastLiftAt = Number.NEGATIVE_INFINITY;
  const penPointerIds = new Set<number>();
  const penTouchIds = new Set<number>();

  const countTouches = (e: TouchEvent): void => {
    touchesDown = e.touches.length;
    if (e.type !== 'touchstart') {
      if (touchesDown === 0) lastLiftAt = performance.now();
      return;
    }
    if (penPointerIds.size === 0) return;
    // measured: Chromium dispatches a pen's `pointerdown` before the untyped touch it pairs with, so an untyped touch landing while a pen is down is that pen's. A finger landing then is taken for the pen until it lifts, an accepted edge.
    for (const touch of Array.from(e.changedTouches)) {
      if ((touch as TouchWithType).touchType === undefined) {
        penTouchIds.add(touch.identifier);
      }
    }
  };

  const forgetPenTouches = (e: TouchEvent): void => {
    for (const touch of Array.from(e.changedTouches)) {
      penTouchIds.delete(touch.identifier);
    }
  };

  const trackPen = (e: PointerEvent): void => {
    if (e.pointerType !== 'pen') return;
    if (e.type === 'pointerdown') penPointerIds.add(e.pointerId);
    else penPointerIds.delete(e.pointerId);
  };

  // Capture phase, so a contact over the close button or in the safe-area padding counts too, and is counted before the media box's listeners read it
  for (const type of ['touchstart', 'touchend', 'touchcancel'] as const) {
    container.addEventListener(type, countTouches, {
      capture: true,
      passive: true,
      signal,
    });
  }
  // Bubble phase: an ending pen touch is forgotten only once the touch route on the media box, inside the clone, has filtered it out
  for (const type of ['touchend', 'touchcancel'] as const) {
    container.addEventListener(type, forgetPenTouches, {
      passive: true,
      signal,
    });
  }
  for (const type of ['pointerdown', 'pointerup', 'pointercancel'] as const) {
    container.addEventListener(type, trackPen, { capture: true, signal });
  }

  return {
    isTouchMadeMouse: () =>
      isTouchSynthesizedMouseEvent(touchesDown, performance.now() - lastLiftAt),
    isPenTouch: (identifier) => penTouchIds.has(identifier),
  };
}
