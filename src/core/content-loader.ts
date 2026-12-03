import type { App, TFile } from 'obsidian';
import { VALID_IMAGE_EXTENSIONS } from '../constants';
import {
  isExternalUrl,
  processImagePaths,
  resolveInternalImagePaths,
} from './image';
import { resolveVisualValue } from './visual-value';
import type { PropertyValueItem } from './property-extraction';
import {
  canHoldImageEmbeds,
  extractImageEmbeds,
  withEmbedExtractionDefaults,
  type EmbedExtractionOptions,
  type ResolvedEmbedExtractionOptions,
} from './image-extraction';
import {
  decodeResourcePath,
  decodedPathMatchesFile,
  pathFileNameKey,
} from './image-loader';
import {
  loadNoteContentPreview,
  hasTextPreviewValue,
  type TextPreviewOptions,
} from './text-preview';
import { youtubeRungKey } from './youtube-preview';
import { MAX_MULTI_IMAGES } from './constants';
import { forgetNoteRead } from '../utils/note-read';
import type { ImageOutcome, ViewDefaults } from '../types';

/** An image result beside what an image file event is matched against — the decoded paths of the resource URLs it holds, its reserve's vault images included, and the names its unresolved links point at — both derived once when its load settles, so an invalidation scan never re-derives the cache. */
interface CachedImageResult {
  outcome: ImageOutcome;
  decodedPaths: string[];
  /** The lowercased file name each image link that resolved to no file points at. Such a link holds no URL, so this is how an image created later finds the result it would change. */
  unresolvedLinkNames: string[];
}

/** Keys each module result cache keeps per file. A file shows under one settings combination at a time, and a second covers a view beside it or a setting flipped back; uncapped, every combination ever rendered stayed resident. */
const MAX_CACHED_KEYS_PER_FILE = 2;

/** State a channel derives from its module cache, kept in step with every change to it. */
interface CachedResultIndex<Cached> {
  /** Re-derive one file's share from its cached results as they now stand — undefined once it has none. */
  update(file: TFile, results: ReadonlyMap<string, Cached> | undefined): void;
  /** Drop everything, as the module cache itself is cleared. */
  clear(): void;
}

/** The module-level state behind one kind of load, as the shared skeleton reads it. */
interface ContentChannel<Result, Cached> {
  /** Loads under way, one per file and key, so a second caller joins rather than repeats one. */
  readonly inFlight: Map<TFile, Map<string, Promise<Cached>>>;
  /** Settled results. Module-level, so they survive view instance destruction and back/forward navigation serves content from memory instead of disk. */
  readonly cached: Map<TFile, Map<string, Cached>>;
  /** Per-file count, bumped by every invalidator that names the file. A load whose file's count moved while it ran read pre-invalidation state, so it answers neither its caller's cache nor the module cache. Weak because a delete bumps it and nothing iterates it — a strong key would pin every deleted file. */
  readonly generations: WeakMap<TFile, number>;
  /** Bumped by an invalidation that cannot name the files it reaches. A load that sees it move still answers its caller, but is not promoted. */
  promotionEpoch: number;
  /** The result a caller's cache takes from a load's module cache entry. */
  readonly unwrap: (cached: Cached) => Result;
  /** Derived state told of every write to `cached`, for a channel that keeps any. */
  readonly index?: CachedResultIndex<Cached>;
}

/** Every outcome field at its "nothing found" value — each loader outcome below is this with the field that differs spread over it. */
const EMPTY_IMAGE_OUTCOME: Readonly<ImageOutcome> = {
  images: null,
  reserveImages: null,
  hasImage: false,
  color: null,
  icon: null,
  text: null,
  html: null,
};

/** A link path's last segment, lowercased — the key Obsidian's link resolution looks a file up by, so a created image can make a link resolve only when its own name gives the same key. */
function getLinkPathFileName(linkPath: string): string {
  return linkPath.slice(linkPath.lastIndexOf('/') + 1).toLowerCase();
}

