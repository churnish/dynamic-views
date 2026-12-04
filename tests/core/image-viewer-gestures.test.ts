/**
 * Tests for the image viewer's gestures through their public API, in jsdom, which has three gaps the fixtures fill: no Web Animations API, stood in for by the shared animate recorder since every swipe commit runs its exit through `Element.animate`; no `Touch`/`TouchEvent` constructor, so `touchEvent` builds plain events carrying `touches`; and a `PointerEvent` polyfill (tests/setup.ts) that never sets `isPrimary` — the WebIDL default is `false` — so `pointerEvent` forces it. The frames the gestures schedule run on the shared fake rAF queue; the other helpers below build the viewer and drive its input.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Platform } from 'obsidian';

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
  return setupImageViewerGestures({
    imgEl: viewer.imgEl,
    container: viewer.container,
    mediaEl: viewer.mediaEl,
    chrome: { backdropEl: viewer.backdropEl, closeEl: viewer.closeEl },
    onDismiss,
    onSwipeNavigate,
  });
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

/** A 1000×800 image in a 1000×800 media box: at 2x and 2.5x the pan has 500×400 and 750×600 of room, so no clamp bends a pinned value. */
function buildRoomyViewer(): Viewer {
  return buildViewer(
    { width: 1000, height: 800 },
    { width: 1000, height: 800 }
  );
}

/** A 2000×1600 image in a 1000×800 media box, past the 100% cap the CSS sets, so its pan has room even at 1x should anything measure it there. */
function buildOversizedViewer(): Viewer {
  return buildViewer(
    { width: 2000, height: 1600 },
    { width: 1000, height: 800 }
  );
}

/** Sets gestures up with the wall clock pinned at 0, then moves it to 1000 — past the double-click's 300ms open guard, which a real clock would still sit inside when the test double-clicks. */
function setupPastOpenGuard(
  viewer: Viewer,
  onDismiss?: () => void
): ViewerGestureControls {
  const now = vi.spyOn(Date, 'now').mockReturnValue(0);
  const controls = setupGestures(viewer, onDismiss);
  now.mockReturnValue(1000);
  return controls;
}

// ── Transform reader ─────────────────────────────────────────────────────

/** `transform` as jsdom serializes an inline transform, so an expectation matches the value the source wrote in whatever form the serializer gives it back (jsdom drops a translate's zero y). */
function serializedTransform(transform: string): string {
  const probe = document.createElement('div');
  probe.style.transform = transform;
  return probe.style.transform;
}

/** The live image's inline transform as numbers, for values float math leaves too long to match as a string. No inline transform reads as the untouched 1x pose, and a translate serialized without its y has a zero one. */
function readPose(viewer: Viewer): { x: number; y: number; scale: number } {
  const transform = viewer.imgEl.style.transform;
  if (transform === '') return { x: 0, y: 0, scale: 1 };
  const match = /^translate\((\S+?)px(?:, (\S+)px)?\) scale\((\S+)\)$/.exec(
    transform
  );
  if (!match) throw new Error(`Unexpected transform: ${transform}`);
  return {
    x: Number(match[1]),
    y: Number(match[2] ?? 0),
    scale: Number(match[3]),
  };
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

/** One finger pressed 10ms before `releaseAt` and lifted at `releaseAt`, `wobble` px right of where it landed — reported by a move first, as a real finger's travel is. */
function sendTap(
  viewer: Viewer,
  clientX: number,
  clientY: number,
  releaseAt: number,
  wobble = 0
): void {
  sendTouch(
    viewer,
    'touchstart',
    [touch(1, clientX, clientY)],
    [touch(1, clientX, clientY)],
    releaseAt - 10
  );
  const releaseX = clientX + wobble;
  if (wobble !== 0) {
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, releaseX, clientY)],
      [touch(1, releaseX, clientY)],
      releaseAt - 5
    );
  }
  sendTouch(viewer, 'touchend', [], [touch(1, releaseX, clientY)], releaseAt);
}

/** One finger pressed at (200, 200) at 1000 and moved by (`dx`, `dy`) 50ms later, left down. */
function dragFingerBy(viewer: Viewer, dx: number, dy: number): void {
  sendTouch(
    viewer,
    'touchstart',
    [touch(1, 200, 200)],
    [touch(1, 200, 200)],
    1000
  );
  sendTouch(
    viewer,
    'touchmove',
    [touch(1, 200 + dx, 200 + dy)],
    [touch(1, 200 + dx, 200 + dy)],
    1050
  );
}

/** A 200px drag-down in 100ms, released: past both of a dismiss's commit tests, so its exit starts. */
function commitDismissDrag(viewer: Viewer): void {
  sendTouch(
    viewer,
    'touchstart',
    [touch(1, 200, 50)],
    [touch(1, 200, 50)],
    1000
  );
  sendTouch(
    viewer,
    'touchmove',
    [touch(1, 200, 250)],
    [touch(1, 200, 250)],
    1100
  );
  sendTouch(viewer, 'touchend', [], [touch(1, 200, 250)], 1110);
}

