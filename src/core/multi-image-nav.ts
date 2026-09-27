/**
 * Touch swipe navigation + shared visibility reset IO for multi-image covers
 * and thumbnails.
 *
 * Touch and hover are different interactions here: touch commits one image per
 * swipe (this file), while positional scrubbing is hover-only and lives in the
 * renderer's pointermove handler. `computeScrubIndex` and `applyScrubImage`
 * serve that hover path, and `setupFrameRecovery` is the one recovery path
 * both share; everything else here is swipe.
 */

import {
  focusFrame,
  releaseFocus,
  showFrameUnclaimed,
  showRequestedFrame,
  slideClassesFor,
  stepFromShownFrame,
  swapSlideshowRoles,
  type PreloadState,
} from './slideshow';
import { canPointerSwipe } from './hover-and-touch';
import { getOwnerWindow, type OwnerWindow } from '../utils/owner-window';
import { hasBodyClass } from '../utils/body-class';
import {
  brokenImageUrls,
  handleImageLoad,
  markImageBroken,
} from './image-loader';
import { firstUnbrokenIndex } from './viewer-navigation';
import { isClearedImageSrc } from './image';
import {
  addScrollIndicatorRestore,
  claimIndicator,
  releaseIndicator,
} from './multi-image-icon';
import {
  SCRUB_DIRECTION_THRESHOLD,
  SLIDESHOW_ANIMATION_MS,
  SWIPE_CLICK_SUPPRESS_MS,
} from './constants';
import { clearFrame, frameRaw, heldFrame, roleElements } from './frame-state';

// ── Pure helpers ──────────────────────────────────────────────────────────

/** Clamp-safe scrub index from pointer X position within an element of `width`. */
export function computeScrubIndex(
  x: number,
  width: number,
  count: number
): number {
  return Math.max(0, Math.min(Math.floor((x / width) * count), count - 1));
}

/** Show the frame the hover points at, through the user path — clamped at the ends like the scrub itself. A frame the element already holds or waits on is left alone: every pointermove inside one frame's band lands here. */
export function applyScrubImage(
  imgEl: HTMLImageElement,
  rawUrl: string,
  state: PreloadState,
  onFrameBroken: (raw: string, el: HTMLImageElement) => void
): void {
  if (frameRaw(imgEl) === rawUrl) return;
  showRequestedFrame(
    state,
    imgEl,
    rawUrl,
    focusFrame(state, rawUrl, false),
    onFrameBroken
  );
}

// ── Swipe animation state ───────────────────────────────────────────────

interface SwipeAnimState {
  isAnimating: boolean;
  timeout: number | null;
  exitClass: string;
  enterClass: string;
  /** Raw set entry the running slide is bringing in, so its index can be re-found after a splice. */
  targetUrl: string;
}

/** Finish the current swipe animation immediately: remove classes, swap
 *  image roles, clear src on the now-next element, reset state. */
function finishSwipeAnimation(
  state: SwipeAnimState,
  scrubEl: HTMLElement
): void {
  if (!state.isAnimating) return;

  if (state.timeout !== null) {
    window.clearTimeout(state.timeout);
    state.timeout = null;
  }

  const roles = roleElements(scrubEl);
  if (!roles) {
    state.isAnimating = false;
    return;
  }

  swapSlideshowRoles(
    roles.currImg,
    roles.nextImg,
    state.exitClass,
    state.enterClass
  );

  state.exitClass = '';
  state.enterClass = '';
  state.isAnimating = false;
}

/** Abandon the current swipe without finishing it: the outgoing frame keeps the current role and snaps back into place, and the incoming slot is emptied as a finished slide would leave it. Losing its enter class is what hides it again. */
function abandonSwipeAnimation(
  state: SwipeAnimState,
  currImg: HTMLImageElement,
  nextImg: HTMLImageElement
): void {
  if (state.timeout !== null) {
    window.clearTimeout(state.timeout);
    state.timeout = null;
  }
  if (state.exitClass) currImg.classList.remove(state.exitClass);
  if (state.enterClass) nextImg.classList.remove(state.enterClass);
  clearFrame(nextImg);
  state.exitClass = '';
  state.enterClass = '';
  state.isAnimating = false;
}

