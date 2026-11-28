import { afterTwoFrames } from '../utils/after-two-frames';
import { getOwnerWindow } from '../utils/owner-window';
import { isClearedImageSrc } from './image';

// Pictures and frames that failed since their card last drew. Each draw of a card (a full render, an in-place image change, a virtual-scroll remount) forgets its own through forgetBrokenUrls and so tries every picture again, as native Cards view does (app.js 1.14.2 `w8`).
// Within one draw it is the skip set scrub, Slide, preload and the image viewer read. An img error cannot tell a broken picture from an unreachable host, so neither may outlive the card's next draw.
// Accepted: a card that stays inside the mounted zone keeps its placeholder until it draws again; a genuinely broken picture is requested again on every draw, its cover empty until the error; and forgetting a URL clears it for another card showing it too, whose next Slide or image viewer step retries it, while a card that spliced it out of its own frames keeps it out until its own next draw.
// Plugin load and unload still clear it.
export const brokenImageUrls = new Set<string>();

/** Mark a URL as broken — skipped until its card draws again */
export function markImageBroken(url: string): void {
  brokenImageUrls.add(url);
}

/** Forget the given URLs' failures as their card draws, so the draw tries each one again */
export function forgetBrokenUrls(urls: readonly string[]): void {
  if (brokenImageUrls.size === 0) return;
  for (const url of urls) brokenImageUrls.delete(url);
}

