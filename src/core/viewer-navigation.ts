/**
 * Pure deciders for image viewer navigation: the index stepper that arrow keys and swipes share, the swipe arm and commit tests, and the key zoom step.
 *
 * The stepper mirrors the stepping rules of `createSlideshowNavigator` in slideshow.ts: navigation always wraps at the ends, and known-broken entries are skipped with an exhaustion guard. The swipe deciders port the native image viewer's `checkEdges`, `detectGesture` and `commitHorizontalSwipe`.
 */

/** Native's zoom ceiling, shared by every zoom path — wheel, pinch, keys. */
export const VIEWER_MAX_ZOOM = 10;
/** The multiplicative step of native's `=` and `-` keys. */
const KEY_ZOOM_FACTOR = 1.2;

/** Travel a one-finger drag must exceed before native's `detectGesture` arms anything — the swipe here and the dismiss in image-viewer-gestures.ts share it. */
export const GESTURE_MIN_TRAVEL_PX = 20;
/** A swipe must be this many times more horizontal than vertical, so a loose diagonal drag arms nothing. */
const SWIPE_AXIS_DOMINANCE = 2.5;
/** Slack at a pan bound, so a zoomed swipe arms without the pan having to rest exactly on the edge. */
const SWIPE_EDGE_TOLERANCE_PX = 10;
/** Release velocity, in screen px/ms, that commits a swipe however short it was. */
const SWIPE_COMMIT_VELOCITY = 0.4;
/** Fraction of the container width a slow swipe must cover to commit. */
const SWIPE_COMMIT_WIDTH_FRACTION = 0.33;
/** Fraction of the container width a zoomed flick must also cover, so a fast pan that meets the edge does not navigate on its own. */
const SWIPE_ZOOMED_MIN_WIDTH_FRACTION = 0.1;
/** How far past the container edge an exit travels so the image leaves the screen entirely — shared by the dismiss exit and the swipe's outgoing image. */
export const EXIT_OVERSHOOT_PX = 50;
/** Exit duration from a standstill, and the floor for an exit the finger has nearly finished. */
const EXIT_MAX_MS = 300;
const EXIT_MIN_MS = 80;

/**
 * Next index, wrapping at the ends and skipping broken entries.
 * @returns the next index, or -1 when no move is possible
 */
export function getNextImageIndex(
  current: number,
  direction: 1 | -1,
  urls: string[],
  isBroken: (url: string) => boolean
): number {
  if (urls.length <= 1) return -1;

  const wrap = (index: number): number => {
    if (index < 0) return urls.length - 1;
    if (index >= urls.length) return 0;
    return index;
  };

  let newIndex = wrap(current + direction);

  let skipped = 0;
  while (isBroken(urls[newIndex]) && skipped < urls.length) {
    newIndex = wrap(newIndex + direction);
    skipped++;
  }

  // Exhausted every alternative, or wrapped all the way back to the start point
  if (skipped >= urls.length || newIndex === current) return -1;
  return newIndex;
}

/** Native's `checkEdges`, horizontal half. At 1x there is no pan to run out of, so both edges count as reached. */
export function getHorizontalEdges(
  scale: number,
  panX: number,
  maxPanX: number
): { atLeftEdge: boolean; atRightEdge: boolean } {
  if (scale <= 1) return { atLeftEdge: true, atRightEdge: true };
  return {
    atLeftEdge: panX >= maxPanX - SWIPE_EDGE_TOLERANCE_PX,
    atRightEdge: panX <= SWIPE_EDGE_TOLERANCE_PX - maxPanX,
  };
}

/** Native `detectGesture`'s horizontal branch. A zoomed drag swipes only once the pan can go no further in the drag's direction; until then it is `'blocked'`, which still keeps it from reaching the dismiss test, as native's `else` does. */
export function classifyHorizontalDrag(
  deltaX: number,
  deltaY: number,
  scale: number,
  panX: number,
  maxPanX: number
): 'none' | 'swipe' | 'blocked' {
  const travelX = Math.abs(deltaX);
  if (
    travelX <= GESTURE_MIN_TRAVEL_PX ||
    travelX <= SWIPE_AXIS_DOMINANCE * Math.abs(deltaY)
  ) {
    return 'none';
  }
  const { atLeftEdge, atRightEdge } = getHorizontalEdges(scale, panX, maxPanX);
  return scale <= 1 || (deltaX > 0 && atLeftEdge) || (deltaX < 0 && atRightEdge)
    ? 'swipe'
    : 'blocked';
}

/** Native's `commitHorizontalSwipe`: 1 steps to the next image, -1 to the previous, 0 springs back. A flick follows its velocity even against the drag, and a zoomed flick must also travel a minimum distance. */
export function decideSwipeCommit(
  deltaX: number,
  velocityX: number,
  scale: number,
  width: number
): -1 | 0 | 1 {
  const flung =
    Math.abs(velocityX) > SWIPE_COMMIT_VELOCITY &&
    (scale <= 1 || Math.abs(deltaX) > SWIPE_ZOOMED_MIN_WIDTH_FRACTION * width);
  if (flung) return velocityX > 0 ? -1 : 1;
  if (Math.abs(deltaX) > SWIPE_COMMIT_WIDTH_FRACTION * width) {
    return deltaX > 0 ? -1 : 1;
  }
  return 0;
}

/** The exit duration native's `animateDismiss` and `navigateMedia` share: the more of the exit the finger already covered, the shorter the rest, floored so a nearly finished exit still reads as motion. */
export function computeExitDurationMs(
  travelled: number,
  target: number
): number {
  const remaining = Math.max(0, 1 - Math.abs(travelled) / target);
  return Math.max(EXIT_MIN_MS, Math.round(EXIT_MAX_MS * remaining));
}

/** Native's `=`/`-` key zoom, verbatim: a 1.2x step rounded to one decimal away from the current zoom, so repeated presses land on 1.2, 1.5, 1.8. The product goes through `toFixed(2)` first so float noise cannot push the ceiling or floor a whole tenth. */
export function computeKeyZoom(zoom: number, direction: 1 | -1): number {
  const factor = direction > 0 ? KEY_ZOOM_FACTOR : 1 / KEY_ZOOM_FACTOR;
  const round = direction > 0 ? Math.ceil : Math.floor;
  const stepped = round(10 * Number((zoom * factor).toFixed(2))) / 10;
  return Math.min(VIEWER_MAX_ZOOM, Math.max(1, stepped));
}
