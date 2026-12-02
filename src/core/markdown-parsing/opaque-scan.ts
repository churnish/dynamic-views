/**
 * Positional scanning of Markdown source for regions whose contents must not be treated as ordinary syntax — code (fenced, indented, inline), block math, and comments (block and inline). Those regions are "opaque": syntax written inside one is literal text.
 *
 * Block regions come from `findHiddenBlocks` in `blocks.ts`; this module adds inline code spans and inline comments on top of them.
 *
 * Both the card image extractor and the text preview stripper need the same
 * answer to "is this position inside a comment?". A positional scan and regexes
 * disagree on adjacent delimiters (`<!-- %% -->`) and on delimiters inside
 * indented code. One implementation, one answer.
 */

import {
  COMMENT_DELIMITERS,
  INLINE_CODE_REGEX,
  findHiddenBlocks,
  findInlineSearchEnd,
  type HiddenBlocks,
  type TextRange,
} from './blocks';

/** A cardlink fence whose body an Auto Card Link `image:` field can be read from. */
export interface CardlinkBlock {
  start: number;
  content: string;
}

/**
 * One note's opaque regions, resolved on demand.
 *
 * Every member is lazy and memoized: the extractor runs this on every note in a
 * query, and most notes need only a subset of the passes.
 */
export interface OpaqueScan {
  /** Whether the position sits inside code, block math or a comment. */
  isOpaque(position: number): boolean;
  /** The content with every comment range cut out. */
  cutComments(): string;
  /** The content with every hidden block (fenced, indented, math, block comment) replaced by one empty line. */
  cutBlocks(): string;
  /** Cardlink fences that are not themselves commented out. */
  cardlinkBlocks: CardlinkBlock[];
}

/**
 * Find all inline code ranges (single backticks).
 * Excludes spans starting inside any hidden block.
 */
function findInlineCodeRanges(
  content: string,
  blockRanges: TextRange[]
): TextRange[] {
  const ranges: TextRange[] = [];
  // Reset regex lastIndex (global flag maintains state across calls)
  INLINE_CODE_REGEX.lastIndex = 0;
  let blockIndex = 0;

  for (const match of content.matchAll(INLINE_CODE_REGEX)) {
    const start = match.index;
    const end = start + match[0].length;
    // Matches come in ascending order, so one cursor walks the blocks once
    while (
      blockIndex < blockRanges.length &&
      blockRanges[blockIndex].end <= start
    ) {
      blockIndex++;
    }
    const block = blockRanges[blockIndex];
    if (!block || start < block.start) {
      ranges.push({ start, end });
    }
  }

  return ranges;
}

/**
 * Check if a position falls inside fenced code, indented code, block math or
 * an inline code span.
 *
 * Cardlink blocks are deliberately not treated as code — see the two predicates
 * built in `scanOpaque`.
 */
function isInsideOpaqueBlock(
  position: number,
  blocks: HiddenBlocks,
  inlineRanges: TextRange[]
): boolean {
  // Check fenced blocks (excluding cardlink blocks which we want to parse)
  for (const block of blocks.fenced) {
    if (!block.isCardlink && position >= block.start && position < block.end) {
      return true;
    }
  }

  return (
    isInsideRange(position, blocks.indented) ||
    isInsideRange(position, blocks.math) ||
    isInsideRange(position, inlineRanges)
  );
}

/**
 * Cheap test for whether content could contain a comment at all.
 *
 * Lets the comment scan be skipped outright on the majority of notes, where no
 * opener is present. Derived from `COMMENT_DELIMITERS` so a third syntax cannot
 * be added to one and not the other.
 */
function hasCommentDelimiter(content: string): boolean {
  return COMMENT_DELIMITERS.some(({ open }) => content.includes(open));
}

