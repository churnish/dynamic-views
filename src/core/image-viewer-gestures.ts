/**
 * The image viewer's gesture backend: wheel zoom and pan, pointer-drag pan and double-click zoom, and native-style touch gestures — pinch, pan with momentum, swipe navigation, drag-down dismiss and pinch-to-close.
 *
 * One backend on every platform, with input routed by pointer type as native routes it: a mouse, trackpad or pen takes the pointer route wherever it is attached, and only finger touches reach the touch route. Every path writes native's transform order — `translate(Ppx) scale(z)` — so pan is in screen pixels throughout and native's pinch, pan and clamp formulas port verbatim.
 */

import { Platform } from 'obsidian';

import { isTouchSynthesizedMouseEvent } from './hover-and-touch';
import {
  clampZoom,
  classifyHorizontalDrag,
  computeExitDurationMs,
  computeKeyZoom,
  decideSwipeCommit,
  EXIT_OVERSHOOT_PX,
  GESTURE_MIN_TRAVEL_PX,
} from './viewer-navigation';
import { getOwnerWindow, type OwnerWindow } from '../utils/owner-window';

/** Wheel event listener options (stored for proper cleanup) */
const WHEEL_OPTIONS: AddEventListenerOptions = { passive: false };

/**
 * Constants replicating the native image viewer's `handleWheelZoom`. Native normalises `deltaY` by `deltaMode`, converts it to an **additive** zoom step, and pans by a flat multiple of the raw delta once zoomed.
 */
const WHEEL_DELTA_LINE_SCALE = 40;
const WHEEL_DELTA_PAGE_SCALE = 800;
const WHEEL_ZOOM_DIVISOR = 150;
const WHEEL_PAN_MULTIPLIER = 1.5;

/**
 * Pan and momentum constants, ported from the native image viewer's `applyPanMove` and `startMomentum`. Velocities are screen px/ms — they derive from raw client-coordinate deltas and integrate straight into the pan, which is in screen pixels under native's transform order.
 */
const PAN_THRESHOLD_PX = 5;
/** Native weights the fresh sample and the running average equally. */
const VELOCITY_EMA_WEIGHT = 0.5;

/** One sample of native's per-axis exponential moving average, shared by the pan, swipe and dismiss samplers. A zero `dt` — two events in the same tick, or a pan's arming frame — leaves the average untouched rather than dividing by zero. */
function emaVelocity(previous: number, delta: number, dt: number): number {
  return dt > 0
    ? VELOCITY_EMA_WEIGHT * (delta / dt) + (1 - VELOCITY_EMA_WEIGHT) * previous
    : previous;
}

/** Both thresholds are squared so no frame ever pays for a square root. */
const MOMENTUM_MIN_START_VELOCITY_SQ = 0.03 * 0.03;
const MOMENTUM_STOP_VELOCITY_SQ = (0.1 / 16) * (0.1 / 16);
const MOMENTUM_DECAY_HALF_LIFE_MS = 200;
/** The first frame has no previous timestamp to subtract, so it assumes 60Hz. */
const MOMENTUM_FIRST_FRAME_MS = 16;

/**
 * Double-tap and double-click zoom, from the native image viewer's `checkDoubleTap` and `applyDoubleTapZoom`. The zoom is an absolute toggle rather than a step: above 1x it returns to exactly 1x with the pan dropped, otherwise it goes to exactly 2.5x — `VIEWER_MAX_ZOOM` never bounds it and the wheel's additive step plays no part.
 */
const DOUBLE_TAP_ZOOM = 2.5;
const DOUBLE_TAP_MAX_INTERVAL_MS = 300;
const DOUBLE_TAP_MAX_DISTANCE_PX = 40;
/** Per-tap movement budget — beyond it the tap was a drag, and never a tap. */
const DOUBLE_TAP_MAX_MOVE_PX = 10;
/** Native's duration for every animated zoom transition (`applyZoomAnimated`). */
const ZOOM_ANIM_DURATION_MS = 250;
/**
 * Native refuses a double-click within this long of the image viewer opening, so the click that opened it cannot pair with the next one and immediately zoom it.
 */
const DOUBLE_CLICK_OPEN_GUARD_MS = 300;

/** The dismiss arm of native's `detectGesture`. It shares `GESTURE_MIN_TRAVEL_PX` with the swipe test in viewer-navigation.ts but needs less axis dominance, and it alone is signed — dismissal is downward-only. */
const DISMISS_AXIS_DOMINANCE = 1.5;

/**
 * Drag-down dismiss, from `applyDismissTransform`, `commitDismiss` and `animateDismiss`. Release commits on either test; otherwise the image springs back. The exit slides past the bottom edge and shortens with the distance the finger already covered.
 */
const DISMISS_COMMIT_VELOCITY = 0.4;
const DISMISS_COMMIT_HEIGHT_FRACTION = 0.33;
const DISMISS_FADE_HEIGHT_FRACTION = 0.6;
/** Native never fades the chrome fully out while a finger is still down. */
const DISMISS_CHROME_MIN_OPACITY = 0.1;
const DISMISS_SPRING_BACK_MS = 200;

/** Swipe navigation, from `resetSwipeTransform` and the slide `navigateMedia` runs: the spring-back for a swipe that does not commit, and the incoming image's slide-in, which starts this fraction of the media box width off center and fades up as it lands. */
const SWIPE_SPRING_BACK_MS = 200;
const SLIDE_IN_MS = 250;
const SLIDE_IN_OFFSET_FRACTION = 0.2;
/** The outgoing image's centering box while a slide runs — native's `.media-wrapper.is-sliding`. */
const VIEWER_SLIDE_CLASS = 'dynamic-views-viewer-slide';

/**
 * Pinch-to-close, from `handlePinchMove`'s close branch, `endPinch` and `animatePinchClose`. The chrome fade is a straight line through zoom, floored at the same minimum the drag-down dismiss uses.
 */
const PINCH_CLOSE_MIN_ZOOM = 0.1;
const PINCH_CLOSE_FADE_OFFSET = 0.3;
const PINCH_CLOSE_FADE_RANGE = 0.7;
const PINCH_CLOSE_COMMIT_ZOOM = 0.75;
const PINCH_CLOSE_EXIT_MS = 150;
const PINCH_CLOSE_EXIT_SCALE = 0.25;
const PINCH_CLOSE_SPRING_BACK_MS = 250;

/**
 * Native's easing for every image viewer animation, `cubic-bezier(0.4, 0, 0.22, 1)` (app.js:97330). Native animates through CSS transitions and gets the curve for free; a rAF tween has to evaluate it, so the control points are split out. Line numbers read against Obsidian 1.14.2; re-resolve by string literal.
 */
const VIEWER_EASE_X1 = 0.4;
const VIEWER_EASE_Y1 = 0;
const VIEWER_EASE_X2 = 0.22;
const VIEWER_EASE_Y2 = 1;
/** The same curve for WAAPI, which the swipe's outgoing image animates through because the incoming one holds the tween's single slot. */
const VIEWER_EASING_CSS = `cubic-bezier(${VIEWER_EASE_X1}, ${VIEWER_EASE_Y1}, ${VIEWER_EASE_X2}, ${VIEWER_EASE_Y2})`;
/** 12 bisections resolve the curve to ~1/4000 of its duration — under a frame. */
const VIEWER_EASE_STEPS = 12;

/** lib.dom declares `touchType` only on `TouchInit`, though WebKit exposes it on every `Touch`; Chromium leaves it undefined. */
type TypedTouch = Touch & { readonly touchType?: TouchType };

/** One axis of a unit cubic Bézier whose endpoints are fixed at 0 and 1. */
function unitBezier(t: number, p1: number, p2: number): number {
  const inverse = 1 - t;
  return 3 * inverse * inverse * t * p1 + 3 * inverse * t * t * p2 + t * t * t;
}

/**
 * Maps linear progress onto the native easing curve.
 *
 * The curve is parametric, so the parameter that produces the requested x has to be found before y can be read off it. Bisection rather than Newton-Raphson: the derivative approaches zero at both ends of this particular curve, which is exactly where Newton diverges.
 */
function easeViewerAnimation(progress: number): number {
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  let low = 0;
  let high = 1;
  let t = progress;
  for (let step = 0; step < VIEWER_EASE_STEPS; step++) {
    if (unitBezier(t, VIEWER_EASE_X1, VIEWER_EASE_X2) < progress) low = t;
    else high = t;
    t = (low + high) / 2;
  }
  return unitBezier(t, VIEWER_EASE_Y1, VIEWER_EASE_Y2);
}

