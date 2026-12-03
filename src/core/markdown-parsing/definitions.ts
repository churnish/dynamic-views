/**
 * Footnote and link reference definitions, which Reading view never shows where they are written: a footnote's text moves to the end of the note, and a link reference definition renders nothing, while the reference links it defines render as links.
 *
 * The rules follow Reading view as observed at runtime (Obsidian 1.16.0). A definition starts only where no paragraph is open, so one written directly under a line of text is that paragraph's text. A footnote definition takes the lines that continue its paragraph, lazy lines included; a link reference definition is one line, or two when its destination or title sits on the next line.
 */

import {
  continuesParagraph,
  holdsParagraphText,
  readQuotePrefix,
  withoutCarriageReturn,
} from './blocks';
import { LINK_LABEL } from './inline-syntax';

const FOOTNOTE_DEFINITION_REGEX = /^ {0,3}\[\^[^\]\n]+\]:/;
const TAB_ONLY_REGEX = /^[ \t]*\t[ \t]*$/;

/** A link reference definition's destination: in angle brackets, which may not be empty, or a run with no space that does not start with `<`. */
const DESTINATION = String.raw`(?:<[^<>\n]+>|[^\s<]\S*)`;

/** A link reference definition's title, in double quotes, single quotes or parentheses. */
const TITLE = String.raw`(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\))`;

/** `[label]:`, then an optional destination and title; group 1 is the label, and group 2 the destination, absent when it sits on the next line. Obsidian reads a label of only spaces as a label too. */
const REFERENCE_DEFINITION_REGEX = new RegExp(
  String.raw`^ {0,3}\[([^[\]\n]+)\]:[ \t]*(?:(${DESTINATION})(?:[ \t]+${TITLE})?)?[ \t]*$`
);

/** A line holding only a destination and an optional title, after a `[label]:` line that has neither. */
const DESTINATION_LINE_REGEX = new RegExp(
  String.raw`^[ \t]*${DESTINATION}(?:[ \t]+${TITLE})?[ \t]*$`
);

/** A line holding only a title, after a definition line that ends at its destination. */
const TITLE_LINE_REGEX = new RegExp(String.raw`^[ \t]*${TITLE}[ \t]*$`);

/** A reference link, full (`[text][label]`), collapsed (`[label][]`) or shortcut (`[label]` with no `(` after it), or the same as an image; never an inline footnote's `^[...]`. Group 1 is `!` for an image, group 2 the text and group 3 the label when it differs from the text. */
const REFERENCE_LINK_REGEX = new RegExp(
  String.raw`(?<!\^)(!?)\[(${LINK_LABEL})\](?:\[([^[\]\n]*)\]|(?!\())`,
  'g'
);

/** A link reference label as Reading view matches it: case and runs of whitespace do not matter. */
export function normalizeReferenceLabel(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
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
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const prefix = readQuotePrefix(withoutCarriageReturn(line));
    const body = withoutCarriageReturn(line).slice(prefix.end);
    const canStart =
      footnoteDepth !== -1 ||
      paragraphDepth === -1 ||
      prefix.depth > paragraphDepth;

    if (canStart && FOOTNOTE_DEFINITION_REGEX.test(body)) {
      footnoteDepth = prefix.depth;
      paragraphDepth = -1;
      continue;
    }
    const reference = canStart ? REFERENCE_DEFINITION_REGEX.exec(body) : null;
    if (reference) {
      const next = lines[index + 1];
      const nextBody =
        next === undefined
          ? ''
          : withoutCarriageReturn(next).slice(
              readQuotePrefix(withoutCarriageReturn(next)).end
            );
      const hasDestination = reference[2] !== undefined;
      if (hasDestination || DESTINATION_LINE_REGEX.test(nextBody)) {
        referenceLabels.push(reference[1]);
        if (
          next !== undefined &&
          (hasDestination
            ? TITLE_LINE_REGEX.test(nextBody)
            : DESTINATION_LINE_REGEX.test(nextBody))
        ) {
          index++;
        }
        footnoteDepth = -1;
        paragraphDepth = -1;
        continue;
      }
    }
    if (footnoteDepth !== -1) {
      if (continuesParagraph(line, footnoteDepth)) continue;
      footnoteDepth = -1;
    }

    kept.push(line);
    // A blank line, heading or thematic break leaves no paragraph open; a tab-only line continues an open one and opens none
    if (holdsParagraphText(line)) paragraphDepth = prefix.depth;
    else if (!TAB_ONLY_REGEX.test(body)) paragraphDepth = -1;
  }
  return { text: kept.join('\n'), referenceLabels };
}

/** `text` with each reference link whose label `isDefined` accepts replaced by its text, and each such image removed; an undefined one stays as written, as Reading view shows it. */
export function resolveReferenceLinks(
  text: string,
  isDefined: (label: string) => boolean
): string {
  if (!text.includes('[')) return text;
  return text.replace(
    REFERENCE_LINK_REGEX,
    (match, bang: string, linkText: string, label: string | undefined) => {
      const ref = label === undefined || label.trim() === '' ? linkText : label;
      if (!isDefined(ref)) return match;
      return bang === '!' ? '' : linkText;
    }
  );
}
