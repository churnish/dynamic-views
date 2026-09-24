/**
 * Shared slideshow utilities
 */

import { Platform, requestUrl } from 'obsidian';
import { SLIDESHOW_ANIMATION_MS, SWIPE_DETECT_THRESHOLD } from './constants';
import { isExternalUrl } from './image';
import {
  canHover,
  canHoverInput,
  isHoverPointer,
  setupHoverIntent,
} from './hover-and-touch';
import { brokenImageUrls, markImageBroken } from './image-loader';

// Blob URL cache for external images, fetched once via requestUrl and served as
// same-origin blob: URLs.
//
// This is NOT about avoiding re-downloads. It previously claimed Electron sends
// Cache-Control: no-cache on cross-origin requests, making HTTP caching
// ineffective — measured false: a repeat <img> load of the same cross-origin URL
// completes in ~0ms and produces no network request at all. A request header
// would be universal, so this is not host-specific either.
//
// What the cache actually buys is a decoded, same-origin source ready before it
// is needed, so a scrub or slideshow step swaps frames without a fetch-and-decode
// mid-gesture. Judge any change to it on that, not on download counts.
/** A cached blob URL alongside the byte count it retains, so eviction can bound the cache by memory rather than by entry count. */
interface CachedBlob {
  blobUrl: string;
  bytes: number;
}
const externalBlobCache = new Map<string, CachedBlob>();
/** Running sum of every entry's `bytes`. Kept in step with the Map on every set and delete, so eviction never has to walk the cache to learn its size. */
let externalBlobBytes = 0;
// A count alone does not bound memory: 150 entries is roughly 45MB of small posters but roughly 450MB of full-size photos, and the second figure is jetsam territory on an iPhone 13. Bytes are the bound that matters; the count stays as a secondary one so a vault of tiny images cannot grow the Map without end.
const BLOB_CACHE_LIMIT = 150;
const BLOB_CACHE_BYTE_LIMIT_MOBILE = 64 * 1024 * 1024;
const BLOB_CACHE_BYTE_LIMIT_DESKTOP = 256 * 1024 * 1024;
// Deduplicate concurrent fetch requests for the same URL
const pendingFetches = new Map<string, Promise<ExternalBlobResult>>();
// Track URLs that failed validation to prevent retrying broken images
const failedValidationUrls = new Set<string>();
// Prevent orphaned blob URLs from in-flight fetches during cleanup
let isCleanedUp = false;

/** Provider for all open documents (main + popouts). Set by plugin onload. */
let getDocuments: () => Document[] = () => [document];

export function setDocumentProvider(fn: () => Document[]): void {
  getDocuments = fn;
}

/**
 * Validate blob URL loads as an image
 * Returns true if image loads successfully with valid dimensions
 */
function validateBlobUrl(blobUrl: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    const cleanup = (result: boolean) => {
      img.onload = null;
      img.onerror = null;
      img.src = '';
      resolve(result);
    };
    img.onload = () => cleanup(img.naturalWidth > 0 && img.naturalHeight > 0);
    img.onerror = () => cleanup(false);
    img.src = blobUrl;
  });
}

/**
 * Get cached blob URL for external image (sync)
 * Returns cached blob URL if available, otherwise original URL
 */
export function getCachedBlobUrl(url: string): string {
  return externalBlobCache.get(url)?.blobUrl ?? url;
}

/**
 * Create the onBroken callback for a PreloadState.
 * Splices broken URL from array; calls onReduced when ≤1 remain.
 *
 * The preload queue skips index 0 (validated by the <img> error handler), so after removing all broken urls at indices 1+, index 0 may still be in the array despite being in the global broken set. Reconcile here.
 */
export function createPreloadBrokenHandler(
  urls: string[],
  cardEl: HTMLElement | null,
  onReduced: () => void
): (url: string) => void {
  return (url) => {
    const idx = urls.indexOf(url);
    if (idx !== -1) urls.splice(idx, 1);
    // Reconcile index 0 — may have been marked broken by <img> error handler
    if (urls.length === 1 && brokenImageUrls.has(urls[0])) {
      urls.splice(0, 1);
    }
    if (urls.length <= 1) onReduced();
    if (urls.length === 0) cardEl?.classList.add('no-valid-images');
  };
}

