/**
 * Gesture backends for the image viewer overlay: a hand-rolled desktop
 * wheel-zoom/pointer-pan implementation, and a native-style mobile touch
 * handler.
 *
 * Both backends write native's transform order — `translate(Ppx) scale(z)` —
 * so pan is in screen pixels throughout and native's pinch, pan and clamp
 * formulas port between them verbatim.
 */

import { Platform } from 'obsidian';

import {
  classifyHorizontalDrag,
  computeExitDurationMs,
  decideSwipeCommit,
  EXIT_OVERSHOOT_PX,
  GESTURE_MIN_TRAVEL_PX,
} from './viewer-navigation';
import type { OwnerWindow } from '../utils/owner-window';

/** Wheel event listener options (stored for proper cleanup) */
const WHEEL_OPTIONS: AddEventListenerOptions = { passive: false };

/**
 * Constants replicating the native lightbox's `handleWheelZoom`. Native
 * normalises `deltaY` by `deltaMode`, converts it to an **additive** zoom step,
 * and pans by a flat multiple of the raw delta once zoomed.
 */
const WHEEL_DELTA_LINE_SCALE = 40;
const WHEEL_DELTA_PAGE_SCALE = 800;
const WHEEL_ZOOM_DIVISOR = 150;
const WHEEL_PAN_MULTIPLIER = 1.5;
const VIEWER_MAX_ZOOM = 10;

/**
 * Pan and momentum constants, ported from the native lightbox's `applyPanMove`
 * and `startMomentum`. Velocities are screen px/ms — they derive from raw
 * client-coordinate deltas and integrate straight into the pan, which is in
 * screen pixels under native's transform order.
 */
const PAN_THRESHOLD_PX = 5;
/** Native weights the fresh sample and the running average equally. */
const VELOCITY_EMA_WEIGHT = 0.5;
/** Both thresholds are squared so no frame ever pays for a square root. */
const MOMENTUM_MIN_START_VELOCITY_SQ = 0.03 * 0.03;
const MOMENTUM_STOP_VELOCITY_SQ = (0.1 / 16) * (0.1 / 16);
const MOMENTUM_DECAY_HALF_LIFE_MS = 200;
/** The first frame has no previous timestamp to subtract, so it assumes 60Hz. */
const MOMENTUM_FIRST_FRAME_MS = 16;

/**
 * Double-tap and double-click zoom, from the native lightbox's `checkDoubleTap`
 * and `applyDoubleTapZoom`. The zoom is an absolute toggle rather than a step:
 * above 1x it returns to exactly 1x with the pan dropped, otherwise it goes to
 * exactly 2.5x — `VIEWER_MAX_ZOOM` never bounds it and the wheel's additive step
 * plays no part.
 */
const DOUBLE_TAP_ZOOM = 2.5;
const DOUBLE_TAP_MAX_INTERVAL_MS = 300;
const DOUBLE_TAP_MAX_DISTANCE_PX = 40;
/** Per-tap movement budget — beyond it the tap was a drag, and never a tap. */
const DOUBLE_TAP_MAX_MOVE_PX = 10;
/** Native's duration for every animated zoom transition (`applyZoomAnimated`). */
const ZOOM_ANIM_DURATION_MS = 250;
/**
 * Native refuses a double-click within this long of the viewer opening, so the
 * click that opened it cannot pair with the next one and immediately zoom it.
 */
const DOUBLE_CLICK_OPEN_GUARD_MS = 300;

/** The dismiss arm of native's `detectGesture`. It shares `GESTURE_MIN_TRAVEL_PX` with the swipe test in viewer-navigation.ts but needs less axis dominance, and it alone is signed — dismissal is downward-only. */
const DISMISS_AXIS_DOMINANCE = 1.5;

/**
 * Drag-down dismiss, from `applyDismissTransform`, `commitDismiss` and
 * `animateDismiss`. Release commits on either test; otherwise the image springs
 * back. The exit slides past the bottom edge and shortens with the distance the
 * finger already covered.
 */
const DISMISS_COMMIT_VELOCITY = 0.4;
const DISMISS_COMMIT_HEIGHT_FRACTION = 0.33;
const DISMISS_FADE_HEIGHT_FRACTION = 0.6;
/** Native never fades the chrome fully out while a finger is still down. */
const DISMISS_CHROME_MIN_OPACITY = 0.1;
const DISMISS_SPRING_BACK_MS = 200;

/** Swipe navigation, from `resetSwipeTransform` and the slide `navigateMedia` runs: the spring-back for a swipe that does not commit, and the incoming image's slide-in, which starts this fraction of the container width off center and fades up as it lands. */
const SWIPE_SPRING_BACK_MS = 200;
const SLIDE_IN_MS = 250;
const SLIDE_IN_OFFSET_FRACTION = 0.2;

/**
 * Pinch-to-close, from `handlePinchMove`'s close branch, `endPinch` and
 * `animatePinchClose`. The chrome fade is a straight line through zoom, floored
 * at the same minimum the drag-down dismiss uses.
 */
const PINCH_CLOSE_MIN_ZOOM = 0.1;
const PINCH_CLOSE_FADE_OFFSET = 0.3;
const PINCH_CLOSE_FADE_RANGE = 0.7;
const PINCH_CLOSE_COMMIT_ZOOM = 0.75;
const PINCH_CLOSE_EXIT_MS = 150;
const PINCH_CLOSE_EXIT_SCALE = 0.25;
const PINCH_CLOSE_SPRING_BACK_MS = 250;

/**
 * Native's easing for every viewer animation, `cubic-bezier(0.4, 0, 0.22, 1)`
 * (app.js:95127). Native animates through CSS transitions and gets the curve for
 * free; a rAF tween has to evaluate it, so the control points are split out.
 * Line numbers read against Obsidian 1.13.6; re-resolve by symbol.
 */
const VIEWER_EASE_X1 = 0.4;
const VIEWER_EASE_Y1 = 0;
const VIEWER_EASE_X2 = 0.22;
const VIEWER_EASE_Y2 = 1;
/** The same curve for WAAPI, which the swipe's outgoing image animates through because the incoming one holds the tween's single slot. */
const VIEWER_EASING_CSS = `cubic-bezier(${VIEWER_EASE_X1}, ${VIEWER_EASE_Y1}, ${VIEWER_EASE_X2}, ${VIEWER_EASE_Y2})`;
/** 12 bisections resolve the curve to ~1/4000 of its duration — under a frame. */
const VIEWER_EASE_STEPS = 12;

