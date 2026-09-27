/**
 * Tests for the merged gesture backend against jsdom's three gaps: no Web Animations API at all, no `Touch`/`TouchEvent` constructor, and a `PointerEvent` polyfill (tests/setup.ts) that never sets `isPrimary` — the WebIDL default is `false`, and the local class simply never reads it. The shared helpers stand in for the first, since every swipe commit runs its exit animation through `Element.animate`, and for the frames the backend's own tween schedules; every helper below papers over one of the other two.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import {
  setupImageViewerGestures,
  type ViewerGestureControls,
} from '../../src/core/image-viewer-gestures';
import { installFakeRaf, type FakeRaf } from '../helpers/frame-queue';
import {
  installAnimateRecorder,
  type AnimateCall,
} from '../helpers/viewer-fixtures';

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
  backdropEl: HTMLElement;
  closeEl: HTMLElement;
}

/** The clone's own box, its inset media box, and the live image — the three elements the gesture backend attaches to and measures — plus the backdrop and close button its dismiss gestures fade. */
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

  return { container, mediaEl, imgEl, backdropEl, closeEl };
}

/** Sets gestures up on an image viewer from `buildViewer`, without attaching them. */
function createGestures(
  viewer: Viewer,
  onDismiss?: () => void,
  onSwipeNavigate?: (direction: 1 | -1) => boolean
): ViewerGestureControls {
  return setupImageViewerGestures(
    viewer.imgEl,
    viewer.container,
    viewer.mediaEl,
    { backdropEl: viewer.backdropEl, closeButtonEl: viewer.closeEl },
    onDismiss,
    onSwipeNavigate
  );
}

/** Builds and attaches gestures in one step — `ensureGestures()` is the only attachment path, so nothing runs without it. */
function setupGestures(
  viewer: Viewer,
  onDismiss?: () => void,
  onSwipeNavigate?: (direction: 1 | -1) => boolean
): ViewerGestureControls {
  const controls = createGestures(viewer, onDismiss, onSwipeNavigate);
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

/** Dispatches one touch event on the image viewer's media box, where the touch listeners sit. */
function sendTouch(
  viewer: Viewer,
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  touches: FakeTouch[],
  changedTouches: FakeTouch[],
  timeStamp: number
): void {
  viewer.mediaEl.dispatchEvent(
    touchEvent(type, touches, changedTouches, timeStamp)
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
let animateCalls: AnimateCall[];
let restoreAnimate: () => void;

beforeEach(() => {
  raf = installFakeRaf();
  ({ animateCalls, restore: restoreAnimate } = installAnimateRecorder());
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  restoreAnimate();
  raf.restore();
});

/** Runs frames until nothing is left queued, each one `stepMs` after the last — enough to finish any tween or exit the backend runs. */
function runFramesToEnd(stepMs = 100): void {
  for (let now = 0; raf.pending() > 0 && now <= 5000; now += stepMs) {
    raf.flush(now);
  }
}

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
    const controls = createGestures(viewer);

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
    const controls = createGestures(viewer);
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
    const controls = createGestures(viewer);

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

describe('drag-down dismiss', () => {
  it('springs back from a short, slow drag, and the chrome and titlebar return with it', () => {
    const viewer = buildViewer();
    const onDismiss = vi.fn();
    const controls = setupGestures(viewer, onDismiss);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 50)],
      [touch(1, 200, 50)],
      0
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 200, 100)],
      [touch(1, 200, 100)],
      500
    );
    expect(viewer.container.classList.contains('is-dismissing')).toBe(true);
    expect(viewer.backdropEl.style.opacity).not.toBe('');

    sendTouch(viewer, 'touchend', [], [touch(1, 200, 100)], 510);
    expect(viewer.container.classList.contains('is-dismissing')).toBe(false);
    runFramesToEnd();

    expect(viewer.imgEl.style.transform).toBe('translate(0px, 0px) scale(1)');
    expect(viewer.backdropEl.style.opacity).toBe('');
    expect(controls.getCloseState()).toEqual({ zoom: 1, exiting: false });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  // Either release test carries it: past a third of the media box's height, or a fling past 0.4px/ms
  it.each([
    ['a drag past a third of the height', 250, 5000],
    ['a fling', 100, 10],
  ])(
    'commits on %s, and closes once the exit lands',
    (_label, releaseY, moveAt) => {
      const viewer = buildViewer();
      const onDismiss = vi.fn();
      const controls = setupGestures(viewer, onDismiss);

      sendTouch(
        viewer,
        'touchstart',
        [touch(1, 200, 50)],
        [touch(1, 200, 50)],
        0
      );
      sendTouch(
        viewer,
        'touchmove',
        [touch(1, 200, releaseY)],
        [touch(1, 200, releaseY)],
        moveAt
      );
      sendTouch(viewer, 'touchend', [], [touch(1, 200, releaseY)], moveAt + 10);

      expect(controls.getCloseState().exiting).toBe(true);
      expect(onDismiss).not.toHaveBeenCalled();
      runFramesToEnd();

      expect(onDismiss).toHaveBeenCalledTimes(1);
    }
  );

  it('a touchcancel mid-dismiss springs the image home and drops the dismissing state', () => {
    const viewer = buildViewer();
    const onDismiss = vi.fn();
    const controls = setupGestures(viewer, onDismiss);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 50)],
      [touch(1, 200, 50)],
      0
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 200, 250)],
      [touch(1, 200, 250)],
      50
    );
    sendTouch(viewer, 'touchcancel', [], [touch(1, 200, 250)], 60);
    runFramesToEnd();

    expect(viewer.imgEl.style.transform).toBe('translate(0px, 0px) scale(1)');
    expect(viewer.container.classList.contains('is-dismissing')).toBe(false);
    expect(viewer.backdropEl.style.opacity).toBe('');
    expect(controls.getCloseState()).toEqual({ zoom: 1, exiting: false });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  // A navigated image must not inherit a dismiss offset any more than a pan
  it('a zoom reset mid-drag drops the dismiss offset and the dismissing state', () => {
    const viewer = buildViewer();
    const controls = setupGestures(viewer);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 50)],
      [touch(1, 200, 50)],
      0
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 200, 250)],
      [touch(1, 200, 250)],
      50
    );
    expect(viewer.imgEl.style.transform).toBe('translate(0px, 200px) scale(1)');

    controls.resetZoom();

    expect(viewer.imgEl.style.transform).toBe('translate(0px, 0px) scale(1)');
    expect(viewer.container.classList.contains('is-dismissing')).toBe(false);
  });
});

