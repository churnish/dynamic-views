/**
 * Slide mode's covers: the navigator that steps a Slide cover's two frame elements one frame at a time, and the wheel and touch gestures that drive it.
 */

import { FRAME_STEP_ANIMATION_MS } from '../constants';
import { setupHoverIntent } from '../hover-and-touch';
import { brokenImageUrls, markImageBroken } from '../image-loader';
import { firstUnbrokenIndex } from '../viewer-navigation';
import { heldFrame, slideElementsOf, type SlideElements } from './frame-state';
import {
  focusFrame,
  releaseFocus,
  showFrameUnclaimed,
  showRequestedFrame,
  type PreloadState,
} from './preload';
import {
  stepClassesFor,
  stepFromShownFrame,
  swapFrameRoles,
  type FrameNeighbors,
} from './steps';

// Time window to detect "undo" navigation (First→Last→First)
// If user wraps backward (First→Last) then forward (Last→First) within this window, animation direction is NOT reversed (treats it as accidental undo, not intentional wrap)
// Value chosen to match typical rapid navigation time while avoiding false positives
const UNDO_WINDOW_MS = 2500;

// Gesture detection thresholds
const WHEEL_SWIPE_THRESHOLD = 5; // Accumulated deltaX to trigger navigation
const WHEEL_GESTURE_GAP_MS = 150; // Quiet period fallback to detect gesture end
const TOUCH_SWIPE_THRESHOLD = 30; // Distance to trigger navigation
const SWIPE_DETECT_THRESHOLD = 16; // Movement before a touch's direction is decided — aligns with platform paging slop

// Gesture boundary detection via peak + decay phase: After navigating, track peak |deltaX|. Enter "decay" when |dX| drops below peak × DECAY_RATIO. After DECAY_MIN_EVENTS in decay, detect new gesture when |dX| rises to ≥ decay minimum × RESUME_RATIO and ≥ RESUME_DELTA.
// Brief dips (< DECAY_MIN_EVENTS) are ignored as fluctuations in sustained swipes.
const WHEEL_DECAY_RATIO = 0.3;
const WHEEL_DECAY_MIN_EVENTS = 5;
const WHEEL_RESUME_RATIO = 3;
const WHEEL_RESUME_DELTA = 15;

/** What `createSlideNavigator` drives: a Slide cover's live image set, its two frame elements, and the renderer's hooks. */
export interface SlideNavigatorOptions {
  /** Mutable array — spliced by the preload state's onBroken when a background prefetch finds a frame broken. A frame this navigator showed raw that then fails is marked broken by its own listeners instead, never spliced. */
  imageUrls: string[];
  /** The image embed holding the two frame elements, which the navigator re-reads by role on every use: a finished slide swaps the roles. */
  imageEmbed: HTMLElement;
  /** Listener and timer cleanup signal. */
  signal: AbortSignal;
  /** This card's preload state. Every navigation made through `navigate` shows its frame through `focusFrame`, which claims the slot with that frame as focus; recovery and resets never claim. */
  preloadState: PreloadState;
  /** Runs once a frame a step or reset showed has loaded, with its element. */
  onSlideChange?: (nextImg: HTMLImageElement) => void;
  /** Runs once a slide has landed. */
  onAnimationComplete?: () => void;
  /** Runs once no frame is left to show. */
  onAllFailed?: () => void;
  /** `--anim-duration-moderate` in ms, read once per render by the caller rather than per card here; omitted or unreadable, it falls back to `FRAME_STEP_ANIMATION_MS`. */
  animationDuration?: number;
}

/** The entries either side of `index`, wrapping at the ends — null for an empty set. */
function neighborsAt(
  imageUrls: readonly string[],
  index: number
): FrameNeighbors | null {
  const length = imageUrls.length;
  if (length === 0) return null;
  return {
    before: imageUrls[(index - 1 + length) % length],
    after: imageUrls[(index + 1) % length],
  };
}

/**
 * Creates a Slide cover's navigator over its two frame elements.
 *
 * Returns `navigate`, which steps one frame either way — sliding it in, or with `skipAnimation` showing it in place of the frame on screen — and `reset`, which puts the cover back on its first valid frame without a slide. Every frame shown in place, the first frame the renderer showed included, is watched, and one that fails to load is stepped past the same way.
 */