/** Two fingers 100px apart pinched in to 50px and lifted: a pinch begun at 1x, released at 0.5x, so its close exit starts. */
function commitPinchClose(viewer: Viewer): void {
  sendTouch(
    viewer,
    'touchstart',
    [touch(1, 150, 200)],
    [touch(1, 150, 200)],
    1000
  );
  sendTouch(
    viewer,
    'touchstart',
    [touch(1, 150, 200), touch(2, 250, 200)],
    [touch(2, 250, 200)],
    1010
  );
  const pinched = [touch(1, 175, 200), touch(2, 225, 200)];
  sendTouch(viewer, 'touchmove', pinched, pinched, 1020);
  sendTouch(viewer, 'touchend', [], pinched, 1030);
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

// ── Pointer, wheel and click helpers ────────────────────────────────────

/** A primary-button mouse pointer event on the image, where the pointer route listens. `overrides` swaps in another pointer type, button, id or primacy. */
function sendMouse(
  viewer: Viewer,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  clientX: number,
  clientY: number,
  timeStamp: number,
  overrides: PointerEventInit & { isPrimary?: boolean } = {}
): void {
  viewer.imgEl.dispatchEvent(
    pointerEvent(type, {
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      pointerId: 1,
      clientX,
      clientY,
      timeStamp,
      ...overrides,
    })
  );
}

/** A cancelable wheel on the media box, where the wheel listener sits, handed back so a test can read `defaultPrevented`. */
function sendWheel(viewer: Viewer, init: WheelEventInit): WheelEvent {
  const e = new WheelEvent('wheel', {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  viewer.mediaEl.dispatchEvent(e);
  return e;
}

function sendDoubleClick(
  target: HTMLElement,
  clientX: number,
  clientY: number
): void {
  target.dispatchEvent(
    new MouseEvent('dblclick', {
      bubbles: true,
      cancelable: true,
      clientX,
      clientY,
    })
  );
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

/** Ctrl-wheels to 2x about the media box's center, which leaves the pan at 0, and lets the write land. */
function zoomTo2x(viewer: Viewer): void {
  sendWheel(viewer, {
    ctrlKey: true,
    deltaY: -150,
    clientX: viewer.mediaEl.offsetWidth / 2,
    clientY: viewer.mediaEl.offsetHeight / 2,
  });
  raf.flush(0);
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
    expect(snapshot!.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(1)')
    );
  });

  it('a zoom reset mid-slide removes the outgoing image and cancels its animation', () => {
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

  it('cleanup mid-slide-in centers the incoming image and removes its inline opacity', () => {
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
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(1)')
    );
  });

  it('a committed swipe with no image to move to springs back and leaves is-pannable following the zoom again', () => {
    // A 200x200 image in a 400x400 box has no pan room at 2x, so it rests at both horizontal edges and the swipe below arms with no drag to an edge first.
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

    // A slide's hold on is-pannable, left in place by the spring-back, would swallow this update and leave the class wrongly set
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

    // A stale finish from the first slide, already canceled by the second commit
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

  it.each([
    ['left, to the next image', -150, 1, -450, 80],
    ['right, to the previous image', 150, -1, 450, -80],
  ] as const)(
    'a swipe %s slides the outgoing image off and the incoming one in from the other side',
    (_label, deltaX, direction, exitX, enterFromX) => {
      const viewer = buildViewer();
      const onSwipeNavigate = vi.fn(() => true);
      setupGestures(viewer, undefined, onSwipeNavigate);

      commitSwipe(viewer, deltaX);

      expect(onSwipeNavigate).toHaveBeenCalledWith(direction);
      // From the release offset to the 400px box's width plus 50, over max(80, round(300 × (1 − 150 / 450)))
      const call = animateCalls.at(-1)!;
      expect(call.keyframes).toEqual([
        { transform: `translateX(${deltaX}px)` },
        { transform: `translateX(${exitX}px)` },
      ]);
      expect(call.options).toEqual({
        duration: 200,
        easing: 'cubic-bezier(0.4, 0, 0.22, 1)',
      });

      // A fifth of the box's width out, fully transparent, landing centered and opaque 250ms later
      raf.flush(0);
      expect(viewer.imgEl.style.transform).toBe(
        serializedTransform(`translate(${enterFromX}px, 0px) scale(1)`)
      );
      expect(viewer.imgEl.style.opacity).toBe('0');
      raf.flush(249);
      expect(raf.pending()).toBe(1);
      raf.flush(250);
      expect(raf.pending()).toBe(0);
      expect(viewer.imgEl.style.transform).toBe(
        serializedTransform('translate(0px, 0px) scale(1)')
      );
      expect(viewer.imgEl.style.opacity).toBe('');
    }
  );

  it('springs a swipe that does not commit back over 200ms', () => {
    const viewer = buildViewer();
    const onSwipeNavigate = vi.fn(() => true);
    setupGestures(viewer, undefined, onSwipeNavigate);

    // 60px of the 400px box, released 4s after the press: short and slow
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 200)],
      [touch(1, 200, 200)],
      1000
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 260, 200)],
      [touch(1, 260, 200)],
      5000
    );
    sendTouch(viewer, 'touchend', [], [touch(1, 260, 200)], 5001);
    expect(onSwipeNavigate).not.toHaveBeenCalled();

    raf.flush(0);
    raf.flush(199);
    expect(raf.pending()).toBe(1);
    raf.flush(200);

    expect(raf.pending()).toBe(0);
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(1)')
    );
  });

  it('springs a swipe back on touchcancel and never navigates, however far it went', () => {
    const viewer = buildViewer();
    const onSwipeNavigate = vi.fn(() => true);
    setupGestures(viewer, undefined, onSwipeNavigate);

    // 200px of the 400px box: a release here would commit
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 100, 200)],
      [touch(1, 100, 200)],
      1000
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 300, 200)],
      [touch(1, 300, 200)],
      1010
    );
    sendTouch(viewer, 'touchcancel', [], [touch(1, 300, 200)], 1020);
    runFramesToEnd();

    expect(onSwipeNavigate).not.toHaveBeenCalled();
    expect(animateCalls).toHaveLength(0);
    expect(
      viewer.mediaEl.querySelector('.dynamic-views-viewer-slide')
    ).toBeNull();
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(1)')
    );
  });

  it('keeps the swipe offset when a second finger lands and after every finger lifts, until a later drag arms a dismiss', () => {
    const viewer = buildViewer();
    setupGestures(viewer);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 100, 200)],
      [touch(1, 100, 200)],
      1000
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 160, 200)],
      [touch(1, 160, 200)],
      1050
    );
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(60px, 0px) scale(1)')
    );

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 160, 200), touch(2, 300, 200)],
      [touch(2, 300, 200)],
      1060
    );
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(60px, 0px) scale(1)')
    );

    sendTouch(
      viewer,
      'touchend',
      [touch(1, 160, 200)],
      [touch(2, 300, 200)],
      1070
    );
    sendTouch(viewer, 'touchend', [], [touch(1, 160, 200)], 1080);
    runFramesToEnd();
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(60px, 0px) scale(1)')
    );

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 100)],
      [touch(1, 200, 100)],
      9000
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 200, 150)],
      [touch(1, 200, 150)],
      9050
    );
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 50px) scale(1)')
    );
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

  // At (150, 500) a press left at the window's corner reads as a drag down, at (300, 60) as a swipe
  it.each([
    ['drag-down', 150, 500],
    ['swipe', 300, 60],
  ])(
    'follows no finger already down when the gestures attach, which would %s from the corner',
    (_label, x, y) => {
      const viewer = buildViewer();
      const onDismiss = vi.fn();
      const onSwipeNavigate = vi.fn(() => true);
      const controls = createGestures(viewer, onDismiss, onSwipeNavigate);
      sendTouch(viewer, 'touchstart', [touch(1, x, y)], [touch(1, x, y)], 0);
      controls.ensureGestures();

      sendTouch(
        viewer,
        'touchmove',
        [touch(1, x + 2, y + 3)],
        [touch(1, x + 2, y + 3)],
        100
      );
      sendTouch(
        viewer,
        'touchmove',
        [touch(1, x + 3, y + 5)],
        [touch(1, x + 3, y + 5)],
        116
      );
      sendTouch(viewer, 'touchend', [], [touch(1, x + 3, y + 5)], 130);
      runFramesToEnd();

      expect(viewer.imgEl.style.transform).toBe('');
      expect(controls.getCloseState()).toEqual({ zoom: 1, exiting: false });
      expect(onDismiss).not.toHaveBeenCalled();
      expect(onSwipeNavigate).not.toHaveBeenCalled();
    }
  );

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

  // A drag let through would show as `is-grabbing`, and zoomed in as a pan too
  it.each([
    ['a touch pointer', { pointerType: 'touch' }, true],
    ['a non-primary pointer', { isPrimary: false }, true],
    ['the secondary button', { button: 2 }, true],
    ['an image at 1x', {}, false],
  ] as const)('starts no drag for %s', (_label, overrides, zoomed) => {
    const viewer = buildOversizedViewer();
    setupGestures(viewer);
    if (zoomed) zoomTo2x(viewer);
    const before = viewer.imgEl.style.transform;

    sendMouse(viewer, 'pointerdown', 100, 100, 1000, overrides);
    sendMouse(viewer, 'pointermove', 130, 100, 1010, overrides);
    raf.flush(0);

    expect(viewer.imgEl.style.transform).toBe(before);
    expect(viewer.container.classList.contains('is-grabbing')).toBe(false);
  });

  it('pans nothing for a move with no press before it', () => {
    const viewer = buildRoomyViewer();
    setupGestures(viewer);
    zoomTo2x(viewer);

    sendMouse(viewer, 'pointermove', 300, 300, 1000);
    raf.flush(0);

    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(2)')
    );
  });

  it('arms a mouse drag at 5px, applying all 5px, with is-grabbing from the arming move to the release', () => {
    const viewer = buildRoomyViewer();
    setupGestures(viewer);
    zoomTo2x(viewer);

    sendMouse(viewer, 'pointerdown', 100, 100, 1000);
    sendMouse(viewer, 'pointermove', 104.9, 100, 1010);
    raf.flush(0);
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(2)')
    );
    expect(viewer.container.classList.contains('is-grabbing')).toBe(false);

    sendMouse(viewer, 'pointermove', 105, 100, 1020);
    expect(viewer.container.classList.contains('is-grabbing')).toBe(true);
    raf.flush(0);
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(5px, 0px) scale(2)')
    );

    sendMouse(viewer, 'pointerup', 105, 100, 1030);
    expect(viewer.container.classList.contains('is-grabbing')).toBe(false);
  });

  it('coasts on release: the speed times 16ms on the first frame, however late it lands, then halving every 200ms', () => {
    const viewer = buildRoomyViewer();
    setupGestures(viewer);
    zoomTo2x(viewer);

    // 20px in 20ms twice, the first timed from the press: the moving average reads 0.5 px/ms, then 0.75
    sendMouse(viewer, 'pointerdown', 100, 100, 1000);
    sendMouse(viewer, 'pointermove', 120, 100, 1020);
    sendMouse(viewer, 'pointermove', 140, 100, 1040);
    sendMouse(viewer, 'pointerup', 140, 100, 1045);

    // The pending 40px pan write and the first coast frame land together. Precision 3: the pose is read back from the serialized transform, which keeps 6 significant digits.
    raf.flush(2000);
    expect(readPose(viewer).x).toBeCloseTo(40 + 0.75 * 16, 3);
    // Moved at the speed the first frame left, before this frame's own decay
    raf.flush(2010);
    expect(readPose(viewer).x).toBeCloseTo(
      52 + 0.75 * Math.pow(0.5, 16 / 200) * 10,
      3
    );
  });

  it('stops the coast once the speed falls below 0.1/16 px/ms', () => {
    const viewer = buildRoomyViewer();
    setupGestures(viewer);
    zoomTo2x(viewer);
    sendMouse(viewer, 'pointerdown', 100, 100, 1000);
    sendMouse(viewer, 'pointermove', 120, 100, 1020);
    sendMouse(viewer, 'pointermove', 140, 100, 1040);
    sendMouse(viewer, 'pointerup', 140, 100, 1045);

    let frames = 0;
    for (let now = 2000; raf.pending() > 0 && frames < 1000; now += 16) {
      raf.flush(now);
      frames++;
    }

    // 0.75 × 0.5^(16n / 200) first drops below 0.1/16 at n = 87: 0.00637 after 86 frames, 0.00603 after 87
    expect(frames).toBe(87);
  });

  // One move 100ms after the press: the moving average reads half its speed, dragPx / 200 px/ms
  it.each([
    ['a release at 0.0301 px/ms coasts', 6.02, 6.02 + 0.0301 * 16],
    ['a release at 0.0299 px/ms does not', 5.98, 5.98],
  ])('%s', (_label, dragPx, restingX) => {
    const viewer = buildRoomyViewer();
    setupGestures(viewer);
    zoomTo2x(viewer);

    sendMouse(viewer, 'pointerdown', 100, 100, 1000);
    sendMouse(viewer, 'pointermove', 100 + dragPx, 100, 1100);
    sendMouse(viewer, 'pointerup', 100 + dragPx, 100, 1100);
    raf.flush(2000);

    expect(readPose(viewer).x).toBeCloseTo(restingX, 10);
  });

  it('never coasts after a pointercancel, and drops is-grabbing', () => {
    const viewer = buildRoomyViewer();
    setupGestures(viewer);
    zoomTo2x(viewer);

    sendMouse(viewer, 'pointerdown', 100, 100, 1000);
    sendMouse(viewer, 'pointermove', 130, 100, 1010);
    sendMouse(viewer, 'pointermove', 160, 100, 1020);
    raf.flush(0);
    sendMouse(viewer, 'pointercancel', 160, 100, 1025);

    expect(raf.pending()).toBe(0);
    expect(viewer.container.classList.contains('is-grabbing')).toBe(false);
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(60px, 0px) scale(2)')
    );
  });
});

