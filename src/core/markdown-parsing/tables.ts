/**
 * Tables, which Reading view renders cell by cell: found so the text preview can drop them whole, so the hidden element scan can end an element with its cell, and so the image extractor can skip an embed a cell's end splits or a cell Reading view drops.
 *
 * A table is a header row, a delimiter row right below it, and every row below that up to the first line that is no row. The rules follow Reading view as observed at runtime (Obsidian 1.16.0):
 * - A header row holds a pipe past its optional leading pipe, an escaped one or one inside a code span included, so `a \| b` can head a table while `| a` cannot. A heading or callout title line heads none, and neither does a line that opens a raw HTML block, such as `<div>a | b</div>`.
 * - A table does not interrupt a paragraph: the line above its header holds no paragraph text, or sits in a shallower quote, or is a callout title, or the header opens a list item. An empty list item such as `-` holds no paragraph text, and neither does a setext underline (`isSetextUnderline` in `blocks.ts`), while a run of `=` under a paragraph of two lines is paragraph text. The line that ends a table may head the next one.
 * - A delimiter row holds cells of `-`, `:`, spaces and tabs, each with a `-` or `:`, all but the last ended by a pipe, so `-|` and `|:|` are delimiter rows while `|-` and `| -` are not. Its cell count need not match the header's: it sets the table's column count, and every row, the header included, drops the cells past it.
 * - The delimiter row and every row below it open with a pipe exactly when the header does, and a row holds a pipe past any leading one. Any other line ends the table, whatever block it would open elsewhere: `# a | b` and `- a | b` are rows of a table with no leading pipe, however far its header is indented.
 * - A row reads past at most as many `>` markers as its header sits in, so a row in a deeper quote ends the table. A row in a shallower quote, or in none, or in no quote inside the list item whose quote holds the header, goes on with the table only where it would continue a paragraph lazily: one that opens a list item, heading, fence or raw HTML block, or that sits 4 or more columns in, as indented code, ends it.
 * - Inside a list item, a quote may sit up to 3 columns past the item's content offset, so 4 or more spaces deep in a nested item, and a list marker left of that offset opens the next item of an outer list and ends the table.
 */

import {
  confinesInlineSpanToLine,
  createInnermostRangeReader,
  findHiddenBlocks,
  innermostMarker,
  interruptsParagraphText,
  lineEndAt,
  lineStartAt,
  measureIndent,
  opensRawHtmlBlock,
  readListMarker,
  readParagraphPast,
  readQuoteInItem,
  readQuotePrefix,
  withoutCarriageReturn,
  type ListItemRange,
  type OpenParagraph,
  type TextRange,
} from './blocks';
import { isEscaped } from './inline-code';

/** A delimiter row past its quote prefix, trimmed. `[-: \t]` excludes the pipe, so each cell ends at one place and the match never backtracks. */
const DELIMITER_ROW_REGEX =
  /^\|?(?:[ \t]*[-:][-: \t]*\|)+(?:[ \t]*[-:][-: \t]*)?$/;

/** Leading `>` markers and whitespace with two columns of indentation in them, which a line needs before its text can sit in a list item, whose content offset is 2 or more. */
const ITEM_INDENT_HINT_REGEX = /^[ \t>]*(?:\t| {2})/;

/** What every row of a table is read against, taken from its header row. */
export interface TableHeader {
  /** `>` markers outside the list item holding the table, each read past up to 3 spaces */
  outerDepth: number;
  /** `>` markers opened inside that list item, as in `- > | a |` */
  innerDepth: number;
  leadingPipe: boolean;
  /** Content offset of the list item holding the table, counted from the end of the outer quote prefix; 0 outside any item */
  itemColumn: number;
  opensListItem: boolean;
  /** The list item the header sits in when it opens none, against which the line above is read */
  item: ListItemRange | null;
  /** Index into the header line where its row text starts, past its prefixes and indentation */
  rowStart: number;
}