/** Reset the module-level image state for a fresh plugin load: the blob cache's cleanup flag, the document provider, and the session's broken-URL set. Call on plugin load. */
export function initImageCaches(): void {
  isCleanedUp = false;
  getDocuments = () => [document];
  brokenImageUrls.clear();
}

/**
 * Tear down the module-level image state: revoke and drop every cached blob URL, reset the document provider, and clear the broken-URL set. Call on plugin unload.
 *
 * Sets the cleanup flag first, so a fetch still in flight cannot leave an orphaned blob URL behind.
 */
export function cleanupImageCaches(): void {
  isCleanedUp = true;
  getDocuments = () => [document];
  externalBlobCache.forEach((entry) => URL.revokeObjectURL(entry.blobUrl));
  externalBlobCache.clear();
  externalBlobBytes = 0;
  pendingFetches.clear();
  failedValidationUrls.clear();
  brokenImageUrls.clear();
}

/** Fetch outcome for an external image. `broken` means the image itself is unusable — failed decoding, or an HTTP error status — so it is never retried; `transient` covers a network failure with no status or a fetch cut short by unload, so the frame stays and the next claim retries it. */
export type ExternalBlobResult =
  | { kind: 'cached'; blobUrl: string }
  | { kind: 'broken' }
  | { kind: 'transient' };

/** Every blob: src an <img> in any open document carries right now — the entries eviction must not revoke, since revoking one blanks the card showing it. */
function collectDisplayedBlobUrls(docs: Document[]): Set<string> {
  const displayed = new Set<string>();
  for (const doc of docs) {
    for (const img of doc.querySelectorAll('img[src^="blob:"]')) {
      const src = img.getAttribute('src');
      if (src) displayed.add(src);
    }
  }
  return displayed;
}

/** Get the blob URL for an external image, fetching and caching it if needed through requestUrl (bypasses CORS, deduplicates concurrent requests). A non-external URL comes back as `cached` unchanged. */
export async function getExternalBlobUrl(
  url: string
): Promise<ExternalBlobResult> {
  if (isCleanedUp) return { kind: 'transient' };
  if (!isExternalUrl(url)) return { kind: 'cached', blobUrl: url };
  const cached = externalBlobCache.get(url);
  if (cached) return { kind: 'cached', blobUrl: cached.blobUrl };
  if (failedValidationUrls.has(url)) return { kind: 'broken' };

  if (pendingFetches.has(url)) {
    return pendingFetches.get(url)!;
  }

  const fetchPromise = (async (): Promise<ExternalBlobResult> => {
    try {
      const response = await requestUrl(url);
      const contentType =
        response.headers?.['content-type'] ?? 'application/octet-stream';
      const blob = new Blob([response.arrayBuffer], { type: contentType });
      const blobUrl = URL.createObjectURL(blob);

      const isValid = await validateBlobUrl(blobUrl);
      if (!isValid) {
        URL.revokeObjectURL(blobUrl);
        failedValidationUrls.add(url);
        return { kind: 'broken' };
      }

      if (isCleanedUp) {
        URL.revokeObjectURL(blobUrl);
        return { kind: 'transient' };
      }

      // Safe eviction: only revoke blob URLs not currently displayed by any <img>
      const byteLimit = Platform.isMobile
        ? BLOB_CACHE_BYTE_LIMIT_MOBILE
        : BLOB_CACHE_BYTE_LIMIT_DESKTOP;
      const isOverLimit = () =>
        externalBlobCache.size >= BLOB_CACHE_LIMIT ||
        externalBlobBytes + blob.size > byteLimit;
      if (isOverLimit()) {
        // One query per open document up front, then a single oldest-first walk of the Map that skips anything on screen and stops once the new blob fits
        const displayed = collectDisplayedBlobUrls(getDocuments());
        for (const [origUrl, entry] of externalBlobCache) {
          if (!isOverLimit()) break;
          if (displayed.has(entry.blobUrl)) continue;
          URL.revokeObjectURL(entry.blobUrl);
          externalBlobCache.delete(origUrl);
          externalBlobBytes -= entry.bytes;
        }
        // Anything still over is on screen, or the incoming blob alone exceeds the ceiling. Overshoot rather than revoke a URL an <img> is displaying, which would blank that card.
      }

      externalBlobCache.set(url, { blobUrl, bytes: blob.size });
      externalBlobBytes += blob.size;
      return { kind: 'cached', blobUrl };
    } catch (e) {
      // Obsidian's requestUrl throws an Error carrying a numeric `status` for every HTTP status >= 400 (app.js HS/VS), while a network failure — timeout, dropped connection, DNS — rejects without one (desktop rejects with a bare string). Only a status means the image itself is unusable.
      const status = (e as { status?: unknown })?.status;
      return typeof status === 'number'
        ? { kind: 'broken' }
        : { kind: 'transient' };
    } finally {
      pendingFetches.delete(url);
    }
  })();

  pendingFetches.set(url, fetchPromise);
  return fetchPromise;
}

