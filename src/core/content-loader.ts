import type { App, TFile } from 'obsidian';
import { VALID_IMAGE_EXTENSIONS } from '../constants';
import { isCssColor } from './css-color';
import { resolveEmojiValue } from '../utils/emoji-value';
import { resolveLucideIconName } from '../utils/icon-name';
import { processImagePaths, resolveInternalImagePaths } from './image';
import {
  extractImageEmbeds,
  withEmbedExtractionDefaults,
  type EmbedExtractionOptions,
  type ResolvedEmbedExtractionOptions,
} from './image-extraction';
import { decodeResourcePath, decodedPathMatchesFile } from './image-loader';
import {
  loadNotePreview,
  hasTextPreviewValue,
  type TextPreviewOptions,
} from './text-preview';
import { MAX_MULTI_IMAGES } from './constants';
import type { ImageOutcome } from '../types';

// Two-level keying throughout: the outer key is the TFile, because Obsidian
// mutates `TFile.path` in place on rename and a path key would orphan its entry
// and later serve it to whatever different file occupies the vacated path. The
// inner key carries every setting and value that changes the result. Strong
// Maps rather than WeakMaps because an image edit's invalidation iterates the
// image results and unload clears them all — a WeakMap can do neither.
const inFlightTextPreviews = new Map<TFile, Map<string, Promise<string>>>();

const inFlightImages = new Map<TFile, Map<string, Promise<ImageOutcome>>>();

/** An image result beside the decoded paths of the resource URLs it holds — decoded once at insertion, so an image edit's invalidation scan never re-decodes the cache. */
interface CachedImageResult {
  outcome: ImageOutcome;
  decodedPaths: string[];
}

// Module-level result caches survive view instance destruction, so
// back/forward navigation serves content from memory instead of disk.
const cachedTextPreviews = new Map<TFile, Map<string, string>>();
const cachedImageResults = new Map<TFile, Map<string, CachedImageResult>>();

/** Keys each module result cache keeps per file. A file shows under one settings combination at a time, and a second covers a view beside it or a setting flipped back; uncapped, every combination ever rendered stayed resident. */
const MAX_CACHED_KEYS_PER_FILE = 2;

/** The module-level state behind one kind of load, as the shared skeleton reads it. */
interface ContentChannel<Result, Cached> {
  /** Loads under way, one per file and key, so a second caller joins rather than repeats one. */
  readonly inFlight: Map<TFile, Map<string, Promise<Result>>>;
  readonly cached: Map<TFile, Map<string, Cached>>;
  /** Per-file count, bumped by every invalidator that names the file. A load whose file's count moved while it ran read pre-invalidation state, so it answers neither its caller's cache nor the module cache. Weak because a delete bumps it and nothing iterates it — a strong key would pin every deleted file. */
  readonly generations: WeakMap<TFile, number>;
  /** Bumped by an invalidation that cannot name the files it reaches. A load that sees it move still answers its caller, but is not promoted. */
  promotionEpoch: number;
  readonly unwrap: (cached: Cached) => Result;
  readonly wrap: (result: Result) => Cached;
}

/** Every outcome field at its "nothing found" value — each loader outcome below is this with the field that differs spread over it. */
const EMPTY_IMAGE_OUTCOME: Readonly<ImageOutcome> = {
  images: null,
  hasImage: false,
  color: null,
  icon: null,
  emoji: null,
};

/** Wrap an outcome for the module cache, decoding its resource paths now rather than on every invalidation. */
function toCachedImageResult(outcome: ImageOutcome): CachedImageResult {
  const urls =
    outcome.images === null
      ? []
      : Array.isArray(outcome.images)
        ? outcome.images
        : [outcome.images];
  const decodedPaths: string[] = [];
  for (const url of urls) {
    const decodedPath = decodeResourcePath(url);
    if (decodedPath !== null) decodedPaths.push(decodedPath);
  }
  return { outcome, decodedPaths };
}

const textPreviewChannel: ContentChannel<string, string> = {
  inFlight: inFlightTextPreviews,
  cached: cachedTextPreviews,
  generations: new WeakMap(),
  // Nothing invalidates text previews without naming the file, so this never moves
  promotionEpoch: 0,
  unwrap: (text) => text,
  wrap: (text) => text,
};