describe('double-click zoom', () => {
  it('a dblclick while a touch is still down does not zoom', () => {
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

  it('zooms a 1x image to 2.5x over 250ms, bringing the image point under the cursor to the center', () => {
    const viewer = buildRoomyViewer();
    const controls = setupPastOpenGuard(viewer);

    // 200px right of and 100px below the media box center
    sendDoubleClick(viewer.imgEl, 700, 500);
    raf.flush(0);
    raf.flush(249);
    expect(raf.pending()).toBe(1);
    raf.flush(250);

    expect(raf.pending()).toBe(0);
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(-500px, -250px) scale(2.5)')
    );
    expect(controls.getCloseState().zoom).toBe(2.5);
  });

  it('clamps the target pan once, against the 2.5x bounds, and runs straight to it', () => {
    // A 200px image in a 400px box has no pan room below 2x, so a pan clamped frame by frame would hold at 0 until then
    const viewer = buildViewer(
      { width: 200, height: 200 },
      { width: 400, height: 400 }
    );
    setupPastOpenGuard(viewer);

    // 100px right of and 50px below the center: an unclamped target of (-250, -125), against 50px of room each way at 2.5x
    sendDoubleClick(viewer.imgEl, 300, 250);
    raf.flush(0);
    raf.flush(10);
    const early = readPose(viewer);
    expect(early.scale).toBeGreaterThan(1);
    expect(early.scale).toBeLessThan(2);
    // Precision 1: the serialized transform keeps 6 significant digits, and the small scale - 1 magnifies that rounding; a pan clamped frame by frame would read 0, an unclamped one -250 / 1.5
    expect(early.x / (early.scale - 1)).toBeCloseTo(-50 / 1.5, 1);
    expect(early.y / (early.scale - 1)).toBeCloseTo(-50 / 1.5, 1);

    raf.flush(250);
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(-50px, -50px) scale(2.5)')
    );
  });

  it('returns a zoomed image to 1x with the pan dropped', () => {
    const viewer = buildOversizedViewer();
    const controls = setupPastOpenGuard(viewer);
    sendDoubleClick(viewer.imgEl, 700, 500);
    raf.flush(0);
    raf.flush(250);
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(-500px, -250px) scale(2.5)')
    );

    sendDoubleClick(viewer.imgEl, 700, 500);
    raf.flush(1000);
    raf.flush(1250);

    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(1)')
    );
    expect(controls.getCloseState().zoom).toBe(1);
  });

  it('ignores a double-click on the media box outside the image', () => {
    const viewer = buildRoomyViewer();
    const controls = setupPastOpenGuard(viewer);

    sendDoubleClick(viewer.mediaEl, 500, 400);

    expect(raf.pending()).toBe(0);
    expect(controls.getCloseState().zoom).toBe(1);
  });

  // The click that opened the image viewer must not pair with the next one into a zoom
  it('ignores a double-click under 300ms after setup, timed from setup rather than attach', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(5000);
    const viewer = buildRoomyViewer();
    const controls = createGestures(viewer);
    now.mockReturnValue(5200);
    controls.ensureGestures();

    now.mockReturnValue(5299);
    sendDoubleClick(viewer.imgEl, 700, 500);
    expect(raf.pending()).toBe(0);

    // Only 100ms after the attach
    now.mockReturnValue(5300);
    sendDoubleClick(viewer.imgEl, 700, 500);
    raf.flush(0);
    raf.flush(250);
    expect(controls.getCloseState().zoom).toBe(2.5);
  });

  // The clone counts contacts of every type wherever they land on it, so a Pencil resting on the close button counts too
  it('ignores a double-click while a stylus touch is down on the close button', () => {
    const viewer = buildRoomyViewer();
    const controls = setupPastOpenGuard(viewer);

    viewer.closeEl.dispatchEvent(
      touchEvent(
        'touchstart',
        [touch(1, 5, 5, 'stylus')],
        [touch(1, 5, 5, 'stylus')],
        1000
      )
    );
    sendDoubleClick(viewer.imgEl, 700, 500);

    expect(raf.pending()).toBe(0);
    expect(controls.getCloseState().zoom).toBe(1);
  });

  it('ignores a double-click under 400ms after the last touch lifts', () => {
    const viewer = buildRoomyViewer();
    const controls = setupPastOpenGuard(viewer);
    const perfNow = vi.spyOn(performance, 'now').mockReturnValue(10000);
    sendTap(viewer, 500, 400, 1010);

    perfNow.mockReturnValue(10399);
    sendDoubleClick(viewer.imgEl, 700, 500);
    expect(raf.pending()).toBe(0);

    perfNow.mockReturnValue(10400);
    sendDoubleClick(viewer.imgEl, 700, 500);
    raf.flush(0);
    raf.flush(250);
    expect(controls.getCloseState().zoom).toBe(2.5);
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

  it('steps in by 1.2x rounded up to a tenth until 10x, and out by 1.2x rounded down until 1x', () => {
    const viewer = buildRoomyViewer();
    const controls = setupGestures(viewer);

    const zoomsIn: number[] = [];
    for (let press = 0; press < 13; press++) {
      controls.zoomByStep(1);
      zoomsIn.push(controls.getCloseState().zoom);
    }
    const zoomsOut: number[] = [];
    for (let press = 0; press < 13; press++) {
      controls.zoomByStep(-1);
      zoomsOut.push(controls.getCloseState().zoom);
    }

    expect(zoomsIn).toEqual([
      1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 4, 4.8, 5.8, 7, 8.4, 10, 10,
    ]);
    expect(zoomsOut).toEqual([
      8.3, 6.9, 5.7, 4.7, 3.9, 3.2, 2.6, 2.1, 1.7, 1.4, 1.1, 1, 1,
    ]);
  });

  it('drops the pan when a step out reaches 1x', () => {
    const viewer = buildOversizedViewer();
    const controls = setupGestures(viewer);
    controls.zoomByStep(1);
    sendWheel(viewer, { deltaX: -20, clientX: 500, clientY: 400 });
    raf.flush(0);
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(30px, 0px) scale(1.2)')
    );

    controls.zoomByStep(-1);
    raf.flush(0);

    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(1)')
    );
  });

  it('does nothing before the gestures attach', () => {
    const viewer = buildRoomyViewer();
    const controls = createGestures(viewer);

    controls.zoomByStep(1);
    raf.flush(0);

    expect(controls.getCloseState().zoom).toBe(1);
    expect(viewer.imgEl.style.transform).toBe('');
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

    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(1)')
    );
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

    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(1)')
    );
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
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 200px) scale(1)')
    );

    controls.resetZoom();

    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(1)')
    );
    expect(viewer.container.classList.contains('is-dismissing')).toBe(false);
  });

  // 60% of the 800px clone is 480px
  it.each([
    [21, 1 - 21 / 480],
    [240, 0.5],
    [600, 0.1],
  ])(
    'fades the chrome on a %ipx drag-down to 1 − offset / 60% of the clone height, floored at 0.1: %f',
    (offset, opacity) => {
      const viewer = buildViewer();
      setupGestures(viewer);

      dragFingerBy(viewer, 0, offset);

      expect(Number(viewer.backdropEl.style.opacity)).toBeCloseTo(opacity, 10);
      expect(Number(viewer.closeEl.style.opacity)).toBeCloseTo(opacity, 10);
    }
  );

  // Released 100s after the press, so the speed test cannot carry either
  it.each([
    ['springs back at 132px, a third of the 400px media box', 132, false],
    ['commits at 133px', 133, true],
  ])('a slow drag-down %s', (_label, distance, commits) => {
    const viewer = buildViewer();
    const controls = setupGestures(viewer);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 10)],
      [touch(1, 200, 10)],
      1000
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 200, 10 + distance)],
      [touch(1, 200, 10 + distance)],
      101000
    );
    sendTouch(viewer, 'touchend', [], [touch(1, 200, 10 + distance)], 101001);

    expect(controls.getCloseState().exiting).toBe(commits);
  });

  // One move 50ms after the press: the moving average reads half its speed, distance / 100 px/ms
  it.each([
    ['springs back at 0.39 px/ms', 39, false],
    ['commits at 0.41 px/ms', 41, true],
  ])('a short drag-down %s', (_label, distance, commits) => {
    const viewer = buildViewer();
    const controls = setupGestures(viewer);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 10)],
      [touch(1, 200, 10)],
      1000
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 200, 10 + distance)],
      [touch(1, 200, 10 + distance)],
      1050
    );
    sendTouch(viewer, 'touchend', [], [touch(1, 200, 10 + distance)], 1051);

    expect(controls.getCloseState().exiting).toBe(commits);
  });

  it('springs back a fast upward flick after a short drag down', () => {
    const viewer = buildViewer();
    const controls = setupGestures(viewer);

    // 120px down over 5s arms the dismiss slowly
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 10)],
      [touch(1, 200, 10)],
      1000
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 200, 130)],
      [touch(1, 200, 130)],
      6000
    );
    // Then 70px back up in 10ms: fast, but upward
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 200, 60)],
      [touch(1, 200, 60)],
      6010
    );
    sendTouch(viewer, 'touchend', [], [touch(1, 200, 60)], 6011);

    expect(controls.getCloseState().exiting).toBe(false);
    runFramesToEnd();
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(1)')
    );
  });

  // The more of the 850px exit the finger already covered, the shorter the rest: max(80, round(300 × (1 − distance / 850)))
  it.each([
    [133, 253],
    [800, 80],
  ])(
    'a committed %ipx drag-down exits to 50px below the clone over %ims',
    (distance, durationMs) => {
      const viewer = buildViewer();
      const onDismiss = vi.fn();
      setupGestures(viewer, onDismiss);

      sendTouch(
        viewer,
        'touchstart',
        [touch(1, 200, 10)],
        [touch(1, 200, 10)],
        1000
      );
      sendTouch(
        viewer,
        'touchmove',
        [touch(1, 200, 10 + distance)],
        [touch(1, 200, 10 + distance)],
        101000
      );
      sendTouch(viewer, 'touchend', [], [touch(1, 200, 10 + distance)], 101001);
      raf.flush(0);
      raf.flush(durationMs - 1);
      expect(onDismiss).not.toHaveBeenCalled();
      raf.flush(durationMs);

      expect(onDismiss).toHaveBeenCalledTimes(1);
      expect(viewer.imgEl.style.transform).toBe(
        serializedTransform('translate(0px, 850px) scale(1)')
      );
      expect(viewer.backdropEl.style.opacity).toBe('0');
      expect(viewer.closeEl.style.opacity).toBe('0');
    }
  );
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

    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(1)')
    );
    expect(viewer.backdropEl.style.opacity).toBe('');
    expect(controls.getCloseState()).toEqual({ zoom: 1, exiting: false });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  // A pinch spring-back that replaced a running dismiss spring-back mid-flight would freeze the dismiss offset and leave the image resting low at 1x for good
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
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 200px) scale(1)')
    );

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
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(1)')
    );
    expect(viewer.backdropEl.style.opacity).toBe('');
    expect(controls.getCloseState()).toEqual({ zoom: 1, exiting: false });
  });

  /** Two fingers landed 1000px apart about (500, 400), then pinched in to `distance` apart about the same point and left down — whole-pixel distances keep every ratio exact. */
  function pinchInTo(viewer: Viewer, distance: number): FakeTouch[] {
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 0, 400)],
      [touch(1, 0, 400)],
      1000
    );
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 0, 400), touch(2, 1000, 400)],
      [touch(2, 1000, 400)],
      1010
    );
    const pinched = [
      touch(1, 500 - distance / 2, 400),
      touch(2, 500 + distance / 2, 400),
    ];
    sendTouch(viewer, 'touchmove', pinched, pinched, 1020);
    return pinched;
  }

  it.each([
    [650, 0.65, 0.5],
    [300, 0.3, 0.1],
    [50, 0.1, 0.1],
  ])(
    'pinched in to %ipx of 1000 reads %fx, with the chrome at (zoom − 0.3) / 0.7 floored at 0.1: %f',
    (distance, zoom, chrome) => {
      const viewer = buildViewer();
      const controls = setupGestures(viewer);

      pinchInTo(viewer, distance);

      expect(controls.getCloseState().zoom).toBeCloseTo(zoom, 10);
      expect(viewer.container.classList.contains('is-dismissing')).toBe(true);
      expect(Number(viewer.backdropEl.style.opacity)).toBeCloseTo(chrome, 10);
      expect(Number(viewer.closeEl.style.opacity)).toBeCloseTo(chrome, 10);
    }
  );

  it('springs back to 1x over 250ms when released at exactly 0.75x', () => {
    const viewer = buildViewer();
    const onDismiss = vi.fn();
    const controls = setupGestures(viewer, onDismiss);

    const pinched = pinchInTo(viewer, 750);
    sendTouch(viewer, 'touchend', [], pinched, 1030);
    expect(controls.getCloseState().exiting).toBe(false);
    raf.flush(0);
    raf.flush(249);
    expect(raf.pending()).toBe(1);
    raf.flush(250);

    expect(raf.pending()).toBe(0);
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(1)')
    );
    expect(viewer.backdropEl.style.opacity).toBe('');
    expect(viewer.closeEl.style.opacity).toBe('');
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('exits over 150ms to a quarter scale, image and chrome fully transparent, when released at 0.749x', () => {
    const viewer = buildViewer();
    const onDismiss = vi.fn();
    const controls = setupGestures(viewer, onDismiss);

    const pinched = pinchInTo(viewer, 749);
    sendTouch(viewer, 'touchend', [], pinched, 1030);
    expect(controls.getCloseState().exiting).toBe(true);
    raf.flush(0);
    raf.flush(149);
    expect(onDismiss).not.toHaveBeenCalled();
    raf.flush(150);

    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(0.25)')
    );
    expect(viewer.imgEl.style.opacity).toBe('0');
    expect(viewer.backdropEl.style.opacity).toBe('0');
    expect(viewer.closeEl.style.opacity).toBe('0');
  });

  it('clamps a pinch begun above 1x at 1x, never entering the close', () => {
    const viewer = buildViewer();
    const controls = setupGestures(viewer);
    sendWheel(viewer, {
      ctrlKey: true,
      deltaY: -75,
      clientX: 200,
      clientY: 200,
    });
    raf.flush(0);
    expect(controls.getCloseState().zoom).toBe(1.5);

    // Half the distance from 1.5x: 0.75x unclamped
    pinchInTo(viewer, 500);

    expect(controls.getCloseState().zoom).toBe(1);
    expect(viewer.container.classList.contains('is-dismissing')).toBe(false);
    expect(viewer.backdropEl.style.opacity).toBe('');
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

  it('multiplies the zoom the pinch began at by the finger distance ratio', () => {
    const viewer = buildRoomyViewer();
    const controls = setupGestures(viewer);
    zoomTo2x(viewer);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 450, 400)],
      [touch(1, 450, 400)],
      1000
    );
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 450, 400), touch(2, 550, 400)],
      [touch(2, 550, 400)],
      1010
    );
    const spread = [touch(1, 425, 400), touch(2, 575, 400)];
    sendTouch(viewer, 'touchmove', spread, spread, 1020);

    // 150px apart against the 100 they landed at, from 2x
    expect(controls.getCloseState().zoom).toBe(3);
  });

  it('keeps the image point under the starting center under the moving center', () => {
    const viewer = buildRoomyViewer();
    setupGestures(viewer);

    // Centered at (650, 450): the image point 150px right of and 50px below the media box center
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 600, 450)],
      [touch(1, 600, 450)],
      1000
    );
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 600, 450), touch(2, 700, 450)],
      [touch(2, 700, 450)],
      1010
    );
    // Twice as far apart, centered at (700, 500)
    const spread = [touch(1, 600, 500), touch(2, 800, 500)];
    sendTouch(viewer, 'touchmove', spread, spread, 1020);
    raf.flush(0);

    // At 2x that image point would sit at (300, 100) unpanned; the center is at (200, 100), so the pan is (-100, 0)
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(-100px, 0px) scale(2)')
    );
  });

  it('waits for coincident fingers to part, then pinches against where they first parted', () => {
    const viewer = buildViewer();
    const controls = setupGestures(viewer);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 200)],
      [touch(1, 200, 200)],
      1000
    );
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 200), touch(2, 200, 200)],
      [touch(2, 200, 200)],
      1010
    );
    const parted = [touch(1, 150, 200), touch(2, 250, 200)];
    sendTouch(viewer, 'touchmove', parted, parted, 1020);
    expect(controls.getCloseState().zoom).toBe(1);

    const spread = [touch(1, 100, 200), touch(2, 300, 200)];
    sendTouch(viewer, 'touchmove', spread, spread, 1030);
    raf.flush(0);

    // 200px apart against the 100 they first parted to
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(2)')
    );
  });

  // Finger 1 and the third are 150px apart, finger 2 and the third 250px, each against the 100px the pinch began at
  it.each([
    ['second', 2, 1.5],
    ['first', 1, 2.5],
  ] as const)(
    'when the %s pinching finger lifts with a third down, holds the zoom until the next move, then pinches the survivor against the third',
    (_label, lifted, nextZoom) => {
      const viewer = buildViewer();
      const controls = setupGestures(viewer);
      sendTouch(
        viewer,
        'touchstart',
        [touch(1, 150, 200)],
        [touch(1, 150, 200)],
        1000
      );
      sendTouch(
        viewer,
        'touchstart',
        [touch(1, 150, 200), touch(2, 250, 200)],
        [touch(2, 250, 200)],
        1010
      );
      const first = touch(1, 100, 200);
      const second = touch(2, 300, 200);
      sendTouch(viewer, 'touchmove', [first, second], [first, second], 1020);
      expect(controls.getCloseState().zoom).toBe(2);
      const third = touch(3, 100, 350);
      sendTouch(viewer, 'touchstart', [first, second, third], [third], 1030);

      const survivor = lifted === 2 ? first : second;
      const liftedTouch = lifted === 2 ? second : first;
      sendTouch(viewer, 'touchend', [survivor, third], [liftedTouch], 1040);
      expect(controls.getCloseState().zoom).toBe(2);

      sendTouch(viewer, 'touchmove', [survivor, third], [third], 1050);
      expect(controls.getCloseState().zoom).toBe(nextZoom);
    }
  );

  it('leaves the finger a pinch leaves behind unable to pan a zoomed image', () => {
    const viewer = buildRoomyViewer();
    setupGestures(viewer);
    zoomTo2x(viewer);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 450, 400)],
      [touch(1, 450, 400)],
      1000
    );
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 450, 400), touch(2, 550, 400)],
      [touch(2, 550, 400)],
      1010
    );
    sendTouch(
      viewer,
      'touchend',
      [touch(2, 550, 400)],
      [touch(1, 450, 400)],
      1020
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(2, 550, 460)],
      [touch(2, 550, 460)],
      1030
    );
    raf.flush(0);

    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(2)')
    );
  });

  it('lets the finger a pinch leaves behind at 1x swipe, measured from where it rests', () => {
    const viewer = buildViewer();
    setupGestures(viewer);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 150, 200)],
      [touch(1, 150, 200)],
      1000
    );
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 150, 200), touch(2, 250, 200)],
      [touch(2, 250, 200)],
      1010
    );
    sendTouch(
      viewer,
      'touchend',
      [touch(2, 250, 200)],
      [touch(1, 150, 200)],
      1020
    );
    // 40px from where the survivor rests, 140px from where the first finger landed
    sendTouch(
      viewer,
      'touchmove',
      [touch(2, 290, 200)],
      [touch(2, 290, 200)],
      1030
    );

    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(40px, 0px) scale(1)')
    );
  });

  // Timed from the first finger's landing, the survivor's 25px in 280ms would sample the 300px between the two fingers over 400ms: past 0.4px/ms once halved, a fling
  it.each([
    ['a swipe', [0, 200], [300, 200], [325, 200]],
    ['a drag-down', [200, 100], [200, 400], [200, 425]],
  ] as const)(
    'times %s by the finger a pinch leaves behind from where it rests, so a slow one springs back',
    (_label, [firstX, firstY], [restX, restY], [releaseX, releaseY]) => {
      const viewer = buildViewer();
      const onDismiss = vi.fn();
      const onSwipeNavigate = vi.fn(() => true);
      const controls = setupGestures(viewer, onDismiss, onSwipeNavigate);

      sendTouch(
        viewer,
        'touchstart',
        [touch(1, firstX, firstY)],
        [touch(1, firstX, firstY)],
        0
      );
      sendTouch(
        viewer,
        'touchstart',
        [touch(1, firstX, firstY), touch(2, restX, restY)],
        [touch(2, restX, restY)],
        50
      );
      sendTouch(
        viewer,
        'touchend',
        [touch(2, restX, restY)],
        [touch(1, firstX, firstY)],
        120
      );
      sendTouch(
        viewer,
        'touchmove',
        [touch(2, releaseX, releaseY)],
        [touch(2, releaseX, releaseY)],
        400
      );
      sendTouch(viewer, 'touchend', [], [touch(2, releaseX, releaseY)], 410);
      runFramesToEnd();

      expect(onSwipeNavigate).not.toHaveBeenCalled();
      expect(controls.getCloseState()).toEqual({ zoom: 1, exiting: false });
      expect(viewer.imgEl.style.transform).toBe(
        serializedTransform('translate(0px, 0px) scale(1)')
      );
    }
  );

  it('re-anchors on the finger three fingers landing at once leave behind', () => {
    const viewer = buildViewer();
    setupGestures(viewer);
    const left = touch(1, 100, 100);
    const right = touch(2, 300, 100);
    const lower = touch(3, 200, 300);

    sendTouch(
      viewer,
      'touchstart',
      [left, right, lower],
      [left, right, lower],
      1000
    );
    sendTouch(viewer, 'touchend', [lower], [left, right], 1010);
    // 15px below where it rests: against a press never taken, its whole position reads as travel, far enough to arm a dismiss
    sendTouch(
      viewer,
      'touchmove',
      [touch(3, 200, 315)],
      [touch(3, 200, 315)],
      1020
    );

    expect(viewer.container.classList.contains('is-dismissing')).toBe(false);
    expect(viewer.imgEl.style.transform).toBe('');
  });

  it('pans a zoomed image on from where the finger rests once two fingers that landed together lift', () => {
    const viewer = buildRoomyViewer();
    setupGestures(viewer);
    zoomTo2x(viewer);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 500, 400)],
      [touch(1, 500, 400)],
      1000
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 530, 400)],
      [touch(1, 530, 400)],
      1010
    );
    raf.flush(0);
    const before = readPose(viewer).x;
    const others = [touch(2, 300, 600), touch(3, 700, 600)];
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 530, 400), ...others],
      others,
      1020
    );
    // Three fingers down freeze the pan, so this 70px travel moves nothing
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 600, 400), ...others],
      [touch(1, 600, 400)],
      1030
    );
    sendTouch(viewer, 'touchend', [touch(1, 600, 400)], others, 1040);
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 610, 400)],
      [touch(1, 610, 400)],
      1050
    );
    raf.flush(0);

    // The 10px moved since the lift, not the 70px travelled while three were down
    expect(readPose(viewer).x - before).toBe(10);
  });

  it('re-anchors on the finger a pinch-to-close spring-back leaves behind', () => {
    const viewer = buildViewer();
    setupGestures(viewer);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 150, 50)],
      [touch(1, 150, 50)],
      1000
    );
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 150, 50), touch(2, 250, 50)],
      [touch(2, 250, 50)],
      1010
    );
    // 90px apart against 100: a pinch-to-close released at 0.9, which springs back
    const pinched = [touch(1, 155, 50), touch(2, 245, 50)];
    sendTouch(viewer, 'touchmove', pinched, pinched, 1020);
    sendTouch(
      viewer,
      'touchend',
      [touch(2, 245, 50)],
      [touch(1, 155, 50)],
      1030
    );
    runFramesToEnd();
    // 5px across and 24px down from where the survivor rests, 100px across from where the first finger landed: a swipe against the stale anchor, a dismiss against the fresh one
    sendTouch(
      viewer,
      'touchmove',
      [touch(2, 250, 74)],
      [touch(2, 250, 74)],
      2000
    );

    expect(viewer.container.classList.contains('is-dismissing')).toBe(true);
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 24px) scale(1)')
    );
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
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(46px, 0px) scale(2)')
    );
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
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(46px, 0px) scale(2)')
    );
  });
});

