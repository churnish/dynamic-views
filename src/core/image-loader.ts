import { getOwnerWindow } from '../utils/owner-window';
import { isClearedImageSrc } from './image';

// Track URLs that failed to load — filtered out on subsequent renders
// Session-scoped: cleared on plugin reload/unload. Unbounded growth is intentional
// and harmless — bounded by user's vault broken image count.
export const brokenImageUrls = new Set<string>();

/** Mark a URL as broken — filtered out on subsequent renders */
export function markImageBroken(url: string): void {
  brokenImageUrls.add(url);
}

/** Filter known-broken URLs from an image URL array */
export function filterBrokenUrls(urls: string[]): string[] {
  if (brokenImageUrls.size === 0) return urls;
  return urls.filter((url) => !brokenImageUrls.has(url));
}

/** Inject placeholder element when all card images fail at runtime */
export function handleAllImagesFailed(cardEl: HTMLElement): void {
  cardEl.classList.add('no-valid-images');

  // Thumbnail: remove .card-thumbnail, inject .card-thumbnail-placeholder
  // Removal (not hiding) ensures :only-child CSS collapse rule in _previews.scss works
  const thumbEl = cardEl.querySelector('.card-thumbnail');
  if (thumbEl instanceof HTMLElement) {
    const parent = thumbEl.parentElement;
    thumbEl.remove();
    if (parent) {
      if (!parent.querySelector('.card-thumbnail-placeholder')) {
        parent.createDiv({ cls: 'card-thumbnail-placeholder' });
      }
      // Mirrors the render path's mark for CSS targeting (see shared-renderer.ts)
      // — without it, a placeholder-only previews box stays in flow when the
      // "Show thumbnail placeholder" style setting is off and there's no text
      // preview beside it, leaving an empty strip. Callers that have the card in
      // hand still owe it a syncStructuralClasses() pass: has-body-content and
      // has-card-content key off this class too, through VISIBLE_BODY_SELECTOR.
      parent.classList.toggle(
        'thumbnail-placeholder-only',
        !parent.querySelector('.card-text-preview-wrapper')
      );
    }
    return;
  }

  // Cover: remove .card-cover, inject .card-cover-placeholder in wrapper
  const wrapper = cardEl.querySelector('.card-cover-wrapper');
  if (wrapper instanceof HTMLElement) {
    wrapper.classList.add('card-cover-wrapper-placeholder');
    const coverEl = wrapper.querySelector('.card-cover');
    if (coverEl) coverEl.remove();
    if (!wrapper.querySelector('.card-cover-placeholder')) {
      wrapper.createDiv({ cls: 'card-cover-placeholder' });
    }
    return;
  }

  // Poster/backdrop: drop the element as well as the reveal-gating class.
  // The fade gradient, the poster background and the overlay filter are all
  // scoped to .card-poster / .card-backdrop rather than to .has-poster, so
  // leaving the element behind paints a fade over an empty box.
  const posterEl = cardEl.querySelector('.card-poster');
  if (posterEl) {
    posterEl.remove();
    cardEl.classList.remove('has-poster');
    return;
  }
  const backdropEl = cardEl.querySelector('.card-backdrop');
  if (backdropEl) {
    backdropEl.remove();
    cardEl.classList.remove('has-backdrop');
  }
}

/** Options for {@link scheduleAllImagesFailed}. Every field is a difference between its callers, so each is optional. */
interface AllImagesFailedOptions {
  /** Stands the schedule down once the card is torn down or re-rendered. */
  signal?: AbortSignal;
  /** Relayout once the card has changed shape (masonry). */
  onLayoutUpdate?: (() => void) | null;
  /** Runs once the placeholder is in, for DOM-derived state the caller owns — the renderer re-derives its structural classes here, which core/ cannot reach. */
  onFailed?: () => void;
  /** The src the failure was observed on. When set, the schedule stands down if the img has moved on since: another handler has already advanced it to an image that may load. */
  failedSrc?: string;
}

/**
 * Settle a card whose every image has failed: hide the broken img, swap in the placeholder, and mark the card ready at the fallback ratio.
 *
 * Two frames out, the same deferral the load path's fade uses, so success and failure reach `image-ready` on one schedule. Every guard reruns in each frame because the card can be unmounted between them.
 */
