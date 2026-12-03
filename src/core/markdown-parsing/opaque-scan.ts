/**
 * Positional scanning of Markdown source for regions whose contents must not be treated as ordinary syntax — code (fenced, indented, inline), block math, raw HTML blocks and comments (block and inline). Those regions are "opaque": syntax written inside one is literal text.
 *
 * Block regions come from `findHiddenBlocks` in `blocks.ts` and inline code spans from `findInlineCodeSpans` in `inline-code.ts`; this module adds inline comments on top of them, and for the text preview's cut, the content `findHiddenElementRanges` in `hidden-elements.ts` finds inside HTML elements Reading view hides.
 *
 * Both the card image extractor and the text preview stripper need the same answer to "is this position inside a comment?", and both take it from one scan of the raw note text. A positional scan and regexes disagree on adjacent delimiters (`<!-- %% -->`) and on delimiters inside indented code. One implementation, one answer.
 */

import {
  beforeLineBreak,
  COMMENT_DELIMITERS,
  createInnermostRangeReader,
  findHiddenBlocks,
  findInlineSearchEnd,
  lineStartAt,
  type CommentDelimiter,
  type HiddenBlocks,
  type TextRange,
} from './blocks';
import { findHiddenElementRanges } from './hidden-elements';
import { findInlineCodeSpans, isEscaped } from './inline-code';
import { findCellEnd, findTables, isInDroppedCell, type Table } from './tables';

/** A cardlink fence whose body an Auto Card Link `image:` field can be read from. */
export interface CardlinkBlock {
  start: number;
  content: string;
}

/**
 * One note's opaque regions, resolved on demand.
 *
 * Every range list is computed on first use and memoized, since the extractor runs this on every note in a query and most notes need only a subset of the passes: a note with no comment delimiter never pays for the comment scan, and a caller that only wants cardlink blocks never pays for inline code detection. `cutHidden()` builds a new string per call.
 */
export interface OpaqueScan {
  /** Whether syntax at the position renders nothing: inside code, block math, a raw HTML block (hidden or shown, since neither parses Markdown) or a comment. A cardlink fence's body is not opaque, so an `![[...]]` written there is extracted as an embed, which is long-standing behavior; its `image:` field is read from the block's own body and never consults this. */
  isOpaque(position: number): boolean;
  /** Whether the text from `start` to `end` sits in a table row and runs past the end of its cell, which splits it, so Reading view shows its syntax as text: `![[a.png|100]]` in a cell, where the pipe needs a backslash. Tables are found the first time such text holds a pipe or a line break. */
  crossesTableCell(start: number, end: number): boolean;
  /** Whether the position sits in a table row's cell past the table's column count, which Reading view drops (`isInDroppedCell` in `tables.ts`). Tables are found the first time a position has a pipe before it on its line. */
  isInDroppedTableCell(position: number): boolean;
  /** The content with every hidden block (fenced, indented, math, block comment, raw HTML) replaced by one empty line, and every inline comment and the content `findHiddenElementRanges` finds hidden cut out. */
  cutHidden(): string;
  /** Cardlink fences, each with its body. */
  cardlinkBlocks: CardlinkBlock[];
}

/** Text every cardlink fence opener holds: a fence run's last 3 characters, optional whitespace (what `readBlockOpener`'s `trim()` strips, Unicode spaces included) and the language, in any case. A match across a line break is only a harmless false positive. */
const CARDLINK_OPENER_HINT_REGEX = /[`~]{3}\s*(?:cardlink|embed)/iu;

/** Inline code ranges in the text between hidden blocks: a span never starts inside a block, and a block's start ends a span's line as a line break does. */
function findInlineCodeRanges(
  content: string,
  blockRanges: TextRange[]
): TextRange[] {
  const ranges: TextRange[] = [];
  // First backtick at or after the current gap, searched again only once a gap passes it: a search per gap is quadratic on a note of many blocks and few backticks
  let nextBacktick = content.indexOf('`');
  let gapStart = 0;
  for (
    let index = 0;
    index <= blockRanges.length && nextBacktick !== -1;
    index++
  ) {
    const block = index < blockRanges.length ? blockRanges[index] : null;
    const gapEnd = block ? block.start : content.length;
    if (nextBacktick < gapStart) nextBacktick = content.indexOf('`', gapStart);
    if (nextBacktick !== -1 && nextBacktick < gapEnd) {
      for (const span of findInlineCodeSpans(content, gapStart, gapEnd)) {
        ranges.push({ start: span.start, end: span.end });
      }
    }
    if (block) gapStart = block.end;
  }
  return ranges;
}