// ── Touch swipe lifecycle ─────────────────────────────────────────────────

export interface TouchSwipeOptions {
  scrubEl: HTMLElement;
  cardEl: HTMLElement;
  /** Mutable array — spliced by the preload state's onBroken when images fail validation. */
  imageUrls: string[];
  /** Touch listener cleanup signal. */
  signal: AbortSignal;
  /** This card's preload state, claimed on every committed frame change. */
  preloadState: PreloadState;
  /** The surface's one recovery path — `setupFrameRecovery`'s return — for a frame the swipe waited on that proved broken. */
  onFrameBroken: (raw: string, el: HTMLImageElement) => void;
  /** Called when a swipe commits a new frame, so the caller can drop hover-zoom
   *  eligibility. Matters on hybrid devices where a trackpad hover and a touch
   *  swipe both reach the same card. */
  onFrameChange?: () => void;
  /** Relayout once the card's ratio is known — the hook the first frame's load handler gets, handed to an incoming frame that loads in its place. */
  onLayoutUpdate?: () => void;
  /** Pre-read animation duration (ms). Avoids per-card getComputedStyle. */
  animationDuration?: number;
}

/** The ways a scrub surface's frame moves without a swipe, handed back by `setupTouchSwipeNavigation`. */
export interface TouchSwipeHandle {
  /** The full reset, for the surface leaving view or the hover leaving it: finishes any slide, drops the gesture state and shows the first frame. */
  reset: () => void;
  /** Teardown: finishes any slide and drops the gesture state — its flags, `scrub-hover` and the scroll lock — but shows no frame, since the surface is going. */
  dispose: () => void;
  /** Show the first frame not marked broken, without claiming, and empty the incoming element, leaving a swipe still under way — its gesture flags, `scrub-hover` and the scroll lock — alone. With every frame marked broken it shows none, and reports every image failed through `onFrameBroken`. For use with no slide running. */
  showFirstFrame: () => void;
  /** Move off a frame that just failed on `el`, judged by the slide running at the moment of the call. */
  recover: (el: HTMLImageElement) => void;
}

/** Wire up pointerdown/move/up/cancel for touch swipe-to-advance on a cover or thumbnail.
 * One swipe = one image change. Swipe left = next, swipe right = previous (natural scrolling). */
