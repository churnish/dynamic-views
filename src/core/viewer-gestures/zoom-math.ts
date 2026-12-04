/**
 * Zoom and pan arithmetic. A pan is in screen px and an offset is measured from the media box's center, since the image's transform translates before it scales.
 *
 * Dynamic Views Help's image viewer (`plugins/image-viewer/dist/index.js` in the `quartz-help-kit` repository) carries a hand copy of this module: apply a fix there too.
 */

import { KEY_ZOOM_RATIO, TAP_ZOOM, WHEEL, ZOOM_RANGE } from './tuning';

/** `WheelEvent.DOM_DELTA_LINE` and `DOM_DELTA_PAGE`, spelled out so this module needs no DOM. */
const LINE_DELTA_MODE = 1;
const PAGE_DELTA_MODE = 2;

/** A zoom and the pan that goes with it. */
export interface ZoomPose {
  zoom: number;
  panX: number;
  panY: number;
}

/** Clamps a zoom into the range every input shares; pinch-to-close alone goes under it, and never comes through here. */
export function limitZoom(zoom: number): number {
  return Math.min(ZOOM_RANGE.max, Math.max(ZOOM_RANGE.min, zoom));
}

/** The zoom a Ctrl or Cmd wheel adds. measured: the macOS boost tests the raw delta before a line or page delta is scaled (a −2.5 line delta doubles, −3 does not). */
export function wheelZoomChange(
  deltaY: number,
  deltaMode: number,
  isMacOS: boolean
): number {
  let deltaPx = deltaY;
  if (deltaMode === LINE_DELTA_MODE) deltaPx *= WHEEL.pxPerLine;
  else if (deltaMode === PAGE_DELTA_MODE) deltaPx *= WHEEL.pxPerPage;
  const change = -deltaPx / WHEEL.pxPerZoomUnit;
  return isMacOS && !Number.isInteger(deltaY)
    ? change * WHEEL.trackpadBoost
    : change;
}

/** One axis of a zoom about `focus`, an offset from the media box's center. measured: native keeps the cursor's offset from the center fixed on screen. */
export function zoomAround(
  pan: number,
  fromZoom: number,
  toZoom: number,
  focus: number
): number {
  return (pan - focus) * (toZoom / fromZoom) + focus;
}

/** Where a double-click or double-tap lands. measured: past 1x it returns to 1x unpanned; otherwise the image point under the tap goes to the center at 2.5x, whatever the wheel's range. */
export function tapZoomTarget(
  zoom: number,
  panX: number,
  panY: number,
  offsetX: number,
  offsetY: number
): ZoomPose {
  if (zoom > 1) return { zoom: 1, panX: 0, panY: 0 };
  const imageX = (offsetX - panX) / zoom;
  const imageY = (offsetY - panY) / zoom;
  return {
    zoom: TAP_ZOOM.level,
    panX: TAP_ZOOM.level * -imageX,
    panY: TAP_ZOOM.level * -imageY,
  };
}

/** The zoom after one `=` (1) or `-` (-1). The product is cut to two places before rounding to a tenth, so float noise cannot tip a step into the next tenth. */
export function nextKeyZoom(zoom: number, direction: 1 | -1): number {
  const factor = direction > 0 ? KEY_ZOOM_RATIO : 1 / KEY_ZOOM_RATIO;
  const toTenth = direction > 0 ? Math.ceil : Math.floor;
  return limitZoom(toTenth(10 * Number((zoom * factor).toFixed(2))) / 10);
}

/** How far the pan may go each way on one axis: half of what the zoomed content overhangs the box, or nothing when it fits. */
export function panReach(
  contentSize: number,
  zoom: number,
  boxSize: number
): number {
  return Math.max(0, (contentSize * zoom - boxSize) / 2);
}

/** Holds a pan within ±`reach`. */
export function keepWithin(value: number, reach: number): number {
  return Math.max(-reach, Math.min(reach, value));
}

/** One axis of a pinch's pan, from the pinch's anchor rather than the previous frame, so rounding cannot drift a long pinch. measured: the image point under the starting center stays under the moving center. */
export function pinchPan(
  anchorOffset: number,
  anchorPan: number,
  anchorZoom: number,
  centerOffset: number,
  zoom: number
): number {
  const imagePoint = (anchorOffset - anchorPan) / anchorZoom;
  return centerOffset - imagePoint * zoom;
}