// Time window to detect "undo" navigation (First→Last→First)
// If user wraps backward (First→Last) then forward (Last→First) within this window,
// animation direction is NOT reversed (treats it as accidental undo, not intentional wrap)
// Value chosen to match typical rapid navigation time while avoiding false positives
const UNDO_WINDOW_MS = 2500;

// Gesture detection thresholds
const WHEEL_SWIPE_THRESHOLD = 5; // Accumulated deltaX to trigger navigation
const WHEEL_GESTURE_GAP_MS = 150; // Quiet period fallback to detect gesture end
const TOUCH_SWIPE_THRESHOLD = 30; // Distance to trigger navigation

// Gesture boundary detection via peak + decay phase:
// After navigating, track peak |deltaX|. Enter "decay" when |dX| drops below
// peak × DECAY_RATIO. After DECAY_MIN_EVENTS in decay, detect new gesture when
// |dX| rises to ≥ decay minimum × RESUME_RATIO and ≥ RESUME_DELTA.
// Brief dips (< DECAY_MIN_EVENTS) are ignored as fluctuations in sustained swipes.
const WHEEL_DECAY_RATIO = 0.3;
const WHEEL_DECAY_MIN_EVENTS = 5;
const WHEEL_RESUME_RATIO = 3;
const WHEEL_RESUME_DELTA = 15;

export interface SlideshowElements {
  imageEmbed: HTMLElement;
  currImg: HTMLImageElement;
  nextImg: HTMLImageElement;
}

export interface SlideshowCallbacks {
  onSlideChange?: (newIndex: number, nextImg: HTMLImageElement) => void;
  onAnimationComplete?: () => void;
  onAllFailed?: () => void;
}

/** The exit and enter animation classes for one slide: toward the left for a forward step, toward the right for a backward one. Shared by the Slide navigator and the touch swipe, so the two engines animate a frame change identically. */
export function slideClassesFor(slideLeft: boolean): {
  exitClass: string;
  enterClass: string;
} {
  return slideLeft
    ? { exitClass: 'slideshow-exit-left', enterClass: 'slideshow-enter-left' }
    : {
        exitClass: 'slideshow-exit-right',
        enterClass: 'slideshow-enter-right',
      };
}

/** Snap a finished slide to its end state: strip the animation classes, hand the current role to the incoming frame, and clear the outgoing element's src — it is now the hidden incoming slot, and the next slide gives it a fresh one. */
export function swapSlideshowRoles(
  currImg: HTMLImageElement,
  nextImg: HTMLImageElement,
  exitClass: string,
  enterClass: string
): void {
  if (exitClass) currImg.classList.remove(exitClass);
  if (enterClass) nextImg.classList.remove(enterClass);
  currImg.classList.remove('slideshow-img-current');
  currImg.classList.add('slideshow-img-next');
  nextImg.classList.remove('slideshow-img-next');
  nextImg.classList.add('slideshow-img-current');
  currImg.src = '';
}

/**
 * Creates a slideshow navigator with shared logic
 * Returns navigate function and current state
 *
 * `animationDuration` is `--anim-duration-moderate` in ms, read once per render by the caller rather than per card here; omitted or unreadable, it falls back to `SLIDESHOW_ANIMATION_MS`.
 */
