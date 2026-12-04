/**
 * What a one-finger drag means, whether a released one commits, and the chrome fade a closing gesture drives. Offsets are screen px from where the finger landed.
 *
 * Dynamic Views Help's image viewer (`plugins/image-viewer/dist/index.js` in the `quartz-help-kit` repository) carries a hand copy of this module: apply a fix there too.
 */

import { DISMISS, ONE_FINGER, PINCH_CLOSE, RELEASE } from './tuning';

/** `'held'` is a zoomed drag across that still has pan room in its direction: it neither swipes nor goes on to the dismiss test. */
export type OneFingerIntent = 'undecided' | 'swipe' | 'dismiss' | 'held';

/** A one-finger drag so far, and the pan it would act on. */
export interface OneFingerDrag {
  dx: number;
  dy: number;
  zoom: number;
  panX: number;
  /** How far the pan may go each way across, at this zoom. */
  reachX: number;
}

/** A released swipe. */
export interface SwipeRelease {
  dx: number;
  /** Signed, so a fling can run against the drag. */
  velocity: number;
  zoom: number;
  width: number;
}

/** A released drag-down. */
export interface DismissRelease {
  distance: number;
  /** Signed, so a fast flick back up does not count. */
  downwardVelocity: number;
  height: number;
}

/** Whether a zoomed pan has run out of room in the drag's direction, give or take the measured slack. */
function isPanAtEdge(dx: number, panX: number, reachX: number): boolean {
  return dx > 0
    ? panX >= reachX - ONE_FINGER.edgeSlackPx
    : panX <= ONE_FINGER.edgeSlackPx - reachX;
}

/** Reads a drag not yet decided. measured: the test across runs first and a drag that passes it never reaches the test down, so a zoomed drag still panning toward its edge cannot dismiss; only a 1x drag down dismisses. */
export function readOneFingerIntent(drag: OneFingerDrag): OneFingerIntent {
  const { dx, dy, zoom, panX, reachX } = drag;
  const across = Math.abs(dx);
  if (
    across > ONE_FINGER.armTravelPx &&
    across > ONE_FINGER.swipeRatio * Math.abs(dy)
  ) {
    return zoom <= 1 || isPanAtEdge(dx, panX, reachX) ? 'swipe' : 'held';
  }
  if (
    zoom <= 1 &&
    dy > ONE_FINGER.armTravelPx &&
    dy > ONE_FINGER.dismissRatio * across
  ) {
    return 'dismiss';
  }
  return 'undecided';
}

/** Where a released swipe goes: 1 to the next image, -1 to the previous, 0 back. measured: a fling follows its velocity even against the drag, and zoomed it must also cover a tenth of the width. */
export function swipeOutcome(release: SwipeRelease): -1 | 0 | 1 {
  const { dx, velocity, zoom, width } = release;
  const flung =
    Math.abs(velocity) > RELEASE.flingSpeed &&
    (zoom <= 1 || Math.abs(dx) > RELEASE.zoomedFlingFraction * width);
  if (flung) return velocity > 0 ? -1 : 1;
  if (Math.abs(dx) > RELEASE.commitFraction * width) return dx > 0 ? -1 : 1;
  return 0;
}

/** Whether a released drag-down closes the viewer: either test carries it. */
export function dismissCommits(release: DismissRelease): boolean {
  return (
    release.downwardVelocity > RELEASE.flingSpeed ||
    release.distance > RELEASE.commitFraction * release.height
  );
}

/** The chrome's opacity at a drag-down `offset`. */
export function dismissChromeOpacity(
  offset: number,
  cloneHeight: number
): number {
  return Math.max(
    DISMISS.chromeFloor,
    1 - offset / (DISMISS.fadeSpanFraction * cloneHeight)
  );
}

/** The chrome's opacity at a pinch-to-close `zoom`, floored where a drag-down's is. */
export function pinchCloseChromeOpacity(zoom: number): number {
  return Math.max(
    DISMISS.chromeFloor,
    (zoom - PINCH_CLOSE.fadeOutZoom) / (1 - PINCH_CLOSE.fadeOutZoom)
  );
}
