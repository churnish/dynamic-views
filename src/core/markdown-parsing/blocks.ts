/**
 * Block-level regions of Markdown source that Obsidian's Reading view does not show as prose: fenced code, indented code, block math (`$$`) and block comments (`%%`, `<!--`).
 *
 * One forward pass over the lines, aware of quotes, lists and comments, finds each region and where an unclosed one ends: with its quote or list item, else at the end of the note. The rules follow Obsidian's Reading view as observed at runtime (Obsidian 1.16.0), with these accepted differences:
 * - Lines indented 4 or more columns after an unclosed block ends at a lower quote depth, after a one-line comment with text after its closer, or right after a table row show as text, where Obsidian shows code.
 * - Code indented inside a list item (such as 8 spaces under `1. item`) shows as text.
 * - Text at rel indent 1 to (content offset - 1) after a blank line keeps a list open, where Obsidian closes it.
 * - Ordered markers wider than 9 digits are not markers, and an ordered marker other than 1 interrupts a paragraph.
 * - Only the first of two markers on one line (`- - x`) is read as a marker.
 * - A fence indented past its item's content offset still opens a fence, where Obsidian reads it as paragraph text.
 * - A quote nested more than 3 spaces deep, or after a tab, counts for depth only inside a list item.
 * - An unclosed math opener followed only by whitespace at its item's content offset at the end of content stays text, where Obsidian renders math.
 * - Inside a list, an unclosed `<!--` ends with its list item, where Obsidian hides the rest of the note.
 * - The text after a block comment's closer is never read as a new block opener here.
 */

/** A half-open span of the source: `start` inclusive, `end` exclusive. */
export interface TextRange {
  start: number;
  end: number;
}

/** A fenced code block, with whether it is an Auto Card Link block. */
export interface FencedCodeBlock extends TextRange {
  isCardlink: boolean;
  /** A cardlink block's body lines with the quote prefix and the opener's indentation removed from each, so its fields start their lines; empty for any other block */
  content: string;
}

/** Every hidden block of one note; each list is ascending and its ranges half-open. */
export interface HiddenBlocks {
  fenced: FencedCodeBlock[];
  indented: TextRange[];
  math: TextRange[];
  comments: TextRange[];
  /** Every range of the four, ordered by `start`, for callers that cut them */
  all: TextRange[];
}

/**
 * Comment delimiters whose contents Obsidian hides in Reading view.
 *
 * Observed in Reading view: embeds inside either form render nothing, an unclosed block comment hides content to the end of its quote or list item, else to the end of the note, and a delimiter inside code is literal text.
 */
export const COMMENT_DELIMITERS = [
  { open: '%%', close: '%%' },
  { open: '<!--', close: '-->' },
] as const;

/**
 * Match inline code: `` `...` ``, capturing the span's literal text.
 *
 * Deliberately line-bounded, which is stricter than Obsidian. A real code span does cross a soft line break — `` `a\nb` `` renders as one `<code>` element — but it cannot cross a *block* boundary, and modeling where blocks begin is a far larger job than this buys. Line-bounded fails safe: the worst case is a multi-line span whose backticks stay visible, whereas allowing line breaks lets one unpaired backtick swallow the headings, lists, and tables after it.
 *
 * Module-level to avoid recreation on each call, and shared so the extractor, the preview stripper and the inline math cut classify inline code identically.
 */
export const INLINE_CODE_REGEX = /`([^`\n]+)`/g;

const HEADING_REGEX = /^#{1,6}(?:[ \t]|$)/;
const THEMATIC_BREAK_REGEX = /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST_MARKER_REGEX = /^(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)/;
const TASK_CHECKBOX_REGEX = /^\[[^\]]\](?:[ \t]+|$)/;
const FENCE_OPENER_REGEX = /^(`{3,}|~{3,})(.*)$/;
const MATH_OPENER_REGEX = /^\${2,}/;
const MATH_CLOSER_REGEX = /(\$+)[ \t]*$/;
const SETEXT_UNDERLINE_REGEX = /^(?:=+|-+)[ \t]*$/;
const CALLOUT_TITLE_REGEX = /^\[![\w-]+\]/;