export function createSlideshowNavigator(
  imageUrls: string[],
  getElements: () => SlideshowElements | null,
  signal: AbortSignal,
  callbacks?: SlideshowCallbacks,
  animationDuration = SLIDESHOW_ANIMATION_MS
): {
  navigate: (
    direction: 1 | -1,
    honorGestureDirection?: boolean,
    skipAnimation?: boolean
  ) => void;
  reset: () => void;
} {
  let currentIndex = 0;
  let isAnimating = false;
  let lastWrapFromFirstTimestamp: number | null = null;

  // Track all pending timeouts for consolidated cleanup on abort
  const pendingTimeouts = new Set<number>();

  // Track active animation state for cancel-and-restart
  let activeAnimationTimeout: number | null = null;
  let activeExitClass = '';
  let activeEnterClass = '';
  let activeNewIndex = 0;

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

    swapSlideshowRoles(
      els.currImg,
      els.nextImg,
      activeExitClass,
      activeEnterClass
    );

    currentIndex = activeNewIndex;
    isAnimating = false;
  };

  signal.addEventListener(
    'abort',
    () => {
      finishAnimation();
      pendingTimeouts.forEach(clearTimeout);
      pendingTimeouts.clear();
    },
    { once: true }
  );

  // Track failed image indices to prevent infinite loop when all images fail
  const failedIndices = new Set<number>();

  // Whether no frame is left to show. A frame the renderer's own first-image handler marked broken never reaches failedIndices, so counting that set alone left a cover whose every image failed collapsed and empty.
  const isExhausted = (): boolean =>
    imageUrls.every(
      (url, i) => failedIndices.has(i) || brokenImageUrls.has(url)
    );

  const navigate = (
    direction: 1 | -1,
    honorGestureDirection = false,
    skipAnimation = false
  ) => {
    if (signal.aborted || imageUrls.length <= 1) return;

    // Cancel-and-restart: snap current animation to end state
    if (isAnimating) {
      finishAnimation();
    }

    // Calculate next index — navigation always wraps
    const current = currentIndex;
    let newIndex = current + direction;
    if (newIndex < 0) newIndex = imageUrls.length - 1;
    if (newIndex >= imageUrls.length) newIndex = 0;

    // Skip known-failed indices — local (this navigator) + global (cross-card)
    let skipped = 0;
    while (
      (failedIndices.has(newIndex) ||
        brokenImageUrls.has(imageUrls[newIndex])) &&
      skipped < imageUrls.length
    ) {
      newIndex += direction;
      if (newIndex < 0) newIndex = imageUrls.length - 1;
      if (newIndex >= imageUrls.length) newIndex = 0;
      skipped++;
    }
    // All alternatives exhausted or landed back on current index
    if (skipped >= imageUrls.length || newIndex === current) {
      // Only recovery navigates with skipAnimation, and it runs because the frame on screen just failed — so running out of alternatives there means every image has
      if (skipAnimation && skipped >= imageUrls.length) {
        callbacks?.onAllFailed?.();
      }
      return;
    }

    const elements = getElements();
    if (!elements) return;
    // Hide slideshow controls when only 1 valid image remains
    if (imageUrls.some((url) => brokenImageUrls.has(url))) {
      const validCount = imageUrls.reduce(
        (n, url) => n + (brokenImageUrls.has(url) ? 0 : 1),
        0
      );
      if (validCount <= 1) {
        elements.imageEmbed.parentElement?.addClass('slideshow-single');
      }
    }

    const { currImg, nextImg } = elements;
    const newUrl = imageUrls[newIndex];
    // Use cached blob URL if available, raw URL otherwise
    const effectiveUrl = getCachedBlobUrl(newUrl);

    isAnimating = true;
    activeNewIndex = newIndex;

    // Notify about slide change
    if (callbacks?.onSlideChange) {
      nextImg.addEventListener(
        'load',
        () => {
          if (!signal.aborted) {
            callbacks.onSlideChange!(newIndex, nextImg);
          }
        },
        { once: true, signal }
      );
    }

    // Skip animation: directly update current image
    if (skipAnimation) {
      // Error handler on currImg (skipAnimation sets URL on currImg, not nextImg)
      currImg.addEventListener(
        'error',
        (e) => {
          if (signal.aborted) return;
          const targetSrc = (e.target as HTMLImageElement).src;
          if (targetSrc !== effectiveUrl) return;
          failedIndices.add(newIndex);
          markImageBroken(imageUrls[newIndex]);
          if (isExhausted()) {
            callbacks?.onAllFailed?.();
            return;
          }
          currImg.addClass('dynamic-views-hidden');
          navigate(direction, honorGestureDirection, true);
        },
        { once: true, signal }
      );
      currImg.src = effectiveUrl;
      currImg.removeClass('dynamic-views-hidden');
      currentIndex = newIndex;
      isAnimating = false;
      if (callbacks?.onSlideChange) {
        currImg.addEventListener(
          'load',
          () => {
            if (!signal.aborted) {
              callbacks.onSlideChange!(newIndex, currImg);
            }
          },
          { once: true, signal }
        );
      }
      return;
    }

    // Handle failed images during animated navigation: hide and auto-advance
    nextImg.addEventListener(
      'error',
      (e) => {
        if (signal.aborted) return;
        // Ignore errors from src being cleared (resolves to index.html) or changed
        // Only handle errors for the URL we actually set (use event target, not element ref)
        const targetSrc = (e.target as HTMLImageElement).src;
        if (targetSrc !== effectiveUrl) return;

        // Track failed index to prevent infinite loop
        failedIndices.add(newIndex);
        markImageBroken(imageUrls[newIndex]);
        if (isExhausted()) {
          isAnimating = false;
          callbacks?.onAllFailed?.();
          return;
        }

        nextImg.addClass('dynamic-views-hidden');

        // After animation completes, try to advance to next slide
        const timeoutId = window.setTimeout(() => {
          pendingTimeouts.delete(timeoutId);
          if (!signal.aborted) {
            nextImg.removeClass('dynamic-views-hidden');
            isAnimating = false;
            navigate(direction, honorGestureDirection);
          }
        }, animationDuration + 50);
        pendingTimeouts.add(timeoutId);
      },
      { once: true, signal }
    );

    nextImg.src = effectiveUrl;

    // Check if this is an "undo" of recent First→Last navigation
    // Must check BEFORE updating the timestamp
    const isRecentUndo =
      lastWrapFromFirstTimestamp !== null &&
      Date.now() - lastWrapFromFirstTimestamp < UNDO_WINDOW_MS;

    // Track wrap from first to last (for detecting "undo" sequences)
    const isWrapFromFirst =
      direction === -1 && current === 0 && newIndex === imageUrls.length - 1;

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
      current === imageUrls.length - 1 &&
      newIndex === 0 &&
      imageUrls.length >= 3;

    // Normal: next=left, prev=right. Last→first wrap: reverse direction
    const slideLeft = direction === 1 && !isWrapToFirst;
    ({ exitClass: activeExitClass, enterClass: activeEnterClass } =
      slideClassesFor(slideLeft));

    currImg.classList.add(activeExitClass);
    nextImg.classList.add(activeEnterClass);

    activeAnimationTimeout = window.setTimeout(() => {
      activeAnimationTimeout = null;
      if (signal.aborted) return;

      finishAnimation();

      if (callbacks?.onAnimationComplete) {
        callbacks.onAnimationComplete();
      }
    }, animationDuration);
  };

  // Reset to first slide (called when view becomes visible)
  const reset = () => {
    if (isAnimating) return;
    // Find first non-broken image to reset to
    let resetIndex = 0;
    while (
      resetIndex < imageUrls.length &&
      brokenImageUrls.has(imageUrls[resetIndex])
    ) {
      resetIndex++;
    }
    // All images broken — nothing to reset to
    if (resetIndex >= imageUrls.length) return;
    currentIndex = resetIndex;
    lastWrapFromFirstTimestamp = null;
    failedIndices.clear();
    const elements = getElements();
    if (elements) {
      elements.currImg.src = getCachedBlobUrl(imageUrls[resetIndex]);
      // Trigger onSlideChange callback on reset
      if (callbacks?.onSlideChange) {
        elements.currImg.addEventListener(
          'load',
          () => {
            if (!signal.aborted)
              callbacks.onSlideChange!(resetIndex, elements.currImg);
          },
          { once: true, signal }
        );
      }
    }
  };

  return { navigate, reset };
}

