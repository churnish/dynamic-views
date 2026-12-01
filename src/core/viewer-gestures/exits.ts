/**
 * The animated hand-offs a gesture ends in: the double-click and double-tap zoom, the spring-backs, a committed swipe's slide, and the two exits that carry the clone away before the viewer closes.
 */

import type { OwnerWindow } from '../../utils/owner-window';
import type { FrameTween } from './frame-tween';
import type { ImageStage } from './image-stage';
import { exitDuration } from './motion';
import {
  DISMISS,
  EXIT,
  PINCH_CLOSE,
  SLIDE,
  TAP_ZOOM,
  VIEWER_CURVE_CSS,
} from './tuning';
import { tapZoomTarget, type ZoomPose } from './zoom-math';

/** The outgoing image's centering box while a slide runs. */
const SLIDE_CLASS = 'dynamic-views-viewer-slide';

export interface ViewerExitParts {
  imgEl: HTMLImageElement;
  mediaEl: HTMLElement;
  container: HTMLElement;
  stage: ImageStage;
  tween: FrameTween;
  win: OwnerWindow;
  onDismiss?: () => void;
  onSwipeNavigate?: (direction: 1 | -1) => boolean;
}

export interface ViewerExits {
  /** The double-click and double-tap zoom about a point on screen. */
  toggleZoomAt(clientX: number, clientY: number): void;
  undoDragDown(): void;
  exitDownward(): void;
  undoSwipe(): void;
  /** Commits a swipe: steps the viewer and slides the outgoing image off while the incoming one slides in. */
  slideTo(direction: 1 | -1): void;
  undoPinchClose(): void;
  exitShrinking(): void;
  /** Removes a running slide's outgoing image. */
  dropOutgoingSlide(): void;
  /** Teardown's slide cleanup, run before the tween drops: lands the incoming image centered and opaque so the close never measures it part-way. An exit keeps the image it is carrying off. */
  endSlide(): void;
}

interface OutgoingSlide {
  wrapper: HTMLElement;
  animation: Animation;
}

export function createViewerExits(parts: ViewerExitParts): ViewerExits {
  const {
    imgEl,
    mediaEl,
    container,
    stage,
    tween,
    win,
    onDismiss,
    onSwipeNavigate,
  } = parts;
  let outgoing: OutgoingSlide | null = null;

  const zoomTo = (target: ZoomPose): void => {
    // A pending write would land a stale pose on top of the animation
    stage.cancelScheduledPaint();
    const from: ZoomPose = {
      zoom: stage.zoom,
      panX: stage.panX,
      panY: stage.panY,
    };
    stage.zoom = target.zoom;
    stage.panX = target.panX;
    stage.panY = target.panY;
    // Clamped once, against the target: clamping each frame would bend the path, as the bounds grow with the zoom
    stage.clampPan();
    const to: ZoomPose = {
      zoom: stage.zoom,
      panX: stage.panX,
      panY: stage.panY,
    };
    tween.play(TAP_ZOOM.durationMs, (eased) => {
      stage.zoom = from.zoom + (to.zoom - from.zoom) * eased;
      stage.panX = from.panX + (to.panX - from.panX) * eased;
      stage.panY = from.panY + (to.panY - from.panY) * eased;
      stage.paint();
    });
  };

  const undoDragDown = (): void => {
    // Dropped here rather than at commit, so the titlebar returns with a spring-back and stays hidden on the way out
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

  const undoSwipe = (): void => {
    const fromOffset = stage.swipeX;
    tween.play(SLIDE.springBackMs, (eased) => {
      stage.swipeX = fromOffset * (1 - eased);
      stage.paint();
    });
  };

  // Removed now rather than when the animation finishes: `cancel()` fires no `finish`, and a close in the same call looks the image up next
  const dropOutgoingSlide = (): void => {
    const slide = outgoing;
    outgoing = null;
    if (!slide) return;
    slide.animation.cancel();
    slide.wrapper.remove();
  };

  /** The outgoing image, copied before navigation swaps the source: a shallow clone keeping its pose, in a wrapper carrying the swipe offset, placed in the media box so it centers as the live image does. */
  const buildOutgoingImage = (): HTMLElement => {
    const wrapper = win.createDiv(SLIDE_CLASS);
    wrapper.style.transform = `translateX(${stage.swipeX}px)`;
    const snapshot = imgEl.cloneNode(false) as HTMLImageElement;
    snapshot.style.transform = `translate(${stage.panX}px, ${stage.panY}px) scale(${stage.zoom})`;
    wrapper.appendChild(snapshot);
    imgEl.before(wrapper);
    return wrapper;
  };

  const slideTo = (direction: 1 | -1): void => {
    // A viewer on a single image passes no callback, so its swipes spring back
    if (!onSwipeNavigate) {
      undoSwipe();
      return;
    }
    dropOutgoingSlide();
    // Before navigating, whose zoom reset would otherwise drop `is-pannable` while the outgoing zoom is still on screen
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
    // measured: native's outgoing image leaves 50px past the media box's edge on the swipe's side, over the exit's run
    const exitDistance = width + EXIT.overshootPx;
    const exitOffset = direction === -1 ? exitDistance : -exitDistance;
    // WAAPI rather than the tween, whose one slot the incoming image's slide-in holds
    const animation = wrapper.animate(
      [
        { transform: `translateX(${releaseOffset}px)` },
        { transform: `translateX(${exitOffset}px)` },
      ],
      {
        duration: exitDuration(releaseOffset, exitDistance),
        easing: VIEWER_CURVE_CSS,
      }
    );
    // Recorded only now: navigation's zoom reset drops whatever outgoing slide is recorded, and would have dropped this one
    const slide: OutgoingSlide = { wrapper, animation };
    outgoing = slide;
    // `onfinish` rather than the `finished` promise, which rejects on the `cancel()` that drops a slide; the wrapper comes from this closure, since a later slide may hold the record by then
    animation.onfinish = () => {
      wrapper.remove();
      if (outgoing === slide) outgoing = null;
    };

    // measured: the incoming image enters from 0.2 of the width on the side opposite the exit, fading up. No opacity is written now: the first frame writes 0 before anything paints.
    const enterOffset =
      (direction === -1 ? -1 : 1) * SLIDE.enterFraction * width;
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

  const exitDownward = (): void => {
    stage.exiting = true;
    stage.cancelScheduledPaint();
    stage.stopCoast();
    // measured: native's image leaves 50px past the clone's bottom edge, over a run shortened by how far the finger already took it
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

  const undoPinchClose = (): void => {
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

  const exitShrinking = (): void => {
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
    toggleZoomAt(clientX, clientY) {
      const box = mediaEl.getBoundingClientRect();
      zoomTo(
        tapZoomTarget(
          stage.zoom,
          stage.panX,
          stage.panY,
          clientX - box.left - box.width / 2,
          clientY - box.top - box.height / 2
        )
      );
    },
    undoDragDown,
    exitDownward,
    undoSwipe,
    slideTo,
    undoPinchClose,
    exitShrinking,
    dropOutgoingSlide,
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