/** A file's image outcome beside the trace its resolution left, which its module cache entry is built from: each link that named no file. */
interface ResolvedImageOutcome {
  outcome: ImageOutcome;
  unresolvedLinkPaths: string[];
}

/** Build an outcome's module cache entry, deriving its match keys now rather than on every invalidation. */
function toCachedImageResult({
  outcome,
  unresolvedLinkPaths,
}: ResolvedImageOutcome): CachedImageResult {
  const urls =
    outcome.images === null
      ? []
      : Array.isArray(outcome.images)
        ? outcome.images
        : [outcome.images];
  // The reserve's vault images too, so an edit to one invalidates the outcome that would refill a slot with it. Its external URLs stay out: they never match a vault event, and an uncapped reserve would fill the index with them.
  const reserveVaultImages = (outcome.reserveImages ?? []).filter(
    (url) => !isExternalUrl(url)
  );
  const decodedPaths: string[] = [];
  for (const url of [...urls, ...reserveVaultImages]) {
    const decodedPath = decodeResourcePath(url);
    if (decodedPath !== null) decodedPaths.push(decodedPath);
  }
  return {
    outcome,
    decodedPaths,
    unresolvedLinkNames: unresolvedLinkPaths.map(getLinkPathFileName),
  };
}

// Two-level keying throughout: the outer key is the TFile, because Obsidian
// mutates `TFile.path` in place on rename and a path key would orphan its entry
// and later serve it to whatever different file occupies the vacated path. The
// inner key carries every setting and value that changes the result. Strong
// Maps rather than WeakMaps because an image edit's invalidation iterates the
// image results and unload clears them all — a WeakMap can do neither.
const textPreviewChannel: ContentChannel<string, string> = {
  inFlight: new Map(),
  cached: new Map(),
  generations: new WeakMap(),
  // Nothing invalidates text previews without naming the file, so this never moves
  promotionEpoch: 0,
  unwrap: (text) => text,
};

/** The files whose cached image results reference each {@link pathFileNameKey} — of a decoded path they hold, or of a name an unresolved link points at — so an image file event visits only the results that can name it. */
const filesByReferencedName = new Map<string, Set<TFile>>();
/** The keys each file is filed under, so re-deriving its share takes it out of the keys it no longer references, and a file with no results is held by neither map. */
const referencedNamesByFile = new Map<TFile, Set<string>>();

const imageResultIndex: CachedResultIndex<CachedImageResult> = {
  update(file, results) {
    const previous = referencedNamesByFile.get(file);
    const current = new Set<string>();
    for (const entry of results?.values() ?? []) {
      for (const decodedPath of entry.decodedPaths) {
        current.add(pathFileNameKey(decodedPath));
      }
      for (const name of entry.unresolvedLinkNames) {
        current.add(pathFileNameKey(name));
      }
    }
    for (const name of previous ?? []) {
      if (current.has(name)) continue;
      const files = filesByReferencedName.get(name);
      files?.delete(file);
      if (files?.size === 0) filesByReferencedName.delete(name);
    }
    for (const name of current) {
      if (previous?.has(name)) continue;
      const files = filesByReferencedName.get(name);
      if (files) files.add(file);
      else filesByReferencedName.set(name, new Set([file]));
    }
    if (current.size > 0) referencedNamesByFile.set(file, current);
    else referencedNamesByFile.delete(file);
  },
  clear() {
    filesByReferencedName.clear();
    referencedNamesByFile.clear();
  },
};

const imageChannel: ContentChannel<ImageOutcome, CachedImageResult> = {
  inFlight: new Map(),
  cached: new Map(),
  generations: new WeakMap(),
  promotionEpoch: 0,
  unwrap: (entry) => entry.outcome,
  index: imageResultIndex,
};

