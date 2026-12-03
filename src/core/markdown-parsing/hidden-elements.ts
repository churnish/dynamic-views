/**
 * HTML elements whose content Obsidian's Reading view hides, found so the text preview can cut it: a `<details>` without `open` shows only its first `<summary>`, and a `<dialog>` without `open`, the elements that sit inside a paragraph (`IN_PARAGRAPH_ELEMENTS`, such as `<video>`) and the raw text elements (`RAW_TEXT_ELEMENTS`) show none of their text. A `<noscript>` that is the first node of a top-level shown raw HTML block shows its content, a `<noscript>` nested in it included.
 *
 * Reading view renders each top-level block on its own, a whole list or quote being one, so an element ends at its end tag or, with none, at the end of its block. An element in a table cell (`findTables` in `tables.ts`) ends with its cell; a raw text element does not end there in Reading view, but the text preview drops the whole table. Inside a list or quote, a raw text element runs to the end of the whole list or quote, and a `<details>` or `<dialog>` to the end of its list item or quote, across blank lines and the code between. Elsewhere an element ends with the shown raw HTML block it sits in, else with its paragraph (`findParagraphEnd`), and never past the next hidden block; an end tag in a later block, past a blank line, ends nothing.
 *
 * An element that sits inside a paragraph ends with the paragraph wherever Reading view wraps it in a `<p>`: in a quote, a loose list's item or a paragraph of its own, but not in a tight list's item, where it runs to the end of the item, nor on a heading or callout title line. There a tag that closes the paragraph (`PARAGRAPH_CLOSER_SOURCE`) ends it too, and inside a `<ruby>` an `<rp>` ends at the next annotation's open tag or the ruby's end. A `<details>`, `<dialog>`, `<template>` or element that sits inside a paragraph nested inside one of its own kind is counted, so the outer one ends at its own end tag.
 *
 * The rules follow Reading view as observed at runtime (Obsidian 1.16.0), with these accepted differences:
 * - A `<summary>` inside another element of the `<details>` counts as its summary, where Obsidian shows the default label instead.
 * - A list item counts as loose only when a blank line follows the element's paragraph before more of the item or the next item of its list, so in a list loose for another blank line, an element that sits inside a paragraph runs to the end of its item, past a tag that closes the paragraph, where Obsidian ends it at either.
 * - Inside a shown raw HTML block, the end tag of an element open around the element does not end it, where Obsidian ends it there.
 */

import {
  beforeLineBreak,
  confinesInlineSpanToLine,
  continuesParagraph,
  createInnermostRangeReader,
  lineEndAt,
  lineStartAt,
  readListMarker,
  readParagraphOnlyLine,
  readQuotePrefix,
  withoutCarriageReturn,
  type HiddenBlocks,
  type TextRange,
} from './blocks';
import { isEscaped } from './inline-code';
import { findCellEnd, findTables } from './tables';

/** Elements whose content the browser reads as raw text, or Reading view drops whole, so with no end tag one runs to the end of its top-level list or quote: a list item's or quote's end does not close it. */
const RAW_TEXT_ELEMENTS: ReadonlySet<string> = new Set([
  'title',
  'iframe',
  'noframes',
  'script',
  'style',
  'textarea',
  'xmp',
  'noembed',
  'plaintext',
  'template',
]);

/** Elements that sit inside the paragraph holding them rather than close it, so the paragraph's end closes them too; Reading view shows none of their content, the fallback text of a `<video>`, `<audio>` or `<canvas>` included, save a `<ruby>`, which shows its content and is read only to tell whether an `<rp>` sits inside one. */
const IN_PARAGRAPH_ELEMENTS: ReadonlySet<string> = new Set([
  'noscript',
  'video',
  'audio',
  'canvas',
  'meter',
  'progress',
  'datalist',
  'rp',
  'ruby',
]);

/** Cheap test for whether content could hold one of the elements at all, so the scan is skipped outright on most notes; a `<ruby>` hides nothing of its own. */
const ELEMENT_HINT_REGEX =
  /<(?:details|dialog|noscript|video|audio|canvas|meter|progress|datalist|rp|title|iframe|noframes|script|style|textarea|xmp|noembed|plaintext|template)/i;

const ATTRIBUTE_NAME = String.raw`[a-zA-Z_:][a-zA-Z0-9_.:-]*`;

/** An attribute's optional value; `\x60` is a backtick, which a template literal cannot hold bare. */
const ATTRIBUTE_VALUE = String.raw`(?:\s*=\s*(?:[^\s"'=<>\x60]+|'[^']*'|"[^"]*"))?`;

