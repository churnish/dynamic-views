/**
 * Scrub mode's machinery, for multi-image thumbnails and Scrub covers: the touch swipe that commits one frame per swipe, the hover scrub helpers, the one frame recovery path both share, and the surface wiring that ties them to a card.
 *
 * Touch and hover are different interactions here: touch commits one image per swipe (this file), while positional scrubbing is hover-only and lives in the renderer's pointermove handler. `computeScrubIndex` and `applyScrubImage` serve that hover path, `setupFrameRecovery` is the one recovery path both share, and `setupScrubSurface` wires everything but the hover listeners onto a surface; everything else here is swipe.
 */

import { Platform } from 'obsidian';
import {
  focusFrame,
  releaseFocus,
  showFrameUnclaimed,
  showRequestedFrame,
  type PreloadState,
} from './preload';
import {
  createFrameStepAnimation,
  firstUnbrokenIndex,
  observeVisibilityReset,
  stepFromShownFrame,
  unobserveVisibilityReset,
} from './steps';
import { canPointerSwipe } from '../hover-and-touch';
import {
  brokenImageUrls,
  handleImageLoad,
  markImageBroken,
} from '../image-loader';
import { isClearedImageSrc } from '../image';
import { claimIndicator, releaseIndicator } from './icon';
import {
  SCRUB_DIRECTION_THRESHOLD,
  FRAME_STEP_ANIMATION_MS,
  SWIPE_CLICK_SUPPRESS_MS,
} from '../constants';
import {
  FRAME_NEXT_CLASS,
  clearFrame,
  frameRaw,
  heldFrame,
  roleElements,
} from './frame-state';

/** A hover pointer is over the surface — set and cleared by the renderer's hover scrub listeners, read by the stylesheet to hide the multi-image icon while the pointer scrubs. */
export const SCRUB_HOVER_CLASS = 'scrub-hover';
/** A touch swipe is under way on the surface, from its commit to its lift. */
const SWIPE_ACTIVE_CLASS = 'swipe-active';

// ── Pure helpers ──────────────────────────────────────────────────────────

/** Clamp-safe scrub index from pointer X position within an element of `width`. */
export function computeScrubIndex(
  x: number,
  width: number,
  count: number
): number {
  return Math.max(0, Math.min(Math.floor((x / width) * count), count - 1));
}

/** Hides a slide's incoming frame until its picture is decoded (Android app). */
const DECODE_PENDING_CLASS = 'dynamic-views-decode-pending';

/** The latest reveal each element waits on, so a decode a newer swipe or a recovery overtook leaves the class to the newer one. */
const revealTokens = new WeakMap<HTMLImageElement, object>();

/**
 * Slide the frame in empty and show its picture once `decode()` settles (Android app).
 *
 * A large picture's first paint on a cover decodes on the frame path and holds the screen, which skips the slide: 330–370ms for 5800px (Pixel 8a), `decoding="async"` notwithstanding. Hidden, the frame has nothing to decode while it slides; `decode()` unpacks the picture off the main thread, which then paints without a hold (measured: the slide at 17ms frames from its first, the 5800px picture shown 260–300ms after the swipe, a small one within a frame). A rejected decode shows the frame at once, as before.
 */
function revealWhenDecoded(imgEl: HTMLImageElement): void {
  const token = {};
  revealTokens.set(imgEl, token);
  imgEl.classList.add(DECODE_PENDING_CLASS);
  const reveal = (): void => {
    if (revealTokens.get(imgEl) !== token) return;
    revealTokens.delete(imgEl);
    imgEl.classList.remove(DECODE_PENDING_CLASS);
  };
  imgEl.decode().then(reveal, reveal);
}

/** Undo what a swipe gave a frame before that element swaps its picture in place: the `decoding="async"`, under which Chromium paints the empty surface for the decode where the default keeps the previous picture until the new one is decoded, and a reveal still waiting on its decode, which would hide the swapped-in picture until then. */
function dropSwipeDecoding(imgEl: HTMLImageElement): void {
  imgEl.removeAttribute('decoding');
  revealTokens.delete(imgEl);
  imgEl.classList.remove(DECODE_PENDING_CLASS);
}

/** Show the frame the hover points at, through the user path — clamped at the ends like the scrub itself. A frame the element already holds or waits on is left alone: every pointermove inside one frame's band lands here. */
export function applyScrubImage(
  imgEl: HTMLImageElement,
  rawUrl: string,
  state: PreloadState,
  onFrameBroken: (raw: string, el: HTMLImageElement) => void
): void {
  if (frameRaw(imgEl) === rawUrl) return;
  dropSwipeDecoding(imgEl);
  showRequestedFrame(
    state,
    imgEl,
    rawUrl,
    focusFrame(state, rawUrl, false),
    onFrameBroken
  );
}

