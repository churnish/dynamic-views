/**
 * Inline math (`$…$`, `$$…$$`) as Obsidian's Reading view renders it, found so the text preview can cut it: a card shows prose, not TeX source.
 *
 * The rules follow Reading view as observed at runtime (Obsidian 1.16.0), with these accepted limitations:
 * - Emphasis, highlight or strikethrough around an unbalanced `$` does not shield it: `a **$x** y$ b` cuts `$x** y$`.
 * - A comment interrupting a `$` pair is cut before the pair is read.
 * - An ordered marker other than 1, or an indented marker with no list open, ends the search, though Obsidian continues the paragraph.
 * - A lower-depth lazy line continues a paragraph in Obsidian but ends the search.
 * - A tab-only line inside a list item ends the paragraph in Obsidian but does not end the search.
 * - In a list item's second paragraph no marker line is found, so the item's indentation counts as whitespace before a closer.
 */

import {
  findInlineSearchEnd,
  isInlineSpanStopLine,
  measureIndent,
  readListMarker,
  readQuotePrefix,
  withoutCarriageReturn,
  type TextRange,
} from './blocks';
import { findInlineCodeSpans } from './inline-code';
import {
  AUTOLINK_EMAIL,
  AUTOLINK_URI,
  HTML_TAG,
  INLINE_FOOTNOTE,
  LINK_DESTINATION,
  LINK_LABEL,
  WIKILINK_CHAR,
} from './inline-syntax';

/** Spans other than inline code in which a `$` is literal, never an opener: wikilinks and embeds, Markdown links (text and destination), reference links, inline footnotes, autolinks, bare URLs and HTML tags. */
const LITERAL_SPAN_PATTERNS: readonly RegExp[] = [
  new RegExp(String.raw`!?\[\[${WIKILINK_CHAR}*\]\]`, 'g'),
  new RegExp(String.raw`\[${LINK_LABEL}\]${LINK_DESTINATION}`, 'g'),
  new RegExp(String.raw`\[${LINK_LABEL}\]\[[^[\]\n]*\]`, 'g'),
  new RegExp(INLINE_FOOTNOTE, 'g'),
  new RegExp(`<(?:${AUTOLINK_URI}|${AUTOLINK_EMAIL})>`, 'g'),
  /\b(?:https?:\/\/|www\.)[^\s<>]+/g,
  new RegExp(HTML_TAG, 'g'),
];

