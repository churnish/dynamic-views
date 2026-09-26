/**
 * Tests for the merged gesture backend against jsdom's three gaps: no Web Animations API at all, no `Touch`/`TouchEvent` constructor, and a `PointerEvent` polyfill (tests/setup.ts) that never sets `isPrimary` — the WebIDL default is `false`, and the local class simply never reads it. Every helper below exists to paper over one of those three.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import {
  setupImageViewerGestures,
  type ViewerGestureControls,
} from '../../src/core/image-viewer-gestures';

// ── Element.animate stub ────────────────────────────────────────────────
// jsdom ships no Web Animations API, and every swipe commit in the gesture backend runs its exit animation through Element.animate — without a stub, attaching gestures at all would throw the moment a swipe commits.

interface StubAnimation {
  cancel: ReturnType<typeof vi.fn>;
  finish: ReturnType<typeof vi.fn>;
  onfinish: (() => void) | null;
  oncancel: (() => void) | null;
}

interface AnimateCall {
  target: Element;
  keyframes: unknown;
  options: unknown;
  animation: StubAnimation;
}

let animateCalls: AnimateCall[] = [];

Element.prototype.animate = function (
  this: Element,
  keyframes: unknown,
  options: unknown
): StubAnimation {
  const animation: StubAnimation = {
    cancel: vi.fn(),
    finish: vi.fn(),
    onfinish: null,
    oncancel: null,
  };
  animateCalls.push({ target: this, keyframes, options, animation });
  return animation;
} as unknown as typeof Element.prototype.animate;

// ── requestAnimationFrame stub ──────────────────────────────────────────
// A manually-flushed queue rather than vi.useFakeTimers(): the gesture backend's own tween is what schedules frames, and letting the test decide exactly when one runs is what makes a mid-tween state (partial opacity, a still-running slide) reachable at all.

interface FakeRaf {
  flush: (now?: number) => void;
}

function installFakeRaf(): FakeRaf {
  let nextId = 1;
  const callbacks = new Map<number, FrameRequestCallback>();
  window.requestAnimationFrame = (cb: FrameRequestCallback): number => {
    const id = nextId++;
    callbacks.set(id, cb);
    return id;
  };
  window.cancelAnimationFrame = (handle: number): void => {
    callbacks.delete(handle);
  };
  return {
    flush(now = 0) {
      const pending = Array.from(callbacks.values());
      callbacks.clear();
      for (const cb of pending) cb(now);
    },
  };
}

// ── Pointer capture stub ────────────────────────────────────────────────
// jsdom has no Web API for it at all — undefined, not a no-op — so the pointer-drag route would throw calling it on the very first pointerdown.

function stubPointerCapture(el: HTMLElement): void {
  const captured = new Set<number>();
  el.setPointerCapture = vi.fn((id: number) => {
    captured.add(id);
  });
  el.releasePointerCapture = vi.fn((id: number) => {
    captured.delete(id);
  });
  el.hasPointerCapture = vi.fn((id: number) => captured.has(id));
}

// ── Layout stub ──────────────────────────────────────────────────────────

function stubBox(
  el: HTMLElement,
  width: number,
  height: number,
  left = 0,
  top = 0
): void {
  Object.defineProperty(el, 'offsetWidth', {
    value: width,
    configurable: true,
  });
  Object.defineProperty(el, 'offsetHeight', {
    value: height,
    configurable: true,
  });
  Object.defineProperty(el, 'clientWidth', {
    value: width,
    configurable: true,
  });
  Object.defineProperty(el, 'clientHeight', {
    value: height,
    configurable: true,
  });
  el.getBoundingClientRect = vi.fn(() => ({
    width,
    height,
    left,
    top,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  }));
}

// ── Image viewer DOM builder ─────────────────────────────────────────────

interface Viewer {
  container: HTMLElement;
  mediaEl: HTMLElement;
  imgEl: HTMLImageElement;
}

/** The clone's own box, its inset media box, and the live image — the three elements the gesture backend attaches to and measures. */
function buildViewer(
  imgBox: { width: number; height: number } = { width: 400, height: 400 },
  mediaBox: { width: number; height: number } = { width: 400, height: 400 }
): Viewer {
  const container = document.createElement('div');
  container.className = 'dynamic-views-image-embed is-zoomed';
  document.body.appendChild(container);

  const backdropEl = document.createElement('div');
  backdropEl.className = 'dynamic-views-viewer-backdrop';
  container.appendChild(backdropEl);

  const closeEl = document.createElement('div');
  closeEl.className = 'dynamic-views-viewer-close';
  container.appendChild(closeEl);

  const mediaEl = document.createElement('div');
  mediaEl.className = 'dynamic-views-viewer-media';
  container.appendChild(mediaEl);

  const imgEl = document.createElement('img');
  mediaEl.appendChild(imgEl);

  stubBox(mediaEl, mediaBox.width, mediaBox.height);
  stubBox(imgEl, imgBox.width, imgBox.height);
  Object.defineProperty(container, 'offsetHeight', {
    value: 800,
    configurable: true,
  });

  Object.defineProperty(imgEl, 'complete', { value: true, configurable: true });
  Object.defineProperty(imgEl, 'naturalWidth', {
    value: imgBox.width,
    configurable: true,
  });
  Object.defineProperty(imgEl, 'naturalHeight', {
    value: imgBox.height,
    configurable: true,
  });
  stubPointerCapture(imgEl);

  return { container, mediaEl, imgEl };
}

