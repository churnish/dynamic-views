/**
 * Multi-image covers and thumbnails: the Slide cover's navigator and its wheel and touch gestures, the frame steps and slide choreography the Scrub swipe shares with it, every card's preload scheduling and the display paths it feeds, the external blob cache, and cover hover zoom eligibility.
 */

import { Platform, requestUrl } from 'obsidian';
import { SLIDESHOW_ANIMATION_MS } from './constants';
import { isExternalUrl } from './image';
import { isHoverPointer, setupHoverIntent } from './hover-and-touch';
import { brokenImageUrls, markImageBroken } from './image-loader';
import {
  assignFrame,
  awaitingFrame,
  awaitsFrame,
  clearFrame,
  frameRaw,
  heldFrame,
  slideshowElementsOf,
  type SlideshowElements,
} from './frame-state';
import { firstUnbrokenIndex } from './viewer-navigation';
import type { OwnerWindow } from '../utils/owner-window';

// Blob URL cache for the external frames whose native load failed. The preload workers load every frame through an Image built on the card's own window, and only after that fails fetch it through requestUrl, whose bytes this serves back as a same-origin blob: URL.
//
// The fallback answers what a native error cannot: requestUrl tells a broken image (an HTTP status) from a dropped connection, and it reaches hosts that refuse browser image requests, which send Sec-Fetch-Dest: image and Sec-Fetch-Site: cross-site where requestUrl sends Sec-Fetch-Dest: empty (measured).
//
// Not a re-download guard either: a repeat <img> load of the same cross-origin URL completes in ~0ms and produces no network request at all (measured), so the engine's own cache already covers that.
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
// The share of both ceilings eviction frees the cache down to once either is reached. Freeing only what the incoming blob needed left the cache at its ceiling, so every fetch after the first eviction walked every open document again.
const BLOB_CACHE_LOW_WATER = 0.8;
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
 * Create the onBroken callback for a PreloadState: splices the broken URL out of the live set, calls onReduced once one frame or none is left, and marks the card no-valid-images once none is.
 *
 * A frame can be marked broken and still sit in the set: the Slide navigator marks the frames it shows without splicing them, as do another card sharing a frame and the image viewer. Most often it is the first frame, whose failure only its element reports — no worker loads a frame an element was given raw. So the last frame left is checked against the broken set too.
 */
