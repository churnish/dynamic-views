/**
 * Setext headings, a line of paragraph text over a run of `=` or `-`, found so the text preview can drop them as it drops `#` headings. Which runs underline a line is `isSetextUnderline`'s to say, in `blocks.ts`.
 */

import {
  holdsParagraphText,
  innermostMarker,
  lineEndAt,
  meetOpenParagraph,
  readListMarker,
  readQuotePrefix,
  withoutCarriageReturn,
} from './blocks';

/** A paragraph a forward pass over lines has open: its quote depth, its only line, null once it holds more, and where its text starts. */
interface OpenParagraph {
  depth: number;
  firstLine: string | null;
  textStart: number;
}

/** `text` with every setext heading cut, its text and underline left as one empty line, so the text on either side stays apart and a heading that opens the note still counts as its first line; the list markers before the heading's text stay, so an ordered one still shows. */
export function cutSetextHeadings(text: string): string {
  let result = '';
  let cursor = 0;
  let paragraph: OpenParagraph | null = null;
  for (let lineStart = 0; lineStart < text.length;) {
    const lineEnd = lineEndAt(text, lineStart);
    const line = withoutCarriageReturn(text.slice(lineStart, lineEnd));
    const next = lineEnd + 1;
    if (paragraph) {
      const step = meetOpenParagraph(
        line,
        paragraph.depth,
        paragraph.firstLine
      );
      if (step === 'underlines') {
        result += text.slice(cursor, paragraph.textStart);
        cursor = lineEnd;
        paragraph = null;
        lineStart = next;
        continue;
      }
      if (step === 'continues') {
        paragraph.firstLine = null;
        lineStart = next;
        continue;
      }
      paragraph = null;
    }
    if (holdsParagraphText(line)) {
      const prefix = readQuotePrefix(line);
      const marker = readListMarker(line, prefix.end);
      paragraph = {
        depth: prefix.depth,
        firstLine: line,
        textStart: lineStart + (marker ? innermostMarker(marker).textStart : 0),
      };
    }
    lineStart = next;
  }
  return result + text.slice(cursor);
}