describe('wheel', () => {
  // The page keeps a plain wheel at 1x, so it is left uncanceled
  it('leaves a plain wheel at 1x alone, writing nothing', () => {
    const viewer = buildRoomyViewer();
    setupGestures(viewer);

    const e = sendWheel(viewer, { deltaY: -100, clientX: 500, clientY: 400 });
    raf.flush(0);

    expect(viewer.imgEl.style.transform).toBe('');
    expect(e.defaultPrevented).toBe(false);
  });

  it.each([
    ['a pixel delta, 150px a unit', { deltaY: -100 }, false, 1 + 100 / 150],
    [
      'Meta in place of Ctrl',
      { ctrlKey: false, metaKey: true, deltaY: -100 },
      false,
      1 + 100 / 150,
    ],
    [
      'a line delta, 40px a line',
      { deltaY: -3, deltaMode: 1 },
      false,
      1 + 120 / 150,
    ],
    [
      'a page delta, 800px a page',
      { deltaY: -0.1, deltaMode: 2 },
      false,
      1 + 80 / 150,
    ],
    [
      'a fractional page delta on macOS, doubled',
      { deltaY: -0.1, deltaMode: 2 },
      true,
      1 + 160 / 150,
    ],
    [
      'a fractional pixel delta on macOS, doubled',
      { deltaY: -100.5 },
      true,
      1 + 201 / 150,
    ],
    [
      'a whole pixel delta on macOS, not doubled',
      { deltaY: -100 },
      true,
      1 + 100 / 150,
    ],
    [
      'a fractional pixel delta elsewhere, not doubled',
      { deltaY: -100.5 },
      false,
      1 + 100.5 / 150,
    ],
    ['a zoom-in past 10x, clamped there', { deltaY: -5000 }, false, 10],
    ['a zoom-out at 1x, clamped there', { deltaY: 150 }, false, 1],
  ] as const)(
    'zooms by the negated delta with Ctrl or Meta, canceling the wheel: %s',
    (_label, init, isMacOS, expectedZoom) => {
      const viewer = buildRoomyViewer();
      const controls = setupGestures(viewer);
      const wasMacOS = Platform.isMacOS;
      Platform.isMacOS = isMacOS;
      try {
        const e = sendWheel(viewer, {
          ctrlKey: true,
          clientX: 500,
          clientY: 400,
          ...init,
        });

        expect(controls.getCloseState().zoom).toBeCloseTo(expectedZoom, 10);
        expect(e.defaultPrevented).toBe(true);
      } finally {
        // The mock is one shared object, so the flag would otherwise stay set for every later test in the file
        Platform.isMacOS = wasMacOS;
      }
    }
  );

  it('consumes a zoom-in at 10x without writing anything', () => {
    const viewer = buildRoomyViewer();
    const controls = setupGestures(viewer);
    sendWheel(viewer, {
      ctrlKey: true,
      deltaY: -5000,
      clientX: 700,
      clientY: 500,
    });
    raf.flush(0);
    const atCeiling = viewer.imgEl.style.transform;

    const e = sendWheel(viewer, {
      ctrlKey: true,
      deltaY: -150,
      clientX: 700,
      clientY: 500,
    });

    expect(e.defaultPrevented).toBe(true);
    expect(raf.pending()).toBe(0);
    expect(viewer.imgEl.style.transform).toBe(atCeiling);
    expect(controls.getCloseState().zoom).toBe(10);
  });

  it("keeps the cursor's offset from the media box center fixed on screen while zooming", () => {
    const viewer = buildRoomyViewer();
    setupGestures(viewer);

    // 200px right of and 100px below the center
    sendWheel(viewer, {
      ctrlKey: true,
      deltaY: -150,
      clientX: 700,
      clientY: 500,
    });
    raf.flush(0);

    // The image point under the cursor would sit at (400, 200) at 2x unpanned, so the pan pulls it back to (200, 100)
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(-200px, -100px) scale(2)')
    );
  });

  it('drops the pan when a wheel zoom-out reaches 1x', () => {
    const viewer = buildOversizedViewer();
    setupGestures(viewer);
    sendWheel(viewer, {
      ctrlKey: true,
      deltaY: -150,
      clientX: 700,
      clientY: 500,
    });
    raf.flush(0);
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(-200px, -100px) scale(2)')
    );

    // About the center, the focal math alone would leave (-100, -50), inside the 1x room this image has
    sendWheel(viewer, {
      ctrlKey: true,
      deltaY: 150,
      clientX: 500,
      clientY: 400,
    });
    raf.flush(0);

    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(1)')
    );
  });

  it('pans a zoomed image against the wheel by 1.5 times its delta', () => {
    const viewer = buildRoomyViewer();
    setupGestures(viewer);
    zoomTo2x(viewer);

    const e = sendWheel(viewer, {
      deltaX: 10,
      deltaY: -20,
      clientX: 500,
      clientY: 400,
    });
    raf.flush(0);

    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(-15px, 30px) scale(2)')
    );
    expect(e.defaultPrevented).toBe(true);
  });
});