export function createSlideNavigator(opts: SlideNavigatorOptions): {
  navigate: (
    direction: 1 | -1,
    honorGestureDirection?: boolean,
    skipAnimation?: boolean
  ) => void;
  reset: () => void;
} {
  const {
    imageUrls,
    imageEmbed,
    signal,
    preloadState,
    onSlideChange,
    onAnimationComplete,
    onAllFailed,
  } = opts;
  const animationDuration = opts.animationDuration ?? FRAME_STEP_ANIMATION_MS;
  // Never cached: a finished slide swaps the two frame elements' roles
  const getElements = (): SlideElements | null => slideElementsOf(imageEmbed);

  // The frame on screen's index as of the last step — only the fallback a step starts from once the set no longer holds that frame, nor either of its neighbors
  let currentIndex = 0;
  // The entries either side of the frame on screen when it was shown. A splice below that frame shifts currentIndex, never these, so they are what places it once it is spliced out.
  let currentNeighbors = neighborsAt(imageUrls, 0);
  let isAnimating = false;
  let lastWrapFromFirstTimestamp: number | null = null;

  // Track all pending timeouts for consolidated cleanup on abort
  const pendingTimeouts = new Set<number>();

  // Track active animation state for cancel-and-restart
  let activeAnimationTimeout: number | null = null;
  let activeExitClass = '';
  let activeEnterClass = '';
  let activeNewIndex = 0;
  let activeNeighbors: FrameNeighbors | null = null;

  // Steps started so far, so a frame that fails can tell whether a newer step has already left it
  let stepsStarted = 0;

  // The move-on a failed incoming frame armed, and the element it hid. Only the latest step arms one and every newer step cancels it, so one slot is enough.
  let pendingMoveOn: { timeoutId: number; hiddenEl: HTMLImageElement } | null =
    null;

  // Each element's listeners for the frame it holds — a step's load and error, or an in-place watch and its load — on one controller per frame. `once` alone left the one of a pair that never fired attached, to run on a later frame's events. Per element rather than per step: the frame keeps its listeners through its exit slide, where a failure must still be marked broken.
  const frameListeners = new Map<HTMLImageElement, AbortController>();

  // The signal for the frame an element is about to take, dropping whatever its previous frame left attached
  const listenForFrame = (el: HTMLImageElement): AbortSignal => {
    frameListeners.get(el)?.abort();
    const controller = new AbortController();
    frameListeners.set(el, controller);
    return controller.signal;
  };

  const dropFrameListeners = (el: HTMLImageElement): void => {
    frameListeners.get(el)?.abort();
    frameListeners.delete(el);
  };

  // Drops the pending move-on unrun. It unhides the element, as the move-on itself does before stepping, so the class cannot follow the element into its next role.
  const cancelPendingMoveOn = (): void => {
    if (pendingMoveOn === null) return;
    window.clearTimeout(pendingMoveOn.timeoutId);
    pendingTimeouts.delete(pendingMoveOn.timeoutId);
    pendingMoveOn.hiddenEl.removeClass('dynamic-views-hidden');
    pendingMoveOn = null;
  };

  /**
   * Finishes the current animation immediately: removes classes, swaps image roles,
   * updates state. Called by normal timeout completion, cancel-and-restart, and abort.
   */
  const finishAnimation = () => {
    if (!isAnimating) return;

    const els = getElements();
    if (!els) {
      isAnimating = false;
      return;
    }

    // Clear the animation timeout
    if (activeAnimationTimeout !== null) {
      window.clearTimeout(activeAnimationTimeout);
      activeAnimationTimeout = null;
    }

    swapFrameRoles(els.currImg, els.nextImg, activeExitClass, activeEnterClass);
    // The swap emptied the outgoing element, so the frame it held takes its listeners and any hidden state with it
    dropFrameListeners(els.currImg);
    els.currImg.removeClass('dynamic-views-hidden');

    currentIndex = activeNewIndex;
    currentNeighbors = activeNeighbors;
    isAnimating = false;
  };

  signal.addEventListener(
    'abort',
    () => {
      finishAnimation();
      pendingTimeouts.forEach(clearTimeout);
      pendingTimeouts.clear();
      for (const controller of frameListeners.values()) controller.abort();
      frameListeners.clear();
    },
    { once: true }
  );

  // Whether no frame is left to show. Read from the global broken set, keyed by URL so a splice cannot shift it, and written by every failure path — the ones that never tell the navigator too, such as a preload download or the image viewer.
  const isExhausted = (): boolean =>
    imageUrls.every((url) => brokenImageUrls.has(url));

  // Runs onSlideChange once the frame an element was just given has loaded
  const notifyOnLoad = (
    el: HTMLImageElement,
    frameSignal: AbortSignal
  ): void => {
    if (!onSlideChange) return;
    el.addEventListener(
      'load',
      () => {
        if (!signal.aborted) onSlideChange(el);
      },
      { once: true, signal: frameSignal }
    );
  };

  // Moves off a frame shown in place — the first frame, a recovery step's, a reset's — once it fails to load: marks it broken, then steps on in place the same way, or reports every image failed. A frame slid in is watched by its step's own listener instead.
  const watchShownFrame = (
    el: HTMLImageElement,
    url: string,
    direction: 1 | -1,
    honorGestureDirection: boolean,
    frameSignal: AbortSignal
  ): void => {
    el.addEventListener(
      'error',
      () => {
        if (signal.aborted) return;
        // Only this frame's own failure counts, not the error a cleared or reassigned src fires
        if (heldFrame(el) !== url) return;
        markImageBroken(url);
        if (isExhausted()) {
          onAllFailed?.();
          return;
        }
        // A slide is taking this frame off screen, and the frame it brings in is the one the user stepped to: stepping on in place would overwrite that frame with the one after it
        if (isAnimating && getElements()?.currImg === el) return;
        el.addClass('dynamic-views-hidden');
        navigateFrame(direction, honorGestureDirection, true, false);
      },
      { once: true, signal: frameSignal }
    );
  };

  // `userInitiated` is false for the moves recovery makes on its own — the retry after a frame fails mid-slide, and the skip-animation steps — which must not take the slot from the card the user is working. A skip-animation step never claims: only recovery skips the animation.
  const navigateFrame = (
    direction: 1 | -1,
    honorGestureDirection: boolean,
    skipAnimation: boolean,
    userInitiated: boolean
  ): void => {
    // A single frame still navigates: recovery after a splice must land on it. A step from the frame on screen lands back on it and returns below.
    if (signal.aborted || imageUrls.length === 0) return;

    // A navigation after the failure supersedes the move-on: it already steps from the frame on screen, spliced out or not
    cancelPendingMoveOn();

    // Cancel-and-restart: snap current animation to end state
    if (isAnimating) {
      finishAnimation();
    }

    const elements = getElements();
    if (!elements) return;

    // From the frame on screen, not currentIndex: the set is spliced in place as frames prove broken, and a stored index goes stale with every splice before it. Navigation always wraps.
    const { shownIndex, landingIndex } = stepFromShownFrame(
      elements.currImg,
      imageUrls,
      currentIndex,
      direction,
      currentNeighbors
    );

    // Skip frames marked broken that the set still holds — a load that fails here, or a frame shown in place that fails, marks without splicing. None found means every entry is broken, or the scan landed back on the frame on screen — which a null shownIndex, the frame spliced out, never matches.
    const newIndex = firstUnbrokenIndex(
      landingIndex,
      direction,
      imageUrls,
      (url) => brokenImageUrls.has(url),
      shownIndex
    );
    if (newIndex === -1) {
      // Only recovery navigates with skipAnimation, and it runs because the frame on screen just failed — so running out of alternatives there means every image has
      if (skipAnimation && isExhausted()) {
        onAllFailed?.();
      }
      return;
    }

    // Hide the Slide cover's controls when only 1 valid image remains
    if (imageUrls.filter((url) => !brokenImageUrls.has(url)).length <= 1) {
      elements.imageEmbed.parentElement?.addClass('multi-image-single');
    }

    const { currImg, nextImg } = elements;
    const newUrl = imageUrls[newIndex];
    const newNeighbors = neighborsAt(imageUrls, newIndex);
    const step = ++stepsStarted;

    // Skip animation: show the frame in place of the one on screen
    if (skipAnimation) {
      const frameSignal = listenForFrame(currImg);
      watchShownFrame(
        currImg,
        newUrl,
        direction,
        honorGestureDirection,
        frameSignal
      );
      showFrameUnclaimed(preloadState, currImg, newUrl);
      currentIndex = newIndex;
      currentNeighbors = newNeighbors;
      notifyOnLoad(currImg, frameSignal);
      return;
    }

    isAnimating = true;
    activeNewIndex = newIndex;
    activeNeighbors = newNeighbors;

    const frameSignal = listenForFrame(nextImg);

    // Notify about slide change. Armed here, past the skip branch: a step that shows its frame in place never loads this element, so a notice armed on it waited for the next slide's load and fired beside that slide's own.
    notifyOnLoad(nextImg, frameSignal);

    // A failed incoming frame: hide it, let the slide finish, then move on without claiming. `loadFailed` records a load that failed here; a download found broken is already in brokenImageUrls, which the skip loop reads.
    const moveOnFromIncoming = (loadFailed: boolean): void => {
      if (loadFailed) markImageBroken(newUrl);
      if (isExhausted()) {
        isAnimating = false;
        onAllFailed?.();
        return;
      }
      // The failure landed after a newer step began, which already left this frame: a move-on would step on from that step's target
      if (step !== stepsStarted) return;

      nextImg.addClass('dynamic-views-hidden');

      // After animation completes, try to advance to next slide. Leaves isAnimating alone: forcing it off let a second slide start over a running one without finishing it, and the timer left over cut a later slide short.
      const timeoutId = window.setTimeout(() => {
        pendingTimeouts.delete(timeoutId);
        pendingMoveOn = null;
        if (!signal.aborted) {
          nextImg.removeClass('dynamic-views-hidden');
          navigateFrame(direction, honorGestureDirection, false, false);
        }
      }, animationDuration + 50);
      pendingTimeouts.add(timeoutId);
      pendingMoveOn = { timeoutId, hiddenEl: nextImg };
    };

    // Handle failed images during animated navigation: hide and auto-advance
    nextImg.addEventListener(
      'error',
      () => {
        if (signal.aborted) return;
        // Ignore errors from src being cleared or changed — only this frame's own failure counts
        if (heldFrame(nextImg) !== newUrl) return;
        moveOnFromIncoming(true);
      },
      { once: true, signal: frameSignal }
    );

    if (userInitiated) {
      showRequestedFrame(
        preloadState,
        nextImg,
        newUrl,
        focusFrame(preloadState, newUrl, true),
        () => moveOnFromIncoming(false)
      );
    } else {
      showFrameUnclaimed(preloadState, nextImg, newUrl);
    }

    // Check if this is an "undo" of recent First→Last navigation
    // Must check BEFORE updating the timestamp
    const isRecentUndo =
      lastWrapFromFirstTimestamp !== null &&
      Date.now() - lastWrapFromFirstTimestamp < UNDO_WINDOW_MS;

    // Track wrap from first to last (for detecting "undo" sequences). Neither wrap test fires from a spliced-out frame, whose null shownIndex matches no index.
    const isWrapFromFirst =
      direction === -1 && shownIndex === 0 && newIndex === imageUrls.length - 1;

    // Update timestamp: set when wrapping First→Last, clear otherwise
    if (isWrapFromFirst) {
      lastWrapFromFirstTimestamp = Date.now();
    } else {
      lastWrapFromFirstTimestamp = null;
    }

    // Detect wrap from last to first - animate in reverse to signal "rewind"
    // Only reverse for 3+ images; with 2 images alternating direction feels glitchy
    // Skip reversal when honoring gesture direction (scroll/swipe)
    // Skip reversal when undoing recent First→Last navigation
    const isWrapToFirst =
      !honorGestureDirection &&
      !isRecentUndo &&
      direction === 1 &&
      shownIndex === imageUrls.length - 1 &&
      newIndex === 0 &&
      imageUrls.length >= 3;

    // Normal: next=left, prev=right. Last→first wrap: reverse direction
    const slideLeft = direction === 1 && !isWrapToFirst;
    ({ exitClass: activeExitClass, enterClass: activeEnterClass } =
      stepClassesFor(slideLeft));

    currImg.classList.add(activeExitClass);
    nextImg.classList.add(activeEnterClass);

    // A timer still held here belongs to an earlier slide, and left armed it would finish this one partway through
    if (activeAnimationTimeout !== null) {
      window.clearTimeout(activeAnimationTimeout);
    }
    activeAnimationTimeout = window.setTimeout(() => {
      activeAnimationTimeout = null;
      if (signal.aborted) return;

      finishAnimation();

      onAnimationComplete?.();
    }, animationDuration);
  };

  // Reset to first slide (called when view becomes visible)
  const reset = () => {
    if (isAnimating) return;
    // The first frame not marked broken, through the stepper the touch swipe's reset runs too
    const resetIndex = firstUnbrokenIndex(0, 1, imageUrls, (url) =>
      brokenImageUrls.has(url)
    );
    // All images broken — nothing to reset to
    if (resetIndex === -1) return;
    // Past both returns on purpose: a reset that changes nothing must leave the move-on to take the cover off its broken frame, while one that lands on the first frame supersedes it
    cancelPendingMoveOn();
    currentIndex = resetIndex;
    currentNeighbors = neighborsAt(imageUrls, resetIndex);
    lastWrapFromFirstTimestamp = null;
    releaseFocus(preloadState);
    const elements = getElements();
    if (!elements) return;
    const { currImg } = elements;
    const resetUrl = imageUrls[resetIndex];
    // Already showing it, loaded or still loading: writing the same source again would restart its load for nothing
    if (heldFrame(currImg) === resetUrl) return;
    const frameSignal = listenForFrame(currImg);
    watchShownFrame(currImg, resetUrl, 1, false, frameSignal);
    showFrameUnclaimed(preloadState, currImg, resetUrl);
    // Trigger onSlideChange callback on reset
    notifyOnLoad(currImg, frameSignal);
  };

  const navigate = (
    direction: 1 | -1,
    honorGestureDirection = false,
    skipAnimation = false
  ): void =>
    navigateFrame(direction, honorGestureDirection, skipAnimation, true);

  // The first frame, which the renderer showed before this navigator existed
  const initialElements = getElements();
  if (initialElements && imageUrls.length > 0) {
    const { currImg } = initialElements;
    watchShownFrame(currImg, imageUrls[0], 1, false, listenForFrame(currImg));
  }

  return { navigate, reset };
}

