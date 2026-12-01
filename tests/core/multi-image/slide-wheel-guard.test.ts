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

import { setupSwipeGestures } from '../../../src/core/multi-image/slide';
import {
  endCardHover,
  setInteractSource,
  setupCardHoverIntent,
} from '../../../src/core/hover-and-touch';
import { firePointer, fireTouch } from '../../helpers/multi-image-fixtures';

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

/** Entry then a move — what the card's hover intent needs before it activates. */
function hoverIntent(card: HTMLElement): void {
  firePointer(card, 'pointerenter', { pointerType: 'mouse' });
  firePointer(card, 'pointermove', { pointerType: 'mouse' });
}

/** The card's own hover intent, as the renderer wires it before any surface subscribes. */
function wireCardHoverIntent(card: HTMLElement, signal: AbortSignal): void {
  setupCardHoverIntent(card, { onStart() {}, onEnd() {} }, signal);
}

describe('setupSwipeGestures wheel hover gate', () => {
  let cover: HTMLElement;
  let card: HTMLElement;
  let navigate: Mock;
  let controller: AbortController;

  beforeEach(() => {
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

  /** Wire the gestures as the renderer does on a hover-capable device, the only one that arms the gate: the card's hover intent first, which the wheel listener subscribes to. */
  function setupOnHoverDevice(): void {
    wireCardHoverIntent(card, controller.signal);
    setupSwipeGestures(cover, card, navigate, controller.signal, true);
  }

  it('blocks a wheel gesture on a card with no interaction at all', () => {
    setupOnHoverDevice();
    wheelRight(cover);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('allows a wheel gesture once hover intent activates', () => {
    setupOnHoverDevice();
    hoverIntent(card);
    wheelRight(cover);
    expect(navigate).toHaveBeenCalledWith(1, true);
  });

  // Entry alone is what a card scrolling under a resting cursor produces
  it('entry without a pointer move does not unlock the gesture', () => {
    setupOnHoverDevice();
    firePointer(card, 'pointerenter', { pointerType: 'mouse' });
    wheelRight(cover);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('a finger press alone does not unlock the gesture', () => {
    setupOnHoverDevice();
    firePointer(card, 'pointerenter', { pointerType: 'touch' });
    firePointer(card, 'pointermove', { pointerType: 'touch' });
    setInteractSource(card, 'press', true);
    // The press has set .interact, which is exactly what must not satisfy this
    expect(card.classList.contains('interact')).toBe(true);

    wheelRight(cover);

    expect(navigate).not.toHaveBeenCalled();
  });

  it('a poster reveal alone does not unlock the gesture', () => {
    setupOnHoverDevice();
    setInteractSource(card, 'reveal', true);
    wheelRight(cover);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('locks the gesture again once the pointer leaves', () => {
    setupOnHoverDevice();
    hoverIntent(card);
    firePointer(card, 'pointerleave', { pointerType: 'mouse' });
    wheelRight(cover);
    expect(navigate).not.toHaveBeenCalled();
  });

  // The open image viewer's overlay fires pointerleave on a card the pointer never
  // left, so the gesture has to survive it for the moment the image viewer closes.
  it('stays unlocked through the leave the image viewer overlay fires', () => {
    setupOnHoverDevice();
    hoverIntent(card);
    card.classList.add('viewer-active');
    firePointer(card, 'pointerleave', { pointerType: 'mouse' });
    card.classList.remove('viewer-active');

    wheelRight(cover);

    expect(navigate).toHaveBeenCalledWith(1, true);
  });

  // The image viewer closing with the cursor off the card ends its hover with no leave to do it
  it('locks the gesture again once the card hover ends without a leave', () => {
    setupOnHoverDevice();
    hoverIntent(card);
    endCardHover(card);
    wheelRight(cover);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('skips the gate entirely on a device with no hover', () => {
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

  /** Wire the gestures as the renderer does on a touchscreen laptop: hover-capable, so the wheel gate is armed, which the touch path never consults. */
  function setupOnTouchscreenLaptop(): void {
    setupSwipeGestures(cover, card, navigate, controller.signal, true);
  }

  it('a finger touch swipe navigates', () => {
    setupOnTouchscreenLaptop();
    fireTouch(cover, 'touchstart', 50);
    fireTouch(cover, 'touchmove', 0);
    expect(navigate).toHaveBeenCalled();
  });

  // A pen swipe is treated no differently from a finger swipe.
  it('a stylus touch swipe also navigates', () => {
    setupOnTouchscreenLaptop();
    fireTouch(cover, 'touchstart', 50, { touchType: 'stylus' });
    fireTouch(cover, 'touchmove', 0, { touchType: 'stylus' });
    expect(navigate).toHaveBeenCalled();
  });

  // The first axis past the detection threshold decides the touch for good, as Scrub's swipe does
  it('a vertical scroll that drifts sideways never navigates', () => {
    setupOnTouchscreenLaptop();
    fireTouch(cover, 'touchstart', 50, { clientY: 50 });
    const scroll = fireTouch(cover, 'touchmove', 50, { clientY: 80 });
    const drift = fireTouch(cover, 'touchmove', 0, { clientY: 85 });

    expect(navigate).not.toHaveBeenCalled();
    expect(scroll.defaultPrevented).toBe(false);
    expect(drift.defaultPrevented).toBe(false);
  });

  it('holds the page still once a touch locks horizontal', () => {
    setupOnTouchscreenLaptop();
    fireTouch(cover, 'touchstart', 50);
    const move = fireTouch(cover, 'touchmove', 30);

    expect(move.defaultPrevented).toBe(true);
    // Locked, but short of the step threshold
    expect(navigate).not.toHaveBeenCalled();
  });

  // A second finger can take touches[0], and must not move the start point the swipe measures from
  it('follows the finger that began the touch', () => {
    setupOnTouchscreenLaptop();
    fireTouch(cover, 'touchstart', 50);
    const twoFingers = (type: string, firstX: number): void => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'touches', {
        value: [
          { identifier: 1, clientX: 0, clientY: 0 },
          { identifier: 0, clientX: firstX, clientY: 0 },
        ],
      });
      cover.dispatchEvent(event);
    };
    twoFingers('touchstart', 50);
    twoFingers('touchmove', 45);

    expect(navigate).not.toHaveBeenCalled();
  });
});

/**
 * Trackpad gesture boundaries. Wired without the hover gate, which the cases above cover, so every event reaches the handler. Timestamps are set by hand: the quiet gap is read from them.
 */
describe('setupSwipeGestures wheel gestures', () => {
  let cover: HTMLElement;
  let card: HTMLElement;
  let navigate: Mock;
  let controller: AbortController;

  beforeEach(() => {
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
  });

  /** One wheel event at `at` ms, returned for its `defaultPrevented`. */
  function wheel(deltaX: number, at: number, deltaY = 0): WheelEvent {
    const event = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaX,
      deltaY,
    });
    Object.defineProperty(event, 'timeStamp', { value: at });
    cover.dispatchEvent(event);
    return event;
  }

  /** A run of events, one millisecond apart from `at`. */
  function burst(deltas: number[], at: number): void {
    deltas.forEach((deltaX, i) => wheel(deltaX, at + i));
  }

  const steps = () => navigate.mock.calls.map((call) => call[0] as number);

  it('steps once per gesture however many events follow', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal, false);
    burst([40, 40, 40, 40, 40], 1000);

    expect(steps()).toEqual([1]);
  });

  it('starts a new gesture after a quiet gap', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal, false);
    burst([40, 40, 40], 1000);
    burst([40, 40, 40], 1200);

    expect(steps()).toEqual([1, 1]);
  });

  it('keeps one gesture through a pause shorter than the gap', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal, false);
    burst([40, 40, 40], 1000);
    burst([40, 40, 40], 1100);

    expect(steps()).toEqual([1]);
  });

  // A trackpad's continuous stream: the first swipe's tail decays, then the next swipe's deltas rise again with no gap between them
  it('starts a new gesture when a decayed stream accelerates again', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal, false);
    burst([40, 40, 5, 5, 5, 5, 5, 5, 30], 1000);

    expect(steps()).toEqual([1, 1]);
  });

  it('treats a brief dip as part of the same gesture', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal, false);
    burst([40, 40, 5, 40, 40], 1000);

    expect(steps()).toEqual([1]);
  });

  it('starts a new gesture, the other way, when the direction flips', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal, false);
    burst([40, 40, -40, -40], 1000);

    expect(steps()).toEqual([1, -1]);
  });

  it('ignores a vertical-dominant event and leaves it to scroll', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal, false);
    const vertical = wheel(10, 1000, 40);

    expect(navigate).not.toHaveBeenCalled();
    expect(vertical.defaultPrevented).toBe(false);
  });

  it('accumulates small deltas until they cross the swipe threshold', () => {
    setupSwipeGestures(cover, card, navigate, controller.signal, false);
    wheel(3, 1000);
    expect(navigate).not.toHaveBeenCalled();
    wheel(3, 1001);
    expect(steps()).toEqual([1]);
  });

  // Nothing a hover session accumulated may leak into the next one's gesture
  it('drops what a hover session accumulated once the wheel listener detaches', () => {
    wireCardHoverIntent(card, controller.signal);
    setupSwipeGestures(cover, card, navigate, controller.signal, true);
    firePointer(card, 'pointerenter', { pointerType: 'mouse' });
    firePointer(card, 'pointermove', { pointerType: 'mouse' });
    wheel(3, 1000);
    firePointer(card, 'pointerleave', { pointerType: 'mouse' });
    firePointer(card, 'pointerenter', { pointerType: 'mouse' });
    firePointer(card, 'pointermove', { pointerType: 'mouse' });
    wheel(3, 1001);

    expect(navigate).not.toHaveBeenCalled();
  });
});