describe('touch pan', () => {
  it('arms a zoomed one-finger pan at 5px, applying all 5px', () => {
    const viewer = buildRoomyViewer();
    setupGestures(viewer);
    zoomTo2x(viewer);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 500, 400)],
      [touch(1, 500, 400)],
      1000
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 504.9, 400)],
      [touch(1, 504.9, 400)],
      1010
    );
    raf.flush(0);
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(2)')
    );

    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 505, 400)],
      [touch(1, 505, 400)],
      1020
    );
    raf.flush(0);
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(5px, 0px) scale(2)')
    );
  });

  // Both stay under the 10px a tap may wobble, so only whether the pan armed tells them apart
  it.each([
    ['two quick 6px pans are not a double-tap', 6, 2],
    ['two quick 4px wiggles are a double-tap', 4, 1],
  ])('%s', (_label, travel, expectedZoom) => {
    const viewer = buildRoomyViewer();
    const controls = setupGestures(viewer);
    zoomTo2x(viewer);

    sendTap(viewer, 500, 400, 1010, travel);
    sendTap(viewer, 500, 400, 1110, travel);
    runFramesToEnd();

    expect(controls.getCloseState().zoom).toBe(expectedZoom);
  });

  it('never coasts after a touchcancel', () => {
    const viewer = buildRoomyViewer();
    setupGestures(viewer);
    zoomTo2x(viewer);

    // Arms at 10px, then 20px in 10ms: 1 px/ms, plenty to coast on a release
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 500, 400)],
      [touch(1, 500, 400)],
      1000
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 510, 400)],
      [touch(1, 510, 400)],
      1010
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 530, 400)],
      [touch(1, 530, 400)],
      1020
    );
    raf.flush(0);
    sendTouch(viewer, 'touchcancel', [], [touch(1, 530, 400)], 1025);

    expect(raf.pending()).toBe(0);
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(30px, 0px) scale(2)')
    );
  });
});

