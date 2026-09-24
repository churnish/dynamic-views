/**
 * The wheel gesture's hover gate.
 *
 * A card scrolling under a stationary cursor fires wheel events the user never
 * aimed, so on a hover-capable device a wheel gesture counts only once hover
 * intent — a pointer move after entry — has activated on the card. The
 * listener is attached for exactly that span, so a finger press, which also
 * sets `.interact`, can never unlock a trackpad gesture on a hybrid tablet.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Mock } from 'vitest';

import { setupSwipeGestures } from '../../src/core/slideshow';
import { setInteractSource } from '../../src/core/hover-and-touch';

/** Past WHEEL_SWIPE_THRESHOLD (5) in one event, and horizontal-dominant. */
function wheelRight(el: HTMLElement): void {
  el.dispatchEvent(
    new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaX: 40,
      deltaY: 0,
    })
  );
}

function firePointer(
  el: HTMLElement,
  type: string,
  init: PointerEventInit
): void {
  el.dispatchEvent(new PointerEvent(type, { bubbles: true, ...init }));
}

/** Entry then a move — what setupHoverIntent needs before it activates. */
function hoverIntent(card: HTMLElement): void {
  firePointer(card, 'pointerenter', { pointerType: 'mouse' });
  firePointer(card, 'pointermove', { pointerType: 'mouse' });
}

describe('setupSwipeGestures wheel hover gate', () => {
  let cover: HTMLElement;
  let card: HTMLElement;
  let navigate: Mock;
  let controller: AbortController;

  beforeEach(() => {
    // Hover-capable device — the gate is only armed when canHover() is true
    window.matchMedia = vi.fn(() => ({ matches: true })) as never;
    card = document.createElement('div');
    card.className = 'card';
    cover = document.createElement('div');
    cover.className = 'card-cover';
    card.appendChild(cover);
    navigate = vi.fn();
    controller = new AbortController();
  });

  afterEach(() => {
    controller.abort();
    vi.restoreAllMocks();
  });

  it('blocks a wheel gesture on a card with no interaction at all', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal);
    wheelRight(cover);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('allows a wheel gesture once hover intent activates', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal);
    hoverIntent(card);
    wheelRight(cover);
    expect(navigate).toHaveBeenCalledWith(1, true);
  });

  // Entry alone is what a card scrolling under a resting cursor produces
  it('entry without a pointer move does not unlock the gesture', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal);
    firePointer(card, 'pointerenter', { pointerType: 'mouse' });
    wheelRight(cover);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('a finger press alone does not unlock the gesture', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal);
    firePointer(card, 'pointerenter', { pointerType: 'touch' });
    firePointer(card, 'pointermove', { pointerType: 'touch' });
    setInteractSource(card, 'press', true);
    // The press has set .interact, which is exactly what must not satisfy this
    expect(card.classList.contains('interact')).toBe(true);

    wheelRight(cover);

    expect(navigate).not.toHaveBeenCalled();
  });

  it('a poster reveal alone does not unlock the gesture', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal);
    setInteractSource(card, 'reveal', true);
    wheelRight(cover);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('locks the gesture again once the pointer leaves', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal);
    hoverIntent(card);
    firePointer(card, 'pointerleave', { pointerType: 'mouse' });
    wheelRight(cover);
    expect(navigate).not.toHaveBeenCalled();
  });

  // The open image viewer's overlay fires pointerleave on a card the pointer never
  // left, so the gesture has to survive it for the moment the image viewer closes.
  it('stays unlocked through the leave the image viewer overlay fires', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal);
    hoverIntent(card);
    card.classList.add('viewer-active');
    firePointer(card, 'pointerleave', { pointerType: 'mouse' });
    card.classList.remove('viewer-active');

    wheelRight(cover);

    expect(navigate).toHaveBeenCalledWith(1, true);
  });

  it('skips the gate entirely on a device with no hover', () => {
    window.matchMedia = vi.fn(() => ({ matches: false })) as never;
    setupSwipeGestures(cover, card, navigate, controller.signal);
    wheelRight(cover);
    expect(navigate).toHaveBeenCalledWith(1, true);
  });

  // The renderer reads canHover once per render and hands it over, so the
  // parameter, not a media query here, decides.
  it('takes the gate from the caller when one is passed', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal, false);
    wheelRight(cover);
    expect(navigate).toHaveBeenCalledWith(1, true);
  });
});

/**
 * Slide is desktop-only, but desktop touch (a touchscreen laptop or tablet)
 * still swipes it — finger and pen alike, with no exclusion between them.
 */
describe('setupSwipeGestures touch swipe', () => {
  let cover: HTMLElement;
  let card: HTMLElement;
  let navigate: Mock;
  let controller: AbortController;

  beforeEach(() => {
    // canHover(coverEl) runs unconditionally at setup, so matchMedia must be
    // stubbed regardless of which gesture a test exercises.
    window.matchMedia = vi.fn(() => ({ matches: true })) as never;
    card = document.createElement('div');
    card.className = 'card';
    cover = document.createElement('div');
    cover.className = 'card-cover';
    card.appendChild(cover);
    navigate = vi.fn();
    controller = new AbortController();
  });

  afterEach(() => {
    controller.abort();
    vi.restoreAllMocks();
  });

  /** jsdom builds no TouchEvent, and the handler reads only `touches[0]`.
   *  `touchType` is WebKit-only — set it to simulate an Apple Pencil contact. */
  function fireTouch(
    el: HTMLElement,
    type: string,
    x: number,
    touchType?: 'stylus' | 'direct'
  ): void {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'touches', {
      value: [{ clientX: x, clientY: 10, touchType }],
    });
    el.dispatchEvent(event);
  }

  it('a finger touch swipe navigates', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal);
    fireTouch(cover, 'touchstart', 50);
    fireTouch(cover, 'touchmove', 0);
    expect(navigate).toHaveBeenCalled();
  });

  // Regression guard for the removed Pencil-stylus exclusion — a pen swipe is
  // no longer treated any differently from a finger swipe.
  it('a stylus touch swipe also navigates', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal);
    fireTouch(cover, 'touchstart', 50, 'stylus');
    fireTouch(cover, 'touchmove', 0, 'stylus');
    expect(navigate).toHaveBeenCalled();
  });
});