/**
 * Setup swipe gestures for slideshow navigation
 *
 * `requiresHoverIntent` is whether wheel gestures must wait for hover intent — true on hover-capable devices. The renderer passes the value it reads once per render; it defaults to reading it here.
 */
export function setupSwipeGestures(
  coverEl: HTMLElement,
  cardEl: HTMLElement,
  navigate: (direction: 1 | -1, honorGestureDirection?: boolean) => void,
  signal: AbortSignal,
  requiresHoverIntent = canHover(coverEl)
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

  // Touch swipes on a desktop touchscreen. Slide never renders on mobile, so
  // nothing here needs to keep Obsidian's mobile sidebar swipe out.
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
      // No preload here: a finger landing on a cover is as often the start of a
      // vertical scroll flick as of a swipe, so the set is warmed by the first
      // navigation instead — the earliest point the touch has stated an intent.
    },
    { signal, capture: true }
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

/**
 * How many preloads may be in flight at once.
 *
 * The whole set used to start together, which on a phone buys nothing: the frame
 * the user is about to reach competes with every other frame for the same radio.
 * Measured on an iPhone against an 8-image card — the preload started on touch,
 * yet the swipe landed before index 1's blob was cached, so
 * `getCachedBlobUrl` returned the raw URL and `applyScrubImage` took its uncached
 * branch: placeholder instead of the image. A narrow window keeps the near frames
 * first while still overlapping a little.
 */