/** A table, from its header row's line start to the end of its last row's line. */
export interface Table extends TextRange {
  header: TableHeader;
  /** Cells in the delimiter row, past which Reading view drops a row's cells */
  columns: number;
}

/** The line starting at `lineStart`, without its line break. */
function readLine(content: string, lineStart: number): string {
  return withoutCarriageReturn(
    content.slice(lineStart, lineEndAt(content, lineStart))
  );
}

/** The `>` markers a line sits past, read as a line of the list item `item` when one is given. */
function readQuoteDepth(line: string, item: ListItemRange | null): number {
  if (!item) return readQuotePrefix(line).depth;
  const outer = readQuotePrefix(line, 0, item.depth);
  return (
    outer.depth + readQuoteInItem(line, outer.end, item.contentOffset).depth
  );
}

/** The header a line could open a table with, or null when it cannot head one; `findItem` returns the list item holding the line, which only an indented line can sit in. */
function readHeader(
  line: string,
  findItem: () => ListItemRange | null
): TableHeader | null {
  if (confinesInlineSpanToLine(line)) return null;
  const prefix = readQuotePrefix(line);
  const marker = readListMarker(line, prefix.end);
  let outerDepth = prefix.depth;
  let innerDepth = 0;
  let textStart = prefix.end;
  let itemColumn = 0;
  let item: ListItemRange | null = null;
  if (marker) {
    const innermost = innermostMarker(marker);
    const quoteInItem = readQuotePrefix(line, innermost.textStart);
    innerDepth = quoteInItem.depth;
    textStart = quoteInItem.end;
    itemColumn = innermost.contentOffset;
  } else if (ITEM_INDENT_HINT_REGEX.test(line)) {
    item = findItem();
    const outer = item ? readQuotePrefix(line, 0, item.depth) : null;
    // A line whose text falls short of the item's sits outside it, as the list's end leaves it
    if (
      item &&
      outer &&
      measureIndent(line, outer.end).column >= item.contentOffset
    ) {
      const inner = readQuoteInItem(line, outer.end, item.contentOffset);
      outerDepth = outer.depth;
      innerDepth = inner.depth;
      textStart = inner.end;
      itemColumn = item.contentOffset;
    } else {
      item = null;
    }
  }
  const bodyStart = measureIndent(line, textStart).end;
  const text = line.slice(bodyStart).trimEnd();
  const leadingPipe = text.startsWith('|');
  if (!text.includes('|', leadingPipe ? 1 : 0)) return null;
  if (opensRawHtmlBlock(line, bodyStart)) return null;
  return {
    outerDepth,
    innerDepth,
    leadingPipe,
    itemColumn,
    opensListItem: marker !== null,
    item,
    rowStart: bodyStart,
  };
}

/** Where a line below a header starts its row text, past up to the header's depth of `>` markers and its indentation; null when a list marker left of the item's text opens it, or when the line sits in a shallower quote than the header and would not continue a paragraph there. */
function readRowStart(line: string, header: TableHeader): number | null {
  const outer = readQuotePrefix(line, 0, header.outerDepth);
  // No marker sits left of column 0, so a table outside any list item skips the read
  const marker = header.itemColumn > 0 ? readListMarker(line, outer.end) : null;
  if (marker && marker.indent < header.itemColumn) return null;
  const inner = readQuoteInItem(
    line,
    outer.end,
    header.itemColumn,
    header.innerDepth
  );
  const lead = measureIndent(line, inner.end);
  if (outer.depth < header.outerDepth || inner.depth < header.innerDepth) {
    // A lazy row's columns count from the item's text when it still sits in the item's quote, else from its own quote prefix
    const column =
      lead.column - (outer.depth === header.outerDepth ? header.itemColumn : 0);
    if (column > 3 || interruptsParagraphText(line.slice(lead.end))) {
      return null;
    }
  }
  return lead.end;
}

