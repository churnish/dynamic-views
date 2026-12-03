/**
 * Block-level regions of Markdown source that Obsidian's Reading view does not show as prose: fenced code, indented code, block math (`$$`), block comments (`%%`, `<!--`) and the raw HTML blocks whose text it hides, opened by `<pre>`, `<script>`, `<style>`, `<textarea>`, a processing instruction (`<?`), a declaration (`<!` and a letter) or a CDATA section.
 *
 * The scan also finds the raw HTML blocks Reading view shows as text, opened by a block-level tag or a lone tag, and the text after a hidden raw HTML block's or `<!--` comment's closer on its line, which is raw HTML too: no Markdown inside one is parsed, so no block opens inside it, though it hides nothing itself.
 *
 * One forward pass over the lines, aware of quotes, lists and comments, finds each region and where an unclosed one ends: with its quote or list item, else at the end of the note. An unclosed `<!--`, `<script>`, `<style>` or `<textarea>` inside a quote or list runs on past the end of its item or quote, to its first later closer or the end of the whole top-level quote or list, since the browser reads that as one piece of HTML. The same pass records where each list item and quote ends, and each top-level list or quote, which Reading view renders as one block. The rules follow Obsidian's Reading view as observed at runtime (Obsidian 1.16.0), with these accepted differences:
 * - Lines indented 4 or more columns after an unclosed block ends at a lower quote depth, after a one-line comment with text after its closer, or right after a table row show as text, where Obsidian shows code.
 * - Code indented inside a list item after its first line (such as 8 spaces under `1. item`) shows as text; code on a marker's own line, 5 or more columns past the marker, is found.
 * - Text at rel indent 1 to (content offset - 1) after a blank line keeps a list open, where Obsidian closes it.
 * - Ordered markers wider than 9 digits are not markers, and an ordered marker other than 1 interrupts a paragraph.
 * - A list marker after a task checkbox (`- [ ] - x`) is not read as a marker, where Obsidian opens a nested item.
 * - A fence indented past its item's content offset still opens a fence, where Obsidian reads it as paragraph text.
 * - A quote nested more than 3 spaces deep, or after a tab, counts for depth only inside a list item.
 * - An unclosed math opener followed only by whitespace at its item's content offset at the end of content stays text, where Obsidian renders math.
 * - The text after a block comment's closer is never read as a new block opener here.
 * - A line starting with `>` inside a shown HTML block is read as a quote, so a `>` line holding nothing else ends the block.
 * - A list inside a quote inside a list item is not tracked, so its items record no extent of their own.
 *
 * This module is also the home of the comment delimiters and of the line tests the inline span scans share (`isInlineSpanStopLine`, `confinesInlineSpanToLine`, `findInlineSearchEnd`): they need the block-level line rules here, and keeping them here means `opaque-scan.ts` and `inline-math.ts` never import each other.
 */

/** A half-open span of the source: `start` inclusive, `end` exclusive. */
export interface TextRange {
  start: number;
  end: number;
}

/** `end` moved back before the line break ending at it, so a cut that runs to a line start keeps that line apart from the text before the cut. */
export function beforeLineBreak(content: string, end: number): number {
  let at = end;
  if (content[at - 1] === '\n') at--;
  if (content[at - 1] === '\r') at--;
  return at;
}

/**
 * A reader of the innermost range holding a position, for positions asked in ascending order, so one pass over `ranges` serves every call.
 *
 * `ranges` ascend by start, a range nested in another coming after it, as `HiddenBlocks.containers` do; the reader returns null where no range holds the position.
 */
export function createInnermostRangeReader<Range extends TextRange>(
  ranges: readonly Range[]
): (position: number) => Range | null {
  let next = 0;
  const holding: Range[] = [];
  return (position) => {
    while (next < ranges.length && ranges[next].start <= position) {
      const range = ranges[next++];
      while (
        holding.length > 0 &&
        holding[holding.length - 1].end <= range.start
      ) {
        holding.pop();
      }
      holding.push(range);
    }
    while (holding.length > 0 && holding[holding.length - 1].end <= position) {
      holding.pop();
    }
    return holding.length > 0 ? holding[holding.length - 1] : null;
  };
}

/** A fenced code block, with whether it is an Auto Card Link block. */
export interface FencedCodeBlock extends TextRange {
  isCardlink: boolean;
  /** A cardlink block's body lines with the quote prefix and the opener's indentation removed from each, so its fields start their lines; empty for any other block */
  content: string;
}

/** A list item, from its marker to its end, with where its text starts. */
export interface ListItemRange extends TextRange {
  /** Columns from the end of the list's quote prefix to the item's text */
  contentOffset: number;
  /** `>` markers of the quote the list sits in */
  depth: number;
}

/** Every hidden block of one note; each list is ascending and its ranges half-open. */
export interface HiddenBlocks {
  fenced: FencedCodeBlock[];
  indented: TextRange[];
  math: TextRange[];
  comments: TextRange[];
  /** Raw HTML blocks whose text Reading view hides: it parses no Markdown inside one, and shows a `<pre>`'s text only as a code block and the text of the others not at all */
  html: TextRange[];
  /** Raw HTML blocks Reading view shows as text with no Markdown parsed, each ending at a blank line, and the text after a hidden raw HTML block's or `<!--` comment's closer on its line; not hidden, so not in `all` */
  shownHtml: TextRange[];
  /** Every list item and quote, ascending by start, one opened inside another after it; an item starts at its marker and a quote at its `>` */
  containers: TextRange[];
  /** The list items among `containers`, in the same order */
  listItems: ListItemRange[];
  /** Every top-level list or quote, ascending and disjoint: the block Reading view renders on its own that holds the containers inside it */
  sections: TextRange[];
  /** Every range of the five hidden kinds, ordered by `start`, for callers that cut them */
  all: TextRange[];
}

/**
 * Comment delimiters whose contents Obsidian hides in Reading view, read by both the block scan here and the inline comment scan in `opaque-scan.ts`.
 *
 * Observed in Reading view: embeds inside either form render nothing, an unclosed block comment hides content to the end of its quote or list item, a `<!--` one on to its first later `-->` or the end of the whole top-level quote or list, else to the end of the note, and a delimiter inside code is literal text.
 */
export const COMMENT_DELIMITERS = [
  { form: 'percent', open: '%%', close: '%%' },
  { form: 'html', open: '<!--', close: '-->' },
] as const;

export type CommentDelimiter = (typeof COMMENT_DELIMITERS)[number];