/** Builds and attaches gestures in one step — `ensureGestures()` is the only attachment path, so nothing runs without it. */
function setupGestures(
  viewer: Viewer,
  onDismiss?: () => void,
  onSwipeNavigate?: (direction: 1 | -1) => boolean
): ViewerGestureControls {
  const controls = setupImageViewerGestures(
    viewer.imgEl,
    viewer.container,
    viewer.mediaEl,
    onDismiss,
    onSwipeNavigate
  );
  controls.ensureGestures();
  return controls;
}

// ── Touch event helpers ─────────────────────────────────────────────────

interface FakeTouch {
  identifier: number;
  clientX: number;
  clientY: number;
  touchType?: 'stylus';
}

function touch(
  identifier: number,
  clientX: number,
  clientY: number,
  touchType?: 'stylus'
): FakeTouch {
  return { identifier, clientX, clientY, touchType };
}

/** A touch Event with `touches`/`changedTouches` defined — jsdom has no Touch/TouchEvent constructor. */
function touchEvent(
  type: string,
  touches: FakeTouch[],
  changedTouches: FakeTouch[],
  timeStamp: number
): Event {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'touches', { value: touches, configurable: true });
  Object.defineProperty(e, 'changedTouches', {
    value: changedTouches,
    configurable: true,
  });
  Object.defineProperty(e, 'timeStamp', {
    value: timeStamp,
    configurable: true,
  });
  return e;
}

/** Drags horizontally past the commit threshold and releases — the shared shape every swipe-commit test starts from. deltaX past ±132 on the default 400px-wide media box commits regardless of the (real, unmocked) velocity this produces. */
function commitSwipe(viewer: Viewer, deltaX: number): void {
  const startX = 200;
  const startY = 200;
  viewer.mediaEl.dispatchEvent(
    touchEvent(
      'touchstart',
      [touch(1, startX, startY)],
      [touch(1, startX, startY)],
      0
    )
  );
  viewer.mediaEl.dispatchEvent(
    touchEvent(
      'touchmove',
      [touch(1, startX + deltaX, startY)],
      [touch(1, startX + deltaX, startY)],
      100
    )
  );
  viewer.mediaEl.dispatchEvent(
    touchEvent('touchend', [], [touch(1, startX + deltaX, startY)], 110)
  );
}

/** A PointerEvent with `isPrimary`/`timeStamp` forced — see the file header. */
function pointerEvent(
  type: string,
  init: PointerEventInit & { isPrimary?: boolean; timeStamp?: number }
): PointerEvent {
  const { isPrimary, timeStamp, ...rest } = init;
  const e = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    ...rest,
  });
  if (isPrimary !== undefined) {
    Object.defineProperty(e, 'isPrimary', {
      value: isPrimary,
      configurable: true,
    });
  }
  if (timeStamp !== undefined) {
    Object.defineProperty(e, 'timeStamp', {
      value: timeStamp,
      configurable: true,
    });
  }
  return e;
}

// ── Shared hooks ─────────────────────────────────────────────────────────

let raf: FakeRaf;

