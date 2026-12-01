/**
 * The touch route: fingers on the media box, on every platform, for the pan, the pinch, the swipe, the drag-down dismiss, pinch-to-close and the double-tap. A pen takes the pointer route instead.
 */

import type { ViewerExits } from './exits';
import { createFingerTracker, type FingerContact } from './finger-tracker';
import type { FrameTween } from './frame-tween';
import type { ImageStage } from './image-stage';
import type { InputCensus, TouchWithType } from './input-census';
import {
  dismissChromeOpacity,
  dismissCommits,
  pinchCloseChromeOpacity,
  readOneFingerIntent,
  swipeOutcome,
} from './drag-intent';
import { blendVelocity } from './motion';
import { createTapPairDetector } from './tap-pairs';
import { DRAG_ARM_PX, PINCH_CLOSE } from './tuning';
import { limitZoom, pinchPan } from './zoom-math';

export interface TouchRouteParts {
  mediaEl: HTMLElement;
  container: HTMLElement;
  stage: ImageStage;
  tween: FrameTween;
  exits: ViewerExits;
  census: InputCensus;
  /** Removes every listener the route adds. */
  signal: AbortSignal;
}

/** Wires the route up; it holds nothing a teardown must release beyond its listeners, which go with `signal`. */
export function attachTouchRoute(parts: TouchRouteParts): void {
  const { mediaEl, container, stage, tween, exits, census, signal } = parts;
  const fingers = createFingerTracker();
  const tapPairs = createTapPairDetector();

  // Where a one-finger gesture landed, or where the finger a pinch left behind rests
  let pressX = 0;
  let pressY = 0;
  // measured: the finger a pinch leaves behind cannot pan, so only a single finger landing on a zoomed image allows it
  let panAllowed = false;
  // Past the arming travel; until then the finger can still be a tap
  let panMoving = false;
  let pinching = false;
  let pinchClosing = false;
  let swiping = false;
  let dismissing = false;
  let swipeVelocity = 0;
  let swipeSampleX = 0;
  let dismissVelocity = 0;
  let dismissSampleY = 0;
  let intentSampledAt = 0;
  // Taken as the second finger lands; every pinch frame derives from it rather than from the frame before, so rounding cannot drift a long pinch. A zero distance means none is held.
  const anchor = {
    distance: 0,
    zoom: 1,
    centerX: 0,
    centerY: 0,
    panX: 0,
    panY: 0,
  };

  // measured: a pen drag arms neither a swipe nor a dismiss. WebKit types Pencil touches `stylus`; Chromium's pen touches are the census's.
  const fingersIn = (list: TouchList): Touch[] =>
    Array.from(list).filter(
      (touch) =>
        (touch as TouchWithType).touchType !== 'stylus' &&
        !census.isPenTouch(touch.identifier)
    );

  const takeAnchor = (first: FingerContact, second: FingerContact): void => {
    anchor.distance = Math.hypot(
      first.clientX - second.clientX,
      first.clientY - second.clientY
    );
    anchor.zoom = stage.zoom;
    anchor.centerX = (first.clientX + second.clientX) / 2;
    anchor.centerY = (first.clientY + second.clientY) / 2;
    anchor.panX = stage.panX;
    anchor.panY = stage.panY;
  };

  const startOneFinger = (finger: Touch, time: number): void => {
    pressX = finger.clientX;
    pressY = finger.clientY;
    swiping = false;
    swipeVelocity = 0;
    swipeSampleX = finger.clientX;
    dismissing = false;
    dismissVelocity = 0;
    dismissSampleY = finger.clientY;
    intentSampledAt = time;
    if (stage.zoom > 1) {
      panAllowed = true;
      panMoving = false;
    }
  };

  const startPinch = (first: Touch, second: Touch): void => {
    pinching = true;
    panAllowed = false;
    // measured: a second finger leaves a swipe's offset standing, so the swipe ends here without springing back
    swiping = false;
    if (dismissing) {
      dismissing = false;
      exits.undoDragDown();
    }
    // Taken now, not on the first two-finger move, so a third finger landing before any move freezes the pinch against this moment
    takeAnchor(first, second);
  };

  const movePinch = (
    first: FingerContact,
    second: FingerContact,
    firstBefore: FingerContact,
    secondBefore: FingerContact
  ): void => {
    const box = mediaEl.getBoundingClientRect();
    const boxCenterX = box.left + box.width / 2;
    const boxCenterY = box.top + box.height / 2;
    // Coincident fingers leave no distance to divide by: the anchor is retaken from where the fingers were last, until they have parted
    if (anchor.distance === 0) takeAnchor(firstBefore, secondBefore);
    if (anchor.distance === 0) return;
    const ratio =
      Math.hypot(
        first.clientX - second.clientX,
        first.clientY - second.clientY
      ) / anchor.distance;
    // measured: only a pinch begun at 1x closes; one begun zoomed in stops at 1x
    if (anchor.zoom <= 1 && ratio < 1) {
      pinchClosing = true;
      container.classList.add('is-dismissing');
      stage.zoom = Math.max(PINCH_CLOSE.zoomFloor, ratio);
      stage.panX = 0;
      stage.panY = 0;
      stage.schedulePaint();
      stage.setChromeOpacity(pinchCloseChromeOpacity(stage.zoom));
      return;
    }
    // Spreading back out leaves the close and carries on as a pinch, chrome restored
    if (pinchClosing) {
      pinchClosing = false;
      container.classList.remove('is-dismissing');
      stage.clearChromeOpacity();
    }
    const zoom = limitZoom(anchor.zoom * ratio);
    stage.panX = pinchPan(
      anchor.centerX - boxCenterX,
      anchor.panX,
      anchor.zoom,
      (first.clientX + second.clientX) / 2 - boxCenterX,
      zoom
    );
    stage.panY = pinchPan(
      anchor.centerY - boxCenterY,
      anchor.panY,
      anchor.zoom,
      (first.clientY + second.clientY) / 2 - boxCenterY,
      zoom
    );
    stage.zoom = zoom;
    stage.schedulePaint();
  };

  const takeIntent = (dx: number, dy: number): void => {
    const intent = readOneFingerIntent({
      dx,
      dy,
      zoom: stage.zoom,
      panX: stage.panX,
      reachX: stage.reachX(),
    });
    if (intent === 'swipe') {
      swiping = true;
      panAllowed = false;
    } else if (intent === 'dismiss') {
      dismissing = true;
      // The drag-down takes over from any swipe offset a second finger left standing
      stage.swipeX = 0;
      container.classList.add('is-dismissing');
    }
  };

  const moveOneFinger = (
    finger: FingerContact,
    before: FingerContact,
    time: number
  ): void => {
    const dx = finger.clientX - pressX;
    const dy = finger.clientY - pressY;
    // measured: read again on every move until it settles, so a zoomed pan reaching its edge mid-drag turns into a swipe
    if (!swiping && !dismissing) takeIntent(dx, dy);

    if (swiping) {
      swipeVelocity = blendVelocity(
        swipeVelocity,
        finger.clientX - swipeSampleX,
        time - intentSampledAt
      );
      swipeSampleX = finger.clientX;
      intentSampledAt = time;
      // measured: the swipe follows the whole travel from the press, the arming move included
      stage.swipeX = dx;
      stage.paint();
    } else if (dismissing) {
      dismissVelocity = blendVelocity(
        dismissVelocity,
        finger.clientY - dismissSampleY,
        time - intentSampledAt
      );
      dismissSampleY = finger.clientY;
      intentSampledAt = time;
      // Held at the start when the finger goes back above where it landed, never moved upward
      stage.dismissY = Math.max(0, dy);
      stage.paint();
      stage.setChromeOpacity(
        dismissChromeOpacity(stage.dismissY, container.offsetHeight)
      );
    } else if (panAllowed) {
      const arming = !panMoving && Math.hypot(dx, dy) >= DRAG_ARM_PX;
      if (arming) {
        panMoving = true;
        // Restarted here, so the time spent under the threshold cannot dilute the first sample: the arming move samples no velocity
        stage.restartPanClock(time);
      }
      if (!panMoving) return;
      // measured: the arming move pans its whole travel from the press
      const fromX = arming ? pressX : before.clientX;
      const fromY = arming ? pressY : before.clientY;
      stage.samplePan(finger.clientX - fromX, finger.clientY - fromY, time);
      stage.schedulePaint();
    }
  };

  const endPinch = (down: readonly Touch[]): void => {
    pinching = false;
    if (pinchClosing) {
      pinchClosing = false;
      if (stage.zoom < PINCH_CLOSE.commitBelow) exits.exitShrinking();
      else exits.undoPinchClose();
      return;
    }
    // measured: the finger a pinch leaves behind drags from where it rests, not from where the gesture first landed
    if (down.length === 1) {
      pressX = down[0].clientX;
      pressY = down[0].clientY;
    }
  };

  /** Flags only: the offsets stay with whatever the release started, a spring-back, a slide-in or an exit, which walks them home. */
  const clearGesture = (): void => {
    panAllowed = false;
    panMoving = false;
    swiping = false;
    dismissing = false;
    pinching = false;
  };

  const cancelGesture = (fingersLeft: number): void => {
    if (fingersLeft < 2) pinching = false;
    // A pinch-to-close the system takes away mid-gesture springs back rather than leaving the image shrunk and the chrome faded
    if (pinchClosing) {
      pinchClosing = false;
      exits.undoPinchClose();
    }
    if (fingersLeft > 0) return;
    if (swiping) exits.undoSwipe();
    if (dismissing) exits.undoDragDown();
    // A canceled gesture never coasts, and stops a coast already running
    stage.stopCoast();
    clearGesture();
  };

  const releaseGesture = (released: Touch, time: number): void => {
    const panned = panAllowed && panMoving;
    // A swipe settles first, then a drag-down, and only a finger that never panned can be a tap
    if (swiping) {
      const direction = swipeOutcome({
        dx: released.clientX - pressX,
        velocity: swipeVelocity,
        zoom: stage.zoom,
        width: mediaEl.clientWidth,
      });
      if (direction === 0) exits.undoSwipe();
      else exits.slideTo(direction);
    } else if (dismissing) {
      const commits = dismissCommits({
        distance: released.clientY - pressY,
        downwardVelocity: dismissVelocity,
        height: mediaEl.clientHeight,
      });
      if (commits) exits.exitDownward();
      else exits.undoDragDown();
    } else if (!panned) {
      const wobble = Math.max(
        Math.abs(released.clientX - pressX),
        Math.abs(released.clientY - pressY)
      );
      const paired = tapPairs.release({
        x: released.clientX,
        y: released.clientY,
        time,
        wobble,
      });
      if (paired) exits.toggleZoomAt(released.clientX, released.clientY);
    }
    clearGesture();
    if (panned && stage.zoom > 1) stage.launchCoast();
  };

  const onTouch = (e: TouchEvent): void => {
    const down = fingersIn(e.touches);
    const changed = fingersIn(e.changedTouches);
    // Nothing a finger did
    if (changed.length === 0) return;
    if (stage.exiting) return;

    if (e.type === 'touchstart') {
      // measured: a new touch stops a coast where it stands
      stage.stopCoast();
      // A new gesture must start from the state the user sees landing
      tween.finishNow();
      // measured: a third finger starts nothing, which freezes the gesture while it is down
      if (down.length === 1) startOneFinger(down[0], e.timeStamp);
      else if (down.length === 2) startPinch(down[0], down[1]);
    }

    const { primary, secondary, primaryPrevious, secondaryPrevious } =
      fingers.update(down);
    if (primary && primaryPrevious) {
      if (pinching && down.length === 2 && secondary && secondaryPrevious) {
        movePinch(primary, secondary, primaryPrevious, secondaryPrevious);
      } else if (!pinching && down.length === 1) {
        moveOneFinger(primary, primaryPrevious, e.timeStamp);
      }
    }
    // Down to one finger: the next pinch takes a fresh anchor
    if (!secondary) anchor.distance = 0;

    if (e.type === 'touchend' && pinching && down.length < 2) {
      endPinch(down);
      // A pinch-to-close exit now owns the image, and a stray tap pair would start a zoom over it
      if (stage.exiting) return;
    }
    if (e.type === 'touchcancel') {
      cancelGesture(down.length);
      return;
    }
    if (e.type === 'touchend' && down.length === 0) {
      releaseGesture(changed[0], e.timeStamp);
    }
  };

  // On the media box, so a touch starting on the close button or in the safe-area padding starts nothing. Passive, since the overlay's `touch-action: none` already opts out of every default.
  for (const type of [
    'touchstart',
    'touchmove',
    'touchend',
    'touchcancel',
  ] as const) {
    mediaEl.addEventListener(type, onTouch, { passive: true, signal });
  }
}
