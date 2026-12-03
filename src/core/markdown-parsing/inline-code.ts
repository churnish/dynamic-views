/**
 * Inline code spans as Obsidian's Reading view reads them, found by one scanner so the embed extractor, the comment scan, the inline math cut and the text preview stripper classify inline code identically.
 *
 * The rules follow Reading view as observed at runtime (Obsidian 1.16.0):
 * - A run of backticks opens a span that closes at the next run of exactly its length: `` ``a`b`` `` is one span holding `` a`b ``.
 * - A run with no such closer gives up its first backtick as text and the rest of the run is read again as a shorter opener: ```` ```a` ```` shows two backticks, then code `a`.
 * - A backslash escapes an opening backtick but not a closing one, since a backslash inside code is literal: `` \`a` `` holds no span, and `` `a\` `` is code `a\`.
 *
 * Deliberately line-bounded, which is stricter than Obsidian. A real code span does cross a soft line break — `` `a\nb` `` renders as one `<code>` element — but it cannot cross a block boundary, and modeling where blocks begin is a far larger job than this buys. Line-bounded fails safe: the worst case is a multi-line span whose backticks stay visible, whereas allowing line breaks lets one unpaired backtick swallow the headings, lists, and tables after it.
 */

import type { TextRange } from './blocks';

/** An inline code span: `start` and `end` around its backtick runs, `codeStart` and `codeEnd` around the code text between them. */
export interface InlineCodeSpan extends TextRange {
  codeStart: number;
  codeEnd: number;
}

/** Whether a backslash escapes the character at `position`: an odd run of backslashes ends right before it. The run is counted back no further than `from`. */
export function isEscaped(text: string, position: number, from = 0): boolean {
  let backslashes = 0;
  while (position - backslashes - 1 >= from) {
    if (text[position - backslashes - 1] !== '\\') break;
    backslashes++;
  }
  return backslashes % 2 === 1;
}

/** Every inline code span in `[from, to)`, ascending. `to` ends a span's line as a line break does, so a caller can scan the text between hidden blocks. */
export function findInlineCodeSpans(
  text: string,
  from = 0,
  to = text.length
): InlineCodeSpan[] {
  const spans: InlineCodeSpan[] = [];
  let at = text.indexOf('`', from);
  while (at !== -1 && at < to) {
    const newline = text.indexOf('\n', at);
    const lineEnd = newline === -1 || newline > to ? to : newline;
    pairBacktickRuns(text, readBacktickRuns(text, at, lineEnd), from, spans);
    at = text.indexOf('`', lineEnd);
  }
  return spans;
}

/** The maximal backtick runs from the backtick at `first` to `lineEnd`, in order. */
function readBacktickRuns(
  text: string,
  first: number,
  lineEnd: number
): TextRange[] {
  const runs: TextRange[] = [];
  for (let at = first; at !== -1 && at < lineEnd; at = text.indexOf('`', at)) {
    const start = at;
    while (at < lineEnd && text[at] === '`') at++;
    runs.push({ start, end: at });
  }
  return runs;
}

/** Pair one line's runs into spans, left to right, appending them to `spans`. */
function pairBacktickRuns(
  text: string,
  runs: TextRange[],
  from: number,
  spans: InlineCodeSpan[]
): void {
  if (runs.length < 2) return;
  // Each length's run indexes, ascending, with a cursor per length that only moves forward, since openers come in ascending order: a closer search per opener over the rest of the line would be quadratic on a line of unclosed runs
  const runsByLength = new Map<number, number[]>();
  runs.forEach((run, index) => {
    const length = run.end - run.start;
    const indexes = runsByLength.get(length);
    if (indexes) indexes.push(index);
    else runsByLength.set(length, [index]);
  });
  const cursors = new Map<number, number>();
  const nextRunOfLength = (length: number, after: number): number => {
    const indexes = runsByLength.get(length);
    if (!indexes) return -1;
    let cursor = cursors.get(length) ?? 0;
    while (cursor < indexes.length && indexes[cursor] <= after) cursor++;
    cursors.set(length, cursor);
    return cursor < indexes.length ? indexes[cursor] : -1;
  };

  let index = 0;
  while (index < runs.length) {
    const run = runs[index];
    let closer = -1;
    let opener = run.start;
    for (; opener < run.end; opener++) {
      // Only a run's first backtick can follow a backslash
      if (opener === run.start && isEscaped(text, opener, from)) continue;
      closer = nextRunOfLength(run.end - opener, index);
      if (closer !== -1) break;
    }
    if (closer === -1) {
      index++;
      continue;
    }
    spans.push({
      start: opener,
      end: runs[closer].end,
      codeStart: run.end,
      codeEnd: runs[closer].start,
    });
    index = closer + 1;
  }
}
