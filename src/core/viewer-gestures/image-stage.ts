/**
 * The image's pose and the chrome's fade: the one writer of the image's transform, the frame its writes coalesce into, and the coast a released pan glides on.
 */

import type { OwnerWindow } from '../../utils/owner-window';
import {
  blendVelocity,
  canLaunchCoast,
  coastFrame,
  hasCoastSettled,
} from './motion';
import { COAST } from './tuning';
import { keepWithin, panReach } from './zoom-math';

/** The chrome a drag-down or pinch-to-close fades by hand with the finger; the titlebar fades through CSS keyed on `is-dismissing`. */
export interface FadingChrome {
  backdropEl: HTMLElement;
  closeEl: HTMLElement;
}

export interface ImageStage {
  zoom: number;
  /** In screen px: the transform translates before it scales. */
  panX: number;
  panY: number;
  /** A swipe's offset, apart from the pan so a spring-back or slide-in can walk it home alone. */
  swipeX: number;
  /** A drag-down's offset, apart from the pan for the same reason. */
  dismissY: number;
  /** Set once an exit starts carrying the clone away, after which every input leaves the image to it. */
  exiting: boolean;
  /** Holds `is-pannable` at the outgoing image's zoom while a slide runs. */
  slideHold: boolean;
  readonly chromeOpacity: number;
  setChromeOpacity(opacity: number): void;
  clearChromeOpacity(): void;
  /** The pan's room each way across, from live sizes. */
  reachX(): number;
  clampPan(): void;
  /** Writes the transform now. */
  paint(): void;
  markPannable(): void;
  /** Clamps and paints on the next frame; a burst of input costs one write per frame. The zoom is never clamped here, since pinch-to-close takes it under 1x. */
  schedulePaint(): void;
  cancelScheduledPaint(): void;
  /** Starts the velocity sample clock at `time`. */
  restartPanClock(time: number): void;
  /** Moves the pan and samples its velocity since the last sample. */
  samplePan(dx: number, dy: number, time: number): void;
  /** Glides on the sampled velocity, if it is fast enough. */
  launchCoast(): void;
  stopCoast(): void;
}

/** Frames go through `win`, the clone's window: a bare global would run a popout's frames on the main window and cancel none of them. */
export function createImageStage(
  imgEl: HTMLImageElement,
  mediaEl: HTMLElement,
  container: HTMLElement,
  chrome: FadingChrome,
  win: OwnerWindow
): ImageStage {
  let opacity = 1;
  let pannableShown = false;
  let paintFrameId = 0;
  let coastFrameId = 0;
  // Per axis: one speed and one heading cannot average across a turn mid-fling
  let velocityX = 0;
  let velocityY = 0;
  let panClock = 0;

  const stage: ImageStage = {
    zoom: 1,
    panX: 0,
    panY: 0,
    swipeX: 0,
    dismissY: 0,
    exiting: false,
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

    // Read live on every call: the box resizes with no `load` on a window resize, a rotation or a split view, and the clone's `contain: strict` keeps the read cheap
    reachX: () => panReach(imgEl.offsetWidth, stage.zoom, mediaEl.offsetWidth),

    clampPan() {
      stage.panX = keepWithin(stage.panX, stage.reachX());
      stage.panY = keepWithin(
        stage.panY,
        panReach(imgEl.offsetHeight, stage.zoom, mediaEl.offsetHeight)
      );
    },

    paint() {
      // The swipe and drag-down offsets join the pan in the image's own translate: translating the media box instead would carry a running slide's outgoing image along
      imgEl.style.transform = `translate(${stage.panX + stage.swipeX}px, ${stage.panY + stage.dismissY}px) scale(${stage.zoom})`;
      stage.markPannable();
    },

    markPannable() {
      if (stage.slideHold) return;
      const pannable = stage.zoom > 1;
      // Written only on a change: this runs every gesture frame, and each class write restyles the `contain: strict` clone
      if (pannable === pannableShown) return;
      pannableShown = pannable;
      container.classList.toggle('is-pannable', pannable);
    },

    schedulePaint() {
      if (paintFrameId) return;
      // The frame reads the live state, so a reset landing before it is painted, not overwritten by a stale write
      paintFrameId = win.requestAnimationFrame(() => {
        paintFrameId = 0;
        stage.clampPan();
        stage.paint();
      });
    },

    cancelScheduledPaint() {
      if (!paintFrameId) return;
      win.cancelAnimationFrame(paintFrameId);
      paintFrameId = 0;
    },

    restartPanClock(time) {
      panClock = time;
    },

    samplePan(dx, dy, time) {
      velocityX = blendVelocity(velocityX, dx, time - panClock);
      velocityY = blendVelocity(velocityY, dy, time - panClock);
      panClock = time;
      stage.panX += dx;
      stage.panY += dy;
    },

    launchCoast() {
      if (!canLaunchCoast(velocityX, velocityY)) return;
      // Per coast, so a fling after a long pause cannot integrate the gap
      let lastFrameAt: number | null = null;
      const glide = (now: number): void => {
        // measured: native's first coast frame counts 16ms whatever the refresh rate, having no frame before it to measure from
        const elapsed =
          lastFrameAt === null ? COAST.firstFrameMs : now - lastFrameAt;
        lastFrameAt = now;
        const x = coastFrame(
          { position: stage.panX, velocity: velocityX },
          elapsed
        );
        const y = coastFrame(
          { position: stage.panY, velocity: velocityY },
          elapsed
        );
        stage.panX = x.position;
        stage.panY = y.position;
        velocityX = x.velocity;
        velocityY = y.velocity;
        // Painted in place, since the coast already runs in a frame of its own. measured: native's coast clamps at the pan's bound
        stage.clampPan();
        stage.paint();
        if (hasCoastSettled(velocityX, velocityY)) stage.stopCoast();
        else coastFrameId = win.requestAnimationFrame(glide);
      };
      coastFrameId = win.requestAnimationFrame(glide);
    },

    stopCoast() {
      win.cancelAnimationFrame(coastFrameId);
      coastFrameId = 0;
      // Zeroed too: the moving average carries across events, and would seed the next drag with this one's fling
      velocityX = 0;
      velocityY = 0;
    },
  };
  return stage;
}