export function createPreloadBrokenHandler(
  urls: string[],
  cardEl: HTMLElement,
  onReduced: () => void
): (url: string) => void {
  return (url) => {
    const idx = urls.indexOf(url);
    if (idx !== -1) urls.splice(idx, 1);
    // Marked broken without a splice — most often the first frame, which only its element reports
    if (urls.length === 1 && brokenImageUrls.has(urls[0])) {
      urls.splice(0, 1);
    }
    if (urls.length <= 1) onReduced();
    if (urls.length === 0) cardEl.classList.add('no-valid-images');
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

/** Whether admitting a blob of `incomingBytes` would take the cache past `entryLimit` entries or `byteLimit` bytes. */
function wouldExceed(
  incomingBytes: number,
  entryLimit: number,
  byteLimit: number
): boolean {
  return (
    externalBlobCache.size >= entryLimit ||
    externalBlobBytes + incomingBytes > byteLimit
  );
}

/** Revoke cached blobs oldest-first, skipping any an <img> displays, until a blob of `incomingBytes` fits under both limits. One query per open document up front, then a single walk of the Map. */
function evictUndisplayedUntilFits(
  incomingBytes: number,
  entryLimit: number,
  byteLimit: number
): void {
  const displayed = collectDisplayedBlobUrls(getDocuments());
  for (const [origUrl, entry] of externalBlobCache) {
    if (!wouldExceed(incomingBytes, entryLimit, byteLimit)) break;
    if (displayed.has(entry.blobUrl)) continue;
    URL.revokeObjectURL(entry.blobUrl);
    externalBlobCache.delete(origUrl);
    externalBlobBytes -= entry.bytes;
  }
  // Anything still over is on screen, or the incoming blob alone exceeds the limit. Overshoot rather than revoke a URL an <img> is displaying, which would blank that card.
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

  const pending = pendingFetches.get(url);
  if (pending) return pending;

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
      if (wouldExceed(blob.size, BLOB_CACHE_LIMIT, byteLimit)) {
        evictUndisplayedUntilFits(
          blob.size,
          Math.floor(BLOB_CACHE_LIMIT * BLOB_CACHE_LOW_WATER),
          byteLimit * BLOB_CACHE_LOW_WATER
        );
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

/** What `createSlideshowNavigator` drives: a Slide cover's live image set, its two frame elements, and the renderer's hooks. */
export interface SlideshowNavigatorOptions {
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
  /** `--anim-duration-moderate` in ms, read once per render by the caller rather than per card here; omitted or unreadable, it falls back to `SLIDESHOW_ANIMATION_MS`. */
  animationDuration?: number;
}

/** The entries either side of a frame, by value, as they stood when it was shown — what still places the frame once a splice has taken it out of the set. */
export interface FrameNeighbors {
  before: string;
  after: string;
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

/** Where the successor of a frame spliced out of the set sits now: at the entry that followed it, or just past the one before it once that is gone too, and only with both gone at the stored index. */
function successorOfSplicedFrame(
  imageUrls: readonly string[],
  storedIndex: number,
  neighbors: FrameNeighbors | null
): number {
  if (neighbors) {
    const after = imageUrls.indexOf(neighbors.after);
    if (after !== -1) return after;
    const before = imageUrls.indexOf(neighbors.before);
    if (before !== -1) return before + 1;
  }
  return storedIndex;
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
  clearFrame(currImg);
}

/**
 * Where one step from the frame on screen lands, wrapping at the ends. Shared by the Slide navigator and the touch swipe, which both step through a set spliced in place as frames prove broken.
 *
 * `shownIndex` is where the entry `currImg` holds or waits for sits in the set now, found by value. When the set no longer holds that entry it was spliced out as broken, and no index is the frame on screen: `shownIndex` is null, a forward step lands on the frame's successor and a backward one just before it. `neighbors`, the entries either side of the frame when it was shown, place that successor by value. `storedIndex`, the engine's last known position, stands in only once both are gone too, or when the caller keeps none — a splice below the frame leaves it one past.
 *
 * `imageUrls` must not be empty.
 */
export function stepFromShownFrame(
  currImg: HTMLImageElement,
  imageUrls: readonly string[],
  storedIndex: number,
  direction: 1 | -1,
  neighbors: FrameNeighbors | null = null
): { shownIndex: number | null; landingIndex: number } {
  const raw = frameRaw(currImg);
  const found = raw === undefined ? -1 : imageUrls.indexOf(raw);
  const shownIndex = found === -1 ? null : found;
  let target: number;
  if (shownIndex !== null) {
    target = shownIndex + direction;
  } else {
    const successor = successorOfSplicedFrame(
      imageUrls,
      storedIndex,
      neighbors
    );
    target = direction === 1 ? successor : successor - 1;
  }
  const length = imageUrls.length;
  return { shownIndex, landingIndex: ((target % length) + length) % length };
}

/**
 * Creates a Slide cover's navigator over its two frame elements.
 *
 * Returns `navigate`, which steps one frame either way — sliding it in, or with `skipAnimation` showing it in place of the frame on screen — and `reset`, which puts the cover back on its first valid frame without a slide. Every frame shown in place, the first frame the renderer showed included, is watched, and one that fails to load is stepped past the same way.
 */
export function createSlideshowNavigator(opts: SlideshowNavigatorOptions): {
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
  const animationDuration = opts.animationDuration ?? SLIDESHOW_ANIMATION_MS;
  // Never cached: a finished slide swaps the two frame elements' roles
  const getElements = (): SlideshowElements | null =>
    slideshowElementsOf(imageEmbed);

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

    swapSlideshowRoles(
      els.currImg,
      els.nextImg,
      activeExitClass,
      activeEnterClass
    );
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
        if (heldFrame(el)?.raw !== url) return;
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

    // Hide slideshow controls when only 1 valid image remains
    if (imageUrls.filter((url) => !brokenImageUrls.has(url)).length <= 1) {
      elements.imageEmbed.parentElement?.addClass('slideshow-single');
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
        if (heldFrame(nextImg)?.raw !== newUrl) return;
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
      slideClassesFor(slideLeft));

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
    if (heldFrame(currImg)?.raw === resetUrl) return;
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
 * Setup swipe gestures for slideshow navigation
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

/**
 * How many preloads may be in flight at once.
 *
 * The whole set used to start together, which on a phone buys nothing: the frame the user is about to reach competes with every other frame for the same radio. Measured on an iPhone against an 8-image card — the preload started on touch, yet the swipe landed before index 1 had arrived, and showed the placeholder instead of the image. A narrow window keeps the near frames first while still overlapping a little.
 */
const PRELOAD_CONCURRENCY = 2;

/**
 * How long one preload may hold its slot without a result.
 *
 * A load from a server that accepts the connection and never answers does not settle: a desktop `requestUrl` to one was measured still pending after 165s, and a raw `<img>` fetch of the same URL hangs the same way. With no limit it would pin both slots, and the frame on screen with them, since a frame the user navigated to waits for a free one. On iOS such a `requestUrl` fails on its own after about 60s.
 *
 * A popout closing mid-prefetch leaves `loadNatively` unsettled too, with neither `load` nor `error` (measured). The stall frees that slot, while the card's `signal` aborts with the leaf.
 *
 * Only the slot is released: the load is never cancelled, so it keeps running and a late result is still used. Accepted outcome: a load that never settles leaves its frame stalled — and, when that is the frame on screen, its element, which streams that same download, blank until the card re-renders.
 */
const PRELOAD_STALL_MS = 30_000;

/** One mounted card's preload handle, created once per card by `createPreloadState` and reused across every claim — hover, navigation and scrub — so a preempted card resumes instead of starting over. The worker bookkeeping behind it is private to this module. */
export interface PreloadState {
  /** The card's live image set — spliced in place as frames prove broken, never replaced. */
  readonly imageUrls: string[];
  /** The card's render lifetime. Aborting it stops the workers and releases the slot. */
  readonly signal: AbortSignal;
}

/** A frame the user navigated to that is waiting on a worker. `promise` settles `native` the moment a worker starts loading the frame, or with the blob fallback's outcome for a demand that arrived while that fallback ran. */
interface FrameDemand {
  promise: Promise<FrameResult>;
  resolve: (result: FrameResult) => void;
}

/** The worker bookkeeping behind one preload handle. */
interface PreloadWork {
  onBroken?: (url: string) => void;
  /** The card's own window, whose `Image` every worker load is built on: a download is shared between clients of one document only, never across windows (measured), so a load built on another window would be a second download of the frame the card's element streams. */
  win: OwnerWindow;
  /** Local frames whose load succeeded. External ones stay warm through `nativeLoads`, or once the blob fallback has cached them. */
  loaded: Set<string>;
  /** Each external frame's worker `Image`, in flight or done, while this card holds the slot. Holding one keeps a finished frame in the document's memory cache, so a swap reads it complete at once, `no-store` hosts included (measured through forced GCs). The next claim by another card drops the complete ones, an entry still in flight goes as it settles, and abort drops them all — at most `MAX_MULTI_IMAGES - 1` encoded frames of one card, with no byte bound. */
  nativeLoads: Map<string, HTMLImageElement>;
  /** Frames a worker of this state has taken and neither settled nor stalled on. */
  inFlight: Set<string>;
  /** Frames cold when the latest claim began, not yet taken — consumed front-first. */
  pending: string[];
  running: number;
  /** The frame the user last navigated to, and whether that navigation wraps at the ends. The claim orders `pending` outward from it; null orders from index 0. */
  focus: { url: string; wraps: boolean } | null;
  /** Frames an element was given the raw URL of. The element fetches those itself, or streams a worker's load of one, so no worker picks them, and a worker load of one that fails is left to the element, whose own `error` reports it. Seeded with the first frame, which every card renders that way. */
  native: Set<string>;
  /** Frames whose load outlived `PRELOAD_STALL_MS`. Their slot is free, but the load still runs, so they are not picked again until it settles. */
  stalled: Set<string>;
  /** Preload frames that failed without an HTTP status, or natively while an element held them. Held back until the next claim, which retries them after its other frames, so one host that timed out cannot hold the nearest slots. */
  deferred: Set<string>;
  /** Display requests waiting for a worker to take their frame, keyed by frame. */
  demands: Map<string, FrameDemand>;
  /** The waiting frame on screen. The next free slot takes it ahead of anything in `pending`. */
  demandUrl: string | null;
}

/** Keyed by handle so nothing outside this module can reach the bookkeeping; a handle `createPreloadState` did not build has none and never preloads. */
const preloadWork = new WeakMap<PreloadState, PreloadWork>();

/** The one card currently allowed to start new preload downloads. */
let activePreload: PreloadState | null = null;

/** Build a card's preload handle. `win` is the window the card's elements live in, which every worker load is built on — never defaulted, since a load built on another window is a second download of every frame. */
export function createPreloadState(
  imageUrls: string[],
  signal: AbortSignal,
  onBroken: (url: string) => void,
  win: OwnerWindow
): PreloadState {
  const state: PreloadState = { imageUrls, signal };
  const work: PreloadWork = {
    onBroken,
    win,
    loaded: new Set(),
    nativeLoads: new Map(),
    inFlight: new Set(),
    pending: [],
    running: 0,
    focus: null,
    native: new Set(imageUrls.slice(0, 1)),
    stalled: new Set(),
    deferred: new Set(),
    demands: new Map(),
    demandUrl: null,
  };
  preloadWork.set(state, work);
  signal.addEventListener(
    'abort',
    () => {
      // Drops this state from the slot and its onBroken on teardown. Either keeps a torn-down card's DOM reachable through onBroken's cardEl closure: the slot from module scope until another card claims, and onBroken from anything that still holds this state — a fetch in flight, or an image viewer still open on the card, which outlives a re-render.
      if (activePreload === state) activePreload = null;
      work.onBroken = undefined;
      // No worker will fetch for this card again, so nothing may be left waiting on one
      for (const demand of work.demands.values()) {
        demand.resolve({ kind: 'transient' });
      }
      work.demands.clear();
      work.demandUrl = null;
      // No worker loads for this card again, and held loads would pin its frames in memory for as long as anything still holds this state
      work.nativeLoads.clear();
    },
    { once: true }
  );
  return state;
}

/**
 * The indices to preload around `focusIndex`, nearest first: right then left at each distance, so from 5 it runs 6, 4, 7, 3. With `wraps`, indices are taken modulo `length`, matching navigation that wraps at the ends; without it, those past either end are skipped, matching the hover scrub, which clamps.
 *
 * Excludes `focusIndex` itself and lists each index once, so it holds at most `length - 1` entries.
 */
export function outwardOrder(
  focusIndex: number,
  length: number,
  wraps: boolean
): number[] {
  const order: number[] = [];
  const seen = new Set([focusIndex]);
  for (let distance = 1; distance < length; distance++) {
    for (const candidate of [focusIndex + distance, focusIndex - distance]) {
      if (!wraps && (candidate < 0 || candidate >= length)) continue;
      const index = wraps
        ? ((candidate % length) + length) % length
        : candidate;
      if (seen.has(index)) continue;
      seen.add(index);
      order.push(index);
    }
  }
  return order;
}

/** Whether a frame is still worth a worker's time: not already claimed by an in-flight load of this state, not marked broken, not shown from its raw URL, not held as this card's own native load, not stalled or held back, and not already warm — cached as a blob by the fallback for an external URL, or previously loaded for a local one. */
function isPreloadPickable(url: string, work: PreloadWork): boolean {
  if (work.inFlight.has(url)) return false;
  if (brokenImageUrls.has(url)) return false;
  if (
    work.native.has(url) ||
    work.nativeLoads.has(url) ||
    work.stalled.has(url) ||
    work.deferred.has(url)
  )
    return false;
  const warm = isExternalUrl(url)
    ? getCachedBlobUrl(url) !== url
    : work.loaded.has(url);
  return !warm;
}

/** The next URL a worker should fetch: the waiting frame on screen first, whether or not this card still holds the slot, then — only while it does — the next fetchable entry of the claim's snapshot. A snapshot entry may have warmed, broken, stalled or been taken by another worker since it was built, so this skips forward rather than trusting the front entry blindly. */
function pickPreloadUrl(
  state: PreloadState,
  work: PreloadWork
): string | undefined {
  if (work.demandUrl !== null && isPreloadPickable(work.demandUrl, work)) {
    return work.demandUrl;
  }
  if (activePreload !== state) return undefined;
  while (work.pending.length > 0) {
    const url = work.pending.shift()!;
    if (isPreloadPickable(url, work)) return url;
  }
  return undefined;
}

/** The frames cold right now, nearest the focus first, then the ones held back by a transient failure. The focus frame itself is never among them: it is either ready, or the demand fetches it. */
function collectPendingFrames(
  state: PreloadState,
  work: PreloadWork
): string[] {
  const { imageUrls } = state;
  const focusIndex = work.focus ? imageUrls.indexOf(work.focus.url) : -1;
  // No focus, or one the set no longer holds, orders from index 0 without wrapping — plain index order
  const anchorIndex = Math.max(focusIndex, 0);
  const wraps = focusIndex !== -1 && !!work.focus?.wraps;
  const pending = outwardOrder(anchorIndex, imageUrls.length, wraps)
    .map((index) => imageUrls[index])
    .filter((url) => isPreloadPickable(url, work));
  const heldBack = [...work.deferred];
  work.deferred.clear();
  for (const url of heldBack) {
    if (url !== imageUrls[anchorIndex] && isPreloadPickable(url, work)) {
      pending.push(url);
    }
  }
  return pending;
}

/** Drop a card's complete worker loads as another card takes the slot: loaded, failed, or orphaned by a closed popout, which leaves an `Image` complete with no pixels and no event (measured). One still loading, stalled ones included, is dropped as it settles. */
function releaseNativeLoads(state: PreloadState): void {
  const work = preloadWork.get(state);
  if (!work) return;
  for (const [url, img] of work.nativeLoads) {
    if (img.complete) work.nativeLoads.delete(url);
  }
}

/** Claim the single preload slot for this card's state and spawn workers for whatever is left to fetch. `focus`, when given, is the frame the user just navigated to, which the order runs outward from until another focus replaces it. Unconditional: the most recently interacted card takes the slot even with nothing left to fetch — a drained card, or a slide cover already down to one image, still stops the previous holder, because the user has moved on from it. Returns whether this call started new work. */
export function claimPreload(
  state: PreloadState,
  focus?: { url: string; wraps: boolean }
): boolean {
  const work = preloadWork.get(state);
  if (!work || state.signal.aborted) {
    return false;
  }
  if (focus) work.focus = focus;
  // A snapshot, not a live scan: a frame the blob fallback cached can be evicted by this card's own later fallbacks, and picking until nothing is cold would re-download it on every claim.
  work.pending = collectPendingFrames(state, work);
  // Only the card holding the slot keeps its loads once they finish, so the finished frames pinned in memory are never more than one card's
  if (activePreload !== null && activePreload !== state) {
    releaseNativeLoads(activePreload);
  }
  activePreload = state;
  // The demand counts as work: on a two-image card it can be the only fetchable frame
  const demandWaiting =
    work.demandUrl !== null && isPreloadPickable(work.demandUrl, work);
  const toSpawn = Math.min(
    PRELOAD_CONCURRENCY - work.running,
    work.pending.length + (demandWaiting ? 1 : 0)
  );
  for (let i = 0; i < toSpawn; i++) {
    // Incremented before the worker starts, so a claim arriving while a preempted worker is still mid-fetch counts it toward the cap and spawns only the difference.
    work.running++;
    void runWorker(state, work);
  }
  return toSpawn > 0;
}

// Order matters more than raw throughput — the frame on screen, then the ones nearest it, are what the gesture is racing. Workers pull from the front, so they are always taken first.
// The slot check sits between dequeues, never mid-load: a load in flight runs to its end, since its result is still used. Each claim snapshots the frames cold at that moment and fetches each once; a frame that fails without an HTTP status, or natively while an element holds it, or whose fallback blob is evicted, during the claim waits for the next one.
async function runWorker(
  state: PreloadState,
  work: PreloadWork
): Promise<void> {
  try {
    for (;;) {
      if (state.signal.aborted) return;
      const url = pickPreloadUrl(state, work);
      if (!url) return;
      work.inFlight.add(url);
      try {
        await loadWithinStallLimit(url, state, work);
      } finally {
        work.inFlight.delete(url);
      }
    }
  } finally {
    work.running--;
  }
}

/** Load one frame, giving up the worker's slot — never the request — once it has run for `PRELOAD_STALL_MS`. */
async function loadWithinStallLimit(
  url: string,
  state: PreloadState,
  work: PreloadWork
): Promise<void> {
  const load = loadPreloadUrl(url, state, work);
  let stallTimer: number | undefined;
  const stall = new Promise<'stalled'>((resolve) => {
    stallTimer = window.setTimeout(() => resolve('stalled'), PRELOAD_STALL_MS);
  });
  const outcome = await Promise.race([
    load.then(() => 'settled' as const),
    stall,
  ]);
  window.clearTimeout(stallTimer);
  if (outcome === 'settled') return;
  work.stalled.add(url);
  void load.then(() => work.stalled.delete(url));
}

/** Resolve and drop the display request waiting on `url`, if one is. */
function settleDemand(
  work: PreloadWork,
  url: string,
  result: FrameResult
): void {
  const demand = work.demands.get(url);
  if (!demand) return;
  work.demands.delete(url);
  demand.resolve(result);
}

/** Mark a frame broken for every card, and tell this card's broken handler while its render is live. */
function reportBroken(
  state: PreloadState,
  work: PreloadWork,
  url: string
): void {
  markImageBroken(url);
  if (!state.signal.aborted) work.onBroken?.(url);
}

/** Start loading `url` through an `Image` built on `win`: `loaded` settles true on its `load` and false on its `error`. */
function loadNatively(
  url: string,
  win: OwnerWindow
): { img: HTMLImageElement; loaded: Promise<boolean> } {
  const img = new win.Image();
  const loaded = new Promise<boolean>((resolve) => {
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
  });
  // Last, so neither outcome can land before its handler is attached
  img.src = url;
  return { img, loaded };
}

/** One worker load. A frame loads natively on the card's own window, so an element shown it shares that one download; an external one falls back to `requestUrl` only after a native failure no element will report. */
async function loadPreloadUrl(
  url: string,
  state: PreloadState,
  work: PreloadWork
): Promise<void> {
  if (!isExternalUrl(url)) {
    const { loaded } = loadNatively(url, work.win);
    if (await loaded) {
      work.loaded.add(url);
    } else {
      reportBroken(state, work, url);
    }
    return;
  }
  const { img, loaded } = loadNatively(url, work.win);
  work.nativeLoads.set(url, img);
  // The element waiting on this frame takes its raw URL now and joins this download, rather than waiting for it to finish
  settleDemand(work, url, { kind: 'native' });
  if (work.demandUrl === url) work.demandUrl = null;
  if (await loaded) {
    // The card lost the slot while the frame loaded, and the claim that took it released only the loads already complete
    if (activePreload !== state) work.nativeLoads.delete(url);
    return;
  }
  work.nativeLoads.delete(url);
  if (work.native.has(url)) {
    // An element holds or held the raw URL, so the failure is its to report: one that reported it put the frame in brokenImageUrls, which pick and ready check first, and one that moved on leaves it to a background retry on the next claim — whichever error event fired first
    work.native.delete(url);
    work.deferred.add(url);
    return;
  }
  const result = await getExternalBlobUrl(url);
  if (result.kind === 'broken') {
    reportBroken(state, work, url);
  } else if (result.kind === 'transient') {
    work.deferred.add(url);
  }
  // A demand only waits here when the user reached the frame while its fallback ran; a cached result needs no bookkeeping, since readyFrameSrc returns the blob
  settleDemand(work, url, result);
  if (work.demandUrl === url) work.demandUrl = null;
}

/** The source a frame can be shown from right now without waiting on a worker, or null when it has none: its blob URL once the fallback cached it, and its raw URL when it is a vault image, one an element was already given raw, or one a worker of this card is loading or has loaded natively — the element then fetches it itself, or shares that load's download in the same document. Never a broken frame. */
export function readyFrameSrc(state: PreloadState, url: string): string | null {
  if (brokenImageUrls.has(url)) return null;
  const cached = externalBlobCache.get(url);
  if (cached) return cached.blobUrl;
  // isExternalUrl, not an http prefix: Android serves vault files from http://localhost/_capacitor_file_/, and a local frame never waits on a download
  if (!isExternalUrl(url)) return url;
  const work = preloadWork.get(state);
  if (work && (work.native.has(url) || work.nativeLoads.has(url))) return url;
  return null;
}

/** Whether `src` is frame `raw`'s own external URL, rather than a blob or a vault path: the source an element fetches over the network itself, or streams a worker's load of. */
function isExternalRaw(src: string, raw: string): boolean {
  return src === raw && isExternalUrl(raw);
}

/** How the wait of a frame the user navigated to ended: `native` once a worker has started loading it, so its element takes the raw URL and joins that download, or else the blob fallback's outcome — `transient` too for a card torn down first. */
export type FrameResult = ExternalBlobResult | { kind: 'native' };

/** What to show for a frame the user navigated to: its source now, or the outcome of the worker load it waits on. */
export type FrameRequest = { src: string } | { pending: Promise<FrameResult> };

/**
 * The single entry point for a frame change the user asked for — hover scrub, touch swipe, Slide navigation. Claims the preload slot with the frame as its focus, so the rest of the set warms outward from it.
 *
 * A frame with no ready source becomes the card's demand, which the next free slot takes ahead of every other frame, settling it `native` the moment its load starts; both slots busy, it waits for the first to finish, and nothing is aborted. An external raw URL handed back is recorded as shown natively, since the caller gives it to an element. Automatic moves — recovery, resets — never come through here: they must not take the slot from the card the user is working.
 */
export function focusFrame(
  state: PreloadState,
  url: string,
  wraps: boolean
): FrameRequest {
  if (state.signal.aborted) {
    return { pending: Promise.resolve({ kind: 'transient' }) };
  }
  const ready = readyFrameSrc(state, url);
  const broken = brokenImageUrls.has(url);
  const work = preloadWork.get(state);
  let demand: FrameDemand | undefined;
  if (work) {
    if (ready === null && !broken) {
      // Registered before the claim, so the workers it spawns take the demand first
      demand = work.demands.get(url);
      if (!demand) {
        let resolve!: (result: FrameResult) => void;
        const promise = new Promise<FrameResult>((res) => {
          resolve = res;
        });
        demand = { promise, resolve };
        work.demands.set(url, demand);
      }
      work.demandUrl = url;
    } else {
      // The frame on screen needs no download, so an earlier frame the user has left must not keep jumping the outward order
      work.demandUrl = null;
    }
  }
  claimPreload(state, { url, wraps });
  if (ready !== null) {
    // Every caller gives this source to an element, which from then on fetches the frame itself or streams the worker's load of it
    if (isExternalRaw(ready, url)) markShownNatively(state, url);
    return { src: ready };
  }
  if (demand) return { pending: demand.promise };
  return {
    pending: Promise.resolve(
      broken ? { kind: 'broken' as const } : { kind: 'transient' as const }
    ),
  };
}

/** Record that an element was given this frame's raw URL. The element fetches it itself from then on, or streams a worker's load of it, so no preload downloads it a second time, and a failure of that load is the element's to report. */
export function markShownNatively(state: PreloadState, url: string): void {
  preloadWork.get(state)?.native.add(url);
}

/** A frame's source when nothing is waited for: its ready source, or else its raw URL for the element to fetch itself. An external raw URL is recorded either way, a worker's load of it included, since the caller gives it to an element. */
function unclaimedSrc(state: PreloadState, raw: string): string {
  const src = readyFrameSrc(state, raw) ?? raw;
  if (isExternalRaw(src, raw)) markShownNatively(state, raw);
  return src;
}

/** Show a frame the user did not ask for — recovery and resets — without claiming the preload slot. */
export function showFrameUnclaimed(
  state: PreloadState,
  el: HTMLImageElement,
  raw: string
): void {
  assignFrame(el, raw, unclaimedSrc(state, raw));
}

/** Hand an element an external frame's raw URL to stream. */
function streamFrame(el: HTMLImageElement, raw: string): void {
  // An element holding a picture keeps painting it until the new one is complete (Blink and WebKit, measured); emptied first, it paints the new frame's own rows from the first bytes and never the previous picture, and a memory-cached frame still reads complete at once
  // The one src write outside frame-state.ts's writers, followed at once by assignFrame, which records the frame
  el.removeAttribute('src');
  assignFrame(el, raw, raw);
}

/**
 * Show what `focusFrame` answered for a frame the user navigated to: its source at once when it had one, otherwise the loading placeholder until a worker takes the frame — then the frame, or `onBroken` for one that proved broken.
 *
 * An external frame given its raw URL, the source a worker's load or a transient failure leaves, streams into the emptied element with no placeholder. A blob arrives whole, so it keeps the placeholder until it has loaded and the element never paints the picture it held before. A late outcome applies only while the element still waits on this frame: any later assignment, reset or clear has moved its record on.
 */
export function showRequestedFrame(
  state: PreloadState,
  el: HTMLImageElement,
  raw: string,
  request: FrameRequest,
  onBroken: (raw: string, el: HTMLImageElement) => void
): void {
  if ('src' in request) {
    if (isExternalRaw(request.src, raw)) streamFrame(el, raw);
    else assignFrame(el, raw, request.src);
    return;
  }
  awaitingFrame(el, raw);
  void request.pending.then((result) => {
    if (state.signal.aborted) return;
    if (!awaitsFrame(el, raw)) return;
    if (result.kind === 'broken') {
      onBroken(raw, el);
      return;
    }
    const src =
      result.kind === 'cached' ? result.blobUrl : unclaimedSrc(state, raw);
    if (isExternalRaw(src, raw)) {
      streamFrame(el, raw);
      return;
    }
    assignFrame(el, raw, src, { keepLoading: true });
    el.addEventListener(
      'load',
      () => {
        const held = heldFrame(el);
        if (held?.raw === raw && held.src === src) {
          el.classList.remove('scrub-loading');
        }
      },
      { once: true, signal: state.signal }
    );
  });
}

/** Forget the frame the user navigated to, returning the preload order to index 0. For resets, which put a card back on its first frame without the user asking, and so must neither claim nor leave the order anchored on a frame no longer on screen. */
export function releaseFocus(state: PreloadState): void {
  const work = preloadWork.get(state);
  if (!work) return;
  work.focus = null;
  work.demandUrl = null;
}

/**
 * Claim the preload slot on hover intent.
 * Every frame loads through an `Image` built on the card's window; an external one falls back to a requestUrl blob only after a native failure.
 *
 * `hoverCapable` is `canHoverInput()` for the card, which the renderer reads once per render rather than per card.
 */
export function setupImagePreload(
  cardEl: HTMLElement,
  preloadState: PreloadState,
  hoverCapable: boolean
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
      // Removing the image viewer overlay fires a genuine pointerenter on the card even
      // though the pointer never left it, so re-arming here would clear
      // zoom-cancel and animate the zoom back in on every image viewer close. The
      // state the card had before the image viewer opened is the one to keep — the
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
      // The image viewer overlay's pointer-events fire pointerleave on the card while it
      // is open. Dropping eligibility here would replay the zoom-in when the
      // image viewer closes and the pointer lands back on the card — the card never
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

  // Return function to clear class from old image after animation (the element that just became .slideshow-img-next still has the class)
  return () => {
    const nextImg = imageEmbed.querySelector('.slideshow-img-next');
    nextImg?.classList.remove('hover-zoom-eligible');
  };
}