/**
 * Find all inline comment ranges in content: comments whose opener is not at the start of a line's content, where it opens a block comment instead (see `blocks.ts`).
 *
 * Scanning is strictly left to right and each comment consumes its whole span, so the earliest opener wins and delimiters of the other kind nested inside it are just comment text. Openers inside code or any hidden block are literal, and skipping one resumes the scan immediately after it rather than consuming the delimiter.
 *
 * An inline `%%` closes on its own line. An inline `<!--` closes at the first later `-->` before a line that ends its paragraph (`isInlineSpanStopLine`), on its own line when that is a heading or callout title line, and before the next hidden block, so the extractor agrees with the preview, which cuts blocks first. With no closer, an opener stays literal.
 *
 * Closers are deliberately not code-aware. Verified against Obsidian's renderer:
 * ``Alpha %% hidden `%%` still hidden %% Beta`` renders as
 * ``Alpha ` still hidden %% Beta`` — the first comment closes at the backticked
 * `%%`, leaving the trailing `%%` as an unclosed inline opener that stays literal.
 *
 * Known simplification: CommonMark forbids `--` inside an HTML comment's body,
 * so Obsidian reads `<!-- a <!-- b -->` as the *inner* comment and leaves
 * `<!-- a ` as text. This treats the outer opener as the comment instead, which
 * hides slightly more text. The failure direction is safe — content is hidden,
 * never revealed — and doubly-nested openers do not occur in practice.
 *
 * @param blockRanges - Every hidden block, ascending, as `HiddenBlocks.all`
 * @param isInCode - Predicate telling whether a position sits inside code
 * @returns Ranges with exclusive `end`, in ascending order, non-overlapping
 */
function findInlineCommentRanges(
  content: string,
  blockRanges: TextRange[],
  isInCode: (position: number) => boolean
): TextRange[] {
  const ranges: TextRange[] = [];
  let cursor = 0;
  let blockIndex = 0;
  // First `-->` at or after the last search start; Infinity when none remains
  let nextHtmlCloser = -1;
  // A failed `-->` search fails for every later opener before where it stopped, so those skip it: one search per opener is quadratic on a note of unclosed openers
  let htmlSearchFailedBefore = 0;

  while (cursor < content.length) {
    // Earliest opener at or after the cursor wins, so nesting can't be straddled
    let opener: { start: number; open: string; close: string } | null = null;
    for (const delimiter of COMMENT_DELIMITERS) {
      const start = content.indexOf(delimiter.open, cursor);
      if (start !== -1 && (!opener || start < opener.start)) {
        opener = { start, ...delimiter };
      }
    }
    if (!opener) break;

    while (
      blockIndex < blockRanges.length &&
      blockRanges[blockIndex].end <= opener.start
    ) {
      blockIndex++;
    }
    const nextBlock = blockRanges[blockIndex];
    if (nextBlock && nextBlock.start <= opener.start) {
      cursor = nextBlock.end;
      continue;
    }

    const contentStart = opener.start + opener.open.length;
    if (isInCode(opener.start)) {
      cursor = contentStart;
      continue;
    }

    // CommonMark's degenerate empty comments `<!-->` and `<!--->`, whose closing
    // `>` overlaps the opener's own characters and so is unreachable by the close
    // search below. Without this they read as unclosed and stay literal, while
    // the four-dash `<!---->` works — an inconsistency, not a rule.
    const degenerate =
      opener.open === '<!--' && /^-?>/.exec(content.slice(contentStart));
    if (degenerate) {
      const end = contentStart + degenerate[0].length;
      ranges.push({ start: opener.start, end });
      cursor = end;
      continue;
    }

    const lineStart = content.lastIndexOf('\n', opener.start - 1) + 1;
    const newlineIndex = content.indexOf('\n', opener.start);
    const lineEnd = newlineIndex === -1 ? content.length : newlineIndex;

    if (opener.open === '%%') {
      const closeIndex = content.indexOf(opener.close, contentStart);
      if (closeIndex === -1 || closeIndex >= lineEnd) {
        cursor = contentStart;
        continue;
      }
      const end = closeIndex + opener.close.length;
      ranges.push({ start: opener.start, end });
      cursor = end;
      continue;
    }

    if (opener.start < htmlSearchFailedBefore) {
      cursor = contentStart;
      continue;
    }
    if (nextHtmlCloser < contentStart) {
      const found = content.indexOf(opener.close, contentStart);
      nextHtmlCloser = found === -1 ? Infinity : found;
    }
    const closeEnd = nextHtmlCloser + opener.close.length;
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
    ranges.push({ start: opener.start, end: closeEnd });
    cursor = closeEnd;
  }

  return ranges;
}

