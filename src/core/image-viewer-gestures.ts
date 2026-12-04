/**
 * The image viewer's gestures, put together from `viewer-gestures/`: one stage holding the image's pose, the pointer route for the wheel, the double-click and a mouse, trackpad or pen drag, and the touch route for fingers, on every platform.
 *
 * Dynamic Views Help's image viewer (`plugins/image-viewer/dist/index.js` in the `quartz-help-kit` repository) carries a hand copy of these modules: apply a fix or tuning change there too.
 */

import { getOwnerWindow } from '../utils/owner-window';
import {
  createViewerAnimations,
  type ViewerAnimations,
} from './viewer-gestures/animations';
import {
  createFrameTween,
  type FrameTween,
} from './viewer-gestures/frame-tween';
import {
  createImageStage,
  type FadingChrome,
  type ImageStage,
} from './viewer-gestures/image-stage';
import { watchInputCensus } from './viewer-gestures/input-census';
import { attachPointerRoute } from './viewer-gestures/pointer-route';
import { attachTouchRoute } from './viewer-gestures/touch-route';
import { nextKeyZoom } from './viewer-gestures/zoom-math';

/** What a close needs to know from the gestures, read before the close tears them down. */
interface GestureCloseState {
  /** The zoom the close would animate from; only 1x can land on the card. */
  zoom: number;
  /** A drag-down or pinch-to-close exit is already carrying the clone away. */
  exiting: boolean;
}

/** The close state before the gestures attach, when nothing has moved. Shared with the image viewer's own fallback so the two cannot drift apart. */
export const IDLE_CLOSE_STATE: Readonly<GestureCloseState> = {
  zoom: 1,
  exiting: false,
};

export interface ViewerGestureControls {
  /** Removes the gestures. Safe to repeat. */
  cleanup: () => void;
  /** Drops zoom and pan at once, so a navigated image starts at 1x. */
  resetZoom: () => void;
  /** Attaches the gestures: the image viewer's only attachment path, called once the open animation ends or is skipped and on every load of a picture it waited on. A no-op once attached, and until the picture is complete. */
  ensureGestures: () => void;
  /** One `=` (1) or `-` (-1) step, unanimated. A no-op before attach and during an exit. */
  zoomByStep: (direction: 1 | -1) => void;
  /** 1x and not exiting before attach. */
  getCloseState: () => GestureCloseState;
}

/** What the image viewer hands the gestures. */
export interface ViewerGestureParts {
  /** The image the gestures transform. */
  imgEl: HTMLImageElement;
  /** The clone. It carries `is-pannable`, `is-dismissing` and `is-grabbing`, takes the input census, and its height spans the drag-down fade and exit. */
  container: HTMLElement;
  /** The inset media box the image sits in. It takes the wheel, double-click and touch listeners, and every other measurement reads it: the pan bounds, the zoom centers, the swipe width, the drag-down commit height and the slide distances. */
  mediaEl: HTMLElement;
  /** The backdrop and close button the drag-down and pinch-to-close fade with the finger. */
  chrome: FadingChrome;
  /** Destroys the image viewer once a drag-down or pinch-to-close exit has carried the clone away, so the caller must skip its own close animation. */
  onDismiss?: () => void;
  /** Steps the image viewer one image for a committed swipe (1 next, -1 previous) and returns whether it moved. Left out, every swipe springs back. */
  onSwipeNavigate?: (direction: 1 | -1) => boolean;
}

/** The modules an attach builds, kept for the controls. */
interface AttachedGestures {
  stage: ImageStage;
  tween: FrameTween;
  animations: ViewerAnimations;
  listeners: AbortController;
  releasePointerDrag: (() => void) | null;
}

/** Sets up the image viewer's gestures without attaching them: a gesture writes `imgEl.style.transform`, which the running open animation outranks, so an early write would be swallowed and then jump into effect when the animation ends. */
export function setupImageViewerGestures(
  parts: ViewerGestureParts
): ViewerGestureControls {
  const { imgEl, container, mediaEl, chrome, onDismiss, onSwipeNavigate } =
    parts;
  // Taken here, in the image viewer's own open path, so the double-click guard times from the open rather than from attach
  const openedAt = Date.now();
  // Written at setup rather than attach, since nothing attaches while the first picture is broken: the overlay covers the window, so a drag started on the image would have nowhere to land
  imgEl.draggable = false;
  const win = getOwnerWindow(container);
  let attached: AttachedGestures | null = null;

  const attach = (): void => {
    const stage = createImageStage({ imgEl, mediaEl, container, chrome, win });
    const tween = createFrameTween(win);
    const animations = createViewerAnimations({
      imgEl,
      mediaEl,
      container,
      stage,
      tween,
      win,
      onDismiss,
      onSwipeNavigate,
    });
    const listeners = new AbortController();
    const gestures: AttachedGestures = {
      stage,
      tween,
      animations,
      listeners,
      releasePointerDrag: null,
    };
    // Kept before any listener registers, so a throw part-way still leaves `cleanup` able to remove the ones that did
    attached = gestures;
    const { signal } = listeners;
    const census = watchInputCensus(container, signal);
    gestures.releasePointerDrag = attachPointerRoute({
      imgEl,
      mediaEl,
      container,
      stage,
      tween,
      animations,
      census,
      openedAt,
      signal,
    });
    attachTouchRoute({
      mediaEl,
      container,
      stage,
      tween,
      animations,
      census,
      signal,
    });
    // A new source can lay out at another size, so the pan is clamped again; the zoom stays, since `resetZoom` is what drops it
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
    cleanup: () => {
      if (!attached) return;
      const { stage, tween, animations, listeners, releasePointerDrag } =
        attached;
      // Before the tween drops, which would strand a slide-in part-way
      animations.endSlide();
      listeners.abort();
      releasePointerDrag?.();
      stage.cancelScheduledPaint();
      stage.stopCoast();
      // Dropped, never finished: finishing an exit would run `onDismiss` on a viewer already closing
      tween.drop();
    },

    resetZoom: () => {
      if (!attached || attached.stage.exiting) return;
      const { stage, tween, animations } = attached;
      // A broken incoming picture retries through here mid-slide, and the retry must swap in with nothing sliding over it
      animations.dropOutgoingSlide();
      // Finished, not dropped: a spring-back caught mid-run would leave the chrome part-faded with nothing to finish it
      tween.finishNow();
      stage.stopCoast();
      stage.zoom = 1;
      stage.panX = 0;
      stage.panY = 0;
      stage.swipeX = 0;
      stage.dismissY = 0;
      stage.setDismissing(false);
      // `slideHold` stays: a swipe commit navigating right now resets through here and still needs it, and a running slide-in's finish above has already cleared it
      stage.clampPan();
      stage.paint();
    },

    ensureGestures: () => {
      if (attached) return;
      // The image viewer never shows a partial picture, so until it is complete there is nothing on screen to move, and a broken one (complete with no pixels) never attaches
      if (!(imgEl.complete && imgEl.naturalWidth > 0)) return;
      attach();
    },

    zoomByStep: (direction) => {
      if (!attached || attached.stage.exiting) return;
      const { stage, tween } = attached;
      // A zoom animation still running lands first, so the step starts from where it was headed
      tween.finishNow();
      stage.setZoom(nextKeyZoom(stage.zoom, direction));
      stage.schedulePaint();
    },

    getCloseState: () =>
      attached
        ? { zoom: attached.stage.zoom, exiting: attached.stage.exiting }
        : IDLE_CLOSE_STATE,
  };
}