/** Each attribute of an open tag, its name in group 1. `\s` rather than `[ \t]`, since a tag inside a paragraph may span lines. */
const ATTRIBUTE_REGEX = new RegExp(
  String.raw`\s+(${ATTRIBUTE_NAME})${ATTRIBUTE_VALUE}`,
  'g'
);

/** A complete open tag of one of `names`, the name in the first group and the attributes in the second; a tag that does not parse is text in Reading view and hides nothing. */
function openTagSource(names: string): string {
  return String.raw`<(${names})((?:\s+${ATTRIBUTE_NAME}${ATTRIBUTE_VALUE})*)\s*\/?>`;
}

/** An end tag of one of `names`, the name in the first group; one with attributes, such as `</title x>`, is text in Reading view. */
function endTagSource(names: string): string {
  return String.raw`<\/(${names})\s*>`;
}

const OPEN_TAG_SOURCE = openTagSource(
  'details|dialog|noscript|video|audio|canvas|meter|progress|datalist|rp|ruby|title|iframe|noframes|script|style|textarea|xmp|noembed|plaintext|template'
);

/** A tag that closes the paragraph it sits in and every element open inside it: an open tag of a block-level element, or `</p>`. A `<table>` leaves the paragraph open in Reading view. */
const PARAGRAPH_CLOSER_SOURCE = `${openTagSource(
  'address|article|aside|blockquote|center|details|dialog|dir|div|dl|fieldset|figcaption|figure|footer|header|hgroup|main|menu|nav|ol|p|search|section|summary|ul|h[1-6]|pre|listing|form|li|dd|dt|plaintext|hr|xmp'
)}|${endTagSource('p')}`;

/** Open tags that end an `<rp>` inside a `<ruby>`, where the next annotation closes it; outside one, an `<rp>` nests in another and ends only at its end tag or with its paragraph. */
const RUBY_ANNOTATION_SOURCE = openTagSource('rp|rt|rb|rtc');

/** The tags read inside an `<rp>` inside a `<ruby>`: its end tag only, since an `<rp>` there closes the one before it rather than nesting. */
const RP_IN_RUBY_TAG_SOURCE = endTagSource('rp');

/** For each element, the tags read inside it: an end tag sets group 1, an open tag group 2. The ones that nest read their own open tags too, and `<details>` its `<summary>` tags; a raw text element reads only its end tag, and a `<plaintext>` has none, so nothing ends it. */
const INNER_TAG_SOURCES: Readonly<Record<string, string>> = {
  details: `${endTagSource('details|summary')}|${openTagSource('details|summary')}`,
  dialog: `${endTagSource('dialog')}|${openTagSource('dialog')}`,
  noscript: `${endTagSource('noscript')}|${openTagSource('noscript')}`,
  video: `${endTagSource('video')}|${openTagSource('video')}`,
  audio: `${endTagSource('audio')}|${openTagSource('audio')}`,
  canvas: `${endTagSource('canvas')}|${openTagSource('canvas')}`,
  meter: `${endTagSource('meter')}|${openTagSource('meter')}`,
  progress: `${endTagSource('progress')}|${openTagSource('progress')}`,
  datalist: `${endTagSource('datalist')}|${openTagSource('datalist')}`,
  rp: `${endTagSource('rp')}|${openTagSource('rp')}`,
  ruby: `${endTagSource('ruby')}|${openTagSource('ruby')}`,
  template: `${endTagSource('template')}|${openTagSource('template')}`,
  title: endTagSource('title'),
  iframe: endTagSource('iframe'),
  noframes: endTagSource('noframes'),
  script: endTagSource('script'),
  style: endTagSource('style'),
  textarea: endTagSource('textarea'),
  xmp: endTagSource('xmp'),
  noembed: endTagSource('noembed'),
  plaintext: '(?!)',
};

function hasOpenAttribute(attributes: string): boolean {
  for (const attribute of attributes.matchAll(ATTRIBUTE_REGEX)) {
    if (attribute[1].toLowerCase() === 'open') return true;
  }
  return false;
}

/** Where an element's hidden content ends, and the `<summary>` a `<details>` shows; a summary position is -1 when the summary is absent or, for its end, unclosed. */
interface ElementExtent {
  /** Start of the end tag or of a closer, such as a tag that closes the element's paragraph, or the end of the element's block when it has neither */
  hideEnd: number;
  /** Where the scan for the next element resumes: past the end tag, or `hideEnd` */
  resumeAt: number;
  summaryStart: number;
  summaryEnd: number;
}