/** Cheap test for whether content could hold a comment at all, so the comment scan is skipped outright on the majority of notes, where no opener is present. */
function hasCommentDelimiter(content: string): boolean {
  return COMMENT_DELIMITERS.some(({ open }) => content.includes(open));
}

/**
 * Where an inline `<!--` comment whose text starts at `textStart` ends, past its `-->`, or -1 when it is no comment. Reading view reads a comment in Markdown in CommonMark 0.30's shape (Obsidian 1.16.0): its text may not start with `>` or `->`, end with `-` or hold `--`, so it ends at its first `--`, which must be `-->`.
 *
 * So `<!-- a -- b -->`, `<!--a--->`, `<!-->` and `<!--->` show as text, while `<!---->` and `<!---a-->` are comments.
 */
function findInlineCommentEnd(content: string, textStart: number): number {
  if (
    content.startsWith('>', textStart) ||
    content.startsWith('->', textStart)
  ) {
    return -1;
  }
  const dashes = content.indexOf('--', textStart);
  return dashes !== -1 && content[dashes + 2] === '>' ? dashes + 3 : -1;
}

/**
 * Find all inline comment ranges in content: comments whose opener is not at the start of a line's content, where it opens a block comment instead (see `blocks.ts`).
 *
 * Scanning is strictly left to right and each comment consumes its whole span, so the earliest opener wins and delimiters of the other kind nested inside it are just comment text. An opener inside inline code or any hidden block is literal, and so is one whose first character a backslash escapes: `\%%x%%` shows `%%x%%`, and the scan resumes at the opener's second character. Inside a shown HTML block a `%%` is literal, since no Markdown is parsed there, while a `<!--` is an HTML comment.
 *
 * An inline `%%` closes on its own line. An inline `<!--` is a comment only in the shape `findInlineCommentEnd` reads, closing at its `-->` before a line that ends its paragraph (`isInlineSpanStopLine`), on its own line when that is a heading or callout title line, and before the next hidden block. Any other opener stays literal, since Markdown shows an unclosed or malformed comment in a paragraph as text, and the scan resumes past it, so `<!-- a <!-- b -->` hides only `<!-- b -->`.
 *
 * A `<!--` inside a shown HTML block is raw HTML, so the browser reads the comment to the first `-->` in the rest of the block's HTML, else to its end, `--` inside it, `<!-->` and `<!--->` included. When the block sits in a list or quote, that HTML is the whole top-level list or quote, where Reading view writes a `-->` as typed wherever it sits, in code included.
 *
 * Closers are deliberately neither code-aware nor escape-aware. Verified against Obsidian's renderer: ``Alpha %% hidden `%%` still hidden %% Beta`` renders as ``Alpha ` still hidden %% Beta``, and `a %% x \%% y %% b` as `a y %% b`: each comment closes at its first closer, leaving the trailing `%%` as an unclosed inline opener that stays literal.
 *
 * Accepted difference: Reading view's sanitizer drops an element whose children are all text and comments when its text shows a `<` before a letter, `/` or `!` (Obsidian 1.16.0), so a paragraph holding a kept comment beside a literal one, as `a <!-- x -- y --> b <!-- z --> c` does, shows nothing, while the preview shows its text.
 *
 * @param blockRanges - Every hidden block, ascending, as `HiddenBlocks.all`
 * @param inlineCode - Every inline code span outside the blocks, ascending
 * @param shownHtml - Every shown HTML block, ascending, as `HiddenBlocks.shownHtml`
 * @param sections - Every top-level list and quote, ascending, as `HiddenBlocks.sections`
 * @returns Ranges with exclusive `end`, in ascending order, non-overlapping; one may run over hidden blocks
 */