describe('one-finger drag arming', () => {
  it.each([
    ['20px across', 20, 0, false],
    ['20.5px across', 20.5, 0, true],
    ['30px across and 12px down', 30, 12, false],
    ['30px across and 11.9px down', 30, 11.9, true],
  ])(
    'arms a swipe past 20px at over 2.5 times as much across as down, following the whole drag: %s',
    (_label, dx, dy, arms) => {
      const viewer = buildViewer();
      setupGestures(viewer);

      dragFingerBy(viewer, dx, dy);

      expect(readPose(viewer)).toEqual({ x: arms ? dx : 0, y: 0, scale: 1 });
      expect(viewer.container.classList.contains('is-dismissing')).toBe(false);
    }
  );

  it.each([
    ['20px down', 0, 20, false],
    ['21px down', 0, 21, true],
    ['30px down and 20px across', 20, 30, false],
    ['30px down and 19.9px across', 19.9, 30, true],
    ['100px up', 0, -100, false],
  ])(
    'arms a dismiss past 20px downward at over 1.5 times as much down as across: %s',
    (_label, dx, dy, arms) => {
      const viewer = buildViewer();
      setupGestures(viewer);

      dragFingerBy(viewer, dx, dy);

      expect(viewer.container.classList.contains('is-dismissing')).toBe(arms);
      expect(readPose(viewer)).toEqual({ x: 0, y: arms ? dy : 0, scale: 1 });
    }
  );

  it('never arms a dismiss on a zoomed image', () => {
    const viewer = buildRoomyViewer();
    setupGestures(viewer);
    zoomTo2x(viewer);

    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 500, 300)],
      [touch(1, 500, 300)],
      1000
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 500, 400)],
      [touch(1, 500, 400)],
      1050
    );

    expect(viewer.container.classList.contains('is-dismissing')).toBe(false);
    expect(viewer.backdropEl.style.opacity).toBe('');
  });
});

