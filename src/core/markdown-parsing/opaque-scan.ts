/**
 * Positional scanning of Markdown source for regions whose contents must not be treated as ordinary syntax — code (fenced, indented, inline), block math, raw HTML blocks and comments (block and inline). Those regions are "opaque": syntax written inside one is literal text.
 *
 * Block regions come from `findHiddenBlocks` in `blocks.ts` and inline code spans from `findInlineCodeSpans` in `inline-code.ts`; this module adds inline comments on top of them.
 *
 * Both the card image extractor and the text preview stripper need the same answer to "is this position inside a comment?", and both take it from one scan of the raw note text. A positional scan and regexes disagree on adjacent delimiters (`<!-- %% -->`) and on delimiters inside indented code. One implementation, one answer.
 */

import {
  COMMENT_DELIMITERS,
  findHiddenBlocks,
  findInlineSearchEnd,
  type CommentDelimiter,
  type HiddenBlocks,
  type TextRange,
} from './blocks';
import { findInlineCodeSpans, isEscaped } from './inline-code';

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
  /** The content with every hidden block (fenced, indented, math, block comment, raw HTML) replaced by one empty line and every inline comment cut out. */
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
 * Find all inline comment ranges in content: comments whose opener is not at the start of a line's content, where it opens a block comment instead (see `blocks.ts`).
 *
 * Scanning is strictly left to right and each comment consumes its whole span, so the earliest opener wins and delimiters of the other kind nested inside it are just comment text. An opener inside inline code or any hidden block is literal, and so is one whose first character a backslash escapes: `\%%x%%` shows `%%x%%`, and the scan resumes at the opener's second character. Inside a shown HTML block a `%%` is literal, since no Markdown is parsed there, while a `<!--` is an HTML comment.
 *
 * An inline `%%` closes on its own line. An inline `<!--` closes at the first later `-->` before a line that ends its paragraph (`isInlineSpanStopLine`), on its own line when that is a heading or callout title line, and before the next hidden block. With no closer, an opener stays literal.
 *
 * Closers are deliberately neither code-aware nor escape-aware. Verified against Obsidian's renderer: ``Alpha %% hidden `%%` still hidden %% Beta`` renders as ``Alpha ` still hidden %% Beta``, and `a %% x \%% y %% b` as `a y %% b`: each comment closes at its first closer, leaving the trailing `%%` as an unclosed inline opener that stays literal.
 *
 * Known simplification: CommonMark forbids `--` inside an HTML comment's body, so Obsidian reads `<!-- a <!-- b -->` as the inner comment and leaves `<!-- a ` as text. This treats the outer opener as the comment instead, which hides slightly more text. The failure direction is safe — content is hidden, never revealed — and doubly-nested openers do not occur in practice.
 *
 * @param blockRanges - Every hidden block, ascending, as `HiddenBlocks.all`
 * @param inlineCode - Every inline code span outside the blocks, ascending
 * @param shownHtml - Every shown HTML block, ascending, as `HiddenBlocks.shownHtml`
 * @returns Ranges with exclusive `end`, in ascending order, non-overlapping
 */
function findInlineCommentRanges(
  content: string,
  blockRanges: TextRange[],
  inlineCode: TextRange[],
  shownHtml: TextRange[]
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
  // First `-->` at or after the last search start; Infinity when none remains
  let nextHtmlCloser = -1;
  // A failed `-->` search fails for every later opener before where it stopped, so those skip it: one search per opener is quadratic on a note of unclosed openers
  let htmlSearchFailedBefore = 0;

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
    if (delimiter.form === 'percent') {
      while (
        shownIndex < shownHtml.length &&
        shownHtml[shownIndex].end <= start
      ) {
        shownIndex++;
      }
      const shown = shownHtml[shownIndex];
      if (shown && shown.start <= start) {
        cursor = contentStart;
        continue;
      }
    }
    if (delimiter.form === 'html') {
      // CommonMark's degenerate empty comments `<!-->` and `<!--->`, whose closing `>` overlaps the opener's own characters and so is unreachable by the close search below. Without this they read as unclosed and stay literal, while the four-dash `<!---->` works — an inconsistency, not a rule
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
      lineStart = content.lastIndexOf('\n', start - 1) + 1;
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

    if (start < htmlSearchFailedBefore) {
      cursor = contentStart;
      continue;
    }
    if (nextHtmlCloser < contentStart) {
      const found = content.indexOf(delimiter.close, contentStart);
      nextHtmlCloser = found === -1 ? Infinity : found;
    }
    const closeEnd = nextHtmlCloser + delimiter.close.length;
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
      closeEnd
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

/** Whether a position falls inside one of `ranges`, which ascend by start and do not overlap: a binary search, since the extractor asks once per embed. */
function isInsideSortedRanges(
  position: number,
  ranges: readonly TextRange[]
): boolean {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const range = ranges[middle];
    if (position < range.start) high = middle - 1;
    else if (position >= range.end) low = middle + 1;
    else return true;
  }
  return false;
}

/** Merge two ascending, mutually non-overlapping range lists into one. */
function mergeByStart(first: TextRange[], second: TextRange[]): TextRange[] {
  if (first.length === 0) return second;
  if (second.length === 0) return first;
  return [...first, ...second].sort((a, b) => a.start - b.start);
}

/** The content with each block range replaced by one empty line, so text on either side never joins, and each inline comment cut out. Both lists ascend, and no comment overlaps a block, since the comment scan skips every block. */
function cutRanges(
  content: string,
  blocks: TextRange[],
  inlineComments: TextRange[]
): string {
  if (blocks.length === 0 && inlineComments.length === 0) return content;
  let result = '';
  let cursor = 0;
  let blockIndex = 0;
  let commentIndex = 0;
  while (blockIndex < blocks.length || commentIndex < inlineComments.length) {
    const takesBlock =
      commentIndex >= inlineComments.length ||
      (blockIndex < blocks.length &&
        blocks[blockIndex].start < inlineComments[commentIndex].start);
    const range = takesBlock
      ? blocks[blockIndex++]
      : inlineComments[commentIndex++];
    result += content.slice(cursor, range.start) + (takesBlock ? '\n' : '');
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
  let opaqueBlocks: readonly TextRange[][] | null = null;
  let cardlinks: CardlinkBlock[] | null = null;

  const getBlocks = () => (blocks ??= findHiddenBlocks(content));
  const getInline = () =>
    (inline ??= findInlineCodeRanges(content, getBlocks().all));
  const getInlineComments = () =>
    (inlineComments ??= hasCommentDelimiter(content)
      ? findInlineCommentRanges(
          content,
          getBlocks().all,
          getInline(),
          getBlocks().shownHtml
        )
      : []);
  const getComments = () =>
    (comments ??= mergeByStart(getBlocks().comments, getInlineComments()));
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

    cutHidden: () => cutRanges(content, getBlocks().all, getInlineComments()),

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