function findInlineCommentRanges(
  content: string,
  blockRanges: TextRange[],
  inlineCode: TextRange[],
  shownHtml: TextRange[],
  sections: TextRange[]
): TextRange[] {
  const ranges: TextRange[] = [];
  let cursor = 0;
  let blockIndex = 0;
  let codeIndex = 0;
  let shownIndex = 0;
  // Each delimiter's first opener at or after the cursor, searched again only once the cursor passes it: searching for both kinds per opener is quadratic on a note dense in one kind and short of the other
  const nextOpenAt = COMMENT_DELIMITERS.map(() => -1);
  // The line holding the current opener, kept while later openers sit on it: finding it per opener is quadratic on a long line of openers
  let lineStart = 0;
  let lineEnd = -1;
  // First `-->` at or after the last search start, read for a `<!--` in a shown HTML block; Infinity when none remains
  let nextHtmlCloser = -1;
  // An inline `<!--` whose `-->` lies past its paragraph or the next block fails every later opener before that point too, since a later opener's text starts past the first one's `--`, so those skip the search
  let htmlSearchFailedBefore = 0;
  // Openers come in ascending order, as the reader needs
  const sectionAt = createInnermostRangeReader(sections);

  while (cursor < content.length) {
    // Earliest opener at or after the cursor wins, so nesting can't be straddled
    let delimiter: CommentDelimiter | null = null;
    let start = Infinity;
    for (let index = 0; index < COMMENT_DELIMITERS.length; index++) {
      if (nextOpenAt[index] < cursor) {
        const found = content.indexOf(COMMENT_DELIMITERS[index].open, cursor);
        nextOpenAt[index] = found === -1 ? Infinity : found;
      }
      if (nextOpenAt[index] < start) {
        start = nextOpenAt[index];
        delimiter = COMMENT_DELIMITERS[index];
      }
    }
    if (!delimiter) break;

    while (
      blockIndex < blockRanges.length &&
      blockRanges[blockIndex].end <= start
    ) {
      blockIndex++;
    }
    const nextBlock = blockRanges[blockIndex];
    if (nextBlock && nextBlock.start <= start) {
      cursor = nextBlock.end;
      continue;
    }

    while (
      codeIndex < inlineCode.length &&
      inlineCode[codeIndex].end <= start
    ) {
      codeIndex++;
    }
    const code = inlineCode[codeIndex];
    if (code && code.start <= start) {
      cursor = code.end;
      continue;
    }

    if (isEscaped(content, start)) {
      cursor = start + 1;
      continue;
    }

    const contentStart = start + delimiter.open.length;
    while (
      shownIndex < shownHtml.length &&
      shownHtml[shownIndex].end <= start
    ) {
      shownIndex++;
    }
    const shown =
      shownHtml[shownIndex]?.start <= start ? shownHtml[shownIndex] : null;
    if (delimiter.form === 'percent' && shown) {
      cursor = contentStart;
      continue;
    }
    if (delimiter.form === 'html' && shown) {
      // The browser's empty comments `<!-->` and `<!--->`, whose closing `>` overlaps the opener's own characters and so is unreachable by the close search below. In Markdown, outside raw HTML, both show as text (`findInlineCommentEnd`)
      const degenerate = content.startsWith('>', contentStart)
        ? 1
        : content.startsWith('->', contentStart)
          ? 2
          : 0;
      if (degenerate) {
        const end = contentStart + degenerate;
        ranges.push({ start, end });
        cursor = end;
        continue;
      }
    }

    if (start > lineEnd) {
      lineStart = lineStartAt(content, start);
      const newline = content.indexOf('\n', start);
      lineEnd = newline === -1 ? content.length : newline;
    }

    if (delimiter.form === 'percent') {
      const closeIndex = content.indexOf(delimiter.close, contentStart);
      if (closeIndex === -1 || closeIndex >= lineEnd) {
        cursor = contentStart;
        continue;
      }
      const end = closeIndex + delimiter.close.length;
      ranges.push({ start, end });
      cursor = end;
      continue;
    }

    if (start < htmlSearchFailedBefore && !shown) {
      cursor = contentStart;
      continue;
    }
    if (shown) {
      if (nextHtmlCloser < contentStart) {
        const found = content.indexOf(delimiter.close, contentStart);
        nextHtmlCloser = found === -1 ? Infinity : found;
      }
      const shownCloseEnd = nextHtmlCloser + delimiter.close.length;
      const htmlEnd = (sectionAt(start) ?? shown).end;
      const end =
        shownCloseEnd <= htmlEnd
          ? shownCloseEnd
          : beforeLineBreak(content, htmlEnd);
      ranges.push({ start, end: Math.max(end, contentStart) });
      cursor = Math.max(end, contentStart);
      continue;
    }
    const closeEnd = findInlineCommentEnd(content, contentStart);
    if (closeEnd === -1) {
      cursor = contentStart;
      continue;
    }
    const blockStart = nextBlock ? nextBlock.start : content.length;
    if (closeEnd > blockStart) {
      htmlSearchFailedBefore = blockStart;
      cursor = contentStart;
      continue;
    }
    const searchEnd = findInlineSearchEnd(
      content,
      lineStart,
      lineEnd,
      closeEnd,
      blockRanges
    );
    if (searchEnd < closeEnd) {
      htmlSearchFailedBefore = searchEnd;
      cursor = contentStart;
      continue;
    }
    ranges.push({ start, end: closeEnd });
    cursor = closeEnd;
  }

  return ranges;
}