/** A file's invalidation count on one channel — 0 until an invalidator first names it. */
function generationOf(
  generations: WeakMap<TFile, number>,
  file: TFile
): number {
  return generations.get(file) ?? 0;
}

function bumpGeneration(
  generations: WeakMap<TFile, number>,
  file: TFile
): void {
  generations.set(file, generationOf(generations, file) + 1);
}

/** Read a two-level cache, or undefined when either level misses. */
function readNested<T>(
  cache: Map<TFile, Map<string, T>>,
  file: TFile,
  key: string
): T | undefined {
  return cache.get(file)?.get(key);
}

/**
 * Write a two-level cache, creating the inner map on first use. With `maxKeys`, the file's least recently written keys beyond it are dropped.
 *
 * Registrations pass no cap: evicting one would cost a live load its dedup and its promotion.
 */
function writeNested<T>(
  cache: Map<TFile, Map<string, T>>,
  file: TFile,
  key: string,
  value: T,
  maxKeys = Infinity
): void {
  const inner = cache.get(file);
  if (!inner) {
    cache.set(file, new Map([[key, value]]));
    return;
  }
  // Re-inserted rather than overwritten in place, so iteration order stays write order and the oldest key comes first
  inner.delete(key);
  inner.set(key, value);
  for (const oldest of inner.keys()) {
    if (inner.size <= maxKeys) break;
    inner.delete(oldest);
  }
}

/** Drop a two-level entry, and the file's inner map once it empties — a strong
 *  Map never self-cleans, so the outer key has to be released by hand. */
function deleteNested<T>(
  cache: Map<TFile, Map<string, T>>,
  file: TFile,
  key: string
): void {
  const inner = cache.get(file);
  if (!inner) return;
  inner.delete(key);
  if (inner.size === 0) cache.delete(file);
}

/** A loader's answer to a request before any cache is consulted: a result known on the spot, which bypasses every cache, or the key its result is cached under and the load that produces its module cache entry. */
type LoadPlan<Result, Cached> =
  { immediate: Result } | { cacheKey: string; load: () => Promise<Cached> };

/**
 * The one path both loaders take through the caches: caller-cache guard, key, join a load in flight, module-cache hit, register, await, promote, release.
 *
 * `plan` runs only past the caller-cache guard, so a file the batch already resolved costs no key. `load` must not reject — each loader catches and answers with its own empty result.
 */
async function loadThroughCaches<Result, Cached>(
  channel: ContentChannel<Result, Cached>,
  file: TFile,
  callerCache: WeakMap<TFile, Result>,
  plan: () => LoadPlan<Result, Cached>
): Promise<void> {
  // Keyed by file rather than by the composite key: each caller passes its own cache object, so a hit means this batch already resolved the file
  if (callerCache.has(file)) return;

  const planned = plan();
  if ('immediate' in planned) {
    callerCache.set(file, planned.immediate);
    return;
  }
  const { cacheKey, load } = planned;
  const generation = generationOf(channel.generations, file);

  // Another caller is loading this file with the same settings — take its answer, unless an invalidation named the file while it ran
  const inFlight = readNested(channel.inFlight, file, cacheKey);
  if (inFlight) {
    const entry = await inFlight;
    if (generationOf(channel.generations, file) === generation) {
      callerCache.set(file, channel.unwrap(entry));
    }
    return;
  }

  const cached = readNested(channel.cached, file, cacheKey);
  if (cached !== undefined) {
    callerCache.set(file, channel.unwrap(cached));
    return;
  }

  const epoch = channel.promotionEpoch;
  const loadPromise = load();
  writeNested(channel.inFlight, file, cacheKey, loadPromise);
  try {
    const entry = await loadPromise;
    // An invalidation named this file while the load ran, so the result was read from pre-invalidation state. The re-render that change brings loads the file again, and writing here could land on top of that fresher answer.
    if (generationOf(channel.generations, file) !== generation) return;
    callerCache.set(file, channel.unwrap(entry));
    // Promoted only while still the registered load and past no nameless invalidation — otherwise a pre-invalidation result would land in the module cache after the invalidation meant to prevent exactly that
    if (
      channel.promotionEpoch === epoch &&
      readNested(channel.inFlight, file, cacheKey) === loadPromise
    ) {
      writeNested(
        channel.cached,
        file,
        cacheKey,
        entry,
        MAX_CACHED_KEYS_PER_FILE
      );
      channel.index?.update(file, channel.cached.get(file));
    }
  } finally {
    // Only this load's own registration: an invalidation may have dropped it, and a newer load registered under the same key since
    if (readNested(channel.inFlight, file, cacheKey) === loadPromise) {
      deleteNested(channel.inFlight, file, cacheKey);
    }
  }
}

