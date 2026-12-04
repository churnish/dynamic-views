/**
 * The numbers the image viewer's gestures run on, each measured on the native image viewer at runtime (Obsidian 1.15.1, desktop popout and Android). Distances are screen px, speeds px/ms.
 *
 * Dynamic Views Help's image viewer (`plugins/image-viewer/dist/index.js` in the `quartz-help-kit` repository) carries a hand copy of these modules: apply a fix or tuning change there too.
 */

/** measured: the wheel, the keys and a pinch all stop at 1x and 10x. */
export const ZOOM_RANGE = { min: 1, max: 10 } as const;

/** measured: a Ctrl or Cmd wheel adds −delta / 150 to the zoom, a line counting 40px and a page 800px, doubled on macOS when the raw `deltaY` is fractional; a plain wheel on a zoomed image pans 1.5px per px of delta. */
export const WHEEL = {
  pxPerLine: 40,
  pxPerPage: 800,
  pxPerZoomUnit: 150,
  trackpadBoost: 2,
  panGain: 1.5,
} as const;

/** measured: a mouse drag or a finger pan on a zoomed image starts at 5px of travel (4.9 does not), and moves the whole 5px on that move. */
export const DRAG_ARM_PX = 5;

/** measured: the release speed is a moving average weighing the newest move half; each coast frame moves by it and then halves it per 200ms; nothing coasts under 0.03, a coast stops near 0.1/16, and its first frame counts 16ms whatever the refresh rate. */
export const COAST = {
  smoothing: 0.5,
  halfLifeMs: 200,
  launchSpeed: 0.03,
  restSpeed: 0.1 / 16,
  firstFrameMs: 16,
} as const;

/** measured: a double-click or double-tap zooms to 2.5x over 250ms; two taps pair when released under 300ms and 40px apart with neither moving 10px; a double-click 282ms after the open does nothing, one 325ms after zooms. */
export const TAP_ZOOM = {
  level: 2.5,
  pairWindowMs: 300,
  pairSpreadPx: 40,
  wobblePx: 10,
  openGuardMs: 300,
  durationMs: 250,
} as const;

/** measured: a mouse event counts as one a touch made while a touch is down and for this long after the last lifts; on Android, native ignores a `dblclick` 381ms after a tap's `touchend` and zooms on one 422ms after. */
export const TOUCH_SYNTHESIS_WINDOW_MS = 400;

/** measured: a one-finger drag swipes past 20px with over 2.5 times as much travel across as down, and dismisses past 20px down with over 1.5 times as much down as across; zoomed, it swipes only once the pan is within 10px of its bound. */
export const ONE_FINGER = {
  armTravelPx: 20,
  swipeRatio: 2.5,
  dismissRatio: 1.5,
  edgeSlackPx: 10,
} as const;

/** measured: a released swipe or drag-down commits past 0.33 of the media box or faster than 0.4; a zoomed fling must also cover 0.1 of the width. */
export const RELEASE = {
  flingSpeed: 0.4,
  commitFraction: 0.33,
  zoomedFlingFraction: 0.1,
} as const;

/** measured: a drag-down fades the chrome over 0.6 of the clone's height, never below 0.1, and an uncommitted one springs back over 200ms. */
export const DISMISS = {
  fadeSpanFraction: 0.6,
  chromeFloor: 0.1,
  springBackMs: 200,
} as const;

/** measured: an uncommitted swipe springs back over 200ms; a committed one brings the next image in from 0.2 of the width, fading up, over 250ms. */
export const SLIDE = {
  springBackMs: 200,
  enterMs: 250,
  enterFraction: 0.2,
} as const;

/** measured: a swipe or drag-down exit runs 50px past the edge, over 300ms from a standstill, shortened by the share the finger covered, never under 80ms. */
export const EXIT = {
  overshootPx: 50,
  longestMs: 300,
  shortestMs: 80,
} as const;

/** measured: a pinch in from 1x zooms down to 0.1 and fades the chrome as (zoom − 0.3) / 0.7; released under 0.75 it shrinks to 0.25 and fades out over 150ms, otherwise it springs back over 250ms. */
export const PINCH_CLOSE = {
  zoomFloor: 0.1,
  fadeOutZoom: 0.3,
  commitBelow: 0.75,
  exitMs: 150,
  exitZoom: 0.25,
  springBackMs: 250,
} as const;

/** measured: `=` and `-` multiply and divide the zoom by 1.2, rounded away from it to a tenth. */
export const KEY_ZOOM_RATIO = 1.2;

/** measured: every zoom animation's progress fits this curve (squared error 6e-5, against 0.029 for `ease`). */
export const VIEWER_CURVE = [0.4, 0, 0.22, 1] as const;

/** The same curve for WAAPI and CSS timing, which take it as a string. */
export const VIEWER_CURVE_CSS = `cubic-bezier(${VIEWER_CURVE.join(', ')})`;