describe('pinch-to-close', () => {
  /** Two fingers 100px apart at the media box's center, then pinched in to `ratio` of that and both lifted. */
  function pinchInAndRelease(viewer: Viewer, ratio: number): void {
    const half = 50 * ratio;
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 150, 200)],
      [touch(1, 150, 200)],
      0
    );
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 150, 200), touch(2, 250, 200)],
      [touch(2, 250, 200)],
      10
    );
    const pinched = [touch(1, 200 - half, 200), touch(2, 200 + half, 200)];
    sendTouch(viewer, 'touchmove', pinched, pinched, 20);
    sendTouch(viewer, 'touchend', [], pinched, 30);
  }

  it('commits below 0.75x, and closes once the exit lands', () => {
    const viewer = buildViewer();
    const onDismiss = vi.fn();
    const controls = setupGestures(viewer, onDismiss);

    pinchInAndRelease(viewer, 0.2);

    expect(controls.getCloseState().exiting).toBe(true);
    runFramesToEnd();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('springs back to 1x and full chrome above 0.75x', () => {
    const viewer = buildViewer();
    const onDismiss = vi.fn();
    const controls = setupGestures(viewer, onDismiss);

    pinchInAndRelease(viewer, 0.9);
    expect(viewer.container.classList.contains('is-dismissing')).toBe(false);
    runFramesToEnd();

    expect(viewer.imgEl.style.transform).toBe('translate(0px, 0px) scale(1)');
    expect(viewer.backdropEl.style.opacity).toBe('');
    expect(controls.getCloseState()).toEqual({ zoom: 1, exiting: false });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  // The regression: the pinch spring-back replaced the dismiss spring-back mid-flight, which froze the dismiss offset and left the image resting low at 1x for good
  it('a pinch spring-back landing on a running dismiss spring-back still brings the image home', () => {
    const viewer = buildViewer();
    const controls = setupGestures(viewer);

    // A drag-down arms a dismiss
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 50)],
      [touch(1, 200, 50)],
      0
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 200, 250)],
      [touch(1, 200, 250)],
      50
    );
    expect(viewer.imgEl.style.transform).toBe('translate(0px, 200px) scale(1)');

    // A second finger lands, springing the dismiss back over 200ms, and the frames run halfway
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 250), touch(2, 300, 250)],
      [touch(2, 300, 250)],
      60
    );
    raf.flush(0);
    raf.flush(100);

    // Pinched in to 0.9x and both fingers lifted, all inside the spring-back
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 200, 250), touch(2, 290, 250)],
      [touch(2, 290, 250)],
      120
    );
    sendTouch(
      viewer,
      'touchend',
      [],
      [touch(1, 200, 250), touch(2, 290, 250)],
      130
    );
    for (const now of [200, 300, 400, 600, 900]) raf.flush(now);

    expect(raf.pending()).toBe(0);
    expect(viewer.imgEl.style.transform).toBe('translate(0px, 0px) scale(1)');
    expect(viewer.backdropEl.style.opacity).toBe('');
    expect(controls.getCloseState()).toEqual({ zoom: 1, exiting: false });
  });
});