/** Read the tags `innerTagSource` matches inside the element `name` whose open tag ends at `tagEnd`, up to `blockEnd`, skipping those `isLiteral` marks or a backslash escapes; a tag `closerSource` matches, when given, ends the element too, though it is not the element's own. */
function readElementExtent(
  content: string,
  name: string,
  innerTagSource: string,
  tagEnd: number,
  blockEnd: number,
  closerSource: string | null,
  isLiteral: (position: number) => boolean
): ElementExtent {
  // A named group, since the inner sources differ in how many groups they set
  const tags = new RegExp(
    closerSource
      ? `${innerTagSource}|(?<closer>${closerSource})`
      : innerTagSource,
    'gi'
  );
  tags.lastIndex = tagEnd;
  // The search runs over the text up to the block's end only, so an element with no end tag costs its block, not the rest of the note; V8 slices without copying
  const block = content.slice(0, blockEnd);
  let depth = 1;
  let summaryStart = -1;
  let summaryEnd = -1;
  for (let tag = tags.exec(block); tag; tag = tags.exec(block)) {
    const tagStop = tag.index + tag[0].length;
    if (isLiteral(tag.index) || isEscaped(content, tag.index)) continue;
    // The scan resumes at the closer, so an element the closer opens, such as a `<details>` or the next `<rp>`, is found
    if (tag.groups?.closer !== undefined) {
      return {
        hideEnd: tag.index,
        resumeAt: tag.index,
        summaryStart,
        summaryEnd,
      };
    }
    const closing = tag[1]?.toLowerCase();
    const opening = tag[2]?.toLowerCase();
    if (opening === name) {
      depth++;
    } else if (closing === name) {
      depth--;
      if (depth === 0) {
        return {
          hideEnd: tag.index,
          resumeAt: tagStop,
          summaryStart,
          summaryEnd,
        };
      }
    } else if (opening === 'summary') {
      if (depth === 1 && summaryStart === -1) summaryStart = tag.index;
    } else if (closing === 'summary') {
      if (summaryStart !== -1 && summaryEnd === -1) summaryEnd = tagStop;
    }
  }
  const hideEnd = Math.max(tagEnd, beforeLineBreak(content, blockEnd));
  return { hideEnd, resumeAt: hideEnd, summaryStart, summaryEnd };
}

/** Where the paragraph whose line ends at `lineEnd`, at quote depth `depth`, ends: the start of the first later line that ends it, never past `limit`. Unlike `findInlineSearchEnd`, a line of text with fewer `>` markers continues the paragraph lazily, as an element's content does in Reading view. `hiddenBlocks` are the blocks `content` holds, as `readParagraphOnlyLine` reads them. */
function findParagraphEnd(
  content: string,
  lineEnd: number,
  depth: number,
  limit: number,
  hiddenBlocks: readonly TextRange[]
): number {
  let start = lineEnd + 1;
  while (start < limit) {
    const end = lineEndAt(content, start);
    const line = content.slice(start, end);
    // Past the line right after the element's, the paragraph holds two lines or more, which no run of `=` or `-` underlines
    const firstLine =
      start === lineEnd + 1
        ? readParagraphOnlyLine(
            content,
            lineStartAt(content, lineEnd),
            line,
            hiddenBlocks
          )
        : null;
    if (!continuesParagraph(line, depth, firstLine)) return start;
    start = end + 1;
  }
  return limit;
}

/** Whether the line starting at `lineStart` holds only spaces and tabs past a quote prefix `depth` levels deep. */
function isBlankAtDepth(
  content: string,
  lineStart: number,
  depth: number
): boolean {
  const line = withoutCarriageReturn(
    content.slice(lineStart, lineEndAt(content, lineStart))
  );
  const prefix = readQuotePrefix(line);
  return prefix.depth === depth && /^[ \t]*$/.test(line.slice(prefix.end));
}

/**
 * Whether the list item `item` sits in a loose list, whose items Reading view wraps in a `<p>`, judged from its paragraph that ends at `paragraphEnd`, at quote depth `depth`: a blank line follows the paragraph, and after it more of the item or the next item of its list.
 *
 * The next item belongs to the list when its marker, the first on its line, sits at the item's own offset and is of its type. A list loose only for a blank line elsewhere counts as tight.
 */
