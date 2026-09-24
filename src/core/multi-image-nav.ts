/**
 * Touch swipe navigation + shared visibility reset IO for multi-image covers
 * and thumbnails.
 *
 * Touch and hover are different interactions here: touch commits one image per
 * swipe (this file), while positional scrubbing is hover-only and lives in the
 * renderer's pointermove handler. `computeScrubIndex` and `applyScrubImage`
 * serve that hover path; everything else here is swipe.
 */

import {
  claimPreload,
  getCachedBlobUrl,
  slideClassesFor,
  swapSlideshowRoles,
  type PreloadState,
} from './slideshow';
import { canPointerSwipe } from './hover-and-touch';
import { getOwnerWindow, type OwnerWindow } from '../utils/owner-window';
import { handleImageLoad, markImageBroken } from './image-loader';
import { isClearedImageSrc, isExternalUrl } from './image';
import {
  addScrollIndicatorRestore,
  claimIndicator,
  releaseIndicator,
} from './multi-image-icon';
import { SCRUB_DIRECTION_THRESHOLD, SLIDESHOW_ANIMATION_MS } from './constants';

// ── Pure helpers ──────────────────────────────────────────────────────────

/** Clamp-safe scrub index from pointer X position within an element of `width`. */
export function computeScrubIndex(
  x: number,
  width: number,
  count: number
): number {
  return Math.max(0, Math.min(Math.floor((x / width) * count), count - 1));
}

/** Resolve blob URL and apply to img element with loading state management. */
export function applyScrubImage(imgEl: HTMLImageElement, rawUrl: string): void {
  const resolvedUrl = getCachedBlobUrl(rawUrl);
  // isExternalUrl, not an http prefix: Android serves vault files from http://localhost/_capacitor_file_/, and a local frame needs no placeholder while it loads
  if (resolvedUrl === rawUrl && isExternalUrl(rawUrl)) {
    // Uncached external — hide img so placeholder background shows
    if (imgEl.src !== resolvedUrl) {
      imgEl.addClass('scrub-loading');
      imgEl.src = resolvedUrl;
      imgEl.addEventListener('load', () => imgEl.removeClass('scrub-loading'), {
        once: true,
      });
    }
  } else {
    imgEl.removeClass('scrub-loading');
    imgEl.removeClass('dynamic-views-hidden');
    if (imgEl.src !== resolvedUrl) imgEl.src = resolvedUrl;
  }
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

  const currImg = scrubEl.querySelector<HTMLImageElement>(
    '.slideshow-img-current'
  );
  const nextImg = scrubEl.querySelector<HTMLImageElement>(
    '.slideshow-img-next'
  );
  if (!currImg || !nextImg) {
    state.isAnimating = false;
    return;
  }

  swapSlideshowRoles(currImg, nextImg, state.exitClass, state.enterClass);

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
  nextImg.src = '';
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
  /** Called when the set drops to one valid image, so the caller can strip the
   *  multi-image affordances its format needs. */
  onReduced?: () => void;
  /** Called when a swipe commits a new frame, so the caller can drop hover-zoom
   *  eligibility. Matters on hybrid devices where a trackpad hover and a touch
   *  swipe both reach the same card. */
  onFrameChange?: () => void;
  /** Relayout once the card's ratio is known — the hook the first frame's load handler gets, handed to an incoming frame that loads in its place. */
  onLayoutUpdate?: () => void;
  /** Pre-read animation duration (ms). Avoids per-card getComputedStyle. */
  animationDuration?: number;
}

/** Wire up pointerdown/move/up/cancel for touch swipe-to-advance on a cover or thumbnail.
 * One swipe = one image change. Swipe left = next, swipe right = previous (natural scrolling).
 * Returns a comprehensive reset function for IO scroll-out reset and cleanup. */
