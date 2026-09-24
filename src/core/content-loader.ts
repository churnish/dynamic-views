import type { App, TFile } from 'obsidian';
import { VALID_IMAGE_EXTENSIONS } from '../constants';
import { isCssColor } from './css-color';
import { resolveEmojiValue } from '../utils/emoji-value';
import { resolveLucideIconName } from '../utils/icon-name';
import { processImagePaths, resolveInternalImagePaths } from './image';
import { extractImageEmbeds } from './image-extraction';
import { decodeResourcePath, decodedPathMatchesFile } from './image-loader';
import { loadNotePreview, hasTextPreviewValue } from './text-preview';
import { MAX_MULTI_IMAGES } from './constants';
import type { ImageOutcome } from '../types';

// Two-level keying throughout: the outer key is the TFile, because Obsidian
// mutates `TFile.path` in place on rename and a path key would orphan its entry
// and later serve it to whatever different file occupies the vacated path. The
// inner key carries every setting and value that changes the result. Strong
// Maps rather than WeakMaps because both invalidators below have to iterate.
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

/** Read a two-level cache, or undefined when either level misses. */
function readNested<T>(
  cache: Map<TFile, Map<string, T>>,
  file: TFile,
  key: string
): T | undefined {
  return cache.get(file)?.get(key);
}