beforeEach(() => {
  raf = installFakeRaf();
  animateCalls = [];
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('swipe navigation', () => {
  it('inserts the snapshot wrapper before the live image with the outgoing transform', () => {
    const viewer = buildViewer();
    setupGestures(
      viewer,
      undefined,
      vi.fn(() => true)
    );

    commitSwipe(viewer, -150);

    const wrapper = viewer.mediaEl.querySelector<HTMLElement>(
      '.dynamic-views-viewer-slide'
    );
    expect(wrapper).not.toBeNull();
    expect(wrapper!.nextElementSibling).toBe(viewer.imgEl);
    expect(wrapper!.style.transform).toBe('translateX(-150px)');
    const snapshot = wrapper!.querySelector('img');
    expect(snapshot).not.toBeNull();
    expect(snapshot!.style.transform).toBe('translate(0px, 0px) scale(1)');
  });

  it('settleSlide removes a running slide when resetZoom re-navigates', () => {
    const viewer = buildViewer();
    const controls = setupGestures(
      viewer,
      undefined,
      vi.fn(() => true)
    );

    commitSwipe(viewer, -150);
    const call = animateCalls.at(-1)!;

    controls.resetZoom();

    expect(
      viewer.mediaEl.querySelector('.dynamic-views-viewer-slide')
    ).toBeNull();
    expect(call.animation.cancel).toHaveBeenCalledTimes(1);
  });

  it('finishSlide, through cleanup, zeroes the swipe offset and removes the inline opacity', () => {
    const viewer = buildViewer();
    const controls = setupGestures(
      viewer,
      undefined,
      vi.fn(() => true)
    );

    commitSwipe(viewer, -150);
    // The slide-in tween's first tick always lands at progress 0 (its own start time), which is enough to write a real, non-empty opacity and a non-zero offset — no need to run the tween to completion.
    raf.flush(0);
    expect(viewer.imgEl.style.opacity).toBe('0');

    controls.cleanup();

    expect(viewer.imgEl.style.opacity).toBe('');
    expect(viewer.imgEl.style.transform).toBe('translate(0px, 0px) scale(1)');
  });

  it('releases slideHoldsPannable on a spring-back, so is-pannable matches the scale again', () => {
    // A 200x200 image in a 400x400 box cannot pan at 2x — maxPanX is 0, so both horizontal edges are satisfied at panX=0 and the swipe below can arm with no drag-to-edge step first.
    const viewer = buildViewer(
      { width: 200, height: 200 },
      { width: 400, height: 400 }
    );
    setupGestures(
      viewer,
      undefined,
      vi.fn(() => false)
    );

    viewer.mediaEl.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -150,
        ctrlKey: true,
        clientX: 200,
        clientY: 200,
        bubbles: true,
        cancelable: true,
      })
    );
    raf.flush(0);
    expect(viewer.container.classList.contains('is-pannable')).toBe(true);

    commitSwipe(viewer, -150);
    expect(
      viewer.mediaEl.querySelector('.dynamic-views-viewer-slide')
    ).toBeNull();

    viewer.mediaEl.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: 150,
        ctrlKey: true,
        clientX: 200,
        clientY: 200,
        bubbles: true,
        cancelable: true,
      })
    );
    raf.flush(0);

    // A slideHoldsPannable stuck true from the spring-back would swallow this update and leave the class wrongly set
    expect(viewer.container.classList.contains('is-pannable')).toBe(false);
  });

  it('onfinish clears the outgoing slot only while its slide still owns it', () => {
    const viewer = buildViewer();
    const controls = setupGestures(
      viewer,
      undefined,
      vi.fn(() => true)
    );

    commitSwipe(viewer, -150);
    const first = animateCalls.at(-1)!;

    commitSwipe(viewer, -150);
    const second = animateCalls.at(-1)!;
    expect(second).not.toBe(first);

    // A stale finish from the first slide, already cancelled by the second commit
    first.animation.onfinish?.();

    controls.resetZoom();

    // If the stale onfinish had nulled the slot, this would find nothing to remove
    expect(
      viewer.mediaEl.querySelector('.dynamic-views-viewer-slide')
    ).toBeNull();
    expect(second.animation.cancel).toHaveBeenCalledTimes(1);
  });

  it('a single-image swipe with no onSwipeNavigate springs back with no wrapper', () => {
    const viewer = buildViewer();
    setupGestures(viewer);

    commitSwipe(viewer, -150);

    expect(
      viewer.mediaEl.querySelector('.dynamic-views-viewer-slide')
    ).toBeNull();
  });
});