const PRELOAD_CONCURRENCY = 2;

/** One mounted card's preload handle, created once per card by `createPreloadState` and reused across every claim — hover, navigation and scrub — so a preempted card resumes instead of starting over. The worker bookkeeping behind it is private to this module. */
export interface PreloadState {
  /** The card's live image set — spliced in place as frames prove broken, never replaced. */
  readonly imageUrls: string[];
  /** The card's render lifetime. Aborting it stops the workers and releases the slot. */
  readonly signal: AbortSignal;
}

/** The worker bookkeeping behind one preload handle. */
interface PreloadWork {
  onBroken?: (url: string) => void;
  /** Built at first claim as a copy of `imageUrls` minus index 0. */
  queue: string[] | null;
  /** Local frames whose load succeeded — external ones are tracked by the blob cache itself. */
  loaded: Set<string>;
  /** Frames a worker of this state has taken and not yet settled. */
  inFlight: Set<string>;
  /** Frames cold when the latest claim began, not yet taken — consumed front-first. */
  pending: string[];
  running: number;
}

/** Keyed by handle so nothing outside this module can reach the bookkeeping; a handle `createPreloadState` did not build has none and never preloads. */
const preloadWork = new WeakMap<PreloadState, PreloadWork>();

/** The one card currently allowed to start new preload downloads. */
let activePreload: PreloadState | null = null;

export function createPreloadState(
  imageUrls: string[],
  signal: AbortSignal,
  onBroken?: (url: string) => void
): PreloadState {
  const state: PreloadState = { imageUrls, signal };
  preloadWork.set(state, {
    onBroken,
    queue: null,
    loaded: new Set(),
    inFlight: new Set(),
    pending: [],
    running: 0,
  });
  // Drops this state from the slot on teardown, or a torn-down card's DOM stays reachable from module scope through onBroken's cardEl closure until another card claims — the same release multi-image-icon.ts's releaseIndicator performs for its own slot.
  signal.addEventListener(
    'abort',
    () => {
      if (activePreload === state) activePreload = null;
    },
    { once: true }
  );
  return state;
}

/** Whether a queued frame is still worth a worker's time: not already claimed by an in-flight fetch of this state, not marked broken, and not already warm — cached as a blob for an external URL, or previously loaded via `Image` for a local one. */
function isPreloadPickable(url: string, work: PreloadWork): boolean {
  if (work.inFlight.has(url)) return false;
  if (brokenImageUrls.has(url)) return false;
  const warm = isExternalUrl(url)
    ? getCachedBlobUrl(url) !== url
    : work.loaded.has(url);
  return !warm;
}