/**
 * A single-slot, cancellable rAF tween.
 *
 * Native animates through CSS transitions on inline styles, which leaves its `zoomLevel`/`panX`/`panY` at the target from the first frame while only the paint lags. Driving the same numbers per frame keeps state and paint in step instead, so a gesture that interrupts an animation reads a coherent transform rather than one the compositor is still holding.
 *
 * `settle` exists for that interruption: it applies the end state and completes, so no caller can strand a half-faded backdrop or a sub-1x zoom.
 */
interface ViewerTween {
  /** Arm a tween, settling the one it replaces first. */
  run(
    durationMs: number,
    onFrame: (eased: number) => void,
    onDone?: () => void
  ): void;
  /** Jump to the end state and complete. */
  settle(): void;
  /** Drop the animation where it stands, running nothing. Teardown only. */
  cancel(): void;
}

function createViewerTween(win: OwnerWindow): ViewerTween {
  let frameId = 0;
  let onFrame: ((eased: number) => void) | null = null;
  let onDone: (() => void) | null = null;

  const clear = (): void => {
    if (frameId) {
      win.cancelAnimationFrame(frameId);
      frameId = 0;
    }
    onFrame = null;
    onDone = null;
  };

  const settle = (): void => {
    const step = onFrame;
    const finish = onDone;
    clear();
    step?.(1);
    finish?.();
  };

  return {
    run(durationMs, frameCallback, doneCallback) {
      // Settled, never dropped: every external entry point settles first, but a chain inside one gesture does not, and a pinch spring-back replacing a dismiss spring-back froze the dismiss offset mid-flight, leaving the image off-center for good. Every caller runs from an event handler, so the new tween's first frame, at progress 0, overwrites the settled chrome before the next paint. Nothing replaces an exit tween — `isDestroying` shuts out every caller once one runs — so this never re-enters `onDismiss`.
      settle();
      onFrame = frameCallback;
      onDone = doneCallback ?? null;
      // Seeded from the first rAF timestamp rather than a clock read, so the frame the animation is measured against is the one it paints in
      let startTime: number | null = null;
      const tick = (now: number): void => {
        frameId = 0;
        if (startTime === null) startTime = now;
        const progress =
          durationMs > 0 ? Math.min(1, (now - startTime) / durationMs) : 1;
        onFrame?.(easeViewerAnimation(progress));
        if (progress < 1) {
          frameId = win.requestAnimationFrame(tick);
          return;
        }
        // Read and cleared before the callback runs: a completion that tears the image viewer down re-enters this tween's `cancel`
        const finish = onDone;
        onFrame = null;
        onDone = null;
        finish?.();
      };
      frameId = win.requestAnimationFrame(tick);
    },
    settle,
    cancel: clear,
  };
}

/** Zoom and pan an animated zoom transition lands on. */
interface ViewerZoomTarget {
  scale: number;
  panX: number;
  panY: number;
}

/**
 * Native's `applyDoubleTapZoom` (app.js:98327), verbatim.
 *
 * Above 1x it is an absolute return to 1x with the pan dropped. Below it, the image point under the tap is resolved in unscaled image space and then **centred**: pan becomes `2.5 * -offset`, which lands that point at screen offset zero — the media box's centre — rather than keeping it under the finger. Line numbers read against Obsidian 1.14.2; re-resolve by string literal.
 */
function computeDoubleTapZoomTarget(
  mediaEl: HTMLElement,
  clientX: number,
  clientY: number,
  scale: number,
  panX: number,
  panY: number
): ViewerZoomTarget {
  if (scale > 1) return { scale: 1, panX: 0, panY: 0 };
  const rect = mediaEl.getBoundingClientRect();
  const offsetX = clientX - rect.left - rect.width / 2;
  const offsetY = clientY - rect.top - rect.height / 2;
  const imageX = (offsetX - panX) / scale;
  const imageY = (offsetY - panY) / scale;
  return {
    scale: DOUBLE_TAP_ZOOM,
    panX: DOUBLE_TAP_ZOOM * -imageX,
    panY: DOUBLE_TAP_ZOOM * -imageY,
  };
}

/** What a close needs to know from the gestures, read before the close tears them down. */
interface ViewerCloseState {
  /** The zoom the close would animate from. Only 1x can land on the card. */
  zoom: number;
  /** A drag-down or pinch-to-close exit is already carrying the clone off. */
  exiting: boolean;
}

/** The close state before gestures attach, when nothing has moved. Shared with the image viewer's own fallback so the two idle states cannot drift apart. */
export const IDLE_CLOSE_STATE: Readonly<ViewerCloseState> = {
  zoom: 1,
  exiting: false,
};

/** The chrome the dismiss gestures fade by hand, as native fades its own `bgEl` and `closeButtonEl`. The titlebar is CSS-driven off `.is-dismissing` in both. */
interface ViewerChrome {
  backdropEl: HTMLElement;
  closeButtonEl: HTMLElement;
}

export interface ViewerGestureControls {
  cleanup: () => void;
  /** Drop zoom/pan instantly so a newly navigated image starts at 1x. */
  resetZoom: () => void;
  /** Attach the gestures — the image viewer's only attachment path, called once the open animation is done or skipped and on every load of a picture the image viewer waited on, and a no-op once attached or until the picture is complete. */
  ensureGestures: () => void;
  /** Native's `=`/`-` key zoom: one step in (1) or out (-1), unanimated. A no-op before attach and during an exit. */
  zoomByStep: (direction: 1 | -1) => void;
  /** 1x and not exiting before attach, when nothing has moved. */
  getCloseState: () => ViewerCloseState;
}

/**
 * Sets up zoom, pan, swipe and dismiss gestures for the image viewer's image.
 *
 * Nothing attaches here: a gesture writes `imgEl.style.transform`, which the running open animation outranks, so an early write would be swallowed and then jump into effect the moment the animation ends. The caller attaches through `ensureGestures()` on every path that finishes or skips the animation, and on the load of every picture it waited on.
 * @param imgEl - The image the gestures transform.
 * @param container - The clone. It carries `is-pannable`, `is-dismissing` and `is-grabbing`, holds the chrome the dismiss gestures fade, takes the touch-synthesis and pen listeners, and supplies the two full-height measurements native takes from its `containerEl`: the dismiss fade and the dismiss exit.
 * @param mediaEl - The inset media box, native's `mediaContainerEl`, whose box equals the `.lightbox-content` native binds `wheel` to. The touch, wheel and double-click listeners sit on it, and it is what every other measurement reads: the pan clamp, the wheel, double-tap and pinch centres, the swipe commit width, the dismiss commit height, and the slide distances.
 * @param chrome - The backdrop and close button the image viewer built, which the drag-down dismiss and pinch-to-close fade with the finger.
 * @param onDismiss - destroys the image viewer. Drag-down dismiss and pinch-to-close animate the clone away themselves before calling it, so the caller must skip its own close animation — otherwise the shrink-back plays on top of the exit that just ran.
 * @param onSwipeNavigate - steps the image viewer one image for a committed swipe (1 next, -1 previous) and returns whether it moved to another image. The outgoing image slides off only when it did; left out, every swipe springs back.
 */