describe('touch routing', () => {
  it('ignores stylus-typed touches', () => {
    const viewer = buildViewer();
    setupGestures(
      viewer,
      undefined,
      vi.fn(() => true)
    );

    viewer.mediaEl.dispatchEvent(
      touchEvent(
        'touchstart',
        [touch(1, 300, 200, 'stylus')],
        [touch(1, 300, 200, 'stylus')],
        0
      )
    );
    viewer.mediaEl.dispatchEvent(
      touchEvent(
        'touchmove',
        [touch(1, 150, 200, 'stylus')],
        [touch(1, 150, 200, 'stylus')],
        100
      )
    );
    viewer.mediaEl.dispatchEvent(
      touchEvent('touchend', [], [touch(1, 150, 200, 'stylus')], 110)
    );

    expect(viewer.imgEl.style.transform).toBe('');
    expect(
      viewer.mediaEl.querySelector('.dynamic-views-viewer-slide')
    ).toBeNull();
  });

  it('ignores touches Chromium marks as belonging to a pen', () => {
    const viewer = buildViewer();
    setupGestures(
      viewer,
      undefined,
      vi.fn(() => true)
    );

    // A pen pointerdown, which Chromium dispatches before the untyped compatibility touchstart it pairs with (measured)
    viewer.container.dispatchEvent(
      pointerEvent('pointerdown', { pointerType: 'pen', pointerId: 7 })
    );
    viewer.mediaEl.dispatchEvent(
      touchEvent('touchstart', [touch(7, 300, 200)], [touch(7, 300, 200)], 0)
    );
    viewer.mediaEl.dispatchEvent(
      touchEvent('touchmove', [touch(7, 150, 200)], [touch(7, 150, 200)], 100)
    );
    viewer.mediaEl.dispatchEvent(
      touchEvent('touchend', [], [touch(7, 150, 200)], 110)
    );

    expect(viewer.imgEl.style.transform).toBe('');
    expect(
      viewer.mediaEl.querySelector('.dynamic-views-viewer-slide')
    ).toBeNull();
  });
});

describe('pointer drag pan', () => {
  it('a pen drag on a zoomed image pans only past 5px, and toggles is-grabbing once', () => {
    const viewer = buildViewer();
    setupGestures(viewer);

    viewer.mediaEl.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -150,
        ctrlKey: true,
        clientX: 200,
        clientY: 200,
        bubbles: true,
        cancelable: true,
      })
    );
    // Wheel zoom writes `scale` synchronously — the drag's arming gate below reads it immediately, with no frame needed

    const toggleSpy = vi.spyOn(viewer.container.classList, 'toggle');

    viewer.imgEl.dispatchEvent(
      pointerEvent('pointerdown', {
        pointerType: 'pen',
        isPrimary: true,
        button: 0,
        pointerId: 9,
        clientX: 100,
        clientY: 100,
        timeStamp: 0,
      })
    );
    viewer.imgEl.dispatchEvent(
      pointerEvent('pointermove', {
        pointerType: 'pen',
        pointerId: 9,
        clientX: 102,
        clientY: 100,
        timeStamp: 10,
      })
    );
    expect(viewer.container.classList.contains('is-grabbing')).toBe(false);

    viewer.imgEl.dispatchEvent(
      pointerEvent('pointermove', {
        pointerType: 'pen',
        pointerId: 9,
        clientX: 110,
        clientY: 100,
        timeStamp: 20,
      })
    );
    expect(viewer.container.classList.contains('is-grabbing')).toBe(true);

    viewer.imgEl.dispatchEvent(
      pointerEvent('pointermove', {
        pointerType: 'pen',
        pointerId: 9,
        clientX: 120,
        clientY: 100,
        timeStamp: 30,
      })
    );
    viewer.imgEl.dispatchEvent(
      pointerEvent('pointerup', {
        pointerType: 'pen',
        pointerId: 9,
        timeStamp: 40,
      })
    );

    const grabbingOnCalls = toggleSpy.mock.calls.filter(
      ([cls, value]) => cls === 'is-grabbing' && value === true
    );
    expect(grabbingOnCalls).toHaveLength(1);
  });
});