function isInLooseItem(
  content: string,
  item: TextRange,
  paragraphEnd: number,
  depth: number
): boolean {
  if (
    paragraphEnd >= content.length ||
    !isBlankAtDepth(content, paragraphEnd, depth)
  ) {
    return false;
  }
  if (paragraphEnd < item.end) return true;
  let next = paragraphEnd;
  while (next < content.length && isBlankAtDepth(content, next, depth)) {
    next = lineEndAt(content, next) + 1;
  }
  if (next >= content.length) return false;
  const itemLineStart = lineStartAt(content, item.start);
  const offset = item.start - itemLineStart;
  const own = readListMarker(
    content.slice(itemLineStart, lineEndAt(content, item.start)),
    offset
  );
  const nextLine = withoutCarriageReturn(
    content.slice(next, lineEndAt(content, next))
  );
  const marker = readListMarker(nextLine, readQuotePrefix(nextLine).end);
  return (
    own !== null &&
    marker !== null &&
    marker.markerStart === offset &&
    marker.type === own.type
  );
}

/** Raw HTML that adds no node Reading view counts before a `<noscript>`: whitespace, end tags and comments. */
const NODELESS_HTML_REGEX =
  /^(?:\s|<\/[a-zA-Z][a-zA-Z0-9-]*\s*>|<!--[\s\S]*?-->)*$/;

/** Whether the `<noscript>` at `start` is the first node of the top-level shown raw HTML block `shown`, which Reading view shows the content of; a block that starts mid-line, after the closer of the hidden block `hiddenBefore`, starts with that block. */
function isFirstNodeOfShownBlock(
  content: string,
  shown: TextRange,
  hiddenBefore: TextRange | undefined,
  start: number
): boolean {
  const blockStart =
    shown.start > 0 &&
    content[shown.start - 1] !== '\n' &&
    hiddenBefore?.end === shown.start
      ? hiddenBefore.start
      : shown.start;
  return NODELESS_HTML_REGEX.test(content.slice(blockStart, start));
}

/**
 * Every range of `content` Reading view hides inside one of the elements, ascending and non-overlapping; the elements' own tags stay, for the text preview's tag sweep.
 *
 * A tag inside inline code, a comment or a hidden block, or one a backslash escapes, is text.
 * @param blocks - The note's hidden blocks, shown raw HTML blocks, list items and quotes, and top-level lists and quotes, as `findHiddenBlocks` finds them
 * @param isLiteral - Whether a position is inside inline code, a comment or a hidden block
 */