export function setupImageViewerGestures(
  imgEl: HTMLImageElement,
  container: HTMLElement,
  mediaEl: HTMLElement,
  chrome: ViewerChrome,
  onDismiss?: () => void,
  onSwipeNavigate?: (direction: 1 | -1) => boolean
): ViewerGestureControls {
  // Native's `openTime`, a `Date.now()` stamp there too (app.js:97512, Obsidian 1.14.2; re-resolve by string literal) — hence the one wall clock in a file that otherwise times by event timestamps and `performance.now()`. Capturable here because this runs synchronously inside the image viewer's own open path. Only the double-click guard reads it.
  const viewerOpenTime = Date.now();
  // Images are draggable by default, so this has to be written even though the image viewer never allows a drag: the overlay covers the whole window, leaving a drag started on it nowhere to land. Set here rather than at attach, because nothing attaches while the first image is broken.
  imgEl.draggable = false;
  // The gesture state lives in `attachGestures`'s closure; these bridges expose it to the returned controls
  let attached = false;
  let detach: (() => void) | null = null;
  let resetTransform: (() => void) | null = null;
  let finishSlide: (() => void) | null = null;
  let stepZoom: ((direction: 1 | -1) => void) | null = null;
  let readCloseState: (() => ViewerCloseState) | null = null;
  const gestureWin = getOwnerWindow(container);

  /**
   * Closed-fist cursor while a pointer drag pans the image, on from the moment the drag crosses its threshold — native's `start` callback — so a plain click on a zoomed image never flashes it.
   *
   * Native drives Obsidian's app-wide `is-grabbing` body class from that callback (app.js:97919), and its rule is `body.is-grabbing *:not(.workspace-leaf-resize-handle)` (app.css:3282) — a universal descendant selector, so every toggle invalidates style for the entire document: measured 5.5ms on add and 5.3ms on remove at 60 cards (~7,000 elements), i.e. a dropped frame at each end of every drag.
   *
   * The clone covers the whole window, so scoping the same cursor to it is visually identical while the selector can only match the clone's handful of descendants.
   *
   * Line numbers read against Obsidian 1.14.2; re-resolve by string literal.
   */
  const setGrabbingCursor = (grabbing: boolean): void => {
    container.classList.toggle('is-grabbing', grabbing);
  };

  /**
   * The gesture backend — wheel, pointer and touch against one zoom and pan state, written in native's transform order: `translate(Ppx) scale(z)`, so the pan is in **screen** pixels. Behavior modeled on the native image viewer, touch included: direct touch events with focal-point pinch zoom and momentum.
   */
  function attachGestures(): void {
    let panX = 0;
    let panY = 0;
    let scale = 1;
    /** Screen-space translateY the drag-down dismiss stacks on top of the pan. */
    let dismissOffset = 0;
    /** Screen-space translateX a swipe stacks on top of the pan — native's wrapper translate, composed into the one transform as `dismissOffset` is. */
    let swipeOffset = 0;
    /** True exactly while a slide runs. Native toggles its zoom class only once the incoming image lands, so `.is-pannable` keeps the outgoing zoom's state until then. */
    let slideHoldsPannable = false;
    /** The outgoing image of a running slide, kept so a close or the next navigation can remove it synchronously. */
    let outgoingSlide: { wrapper: HTMLElement; animation: Animation } | null =
      null;
    /**
     * Latched the moment an exit animation starts. The clone is on its way out from then on, so every entry point below has to go dead — a touch, a `load` or a zoom reset arriving mid-exit would otherwise fight the animation for the transform it is writing.
     */
    let isDestroying = false;
    /** The pending frame `scheduleTransform` coalesces zoom and pan writes into. */
    let transformFrame = 0;

    const tween = createViewerTween(gestureWin);

    const { backdropEl, closeButtonEl } = chrome;
    /**
     * Tracked so an animation can start its fade from wherever the finger left it, which is what native's `style.opacity || "1"` reads recover.
     */
    let chromeOpacity = 1;
    /** Per-frame finger-tracked values — the one thing inline styles are for. */
    const setChromeOpacity = (opacity: number): void => {
      chromeOpacity = opacity;
      const value = String(opacity);
      backdropEl.style.opacity = value;
      closeButtonEl.style.opacity = value;
    };
    const clearChromeOpacity = (): void => {
      chromeOpacity = 1;
      backdropEl.style.removeProperty('opacity');
      closeButtonEl.style.removeProperty('opacity');
    };

    // `.is-pannable` drives the zoom-dependent styling — the titlebar hide and the grab cursor. Guarded: writeTransform runs every gesture frame, and the container has `contain: strict`, so a needless class write would invalidate style on each one.
    let wasPannable = false;
    const syncPannable = () => {
      if (slideHoldsPannable) return;
      const pannable = scale > 1;
      if (pannable === wasPannable) return;
      wasPannable = pannable;
      container.classList.toggle('is-pannable', pannable);
    };

    /** The X half of native's live `getMaxPanBounds`, shared by the clamp and the swipe's edge test so both read one bound. */
    const currentMaxPanX = () =>
      Math.max(0, (imgEl.offsetWidth * scale - mediaEl.offsetWidth) / 2);

    /**
     * Native's `clampPan` against its live `getMaxPanBounds`, which measures the media box. The dimensions are deliberately not cached: the box resizes without a `load` event on every window resize, rotation and split view, so a cached size would strand the pan. It would also buy nothing — `imgEl.offsetWidth` is read in the same expression, and the clone's `contain: strict` keeps the read cheap.
     */
    const clampPan = () => {
      const maxPanX = currentMaxPanX();
      const maxPanY = Math.max(
        0,
        (imgEl.offsetHeight * scale - mediaEl.offsetHeight) / 2
      );
      panX = Math.max(-maxPanX, Math.min(maxPanX, panX));
      panY = Math.max(-maxPanY, Math.min(maxPanY, panY));
    };

    /**
     * The single transform write, in native's order.
     *
     * Native puts the swipe and dismiss translates on a wrapper element and the zoom on the image inside it. The live image sits in the media box with no wrapper of its own, and translating the media box would carry a running slide's outgoing image along with it, so the two are composed here instead: `translate(P) scale(z)` applies the translate in the parent's untransformed space, which is what makes a screen-pixel swipe or dismiss offset simply add to the screen-pixel pan.
     */
    const writeTransform = () => {
      imgEl.style.transform = `translate(${panX + swipeOffset}px, ${panY + dismissOffset}px) scale(${scale})`;
      syncPannable();
    };

    /**
     * Native's `applyZoom`, which carries every zoom and pan write — wheel, pointer drag, key zoom, pinch, pinch-to-close and touch pan: clamp the pan and write, on the next frame, through a single slot. A burst of events costs one style write per frame, and the callback reads the live state, so a reset issued mid-frame is picked up rather than queued behind a stale write. The 1–10 zoom clamp lives in the callers, not here — pinch-to-close drives zoom down to 0.1 and must not be clamped back up. Scheduled and cancelled through `gestureWin`, never a bare global, which in a popout would schedule on the main window and silently no-op the cancel.
     */
    const scheduleTransform = () => {
      if (transformFrame) return;
      transformFrame = gestureWin.requestAnimationFrame(() => {
        transformFrame = 0;
        clampPan();
        writeTransform();
      });
    };

    /** Drops a pending `scheduleTransform` frame, which would otherwise land a stale transform on top of whatever takes the image over next. Native cancels its `applyZoom` frame at the same points. */
    const cancelScheduledTransform = () => {
      if (!transformFrame) return;
      gestureWin.cancelAnimationFrame(transformFrame);
      transformFrame = 0;
    };

    // Momentum state, per axis as native tracks it. A single magnitude plus an `atan2` direction cannot carry an exponential moving average: the average has to survive a change of direction mid-flick, and a scalar collapses that into a speed that never dips.
    let velocityX = 0;
    let velocityY = 0;
    /** Native's `lastMoveTime` — the timestamp the next velocity sample spans. */
    let lastMoveTime = 0;
    let momentumFrame = 0;

    /**
     * Native's `stopMomentum`. Cancelling the frame is only half of it: the velocities have to be zeroed too, because the moving average carries across events and would otherwise seed the next gesture's first samples with the previous flick.
     */
    const stopMomentum = () => {
      gestureWin.cancelAnimationFrame(momentumFrame);
      momentumFrame = 0;
      velocityX = 0;
      velocityY = 0;
    };

    /**
     * Native's `startMomentum` — a coast that integrates the release velocity and decays it on a half-life, replacing the previous linear ramp.
     */
    const startMomentum = () => {
      if (
        velocityX * velocityX + velocityY * velocityY <
        MOMENTUM_MIN_START_VELOCITY_SQ
      ) {
        return;
      }
      // Scoped to this coast rather than to the closure, so a fling that follows a long pause cannot integrate the gap between them
      let previousFrameTime: number | null = null;
      const momentumTick = (frameTime: number) => {
        const frameDt =
          previousFrameTime !== null
            ? frameTime - previousFrameTime
            : MOMENTUM_FIRST_FRAME_MS;
        previousFrameTime = frameTime;
        // Native integrates *before* decaying. The reverse order shortens every coast by roughly 5% and moves where it comes to rest, so the order is not cosmetic.
        panX += velocityX * frameDt;
        panY += velocityY * frameDt;
        const decay = Math.pow(0.5, frameDt / MOMENTUM_DECAY_HALF_LIFE_MS);
        velocityX *= decay;
        velocityY *= decay;
        // Written in place, as native's `clampPan` plus its inline transform write are: the coast already runs in a frame of its own
        clampPan();
        writeTransform();
        if (
          velocityX * velocityX + velocityY * velocityY <
          MOMENTUM_STOP_VELOCITY_SQ
        ) {
          stopMomentum();
        } else {
          momentumFrame = gestureWin.requestAnimationFrame(momentumTick);
        }
      };
      momentumFrame = gestureWin.requestAnimationFrame(momentumTick);
    };

    /**
     * Native's `applyPanMove` without its write: one sample of the per-axis moving average, then the pan step. Callers advance their own anchors and schedule the write.
     */
    const panBy = (deltaX: number, deltaY: number, dt: number) => {
      velocityX = emaVelocity(velocityX, deltaX, dt);
      velocityY = emaVelocity(velocityY, deltaY, dt);
      panX += deltaX;
      panY += deltaY;
    };

    /** Removes the outgoing image synchronously. `Animation.finish()` would not: it dispatches `finish` only at the next frame, after a close in the same call has already looked the image up, while `cancel()` queues no `finish` at all. */
    const settleSlide = () => {
      const slide = outgoingSlide;
      outgoingSlide = null;
      if (slide) {
        slide.animation.cancel();
        slide.wrapper.remove();
      }
    };

    // Arrow keys and swipes both navigate through here, and must drop zoom and pan — the load handler below refreshes bounds but deliberately preserves scale, so without this a navigated image would inherit the previous zoom
    resetTransform = () => {
      if (isDestroying) return;
      // A broken incoming image retries through here mid-slide, and the retry has to swap in with nothing still sliding over it
      settleSlide();
      // Settled rather than cancelled: a spring-back caught mid-flight would otherwise leave the chrome part-faded with nothing left to finish it
      tween.settle();
      stopMomentum();
      scale = 1;
      panX = 0;
      panY = 0;
      swipeOffset = 0;
      // A navigated image inherits no dismiss offset any more than a pan — nothing else writes it again until the next drag-down
      dismissOffset = 0;
      container.classList.remove('is-dismissing');
      // `slideHoldsPannable` is not cleared here: a running slide-in's completion clears it through the settle above, and the swipe commit navigating right now needs it kept
      clampPan();
      writeTransform();
    };

    // Stage 1 of every close runs this ahead of dropping the tween: the snapshot would otherwise answer the close's image lookup, and the close animation would measure an image the dropped slide-in left offset and part-faded. An exit animation owns the transform and the image's opacity until it destroys the clone, so it is left alone.
    finishSlide = () => {
      settleSlide();
      if (!isDestroying && (swipeOffset !== 0 || slideHoldsPannable)) {
        swipeOffset = 0;
        imgEl.style.removeProperty('opacity');
        slideHoldsPannable = false;
        writeTransform();
      }
    };

    // A new `src` (arrow navigation, the YouTube full-resolution swap) can lay out at a different size, so the pan must be re-clamped against the new bounds. Scale is deliberately preserved — `resetZoom` is what drops it.
    const onImageLoad = () => {
      if (isDestroying) return;
      clampPan();
      writeTransform();
    };

    // Touch tracking
    let prevTouch1: Touch | null = null;
    let prevTouch2: Touch | null = null;

    /**
     * Native's pan threshold state (`startSinglePointerGesture` / `handlePointerMove`). `panThresholdMet` is the single authority behind three gates: the pan stays put until the finger has travelled `PAN_THRESHOLD_PX`, momentum starts only for a gesture that armed, and a sub-threshold wiggle is still a tap — which is what the double-tap detection reads.
     */
    let gestureStartX = 0;
    let gestureStartY = 0;
    let panThresholdMet = false;

    /**
     * Native's gesture-arbitration flags.
     *
     * `isPanning` is armed **only** by a fresh single-pointer down at a zoom above 1x, and `startPinch` clears it for good — nothing re-arms it, which is why a finger left over from a pinch cannot pan until it is lifted and pressed again. Deleting the finger-promotion below would not reproduce that: promotion re-seeds `prevTouch1` from the survivor a frame later and panning simply resumes.
     *
     * `isPinching` is the two-finger latch. It gates the pinch branch so a third finger freezes the gesture outright, and survives a 3 -> 2 drop so the pinch resumes against its original anchor rather than re-capturing one.
     */
    let isPanning = false;
    let isPinching = false;
    let isSwipeGesture = false;
    let isDismissGesture = false;
    let isPinchToClose = false;

    /** Swipe and dismiss velocity tracking, per native's `applyGestureMove`. */
    let swipeVelocityX = 0;
    let swipePrevX = 0;
    let dismissVelocityY = 0;
    let dismissPrevY = 0;
    /** Native's `swipeMoveTime` — shared by the swipe and dismiss samplers. */
    let gestureMoveTime = 0;

    /** Double-tap detection state (`checkDoubleTap`). */
    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;

    // Pinch anchors. Native's `startPinch` captures these once, when the second finger lands, and every later frame is derived from them rather than from the previous frame — accumulating a per-frame ratio instead lets rounding drift the zoom over a long gesture and never returns to the starting zoom when the fingers do.
    let initialPinchDistance = 0;
    let initialPinchZoom = 1;
    let initialPinchCenterX = 0;
    let initialPinchCenterY = 0;
    let initialPinchPanX = 0;
    let initialPinchPanY = 0;

    /**
     * Native's touch-synthesis state, the inputs to its `MouseEvent` test: touches down, and when the last one lifted. Every touch type counts, as native's window listeners count Pencil touches too — which is what rejects a Pencil double-tap at the double-click handler.
     */
    let touchesDown = 0;
    let lastTouchEnd = Number.NEGATIVE_INFINITY;

    /** Pen pointers in contact. Tracked on the clone rather than the media box, so a pen lifting over the close button or the safe-area padding is still removed. */
    const penPointerIds = new Set<number>();
    /** Touch ids Chromium's compatibility events gave a pen. Chromium dispatches `pointerdown` before `touchstart` (measured), so an untyped touch starting while a pen pointer is down is that pen's. A finger landing while a pen is down on Chromium is taken for the pen until it lifts — an accepted edge. */
    const penTouchIds = new Set<number>();

    /**
     * Native's `applyZoomAnimated` (app.js:98303). The pan is clamped once, against the **target** zoom, and the animation then runs straight to it — re-clamping per frame would bend the path, since the bounds shrink with the intermediate scale. Line numbers read against Obsidian 1.14.2; re-resolve by string literal.
     */
    const applyZoomAnimated = (target: ViewerZoomTarget) => {
      // Native cancels its pending `applyZoom` frame here for the same reason: it would otherwise land a stale transform on top of the animation
      cancelScheduledTransform();
      const fromScale = scale;
      const fromPanX = panX;
      const fromPanY = panY;
      scale = target.scale;
      panX = target.panX;
      panY = target.panY;
      clampPan();
      const toScale = scale;
      const toPanX = panX;
      const toPanY = panY;
      tween.run(ZOOM_ANIM_DURATION_MS, (eased) => {
        scale = fromScale + (toScale - fromScale) * eased;
        panX = fromPanX + (toPanX - fromPanX) * eased;
        panY = fromPanY + (toPanY - fromPanY) * eased;
        writeTransform();
      });
    };

    /** Native's `applyDismissTransform`: follow the finger, fade the chrome. Written in place, as native writes it. */
    const applyDismissTransform = () => {
      writeTransform();
      setChromeOpacity(
        Math.max(
          DISMISS_CHROME_MIN_OPACITY,
          1 -
            dismissOffset /
              (DISMISS_FADE_HEIGHT_FRACTION * container.offsetHeight)
        )
      );
    };

    /**
     * Native's `resetDismissTransform`. Dropping `is-dismissing` here rather than at commit is what brings the titlebar back on a spring-back and leaves it hidden on the way out.
     */
    const resetDismissTransform = () => {
      container.classList.remove('is-dismissing');
      const fromOffset = dismissOffset;
      const fromOpacity = chromeOpacity;
      tween.run(
        DISMISS_SPRING_BACK_MS,
        (eased) => {
          dismissOffset = fromOffset * (1 - eased);
          writeTransform();
          setChromeOpacity(fromOpacity + (1 - fromOpacity) * eased);
        },
        clearChromeOpacity
      );
    };

    /** Native's `resetSwipeTransform`: a swipe that does not navigate eases back to center. */
    const resetSwipeTransform = () => {
      const fromOffset = swipeOffset;
      tween.run(SWIPE_SPRING_BACK_MS, (eased) => {
        swipeOffset = fromOffset * (1 - eased);
        writeTransform();
      });
    };

    /**
     * Native's `animateDismiss`. The slide target overshoots the bottom edge, and the duration scales with how much of that target the finger has already covered — the fraction divides by the slide target, not by the plain container height.
     */
    const animateDismiss = () => {
      isDestroying = true;
      cancelScheduledTransform();
      stopMomentum();
      const slideTarget = container.offsetHeight + EXIT_OVERSHOOT_PX;
      const duration = computeExitDurationMs(dismissOffset, slideTarget);
      const fromOffset = dismissOffset;
      const fromOpacity = chromeOpacity;
      tween.run(
        duration,
        (eased) => {
          dismissOffset = fromOffset + (slideTarget - fromOffset) * eased;
          writeTransform();
          setChromeOpacity(fromOpacity * (1 - eased));
        },
        () => onDismiss?.()
      );
    };

    /** Native's `commitDismiss`: either release test carries it. */
    const commitDismiss = (releaseY: number) => {
      const travelled = releaseY - gestureStartY;
      const flung = dismissVelocityY > DISMISS_COMMIT_VELOCITY;
      const far =
        travelled > DISMISS_COMMIT_HEIGHT_FRACTION * mediaEl.clientHeight;
      if (flung || far) animateDismiss();
      else resetDismissTransform();
    };

    /** Native's `commitHorizontalSwipe`, plus the slide `navigateMedia` runs for it: the outgoing image leaves on a snapshot while the live image, already swapped to the incoming one, slides in and fades up. */
    const commitHorizontalSwipe = (releaseX: number) => {
      const direction = decideSwipeCommit(
        releaseX - gestureStartX,
        swipeVelocityX,
        scale,
        mediaEl.clientWidth
      );
      // Native arms, tracks and springs back a swipe on a single image too, which is what a missing callback means here. Its reset leaves sibling slides running, so nothing is settled on this path.
      if (direction === 0 || !onSwipeNavigate) {
        resetSwipeTransform();
        return;
      }
      settleSlide();
      // Before navigating, whose zoom reset would otherwise drop `.is-pannable` while the outgoing zoom is still on screen
      slideHoldsPannable = true;

      // Built before navigating, which swaps `imgEl.src`. The snapshot keeps the outgoing zoom and pan while its wrapper carries the swipe offset, as native's wrapper does. Inside the media box, so the snapshot centres in the same box as the live image.
      const offset = swipeOffset;
      const wrapper = mediaEl.createDiv(VIEWER_SLIDE_CLASS);
      imgEl.before(wrapper);
      wrapper.style.transform = `translateX(${offset}px)`;
      const snapshot = imgEl.cloneNode(false) as HTMLImageElement;
      snapshot.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
      wrapper.appendChild(snapshot);

      const moved = onSwipeNavigate(direction);
      if (!moved) {
        wrapper.remove();
        slideHoldsPannable = false;
        syncPannable();
        resetSwipeTransform();
        return;
      }

      const width = mediaEl.offsetWidth;
      const exitDistance = width + EXIT_OVERSHOOT_PX;
      const exitTarget = direction === -1 ? exitDistance : -exitDistance;
      const animation = wrapper.animate(
        [
          { transform: `translateX(${offset}px)` },
          { transform: `translateX(${exitTarget}px)` },
        ],
        {
          duration: computeExitDurationMs(offset, exitDistance),
          easing: VIEWER_EASING_CSS,
        }
      );
      // Registered only now: the zoom reset inside `onSwipeNavigate` settles slides, and would destroy one registered before it
      const slide = { wrapper, animation };
      outgoingSlide = slide;
      // `onfinish` rather than the `finished` promise, which rejects with `AbortError` on the `cancel()` in `settleSlide`. The wrapper comes from the closure, never a query, because a later slide may own the slot by now.
      animation.onfinish = () => {
        wrapper.remove();
        if (outgoingSlide === slide) outgoingSlide = null;
      };

      // No opacity write ahead of the tween: its first tick runs before the next paint and writes 0 itself
      const from =
        (direction === -1 ? -1 : 1) * SLIDE_IN_OFFSET_FRACTION * width;
      tween.run(
        SLIDE_IN_MS,
        (eased) => {
          swipeOffset = from * (1 - eased);
          imgEl.style.opacity = String(eased);
          writeTransform();
        },
        () => {
          imgEl.style.removeProperty('opacity');
          swipeOffset = 0;
          slideHoldsPannable = false;
          syncPannable();
        }
      );
    };

    /** Native's `animatePinchClose`. */
    const animatePinchClose = () => {
      isDestroying = true;
      cancelScheduledTransform();
      stopMomentum();
      const fromScale = scale;
      const fromOpacity = chromeOpacity;
      tween.run(
        PINCH_CLOSE_EXIT_MS,
        (eased) => {
          scale = fromScale + (PINCH_CLOSE_EXIT_SCALE - fromScale) * eased;
          writeTransform();
          imgEl.style.opacity = String(1 - eased);
          setChromeOpacity(fromOpacity * (1 - eased));
        },
        () => onDismiss?.()
      );
    };

    /** Native's above-threshold branch of `endPinch`: back to 1x, chrome back. Native reaches it through `applyZoomAnimated`, which drops the pending frame first. */
    const springBackFromPinchClose = () => {
      cancelScheduledTransform();
      container.classList.remove('is-dismissing');
      const fromScale = scale;
      const fromOpacity = chromeOpacity;
      panX = 0;
      panY = 0;
      tween.run(
        PINCH_CLOSE_SPRING_BACK_MS,
        (eased) => {
          scale = fromScale + (1 - fromScale) * eased;
          writeTransform();
          setChromeOpacity(fromOpacity + (1 - fromOpacity) * eased);
        },
        clearChromeOpacity
      );
    };

    /** Native's `applyDoubleTapZoom`, reached from `checkDoubleTap` and the double-click alike, as native binds both to it. */
    const applyDoubleTapZoom = (clientX: number, clientY: number) => {
      applyZoomAnimated(
        computeDoubleTapZoomTarget(mediaEl, clientX, clientY, scale, panX, panY)
      );
    };

    /**
     * Native's `checkDoubleTap`. Each tap must have stayed inside its own movement budget, and the pair must be close in both time and space.
     */
    const checkDoubleTap = (
      clientX: number,
      clientY: number,
      timeStamp: number
    ) => {
      if (
        Math.abs(clientX - gestureStartX) >= DOUBLE_TAP_MAX_MOVE_PX ||
        Math.abs(clientY - gestureStartY) >= DOUBLE_TAP_MAX_MOVE_PX
      ) {
        return;
      }
      const sinceLastTap = timeStamp - lastTapTime;
      const fromLastTap = Math.hypot(clientX - lastTapX, clientY - lastTapY);
      if (
        sinceLastTap < DOUBLE_TAP_MAX_INTERVAL_MS &&
        fromLastTap < DOUBLE_TAP_MAX_DISTANCE_PX
      ) {
        // Cleared so a third tap starts a fresh pair rather than chaining
        lastTapTime = 0;
        applyDoubleTapZoom(clientX, clientY);
        return;
      }
      lastTapTime = timeStamp;
      lastTapX = clientX;
      lastTapY = clientY;
    };

    /** Native's `startSinglePointerGesture` — the only place panning arms. */
    const startSinglePointerGesture = (touch: Touch, timeStamp: number) => {
      gestureStartX = touch.clientX;
      gestureStartY = touch.clientY;
      isSwipeGesture = false;
      swipeVelocityX = 0;
      swipePrevX = touch.clientX;
      isDismissGesture = false;
      dismissVelocityY = 0;
      dismissPrevY = touch.clientY;
      gestureMoveTime = timeStamp;
      if (scale > 1) {
        isPanning = true;
        panThresholdMet = false;
      }
    };

    /** Takes every pinch anchor from one pair of touches. Distance and center are symmetric in the two, so their order — which carries no relation to the tracked slots — does not matter. */
    const capturePinchAnchor = (first: Touch, second: Touch) => {
      initialPinchDistance = Math.hypot(
        first.clientX - second.clientX,
        first.clientY - second.clientY
      );
      initialPinchZoom = scale;
      initialPinchCenterX = (first.clientX + second.clientX) / 2;
      initialPinchCenterY = (first.clientY + second.clientY) / 2;
      initialPinchPanX = panX;
      initialPinchPanY = panY;
    };

    /**
     * Native's `startPinch`. Captured eagerly, when the second finger lands, rather than on the first two-finger move frame: a third finger arriving before that frame freezes the gesture, and the anchor a later 3 -> 2 drop resumes against has to be the one from the original two-finger moment.
     */
    const startPinch = (touches: Touch[]) => {
      isPinching = true;
      isPanning = false;
      // Abandoned, not sprung back: native's wrapper keeps the swipe translate here, so `swipeOffset` stays with it
      isSwipeGesture = false;
      if (isDismissGesture) {
        isDismissGesture = false;
        resetDismissTransform();
      }
      capturePinchAnchor(touches[0], touches[1]);
    };

    /** Native's `endPinch`, run when the gesture drops below two fingers. */
    const endPinch = (touches: Touch[]) => {
      isPinching = false;
      if (isPinchToClose) {
        isPinchToClose = false;
        if (scale < PINCH_CLOSE_COMMIT_ZOOM) animatePinchClose();
        else springBackFromPinchClose();
        return;
      }
      // Native re-anchors the pan threshold on whichever finger a pinch leaves behind. Without it the anchor is still where the *first* finger landed — a place the pinch has usually left far behind, and one the promoted finger was never at — so the next move would jump by that stale distance. Panning itself stays disarmed: `isPanning` is not restored here, and only a fresh single-finger press can arm it again.
      const survivor = touches[0];
      if (touches.length === 1 && survivor) {
        gestureStartX = survivor.clientX;
        gestureStartY = survivor.clientY;
      }
    };

    /** Native's `resetGestureState`. Transforms are not its business. */
    const resetGestureState = () => {
      isPanning = false;
      panThresholdMet = false;
      isSwipeGesture = false;
      isDismissGesture = false;
      isPinching = false;
    };

    /**
     * Native's `detectGesture`. Only the vertical test is signed, so a drag-up arms nothing. The horizontal test comes first and short-circuits the vertical one even when it arms nothing itself, which is why it is a separate early return rather than a sibling branch.
     */
    const detectGesture = (deltaX: number, deltaY: number) => {
      if (isSwipeGesture || isDismissGesture) return;
      const horizontal = classifyHorizontalDrag(
        deltaX,
        deltaY,
        scale,
        panX,
        currentMaxPanX()
      );
      if (horizontal === 'swipe') {
        isSwipeGesture = true;
        isPanning = false;
        return;
      }
      if (horizontal === 'blocked') return;
      const travelX = Math.abs(deltaX);
      const travelY = Math.abs(deltaY);
      if (
        scale <= 1 &&
        deltaY > GESTURE_MIN_TRAVEL_PX &&
        travelY > DISMISS_AXIS_DOMINANCE * travelX
      ) {
        isDismissGesture = true;
        // Native's dismiss transform overwrites the swipe translate its wrapper can still carry from an abandoned swipe
        swipeOffset = 0;
        container.classList.add('is-dismissing');
      }
    };

    /**
     * The finger touches in a list. WebKit delivers Pencil contact as `stylus` touches alongside `pen` pointers (measured), and Chromium's compatibility touches for a pen carry no type at all, so those are recognised by the id `handleTouch` marked. Native keeps pen out of its touch path, and so does this: a pen takes the pointer route.
     */
    const fingerTouches = (list: TouchList): Touch[] =>
      Array.from(list).filter(
        (touch) =>
          (touch as TypedTouch).touchType !== 'stylus' &&
          !penTouchIds.has(touch.identifier)
      );

    /** The touch route proper, over finger touches only. */
    const routeTouch = (e: TouchEvent) => {
      const touches = fingerTouches(e.touches);
      const changed = fingerTouches(e.changedTouches);
      // Nothing a finger did: a pen's touches, which belong to the pointer route
      if (changed.length === 0) return;

      // An exit animation owns the transform and the chrome until it destroys the clone; nothing the user does may write over it
      if (isDestroying) return;

      if (e.type === 'touchstart') {
        // Native stops momentum on every touch pointerdown, and nowhere else in its touch path — a touch coast is only ever scheduled once the last finger lifts, so the next event that can reach it is a `touchstart`
        stopMomentum();
        // A zoom or spring-back still running owns the transform. Settled rather than cancelled so the new gesture starts from a coherent state, which is also where native stands: `applyZoomAnimated` writes its target into state immediately and animates only the paint.
        tween.settle();
        // Native's `handlePointerDown` dispatches on exactly one or two active pointers (app.js:97903-97906). A third arms nothing, which is what freezes every gesture while three fingers are down.
        if (touches.length === 1) {
          startSinglePointerGesture(touches[0], e.timeStamp);
        } else if (touches.length === 2) {
          startPinch(touches);
        }
      }
      // Spliced as touches are matched below, while the gates keep reading `touches`
      const unmatched = touches.slice();

      // Match existing touches by identifier
      let currTouch1: Touch | null = null;
      let currTouch2: Touch | null = null;
      for (const touch of unmatched) {
        if (prevTouch1 && touch.identifier === prevTouch1.identifier)
          currTouch1 = touch;
        if (prevTouch2 && touch.identifier === prevTouch2.identifier)
          currTouch2 = touch;
      }

      // If touch2 active but touch1 lifted → promote
      if (currTouch2 && !currTouch1) {
        prevTouch1 = prevTouch2;
        currTouch1 = currTouch2;
        prevTouch2 = null;
        currTouch2 = null;
      }

      // Assign remaining unmatched touches
      if (currTouch1) {
        const idx = unmatched.indexOf(currTouch1);
        if (idx !== -1) unmatched.splice(idx, 1);
      } else if (unmatched.length > 0) {
        currTouch1 = unmatched[0];
        unmatched.splice(0, 1);
      }
      if (currTouch2) {
        const idx = unmatched.indexOf(currTouch2);
        if (idx !== -1) unmatched.splice(idx, 1);
      } else if (unmatched.length > 0) {
        currTouch2 = unmatched[0];
        unmatched.splice(0, 1);
      }

      if (
        prevTouch1 &&
        currTouch1 &&
        prevTouch1.identifier === currTouch1.identifier
      ) {
        if (
          isPinching &&
          touches.length === 2 &&
          prevTouch2 &&
          currTouch2 &&
          prevTouch2.identifier === currTouch2.identifier
        ) {
          // Two-finger: pinch zoom anchored to the state `startPinch` captured. The exact-two gate is native's (`handlePointerMove`, app.js:97946) — a third finger stalls the pinch without disturbing its anchor.
          const rect = mediaEl.getBoundingClientRect();
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;

          // Two coincident touches give a zero anchor distance, and dividing by it yields NaN, which poisons `panX`/`scale` permanently: the resulting transform string is invalid, so the write silently no-ops and nothing recovers. Native bails on the same condition in `handlePinchMove` and never recovers; re-capturing once the fingers separate costs nothing and cannot mask a stale anchor, since a successful capture is non-zero by definition.
          if (initialPinchDistance === 0) {
            capturePinchAnchor(prevTouch1, prevTouch2);
          }

          if (initialPinchDistance > 0) {
            const currentDistance = Math.hypot(
              currTouch1.clientX - currTouch2.clientX,
              currTouch1.clientY - currTouch2.clientY
            );
            const ratio = currentDistance / initialPinchDistance;

            // Pinch-to-close, gated on the zoom captured at pinch **start**: a pinch begun while zoomed in clamps at 1x and can never enter it.
            if (initialPinchZoom <= 1 && ratio < 1) {
              isPinchToClose = true;
              container.classList.add('is-dismissing');
              // Unclamped: the close drives zoom below 1x on purpose
              scale = Math.max(PINCH_CLOSE_MIN_ZOOM, ratio);
              panX = 0;
              panY = 0;
              scheduleTransform();
              setChromeOpacity(
                Math.max(
                  DISMISS_CHROME_MIN_OPACITY,
                  (scale - PINCH_CLOSE_FADE_OFFSET) / PINCH_CLOSE_FADE_RANGE
                )
              );
            } else {
              // Spreading back out mid-gesture leaves close mode and falls through to the normal pinch below, chrome restored
              if (isPinchToClose) {
                isPinchToClose = false;
                container.classList.remove('is-dismissing');
                clearChromeOpacity();
              }
              const nextScale = clampZoom(initialPinchZoom * ratio);
              const midX = (currTouch1.clientX + currTouch2.clientX) / 2;
              const midY = (currTouch1.clientY + currTouch2.clientY) / 2;
              // The image point that sat under the starting pinch centre, in unscaled image space — it stays pinned under the moving centre
              const anchorX =
                (initialPinchCenterX - cx - initialPinchPanX) /
                initialPinchZoom;
              const anchorY =
                (initialPinchCenterY - cy - initialPinchPanY) /
                initialPinchZoom;
              panX = midX - cx - anchorX * nextScale;
              panY = midY - cy - anchorY * nextScale;
              scale = nextScale;
              scheduleTransform();
            }
          }
        } else if (touches.length === 1 && !isPinching) {
          // One-finger. Native runs detection first and then dispatches to exactly one of swipe, dismiss or pan (`applyGestureMove`).
          const deltaFromStartX = currTouch1.clientX - gestureStartX;
          const deltaFromStartY = currTouch1.clientY - gestureStartY;
          detectGesture(deltaFromStartX, deltaFromStartY);

          if (isSwipeGesture) {
            swipeVelocityX = emaVelocity(
              swipeVelocityX,
              currTouch1.clientX - swipePrevX,
              e.timeStamp - gestureMoveTime
            );
            swipePrevX = currTouch1.clientX;
            gestureMoveTime = e.timeStamp;
            swipeOffset = deltaFromStartX;
            // In place, as native's `applySwipeTransform` writes it
            writeTransform();
          } else if (isDismissGesture) {
            dismissVelocityY = emaVelocity(
              dismissVelocityY,
              currTouch1.clientY - dismissPrevY,
              e.timeStamp - gestureMoveTime
            );
            dismissPrevY = currTouch1.clientY;
            gestureMoveTime = e.timeStamp;
            // Clamped at zero so dragging back above the start rests at the origin rather than translating the image upward
            dismissOffset = Math.max(0, deltaFromStartY);
            applyDismissTransform();
          } else if (isPanning) {
            // Pan with momentum tracking. Screen pixels, with no scale division — native's `applyPanMove`.
            const armingNow =
              !panThresholdMet &&
              Math.hypot(deltaFromStartX, deltaFromStartY) >= PAN_THRESHOLD_PX;
            if (armingNow) {
              panThresholdMet = true;
              // Native re-anchors the clock here so the idle time spent below the threshold cannot dilute the first velocity sample. It also makes that sample's `dt` zero, which `panBy` skips outright.
              lastMoveTime = e.timeStamp;
            }
            if (panThresholdMet) {
              // On the arming frame the anchor is still the gesture start, so the whole threshold distance is applied in one step — native's `lastPointerX/Y`, which only advance inside `applyPanMove`. Trailing the finger by the threshold for the rest of the drag is what the alternative costs.
              const anchorX = armingNow ? gestureStartX : prevTouch1.clientX;
              const anchorY = armingNow ? gestureStartY : prevTouch1.clientY;
              panBy(
                currTouch1.clientX - anchorX,
                currTouch1.clientY - anchorY,
                e.timeStamp - lastMoveTime
              );
              lastMoveTime = e.timeStamp;
              scheduleTransform();
            }
          }
        }
      }

      prevTouch2 = currTouch2;
      prevTouch1 = currTouch1;

      // Re-arm the anchors the moment the gesture drops below two fingers, so the next pinch captures fresh state rather than the previous pinch's
      if (!prevTouch2) initialPinchDistance = 0;

      if (e.type === 'touchend' && isPinching && touches.length < 2) {
        endPinch(touches);
        // A committed pinch-to-close is already animating the clone away. Native still runs its release chain here, so a stray double-tap match would start a zoom that cancels the exit and strands the image viewer shrunken and faded — rare enough that native has never had to care, and cheap enough to rule out.
        if (isDestroying) return;
      }

      if (e.type === 'touchcancel') {
        // Native's `handlePointerCancel` (app.js:97974-97985) drops the pinch latch and, once the last finger is gone, undoes every transform the gesture applied. It leaves a pinch-to-close alone, which strands `is-dismissing`, a shrunken image and faded chrome when the system takes the gesture away mid-close — WebKit's long-press image drag, a sidebar swipe, an incoming call. Unwinding it here is a deliberate divergence. Line numbers read against Obsidian 1.14.2; re-resolve by string literal.
        if (touches.length < 2) isPinching = false;
        if (isPinchToClose) {
          isPinchToClose = false;
          springBackFromPinchClose();
        }
        if (touches.length === 0) {
          if (isSwipeGesture) resetSwipeTransform();
          if (isDismissGesture) resetDismissTransform();
          // Momentum is only ever scheduled on release, so a cancel must never start one — it stops whatever is already coasting instead
          stopMomentum();
          resetGestureState();
        }
        return;
      }

      if (touches.length === 0 && e.type === 'touchend') {
        // Native's release chain (`handlePointerUp`, app.js:97955-97972): a committed swipe wins, then a committed dismiss, and only a gesture that never armed a pan is eligible to be a tap.
        const armedPan = isPanning && panThresholdMet;
        const released = changed[0];
        if (isSwipeGesture) {
          commitHorizontalSwipe(released ? released.clientX : gestureStartX);
        } else if (isDismissGesture) {
          commitDismiss(released ? released.clientY : gestureStartY);
        } else if (!armedPan && released) {
          checkDoubleTap(released.clientX, released.clientY, e.timeStamp);
        }
        resetGestureState();
        // Native zeroes `swipeOffset`/`dismissOffset` here (app.js:97969-97970), but in this port both are the visual offset, owned from this point by what the branches above started — a spring-back walks either one home, the slide-in walks the swipe offset in, and the exit slides the dismiss offset off screen — so zeroing them outright would fight those animations.
        if (armedPan && scale > 1) startMomentum();
      }
    };

    /** The touch listener: marks pen touches, routes, then forgets the ones that ended — around the route rather than inside it, so no early return can skip either end. */
    const handleTouch = (e: TouchEvent) => {
      // Before any filtering: an untyped touch has to be marked on the `touchstart` that introduces it, or the route takes it for a finger
      if (e.type === 'touchstart' && penPointerIds.size > 0) {
        for (const touch of Array.from(e.changedTouches)) {
          if ((touch as TypedTouch).touchType === undefined) {
            penTouchIds.add(touch.identifier);
          }
        }
      }
      routeTouch(e);
      // After the route, which still has to filter this event's ending touches
      if (e.type === 'touchend' || e.type === 'touchcancel') {
        for (const touch of Array.from(e.changedTouches)) {
          penTouchIds.delete(touch.identifier);
        }
      }
    };

    /** Counts touches of every type into native's touch-synthesis state. */
    const trackTouchCount = (e: TouchEvent) => {
      touchesDown = e.touches.length;
      if (e.type !== 'touchstart' && touchesDown === 0) {
        lastTouchEnd = performance.now();
      }
    };

    const trackPenPointer = (e: PointerEvent) => {
      if (e.pointerType !== 'pen') return;
      if (e.type === 'pointerdown') penPointerIds.add(e.pointerId);
      else penPointerIds.delete(e.pointerId);
    };

    // Native's three-branch wheel model (`handleWheelZoom`, app.js:97864): Ctrl/Cmd zooms about the cursor, a plain wheel pans once zoomed, and a plain wheel at 1x is ignored outright — not even preventDefault, so the page keeps its normal scroll. Native binds it to `.lightbox-content`, whose box the media box shares, with no target check, so the space around the image behaves the same as the image — and on every platform, so a mouse or trackpad on a tablet zooms too. Line numbers read against Obsidian 1.14.2; re-resolve by string literal.
    const wheelHandler = (e: WheelEvent) => {
      // An exit owns the state, and the settle below would end it early
      if (isDestroying) return;
      // A double-click zoom still running owns `scale`/`panX`/`panY`, so it has to reach its target before the wheel reads them
      tween.settle();
      // Trackpad pinch synthesises ctrlKey on every platform, so macOS pinch lands here too
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        let delta = e.deltaY;
        if (e.deltaMode === e.DOM_DELTA_LINE) delta *= WHEEL_DELTA_LINE_SCALE;
        else if (e.deltaMode === e.DOM_DELTA_PAGE)
          delta *= WHEEL_DELTA_PAGE_SCALE;

        let step = -delta / WHEEL_ZOOM_DIVISOR;
        // Trackpads emit fractional deltas; native doubles those on macOS only
        if (Platform.isMacOS && !Number.isInteger(e.deltaY)) step *= 2;

        const nextScale = clampZoom(scale + step);
        if (nextScale === scale) return;

        // Native's focal update, verbatim: the cursor offset from the media box centre stays fixed on screen while everything else scales around it
        const rect = mediaEl.getBoundingClientRect();
        const focalX = e.clientX - rect.left - rect.width / 2;
        const focalY = e.clientY - rect.top - rect.height / 2;
        const ratio = nextScale / scale;
        panX = (panX - focalX) * ratio + focalX;
        panY = (panY - focalY) * ratio + focalY;
        scale = nextScale;
        // Native drops the pan the moment zoom returns to 1x, so the image is never stranded off-screen at a zoom level that cannot pan it back
        if (scale <= 1) {
          panX = 0;
          panY = 0;
        }
        scheduleTransform();
        return;
      }

      if (scale <= 1) return;
      e.preventDefault();
      // Pan is in screen pixels, so native's flat multiplier applies as-is
      panX -= WHEEL_PAN_MULTIPLIER * e.deltaX;
      panY -= WHEEL_PAN_MULTIPLIER * e.deltaY;
      scheduleTransform();
    };

    // Native binds the double-click to the same `applyDoubleTapZoom` its double-tap uses (app.js:97467-97472), gated on the target being the active media element, on the event not being a mouse event synthesised from touch — a double-tap has already zoomed through the touch route, or is a Pencil's — and on the image viewer having been open for longer than a double-click interval, so the click that opened it cannot pair with the next one. Line numbers read against Obsidian 1.14.2; re-resolve by string literal.
    const onDoubleClick = (e: MouseEvent) => {
      if (e.target !== imgEl || isDestroying) return;
      if (
        isTouchSynthesizedMouseEvent(
          touchesDown,
          performance.now() - lastTouchEnd
        )
      ) {
        return;
      }
      if (Date.now() - viewerOpenTime < DOUBLE_CLICK_OPEN_GUARD_MS) return;
      applyDoubleTapZoom(e.clientX, e.clientY);
    };

    // The pointer route, native's `handleMouseDown` plus its drag helper (app.js:97909, 53306): every pointer that is not a finger — a mouse, a trackpad, a pen — drags a zoomed image, on every platform, as native routes `pen` to `handleMouseDown` too. The listeners live on `imgEl`, so only the image starts a drag, as native requires, and `setPointerCapture` retargets the rest of the stream to it: no document-level listener is needed. The capture also lands the post-drag click on the image rather than the backdrop (measured), which is why native's click swallow is not ported. Line numbers read against Obsidian 1.14.2; re-resolve by string literal.
    let activePointerId: number | null = null;
    let pointerDownX = 0;
    let pointerDownY = 0;
    let pointerDownTime = 0;
    let pointerDragStarted = false;
    let lastPointerX = 0;
    let lastPointerY = 0;

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || isDestroying) return;
      // Same reason as the wheel handler: the pointer must not pan against a transform an animation is still walking toward
      tween.settle();
      // Native's drag helper takes the primary pointer only, and `handleMouseDown` bails on other buttons and at 1x
      if (!(e.isPrimary && e.button === 0 && scale > 1)) return;
      stopMomentum();
      activePointerId = e.pointerId;
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
      pointerDownTime = e.timeStamp;
      pointerDragStarted = false;
      imgEl.setPointerCapture(e.pointerId);
    };

    // The listeners are permanently attached, so without the id gate merely hovering a zoomed image would pan it — a hovering pen's moves carry another pointer id and never match
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerId !== activePointerId) return;
      if (!pointerDragStarted) {
        // Below the threshold the press is still a click, which must neither pan nor flash the grabbing cursor
        if (
          Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY) <
          PAN_THRESHOLD_PX
        ) {
          return;
        }
        pointerDragStarted = true;
        setGrabbingCursor(true);
        // Native's `start` callback seeds the anchors from the press rather than from this move, so the whole threshold distance lands in this first step instead of the image trailing the pointer by it
        lastPointerX = pointerDownX;
        lastPointerY = pointerDownY;
        lastMoveTime = pointerDownTime;
      }
      panBy(
        e.clientX - lastPointerX,
        e.clientY - lastPointerY,
        e.timeStamp - lastMoveTime
      );
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      lastMoveTime = e.timeStamp;
      scheduleTransform();
    };

    /** Native's drag helper ending: a release coasts on the drag's velocity (`end`), a cancel only cleans up. */
    const endPointerDrag = (e: PointerEvent, coast: boolean) => {
      if (e.pointerId !== activePointerId) return;
      if (imgEl.hasPointerCapture(e.pointerId)) {
        imgEl.releasePointerCapture(e.pointerId);
      }
      activePointerId = null;
      if (!pointerDragStarted) return;
      pointerDragStarted = false;
      setGrabbingCursor(false);
      if (coast) startMomentum();
    };
    const onPointerUp = (e: PointerEvent) => endPointerDrag(e, true);
    const onPointerCancel = (e: PointerEvent) => endPointerDrag(e, false);

    stepZoom = (direction) => {
      if (isDestroying) return;
      // A double-click zoom or spring-back still running owns the state, so it lands before the step reads it
      tween.settle();
      const previousScale = scale;
      scale = computeKeyZoom(scale, direction);
      // Native drops the pan when the keys bring zoom back to 1x, as the wheel does
      if (scale <= 1 && previousScale > 1) {
        panX = 0;
        panY = 0;
      }
      scheduleTransform();
    };

    readCloseState = () => ({ zoom: scale, exiting: isDestroying });

    const listeners = new AbortController();
    // Armed before anything registers — a throw part-way through registration would otherwise make `cleanup()` skip teardown and leak the listeners already added
    detach = () => {
      cancelScheduledTransform();
      mediaEl.removeEventListener('wheel', wheelHandler, WHEEL_OPTIONS);
      listeners.abort();
      stopMomentum();
      // Dropped, never settled: teardown runs from the close path, and settling would re-enter `onDismiss` on an image viewer that is already closing
      tween.cancel();
      if (
        activePointerId !== null &&
        imgEl.hasPointerCapture(activePointerId)
      ) {
        imgEl.releasePointerCapture(activePointerId);
      }
      activePointerId = null;
      pointerDragStarted = false;
      // `pointerup` never fires once the image viewer is torn down mid-drag, and the clone stays mounted for the close animation, so the cursor would otherwise stay closed for those frames
      setGrabbingCursor(false);
    };
    attached = true;

    const { signal } = listeners;
    // The media box: wheel, double-click and touch, as native binds them. A touch starting on the close button or in the safe-area padding starts nothing, as in native. Touch is passive: nothing here cancels it, since `touch-action: none` already opts the overlay out of every default.
    mediaEl.addEventListener('wheel', wheelHandler, WHEEL_OPTIONS);
    mediaEl.addEventListener('dblclick', onDoubleClick, { signal });
    for (const type of [
      'touchstart',
      'touchmove',
      'touchend',
      'touchcancel',
    ] as const) {
      mediaEl.addEventListener(type, handleTouch, { passive: true, signal });
    }
    imgEl.addEventListener('pointerdown', onPointerDown, { signal });
    imgEl.addEventListener('pointermove', onPointerMove, { signal });
    imgEl.addEventListener('pointerup', onPointerUp, { signal });
    imgEl.addEventListener('pointercancel', onPointerCancel, { signal });
    imgEl.addEventListener('load', onImageLoad, { signal });
    // The clone, capture phase: the touch count and the pen ids must see every contact, one over the close button or in the padding included, before the media box's own listeners read them
    for (const type of ['touchstart', 'touchend', 'touchcancel'] as const) {
      container.addEventListener(type, trackTouchCount, {
        capture: true,
        passive: true,
        signal,
      });
    }
    for (const type of ['pointerdown', 'pointerup', 'pointercancel'] as const) {
      container.addEventListener(type, trackPenPointer, {
        capture: true,
        signal,
      });
    }
  }

  return {
    cleanup: () => {
      // Before `detach` drops the tween, which would strand a slide-in part-way
      finishSlide?.();
      detach?.();
    },
    resetZoom: () => resetTransform?.(),
    ensureGestures: () => {
      if (attached) return;
      // Only once the picture is complete: the image viewer never shows one partially, so before then there is nothing on screen to pan or zoom, and a failed picture (`complete` with `naturalWidth` 0) refuses too
      if (!(imgEl.complete && imgEl.naturalWidth > 0)) return;
      attachGestures();
    },
    zoomByStep: (direction) => stepZoom?.(direction),
    getCloseState: () => readCloseState?.() ?? IDLE_CLOSE_STATE,
  };
}