describe('double-click zoom', () => {
  it('a dblclick within 400ms of a touch end does not zoom', () => {
    const dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const viewer = buildViewer();
    const controls = setupGestures(viewer);
    // Past the private 300ms just-opened guard, so only the touch-synthesis check below is under test
    dateNowSpy.mockReturnValue(1301);

    // A touch still down is enough to read as synthesized, with no need to control performance.now() for the recency window too
    viewer.mediaEl.dispatchEvent(
      touchEvent('touchstart', [touch(1, 300, 200)], [touch(1, 300, 200)], 0)
    );
    viewer.imgEl.dispatchEvent(
      new MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        clientX: 200,
        clientY: 200,
      })
    );

    expect(controls.getCloseState().zoom).toBe(1);
  });
});

describe('zoomByStep', () => {
  it('steps the zoom by the key factor', () => {
    const viewer = buildViewer();
    const controls = setupGestures(viewer);

    controls.zoomByStep(1);
    expect(controls.getCloseState().zoom).toBe(1.2);

    controls.zoomByStep(1);
    expect(controls.getCloseState().zoom).toBe(1.5);

    controls.zoomByStep(-1);
    expect(controls.getCloseState().zoom).toBeLessThan(1.5);
  });
});

describe('ensureGestures', () => {
  // The image viewer never shows a partial picture, so a picture still downloading has nothing on screen to pan or zoom, whatever rows it has decoded
  it('refuses to attach while the picture is still downloading, even with pixels', () => {
    const viewer = buildViewer();
    Object.defineProperty(viewer.imgEl, 'complete', {
      value: false,
      configurable: true,
    });
    const controls = setupImageViewerGestures(
      viewer.imgEl,
      viewer.container,
      viewer.mediaEl
    );

    controls.ensureGestures();
    viewer.mediaEl.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -150,
        ctrlKey: true,
        clientX: 200,
        clientY: 200,
        bubbles: true,
        cancelable: true,
      })
    );

    expect(controls.getCloseState().zoom).toBe(1);
  });

  it('attaches on the first call after the picture completes', () => {
    const viewer = buildViewer();
    let complete = false;
    Object.defineProperty(viewer.imgEl, 'complete', {
      get: () => complete,
      configurable: true,
    });
    const controls = setupImageViewerGestures(
      viewer.imgEl,
      viewer.container,
      viewer.mediaEl
    );
    controls.ensureGestures();

    complete = true;
    controls.ensureGestures();
    viewer.mediaEl.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -150,
        ctrlKey: true,
        clientX: 200,
        clientY: 200,
        bubbles: true,
        cancelable: true,
      })
    );

    expect(controls.getCloseState().zoom).toBe(2);
  });

  it('still refuses to attach when the image has no pixels', () => {
    const viewer = buildViewer();
    Object.defineProperty(viewer.imgEl, 'naturalWidth', {
      value: 0,
      configurable: true,
    });
    const controls = setupImageViewerGestures(
      viewer.imgEl,
      viewer.container,
      viewer.mediaEl
    );

    controls.ensureGestures();
    viewer.mediaEl.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -150,
        ctrlKey: true,
        clientX: 200,
        clientY: 200,
        bubbles: true,
        cancelable: true,
      })
    );

    expect(controls.getCloseState().zoom).toBe(1);
  });
});

describe('getCloseState', () => {
  it('reports 1x and not exiting before any gesture', () => {
    const viewer = buildViewer();
    const controls = setupGestures(viewer);

    expect(controls.getCloseState()).toEqual({ zoom: 1, exiting: false });
  });

  it('reports the current scale after a zoom', () => {
    const viewer = buildViewer();
    const controls = setupGestures(viewer);

    viewer.mediaEl.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -150,
        ctrlKey: true,
        clientX: 200,
        clientY: 200,
        bubbles: true,
        cancelable: true,
      })
    );

    expect(controls.getCloseState().zoom).toBe(2);
  });

  it('reports exiting once a drag-down dismiss commits', () => {
    const viewer = buildViewer();
    const controls = setupGestures(viewer);

    viewer.mediaEl.dispatchEvent(
      touchEvent('touchstart', [touch(1, 200, 50)], [touch(1, 200, 50)], 0)
    );
    viewer.mediaEl.dispatchEvent(
      touchEvent('touchmove', [touch(1, 200, 250)], [touch(1, 200, 250)], 100)
    );
    viewer.mediaEl.dispatchEvent(
      touchEvent('touchend', [], [touch(1, 200, 250)], 110)
    );

    expect(controls.getCloseState().exiting).toBe(true);
  });
});