describe('double-tap zoom', () => {
  it('zooms to 2.5x about the second tap', () => {
    const viewer = buildRoomyViewer();
    const controls = setupGestures(viewer);

    sendTap(viewer, 600, 450, 1010);
    sendTap(viewer, 639, 450, 1110);
    raf.flush(0);
    raf.flush(250);

    // The second tap, 139px right of and 50px below the center, is the one brought to the center
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(-347.5px, -125px) scale(2.5)')
    );
    expect(controls.getCloseState().zoom).toBe(2.5);
  });

  it.each([
    ['released 299ms apart pair', 299, 0, 0, 0, true],
    ['released 300ms apart do not', 300, 0, 0, 0, false],
    ['released 39px apart pair', 100, 39, 0, 0, true],
    ['released 40px apart do not', 100, 40, 0, 0, false],
    ['pair when the second moves 9px', 100, 0, 0, 9, true],
    ['do not pair when the second moves 10px', 100, 0, 0, 10, false],
    ['do not pair when the first moves 10px', 100, 0, 10, 0, false],
  ])(
    'two taps %s',
    (_label, gapMs, apartPx, firstWobble, secondWobble, pairs) => {
      const viewer = buildRoomyViewer();
      const controls = setupGestures(viewer);

      sendTap(viewer, 500, 400, 1010, firstWobble);
      sendTap(viewer, 500 + apartPx, 400, 1010 + gapMs, secondWobble);
      runFramesToEnd();

      expect(controls.getCloseState().zoom).toBe(pairs ? 2.5 : 1);
    }
  );

  it('starts a fresh pair with a third tap rather than chaining', () => {
    const viewer = buildRoomyViewer();
    const controls = setupGestures(viewer);
    sendTap(viewer, 500, 400, 1010);
    sendTap(viewer, 500, 400, 1110);
    runFramesToEnd();
    expect(controls.getCloseState().zoom).toBe(2.5);

    sendTap(viewer, 500, 400, 1210);
    runFramesToEnd();
    expect(controls.getCloseState().zoom).toBe(2.5);

    sendTap(viewer, 500, 400, 1310);
    runFramesToEnd();
    expect(controls.getCloseState().zoom).toBe(1);
  });
});

describe('exit latch', () => {
  it.each([
    ['drag-down dismiss', commitDismissDrag],
    ['pinch-to-close', commitPinchClose],
  ])(
    'once a %s exit runs, nothing else moves the image until it closes',
    (_label, commitExit) => {
      const viewer = buildViewer();
      const onDismiss = vi.fn();
      const controls = setupGestures(viewer, onDismiss);
      commitExit(viewer);
      raf.flush(0);
      const { zoom } = controls.getCloseState();
      // Cleared by hand, so any write shows, even one repeating the exit's own values
      viewer.imgEl.style.transform = '';

      controls.resetZoom();
      controls.zoomByStep(1);
      const wheel = sendWheel(viewer, {
        ctrlKey: true,
        deltaY: -150,
        clientX: 200,
        clientY: 200,
      });
      sendMouse(viewer, 'pointerdown', 200, 200, 2000);
      sendTouch(
        viewer,
        'touchstart',
        [touch(3, 100, 200)],
        [touch(3, 100, 200)],
        2000
      );
      sendTouch(
        viewer,
        'touchmove',
        [touch(3, 300, 200)],
        [touch(3, 300, 200)],
        2010
      );
      viewer.imgEl.dispatchEvent(new Event('load'));

      expect(viewer.imgEl.style.transform).toBe('');
      expect(wheel.defaultPrevented).toBe(false);
      // The exit's own next frame, and nothing else
      expect(raf.pending()).toBe(1);
      expect(controls.getCloseState()).toEqual({ zoom, exiting: true });
      expect(onDismiss).not.toHaveBeenCalled();

      runFramesToEnd();
      expect(onDismiss).toHaveBeenCalledTimes(1);
    }
  );
});