/**
 * Setup swipe gestures for the Slide navigator
 *
 * `requiresHoverIntent` is whether wheel gestures must wait for hover intent — `canHover()`, true on hover-capable devices, which the renderer reads once per render rather than per card.
 */
export function setupSwipeGestures(
  coverEl: HTMLElement,
  cardEl: HTMLElement,
  navigate: (direction: 1 | -1, honorGestureDirection?: boolean) => void,
  signal: AbortSignal,
  requiresHoverIntent: boolean
): void {
  let accumulatedDeltaX = 0;
  let lastDeltaX = 0;
  let navigatedThisGesture = false;
  let gestureResetTimeout: number | null = null;
  // Peak + decay tracking for gesture boundary detection
  let peakSinceNav = 0;
  let inDecayPhase = false;
  let decayEventCount = 0;
  let minSinceDecay = Infinity;

  const resetGestureState = () => {
    peakSinceNav = 0;
    inDecayPhase = false;
    decayEventCount = 0;
    minSinceDecay = Infinity;
  };

  // Clean up gesture timeout on abort
  signal.addEventListener(
    'abort',
    () => {
      if (gestureResetTimeout) window.clearTimeout(gestureResetTimeout);
    },
    { once: true }
  );

  const onWheel = (e: WheelEvent) => {
    // Ignore predominantly vertical scrolling
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) return;

    const deltaX = e.deltaX;
    const absDelta = Math.abs(deltaX);

    // Quiet period: no wheel events for 150ms = gesture ended
    if (gestureResetTimeout) window.clearTimeout(gestureResetTimeout);
    gestureResetTimeout = window.setTimeout(() => {
      accumulatedDeltaX = 0;
      navigatedThisGesture = false;
      resetGestureState();
      gestureResetTimeout = null;
    }, WHEEL_GESTURE_GAP_MS);

    // Track peak |deltaX| since last navigation
    if (absDelta > peakSinceNav) peakSinceNav = absDelta;

    // Decay phase detection: |deltaX| dropped below 30% of peak
    const decayThreshold = peakSinceNav * WHEEL_DECAY_RATIO;
    if (!inDecayPhase && navigatedThisGesture && absDelta < decayThreshold) {
      inDecayPhase = true;
      decayEventCount = 0;
      minSinceDecay = absDelta;
    } else if (inDecayPhase) {
      decayEventCount++;
      if (absDelta < minSinceDecay) minSinceDecay = absDelta;

      // Brief fluctuation: delta rises back before enough events — not real decay
      if (
        absDelta >= decayThreshold &&
        decayEventCount < WHEEL_DECAY_MIN_EVENTS
      ) {
        inDecayPhase = false;
      }

      // Boundary: sustained decay + meaningful acceleration = new gesture
      if (
        decayEventCount >= WHEEL_DECAY_MIN_EVENTS &&
        absDelta >= minSinceDecay * WHEEL_RESUME_RATIO &&
        absDelta >= WHEEL_RESUME_DELTA
      ) {
        accumulatedDeltaX = 0;
        navigatedThisGesture = false;
        resetGestureState();
      }
    }

    // Direction change within a gesture is always intentional
    const directionChanged =
      lastDeltaX !== 0 && Math.sign(deltaX) !== Math.sign(lastDeltaX);
    if (directionChanged) {
      accumulatedDeltaX = 0;
      navigatedThisGesture = false;
      resetGestureState();
    }

    lastDeltaX = deltaX;
    accumulatedDeltaX += deltaX;

    // Navigate once per gesture when threshold hit
    // Positive deltaX = next slide (trackpad convention)
    if (
      !navigatedThisGesture &&
      Math.abs(accumulatedDeltaX) >= WHEEL_SWIPE_THRESHOLD
    ) {
      navigate(accumulatedDeltaX > 0 ? 1 : -1, true);
      navigatedThisGesture = true;
    }

    // Prevent vertical scroll for horizontal swipes
    e.preventDefault();
  };

  if (requiresHoverIntent) {
    // On hover-capable devices a wheel gesture counts only while the card holds hover intent, which keeps a card scrolling under a stationary cursor from changing slides. The listener itself exists only for that span: a non-passive wheel listener is a blocking scroll handler for its region, so a cover the pointer merely crosses must not carry one. Hover intent filters on isHoverPointer, so a finger press can never attach it.
    let wheelAttached = false;
    const detachWheel = () => {
      if (!wheelAttached) return;
      coverEl.removeEventListener('wheel', onWheel);
      wheelAttached = false;
      // Nothing accumulated in this hover session may leak into the next accepted gesture
      accumulatedDeltaX = 0;
      navigatedThisGesture = false;
      lastDeltaX = 0;
      if (gestureResetTimeout) {
        window.clearTimeout(gestureResetTimeout);
        gestureResetTimeout = null;
      }
      resetGestureState();
    };
    setupHoverIntent(
      cardEl,
      () => {
        if (wheelAttached || signal.aborted) return;
        coverEl.addEventListener('wheel', onWheel);
        wheelAttached = true;
      },
      () => {
        // The open image viewer's overlay fires pointerleave on a card the pointer never left. The card-level hover source in shared-renderer.ts survives it for the same reason, so a wheel gesture right after the image viewer closes still navigates.
        if (cardEl.classList.contains('viewer-active')) return;
        detachWheel();
      },
      signal
    );
    signal.addEventListener('abort', detachWheel, { once: true });
  } else {
    // Touch-primary devices (hover: none) skip the gate — there is no persistent cursor for a card to scroll under
    coverEl.addEventListener('wheel', onWheel, { signal });
  }

  // Touch swipes on a desktop touchscreen. Slide never renders on mobile, so nothing here needs to keep Obsidian's mobile sidebar swipe out.
  let touchStartX = 0;
  let touchStartY = 0;
  let touchNavigated = false;
  let isHorizontalSwipe = false;

  coverEl.addEventListener(
    'touchstart',
    (e) => {
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      touchNavigated = false;
      isHorizontalSwipe = false;
      // No preload here: a finger landing on a cover is as often the start of a vertical scroll flick as of a swipe, so the set is warmed by the first navigation instead — the earliest point the touch has stated an intent.
    },
    // Passive: this only records where the touch began, and a blocking touchstart would make every touch on the cover wait on it before scrolling. The touchmove below is what holds the page still.
    { signal, capture: true, passive: true }
  );

  coverEl.addEventListener(
    'touchmove',
    (e) => {
      const deltaX = e.touches[0].clientX - touchStartX;
      const deltaY = e.touches[0].clientY - touchStartY;

      // Determine swipe direction on first significant movement
      if (!isHorizontalSwipe && Math.abs(deltaX) > SWIPE_DETECT_THRESHOLD) {
        isHorizontalSwipe = Math.abs(deltaX) > Math.abs(deltaY);
      }

      // Hold the page still during a horizontal swipe
      if (isHorizontalSwipe) {
        e.preventDefault();

        // Navigate once threshold is hit
        // Swipe right (positive deltaX) = previous slide (natural scrolling convention)
        if (!touchNavigated && Math.abs(deltaX) >= TOUCH_SWIPE_THRESHOLD) {
          navigate(deltaX > 0 ? -1 : 1, true);
          touchNavigated = true;
        }
      }
    },
    { signal, capture: true }
  );
}