export function scheduleAllImagesFailed(
  imgEl: HTMLImageElement,
  cardEl: HTMLElement,
  options: AllImagesFailedOptions = {}
): void {
  const { signal, onLayoutUpdate, onFailed, failedSrc } = options;
  const isStale = () =>
    !!signal?.aborted || !cardEl.isConnected || !imgEl.isConnected;
  if (signal?.aborted) return;
  const win = getOwnerWindow(cardEl);
  win.requestAnimationFrame(() => {
    if (isStale()) return;
    win.requestAnimationFrame(() => {
      if (isStale()) return;
      if (failedSrc !== undefined && imgEl.src !== failedSrc) return;
      // Hide broken image to prevent placeholder icon
      imgEl.addClass('dynamic-views-hidden');
      handleAllImagesFailed(cardEl);
      onFailed?.();
      // A card an earlier image already made ready keeps the ratio that image measured
      if (!cardEl.classList.contains('image-ready')) {
        cardEl.classList.add('image-ready');
        // Failed images still need a known ratio, or the cover stays collapsed
        setKnownAspectRatio(cardEl, DEFAULT_ASPECT_RATIO);
        onLayoutUpdate?.();
      }
    });
  });
}

/** A resource URL's path, decoded and stripped of its query — the form a vault-relative path is matched against. Null for a malformed URL, which can never match. */
export function decodeResourcePath(url: string): string | null {
  try {
    // Resource URLs stay percent-encoded — decode before matching, or paths with spaces or non-ASCII never match
    return decodeURIComponent(url.split('?')[0]);
  } catch {
    return null;
  }
}

/** Whether a decoded resource path points at the given vault-relative file. Shared with content-loader's image-result invalidation. */
export function decodedPathMatchesFile(
  decodedPath: string,
  filePath: string
): boolean {
  // Separator prefix avoids partial filename matches (e.g., "image.png" shouldn't match "myimage.png")
  return (
    decodedPath.endsWith('/' + filePath) ||
    decodedPath.endsWith('\\' + filePath)
  );
}

/** A measured ratio beside its key's decoded path, so file-modify invalidation never has to decode the cache. */
interface CachedImageMetadata {
  aspectRatio: number;
  decodedPath: string | null;
}

// Cache aspect ratio by image URL to avoid layout flash on re-render
// Unbounded cache growth is intentional and harmless - entries are small (~20 bytes each)
// and bounded by user's vault image count; eviction would cause re-measurement flash
const imageMetadataCache = new Map<string, CachedImageMetadata>();

// Default aspect ratio for failed images to prevent layout issues
export const DEFAULT_ASPECT_RATIO = 0.75; // 4:3 landscape

/** Entry ceiling for the persisted store — keeps the serialized payload small on huge vaults. */
const MAX_PERSISTED_RATIOS = 2000;
/** Trailing debounce (ms) so a burst of image loads produces one write, not one per card. */
const PERSIST_SAVE_DEBOUNCE_MS = 2000;

/** Injected storage for the persisted aspect-ratio store — core/ must not reach for `app` itself. */
export interface AspectRatioPersistenceIO {
  load(): unknown;
  save(data: Record<string, number> | null): void;
}

/** A persisted ratio beside its key's decoded path — decoded once at insertion, never again per invalidation. */
interface PersistedRatio {
  ratio: number;
  decodedPath: string | null;
}

// Survives app restarts, unlike imageMetadataCache. Keyed by resource URL with the mtime query stripped; insertion order is the recency order the cap evicts from.
const persistedRatios = new Map<string, PersistedRatio>();
let persistenceIO: AspectRatioPersistenceIO | null = null;
let persistedHydrated = false;
let persistSaveTimer: number | null = null;

/**
 * Install the storage backend for the persisted aspect-ratio store.
 *
 * Fully resets module state: production calls this once against a fresh module,
 * and tests have no other reset hook.
 */
export function initAspectRatioPersistence(io: AspectRatioPersistenceIO): void {
  if (persistSaveTimer !== null) {
    window.clearTimeout(persistSaveTimer);
    persistSaveTimer = null;
  }
  persistenceIO = io;
  persistedHydrated = false;
  persistedRatios.clear();
}

/** Read the store on first use — keeps plugin load free of the parse cost. */
function hydratePersistedRatios(): void {
  if (persistedHydrated || !persistenceIO) return;
  persistedHydrated = true;
  const raw = persistenceIO.load();
  // Anything but a plain object is unusable — treat it as an empty store rather than throwing
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      persistedRatios.set(key, {
        ratio: value,
        decodedPath: decodeResourcePath(key),
      });
    }
  }
}

