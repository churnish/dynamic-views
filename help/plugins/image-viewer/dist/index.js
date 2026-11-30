// Image viewer for Dynamic Views Help: a Quartz component plugin of our own that renders nothing and ships a script and its styles, opening a picture in the page text full screen when it is selected, as Obsidian Help's image viewer does: it grows out of the picture, steps through the page's pictures, zooms and pans, and shrinks back on close. Behavior and values were measured on Help and read from Obsidian Publish's app.js and app.css to learn them; the code is our own, ported from Dynamic Views' own image viewer (src/core/image-viewer.ts, src/core/image-viewer-gestures.ts, src/core/viewer-navigation.ts), with plain DOM in place of Obsidian's API. Hand-written ESM, since Quartz links a local plugin without ever building it. The close icon is Lucide's x (ISC license; notices in help/content/Attachments/icons/LICENSE.txt).
// Quartz's own esbuild, linked into node_modules/ through peerDependencies: Quartz ships a component's afterDOMLoaded string as written, so the script is minified here, as Quartz's own scripts are
import { transformSync } from 'esbuild';

const ImageViewer = () => null;

// Runs in the browser, so it uses nothing from this module. Bound once: Quartz runs a component's script on the first page load only and swaps pages in place after that.
function setUpImageViewer() {
  // Help's open and close: 200ms on cubic-bezier(0.4, 0, 0.22, 1), the backdrop fading to black at 90%
  const OPEN_CLOSE_MS = 200;
  const EASE_X1 = 0.4;
  const EASE_Y1 = 0;
  const EASE_X2 = 0.22;
  const EASE_Y2 = 1;
  const EASING = `cubic-bezier(${EASE_X1}, ${EASE_Y1}, ${EASE_X2}, ${EASE_Y2})`;
  const OPEN_CLOSE_TIMING = { duration: OPEN_CLOSE_MS, easing: EASING };
  // A close whose animation never reports its end (a background tab, where frames stop) still tears down. Well past the animation, since a busy page's first frame can come late and a shorter wait would cut the shrink short.
  const CLOSE_FALLBACK_MS = 1000;
  const IDENTITY_TRANSFORM = 'translate(0px, 0px) scale(1)';

  // Help's zoom range, 1x to 10x, and its = and - keys, which step 1.2x and round to one decimal: 1.2, 1.5, 1.8, 2.2, ... 8.4, 10
  const MAX_ZOOM = 10;
  const KEY_ZOOM_FACTOR = 1.2;

  // Help's Ctrl/Cmd+wheel zoom: the wheel delta normalized to pixels, then an additive step, doubled for a trackpad's fractional deltas on macOS; a plain wheel pans once zoomed
  const WHEEL_DELTA_LINE_SCALE = 40;
  const WHEEL_DELTA_PAGE_SCALE = 800;
  const WHEEL_ZOOM_DIVISOR = 150;
  const WHEEL_PAN_MULTIPLIER = 1.5;
  const IS_MACOS = /Mac/.test(navigator.platform);

  // Help's drag pan: a 5px threshold, a velocity average weighting each new sample and the running value equally, and a coast that halves its speed every 200ms
  const PAN_THRESHOLD_PX = 5;
  const VELOCITY_EMA_WEIGHT = 0.5;
  const MOMENTUM_MIN_START_VELOCITY_SQ = 0.03 * 0.03;
  const MOMENTUM_STOP_VELOCITY_SQ = (0.1 / 16) * (0.1 / 16);
  const MOMENTUM_DECAY_HALF_LIFE_MS = 200;
  const MOMENTUM_FIRST_FRAME_MS = 16;

  // Help's double-click and double-tap: an absolute toggle between 1x and 2.5x over 250ms, refused within 300ms of opening so the opening click cannot pair with the next one
  const DOUBLE_TAP_ZOOM = 2.5;
  const DOUBLE_TAP_MAX_INTERVAL_MS = 300;
  const DOUBLE_TAP_MAX_DISTANCE_PX = 40;
  const DOUBLE_TAP_MAX_MOVE_PX = 10;
  const ZOOM_ANIM_MS = 250;
  const DOUBLE_CLICK_OPEN_GUARD_MS = 300;
  // A mouse event this soon after the last finger lifts is one the browser made from the touch, which the touch route has already handled
  const TOUCH_SYNTHESIS_WINDOW_MS = 400;
  // A click the release of a two-finger gesture produces must not close
  const MULTI_TOUCH_CLICK_GUARD_MS = 50;

  // Help's swipe between pictures: a one-finger drag past 20px and 2.5 times more sideways than up or down, committed by a 0.4px/ms flick or a third of the width
  const GESTURE_MIN_TRAVEL_PX = 20;
  const SWIPE_AXIS_DOMINANCE = 2.5;
  const SWIPE_EDGE_TOLERANCE_PX = 10;
  const SWIPE_COMMIT_VELOCITY = 0.4;
  const SWIPE_COMMIT_WIDTH_FRACTION = 0.33;
  const SWIPE_ZOOMED_MIN_WIDTH_FRACTION = 0.1;
  const SWIPE_SPRING_BACK_MS = 200;
  const SLIDE_IN_MS = 250;
  const SLIDE_IN_OFFSET_FRACTION = 0.2;
  // An exit (swipe, drag-down) travels 50px past the edge, over up to 300ms, shortened by the distance the finger already covered
  const EXIT_OVERSHOOT_PX = 50;
  const EXIT_MAX_MS = 300;
  const EXIT_MIN_MS = 80;

  // Help's drag-down dismiss: committed by a 0.4px/ms flick or a third of the height, the chrome fading over 60% of the height
  const DISMISS_AXIS_DOMINANCE = 1.5;
  const DISMISS_COMMIT_VELOCITY = 0.4;
  const DISMISS_COMMIT_HEIGHT_FRACTION = 0.33;
  const DISMISS_FADE_HEIGHT_FRACTION = 0.6;
  const DISMISS_CHROME_MIN_OPACITY = 0.1;
  const DISMISS_SPRING_BACK_MS = 200;

  // Help's pinch-to-close: a pinch begun at 1x that closes below 0.75x shrinks to 0.25x and fades over 150ms; above it the picture springs back over 250ms
  const PINCH_CLOSE_MIN_ZOOM = 0.1;
  const PINCH_CLOSE_FADE_OFFSET = 0.3;
  const PINCH_CLOSE_FADE_RANGE = 0.7;
  const PINCH_CLOSE_COMMIT_ZOOM = 0.75;
  const PINCH_CLOSE_EXIT_MS = 150;
  const PINCH_CLOSE_EXIT_SCALE = 0.25;
  const PINCH_CLOSE_SPRING_BACK_MS = 250;

  const ROOT_CLASS = 'help-image-viewer';
  const OPEN_PAGE_CLASS = 'help-image-viewer-open';
  const HIDDEN_CLASS = 'help-image-viewer-hidden';
  const MEASURING_CLASS = 'help-image-viewer-measuring';
  const LOADING_CLASS = 'help-image-viewer-loading';
  const SLIDE_CLASS = 'help-image-viewer-slide';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const createDiv = (className) => {
    const el = document.createElement('div');
    el.className = className;
    return el;
  };

  // The pictures the viewer opens: images in the page text. Interface icons are <object> elements and the graph is a canvas, so neither matches; hover previews of other pages, and linked images, keep their own click.
  const isPageImage = (el) =>
    el instanceof HTMLImageElement &&
    !!el.closest('article') &&
    !el.closest(`.popover, a[href], .${ROOT_CLASS}`);

  // Help's title bar text: the picture's title, else its alt text, else its file name
  const displayName = (img) => {
    if (img.title) return img.title;
    if (img.alt) return img.alt;
    let path = new URL(img.currentSrc || img.src, location.href).pathname;
    try {
      path = decodeURIComponent(path);
    } catch {
      // A malformed escape keeps the raw path
    }
    return path.slice(path.lastIndexOf('/') + 1);
  };

  function clampZoom(zoom) {
    return Math.min(MAX_ZOOM, Math.max(1, zoom));
  }

  // The product goes through toFixed(2) first so float noise cannot push a step a whole tenth
  function computeKeyZoom(zoom, direction) {
    const factor = direction > 0 ? KEY_ZOOM_FACTOR : 1 / KEY_ZOOM_FACTOR;
    const round = direction > 0 ? Math.ceil : Math.floor;
    return clampZoom(round(10 * Number((zoom * factor).toFixed(2))) / 10);
  }

  // A zero dt (two events in one tick) leaves the average alone rather than dividing by zero
  function emaVelocity(previous, delta, dt) {
    return dt > 0
      ? VELOCITY_EMA_WEIGHT * (delta / dt) + (1 - VELOCITY_EMA_WEIGHT) * previous
      : previous;
  }

  // A zoomed drag swipes only once the pan can go no further its way; until then it is 'blocked', which also keeps it from arming the dismiss
  function classifyHorizontalDrag(deltaX, deltaY, scale, panX, maxPanX) {
    const travelX = Math.abs(deltaX);
    if (travelX <= GESTURE_MIN_TRAVEL_PX || travelX <= SWIPE_AXIS_DOMINANCE * Math.abs(deltaY)) return 'none';
    if (scale <= 1) return 'swipe';
    const atLeftEdge = panX >= maxPanX - SWIPE_EDGE_TOLERANCE_PX;
    const atRightEdge = panX <= SWIPE_EDGE_TOLERANCE_PX - maxPanX;
    return (deltaX > 0 && atLeftEdge) || (deltaX < 0 && atRightEdge) ? 'swipe' : 'blocked';
  }

  // 1 steps to the next picture, -1 to the previous, 0 springs back. A flick follows its velocity even against the drag.
  function decideSwipeCommit(deltaX, velocityX, scale, width) {
    const flung =
      Math.abs(velocityX) > SWIPE_COMMIT_VELOCITY &&
      (scale <= 1 || Math.abs(deltaX) > SWIPE_ZOOMED_MIN_WIDTH_FRACTION * width);
    if (flung) return velocityX > 0 ? -1 : 1;
    if (Math.abs(deltaX) > SWIPE_COMMIT_WIDTH_FRACTION * width) return deltaX > 0 ? -1 : 1;
    return 0;
  }

  function computeExitDurationMs(travelled, target) {
    const remaining = Math.max(0, 1 - Math.abs(travelled) / target);
    return Math.max(EXIT_MIN_MS, Math.round(EXIT_MAX_MS * remaining));
  }

  // One axis of a unit cubic Bézier whose endpoints are fixed at 0 and 1
  function unitBezier(t, p1, p2) {
    const inverse = 1 - t;
    return 3 * inverse * inverse * t * p1 + 3 * inverse * t * t * p2 + t * t * t;
  }

  // The easing curve for animations driven frame by frame. Bisection rather than Newton's method: this curve's slope nears zero at both ends, where Newton diverges. 12 steps resolve it to under a frame.
  function ease(progress) {
    if (progress <= 0) return 0;
    if (progress >= 1) return 1;
    let low = 0;
    let high = 1;
    let t = progress;
    for (let step = 0; step < 12; step++) {
      if (unitBezier(t, EASE_X1, EASE_X2) < progress) low = t;
      else high = t;
      t = (low + high) / 2;
    }
    return unitBezier(t, EASE_Y1, EASE_Y2);
  }

  // A single-slot, cancellable frame-driven tween. Zoom, pan and fades run through it so the numbers a gesture reads are always the ones on screen. A new run settles the one it replaces, so nothing is left half-faded or off center.
  function createTween() {
    let frameId = 0;
    let onFrame = null;
    let onDone = null;
    const clear = () => {
      if (frameId) cancelAnimationFrame(frameId);
      frameId = 0;
      onFrame = null;
      onDone = null;
    };
    const settle = () => {
      const step = onFrame;
      const finish = onDone;
      clear();
      step?.(1);
      finish?.();
    };
    return {
      run(durationMs, frameCallback, doneCallback) {
        settle();
        onFrame = frameCallback;
        onDone = doneCallback ?? null;
        let startTime = null;
        const tick = (now) => {
          frameId = 0;
          if (startTime === null) startTime = now;
          const progress = durationMs > 0 ? Math.min(1, (now - startTime) / durationMs) : 1;
          onFrame?.(ease(progress));
          if (progress < 1) {
            frameId = requestAnimationFrame(tick);
            return;
          }
          // Read and cleared before the callback, which may tear the viewer down and re-enter cancel
          const finish = onDone;
          onFrame = null;
          onDone = null;
          finish?.();
        };
        frameId = requestAnimationFrame(tick);
      },
      settle,
      cancel: clear,
    };
  }

  // Zoom, pan, swipe and dismiss for the viewer's picture. Every write uses one transform, translate(pan) scale(zoom), so the pan is in screen pixels throughout. A mouse, trackpad or pen takes the pointer route; only fingers reach the touch route. Nothing attaches until ensureGestures() finds the picture loaded and the open animation over, since an earlier transform write would be hidden under the animation and then jump.
  function setupGestures(imgEl, container, mediaEl, chrome, onDismiss, onSwipeNavigate) {
    const openTime = Date.now();
    let attached = false;
    let detach = null;
    let resetTransform = null;
    let finishSlide = null;
    let stepZoom = null;
    let readCloseState = null;

    function attachGestures() {
      let panX = 0;
      let panY = 0;
      let scale = 1;
      // Screen-pixel offsets a drag-down and a swipe stack on top of the pan
      let dismissOffset = 0;
      let swipeOffset = 0;
      // While a slide runs, the zoom class keeps the outgoing picture's state until the incoming one lands
      let slideHoldsZoomed = false;
      let outgoingSlide = null;
      // Latched when an exit animation starts: every entry point goes dead so nothing fights the exit for the transform
      let isDestroying = false;
      let transformFrame = 0;
      const tween = createTween();

      const { backdropEl, closeButtonEl } = chrome;
      let chromeOpacity = 1;
      // Finger-tracked per frame, the one thing inline styles are for here
      const setChromeOpacity = (opacity) => {
        chromeOpacity = opacity;
        backdropEl.style.opacity = String(opacity);
        closeButtonEl.style.opacity = String(opacity);
      };
      const clearChromeOpacity = () => {
        chromeOpacity = 1;
        backdropEl.style.removeProperty('opacity');
        closeButtonEl.style.removeProperty('opacity');
      };

      // Compared first: the transform writes run every gesture frame, and a needless class write would restyle on each
      let wasZoomed = false;
      const syncZoomed = () => {
        if (slideHoldsZoomed) return;
        const zoomed = scale > 1;
        if (zoomed === wasZoomed) return;
        wasZoomed = zoomed;
        container.classList.toggle('is-zoomed', zoomed);
      };

      const currentMaxPanX = () => Math.max(0, (imgEl.offsetWidth * scale - mediaEl.offsetWidth) / 2);
      // Measured live rather than cached: the box resizes with the window, rotation and split view without any event the viewer hears
      const clampPan = () => {
        const maxPanX = currentMaxPanX();
        const maxPanY = Math.max(0, (imgEl.offsetHeight * scale - mediaEl.offsetHeight) / 2);
        panX = Math.max(-maxPanX, Math.min(maxPanX, panX));
        panY = Math.max(-maxPanY, Math.min(maxPanY, panY));
      };

      const writeTransform = () => {
        imgEl.style.transform = `translate(${panX + swipeOffset}px, ${panY + dismissOffset}px) scale(${scale})`;
        syncZoomed();
      };

      // Zoom and pan writes coalesce into one per frame. The 1x-10x clamp lives in the callers, since pinch-to-close goes below 1x on purpose.
      const scheduleTransform = () => {
        if (transformFrame) return;
        transformFrame = requestAnimationFrame(() => {
          transformFrame = 0;
          clampPan();
          writeTransform();
        });
      };
      const cancelScheduledTransform = () => {
        if (!transformFrame) return;
        cancelAnimationFrame(transformFrame);
        transformFrame = 0;
      };

      // Per axis, so the average survives a change of direction mid-flick
      let velocityX = 0;
      let velocityY = 0;
      let lastMoveTime = 0;
      let momentumFrame = 0;

      // Zeroes the velocities too, or the average would seed the next gesture with the last flick
      const stopMomentum = () => {
        cancelAnimationFrame(momentumFrame);
        momentumFrame = 0;
        velocityX = 0;
        velocityY = 0;
      };

      const startMomentum = () => {
        if (velocityX * velocityX + velocityY * velocityY < MOMENTUM_MIN_START_VELOCITY_SQ) return;
        let previousFrameTime = null;
        const momentumTick = (frameTime) => {
          const frameDt = previousFrameTime !== null ? frameTime - previousFrameTime : MOMENTUM_FIRST_FRAME_MS;
          previousFrameTime = frameTime;
          // Integrated before decaying, as Help does: the reverse order shortens every coast by about 5%
          panX += velocityX * frameDt;
          panY += velocityY * frameDt;
          const decay = Math.pow(0.5, frameDt / MOMENTUM_DECAY_HALF_LIFE_MS);
          velocityX *= decay;
          velocityY *= decay;
          clampPan();
          writeTransform();
          if (velocityX * velocityX + velocityY * velocityY < MOMENTUM_STOP_VELOCITY_SQ) stopMomentum();
          else momentumFrame = requestAnimationFrame(momentumTick);
        };
        momentumFrame = requestAnimationFrame(momentumTick);
      };

      const panBy = (deltaX, deltaY, dt) => {
        velocityX = emaVelocity(velocityX, deltaX, dt);
        velocityY = emaVelocity(velocityY, deltaY, dt);
        panX += deltaX;
        panY += deltaY;
      };

      // Synchronous: Animation.finish() would only report at the next frame, after a close in the same call has measured the picture
      const settleSlide = () => {
        const slide = outgoingSlide;
        outgoingSlide = null;
        if (slide) {
          slide.animation.cancel();
          slide.wrapper.remove();
        }
      };

      // Every step to another picture starts at 1x with no pan
      resetTransform = () => {
        if (isDestroying) return;
        settleSlide();
        tween.settle();
        stopMomentum();
        scale = 1;
        panX = 0;
        panY = 0;
        swipeOffset = 0;
        dismissOffset = 0;
        container.classList.remove('is-dismissing');
        clampPan();
        writeTransform();
      };

      // A close runs this first, so it measures the live picture rather than a slide-in left part-way
      finishSlide = () => {
        settleSlide();
        if (!isDestroying && (swipeOffset !== 0 || slideHoldsZoomed)) {
          swipeOffset = 0;
          imgEl.style.removeProperty('opacity');
          slideHoldsZoomed = false;
          writeTransform();
        }
      };

      // A new picture can lay out at another size, so the pan is clamped again; the zoom is kept, since resetTransform is what drops it
      const onImageLoad = () => {
        if (isDestroying) return;
        clampPan();
        writeTransform();
      };

      let prevTouch1 = null;
      let prevTouch2 = null;
      let gestureStartX = 0;
      let gestureStartY = 0;
      // The one authority on whether a pan armed: below it the finger has not moved, no coast starts, and the press can still be a tap
      let panThresholdMet = false;
      // Panning arms only on a fresh one-finger press while zoomed; a pinch disarms it until the fingers lift
      let isPanning = false;
      let isPinching = false;
      let isSwipeGesture = false;
      let isDismissGesture = false;
      let isPinchToClose = false;
      let swipeVelocityX = 0;
      let swipePrevX = 0;
      let dismissVelocityY = 0;
      let dismissPrevY = 0;
      let gestureMoveTime = 0;
      let lastTapTime = 0;
      let lastTapX = 0;
      let lastTapY = 0;
      // Pinch anchors, captured once when the second finger lands: every frame derives from them, so the zoom cannot drift over a long pinch
      let initialPinchDistance = 0;
      let initialPinchZoom = 1;
      let initialPinchCenterX = 0;
      let initialPinchCenterY = 0;
      let initialPinchPanX = 0;
      let initialPinchPanY = 0;
      let touchesDown = 0;
      let lastTouchEnd = Number.NEGATIVE_INFINITY;
      // A pen takes the pointer route: Chromium sends a pen's compatibility touches untyped, and dispatches pointerdown before touchstart, so an untyped touch starting while a pen is down is the pen's
      const penPointerIds = new Set();
      const penTouchIds = new Set();

      // The pan is clamped once, against the target zoom, then the animation runs straight there; clamping per frame would bend the path
      const applyZoomAnimated = (target) => {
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
        tween.run(ZOOM_ANIM_MS, (eased) => {
          scale = fromScale + (toScale - fromScale) * eased;
          panX = fromPanX + (toPanX - fromPanX) * eased;
          panY = fromPanY + (toPanY - fromPanY) * eased;
          writeTransform();
        });
      };

      // Above 1x, back to exactly 1x; otherwise 2.5x with the point under the pointer brought to the center
      const applyDoubleTapZoom = (clientX, clientY) => {
        if (scale > 1) {
          applyZoomAnimated({ scale: 1, panX: 0, panY: 0 });
          return;
        }
        const rect = mediaEl.getBoundingClientRect();
        const imageX = (clientX - rect.left - rect.width / 2 - panX) / scale;
        const imageY = (clientY - rect.top - rect.height / 2 - panY) / scale;
        applyZoomAnimated({ scale: DOUBLE_TAP_ZOOM, panX: DOUBLE_TAP_ZOOM * -imageX, panY: DOUBLE_TAP_ZOOM * -imageY });
      };

      const applyDismissTransform = () => {
        writeTransform();
        setChromeOpacity(
          Math.max(DISMISS_CHROME_MIN_OPACITY, 1 - dismissOffset / (DISMISS_FADE_HEIGHT_FRACTION * container.offsetHeight))
        );
      };

      // Dropping is-dismissing here rather than at commit brings the title bar back on a spring-back and keeps it hidden on the way out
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

      const resetSwipeTransform = () => {
        const fromOffset = swipeOffset;
        tween.run(SWIPE_SPRING_BACK_MS, (eased) => {
          swipeOffset = fromOffset * (1 - eased);
          writeTransform();
        });
      };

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
          () => onDismiss()
        );
      };

      const commitDismiss = (releaseY) => {
        const flung = dismissVelocityY > DISMISS_COMMIT_VELOCITY;
        const far = releaseY - gestureStartY > DISMISS_COMMIT_HEIGHT_FRACTION * mediaEl.clientHeight;
        if (flung || far) animateDismiss();
        else resetDismissTransform();
      };

      // The outgoing picture leaves on a copy while the live picture, already showing the incoming one, slides in 20% from the side and fades up
      const commitHorizontalSwipe = (releaseX) => {
        const direction = decideSwipeCommit(releaseX - gestureStartX, swipeVelocityX, scale, mediaEl.clientWidth);
        if (direction === 0 || !onSwipeNavigate) {
          resetSwipeTransform();
          return;
        }
        settleSlide();
        slideHoldsZoomed = true;
        const offset = swipeOffset;
        const wrapper = createDiv(SLIDE_CLASS);
        imgEl.before(wrapper);
        wrapper.style.transform = `translateX(${offset}px)`;
        const snapshot = imgEl.cloneNode(false);
        snapshot.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
        wrapper.appendChild(snapshot);
        onSwipeNavigate(direction);
        const width = mediaEl.offsetWidth;
        const exitDistance = width + EXIT_OVERSHOOT_PX;
        const exitTarget = direction === -1 ? exitDistance : -exitDistance;
        const animation = wrapper.animate(
          [{ transform: `translateX(${offset}px)` }, { transform: `translateX(${exitTarget}px)` }],
          { duration: computeExitDurationMs(offset, exitDistance), easing: EASING }
        );
        // Registered only now: the zoom reset inside onSwipeNavigate settles slides and would remove this one
        const slide = { wrapper, animation };
        outgoingSlide = slide;
        animation.onfinish = () => {
          wrapper.remove();
          if (outgoingSlide === slide) outgoingSlide = null;
        };
        const from = (direction === -1 ? -1 : 1) * SLIDE_IN_OFFSET_FRACTION * width;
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
            slideHoldsZoomed = false;
            syncZoomed();
          }
        );
      };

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
          () => onDismiss()
        );
      };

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

      // Each tap must stay within its own movement budget, and the pair must be close in time and space
      const checkDoubleTap = (clientX, clientY, timeStamp) => {
        if (Math.abs(clientX - gestureStartX) >= DOUBLE_TAP_MAX_MOVE_PX || Math.abs(clientY - gestureStartY) >= DOUBLE_TAP_MAX_MOVE_PX) return;
        if (timeStamp - lastTapTime < DOUBLE_TAP_MAX_INTERVAL_MS && Math.hypot(clientX - lastTapX, clientY - lastTapY) < DOUBLE_TAP_MAX_DISTANCE_PX) {
          // Cleared so a third tap starts a new pair rather than chaining
          lastTapTime = 0;
          applyDoubleTapZoom(clientX, clientY);
          return;
        }
        lastTapTime = timeStamp;
        lastTapX = clientX;
        lastTapY = clientY;
      };

      const startSinglePointerGesture = (touch, timeStamp) => {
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

      const capturePinchAnchor = (first, second) => {
        initialPinchDistance = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
        initialPinchZoom = scale;
        initialPinchCenterX = (first.clientX + second.clientX) / 2;
        initialPinchCenterY = (first.clientY + second.clientY) / 2;
        initialPinchPanX = panX;
        initialPinchPanY = panY;
      };

      const startPinch = (touches) => {
        isPinching = true;
        isPanning = false;
        isSwipeGesture = false;
        if (isDismissGesture) {
          isDismissGesture = false;
          resetDismissTransform();
        }
        capturePinchAnchor(touches[0], touches[1]);
      };

      const endPinch = (touches) => {
        isPinching = false;
        if (isPinchToClose) {
          isPinchToClose = false;
          if (scale < PINCH_CLOSE_COMMIT_ZOOM) animatePinchClose();
          else springBackFromPinchClose();
          return;
        }
        // The pan threshold re-anchors on the finger a pinch leaves behind, or its next move would jump by the distance to where the first finger landed
        if (touches.length === 1) {
          gestureStartX = touches[0].clientX;
          gestureStartY = touches[0].clientY;
        }
      };

      const resetGestureState = () => {
        isPanning = false;
        panThresholdMet = false;
        isSwipeGesture = false;
        isDismissGesture = false;
        isPinching = false;
      };

      // Only the vertical test is signed, so a drag up arms nothing
      const detectGesture = (deltaX, deltaY) => {
        if (isSwipeGesture || isDismissGesture) return;
        const horizontal = classifyHorizontalDrag(deltaX, deltaY, scale, panX, currentMaxPanX());
        if (horizontal === 'swipe') {
          isSwipeGesture = true;
          isPanning = false;
          return;
        }
        if (horizontal === 'blocked') return;
        if (scale <= 1 && deltaY > GESTURE_MIN_TRAVEL_PX && Math.abs(deltaY) > DISMISS_AXIS_DOMINANCE * Math.abs(deltaX)) {
          isDismissGesture = true;
          swipeOffset = 0;
          container.classList.add('is-dismissing');
        }
      };

      // WebKit marks Pencil contact as stylus touches
      const fingerTouches = (list) =>
        Array.from(list).filter((touch) => touch.touchType !== 'stylus' && !penTouchIds.has(touch.identifier));

      const routeTouch = (e) => {
        const touches = fingerTouches(e.touches);
        const changed = fingerTouches(e.changedTouches);
        if (changed.length === 0 || isDestroying) return;

        if (e.type === 'touchstart') {
          stopMomentum();
          tween.settle();
          // Exactly one or two fingers start a gesture; a third freezes it
          if (touches.length === 1) startSinglePointerGesture(touches[0], e.timeStamp);
          else if (touches.length === 2) startPinch(touches);
        }

        const unmatched = touches.slice();
        let currTouch1 = null;
        let currTouch2 = null;
        for (const touch of unmatched) {
          if (prevTouch1 && touch.identifier === prevTouch1.identifier) currTouch1 = touch;
          if (prevTouch2 && touch.identifier === prevTouch2.identifier) currTouch2 = touch;
        }
        // The second finger takes the first one's place when the first lifts
        if (currTouch2 && !currTouch1) {
          prevTouch1 = prevTouch2;
          currTouch1 = currTouch2;
          prevTouch2 = null;
          currTouch2 = null;
        }
        if (currTouch1) {
          const index = unmatched.indexOf(currTouch1);
          if (index !== -1) unmatched.splice(index, 1);
        } else if (unmatched.length > 0) {
          currTouch1 = unmatched.shift();
        }
        if (currTouch2) {
          const index = unmatched.indexOf(currTouch2);
          if (index !== -1) unmatched.splice(index, 1);
        } else if (unmatched.length > 0) {
          currTouch2 = unmatched.shift();
        }

        if (prevTouch1 && currTouch1 && prevTouch1.identifier === currTouch1.identifier) {
          if (isPinching && touches.length === 2 && prevTouch2 && currTouch2 && prevTouch2.identifier === currTouch2.identifier) {
            const rect = mediaEl.getBoundingClientRect();
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            // Two coincident touches give a zero distance, and dividing by it would poison the zoom for good; the anchor is taken again once they separate
            if (initialPinchDistance === 0) capturePinchAnchor(prevTouch1, prevTouch2);
            if (initialPinchDistance > 0) {
              const ratio = Math.hypot(currTouch1.clientX - currTouch2.clientX, currTouch1.clientY - currTouch2.clientY) / initialPinchDistance;
              // Pinch-to-close only for a pinch begun at 1x
              if (initialPinchZoom <= 1 && ratio < 1) {
                isPinchToClose = true;
                container.classList.add('is-dismissing');
                scale = Math.max(PINCH_CLOSE_MIN_ZOOM, ratio);
                panX = 0;
                panY = 0;
                scheduleTransform();
                setChromeOpacity(Math.max(DISMISS_CHROME_MIN_OPACITY, (scale - PINCH_CLOSE_FADE_OFFSET) / PINCH_CLOSE_FADE_RANGE));
              } else {
                if (isPinchToClose) {
                  isPinchToClose = false;
                  container.classList.remove('is-dismissing');
                  clearChromeOpacity();
                }
                const nextScale = clampZoom(initialPinchZoom * ratio);
                const midX = (currTouch1.clientX + currTouch2.clientX) / 2;
                const midY = (currTouch1.clientY + currTouch2.clientY) / 2;
                // The picture point under the starting pinch center stays under the moving center
                const anchorX = (initialPinchCenterX - cx - initialPinchPanX) / initialPinchZoom;
                const anchorY = (initialPinchCenterY - cy - initialPinchPanY) / initialPinchZoom;
                panX = midX - cx - anchorX * nextScale;
                panY = midY - cy - anchorY * nextScale;
                scale = nextScale;
                scheduleTransform();
              }
            }
          } else if (touches.length === 1 && !isPinching) {
            const deltaFromStartX = currTouch1.clientX - gestureStartX;
            const deltaFromStartY = currTouch1.clientY - gestureStartY;
            detectGesture(deltaFromStartX, deltaFromStartY);
            if (isSwipeGesture) {
              swipeVelocityX = emaVelocity(swipeVelocityX, currTouch1.clientX - swipePrevX, e.timeStamp - gestureMoveTime);
              swipePrevX = currTouch1.clientX;
              gestureMoveTime = e.timeStamp;
              swipeOffset = deltaFromStartX;
              writeTransform();
            } else if (isDismissGesture) {
              dismissVelocityY = emaVelocity(dismissVelocityY, currTouch1.clientY - dismissPrevY, e.timeStamp - gestureMoveTime);
              dismissPrevY = currTouch1.clientY;
              gestureMoveTime = e.timeStamp;
              // Dragging back above the start rests at the origin rather than lifting the picture
              dismissOffset = Math.max(0, deltaFromStartY);
              applyDismissTransform();
            } else if (isPanning) {
              const armingNow = !panThresholdMet && Math.hypot(deltaFromStartX, deltaFromStartY) >= PAN_THRESHOLD_PX;
              if (armingNow) {
                panThresholdMet = true;
                lastMoveTime = e.timeStamp;
              }
              if (panThresholdMet) {
                // The arming frame applies the whole threshold distance at once, so the picture does not trail the finger by it
                const anchorX = armingNow ? gestureStartX : prevTouch1.clientX;
                const anchorY = armingNow ? gestureStartY : prevTouch1.clientY;
                panBy(currTouch1.clientX - anchorX, currTouch1.clientY - anchorY, e.timeStamp - lastMoveTime);
                lastMoveTime = e.timeStamp;
                scheduleTransform();
              }
            }
          }
        }

        prevTouch2 = currTouch2;
        prevTouch1 = currTouch1;
        if (!prevTouch2) initialPinchDistance = 0;

        if (e.type === 'touchend' && isPinching && touches.length < 2) {
          endPinch(touches);
          if (isDestroying) return;
        }

        // The system took the gesture away (a call, an edge swipe): everything unwinds, a pinch-to-close included
        if (e.type === 'touchcancel') {
          if (touches.length < 2) isPinching = false;
          if (isPinchToClose) {
            isPinchToClose = false;
            springBackFromPinchClose();
          }
          if (touches.length === 0) {
            if (isSwipeGesture) resetSwipeTransform();
            if (isDismissGesture) resetDismissTransform();
            stopMomentum();
            resetGestureState();
          }
          return;
        }

        // Release: a swipe wins, then a dismiss, and only a press that never panned can be a tap
        if (touches.length === 0 && e.type === 'touchend') {
          const armedPan = isPanning && panThresholdMet;
          const released = changed[0];
          if (isSwipeGesture) commitHorizontalSwipe(released ? released.clientX : gestureStartX);
          else if (isDismissGesture) commitDismiss(released ? released.clientY : gestureStartY);
          else if (!armedPan && released) checkDoubleTap(released.clientX, released.clientY, e.timeStamp);
          resetGestureState();
          if (armedPan && scale > 1) startMomentum();
        }
      };

      const handleTouch = (e) => {
        if (e.type === 'touchstart' && penPointerIds.size > 0) {
          for (const touch of Array.from(e.changedTouches)) {
            if (touch.touchType === undefined) penTouchIds.add(touch.identifier);
          }
        }
        routeTouch(e);
        if (e.type === 'touchend' || e.type === 'touchcancel') {
          for (const touch of Array.from(e.changedTouches)) penTouchIds.delete(touch.identifier);
        }
      };

      const trackTouchCount = (e) => {
        touchesDown = e.touches.length;
        if (e.type !== 'touchstart' && touchesDown === 0) lastTouchEnd = performance.now();
      };

      const trackPenPointer = (e) => {
        if (e.pointerType !== 'pen') return;
        if (e.type === 'pointerdown') penPointerIds.add(e.pointerId);
        else penPointerIds.delete(e.pointerId);
      };

      // Ctrl/Cmd+wheel (and a trackpad pinch, which sends ctrlKey) zooms about the pointer; a plain wheel pans once zoomed and is left alone at 1x
      const onWheel = (e) => {
        if (isDestroying) return;
        tween.settle();
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          let delta = e.deltaY;
          if (e.deltaMode === e.DOM_DELTA_LINE) delta *= WHEEL_DELTA_LINE_SCALE;
          else if (e.deltaMode === e.DOM_DELTA_PAGE) delta *= WHEEL_DELTA_PAGE_SCALE;
          let step = -delta / WHEEL_ZOOM_DIVISOR;
          if (IS_MACOS && !Number.isInteger(e.deltaY)) step *= 2;
          const nextScale = clampZoom(scale + step);
          if (nextScale === scale) return;
          const rect = mediaEl.getBoundingClientRect();
          const focalX = e.clientX - rect.left - rect.width / 2;
          const focalY = e.clientY - rect.top - rect.height / 2;
          const ratio = nextScale / scale;
          panX = (panX - focalX) * ratio + focalX;
          panY = (panY - focalY) * ratio + focalY;
          scale = nextScale;
          if (scale <= 1) {
            panX = 0;
            panY = 0;
          }
          scheduleTransform();
          return;
        }
        if (scale <= 1) return;
        e.preventDefault();
        panX -= WHEEL_PAN_MULTIPLIER * e.deltaX;
        panY -= WHEEL_PAN_MULTIPLIER * e.deltaY;
        scheduleTransform();
      };

      const onDoubleClick = (e) => {
        if (e.target !== imgEl || isDestroying) return;
        if (touchesDown > 0 || performance.now() - lastTouchEnd < TOUCH_SYNTHESIS_WINDOW_MS) return;
        if (Date.now() - openTime < DOUBLE_CLICK_OPEN_GUARD_MS) return;
        applyDoubleTapZoom(e.clientX, e.clientY);
      };

      // Pointer capture keeps the drag on the picture and lands its click there rather than on the backdrop, which would close
      let activePointerId = null;
      let pointerDownX = 0;
      let pointerDownY = 0;
      let pointerDownTime = 0;
      let pointerDragStarted = false;
      let lastPointerX = 0;
      let lastPointerY = 0;

      const onPointerDown = (e) => {
        if (e.pointerType === 'touch' || isDestroying) return;
        tween.settle();
        if (!(e.isPrimary && e.button === 0 && scale > 1)) return;
        stopMomentum();
        activePointerId = e.pointerId;
        pointerDownX = e.clientX;
        pointerDownY = e.clientY;
        pointerDownTime = e.timeStamp;
        pointerDragStarted = false;
        imgEl.setPointerCapture(e.pointerId);
      };

      const onPointerMove = (e) => {
        if (e.pointerId !== activePointerId) return;
        if (!pointerDragStarted) {
          // Below the threshold the press is still a click, which neither pans nor shows the closed hand
          if (Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY) < PAN_THRESHOLD_PX) return;
          pointerDragStarted = true;
          container.classList.add('is-grabbing');
          lastPointerX = pointerDownX;
          lastPointerY = pointerDownY;
          lastMoveTime = pointerDownTime;
        }
        panBy(e.clientX - lastPointerX, e.clientY - lastPointerY, e.timeStamp - lastMoveTime);
        lastPointerX = e.clientX;
        lastPointerY = e.clientY;
        lastMoveTime = e.timeStamp;
        scheduleTransform();
      };

      const endPointerDrag = (e, coast) => {
        if (e.pointerId !== activePointerId) return;
        if (imgEl.hasPointerCapture(e.pointerId)) imgEl.releasePointerCapture(e.pointerId);
        activePointerId = null;
        if (!pointerDragStarted) return;
        pointerDragStarted = false;
        container.classList.remove('is-grabbing');
        if (coast) startMomentum();
      };
      const onPointerUp = (e) => endPointerDrag(e, true);
      const onPointerCancel = (e) => endPointerDrag(e, false);

      stepZoom = (direction) => {
        if (isDestroying) return;
        tween.settle();
        const previousScale = scale;
        scale = computeKeyZoom(scale, direction);
        if (scale <= 1 && previousScale > 1) {
          panX = 0;
          panY = 0;
        }
        scheduleTransform();
      };

      readCloseState = () => ({ zoom: scale, exiting: isDestroying });

      const listeners = new AbortController();
      detach = () => {
        cancelScheduledTransform();
        listeners.abort();
        stopMomentum();
        // Dropped, never settled: settling an exit here would run its onDismiss again on a viewer already closing
        tween.cancel();
        if (activePointerId !== null && imgEl.hasPointerCapture(activePointerId)) imgEl.releasePointerCapture(activePointerId);
        activePointerId = null;
        pointerDragStarted = false;
        container.classList.remove('is-grabbing');
      };
      attached = true;

      const { signal } = listeners;
      // On the media box, which covers the viewer inside the safe-area padding, so the space around the picture behaves as the picture does. Touch is passive: touch-action: none already opts the viewer out of every browser default.
      mediaEl.addEventListener('wheel', onWheel, { passive: false, signal });
      mediaEl.addEventListener('dblclick', onDoubleClick, { signal });
      for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
        mediaEl.addEventListener(type, handleTouch, { passive: true, signal });
      }
      imgEl.addEventListener('pointerdown', onPointerDown, { signal });
      imgEl.addEventListener('pointermove', onPointerMove, { signal });
      imgEl.addEventListener('pointerup', onPointerUp, { signal });
      imgEl.addEventListener('pointercancel', onPointerCancel, { signal });
      imgEl.addEventListener('load', onImageLoad, { signal });
      // Capture phase on the whole viewer, so the counts see contacts over the close button too before the media box reads them
      for (const type of ['touchstart', 'touchend', 'touchcancel']) {
        container.addEventListener(type, trackTouchCount, { capture: true, passive: true, signal });
      }
      for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
        container.addEventListener(type, trackPenPointer, { capture: true, signal });
      }
    }

    return {
      cleanup: () => {
        finishSlide?.();
        detach?.();
      },
      resetZoom: () => resetTransform?.(),
      // Only once the picture has loaded: before then there is nothing on screen to zoom
      ensureGestures: () => {
        if (attached || !(imgEl.complete && imgEl.naturalWidth > 0)) return;
        attachGestures();
      },
      zoomByStep: (direction) => stepZoom?.(direction),
      getCloseState: () => readCloseState?.() ?? { zoom: 1, exiting: false },
    };
  }

  // Where the page picture sits relative to the viewer's, as the transform the viewer's picture grows out of and shrinks back into. One scale both ways; Help's padding is left out, so the picture itself lands on the page picture.
  function computeSourcePose(sourceImg, imgEl) {
    const source = sourceImg.getBoundingClientRect();
    const target = imgEl.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(imgEl).paddingLeft) || 0;
    const contentWidth = target.width - 2 * pad;
    const contentHeight = target.height - 2 * pad;
    if (source.width <= 0 || source.height <= 0 || contentWidth <= 0 || contentHeight <= 0) return null;
    const scale = Math.min(source.width / contentWidth, source.height / contentHeight);
    const dx = source.left + source.width / 2 - (target.left + target.width / 2);
    const dy = source.top + source.height / 2 - (target.top + target.height / 2);
    return `translate(${dx}px, ${dy}px) scale(${scale})`;
  }

  function createCloseIcon() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    for (const [name, value] of Object.entries({
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    })) {
      svg.setAttribute(name, value);
    }
    for (const d of ['M18 6 6 18', 'm6 6 12 12']) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
    }
    return svg;
  }

  // The open viewer, or null. One at a time, as on Help.
  let viewer = null;
  let titleIdCounter = 0;

  function openViewer(sourceImg) {
    viewer?.destroy();
    const images = [...sourceImg.closest('article').querySelectorAll('img')].filter(isPageImage);
    const openingIndex = Math.max(0, images.indexOf(sourceImg));
    let currentIndex = openingIndex;
    let closing = false;
    let destroyed = false;
    let spaceArmed = false;
    let openFrame = 0;
    let openAnimations = [];
    let closeFallbackTimer = 0;
    let multiTouchUntil = 0;

    const containerEl = createDiv(ROOT_CLASS);
    containerEl.tabIndex = -1;
    containerEl.setAttribute('role', 'dialog');
    containerEl.setAttribute('aria-modal', 'true');
    // The backdrop and title bar start hidden and fade in with the picture; the close button shows at once, as on Help
    const backdropEl = createDiv(`${ROOT_CLASS}-backdrop ${HIDDEN_CLASS}`);
    const mediaEl = createDiv(`${ROOT_CLASS}-media`);
    const imgEl = document.createElement('img');
    imgEl.className = `${ROOT_CLASS}-image ${MEASURING_CLASS}`;
    imgEl.decoding = 'async';
    // The viewer never lets a picture be dragged out: it covers the window, so there is nowhere to drop it
    imgEl.draggable = false;
    imgEl.alt = sourceImg.alt;
    imgEl.src = sourceImg.currentSrc || sourceImg.src;
    mediaEl.appendChild(imgEl);
    const titlebarEl = createDiv(`${ROOT_CLASS}-titlebar ${HIDDEN_CLASS}`);
    const titleEl = createDiv(`${ROOT_CLASS}-title`);
    titleEl.id = `${ROOT_CLASS}-title-${++titleIdCounter}`;
    titleEl.textContent = displayName(sourceImg);
    titlebarEl.appendChild(titleEl);
    containerEl.setAttribute('aria-labelledby', titleEl.id);
    const closeEl = document.createElement('button');
    closeEl.type = 'button';
    closeEl.className = `${ROOT_CLASS}-close`;
    closeEl.setAttribute('aria-label', 'Close');
    // Help's close control can't be reached with Tab, so ours stays out of the Tab order too
    closeEl.tabIndex = -1;
    closeEl.appendChild(createCloseIcon());
    containerEl.append(backdropEl, mediaEl, titlebarEl, closeEl);

    const gestures = setupGestures(
      imgEl,
      containerEl,
      mediaEl,
      { backdropEl, closeButtonEl: closeEl },
      // A drag-down or pinch-to-close has already carried the picture off, so nothing shrinks back
      () => destroy(),
      images.length > 1 ? (direction) => step(direction) : undefined
    );

    // The page behind stays put while the viewer is open. Help's page never scrolls the window; Quartz's does. The scrollbar's space is kept where the page had one, so nothing shifts sideways.
    const root = document.documentElement;
    root.classList.add(OPEN_PAGE_CLASS);
    root.classList.toggle(`${OPEN_PAGE_CLASS}-scrollbar`, root.scrollHeight > root.clientHeight);
    document.body.appendChild(containerEl);
    containerEl.focus({ preventScroll: true });

    const revealChrome = () => {
      backdropEl.classList.remove(HIDDEN_CLASS);
      titlebarEl.classList.remove(HIDDEN_CLASS);
      imgEl.classList.remove(MEASURING_CLASS);
    };

    const finishOpen = () => {
      openAnimations = [];
      if (!closing) gestures.ensureGestures();
    };

    // Shows everything at once, for a picture with no place on the page to grow out of
    const revealWithoutAnimation = () => {
      revealChrome();
      finishOpen();
    };

    const runOpen = () => {
      openFrame = 0;
      if (closing) return;
      const pose = sourceImg.isConnected ? computeSourcePose(sourceImg, imgEl) : null;
      if (!pose) {
        revealWithoutAnimation();
        return;
      }
      // Painted at the page picture's place for one frame before it grows, as on Help
      imgEl.style.transform = pose;
      imgEl.classList.remove(MEASURING_CLASS);
      openFrame = requestAnimationFrame(() => {
        openFrame = 0;
        if (closing) return;
        backdropEl.classList.remove(HIDDEN_CLASS);
        titlebarEl.classList.remove(HIDDEN_CLASS);
        const imageAnimation = imgEl.animate([{ transform: pose }, { transform: IDENTITY_TRANSFORM }], OPEN_CLOSE_TIMING);
        openAnimations = [
          backdropEl.animate([{ opacity: 0 }, { opacity: 1 }], OPEN_CLOSE_TIMING),
          titlebarEl.animate([{ opacity: 0 }, { opacity: 1 }], OPEN_CLOSE_TIMING),
          imageAnimation,
        ];
        // The animation holds the pose from here, and leaves the picture at rest when it ends
        imgEl.style.removeProperty('transform');
        imageAnimation.onfinish = finishOpen;
      });
    };

    // Help waits for the picture to load before growing it, the close button alone showing meanwhile
    const scheduleOpen = () => {
      openFrame = requestAnimationFrame(runOpen);
    };
    if (imgEl.complete && imgEl.naturalWidth > 0) {
      scheduleOpen();
    } else {
      imgEl.addEventListener('load', () => !openFrame && !closing && scheduleOpen(), { once: true });
      imgEl.addEventListener('error', () => !closing && revealWithoutAnimation(), { once: true });
    }

    // A step taken before the open has finished ends the open at its end state
    const endPendingOpen = () => {
      if (openFrame) {
        cancelAnimationFrame(openFrame);
        openFrame = 0;
      }
      for (const animation of openAnimations) animation.finish();
      imgEl.style.removeProperty('transform');
      revealChrome();
    };

    // Help shows a picture only once it has loaded, never part-way
    const showIndex = (index) => {
      endPendingOpen();
      currentIndex = index;
      const target = images[index];
      titleEl.textContent = displayName(target);
      imgEl.alt = target.alt;
      gestures.resetZoom();
      imgEl.src = target.currentSrc || target.src;
      imgEl.classList.toggle(LOADING_CLASS, !imgEl.complete);
    };
    // Gestures attach on the first picture to load, which is a later one when the first failed
    const onViewerImageSettled = () => {
      imgEl.classList.remove(LOADING_CLASS);
      if (!openFrame && openAnimations.length === 0) gestures.ensureGestures();
    };
    imgEl.addEventListener('load', onViewerImageSettled);
    imgEl.addEventListener('error', onViewerImageSettled);

    // Steps wrap at both ends, as on Help
    function step(direction) {
      if (images.length <= 1) return false;
      showIndex((currentIndex + direction + images.length) % images.length);
      return true;
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      closing = true;
      if (openFrame) cancelAnimationFrame(openFrame);
      clearTimeout(closeFallbackTimer);
      gestures.cleanup();
      containerEl.remove();
      root.classList.remove(OPEN_PAGE_CLASS, `${OPEN_PAGE_CLASS}-scrollbar`);
      if (viewer === api) viewer = null;
    }

    // Help shrinks the picture back into the page only while it still shows the picture it opened with at 1x; any other close is instant
    function close() {
      if (closing) return;
      const state = gestures.getCloseState();
      if (state.exiting) return;
      closing = true;
      // As on Help, a close starts from the picture at full size with the backdrop at 0.9 and the title bar shown, even when the open or a gesture had not got there yet
      if (openFrame) {
        cancelAnimationFrame(openFrame);
        openFrame = 0;
      }
      for (const animation of openAnimations) animation.cancel();
      openAnimations = [];
      gestures.cleanup();
      const canAnimate =
        currentIndex === openingIndex &&
        state.zoom === 1 &&
        sourceImg.isConnected &&
        imgEl.complete &&
        imgEl.naturalWidth > 0 &&
        !imgEl.classList.contains(MEASURING_CLASS);
      if (!canAnimate) {
        destroy();
        return;
      }
      // Measured at rest, not where the last gesture frame left it
      imgEl.style.removeProperty('transform');
      const pose = computeSourcePose(sourceImg, imgEl);
      if (!pose) {
        destroy();
        return;
      }
      backdropEl.animate([{ opacity: 0.9 }, { opacity: 0 }], OPEN_CLOSE_TIMING);
      titlebarEl.animate([{ opacity: 1 }, { opacity: 0 }], OPEN_CLOSE_TIMING);
      const closeAnimation = imgEl.animate(
        [{ transform: IDENTITY_TRANSFORM }, { transform: pose }],
        OPEN_CLOSE_TIMING
      );
      // The end state is written underneath, so nothing snaps back for the moment teardown takes
      imgEl.style.transform = pose;
      backdropEl.style.opacity = '0';
      titlebarEl.style.opacity = '0';
      closeAnimation.onfinish = () => destroy();
      closeFallbackTimer = setTimeout(() => destroy(), CLOSE_FALLBACK_MS);
    }

    // Help's keys, on the viewer itself, which holds focus: Escape closes, Space closes on release (so a held Space keeps it open), = and - zoom, the arrows step. Ctrl or Cmd with = or - zooms the viewer as on Help; other keys with a modifier are left to the browser.
    containerEl.addEventListener('keydown', (e) => {
      if (closing) return;
      // Help takes = and - with Ctrl or Cmd too, so the browser's own page zoom doesn't run while the viewer is open; other keys with a modifier are left to the browser
      if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '-')) {
        e.preventDefault();
        gestures.zoomByStep(e.key === '=' ? 1 : -1);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      } else if (e.key === ' ') {
        e.preventDefault();
        // Only a fresh press arms the close, or a Space held since before opening would close on release
        if (!e.repeat) spaceArmed = true;
      } else if (e.key === '=' || e.key === '-') {
        e.preventDefault();
        gestures.zoomByStep(e.key === '=' ? 1 : -1);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        // A page with one picture steps to that same picture, which, as on Help, drops its zoom
        if (!step(e.key === 'ArrowRight' ? 1 : -1)) gestures.resetZoom();
      }
    });
    containerEl.addEventListener('keyup', (e) => {
      if (e.key !== ' ' || !spaceArmed) return;
      spaceArmed = false;
      close();
    });

    // A click beside the picture closes; a click on it does nothing, as on Help. The safe-area padding is outside the media box and does nothing either.
    containerEl.addEventListener('touchstart', (e) => {
      if (e.touches.length > 1) multiTouchUntil = Number.POSITIVE_INFINITY;
    }, { passive: true });
    containerEl.addEventListener('touchend', (e) => {
      if (e.touches.length === 0 && multiTouchUntil === Number.POSITIVE_INFINITY) multiTouchUntil = performance.now() + MULTI_TOUCH_CLICK_GUARD_MS;
    }, { passive: true });
    mediaEl.addEventListener('click', (e) => {
      if (closing || e.target instanceof HTMLImageElement || performance.now() < multiTouchUntil) return;
      close();
    });
    closeEl.addEventListener('click', close);
    // Focus comes back to the viewer whenever it is pressed, so its keys keep working after a switch to another window
    containerEl.addEventListener('pointerdown', (e) => {
      if (e.target !== closeEl && !closeEl.contains(e.target)) containerEl.focus({ preventScroll: true });
    }, true);

    const api = { destroy, close };
    viewer = api;
  }

  document.addEventListener('click', (e) => {
    if (e.button !== 0 || e.defaultPrevented || !isPageImage(e.target)) return;
    openViewer(e.target);
  });
  // Quartz swaps the page in place on navigation, which would leave an open viewer over the new page; it closes at once instead
  document.addEventListener('prenav', () => viewer?.destroy());
}