// ── Touch swipe lifecycle ─────────────────────────────────────────────────

export interface TouchSwipeOptions {
  scrubEl: HTMLElement;
  cardEl: HTMLElement;
  /** Mutable array — refilled or spliced by the preload state's onBroken when images fail validation. */
  imageUrls: string[];
  /** Touch listener cleanup signal. */
  signal: AbortSignal;
  /** This card's preload state, claimed on every committed frame change. */
  preloadState: PreloadState;
  /** The surface's one recovery path — `setupFrameRecovery`'s return — for a frame the swipe waited on that proved broken. */
  onFrameBroken: (raw: string, el: HTMLImageElement) => void;
  /** Called when a swipe commits a new frame, so the caller can drop hover-zoom eligibility. Matters on hybrid devices where a trackpad hover and a touch swipe both reach the same card. */
  onFrameChange?: () => void;
  /** Relayout once the card's ratio is known — the hook the first frame's load handler gets, handed to an incoming frame that loads in its place. */
  onLayoutUpdate?: () => void;
  /** Pre-read animation duration (ms). Avoids per-card getComputedStyle. */
  animationDuration?: number;
  /** The renderer's `app.isMobile`, the test that chose Scrub for this card: on mobile a mouse, trackpad or pen already hover-scrubs the surface, so only a finger may also swipe it. */
  isMobile: boolean;
}

/** The ways a scrub surface's frame moves without a swipe, handed back by `setupTouchSwipeNavigation`. */
export interface TouchSwipeHandle {
  /** The full reset, for the surface leaving view or the hover leaving it: finishes any slide, drops the gesture state and shows the first frame. */
  reset: () => void;
  /** Teardown: finishes any slide and drops the gesture state — its flags, `swipe-active` and the scroll lock — but shows no frame, since the surface is going. */
  dispose: () => void;
  /** Show the first frame not marked broken, without claiming, and empty the incoming element, leaving a swipe still under way — its gesture flags, `swipe-active` and the scroll lock — alone. With every frame marked broken it passes each through `onFrameBroken`, which refills its slot from the note's reserve or splices it, then shows the first picture that took a slot, or none once the set is empty. For use with no slide running. */
  showFirstFrame: () => void;
  /** Move off a frame that just failed on `el`, judged by the slide running at the moment of the call. */
  recover: (el: HTMLImageElement) => void;
}