/** Drop every result and in-flight registration on one channel. */
function clearChannel<Result, Cached>(
  channel: ContentChannel<Result, Cached>
): void {
  channel.inFlight.clear();
  channel.cached.clear();
  channel.index?.clear();
}

/** Drop one file's results on one channel, and cut off its loads in flight. */
function invalidateChannelForFile<Result, Cached>(
  channel: ContentChannel<Result, Cached>,
  file: TFile
): void {
  channel.cached.delete(file);
  channel.index?.update(file, undefined);
  // A load already in flight for this file was reading pre-invalidation state. Dropping its registration sends the next caller to a fresh load rather than into it, and the bump stops it writing its result anywhere once it settles.
  channel.inFlight.delete(file);
  bumpGeneration(channel.generations, file);
}

/**
 * Clear in-flight tracking and module caches (call on plugin unload)
 */
export function clearContentCaches(): void {
  clearChannel(textPreviewChannel);
  clearChannel(imageChannel);
}

/**
 * Invalidate module-level caches for a specific file.
 * Call when a vault file is modified or deleted to ensure stale content isn't
 * served, and because a strong Map holds a deleted file alive otherwise.
 */
export function invalidateContentCacheForFile(file: TFile): void {
  // A read in flight began before the change, so a load starting now must read afresh rather than join it
  forgetNoteRead(file);
  invalidateChannelForFile(textPreviewChannel, file);
  invalidateChannelForFile(imageChannel, file);
}

/**
 * Invalidate a file's own cached image results, leaving its text preview alone.
 *
 * For rename: image embeds resolve through `getFirstLinkpathDest(link,
 * sourcePath)`, so a move leaves the surviving entry holding URLs resolved
 * against the old folder. Text previews carry the filename in their cache key
 * wherever it changes the output, so they survive a rename intact and re-reading
 * them off disk would be pure waste in a vault that renames notes constantly.
 */
export function invalidateImageResultsForFile(file: TFile): void {
  invalidateChannelForFile(imageChannel, file);
}

/**
 * Invalidate cached image results that REFERENCE a modified image file.
 *
 * Image results are keyed by the embedding note but store resolved resource
 * URLs with mtime cache-busters. Editing the image file changes neither the
 * note's mtime nor any cache key, so without this value scan the stale URL —
 * and the browser's cached bytes behind it — survive every re-render until an
 * app restart.
 *
 * A note whose link named the image before it existed holds no URL for it, so that entry is matched by the name its unresolved link points at — which is how a created image reaches it.
 */