const imageChannel: ContentChannel<ImageOutcome, CachedImageResult> = {
  inFlight: inFlightImages,
  cached: cachedImageResults,
  generations: new WeakMap(),
  promotionEpoch: 0,
  unwrap: (entry) => entry.outcome,
  wrap: toCachedImageResult,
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

/** A loader's answer to a request before any cache is consulted: a result known on the spot, which bypasses every cache, or the key its result is cached under and the load that produces it. */
type LoadPlan<Result> =
  { immediate: Result } | { cacheKey: string; load: () => Promise<Result> };

/**
 * The one path both loaders take through the caches: caller-cache guard, key, join a load in flight, module-cache hit, register, await, promote, release.
 *
 * `plan` runs only past the caller-cache guard, so a file the batch already resolved costs no key. `load` must not reject — each loader catches and answers with its own empty result.
 */
async function loadThroughCaches<Result, Cached>(
  channel: ContentChannel<Result, Cached>,
  file: TFile,
  callerCache: WeakMap<TFile, Result>,
  plan: () => LoadPlan<Result>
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
    const result = await inFlight;
    if (generationOf(channel.generations, file) === generation) {
      callerCache.set(file, result);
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
    const result = await loadPromise;
    // An invalidation named this file while the load ran, so the result was read from pre-invalidation state. The re-render that change brings loads the file again, and writing here could land on top of that fresher answer.
    if (generationOf(channel.generations, file) !== generation) return;
    callerCache.set(file, result);
    // Promoted only while still the registered load and past no nameless invalidation — otherwise a pre-invalidation result would land in the module cache after the invalidation meant to prevent exactly that
    if (
      channel.promotionEpoch === epoch &&
      readNested(channel.inFlight, file, cacheKey) === loadPromise
    ) {
      writeNested(
        channel.cached,
        file,
        cacheKey,
        channel.wrap(result),
        MAX_CACHED_KEYS_PER_FILE
      );
    }
  } finally {
    // Only this load's own registration: an invalidation may have dropped it, and a newer load registered under the same key since
    if (readNested(channel.inFlight, file, cacheKey) === loadPromise) {
      deleteNested(channel.inFlight, file, cacheKey);
    }
  }
}

/**
 * Clear in-flight tracking and module caches (call on plugin unload)
 */
export function clearContentCaches(): void {
  inFlightTextPreviews.clear();
  inFlightImages.clear();
  cachedTextPreviews.clear();
  cachedImageResults.clear();
}

/**
 * Invalidate module-level caches for a specific file.
 * Call when a vault file is modified or deleted to ensure stale content isn't
 * served, and because a strong Map holds a deleted file alive otherwise.
 */
export function invalidateContentCacheForFile(file: TFile): void {
  cachedTextPreviews.delete(file);
  cachedImageResults.delete(file);
  // A load already in flight for this file was reading pre-invalidation state.
  // Dropping its registration sends the next caller to a fresh load rather than
  // into it, and the bump stops it writing its result anywhere once it settles.
  inFlightTextPreviews.delete(file);
  inFlightImages.delete(file);
  bumpGeneration(textPreviewChannel.generations, file);
  bumpGeneration(imageChannel.generations, file);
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
  cachedImageResults.delete(file);
  inFlightImages.delete(file);
  bumpGeneration(imageChannel.generations, file);
}

/**
 * Invalidate cached image results that REFERENCE a modified image file.
 *
 * Image results are keyed by the embedding note but store resolved resource
 * URLs with mtime cache-busters. Editing the image file changes neither the
 * note's mtime nor any cache key, so without this value scan the stale URL —
 * and the browser's cached bytes behind it — survive every re-render until an
 * app restart.
 */
export function invalidateImageResultsReferencing(filePath: string): void {
  // A load in flight may already hold the pre-edit URL, and its URLs stay unknown until it settles — so every image load started before this call loses promotion. Registration and dedup stay intact: its callers still get the result they awaited, and no other note's load is repeated.
  imageChannel.promotionEpoch++;
  if (cachedImageResults.size === 0) return;
  for (const [file, inner] of cachedImageResults) {
    for (const [key, entry] of inner) {
      if (
        entry.decodedPaths.some((decodedPath) =>
          decodedPathMatchesFile(decodedPath, filePath)
        )
      ) {
        inner.delete(key);
      }
    }
    if (inner.size === 0) cachedImageResults.delete(file);
  }
}

/**
 * First non-empty string in an image property value list — the entry that
 * decides whether the list is a colour, an icon name, or image paths.
 *
 * Exported so every caller that has to answer "is this a colour?" or "is this
 * an icon?" applies the same first-entry rule instead of re-deriving it.
 */
export function getFirstImageCandidate(values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (trimmed.length > 0) return trimmed;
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

/** Resolve a file's image outcome: colour, icon or emoji from the first property value, else property images and in-note embeds. Never rejects. */
async function resolveImageOutcome(
  file: TFile,
  app: App,
  imagePropertyValues: unknown[],
  showFileImages: 'always' | 'if-unavailable' | 'never',
  embedOptions: ResolvedEmbedExtractionOptions
): Promise<ImageOutcome> {
  const path = file.path;
  try {
    // A colour in the first slot makes the whole list a colour: nothing to
    // resolve, no embeds to read, and no image whose ratio could be measured.
    // Checked ahead of embed extraction in every showFileImages mode — an
    // explicit colour outranks whatever the note happens to contain.
    const firstCandidate = getFirstImageCandidate(imagePropertyValues);
    if (isCssColor(firstCandidate)) {
      return { ...EMPTY_IMAGE_OUTCOME, color: firstCandidate };
    }

    // Tested after the colour, never before: Lucide gains names steadily, so
    // the overlap with CSS colour keywords only grows, and colour-first means
    // a future addition can never change what an existing card already
    // renders. `lucide-<name>` is the escape hatch for a value that is both —
    // no colour syntax carries that prefix, so the colour test cannot claim it.
    const iconName = resolveLucideIconName(firstCandidate);
    if (iconName) {
      return { ...EMPTY_IMAGE_OUTCOME, icon: iconName };
    }

    // Last of the three non-path outcomes. Order against the icon test is free
    // for everything Obsidian ships — `getIconIds()` returns Lucide keys plus
    // the built-in set and neither block contains a non-ASCII key — but
    // `addIcon` stores ids verbatim with no sanitising, so a plugin could
    // register an emoji id and win it here. Pathological, and not coded around.
    const emoji = resolveEmojiValue(firstCandidate);
    if (emoji) {
      return { ...EMPTY_IMAGE_OUTCOME, emoji };
    }

    // Filter to only valid string paths before processing
    const validPaths = imagePropertyValues.filter(
      (v): v is string => typeof v === 'string' && v.length > 0
    );

    // Process image paths using shared utility (sync - no validation needed)
    const { internalPaths, externalUrls } = processImagePaths(validPaths);

    // Convert internal paths to resource URLs using shared utility
    // External URLs are used directly (browser handles load/error at render time)
    let validImages: string[] = [
      ...resolveInternalImagePaths(internalPaths, path, app),
      ...externalUrls,
    ];

    // Handle embed images based on showFileImages mode. 'never' needs no branch: it uses property images only, which validImages already holds.
    if (showFileImages === 'always') {
      // Pull from properties first, then append in-note embeds
      // Skip parsing if property already has max images
      if (validImages.length < MAX_MULTI_IMAGES) {
        // Only the slots the property images leave, which also bounds the YouTube probes extraction starts
        const embedImages = await extractImageEmbeds(
          file,
          app,
          embedOptions,
          MAX_MULTI_IMAGES - validImages.length
        );
        validImages = [...validImages, ...embedImages];
      }
    } else if (showFileImages === 'if-unavailable') {
      // Only use embeds if no valid property images
      if (validImages.length === 0) {
        validImages = await extractImageEmbeds(file, app, embedOptions);
      }
    }

    if (validImages.length > 0) {
      // Limit images to slideshow max to avoid loading excess images
      const limitedImages = validImages.slice(0, MAX_MULTI_IMAGES);
      // Return as array if multiple, string if single
      return {
        ...EMPTY_IMAGE_OUTCOME,
        images: limitedImages.length > 1 ? limitedImages : limitedImages[0],
        hasImage: true,
      };
    } else {
      // No images available
      return { ...EMPTY_IMAGE_OUTCOME };
    }
  } catch (error) {
    console.error(`Failed to load image for ${path}:`, error);
    // Return failure result to prevent infinite retry loops
    return { ...EMPTY_IMAGE_OUTCOME };
  }
}

/**
 * Loads images for an entry
 * Handles property images, fallback to embeds, and caching
 *
 * @param file - TFile object — also the key every cache here is written under
 * @param app - Obsidian app instance
 * @param imagePropertyValues - Array of image property values
 * @param showFileImages - When images found in the file itself (self-image, in-note embeds) may be used
 * @param imageCache - Cache to store the resolved outcome (images, colour, icon or emoji)
 * @param embedOptions - Options for embed extraction (YouTube, cardlink)
 */
export async function loadImageForEntry(
  file: TFile,
  app: App,
  imagePropertyValues: unknown[],
  showFileImages: 'always' | 'if-unavailable' | 'never',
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
    // - youtubeTargetWidth: selects the YouTube rung, so it changes the resolved
    //   URL — without it two views at different card sizes share one wrong result
    const embedKey = `${options.includeYoutube}|${options.includeCardLink}|${options.youtubeTargetWidth ?? 'max'}`;
    // NUL separates the values: it cannot occur in a frontmatter string, so no
    // two distinct value lists can collapse onto one key the way they would
    // with a space separator.
    const propertyKey = imagePropertyValues.map((v) => String(v)).join('\x00');
    return {
      cacheKey: `${propertyKey}|${showFileImages}|${embedKey}`,
      load: () =>
        resolveImageOutcome(
          file,
          app,
          imagePropertyValues,
          showFileImages,
          options
        ),
    };
  });
}

