/**
 * Image embed extraction from file content
 * Parses wikilinks, Markdown images, YouTube links, and cardlink blocks
 */

import { App, TFile } from 'obsidian';
import { VALID_IMAGE_EXTENSIONS } from '../constants';
import { MAX_MULTI_IMAGES } from './constants';
import { readNote } from '../utils/note-read';
import {
  buildThumbnailUrl,
  getYouTubeVideoId,
  isYouTubePageUrl,
  isYouTubeVideoId,
  youtubeRungKey,
} from './youtube-preview';
import {
  readWikilinkPath,
  stripWikilinkSyntax,
  isExternalUrl,
  toSerializedUrl,
  WIKILINK_TARGET,
  INVERT_EMBED_SUFFIX,
  INVERTED_IMAGE_URL_FRAGMENT,
  stripInvertMarker,
} from './image';
import {
  LINK_DESTINATION_BODY,
  LINK_LABEL,
} from './markdown-parsing/inline-syntax';
import { scanOpaque } from './markdown-parsing/opaque-scan';
import {
  stripFrontmatter,
  truncateAtLineBoundary,
} from '../utils/note-content';
import {
  readWikilinkTarget,
  splitMarkdownDestination,
} from '../utils/link-parser';
import { runInLoadSlice } from '../utils/load-slice';

/**
 * Maximum content size to parse for image extraction (100KB)
 */
const MAX_IMAGE_EXTRACTION_CONTENT_SIZE = 100_000;

/**
 * Regex patterns for image extraction
 */
// Wikilink embed: ![[image.png]] or ![[image.png|caption]] or ![[image.png#heading]] or ![[image.png#invert]]
const WIKILINK_EMBED_REGEX = new RegExp(
  String.raw`!\[\[${WIKILINK_TARGET}]]`,
  'g'
);

// Markdown image: ![...](url), read as the text preview reads one, so alt text crosses a line break but not a blank line, and a destination holds no unencoded space
const MD_IMAGE_REGEX = new RegExp(
  String.raw`!\[${LINK_LABEL}\]\((${LINK_DESTINATION_BODY})\)`,
  'g'
);

// Auto Card Link image field (inside cardlink code blocks); `[ \t]` and not `\s`, so an empty field cannot take the next line as its value
const CARDLINK_IMAGE_REGEX = /^image:[ \t]*(.+?)[ \t]*$/im;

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
  /** Whether the embed asks Obsidian to invert the image in a dark color scheme (`#invert`). */
  invert: boolean;
  position: number;
}

/** What one embed contributes to the card: a URL that fills a slot, a link to a file that does not exist yet, or nothing. */
type EmbedCandidate = { url: string } | { unresolvedLinkPath: string } | null;

/** What a note's embeds yield: the image URLs in document order, the ones past the cap, and the traces a later event needs. */
export interface ExtractedImageEmbeds {
  urls: string[];
  /** Every image past `maxImages`, in document order and uncapped — what refills a slot whose picture fails at runtime. */
  reserve: string[];
  /** The link path of each embed ahead of the last slot that resolves to no file — an image that does not exist yet leaves no URL, so this is the only trace of it. */
  unresolvedLinkPaths: string[];
}

/** Resolve one embed path to what it contributes. */
function resolveEmbedCandidate(
  path: string,
  invert: boolean,
  sourcePath: string,
  app: App,
  includeYoutube: boolean,
  youtubeTargetWidth: number | undefined
): EmbedCandidate {
  if (isExternalUrl(path)) {
    // A YouTube page is not an image — a video contributes only its thumbnail, and a page naming no video contributes nothing
    if (isYouTubePageUrl(path)) {
      if (!includeYoutube) return null;
      const videoId = getYouTubeVideoId(path);
      // An ID outside the alphabet names no video either: getYouTubeVideoId returns whatever text the URL carries (youtu.be/abc/def, watch?v=ID?t=10), whose thumbnail answers the stand-in (measured) and could not be recognized as a rung to step down from
      if (!videoId || !isYouTubeVideoId(videoId)) return null;
      // The first rung of the ladder the card's width selects, a stable set entry; the element showing it starts at the first rung not known missing and steps down from there (youtube-step-down.ts)
      return {
        url: buildThumbnailUrl(videoId, youtubeRungKey(youtubeTargetWidth)),
      };
    }
    // Serialized to the form img.src reads back — see processImagePaths in image.ts
    return { url: toSerializedUrl(path) };
  }
  // Internal path - resolve via metadata cache
  const targetFile = app.metadataCache.getFirstLinkpathDest(path, sourcePath);
  if (targetFile && VALID_IMAGE_EXTENSIONS.includes(targetFile.extension)) {
    const url = app.vault.getResourcePath(targetFile);
    return { url: invert ? url + INVERTED_IMAGE_URL_FRAGMENT : url };
  }
  // Fills no slot now, but an image created under the name it links would
  return targetFile ? null : { unresolvedLinkPath: path };
}

/** Whether a `![[…]]` embed asks for inversion: its link text before `|`, read by `readWikilinkTarget` and trimmed, ends in `#invert`. `![[x.png|100#invert]]` does not, as native does not invert it; in a table the pipe is written `\|`, whose backslash `readWikilinkTarget` drops. */
function isInvertedWikilinkEmbed(embed: string): boolean {
  return readWikilinkTarget(embed.slice(3, -2).split('|')[0])
    .trim()
    .endsWith(INVERT_EMBED_SUFFIX);
}