/** Inject placeholder element when all card images fail at runtime */
export function handleAllImagesFailed(cardEl: HTMLElement): void {
  cardEl.classList.add('no-valid-images');

  // Thumbnail: remove .card-thumbnail, inject .card-thumbnail-placeholder
  // Removal (not hiding) ensures :only-child CSS collapse rule in _previews.scss works
  // A null check, NOT `instanceof HTMLElement`: in a popout the module's binding is the MAIN window's constructor, so the test was false for a card built from the popout's own document and the placeholder never went in.
  const thumbEl = cardEl.querySelector<HTMLElement>('.card-thumbnail');
  if (thumbEl) {
    const parent = thumbEl.parentElement;
    thumbEl.remove();
    if (parent) {
      if (!parent.querySelector('.card-thumbnail-placeholder')) {
        parent.createDiv({ cls: 'card-thumbnail-placeholder' });
      }
      // Mirrors the render path's mark for CSS targeting (see shared-renderer.ts)
      // — without it, a placeholder-only previews box stays in flow when
      // there's no text preview beside it, leaving an empty strip where the
      // never-shown placeholder sits. Callers that have the card in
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
  const wrapper = cardEl.querySelector<HTMLElement>('.card-cover-wrapper');
  if (wrapper) {
    wrapper.classList.add('card-cover-wrapper-placeholder');
    // The card-level pair the render path gives an imageless cover. Every cover-present rule keys on has-cover, so leaving it drew the URL button in its over-image style on top of the title once the cover was gone.
    cardEl.classList.remove('has-cover');
    cardEl.classList.add(
      'has-cover-placeholder',
      'has-cover-wrapper-placeholder'
    );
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

/** The options every card image entry point below takes. Every field is a difference between their callers, so each is optional. */
interface CardImageOptions {
  /** Stands the work down once the card is torn down or re-rendered: listeners come off, the first-rows watch ends and a pending failure settle stands down. */
  signal?: AbortSignal;
  /** Relayout once the card has changed shape (masonry). */
  onLayoutUpdate?: (() => void) | null;
  /** Runs once a failed card's placeholder is in, for DOM-derived state the caller owns — the renderer re-derives its structural classes here, which core/ cannot reach. */
  onFailed?: () => void;
}

/** Options for {@link scheduleAllImagesFailed}. */
interface AllImagesFailedOptions extends CardImageOptions {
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
  if (signal?.aborted) return;
  afterTwoFrames(
    getOwnerWindow(cardEl),
    () => {
      if (failedSrc !== undefined && imgEl.src !== failedSrc) return;
      // Hide broken image to prevent placeholder icon
      imgEl.addClass('dynamic-views-hidden');
      handleAllImagesFailed(cardEl);
      onFailed?.();
      // A card an earlier image already measured keeps that image's ratio
      if (!cardEl.dataset.aspectRatioSet) {
        cardEl.classList.add('image-ready');
        // Failed images still need a known ratio, or the cover stays collapsed
        setKnownAspectRatio(cardEl, DEFAULT_ASPECT_RATIO);
        onLayoutUpdate?.();
      }
    },
    {
      isStale: () =>
        !!signal?.aborted || !cardEl.isConnected || !imgEl.isConnected,
    }
  );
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

/** A path's last segment, lowercased — the key the file-name indexes here and content-loader's image-result index file an entry under. A decoded path that matches a file ends in that file's own last segment, whichever separator precedes it, so the file's key finds every entry that can match it. Lowercased so an unresolved link name, which matches case-insensitively, can share it. */
export function pathFileNameKey(path: string): string {
  return path
    .slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
    .toLowerCase();
}

/** One store's keys filed under their decoded path's {@link pathFileNameKey}, so a file event visits only the entries that can match it rather than the whole store. */
class FileNameIndex {
  private readonly keysByName = new Map<string, Set<string>>();

  add(key: string, decodedPath: string | null): void {
    // A key that failed to decode matches no file, so it needs no filing
    if (decodedPath === null) return;
    const name = pathFileNameKey(decodedPath);
    const keys = this.keysByName.get(name);
    if (keys) keys.add(key);
    else this.keysByName.set(name, new Set([key]));
  }

  remove(key: string, decodedPath: string | null): void {
    if (decodedPath === null) return;
    const name = pathFileNameKey(decodedPath);
    const keys = this.keysByName.get(name);
    if (!keys) return;
    keys.delete(key);
    if (keys.size === 0) this.keysByName.delete(name);
  }

  /** Every key whose decoded path can point at the file: a superset the caller confirms with the exact match, and a copy, so the caller can remove keys as it goes. */
  candidates(filePath: string): string[] {
    return Array.from(this.keysByName.get(pathFileNameKey(filePath)) ?? []);
  }

  clear(): void {
    this.keysByName.clear();
  }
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
const imageMetadataIndex = new FileNameIndex();

// Default aspect ratio for failed images to prevent layout issues
export const DEFAULT_ASPECT_RATIO = 0.75; // 4:3 landscape

/** View-container class a full render over cards already on screen sets for two frames — see skipImageFadeForRedraw — under which a loaded picture shows with no fade. */
export const REDRAW_NO_FADE_CLASS = 'dynamic-views-redraw-no-fade';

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
const persistedRatioIndex = new FileNameIndex();
let persistenceIO: AspectRatioPersistenceIO | null = null;
let persistedHydrated = false;
let persistSaveTimer: number | null = null;
/** Set when an unchanged ratio moved up the recency order without arming a save, so the unload flush still writes that order. */
let persistOrderDirty = false;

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
  persistOrderDirty = false;
  persistedRatios.clear();
  persistedRatioIndex.clear();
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
      const decodedPath = decodeResourcePath(key);
      persistedRatios.set(key, { ratio: value, decodedPath });
      persistedRatioIndex.add(key, decodedPath);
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
  // This write carries the current recency order too
  persistOrderDirty = false;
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

/** Write a pending debounced save immediately, or a recency order that moved without arming one — call before the plugin goes away. */
export function flushAspectRatioPersistence(): void {
  if (persistSaveTimer === null && !persistOrderDirty) return;
  if (persistSaveTimer !== null) {
    window.clearTimeout(persistSaveTimer);
    persistSaveTimer = null;
  }
  savePersistedRatios();
}

/** Record a ratio in the persisted store. Hydrates first: saving an un-hydrated store would drop every previously stored entry. */
function persistAspectRatio(imgSrc: string, aspectRatio: number): void {
  if (!persistenceIO) return;
  const key = stripTimestampQuery(imgSrc);
  if (key === null) return;
  hydratePersistedRatios();
  const ratio = Math.round(aspectRatio * 1000) / 1000;
  const stored = persistedRatios.get(key);
  const decodedPath = stored?.decodedPath ?? decodeResourcePath(key);
  // delete + set re-inserts at the end, keeping the Map ordered oldest-first for the cap
  persistedRatios.delete(key);
  persistedRatios.set(key, { ratio, decodedPath });
  if (!stored) persistedRatioIndex.add(key, decodedPath);
  // Every load and remount re-measures a stored ratio, and a full-store write for a move up the recency order alone would follow each quiet period: the order waits for the next real change or the unload flush instead
  if (stored?.ratio === ratio) {
    persistOrderDirty = true;
    return;
  }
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
  for (const key of imageMetadataIndex.candidates(filePath)) {
    const entry = imageMetadataCache.get(key);
    if (entry && storedPathMatchesFile(entry.decodedPath, filePath)) {
      imageMetadataCache.delete(key);
      imageMetadataIndex.remove(key, entry.decodedPath);
    }
  }

  // Hydrate first, or a stale on-disk entry survives and is read back later
  hydratePersistedRatios();
  let removedPersisted = false;
  for (const key of persistedRatioIndex.candidates(filePath)) {
    const entry = persistedRatios.get(key);
    if (entry && storedPathMatchesFile(entry.decodedPath, filePath)) {
      persistedRatios.delete(key);
      persistedRatioIndex.remove(key, entry.decodedPath);
      removedPersisted = true;
    }
  }
  if (removedPersisted) schedulePersistSave();
}

/**
 * Records the card's cover aspect ratio and marks it as known.
 *
 * The class is what lets Masonry's CSS collapse a cover whose shape it cannot know yet — reserving space at the fallback ratio would size the cover wrong and resize it on load. Grid collapses by row: a cover stays collapsed while neither it nor any card in its row has a known shape, then takes the row's tallest; a cover-only card holds the slider instead. Always set the two together: a card left without the class keeps its cover collapsed — for good in Masonry, until a row neighbor's shape is known in Grid.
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

  // No connection guard: Masonry's in-place image change builds the card detached and inserts it after, and the class and variable travel with the element
  setKnownAspectRatio(cardEl, ratio);
  // Don't add image-ready here - wait for actual image load to trigger fade-in
}

/** Records a measured ratio for a src in the in-memory cache and the persisted store. Caches only: the card's own `aspectRatioSet` mark stays with the load path, since it marks a measured load rather than first rows. */
function cacheMeasuredAspectRatio(src: string, aspectRatio: number): void {
  const cached = imageMetadataCache.get(src);
  const decodedPath = cached?.decodedPath ?? decodeResourcePath(src);
  imageMetadataCache.set(src, { aspectRatio, decodedPath });
  if (!cached) imageMetadataIndex.add(src, decodedPath);
  persistAspectRatio(src, aspectRatio);
}

/**
 * Core logic for handling image load
 * Caches aspect ratio and triggers layout update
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
    cacheMeasuredAspectRatio(imgEl.src, aspectRatio);
    // Lock aspect ratio to first successful image (for a multi-image cover in contain mode)
    cardEl.dataset.aspectRatioSet = '1';
  }

  // Set actual aspect ratio for masonry contain mode (used when Trim letterbox bars names Masonry — see isFixedHeightForMasonry)
  // Use default ratio for invalid/missing dimensions to prevent layout issues
  setKnownAspectRatio(cardEl, aspectRatio ?? DEFAULT_ASPECT_RATIO);
  // In the ratio write's own task, as the first-pixels path does, so Grid's row variable lands in the frame the cover opens whenever no mount remeasure is pending (scheduleRowEqualize's bails hand it to that pass); deferred with the fade, whose image-ready no layout rule reads, it opened one cover a frame ahead of its row (measured)
  onLayoutUpdate?.();

  // Skip transition when fade is unnecessary: a redraw of cards already on screen (REDRAW_NO_FADE_CLASS)
  // or virtual scroll remount (.skip-image-fade — set inside renderCard before
  // image handlers run, so it's always present by the time this executes).
  if (
    cardEl.closest(`.${REDRAW_NO_FADE_CLASS}`) ||
    cardEl.classList.contains('skip-image-fade')
  ) {
    cardEl.classList.add('image-ready');
  } else {
    // Double rAF for truly async loads — ensures browser paints initial opacity:0
    // before triggering the transition to opacity:1
    afterTwoFrames(
      getOwnerWindow(cardEl),
      () => {
        cardEl.classList.add('image-ready');
      },
      { isStale: () => !cardEl.isConnected }
    );
  }
}

/** Whether an image finished loading before its handlers were attached, on a card not yet made ready — its load event has already fired, so the caller handles the load directly. */
function isLoadedUnhandled(
  imgEl: HTMLImageElement,
  cardEl: HTMLElement
): boolean {
  return (
    imgEl.complete &&
    imgEl.naturalWidth > 0 &&
    imgEl.naturalHeight > 0 &&
    !cardEl.classList.contains('image-ready')
  );
}

/**
 * Handles a load on a remount whose ratio is already known — cached, or measured at first rows — which needs no measure and no relayout. Returns whether the load was that case.
 *
 * It is still a measured load, so it marks the card as the load path does: a Slide step after it then keeps the card's ratio rather than taking the next frame's.
 */
function handleKnownRatioRemountLoad(
  imgEl: HTMLImageElement,
  cardEl: HTMLElement
): boolean {
  // Not image-ready alone: a remount adds that class before any outcome arrives, so a remount with no known ratio still measures
  if (
    !cardEl.classList.contains('image-ready') ||
    !cardEl.classList.contains('image-ratio-known')
  ) {
    return false;
  }
  // The load path's own test for a measurement, so a picture with no decoded size leaves a later error free to settle the card
  if (imgEl.naturalWidth >= 1 && imgEl.naturalHeight >= 1) {
    cardEl.dataset.aspectRatioSet = '1';
  }
  return true;
}

/** One watched image's wait for its first painted rows: the entry the fast and slow polls both read and mutate. */
interface FirstRowsEntry {
  img: HTMLImageElement;
  card: HTMLElement;
  onLayoutUpdate?: (() => void) | null;
  /** Set when the watch joins a pass already pending, which may come before the next frame: that pass only clears it, so the first check still comes a full interval after the watch starts. */
  skipFirstPass: boolean;
  /** Fast passes this entry has been through — past {@link FIRST_ROWS_SLOW_AFTER_CHECKS} it moves to the slow poll. */
  checks: number;
}

/** First-rows watch state, shared by every window: one fast and one slow timer poll, each running only while its set holds entries. */
interface FirstRowsWatchState {
  fast: Set<FirstRowsEntry>;
  slow: Set<FirstRowsEntry>;
  fastTimer: number | null;
  slowTimer: number | null;
}

/**
 * First-rows watchers: the mechanism behind {@link watchFirstRows}.
 *
 * No event marks an image's first painted rows — `naturalWidth`/`naturalHeight` turn non-zero with them, measured in both Chromium and WebKit. One fast poll and one slow poll serve every watched image in every window, so rendering many slow web images at once still costs a single timer callback per interval, and either poll runs only while some watched image has neither pixels nor a finished load.
 *
 * Timers rather than a frame loop: measured in a desktop popout at 120Hz, a frame loop cost 25–37ms of main-thread time per second, mostly the rendering pipeline each requested frame runs, where a 100ms timer cost ~2ms, within idle noise. A lift at most 100ms late is hidden under the fade.
 *
 * The first check comes a full interval after the watch starts, which replaces the old one-frame deferral. A card built while its picture already streams — a re-render, or a second card sharing the same URL — reports `naturalWidth` at setup (measured), and lifting then would drop the fade on the very frame it was set to `opacity: 0`, popping instead of fading. By a full interval later a visible window has styled the image at `opacity: 0`, so the fade ramps. The watch that starts the poll gets that from the timer itself; a watch that joins a pass already pending skips that pass, which may come before the next frame, and is first checked on the one after. An image that loads before its first check takes the `load` path unchanged.
 *
 * After 300 checks — 30s at 100ms — a watch drops to the 1s poll, so a stalled download costs a tenth of the callbacks. Chromium never aborts a body stalled after its headers (measured: a 200s stall, then pixels at 210s and `load` at 286s, with no `error`), so the early reveal still comes for slow servers.
 *
 * Both polls run on the main window's timers, whichever window owns the cards: a timer scheduled on a popout window is destroyed, silently, the moment that window closes (docs/patterns/popout-window-safety.md).
 *
 * Entries are keyed on the element, not on its `src`: `tryNextImage` and the Slide recovery path both rewrite `src` inside the `error` task, and the next frame reads `complete` false again (measured), so the watch simply continues onto the next source with no special-case code.
 *
 * A card carrying `image-ready` without `image-ratio-known` stays watched — a Masonry virtual-scroll remount or a Grid remount adds `image-ready` at mount, behind `skip-image-fade`, before any outcome arrives. The watch gives a streaming remount its ratio at first rows, where `image-has-pixels` is inert, and caches it; the `load` handler measures one that arrives whole.
 *
 * A hover scrub during the first picture's download moves the watched element onto the scrubbed-to `src`. The watch can then write that frame's ratio at first rows, and `load` later writes whichever `src` loads first on the element, exactly as the load path already did — two relayouts at most, in Masonry contain only, and only for a slow frame streaming visibly: a vault frame, or an external scrub frame, which now streams into an emptied element too rather than arriving whole behind `scrub-loading`.
 */
const firstRowsWatch: FirstRowsWatchState = {
  fast: new Set(),
  slow: new Set(),
  fastTimer: null,
  slowTimer: null,
};

/** Fast poll interval — see {@link firstRowsWatch} for why a timer rather than a frame loop. */
const FIRST_ROWS_POLL_MS = 100;
/** Fast checks an entry gets before it moves to the slow poll — 30 seconds at {@link FIRST_ROWS_POLL_MS}. */
const FIRST_ROWS_SLOW_AFTER_CHECKS = 300;
/** Poll interval for slow entries. */
const FIRST_ROWS_SLOW_POLL_MS = 1000;

/** Drops a stale entry, or lifts the fade and the known ratio once the image's first rows are in. Shared by the fast and slow polls. Returns whether the entry should be dropped from whichever set holds it. */
function checkFirstRowsEntry(entry: FirstRowsEntry): boolean {
  const { img, card, onLayoutUpdate } = entry;
  // The load/error handlers own a card past any of these — no reason left to keep watching it
  if (
    !card.isConnected ||
    !img.isConnected ||
    card.classList.contains('image-has-pixels') ||
    (card.classList.contains('image-ready') &&
      card.classList.contains('image-ratio-known')) ||
    img.complete
  ) {
    return true;
  }
  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
    card.classList.add('image-has-pixels');
    // A remount can carry image-ready with no ratio yet: the watch gives a streaming one its ratio at first rows, and caches it, and the load handler handles one that arrives whole
    if (!card.classList.contains('image-ratio-known')) {
      const aspectRatio = img.naturalHeight / img.naturalWidth;
      cacheMeasuredAspectRatio(img.src, aspectRatio);
      setKnownAspectRatio(card, aspectRatio);
      onLayoutUpdate?.();
    }
    return true;
  }
  return false;
}

/** Checks every fast entry once, 100ms out, moving entries to the slow poll or dropping them as {@link checkFirstRowsEntry} decides, then reschedules itself while entries remain. Main-window timer — see {@link firstRowsWatch}. */
function tickFirstRowsFastPoll(): void {
  // One pending pass serves every entry: a watch started while it is pending joins it rather than scheduling a second timer
  if (firstRowsWatch.fastTimer !== null) return;
  firstRowsWatch.fastTimer = window.setTimeout(() => {
    firstRowsWatch.fastTimer = null;
    // A snapshot, so a watch started from inside this pass waits a full interval for its first check rather than being checked in the same pass
    for (const entry of Array.from(firstRowsWatch.fast)) {
      // Stopped by a cleanup that ran earlier in this same pass
      if (!firstRowsWatch.fast.has(entry)) continue;
      if (entry.skipFirstPass) {
        entry.skipFirstPass = false;
        continue;
      }
      entry.checks++;
      if (entry.checks > FIRST_ROWS_SLOW_AFTER_CHECKS) {
        firstRowsWatch.fast.delete(entry);
        firstRowsWatch.slow.add(entry);
        tickFirstRowsSlowPoll();
        continue;
      }
      if (checkFirstRowsEntry(entry)) firstRowsWatch.fast.delete(entry);
    }
    if (firstRowsWatch.fast.size > 0) tickFirstRowsFastPoll();
  }, FIRST_ROWS_POLL_MS);
}

/** Polls every slow entry once a second, stopping once none remain. Main-window timer, like the fast poll — see {@link firstRowsWatch}. */
function tickFirstRowsSlowPoll(): void {
  if (firstRowsWatch.slowTimer !== null) return;
  firstRowsWatch.slowTimer = window.setTimeout(() => {
    firstRowsWatch.slowTimer = null;
    for (const entry of firstRowsWatch.slow) {
      if (checkFirstRowsEntry(entry)) firstRowsWatch.slow.delete(entry);
    }
    if (firstRowsWatch.slow.size > 0) tickFirstRowsSlowPoll();
  }, FIRST_ROWS_SLOW_POLL_MS);
}

/**
 * Starts watching `imgEl` for its first painted rows, lifting `cardEl`'s fade and known aspect ratio the moment they arrive. See {@link firstRowsWatch} for the mechanism.
 *
 * Returns a cleanup that drops the entry from whichever set holds it, which both loaders run when their signal aborts.
 */
function watchFirstRows(
  imgEl: HTMLImageElement,
  cardEl: HTMLElement,
  onLayoutUpdate?: (() => void) | null
): () => void {
  const entry: FirstRowsEntry = {
    img: imgEl,
    card: cardEl,
    onLayoutUpdate,
    skipFirstPass: firstRowsWatch.fastTimer !== null,
    checks: 0,
  };
  firstRowsWatch.fast.add(entry);
  tickFirstRowsFastPoll();
  return () => {
    firstRowsWatch.fast.delete(entry);
    firstRowsWatch.slow.delete(entry);
    // A cleanup that empties a set stops that poll outright rather than leaving an already-scheduled timer to tick once more against nothing.
    if (firstRowsWatch.fast.size === 0 && firstRowsWatch.fastTimer !== null) {
      window.clearTimeout(firstRowsWatch.fastTimer);
      firstRowsWatch.fastTimer = null;
    }
    if (firstRowsWatch.slow.size === 0 && firstRowsWatch.slowTimer !== null) {
      window.clearTimeout(firstRowsWatch.slowTimer);
      firstRowsWatch.slowTimer = null;
    }
  };
}

/** Options for {@link setupImageLoadHandler}. */
interface ImageLoadHandlerOptions extends CardImageOptions {
  /** A multi-frame surface, whose own recovery settles the placeholder once its last frame fails, the first frame's own failure included. The handler then only marks the URL: the frame on screen can fail while a Slide or swipe takes it off, and that recovery leaves the failed src on the element on purpose, so the failedSrc stand-down would not fire and the placeholder would replace a live frame. */
  framesSettleOwnFailure?: boolean;
}

/**
 * Sets up image load event handler for card images
 * Handles aspect ratio caching and layout updates
 *
 * @param imgEl - The image element
 * @param cardEl - The card element
 * @param options - The render's `signal`, the layout and failure hooks, and `framesSettleOwnFailure` for a multi-frame surface that settles its own failure
 */
export function setupImageLoadHandler(
  imgEl: HTMLImageElement,
  cardEl: HTMLElement,
  options: ImageLoadHandlerOptions = {}
): void {
  const {
    signal,
    onLayoutUpdate,
    onFailed,
    framesSettleOwnFailure = false,
  } = options;
  // Apply cached metadata immediately to prevent flash on re-render
  if (imgEl.src && !cardEl.classList.contains('image-ready')) {
    applyCachedImageMetadata(imgEl.src, cardEl);
  }

  // Handle already-loaded images (skip if already processed via cache)
  if (isLoadedUnhandled(imgEl, cardEl)) {
    handleImageLoad(imgEl, cardEl, onLayoutUpdate);
    return;
  }

  // Guard against double-processing if cache was applied
  const loadHandler = () => {
    if (handleKnownRatioRemountLoad(imgEl, cardEl)) return;
    handleImageLoad(imgEl, cardEl, onLayoutUpdate);
  };
  const errorHandler = () => {
    // A measured load, not image-ready: a remount adds that class before any outcome arrives, which would drop its failure unmarked and unsettled
    if (cardEl.dataset.aspectRatioSet) return;
    // Ignore spurious errors from src='' when a swipe or slide clears this element before its first image loads
    if (isClearedImageSrc(imgEl)) return;
    const failedSrc = imgEl.src;
    markImageBroken(failedSrc);
    // The surface's own recovery settles the placeholder once its last frame fails
    if (framesSettleOwnFailure) return;
    // failedSrc: another handler (e.g. the Slide navigator's first-frame watch in multi-image/slide.ts) may already have advanced to the next image
    scheduleAllImagesFailed(imgEl, cardEl, {
      signal,
      onLayoutUpdate,
      onFailed,
      failedSrc,
    });
  };

  // Add load/error listeners for pending images
  imgEl.addEventListener('load', loadHandler, { once: true, signal });
  imgEl.addEventListener('error', errorHandler, { once: true, signal });

  const stopWatch = watchFirstRows(imgEl, cardEl, onLayoutUpdate);
  signal?.addEventListener('abort', stopWatch, { once: true });
}

/** Options for {@link setupSequentialFallback}. */
interface SequentialFallbackOptions extends CardImageOptions {
  /** Gives the element the set entry it falls back to. */
  show: (raw: string) => void;
}

/**
 * Falls back through a card's image set on one element, one entry per `error`, starting from entry 0, which the caller has already shown, and settles the card once the last entry has failed.
 *
 * A failure is marked by its set entry, the key every reader of `brokenImageUrls` looks up, never by the element's `src`: the getter reads it back in serialized form, which an entry with a space or non-ASCII need not match.
 */
export function setupSequentialFallback(
  imgEl: HTMLImageElement,
  cardEl: HTMLElement,
  imageUrls: readonly string[],
  options: SequentialFallbackOptions
): void {
  const { signal, onLayoutUpdate, onFailed, show } = options;
  let currentIndex = 0;
  const tryNextImage = () => {
    if (signal?.aborted) return;
    // A cleared src fires error too, and is no failed load
    if (isClearedImageSrc(imgEl)) return;
    markImageBroken(imageUrls[currentIndex]);
    currentIndex++;
    if (currentIndex < imageUrls.length) {
      // The element sits inside its card, so this stands down for an unmounted card too
      if (!imgEl.isConnected) return;
      show(imageUrls[currentIndex]);
      return;
    }
    scheduleAllImagesFailed(imgEl, cardEl, {
      signal,
      onLayoutUpdate,
      onFailed,
    });
  };
  imgEl.addEventListener('error', tryNextImage, { signal });
}

/**
 * Setup backdrop image loader with AbortSignal support and multi-image fallback
 *
 * @param imgEl - The backdrop image element
 * @param cardEl - The card element
 * @param imageUrls - Array of image URLs for fallback
 * @param options - The render's `signal`, and the layout and failure hooks
 */
export function setupBackdropImageLoader(
  imgEl: HTMLImageElement,
  cardEl: HTMLElement,
  imageUrls: string[],
  options: CardImageOptions = {}
): void {
  const { signal, onLayoutUpdate, onFailed } = options;
  // Apply cached metadata immediately (prevents flash on re-render)
  applyCachedImageMetadata(imgEl.src, cardEl);

  // Handle already-loaded images synchronously
  if (isLoadedUnhandled(imgEl, cardEl)) {
    handleImageLoad(imgEl, cardEl, onLayoutUpdate);
    return;
  }

  // Load handler - handleImageLoad has internal double-rAF, just guard abort here
  imgEl.addEventListener(
    'load',
    () => {
      if (signal?.aborted) return;
      // The cover handler's remount guard, so a remounted poster or backdrop whose ratio is known neither re-persists it nor relays out
      if (handleKnownRatioRemountLoad(imgEl, cardEl)) return;
      handleImageLoad(imgEl, cardEl, onLayoutUpdate);
    },
    { signal }
  );

  // A lone image is a set of one, which settles on its first error
  setupSequentialFallback(imgEl, cardEl, imageUrls, {
    signal,
    onLayoutUpdate,
    onFailed,
    show: (raw) => {
      imgEl.removeClass('dynamic-views-hidden');
      imgEl.src = raw;
    },
  });

  const stopWatch = watchFirstRows(imgEl, cardEl, onLayoutUpdate);
  signal?.addEventListener('abort', stopWatch, { once: true });
}