/** Write a two-level cache, creating the inner map on first use. */
function writeNested<T>(
  cache: Map<TFile, Map<string, T>>,
  file: TFile,
  key: string,
  value: T
): void {
  const inner = cache.get(file);
  if (inner) inner.set(key, value);
  else cache.set(file, new Map([[key, value]]));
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

/**
 * Clear in-flight tracking and module caches (call on plugin unload)
 */
export function clearInFlightLoads(): void {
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
  // Dropping its in-flight registration here is what makes the continuation's
  // "am I still the registered promise" check (below) see a miss and skip
  // writing its now-stale result into the module cache once it settles.
  inFlightTextPreviews.delete(file);
  inFlightImages.delete(file);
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
  // Every in-flight registration goes, not just matching ones: a load's URLs are unknown until it settles, and any of them may already hold the pre-edit mtime. Dropping the registration makes the continuation's `=== loadPromise` check skip its module-cache write; its callers still get the result they awaited.
  inFlightImages.clear();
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
  embedOptions?: {
    includeYoutube?: boolean;
    includeCardLink?: boolean;
    youtubeTargetWidth?: number;
  }
): Promise<void> {
  // Skip if already in caller's cache (keyed by file, not by the composite key
  // below, because each caller passes its own cache object - this prevents
  // re-loading within a batch)
  if (imageCache.has(file)) {
    return;
  }

  const path = file.path;

  // Image files use themselves as card image when no property images exist
  // (gated on showFileImages — "never" suppresses self-image as embed fallback;
  // getResourcePath is synchronous so in-flight dedup is unnecessary)
  if (
    showFileImages !== 'never' &&
    imagePropertyValues.length === 0 &&
    VALID_IMAGE_EXTENSIONS.includes(file.extension?.toLowerCase() ?? '')
  ) {
    imageCache.set(file, {
      ...EMPTY_IMAGE_OUTCOME,
      images: app.vault.getResourcePath(file),
      hasImage: true,
    });
    return;
  }

  // If another view is loading this file with same settings, await its result
  // Composite key includes all parameters that affect output:
  // - imagePropertyValues: the property images themselves are the primary
  //   output, so a view that points at a different image property — or none —
  //   must not read back the previous view's result. This cache outlives any
  //   single render, so without it, clearing imageProperty leaves the old
  //   images on screen until the app restarts.
  // - showFileImages: determines whether embeds are extracted
  // - embedOptions: determines which embed types (YouTube, CardLink) are included
  // - youtubeTargetWidth: selects the YouTube rung, so it changes the resolved
  //   URL — without it two views at different card sizes share one wrong result
  const embedKey = embedOptions
    ? `${embedOptions.includeYoutube ?? false}|${embedOptions.includeCardLink ?? false}|${embedOptions.youtubeTargetWidth ?? 'max'}`
    : 'false|false|max';
  // NUL separates the values: it cannot occur in a frontmatter string, so no
  // two distinct value lists can collapse onto one key the way they would
  // with a space separator.
  const propertyKey = imagePropertyValues.map((v) => String(v)).join('\x00');
  const cacheKey = `${propertyKey}|${showFileImages}|${embedKey}`;
  const existing = readNested(inFlightImages, file, cacheKey);
  if (existing) {
    imageCache.set(file, await existing);
    return;
  }

  const cached = readNested(cachedImageResults, file, cacheKey);
  if (cached) {
    imageCache.set(file, cached.outcome);
    return;
  }

  // Create and store the loading promise - returns result so all callers can assign to their caches
  const loadPromise = (async (): Promise<ImageOutcome> => {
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
          const embedImages = await extractImageEmbeds(file, app, embedOptions);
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
  })();

  writeNested(inFlightImages, file, cacheKey, loadPromise);

  try {
    const result = await loadPromise;
    imageCache.set(file, result);
    // Only promote to the module cache if this load is still the one
    // registered as in-flight — an invalidation mid-load (rename, edit,
    // delete) clears the registration, and writing anyway would let a
    // pre-invalidation result land in the cache after the invalidation that
    // was meant to prevent exactly that. The caller's own cache write above
    // is unaffected: that caller's request genuinely did resolve to `result`.
    if (readNested(inFlightImages, file, cacheKey) === loadPromise) {
      writeNested(
        cachedImageResults,
        file,
        cacheKey,
        toCachedImageResult(result)
      );
    }
  } finally {
    deleteNested(inFlightImages, file, cacheKey);
  }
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
  embedOptions?: {
    includeYoutube?: boolean;
    includeCardLink?: boolean;
    youtubeTargetWidth?: number;
  }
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

/**
 * Loads text preview for an entry
 * Handles text preview property, fallback to content, and caching
 *
 * @param file - TFile object — also the key every cache here is written under
 * @param app - Obsidian app instance
 * @param textPreviewData - Text preview property value
 * @param showNoteContent - Whether to fall back to file content if no text preview
 * @param omitFirstLine - When to omit first line from text preview
 * @param textPreviewCache - Cache object to store loaded text previews
 * @param fileName - Optional file name for title comparison
 * @param titleString - Optional title string for first line comparison
 */
export async function loadTextPreviewForEntry(
  file: TFile,
  app: App,
  textPreviewData: unknown,
  showNoteContent: boolean,
  omitFirstLine: 'always' | 'ifMatchesTitle' | 'never',
  textPreviewCache: WeakMap<TFile, string>,
  fileName?: string,
  titleString?: string,
  preserveHeadings?: boolean,
  preserveNewlines?: boolean
): Promise<void> {
  // Skip if already in caller's cache (keyed by file, not by the composite key
  // below, because each caller passes its own cache object - this prevents
  // re-loading within a batch)
  if (textPreviewCache.has(file)) {
    return;
  }

  // If another view is loading this file with same settings, await its result
  // Composite key includes all parameters that affect output:
  // - showNoteContent: determines whether file content is used as fallback
  // - omitFirstLine: affects whether first line is stripped from text preview
  // - textPreviewValue: the text preview property's own value ('' when absent)
  //   — not just whether one is present, so switching between two properties
  //   that both hold values resolves to two different cache entries
  // - fileName/titleString: included when omitFirstLine="ifMatchesTitle" (affects first-line comparison)
  // - preserveHeadings/preserveNewlines: affect how text is stripped/normalized
  const textPreviewValue = hasTextPreviewValue(textPreviewData)
    ? String(textPreviewData).trim()
    : '';
  const titleKey =
    omitFirstLine === 'ifMatchesTitle'
      ? `|${fileName ?? ''}|${titleString ?? ''}`
      : '';
  // NUL brackets the preview value: it cannot occur in a frontmatter string, so
  // an arbitrary value can never bleed into an adjacent `|`-delimited segment —
  // matching the image key's own NUL-separated list above.
  const cacheKey = `${showNoteContent}|${omitFirstLine}|\x00${textPreviewValue}\x00${titleKey}|${preserveHeadings ?? false}|${preserveNewlines ?? false}`;
  const existing = readNested(inFlightTextPreviews, file, cacheKey);
  if (existing) {
    textPreviewCache.set(file, await existing);
    return;
  }

  const cachedResult = readNested(cachedTextPreviews, file, cacheKey);
  if (cachedResult !== undefined) {
    textPreviewCache.set(file, cachedResult);
    return;
  }

  // Create and store the loading promise
  const loadPromise = (async (): Promise<string> => {
    try {
      if (file.extension === 'md') {
        return await loadNotePreview(
          file,
          app,
          textPreviewData,
          {
            showNoteContent,
            omitFirstLine,
            preserveHeadings,
            preserveNewlines,
          },
          fileName,
          titleString
        );
      } else {
        return '';
      }
    } catch (error) {
      console.error(`Failed to load text preview for ${file.path}:`, error);
      return '';
    }
  })();

  writeNested(inFlightTextPreviews, file, cacheKey, loadPromise);

  try {
    const result = await loadPromise;
    textPreviewCache.set(file, result);
    // Only promote to the module cache if this load is still the one
    // registered as in-flight — see the matching guard in loadImageForEntry.
    if (readNested(inFlightTextPreviews, file, cacheKey) === loadPromise) {
      writeNested(cachedTextPreviews, file, cacheKey, result);
    }
  } finally {
    deleteNested(inFlightTextPreviews, file, cacheKey);
  }
}

/**
 * Loads text previews for multiple entries in parallel
 *
 * @param entries - Array of entries with file and textPreviewData
 * @param showNoteContent - Whether to fall back to file content if no text preview
 * @param omitFirstLine - When to omit first line from text preview
 * @param app - Obsidian app instance
 * @param textPreviewCache - Cache object to store loaded text previews
 */
export async function loadTextPreviewsForEntries(
  entries: TextPreviewEntry[],
  showNoteContent: boolean,
  omitFirstLine: 'always' | 'ifMatchesTitle' | 'never',
  app: App,
  textPreviewCache: WeakMap<TFile, string>,
  preserveHeadings?: boolean,
  preserveNewlines?: boolean
): Promise<void> {
  await runPooled(entries, (entry) =>
    loadTextPreviewForEntry(
      entry.file,
      app,
      entry.textPreviewData,
      showNoteContent,
      omitFirstLine,
      textPreviewCache,
      entry.fileName,
      entry.titleString,
      preserveHeadings,
      preserveNewlines
    )
  );
}
