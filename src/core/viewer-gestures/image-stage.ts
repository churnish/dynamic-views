/**
 * The image's pose and the chrome's fade: the one writer of the image's transform, the frame its writes coalesce into, and the coast a released pan glides on.
 *
 * Dynamic Views Help's image viewer (`plugins/image-viewer/dist/index.js` in the `quartz-help-kit` repository) carries a hand copy of this module: apply a fix there too.
 */

import type { OwnerWindow } from '../../utils/owner-window';
import {
  canLaunchCoast,
  coastFrame,
  createSpeedSampler,
  hasCoastSettled,
} from './motion';
import { COAST } from './tuning';
import { keepWithin, panReach } from './zoom-math';

/** On the clone while the zoom is past 1x: the open-hand cursor, and the titlebar hidden as native hides it zoomed in. */
const PANNABLE_CLASS = 'is-pannable';
/** On the clone for the whole of a drag-down or pinch-to-close: the titlebar hidden and the close button's opacity transition killed. */
const DISMISSING_CLASS = 'is-dismissing';

/** The chrome a drag-down or pinch-to-close fades by hand with the finger; the titlebar fades through CSS keyed on `is-dismissing`. */
export interface FadingChrome {
  backdropEl: HTMLElement;
  closeEl: HTMLElement;
}

/** A point's offset from the media box's center, in screen px. */
export interface CenterOffset {
  x: number;
  y: number;
}

export interface ImageStageParts {
  imgEl: HTMLImageElement;
  /** The box the image centers in, which bounds the pan. */
  mediaEl: HTMLElement;
  /** The clone, which carries the state classes. */
  container: HTMLElement;
  chrome: FadingChrome;
  /** The clone's window, which every frame goes through: a bare global would run a popout's frames on the main window and cancel none of them. */
  win: OwnerWindow;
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
  /** Shows or drops `is-dismissing`, the CSS half of a closing gesture's fade. */
  setDismissing(dismissing: boolean): void;
  /** Where a client point sits from the media box's center, the point every zoom scales about. */
  centerOffset(clientX: number, clientY: number): CenterOffset;
  /** Sets the zoom, dropping the pan once it is back at 1x. */
  setZoom(zoom: number): void;
  /** The pan's room each way across, from live sizes. */
  reachX(): number;
  clampPan(): void;
  /** Writes the transform now. */
  paint(): void;
  markPannable(): void;
  /** Clamps and paints on the next frame; a burst of input costs one write per frame. The zoom is never clamped here, since pinch-to-close takes it under 1x. */
  schedulePaint(): void;
  cancelScheduledPaint(): void;
  /** Measures the pan's next move and its speed from (`x`, `y`) at `time`, at rest. */
  startPan(x: number, y: number, time: number): void;
  /** Moves the pan by the travel to (`x`, `y`) since the last sample, and samples its speed. */
  followPan(x: number, y: number, time: number): void;
  /** Glides on the sampled speed, if it is fast enough. */
  launchCoast(): void;
  stopCoast(): void;
}

export function createImageStage(parts: ImageStageParts): ImageStage {
  const { imgEl, mediaEl, container, chrome, win } = parts;
  let opacity = 1;
  let pannableShown = false;
  let paintFrameId = 0;
  let coastFrameId = 0;
  // Per axis: one speed and one heading cannot average across a turn mid-fling
  const panSpeedX = createSpeedSampler();
  const panSpeedY = createSpeedSampler();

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
      // Skipped when unchanged: both closing gestures write every move, and rest at their floor or at 1 for long stretches
      if (value === opacity) return;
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

    setDismissing(dismissing) {
      container.classList.toggle(DISMISSING_CLASS, dismissing);
    },

    centerOffset(clientX, clientY) {
      const box = mediaEl.getBoundingClientRect();
      return {
        x: clientX - box.left - box.width / 2,
        y: clientY - box.top - box.height / 2,
      };
    },

    setZoom(zoom) {
      stage.zoom = zoom;
      // measured: back at 1x native's pan reads 0, so zooming out never strands the image off center
      if (zoom <= 1) {
        stage.panX = 0;
        stage.panY = 0;
      }
    },

    // Read live on every call: the box resizes with no `load` on a window resize, a rotation or a split view, and the clone's `contain: strict` keeps the read cheap. At 1x or below the image, capped at 100% of the media box, has no room at all.
    reachX: () =>
      stage.zoom <= 1
        ? 0
        : panReach(imgEl.offsetWidth, stage.zoom, mediaEl.offsetWidth),

    clampPan() {
      // The image is capped at 100% of the media box, so at 1x or below nothing overhangs and there is no layout to read
      if (stage.zoom <= 1) {
        stage.panX = 0;
        stage.panY = 0;
        return;
      }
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
      container.classList.toggle(PANNABLE_CLASS, pannable);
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

    startPan(x, y, time) {
      panSpeedX.reset(x, time);
      panSpeedY.reset(y, time);
    },

    followPan(x, y, time) {
      stage.panX += panSpeedX.sample(x, time);
      stage.panY += panSpeedY.sample(y, time);
    },

    launchCoast() {
      if (!canLaunchCoast(panSpeedX.speed, panSpeedY.speed)) return;
      // Per coast, so a fling after a long pause cannot integrate the gap
      let lastFrameAt: number | null = null;
      const glide = (now: number): void => {
        // measured: native's first coast frame counts 16ms whatever the refresh rate, having no frame before it to measure from
        const elapsed =
          lastFrameAt === null ? COAST.firstFrameMs : now - lastFrameAt;
        lastFrameAt = now;
        const x = coastFrame(
          { position: stage.panX, velocity: panSpeedX.speed },
          elapsed
        );
        const y = coastFrame(
          { position: stage.panY, velocity: panSpeedY.speed },
          elapsed
        );
        stage.panX = x.position;
        stage.panY = y.position;
        panSpeedX.speed = x.velocity;
        panSpeedY.speed = y.velocity;
        // Painted in place, since the coast already runs in a frame of its own. measured: native's coast clamps at the pan's bound
        stage.clampPan();
        stage.paint();
        if (hasCoastSettled(panSpeedX.speed, panSpeedY.speed)) {
          stage.stopCoast();
        } else {
          coastFrameId = win.requestAnimationFrame(glide);
        }
      };
      coastFrameId = win.requestAnimationFrame(glide);
    },

    stopCoast() {
      win.cancelAnimationFrame(coastFrameId);
      coastFrameId = 0;
      // Zeroed too: the moving average carries across events, and would seed the next drag with this one's fling
      panSpeedX.speed = 0;
      panSpeedY.speed = 0;
    },
  };
  return stage;
}