export function setupTouchSwipeNavigation(
  opts: TouchSwipeOptions
): TouchSwipeHandle {
  let touchStartX = 0;
  let touchStartY = 0;
  let swipeActive = false;
  /** The pointer whose press the surface follows, from its accepted pointerdown to its own lift or cancel. Every other pointer is ignored meanwhile, so a second finger can neither end the swipe nor move the start point the first one measures from. */
  let pressPointerId: number | null = null;
  /** Once gesture direction is decided (horizontal or vertical), lock it for the touch. */
  let directionLocked = false;
  /** The frame on screen's index as of the last swipe or recovery — only the fallback a swipe steps from once the set no longer holds that frame. */
  let currentIndex = 0;

  const { scrubEl, imageUrls, signal } = opts;

  // Read once per setup, not per event — on mobile a mouse/trackpad/pen already hover-scrubs this surface, so only a finger may also swipe it.
  const isMobile = hasBodyClass('is-mobile');

  // Lazy-cached indicator — created after setupTouchSwipeNavigation returns
  let indicator: HTMLElement | null = null;
  const scrollContainer = scrubEl.closest<HTMLElement>('.bases-view');

  const animationDuration = opts.animationDuration ?? SLIDESHOW_ANIMATION_MS;

  const animState: SwipeAnimState = {
    isAnimating: false,
    timeout: null,
    exitClass: '',
    enterClass: '',
    targetUrl: '',
  };

  /** End the gesture under way: its flags, `scrub-hover` and the view's scroll lock. */
  const endSwipe = (): void => {
    scrubEl.classList.remove('scrub-hover');
    scrollContainer?.classList.remove('dynamic-views-scroll-locked');
    swipeActive = false;
    directionLocked = false;
  };

  /** Stop following the press, ending the swipe it made if it made one. A press that never swiped leaves `scrub-hover` alone: the hover scrub sets it too. */
  const endPress = (): void => {
    if (swipeActive) endSwipe();
    pressPointerId = null;
    directionLocked = false;
  };

  scrubEl.addEventListener(
    'pointerdown',
    (e: PointerEvent) => {
      if (pressPointerId !== null) {
        // A second finger while the followed one is still down, which reports itself non-primary
        if (e.pointerId !== pressPointerId && !e.isPrimary) return;
        // The followed pointer's lift never arrived — a pen that lifted off the surface where capture failed. The same pointer cannot press twice without lifting, and a primary press means no other pointer of its type is down; a primary one of another type is taken the same way, since a pen and a finger pressing together is rarer than a lost lift. Left alone, its swipe would hold the view's scroll lock until some later swipe ended. Ahead of the filter, so a press of any kind clears it.
        endPress();
      }
      if (!canPointerSwipe(e, isMobile)) return;
      pressPointerId = e.pointerId;
      touchStartX = e.clientX;
      touchStartY = e.clientY;
      directionLocked = false;
      // No preload here: a finger landing on a scrubbable surface is as often the start of a vertical scroll flick as of a swipe, and warming the set on entry spends a phone's radio on cards the user is only scrolling past.
    },
    { signal, passive: true }
  );

  /** Lock the press's direction once it crosses the threshold on either axis, the first axis to cross winning. Returns the horizontal distance when it locks horizontal, and null while undecided or once vertical has locked the swipe out. */
  const decideDirection = (e: PointerEvent): number | null => {
    const deltaX = e.clientX - touchStartX;
    const deltaY = e.clientY - touchStartY;
    const absX = Math.abs(deltaX);
    const absY = Math.abs(deltaY);
    if (absX <= SCRUB_DIRECTION_THRESHOLD && absY <= SCRUB_DIRECTION_THRESHOLD)
      return null;
    // First axis to cross threshold wins — vertical locks out the swipe entirely
    directionLocked = true;
    return absY >= absX ? null : deltaX;
  };

  /** Commit the one frame change a horizontal swipe makes, sliding the frame in, then hold the gesture until its lift. Swipe left (negative `deltaX`) = next, swipe right = previous (natural scrolling). */
  const commitSwipe = (pointerId: number, deltaX: number): void => {
    // stepFromShownFrame needs a frame to land on: its wrap produces NaN on an empty set. The hover path guards this at its own entry.
    if (imageUrls.length === 0) return;

    const roles = roleElements(scrubEl);
    if (!roles) return;

    // From the frame on screen, not currentIndex: the set is spliced in place as frames prove broken, and a stored index goes stale with every splice before it. A swipe always wraps, unlike the hover path, which clamps. A slide still running counts as landed — the frame it brings in is the one this swipe steps from.
    const { shownIndex, landingIndex: newIndex } = stepFromShownFrame(
      animState.isAnimating ? roles.nextImg : roles.currImg,
      imageUrls,
      currentIndex,
      deltaX > 0 ? -1 : 1
    );
    // Landing back on the frame on screen means it is the only one left, and the swipe stays idle: found before anything is armed, so no scroll lock, no blocked touchmove and no swallowed click follow a step that changes nothing. A null shownIndex, the frame spliced out, never matches.
    if (newIndex === shownIndex) return;

    swipeActive = true;
    // Held to the surface so the lift is delivered here even off it: a finger is captured implicitly, a pen is not, and a pen lifted elsewhere left the scroll lock behind.
    try {
      scrubEl.setPointerCapture(pointerId);
    } catch {
      // A synthetic event has no active pointer, and capturing it throws — the pointerdown backstop still clears a lift that goes astray
    }
    // Freeze scroll container to prevent vertical drift during horizontal swipe
    scrollContainer?.classList.add('dynamic-views-scroll-locked');
    scrubEl.classList.add('scrub-hover');
    // Hide multi-image indicator during the swipe (lazy query — indicator created after setup).
    // claimIndicator hides it, marks this surface swiped, and restores the previously hidden indicator (exclusivity).
    indicator ??= scrubEl.querySelector<HTMLElement>(
      '.thumbnail-indicator, .slideshow-icon'
    );
    if (indicator) claimIndicator(indicator);

    // Cancel any in-flight animation: finishing it hands the incoming frame the current role
    const wasAnimating = animState.isAnimating;
    if (wasAnimating) finishSwipeAnimation(animState, scrubEl);
    const currImg = wasAnimating ? roles.nextImg : roles.currImg;
    const nextImg = wasAnimating ? roles.currImg : roles.nextImg;

    // A raw set entry, captured before anything can splice the set — recovery re-finds it by value
    const incomingUrl = imageUrls[newIndex];

    // A committed frame change is an unambiguous statement of intent — a locked horizontal direction alone is not one, since the lock happens before the index is known to move. Every commit claims through focusFrame, wrapping like the swipe itself; the claim is idempotent, so a saturated active card starts nothing new.
    showRequestedFrame(
      opts.preloadState,
      nextImg,
      incomingUrl,
      focusFrame(opts.preloadState, incomingUrl, true),
      opts.onFrameBroken
    );

    // The first frame never loaded — the finished slide clears its src — so the incoming frame is the first to load and stands in for it, as the Slide navigator's onSlideChange does
    if (!opts.cardEl.classList.contains('image-ready')) {
      nextImg.addEventListener(
        'load',
        () => {
          // Re-checked: the first frame can still load before the slide clears it. Its load sets the ratio flag at once but the ready class two frames later, so the flag closes that window, as in the Slide path.
          if (
            opts.cardEl.classList.contains('image-ready') ||
            opts.cardEl.dataset.aspectRatioSet
          )
            return;
          handleImageLoad(nextImg, opts.cardEl, opts.onLayoutUpdate);
        },
        { once: true, signal }
      );
    }

    // Content follows finger: right swipe → exit-right + enter-right
    //                         left swipe  → exit-left + enter-left
    const { exitClass, enterClass } = slideClassesFor(deltaX < 0);
    animState.exitClass = exitClass;
    animState.enterClass = enterClass;
    animState.targetUrl = incomingUrl;
    animState.isAnimating = true;

    currImg.classList.add(animState.exitClass);
    nextImg.classList.add(animState.enterClass);

    currentIndex = newIndex;
    opts.onFrameChange?.();

    animState.timeout = window.setTimeout(() => {
      animState.timeout = null;
      finishSwipeAnimation(animState, scrubEl);
    }, animationDuration);
  };

  scrubEl.addEventListener(
    'pointermove',
    (e: PointerEvent) => {
      if (
        e.pointerId !== pressPointerId ||
        !canPointerSwipe(e, isMobile) ||
        directionLocked
      )
        return;
      const deltaX = decideDirection(e);
      if (deltaX !== null) commitSwipe(e.pointerId, deltaX);
    },
    { signal, passive: true }
  );

  scrubEl.addEventListener(
    'pointerup',
    (e: PointerEvent) => {
      // Matched by id rather than filtered like a press: a pen reports pressure 0 once lifted, which the swipe filter reads as hovering, so its lift would leave the scroll lock on
      if (e.pointerId !== pressPointerId) return;
      const swiped = swipeActive;
      endPress();
      // A press that never swiped held no lock and no scrub state, and the click its lift synthesizes is a tap the user meant
      if (!swiped) return;
      // Suppress the click synthesized from this touch (card open / image viewer).
      // Auto-removed — swipes don't always generate a click on WebKit, so a stale handler would eat the user's next deliberate tap.
      const suppress = (ev: MouseEvent) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      opts.cardEl.addEventListener('click', suppress, {
        once: true,
        capture: true,
      });
      window.setTimeout(
        () =>
          opts.cardEl.removeEventListener('click', suppress, {
            capture: true,
          }),
        SWIPE_CLICK_SUPPRESS_MS
      );
    },
    { signal, passive: true }
  );

  scrubEl.addEventListener(
    'pointercancel',
    (e: PointerEvent) => {
      // The followed press ends on its own pointer's cancel, whatever that pointer reports — see the lift above
      if (e.pointerId !== pressPointerId) return;
      endPress();
    },
    { signal, passive: true }
  );

  // Block vertical scroll during an active horizontal swipe (direction lock prevents false positives). Kept on an iPhone A/B: without it and the scroll lock, diagonal swipes drifted the page, while a vertical scroll starting on the cover felt no different with it.
  scrubEl.addEventListener(
    'touchmove',
    (e: TouchEvent) => {
      if (swipeActive) e.preventDefault();
    },
    { signal, passive: false }
  );

  // Restore indicator icon on next vertical scroll
  if (scrollContainer) {
    addScrollIndicatorRestore(
      scrollContainer,
      () => releaseIndicator(indicator),
      signal
    );
  }
  // A surface torn down mid-swipe gives up the hidden slot too, or module scope keeps its card's DOM reachable until another swipe claims
  signal.addEventListener('abort', () => releaseIndicator(indicator), {
    once: true,
  });

  const showFirstFrame = (): void => {
    currentIndex = 0;
    const roles = roleElements(scrubEl);
    if (!roles) return;
    clearFrame(roles.nextImg);
    // Past any entry marked broken yet still in the set — by another card sharing the image, or the image viewer — which would only fetch a blank frame for recovery to splice
    const firstIndex = firstUnbrokenIndex(0, 1, imageUrls, (url) =>
      brokenImageUrls.has(url)
    );
    if (firstIndex === -1) {
      // Every entry is marked broken, so each is spliced through the one recovery path, whose last splice reports every image failed. Reported against the emptied incoming element, which holds none of them, so recovery only splices rather than moving the frame on screen back here.
      for (const url of [...imageUrls]) {
        if (imageUrls.length === 0) break;
        opts.onFrameBroken(url, roles.nextImg);
      }
      return;
    }
    currentIndex = firstIndex;
    const firstUrl = imageUrls[firstIndex];
    // Left alone when already held, loaded or still loading: writing the same source again would restart its load for nothing
    if (heldFrame(roles.currImg)?.raw !== firstUrl) {
      showFrameUnclaimed(opts.preloadState, roles.currImg, firstUrl);
    }
  };

  const recover = (el: HTMLImageElement): void => {
    if (!animState.isAnimating) {
      // No slide running, so the broken frame is the one on screen: step to the first valid frame
      showFirstFrame();
      return;
    }
    const roles = roleElements(scrubEl);
    if (el.classList.contains('slideshow-img-next') && roles) {
      // Still incoming, so the frame on screen never changed. Finishing the slide would hand the broken frame the current role; abandoning it keeps the shown frame, and the next swipe steps on from it to the next valid one.
      abandonSwipeAnimation(animState, roles.currImg, el);
      currentIndex = Math.max(
        0,
        imageUrls.indexOf(frameRaw(roles.currImg) ?? '')
      );
      return;
    }
    // A later swipe is already sliding this frame out — only its destination needs re-finding in the spliced set
    currentIndex = Math.max(0, imageUrls.indexOf(animState.targetUrl));
  };

  const reset = (): void => {
    if (animState.isAnimating) {
      finishSwipeAnimation(animState, scrubEl);
    }
    endSwipe();
    // Back to the first frame, so the preload order returns to index 0 with it
    releaseFocus(opts.preloadState);
    showFirstFrame();
  };

  const dispose = (): void => {
    if (animState.isAnimating) {
      finishSwipeAnimation(animState, scrubEl);
    }
    endSwipe();
  };

  return { reset, dispose, showFirstFrame, recover };
}