describe('pinch anchoring', () => {
  it('anchors where the second finger lands, not on the first two-finger move', () => {
    const viewer = buildViewer();
    const controls = setupGestures(viewer);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 150, 200)],
      [touch(1, 150, 200)],
      0
    );
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 150, 200), touch(2, 250, 200)],
      [touch(2, 250, 200)],
      10
    );
    const spread = [touch(1, 100, 200), touch(2, 300, 200)];
    sendTouch(viewer, 'touchmove', spread, spread, 20);

    // 200px apart against the 100px they landed at; an anchor taken at this move would read 1x
    expect(controls.getCloseState().zoom).toBe(2);
  });

  it('a third finger freezes the pinch, and dropping it resumes against the original anchor', () => {
    const viewer = buildViewer();
    const controls = setupGestures(viewer);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 150, 200)],
      [touch(1, 150, 200)],
      0
    );
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 150, 200), touch(2, 250, 200)],
      [touch(2, 250, 200)],
      10
    );
    const spread = [touch(1, 100, 200), touch(2, 300, 200)];
    sendTouch(viewer, 'touchmove', spread, spread, 20);
    expect(controls.getCloseState().zoom).toBe(2);

    const third = touch(3, 200, 300);
    sendTouch(viewer, 'touchstart', [...spread, third], [third], 30);
    const wider = [touch(1, 75, 200), touch(2, 325, 200)];
    sendTouch(viewer, 'touchmove', [...wider, third], wider, 40);
    expect(controls.getCloseState().zoom).toBe(2);

    // 250px apart against the original 100px: 2.5x, where an anchor re-taken at the drop would hold 2x
    sendTouch(viewer, 'touchend', wider, [third], 50);
    expect(controls.getCloseState().zoom).toBe(2.5);
  });

  it('re-anchors on the finger a pinch leaves behind, so its next move does not jump', () => {
    const viewer = buildViewer();
    setupGestures(viewer);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 50)],
      [touch(1, 200, 50)],
      0
    );
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 50), touch(2, 200, 300)],
      [touch(2, 200, 300)],
      10
    );
    sendTouch(
      viewer,
      'touchend',
      [touch(2, 200, 300)],
      [touch(1, 200, 50)],
      20
    );
    // 15px from where the survivor rests, but 265px below where the first finger landed — far enough to arm a dismiss against the stale anchor
    sendTouch(
      viewer,
      'touchmove',
      [touch(2, 200, 315)],
      [touch(2, 200, 315)],
      30
    );

    expect(viewer.container.classList.contains('is-dismissing')).toBe(false);
  });
});

describe('momentum', () => {
  it('a flick on a zoomed image coasts on after the release, and the next touch stops it', () => {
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

    // Arms the pan past its 5px threshold, then moves 20px in 10ms: 1px/ms
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 200)],
      [touch(1, 200, 200)],
      0
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 210, 200)],
      [touch(1, 210, 200)],
      10
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 230, 200)],
      [touch(1, 230, 200)],
      20
    );
    sendTouch(viewer, 'touchend', [], [touch(1, 230, 200)], 25);

    // The finger left the pan at 30px; the first coast frame adds 16ms at 1px/ms
    raf.flush(100);
    expect(viewer.imgEl.style.transform).toBe('translate(46px, 0px) scale(2)');
    expect(raf.pending()).toBe(1);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 200)],
      [touch(1, 200, 200)],
      200
    );

    expect(raf.pending()).toBe(0);
    raf.flush(300);
    expect(viewer.imgEl.style.transform).toBe('translate(46px, 0px) scale(2)');
  });
});
