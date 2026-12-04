import { App } from 'obsidian';
import { VALID_IMAGE_EXTENSIONS } from '../constants';
import { readWikilinkTarget } from '../utils/link-parser';
import { isYouTubePageUrl } from './youtube-preview';

/**
 * Check if a URL is an external HTTP/HTTPS URL
 * @param url - The URL to check
 * @returns true if URL starts with http:// or https://
 */
export function isExternalUrl(url: string): boolean {
  return (
    /^https?:\/\//i.test(url) &&
    // Android Capacitor serves local files via http://localhost/_capacitor_file_/
    !url.includes('/_capacitor_file_/')
  );
}

/** Whether an img's src was cleared, so the error event that clearing fires is not a failed image. Tests the attribute, never the `src` getter: an empty src resolves against the document's base URL, and a popout's `about:blank` document takes its opener's, so a cleared img there reads the main window's URL while the popout's own `location.href` is `about:blank` (measured). */
export function isClearedImageSrc(img: HTMLImageElement): boolean {
  return !img.getAttribute('src');
}

/** An absolute URL in the serialized form `img.src` reads back — the browser normalizes a src on assignment, percent-encoding spaces and non-ASCII and lowercasing the host. Input the URL parser rejects is returned unchanged, because `img.src` reports such a value raw too. Exported for image-extraction.ts, which serializes external URLs pulled straight from note bodies the same way. */
export function toSerializedUrl(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}

/**
 * Extract the display name for an image, matching the native image viewer's titlebar:
 * the basename of the URL's decoded path. Works for both `app://` and external URLs.
 * @returns File name, or empty string for data URIs and unparseable input
 */
export function getImageDisplayName(src: string): string {
  if (src.startsWith('data:')) return '';
  try {
    const path = decodeURIComponent(new URL(src).pathname);
    return path.slice(path.lastIndexOf('/') + 1);
  } catch {
    return '';
  }
}

// Generated from the extension list to ensure they stay in sync
// Combines jpeg/jpg as jpe?g for efficiency (order-independent)
function buildImageExtensionRegex(extensions: readonly string[]): RegExp {
  return new RegExp(
    `\\.(${extensions
      .filter((e) => e !== 'jpeg' && e !== 'jpg')
      .concat(['jpe?g'])
      .join('|')})$`,
    'i'
  );
}

const IMAGE_EXTENSION_REGEX = buildImageExtensionRegex(VALID_IMAGE_EXTENSIONS);

/**
 * Check if a path has a valid image file extension
 * @param path - The file path or URL to check
 * @returns true if path ends with a valid image extension
 */
function hasValidImageExtension(path: string): boolean {
  return IMAGE_EXTENSION_REGEX.test(path);
}

/**
 * Wikilink body: the target in group 1, then an optional caption or fragment.
 *
 * A single `]` stays in the target so bracketed names like `Image[1355x762].png`
 * survive — Obsidian's own parser resolves those — while `]]` still closes the
 * link. Shared so the path form and the embed form cannot drift apart.
 */
export const WIKILINK_TARGET = String.raw`((?:[^\]|#]|](?!]))+)(?:[|#](?:[^\]]|](?!]))*)?`;

/** The suffix Obsidian 1.16 reads on an embed's link text (before `|`) to invert the image in a dark color scheme. Case-sensitive, as native's own match is. */
export const INVERT_EMBED_SUFFIX = '#invert';

/** Fragment appended to an inverted embed's resource URL. It rides the URL into every card img that draws it — card formats, multi-image frames — where `styles/card/_image.scss` matches it; the image viewer clone, outside the view, is deliberately left uninverted, as Obsidian's own image viewer shows these embeds. A fragment is never sent with the request, so the picture loaded is the same. Distinct from `#invert` so an external URL that itself ends in `#invert`, which native does not invert, never matches. */
export const INVERTED_IMAGE_URL_FRAGMENT = '#dynamic-views-invert';

/** A card image URL without the invert marker — the identity two embeds of one picture share, inverted or not. */
export function stripInvertMarker(url: string): string {
  return url.endsWith(INVERTED_IMAGE_URL_FRAGMENT)
    ? url.slice(0, -INVERTED_IMAGE_URL_FRAGMENT.length)
    : url;
}

// Hoisted — non-global, so it carries no `lastIndex` state and is safe to reuse
// across calls instead of rebuilding it from the pattern on every invocation.
const WIKILINK_PATH_PATTERN = new RegExp(
  String.raw`^!?\[\[${WIKILINK_TARGET}]]$`
);

/**
 * A wikilink's file path from its link text between the brackets: the text before any `|` alias, read by `readWikilinkTarget`, then before any `#` fragment, trimmed. So `x.png\|100` names `x.png`, while `x.png\#h` names `x.png\`, which resolves to no file, as in Reading view.
 *
 * Native Cards keeps the backslash in an image property's `[[x.png\|100]]` and draws no cover; the card follows Obsidian's metadata cache, Properties panel and Read view, which all link `x.png`, so its image agrees with its own property row.
 */