/** A line below a header as the table reads it, trimmed; null when `readRowStart` finds no row text. */
function readRowText(line: string, header: TableHeader): string | null {
  const start = readRowStart(line, header);
  return start === null ? null : line.slice(start).trimEnd();
}

/** A delimiter row's text, or null when the line is none. */
function readDelimiterRow(line: string, header: TableHeader): string | null {
  const row = readRowText(line, header);
  return row !== null &&
    row.startsWith('|') === header.leadingPipe &&
    DELIMITER_ROW_REGEX.test(row)
    ? row
    : null;
}

/** Cells in a delimiter row: one more than its pipes, a leading and a trailing pipe not counted. */
function countDelimiterCells(row: string): number {
  let pipes = 0;
  for (let at = row.indexOf('|'); at !== -1; at = row.indexOf('|', at + 1)) {
    pipes++;
  }
  if (row.startsWith('|')) pipes--;
  if (row.length > 1 && row.endsWith('|')) pipes--;
  return pipes + 1;
}

function continuesTable(line: string, header: TableHeader): boolean {
  const row = readRowText(line, header);
  return (
    row !== null &&
    row.startsWith('|') === header.leadingPipe &&
    row.includes('|', header.leadingPipe ? 1 : 0)
  );
}

/** Whether a header line would continue the paragraph of the line above: a paragraph is open there (`paragraphOpen`), past `barrier`, and that line is no callout title and sits at least as deep in quotes. */
function continuesParagraphAbove(
  content: string,
  headerStart: number,
  barrier: number,
  header: TableHeader,
  paragraphOpen: boolean
): boolean {
  if (headerStart === 0 || !paragraphOpen) return false;
  const aboveStart = lineStartAt(content, headerStart - 1);
  if (aboveStart <= barrier) return false;
  const above = readLine(content, aboveStart);
  return (
    !confinesInlineSpanToLine(above) &&
    readQuoteDepth(above, header.item) >= header.outerDepth + header.innerDepth
  );
}

/** Whether `position`, on a row of `table`, sits in a cell past its column count, which Reading view drops, as it drops `c` from `| a |` over `| - |` over `| b | c |`. A cell ends at every pipe no backslash escapes, one inside a code span included. */
export function isInDroppedCell(
  content: string,
  table: Table,
  position: number
): boolean {
  const lineStart = lineStartAt(content, position);
  const rowStart =
    lineStart === table.start
      ? table.header.rowStart
      : readRowStart(readLine(content, lineStart), table.header);
  if (rowStart === null) return false;
  let cells = 0;
  for (
    let pipe = content.indexOf(
      '|',
      lineStart + rowStart + (table.header.leadingPipe ? 1 : 0)
    );
    pipe !== -1 && pipe < position;
    pipe = content.indexOf('|', pipe + 1)
  ) {
    if (!isEscaped(content, pipe) && ++cells >= table.columns) return true;
  }
  return false;
}

/**
 * Every table in `content`, ascending and disjoint, each from its header row's line start to the end of its last row's line, in one pass over the lines.
 * @param hiddenBlocks - Ranges, ascending, whose lines count as blank: the hidden blocks of content they have not been cut from, so no table is found inside code and a fence's closing line holds no paragraph text
 * @param listItems - Every list item of `content`, as `findHiddenBlocks` finds them; when absent, they are found the first time an indented header could sit in one
 */
