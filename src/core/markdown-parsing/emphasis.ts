/**
 * Emphasis that opens before a code span, wikilink, autolink or Markdown link and closes inside it, found so the text preview can leave that span's text as written.
 *
 * Reading view lets whichever construct opens first take the text (Obsidian 1.16.0): `*x [[b|c*]] y*` shows italic `x [[b|c`, then `]] y*`, `` *x `a*` y `` shows italic `` x `a ``, then `` ` y ``, `*x [a*](u) y*` shows italic `x [a`, then `](u) y*`, and `*x <http://a.b/c*> y*` shows italic `x <http://a.b/c`, then `> y*`, while `[[b|*c]] x* y` keeps its wikilink and shows `*c x* y`.
 *
 * The delimiters are the ones the text preview's patterns pair, read as Reading view reads them:
 * - A run of `*` or `_` up to three long, `~~` or `==` opens, and closes at the next run of the same character and length on its line, whatever lies between: a closer may sit inside a code span, wikilink, autolink or link. A run of another length neither closes it nor stops the search, so `*x [[b|c**]] y*` keeps its wikilink.
 * - A single `_` with an ASCII letter or digit after it closes nothing, so `_x [[b|c_d]] y_` keeps its wikilink, though one opens anywhere, as in `a_x [[b|c_]] y`.
 * - `==` opens only before a character other than whitespace and closes only after one.
 * - A backslash escapes a delimiter, inside a code span too: `*x [[b|c\*]] y*` keeps its wikilink.
 * - Emphasis nests: an opener inside another's content closes before the outer closer or not at all.
 *
 * Accepted differences: Reading view pairs `*` runs as a leftmost-first scan does, where `*a**b*` is italic `a**b` and `*x [[b|c***]] y*` holds no emphasis, which runs of one length pairing do not read; emphasis across lines is not read either, as the patterns pair on one line.
 */

import {
  innermostMarker,
  lineEndAt,
  lineStartAt,
  readListMarker,
  readQuotePrefix,
  type TextRange,
} from './blocks';
import { isEscaped } from './inline-code';

/** A span emphasis may break. `textEnd` marks a span whose own text holds Markdown, ending there, as a Markdown link's text ends at its `]`: emphasis opened inside that text pairs only inside it, and may break a span nested there, as `[a *b `c*` d](u)` shows italic ``b `c`` in Reading view. */
export interface BreakableRange extends TextRange {
  textEnd?: number;
}

/** A maximal run of one delimiter character, past a backslash escaping its first. */
interface DelimiterRun extends TextRange {
  char: string;
}

const DELIMITER_CHAR_REGEX = /[*_~=]/;

const ALPHANUMERIC_REGEX = /[A-Za-z0-9]/;

const NON_WHITESPACE_REGEX = /\S/;

/** The longest run of `*` or `_` that pairs, as `***` and `___` do. */
const MAX_STAR_OR_UNDERSCORE_RUN = 3;

/** Whether a run is one the patterns pair: `*` or `_` up to three long, `~~` or `==`. */
function isPairedKind(run: DelimiterRun): boolean {
  const length = run.end - run.start;
  return run.char === '*' || run.char === '_'
    ? length <= MAX_STAR_OR_UNDERSCORE_RUN
    : length === 2;
}

function opensEmphasis(text: string, run: DelimiterRun): boolean {
  if (!isPairedKind(run)) return false;
  return run.char !== '=' || NON_WHITESPACE_REGEX.test(text[run.end] ?? '');
}

function closesEmphasis(text: string, run: DelimiterRun): boolean {
  if (!isPairedKind(run)) return false;
  if (run.char === '_' && run.end - run.start === 1) {
    return !ALPHANUMERIC_REGEX.test(text[run.end] ?? '');
  }
  return (
    run.char !== '=' || NON_WHITESPACE_REGEX.test(text[run.start - 1] ?? '')
  );
}

/** Every delimiter run in `[from, to)` of `text`. */
function readDelimiterRuns(
  text: string,
  from: number,
  to: number
): DelimiterRun[] {
  const runs: DelimiterRun[] = [];
  for (let at = from; at < to;) {
    const char = text[at];
    if (!DELIMITER_CHAR_REGEX.test(char)) {
      at++;
      continue;
    }
    let end = at + 1;
    while (end < to && text[end] === char) end++;
    const start = isEscaped(text, at) ? at + 1 : at;
    if (start < end) runs.push({ start, end, char });
    at = end;
  }
  return runs;
}