/** Every literal span in the text, ascending by start; spans may overlap. */
function findLiteralSpans(text: string): TextRange[] {
  const spans: TextRange[] = findInlineCodeSpans(text).map(
    ({ start, end }) => ({ start, end })
  );
  for (const pattern of LITERAL_SPAN_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      spans.push({ start: match.index, end: match.index + match[0].length });
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

/** Random access to a text's lines by position. Plain functions, not methods, so a caller can destructure them. */
interface LineIndex {
  /** The line holding a position */
  lineOf: (position: number) => number;
  lineStart: (line: number) => number;
  /** Where the line's newline sits, or the text's length for the last line */
  lineEnd: (line: number) => number;
  /** The line's text without the `\r` of a CRLF ending */
  lineText: (line: number) => string;
}

function createLineIndex(text: string): LineIndex {
  const starts = [0];
  for (
    let at = text.indexOf('\n');
    at !== -1;
    at = text.indexOf('\n', at + 1)
  ) {
    starts.push(at + 1);
  }
  const lineEnd = (line: number): number =>
    line + 1 < starts.length ? starts[line + 1] - 1 : text.length;
  return {
    lineOf: (position) => {
      let low = 0;
      let high = starts.length - 1;
      while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (starts[middle] <= position) low = middle;
        else high = middle - 1;
      }
      return low;
    },
    lineStart: (line) => starts[line],
    lineEnd,
    lineText: (line) =>
      withoutCarriageReturn(text.slice(starts[line], lineEnd(line))),
  };
}

function isSpaceOrTab(char: string | undefined): boolean {
  return char === ' ' || char === '\t';
}

/**
 * Cut every inline math span from `text`.
 *
 * A `$` opener is followed by a character other than a space, tab or `$` (a newline counts); its closer is the first later `$` not preceded by a space or tab and not followed by a digit. A `$$` opener closes at the next `$$`. A closer search stops where the opener's paragraph ends (`findInlineSearchEnd`), so a blank line, a change of quote depth or a block start between the delimiters leaves both literal. An opener inside inline code, a link or another literal span is literal; closers are not checked against them. With no closer, an opener stays literal and the scan resumes after it.
 *
 * Expects text that still carries its `>` quote prefixes, whose hidden blocks and comments are already cut, and whose escapes are already placeholders, so an escaped `\$` is never a delimiter. The caller collapses the whitespace a cut leaves.
 */
export function cutInlineMath(text: string): string {
  if (!text.includes('$')) return text;

  const { lineOf, lineStart, lineEnd, lineText } = createLineIndex(text);

  // Content offset of the list item each line continues, or -1; filled by walking back through the paragraph to its marker line, once per line
  const itemOffsets = new Map<number, number>();
  const itemContentOffset = (line: number): number => {
    const depth = readQuotePrefix(lineText(line)).depth;
    const visited = [line];
    let offset = -1;
    for (let earlier = line - 1; earlier >= 0; earlier--) {
      const known = itemOffsets.get(earlier);
      const earlierText = lineText(earlier);
      const prefix = readQuotePrefix(earlierText);
      if (prefix.depth !== depth) break;
      const marker = readListMarker(earlierText, prefix.end);
      if (marker) {
        offset = marker.contentOffset;
        break;
      }
      if (isInlineSpanStopLine(earlierText, depth)) break;
      if (known !== undefined) {
        offset = known;
        break;
      }
      visited.push(earlier);
    }
    for (const visitedLine of visited) itemOffsets.set(visitedLine, offset);
    return offset;
  };

  // The previous-character test skips the line's quote prefix, and in a list item the indentation up to the item's content offset
  const isSingleCloser = (position: number): boolean => {
    const next = text[position + 1];
    if (next !== undefined && next >= '0' && next <= '9') return false;
    if (!isSpaceOrTab(text[position - 1])) return true;
    const line = lineOf(position);
    const prefixEnd = readQuotePrefix(text, lineStart(line)).end;
    if (position === prefixEnd) return true;
    let before = position - 1;
    while (before >= prefixEnd && isSpaceOrTab(text[before])) before--;
    if (before >= prefixEnd) return false;
    const offset = itemContentOffset(line);
    return offset !== -1 && measureIndent(text, prefixEnd).column <= offset;
  };

  // First valid `$` closer at or after `closerFrom`, or -1. Openers come in ascending order, so a later search reuses this while its start has not passed it: a search per opener over the same far closer would be quadratic
  let closerFrom = Infinity;
  let closer = -1;
  const findSingleCloser = (from: number): number => {
    if (from >= closerFrom && (closer === -1 || closer >= from)) return closer;
    closerFrom = from;
    closer = -1;
    for (
      let at = text.indexOf('$', from);
      at !== -1;
      at = text.indexOf('$', at + 1)
    ) {
      if (isSingleCloser(at)) {
        closer = at;
        break;
      }
    }
    return closer;
  };

  const spans = findLiteralSpans(text);
  let spanIndex = 0;
  let literalEnd = 0;
  const isLiteral = (position: number): boolean => {
    while (spanIndex < spans.length && spans[spanIndex].start <= position) {
      literalEnd = Math.max(literalEnd, spans[spanIndex].end);
      spanIndex++;
    }
    return position < literalEnd;
  };

  // Where a failed closer search per delimiter kind stopped: a later opener of that kind before it fails the same way, so it skips the search. A search restarted from every opener is quadratic on a note full of prices
  let singleFailedBefore = 0;
  let doubleFailedBefore = 0;

  const cuts: TextRange[] = [];
  let position = text.indexOf('$');
  while (position !== -1) {
    const isDouble = text[position + 1] === '$';
    const width = isDouble ? 2 : 1;
    const resumeAt = position + width;
    if (
      isLiteral(position) ||
      (!isDouble && isSpaceOrTab(text[resumeAt])) ||
      (!isDouble && resumeAt >= text.length) ||
      position < (isDouble ? doubleFailedBefore : singleFailedBefore)
    ) {
      position = text.indexOf('$', resumeAt);
      continue;
    }

    const closeAt = isDouble
      ? text.indexOf('$$', resumeAt)
      : findSingleCloser(resumeAt);
    const closeEnd = closeAt === -1 ? Infinity : closeAt + width;
    const line = lineOf(position);
    const searchEnd =
      closeAt === -1
        ? text.length
        : findInlineSearchEnd(text, lineStart(line), lineEnd(line), closeEnd);
    if (searchEnd < closeEnd) {
      if (isDouble) doubleFailedBefore = searchEnd;
      else singleFailedBefore = searchEnd;
      position = text.indexOf('$', resumeAt);
      continue;
    }
    cuts.push({ start: position, end: closeEnd });
    position = text.indexOf('$', closeEnd);
  }

  if (cuts.length === 0) return text;
  let result = '';
  let cursor = 0;
  for (const cut of cuts) {
    result += text.slice(cursor, cut.start);
    cursor = cut.end;
  }
  return result + text.slice(cursor);
}