/** Whether a file's text can hold image embeds: a Markdown note, or a canvas, whose text nodes hold Markdown. Every other file is answered without reading it, since a PDF or video read as text costs a full read and decode for nothing. */
export function canHoldImageEmbeds(file: TFile): boolean {
  return file.extension === 'md' || file.extension === 'canvas';
}

/**
 * Extract image embeds from file content
 * Parses wikilinks, Markdown images, YouTube links, and cardlink blocks
 *
 * @param file - TFile to extract embeds from
 * @param app - Obsidian App instance
 * @param options - Extraction options
 * @param maxImages - Slots left for embeds once the caller's own images are counted; every image past them goes to the reserve
 * @param seenUrls - The caller's own image URLs, which an embed repeating one does not take a slot from
 * @returns The image resource URLs in document order, deduplicated by URL, split at `maxImages` into the slots and the reserve, with the unresolved links met ahead of the last slot
 */
export async function extractImageEmbeds(
  file: TFile,
  app: App,
  options?: EmbedExtractionOptions,
  maxImages: number = MAX_MULTI_IMAGES,
  seenUrls: Iterable<string> = []
): Promise<ExtractedImageEmbeds> {
  const { includeYoutube, includeCardLink, youtubeTargetWidth } =
    withEmbedExtractionDefaults(options);

  if (!canHoldImageEmbeds(file))
    return { urls: [], reserve: [], unresolvedLinkPaths: [] };

  const note = await readNote(app, file);
  // Parsed through the load slice, as the text preview is: the reads a setting change starts resolve together, and their parses would otherwise run as one long task
  return runInLoadSlice(() => {
    // Frontmatter stripped before the cap, as the text preview does, so the cap counts body only and a long frontmatter block is still closed; truncated at a line boundary to avoid splitting wikilinks
    const content = truncateAtLineBoundary(
      stripFrontmatter(note),
      MAX_IMAGE_EXTRACTION_CONTENT_SIZE
    );

    // Code, block math, raw HTML block and comment regions: an embed inside any of them never renders, and neither does one a table cell's end splits or one in a cell Reading view drops, so none is a card image
    const scan = scanOpaque(content);
    const renders = (start: number, end: number) =>
      !scan.isOpaque(start) &&
      !scan.crossesTableCell(start, end) &&
      !scan.isInDroppedTableCell(start);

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
            embeds.push({
              path: imagePath,
              invert: false,
              position: block.start,
            });
          }
        }
      }
    }

    // Extract wikilink embeds
    for (const match of content.matchAll(WIKILINK_EMBED_REGEX)) {
      const position = match.index;
      if (renders(position, position + match[0].length)) {
        embeds.push({
          // An escaped pipe, which a table needs, is the alias separator in a table and outside one alike (measured), so `![[a.png\|100]]` names `a.png`, while `![[a.png\#h]]` names `a.png\` and shows nothing
          path: readWikilinkPath(match[0].slice(3, -2)),
          invert: isInvertedWikilinkEmbed(match[0]),
          position,
        });
      }
    }

    // Extract Markdown image embeds
    for (const match of content.matchAll(MD_IMAGE_REGEX)) {
      const position = match.index;
      if (renders(position, position + match[0].length)) {
        // The fragment is split off before resolution, since getFirstLinkpathDest does not strip one and `![](x.png#invert)` would resolve to nothing
        const { path, subpath } = splitMarkdownDestination(match[1]);
        // `![](<>)` and `![]()` name nothing
        if (!path) continue;
        embeds.push({
          path,
          invert: subpath.endsWith(INVERT_EMBED_SUFFIX),
          position,
        });
      }
    }

    // Sort by position (document order)
    embeds.sort((a, b) => a.position - b.position);

    // Deduplicate by path, so a path written twice is resolved once
    const seenPaths = new Set<string>();
    const uniqueEmbeds = embeds.filter((e) => {
      if (seenPaths.has(e.path)) return false;
      seenPaths.add(e.path);
      return true;
    });

    // Deduplicated by resolved URL too, ignoring the invert marker, against the caller's own images as well: `youtu.be/X` beside `watch?v=X`, `![[a.png]]` beside `![](a.png)`, or `![[a.png]]` beside `![[Attachments/a.png#invert]]`, are two paths to one picture, which would otherwise take two slots and leave the renderer's own dedup showing fewer pictures; the first in document order wins, as the path dedup's does
    const seen = new Set([...seenUrls].map(stripInvertMarker));
    const urls: string[] = [];
    const reserve: string[] = [];
    const unresolvedLinkPaths: string[] = [];

    // Every embed is resolved, past the cap too, so a slot whose picture fails can be refilled with the next one; a 100KB link dump of 8,000 embeds resolves in 42ms (desktop, measured)
    for (const embed of uniqueEmbeds) {
      const candidate = resolveEmbedCandidate(
        embed.path,
        embed.invert,
        file.path,
        app,
        includeYoutube,
        youtubeTargetWidth
      );
      if (!candidate) continue;
      // Recorded only ahead of the last slot, so only an embed an arriving image could put on the card is reported
      if ('unresolvedLinkPath' in candidate) {
        if (urls.length < maxImages) {
          unresolvedLinkPaths.push(candidate.unresolvedLinkPath);
        }
        continue;
      }
      const key = stripInvertMarker(candidate.url);
      if (seen.has(key)) continue;
      seen.add(key);
      if (urls.length < maxImages) urls.push(candidate.url);
      else reserve.push(candidate.url);
    }

    return { urls, reserve, unresolvedLinkPaths };
  });
}