/** Persist key for an image src, or null when the src is not vault-resource shaped. */
function stripTimestampQuery(src: string): string | null {
  // Vault resource URLs carry a pure-numeric mtime query; external URLs with semantic queries and query-less srcs are left alone
  const match = /^(.*)\?\d+$/.exec(src);
  return match ? match[1] : null;
}

function savePersistedRatios(): void {
  if (!persistenceIO) return;
  const entries = [...persistedRatios].map(
    ([key, entry]) => [key, entry.ratio] as const
  );
  // Oldest entries sit at the front — drop from there so recently seen images survive the cap
  const capped =
    entries.length > MAX_PERSISTED_RATIOS
      ? entries.slice(entries.length - MAX_PERSISTED_RATIOS)
      : entries;
  persistenceIO.save(Object.fromEntries(capped));
}

function schedulePersistSave(): void {
  if (!persistenceIO) return;
  if (persistSaveTimer !== null) window.clearTimeout(persistSaveTimer);
  persistSaveTimer = window.setTimeout(() => {
    persistSaveTimer = null;
    savePersistedRatios();
  }, PERSIST_SAVE_DEBOUNCE_MS);
}

/** Write a pending debounced save immediately — call before the plugin goes away. */
export function flushAspectRatioPersistence(): void {
  if (persistSaveTimer === null) return;
  window.clearTimeout(persistSaveTimer);
  persistSaveTimer = null;
  savePersistedRatios();
}

/** Record a ratio in the persisted store. Hydrates first: saving an un-hydrated store would drop every previously stored entry. */
function persistAspectRatio(imgSrc: string, aspectRatio: number): void {
  if (!persistenceIO) return;
  const key = stripTimestampQuery(imgSrc);
  if (key === null) return;
  hydratePersistedRatios();
  const decodedPath =
    persistedRatios.get(key)?.decodedPath ?? decodeResourcePath(key);
  // delete + set re-inserts at the end, keeping the Map ordered oldest-first for the cap
  persistedRatios.delete(key);
  persistedRatios.set(key, {
    ratio: Math.round(aspectRatio * 1000) / 1000,
    decodedPath,
  });
  schedulePersistSave();
}

/** Ratio recorded for this src in a previous app session, if any. */
function getPersistedAspectRatio(imgSrc: string): number | undefined {
  if (!persistenceIO) return undefined;
  const key = stripTimestampQuery(imgSrc);
  if (key === null) return undefined;
  hydratePersistedRatios();
  return persistedRatios.get(key)?.ratio;
}

/**
 * Get cached aspect ratio for an image URL
 * Used by masonry layout to determine if card height is known before image loads
 */
export function getCachedAspectRatio(imgSrc: string): number | undefined {
  // In-memory wins: it is this session's measurement, the persisted value is a prior session's
  const cached = imageMetadataCache.get(imgSrc)?.aspectRatio;
  if (cached !== undefined) return cached;
  return getPersistedAspectRatio(imgSrc);
}

/** Whether a stored decoded path points at the file — null marks a key that failed to decode, which matches nothing. */
function storedPathMatchesFile(
  decodedPath: string | null,
  filePath: string
): boolean {
  return decodedPath !== null && decodedPathMatchesFile(decodedPath, filePath);
}

/**
 * Invalidate cache entries for a modified file (#17)
 * Call when vault file is modified to prevent stale aspect ratio
 * @param filePath - Vault-relative path of the modified file
 */
export function invalidateCacheForFile(filePath: string): void {
  // Cache keys are app:// URLs with timestamps, e.g., app://local/<path>?123456
  for (const [key, entry] of imageMetadataCache) {
    if (storedPathMatchesFile(entry.decodedPath, filePath)) {
      imageMetadataCache.delete(key);
    }
  }

  // Hydrate first, or a stale on-disk entry survives and is read back later
  hydratePersistedRatios();
  let removedPersisted = false;
  for (const [key, entry] of persistedRatios) {
    if (storedPathMatchesFile(entry.decodedPath, filePath)) {
      persistedRatios.delete(key);
      removedPersisted = true;
    }
  }
  if (removedPersisted) schedulePersistSave();
}

/**
 * Records the card's cover aspect ratio and marks it as known.
 *
 * The class is what lets CSS collapse a cover whose shape it cannot know yet —
 * reserving space at the fallback ratio would size the cover wrong and resize it
 * on load. Always set the two together: a card left without the class keeps its
 * cover collapsed forever.
 *
 * A string ratio is accepted so a caller with no image to measure can hand over
 * a `var()` reference instead of a literal, keeping the card live as the slider
 * behind it moves. Computed style resolves the substitution, so the JS readers
 * of `--actual-aspect-ratio` see a number either way.
 */
