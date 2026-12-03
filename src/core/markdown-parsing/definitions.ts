/**
 * Footnote and link reference definitions, which Reading view never shows where they are written: a footnote's text moves to the end of the note, and a link reference definition renders nothing, while the reference links it defines render as links.
 *
 * The rules follow Reading view as observed at runtime (Obsidian 1.16.0). A definition starts only where no paragraph is open, so one written directly under a line of text is that paragraph's text; a list marker opens an item, so a definition may follow one, and so may a list item with no text or a setext underline, which closes the paragraph above it as a heading. A footnote definition takes the lines that continue its paragraph, lazy lines included. A link reference definition's label runs to its `]` across every line of its quote or list item, blank lines and block starts included, and so does the space before its destination and before its title. A title itself stops at a blank line, and once a title opens, the definition holds only if the title closes with nothing after it on its line: `[a]: url` over a line `"t" junk` is no definition at all.
 */

import {
  continuesParagraph,
  holdsParagraphText,
  innermostMarker,
  measureIndent,
  meetOpenParagraph,
  readListMarker,
  readQuotePrefix,
  withoutCarriageReturn,
} from './blocks';
import { LINK_LABEL } from './inline-syntax';

const FOOTNOTE_DEFINITION_REGEX = /^ {0,3}\[\^[^\]\n]+\]:/;

/** A run of list markers opening a line's text, each with any task checkbox after it, as in `- [ ] [ref]: url`. */
const LIST_MARKER_RUN_REGEX =
  /^ {0,3}(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[^\]]\][ \t]+)?)+/;

