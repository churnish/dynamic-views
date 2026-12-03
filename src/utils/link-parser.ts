/**
 * Link parser utility for property values
 * Handles all frontmatter link types from obsidian-frontmatter-markdown-links
 */

export interface ParsedLink {
  type: 'internal' | 'external';
  url: string;
  caption: string;
  isEmbed: boolean;
  isWebUrl: boolean; // true for http/https, false for custom URIs like obsidian://
}

/**
 * Check if URL is a web URL (http:// or https://)
 */
export function isWebUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

/**
 * Check if URL has any URI scheme (protocol://)
 */
export function hasUriScheme(url: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(url);
}

/** Schemes whose navigation runs code or smuggles content. */
const DANGEROUS_SCHEME = /^(?:javascript|data|vbscript):/i;

/** Whether navigating to this URL could run script or load smuggled content. The URL parser drops ASCII tab and newline anywhere and C0 controls or spaces at the start, so this does too — `java\nscript:` navigates exactly like `javascript:`. */
export function isDangerousUrl(url: string): boolean {
  const stripped = url.replace(/[\t\n\r]/g, '');
  let start = 0;
  while (start < stripped.length && stripped.charCodeAt(start) <= 0x20) start++;
  return DANGEROUS_SCHEME.test(stripped.slice(start));
}

/** The optional title closing a Markdown link or image destination: `[x](url "title")`, `'title'` or `(title)`. */
const MARKDOWN_LINK_TITLE_REGEX = /\s+(?:"[^"]*"|'[^']*'|\([^)]*\))\s*$/;

/** The destination without its optional title. A bare destination cannot hold an unencoded space, so whatever follows one is the title; `<url> "title"` is read the same way, its title stripped before its brackets. */
function stripLinkTitle(destination: string): string {
  return destination.trim().replace(MARKDOWN_LINK_TITLE_REGEX, '');
}

/** The destination without the angle brackets of the `<...>` form, which admits spaces unencoded: `![](<my image.png>)`. */
function stripAngleBrackets(destination: string): string {
  return destination.startsWith('<') && destination.endsWith('>')
    ? destination.slice(1, -1)
    : destination;
}

/** A vault path with its URL-encoded characters decoded (`%20` to a space), and a URL as written: decoding a URL would turn an encoded `&`, `/` or `?` into a delimiter and change what it addresses. Malformed encoding is kept as written. */
function decodeVaultPath(destination: string): string {
  if (hasUriScheme(destination)) return destination;
  try {
    return decodeURIComponent(destination);
  } catch {
    return destination;
  }
}

/** A Markdown link or image destination as the path or URL it names, with its title and angle brackets removed and, for a vault path, its encoding decoded. The image embed extractor reads the same steps through `splitMarkdownDestination`, so both read `![](...)` alike. */
export function normalizeMarkdownDestination(destination: string): string {
  return decodeVaultPath(stripAngleBrackets(stripLinkTitle(destination)));
}

/** A Markdown image destination split at its first literal `#` into the vault path and the fragment, the path decoded. Split before decoding, so `%23` stays part of the file name (`C%23%20diagram.png` names `C# diagram.png`), as native reads it. A URL is returned whole with an empty `subpath`. */
export function splitMarkdownDestination(destination: string): {
  path: string;
  subpath: string;
} {
  const bare = stripAngleBrackets(stripLinkTitle(destination));
  if (hasUriScheme(bare)) return { path: bare, subpath: '' };
  const hash = bare.indexOf('#');
  return hash === -1
    ? { path: decodeVaultPath(bare), subpath: '' }
    : {
        path: decodeVaultPath(bare.slice(0, hash)),
        subpath: bare.slice(hash),
      };
}

/** A wikilink's target, its link text before any alias, as Obsidian links it (Obsidian 1.16.0): one backslash ending the target comes off. An escaped pipe is the alias separator, so `[[note\|alias]]` links `note` and shows `alias`, and `[[note\]]` links `note` while showing `note\`. A backslash before a `#` stays, so `[[x.png\#h]]` names `x.png\`, which resolves to no file. */
export function readWikilinkTarget(target: string): string {
  return target.endsWith('\\') ? target.slice(0, -1) : target;
}

/** A wikilink's target as Reading view shows it with no alias, in the text and in the Properties panel alike (Obsidian 1.16.0): the parts of a heading or block path trimmed and joined by ` > `, so `[[a#b#^c]]` shows `a > b > ^c`, and an empty part dropped, so `[[#h]]` shows `h`. */
export function showWikilinkTarget(target: string): string {
  return target
    .split('#')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join(' > ');
}

/**
 * Segment of text that is either plain text or a link
 */
export type TextSegment =
  | { type: 'text'; content: string }
  | { type: 'link'; link: ParsedLink; raw: string };

/**
 * Strip trailing punctuation from plain URLs
 * Returns [cleanUrl, trailingPunctuation]
 */