export function readWikilinkPath(linkText: string): string {
  return readWikilinkTarget(linkText.split('|')[0]).split('#')[0].trim();
}

/**
 * Strip wikilink syntax from image path
 * Handles: [[path]], ![[path]], [[path|caption]], [[path\|caption]], [[path#heading]], [[path#^block]]
 * @param path - Path that may contain wikilink syntax
 * @returns Clean path without wikilink markers, fragments, or captions; empty string if null/undefined
 */
export function stripWikilinkSyntax(path: string | null | undefined): string {
  if (!path) return '';
  // Trim before matching - wikilinks may have surrounding whitespace
  const trimmed = path.trim();
  if (!WIKILINK_PATH_PATTERN.test(trimmed)) return trimmed;
  return readWikilinkPath(trimmed.slice(trimmed.startsWith('!') ? 3 : 2, -2));
}

/**
 * Process and validate image paths from property values
 * Handles wikilink stripping, URL validation, and path separation
 * @param imagePaths - Raw image paths from properties (may contain wikilinks)
 * @returns Object with validated internal paths and external URLs
 */
export function processImagePaths(imagePaths: string[]): {
  internalPaths: string[];
  externalUrls: string[];
} {
  const internalPaths: string[] = [];
  const externalUrls: string[] = [];

  for (const imgPath of imagePaths) {
    // Strip wikilink syntax
    const cleanPath = stripWikilinkSyntax(imgPath);

    // Skip empty or whitespace-only paths
    if (cleanPath.trim().length === 0) continue;

    if (isExternalUrl(cleanPath)) {
      // Skip YouTube pages (not images), whether or not they name a video - thumbnails extracted from embeds only
      if (isYouTubePageUrl(cleanPath)) {
        continue;
      }
      // External URL - pass through without validation
      // Browser handles load/error at render time for faster initial display
      // Serialized once here: every broken-URL comparison downstream matches an img's src against these strings, and a raw value with a space or non-ASCII never equals what the img reports
      externalUrls.push(toSerializedUrl(cleanPath));
    } else {
      // Internal path - validate extension upfront for explicit paths
      // Extension-less wikilinks like ![[photo]] handled at resolution time
      if (hasValidImageExtension(cleanPath)) {
        internalPaths.push(cleanPath);
      }
    }
  }

  return { internalPaths, externalUrls };
}

/** The reference to an image drawn at text size: the Icon property's image and `image()` property values. A serialized http(s) URL or a vault link path with an image extension, or null. Pure: resolution against the vault happens at each draw. */
export function toInlineImageReference(value: string): string | null {
  const cleanPath = stripWikilinkSyntax(value);
  if (!cleanPath) return null;
  if (isExternalUrl(cleanPath))
    return isYouTubePageUrl(cleanPath) ? null : toSerializedUrl(cleanPath);
  return hasValidImageExtension(cleanPath) ? cleanPath : null;
}

/** The src an image drawn at text size draws from: the Icon property's image and `image()` property values. A URL as is, a link path through the vault. Null when the link names no file, or one without an image extension. */
export function resolveInlineImageSrc(
  reference: string,
  sourcePath: string,
  app: App
): string | null {
  if (isExternalUrl(reference)) return reference;
  const file = app.metadataCache.getFirstLinkpathDest(reference, sourcePath);
  return file && VALID_IMAGE_EXTENSIONS.includes(file.extension)
    ? app.vault.getResourcePath(file)
    : null;
}

/** What {@link resolveInternalImagePaths} resolves a set of internal paths to. */
interface ResolvedInternalImagePaths {
  /** Resource URLs of the paths that resolve to an image file, in input order. */
  urls: string[];
  /** Each path that resolves to no file — an image that does not exist yet leaves no URL, so this is the only trace of it. */
  unresolvedLinkPaths: string[];
}

/**
 * Convert internal image paths to resource URLs
 * @param internalPaths - Array of internal file paths
 * @param sourcePath - Path of the source file (for link resolution)
 * @param app - Obsidian App instance
 * @returns The resource URLs, and the paths that resolve to no file
 */
export function resolveInternalImagePaths(
  internalPaths: string[],
  sourcePath: string,
  app: App
): ResolvedInternalImagePaths {
  const urls: string[] = [];
  const unresolvedLinkPaths: string[] = [];

  for (const propPath of internalPaths) {
    const imageFile = app.metadataCache.getFirstLinkpathDest(
      propPath,
      sourcePath
    );
    if (imageFile && VALID_IMAGE_EXTENSIONS.includes(imageFile.extension)) {
      urls.push(app.vault.getResourcePath(imageFile));
    } else if (!imageFile) {
      unresolvedLinkPaths.push(propPath);
    }
  }

  return { urls, unresolvedLinkPaths };
}