export function setupTouchSwipeNavigation(opts: TouchSwipeOptions): () => void {
  let touchStartX = 0;
  let touchStartY = 0;
  let swipeActive = false;
  /** Once gesture direction is decided (horizontal or vertical), lock it for the touch. */
  let directionLocked = false;
  /** Persistent index across swipes — reset by IO scroll-out observer. */
  let currentIndex = 0;

  const { scrubEl, imageUrls, signal } = opts;

  // Read once per setup, not per event — on mobile a mouse/trackpad/pen
  // already hover-scrubs this surface, so only a finger may also swipe it.
  const isMobile = scrubEl.ownerDocument.body.classList.contains('is-mobile');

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

  scrubEl.addEventListener(
    'pointerdown',
    (e: PointerEvent) => {
      if (!canPointerSwipe(e, isMobile)) return;
      touchStartX = e.clientX;
      touchStartY = e.clientY;
      swipeActive = false;
      directionLocked = false;
      // No preload here: a finger landing on a scrubbable surface is as often the
      // start of a vertical scroll flick as of a swipe, and warming the set on
      // entry spends a phone's radio on cards the user is only scrolling past.
    },
    { signal, passive: true }
  );

  scrubEl.addEventListener(
    'pointermove',
    (e: PointerEvent) => {
      if (!canPointerSwipe(e, isMobile) || directionLocked) return;
      const deltaX = e.clientX - touchStartX;
      const deltaY = e.clientY - touchStartY;
      const absX = Math.abs(deltaX);
      const absY = Math.abs(deltaY);
      if (
        absX <= SCRUB_DIRECTION_THRESHOLD &&
        absY <= SCRUB_DIRECTION_THRESHOLD
      )
        return;
      // First axis to cross threshold wins — vertical locks out the swipe entirely
      directionLocked = true;
      if (absY >= absX) return;

      // A zero-length set would make the wrap modulo below produce NaN. The hover
      // path guards this at its own entry; this path had no equivalent.
      if (imageUrls.length === 0) return;

      // One swipe = one image change, then lock until pointerup
      // Swipe left (negative deltaX) = next, swipe right = previous (natural scrolling)
      swipeActive = true;
      // Freeze scroll container to prevent vertical drift during horizontal swipe
      if (scrollContainer)
        scrollContainer.classList.add('dynamic-views-scroll-locked');
      scrubEl.classList.add('scrub-hover');
      // Hide multi-image indicator during the swipe (lazy query — indicator created after setup).
      // claimIndicator restores the previously hidden indicator (exclusivity).
      indicator ??= scrubEl.querySelector<HTMLElement>(
        '.thumbnail-indicator, .slideshow-icon'
      );
      if (indicator) {
        claimIndicator(indicator);
        indicator.classList.add('dynamic-views-icon-hidden');
      }
      const len = imageUrls.length;
      // A swipe always wraps, unlike the hover path, which clamps
      const newIndex =
        deltaX > 0 ? (currentIndex - 1 + len) % len : (currentIndex + 1) % len;
      if (newIndex !== currentIndex) {
        // Cancel any in-flight animation before starting a new one
        if (animState.isAnimating) {
          finishSwipeAnimation(animState, scrubEl);
        }

        const currImg = scrubEl.querySelector<HTMLImageElement>(
          '.slideshow-img-current'
        );
        const nextImg = scrubEl.querySelector<HTMLImageElement>(
          '.slideshow-img-next'
        );
        if (!currImg || !nextImg) {
          currentIndex = newIndex;
          return;
        }

        // A committed frame change is an unambiguous statement of intent — a locked horizontal direction alone is not one, since the lock happens before the index is known to move. Every commit claims; the claim is idempotent, so a saturated active card returns false.
        claimPreload(opts.preloadState);

        // Raw set entries, captured before anything can splice the set — the recovery below re-finds both by value
        const shownUrl = imageUrls[currentIndex];
        const incomingUrl = imageUrls[newIndex];

        // Load the destination image into the next element
        nextImg.src = getCachedBlobUrl(incomingUrl);
        // Read back rather than kept from the assignment: the getter reports the normalized form, which is what a later check sees
        const incomingSrc = nextImg.src;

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

        // One-time error handler for the destination frame
        nextImg.addEventListener(
          'error',
          () => {
            // A cleared src, or one a later load has replaced, is not this swipe's failure
            if (isClearedImageSrc(nextImg) || nextImg.src !== incomingSrc)
              return;
            markImageBroken(incomingUrl);
            const failedIndex = imageUrls.indexOf(incomingUrl);
            if (failedIndex !== -1) imageUrls.splice(failedIndex, 1);
            if (imageUrls.length <= 1) {
              opts.onReduced?.();
            }
            if (nextImg.classList.contains('slideshow-img-next')) {
              // Still incoming, so the frame on screen never changed. Finishing the slide would hand the broken frame the current role; abandoning it keeps the shown frame, and the next swipe steps on from it to the next valid one.
              abandonSwipeAnimation(animState, currImg, nextImg);
              currentIndex = Math.max(0, imageUrls.indexOf(shownUrl));
            } else if (animState.isAnimating) {
              // A later swipe is already sliding this frame out — only its destination needs re-finding in the spliced set
              currentIndex = Math.max(
                0,
                imageUrls.indexOf(animState.targetUrl)
              );
            } else if (imageUrls.length > 0) {
              // The slide finished before the error arrived, so the broken frame is on screen: step to the first valid frame, as the hover path's tryNextImage does
              nextImg.src = getCachedBlobUrl(imageUrls[0]);
              currentIndex = 0;
            }
          },
          { once: true }
        );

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
      }
    },
    { signal, passive: true }
  );

  scrubEl.addEventListener(
    'pointerup',
    (e: PointerEvent) => {
      if (!canPointerSwipe(e, isMobile)) return;
      if (swipeActive) {
        scrubEl.classList.remove('scrub-hover');
        if (scrollContainer)
          scrollContainer.classList.remove('dynamic-views-scroll-locked');
        // Suppress the click synthesized from this touch (card open / image viewer).
        // Auto-remove after 300ms — swipes don't always generate a click on WebKit,
        // so a stale handler would eat the user's next deliberate tap.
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
          300
        );
      }
      swipeActive = false;
      directionLocked = false;
    },
    { signal, passive: true }
  );

  scrubEl.addEventListener(
    'pointercancel',
    (e: PointerEvent) => {
      if (!canPointerSwipe(e, isMobile)) return;
      scrubEl.classList.remove('scrub-hover');
      if (scrollContainer)
        scrollContainer.classList.remove('dynamic-views-scroll-locked');
      swipeActive = false;
      directionLocked = false;
    },
    { signal, passive: true }
  );

  // Block vertical scroll during an active horizontal swipe (direction lock prevents false positives)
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

  // Comprehensive reset: cancel animation, reset index, restore images and scroll state
  return () => {
    if (animState.isAnimating) {
      finishSwipeAnimation(animState, scrubEl);
    }
    scrubEl.classList.remove('scrub-hover');
    if (scrollContainer)
      scrollContainer.classList.remove('dynamic-views-scroll-locked');
    swipeActive = false;
    directionLocked = false;
    currentIndex = 0;
    const currImg = scrubEl.querySelector<HTMLImageElement>(
      '.slideshow-img-current'
    );
    if (currImg) {
      currImg.removeClass('scrub-loading');
      currImg.removeClass('dynamic-views-hidden');
      if (imageUrls[0]) {
        currImg.src = getCachedBlobUrl(imageUrls[0]);
      }
    }
    const nextImg = scrubEl.querySelector<HTMLImageElement>(
      '.slideshow-img-next'
    );
    if (nextImg) nextImg.src = '';
  };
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
