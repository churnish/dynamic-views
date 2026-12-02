// Image viewer for Dynamic Views Help: a Quartz component plugin of our own that renders nothing and ships a script and its styles, opening a picture in the page text full screen when it is selected, as Obsidian Help's image viewer does: it grows out of the picture, steps through the page's pictures, zooms and pans, and shrinks back on close. Behavior and values were measured on Help; the code is our own, ported from Dynamic Views' own image viewer (src/core/image-viewer.ts, and for the gestures src/core/image-viewer-gestures.ts with the modules in src/core/viewer-gestures/ it puts together, each ported as nested functions under its own names), with plain DOM in place of Obsidian's API. Hand-written ESM, since Quartz links a local plugin without ever building it. The close icon is Lucide's x (ISC license; notices in help/content/Attachments/icons/LICENSE.txt).
// A fix or tuning change to src/core/image-viewer-gestures.ts or a module in src/core/viewer-gestures/, the sources the gesture code here ports, should land here too; image-viewer-gestures.ts and viewer-gestures/tuning.ts point back here.
// Quartz's own esbuild, linked into node_modules/ through peerDependencies: Quartz ships a component's afterDOMLoaded string as written, so the script is minified here, as Quartz's own scripts are
import { transformSync } from 'esbuild';

const ImageViewer = () => null;