/** One axis of a unit cubic Bézier whose endpoints are fixed at 0 and 1. */
function unitBezier(t: number, p1: number, p2: number): number {
  const inverse = 1 - t;
  return 3 * inverse * inverse * t * p1 + 3 * inverse * t * t * p2 + t * t * t;
}

/**
 * Maps linear progress onto the native easing curve.
 *
 * The curve is parametric, so the parameter that produces the requested x has
 * to be found before y can be read off it. Bisection rather than
 * Newton-Raphson: the derivative approaches zero at both ends of this
 * particular curve, which is exactly where Newton diverges.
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
 * Native animates through CSS transitions on inline styles, which leaves its
 * `zoomLevel`/`panX`/`panY` at the target from the first frame while only the
 * paint lags. Driving the same numbers per frame keeps state and paint in step
 * instead, so a gesture that interrupts an animation reads a coherent transform
 * rather than one the compositor is still holding.
 *
 * `settle` exists for that interruption: it applies the end state and completes,
 * so no caller can strand a half-faded backdrop or a sub-1x zoom.
 */
interface ViewerTween {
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

  return {
    run(durationMs, frameCallback, doneCallback) {
      clear();
      onFrame = frameCallback;
      onDone = doneCallback ?? null;
      // Seeded from the first rAF timestamp rather than a clock read, so the
      // frame the animation is measured against is the one it paints in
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
        // Read and cleared before the callback runs: a completion that tears the
        // viewer down re-enters this tween's `cancel`
        const finish = onDone;
        onFrame = null;
        onDone = null;
        finish?.();
      };
      frameId = win.requestAnimationFrame(tick);
    },
    settle() {
      const step = onFrame;
      const finish = onDone;
      clear();
      step?.(1);
      finish?.();
    },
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
 * Native's `applyDoubleTapZoom` (app.js:96124), verbatim.
 *
 * Above 1x it is an absolute return to 1x with the pan dropped. Below it, the
 * image point under the tap is resolved in unscaled image space and then
 * **centred**: pan becomes `2.5 * -offset`, which lands that point at screen
 * offset zero — the container's centre — rather than keeping it under the
 * finger. Line numbers read against Obsidian 1.13.6; re-resolve by symbol.
 */
function computeDoubleTapZoomTarget(
  container: HTMLElement,
  clientX: number,
  clientY: number,
  scale: number,
  panX: number,
  panY: number
): ViewerZoomTarget {
  if (scale > 1) return { scale: 1, panX: 0, panY: 0 };
  const rect = container.getBoundingClientRect();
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

export type GestureMode = 'mobile' | 'desktop';

export interface ViewerGestureControls {
  cleanup: () => void;
  /** Drop zoom/pan instantly so a newly navigated image starts at 1x. */
  resetZoom: () => void;
  /** Attach gestures that initial load never got (first image was broken). */
  ensureGestures: () => void;
}

/**
 * Setup zoom and pan gestures for an image in the viewer
 * @param imgEl - The image element
 * @param container - The container element (overlay or embed)
 * @param mode - 'mobile' for touch devices, 'desktop' otherwise. The mode decides which
 *   backend attaches; they never coexist.
 * @param autoAttach - whether a backend may attach as soon as the image is ready. The viewer
 *   passes false so gestures land only once its open animation is done: a gesture writes
 *   `imgEl.style.transform`, which a running WAAPI animation outranks, so an early write would
 *   be swallowed and then jump into effect the moment the animation ends. The caller is then
 *   responsible for calling `ensureGestures()` on every path that finishes or skips the
 *   animation.
 * @param onDismiss - destroys the viewer. Drag-down dismiss and pinch-to-close animate the
 *   clone away themselves before calling it, so the caller must skip its own close
 *   animation — otherwise the shrink-back plays on top of the exit that just ran.
 * @param onSwipeNavigate - steps the viewer one image for a committed swipe (1 next, -1 previous) and returns whether it moved to another image. The mobile backend slides the outgoing image off only when it did; left out, every swipe springs back.
 */
export function setupImageViewerGestures(
  imgEl: HTMLImageElement,
  container: HTMLElement,
  mode: GestureMode,
  autoAttach = true,
  onDismiss?: () => void,
  onSwipeNavigate?: (direction: 1 | -1) => boolean
): ViewerGestureControls {
  const isMobileMode = mode === 'mobile';
  // Native's `openTime`, capturable here because this runs synchronously inside
  // the viewer's own open path. Only the desktop double-click guard reads it.
  const viewerOpenTime = Date.now();
  // Images are draggable by default, so this has to be written even though the
  // viewer never allows a drag: the overlay covers the whole window, leaving a
  // drag started on it nowhere to land. Set here rather than per backend
  // because neither attaches when the first image is broken.
  imgEl.draggable = false;
  let errorHandler: (() => void) | null = null;
  let initialLoadHandler: (() => void) | null = null;
  // The desktop backend keeps its transform state in `attachDesktopGestures`'s
  // closure; these bridges expose it to the returned controls, mirroring the
  // `mobileResetTransform` pattern below
  let desktopAttached = false;
  let desktopResetTransform: (() => void) | null = null;
  let desktopCleanup: (() => void) | null = null;
  let mobileTouchHandler: ((e: TouchEvent) => void) | null = null;
  let mobileAnimFrame = 0;
  let mobileLoadHandler: (() => void) | null = null;
  let mobileResetTransform: (() => void) | null = null;
  let mobileFinishSlide: (() => void) | null = null;
  // Bridge to whichever backend attached, so teardown can drop an in-flight
  // zoom/dismiss animation without either backend exposing its whole closure
  let cancelActiveTween: (() => void) | null = null;
  const gestureDoc = container.ownerDocument;
  const gestureWin = gestureDoc.defaultView ?? window;

  /**
   * Closed-fist cursor while a pointer drag pans the image.
   *
   * Native drives Obsidian's app-wide `is-grabbing` body class from its own pan
   * handler (app.js:95706), and its rule is
   * `body.is-grabbing *:not(.workspace-leaf-resize-handle)` (app.css:3244) — a
   * universal descendant selector, so every toggle invalidates style for the
   * entire document: measured 5.5ms on add and 5.3ms on remove at 60 cards
   * (~7,000 elements), i.e. a dropped frame at each end of every drag. It also
   * wakes the body-class MutationObserver in `style-settings.ts`, which then
   * bails.
   *
   * The clone covers the whole window, so scoping the same cursor to it is
   * visually identical while the selector can only match the clone's handful of
   * descendants.
   *
   * Line numbers read against Obsidian 1.13.6; re-resolve by symbol.
   */
  const setGrabbingCursor = (grabbing: boolean): void => {
    container.classList.toggle('is-grabbing', grabbing);
  };

  /**
   * Desktop gesture backend — wheel zoom/pan plus pointer-drag panning, written
   * against native's transform order: `translate(Ppx) scale(z)`, so the pan is
   * in **screen** pixels.
   */
  function attachDesktopGestures(): void {
    let scale = 1;
    let panX = 0;
    let panY = 0;
    let rafId = 0;
    let wasPannable = false;
    let activePointerId: number | null = null;
    let lastX = 0;
    let lastY = 0;

    const tween = createViewerTween(gestureWin);
    cancelActiveTween = () => tween.cancel();

    /**
     * Clamp against live dimensions, as native's `getMaxPanBounds` does. Caching
     * them would go stale: the container resizes on every window resize, which
     * fires no `load`. It would also buy nothing — `imgEl.offsetWidth` is read
     * in the same expression, and the clone's `contain: strict` keeps the read
     * cheap.
     */
    const clampDesktopPan = () => {
      const maxPanX = Math.max(
        0,
        (imgEl.offsetWidth * scale - container.offsetWidth) / 2
      );
      const maxPanY = Math.max(
        0,
        (imgEl.offsetHeight * scale - container.offsetHeight) / 2
      );
      panX = Math.max(-maxPanX, Math.min(maxPanX, panX));
      panY = Math.max(-maxPanY, Math.min(maxPanY, panY));
    };

    const writeDesktopTransform = () => {
      imgEl.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;

      // Guarded like the mobile backend's `syncPannable` — this runs every
      // gesture frame and the container has `contain: strict`, so a needless
      // class write would invalidate style on each one
      const pannable = scale > 1;
      if (pannable !== wasPannable) {
        wasPannable = pannable;
        container.classList.toggle('is-pannable', pannable);
      }
    };

    /**
     * Commit the pending transform on the next frame. Native coalesces the same
     * way (`applyZoom`), and a single-slot guard keeps a burst of wheel or
     * pointer events to one write per frame.
     */
    const applyDesktopTransform = () => {
      if (rafId) return;
      rafId = gestureWin.requestAnimationFrame(() => {
        rafId = 0;
        clampDesktopPan();
        writeDesktopTransform();
      });
    };

    /**
     * Native's `applyZoomAnimated` (app.js:96100). The pan is clamped once,
     * against the **target** zoom, and the animation then runs straight to it —
     * re-clamping per frame would bend the path, since the bounds shrink with
     * the intermediate scale. Line numbers read against Obsidian 1.13.6;
     * re-resolve by symbol.
     */
    const applyDesktopZoomAnimated = (target: ViewerZoomTarget) => {
      // Native cancels its pending `applyZoom` frame here for the same reason:
      // it would otherwise land a stale transform on top of the animation
      if (rafId) {
        gestureWin.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      const fromScale = scale;
      const fromPanX = panX;
      const fromPanY = panY;
      scale = target.scale;
      panX = target.panX;
      panY = target.panY;
      clampDesktopPan();
      const toScale = scale;
      const toPanX = panX;
      const toPanY = panY;
      tween.run(ZOOM_ANIM_DURATION_MS, (eased) => {
        scale = fromScale + (toScale - fromScale) * eased;
        panX = fromPanX + (toPanX - fromPanX) * eased;
        panY = fromPanY + (toPanY - fromPanY) * eased;
        writeDesktopTransform();
      });
    };

    desktopResetTransform = () => {
      tween.cancel();
      scale = 1;
      panX = 0;
      panY = 0;
      applyDesktopTransform();
    };

    const pointerController = new AbortController();

    // Native's three-branch wheel model (`handleWheelZoom`, app.js:95656):
    // Ctrl/Cmd zooms about the cursor, a plain wheel pans once zoomed, and a
    // plain wheel at 1x is ignored outright — not even preventDefault, so the
    // page keeps its normal scroll. Native binds this to the whole viewer with
    // no target check, so hovering the backdrop behaves the same as the image.
    // Line numbers read against Obsidian 1.13.6; re-resolve by symbol.
    const wheelHandler = (e: WheelEvent) => {
      // A double-click zoom still running owns `scale`/`panX`/`panY`, so it has
      // to reach its target before the wheel reads them
      tween.settle();
      // Trackpad pinch synthesises ctrlKey on every platform, so macOS pinch
      // lands here too
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        let delta = e.deltaY;
        if (e.deltaMode === e.DOM_DELTA_LINE) delta *= WHEEL_DELTA_LINE_SCALE;
        else if (e.deltaMode === e.DOM_DELTA_PAGE)
          delta *= WHEEL_DELTA_PAGE_SCALE;

        let step = -delta / WHEEL_ZOOM_DIVISOR;
        // Trackpads emit fractional deltas; native doubles those on macOS only
        if (Platform.isMacOS && !Number.isInteger(e.deltaY)) step *= 2;

        const nextScale = Math.min(VIEWER_MAX_ZOOM, Math.max(1, scale + step));
        if (nextScale === scale) return;

        // Native's focal update, verbatim: the cursor offset from the container
        // centre stays fixed on screen while everything else scales around it
        const rect = container.getBoundingClientRect();
        const focalX = e.clientX - rect.left - rect.width / 2;
        const focalY = e.clientY - rect.top - rect.height / 2;
        const ratio = nextScale / scale;
        panX = (panX - focalX) * ratio + focalX;
        panY = (panY - focalY) * ratio + focalY;
        scale = nextScale;
        // Native drops the pan the moment zoom returns to 1x, so the image is
        // never stranded off-screen at a zoom level that cannot pan it back
        if (scale <= 1) {
          panX = 0;
          panY = 0;
        }
        applyDesktopTransform();
        return;
      }

      if (scale <= 1) return;
      e.preventDefault();
      // Pan is in screen pixels, so native's flat multiplier applies as-is
      panX -= WHEEL_PAN_MULTIPLIER * e.deltaX;
      panY -= WHEEL_PAN_MULTIPLIER * e.deltaY;
      applyDesktopTransform();
    };
    container.addEventListener('wheel', wheelHandler, WHEEL_OPTIONS);

    // Armed the moment anything is registered — a throw further down would
    // otherwise make `cleanup()` skip desktop teardown and leak the wheel
    // listener
    desktopAttached = true;
    desktopCleanup = () => {
      container.removeEventListener('wheel', wheelHandler, WHEEL_OPTIONS);
      pointerController.abort();
      tween.cancel();
      if (rafId) {
        gestureWin.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    // All four listeners live on `imgEl`: `setPointerCapture` retargets the
    // stream to the capture element, so document-level listeners are
    // unnecessary and container-level ones would never fire.
    const onPointerDown = (e: PointerEvent) => {
      // Same reason as the wheel handler: the pointer must not pan against a
      // transform an animation is still walking toward
      tween.settle();
      // Native's `handleMouseDown` bails on non-primary buttons and at 1x
      if (e.button !== 0 || scale <= 1) return;
      activePointerId = e.pointerId;
      lastX = e.clientX;
      lastY = e.clientY;
      imgEl.setPointerCapture(e.pointerId);
      setGrabbingCursor(true);
    };

    // The listeners are permanently attached, so without the id gate merely
    // hovering a zoomed image would pan it
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerId !== activePointerId) return;
      panX += e.clientX - lastX;
      panY += e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      applyDesktopTransform();
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerId !== activePointerId) return;
      if (imgEl.hasPointerCapture(e.pointerId)) {
        imgEl.releasePointerCapture(e.pointerId);
      }
      activePointerId = null;
      setGrabbingCursor(false);
    };

    const pointerOptions = { signal: pointerController.signal };
    imgEl.addEventListener('pointerdown', onPointerDown, pointerOptions);
    imgEl.addEventListener('pointermove', onPointerMove, pointerOptions);
    imgEl.addEventListener('pointerup', onPointerUp, pointerOptions);
    imgEl.addEventListener('pointercancel', onPointerUp, pointerOptions);

    // Native binds the double-click to the same `applyDoubleTapZoom` its
    // double-tap uses (app.js:95264-95269), gated on the target being the active
    // media element and on the viewer having been open for longer than a
    // double-click interval — otherwise the click that opened it could pair with
    // the next one. Its third gate, `jv(e)`, rejects mouse events synthesised
    // from touch; it is deliberately not ported, because it exists to stop a
    // touch double-tap reaching this handler *as well as* native's own touch
    // path, and the desktop backend here has no touch path of its own.
    // Line numbers read against Obsidian 1.13.6; re-resolve by symbol.
    const onDoubleClick = (e: MouseEvent) => {
      if (e.target !== imgEl) return;
      if (Date.now() - viewerOpenTime < DOUBLE_CLICK_OPEN_GUARD_MS) return;
      applyDesktopZoomAnimated(
        computeDoubleTapZoomTarget(
          container,
          e.clientX,
          e.clientY,
          scale,
          panX,
          panY
        )
      );
    };
    container.addEventListener('dblclick', onDoubleClick, pointerOptions);
  }

  /**
   * Native mobile touch handler — behavior modeled after Obsidian's built-in `mobile-image-viewer`.
   * Direct touch events with focal-point pinch zoom and momentum. Writes
   * native's transform order (`translate(Ppx) scale(z)`), the same as the
   * desktop backend above, so its pan is in screen pixels too.
   */
  function attachMobileGestures(): void {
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
     * Latched the moment an exit animation starts. The clone is on its way out
     * from then on, so every entry point below has to go dead — a touch, a
     * `load` or a zoom reset arriving mid-exit would otherwise fight the
     * animation for the transform it is writing.
     */
    let isDestroying = false;

    const tween = createViewerTween(gestureWin);
    cancelActiveTween = () => tween.cancel();

    // Chrome the dismiss gestures fade by hand, as native fades its own `bgEl`
    // and `closeButtonEl`. The titlebar is CSS-driven off `.is-dismissing` in
    // both. Queried once: the viewer builds all three before it wires gestures.
    const backdropEl = container.querySelector<HTMLElement>(
      '.dynamic-views-viewer-backdrop'
    );
    const closeButtonEl = container.querySelector<HTMLElement>(
      '.dynamic-views-viewer-close'
    );
    /**
     * Tracked so an animation can start its fade from wherever the finger left
     * it, which is what native's `style.opacity || "1"` reads recover.
     */
    let chromeOpacity = 1;
    /** Per-frame finger-tracked values — the one thing inline styles are for. */
    const setChromeOpacity = (opacity: number): void => {
      chromeOpacity = opacity;
      const value = String(opacity);
      if (backdropEl) backdropEl.style.opacity = value;
      if (closeButtonEl) closeButtonEl.style.opacity = value;
    };
    const clearChromeOpacity = (): void => {
      chromeOpacity = 1;
      backdropEl?.style.removeProperty('opacity');
      closeButtonEl?.style.removeProperty('opacity');
    };

    // Mirrors the desktop backend's `.is-pannable` toggle so the zoom-dependent
    // styling (titlebar hide) works on touch too. Guarded — writeTransform runs every
    // gesture frame, and the container has `contain: strict`, so a needless
    // class write would invalidate style on each one.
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
      Math.max(0, (imgEl.offsetWidth * scale - container.offsetWidth) / 2);

    /**
     * Native's `clampPan` against its live `getMaxPanBounds`. The dimensions are
     * deliberately not cached: the container resizes without a `load` event on
     * rotation and on split view, so a cached size would strand the pan.
     */
    const clampPan = () => {
      const maxPanX = currentMaxPanX();
      const maxPanY = Math.max(
        0,
        (imgEl.offsetHeight * scale - container.offsetHeight) / 2
      );
      panX = Math.max(-maxPanX, Math.min(maxPanX, panX));
      panY = Math.max(-maxPanY, Math.min(maxPanY, panY));
    };

    /**
     * The single transform write, in native's order (`applyZoom`).
     *
     * Native puts the swipe and dismiss translates on a wrapper element and the zoom on the
     * image inside it. The clone has no such wrapper, and translating the clone
     * would drag the backdrop along with the image, so the two are composed here
     * instead: `translate(P) scale(z)` applies the translate in the parent's
     * untransformed space, which is what makes a screen-pixel swipe or dismiss offset
     * simply add to the screen-pixel pan.
     */
    const writeTransform = () => {
      imgEl.style.transform = `translate(${panX + swipeOffset}px, ${panY + dismissOffset}px) scale(${scale})`;
      syncPannable();
    };

    /**
     * Native's `applyZoom`: clamp the pan, write. The 1–10 zoom clamp lives in
     * its callers, not here — pinch-to-close drives zoom down to 0.1 and must
     * not be clamped back up.
     */
    const applyZoom = () => {
      clampPan();
      writeTransform();
    };

    /** Every path that must also honour the zoom range. */
    const applyTransform = () => {
      scale = Math.max(1, Math.min(VIEWER_MAX_ZOOM, scale));
      applyZoom();
    };

    // Momentum state, per axis as native tracks it. A single magnitude plus an
    // `atan2` direction cannot carry an exponential moving average: the average
    // has to survive a change of direction mid-flick, and a scalar collapses
    // that into a speed that never dips.
    let velocityX = 0;
    let velocityY = 0;
    /** Native's `lastMoveTime` — the timestamp the next velocity sample spans. */
    let lastMoveTime = 0;

    /**
     * Native's `stopMomentum`. Cancelling the frame is only half of it: the
     * velocities have to be zeroed too, because the moving average carries
     * across events and would otherwise seed the next gesture's first samples
     * with the previous flick.
     */
    const stopMomentum = () => {
      gestureWin.cancelAnimationFrame(mobileAnimFrame);
      mobileAnimFrame = 0;
      velocityX = 0;
      velocityY = 0;
    };

    /**
     * Native's `startMomentum` — a coast that integrates the release velocity
     * and decays it on a half-life, replacing the previous linear ramp.
     */
    const startMomentum = () => {
      if (
        velocityX * velocityX + velocityY * velocityY <
        MOMENTUM_MIN_START_VELOCITY_SQ
      ) {
        return;
      }
      // Scoped to this coast rather than to the closure, so a fling that
      // follows a long pause cannot integrate the gap between them
      let previousFrameTime: number | null = null;
      const momentumTick = (frameTime: number) => {
        const frameDt =
          previousFrameTime !== null
            ? frameTime - previousFrameTime
            : MOMENTUM_FIRST_FRAME_MS;
        previousFrameTime = frameTime;
        // Native integrates *before* decaying. The reverse order shortens every
        // coast by roughly 5% and moves where it comes to rest, so the order is
        // not cosmetic.
        panX += velocityX * frameDt;
        panY += velocityY * frameDt;
        const decay = Math.pow(0.5, frameDt / MOMENTUM_DECAY_HALF_LIFE_MS);
        velocityX *= decay;
        velocityY *= decay;
        // Clamps and writes the transform, which is what native's `clampPan`
        // plus its inline transform write do at this point in the frame
        applyTransform();
        if (
          velocityX * velocityX + velocityY * velocityY <
          MOMENTUM_STOP_VELOCITY_SQ
        ) {
          stopMomentum();
        } else {
          mobileAnimFrame = gestureWin.requestAnimationFrame(momentumTick);
        }
      };
      mobileAnimFrame = gestureWin.requestAnimationFrame(momentumTick);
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

    // Arrow keys and swipes both navigate through here, and must drop zoom/pan on the mobile backend too — the load handler below refreshes bounds but deliberately preserves scale, so without this a navigated image would inherit the previous zoom
    mobileResetTransform = () => {
      if (isDestroying) return;
      // A broken incoming image retries through here mid-slide, and the retry has to swap in with nothing still sliding over it
      settleSlide();
      // Settled rather than cancelled: a spring-back caught mid-flight would
      // otherwise leave the chrome part-faded with nothing left to finish it
      tween.settle();
      stopMomentum();
      scale = 1;
      panX = 0;
      panY = 0;
      swipeOffset = 0;
      // `slideHoldsPannable` is not cleared here: a running slide-in's completion clears it through the settle above, and the swipe commit navigating right now needs it kept
      applyTransform();
    };

    // Stage 1 of every close runs this ahead of dropping the tween: the snapshot would otherwise answer the close's image lookup, and the close animation would measure an image the dropped slide-in left offset and part-faded. An exit animation owns the transform and the image's opacity until it destroys the clone, so it is left alone.
    mobileFinishSlide = () => {
      settleSlide();
      if (!isDestroying && (swipeOffset !== 0 || slideHoldsPannable)) {
        swipeOffset = 0;
        imgEl.style.removeProperty('opacity');
        slideHoldsPannable = false;
        writeTransform();
      }
    };

    // A new `src` (arrow navigation, blob swap) can lay out at a different
    // size, so the pan must be re-clamped against the new bounds. Scale is
    // deliberately preserved — `resetZoom` is what drops it.
    mobileLoadHandler = () => {
      if (isDestroying) return;
      applyTransform();
    };
    imgEl.addEventListener('load', mobileLoadHandler);

    // Touch tracking
    let prevTouch1: Touch | null = null;
    let prevTouch2: Touch | null = null;

    /**
     * Native's pan threshold state (`startSinglePointerGesture` /
     * `handlePointerMove`). `panThresholdMet` is the single authority behind
     * three gates: the pan stays put until the finger has travelled
     * `PAN_THRESHOLD_PX`, momentum starts only for a gesture that armed, and a
     * sub-threshold wiggle is still a tap — which is what the double-tap
     * detection reads.
     */
    let gestureStartX = 0;
    let gestureStartY = 0;
    let panThresholdMet = false;

    /**
     * Native's gesture-arbitration flags.
     *
     * `isPanning` is armed **only** by a fresh single-pointer down at a zoom
     * above 1x, and `startPinch` clears it for good — nothing re-arms it, which
     * is why a finger left over from a pinch cannot pan until it is lifted and
     * pressed again. Deleting the finger-promotion below would not reproduce
     * that: promotion re-seeds `prevTouch1` from the survivor a frame later and
     * panning simply resumes.
     *
     * `isPinching` is the two-finger latch. It gates the pinch branch so a third
     * finger freezes the gesture outright, and survives a 3 -> 2 drop so the
     * pinch resumes against its original anchor rather than re-capturing one.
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

    // Pinch anchors. Native's `startPinch` captures these once, when the second
    // finger lands, and every later frame is derived from them rather than from
    // the previous frame — accumulating a per-frame ratio instead lets rounding
    // drift the zoom over a long gesture and never returns to the starting zoom
    // when the fingers do.
    let initialPinchDistance = 0;
    let initialPinchZoom = 1;
    let initialPinchCenterX = 0;
    let initialPinchCenterY = 0;
    let initialPinchPanX = 0;
    let initialPinchPanY = 0;

    /**
     * Native's `applyZoomAnimated` (app.js:96100). The pan is clamped once,
     * against the **target** zoom, and the animation then runs straight to it —
     * re-clamping per frame would bend the path, since the bounds shrink with
     * the intermediate scale. Line numbers read against Obsidian 1.13.6;
     * re-resolve by symbol.
     */
    const applyZoomAnimated = (target: ViewerZoomTarget) => {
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

    /** Native's `applyDismissTransform`: follow the finger, fade the chrome. */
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
     * Native's `resetDismissTransform`. Dropping `is-dismissing` here rather
     * than at commit is what brings the titlebar back on a spring-back and
     * leaves it hidden on the way out.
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
     * Native's `animateDismiss`. The slide target overshoots the bottom edge,
     * and the duration scales with how much of that target the finger has
     * already covered — the fraction divides by the slide target, not by the
     * plain container height.
     */
    const animateDismiss = () => {
      isDestroying = true;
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
        travelled > DISMISS_COMMIT_HEIGHT_FRACTION * container.clientHeight;
      if (flung || far) animateDismiss();
      else resetDismissTransform();
    };

    /** Native's `commitHorizontalSwipe`, plus the slide `navigateMedia` runs for it: the outgoing image leaves on a snapshot while the live image, already swapped to the incoming one, slides in and fades up. */
    const commitHorizontalSwipe = (releaseX: number) => {
      const direction = decideSwipeCommit(
        releaseX - gestureStartX,
        swipeVelocityX,
        scale,
        container.clientWidth
      );
      // Native arms, tracks and springs back a swipe on a single image too, which is what a missing callback means here. Its reset leaves sibling slides running, so nothing is settled on this path.
      if (direction === 0 || !onSwipeNavigate) {
        resetSwipeTransform();
        return;
      }
      settleSlide();
      // Before navigating, whose zoom reset would otherwise drop `.is-pannable` while the outgoing zoom is still on screen
      slideHoldsPannable = true;

      // Built before navigating, which swaps `imgEl.src`. The snapshot keeps the outgoing zoom and pan while its wrapper carries the swipe offset, as native's wrapper does.
      const offset = swipeOffset;
      const wrapper = container.createDiv('dynamic-views-viewer-slide');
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

      const width = container.offsetWidth;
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

    /** Native's above-threshold branch of `endPinch`: back to 1x, chrome back. */
    const springBackFromPinchClose = () => {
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

    /** Native's `applyDoubleTapZoom`, reached from `checkDoubleTap`. */
    const applyDoubleTapZoom = (clientX: number, clientY: number) => {
      applyZoomAnimated(
        computeDoubleTapZoomTarget(
          container,
          clientX,
          clientY,
          scale,
          panX,
          panY
        )
      );
    };

    /**
     * Native's `checkDoubleTap`. Each tap must have stayed inside its own
     * movement budget, and the pair must be close in both time and space.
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

    /**
     * Native's `startPinch`. Captured eagerly, when the second finger lands,
     * rather than on the first two-finger move frame: a third finger arriving
     * before that frame freezes the gesture, and the anchor a later 3 -> 2 drop
     * resumes against has to be the one from the original two-finger moment.
     */
    const startPinch = (e: TouchEvent) => {
      isPinching = true;
      isPanning = false;
      // Abandoned, not sprung back: native's wrapper keeps the swipe translate here, so `swipeOffset` stays with it
      isSwipeGesture = false;
      if (isDismissGesture) {
        isDismissGesture = false;
        resetDismissTransform();
      }
      const first = e.touches[0];
      const second = e.touches[1];
      // Both quantities are symmetric in the two touches, so the TouchList order
      // — which carries no relation to the tracked slots — does not matter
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

    /** Native's `endPinch`, run when the gesture drops below two fingers. */
    const endPinch = (e: TouchEvent) => {
      isPinching = false;
      if (isPinchToClose) {
        isPinchToClose = false;
        if (scale < PINCH_CLOSE_COMMIT_ZOOM) animatePinchClose();
        else springBackFromPinchClose();
        return;
      }
      // Native re-anchors the pan threshold on whichever finger a pinch leaves
      // behind. Without it the anchor is still where the *first* finger landed —
      // a place the pinch has usually left far behind, and one the promoted
      // finger was never at — so the next move would jump by that stale
      // distance. Panning itself stays disarmed: `isPanning` is not restored
      // here, and only a fresh single-finger press can arm it again.
      const survivor = e.touches[0];
      if (e.touches.length === 1 && survivor) {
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
     * Native's `detectGesture`. Only the vertical test is signed, so a drag-up
     * arms nothing. The horizontal test comes first and short-circuits the
     * vertical one even when it arms nothing itself, which is why it is a
     * separate early return rather than a sibling branch.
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

    const handleTouch = (e: TouchEvent) => {
      // An exit animation owns the transform and the chrome until it destroys
      // the clone; nothing the user does may write over it
      if (isDestroying) return;

      if (e.type === 'touchstart') {
        // Native stops momentum on every touch pointerdown, and nowhere else —
        // momentum is only ever scheduled once the last finger lifts, so the next
        // event that can reach a running coast is necessarily a `touchstart`
        stopMomentum();
        // A zoom or spring-back still running owns the transform. Settled rather
        // than cancelled so the new gesture starts from a coherent state, which
        // is also where native stands: `applyZoomAnimated` writes its target
        // into state immediately and animates only the paint.
        tween.settle();
        // Native's `handlePointerDown` dispatches on exactly one or two active
        // pointers (app.js:95700-95703). A third arms nothing, which is what
        // freezes every gesture while three fingers are down.
        if (e.touches.length === 1) {
          startSinglePointerGesture(e.touches[0], e.timeStamp);
        } else if (e.touches.length === 2) {
          startPinch(e);
        }
      }
      const touches = Array.from(e.touches);

      // Match existing touches by identifier
      let currTouch1: Touch | null = null;
      let currTouch2: Touch | null = null;
      for (const touch of touches) {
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
        const idx = touches.indexOf(currTouch1);
        if (idx !== -1) touches.splice(idx, 1);
      } else if (touches.length > 0) {
        currTouch1 = touches[0];
        touches.splice(0, 1);
      }
      if (currTouch2) {
        const idx = touches.indexOf(currTouch2);
        if (idx !== -1) touches.splice(idx, 1);
      } else if (touches.length > 0) {
        currTouch2 = touches[0];
        touches.splice(0, 1);
      }

      if (
        prevTouch1 &&
        currTouch1 &&
        prevTouch1.identifier === currTouch1.identifier
      ) {
        if (
          isPinching &&
          e.touches.length === 2 &&
          prevTouch2 &&
          currTouch2 &&
          prevTouch2.identifier === currTouch2.identifier
        ) {
          // Two-finger: pinch zoom anchored to the state `startPinch` captured.
          // The exact-two gate is native's (`handlePointerMove`, app.js:95738) —
          // a third finger stalls the pinch without disturbing its anchor.
          const rect = container.getBoundingClientRect();
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;

          // Two coincident touches give a zero anchor distance, and dividing by
          // it yields NaN, which poisons `panX`/`scale` permanently: the
          // resulting transform string is invalid, so the write silently no-ops
          // and nothing recovers. Native bails on the same condition in
          // `handlePinchMove` and never recovers; re-capturing once the fingers
          // separate costs nothing and cannot mask a stale anchor, since a
          // successful capture is non-zero by definition.
          if (initialPinchDistance === 0) {
            initialPinchDistance = Math.hypot(
              prevTouch1.clientX - prevTouch2.clientX,
              prevTouch1.clientY - prevTouch2.clientY
            );
            initialPinchZoom = scale;
            initialPinchCenterX = (prevTouch1.clientX + prevTouch2.clientX) / 2;
            initialPinchCenterY = (prevTouch1.clientY + prevTouch2.clientY) / 2;
            initialPinchPanX = panX;
            initialPinchPanY = panY;
          }

          if (initialPinchDistance > 0) {
            const currentDistance = Math.hypot(
              currTouch1.clientX - currTouch2.clientX,
              currTouch1.clientY - currTouch2.clientY
            );
            const ratio = currentDistance / initialPinchDistance;

            // Pinch-to-close, gated on the zoom captured at pinch **start**: a
            // pinch begun while zoomed in clamps at 1x and can never enter it.
            if (initialPinchZoom <= 1 && ratio < 1) {
              isPinchToClose = true;
              container.classList.add('is-dismissing');
              scale = Math.max(PINCH_CLOSE_MIN_ZOOM, ratio);
              panX = 0;
              panY = 0;
              applyZoom();
              setChromeOpacity(
                Math.max(
                  DISMISS_CHROME_MIN_OPACITY,
                  (scale - PINCH_CLOSE_FADE_OFFSET) / PINCH_CLOSE_FADE_RANGE
                )
              );
            } else {
              // Spreading back out mid-gesture leaves close mode and falls
              // through to the normal pinch below, chrome restored
              if (isPinchToClose) {
                isPinchToClose = false;
                container.classList.remove('is-dismissing');
                clearChromeOpacity();
              }
              const nextScale = Math.max(
                1,
                Math.min(VIEWER_MAX_ZOOM, initialPinchZoom * ratio)
              );
              const midX = (currTouch1.clientX + currTouch2.clientX) / 2;
              const midY = (currTouch1.clientY + currTouch2.clientY) / 2;
              // The image point that sat under the starting pinch centre, in
              // unscaled image space — it stays pinned under the moving centre
              const anchorX =
                (initialPinchCenterX - cx - initialPinchPanX) /
                initialPinchZoom;
              const anchorY =
                (initialPinchCenterY - cy - initialPinchPanY) /
                initialPinchZoom;
              panX = midX - cx - anchorX * nextScale;
              panY = midY - cy - anchorY * nextScale;
              scale = nextScale;
              applyTransform();
            }
          }
        } else if (e.touches.length === 1 && !isPinching) {
          // One-finger. Native runs detection first and then dispatches to
          // exactly one of swipe, dismiss or pan (`applyGestureMove`).
          const deltaFromStartX = currTouch1.clientX - gestureStartX;
          const deltaFromStartY = currTouch1.clientY - gestureStartY;
          detectGesture(deltaFromStartX, deltaFromStartY);

          if (isSwipeGesture) {
            const dt = e.timeStamp - gestureMoveTime;
            if (dt > 0) {
              swipeVelocityX =
                VELOCITY_EMA_WEIGHT * ((currTouch1.clientX - swipePrevX) / dt) +
                (1 - VELOCITY_EMA_WEIGHT) * swipeVelocityX;
            }
            swipePrevX = currTouch1.clientX;
            gestureMoveTime = e.timeStamp;
            swipeOffset = deltaFromStartX;
            writeTransform();
          } else if (isDismissGesture) {
            const dt = e.timeStamp - gestureMoveTime;
            if (dt > 0) {
              dismissVelocityY =
                VELOCITY_EMA_WEIGHT *
                  ((currTouch1.clientY - dismissPrevY) / dt) +
                (1 - VELOCITY_EMA_WEIGHT) * dismissVelocityY;
            }
            dismissPrevY = currTouch1.clientY;
            gestureMoveTime = e.timeStamp;
            // Clamped at zero so dragging back above the start rests at the
            // origin rather than translating the image upward
            dismissOffset = Math.max(0, deltaFromStartY);
            applyDismissTransform();
          } else if (isPanning) {
            // Pan with momentum tracking. Screen pixels, with no scale
            // division — native's `applyPanMove`.
            const armingNow =
              !panThresholdMet &&
              Math.hypot(deltaFromStartX, deltaFromStartY) >= PAN_THRESHOLD_PX;
            if (armingNow) {
              panThresholdMet = true;
              // Native re-anchors the clock here so the idle time spent below the
              // threshold cannot dilute the first velocity sample. It also makes
              // that sample's `dt` zero, which the guard below skips outright.
              lastMoveTime = e.timeStamp;
            }
            if (panThresholdMet) {
              // On the arming frame the anchor is still the gesture start, so the
              // whole threshold distance is applied in one step — native's
              // `lastPointerX/Y`, which only advance inside `applyPanMove`.
              // Trailing the finger by the threshold for the rest of the drag is
              // what the alternative costs.
              const anchorX = armingNow ? gestureStartX : prevTouch1.clientX;
              const anchorY = armingNow ? gestureStartY : prevTouch1.clientY;
              const deltaX = currTouch1.clientX - anchorX;
              const deltaY = currTouch1.clientY - anchorY;
              const dt = e.timeStamp - lastMoveTime;
              // Per-axis exponential moving average. A zero `dt` — two events in
              // the same tick, or the arming frame — leaves the average untouched
              // rather than dividing by zero.
              if (dt > 0) {
                velocityX =
                  VELOCITY_EMA_WEIGHT * (deltaX / dt) +
                  (1 - VELOCITY_EMA_WEIGHT) * velocityX;
                velocityY =
                  VELOCITY_EMA_WEIGHT * (deltaY / dt) +
                  (1 - VELOCITY_EMA_WEIGHT) * velocityY;
              }
              panX += deltaX;
              panY += deltaY;
              lastMoveTime = e.timeStamp;
              applyTransform();
            }
          }
        }
      }

      prevTouch2 = currTouch2;
      prevTouch1 = currTouch1;

      // Re-arm the anchors the moment the gesture drops below two fingers, so
      // the next pinch captures fresh state rather than the previous pinch's
      if (!prevTouch2) initialPinchDistance = 0;

      if (e.type === 'touchend' && isPinching && e.touches.length < 2) {
        endPinch(e);
        // A committed pinch-to-close is already animating the clone away. Native
        // still runs its release chain here, so a stray double-tap match would
        // start a zoom that cancels the exit and strands the viewer shrunken and
        // faded — rare enough that native has never had to care, and cheap
        // enough to rule out.
        if (isDestroying) return;
      }

      if (e.type === 'touchcancel') {
        // Native's `handlePointerCancel` (app.js:95766-95776) drops the pinch
        // latch and, once the last finger is gone, undoes every transform the
        // gesture applied. It leaves a pinch-to-close alone, which strands
        // `is-dismissing`, a shrunken image and faded chrome when the system
        // takes the gesture away mid-close — WebKit's long-press image drag, a
        // sidebar swipe, an incoming call. Unwinding it here is a deliberate
        // divergence. Line numbers read against Obsidian 1.13.6; re-resolve by
        // symbol.
        if (e.touches.length < 2) isPinching = false;
        if (isPinchToClose) {
          isPinchToClose = false;
          springBackFromPinchClose();
        }
        if (e.touches.length === 0) {
          if (isSwipeGesture) resetSwipeTransform();
          if (isDismissGesture) resetDismissTransform();
          // Momentum is only ever scheduled on release, so a cancel must never
          // start one — it stops whatever is already coasting instead
          stopMomentum();
          resetGestureState();
        }
        return;
      }

      if (e.touches.length === 0 && e.type === 'touchend') {
        // Native's release chain (`handlePointerUp`, app.js:95753-95763): a
        // committed swipe wins, then a committed dismiss, and only a gesture
        // that never armed a pan is eligible to be a tap.
        const armedPan = isPanning && panThresholdMet;
        const released = e.changedTouches[0];
        if (isSwipeGesture) {
          commitHorizontalSwipe(released ? released.clientX : gestureStartX);
        } else if (isDismissGesture) {
          commitDismiss(released ? released.clientY : gestureStartY);
        } else if (!armedPan && released) {
          checkDoubleTap(released.clientX, released.clientY, e.timeStamp);
        }
        resetGestureState();
        // Native zeroes `swipeOffset`/`dismissOffset` here (app.js:95760-95762), but in this port both are the visual offset, owned from this point by what the branches above started — a spring-back walks either one home, the slide-in walks the swipe offset in, and the exit slides the dismiss offset off screen — so zeroing them outright would fight those animations.
        if (armedPan && scale > 1) startMomentum();
      }
    };

    // Store ref at outer scope for cleanup access
    mobileTouchHandler = handleTouch;

    container.addEventListener('touchstart', handleTouch, { passive: true });
    container.addEventListener('touchend', handleTouch, { passive: true });
    container.addEventListener('touchmove', handleTouch, { passive: true });
    container.addEventListener('touchcancel', handleTouch, { passive: true });
  }

  // Under `autoAttach: false` nothing is armed here — not even the load
  // listener, since firing it mid animation is what the caller deferred to
  // avoid. Attachment then comes solely from `ensureGestures()`.
  if (autoAttach && imgEl.complete && imgEl.naturalWidth > 0) {
    if (isMobileMode) attachMobileGestures();
    else attachDesktopGestures();
  } else if (autoAttach) {
    // Both handlers are hoisted so `cleanup()` can remove them: a detached
    // `<img>` still fires `load`, so a viewer closed before its image arrived
    // would otherwise attach gestures to a dead clone after teardown ran — a
    // pending rAF included, which no later cleanup can reach
    initialLoadHandler = () => {
      initialLoadHandler = null;
      if (errorHandler) {
        imgEl.removeEventListener('error', errorHandler);
        errorHandler = null;
      }
      if (isMobileMode) attachMobileGestures();
      else attachDesktopGestures();
    };
    imgEl.addEventListener('load', initialLoadHandler, { once: true });

    errorHandler = () => {
      errorHandler = null;
      console.warn('Image failed to load, viewer gestures not attached');
      if (initialLoadHandler) {
        imgEl.removeEventListener('load', initialLoadHandler);
        initialLoadHandler = null;
      }
    };
    imgEl.addEventListener('error', errorHandler, { once: true });
  }

  return {
    cleanup: () => {
      if (desktopAttached) {
        desktopCleanup?.();
      }
      if (errorHandler) {
        imgEl.removeEventListener('error', errorHandler);
      }
      // Never leave the grabbing cursor behind if the viewer is torn down
      // mid-drag — pointerup would not fire. The clone outlives this by the
      // length of the close animation, so the class would otherwise be visible
      // for those frames.
      setGrabbingCursor(false);
      if (mobileTouchHandler) {
        container.removeEventListener('touchstart', mobileTouchHandler);
        container.removeEventListener('touchend', mobileTouchHandler);
        container.removeEventListener('touchmove', mobileTouchHandler);
        container.removeEventListener('touchcancel', mobileTouchHandler);
        gestureWin.cancelAnimationFrame(mobileAnimFrame);
      }
      if (mobileLoadHandler) {
        imgEl.removeEventListener('load', mobileLoadHandler);
      }
      if (initialLoadHandler) {
        imgEl.removeEventListener('load', initialLoadHandler);
        initialLoadHandler = null;
      }
      // Before the tween is dropped below, which would strand a slide-in part-way
      mobileFinishSlide?.();
      // Dropped, never settled: teardown runs from the close path, and settling
      // would re-enter `onDismiss` on a viewer that is already closing
      cancelActiveTween?.();
    },
    resetZoom: () => {
      desktopResetTransform?.();
      // Phones and tablets navigate on the mobile backend, by arrow key or swipe
      mobileResetTransform?.();
    },
    ensureGestures: () => {
      if (desktopAttached || mobileTouchHandler) return;
      if (!(imgEl.complete && imgEl.naturalWidth > 0)) return;
      if (isMobileMode) attachMobileGestures();
      else attachDesktopGestures();
    },
  };
}

/**
 * Block single-finger touch propagation on non-IMG elements in the image viewer.
 * Prevents sidebar swipe and pull-down gestures from interfering with pan/pinch.
 */
export function setupTouchInterceptAll(
  container: HTMLElement,
  signal: AbortSignal
): void {
  container.addEventListener(
    'touchmove',
    (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const target = e.target as HTMLElement;
      if (target.tagName !== 'IMG') {
        e.stopPropagation();
      }
    },
    // Passive on purpose: the handler only ever calls `stopPropagation`, which
    // needs no opt-out, and a non-passive `touchmove` makes WebKit wait for the
    // main thread on every move — it also silently negated the mobile backend's
    // own `{ passive: true }` registrations on this same element. `passive: true`
    // must be stated: the default-passive intervention covers only
    // window/document/body, not a regular element.
    { passive: true, signal }
  );
}