/** What `setupFrameRecovery` needs from the surface it watches. */
export interface FrameRecoveryOptions {
  /** The surface's two frame elements. */
  elements: HTMLImageElement[];
  /** The surface's live image set. */
  imageUrls: string[];
  /** Splices a broken frame out of the set and degrades the affordances with it — the surface's `createPreloadBrokenHandler`. */
  spliceBroken: (raw: string) => void;
  /** Runs once no frame is left. */
  onAllFailed: () => void;
  /** Moves the element off its broken frame — `recover` from the surface's swipe handle. */
  recover: (el: HTMLImageElement) => void;
  /** Runs after a recovery moved the frame on screen. */
  onRecovered?: () => void;
  signal: AbortSignal;
}

/**
 * The one recovery path for a scrub surface's frames, wherever the failure shows up: an `error` on either element, or a download the display path waited on coming back broken.
 *
 * Wires one persistent `error` listener on each element and returns `onFrameBroken(raw, el)` for the display paths to call. A frame is always marked and spliced; the element is only moved on when it still holds that frame, so an error for a frame it has already left changes nothing on screen.
 */
export function setupFrameRecovery(
  opts: FrameRecoveryOptions
): (raw: string, el: HTMLImageElement) => void {
  const onFrameBroken = (raw: string, el: HTMLImageElement): void => {
    markImageBroken(raw);
    opts.spliceBroken(raw);
    if (opts.imageUrls.length === 0) {
      opts.onAllFailed();
      return;
    }
    if (frameRaw(el) !== raw) return;
    opts.recover(el);
    opts.onRecovered?.();
  };
  for (const el of opts.elements) {
    el.addEventListener(
      'error',
      () => {
        // Clearing an element fires an error of its own
        if (isClearedImageSrc(el)) return;
        // A src the record does not describe is the frame the element is moving off, reported by its own URL
        onFrameBroken(heldFrame(el)?.raw ?? el.src, el);
      },
      { signal: opts.signal }
    );
  }
  return onFrameBroken;
}

