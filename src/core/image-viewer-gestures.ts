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
 * @param mode - 'mobile' for touch devices, 'desktop' otherwise. Touch devices run the
 *   mobile backend in both mount modes, so that backend applies the same zoom gate to
 *   `draggable` as the desktop one — tablets get drag-out constrained, at 1x.
 * @param allowDragOut - whether the image may be dragged out into the vault. Constrained only:
 *   fullscreen has nowhere to drop, so it stays inert. Even when allowed it is suppressed while
 *   zoomed, since panning owns the pointer.
 * @param autoAttach - whether a backend may attach as soon as the image is ready. The viewer
 *   passes false so gestures land only once its open animation is done: a gesture writes
 *   `imgEl.style.transform`, which a running WAAPI animation outranks, so an early write would
 *   be swallowed and then jump into effect the moment the animation ends. The caller is then
 *   responsible for calling `ensureGestures()` on every path that finishes or skips the
 *   animation.
 */
export function setupImageViewerGestures(
  imgEl: HTMLImageElement,
  container: HTMLElement,
  mode: GestureMode,
  allowDragOut: boolean,
  autoAttach = true
): ViewerGestureControls {
  const isMobileMode = mode === 'mobile';
  // Images are draggable by default, so this must be set even when neither
  // backend attaches (a broken first image). Phones never reach here with
  // `allowDragOut` true — they are always fullscreen.
  imgEl.draggable = allowDragOut;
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
   * Only constrained mode needs that reach — a captured pointer can leave the
   * leaf mid-drag, and nothing but the app-wide rule follows it there. A
   * fullscreen clone already covers the viewport, so scoping the same cursor to
   * the clone is visually identical while the selector can only match the
   * clone's handful of descendants.
   *
   * Line numbers read against Obsidian 1.13.6; re-resolve by symbol.
   */
  const usesAppWideGrabCursor = container.classList.contains(
    'dynamic-views-viewer-constrained'
  );
  const setGrabbingCursor = (grabbing: boolean): void => {
    const target = usesAppWideGrabCursor ? gestureDoc.body : container;
    target.classList.toggle('is-grabbing', grabbing);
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

    /**
     * Commit the pending transform on the next frame. Native coalesces the same
     * way (`applyZoom`), and a single-slot guard keeps a burst of wheel or
     * pointer events to one write per frame.
     */
    const applyDesktopTransform = () => {
      if (rafId) return;
      rafId = gestureWin.requestAnimationFrame(() => {
        rafId = 0;
        // Clamp against live dimensions, as native's `getMaxPanBounds` does.
        // Caching them would go stale: the container resizes without a `load`
        // event on window resize (fullscreen) and via the `.workspace-leaf`
        // ResizeObserver that rewrites the clone's inline size (constrained).
        // It would also buy nothing — `imgEl.offsetWidth` is read in the same
        // expression, and the clone's `contain: strict` keeps the read cheap.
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
        imgEl.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;

        // Guarded like the mobile backend's `syncPannable` — this runs every
        // gesture frame and the container has `contain: strict`, so a needless
        // class write would invalidate style on each one
        const pannable = scale > 1;
        if (pannable !== wasPannable) {
          wasPannable = pannable;
          container.classList.toggle('is-pannable', pannable);
          // Zoomed, the pointer belongs to panning, so the image must not also
          // start a native drag
          imgEl.draggable = allowDragOut && !pannable;
        }
      });
    };

    desktopResetTransform = () => {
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
      if (rafId) {
        gestureWin.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    // All four listeners live on `imgEl`: `setPointerCapture` retargets the
    // stream to the capture element, so document-level listeners are
    // unnecessary and container-level ones would never fire.
    const onPointerDown = (e: PointerEvent) => {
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

    // Mirrors the desktop backend's `.is-pannable` toggle so the zoom-dependent
    // styling (titlebar hide) works on touch too. Guarded — applyTransform runs every
    // gesture frame, and the container has `contain: strict`, so a needless
    // class write would invalidate style on each one.
    let wasPannable = false;
    const syncPannable = () => {
      const pannable = scale > 1;
      if (pannable === wasPannable) return;
      wasPannable = pannable;
      container.classList.toggle('is-pannable', pannable);
      // Zoomed, a one-finger drag is a pan, so the image must not also be
      // draggable — same gate the desktop backend applies in its rAF
      imgEl.draggable = allowDragOut && !pannable;
    };

    /**
     * Apply the clamped transform, in native's order (`applyZoom`) and against
     * native's live bounds (`getMaxPanBounds`). Scale is clamped first because
     * the bounds depend on it. The dimensions are deliberately not cached: the
     * container resizes without a `load` event on rotation, on split view, and
     * via the `.workspace-leaf` ResizeObserver that rewrites the constrained
     * clone's inline size, so a cached size would strand the pan.
     */
    const applyTransform = () => {
      scale = Math.max(1, Math.min(VIEWER_MAX_ZOOM, scale));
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
      imgEl.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
      syncPannable();
    };

    // Momentum state. `velocity` is screen px/ms — it is derived from raw
    // client-coordinate deltas and integrated straight into `panX`/`panY`,
    // which are screen pixels under native's transform order, so a fling
    // travels the same on-screen distance at every zoom level.
    let velocity = 0;
    let direction = 0;
    let lastTime = 0;

    const momentumTick = () => {
      gestureWin.cancelAnimationFrame(mobileAnimFrame);
      if (scale <= 1) return; // No momentum at base zoom — pan is clamped to 0
      const now = Date.now();
      const dt = now - lastTime;
      panX += Math.cos(direction) * velocity * dt;
      panY += Math.sin(direction) * velocity * dt;
      applyTransform();
      velocity -= Math.min(0.003 * dt, velocity);
      if (velocity > 0.01) {
        lastTime = now;
        mobileAnimFrame = gestureWin.requestAnimationFrame(momentumTick);
      }
    };

    // Arrow navigation must drop zoom/pan on the mobile backend too — the load
    // handler below refreshes bounds but deliberately preserves scale, so
    // without this a navigated image would inherit the previous zoom
    mobileResetTransform = () => {
      gestureWin.cancelAnimationFrame(mobileAnimFrame);
      velocity = 0;
      scale = 1;
      panX = 0;
      panY = 0;
      applyTransform();
    };

    // A new `src` (arrow navigation, blob swap) can lay out at a different
    // size, so the pan must be re-clamped against the new bounds. Scale is
    // deliberately preserved — `resetZoom` is what drops it.
    mobileLoadHandler = () => {
      applyTransform();
    };
    imgEl.addEventListener('load', mobileLoadHandler);

    // Touch tracking
    let prevTouch1: Touch | null = null;
    let prevTouch2: Touch | null = null;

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

    const handleTouch = (e: TouchEvent) => {
      gestureWin.cancelAnimationFrame(mobileAnimFrame);
      const now = Date.now();
      const dt = now - lastTime;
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
        const rect = container.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;

        if (
          prevTouch2 &&
          currTouch2 &&
          prevTouch2.identifier === currTouch2.identifier
        ) {
          // Two-finger: pinch zoom anchored to the gesture's start state.
          // Captured on the first two-finger frame, where `prevTouch1/2` still
          // hold the positions from the frame the second finger landed on and
          // the pan/zoom have not moved since — native's `startPinch`.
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

          // Two coincident touches give 0/0 → NaN, which poisons `panX`/`scale`
          // permanently: the resulting transform string is invalid, so the write
          // silently no-ops and nothing recovers. Native bails on the same
          // condition in `handlePinchMove`. Leaving the anchors at zero re-arms
          // the capture next frame, once the fingers separate.
          if (initialPinchDistance > 0) {
            const currentDistance = Math.hypot(
              currTouch1.clientX - currTouch2.clientX,
              currTouch1.clientY - currTouch2.clientY
            );
            const nextScale = Math.max(
              1,
              Math.min(
                VIEWER_MAX_ZOOM,
                initialPinchZoom * (currentDistance / initialPinchDistance)
              )
            );
            const midX = (currTouch1.clientX + currTouch2.clientX) / 2;
            const midY = (currTouch1.clientY + currTouch2.clientY) / 2;
            // The image point that sat under the starting pinch centre, in
            // unscaled image space — it stays pinned under the moving centre
            const anchorX =
              (initialPinchCenterX - cx - initialPinchPanX) / initialPinchZoom;
            const anchorY =
              (initialPinchCenterY - cy - initialPinchPanY) / initialPinchZoom;
            panX = midX - cx - anchorX * nextScale;
            panY = midY - cy - anchorY * nextScale;
            scale = nextScale;
            applyTransform();
          }
        } else {
          // One-finger: pan with momentum tracking. Screen pixels, with no
          // scale division — native's `applyPanMove`.
          const deltaX = currTouch1.clientX - prevTouch1.clientX;
          const deltaY = currTouch1.clientY - prevTouch1.clientY;
          panX += deltaX;
          panY += deltaY;
          // Guard dt === 0 (two events in same ms) to prevent Infinity velocity
          velocity =
            dt > 0 ? Math.sqrt(deltaX * deltaX + deltaY * deltaY) / dt : 0;
          direction = Math.atan2(deltaY, deltaX);
          applyTransform();
        }
      }

      prevTouch2 = currTouch2;
      prevTouch1 = currTouch1;

      // Re-arm the anchors the moment the gesture drops below two fingers, so
      // the next pinch captures fresh state rather than the previous pinch's
      if (!prevTouch2) initialPinchDistance = 0;

      // Start momentum when all fingers lifted
      if (!prevTouch1 && !prevTouch2) {
        mobileAnimFrame = gestureWin.requestAnimationFrame(momentumTick);
      }
      lastTime = now;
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
    // pending rAF and the app-wide `is-grabbing` class included, neither of
    // which any later cleanup can reach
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
      // mid-drag — pointerup would not fire. A viewer only ever writes its own
      // branch, so clearing that one is complete; it matters only for the
      // constrained branch, whose class outlives the clone.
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
    },
    resetZoom: () => {
      desktopResetTransform?.();
      // Tablets with a keyboard can arrow-navigate while on the mobile backend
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
