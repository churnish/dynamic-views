/**
 * Image embed extraction from file content
 * Parses wikilinks, Markdown images, YouTube links, and cardlink blocks
 */

import { App, TFile } from 'obsidian';
import { VALID_IMAGE_EXTENSIONS } from '../constants';
import { MAX_MULTI_IMAGES } from './constants';
import { readNote } from '../utils/note-read';
import {
  getYouTubeVideoId,
  resolveYouTubeThumbnail,
  isYouTubePageUrl,
  type YouTubeThumbnailResult,
} from './youtube-preview';
import {
  stripWikilinkSyntax,
  isExternalUrl,
  toSerializedUrl,
  WIKILINK_TARGET,
} from './image';
import { scanOpaque } from './opaque-scan';
import {
  stripFrontmatter,
  truncateAtLineBoundary,
} from '../utils/note-content';

/**
 * Maximum content size to parse for image extraction (100KB)
 */
const MAX_IMAGE_EXTRACTION_CONTENT_SIZE = 100_000;

/**
 * Regex patterns for image extraction
 */
// Wikilink embed: ![[image.png]] or ![[image.png|caption]] or ![[image.png#heading]]
const WIKILINK_EMBED_REGEX = new RegExp(
  String.raw`!\[\[${WIKILINK_TARGET}]]`,
  'g'
);

// Markdown image: ![...](url) - alt text and URL each allow one level of nesting
const MD_IMAGE_REGEX = /!\[(?:[^[\]]|\[[^[\]]*])*]\(((?:[^)(]|\([^)(]*\))+)\)/g;

// After extracting MD image URL, strip optional title: ![](url "title")
const MD_IMAGE_TITLE_REGEX = /\s+(?:"[^"]*"|'[^']*'|\([^)]*\))\s*$/;

// Auto Card Link image field (inside cardlink code blocks)
const CARDLINK_IMAGE_REGEX = /^image:\s*(.+?)\s*$/im;

/** Which embed kinds a note's images are read from, and the width the YouTube rung is picked for. */
export interface EmbedExtractionOptions {
  includeYoutube?: boolean;
  includeCardLink?: boolean;
  /** Widest the card can render, in device px — picks the YouTube rung. Absent means the full ladder. */
  youtubeTargetWidth?: number;
}

/** Every option with its default filled in. `youtubeTargetWidth` stays optional: absent is itself the full-ladder answer. */
export type ResolvedEmbedExtractionOptions = Required<
  Omit<EmbedExtractionOptions, 'youtubeTargetWidth'>
> &
  Pick<EmbedExtractionOptions, 'youtubeTargetWidth'>;

/**
 * `options` with the defaults applied — the one place they are spelled. content-loader applies them before it builds its cache key, so a caller passing nothing and one passing these values share a key, as they always shared a result.
 */
export function withEmbedExtractionDefaults(
  options?: EmbedExtractionOptions
): ResolvedEmbedExtractionOptions {
  return {
    includeYoutube: options?.includeYoutube ?? true,
    includeCardLink: options?.includeCardLink ?? true,
    youtubeTargetWidth: options?.youtubeTargetWidth,
  };
}

/**
 * Represents an embed found in content
 */
interface EmbedMatch {
  path: string;
  position: number;
}

/** What one embed contributes to the card: a URL that fills a slot for certain, a YouTube video whose thumbnail may not exist, a link to a file that does not exist yet, or nothing. */
type EmbedCandidate =
  { url: string } | { videoId: string } | { unresolvedLinkPath: string } | null;

/** What a note's embeds yield: the image URLs in document order, beside the traces a later event needs. */
export interface ExtractedImageEmbeds {
  urls: string[];
  /** The link path of each embed ahead of the last slot that resolves to no file — an image that does not exist yet leaves no URL, so this is the only trace of it. */
  unresolvedLinkPaths: string[];
  /** The video ID of each YouTube embed the resolution loop reaches whose probe failed on the network — the URLs then lack a thumbnail only for now, so the caller must not keep them. */
  transientYouTubeIds: string[];
}