// ── Shared IntersectionObserver for visibility reset ─────────────

const resetObservers = new WeakMap<Window, IntersectionObserver>();
const resetState = new WeakMap<
  HTMLElement,
  {
    wasHidden: boolean;
    onReset: () => void;
  }
>();

/** Get or create a shared per-window IO for visibility reset. */
function getResetObserver(win: OwnerWindow): IntersectionObserver {
  let observer = resetObservers.get(win);
  if (observer) return observer;

  observer = new win.IntersectionObserver(
    (entries) => {
      // Shared IO fires with batched entries — iterate ALL, not just [0]
      for (const entry of entries) {
        const state = resetState.get(entry.target as HTMLElement);
        if (!state) continue;
        if (!entry.isIntersecting) {
          state.wasHidden = true;
        } else if (state.wasHidden) {
          state.wasHidden = false;
          state.onReset();
        }
      }
    },
    { threshold: 0 }
  );
  resetObservers.set(win, observer);
  return observer;
}

/** Start observing a multi-image cover or thumbnail, running `onReset` each time it comes back into view after leaving it — never on the first intersection. Serves Scrub surfaces and Slide covers alike. */
export function observeVisibilityReset(
  el: HTMLElement,
  onReset: () => void
): void {
  resetState.set(el, { wasHidden: false, onReset });
  getResetObserver(getOwnerWindow(el)).observe(el);
}

/** Stop observing an element registered with `observeVisibilityReset`. */
export function unobserveVisibilityReset(el: HTMLElement): void {
  const win = getOwnerWindow(el);
  const observer = resetObservers.get(win);
  if (observer) observer.unobserve(el);
  resetState.delete(el);
}
