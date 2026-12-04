/**
 * Pairs released taps into a double-tap.
 *
 * Dynamic Views Help's image viewer (`plugins/image-viewer/dist/index.js` in the `quartz-help-kit` repository) carries a hand copy of this module: apply a fix there too.
 */

import { TAP_ZOOM } from './tuning';

/** A finger lifted without having panned. */
export interface TapRelease {
  x: number;
  y: number;
  time: number;
  /** How far the finger moved from where it landed, on its longer axis. */
  wobble: number;
}

export interface TapPairDetector {
  /** Takes a tap; true when it completes a pair. */
  release(tap: TapRelease): boolean;
}

export function createTapPairDetector(): TapPairDetector {
  // Time 0 at the origin stands for no tap: a real tap comes long after its window opened, far outside the pair window
  let lastTime = 0;
  let lastX = 0;
  let lastY = 0;

  const forget = (): void => {
    lastTime = 0;
    lastX = 0;
    lastY = 0;
  };

  return {
    release({ x, y, time, wobble }) {
      // A tap that wandered was a drag: it neither pairs nor replaces the tap before it
      if (wobble >= TAP_ZOOM.wobblePx) return false;
      if (
        time - lastTime < TAP_ZOOM.pairWindowMs &&
        Math.hypot(x - lastX, y - lastY) < TAP_ZOOM.pairSpreadPx
      ) {
        // measured: a third tap starts a fresh pair rather than pairing with the second
        forget();
        return true;
      }
      lastTime = time;
      lastX = x;
      lastY = y;
      return false;
    },
  };
}