export function invalidateImageResultsReferencing(filePath: string): void {
  // A load in flight may already hold the pre-edit URL, and its URLs stay unknown until it settles — so every image load started before this call loses promotion. Registration and dedup stay intact: its callers still get the result they awaited, and no other note's load is repeated.
  imageChannel.promotionEpoch++;
  const cachedImageResults = imageChannel.cached;
  if (cachedImageResults.size === 0) return;
  // By name alone, case-insensitively, as Obsidian looks a link up: a same-named image the link would not resolve to over-invalidates, which costs only a re-extract
  const fileName = getLinkPathFileName(filePath);
  // Only a file the index holds under this file's key can hold a match. Copied, since re-deriving a file's share below edits the set.
  const candidates = Array.from(
    filesByReferencedName.get(pathFileNameKey(filePath)) ?? []
  );
  for (const file of candidates) {
    const inner = cachedImageResults.get(file);
    if (!inner) continue;
    for (const [key, entry] of inner) {
      if (
        entry.decodedPaths.some((decodedPath) =>
          decodedPathMatchesFile(decodedPath, filePath)
        ) ||
        entry.unresolvedLinkNames.includes(fileName)
      ) {
        inner.delete(key);
      }
    }
    if (inner.size === 0) cachedImageResults.delete(file);
    imageResultIndex.update(file, cachedImageResults.get(file));
  }
}

/**
 * First item with non-empty text in an image property value list, its text
 * trimmed — the entry that decides whether the list is a color, an icon, an
 * html value, text, or image paths. Its type comes along, so the Bases
 * function that made it decides first.
 *
 * Exported so every caller that has to answer "is this a color?" or "is this
 * an icon?" applies the same first-entry rule instead of re-deriving it.
 */
export function getFirstImageCandidate(
  values: readonly PropertyValueItem[]
): PropertyValueItem | null {
  for (const value of values) {
    const trimmed = value.text.trim();
    if (trimmed.length > 0) return { text: trimmed, type: value.type };
  }
  return null;
}

/**
 * Entry with text preview loading data
 */
export interface TextPreviewEntry {
  file: TFile;
  textPreviewData: unknown;
  fileName?: string;
  titleString?: string;
}

/**
 * Resolve a file's image outcome: a color, an icon, an html value or any text from the first property value, else property images and in-note embeds, with the pictures past the cap as the reserve — beside each property image or embed link path that resolves to no file. Never rejects.
 */
