/**
 * The touch route: fingers on the media box, on every platform, for the pan, the pinch, the swipe, the drag-down dismiss, pinch-to-close and the double-tap. A pen takes the pointer route instead.
 *
 * Dynamic Views Help's image viewer (`plugins/image-viewer/dist/index.js` in the `quartz-help-kit` repository) carries a hand copy of this module: apply a fix there too.
 */

import type { ViewerAnimations } from './animations';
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
import { createSpeedSampler } from './motion';
import { createTapPairDetector } from './tap-pairs';
import { DRAG_ARM_PX, PINCH_CLOSE } from './tuning';
import { limitZoom, pinchPan } from './zoom-math';

export interface TouchRouteParts {
  mediaEl: HTMLElement;
  container: HTMLElement;
  stage: ImageStage;
  tween: FrameTween;
  animations: ViewerAnimations;
  census: InputCensus;
  /** Removes every listener the route adds. */
  signal: AbortSignal;
}

/** Wires the route up; it holds nothing a teardown must release beyond its listeners, which go with `signal`. */
export function attachTouchRoute(parts: TouchRouteParts): void {
  const { mediaEl, container, stage, tween, animations, census, signal } =
    parts;
  const fingers = createFingerTracker();
  const tapPairs = createTapPairDetector();
  const swipeSpeed = createSpeedSampler();
  const dismissSpeed = createSpeedSampler();

  // Set by a `touchstart` the route heard: a finger already down when the gestures attached has no press to measure from, and would read its whole position as travel
  let following = false;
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
  // The clone's height, read once as a drag-down arms, which its fade spans
  let dismissFadeHeight = 0;
  // Taken as the second finger lands; every pinch frame derives from it rather than from the frame before, so rounding cannot drift a long pinch. A zero distance means none is held.
  const anchor = {
    distance: 0,
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    panX: 0,
    panY: 0,
  };

  // measured: a pen drag arms neither a swipe nor a dismiss. WebKit types Pencil touches `stylus`; Chromium's pen touches are the census's.
  const isFinger = (touch: Touch): boolean =>
    (touch as TouchWithType).touchType !== 'stylus' &&
    !census.isPenTouch(touch.identifier);

  // Index loops rather than `for…of`: a `TouchList`'s indexed access is the one form every engine is sure to support
  const fingersIn = (list: TouchList): Touch[] => {
    const found: Touch[] = [];
    for (let i = 0; i < list.length; i++) {
      if (isFinger(list[i])) found.push(list[i]);
    }
    return found;
  };

  // Of the changed touches the route needs only whether a finger is among them, and which one lifted
  const firstFingerIn = (list: TouchList): Touch | null => {
    for (let i = 0; i < list.length; i++) {
      if (isFinger(list[i])) return list[i];
    }
    return null;
  };

  const takeAnchor = (first: FingerContact, second: FingerContact): void => {
    anchor.distance = Math.hypot(
      first.clientX - second.clientX,
      first.clientY - second.clientY
    );
    anchor.zoom = stage.zoom;
    const center = stage.centerOffset(
      (first.clientX + second.clientX) / 2,
      (first.clientY + second.clientY) / 2
    );
    anchor.offsetX = center.x;
    anchor.offsetY = center.y;
    anchor.panX = stage.panX;
    anchor.panY = stage.panY;
  };

  /** Measures the next one-finger move from where `finger` is now, both its travel and its speed. */
  const takePress = (finger: FingerContact, time: number): void => {
    pressX = finger.clientX;
    pressY = finger.clientY;
    swipeSpeed.reset(finger.clientX, time);
    dismissSpeed.reset(finger.clientY, time);
    // A pan already under way stays armed through a three-finger hold, so it must also pick up from here, or its next move jumps by everything the finger travelled meanwhile
    if (panMoving) stage.startPan(finger.clientX, finger.clientY, time);
  };

  const startOneFinger = (finger: Touch, time: number): void => {
    takePress(finger, time);
    swiping = false;
    dismissing = false;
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
      animations.undoDragDown();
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
      // Only on entering: each class write restyles the `contain: strict` clone
      if (!pinchClosing) stage.setDismissing(true);
      pinchClosing = true;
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
      stage.setDismissing(false);
      stage.clearChromeOpacity();
    }
    const zoom = limitZoom(anchor.zoom * ratio);
    const center = stage.centerOffset(
      (first.clientX + second.clientX) / 2,
      (first.clientY + second.clientY) / 2
    );
    stage.panX = pinchPan(
      anchor.offsetX,
      anchor.panX,
      anchor.zoom,
      center.x,
      zoom
    );
    stage.panY = pinchPan(
      anchor.offsetY,
      anchor.panY,
      anchor.zoom,
      center.y,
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
      // Before the writes below, which would make the read force a style pass; the height holds for the whole drag
      dismissFadeHeight = container.offsetHeight;
      // The drag-down takes over from any swipe offset a second finger left standing
      stage.swipeX = 0;
      stage.setDismissing(true);
    }
  };

  const moveOneFinger = (finger: FingerContact, time: number): void => {
    const dx = finger.clientX - pressX;
    const dy = finger.clientY - pressY;
    // measured: read again on every move until it settles, so a zoomed pan reaching its edge mid-drag turns into a swipe
    if (!swiping && !dismissing) takeIntent(dx, dy);

    if (swiping) {
      swipeSpeed.sample(finger.clientX, time);
      // measured: the swipe follows the whole travel from the press, the arming move included
      stage.swipeX = dx;
      stage.paint();
    } else if (dismissing) {
      dismissSpeed.sample(finger.clientY, time);
      // Held at the start when the finger goes back above where it landed, never moved upward
      stage.dismissY = Math.max(0, dy);
      stage.paint();
      stage.setChromeOpacity(
        dismissChromeOpacity(stage.dismissY, dismissFadeHeight)
      );
    } else if (panAllowed) {
      const arming = !panMoving && Math.hypot(dx, dy) >= DRAG_ARM_PX;
      if (arming) {
        panMoving = true;
        // measured: the arming move pans its whole travel from the press. Timed from this move, so the time spent under the threshold cannot dilute the first sample: the arming move samples no speed.
        stage.startPan(pressX, pressY, time);
      }
      if (!panMoving) return;
      stage.followPan(finger.clientX, finger.clientY, time);
      stage.schedulePaint();
    }
  };

  const endPinch = (): void => {
    pinching = false;
    if (!pinchClosing) return;
    pinchClosing = false;
    if (stage.zoom < PINCH_CLOSE.commitBelow) animations.exitShrinking();
    else animations.undoPinchClose();
  };

  /** Flags only: the offsets stay with whatever the release started, a spring-back, a slide-in or an exit, which walks them home. */
  const clearGesture = (): void => {
    following = false;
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
      animations.undoPinchClose();
    }
    if (fingersLeft > 0) return;
    if (swiping) animations.undoSwipe();
    if (dismissing) animations.undoDragDown();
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
        velocity: swipeSpeed.speed,
        zoom: stage.zoom,
        width: mediaEl.offsetWidth,
      });
      if (direction === 0) animations.undoSwipe();
      else animations.slideTo(direction);
    } else if (dismissing) {
      const commits = dismissCommits({
        distance: released.clientY - pressY,
        downwardVelocity: dismissSpeed.speed,
        height: mediaEl.offsetHeight,
      });
      if (commits) animations.exitDownward();
      else animations.undoDragDown();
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
      if (paired) animations.toggleZoomAt(released.clientX, released.clientY);
    }
    clearGesture();
    if (panned && stage.zoom > 1) stage.launchCoast();
  };

  const onTouch = (e: TouchEvent): void => {
    const changed = firstFingerIn(e.changedTouches);
    // Nothing a finger did
    if (!changed) return;
    if (stage.exiting) return;
    const down = fingersIn(e.touches);

    if (e.type === 'touchstart') {
      following = true;
      // measured: a new touch stops a coast where it stands
      stage.stopCoast();
      // A new gesture must start from the state the user sees landing
      tween.finishNow();
      // measured: a third finger starts nothing, which freezes the gesture while it is down
      if (down.length === 1) startOneFinger(down[0], e.timeStamp);
      else if (down.length === 2) startPinch(down[0], down[1]);
    } else if (!following) {
      return;
    }

    // A lift that leaves one finger and ends no pinch re-anchors before the move below runs, or that move would pan by what the finger travelled while the others were down
    if (e.type === 'touchend' && down.length === 1 && !pinching) {
      takePress(down[0], e.timeStamp);
    }
    const { primary, secondary, primaryPrevious, secondaryPrevious } =
      fingers.update(down);
    if (primary && primaryPrevious) {
      if (pinching && down.length === 2 && secondary && secondaryPrevious) {
        movePinch(primary, secondary, primaryPrevious, secondaryPrevious);
      } else if (!pinching && down.length === 1) {
        moveOneFinger(primary, e.timeStamp);
      }
    }
    // Down to one finger: the next pinch takes a fresh anchor
    if (!secondary) anchor.distance = 0;

    if (e.type === 'touchend' && down.length < 2) {
      if (pinching) {
        endPinch();
        // A pinch-to-close exit now owns the image, and a stray tap pair would start a zoom over it
        if (stage.exiting) return;
        // measured: the finger a pinch leaves behind drags from where it rests, not from where the gesture first landed
        if (down.length === 1) takePress(down[0], e.timeStamp);
      }
    }
    if (e.type === 'touchcancel') {
      cancelGesture(down.length);
      return;
    }
    if (e.type === 'touchend' && down.length === 0) {
      releaseGesture(changed, e.timeStamp);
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