/** Check if a position falls inside any half-open range. */
function isInsideRange(position: number, ranges: TextRange[]): boolean {
  return ranges.some((r) => position >= r.start && position < r.end);
}

/**
 * Replace every range in the content.
 * Ranges must be ascending and non-overlapping, as both range finders return.
 */
function replaceRanges(
  content: string,
  ranges: TextRange[],
  replacement: string
): string {
  if (ranges.length === 0) return content;

  let result = '';
  let cursor = 0;
  for (const range of ranges) {
    result += content.slice(cursor, range.start) + replacement;
    cursor = range.end;
  }
  return result + content.slice(cursor);
}

/** Merge two ascending, mutually non-overlapping range lists into one. */
function mergeByStart(first: TextRange[], second: TextRange[]): TextRange[] {
  if (first.length === 0) return second;
  if (second.length === 0) return first;
  return [...first, ...second].sort((a, b) => a.start - b.start);
}

/**
 * Scan one note's content for opaque regions.
 *
 * Every pass is deferred until something asks for it and then memoized, because
 * this runs per card: a note with no comment delimiter never pays for the
 * comment scan, and a caller that only wants cardlink blocks never pays for
 * inline code detection.
 */
export function scanOpaque(content: string): OpaqueScan {
  let blocks: HiddenBlocks | null = null;
  let inline: TextRange[] | null = null;
  let comments: TextRange[] | null = null;
  let cardlinks: CardlinkBlock[] | null = null;

  const getBlocks = () => (blocks ??= findHiddenBlocks(content));
  const getInline = () =>
    (inline ??= findInlineCodeRanges(content, getBlocks().all));

  // Two code predicates that deliberately disagree about cardlink fences.
  //
  // Lenient treats a cardlink fence as transparent. That does NOT protect its
  // `image:` field — that field is parsed out of the block's own content by
  // regex and never consults a position predicate. Leniency's only observable
  // effect is that an `![[...]]` written in a cardlink block's body is extracted
  // as an embed, which is long-standing behavior and left as is.
  //
  // Strict counts a cardlink fence as code, and the comment scan needs that: a
  // `%%` inside a cardlink title or description is literal text, and reading it
  // as an opener would start a comment that never closes and hide every image
  // after it.
  const isInsideCodeLenient = (position: number) =>
    isInsideOpaqueBlock(position, getBlocks(), getInline());

  const isInsideCodeStrict = (position: number) =>
    isInsideCodeLenient(position) ||
    getBlocks().fenced.some(
      (b) => b.isCardlink && position >= b.start && position < b.end
    );

  const getComments = () =>
    (comments ??= hasCommentDelimiter(content)
      ? mergeByStart(
          getBlocks().comments,
          findInlineCommentRanges(content, getBlocks().all, isInsideCodeStrict)
        )
      : []);

  return {
    isOpaque: (position) =>
      isInsideCodeLenient(position) || isInsideRange(position, getComments()),

    cutComments: () => replaceRanges(content, getComments(), ''),

    cutBlocks: () => replaceRanges(content, getBlocks().all, '\n'),

    get cardlinkBlocks() {
      return (cardlinks ??= getBlocks()
        .fenced.filter(
          (b) => b.isCardlink && !isInsideRange(b.start, getComments())
        )
        .map((b) => ({ start: b.start, content: b.content })));
    },
  };
}