async function resolveImageOutcome(
  file: TFile,
  app: App,
  imagePropertyValues: readonly PropertyValueItem[],
  showFileImages: ViewDefaults['showFileImages'],
  embedOptions: ResolvedEmbedExtractionOptions
): Promise<ResolvedImageOutcome> {
  const path = file.path;
  // Gathered as each stage settles, outside the try, so a load that fails part-way still keeps the traces its earlier stages left
  const unresolvedLinkPaths: string[] = [];
  const withTraces = (outcome: ImageOutcome): ResolvedImageOutcome => ({
    outcome,
    unresolvedLinkPaths,
  });
  try {
    // A color, an icon, an html value or any text in the first slot makes the
    // whole list that stand-in: nothing to resolve, no embeds to read, and no
    // image whose ratio could be measured. Checked ahead of embed extraction in
    // every showFileImages mode — an explicit stand-in outranks whatever the
    // note happens to contain. The Icon property resolves through the same
    // function, so the two properties accept the same values in the same order.
    const visual = resolveVisualValue(
      getFirstImageCandidate(imagePropertyValues)
    );
    switch (visual?.kind) {
      case 'color':
        return withTraces({ ...EMPTY_IMAGE_OUTCOME, color: visual.value });
      case 'icon':
        return withTraces({ ...EMPTY_IMAGE_OUTCOME, icon: visual.value });
      case 'html':
        return withTraces({ ...EMPTY_IMAGE_OUTCOME, html: visual.value });
      case 'text':
        return withTraces({ ...EMPTY_IMAGE_OUTCOME, text: visual.value });
    }
    // An image reference, a link or URL, or a function value with nothing to draw: the whole list goes through the paths below, which can still find an image later in the list

    // A note's `[[cover.png]]` arrives as a link value, so links stay in; an icon() or html() value never names an image path
    const validPaths = imagePropertyValues
      .filter(
        (v) => v.text.length > 0 && v.type !== 'icon' && v.type !== 'html'
      )
      .map((v) => v.text);

    // Process image paths using shared utility (sync - no validation needed)
    const { internalPaths, externalUrls } = processImagePaths(validPaths);

    // Convert internal paths to resource URLs using shared utility
    // External URLs are used directly (browser handles load/error at render time)
    const propertyImages = resolveInternalImagePaths(internalPaths, path, app);
    unresolvedLinkPaths.push(...propertyImages.unresolvedLinkPaths);
    // One slot per picture: a property image listed twice would take two, and the renderer's own dedup then shows fewer
    let validImages: string[] = Array.from(
      new Set([...propertyImages.urls, ...externalUrls])
    );
    // The note's embeds past the cap, which refill a slot whose picture fails
    let embedReserve: string[] = [];

    // Handle embed images based on showFileImages mode. 'never' needs no branch: it uses property images only, which validImages already holds.
    if (showFileImages === 'always') {
      // Pull from properties first, then append in-note embeds
      // Skip parsing if property already has max images
      if (validImages.length < MAX_MULTI_IMAGES) {
        // Only the slots the property images leave, and none taken by an embed repeating one of them
        const embeds = await extractImageEmbeds(
          file,
          app,
          embedOptions,
          MAX_MULTI_IMAGES - validImages.length,
          validImages
        );
        unresolvedLinkPaths.push(...embeds.unresolvedLinkPaths);
        validImages = [...validImages, ...embeds.urls];
        embedReserve = embeds.reserve;
      }
    } else if (showFileImages === 'if-unavailable') {
      // Only use embeds if no valid property images
      if (validImages.length === 0) {
        const embeds = await extractImageEmbeds(
          file,
          app,
          embedOptions,
          MAX_MULTI_IMAGES
        );
        unresolvedLinkPaths.push(...embeds.unresolvedLinkPaths);
        validImages = embeds.urls;
        embedReserve = embeds.reserve;
      }
    }

    if (validImages.length > 0) {
      // Limit images to the multi-image cap to avoid loading excess images
      const limitedImages = validImages.slice(0, MAX_MULTI_IMAGES);
      // The property images past the cap first, then the embeds: the order the slots themselves take them in. With ten or more property images extraction never runs, so the reserve holds property images only.
      const reserveImages = [
        ...validImages.slice(MAX_MULTI_IMAGES),
        ...embedReserve,
      ];
      // Return as array if multiple, string if single
      return withTraces({
        ...EMPTY_IMAGE_OUTCOME,
        images: limitedImages.length > 1 ? limitedImages : limitedImages[0],
        reserveImages: reserveImages.length > 0 ? reserveImages : null,
        hasImage: true,
      });
    } else {
      // No images available
      return withTraces({ ...EMPTY_IMAGE_OUTCOME });
    }
  } catch (error) {
    console.error(`Failed to load image for ${path}:`, error);
    // Return failure result to prevent infinite retry loops
    return withTraces({ ...EMPTY_IMAGE_OUTCOME });
  }
}

/**
 * Loads images for an entry
 * Handles property images, fallback to embeds, and caching
 *
 * @param file - The key every cache here is written under
 * @param showFileImages - When images found in the file itself (self-image, in-note embeds) may be used
 * @param imageCache - Cache to store the resolved outcome (images, color, icon, html or text)
 */