/** Wire up pointerdown/move/up/cancel for touch swipe-to-advance on a cover or thumbnail. One swipe = one image change. Swipe left = next, swipe right = previous (natural scrolling). */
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

  const { scrubEl, imageUrls, signal, isMobile } = opts;

  // Lazy-cached indicator — created after setupTouchSwipeNavigation returns
  let indicator: HTMLElement | null = null;
  const scrollContainer = scrubEl.closest<HTMLElement>('.bases-view');

  const animationDuration = opts.animationDuration ?? FRAME_STEP_ANIMATION_MS;

  const animation = createFrameStepAnimation(scrubEl);
  /** Raw set entry the running slide is bringing in, so its index can be re-found after a splice. */
  let slideTargetUrl = '';

  /** End the gesture under way: its flags, and — only when a swipe holds them — `swipe-active` and the view's scroll lock. Guarded, since every reset and teardown comes through here: the scroll container is shared by every card, so an unconditional write would rewrite its class once per surface as mobile scrolling mounts and unmounts them, and strip a lock another surface's live swipe holds. */
  const endSwipe = (): void => {
    if (swipeActive) {
      scrubEl.classList.remove(SWIPE_ACTIVE_CLASS);
      scrollContainer?.classList.remove('dynamic-views-scroll-locked');
      swipeActive = false;
    }
    directionLocked = false;
  };

  /** Stop following the press, ending the swipe it made if it made one. */
  const endPress = (): void => {
    endSwipe();
    pressPointerId = null;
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
      animation.isAnimating ? roles.nextImg : roles.currImg,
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
    scrubEl.classList.add(SWIPE_ACTIVE_CLASS);
    // Hide the multi-image indicator during the swipe, queried lazily since the indicator is created after setup. claimIndicator hides it, marks this surface swiped, and restores the previously hidden indicator (exclusivity).
    indicator ??= scrubEl.querySelector<HTMLElement>(
      '.thumbnail-indicator, .multi-image-icon'
    );
    if (indicator) claimIndicator(indicator);

    // Cancel any in-flight animation: finishing it hands the incoming frame the current role
    const wasAnimating = animation.isAnimating;
    animation.finish();
    const currImg = wasAnimating ? roles.nextImg : roles.currImg;
    const nextImg = wasAnimating ? roles.currImg : roles.nextImg;

    // A raw set entry, captured before anything can splice the set — recovery re-finds it by value
    const incomingUrl = imageUrls[newIndex];

    // On Android a large picture's first paint decodes synchronously and holds the frame, which skips the slide (340–355ms for 5800px, Pixel 8a); only a slide's incoming frame takes it, since an in-place swap under `async` paints the empty surface for the decode; desktop Chromium paints a slide's incoming frame empty instead, and WebKit ignores it here; a picture past Chromium's decode cache cap (128MiB on Android, about 33.5MP) or on a WebView rastering in software still decodes synchronously, and on a cover the hold remains, which revealWhenDecoded below takes off
    if (Platform.isAndroidApp) nextImg.setAttribute('decoding', 'async');
    // A committed frame change is an unambiguous statement of intent — a locked horizontal direction alone is not one, since the lock happens before the index is known to move. Every commit claims through focusFrame, wrapping like the swipe itself; the claim is idempotent, so a saturated active card starts nothing new.
    const request = focusFrame(opts.preloadState, incomingUrl, true);
    showRequestedFrame(
      opts.preloadState,
      nextImg,
      incomingUrl,
      request,
      opts.onFrameBroken
    );
    // Only a frame whose picture is already downloaded: one still waiting on its load has no picture for decode() to unpack yet, and streams in as it downloads, as before
    if (Platform.isAndroidApp && 'ready' in request) revealWhenDecoded(nextImg);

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

    // Content follows finger: a left swipe slides left, a right swipe right
    slideTargetUrl = incomingUrl;
    animation.start(currImg, nextImg, deltaX < 0, animationDuration);

    currentIndex = newIndex;
    opts.onFrameChange?.();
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
      // Suppress the click synthesized from this touch (card open / image viewer). Auto-removed — swipes don't always generate a click on WebKit, so a stale handler would eat the user's next deliberate tap.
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

  // The view's scroll brings the icon back (setupIndicatorRestoreTriggers in src/bases/utils.ts). A surface torn down mid-swipe gives up the hidden slot too, or module scope keeps its card's DOM reachable until another swipe claims
  signal.addEventListener('abort', () => releaseIndicator(indicator), {
    once: true,
  });

  const showFirstFrame = (): void => {
    currentIndex = 0;
    const roles = roleElements(scrubEl);
    if (!roles) return;
    clearFrame(roles.nextImg);
    const isBroken = (url: string): boolean => brokenImageUrls.has(url);
    // Past any entry marked broken yet still in the set — by another card sharing the image, or the image viewer — which would only fetch a blank frame for recovery to splice
    let firstIndex = firstUnbrokenIndex(0, 1, imageUrls, isBroken);
    if (firstIndex === -1) {
      // Every entry is marked broken, so each is passed through the one recovery path, which gives its slot to a picture from the note's reserve or splices it, and whose last splice reports every image failed. Reported against the emptied incoming element, which holds none of them, so recovery only refills or splices rather than moving the frame on screen back here.
      for (const url of [...imageUrls]) {
        if (imageUrls.length === 0) break;
        opts.onFrameBroken(url, roles.nextImg);
      }
      // A set refilled in place no longer empties, so the surface would otherwise show nothing although it holds loadable pictures
      if (imageUrls.length === 0) return;
      firstIndex = firstUnbrokenIndex(0, 1, imageUrls, isBroken);
      if (firstIndex === -1) return;
    }
    currentIndex = firstIndex;
    const firstUrl = imageUrls[firstIndex];
    // Left alone when already held, loaded or still loading: writing the same source again would restart its load for nothing
    if (heldFrame(roles.currImg) !== firstUrl) {
      dropSwipeDecoding(roles.currImg);
      showFrameUnclaimed(opts.preloadState, roles.currImg, firstUrl);
    }
  };

  const recover = (el: HTMLImageElement): void => {
    if (!animation.isAnimating) {
      // No slide running, so the broken frame is the one on screen: step to the first valid frame
      showFirstFrame();
      return;
    }
    const roles = roleElements(scrubEl);
    if (el.classList.contains(FRAME_NEXT_CLASS) && roles) {
      // Still incoming, so the frame on screen never changed. Finishing the slide would hand the broken frame the current role; abandoning it keeps the shown frame, and the next swipe steps on from it to the next valid one.
      animation.abandon(roles.currImg, el);
      currentIndex = Math.max(
        0,
        imageUrls.indexOf(frameRaw(roles.currImg) ?? '')
      );
      return;
    }
    // A later swipe is already sliding this frame out — only its destination needs re-finding in the spliced set
    currentIndex = Math.max(0, imageUrls.indexOf(slideTargetUrl));
  };

  const reset = (): void => {
    animation.finish();
    endSwipe();
    // The hover scrub's own class too: the surface leaving view ends any hover over it
    scrubEl.classList.remove(SCRUB_HOVER_CLASS);
    // Back to the first frame, so the preload order returns to index 0 with it
    releaseFocus(opts.preloadState);
    showFirstFrame();
  };

  const dispose = (): void => {
    animation.finish();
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
  /** Gives a broken frame's slot to a picture from the note's reserve, or splices it out of the set and degrades the affordances with it — the surface's `createPreloadBrokenHandler`. */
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
 * Wires one persistent `error` listener on each element and returns `onFrameBroken(raw, el)` for the display paths to call. A frame is always marked, and refilled from the note's reserve or spliced; the element is only moved on when it still holds that frame, so an error for a frame it has already left changes nothing on screen.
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
        onFrameBroken(heldFrame(el) ?? el.src, el);
      },
      { signal: opts.signal }
    );
  }
  return onFrameBroken;
}