export function setKnownAspectRatio(
  cardEl: HTMLElement,
  ratio: number | string
): void {
  cardEl.style.setProperty('--actual-aspect-ratio', String(ratio));
  cardEl.classList.add('image-ratio-known');
}

/**
 * Apply cached aspect ratio to card immediately
 * Called before image loads to prevent layout flash on re-render
 */
export function applyCachedImageMetadata(
  imgSrc: string,
  cardEl: HTMLElement
): void {
  // A persisted hit reserves space exactly like an in-memory one — the ratio's provenance does not change what CSS needs
  const ratio = getCachedAspectRatio(imgSrc);
  if (ratio === undefined) return;

  // Guard against unmounted elements
  if (!cardEl.isConnected) return;

  setKnownAspectRatio(cardEl, ratio);
  // Don't add image-ready here - wait for actual image load to trigger fade-in
}

/**
 * Core logic for handling image load
 * Caches aspect ratio and triggers layout update
 * Can be called from both addEventListener and JSX onLoad handlers
 *
 * No blob copy of the loaded image is made here: the engine's own cache already re-serves it instantly when navigation returns to it, and on iOS a requestUrl copy is a second full download that queues ahead of the preload (measured).
 *
 * @param imgEl - The image element
 * @param cardEl - The card element
 * @param onLayoutUpdate - Optional callback to trigger layout update (for masonry)
 */
export function handleImageLoad(
  imgEl: HTMLImageElement,
  cardEl: HTMLElement,
  onLayoutUpdate?: (() => void) | null
): void {
  // Guard against null/empty src
  if (!imgEl.src) return;

  // Calculate aspect ratio with validation (always needed for masonry)
  // Require minimum 1px dimensions to catch broken/corrupt images
  const aspectRatio =
    imgEl.naturalWidth >= 1 && imgEl.naturalHeight >= 1
      ? imgEl.naturalHeight / imgEl.naturalWidth
      : undefined;

  // Cache for future re-renders
  if (aspectRatio !== undefined) {
    const src = imgEl.src;
    const decodedPath =
      imageMetadataCache.get(src)?.decodedPath ?? decodeResourcePath(src);
    imageMetadataCache.set(src, { aspectRatio, decodedPath });
    persistAspectRatio(src, aspectRatio);
    // Lock aspect ratio to first successful image (for slideshow contain mode)
    cardEl.dataset.aspectRatioSet = '1';
  }

  // Set actual aspect ratio for masonry contain mode (used when "Fixed cover height" is OFF)
  // Use default ratio for invalid/missing dimensions to prevent layout issues
  setKnownAspectRatio(cardEl, aspectRatio ?? DEFAULT_ASPECT_RATIO);

  // Skip transition when fade is unnecessary: shuffle re-render (.skip-cover-fade)
  // or virtual scroll remount (.skip-image-fade — set inside renderCard before
  // image handlers run, so it's always present by the time this executes).
  if (
    cardEl.closest('.skip-cover-fade') ||
    cardEl.classList.contains('skip-image-fade')
  ) {
    cardEl.classList.add('image-ready');
    if (onLayoutUpdate) {
      onLayoutUpdate();
    }
  } else {
    // Double rAF for truly async loads — ensures browser paints initial opacity:0
    // before triggering the transition to opacity:1
    getOwnerWindow(cardEl).requestAnimationFrame(() => {
      if (!cardEl.isConnected) return;
      getOwnerWindow(cardEl).requestAnimationFrame(() => {
        if (!cardEl.isConnected) return;
        cardEl.classList.add('image-ready');
        if (onLayoutUpdate) {
          onLayoutUpdate();
        }
      });
    });
  }
}

/**
 * Sets up image load event handler for card images (for imperative DOM / Bases)
 * Handles aspect ratio caching and layout updates
 *
 * @param imgEl - The image element
 * @param cardEl - The card element
 * @param onLayoutUpdate - Optional callback to trigger layout update (for masonry)
 * @param onFailed - Optional callback run once the failed image's placeholder is in
 * @returns Cleanup function to remove event listeners
 */