/** The one of `ranges`, which ascend by start and do not overlap, that holds a position, or null: a binary search, since the extractor asks once per embed. */
function findSortedRange<Range extends TextRange>(
  position: number,
  ranges: readonly Range[]
): Range | null {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const range = ranges[middle];
    if (position < range.start) high = middle - 1;
    else if (position >= range.end) low = middle + 1;
    else return range;
  }
  return null;
}

/** Whether a position falls inside one of `ranges`, which ascend by start and do not overlap. */
function isInsideSortedRanges(
  position: number,
  ranges: readonly TextRange[]
): boolean {
  return findSortedRange(position, ranges) !== null;
}

/** Two ascending range lists as one, ascending by start. */
function mergeByStart(first: TextRange[], second: TextRange[]): TextRange[] {
  if (first.length === 0) return second;
  if (second.length === 0) return first;
  return [...first, ...second].sort((a, b) => a.start - b.start);
}

/** Two ascending range lists as one, ascending, with ranges that overlap joined: a hidden element's content can hold a whole comment. */
function unionByStart(first: TextRange[], second: TextRange[]): TextRange[] {
  if (first.length === 0) return second;
  if (second.length === 0) return first;
  const union: TextRange[] = [];
  for (const range of mergeByStart(first, second)) {
    const last = union[union.length - 1];
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      union.push({ start: range.start, end: range.end });
    }
  }
  return union;
}

/** The content with each block range replaced by one empty line, so text on either side never joins, and each inline range cut out. Both lists ascend; an inline range never starts inside a block, since the inline scans skip every block, but one may run over blocks, and a block inside it adds nothing. */
function cutRanges(
  content: string,
  blocks: TextRange[],
  inlineRanges: TextRange[]
): string {
  if (blocks.length === 0 && inlineRanges.length === 0) return content;
  let result = '';
  let cursor = 0;
  let blockIndex = 0;
  let inlineIndex = 0;
  while (blockIndex < blocks.length || inlineIndex < inlineRanges.length) {
    const takesBlock =
      inlineIndex >= inlineRanges.length ||
      (blockIndex < blocks.length &&
        blocks[blockIndex].start < inlineRanges[inlineIndex].start);
    const range = takesBlock
      ? blocks[blockIndex++]
      : inlineRanges[inlineIndex++];
    if (range.end <= cursor) continue;
    result +=
      content.slice(cursor, Math.max(cursor, range.start)) +
      (takesBlock ? '\n' : '');
    cursor = range.end;
  }
  return result + content.slice(cursor);
}