/** Probe a video's thumbnail, reading a rejection as a network failure: one contract for a probe started ahead of the resolution loop, which the loop may abandon with nothing awaiting it, and one started lazily inside it, where a bare rejection would empty the whole outcome, property images included. */
function probeThumbnail(
  videoId: string,
  targetWidth?: number
): Promise<YouTubeThumbnailResult> {
  return resolveYouTubeThumbnail(videoId, targetWidth).catch(
    (): YouTubeThumbnailResult => ({ kind: 'transient' })
  );
}

/** Resolve one embed path to what it contributes. The internal-path lookup is the costly part, which is why callers memoize the answer. */
function resolveEmbedCandidate(
  path: string,
  sourcePath: string,
  app: App,
  includeYoutube: boolean
): EmbedCandidate {
  if (isExternalUrl(path)) {
    // A YouTube page is not an image — a video contributes only its thumbnail, and a page naming no video contributes nothing
    if (isYouTubePageUrl(path)) {
      const videoId = getYouTubeVideoId(path);
      return videoId && includeYoutube ? { videoId } : null;
    }
    // Serialized to the form img.src reads back — see processImagePaths in image.ts
    return { url: toSerializedUrl(path) };
  }
  // Internal path - resolve via metadata cache
  const targetFile = app.metadataCache.getFirstLinkpathDest(path, sourcePath);
  if (targetFile && VALID_IMAGE_EXTENSIONS.includes(targetFile.extension)) {
    return { url: app.vault.getResourcePath(targetFile) };
  }
  // Fills no slot now, but an image created under the name it links would
  return targetFile ? null : { unresolvedLinkPath: path };
}

/**
 * Extract image embeds from file content
 * Parses wikilinks, Markdown images, YouTube links, and cardlink blocks
 *
 * @param file - TFile to extract embeds from
 * @param app - Obsidian App instance
 * @param options - Extraction options
 * @param maxImages - Slots left for embeds once the caller's own images are counted; bounds both the result and the YouTube probes started ahead of it
 * @returns The validated image resource URLs in document order, with the unresolved links and failed YouTube probes met on the way
 */