ImageViewer.afterDOMLoaded = transformSync(`(${setUpImageViewer.toString()})()`, { minify: true }).code;

// Help's values, measured on obsidian.md/help. Quartz wraps a component's styles in its own cascade layer, so help/custom.css, outside every layer, wins over these wherever both match an element; their selectors never meet.
ImageViewer.css = `
/* Covers the window above everything on the page (Quartz's highest layers sit at 10000), its picture area inset by the device's safe areas as on Help. Help's own focus on the viewer shows no ring. */
.help-image-viewer {
  position: fixed;
  inset: 0;
  z-index: 10001;
  display: flex;
  box-sizing: border-box;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  outline: none;
  touch-action: none;
}

/* The page behind can't scroll while the viewer is open. Where the page had a scrollbar its space is kept, so nothing shifts sideways. */
html.help-image-viewer-open {
  overflow: hidden;
}

html.help-image-viewer-open-scrollbar {
  scrollbar-gutter: stable;
}

/* Black at 90% in both themes, as on Help. Painted first, under the picture; it takes no clicks, so a click beside the picture reaches the picture area and closes. */
.help-image-viewer-backdrop {
  position: absolute;
  inset: 0;
  background-color: rgb(0 0 0 / 0.9);
  pointer-events: none;
}

/* The picture area: everything inside the safe areas, the picture centered in it */
.help-image-viewer-media {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  touch-action: none;
}

/* Help's picture: as large as fits with 8px around it, never larger than its own size, with 4px corners. Kept on its own compositing layer, so zoom and pan frames skip layout and paint. */
.help-image-viewer img {
  box-sizing: border-box;
  max-width: 100%;
  max-height: 100%;
  width: auto;
  height: auto;
  margin: 0;
  padding: 8px;
  border-radius: 4px;
  object-fit: contain;
  content-visibility: visible;
  will-change: transform;
  user-select: none;
  -webkit-user-select: none;
  -webkit-user-drag: none;
}

/* The outgoing picture while a swipe slides it off: a box over the picture area that centers its copy where the live picture sits */
.help-image-viewer-slide {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

/* Help's title bar: 13px white text on a 1.3 line, centered 6px below the top of a 30px band that fades from 40% black to clear, leaving 48px each side; hidden while zoomed or dismissing, with a 0.15s fade */
.help-image-viewer-titlebar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  box-sizing: border-box;
  min-height: 30px;
  padding-top: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(to bottom, rgb(0 0 0 / 0.4), transparent);
  color: white;
  font-size: 13px;
  line-height: 1.3;
  pointer-events: none;
  transition: opacity 0.15s ease;
}

.help-image-viewer-title {
  max-width: calc(100% - 96px);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: center;
}

.help-image-viewer.is-zoomed .help-image-viewer-titlebar,
.help-image-viewer.is-dismissing .help-image-viewer-titlebar {
  opacity: 0;
}

/* Help's close button: a 24px square 8px from the top and 12px from the right, 4px corners, its 18px Lucide x in white with a 2px stroke, 4px in from the left and 1px down; the arrow pointer. On hover, Help tints it 6.7% (black, white in dark mode) and draws the x in the page's text color, #222222 or #dadada. */
.help-image-viewer-close {
  position: absolute;
  top: 8px;
  inset-inline-end: 12px;
  box-sizing: border-box;
  width: 24px;
  height: 24px;
  margin: 0;
  /* Flex from the top: a button would otherwise center the icon down its height */
  display: flex;
  align-items: flex-start;
  padding: 1px 4px 0;
  border: 0;
  border-radius: 4px;
  background-color: transparent;
  color: white;
  font: inherit;
  cursor: default;
}

/* Wider than the 16px the padding leaves, as Help's icon is: it reaches 2px into the right padding */
.help-image-viewer-close svg {
  display: block;
  flex-shrink: 0;
  width: 18px;
  height: 18px;
}

.help-image-viewer-close:hover {
  background-color: var(--help-hover-bg, rgb(0 0 0 / 0.067));
  color: var(--darkgray, #222222);
}

/* Hidden at open until the picture starts to grow */
.help-image-viewer-hidden,
.help-image-viewer img.help-image-viewer-measuring {
  opacity: 0;
}

/* A picture stepped to stays blank until it has loaded, as on Help. Visibility rather than opacity, so the swipe's fade-in cannot show it early. */
.help-image-viewer img.help-image-viewer-loading {
  visibility: hidden;
}

/* The open hand once zoomed, the closed hand while dragging, as on Help */
.help-image-viewer.is-zoomed img {
  cursor: grab;
}

.help-image-viewer.is-grabbing,
.help-image-viewer.is-zoomed.is-grabbing img,
.help-image-viewer.is-grabbing .help-image-viewer-close {
  cursor: grabbing;
}
`;

const ImageViewer_default = () => ImageViewer;

export { ImageViewer_default as ImageViewer };
