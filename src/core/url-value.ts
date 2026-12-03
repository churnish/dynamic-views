/**
 * The link a Bases URL value shows, read through the value's own public `renderTo()` rather than its undeclared `data`, which can hold something else: Frontmatter Markdown Links 3.1.2 hands Bases a placeholder address (`https://EXTERNAL_LINK_PREFIX.com/<n>`) for a Markdown link to a web page and puts the real address and caption on the link only as the value draws (measured). Reading what the value draws gets what native Cards shows, whatever plugin hooks the drawing.
 */

import { ListValue, UrlValue, type App } from 'obsidian';
import { hasUriScheme } from '../utils/link-parser';

/** The address and caption a URL value draws. */
export interface UrlValueLink {
  url: string;
  caption: string;
}

/** Each URL value's link, read once: Frontmatter Markdown Links puts the real link on a value's first drawing only (measured), and Bases can hand one value object back again, since a list's `get()` keeps the item it converted and a formula's result stays cached on its entry. */
const linkCache = new WeakMap<UrlValue, UrlValueLink | null>();

/** What every value draws into: the body of an inert document, so nothing drawn there loads, shows or needs a card's window. */
let scratchEl: HTMLElement | null = null;

/** The link a URL value draws, or null for any other value and for a URL value that draws no link. */
export function readUrlValueLink(
  app: App,
  value: unknown
): UrlValueLink | null {
  if (!(value instanceof UrlValue)) return null;
  const cached = linkCache.get(value);
  if (cached !== undefined) return cached;

  scratchEl ??= new DOMParser().parseFromString('', 'text/html').body;
  let link: UrlValueLink | null = null;
  try {
    value.renderTo(scratchEl, app.renderContext);
    const anchor = scratchEl.querySelector('a');
    const url = anchor?.getAttribute('href');
    if (anchor && url) link = { url, caption: anchor.textContent ?? '' };
  } catch {
    // Another plugin can hook the drawing, and a throw here would abort the whole batch's transform: the value keeps its data instead
  } finally {
    scratchEl.empty();
  }
  linkCache.set(value, link);
  return link;
}

/**
 * A list item's link: a URL value's, or, for an item the list still holds as raw text with a URI scheme, the link of the value the list's own `get()` makes of it. Null for anything else.
 *
 * A list converts its raw items to values only when something reads them, so a note's list of links arrives as raw text, Frontmatter Markdown Links' placeholders included.
 */
export function readListItemLink(
  app: App,
  list: unknown,
  index: number,
  item: unknown
): UrlValueLink | null {
  if (typeof item === 'string') {
    return list instanceof ListValue && hasUriScheme(item)
      ? readUrlValueLink(app, list.get(index))
      : null;
  }
  return readUrlValueLink(app, item);
}

/** A value's `data` with each URL value in it, alone or as a list item, read as the address it draws: what the roles that show a property as plain text, the title and the text preview, read. */
export function readPlainTextData(app: App, value: unknown): unknown {
  const link = readUrlValueLink(app, value);
  if (link) return link.url;
  const data = (value as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return data;
  return data.map(
    (item: unknown, index) =>
      readListItemLink(app, value, index, item)?.url ?? item
  );
}

/** A link as the text a property row parses: a Markdown link, its address in angle brackets so spaces and parentheses stay inside it, or the bare address when the caption is the address or empty. */
export function formatUrlValueLink(link: UrlValueLink): string {
  return link.caption === '' || link.caption === link.url
    ? link.url
    : `[${link.caption}](<${link.url}>)`;
}