function stripTrailingPunctuation(url: string): [string, string] {
  // Sentence-ending punctuation, closing quotes and a closing brace, unlikely to end a URL: `href='https://obsidian.md'` must not link to `https://obsidian.md'`. The match already stops before `)`, `]` and `>`.
  const match = url.match(/^(.+?)([.,;:!?'"’”»›}]+)$/);
  if (match) {
    return [match[1], match[2]];
  }
  return [url, ''];
}

/**
 * Find all links within text and return segments
 * Handles mixed content like "hello [[World]] and https://example.com"
 *
 * Capture groups:
 * 1-2: embedded wikilink (path, alias)
 * 3-4: wikilink (path, alias)
 * 5-7: embedded Markdown (caption, angle path, regular path)
 * 8-10: Markdown link (caption, angle path, regular path)
 * 11: angle bracket URL
 * 12: plain URL
 */
export function findLinksInText(text: string): TextSegment[] {
  const segments: TextSegment[] = [];

  // Combined pattern to match all link types (non-anchored). A wikilink's alias may be empty: `[[note|]]` is a link
  const linkPattern =
    /!\[\[([^\]|]+)(?:\|([^\]]*))?\]\]|\[\[([^\]|]+)(?:\|([^\]]*))?\]\]|!\[([^\]]*)\]\((?:<([^>]+)>|([^)]+))\)|\[([^\]]+)\]\((?:<([^>]+)>|([^)]+))\)|<([a-z][a-z0-9+.-]*:\/\/[^>]+)>|([a-z][a-z0-9+.-]*:\/\/[^\s<>[\]()]+)/gi;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = linkPattern.exec(text)) !== null) {
    // Add text before this match
    if (match.index > lastIndex) {
      segments.push({
        type: 'text',
        content: text.slice(lastIndex, match.index),
      });
    }

    const rawMatch = match[0];
    let parsed: ParsedLink | null = null;
    let actualRaw = rawMatch;

    // Construct ParsedLink directly from capture groups
    if (match[1] !== undefined) {
      // Group 1-2: Embedded wikilink ![[path|alias]]. The Properties panel and Bases Cards show an embed in a property as the text written, alias, size and brackets included (Obsidian 1.16.0), so `![[x.jpg|100]]` shows `![[x.jpg|100]]`
      const url = readWikilinkTarget(match[1]);
      parsed = {
        type: 'internal',
        url,
        caption: rawMatch,
        isEmbed: true,
        isWebUrl: false,
      };
    } else if (match[3] !== undefined) {
      // Group 3-4: Wikilink [[path|alias]]. An empty alias shows an empty link to the target, as the Properties panel and Bases Cards show `[[note#h|]]` (Obsidian 1.16.0)
      const url = readWikilinkTarget(match[3]);
      parsed = {
        type: 'internal',
        url,
        caption: match[4] ?? showWikilinkTarget(match[3]),
        isEmbed: false,
        isWebUrl: false,
      };
    } else if (
      match[5] !== undefined ||
      match[6] !== undefined ||
      match[7] !== undefined
    ) {
      // Group 5-7: Embedded Markdown ![caption](<path>) or ![caption](path)
      const caption = match[5] || '';
      // The angle group's content may hold spaces and quotes, so it is never read for a title
      const path =
        match[6] !== undefined
          ? decodeVaultPath(match[6])
          : normalizeMarkdownDestination(match[7]);
      const external = hasUriScheme(path);
      parsed = {
        type: external ? 'external' : 'internal',
        url: path,
        caption: caption || path,
        isEmbed: true,
        isWebUrl: isWebUrl(path),
      };
    } else if (match[8] !== undefined) {
      // Group 8-10: Markdown link [caption](<path>) or [caption](path)
      const caption = match[8];
      const path =
        match[9] !== undefined
          ? decodeVaultPath(match[9])
          : normalizeMarkdownDestination(match[10]);
      const external = hasUriScheme(path);
      parsed = {
        type: external ? 'external' : 'internal',
        url: path,
        caption: caption,
        isEmbed: false,
        isWebUrl: isWebUrl(path),
      };
    } else if (match[11] !== undefined) {
      // Group 11: Angle bracket URL <scheme://url>
      const url = match[11];
      parsed = {
        type: 'external',
        url: url,
        caption: url,
        isEmbed: false,
        isWebUrl: isWebUrl(url),
      };
    } else if (match[12] !== undefined) {
      // Group 12: Plain URL - strip trailing punctuation
      const [cleanUrl, trailing] = stripTrailingPunctuation(match[12]);
      parsed = {
        type: 'external',
        url: cleanUrl,
        caption: cleanUrl,
        isEmbed: false,
        isWebUrl: isWebUrl(cleanUrl),
      };
      actualRaw = cleanUrl;
      // Add trailing punctuation as text after link
      if (trailing && !isDangerousUrl(cleanUrl)) {
        segments.push({ type: 'link', link: parsed, raw: actualRaw });
        segments.push({ type: 'text', content: trailing });
        lastIndex = match.index + rawMatch.length;
        continue;
      }
    }

    // A dangerous link renders as its literal text: an anchor carrying the URL would run it on activation. Embeds are screened too, since an external one renders as that same anchor.
    if (parsed && isDangerousUrl(parsed.url)) {
      parsed = null;
    }

    if (parsed) {
      segments.push({ type: 'link', link: parsed, raw: actualRaw });
    } else {
      // Fallback: treat as text if parsing fails
      segments.push({ type: 'text', content: rawMatch });
    }

    lastIndex = match.index + rawMatch.length;
  }

  // Add remaining text after last match
  if (lastIndex < text.length) {
    segments.push({ type: 'text', content: text.slice(lastIndex) });
  }

  // If no segments, return the whole text
  if (segments.length === 0) {
    segments.push({ type: 'text', content: text });
  }

  return segments;
}