export function findTables(
  content: string,
  hiddenBlocks: readonly TextRange[] = [],
  listItems?: readonly ListItemRange[]
): Table[] {
  if (!content.includes('|')) return [];
  const tables: Table[] = [];
  let blockIndex = 0;
  // First pipe at or after the current line, searched again only once a line passes it, so a line without one is never sliced
  let nextPipe = content.indexOf('|');
  // Start of the last hidden line or table row, which holds no paragraph text a header could continue, and above which no setext underline is read
  let barrier = -1;
  let open: Table | null = null;
  // The paragraph open above `trackedTo`, read forward from the last barrier only when a header needs it, so each line is read once
  let paragraph: OpenParagraph | null = null;
  let trackedTo = 0;
  const isParagraphOpenAt = (lineStart: number): boolean => {
    if (trackedTo <= barrier) {
      paragraph = null;
      trackedTo = lineEndAt(content, barrier) + 1;
    }
    for (
      ;
      trackedTo < lineStart;
      trackedTo = lineEndAt(content, trackedTo) + 1
    ) {
      paragraph = readParagraphPast(readLine(content, trackedTo), paragraph);
    }
    return paragraph !== null;
  };
  // Built on the first indented header, so a note with none never pays for the block scan
  let itemAt: ((position: number) => ListItemRange | null) | null = null;
  let next = 0;
  for (let lineStart = 0; lineStart < content.length; lineStart = next) {
    const lineEnd = lineEndAt(content, lineStart);
    next = lineEnd + 1;
    while (
      blockIndex < hiddenBlocks.length &&
      hiddenBlocks[blockIndex].end <= lineStart
    ) {
      blockIndex++;
    }
    const hidden = (hiddenBlocks[blockIndex]?.start ?? Infinity) <= lineStart;
    if (hidden) barrier = lineStart;
    if (nextPipe !== -1 && nextPipe < lineStart) {
      nextPipe = content.indexOf('|', lineStart);
    }
    const holdsPipe = !hidden && nextPipe !== -1 && nextPipe < lineEnd;
    const line = holdsPipe ? readLine(content, lineStart) : '';

    if (open) {
      if (holdsPipe && continuesTable(line, open.header)) {
        open.end = lineEnd;
        barrier = lineStart;
        continue;
      }
      tables.push(open);
      open = null;
    }

    if (!holdsPipe || lineEnd >= content.length) continue;
    // A delimiter row holds a pipe, and this is the search the next line would start anyway
    nextPipe = content.indexOf('|', next);
    const delimiterEnd = lineEndAt(content, next);
    const block = hiddenBlocks[blockIndex];
    if (
      nextPipe === -1 ||
      nextPipe >= delimiterEnd ||
      (block && block.start <= next && next < block.end)
    ) {
      continue;
    }
    const header = readHeader(line, () => {
      itemAt ??= createInnermostRangeReader(
        listItems ?? findHiddenBlocks(content).listItems
      );
      return itemAt(lineStart);
    });
    const delimiterRow = header
      ? readDelimiterRow(readLine(content, next), header)
      : null;
    if (
      header &&
      delimiterRow !== null &&
      (header.opensListItem ||
        !continuesParagraphAbove(
          content,
          lineStart,
          barrier,
          header,
          isParagraphOpenAt(lineStart)
        ))
    ) {
      open = {
        start: lineStart,
        end: delimiterEnd,
        header,
        columns: countDelimiterCells(delimiterRow),
      };
      barrier = next;
      next = delimiterEnd + 1;
    }
  }
  if (open) tables.push(open);
  return tables;
}

/** `text` with every table cut, its lines left as one empty line, so the text on either side stays apart. */
export function cutTables(text: string): string {
  const tables = findTables(text);
  if (tables.length === 0) return text;
  let result = '';
  let cursor = 0;
  for (const table of tables) {
    result += text.slice(cursor, table.start);
    cursor = table.end;
  }
  return result + text.slice(cursor);
}

/** Where the table cell holding `position` ends: at its first pipe no backslash escapes, one inside a code span included, as in Reading view, else at the end of its line. */
export function findCellEnd(content: string, position: number): number {
  const lineEnd = lineEndAt(content, position);
  for (
    let pipe = content.indexOf('|', position);
    pipe !== -1 && pipe < lineEnd;
    pipe = content.indexOf('|', pipe + 1)
  ) {
    if (!isEscaped(content, pipe)) return pipe;
  }
  return lineEnd;
}