export async function loadImageForEntry(
  file: TFile,
  app: App,
  imagePropertyValues: readonly PropertyValueItem[],
  showFileImages: ViewDefaults['showFileImages'],
  imageCache: WeakMap<TFile, ImageOutcome>,
  embedOptions?: EmbedExtractionOptions
): Promise<void> {
  await loadThroughCaches(imageChannel, file, imageCache, () => {
    // Image files use themselves as card image when no property images exist
    // (gated on showFileImages — "never" suppresses self-image as embed fallback;
    // getResourcePath is synchronous, so neither cache has anything to save)
    if (
      showFileImages !== 'never' &&
      imagePropertyValues.length === 0 &&
      VALID_IMAGE_EXTENSIONS.includes(file.extension?.toLowerCase() ?? '')
    ) {
      return {
        immediate: {
          ...EMPTY_IMAGE_OUTCOME,
          images: app.vault.getResourcePath(file),
          hasImage: true,
        },
      };
    }
    // No property image to resolve and no text that could hold an embed: empty, known without reading the file
    if (imagePropertyValues.length === 0 && !canHoldImageEmbeds(file)) {
      return { immediate: { ...EMPTY_IMAGE_OUTCOME } };
    }

    // Defaults applied before the key, so absent options key the same as the
    // defaults extraction reads them as
    const options = withEmbedExtractionDefaults(embedOptions);
    // Composite key includes all parameters that affect output:
    // - imagePropertyValues: the property images themselves are the primary
    //   output, so a view that points at a different image property — or none —
    //   must not read back the previous view's result. This cache outlives any
    //   single render, so without it, clearing imageProperty leaves the old
    //   images on screen until the app restarts. They also fix how many slots
    //   embeds get, so the embed budget needs no key of its own.
    // - showFileImages: determines whether embeds are extracted
    // - includeYoutube/includeCardLink: which embed types are included
    // - youtubeTargetWidth: as the rung ladder it selects, which changes the resolved URL — two views at different card sizes would otherwise share one wrong result, while the raw width made every card size change miss for every file. Keyed only while YouTube embeds are included: without them the ladder changes nothing, so keying it made a card size change across a rung boundary miss for every file
    const youtubeKey = options.includeYoutube
      ? youtubeRungKey(options.youtubeTargetWidth)
      : '';
    const embedKey = `${options.includeYoutube}|${options.includeCardLink}|${youtubeKey}`;
    // Each value keyed with its type, so `html("red")` and `"red"` never share an outcome. NUL separates the values: a frontmatter string can hold one (YAML `"\0"`), so only a value carrying a NUL, which no editor writes, can make two lists share a key.
    const propertyKey = imagePropertyValues
      .map((v) => `${v.type ?? ''}:${v.text}`)
      .join('\x00');
    return {
      cacheKey: `${propertyKey}|${showFileImages}|${embedKey}`,
      load: async () =>
        toCachedImageResult(
          await resolveImageOutcome(
            file,
            app,
            imagePropertyValues,
            showFileImages,
            options
          )
        ),
    };
  });
}

/** Loads in flight at once for the parallel loaders below — bounds concurrency so a large view does not fire hundreds of reads/network requests in a single tick. */
const LOAD_CONCURRENCY = 32;

/** Longest run of back-to-back loads before the pool gives the event loop a turn. A warm `cachedRead` resolves without leaving the microtask queue, so after a setting change empties the content cache, a view's parsing otherwise runs as one long task: 70–135 ms for 70 notes of 20KB on desktop. */
const LOAD_SLICE_MS = 8;

/** Run `task` over every item with at most `LOAD_CONCURRENCY` in flight. A pool of workers pulls from one shared index, so a slow load holds up only its own worker — fixed batches made every item wait on the slowest one of the batch before it. Each task writes its own result into a cache, so completion order does not matter. */
async function runPooled<T>(
  items: T[],
  task: (item: T) => Promise<void>
): Promise<void> {
  let nextIndex = 0;
  // Start of the current unbroken microtask run; a zero-delay timer clears it, since the timer firing proves the event loop has had a turn
  let sliceStart: number | null = null;
  const worker = async (): Promise<void> => {
    // The index is claimed before the await, so no two workers take one item
    while (nextIndex < items.length) {
      await task(items[nextIndex++]);
      const now = performance.now();
      if (sliceStart === null) {
        sliceStart = now;
        window.setTimeout(() => (sliceStart = null), 0);
      } else if (now - sliceStart >= LOAD_SLICE_MS) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      }
    }
  };
  const workers: Promise<void>[] = [];
  const workerCount = Math.min(LOAD_CONCURRENCY, items.length);
  for (let i = 0; i < workerCount; i++) workers.push(worker());
  await Promise.all(workers);
}

