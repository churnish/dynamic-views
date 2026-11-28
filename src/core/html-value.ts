/**
 * Bases `html()` values: the cleaning every use runs first, the text and media
 * a value holds once cleaned, and the one renderer every draw goes through. The
 * image area and the icon slot draw only an html value with text, without its
 * media; property rows also draw its media.
 */

import { sanitizeHTMLToDom, type App } from 'obsidian';

/** Elements removed from every html value before use. Removed, not hidden: a CSS-hidden `iframe` still loads its page with scripts allowed, and hidden `video` and `audio` start loading. */
export const HTML_DROPPED =
  'script, style, template, noscript, hr, iframe, frame, object, embed, audio, video, canvas, textarea, input, button, select, dialog, marquee, rt, rp';

/** Elements that draw a picture or a gauge rather than text. */
export const HTML_MEDIA = 'img, svg, progress, meter';

/** Elements the stylesheet flattens to inline, and `br`: each reads as a word break, so `<p>One</p><p>Two</p>` reads `One Two`. Kept in step with the stylesheet's flattening list for `.dynamic-views-html-value`. */
const WORD_BREAK_ELEMENTS =
  'p, div, h1, h2, h3, h4, h5, h6, ul, ol, li, menu, dir, blockquote, pre, table, thead, tbody, tfoot, tr, th, td, caption, details, summary, section, article, header, footer, nav, aside, main, address, hgroup, search, dl, dt, dd, figure, figcaption, center, form, optgroup, option, br';

/** Past this many distinct values the oldest is evicted. 500 is below one large view (three html formulas on 170 loaded cards), and a transform walks values in the same order, so past the cap every lookup missed. */
const HTML_CACHE_LIMIT = 2000;

/** What an html value holds once cleaned. */
export interface HtmlValueContent {
  /** Its text without media, whitespace-collapsed and trimmed. Text inside `svg`, `progress` and `meter` never counts. */
  text: string;
  /** Whether it holds an element of `HTML_MEDIA`. */
  hasMedia: boolean;
}

const contentCache = new Map<string, HtmlValueContent>();

/** Set `key`, evicting the oldest entry once the map holds `HTML_CACHE_LIMIT`. */
function setCapped<V>(cache: Map<string, V>, key: string, value: V): void {
  if (cache.size >= HTML_CACHE_LIMIT) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, value);
}

function removeAll(root: ParentNode, selector: string): void {
  for (const el of Array.from(root.querySelectorAll(selector))) el.remove();
}

/** The first `summary` child of a `details`: the one the browser draws as its summary. */
function findOwnSummary(details: Element): Element | undefined {
  return Array.from(details.children).find(
    (child) => child.localName === 'summary'
  );
}

/** Parse into an inert document and remove what no use draws. Inert is the point: the document is measured to make no request for `img`, `video`, `audio`, `iframe`, `svg image` or `input type=image`, where `sanitizeHTMLToDom` imports into the main window's document, whose `img` elements start downloading even when never appended. */
function parseAndDrop(html: string): Document {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  removeAll(doc, `${HTML_DROPPED}, [hidden], datalist`);
  for (const details of Array.from(doc.querySelectorAll('details'))) {
    const summary = findOwnSummary(details);
    // Chromium draws its built-in "▶ Details" summary for one with none (measured: `x<details>Body</details>` drew `x` and `▶ Details` on two lines)
    if (!summary) {
      details.remove();
      continue;
    }
    // Text nodes too: `details::details-content` hides them when drawn, so they would count as text no one sees
    for (const child of Array.from(details.childNodes)) {
      if (child !== summary) child.remove();
    }
  }
  return doc;
}

/** Whether any sibling after `node` holds an element or non-whitespace text. */
function hasContentAfter(node: Node): boolean {
  const body = node.ownerDocument?.body;
  // Climbs out of inline wrappers, so the break in `<b>x<br></b>y` still separates `x` from `y`. Stops at a word-break ancestor, which spaces itself, so no second space follows.
  for (let at: Node | null = node; at && at !== body; at = at.parentNode) {
    for (let next = at.nextSibling; next; next = next.nextSibling) {
      if (next.nodeType === Node.ELEMENT_NODE) return true;
      if (next.nodeType === Node.TEXT_NODE && next.textContent?.trim()) {
        return true;
      }
    }
    if (at.parentElement?.matches(WORD_BREAK_ELEMENTS)) return false;
  }
  return false;
}