/** For each run, the index of the next run that closes it, or -1: one pass from the end, keeping the nearest closer of each character and length. */
function findCloserIndices(
  text: string,
  runs: readonly DelimiterRun[]
): number[] {
  const closerOf = new Array<number>(runs.length).fill(-1);
  const nearestCloser = new Map<string, number>();
  for (let index = runs.length - 1; index >= 0; index--) {
    const run = runs[index];
    const kind = run.char.repeat(run.end - run.start);
    closerOf[index] = nearestCloser.get(kind) ?? -1;
    if (closesEmphasis(text, run)) nearestCloser.set(kind, index);
  }
  return closerOf;
}

/** Where a line's inline content starts: past its quote prefix and any list markers and task checkbox, whose `*` or `-` is no delimiter. */
function readContentStart(
  text: string,
  lineStart: number,
  lineEnd: number
): number {
  const line = text.slice(lineStart, lineEnd);
  const prefix = readQuotePrefix(line);
  const marker = readListMarker(line, prefix.end);
  return lineStart + (marker ? innermostMarker(marker).textStart : prefix.end);
}

/** Add to `broken` each of `spans`, all starting on the line `[lineStart, lineEnd)`, that an emphasis opened before it closes inside. */
function findBrokenSpansOnLine<S extends BreakableRange>(
  text: string,
  lineStart: number,
  lineEnd: number,
  spans: readonly S[],
  broken: Set<S>
): void {
  const contentStart = readContentStart(text, lineStart, lineEnd);
  const runs = readDelimiterRuns(text, contentStart, lineEnd);
  if (runs.length < 2) return;
  const closerOf = findCloserIndices(text, runs);
  // Both only move forward: a nested scan covers an emphasis's content, and the scan around it resumes past its closer
  let spanIndex = 0;
  let runIndex = 0;

  // An intact span inside `[from, to)` ends before `to`: each one holding the closer at `to` was marked broken when its opener was read. An intact span's text is read as written, and a span nested in it passed over with it, unless its text holds Markdown (`textEnd`), which is scanned on its own
  const scan = (from: number, to: number): void => {
    let position = from;
    for (;;) {
      while (
        spanIndex < spans.length &&
        (spans[spanIndex].start < position || broken.has(spans[spanIndex]))
      ) {
        spanIndex++;
      }
      while (runIndex < runs.length && runs[runIndex].start < position) {
        runIndex++;
      }
      const span = spans[spanIndex];
      const run = runs[runIndex];
      if (span && span.start < to && (!run || span.start < run.start)) {
        if (span.textEnd !== undefined) scan(span.start + 1, span.textEnd);
        position = span.end;
        continue;
      }
      if (!run || run.start >= to) return;
      const closer = opensEmphasis(text, run)
        ? runs[closerOf[runIndex]]
        : undefined;
      if (!closer || closer.start >= to) {
        position = run.end;
        continue;
      }
      // A span the emphasis opens outside of and closes inside breaks, both a code span in a link's text and the link where both open after the opener; a link whose text holds the whole emphasis stays
      for (const holder of spans) {
        if (holder.start >= closer.start) break;
        if (holder.start >= run.end && closer.start < holder.end) {
          broken.add(holder);
        }
      }
      runIndex++;
      scan(run.end, closer.start);
      position = closer.end;
    }
  };
  scan(contentStart, lineEnd);
}

/**
 * `spans` without those an emphasis opened before them closes inside, whose text Reading view shows as written within and after the emphasis.
 *
 * `spans` ascend by start, an outer one before a span nested in it, and otherwise do not overlap: a code span, wikilink or autolink may sit whole inside a Markdown link's text. An emphasis is read on the line its span starts on.
 */
export function dropSpansBrokenByEmphasis<S extends BreakableRange>(
  text: string,
  spans: readonly S[]
): S[] {
  if (spans.length === 0 || !DELIMITER_CHAR_REGEX.test(text)) return [...spans];
  const broken = new Set<S>();
  for (let index = 0; index < spans.length;) {
    const lineStart = lineStartAt(text, spans[index].start);
    const lineEnd = lineEndAt(text, spans[index].start);
    let next = index + 1;
    while (next < spans.length && spans[next].start < lineEnd) next++;
    findBrokenSpansOnLine(
      text,
      lineStart,
      lineEnd,
      spans.slice(index, next),
      broken
    );
    index = next;
  }
  return broken.size === 0
    ? [...spans]
    : spans.filter((span) => !broken.has(span));
}