export async function extractImageEmbeds(
  file: TFile,
  app: App,
  options?: EmbedExtractionOptions,
  maxImages: number = MAX_MULTI_IMAGES
): Promise<ExtractedImageEmbeds> {
  const { includeYoutube, includeCardLink, youtubeTargetWidth } =
    withEmbedExtractionDefaults(options);

  // Truncated at a line boundary to avoid splitting wikilinks
  const content = stripFrontmatter(
    truncateAtLineBoundary(
      await readNote(app, file),
      MAX_IMAGE_EXTRACTION_CONTENT_SIZE
    )
  );

  // Code and comment regions: an embed inside either one never renders, so it is
  // not a card image
  const scan = scanOpaque(content);

  // Collect all embeds with positions
  const embeds: EmbedMatch[] = [];

  // Extract cardlink images first
  if (includeCardLink) {
    for (const block of scan.cardlinkBlocks) {
      const match = CARDLINK_IMAGE_REGEX.exec(block.content);
      if (match) {
        let imagePath = match[1].trim();
        // Remove surrounding quotes if present
        if (
          (imagePath.startsWith('"') && imagePath.endsWith('"')) ||
          (imagePath.startsWith("'") && imagePath.endsWith("'"))
        ) {
          imagePath = imagePath.slice(1, -1);
        }
        // Strip wikilink syntax if present
        imagePath = stripWikilinkSyntax(imagePath);
        if (imagePath) {
          embeds.push({ path: imagePath, position: block.start });
        }
      }
    }
  }

  // Extract wikilink embeds
  for (const match of content.matchAll(WIKILINK_EMBED_REGEX)) {
    const position = match.index;
    if (!scan.isOpaque(position)) {
      embeds.push({ path: match[1].trim(), position });
    }
  }

  // Extract Markdown image embeds
  for (const match of content.matchAll(MD_IMAGE_REGEX)) {
    const position = match.index;
    if (!scan.isOpaque(position)) {
      // Strip optional title from URL
      let url = match[1].trim().replace(MD_IMAGE_TITLE_REGEX, '');
      // The angle-bracket destination form, which admits spaces unencoded: ![](<my image.png>)
      if (url.startsWith('<') && url.endsWith('>')) url = url.slice(1, -1);
      // Decode URL-encoded characters (e.g., %20 -> space) for local paths
      if (!isExternalUrl(url)) {
        try {
          url = decodeURIComponent(url);
        } catch {
          // Keep original if decode fails
        }
      }
      embeds.push({ path: url, position });
    }
  }

  // Sort by position (document order)
  embeds.sort((a, b) => a.position - b.position);

  // Deduplicate by path
  const seenPaths = new Set<string>();
  const uniqueEmbeds = embeds.filter((e) => {
    if (seenPaths.has(e.path)) return false;
    seenPaths.add(e.path);
    return true;
  });

  // Filled in document order by whichever pass below reaches an embed first, so each embed is resolved once
  const candidates: EmbedCandidate[] = [];
  const candidateAt = (index: number): EmbedCandidate => {
    while (candidates.length <= index) {
      candidates.push(
        resolveEmbedCandidate(
          uniqueEmbeds[candidates.length].path,
          file.path,
          app,
          includeYoutube
        )
      );
    }
    return candidates[index];
  };

  // Pre-start YouTube probes so their network waits overlap. Each probe walks up
  // to three quality levels with a 5s timeout apiece, and resolving them one at a
  // time inside the loop below serialises every one of those waits.
  //
  // Stopped once the slots earlier images fill for certain, plus the probes
  // started, reach `maxImages`: a 100KB link dump admits roughly two thousand
  // YouTube embeds, and a probe past that point could only answer for a slot an
  // earlier embed already holds. A probe that fails frees its slot, and the loop
  // below resolves the next video lazily.
  //
  // Keyed by video ID rather than path, because the dedup above is by path and
  // `youtu.be/X` and `watch?v=X` are two embeds sharing one thumbnail.
  const youtubeProbes = new Map<string, Promise<YouTubeThumbnailResult>>();
  if (includeYoutube) {
    let certainSlots = 0;
    for (
      let index = 0;
      index < uniqueEmbeds.length &&
      certainSlots + youtubeProbes.size < maxImages;
      index++
    ) {
      const candidate = candidateAt(index);
      if (!candidate || 'unresolvedLinkPath' in candidate) continue;
      if ('url' in candidate) {
        certainSlots++;
        continue;
      }
      if (youtubeProbes.has(candidate.videoId)) continue;
      youtubeProbes.set(
        candidate.videoId,
        probeThumbnail(candidate.videoId, youtubeTargetWidth)
      );
    }
  }

  // Process embeds and resolve to URLs
  const resultUrls: string[] = [];
  const unresolvedLinkPaths: string[] = [];
  const transientYouTubeIds: string[] = [];

  for (
    let index = 0;
    index < uniqueEmbeds.length && resultUrls.length < maxImages;
    index++
  ) {
    const candidate = candidateAt(index);
    if (!candidate) continue;
    // Recorded here rather than where candidates resolve, so only an embed an arriving image could put on the card is reported
    if ('unresolvedLinkPath' in candidate) {
      unresolvedLinkPaths.push(candidate.unresolvedLinkPath);
      continue;
    }
    if ('url' in candidate) {
      resultUrls.push(candidate.url);
      continue;
    }
    // A YouTube embed resolving to no thumbnail fills no result slot, so this loop can run past the last pre-started probe — resolve those lazily
    const result = await (youtubeProbes.get(candidate.videoId) ??
      probeThumbnail(candidate.videoId, youtubeTargetWidth));
    if (result.kind === 'found') {
      resultUrls.push(result.url);
    } else if (result.kind === 'transient') {
      // Reported only where the loop reaches it: a pre-started probe past the last filled slot could not have put a thumbnail on the card
      transientYouTubeIds.push(candidate.videoId);
    }
  }

  return { urls: resultUrls, unresolvedLinkPaths, transientYouTubeIds };
}