/** Shift the next fetchable URL off the claim's pending snapshot. A frame may have warmed, broken, or been taken by another worker since the snapshot was built, so this skips forward rather than trusting the front entry blindly. */
function pickPreloadUrl(work: PreloadWork): string | undefined {
  while (work.pending.length > 0) {
    const url = work.pending.shift()!;
    if (isPreloadPickable(url, work)) return url;
  }
  return undefined;
}

/** Claim the single preload slot for this card's state and spawn workers for whatever is left in its queue. Unconditional: the most recently interacted card takes the slot even with nothing left to fetch — a drained card, or a slide cover already down to one image, still stops the previous holder, because the user has moved on from it. Returns whether this call started new work. */
export function claimPreload(state: PreloadState): boolean {
  const work = preloadWork.get(state);
  if (!work || state.signal.aborted) {
    return false;
  }
  work.queue ??= state.imageUrls.slice(1);
  // A snapshot, not a live scan: a card whose frames outweigh the cache ceiling evicts its own oldest frame with each fetch, and picking until nothing is cold would re-download it on every claim.
  work.pending = work.queue.filter((url) => isPreloadPickable(url, work));
  activePreload = state;
  const toSpawn = Math.min(
    PRELOAD_CONCURRENCY - work.running,
    work.pending.length
  );
  for (let i = 0; i < toSpawn; i++) {
    // Incremented before the worker starts, so a claim arriving while a preempted worker is still mid-fetch counts it toward the cap and spawns only the difference.
    work.running++;
    void runWorker(state, work);
  }
  return toSpawn > 0;
}

// Index order matters more than raw throughput — the next frame is the one the gesture is racing. Workers pull from the front, so it is always claimed first.
// The slot check sits between dequeues, never mid-fetch: an in-flight requestUrl has no cancel. Each claim snapshots the frames cold at that moment and fetches each once; a frame evicted, or failed without an HTTP status, during the claim waits for the next one.
async function runWorker(
  state: PreloadState,
  work: PreloadWork
): Promise<void> {
  try {
    for (;;) {
      if (state.signal.aborted || activePreload !== state) {
        return;
      }
      const url = pickPreloadUrl(work);
      if (!url) break;
      work.inFlight.add(url);
      try {
        await loadPreloadUrl(url, state, work);
      } finally {
        work.inFlight.delete(url);
      }
    }
  } finally {
    work.running--;
  }
}

async function loadPreloadUrl(
  url: string,
  state: PreloadState,
  work: PreloadWork
): Promise<void> {
  if (isExternalUrl(url)) {
    const result = await getExternalBlobUrl(url);
    // Only a broken image is dropped; a transient failure leaves the frame for the next claim to retry.
    if (result.kind === 'broken') {
      markImageBroken(url);
      if (!state.signal.aborted) work.onBroken?.(url);
    } else if (result.kind === 'transient') {
      // Moved behind the card's other frames: the next claim still retries it, but after the rest rather than ahead of them, so one host that timed out cannot hold the nearest slots.
      const queue = work.queue;
      const index = queue?.indexOf(url) ?? -1;
      if (queue && index !== -1) {
        queue.splice(index, 1);
        queue.push(url);
      }
    }
    return;
  }
  await new Promise<void>((resolve) => {
    const img = new Image();
    img.onload = () => {
      work.loaded.add(url);
      resolve();
    };
    img.onerror = () => {
      markImageBroken(url);
      if (!state.signal.aborted) work.onBroken?.(url);
      resolve();
    };
    img.src = url;
  });
}

/**
 * Claim the preload slot on hover intent.
 * External images: cached as blob URLs via requestUrl
 * Internal images: browser preload via Image()
 *
 * `hoverCapable` is `canHoverInput()` — the renderer passes the value it reads once per render, and it defaults to reading it here.
 */
export function setupImagePreload(
  cardEl: HTMLElement,
  preloadState: PreloadState,
  hoverCapable = canHoverInput(cardEl)
): void {
  // Hover intent is the only trigger wired here, and a finger-only device never delivers a hover pointer, so its listeners would only ever filter events out
  if (!hoverCapable) return;
  setupHoverIntent(
    cardEl,
    () => {
      claimPreload(preloadState);
    },
    undefined,
    preloadState.signal
  );
}