/** HTML block starts that end a paragraph: a block-level tag name, opening or closing. Inline tags such as `span` or `img` continue it. */
const HTML_BLOCK_REGEX =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|pre|script|search|section|style|summary|table|tbody|td|textarea|tfoot|th|thead|title|tr|track|ul)(?=[\s/>]|$)/i;

/** A line's text without the trailing `\r` of a CRLF ending. */
function withoutCarriageReturn(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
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

/** The leading spaces and tabs from `from`: the column reached (a tab advances to the next multiple of 4) and the index after them. */
export function measureIndent(
  text: string,
  from: number,
  startColumn = 0
): { column: number; end: number } {
  let column = startColumn;
  let end = from;
  for (; end < text.length; end++) {
    if (text[end] === ' ') column++;
    else if (text[end] === '\t') column += 4 - (column % 4);
    else break;
  }
  return { column, end };
}

/** A list marker opening a line's content. Columns count from the content start. */
export interface ListMarker {
  indent: number;
  /** Columns up to the item's text: the marker plus 1 to 4 following spaces */
  contentOffset: number;
  /** `-`, `*` or `+` for a bullet, `.` or `)` for an ordered marker */
  type: string;
  /** Index of the item's text, past the marker, its spaces and any task checkbox */
  textStart: number;
}

/** The list marker that opens the line's content at `from`, at any indent; null when there is none. A thematic break such as `* * *` is not one. */
export function readListMarker(text: string, from: number): ListMarker | null {
  const lead = measureIndent(text, from);
  const body = text.slice(lead.end);
  const match = LIST_MARKER_REGEX.exec(body);
  if (!match || THEMATIC_BREAK_REGEX.test(body)) return null;
  const markerEnd = lead.end + match[0].length;
  const markerEndColumn = lead.column + match[0].length;
  const gap = measureIndent(text, markerEnd, markerEndColumn);
  const spaces = gap.column - markerEndColumn;
  // An empty item, or one whose text is itself indented code, takes one space as its offset
  const contentOffset =
    gap.end === text.length || spaces > 4 ? markerEndColumn + 1 : gap.column;
  const checkbox = TASK_CHECKBOX_REGEX.exec(text.slice(gap.end));
  return {
    indent: lead.column,
    contentOffset,
    type: match[0].slice(-1),
    textStart: gap.end + (checkbox ? checkbox[0].length : 0),
  };
}

/**
 * Whether a line ends the paragraph an inline span opened in at quote depth `depth`, so the span's closer search stops before it.
 *
 * Stops: a blank line (only spaces after the quote prefix: a tab-only line continues the paragraph), a line of another depth, a list marker at any indent (the inline scans keep no list state), and a heading, fence, thematic break, setext underline or block-level HTML tag at up to 3 columns.
 */
export function isInlineSpanStopLine(line: string, depth: number): boolean {
  const text = withoutCarriageReturn(line);
  const prefix = readQuotePrefix(text);
  if (prefix.depth !== depth) return true;
  const lead = measureIndent(text, prefix.end);
  const body = text.slice(lead.end);
  if (body === '') return !text.slice(prefix.end).includes('\t');
  if (LIST_MARKER_REGEX.test(body)) return true;
  if (lead.column > 3) return false;
  return (
    HEADING_REGEX.test(body) ||
    THEMATIC_BREAK_REGEX.test(body) ||
    SETEXT_UNDERLINE_REGEX.test(body) ||
    HTML_BLOCK_REGEX.test(body) ||
    isFenceOpener(body)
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
 */
export function findInlineSearchEnd(
  content: string,
  lineStart: number,
  lineEnd: number,
  limit: number
): number {
  const openerLine = content.slice(lineStart, lineEnd);
  if (confinesInlineSpanToLine(openerLine)) return Math.min(lineEnd, limit);
  const depth = readQuotePrefix(withoutCarriageReturn(openerLine)).depth;
  let start = lineEnd + 1;
  while (start < limit && start <= content.length) {
    const newline = content.indexOf('\n', start);
    const end = newline === -1 ? content.length : newline;
    if (isInlineSpanStopLine(content.slice(start, end), depth)) return start;
    start = end + 1;
  }
  return limit;
}

/** Whether text opens a fenced code block: 3 or more backticks or tildes, and for backticks an info string without one. */
function isFenceOpener(body: string): boolean {
  const fence = FENCE_OPENER_REGEX.exec(body);
  return fence !== null && !(fence[1][0] === '`' && fence[2].includes('`'));
}

type BlockOpener =
  | { kind: 'fence'; char: string; runLength: number; isCardlink: boolean }
  | { kind: 'math'; runLength: number }
  | { kind: 'comment'; close: '%%' | '-->' };

/** The block that text starting at `at` opens, if any. Indentation limits are the caller's to apply. */
function readBlockOpener(text: string, at: number): BlockOpener | null {
  const rest = text.slice(at);
  const fence = FENCE_OPENER_REGEX.exec(rest);
  if (fence) {
    if (fence[1][0] === '`' && fence[2].includes('`')) return null;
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
  // A `%` later on the line makes `%%` an inline comment instead
  if (rest.startsWith('%%')) {
    return rest.includes('%', 2) ? null : { kind: 'comment', close: '%%' };
  }
  return rest.startsWith('<!--') ? { kind: 'comment', close: '-->' } : null;
}

interface ListItem {
  markerIndent: number;
  contentOffset: number;
  markerType: string;
}

interface ListState {
  depth: number;
  /** Open items, outermost first; never empty */
  items: readonly ListItem[];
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
  /** Start of content, a blank line, a heading, a thematic break, or the closing line of a block with nothing after its closer */
  allowsIndentedCode: boolean;
}

const START_OF_CONTENT: PreviousLine = {
  blank: true,
  containerBlank: true,
  allowsIndentedCode: true,
};

const TEXT_LINE: PreviousLine = {
  blank: false,
  containerBlank: false,
  allowsIndentedCode: false,
};

interface OpenBlock {
  opener: BlockOpener;
  start: number;
  depth: number;
  lineIndex: number;
  /** The list and its innermost item when the block opened inside one */
  list: ListState | null;
  item: ListItem | null;
  /** Columns of the opener's indentation, removed from each cardlink body line */
  indentColumns: number;
  linesAfterOpener: number;
  /** Whether any line after the opener holds more than whitespace */
  hasContentLine: boolean;
  cardlinkBody: string[] | null;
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

/**
 * A line's quote depth, indentation and blankness.
 *
 * Inside a list, a `>` the plain prefix read skips (past 3 spaces or after a tab) still opens a quote in the item when it sits at or past the item's content offset or continues a paragraph.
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
      (gap.column >= innermostItem(list).contentOffset || !previousBlank)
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
    return previous.blank &&
      shape.quoteIndent < innermostItem(list).contentOffset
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
    (opener?.kind === 'comment' && opener.close === '%%')
    ? 'closedByOpener'
    : 'stays';
}

/** The list with a marker line's item added: it closes the items it is not nested in. A marker inside a quote in an item leaves the outer list as is. */
function withItem(
  list: ListState | null,
  depth: number,
  marker: ListMarker
): ListState {
  const item: ListItem = {
    markerIndent: marker.indent,
    contentOffset: marker.contentOffset,
    markerType: marker.type,
  };
  if (!list) return { depth, items: [item] };
  if (depth !== list.depth) return list;
  let kept = list.items.length;
  while (kept > 0 && marker.indent < list.items[kept - 1].contentOffset) kept--;
  return { depth, items: [...list.items.slice(0, kept), item] };
}

/** Whether a lower-depth line ends a block opened inside a quote. Any other lower-depth line is lazy content of the block. */
function endsQuote(
  shape: LineShape,
  marker: ListMarker | null,
  text: string
): boolean {
  if (shape.containerBlank || shape.indent >= 4 || marker) return true;
  return (
    isHeadingOrBreak(shape) || readBlockOpener(text, shape.bodyStart) !== null
  );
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
  if (shape.depth < block.depth && endsQuote(shape, marker, text)) return true;
  const { list, item } = block;
  if (!list || !item) return false;
  if (shape.depth === list.depth) {
    // A marker at or past the item's content offset is nested and stays inside
    if (marker && marker.indent < item.contentOffset) return true;
    if (
      !shape.containerBlank &&
      shape.indent === 0 &&
      previous.containerBlank
    ) {
      return true;
    }
    if (
      !shape.blank &&
      !marker &&
      previous.blank &&
      shape.indent < item.contentOffset
    ) {
      return true;
    }
  }
  return readListClose(list, shape, marker, text, previous) !== 'stays';
}

/** Where the line closes the block, as an index past the closer, or -1. A fence or math closer takes its line's newline with it. */
function findCloseEnd(
  block: OpenBlock,
  line: ScanLine,
  shape: LineShape
): number {
  const { opener } = block;
  if (opener.kind === 'comment') {
    const at = line.text.indexOf(opener.close);
    return at === -1 ? -1 : line.start + at + opener.close.length;
  }
  if (shape.depth !== block.depth) return -1;
  if (opener.kind === 'math') {
    const closer = MATH_CLOSER_REGEX.exec(line.text.slice(shape.prefixEnd));
    return closer && closer[1].length >= opener.runLength ? line.next : -1;
  }
  if (shape.indent > 3 && !block.list) return -1;
  let run = 0;
  while (shape.body[run] === opener.char) run++;
  return run >= opener.runLength && /^[ \t]*$/.test(shape.body.slice(run))
    ? line.next
    : -1;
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
    const next =
      text[index] === ' '
        ? column + 1
        : text[index] === '\t'
          ? column + 4 - (column % 4)
          : Infinity;
    if (next > block.indentColumns) break;
    column = next;
    index++;
  }
  return text.slice(index);
}

/**
 * Find every fenced code block, indented code block, block math and block comment in `content`.
 *
 * A range starts at its opener's line start, or for an opener after a list marker at the opener text, so the marker stays. A fence or math range runs through its closer's newline, a comment range through its closer, and an unclosed block to where it ends.
 */
export function findHiddenBlocks(content: string): HiddenBlocks {
  const fenced: FencedCodeBlock[] = [];
  const indented: TextRange[] = [];
  const math: TextRange[] = [];
  const comments: TextRange[] = [];

  const finish = (block: OpenBlock, end: number) => {
    const range = { start: block.start, end };
    if (block.opener.kind === 'fence') {
      fenced.push({
        ...range,
        isCardlink: block.opener.isCardlink,
        content: block.cardlinkBody?.map((line) => `${line}\n`).join('') ?? '',
      });
    } else if (block.opener.kind === 'math') {
      math.push(range);
    } else {
      comments.push(range);
    }
  };

  const lines = splitLines(content);
  let list: ListState | null = null;
  let previous = START_OF_CONTENT;
  let open: OpenBlock | null = null;
  let code: { start: number; end: number; depth: number } | null = null;

  // One pass past the last line, so an unclosed block meets the end of content the same way it meets a line that ends it
  for (let index = 0; index <= lines.length; index++) {
    const line = index < lines.length ? lines[index] : null;
    const shape = line ? readLineShape(line.text, list, previous.blank) : null;
    const marker =
      line && shape ? readListMarker(line.text, shape.prefixEnd) : null;

    if (open) {
      const ended =
        !line ||
        !shape ||
        endsOpenBlock(open, shape, marker, line.text, previous);
      if (ended) {
        if (
          open.opener.kind === 'math' &&
          isTextMathOpener(open, shape, marker)
        ) {
          // Read the opener line again as text; the lines between are all empty, so this re-reads only a few
          index = open.lineIndex;
          previous = TEXT_LINE;
          open = null;
          continue;
        }
        finish(open, line ? line.start : content.length);
        open = null;
      } else if (line && shape) {
        const closeEnd = findCloseEnd(open, line, shape);
        if (closeEnd !== -1) {
          finish(open, closeEnd);
          const after = line.text.slice(closeEnd - line.start);
          previous = {
            ...TEXT_LINE,
            allowsIndentedCode: /^[ \t]*$/.test(after),
          };
          open = null;
          continue;
        }
        open.linesAfterOpener++;
        if (!shape.containerBlank) open.hasContentLine = true;
        open.cardlinkBody?.push(readCardlinkBodyLine(line.text, shape, open));
        previous = {
          blank: shape.blank,
          containerBlank: shape.containerBlank,
          allowsIndentedCode: false,
        };
        continue;
      }
    }
    if (!line || !shape) break;

    if (code) {
      if (
        shape.depth === code.depth &&
        (shape.containerBlank || shape.indent >= 4)
      ) {
        if (!shape.containerBlank) code.end = line.next;
        previous = {
          ...TEXT_LINE,
          blank: shape.blank,
          containerBlank: shape.containerBlank,
        };
        continue;
      }
      indented.push({ start: code.start, end: code.end });
      code = null;
    }

    // A line's effect on the list applies before any block it opens is classed as inside one
    const close = list
      ? readListClose(list, shape, marker, line.text, previous)
      : 'stays';
    let nextList: ListState | null = close === 'stays' ? list : null;
    // With no list open, a marker must sit within 3 columns
    const lineMarker =
      marker && (nextList || marker.indent <= 3) ? marker : null;
    if (lineMarker) nextList = withItem(nextList, shape.depth, lineMarker);
    list = nextList;

    // While a list is open, a block opener may sit at any indent
    const openerAt = lineMarker
      ? lineMarker.textStart
      : shape.indent <= 3 || list || close === 'closedByOpener'
        ? shape.bodyStart
        : -1;
    const opener =
      openerAt === -1 ? null : readBlockOpener(line.text, openerAt);
    if (opener) {
      const start = line.start + (lineMarker ? openerAt : 0);
      if (opener.kind === 'comment' && opener.close === '-->') {
        // The search starts two characters in, so `<!-->` and `<!--->` close on their own line
        const closeAt = line.text.indexOf('-->', openerAt + 2);
        if (closeAt !== -1) {
          comments.push({ start, end: line.start + closeAt + 3 });
          previous = {
            ...TEXT_LINE,
            allowsIndentedCode: /^[ \t]*$/.test(line.text.slice(closeAt + 3)),
          };
          continue;
        }
      }
      open = {
        opener,
        start,
        depth: shape.depth,
        lineIndex: index,
        list,
        item: list ? innermostItem(list) : null,
        indentColumns: lineMarker ? lineMarker.contentOffset : shape.indent,
        linesAfterOpener: 0,
        hasContentLine: false,
        cardlinkBody: opener.kind === 'fence' && opener.isCardlink ? [] : null,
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
      code = { start: line.start, end: line.next, depth: shape.depth };
      previous = TEXT_LINE;
      continue;
    }

    previous = {
      blank: shape.blank,
      containerBlank: shape.containerBlank,
      allowsIndentedCode: shape.blank || isHeadingOrBreak(shape),
    };
  }
  if (code) indented.push({ start: code.start, end: code.end });

  const all: TextRange[] = [...fenced, ...indented, ...math, ...comments]
    .map(({ start, end }) => ({ start, end }))
    .sort((a, b) => a.start - b.start);
  return { fenced, indented, math, comments, all };
}