export function findHiddenElementRanges(
  content: string,
  blocks: Pick<
    HiddenBlocks,
    'all' | 'shownHtml' | 'containers' | 'listItems' | 'sections'
  >,
  isLiteral: (position: number) => boolean
): TextRange[] {
  if (!ELEMENT_HINT_REGEX.test(content)) return [];
  const { all: blockRanges, shownHtml } = blocks;
  const ranges: TextRange[] = [];
  const pushRange = (start: number, end: number) => {
    if (end > start) ranges.push({ start, end });
  };
  // Open tags come in ascending order, as the readers need
  const sectionAt = createInnermostRangeReader(blocks.sections);
  const containerAt = createInnermostRangeReader(blocks.containers);
  const tableAt = createInnermostRangeReader(
    findTables(content, blockRanges, blocks.listItems)
  );
  let blockIndex = 0;
  let shownIndex = 0;
  // Where the paragraph the last element sat in ends: an element before it shares that paragraph, so each paragraph is read once, however many elements it holds
  let paragraphEnd = -1;
  // Whether that paragraph is a heading or callout title line, which ends an element on it, and whether Reading view wraps it in a `<p>`
  let paragraphConfined = false;
  let paragraphWrapped = false;
  // Where the `<noscript>` Reading view shows the content of ends, and where the furthest `<ruby>` read so far ends
  let shownNoscriptEnd = -1;
  let rubyEnd = -1;
  // `holder` is the list item or quote around the paragraph, null at the top level
  const readParagraph = (
    start: number,
    holder: TextRange | null,
    limit: number
  ) => {
    if (start < paragraphEnd) return;
    const lineStart = lineStartAt(content, start);
    const lineEnd = lineEndAt(content, start);
    const line = withoutCarriageReturn(content.slice(lineStart, lineEnd));
    const isQuote = holder !== null && content[holder.start] === '>';
    const prefix = readQuotePrefix(line);
    // A quote opened after a list marker, as in `- > a`, lies past the line's own quote prefix, so its markers are counted from it
    const depth =
      isQuote && holder.start >= lineStart + prefix.end
        ? prefix.depth + readQuotePrefix(line, holder.start - lineStart).depth
        : prefix.depth;
    const end = holder ? Math.min(limit, holder.end) : limit;
    paragraphConfined = confinesInlineSpanToLine(line);
    paragraphEnd = paragraphConfined
      ? Math.min(lineEnd, end)
      : findParagraphEnd(content, lineEnd, depth, end, blockRanges);
    paragraphWrapped =
      !paragraphConfined &&
      (!holder ||
        isQuote ||
        isInLooseItem(content, holder, paragraphEnd, depth));
  };
  const openTags = new RegExp(OPEN_TAG_SOURCE, 'gi');
  for (let tag = openTags.exec(content); tag; tag = openTags.exec(content)) {
    const start = tag.index;
    if (isLiteral(start) || isEscaped(content, start)) continue;
    const name = tag[1].toLowerCase();
    // An open `<details>` or `<dialog>` shows its content; elements nested in it are found as the scan goes on
    if ((name === 'details' || name === 'dialog') && hasOpenAttribute(tag[2])) {
      continue;
    }
    if (name === 'noscript' && start < shownNoscriptEnd) continue;
    const tagEnd = start + tag[0].length;

    while (
      blockIndex < blockRanges.length &&
      blockRanges[blockIndex].end <= start
    ) {
      blockIndex++;
    }
    const limit = blockRanges[blockIndex]?.start ?? content.length;
    while (
      shownIndex < shownHtml.length &&
      shownHtml[shownIndex].end <= start
    ) {
      shownIndex++;
    }
    const shown = shownHtml[shownIndex];
    const inShownHtml = !!shown && shown.start <= start;
    const inParagraphElement = IN_PARAGRAPH_ELEMENTS.has(name);
    const section = sectionAt(start);
    const container = containerAt(start);
    let blockEnd: number;
    let closedByParagraph = false;
    if (!inShownHtml && tableAt(start)) {
      // A cell holds its text in no `<p>`, and its end closes every element open inside it
      blockEnd = Math.min(findCellEnd(content, tagEnd), limit);
    } else if (section && (!inParagraphElement || inShownHtml)) {
      // A list or quote renders as one piece of HTML, which a raw text element reads to its end, while the end of a list item or quote closes any other
      blockEnd = RAW_TEXT_ELEMENTS.has(name)
        ? section.end
        : (container ?? section).end;
    } else if (inShownHtml) {
      // No Markdown is parsed in a shown raw HTML block, so only its own end, a line of spaces, ends the element
      blockEnd = Math.min(shown.end, limit);
    } else {
      const holder = section ? (container ?? section) : null;
      readParagraph(start, holder, limit);
      closedByParagraph = paragraphWrapped && inParagraphElement;
      // A tight list's item holds its text in no `<p>`, so only the item's end closes an element there
      blockEnd =
        holder && !paragraphWrapped && !paragraphConfined
          ? holder.end
          : paragraphEnd;
    }

    const inRuby = name === 'rp' && start < rubyEnd;
    const closers = [
      closedByParagraph ? PARAGRAPH_CLOSER_SOURCE : null,
      inRuby ? RUBY_ANNOTATION_SOURCE : null,
    ].filter((source) => source !== null);
    const extent = readElementExtent(
      content,
      name,
      inRuby ? RP_IN_RUBY_TAG_SOURCE : INNER_TAG_SOURCES[name],
      tagEnd,
      inRuby ? Math.min(blockEnd, rubyEnd) : blockEnd,
      closers.length > 0 ? closers.join('|') : null,
      isLiteral
    );
    // The scan goes on inside a `<ruby>` or a shown `<noscript>`, so the elements nested in it are found
    if (name === 'ruby') {
      rubyEnd = Math.max(rubyEnd, extent.hideEnd);
      continue;
    }
    if (
      name === 'noscript' &&
      inShownHtml &&
      !section &&
      isFirstNodeOfShownBlock(
        content,
        shown,
        blockRanges[blockIndex - 1],
        start
      )
    ) {
      shownNoscriptEnd = extent.hideEnd;
      continue;
    }
    if (extent.summaryStart === -1) {
      pushRange(tagEnd, extent.hideEnd);
    } else {
      pushRange(tagEnd, extent.summaryStart);
      pushRange(
        extent.summaryEnd === -1
          ? extent.hideEnd
          : Math.min(extent.summaryEnd, extent.hideEnd),
        extent.hideEnd
      );
    }
    openTags.lastIndex = Math.max(extent.resumeAt, tagEnd);
  }
  return ranges;
}
