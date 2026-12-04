/**
 * The pointer route: the wheel, the double-click, and the drag that pans a zoomed image with a mouse, a trackpad or a pen, on every platform. Fingers take the touch route instead.
 *
 * Dynamic Views Help's image viewer (`plugins/image-viewer/dist/index.js` in the `quartz-help-kit` repository) carries a hand copy of this module: apply a fix there too.
 */

import { Platform } from 'obsidian';

import type { ViewerAnimations } from './animations';
import type { FrameTween } from './frame-tween';
import type { ImageStage } from './image-stage';
import type { InputCensus } from './input-census';
import { DRAG_ARM_PX, TAP_ZOOM, WHEEL } from './tuning';
import { limitZoom, wheelZoomChange, zoomAround } from './zoom-math';

/** On the clone from a drag's arming move to its release: the closed-hand cursor. */
const GRABBING_CLASS = 'is-grabbing';

export interface PointerRouteParts {
  imgEl: HTMLImageElement;
  mediaEl: HTMLElement;
  container: HTMLElement;
  stage: ImageStage;
  tween: FrameTween;
  animations: ViewerAnimations;
  census: InputCensus;
  /** When the viewer opened, by `Date.now()`. */
  openedAt: number;
  /** Removes every listener the route adds. */
  signal: AbortSignal;
}

/** Wires the route up; returns what releases its drag state, its listeners going with `signal`. */
export function attachPointerRoute(parts: PointerRouteParts): () => void {
  const {
    imgEl,
    mediaEl,
    container,
    stage,
    tween,
    animations,
    census,
    openedAt,
    signal,
  } = parts;
  let dragPointerId: number | null = null;
  let pressX = 0;
  let pressY = 0;
  let pressTime = 0;
  let dragging = false;

  // On the clone, not `body`: measured, a `body.is-grabbing` toggle restyles the whole document (5.5ms on and 5.3ms off at 60 cards), and the clone covers the window anyway
  const showGrabbing = (grabbing: boolean): void => {
    container.classList.toggle(GRABBING_CLASS, grabbing);
  };

  // measured: native's wheel works anywhere over its content box, so the space around the image zooms and pans too
  const onWheel = (e: WheelEvent): void => {
    if (stage.exiting) return;
    // A desktop trackpad pinch arrives as a Ctrl wheel; an iPad trackpad pinch zooms neither this image viewer nor native's (observed on iPadOS)
    const zooming = e.ctrlKey || e.metaKey;
    // measured: native leaves a plain wheel at 1x, and one over a double-click zoom-out still running to 1x, to the page, uncanceled and with the animation running on. Read from where any running animation lands, so a pinch-to-close spring-back counts too.
    if (!zooming && animations.restingZoom() <= 1) return;
    // A zoom animation still running lands first, so the wheel starts from where it was headed
    tween.finishNow();
    if (zooming) {
      e.preventDefault();
      const zoom = limitZoom(
        stage.zoom + wheelZoomChange(e.deltaY, e.deltaMode, Platform.isMacOS)
      );
      if (zoom === stage.zoom) return;
      const focus = stage.centerOffset(e.clientX, e.clientY);
      stage.panX = zoomAround(stage.panX, stage.zoom, zoom, focus.x);
      stage.panY = zoomAround(stage.panY, stage.zoom, zoom, focus.y);
      stage.setZoom(zoom);
      stage.schedulePaint();
      return;
    }
    e.preventDefault();
    stage.panX -= WHEEL.panGain * e.deltaX;
    stage.panY -= WHEEL.panGain * e.deltaY;
    stage.schedulePaint();
  };

  const zoomOnDoubleClick = (e: MouseEvent): void => {
    // measured: native ignores a double-click on the media box around the image
    if (e.target !== imgEl || stage.exiting) return;
    // measured: native ignores a double-click under about 400ms (`TOUCH_SYNTHESIS_WINDOW_MS`) after a tap lifts, the taps having zoomed through the touch route already
    if (census.isTouchMadeMouse()) return;
    // measured: native ignores a double-click within about 300ms of opening, so the click that opened it cannot pair with the next one
    if (Date.now() - openedAt < TAP_ZOOM.openGuardMs) return;
    animations.toggleZoomAt(e.clientX, e.clientY);
  };

  // measured: native's drag starts only on the image
  const startDrag = (e: PointerEvent): void => {
    if (e.pointerType === 'touch' || stage.exiting) return;
    // A zoom animation still running lands first, so a drag starts from where it was headed
    tween.finishNow();
    // Only the primary pointer's main button drags, and only an image zoomed past 1x, the one with room to pan
    if (!(e.isPrimary && e.button === 0 && stage.zoom > 1)) return;
    stage.stopCoast();
    dragPointerId = e.pointerId;
    pressX = e.clientX;
    pressY = e.clientY;
    pressTime = e.timeStamp;
    dragging = false;
    // Captured, so the rest of the drag reaches the image wherever the pointer goes, with no window listener to manage
    imgEl.setPointerCapture(e.pointerId);
  };

  const followDrag = (e: PointerEvent): void => {
    // Only the pressed pointer: a hovering mouse or pen moves over the image too
    if (e.pointerId !== dragPointerId) return;
    if (!dragging) {
      // Under the threshold the press is still a click, which neither pans nor shows the grab cursor
      if (Math.hypot(e.clientX - pressX, e.clientY - pressY) < DRAG_ARM_PX) {
        return;
      }
      dragging = true;
      showGrabbing(true);
      // measured: the arming move pans its whole travel, so this first step and its speed sample run from the press
      stage.startPan(pressX, pressY, pressTime);
    }
    stage.followPan(e.clientX, e.clientY, e.timeStamp);
    stage.schedulePaint();
  };

  const endDrag = (e: PointerEvent, coast: boolean): void => {
    if (e.pointerId !== dragPointerId) return;
    if (imgEl.hasPointerCapture(e.pointerId)) {
      imgEl.releasePointerCapture(e.pointerId);
    }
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
  imgEl.addEventListener('pointercancel', (e) => endDrag(e, false), {
    signal,
  });

  return () => {
    if (dragPointerId !== null && imgEl.hasPointerCapture(dragPointerId)) {
      imgEl.releasePointerCapture(dragPointerId);
    }
    dragPointerId = null;
    dragging = false;
    // A teardown mid-drag gets no `pointerup`, and the clone stays mounted through the close animation
    showGrabbing(false);
  };
}