/** What `setupScrubSurface` wires onto a multi-image cover or thumbnail. */
export interface ScrubSurfaceOptions {
  /** The `.card-thumbnail` or `.card-cover` carrying `.multi-image`. */
  scrubEl: HTMLElement;
  cardEl: HTMLElement;
  /** The surface's two frame elements, the first already showing the set's first frame. */
  elements: [HTMLImageElement, HTMLImageElement];
  /** The surface's live image set, refilled or spliced in place as frames prove broken. */
  imageUrls: string[];
  /** The card's preload state over `imageUrls`. */
  preloadState: PreloadState;
  /** The surface's broken handler, the one its preload state reports into. */
  spliceBroken: (raw: string) => void;
  /** Runs once no frame is left. */
  onAllFailed: () => void;
  /** Runs after a recovery moved the frame on screen. */
  onRecovered?: () => void;
  /** Runs when a swipe commits a new frame. */
  onFrameChange?: () => void;
  /** Relayout once the card's ratio is known. */
  onLayoutUpdate?: () => void;
  animationDuration?: number;
  isMobile: boolean;
  /** The card's render lifetime: aborting it tears the surface down. */
  signal: AbortSignal;
}

/** A wired scrub surface: the one recovery path the hover scrub reports into, and the swipe's handle. */
export interface ScrubSurface {
  onFrameBroken: (raw: string, el: HTMLImageElement) => void;
  swipe: TouchSwipeHandle;
}

/**
 * Wire a scrub surface's machinery — everything but the renderer's hover scrub listeners: the one frame recovery path both elements report into, the touch swipe, the visibility reset that puts the surface back on its first frame when it returns into view, and the teardown when the card's signal aborts. The renderer and the suites call this one function, so what the suites exercise is what the renderer wires.
 */
export function setupScrubSurface(opts: ScrubSurfaceOptions): ScrubSurface {
  const { scrubEl, imageUrls, signal } = opts;
  // Declared before the recovery path, whose recover reaches it at call time
  let swipe: TouchSwipeHandle | null = null;
  const onFrameBroken = setupFrameRecovery({
    elements: opts.elements,
    imageUrls,
    spliceBroken: opts.spliceBroken,
    onAllFailed: opts.onAllFailed,
    recover: (el) => swipe?.recover(el),
    onRecovered: opts.onRecovered,
    signal,
  });
  const touchSwipe = setupTouchSwipeNavigation({
    scrubEl,
    cardEl: opts.cardEl,
    imageUrls,
    signal,
    preloadState: opts.preloadState,
    onFrameBroken,
    onFrameChange: opts.onFrameChange,
    onLayoutUpdate: opts.onLayoutUpdate,
    animationDuration: opts.animationDuration,
    isMobile: opts.isMobile,
  });
  swipe = touchSwipe;
  observeVisibilityReset(scrubEl, touchSwipe.reset);
  signal.addEventListener(
    'abort',
    () => {
      // Teardown, not a reset: a surface on its way out needs no first frame shown
      touchSwipe.dispose();
      unobserveVisibilityReset(scrubEl);
    },
    { once: true }
  );
  return { onFrameBroken, swipe: touchSwipe };
}