/** Scan one note's content for opaque regions; see `OpaqueScan` for what each pass costs and when it runs. */
export function scanOpaque(content: string): OpaqueScan {
  let blocks: HiddenBlocks | null = null;
  let inline: TextRange[] | null = null;
  let inlineComments: TextRange[] | null = null;
  let comments: TextRange[] | null = null;
  let hiddenElements: TextRange[] | null = null;
  let opaqueBlocks: readonly TextRange[][] | null = null;
  let cardlinks: CardlinkBlock[] | null = null;
  let tables: Table[] | null = null;

  const getBlocks = () => (blocks ??= findHiddenBlocks(content));
  const getInline = () =>
    (inline ??= findInlineCodeRanges(content, getBlocks().all));
  const getInlineComments = () =>
    (inlineComments ??= hasCommentDelimiter(content)
      ? findInlineCommentRanges(
          content,
          getBlocks().all,
          getInline(),
          getBlocks().shownHtml,
          getBlocks().sections
        )
      : []);
  // A union, since an inline comment may run over a block comment, and the binary search needs ranges that do not overlap
  const getComments = () =>
    (comments ??= unionByStart(getBlocks().comments, getInlineComments()));
  const getHiddenElements = () =>
    (hiddenElements ??= findHiddenElementRanges(
      content,
      getBlocks(),
      (position) =>
        isInsideSortedRanges(position, getBlocks().all) ||
        isInsideSortedRanges(position, getInline()) ||
        isInsideSortedRanges(position, getInlineComments())
    ));
  const getTables = () =>
    (tables ??= findTables(content, getBlocks().all, getBlocks().listItems));
  // Each list `isOpaque` searches besides inline code and comments; a cardlink fence is left out, so the embeds in its body extract
  const getOpaqueBlocks = () =>
    (opaqueBlocks ??= [
      getBlocks().fenced.filter((block) => !block.isCardlink),
      getBlocks().indented,
      getBlocks().math,
      getBlocks().html,
      getBlocks().shownHtml,
    ]);

  return {
    isOpaque: (position) =>
      getOpaqueBlocks().some((ranges) =>
        isInsideSortedRanges(position, ranges)
      ) ||
      isInsideSortedRanges(position, getInline()) ||
      isInsideSortedRanges(position, getComments()),

    crossesTableCell: (start, end) => {
      // Only a pipe or a line break can end a cell, so other text skips the table scan
      const text = content.slice(start, end);
      return (
        (text.includes('|') || text.includes('\n')) &&
        isInsideSortedRanges(start, getTables()) &&
        findCellEnd(content, start) < end
      );
    },

    isInDroppedTableCell: (position) => {
      // A cell past the first sits after a pipe on its line, so other text skips the table scan
      if (
        !content.slice(lineStartAt(content, position), position).includes('|')
      ) {
        return false;
      }
      const table = findSortedRange(position, getTables());
      return table !== null && isInDroppedCell(content, table, position);
    },

    cutHidden: () =>
      cutRanges(
        content,
        getBlocks().all,
        unionByStart(getInlineComments(), getHiddenElements())
      ),

    get cardlinkBlocks() {
      // No comment filter is needed: the block scan opens nothing inside a block comment, and an inline comment never spans the start of a hidden block
      return (cardlinks ??= CARDLINK_OPENER_HINT_REGEX.test(content)
        ? getBlocks()
            .fenced.filter((block) => block.isCardlink)
            .map((block) => ({ start: block.start, content: block.content }))
        : []);
    },
  };
}