const HEADING_REGEX = /^#{1,6}(?:[ \t]|$)/;
const THEMATIC_BREAK_REGEX = /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST_MARKER_REGEX = /^(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)/;
/** A checkbox needs a space or tab after it, even at the line's end: Reading view shows `- [ ]` as `[ ]`, while `- [ ] ` is an empty task. */
const TASK_CHECKBOX_REGEX = /^\[[^\]]\][ \t]+/;
/** A list marker with nothing after it, read from the marker on. */
const EMPTY_ITEM_TEXT_REGEX = /^\S+[ \t]*$/;
const FENCE_OPENER_REGEX = /^(`{3,}|~{3,})(.*)$/;
const MATH_OPENER_REGEX = /^\${2,}/;
const MATH_CLOSER_REGEX = /(\$+)[ \t]*$/;
/** No space or tab may follow the run: Reading view shows `a` over `== ` as text, and `- ` there opens a list item. */
const SETEXT_UNDERLINE_REGEX = /^(?:=+|-+)$/;
const CALLOUT_TITLE_REGEX = /^\[![\w-]+\]/;
const WHITESPACE_ONLY_REGEX = /^[ \t]*$/;

/** Raw HTML block starts whose text Reading view hides, each with the closer that ends the block, whatever lines come between. Any of the four end tags closes a `<pre>`, `<script>`, `<style>` or `<textarea>` block, whichever tag opened it. */
const HIDDEN_HTML_BLOCKS: readonly { open: RegExp; close: RegExp }[] = [
  {
    open: /^<(?:pre|script|style|textarea)(?=[ \t>]|$)/i,
    close: /<\/(?:pre|script|style|textarea)>/i,
  },
  { open: /^<\?/, close: /\?>/ },
  { open: /^<!\[CDATA\[/, close: /\]\]>/ },
  { open: /^<![a-zA-Z]/, close: />/ },
];

/** A hidden raw HTML block start whose element holds raw text, which the browser ends only at its end tag; a `<pre>` is closed by the end of its list item. */
const RAW_TEXT_BLOCK_REGEX = /^<(?:script|style|textarea)(?=[ \t>]|$)/i;

/** A shown HTML block start that ends a paragraph: a block-level tag name, opening or closing. Inline tags such as `span` or `img` continue it, and a `<pre>` opener is a hidden block, matched first. */
const BLOCK_TAG_REGEX =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|meta|nav|noframes|ol|optgroup|option|p|param|pre|section|source|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=[ \t]|\/?>|$)/i;

/** One attribute of an HTML open tag: a name, and optionally `=` and an unquoted, single-quoted or double-quoted value. */
const HTML_ATTRIBUTE = String.raw`[ \t]+[a-zA-Z_:][a-zA-Z0-9_.:-]*(?:[ \t]*=[ \t]*(?:[^\s"'=<>\x60]+|'[^']*'|"[^"]*"))?`;

/** A shown HTML block start that cannot interrupt a paragraph: one complete open or end tag of any name, with nothing after it on the line. */
const LONE_TAG_REGEX = new RegExp(
  String.raw`^(?:<[a-zA-Z][a-zA-Z0-9-]*(?:${HTML_ATTRIBUTE})*[ \t]*\/?>|<\/[a-zA-Z][a-zA-Z0-9-]*[ \t]*>)[ \t]*$`
);

/** A line's text without the trailing `\r` of a CRLF ending. */
export function withoutCarriageReturn(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

/** The index of the line break ending the line that holds `position`, or the content's length on the last line. */
export function lineEndAt(content: string, position: number): number {
  const newline = content.indexOf('\n', position);
  return newline === -1 ? content.length : newline;
}

/** The index the line holding `position` starts at: past the line break before it, or 0 on the first line. */
export function lineStartAt(content: string, position: number): number {
  // `lastIndexOf` reads a negative start as 0, so position 0 would find a line break there
  return position === 0 ? 0 : content.lastIndexOf('\n', position - 1) + 1;
}

/**
 * The `>` quote markers opening a line: how many, and where the text after them starts.
 *
 * Each marker may follow up to 3 spaces and takes one optional space after it. `maxDepth` stops the read early, to find where an outer container's prefix ends.
 */
export function readQuotePrefix(
  text: string,
  from = 0,
  maxDepth = Infinity
): { depth: number; end: number } {
  let depth = 0;
  let end = from;
  while (depth < maxDepth) {
    let marker = end;
    while (marker - end < 3 && text[marker] === ' ') marker++;
    if (text[marker] !== '>') break;
    depth++;
    end = marker + 1;
    if (text[end] === ' ') end++;
  }
  return { depth, end };
}

/** The column after `char` at `column`: a space advances one, a tab to the next multiple of 4; -1 for any other character. */
function nextColumn(char: string | undefined, column: number): number {
  if (char === ' ') return column + 1;
  if (char === '\t') return column + 4 - (column % 4);
  return -1;
}

/** The leading spaces and tabs from `from`: the column reached and the index after them. */
export function measureIndent(
  text: string,
  from: number,
  startColumn = 0
): { column: number; end: number } {
  let column = startColumn;
  let end = from;
  for (; end < text.length; end++) {
    const next = nextColumn(text[end], column);
    if (next === -1) break;
    column = next;
  }
  return { column, end };
}

/** The `>` markers, up to `maxDepth`, opened inside a list item whose text starts `itemColumn` columns past `from`: the first may sit up to 3 columns past that, deeper than a plain quote prefix read reaches. */
export function readQuoteInItem(
  line: string,
  from: number,
  itemColumn: number,
  maxDepth = Infinity
): { depth: number; end: number } {
  const lead = measureIndent(line, from);
  if (lead.column > itemColumn + 3) return { depth: 0, end: from };
  const quote = readQuotePrefix(line, lead.end, maxDepth);
  return quote.depth > 0 ? quote : { depth: 0, end: from };
}

/** A list marker opening a line's content. Columns count from the content start. */
export interface ListMarker {
  indent: number;
  /** Columns up to the item's text: the marker plus 1 to 4 following spaces */
  contentOffset: number;
  /** `-`, `*` or `+` for a bullet, `.` or `)` for an ordered marker */
  type: string;
  /** Index of the marker itself, past its indentation */
  markerStart: number;
  /** Index of the item's text, past the marker, its spaces and any task checkbox */
  textStart: number;
  /** Whether the item's text is indented code: more than 4 columns past the marker */
  startsCode: boolean;
  /** The marker opening this item's text, as the second `-` of `- - x` does, which opens a nested item on the same line; null when there is none */
  nested: ListMarker | null;
}

/** The list marker that opens the line's content at `from`, at any indent, with any marker nested after it; null when there is none. A thematic break such as `* * *` is not one. */
export function readListMarker(text: string, from: number): ListMarker | null {
  return readMarkerAt(text, from, 0);
}

/** `readListMarker` for content starting at `startColumn`, so a nested marker's columns continue from its outer item's. */
function readMarkerAt(
  text: string,
  from: number,
  startColumn: number
): ListMarker | null {
  const lead = measureIndent(text, from, startColumn);
  const body = text.slice(lead.end);
  const match = LIST_MARKER_REGEX.exec(body);
  if (!match || THEMATIC_BREAK_REGEX.test(body)) return null;
  const markerEnd = lead.end + match[0].length;
  const markerEndColumn = lead.column + match[0].length;
  const gap = measureIndent(text, markerEnd, markerEndColumn);
  const spaces = gap.column - markerEndColumn;
  // An empty item, or one whose text is itself indented code, takes one space as its offset
  const isEmpty = gap.end === text.length;
  const isEmptyOrCode = isEmpty || spaces > 4;
  // Code takes the checkbox-like text after the marker as code
  const checkbox = isEmptyOrCode
    ? null
    : TASK_CHECKBOX_REGEX.exec(text.slice(gap.end));
  return {
    indent: lead.column,
    contentOffset: isEmptyOrCode ? markerEndColumn + 1 : gap.column,
    type: match[0].slice(-1),
    markerStart: lead.end,
    textStart: gap.end + (checkbox ? checkbox[0].length : 0),
    startsCode: !isEmpty && spaces > 4,
    // A marker after a task checkbox (`- [ ] - x`) is left as the item's text
    nested:
      isEmptyOrCode || checkbox
        ? null
        : readMarkerAt(text, gap.end, gap.column),
  };
}

/** The innermost marker of a line's chain of nested markers: the one whose item holds the line's text. */
export function innermostMarker(marker: ListMarker): ListMarker {
  let innermost = marker;
  while (innermost.nested) innermost = innermost.nested;
  return innermost;
}

/** Whether a line's text, past its prefixes and indentation, opens a block that ends a paragraph open above it, when it sits up to 3 columns in: a list item, a heading, a fence, a thematic break or a raw HTML block start other than a lone tag. A run of `=` or `-` ends one only as a setext underline, which `isInlineSpanStopLine` reads against the paragraph's line count. Indentation limits are the caller's to apply. */
export function interruptsParagraphText(body: string): boolean {
  return (
    LIST_MARKER_REGEX.test(body) ||
    HEADING_REGEX.test(body) ||
    THEMATIC_BREAK_REGEX.test(body) ||
    BLOCK_TAG_REGEX.test(body) ||
    HIDDEN_HTML_BLOCKS.some(({ open }) => open.test(body)) ||
    isFenceOpener(body)
  );
}

/**
 * Whether a line ends the paragraph open above it at quote depth `depth`, whose only line is `firstLine`, null once it holds more, so an inline span's closer search stops before it.
 *
 * Stops: a blank line (only spaces after the quote prefix: a tab-only line continues the paragraph), a line of another depth, a list marker at any indent (the inline scans keep no list state), any other block `interruptsParagraphText` names at up to 3 columns, and a run of `=` or `-` that underlines `firstLine` (`isSetextUnderline`). Under a paragraph of two or more lines such a run is text, as `a\nb\n===` shows in Reading view (Obsidian 1.16.0), so `firstLine` matters only to a setext-shaped line: `readParagraphOnlyLine` reads it back for one.
 */
export function isInlineSpanStopLine(
  line: string,
  depth: number,
  firstLine: string | null
): boolean {
  const text = withoutCarriageReturn(line);
  const prefix = readQuotePrefix(text);
  if (prefix.depth !== depth) return true;
  const lead = measureIndent(text, prefix.end);
  const body = text.slice(lead.end);
  if (body === '') return !text.slice(prefix.end).includes('\t');
  if (LIST_MARKER_REGEX.test(body)) return true;
  if (lead.column > 3) return false;
  // `---` is a thematic break wherever it does not underline, so only `=` runs and `--` depend on the paragraph above
  if (SETEXT_UNDERLINE_REGEX.test(body) && !THEMATIC_BREAK_REGEX.test(body)) {
    return firstLine !== null && isSetextUnderline(firstLine, text);
  }
  return interruptsParagraphText(body);
}

/** Whether a line, past its quote prefix and up to 3 columns, opens a list item with no text, as `-` and `1. -` do, which Reading view opens even under paragraph text; a task checkbox, as in `- [ ]`, is text. */
function isEmptyListItem(text: string, quoteEnd: number): boolean {
  const marker = readListMarker(text, quoteEnd);
  return (
    marker !== null &&
    marker.indent <= 3 &&
    EMPTY_ITEM_TEXT_REGEX.test(text.slice(innermostMarker(marker).markerStart))
  );
}

/** Whether a line holds paragraph text: something after its quote prefix and indentation, and not a heading, thematic break or list item with no text. */
export function holdsParagraphText(line: string): boolean {
  const text = withoutCarriageReturn(line);
  const quoteEnd = readQuotePrefix(text).end;
  const lead = measureIndent(text, quoteEnd);
  const body = text.slice(lead.end);
  return (
    body !== '' &&
    !(
      lead.column <= 3 &&
      (HEADING_REGEX.test(body) || THEMATIC_BREAK_REGEX.test(body))
    ) &&
    !isEmptyListItem(text, quoteEnd)
  );
}

/** Whether a line, past its quote prefix and up to 3 columns, holds only a run of `=` or `-`, which may make paragraph text on the line above it a heading (`isSetextUnderline`). */
export function isSetextUnderlineShaped(line: string): boolean {
  const text = withoutCarriageReturn(line);
  const lead = measureIndent(text, readQuotePrefix(text).end);
  return lead.column <= 3 && SETEXT_UNDERLINE_REGEX.test(text.slice(lead.end));
}

/**
 * Whether `underline` makes `text`, the line above it and the only line of its paragraph, a setext heading. The rules follow Reading view as observed at runtime (Obsidian 1.16.0), where a paragraph of two or more lines takes no underline, `a\nb\n===` showing `===` as text:
 * - The underline sits in no deeper quote than the text, and indented no further than the text's column: its item's content offset on a list marker's line, else the text's own indentation, so `a\n ==` and `- a\n   ==` are text.
 * - An underline left of that column or in a shallower quote continues the text lazily, as `===` under `> a` or `- a` does, unless it is a thematic break or a list item with no text, which `---` and `-` there are.
 */
export function isSetextUnderline(text: string, underline: string): boolean {
  const above = withoutCarriageReturn(text);
  const below = withoutCarriageReturn(underline);
  const abovePrefix = readQuotePrefix(above);
  const belowPrefix = readQuotePrefix(below);
  if (belowPrefix.depth > abovePrefix.depth) return false;
  const lead = measureIndent(below, belowPrefix.end);
  const body = below.slice(lead.end);
  if (!SETEXT_UNDERLINE_REGEX.test(body)) return false;
  const marker = readListMarker(above, abovePrefix.end);
  const textColumn = marker
    ? innermostMarker(marker).contentOffset
    : measureIndent(above, abovePrefix.end).column;
  if (lead.column > textColumn) return false;
  const lazy =
    belowPrefix.depth < abovePrefix.depth || lead.column < textColumn;
  return !(
    lazy &&
    (THEMATIC_BREAK_REGEX.test(body) || isEmptyListItem(below, belowPrefix.end))
  );
}

/** How a line meets the paragraph open above it at quote depth `depth`. */
export type ParagraphStep = 'underlines' | 'continues' | 'ends';

/**
 * How a line meets the paragraph open above it at quote depth `depth`, whose only line is `firstLine`, null once it holds more: the line makes it a setext heading (`isSetextUnderline`), continues it, or ends it.
 *
 * A run of `=` or `-` that underlines nothing is paragraph text, unless it is a thematic break or a list item with no text.
 */
export function meetOpenParagraph(
  line: string,
  depth: number,
  firstLine: string | null
): ParagraphStep {
  if (firstLine !== null && isSetextUnderline(firstLine, line)) {
    return 'underlines';
  }
  return continuesParagraph(line, depth, firstLine) ? 'continues' : 'ends';
}

/** Whether a line continues a paragraph open at quote depth `depth`, whose only line is `firstLine`, null once it holds more: it neither ends the paragraph (`isInlineSpanStopLine`) at its own depth nor opens a deeper quote, so a lower-depth line of text continues it lazily. */
export function continuesParagraph(
  line: string,
  depth: number,
  firstLine: string | null
): boolean {
  const lineDepth = readQuotePrefix(withoutCarriageReturn(line)).depth;
  return (
    lineDepth <= depth && !isInlineSpanStopLine(line, lineDepth, firstLine)
  );
}

/** The paragraph a forward read over lines has open: its quote depth, and its only line, null once it holds more. */
export interface OpenParagraph {
  depth: number;
  firstLine: string | null;
}

/** The paragraph left open past `line`, given the one open above it, as `meetOpenParagraph` reads the line. */
export function readParagraphPast(
  line: string,
  paragraph: OpenParagraph | null
): OpenParagraph | null {
  if (paragraph) {
    const step = meetOpenParagraph(line, paragraph.depth, paragraph.firstLine);
    if (step === 'continues')
      return { depth: paragraph.depth, firstLine: null };
    if (step === 'underlines') return null;
  }
  return holdsParagraphText(line)
    ? { depth: readQuotePrefix(line).depth, firstLine: line }
    : null;
}

/** Whether a line holds only spaces past its quote prefix, which ends any paragraph open above it and opens none, so a forward read may start after it. A tab continues a paragraph, so a line holding one is not such a line. */
function closesEveryParagraph(line: string): boolean {
  const text = withoutCarriageReturn(line);
  return /^ *$/.test(text.slice(readQuotePrefix(text).end));
}

/** Whether `[start, end)` overlaps one of `ranges`, which ascend and do not overlap: a binary search for the first range ending past `start`. */
function overlapsSortedRange(
  ranges: readonly TextRange[],
  start: number,
  end: number
): boolean {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ranges[middle].end <= start) low = middle + 1;
    else high = middle;
  }
  return low < ranges.length && ranges[low].start < end;
}

/** The paragraph open past the line starting at `lineStart` of `content`, read forward from the nearest line above it that closes every paragraph or holds part of one of `hiddenBlocks`, or from the start of `content`. A hidden block ends any paragraph above it and opens none, and its own lines, blank ones included, are no paragraph text: `a` under a fence's closer is a paragraph's only line, which `===` can underline. */
function readParagraphAt(
  content: string,
  lineStart: number,
  hiddenBlocks: readonly TextRange[]
): OpenParagraph | null {
  let from = lineStart;
  while (from > 0) {
    const above = lineStartAt(content, from - 1);
    if (
      closesEveryParagraph(content.slice(above, from - 1)) ||
      overlapsSortedRange(hiddenBlocks, above, from - 1)
    ) {
      break;
    }
    from = above;
  }
  let paragraph: OpenParagraph | null = null;
  for (let at = from; at <= lineStart;) {
    const end = lineEndAt(content, at);
    paragraph = readParagraphPast(content.slice(at, end), paragraph);
    at = end + 1;
  }
  return paragraph;
}

/**
 * The `firstLine` that `isInlineSpanStopLine` and `continuesParagraph` read for `next`, the line after the one starting at `lineStart` of `content`: that line when it is the only line of its paragraph so far, else null. Read back only when `next` is setext-shaped, the one case where it matters, so a scan pays for the read only there.
 * @param hiddenBlocks - The hidden blocks `content` still holds, ascending and disjoint, as `HiddenBlocks.all`: a caller reading raw text passes them, so a fence, math block or block comment directly above the paragraph is not read as its text; text with the blocks cut needs none
 */
export function readParagraphOnlyLine(
  content: string,
  lineStart: number,
  next: string,
  hiddenBlocks: readonly TextRange[] = []
): string | null {
  if (!isSetextUnderlineShaped(next)) return null;
  return readParagraphAt(content, lineStart, hiddenBlocks)?.firstLine ?? null;
}

/** Whether the paragraph holding the line `[lineStart, lineEnd)` of `text` goes on past it, so the line's end is not the paragraph's end. */
export function isParagraphContinued(
  text: string,
  lineStart: number,
  lineEnd: number
): boolean {
  if (lineEnd >= text.length) return false;
  const line = text.slice(lineStart, lineEnd);
  if (!holdsParagraphText(line)) return false;
  const nextNewline = text.indexOf('\n', lineEnd + 1);
  const next = text.slice(
    lineEnd + 1,
    nextNewline === -1 ? text.length : nextNewline
  );
  return continuesParagraph(
    next,
    readQuotePrefix(line).depth,
    readParagraphOnlyLine(text, lineStart, next)
  );
}

/** Whether an inline span opened on this line must close on it: a heading line or a callout title line. */
export function confinesInlineSpanToLine(line: string): boolean {
  const text = withoutCarriageReturn(line);
  const prefix = readQuotePrefix(text);
  const lead = measureIndent(text, prefix.end);
  if (lead.column > 3) return false;
  const body = text.slice(lead.end);
  return (
    HEADING_REGEX.test(body) ||
    (prefix.depth > 0 && CALLOUT_TITLE_REGEX.test(body))
  );
}

/**
 * Where a closer search for an inline span opened on the line `[lineStart, lineEnd)` must stop: the end of that line when it confines the span, else the start of the first later line that ends the paragraph, never past `limit`.
 *
 * Callers pass the earliest candidate closer's end as `limit`, so a search that succeeds reads only the lines up to its closer.
 * @param hiddenBlocks - The hidden blocks `content` still holds, as `readParagraphOnlyLine` reads them
 */
export function findInlineSearchEnd(
  content: string,
  lineStart: number,
  lineEnd: number,
  limit: number,
  hiddenBlocks: readonly TextRange[] = []
): number {
  const openerLine = content.slice(lineStart, lineEnd);
  if (confinesInlineSpanToLine(openerLine)) return Math.min(lineEnd, limit);
  const depth = readQuotePrefix(withoutCarriageReturn(openerLine)).depth;
  let start = lineEnd + 1;
  while (start < limit && start <= content.length) {
    const newline = content.indexOf('\n', start);
    const end = newline === -1 ? content.length : newline;
    const line = content.slice(start, end);
    // Past the line right after the opener's, the paragraph holds two lines or more, which no run of `=` or `-` underlines
    const firstLine =
      start === lineEnd + 1
        ? readParagraphOnlyLine(content, lineStart, line, hiddenBlocks)
        : null;
    if (isInlineSpanStopLine(line, depth, firstLine)) return start;
    start = end + 1;
  }
  return limit;
}

/** Whether a fence opener match is refused: a backtick fence's info string may not hold a backtick. */
function isRefusedFence(fence: RegExpExecArray): boolean {
  return fence[1][0] === '`' && fence[2].includes('`');
}

/** Whether text opens a fenced code block: 3 or more backticks or tildes, and for backticks an info string without one. */
function isFenceOpener(body: string): boolean {
  const fence = FENCE_OPENER_REGEX.exec(body);
  return fence !== null && !isRefusedFence(fence);
}

type BlockOpener =
  | { kind: 'fence'; char: string; runLength: number; isCardlink: boolean }
  | { kind: 'math'; runLength: number }
  | { kind: 'comment'; delimiter: CommentDelimiter }
  | { kind: 'html'; close: RegExp; rawText: boolean }
  | { kind: 'shownHtml'; interruptsParagraph: boolean };

/** The block that text starting at `at` opens, if any. Indentation limits are the caller's to apply. */
function readBlockOpener(text: string, at: number): BlockOpener | null {
  const rest = text.slice(at);
  const fence = FENCE_OPENER_REGEX.exec(rest);
  if (fence) {
    if (isRefusedFence(fence)) return null;
    const language = fence[2].trim().split(/\s+/)[0].toLowerCase();
    return {
      kind: 'fence',
      char: fence[1][0],
      runLength: fence[1].length,
      isCardlink: language === 'cardlink' || language === 'embed',
    };
  }
  const math = MATH_OPENER_REGEX.exec(rest);
  if (math) {
    // A `$$` later on the line makes it inline math instead
    return rest.includes('$$', math[0].length)
      ? null
      : { kind: 'math', runLength: math[0].length };
  }
  for (const delimiter of COMMENT_DELIMITERS) {
    if (!rest.startsWith(delimiter.open)) continue;
    // A `%` later on the line makes `%%` an inline comment instead
    if (
      delimiter.form === 'percent' &&
      rest.includes('%', delimiter.open.length)
    ) {
      return null;
    }
    return { kind: 'comment', delimiter };
  }
  const hidden = HIDDEN_HTML_BLOCKS.find(({ open }) => open.test(rest));
  if (hidden) {
    return {
      kind: 'html',
      close: hidden.close,
      rawText: RAW_TEXT_BLOCK_REGEX.test(rest),
    };
  }
  if (BLOCK_TAG_REGEX.test(rest)) {
    return { kind: 'shownHtml', interruptsParagraph: true };
  }
  return LONE_TAG_REGEX.test(rest)
    ? { kind: 'shownHtml', interruptsParagraph: false }
    : null;
}

/** Whether an opener may start a block in place of a paragraph's next line: every one but a lone HTML tag. */
function interruptsParagraph(opener: BlockOpener): boolean {
  return opener.kind !== 'shownHtml' || opener.interruptsParagraph;
}

/** Whether text starting at `at` opens a raw HTML block, shown or hidden, inside which Reading view parses no Markdown. Indentation limits are the caller's to apply. */
export function opensRawHtmlBlock(text: string, at: number): boolean {
  const kind = readBlockOpener(text, at)?.kind;
  return kind === 'html' || kind === 'shownHtml';
}

interface ListItem {
  markerIndent: number;
  contentOffset: number;
  markerType: string;
  /** Index of the item's marker in the content */
  start: number;
}

interface ListState {
  depth: number;
  /** Open items, outermost first; never empty */
  items: readonly ListItem[];
}

interface IndentedCode {
  start: number;
  end: number;
  depth: number;
  /** Columns a line must be indented to continue the code: 4, or 4 past the content offset of the item it opened in */
  minIndent: number;
}

interface ScanLine {
  /** Without the `\r` of a CRLF ending */
  text: string;
  start: number;
  /** Start of the next line, or the content length for the last line */
  next: number;
}

interface LineShape {
  depth: number;
  prefixEnd: number;
  /** Columns of leading whitespace after the quote prefix */
  indent: number;
  bodyStart: number;
  body: string;
  /** Only spaces after the quote prefix */
  blank: boolean;
  /** Only spaces and tabs after the quote prefix */
  containerBlank: boolean;
  /** Columns before the first `>` past an open list's depth, for a line that opens a quote inside the list; -1 otherwise */
  quoteIndent: number;
}

interface PreviousLine {
  blank: boolean;
  containerBlank: boolean;
  /** Start of content, a blank line, a tab-only line after a line that allows it, a heading, a thematic break, or the closing line of a block with nothing after its closer */
  allowsIndentedCode: boolean;
  /** Whether a paragraph or block is still open, which a lower-depth line may continue lazily inside its quote */
  continuable: boolean;
}

const START_OF_CONTENT: PreviousLine = {
  blank: true,
  containerBlank: true,
  allowsIndentedCode: true,
  continuable: false,
};

const TEXT_LINE: PreviousLine = {
  blank: false,
  containerBlank: false,
  allowsIndentedCode: false,
  continuable: true,
};

/** The state a line leaves for the next. */
function lineState(
  shape: LineShape,
  allowsIndentedCode: boolean
): PreviousLine {
  return {
    blank: shape.blank,
    containerBlank: shape.containerBlank,
    allowsIndentedCode,
    continuable: !shape.containerBlank && !isHeadingOrBreak(shape),
  };
}

/** The state a block's closing line leaves: indented code may follow only when nothing but whitespace follows the closer, and a paragraph stays open only after a `%%` comment's, whose text after it is Markdown. */
function afterCloser(rest: string, opener: BlockOpener): PreviousLine {
  const empty = WHITESPACE_ONLY_REGEX.test(rest);
  return {
    ...TEXT_LINE,
    allowsIndentedCode: empty,
    continuable: !empty && isPercentComment(opener),
  };
}

function isPercentComment(opener: BlockOpener): boolean {
  return opener.kind === 'comment' && opener.delimiter.form === 'percent';
}

/** Whether Reading view parses a block as raw HTML, so the text after its closer on the closing line is raw HTML too: a hidden raw HTML block or a `<!--` comment. */
function closesAsRawHtml(opener: BlockOpener): boolean {
  return (
    opener.kind === 'html' ||
    (opener.kind === 'comment' && opener.delimiter.form === 'html')
  );
}

/** Whether the browser reads the rest of a top-level list or quote into the block once its item or quote ends unclosed: a `<!--` comment, or a raw text element's block. */
function runsToSectionEnd(opener: BlockOpener): boolean {
  return (
    (opener.kind === 'comment' && opener.delimiter.form === 'html') ||
    (opener.kind === 'html' && opener.rawText)
  );
}

interface OpenBlock {
  opener: BlockOpener;
  start: number;
  depth: number;
  lineIndex: number;
  /** The list and the item the block sits in when the block opened inside one */
  list: ListState | null;
  item: ListItem | null;
  /** Columns of the opener's indentation, removed from each cardlink body line */
  indentColumns: number;
  linesAfterOpener: number;
  /** Whether any line after the opener holds more than whitespace */
  hasContentLine: boolean;
  cardlinkBody: string[] | null;
  /** Whether the block's item or quote has ended and it runs on to the end of its top-level list or quote, which the browser reads as one piece of HTML: any later closer there still ends it, even one in code */
  pastContainer: boolean;
}

/** How a line affects an open list: keeps it, closes it, or closes it as a fence or `%%` opener, which then opens a top-level block whatever its indent. */
type ListClose = 'stays' | 'closed' | 'closedByOpener';

function splitLines(content: string): ScanLine[] {
  const lines: ScanLine[] = [];
  let start = 0;
  for (const raw of content.split('\n')) {
    const next = Math.min(start + raw.length + 1, content.length);
    lines.push({ text: withoutCarriageReturn(raw), start, next });
    start += raw.length + 1;
  }
  return lines;
}

function innermostItem(list: ListState): ListItem {
  return list.items[list.items.length - 1];
}

/** The open item a line indented `column` columns sits in: the innermost whose content offset the column reaches, else the outermost. */
function itemAtColumn(list: ListState, column: number): ListItem {
  for (let index = list.items.length - 1; index > 0; index--) {
    if (list.items[index].contentOffset <= column) return list.items[index];
  }
  return list.items[0];
}

/**
 * A line's quote depth, indentation and blankness.
 *
 * Inside a list, a `>` the plain prefix read skips (past 3 spaces or after a tab) still opens a quote in an item when it sits at or past that item's content offset or continues a paragraph.
 */
function readLineShape(
  text: string,
  list: ListState | null,
  previousBlank: boolean
): LineShape {
  let { depth, end } = readQuotePrefix(text);
  let quoteIndent = -1;
  if (list && depth >= list.depth) {
    const listPrefixEnd =
      depth === list.depth ? end : readQuotePrefix(text, 0, list.depth).end;
    const gap = measureIndent(text, listPrefixEnd);
    if (depth > list.depth) {
      quoteIndent = gap.column;
    } else if (
      text[gap.end] === '>' &&
      // At any open item's content offset the quote sits inside that item
      (gap.column >= list.items[0].contentOffset || !previousBlank)
    ) {
      quoteIndent = gap.column;
      const afterMarker = gap.end + (text[gap.end + 1] === ' ' ? 2 : 1);
      const nested = readQuotePrefix(text, afterMarker);
      depth += 1 + nested.depth;
      end = nested.end;
    }
  }
  const lead = measureIndent(text, end);
  const body = text.slice(lead.end);
  return {
    depth,
    prefixEnd: end,
    indent: lead.column,
    bodyStart: lead.end,
    body,
    blank: body === '' && !text.slice(end).includes('\t'),
    containerBlank: body === '',
    quoteIndent,
  };
}

function isHeadingOrBreak(shape: LineShape): boolean {
  return (
    shape.indent <= 3 &&
    (HEADING_REGEX.test(shape.body) || THEMATIC_BREAK_REGEX.test(shape.body))
  );
}

/** How a line affects the open list, before the line's own marker, if any, adds an item. */
function readListClose(
  list: ListState,
  shape: LineShape,
  marker: ListMarker | null,
  text: string,
  previous: PreviousLine
): ListClose {
  if (shape.depth < list.depth) return 'closed';
  if (shape.depth > list.depth) {
    // A quote after a blank line stays in the list when it sits at any open item's content offset
    return previous.blank && shape.quoteIndent < list.items[0].contentOffset
      ? 'closed'
      : 'stays';
  }
  if (marker || shape.containerBlank) return 'stays';
  if (shape.indent === 0 && previous.containerBlank) return 'closed';
  if (shape.indent >= list.items[0].contentOffset) return 'stays';
  if (isHeadingOrBreak(shape)) return 'closed';
  // A one-line `%% c %%` is no opener, and `<!--` never closes a list
  const opener = readBlockOpener(text, shape.bodyStart);
  return opener?.kind === 'fence' ||
    (opener?.kind === 'comment' && opener.delimiter.form === 'percent')
    ? 'closedByOpener'
    : 'stays';
}

/** The list with a marker line's items added, one per nested marker: the outermost closes the items it is not nested in. A marker inside a quote in an item leaves the outer list as is. */
function withItem(
  list: ListState | null,
  depth: number,
  marker: ListMarker,
  lineStart: number
): ListState {
  if (list && depth !== list.depth) return list;
  let items: readonly ListItem[] = list ? list.items : [];
  for (let next: ListMarker | null = marker; next; next = next.nested) {
    const item: ListItem = {
      markerIndent: next.indent,
      contentOffset: next.contentOffset,
      markerType: next.type,
      start: lineStart + next.markerStart,
    };
    let kept = items.length;
    while (kept > 0 && next.indent < items[kept - 1].contentOffset) kept--;
    items = [...items.slice(0, kept), item];
  }
  return { depth, items };
}

/** The list without the nested items a line indented `column` columns after a blank line ends: those whose content offset it does not reach. The outermost stays, since the list-close rules decide whether the list ends. */
function closeItemsPast(list: ListState, column: number): ListState {
  let kept = list.items.length;
  while (kept > 1 && column < list.items[kept - 1].contentOffset) kept--;
  return kept === list.items.length
    ? list
    : { depth: list.depth, items: list.items.slice(0, kept) };
}

/** The column that decides which item a line sits in: the first `>` of a quote opened in the list, else the line's own indentation. */
function columnInList(shape: LineShape, list: ListState): number {
  return shape.depth > list.depth ? shape.quoteIndent : shape.indent;
}

/** Whether a lower-depth line ends a block opened inside a quote. Any other lower-depth line, a lone HTML tag included, is lazy content of the block. */
function endsQuote(
  shape: LineShape,
  marker: ListMarker | null,
  text: string
): boolean {
  if (shape.containerBlank || shape.indent >= 4 || marker) return true;
  if (isHeadingOrBreak(shape)) return true;
  const opener = readBlockOpener(text, shape.bodyStart);
  return opener !== null && interruptsParagraph(opener);
}

/**
 * Whether a line ends an unclosed block before it.
 *
 * Checked before the block's closer: a line that both ends the block's list item and could close the block ends the item, and is then read as a new opener.
 */
function endsOpenBlock(
  block: OpenBlock,
  shape: LineShape,
  marker: ListMarker | null,
  text: string,
  previous: PreviousLine
): boolean {
  if (block.pastContainer) {
    return endsSection(block, shape, marker, text, previous);
  }
  if (shape.depth < block.depth && endsQuote(shape, marker, text)) return true;
  // Only a line of spaces ends a shown HTML block: a tab-only line is part of it
  if (
    block.opener.kind === 'shownHtml' &&
    shape.depth === block.depth &&
    shape.blank
  ) {
    return true;
  }
  const { list, item } = block;
  if (!list || !item) return false;
  if (shape.depth === list.depth) {
    // A marker at or past the item's content offset is nested and stays inside
    if (marker && marker.indent < item.contentOffset) return true;
    if (
      !shape.blank &&
      !marker &&
      previous.blank &&
      shape.indent < item.contentOffset
    ) {
      return true;
    }
  }
  // A line that closes the list ends the item too: a fall in quote depth, text at rel indent 0 after a blank line, a heading or break, or a fence or `%%` opener
  return readListClose(list, shape, marker, text, previous) !== 'stays';
}

/** Whether a line ends the top-level list or quote a block opened in, which Reading view renders as one piece of HTML, so an unclosed comment or raw text element inside it runs to its end. */
function endsSection(
  block: OpenBlock,
  shape: LineShape,
  marker: ListMarker | null,
  text: string,
  previous: PreviousLine
): boolean {
  if (block.list && block.list.depth === 0) {
    return readListClose(block.list, shape, marker, text, previous) !== 'stays';
  }
  return shape.depth === 0 && endsQuote(shape, marker, text);
}

/** Where the line closes the block, as an index past the closer, or -1. A fence or math closer takes its line's newline with it, and a shown HTML block has no closer: only `endsOpenBlock` ends it. */
function findCloseEnd(
  block: OpenBlock,
  line: ScanLine,
  shape: LineShape
): number {
  const { opener } = block;
  if (opener.kind === 'shownHtml') return -1;
  if (opener.kind === 'comment') {
    const { close } = opener.delimiter;
    const at = line.text.indexOf(close);
    return at === -1 ? -1 : line.start + at + close.length;
  }
  if (opener.kind === 'html') {
    const closer = opener.close.exec(line.text);
    return closer ? line.start + closer.index + closer[0].length : -1;
  }
  if (shape.depth !== block.depth) return -1;
  if (opener.kind === 'math') {
    const closer = MATH_CLOSER_REGEX.exec(line.text.slice(shape.prefixEnd));
    return closer && closer[1].length >= opener.runLength ? line.next : -1;
  }
  if (shape.indent > 3 && !block.list) return -1;
  let run = 0;
  while (shape.body[run] === opener.char) run++;
  return run >= opener.runLength &&
    WHITESPACE_ONLY_REGEX.test(shape.body.slice(run))
    ? line.next
    : -1;
}

/** Where a comment or hidden raw HTML block closes on its opener's own line, as an index into the line past the closer, or -1. A `%%` opener never does: a later `%` makes it inline. */
function findSameLineClose(
  opener: BlockOpener,
  text: string,
  openerAt: number
): number {
  if (opener.kind === 'html') {
    const closer = opener.close.exec(text.slice(openerAt));
    return closer ? openerAt + closer.index + closer[0].length : -1;
  }
  if (opener.kind !== 'comment' || opener.delimiter.form !== 'html') return -1;
  const { close } = opener.delimiter;
  // The search starts two characters in, so `<!-->` and `<!--->` close on their own line
  const at = text.indexOf(close, openerAt + 2);
  return at === -1 ? -1 : at + close.length;
}

/** Whether a line continues indented code, extending the code past it when it holds text. */
function extendIndentedCode(
  code: IndentedCode,
  shape: LineShape,
  line: ScanLine
): boolean {
  if (shape.depth !== code.depth) return false;
  if (shape.containerBlank) return true;
  if (shape.indent < code.minIndent) return false;
  code.end = line.next;
  return true;
}

/** Whether an HTML block opener continues a list item's paragraph below the innermost item's content offset, where Reading view holds the block to its own line. */
function isLazyListLine(
  list: ListState | null,
  shape: LineShape,
  previous: PreviousLine
): boolean {
  return (
    list !== null &&
    shape.depth === list.depth &&
    !previous.containerBlank &&
    shape.indent < innermostItem(list).contentOffset
  );
}

/**
 * Whether an unclosed math opener stays text, as Obsidian shows it when no line of its own follows it inside its container.
 *
 * In a list item, any non-empty line before the block's end makes it math, and so do empty lines followed by a sibling marker (same indent, same marker type). Elsewhere any line before the end does.
 */
function isTextMathOpener(
  block: OpenBlock,
  endShape: LineShape | null,
  endMarker: ListMarker | null
): boolean {
  const { list, item } = block;
  if (!list || !item || block.depth !== list.depth) {
    return block.linesAfterOpener === 0;
  }
  if (block.hasContentLine) return false;
  const endIsSibling =
    endShape !== null &&
    endShape.depth === list.depth &&
    endMarker !== null &&
    endMarker.indent === item.markerIndent &&
    endMarker.type === item.markerType;
  return !(block.linesAfterOpener > 0 && endIsSibling);
}

/** A cardlink body line with the block's quote prefix and up to `columns` of indentation removed. */
function readCardlinkBodyLine(
  text: string,
  shape: LineShape,
  block: OpenBlock
): string {
  const prefixEnd =
    shape.depth === block.depth
      ? shape.prefixEnd
      : readQuotePrefix(text, 0, block.depth).end;
  let column = 0;
  let index = prefixEnd;
  while (index < text.length) {
    const next = nextColumn(text[index], column);
    if (next === -1 || next > block.indentColumns) break;
    column = next;
    index++;
  }
  return text.slice(index);
}

/** Index of each `>` from `from` up to `end`, outermost first; the quote prefix there holds nothing else but spaces and tabs. */
function findQuoteMarkers(text: string, from: number, end: number): number[] {
  const markers: number[] = [];
  for (
    let at = text.indexOf('>', from);
    at !== -1 && at < end;
    at = text.indexOf('>', at + 1)
  ) {
    markers.push(at);
  }
  return markers;
}

/** How many items, outermost first, two states of a list share. */
function countSharedItems(before: ListState, after: ListState): number {
  let shared = 0;
  while (
    shared < before.items.length &&
    shared < after.items.length &&
    before.items[shared] === after.items[shared]
  ) {
    shared++;
  }
  return shared;
}

/** Orders ranges by start, a range nested in another, which starts with it, after it, as `createInnermostRangeReader` needs. */
function byStartThenOuter(a: TextRange, b: TextRange): number {
  return a.start - b.start || b.end - a.end;
}

/** Ranges sorted by start with every overlapping run merged into one. */
function mergeOverlapping(ranges: TextRange[]): TextRange[] {
  const merged: TextRange[] = [];
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    const last = merged[merged.length - 1];
    if (last && range.start < last.end)
      last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

/**
 * Find every fenced code block, indented code block, block math, block comment and raw HTML block in `content`.
 *
 * A range starts at its opener's line start, or for an opener after a list marker at the opener text, so the marker stays. A fence or math range runs through its closer's newline, a comment or hidden raw HTML range through its closer, and an unclosed block, or a shown HTML block, to where it ends.
 */
export function findHiddenBlocks(content: string): HiddenBlocks {
  const fenced: FencedCodeBlock[] = [];
  const indented: TextRange[] = [];
  const math: TextRange[] = [];
  const comments: TextRange[] = [];
  const html: TextRange[] = [];
  const shownHtml: TextRange[] = [];

  const finish = (
    opener: BlockOpener,
    start: number,
    end: number,
    cardlinkBody: string[] | null = null
  ) => {
    const range = { start, end };
    switch (opener.kind) {
      case 'fence':
        fenced.push({
          ...range,
          isCardlink: opener.isCardlink,
          content: cardlinkBody?.map((line) => `${line}\n`).join('') ?? '',
        });
        break;
      case 'math':
        math.push(range);
        break;
      case 'comment':
        comments.push(range);
        break;
      case 'html':
        html.push(range);
        break;
      case 'shownHtml':
        shownHtml.push(range);
        break;
    }
  };
  // The text after a hidden raw HTML block's or `<!--` comment's closer on its line is raw HTML too, shown with no Markdown parsed
  const addShownRest = (
    opener: BlockOpener,
    start: number,
    rest: string,
    line: ScanLine
  ) => {
    if (closesAsRawHtml(opener) && !WHITESPACE_ONLY_REGEX.test(rest)) {
      shownHtml.push({ start, end: line.next });
    }
  };

  const lines = splitLines(content);
  let list: ListState | null = null;
  let previous = START_OF_CONTENT;
  let open: OpenBlock | null = null;
  let code: IndentedCode | null = null;

  const containers: TextRange[] = [];
  const listItems: ListItemRange[] = [];
  const sectionRanges: TextRange[] = [];
  // Where each open quote level's `>` sits, outermost first
  const quoteStarts: number[] = [];
  // Start of the open top-level list's first item
  let listStart = -1;
  // Start of the run of blank lines before the current line, or -1, so a list or quote ends with its last line of text
  let blankRunStart = -1;
  const closeQuotesAbove = (depth: number, end: number) => {
    while (quoteStarts.length > depth) {
      const start = quoteStarts.pop() as number;
      containers.push({ start, end });
      if (quoteStarts.length === 0) sectionRanges.push({ start, end });
    }
  };
  // Records the items of `before` that `after` no longer holds, and the list itself when it closed
  const closeItems = (
    before: ListState,
    after: ListState | null,
    end: number
  ) => {
    const kept = after ? countSharedItems(before, after) : 0;
    for (let item = before.items.length - 1; item >= kept; item--) {
      const { start, contentOffset } = before.items[item];
      containers.push({ start, end });
      listItems.push({ start, end, contentOffset, depth: before.depth });
    }
    if (!after && before.depth === 0) {
      sectionRanges.push({ start: listStart, end });
    }
  };

  // One pass past the last line, so an unclosed block meets the end of content the same way it meets a line that ends it
  for (let index = 0; index <= lines.length; index++) {
    const line = index < lines.length ? lines[index] : null;
    const shape = line ? readLineShape(line.text, list, previous.blank) : null;
    // Read only on the paths that use it: a block opened outside a list ends only at a lower quote depth, and continuing indented code reads none
    let marker: ListMarker | null | undefined;
    const closeAt = blankRunStart === -1 && line ? line.start : blankRunStart;

    if (line && shape) {
      blankRunStart = shape.containerBlank
        ? blankRunStart === -1
          ? line.start
          : blankRunStart
        : -1;
      // A quote the line's prefix does not reach ends here, unless the line continues its paragraph lazily
      if (shape.depth < quoteStarts.length) {
        if (!shape.containerBlank && previous.continuable) {
          marker = readListMarker(line.text, shape.prefixEnd);
        }
        const lazy =
          !shape.containerBlank &&
          previous.continuable &&
          !endsQuote(shape, marker ?? null, line.text);
        if (!lazy) closeQuotesAbove(shape.depth, closeAt);
      }
      if (shape.depth > quoteStarts.length) {
        const markers = findQuoteMarkers(line.text, 0, shape.prefixEnd);
        for (let level = quoteStarts.length; level < shape.depth; level++) {
          quoteStarts.push(line.start + markers[level]);
        }
      }
    }

    if (open) {
      if (
        line &&
        shape &&
        marker === undefined &&
        (open.list || shape.depth < open.depth)
      ) {
        marker = readListMarker(line.text, shape.prefixEnd);
      }
      let ended =
        !line ||
        !shape ||
        endsOpenBlock(open, shape, marker ?? null, line.text, previous);
      // The block's own Markdown ends with its item or quote, but the browser reads the rest of the top-level list or quote into it
      if (
        ended &&
        line &&
        shape &&
        !open.pastContainer &&
        (open.depth > 0 || open.list) &&
        runsToSectionEnd(open.opener) &&
        !endsSection(open, shape, marker ?? null, line.text, previous)
      ) {
        open.pastContainer = true;
        ended = false;
      }
      if (ended) {
        if (
          open.opener.kind === 'math' &&
          isTextMathOpener(open, shape, marker ?? null)
        ) {
          // Treat the opener line as text and read the lines after it again; they are all empty, so this re-reads only a few
          index = open.lineIndex; // the loop's index++ resumes after the opener
          previous = TEXT_LINE;
          blankRunStart = -1;
          open = null;
          continue;
        }
        finish(
          open.opener,
          open.start,
          line ? line.start : content.length,
          open.cardlinkBody
        );
        open = null;
      } else if (line && shape) {
        const closeEnd = findCloseEnd(open, line, shape);
        if (closeEnd !== -1) {
          finish(open.opener, open.start, closeEnd, open.cardlinkBody);
          const rest = line.text.slice(closeEnd - line.start);
          if (!open.pastContainer)
            addShownRest(open.opener, closeEnd, rest, line);
          previous = afterCloser(rest, open.opener);
          open = null;
          continue;
        }
        open.linesAfterOpener++;
        if (!shape.containerBlank) open.hasContentLine = true;
        open.cardlinkBody?.push(readCardlinkBodyLine(line.text, shape, open));
        previous = lineState(shape, false);
        continue;
      }
    }
    if (!line || !shape) break;

    if (code) {
      if (extendIndentedCode(code, shape, line)) {
        previous = lineState(shape, false);
        continue;
      }
      indented.push({ start: code.start, end: code.end });
      code = null;
    }

    if (marker === undefined) {
      marker = readListMarker(line.text, shape.prefixEnd);
    }

    // A line's effect on the list applies before any block it opens is classed as inside one
    const close = list
      ? readListClose(list, shape, marker, line.text, previous)
      : 'stays';
    let nextList: ListState | null = close === 'stays' ? list : null;
    // With no list open, a marker must sit within 3 columns
    const lineMarker =
      marker && (nextList || marker.indent <= 3) ? marker : null;
    if (lineMarker) {
      nextList = withItem(nextList, shape.depth, lineMarker, line.start);
    } else if (
      nextList &&
      shape.depth === nextList.depth &&
      !shape.containerBlank &&
      previous.containerBlank
    ) {
      nextList = closeItemsPast(nextList, shape.indent);
    }
    if (list) closeItems(list, close === 'stays' ? nextList : null, closeAt);
    if (nextList && (!list || close !== 'stays')) {
      listStart = nextList.items[0].start;
    }
    list = nextList;
    const textMarker = lineMarker ? innermostMarker(lineMarker) : null;

    if (textMarker) {
      // A quote opened right after the marker sits in the item
      const quoted = readQuotePrefix(line.text, textMarker.textStart);
      if (quoted.depth > 0 && quoteStarts.length === shape.depth) {
        for (const at of findQuoteMarkers(
          line.text,
          textMarker.textStart,
          quoted.end
        )) {
          quoteStarts.push(line.start + at);
        }
      }
      // Text more than 4 columns past the marker is indented code, which takes the rest of the line whatever it holds
      if (textMarker.startsCode && list) {
        code = {
          start: line.start + textMarker.textStart,
          end: line.next,
          depth: shape.depth,
          minIndent: innermostItem(list).contentOffset + 4,
        };
        previous = { ...TEXT_LINE, continuable: false };
        continue;
      }
    }

    // While a list is open, a block opener may sit at any indent
    const openerAt = textMarker
      ? textMarker.textStart
      : shape.indent <= 3 || list || close === 'closedByOpener'
        ? shape.bodyStart
        : -1;
    const candidate =
      openerAt === -1 ? null : readBlockOpener(line.text, openerAt);
    // A lone HTML tag opens a block only where no paragraph is open
    const opener =
      candidate &&
      (interruptsParagraph(candidate) ||
        lineMarker !== null ||
        previous.allowsIndentedCode)
        ? candidate
        : null;
    if (opener) {
      const start = line.start + (lineMarker ? openerAt : 0);
      const sameLineClose = findSameLineClose(opener, line.text, openerAt);
      if (sameLineClose !== -1) {
        finish(opener, start, line.start + sameLineClose);
        const rest = line.text.slice(sameLineClose);
        addShownRest(opener, line.start + sameLineClose, rest, line);
        previous = afterCloser(rest, opener);
        continue;
      }
      if (
        (opener.kind === 'html' || opener.kind === 'shownHtml') &&
        !lineMarker &&
        isLazyListLine(list, shape, previous)
      ) {
        finish(opener, start, line.next);
        previous = TEXT_LINE;
        continue;
      }
      open = {
        opener,
        start,
        depth: shape.depth,
        lineIndex: index,
        list,
        // A block on a marker line sits in that line's item, any other in the item its indentation reaches
        item: list
          ? lineMarker
            ? innermostItem(list)
            : itemAtColumn(list, columnInList(shape, list))
          : null,
        indentColumns: textMarker ? textMarker.contentOffset : shape.indent,
        linesAfterOpener: 0,
        hasContentLine: false,
        cardlinkBody: opener.kind === 'fence' && opener.isCardlink ? [] : null,
        pastContainer: false,
      };
      previous = TEXT_LINE;
      continue;
    }

    if (
      !list &&
      !shape.containerBlank &&
      shape.indent >= 4 &&
      previous.allowsIndentedCode
    ) {
      code = {
        start: line.start,
        end: line.next,
        depth: shape.depth,
        minIndent: 4,
      };
      previous = TEXT_LINE;
      continue;
    }

    // A tab-only line keeps the permission the line before it gave: it continues an open paragraph, so it grants none of its own, but it does not take one away
    previous = lineState(
      shape,
      shape.blank ||
        (shape.containerBlank && previous.allowsIndentedCode) ||
        isHeadingOrBreak(shape)
    );
  }
  if (code) indented.push({ start: code.start, end: code.end });
  const contentEnd = blankRunStart === -1 ? content.length : blankRunStart;
  closeQuotesAbove(0, contentEnd);
  if (list) closeItems(list, null, contentEnd);

  const all: TextRange[] = [
    ...fenced,
    ...indented,
    ...math,
    ...comments,
    ...html,
  ]
    .map(({ start, end }) => ({ start, end }))
    .sort((a, b) => a.start - b.start);
  return {
    fenced,
    indented,
    math,
    comments,
    html,
    shownHtml,
    containers: containers.sort(byStartThenOuter),
    listItems: listItems.sort(byStartThenOuter),
    sections: mergeOverlapping(sectionRanges),
    all,
  };
}