/** A space after each word-break element that content follows. Only then, so no space lands before a list separator or a trailing comma drawn after the value. Runs after every removal, so a removed element is never what follows. */
function insertWordBreaks(doc: Document): void {
  for (const el of Array.from(doc.body.querySelectorAll(WORD_BREAK_ELEMENTS))) {
    if (hasContentAfter(el)) el.after(doc.createTextNode(' '));
  }
}

/** An html value parsed into an inert document with what no use draws removed, and `HTML_MEDIA` too when `media` is false, its word breaks spaced. */
export function cleanHtml(
  html: string,
  { media }: { media: boolean }
): Document {
  const doc = parseAndDrop(html);
  if (!media) removeAll(doc, HTML_MEDIA);
  insertWordBreaks(doc);
  return doc;
}

/**
 * The text and media an html value holds once cleaned, memoized per value.
 *
 * One parse covers both: media presence is read before the media is removed, and word breaks are spaced only after, so the text equals that of `cleanHtml(html, { media: false })`. Memoized because a transform asks for every html value on every card, and parsing is the cost (measured: 124 µs per uncached call on the Pixel, about 75 ms per transform for 600 values).
 */
export function analyzeHtmlValue(html: string): HtmlValueContent {
  const cached = contentCache.get(html);
  if (cached) return cached;

  const doc = parseAndDrop(html);
  const hasMedia = doc.body.querySelector(HTML_MEDIA) !== null;
  removeAll(doc, HTML_MEDIA);
  insertWordBreaks(doc);
  const text = (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
  const content: HtmlValueContent = { text, hasMedia };
  setCapped(contentCache, html, content);
  return content;
}

/** Each value's sanitized, post-processed nodes, keyed by the media flag and the html. */
const nodeCache = new Map<string, DocumentFragment>();

/** Where the cached nodes live between draws: a parsed document is inert, so nothing held there loads, and each draw imports a copy into the card's own document. From the main window's parser, as `cleanHtml` parses, since no element is in scope and the nodes never draw from here. */
let inertDocument: Document | null = null;

/** The sanitized nodes of `html`, built on the first draw of each value and flag. */
function getSanitizedNodes(html: string, media: boolean): DocumentFragment {
  const key = `${media ? 'media' : 'text'}:${html}`;
  const cached = nodeCache.get(key);
  if (cached) return cached;

  // Cleaned before sanitizing: an element removed after `sanitizeHTMLToDom` has already started downloading in the main window's document (measured for `img`, `video`, `audio` and `svg image`)
  const fragment = sanitizeHTMLToDom(cleanHtml(html, { media }).body.innerHTML);
  // A second net, in case the sanitizer ever builds what the cleaning removed
  removeAll(fragment, HTML_DROPPED);
  // Removed rather than replaced with a space: the cleaning already put one after each break that content follows, so a replacement would double it, and put one before a list separator after a trailing break
  removeAll(fragment, 'br');
  // Plugin anchors are never Tab stops, and the card's Enter handler would swallow a link's activation
  for (const el of Array.from(
    fragment.querySelectorAll<HTMLElement>('a, summary, [tabindex]')
  )) {
    el.tabIndex = -1;
  }

  inertDocument ??= new DOMParser().parseFromString('', 'text/html');
  const nodes = inertDocument.adoptNode(fragment);
  setCapped(nodeCache, key, nodes);
  return nodes;
}

/**
 * Draw an html value into a new `span.dynamic-views-html-value` in `el`, as Obsidian's table draws one, and return the span. `media` false drops its pictures and gauges.
 *
 * Obsidian's own `HTMLValue.renderTo` sanitizes and then calls `app.fixFileLinks`, which points a vault image's src at the vault file. Each value is sanitized once and its nodes cached, so a draw imports a copy into the span's document and runs only `fixFileLinks`. Failure the cache prevents: every card draw re-parsing and re-sanitizing each html row (measured on the Pixel 8a: 415 µs per row, 261 µs of it the sanitizer, against 2 µs for plain text; a card with three html rows adds about 1.2 ms per mount, and cards redraw when they scroll back into range).
 */
export function renderHtmlValue(
  el: HTMLElement,
  html: string,
  app: App,
  { media }: { media: boolean }
): HTMLElement {
  const span = el.createSpan('dynamic-views-html-value');
  // The span's own document, a popout's included: its images download there, where the card shows them
  span.append(
    span.ownerDocument.importNode(getSanitizedNodes(html, media), true)
  );
  app.fixFileLinks(span, '');
  return span;
}