/** Loads in flight at once for the parallel loaders below — bounds concurrency so a large view does not fire hundreds of reads/network requests in a single tick. */
const LOAD_CONCURRENCY = 32;

/** Run `task` over every item with at most `LOAD_CONCURRENCY` in flight. A pool of workers pulls from one shared index, so a slow load holds up only its own worker — fixed batches made every item wait on the slowest one of the batch before it. Each task writes its own result into a cache, so completion order does not matter. */
async function runPooled<T>(
  items: T[],
  task: (item: T) => Promise<void>
): Promise<void> {
  let nextIndex = 0;
  const worker = async (): Promise<void> => {
    // The index is claimed before the await, so no two workers take one item
    while (nextIndex < items.length) {
      await task(items[nextIndex++]);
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
 * @param entries - Array of entries with file and imagePropertyValues
 * @param showFileImages - When images found in the file itself (self-image, in-note embeds) may be used
 * @param app - Obsidian app instance
 * @param imageCache - Cache to store the resolved outcome (images, colour, icon or emoji)
 * @param embedOptions - Options for embed extraction (YouTube, cardlink)
 */
export async function loadImagesForEntries(
  entries: Array<{
    file: TFile;
    imagePropertyValues: unknown[];
  }>,
  showFileImages: 'always' | 'if-unavailable' | 'never',
  app: App,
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

/** Resolve a file's text preview: the property value, else the note's own content. Never rejects. */
async function resolveTextPreview(
  entry: TextPreviewEntry,
  app: App,
  options: TextPreviewOptions
): Promise<string> {
  const { file } = entry;
  try {
    if (file.extension !== 'md') return '';
    return await loadNotePreview(
      file,
      app,
      entry.textPreviewData,
      options,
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
 * @param app - Obsidian app instance
 * @param options - How the text preview is read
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
      // Composite key includes all parameters that affect output:
      // - showNoteContent: determines whether file content is used as fallback
      // - omitFirstLine: affects whether first line is stripped from text preview
      // - textPreviewValue: the text preview property's own value ('' when absent)
      //   — not just whether one is present, so switching between two properties
      //   that both hold values resolves to two different cache entries
      // - fileName/titleString: included when omitFirstLine="ifMatchesTitle" (affects first-line comparison)
      // - preserveHeadings/preserveNewlines: affect how text is stripped/normalized
      const textPreviewValue = hasTextPreviewValue(entry.textPreviewData)
        ? String(entry.textPreviewData).trim()
        : '';
      const titleKey =
        options.omitFirstLine === 'ifMatchesTitle'
          ? `|${entry.fileName ?? ''}|${entry.titleString ?? ''}`
          : '';
      // NUL brackets the preview value: it cannot occur in a frontmatter string, so
      // an arbitrary value can never bleed into an adjacent `|`-delimited segment —
      // matching the image key's own NUL-separated list above.
      return {
        cacheKey: `${options.showNoteContent}|${options.omitFirstLine}|\x00${textPreviewValue}\x00${titleKey}|${options.preserveHeadings ?? false}|${options.preserveNewlines ?? false}`,
        load: () => resolveTextPreview(entry, app, options),
      };
    }
  );
}

/**
 * Loads text previews for multiple entries in parallel
 *
 * @param entries - Array of entries with file and textPreviewData
 * @param app - Obsidian app instance
 * @param options - How every entry's text preview is read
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