/**
 * Loads images for multiple entries in parallel
 *
 * @param showFileImages - When images found in the file itself (self-image, in-note embeds) may be used
 * @param imageCache - Cache to store the resolved outcome (images, color, icon, html or text)
 */
export async function loadImagesForEntries(
  entries: Array<{
    file: TFile;
    imagePropertyValues: readonly PropertyValueItem[];
  }>,
  app: App,
  showFileImages: ViewDefaults['showFileImages'],
  imageCache: WeakMap<TFile, ImageOutcome>,
  embedOptions?: EmbedExtractionOptions
): Promise<void> {
  await runPooled(entries, (entry) =>
    loadImageForEntry(
      entry.file,
      app,
      entry.imagePropertyValues,
      showFileImages,
      imageCache,
      embedOptions
    )
  );
}

/** Resolve a Markdown note's text preview from its own content — a property value, a non-Markdown file and note content turned off are answered before any load starts. Never rejects. */
async function resolveTextPreview(
  entry: TextPreviewEntry,
  app: App,
  options: TextPreviewOptions
): Promise<string> {
  const { file } = entry;
  try {
    return await loadNoteContentPreview(
      file,
      app,
      options.omitFirstLineInTextPreview,
      entry.fileName,
      entry.titleString
    );
  } catch (error) {
    console.error(`Failed to load text preview for ${file.path}:`, error);
    return '';
  }
}

/**
 * Loads text preview for an entry
 * Handles text preview property, fallback to content, and caching
 *
 * @param entry - The file — also the key every cache here is written under — its text preview property value, and the names its first line is compared against
 * @param textPreviewCache - Cache object to store loaded text previews
 */
export async function loadTextPreviewForEntry(
  entry: TextPreviewEntry,
  app: App,
  options: TextPreviewOptions,
  textPreviewCache: WeakMap<TFile, string>
): Promise<void> {
  await loadThroughCaches(
    textPreviewChannel,
    entry.file,
    textPreviewCache,
    () => {
      // Non-Markdown first, as the load always checked it: a file with no note body previews as nothing even beside a property value
      if (entry.file.extension !== 'md') return { immediate: '' };
      // Known without reading the note, so it costs no key, no load and no module cache entry
      if (hasTextPreviewValue(entry.textPreviewData)) {
        return { immediate: String(entry.textPreviewData).trim() };
      }
      // No property value and no note content to fall back to: empty, known just as surely without reading
      if (!options.showNoteContentIfPropertyUnavailable)
        return { immediate: '' };
      // Composite key includes all parameters that affect output:
      // - showNoteContentIfPropertyUnavailable: determines whether file content is used as fallback
      // - omitFirstLineInTextPreview: affects whether first line is stripped from text preview
      // - fileName/titleString: included when omitFirstLineInTextPreview="ifMatchesTitle" (affects first-line comparison)
      const titleKey =
        options.omitFirstLineInTextPreview === 'ifMatchesTitle'
          ? `|${entry.fileName ?? ''}|${entry.titleString ?? ''}`
          : '';
      return {
        cacheKey: `${options.showNoteContentIfPropertyUnavailable}|${options.omitFirstLineInTextPreview}${titleKey}`,
        load: () => resolveTextPreview(entry, app, options),
      };
    }
  );
}

/**
 * Loads text previews for multiple entries in parallel
 *
 * @param textPreviewCache - Cache object to store loaded text previews
 */
export async function loadTextPreviewsForEntries(
  entries: TextPreviewEntry[],
  app: App,
  options: TextPreviewOptions,
  textPreviewCache: WeakMap<TFile, string>
): Promise<void> {
  await runPooled(entries, (entry) =>
    loadTextPreviewForEntry(entry, app, options, textPreviewCache)
  );
}