/** The `[` that may open a link reference definition: up to 3 spaces in. */
const DEFINITION_OPENER_REGEX = /^ {0,3}\[/;

/** A destination at the start of the text: in angle brackets, which may not be empty, or a run with no space that does not start with `<`. */
const DESTINATION_REGEX = /^(?:<[^<>\n]+>|[^\s<]\S*)/;

const TITLE_CLOSERS: Readonly<Record<string, string>> = {
  '"': '"',
  "'": "'",
  '(': ')',
};

/** A reference link, full (`[text][label]`), collapsed (`[label][]`) or shortcut (`[label]` with no `(` after it), or the same as an image; never an inline footnote's `^[...]`. Group 1 is `!` for an image, group 2 the text and group 3 the label when it differs from the text. */
const REFERENCE_LINK_REGEX = new RegExp(
  String.raw`(?<!\^)(!?)\[(${LINK_LABEL})\](?:\[([^[\]\n]*)\]|(?!\())`,
  'g'
);

/** A link reference label as Reading view matches it: case and runs of whitespace do not matter. */
export function normalizeReferenceLabel(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The quote and list item a definition opened in: its quote depth, and the column its item's text starts at, past the quote prefix; 0 outside an item. */
interface DefinitionContainer {
  depth: number;
  itemOffset: number;
}

/** A position in the container's text: a line, and an offset into that line's text past the container's prefix. */
interface Cursor {
  line: number;
  offset: number;
}

/** Line `index`'s text inside a definition's container, without the container's prefix, or null once a line has ended the container. */
type ContainerLines = (index: number) => string | null;

/** The lines of one container's text, read the way Reading view reads a quote's or list item's content on its own; asked for in order, so each line looks back one step. */
function readContainerLines(
  lines: readonly string[],
  first: number,
  firstBody: string,
  { depth, itemOffset }: DefinitionContainer
): ContainerLines {
  const bodies = new Map<number, string | null>([[first, firstBody]]);
  const readBody = (text: string, previous: string): string | null => {
    const prefix = readQuotePrefix(text, 0, depth);
    const previousBlank = previous.trim() === '';
    // A line of a lower quote depth continues the container's paragraph lazily, unless a blank line came first
    if (prefix.depth < depth) {
      const rest = text.slice(readQuotePrefix(text).end);
      return rest.trim() === '' || previousBlank ? null : rest;
    }
    const inner = text.slice(prefix.end);
    if (itemOffset === 0 || inner.trim() === '') return inner;
    if (measureIndent(inner, 0).column >= itemOffset) return inner;
    // Text short of the item's indentation is a lazy line of its paragraph, unless a blank line came first or it opens another item
    return previousBlank || readListMarker(inner, 0) ? null : inner;
  };
  const bodyAt: ContainerLines = (index) => {
    if (index >= lines.length) return null;
    const known = bodies.get(index);
    if (known !== undefined) return known;
    const previous = bodyAt(index - 1);
    const body =
      previous === null
        ? null
        : readBody(withoutCarriageReturn(lines[index]), previous);
    bodies.set(index, body);
    return body;
  };
  return bodyAt;
}

/** The cursor past the spaces, tabs and line ends at `from`, blank lines included, and whether it moved at all; null when the container ends first. */
function skipSpace(
  lines: ContainerLines,
  from: Cursor
): { cursor: Cursor; moved: boolean } | null {
  let { line, offset } = from;
  let moved = false;
  for (;;) {
    const body = lines(line);
    if (body === null) return null;
    while (
      offset < body.length &&
      (body[offset] === ' ' || body[offset] === '\t')
    ) {
      offset++;
      moved = true;
    }
    if (offset < body.length) return { cursor: { line, offset }, moved };
    line++;
    offset = 0;
    moved = true;
  }
}

/** Whether only spaces and tabs follow the cursor on its line. */
function endsLine(lines: ContainerLines, at: Cursor): boolean {
  return (lines(at.line) ?? '').slice(at.offset).trim() === '';
}

/** Whether a title's opening quote or parenthesis sits at `at`. */
function opensTitle(lines: ContainerLines, at: Cursor): boolean {
  const opener = lines(at.line)?.[at.offset];
  return opener !== undefined && TITLE_CLOSERS[opener] !== undefined;
}

/** The cursor past the title opening at `at`, or null when it meets a blank line or the container's end before its closer. */
function readTitle(lines: ContainerLines, at: Cursor): Cursor | null {
  const closer = TITLE_CLOSERS[lines(at.line)?.[at.offset] ?? ''];
  if (closer === undefined) return null;
  let { line } = at;
  let offset = at.offset + 1;
  for (;;) {
    const body = lines(line);
    if (body === null || (line !== at.line && body.trim() === '')) return null;
    const found = body.indexOf(closer, offset);
    if (found !== -1) return { line, offset: found + 1 };
    line++;
    offset = 0;
  }
}

/** The link reference definition whose `[` sits at `start`: its raw label and the last line it takes, or null when the text there is no definition. */
function readReferenceDefinition(
  lines: ContainerLines,
  start: Cursor
): { label: string; lastLine: number } | null {
  // The label: to the first `]` on any later line of the container, never past a `[`
  let label = '';
  let line = start.line;
  let offset = start.offset + 1;
  let close = -1;
  for (;;) {
    const body = lines(line);
    if (body === null) return null;
    const stop = body.slice(offset).search(/[[\]]/);
    if (stop === -1) {
      label += `${body.slice(offset)}\n`;
      line++;
      offset = 0;
      continue;
    }
    if (body[offset + stop] === '[') return null;
    label += body.slice(offset, offset + stop);
    close = offset + stop;
    break;
  }
  if (label === '' || lines(line)?.[close + 1] !== ':') return null;

  const beforeDestination = skipSpace(lines, { line, offset: close + 2 });
  if (!beforeDestination) return null;
  const destinationAt = beforeDestination.cursor;
  const destination = DESTINATION_REGEX.exec(
    (lines(destinationAt.line) ?? '').slice(destinationAt.offset)
  );
  if (!destination) return null;
  const afterDestination: Cursor = {
    line: destinationAt.line,
    offset: destinationAt.offset + destination[0].length,
  };

  // A title needs space before it, and may open lines further on, past blank ones; with none, the definition ends with its destination's line
  const beforeTitle = skipSpace(lines, afterDestination);
  if (beforeTitle?.moved && opensTitle(lines, beforeTitle.cursor)) {
    const afterTitle = readTitle(lines, beforeTitle.cursor);
    return afterTitle && endsLine(lines, afterTitle)
      ? { label, lastLine: afterTitle.line }
      : null;
  }
  return endsLine(lines, afterDestination)
    ? { label, lastLine: afterDestination.line }
    : null;
}

/** Every footnote and link reference definition cut from `text`, line and all, and the raw label of each link reference definition, in order. */
export function cutDefinitions(text: string): {
  text: string;
  referenceLabels: string[];
} {
  const referenceLabels: string[] = [];
  if (!text.includes(']:')) return { text, referenceLabels };

  const lines = text.split('\n');
  const kept: string[] = [];
  // Quote depth of the paragraph the previous kept line leaves open, and of an open footnote definition; -1 for none
  let paragraphDepth = -1;
  let footnoteDepth = -1;
  // The open paragraph's only line, which a setext underline below it makes a heading; null once it holds more
  let paragraphLine: string | null = null;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const prefix = readQuotePrefix(withoutCarriageReturn(line));
    const content = withoutCarriageReturn(line).slice(prefix.end);
    const markers = LIST_MARKER_RUN_REGEX.exec(content);
    const body = markers ? content.slice(markers[0].length) : content;
    const canStart =
      markers !== null ||
      footnoteDepth !== -1 ||
      paragraphDepth === -1 ||
      prefix.depth > paragraphDepth;

    if (canStart && FOOTNOTE_DEFINITION_REGEX.test(body)) {
      footnoteDepth = prefix.depth;
      paragraphDepth = -1;
      continue;
    }
    if (canStart && DEFINITION_OPENER_REGEX.test(body)) {
      const marker = markers ? readListMarker(content, 0) : null;
      const container: DefinitionContainer = {
        depth: prefix.depth,
        itemOffset: marker ? innermostMarker(marker).contentOffset : 0,
      };
      const definition = readReferenceDefinition(
        readContainerLines(lines, index, body, container),
        { line: index, offset: body.indexOf('[') }
      );
      if (definition) {
        referenceLabels.push(definition.label);
        index = definition.lastLine;
        footnoteDepth = -1;
        paragraphDepth = -1;
        continue;
      }
    }
    if (footnoteDepth !== -1) {
      // A run of `=` or `-` there either continues the footnote or, under its one line, makes the definition a setext heading (measured), and the preview shows neither, so it is cut with the footnote
      if (continuesParagraph(line, footnoteDepth, null)) continue;
      footnoteDepth = -1;
    }

    kept.push(line);
    // A setext underline closes the paragraph as a heading, and a tab-only line continues an open one and opens none
    if (paragraphDepth !== -1) {
      const step = meetOpenParagraph(line, paragraphDepth, paragraphLine);
      if (step === 'continues') {
        paragraphLine = null;
        continue;
      }
      paragraphDepth = -1;
      if (step === 'underlines') continue;
    }
    // A blank line, heading, thematic break or list item with no text opens none
    if (holdsParagraphText(line)) {
      paragraphDepth = prefix.depth;
      paragraphLine = line;
    }
  }
  return { text: kept.join('\n'), referenceLabels };
}

/** `text` with each reference link whose label `isDefined` accepts replaced by its text, passed through `showText`, and each such image removed; an undefined one stays as written, as Reading view shows it. */
export function resolveReferenceLinks(
  text: string,
  isDefined: (label: string) => boolean,
  showText: (linkText: string) => string = (linkText) => linkText
): string {
  if (!text.includes('[')) return text;
  return text.replace(
    REFERENCE_LINK_REGEX,
    (match, bang: string, linkText: string, label: string | undefined) => {
      const ref = label === undefined || label.trim() === '' ? linkText : label;
      if (!isDefined(ref)) return match;
      return bang === '!' ? '' : showText(linkText);
    }
  );
}