export function setupImageLoadHandler(
  imgEl: HTMLImageElement,
  cardEl: HTMLElement,
  onLayoutUpdate?: () => void,
  onFailed?: () => void
): () => void {
  // Apply cached metadata immediately to prevent flash on re-render
  if (imgEl.src && !cardEl.classList.contains('image-ready')) {
    applyCachedImageMetadata(imgEl.src, cardEl);
  }

  // Handle already-loaded images (skip if already processed via cache).
  // handleImageLoad detects imgEl.complete and skips double-rAF internally.
  if (
    imgEl.complete &&
    imgEl.naturalWidth > 0 &&
    imgEl.naturalHeight > 0 &&
    !cardEl.classList.contains('image-ready')
  ) {
    handleImageLoad(imgEl, cardEl, onLayoutUpdate);
    return () => {};
  }

  // Event handlers for cleanup
  // Guard against double-processing if cache was applied
  const loadHandler = () => {
    if (cardEl.classList.contains('image-ready')) return;
    handleImageLoad(imgEl, cardEl, onLayoutUpdate);
  };
  const errorHandler = () => {
    if (cardEl.classList.contains('image-ready')) return;
    // Ignore spurious errors from src='' when a swipe or slide clears this element before its first image loads
    if (isClearedImageSrc(imgEl)) return;
    const failedSrc = imgEl.src;
    markImageBroken(failedSrc);
    // failedSrc: another handler (e.g. slideshow first-image error in shared-renderer.ts) may already have advanced to the next image
    scheduleAllImagesFailed(imgEl, cardEl, {
      onLayoutUpdate,
      onFailed,
      failedSrc,
    });
  };

  // Add load/error listeners for pending images
  imgEl.addEventListener('load', loadHandler, { once: true });
  imgEl.addEventListener('error', errorHandler, { once: true });

  // Return cleanup function
  return () => {
    imgEl.removeEventListener('load', loadHandler);
    imgEl.removeEventListener('error', errorHandler);
  };
}

/**
 * Setup backdrop image loader with AbortSignal support and multi-image fallback
 * Consolidates backdrop-specific handling from shared-renderer.ts
 *
 * @param imgEl - The backdrop image element
 * @param cardEl - The card element
 * @param imageUrls - Array of image URLs for fallback
 * @param onLayoutUpdate - Optional callback to trigger layout update
 * @param signal - AbortSignal for cleanup
 * @param onFailed - Optional callback run once the failed image's placeholder is in
 */
export function setupBackdropImageLoader(
  imgEl: HTMLImageElement,
  cardEl: HTMLElement,
  imageUrls: string[],
  onLayoutUpdate?: (() => void) | null,
  signal?: AbortSignal,
  onFailed?: () => void
): void {
  // Apply cached metadata immediately (prevents flash on re-render)
  applyCachedImageMetadata(imgEl.src, cardEl);

  // Handle already-loaded images synchronously.
  // handleImageLoad detects imgEl.complete and skips double-rAF internally.
  if (
    imgEl.complete &&
    imgEl.naturalWidth > 0 &&
    imgEl.naturalHeight > 0 &&
    !cardEl.classList.contains('image-ready')
  ) {
    handleImageLoad(imgEl, cardEl, onLayoutUpdate);
    return;
  }

  // Load handler - handleImageLoad has internal double-rAF, just guard abort here
  imgEl.addEventListener(
    'load',
    () => {
      if (signal?.aborted) return;
      handleImageLoad(imgEl, cardEl, onLayoutUpdate);
    },
    { signal }
  );

  // Multi-image fallback
  if (imageUrls.length > 1) {
    let currentIndex = 0;
    const tryNextImage = () => {
      if (signal?.aborted) return;
      markImageBroken(imgEl.src);
      currentIndex++;
      if (currentIndex < imageUrls.length) {
        if (signal?.aborted || !cardEl.isConnected || !imgEl.isConnected)
          return;
        imgEl.removeClass('dynamic-views-hidden');
        imgEl.src = imageUrls[currentIndex];
        return;
      }
      scheduleAllImagesFailed(imgEl, cardEl, {
        signal,
        onLayoutUpdate,
        onFailed,
      });
    };
    imgEl.addEventListener('error', tryNextImage, { signal });
  } else {
    // Single image error handler
    imgEl.addEventListener(
      'error',
      () => {
        if (signal?.aborted) return;
        markImageBroken(imgEl.src);
        scheduleAllImagesFailed(imgEl, cardEl, {
          signal,
          onLayoutUpdate,
          onFailed,
        });
      },
      { signal }
    );
  }
}