describe('settling a running animation', () => {
  const LANDED = serializedTransform('translate(-500px, -250px) scale(2.5)');

  /** A double-click zoom to 2.5x about (700, 500) on a roomy image, run 100ms of its 250, so the image sits part-way. */
  function startZoomAnimation(viewer: Viewer): ViewerGestureControls {
    const controls = setupPastOpenGuard(viewer);
    sendDoubleClick(viewer.imgEl, 700, 500);
    raf.flush(0);
    raf.flush(100);
    expect(viewer.imgEl.style.transform).not.toBe(LANDED);
    return controls;
  }

  it.each([
    [
      'a plain wheel, the zoom being headed past 1x',
      (viewer: Viewer) => {
        sendWheel(viewer, { deltaY: 10, clientX: 500, clientY: 400 });
      },
    ],
    [
      'a secondary-button mouse press',
      (viewer: Viewer) =>
        sendMouse(viewer, 'pointerdown', 5, 5, 2000, { button: 2 }),
    ],
    [
      'a pen press',
      (viewer: Viewer) =>
        sendMouse(viewer, 'pointerdown', 5, 5, 2000, { pointerType: 'pen' }),
    ],
    [
      'a touchstart',
      (viewer: Viewer) =>
        sendTouch(
          viewer,
          'touchstart',
          [touch(1, 500, 400)],
          [touch(1, 500, 400)],
          2000
        ),
    ],
  ])(
    'lands a running zoom at its end before %s reads the state',
    (_label, interrupt) => {
      const viewer = buildRoomyViewer();
      const controls = startZoomAnimation(viewer);

      interrupt(viewer);

      expect(viewer.imgEl.style.transform).toBe(LANDED);
      expect(controls.getCloseState().zoom).toBe(2.5);
    }
  );

  /** A double-click zoom back from 2.5x on a roomy image, run 100ms of its 250, so the image sits part-way to 1x. */
  function startZoomOut(viewer: Viewer): ViewerGestureControls {
    const controls = startZoomAnimation(viewer);
    raf.flush(250);
    sendDoubleClick(viewer.imgEl, 700, 500);
    raf.flush(1000);
    raf.flush(1100);
    return controls;
  }

  // measured: native leaves a plain wheel over a zoom-out to the page, uncanceled, and its animation runs on
  it.each([
    ['a double-click zoom-out', startZoomOut],
    [
      'a pinch-to-close spring-back',
      (viewer: Viewer) => {
        const controls = setupGestures(viewer);
        sendTouch(
          viewer,
          'touchstart',
          [touch(1, 450, 400)],
          [touch(1, 450, 400)],
          1000
        );
        sendTouch(
          viewer,
          'touchstart',
          [touch(1, 450, 400), touch(2, 550, 400)],
          [touch(2, 550, 400)],
          1010
        );
        const pinched = [touch(1, 455, 400), touch(2, 545, 400)];
        sendTouch(viewer, 'touchmove', pinched, pinched, 1020);
        sendTouch(viewer, 'touchend', [], pinched, 1030);
        raf.flush(1000);
        raf.flush(1100);
        return controls;
      },
    ],
  ])(
    'leaves a plain wheel alone over %s, which runs on to 1x',
    (_label, startAnimation) => {
      const viewer = buildRoomyViewer();
      const controls = startAnimation(viewer);
      const partWay = viewer.imgEl.style.transform;
      const zoomPartWay = controls.getCloseState().zoom;
      expect(zoomPartWay).not.toBe(1);

      const e = sendWheel(viewer, { deltaY: 10, clientX: 500, clientY: 400 });

      expect(e.defaultPrevented).toBe(false);
      expect(viewer.imgEl.style.transform).toBe(partWay);
      expect(controls.getCloseState().zoom).toBe(zoomPartWay);
      expect(raf.pending()).toBe(1);
      runFramesToEnd();
      expect(viewer.imgEl.style.transform).toBe(
        serializedTransform('translate(0px, 0px) scale(1)')
      );
    }
  );

  it('lands a running zoom-out before a Ctrl wheel, so the wheel zooms from 1x', () => {
    const viewer = buildRoomyViewer();
    const controls = startZoomOut(viewer);

    const e = sendWheel(viewer, {
      ctrlKey: true,
      deltaY: -150,
      clientX: 500,
      clientY: 400,
    });

    expect(e.defaultPrevented).toBe(true);
    expect(controls.getCloseState().zoom).toBe(2);
  });

  it('lands a running zoom before a key step reads it, so the step starts from 2.5x', () => {
    const viewer = buildRoomyViewer();
    const controls = startZoomAnimation(viewer);

    controls.zoomByStep(1);

    expect(viewer.imgEl.style.transform).toBe(LANDED);
    // 2.5 × 1.2; from the part-way zoom the step would land on 2.3
    expect(controls.getCloseState().zoom).toBe(3);
  });

  it("clears a running dismiss spring-back's part-faded chrome on a zoom reset", () => {
    const viewer = buildViewer();
    const controls = setupGestures(viewer);
    // 50px down over 8s: short and slow, so it springs back
    sendTouch(
      viewer,
      'touchstart',
      [touch(1, 200, 50)],
      [touch(1, 200, 50)],
      1000
    );
    sendTouch(
      viewer,
      'touchmove',
      [touch(1, 200, 100)],
      [touch(1, 200, 100)],
      9000
    );
    sendTouch(viewer, 'touchend', [], [touch(1, 200, 100)], 9010);
    raf.flush(0);
    raf.flush(100);
    expect(viewer.backdropEl.style.opacity).not.toBe('');

    controls.resetZoom();

    expect(viewer.backdropEl.style.opacity).toBe('');
    expect(viewer.closeEl.style.opacity).toBe('');
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(0px, 0px) scale(1)')
    );
    expect(raf.pending()).toBe(0);
  });
});

describe('image load', () => {
  it('re-clamps the pan against the new size and keeps the zoom', () => {
    const viewer = buildRoomyViewer();
    const controls = setupGestures(viewer);
    sendWheel(viewer, {
      ctrlKey: true,
      deltaY: -150,
      clientX: 700,
      clientY: 500,
    });
    raf.flush(0);
    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(-200px, -100px) scale(2)')
    );

    // A 550px-wide picture at 2x has 50px of room each way across
    Object.defineProperty(viewer.imgEl, 'offsetWidth', {
      value: 550,
      configurable: true,
    });
    viewer.imgEl.dispatchEvent(new Event('load'));

    expect(viewer.imgEl.style.transform).toBe(
      serializedTransform('translate(-50px, -100px) scale(2)')
    );
    expect(controls.getCloseState().zoom).toBe(2);
  });
});

describe('cleanup', () => {
  it('mid-drag drops the pending write, clears is-grabbing, releases the capture and detaches, and is safe to repeat', () => {
    const viewer = buildRoomyViewer();
    const controls = setupGestures(viewer);
    zoomTo2x(viewer);
    sendMouse(viewer, 'pointerdown', 100, 100, 1000);
    sendMouse(viewer, 'pointermove', 130, 100, 1010);
    expect(viewer.container.classList.contains('is-grabbing')).toBe(true);
    expect(raf.pending()).toBe(1);

    controls.cleanup();

    expect(raf.pending()).toBe(0);
    expect(viewer.container.classList.contains('is-grabbing')).toBe(false);
    expect(viewer.imgEl.hasPointerCapture(1)).toBe(false);
    const e = sendWheel(viewer, {
      ctrlKey: true,
      deltaY: -150,
      clientX: 500,
      clientY: 400,
    });
    expect(e.defaultPrevented).toBe(false);
    expect(controls.getCloseState().zoom).toBe(2);
    expect(() => controls.cleanup()).not.toThrow();
  });

  it('stops a running coast', () => {
    const viewer = buildRoomyViewer();
    const controls = setupGestures(viewer);
    zoomTo2x(viewer);
    sendMouse(viewer, 'pointerdown', 100, 100, 1000);
    sendMouse(viewer, 'pointermove', 140, 100, 1040);
    sendMouse(viewer, 'pointerup', 140, 100, 1045);
    raf.flush(2000);
    expect(raf.pending()).toBe(1);
    const coasted = viewer.imgEl.style.transform;

    controls.cleanup();
    raf.flush(2016);

    expect(raf.pending()).toBe(0);
    expect(viewer.imgEl.style.transform).toBe(coasted);
  });

  it('drops a running exit unfinished, so onDismiss never runs', () => {
    const viewer = buildViewer();
    const onDismiss = vi.fn();
    const controls = setupGestures(viewer, onDismiss);
    commitDismissDrag(viewer);
    raf.flush(0);

    controls.cleanup();
    runFramesToEnd();

    expect(raf.pending()).toBe(0);
    expect(onDismiss).not.toHaveBeenCalled();
  });
});

describe('setup', () => {
  // The overlay covers the whole window, so a drag started on the image would have nowhere to land
  it('makes the image undraggable before anything attaches, a broken picture included', () => {
    const viewer = buildViewer();
    Object.defineProperty(viewer.imgEl, 'naturalWidth', {
      value: 0,
      configurable: true,
    });
    expect(viewer.imgEl.draggable).toBe(true);

    createGestures(viewer);

    expect(viewer.imgEl.draggable).toBe(false);
  });
});