/** Strip hover-zoom eligibility from every frame in an embed. */
export function clearHoverZoomEligibility(imageEmbed: HTMLElement): void {
  imageEmbed
    .querySelectorAll('.slideshow-img')
    .forEach((img) => img.classList.remove('hover-zoom-eligible'));
}

/**
 * Drop hover zoom without easing out of it.
 *
 * The <img> is reused across scrub frame swaps, so letting the scale transition
 * run would play a 140ms zoom-out over the frame the pointer just moved to.
 * `zoom-cancel` suppresses the scale transition for the recalc that lands the
 * scale back at 1; the next mouseenter clears it so a fresh hover animates
 * normally. Add before removing eligibility so an interleaved recalc cannot
 * catch the element mid-state.
 */
export function cancelHoverZoom(imageEmbed: HTMLElement): void {
  imageEmbed.querySelectorAll('.slideshow-img').forEach((img) => {
    img.classList.add('zoom-cancel');
    img.classList.remove('hover-zoom-eligible');
  });
}

/**
 * Setup hover zoom eligibility tracking for slideshow
 * Only the image visible when hover starts gets zoom effect
 * Returns a function to call after slide animation completes to clear old image's class
 */
export function setupHoverZoomEligibility(
  hoverTarget: HTMLElement,
  imageEmbed: HTMLElement,
  signal: AbortSignal
): () => void {
  // Pointer events, not mouse events: WebKit synthesises a mouseleave/mouseenter
  // pair from a finger tap, so on a tablet with a trackpad a tap under a resting
  // pointer revoked eligibility and re-granted it, replaying the zoom on every
  // tap. pointerType is the only thing that distinguishes the two, and every
  // other hover path in the plugin already filters on it.
  hoverTarget.addEventListener(
    'pointerenter',
    (e) => {
      if (!isHoverPointer(e)) return;
      // Removing the viewer overlay fires a genuine pointerenter on the card even
      // though the pointer never left it, so re-arming here would clear
      // zoom-cancel and animate the zoom back in on every viewer close. The
      // state the card had before the viewer opened is the one to keep — the
      // mouseleave guard below preserves it.
      //
      // Consumed rather than timed out: the re-entry fires on the user's next
      // physical mouse move, which is unbounded (close with Escape, pause, then
      // move). A time-based flag such as viewerDismissing expires first and the
      // zoom replays anyway.
      const enteredCard = hoverTarget.closest<HTMLElement>('.card');
      if (enteredCard?.dataset.zoomResume) {
        delete enteredCard.dataset.zoomResume;
        return;
      }
      const currImg = imageEmbed.querySelector('.slideshow-img-current');
      imageEmbed
        .querySelectorAll('.slideshow-img')
        .forEach((img) => img.classList.remove('zoom-cancel'));
      currImg?.classList.add('hover-zoom-eligible');
    },
    { signal }
  );
  hoverTarget.addEventListener(
    'pointerleave',
    (e) => {
      if (!isHoverPointer(e)) return;
      // The viewer overlay's pointer-events fire pointerleave on the card while it
      // is open. Dropping eligibility here would replay the zoom-in when the
      // viewer closes and the pointer lands back on the card — the card never
      // stopped being hovered. Mirrors the same guard on the card's hover-intent
      // leave callback in shared-renderer.ts.
      const leftCard = hoverTarget.closest<HTMLElement>('.card');
      if (leftCard?.classList.contains('viewer-active')) return;
      // A genuine leave ends the hover session, so any unconsumed resume marker
      // is stale — drop it or the next real hover would skip its zoom.
      delete leftCard?.dataset.zoomResume;
      clearHoverZoomEligibility(imageEmbed);
    },
    { signal }
  );

  // Return function to clear class from old image after animation
  // (the element that just became .slideshow-img-next still has the class)
  return () => {
    const nextImg = imageEmbed.querySelector('.slideshow-img-next');
    nextImg?.classList.remove('hover-zoom-eligible');
  };
}