// Runs in the browser, so it uses nothing from this module. Bound once: Quartz runs a component's script on the first page load only and swaps pages in place after that.
export function setUpImageViewer() {
  // Ported from src/core/viewer-gestures/tuning.ts: the numbers the gestures run on, each Help's own. Distances are screen px, speeds px/ms.

  // Help's wheel, keys and pinch all stop at 1x and 10x
  const ZOOM_RANGE = { min: 1, max: 10 };

  // Help's Ctrl or Cmd wheel adds -delta / 150 to the zoom, a line counting 40px and a page 800px, doubled on macOS when the raw deltaY is fractional; a plain wheel on a zoomed picture pans 1.5px per px of delta
  const WHEEL = { pxPerLine: 40, pxPerPage: 800, pxPerZoomUnit: 150, trackpadBoost: 2, panGain: 1.5 };
  const IS_MACOS = /Mac/.test(navigator.platform);

  // Help's mouse drag or finger pan on a zoomed picture starts at 5px of travel, and moves the whole 5px on that move
  const DRAG_ARM_PX = 5;

  // Help's release speed is a moving average weighing the newest move half; each coast frame moves by it and then halves it per 200ms; nothing coasts under 0.03, a coast stops near 0.1/16, and its first frame counts 16ms whatever the refresh rate
  const COAST = { smoothing: 0.5, halfLifeMs: 200, launchSpeed: 0.03, restSpeed: 0.1 / 16, firstFrameMs: 16 };

  // Help's double-click or double-tap zooms to 2.5x over 250ms; two taps pair when released under 300ms and 40px apart with neither moving 10px; a double-click within about 300ms of the open does nothing
  const TAP_ZOOM = { level: 2.5, pairWindowMs: 300, pairSpreadPx: 40, wobblePx: 10, openGuardMs: 300, durationMs: 250 };

  // Help's one-finger drag swipes past 20px with over 2.5 times as much travel across as down, and dismisses past 20px down with over 1.5 times as much down as across; zoomed, it swipes only once the pan is within 10px of its bound
  const ONE_FINGER = { armTravelPx: 20, swipeRatio: 2.5, dismissRatio: 1.5, edgeSlackPx: 10 };

  // Help's released swipe or drag-down commits past 0.33 of the picture area or faster than 0.4; a zoomed fling must also cover 0.1 of the width
  const RELEASE = { flingSpeed: 0.4, commitFraction: 0.33, zoomedFlingFraction: 0.1 };

  // Help's drag-down fades the chrome over 0.6 of the viewer's height, never below 0.1, and an uncommitted one springs back over 200ms
  const DISMISS = { fadeSpanFraction: 0.6, chromeFloor: 0.1, springBackMs: 200 };

  // Help's uncommitted swipe springs back over 200ms; a committed one brings the next picture in from 0.2 of the width, fading up, over 250ms
  const SLIDE = { springBackMs: 200, enterMs: 250, enterFraction: 0.2 };

  // Help's swipe or drag-down exit runs 50px past the edge, over 300ms from a standstill, shortened by the share the finger covered, never under 80ms
  const EXIT = { overshootPx: 50, longestMs: 300, shortestMs: 80 };

  // Help's pinch in from 1x zooms down to 0.1 and fades the chrome as (zoom - 0.3) / 0.7; released under 0.75 it shrinks to 0.25 and fades out over 150ms, otherwise it springs back over 250ms
  const PINCH_CLOSE = { zoomFloor: 0.1, fadeOutZoom: 0.3, commitBelow: 0.75, exitMs: 150, exitZoom: 0.25, springBackMs: 250 };

  // Help's = and - multiply and divide the zoom by 1.2, rounded away from it to a tenth: 1.2, 1.5, 1.8, 2.2, ... 8.4, 10
  const KEY_ZOOM_RATIO = 1.2;

  // Help's open and close and its zoom animations run on this curve
  const VIEWER_CURVE = [0.4, 0, 0.22, 1];
  // The same curve for WAAPI, which takes it as a string
  const VIEWER_CURVE_CSS = `cubic-bezier(${VIEWER_CURVE.join(', ')})`;

  // Help's open and close: 200ms on the viewer curve, the backdrop fading to black at 90%
  const OPEN_CLOSE_MS = 200;
  const OPEN_CLOSE_TIMING = { duration: OPEN_CLOSE_MS, easing: VIEWER_CURVE_CSS };
  // A close whose animation never reports its end (a background tab, where frames stop) still tears down. Well past the animation, since a busy page's first frame can come late and a shorter wait would cut the shrink short.
  const CLOSE_FALLBACK_MS = 1000;
  const IDENTITY_TRANSFORM = 'translate(0px, 0px) scale(1)';
  // A click the release of a two-finger gesture produces must not close
  const MULTI_TOUCH_CLICK_GUARD_MS = 50;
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

  // Ported from src/core/hover-and-touch.ts: how long after the last touch lifts a mouse event still counts as one the touch made. Help ignores a double-click under about 400ms after a tap lifts.
  const TOUCH_SYNTHESIS_WINDOW_MS = 400;

  // Whether a mouse event came from touch rather than a mouse, from the touches still down and the time since the last one lifted, so the double-click leaves a double-tap to the touch route that already handled it
  function isTouchSynthesizedMouseEvent(touchesDown, msSinceTouchEnd) {
    return touchesDown > 0 || msSinceTouchEnd < TOUCH_SYNTHESIS_WINDOW_MS;
  }

  // Ported from src/core/viewer-gestures/zoom-math.ts: zoom and pan arithmetic. A pan is in screen px and an offset is measured from the media box's center, since the picture's transform translates before it scales.

  // WheelEvent.DOM_DELTA_LINE and DOM_DELTA_PAGE, spelled out so this arithmetic needs no DOM
  const LINE_DELTA_MODE = 1;
  const PAGE_DELTA_MODE = 2;

  // Clamps a zoom into the range every input shares; pinch-to-close alone goes under it, and never comes through here
  function limitZoom(zoom) {
    return Math.min(ZOOM_RANGE.max, Math.max(ZOOM_RANGE.min, zoom));
  }

  // The zoom a Ctrl or Cmd wheel adds. Help's macOS boost tests the raw delta, before a line or page delta is scaled.
  function wheelZoomChange(deltaY, deltaMode, isMacOS) {
    let deltaPx = deltaY;
    if (deltaMode === LINE_DELTA_MODE) deltaPx *= WHEEL.pxPerLine;
    else if (deltaMode === PAGE_DELTA_MODE) deltaPx *= WHEEL.pxPerPage;
    const change = -deltaPx / WHEEL.pxPerZoomUnit;
    return isMacOS && !Number.isInteger(deltaY) ? change * WHEEL.trackpadBoost : change;
  }

  // One axis of a zoom about focus, an offset from the media box's center. Help keeps the cursor's offset from the center fixed on screen.
  function zoomAround(pan, fromZoom, toZoom, focus) {
    return (pan - focus) * (toZoom / fromZoom) + focus;
  }

  // Where a double-click or double-tap lands. On Help, past 1x it returns to 1x unpanned; otherwise the picture point under the tap goes to the center at 2.5x, whatever the zoom was.
  function tapZoomTarget(zoom, panX, panY, offsetX, offsetY) {
    if (zoom > 1) return { zoom: 1, panX: 0, panY: 0 };
    const imageX = (offsetX - panX) / zoom;
    const imageY = (offsetY - panY) / zoom;
    return { zoom: TAP_ZOOM.level, panX: TAP_ZOOM.level * -imageX, panY: TAP_ZOOM.level * -imageY };
  }

  // The zoom after one = (1) or - (-1). The product is cut to two places before rounding to a tenth, so float noise cannot tip a step into the next tenth.
  function nextKeyZoom(zoom, direction) {
    const factor = direction > 0 ? KEY_ZOOM_RATIO : 1 / KEY_ZOOM_RATIO;
    const toTenth = direction > 0 ? Math.ceil : Math.floor;
    return limitZoom(toTenth(10 * Number((zoom * factor).toFixed(2))) / 10);
  }

  // How far the pan may go each way on one axis: half of what the zoomed content overhangs the box, or nothing when it fits
  function panReach(contentSize, zoom, boxSize) {
    return Math.max(0, (contentSize * zoom - boxSize) / 2);
  }

  // Holds a pan within ±reach
  function keepWithin(value, reach) {
    return Math.max(-reach, Math.min(reach, value));
  }

  // One axis of a pinch's pan, from the pinch's anchor rather than the previous frame, so rounding cannot drift a long pinch. On Help, the picture point under the starting center stays under the moving center.
  function pinchPan(anchorOffset, anchorPan, anchorZoom, centerOffset, zoom) {
    const imagePoint = (anchorOffset - anchorPan) / anchorZoom;
    return centerOffset - imagePoint * zoom;
  }

  // Ported from src/core/viewer-gestures/motion.ts: release speed, the coast, exit timing and the viewer curve. Speeds are screen px/ms.

  const LAUNCH_SPEED_SQUARED = COAST.launchSpeed * COAST.launchSpeed;
  const REST_SPEED_SQUARED = COAST.restSpeed * COAST.restSpeed;

  const [CURVE_X1, CURVE_Y1, CURVE_X2, CURVE_Y2] = VIEWER_CURVE;
  // Bisection steps that resolve the curve to about 1/4000 of a run, under a frame
  const CURVE_STEPS = 12;

  // One sample into the moving average of a drag's speed. No elapsed time (two events in one tick, or a pan's arming move) leaves it as it was rather than dividing by zero.
  function blendVelocity(previous, distance, elapsedMs) {
    return elapsedMs > 0 ? COAST.smoothing * (distance / elapsedMs) + (1 - COAST.smoothing) * previous : previous;
  }

  // One coast frame on one axis, a { position, velocity } pair. Help moves by the speed first and decays it after; the reverse order rests about 5% short.
  function coastFrame(axis, elapsedMs) {
    return {
      position: axis.position + axis.velocity * elapsedMs,
      velocity: axis.velocity * Math.pow(0.5, elapsedMs / COAST.halfLifeMs),
    };
  }

  // Whether a release is fast enough to coast. Compared squared, so no frame pays for a square root.
  function canLaunchCoast(velocityX, velocityY) {
    return velocityX * velocityX + velocityY * velocityY >= LAUNCH_SPEED_SQUARED;
  }

  // Whether a coast has slowed enough to stop, squared for the same reason
  function hasCoastSettled(velocityX, velocityY) {
    return velocityX * velocityX + velocityY * velocityY < REST_SPEED_SQUARED;
  }

  // An exit's run: the more of span the finger already covered, the shorter the rest, floored so a nearly finished exit still reads as motion
  function exitDuration(covered, span) {
    const remaining = Math.max(0, 1 - Math.abs(covered) / span);
    return Math.max(EXIT.shortestMs, Math.round(EXIT.longestMs * remaining));
  }

  // One coordinate of the unit cubic Bézier with control values first and second
  function bezierCoordinate(t, first, second) {
    const rest = 1 - t;
    return 3 * rest * rest * t * first + 3 * rest * t * t * second + t * t * t;
  }

  // The viewer curve at progress through a run. The curve is parametric, so its parameter for this x is found first, by a fixed number of bisection steps: the same cost every frame, and no way to fail to converge.
  function viewerCurve(progress) {
    if (progress <= 0) return 0;
    if (progress >= 1) return 1;
    let below = 0;
    let above = 1;
    let t = progress;
    for (let step = 0; step < CURVE_STEPS; step++) {
      if (bezierCoordinate(t, CURVE_X1, CURVE_X2) < progress) below = t;
      else above = t;
      t = (below + above) / 2;
    }
    return bezierCoordinate(t, CURVE_Y1, CURVE_Y2);
  }

  // Ported from src/core/viewer-gestures/drag-intent.ts: what a one-finger drag means, whether a released one commits, and the chrome fade a closing gesture drives. Offsets are screen px from where the finger landed.

  // Whether a zoomed pan has run out of room in the drag's direction, give or take Help's slack
  function isPanAtEdge(dx, panX, reachX) {
    return dx > 0 ? panX >= reachX - ONE_FINGER.edgeSlackPx : panX <= ONE_FINGER.edgeSlackPx - reachX;
  }

  // Reads a drag not yet decided, { dx, dy, zoom, panX, reachX }, as 'undecided', 'swipe', 'dismiss' or 'held': a zoomed drag across that still has pan room its way, which neither swipes nor goes on to the dismiss test. On Help, the test across runs first and a drag that passes it never reaches the test down, so a zoomed drag still panning toward its edge cannot dismiss; only a 1x drag down dismisses.
  function readOneFingerIntent(drag) {
    const { dx, dy, zoom, panX, reachX } = drag;
    const across = Math.abs(dx);
    if (across > ONE_FINGER.armTravelPx && across > ONE_FINGER.swipeRatio * Math.abs(dy)) {
      return zoom <= 1 || isPanAtEdge(dx, panX, reachX) ? 'swipe' : 'held';
    }
    if (zoom <= 1 && dy > ONE_FINGER.armTravelPx && dy > ONE_FINGER.dismissRatio * across) return 'dismiss';
    return 'undecided';
  }

  // Where a released swipe, { dx, velocity, zoom, width }, goes: 1 to the next picture, -1 to the previous, 0 back. On Help, a fling follows its velocity even against the drag, and zoomed it must also cover a tenth of the width.
  function swipeOutcome(release) {
    const { dx, velocity, zoom, width } = release;
    const flung = Math.abs(velocity) > RELEASE.flingSpeed && (zoom <= 1 || Math.abs(dx) > RELEASE.zoomedFlingFraction * width);
    if (flung) return velocity > 0 ? -1 : 1;
    if (Math.abs(dx) > RELEASE.commitFraction * width) return dx > 0 ? -1 : 1;
    return 0;
  }

  // Whether a released drag-down, { distance, downwardVelocity, height }, closes the viewer: either test carries it. The velocity is signed, so a fast flick back up does not count.
  function dismissCommits(release) {
    return release.downwardVelocity > RELEASE.flingSpeed || release.distance > RELEASE.commitFraction * release.height;
  }

  // The chrome's opacity at a drag-down offset
  function dismissChromeOpacity(offset, viewerHeight) {
    return Math.max(DISMISS.chromeFloor, 1 - offset / (DISMISS.fadeSpanFraction * viewerHeight));
  }

  // The chrome's opacity at a pinch-to-close zoom, floored where a drag-down's is
  function pinchCloseChromeOpacity(zoom) {
    return Math.max(DISMISS.chromeFloor, (zoom - PINCH_CLOSE.fadeOutZoom) / (1 - PINCH_CLOSE.fadeOutZoom));
  }

  // Ported from src/core/viewer-gestures/tap-pairs.ts: pairs released taps into a double-tap. release({ x, y, time, wobble }) takes a finger lifted without having panned, wobble being how far it moved from where it landed on its longer axis, and returns true when it completes a pair; forget() drops the tap waiting for a partner.
  function createTapPairDetector() {
    // Time 0 at the origin stands for no tap: a real tap comes long after its window opened, far outside the pair window
    let lastTime = 0;
    let lastX = 0;
    let lastY = 0;

    const forget = () => {
      lastTime = 0;
      lastX = 0;
      lastY = 0;
    };

    return {
      release({ x, y, time, wobble }) {
        // A tap that wandered was a drag: it neither pairs nor replaces the tap before it
        if (wobble >= TAP_ZOOM.wobblePx) return false;
        if (time - lastTime < TAP_ZOOM.pairWindowMs && Math.hypot(x - lastX, y - lastY) < TAP_ZOOM.pairSpreadPx) {
          // As on Help, a third tap starts a fresh pair rather than pairing with the second
          forget();
          return true;
        }
        lastTime = time;
        lastX = x;
        lastY = y;
        return false;
      },
      forget,
    };
  }

  // Ported from src/core/viewer-gestures/finger-tracker.ts: follows the two fingers a touch gesture uses across events, by identifier, since a touch list's order says nothing about which finger is which
  function findFinger(fingers, tracked) {
    if (!tracked) return null;
    return fingers.find((finger) => finger.identifier === tracked.identifier) ?? null;
  }

  // update(fingers) returns the gesture's two fingers: primary, the longest-tracked finger still down, and secondary, each with its position on the previous update (primaryPrevious, when it was tracked then as either finger; secondaryPrevious, when it was the secondary then), null for a finger new to its slot
  function createFingerTracker() {
    let lastPrimary = null;
    let lastSecondary = null;

    return {
      update(fingers) {
        let primary = findFinger(fingers, lastPrimary);
        let secondary = findFinger(fingers, lastSecondary);
        let primaryPrevious = primary ? lastPrimary : null;
        let secondaryPrevious = secondary ? lastSecondary : null;
        // The first finger lifted: its partner becomes the primary, so a pan or pinch carries on from the finger still down
        if (!primary && secondary) {
          primary = secondary;
          primaryPrevious = secondaryPrevious;
          secondary = null;
          secondaryPrevious = null;
        }
        // Empty slots take untracked fingers in list order
        for (const finger of fingers) {
          if (primary && secondary) break;
          if (finger === primary || finger === secondary) continue;
          if (!primary) primary = finger;
          else secondary = finger;
        }
        lastPrimary = primary;
        lastSecondary = secondary;
        return { primary, secondary, primaryPrevious, secondaryPrevious };
      },
    };
  }

  // Ported from src/core/viewer-gestures/frame-tween.ts: a single-slot tween over animation frames. It writes the gesture state on every frame, so whatever interrupts a run reads the pose on screen, and can land the run at its end in one call. play() starts a run on the viewer curve, landing any run still going first; finishNow() lands the running one at its end and completes it; drop() stops it where it stands, completing nothing, and is for teardown only, since completing an exit would run the close it ends in on a viewer already closing.
  function createFrameTween() {
    let frameId = 0;
    let frameStep = null;
    let completion = null;

    const drop = () => {
      if (frameId) {
        cancelAnimationFrame(frameId);
        frameId = 0;
      }
      frameStep = null;
      completion = null;
    };

    const finishNow = () => {
      const step = frameStep;
      const done = completion;
      drop();
      step?.(1);
      done?.();
    };

    return {
      play(durationMs, onFrame, onDone) {
        // Landed, never dropped: a spring-back that replaces another mid-run would otherwise freeze the first one's offset where it stood. Every caller runs in an event handler, so the new run's first frame overwrites the landed state before anything paints, and no input can reach here once an exit runs, so this never completes an exit.
        finishNow();
        frameStep = onFrame;
        completion = onDone ?? null;
        // Timed from the first frame's own timestamp, so a run is measured against the frame it first paints in
        let startedAt = null;
        const advance = (now) => {
          frameId = 0;
          if (startedAt === null) startedAt = now;
          const progress = durationMs > 0 ? Math.min(1, (now - startedAt) / durationMs) : 1;
          frameStep?.(viewerCurve(progress));
          if (progress < 1) {
            frameId = requestAnimationFrame(advance);
            return;
          }
          // Cleared before the completion runs, since an exit's completion tears the viewer down and reaches drop again
          const done = completion;
          frameStep = null;
          completion = null;
          done?.();
        };
        frameId = requestAnimationFrame(advance);
      },
      finishNow,
      drop,
    };
  }

  // Ported from src/core/viewer-gestures/input-census.ts: counts every contact on the viewer, whatever makes it and wherever on the viewer it lands, so the routes can tell a finger from a pen and a real mouse event from one a touch made. Listens on container until signal aborts.
  function watchInputCensus(container, signal) {
    let touchesDown = 0;
    let lastLiftAt = Number.NEGATIVE_INFINITY;
    const penPointerIds = new Set();
    const penTouchIds = new Set();

    const countTouches = (e) => {
      touchesDown = e.touches.length;
      if (e.type !== 'touchstart') {
        if (touchesDown === 0) lastLiftAt = performance.now();
        return;
      }
      if (penPointerIds.size === 0) return;
      // Chromium dispatches a pen's pointerdown before the untyped touch it pairs with, so an untyped touch landing while a pen is down is that pen's. A finger landing then is taken for the pen until it lifts, an accepted edge.
      for (const touch of Array.from(e.changedTouches)) {
        if (touch.touchType === undefined) penTouchIds.add(touch.identifier);
      }
    };

    const forgetPenTouches = (e) => {
      for (const touch of Array.from(e.changedTouches)) penTouchIds.delete(touch.identifier);
    };

    const trackPen = (e) => {
      if (e.pointerType !== 'pen') return;
      if (e.type === 'pointerdown') penPointerIds.add(e.pointerId);
      else penPointerIds.delete(e.pointerId);
    };

    // Capture phase, so a contact over the close button or in the safe-area padding counts too, and is counted before the media box's listeners read it
    for (const type of ['touchstart', 'touchend', 'touchcancel']) {
      container.addEventListener(type, countTouches, { capture: true, passive: true, signal });
    }
    // Bubble phase: an ending pen touch is forgotten only once the touch route on the media box, inside the viewer, has filtered it out
    for (const type of ['touchend', 'touchcancel']) {
      container.addEventListener(type, forgetPenTouches, { passive: true, signal });
    }
    for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
      container.addEventListener(type, trackPen, { capture: true, signal });
    }

    return {
      // Whether a mouse event now came from a touch of any type, Pencil included: one still down, or one lifted moments ago
      isTouchMadeMouse: () => isTouchSynthesizedMouseEvent(touchesDown, performance.now() - lastLiftAt),
      // Whether a touch is one of the untyped touches Chromium sends alongside a pen, which belong to the pointer route
      isPenTouch: (identifier) => penTouchIds.has(identifier),
    };
  }

  // Ported from src/core/viewer-gestures/image-stage.ts: the picture's pose and the chrome's fade, the one writer of the picture's transform, the frame its writes coalesce into, and the coast a released pan glides on. chrome is the backdrop and close button a drag-down or pinch-to-close fades by hand with the finger; the title bar fades through CSS keyed on is-dismissing.
  function createImageStage(imgEl, mediaEl, container, chrome) {
    let opacity = 1;
    let pannableShown = false;
    let paintFrameId = 0;
    let coastFrameId = 0;
    // Per axis: one speed and one heading cannot average across a turn mid-fling
    let velocityX = 0;
    let velocityY = 0;
    let panClock = 0;

    const stage = {
      zoom: 1,
      // In screen px: the transform translates before it scales
      panX: 0,
      panY: 0,
      // A swipe's offset, apart from the pan so a spring-back or slide-in can walk it home alone
      swipeX: 0,
      // A drag-down's offset, apart from the pan for the same reason
      dismissY: 0,
      // Set once an exit starts carrying the picture away, after which every input leaves the picture to it
      exiting: false,
      // Holds is-zoomed at the outgoing picture's zoom while a slide runs
      slideHold: false,

      get chromeOpacity() {
        return opacity;
      },

      // Inline, since the value follows the finger frame by frame
      setChromeOpacity(value) {
        opacity = value;
        const text = String(value);
        chrome.backdropEl.style.opacity = text;
        chrome.closeEl.style.opacity = text;
      },

      clearChromeOpacity() {
        opacity = 1;
        chrome.backdropEl.style.removeProperty('opacity');
        chrome.closeEl.style.removeProperty('opacity');
      },

      // The pan's room each way across, read live on every call: the box resizes with no load on a window resize, a rotation or a split view
      reachX: () => panReach(imgEl.offsetWidth, stage.zoom, mediaEl.offsetWidth),

      clampPan() {
        stage.panX = keepWithin(stage.panX, stage.reachX());
        stage.panY = keepWithin(stage.panY, panReach(imgEl.offsetHeight, stage.zoom, mediaEl.offsetHeight));
      },

      // Writes the transform now
      paint() {
        // The swipe and drag-down offsets join the pan in the picture's own translate: translating the media box instead would carry a running slide's outgoing picture along
        imgEl.style.transform = `translate(${stage.panX + stage.swipeX}px, ${stage.panY + stage.dismissY}px) scale(${stage.zoom})`;
        stage.markPannable();
      },

      markPannable() {
        if (stage.slideHold) return;
        const pannable = stage.zoom > 1;
        // Written only on a change: this runs every gesture frame, and each class write restyles the viewer
        if (pannable === pannableShown) return;
        pannableShown = pannable;
        container.classList.toggle('is-zoomed', pannable);
      },

      // Clamps and paints on the next frame; a burst of input costs one write per frame. The zoom is never clamped here, since pinch-to-close takes it under 1x.
      schedulePaint() {
        if (paintFrameId) return;
        // The frame reads the live state, so a reset landing before it is painted, not overwritten by a stale write
        paintFrameId = requestAnimationFrame(() => {
          paintFrameId = 0;
          stage.clampPan();
          stage.paint();
        });
      },

      cancelScheduledPaint() {
        if (!paintFrameId) return;
        cancelAnimationFrame(paintFrameId);
        paintFrameId = 0;
      },

      // Starts the velocity sample clock at time
      restartPanClock(time) {
        panClock = time;
      },

      // Moves the pan and samples its velocity since the last sample
      samplePan(dx, dy, time) {
        velocityX = blendVelocity(velocityX, dx, time - panClock);
        velocityY = blendVelocity(velocityY, dy, time - panClock);
        panClock = time;
        stage.panX += dx;
        stage.panY += dy;
      },

      // Glides on the sampled velocity, if it is fast enough
      launchCoast() {
        if (!canLaunchCoast(velocityX, velocityY)) return;
        // Per coast, so a fling after a long pause cannot integrate the gap
        let lastFrameAt = null;
        const glide = (now) => {
          // Help's first coast frame counts 16ms whatever the refresh rate, having no frame before it to measure from
          const elapsed = lastFrameAt === null ? COAST.firstFrameMs : now - lastFrameAt;
          lastFrameAt = now;
          const x = coastFrame({ position: stage.panX, velocity: velocityX }, elapsed);
          const y = coastFrame({ position: stage.panY, velocity: velocityY }, elapsed);
          stage.panX = x.position;
          stage.panY = y.position;
          velocityX = x.velocity;
          velocityY = y.velocity;
          // Painted in place, since the coast already runs in a frame of its own. Help's coast clamps at the pan's bound.
          stage.clampPan();
          stage.paint();
          if (hasCoastSettled(velocityX, velocityY)) stage.stopCoast();
          else coastFrameId = requestAnimationFrame(glide);
        };
        coastFrameId = requestAnimationFrame(glide);
      },

      stopCoast() {
        cancelAnimationFrame(coastFrameId);
        coastFrameId = 0;
        // Zeroed too: the moving average carries across events, and would seed the next drag with this one's fling
        velocityX = 0;
        velocityY = 0;
      },
    };
    return stage;
  }

  // Ported from src/core/viewer-gestures/exits.ts: the animated hand-offs a gesture ends in: the double-click and double-tap zoom, the spring-backs, a committed swipe's slide, and the two exits that carry the picture away before the viewer closes
  function createViewerExits(parts) {
    const { imgEl, mediaEl, container, stage, tween, onDismiss, onSwipeNavigate } = parts;
    // The outgoing picture's centering box and its animation while a slide runs
    let outgoing = null;

    const zoomTo = (target) => {
      // A pending write would land a stale pose on top of the animation
      stage.cancelScheduledPaint();
      const from = { zoom: stage.zoom, panX: stage.panX, panY: stage.panY };
      stage.zoom = target.zoom;
      stage.panX = target.panX;
      stage.panY = target.panY;
      // Clamped once, against the target: clamping each frame would bend the path, as the bounds grow with the zoom
      stage.clampPan();
      const to = { zoom: stage.zoom, panX: stage.panX, panY: stage.panY };
      tween.play(TAP_ZOOM.durationMs, (eased) => {
        stage.zoom = from.zoom + (to.zoom - from.zoom) * eased;
        stage.panX = from.panX + (to.panX - from.panX) * eased;
        stage.panY = from.panY + (to.panY - from.panY) * eased;
        stage.paint();
      });
    };

    const undoDragDown = () => {
      // Dropped here rather than at commit, so the title bar returns with a spring-back and stays hidden on the way out
      container.classList.remove('is-dismissing');
      const fromOffset = stage.dismissY;
      const fromOpacity = stage.chromeOpacity;
      tween.play(
        DISMISS.springBackMs,
        (eased) => {
          stage.dismissY = fromOffset * (1 - eased);
          stage.paint();
          stage.setChromeOpacity(fromOpacity + (1 - fromOpacity) * eased);
        },
        () => stage.clearChromeOpacity()
      );
    };

    const undoSwipe = () => {
      const fromOffset = stage.swipeX;
      tween.play(SLIDE.springBackMs, (eased) => {
        stage.swipeX = fromOffset * (1 - eased);
        stage.paint();
      });
    };

    // Removed now rather than when the animation finishes: cancel() fires no finish, and a close in the same call looks the picture up next
    const dropOutgoingSlide = () => {
      const slide = outgoing;
      outgoing = null;
      if (!slide) return;
      slide.animation.cancel();
      slide.wrapper.remove();
    };

    // The outgoing picture, copied before navigation swaps the source: a shallow clone keeping its pose, in a wrapper carrying the swipe offset, placed in the media box so it centers as the live picture does
    const buildOutgoingImage = () => {
      const wrapper = createDiv(SLIDE_CLASS);
      wrapper.style.transform = `translateX(${stage.swipeX}px)`;
      const snapshot = imgEl.cloneNode(false);
      snapshot.style.transform = `translate(${stage.panX}px, ${stage.panY}px) scale(${stage.zoom})`;
      wrapper.appendChild(snapshot);
      imgEl.before(wrapper);
      return wrapper;
    };

    // Commits a swipe: steps the viewer and slides the outgoing picture off while the incoming one slides in
    const slideTo = (direction) => {
      // A viewer on a single picture passes no callback, so its swipes spring back
      if (!onSwipeNavigate) {
        undoSwipe();
        return;
      }
      dropOutgoingSlide();
      // Before navigating, whose zoom reset would otherwise drop is-zoomed while the outgoing zoom is still on screen
      stage.slideHold = true;
      const releaseOffset = stage.swipeX;
      const wrapper = buildOutgoingImage();

      if (!onSwipeNavigate(direction)) {
        wrapper.remove();
        stage.slideHold = false;
        stage.markPannable();
        undoSwipe();
        return;
      }

      const width = mediaEl.offsetWidth;
      // Help's outgoing picture leaves 50px past the media box's edge on the swipe's side, over the exit's run
      const exitDistance = width + EXIT.overshootPx;
      const exitOffset = direction === -1 ? exitDistance : -exitDistance;
      // WAAPI rather than the tween, whose one slot the incoming picture's slide-in holds
      const animation = wrapper.animate(
        [{ transform: `translateX(${releaseOffset}px)` }, { transform: `translateX(${exitOffset}px)` }],
        { duration: exitDuration(releaseOffset, exitDistance), easing: VIEWER_CURVE_CSS }
      );
      // Recorded only now: navigation's zoom reset drops whatever outgoing slide is recorded, and would have dropped this one
      const slide = { wrapper, animation };
      outgoing = slide;
      // onfinish rather than the finished promise, which rejects on the cancel() that drops a slide; the wrapper comes from this closure, since a later slide may hold the record by then
      animation.onfinish = () => {
        wrapper.remove();
        if (outgoing === slide) outgoing = null;
      };

      // Help's incoming picture enters from 0.2 of the width on the side opposite the exit, fading up. No opacity is written now: the first frame writes 0 before anything paints.
      const enterOffset = (direction === -1 ? -1 : 1) * SLIDE.enterFraction * width;
      tween.play(
        SLIDE.enterMs,
        (eased) => {
          stage.swipeX = enterOffset * (1 - eased);
          imgEl.style.opacity = String(eased);
          stage.paint();
        },
        () => {
          imgEl.style.removeProperty('opacity');
          stage.swipeX = 0;
          stage.slideHold = false;
          stage.markPannable();
        }
      );
    };

    const exitDownward = () => {
      stage.exiting = true;
      stage.cancelScheduledPaint();
      stage.stopCoast();
      // Help's picture leaves 50px past the viewer's bottom edge, over a run shortened by how far the finger already took it
      const exitOffset = container.offsetHeight + EXIT.overshootPx;
      const fromOffset = stage.dismissY;
      const fromOpacity = stage.chromeOpacity;
      tween.play(
        exitDuration(fromOffset, exitOffset),
        (eased) => {
          stage.dismissY = fromOffset + (exitOffset - fromOffset) * eased;
          stage.paint();
          stage.setChromeOpacity(fromOpacity * (1 - eased));
        },
        () => onDismiss?.()
      );
    };

    const undoPinchClose = () => {
      // A pending write would land a stale pose on top of the spring-back
      stage.cancelScheduledPaint();
      container.classList.remove('is-dismissing');
      const fromZoom = stage.zoom;
      const fromOpacity = stage.chromeOpacity;
      stage.panX = 0;
      stage.panY = 0;
      tween.play(
        PINCH_CLOSE.springBackMs,
        (eased) => {
          stage.zoom = fromZoom + (1 - fromZoom) * eased;
          stage.paint();
          stage.setChromeOpacity(fromOpacity + (1 - fromOpacity) * eased);
        },
        () => stage.clearChromeOpacity()
      );
    };

    const exitShrinking = () => {
      stage.exiting = true;
      stage.cancelScheduledPaint();
      stage.stopCoast();
      const fromZoom = stage.zoom;
      const fromOpacity = stage.chromeOpacity;
      tween.play(
        PINCH_CLOSE.exitMs,
        (eased) => {
          stage.zoom = fromZoom + (PINCH_CLOSE.exitZoom - fromZoom) * eased;
          stage.paint();
          imgEl.style.opacity = String(1 - eased);
          stage.setChromeOpacity(fromOpacity * (1 - eased));
        },
        () => onDismiss?.()
      );
    };

    return {
      // The double-click and double-tap zoom about a point on screen
      toggleZoomAt(clientX, clientY) {
        const box = mediaEl.getBoundingClientRect();
        zoomTo(tapZoomTarget(stage.zoom, stage.panX, stage.panY, clientX - box.left - box.width / 2, clientY - box.top - box.height / 2));
      },
      undoDragDown,
      exitDownward,
      undoSwipe,
      slideTo,
      undoPinchClose,
      exitShrinking,
      dropOutgoingSlide,
      // Teardown's slide cleanup, run before the tween drops: lands the incoming picture centered and opaque so the close never measures it part-way. An exit keeps the picture it is carrying off.
      endSlide() {
        dropOutgoingSlide();
        if (stage.exiting || (stage.swipeX === 0 && !stage.slideHold)) return;
        stage.swipeX = 0;
        imgEl.style.removeProperty('opacity');
        stage.slideHold = false;
        stage.paint();
      },
    };
  }

  // Ported from src/core/viewer-gestures/pointer-route.ts: the wheel, the double-click, and the drag that pans a zoomed picture with a mouse, a trackpad or a pen. Fingers take the touch route instead. Returns what releases its drag state, its listeners going with signal.
  function attachPointerRoute(parts) {
    const { imgEl, mediaEl, container, stage, tween, exits, census, openedAt, signal } = parts;
    let dragPointerId = null;
    let pressX = 0;
    let pressY = 0;
    let pressTime = 0;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    // On the viewer rather than body, so the class restyles only the viewer, which covers the window anyway
    const showGrabbing = (grabbing) => {
      container.classList.toggle('is-grabbing', grabbing);
    };

    // Help's wheel works anywhere over the picture area, so the space around the picture zooms and pans too
    const onWheel = (e) => {
      if (stage.exiting) return;
      // A zoom animation still running lands first, so the wheel starts from where it was headed
      tween.finishNow();
      // A trackpad pinch arrives as a Ctrl wheel on every platform
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const zoom = limitZoom(stage.zoom + wheelZoomChange(e.deltaY, e.deltaMode, IS_MACOS));
        if (zoom === stage.zoom) return;
        const box = mediaEl.getBoundingClientRect();
        const focusX = e.clientX - box.left - box.width / 2;
        const focusY = e.clientY - box.top - box.height / 2;
        stage.panX = zoomAround(stage.panX, stage.zoom, zoom, focusX);
        stage.panY = zoomAround(stage.panY, stage.zoom, zoom, focusY);
        stage.zoom = zoom;
        // Back at 1x, Help's pan reads 0, so zooming out never strands the picture off center
        if (zoom <= 1) {
          stage.panX = 0;
          stage.panY = 0;
        }
        stage.schedulePaint();
        return;
      }
      // Help leaves a plain wheel at 1x to the page, uncanceled
      if (stage.zoom <= 1) return;
      e.preventDefault();
      stage.panX -= WHEEL.panGain * e.deltaX;
      stage.panY -= WHEEL.panGain * e.deltaY;
      stage.schedulePaint();
    };

    const zoomOnDoubleClick = (e) => {
      // Help ignores a double-click on the picture area around the picture
      if (e.target !== imgEl || stage.exiting) return;
      // Help ignores a double-click under about 400ms after a tap lifts, the taps having zoomed through the touch route already
      if (census.isTouchMadeMouse()) return;
      // Help ignores a double-click within about 300ms of opening, so the click that opened it cannot pair with the next one
      if (Date.now() - openedAt < TAP_ZOOM.openGuardMs) return;
      exits.toggleZoomAt(e.clientX, e.clientY);
    };

    // Help's drag starts only on the picture
    const startDrag = (e) => {
      if (e.pointerType === 'touch' || stage.exiting) return;
      // A zoom animation still running lands first, so a drag starts from where it was headed
      tween.finishNow();
      // Only the primary pointer's main button drags, and only a picture zoomed past 1x, the one with room to pan
      if (!(e.isPrimary && e.button === 0 && stage.zoom > 1)) return;
      stage.stopCoast();
      dragPointerId = e.pointerId;
      pressX = e.clientX;
      pressY = e.clientY;
      pressTime = e.timeStamp;
      dragging = false;
      // Captured, so the rest of the drag reaches the picture wherever the pointer goes, with no window listener to manage
      imgEl.setPointerCapture(e.pointerId);
    };

    const followDrag = (e) => {
      // Only the pressed pointer: a hovering mouse or pen moves over the picture too
      if (e.pointerId !== dragPointerId) return;
      if (!dragging) {
        // Under the threshold the press is still a click, which neither pans nor shows the grab cursor
        if (Math.hypot(e.clientX - pressX, e.clientY - pressY) < DRAG_ARM_PX) return;
        dragging = true;
        showGrabbing(true);
        // Help's arming move pans its whole travel, so this first step and its velocity sample run from the press
        lastX = pressX;
        lastY = pressY;
        stage.restartPanClock(pressTime);
      }
      stage.samplePan(e.clientX - lastX, e.clientY - lastY, e.timeStamp);
      lastX = e.clientX;
      lastY = e.clientY;
      stage.schedulePaint();
    };

    const endDrag = (e, coast) => {
      if (e.pointerId !== dragPointerId) return;
      if (imgEl.hasPointerCapture(e.pointerId)) imgEl.releasePointerCapture(e.pointerId);
      dragPointerId = null;
      if (!dragging) return;
      dragging = false;
      showGrabbing(false);
      if (coast) stage.launchCoast();
    };

    mediaEl.addEventListener('wheel', onWheel, { passive: false, signal });
    mediaEl.addEventListener('dblclick', zoomOnDoubleClick, { signal });
    imgEl.addEventListener('pointerdown', startDrag, { signal });
    imgEl.addEventListener('pointermove', followDrag, { signal });
    imgEl.addEventListener('pointerup', (e) => endDrag(e, true), { signal });
    // A canceled drag never coasts
    imgEl.addEventListener('pointercancel', (e) => endDrag(e, false), { signal });

    return () => {
      if (dragPointerId !== null && imgEl.hasPointerCapture(dragPointerId)) imgEl.releasePointerCapture(dragPointerId);
      dragPointerId = null;
      dragging = false;
      // A teardown mid-drag gets no pointerup, and the viewer stays on the page through the close animation
      showGrabbing(false);
    };
  }

  // Ported from src/core/viewer-gestures/touch-route.ts: fingers on the media box, for the pan, the pinch, the swipe, the drag-down dismiss, pinch-to-close and the double-tap. A pen takes the pointer route instead. It holds nothing a teardown must release beyond its listeners, which go with signal.
  function attachTouchRoute(parts) {
    const { mediaEl, container, stage, tween, exits, census, signal } = parts;
    const fingers = createFingerTracker();
    const tapPairs = createTapPairDetector();

    // Where a one-finger gesture landed, or where the finger a pinch left behind rests
    let pressX = 0;
    let pressY = 0;
    // On Help, the finger a pinch leaves behind cannot pan, so only a single finger landing on a zoomed picture allows it
    let panAllowed = false;
    // Past the arming travel; until then the finger can still be a tap
    let panMoving = false;
    let pinching = false;
    let pinchClosing = false;
    let swiping = false;
    let dismissing = false;
    let swipeVelocity = 0;
    let swipeSampleX = 0;
    let dismissVelocity = 0;
    let dismissSampleY = 0;
    let intentSampledAt = 0;
    // Taken as the second finger lands; every pinch frame derives from it rather than from the frame before, so rounding cannot drift a long pinch. A zero distance means none is held.
    const anchor = { distance: 0, zoom: 1, centerX: 0, centerY: 0, panX: 0, panY: 0 };

    // A pen drag arms neither a swipe nor a dismiss, as on Help. WebKit types Pencil touches stylus; Chromium's pen touches are the census's.
    const fingersIn = (list) =>
      Array.from(list).filter((touch) => touch.touchType !== 'stylus' && !census.isPenTouch(touch.identifier));

    const takeAnchor = (first, second) => {
      anchor.distance = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
      anchor.zoom = stage.zoom;
      anchor.centerX = (first.clientX + second.clientX) / 2;
      anchor.centerY = (first.clientY + second.clientY) / 2;
      anchor.panX = stage.panX;
      anchor.panY = stage.panY;
    };

    const startOneFinger = (finger, time) => {
      pressX = finger.clientX;
      pressY = finger.clientY;
      swiping = false;
      swipeVelocity = 0;
      swipeSampleX = finger.clientX;
      dismissing = false;
      dismissVelocity = 0;
      dismissSampleY = finger.clientY;
      intentSampledAt = time;
      if (stage.zoom > 1) {
        panAllowed = true;
        panMoving = false;
      }
    };

    const startPinch = (first, second) => {
      pinching = true;
      panAllowed = false;
      // On Help, a second finger leaves a swipe's offset standing, so the swipe ends here without springing back
      swiping = false;
      if (dismissing) {
        dismissing = false;
        exits.undoDragDown();
      }
      // Taken now, not on the first two-finger move, so a third finger landing before any move freezes the pinch against this moment
      takeAnchor(first, second);
    };

    const movePinch = (first, second, firstBefore, secondBefore) => {
      const box = mediaEl.getBoundingClientRect();
      const boxCenterX = box.left + box.width / 2;
      const boxCenterY = box.top + box.height / 2;
      // Coincident fingers leave no distance to divide by: the anchor is retaken from where the fingers were last, until they have parted
      if (anchor.distance === 0) takeAnchor(firstBefore, secondBefore);
      if (anchor.distance === 0) return;
      const ratio = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY) / anchor.distance;
      // On Help, only a pinch begun at 1x closes; one begun zoomed in stops at 1x
      if (anchor.zoom <= 1 && ratio < 1) {
        pinchClosing = true;
        container.classList.add('is-dismissing');
        stage.zoom = Math.max(PINCH_CLOSE.zoomFloor, ratio);
        stage.panX = 0;
        stage.panY = 0;
        stage.schedulePaint();
        stage.setChromeOpacity(pinchCloseChromeOpacity(stage.zoom));
        return;
      }
      // Spreading back out leaves the close and carries on as a pinch, chrome restored
      if (pinchClosing) {
        pinchClosing = false;
        container.classList.remove('is-dismissing');
        stage.clearChromeOpacity();
      }
      const zoom = limitZoom(anchor.zoom * ratio);
      stage.panX = pinchPan(anchor.centerX - boxCenterX, anchor.panX, anchor.zoom, (first.clientX + second.clientX) / 2 - boxCenterX, zoom);
      stage.panY = pinchPan(anchor.centerY - boxCenterY, anchor.panY, anchor.zoom, (first.clientY + second.clientY) / 2 - boxCenterY, zoom);
      stage.zoom = zoom;
      stage.schedulePaint();
    };

    const takeIntent = (dx, dy) => {
      const intent = readOneFingerIntent({ dx, dy, zoom: stage.zoom, panX: stage.panX, reachX: stage.reachX() });
      if (intent === 'swipe') {
        swiping = true;
        panAllowed = false;
      } else if (intent === 'dismiss') {
        dismissing = true;
        // The drag-down takes over from any swipe offset a second finger left standing
        stage.swipeX = 0;
        container.classList.add('is-dismissing');
      }
    };

    const moveOneFinger = (finger, before, time) => {
      const dx = finger.clientX - pressX;
      const dy = finger.clientY - pressY;
      // On Help, the intent is read again on every move until it settles, so a zoomed pan reaching its edge mid-drag turns into a swipe
      if (!swiping && !dismissing) takeIntent(dx, dy);

      if (swiping) {
        swipeVelocity = blendVelocity(swipeVelocity, finger.clientX - swipeSampleX, time - intentSampledAt);
        swipeSampleX = finger.clientX;
        intentSampledAt = time;
        // Help's swipe follows the whole travel from the press, the arming move included
        stage.swipeX = dx;
        stage.paint();
      } else if (dismissing) {
        dismissVelocity = blendVelocity(dismissVelocity, finger.clientY - dismissSampleY, time - intentSampledAt);
        dismissSampleY = finger.clientY;
        intentSampledAt = time;
        // Held at the start when the finger goes back above where it landed, never moved upward
        stage.dismissY = Math.max(0, dy);
        stage.paint();
        stage.setChromeOpacity(dismissChromeOpacity(stage.dismissY, container.offsetHeight));
      } else if (panAllowed) {
        const arming = !panMoving && Math.hypot(dx, dy) >= DRAG_ARM_PX;
        if (arming) {
          panMoving = true;
          // Restarted here, so the time spent under the threshold cannot dilute the first sample: the arming move samples no velocity
          stage.restartPanClock(time);
        }
        if (!panMoving) return;
        // Help's arming move pans its whole travel from the press
        const fromX = arming ? pressX : before.clientX;
        const fromY = arming ? pressY : before.clientY;
        stage.samplePan(finger.clientX - fromX, finger.clientY - fromY, time);
        stage.schedulePaint();
      }
    };

    const endPinch = (down) => {
      pinching = false;
      if (pinchClosing) {
        pinchClosing = false;
        if (stage.zoom < PINCH_CLOSE.commitBelow) exits.exitShrinking();
        else exits.undoPinchClose();
        return;
      }
      // On Help, the finger a pinch leaves behind drags from where it rests, not from where the gesture first landed
      if (down.length === 1) {
        pressX = down[0].clientX;
        pressY = down[0].clientY;
      }
    };

    // Flags only: the offsets stay with whatever the release started, a spring-back, a slide-in or an exit, which walks them home
    const clearGesture = () => {
      panAllowed = false;
      panMoving = false;
      swiping = false;
      dismissing = false;
      pinching = false;
    };

    const cancelGesture = (fingersLeft) => {
      if (fingersLeft < 2) pinching = false;
      // A pinch-to-close the system takes away mid-gesture springs back rather than leaving the picture shrunk and the chrome faded
      if (pinchClosing) {
        pinchClosing = false;
        exits.undoPinchClose();
      }
      if (fingersLeft > 0) return;
      if (swiping) exits.undoSwipe();
      if (dismissing) exits.undoDragDown();
      // A canceled gesture never coasts, and stops a coast already running
      stage.stopCoast();
      clearGesture();
    };

    const releaseGesture = (released, time) => {
      const panned = panAllowed && panMoving;
      // A swipe settles first, then a drag-down, and only a finger that never panned can be a tap
      if (swiping) {
        const direction = swipeOutcome({ dx: released.clientX - pressX, velocity: swipeVelocity, zoom: stage.zoom, width: mediaEl.clientWidth });
        if (direction === 0) exits.undoSwipe();
        else exits.slideTo(direction);
      } else if (dismissing) {
        const commits = dismissCommits({ distance: released.clientY - pressY, downwardVelocity: dismissVelocity, height: mediaEl.clientHeight });
        if (commits) exits.exitDownward();
        else exits.undoDragDown();
      } else if (!panned) {
        const wobble = Math.max(Math.abs(released.clientX - pressX), Math.abs(released.clientY - pressY));
        const paired = tapPairs.release({ x: released.clientX, y: released.clientY, time, wobble });
        if (paired) exits.toggleZoomAt(released.clientX, released.clientY);
      }
      clearGesture();
      if (panned && stage.zoom > 1) stage.launchCoast();
    };

    const onTouch = (e) => {
      const down = fingersIn(e.touches);
      const changed = fingersIn(e.changedTouches);
      // Nothing a finger did
      if (changed.length === 0) return;
      if (stage.exiting) return;

      if (e.type === 'touchstart') {
        // Help stops a coast where it stands when a new touch lands
        stage.stopCoast();
        // A new gesture must start from the state the user sees landing
        tween.finishNow();
        // On Help, a third finger starts nothing, which freezes the gesture while it is down
        if (down.length === 1) startOneFinger(down[0], e.timeStamp);
        else if (down.length === 2) startPinch(down[0], down[1]);
      }

      const { primary, secondary, primaryPrevious, secondaryPrevious } = fingers.update(down);
      if (primary && primaryPrevious) {
        if (pinching && down.length === 2 && secondary && secondaryPrevious) {
          movePinch(primary, secondary, primaryPrevious, secondaryPrevious);
        } else if (!pinching && down.length === 1) {
          moveOneFinger(primary, primaryPrevious, e.timeStamp);
        }
      }
      // Down to one finger: the next pinch takes a fresh anchor
      if (!secondary) anchor.distance = 0;

      if (e.type === 'touchend' && pinching && down.length < 2) {
        endPinch(down);
        // A pinch-to-close exit now owns the picture, and a stray tap pair would start a zoom over it
        if (stage.exiting) return;
      }
      if (e.type === 'touchcancel') {
        cancelGesture(down.length);
        return;
      }
      if (e.type === 'touchend' && down.length === 0) releaseGesture(changed[0], e.timeStamp);
    };

    // On the media box, so a touch starting on the close button or in the safe-area padding starts nothing. Passive, since the viewer's touch-action: none already opts out of every default.
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      mediaEl.addEventListener(type, onTouch, { passive: true, signal });
    }
  }

  // Ported from src/core/image-viewer-gestures.ts, which puts the gestures together: one stage holding the picture's pose, the pointer route for the wheel, the double-click and a mouse, trackpad or pen drag, and the touch route for fingers

  // The close state before the gestures attach, when nothing has moved
  const IDLE_CLOSE_STATE = { zoom: 1, exiting: false };

  // Sets up the viewer's gestures without attaching them: a gesture writes the picture's inline transform, which the running open animation overrides, so an early write would stay hidden and then jump into effect when the animation ends.
  // container is the viewer: it carries is-zoomed, is-dismissing and is-grabbing, takes the input census, and its height spans the drag-down fade and exit. mediaEl, the picture area, takes the wheel, double-click and touch listeners, and every other measurement reads it. chrome is the backdrop and close button the drag-down and pinch-to-close fade with the finger. onDismiss tears the viewer down once a drag-down or pinch-to-close exit has carried the picture away, so nothing shrinks back. onSwipeNavigate steps one picture for a committed swipe (1 next, -1 previous) and returns whether it moved; left out, every swipe springs back.
  function setupGestures(imgEl, container, mediaEl, chrome, onDismiss, onSwipeNavigate) {
    // Taken here, in the viewer's own open path, so the double-click guard times from the open rather than from attach
    const openedAt = Date.now();
    // The modules an attach builds, kept for the controls
    let attached = null;

    const attach = () => {
      const stage = createImageStage(imgEl, mediaEl, container, chrome);
      const tween = createFrameTween();
      const exits = createViewerExits({ imgEl, mediaEl, container, stage, tween, onDismiss, onSwipeNavigate });
      const listeners = new AbortController();
      const gestures = { stage, tween, exits, listeners, releasePointerDrag: null };
      // Kept before any listener registers, so a throw part-way still leaves cleanup able to remove the ones that did
      attached = gestures;
      const { signal } = listeners;
      const census = watchInputCensus(container, signal);
      gestures.releasePointerDrag = attachPointerRoute({ imgEl, mediaEl, container, stage, tween, exits, census, openedAt, signal });
      attachTouchRoute({ mediaEl, container, stage, tween, exits, census, signal });
      // A new source can lay out at another size, so the pan is clamped again; the zoom stays, since resetZoom is what drops it
      imgEl.addEventListener(
        'load',
        () => {
          if (stage.exiting) return;
          stage.clampPan();
          stage.paint();
        },
        { signal }
      );
    };

    return {
      // Removes the gestures. Safe to repeat.
      cleanup: () => {
        if (!attached) return;
        const { stage, tween, exits, listeners, releasePointerDrag } = attached;
        // Before the tween drops, which would strand a slide-in part-way
        exits.endSlide();
        listeners.abort();
        releasePointerDrag?.();
        stage.cancelScheduledPaint();
        stage.stopCoast();
        // Dropped, never finished: finishing an exit would run onDismiss on a viewer already closing
        tween.drop();
      },

      // Drops zoom and pan at once, so a picture stepped to starts at 1x
      resetZoom: () => {
        if (!attached || attached.stage.exiting) return;
        const { stage, tween, exits } = attached;
        // A step taken mid-slide resets through here, and the picture it brings must swap in with nothing sliding over it
        exits.dropOutgoingSlide();
        // Finished, not dropped: a spring-back caught mid-run would leave the chrome part-faded with nothing to finish it
        tween.finishNow();
        stage.stopCoast();
        stage.zoom = 1;
        stage.panX = 0;
        stage.panY = 0;
        stage.swipeX = 0;
        stage.dismissY = 0;
        container.classList.remove('is-dismissing');
        // slideHold stays: a swipe commit stepping right now resets through here and still needs it, and a running slide-in's finish above has already cleared it
        stage.clampPan();
        stage.paint();
      },

      // The viewer's only attachment path, called once the open animation ends or is skipped and on every load of a picture it waited on. A no-op once attached, and until the picture is complete.
      ensureGestures: () => {
        if (attached) return;
        // The viewer never shows a partial picture, so until it is complete there is nothing on screen to move, and a broken one (complete with no pixels) never attaches
        if (!(imgEl.complete && imgEl.naturalWidth > 0)) return;
        attach();
      },

      // One = (1) or - (-1) step, unanimated. A no-op before attach and during an exit.
      zoomByStep: (direction) => {
        if (!attached || attached.stage.exiting) return;
        const { stage, tween } = attached;
        // A zoom animation still running lands first, so the step starts from where it was headed
        tween.finishNow();
        const before = stage.zoom;
        stage.zoom = nextKeyZoom(before, direction);
        // Coming back to 1x drops the pan, as the wheel's does
        if (stage.zoom <= 1 && before > 1) {
          stage.panX = 0;
          stage.panY = 0;
        }
        stage.schedulePaint();
      },

      // What a close needs to know, read before the close tears the gestures down: the zoom it would animate from (only 1x shrinks back into the page) and whether a drag-down or pinch-to-close exit is already carrying the picture away
      getCloseState: () => (attached ? { zoom: attached.stage.zoom, exiting: attached.stage.exiting } : IDLE_CLOSE_STATE),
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
      { backdropEl, closeEl },
      // A drag-down or pinch-to-close has already carried the picture off, so nothing shrinks back
      () => destroy(),
      // A page with one picture passes nothing, so its swipes spring back without building a slide; step returns whether it moved
      images.length > 1 ? (direction) => step(direction) : undefined
    );

    // The page behind stays put while the viewer is open. Help's page never scrolls the window; Quartz's does. The scrollbar's space is kept where the page had one, so nothing shifts sideways.
    const root = document.documentElement;
    // Read before the page is locked, so the test doesn't lay out the whole page again under the new class
    const pageScrolls = root.scrollHeight > root.clientHeight;
    root.classList.add(OPEN_PAGE_CLASS);
    root.classList.toggle(`${OPEN_PAGE_CLASS}-scrollbar`, pageScrolls);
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
        revealChrome();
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

    // Help's keys, on the viewer itself, which holds focus: Escape closes, Space closes on release (so a held Space keeps it open), = and - zoom, the arrows step; other keys with a modifier are left to the browser.
    containerEl.addEventListener('keydown', (e) => {
      if (closing) return;
      // = and - zoom, alone or with Ctrl or Cmd as on Help, so the browser's own page zoom doesn't run while the viewer is open; with Alt alone they are left to the browser
      if ((e.key === '=' || e.key === '-') && (e.ctrlKey || e.metaKey || !e.altKey)) {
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
