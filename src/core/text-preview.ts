/**
 * Text previews: a note's prose as a card shows it, with Markdown syntax stripped to the text Reading view renders.
 */

import { App, TFile } from 'obsidian';
import {
  createInnermostRangeReader,
  findHiddenBlocks,
  isParagraphContinued,
  lineEndAt,
  lineStartAt,
  measureIndent,
  readQuoteInItem,
  readQuotePrefix,
  type TextRange,
  withoutCarriageReturn,
} from './markdown-parsing/blocks';
import {
  cutDefinitions,
  normalizeReferenceLabel,
  resolveReferenceLinks,
} from './markdown-parsing/definitions';
import { cutSetextHeadings } from './markdown-parsing/headings';
import { findInlineCodeSpans, isEscaped } from './markdown-parsing/inline-code';
import {
  dropSpansBrokenByEmphasis,
  type BreakableRange,
} from './markdown-parsing/emphasis';
import { cutInlineMath } from './markdown-parsing/inline-math';
import {
  AUTOLINK_EMAIL,
  AUTOLINK_URI,
  HTML_TAG,
  INLINE_FOOTNOTE,
  LINK_DESTINATION,
  LINK_LABEL,
  WIKILINK_CHAR,
} from './markdown-parsing/inline-syntax';
import { scanOpaque } from './markdown-parsing/opaque-scan';
import { cutTables } from './markdown-parsing/tables';
import { showWikilinkTarget } from '../utils/link-parser';
import { readNote } from '../utils/note-read';
import { runInLoadSlice } from '../utils/load-slice';
import {
  stripFrontmatter,
  truncateAtLineBoundary,
} from '../utils/note-content';
import type { OmitFirstLineMode } from '../types';

/** How a note's text preview is read: the one options object threaded from a view's settings through content-loader, which decides from it whether to read the note at all. */
export interface TextPreviewOptions {
  /** Fall back to the note's own content when the text preview property holds nothing */
  showNoteContentIfPropertyUnavailable: boolean;
  omitFirstLineInTextPreview: OmitFirstLineMode;
}

/**
 * Highlight color markers (Obsidian 1.14). The first code point inside `==...==` selects the highlight's color and is consumed by the parser rather than rendered, so a preview that keeps it shows a stray dot the reader never wrote. Obsidian renders both the circle and the square form of each color as a highlight color.
 *
 * Self-grouped like the content atoms below, so an interpolation cannot leak the alternation into whatever surrounds it.
 */
const HIGHLIGHT_COLOR_MARKERS =
  '(?:\u{1F534}|\u{1F7E5}|\u{1F7E0}|\u{1F7E7}|\u{1F7E1}|\u{1F7E8}|\u{1F7E2}|\u{1F7E9}|\u{1F535}|\u{1F7E6}|\u{1F7E3}|\u{1F7EA})';

/**
 * Highlight content characters. Obsidian disqualifies a highlight when whitespace sits against either marker — `== x==`, `==x ==` and `== x ==` all render as literal text with the equals signs showing — so the content has to be expressed as solid-edged rather than as any run of characters.
 *
 * Each is a self-contained group because both are interpolated under a `*`: a bare `(?!==).` would bind the quantifier to the dot alone, and content would run through the closing marks into the next highlight on the line.
 */
const HIGHLIGHT_CONTENT_SOLID_CHAR = String.raw`(?:(?!==)\S)`;
const HIGHLIGHT_CONTENT_ANY_CHAR = String.raw`(?:(?!==).)`;

/** One character of a tag after its `#`: a letter, mark, digit or pictographic emoji in any script, `_`, `-` or `/`. */
const TAG_CHAR = String.raw`[\p{L}\p{M}\p{N}\p{Extended_Pictographic}_\-/]`;

interface MarkdownPattern {
  pattern: RegExp;
  /** Replacement string — `''` drops the match, `'$1'` keeps a capture group — or a function of the match, where a string cannot express the result */
  replacement: string | ((match: string) => string);
}

/** A run of list markers opening a line, each with any task checkbox after it, as in `- - [ ] x` or `1. - x`: Reading view opens one nested item per marker. A marker needs a space or tab after it, or the line's end, and a checkbox a space or tab even at the line's end, so `-[ ] x`, `- [ ]x` and `- [ ]` show `[ ]` while `- [ ] ` is an empty task. */
const LIST_MARKER_RUN = String.raw`(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)(?:\[[^\]]\][ \t]+)?)+`;

const ORDERED_MARKER_REGEX = /\d{1,9}[.)]/g;

/** Elements Reading view lays out on lines of their own, so the text on either side of one of their tags never runs together: `<div>a</div><div>b</div>` shows `a` and `b` apart. A `<hr>` has no end tag. */
const SEPARATING_ELEMENTS =
  'address|article|aside|blockquote|br|caption|center|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hgroup|legend|li|main|menu|nav|ol|optgroup|option|p|search|section|summary|table|tbody|td|tfoot|th|thead|tr|ul';

/** A wikilink's text between its brackets as Reading view shows it, every character as written, escapes, emphasis and code included: the alias after the first pipe, escaped or not, so `[[a\|b]]` shows `b` and `[[a|b\|c]]` shows `b\|c`, else the target. */
function showWikilinkText(inner: string): string {
  const pipe = inner.indexOf('|');
  return pipe === -1 ? showWikilinkTarget(inner) : inner.slice(pipe + 1);
}

/** A list marker run as the preview shows it: bullets and checkboxes dropped, ordered markers kept, as no pattern strips an ordered marker. */
function keepOrderedMarkers(run: string): string {
  const ordered = run.match(ORDERED_MARKER_REGEX);
  return ordered ? `${ordered.join(' ')} ` : '';
}

/**
 * Markdown patterns for syntax stripping, applied in order by `stripMarkdownSyntax` once its earlier steps have run.
 *
 * Wikilinks and embeds are set aside before these run (`findLiteralSpans`), so no pattern reads their text, except one an emphasis opened before it closes inside, and the `[` of a Markdown link or image such an emphasis breaks is set aside, so the link patterns leave it as text.
 *
 * Ordering matters:
 * 1. Thematic breaks first, so `* * *` and `- - -` lose no marker to emphasis or the list marker pattern before the break pattern sees them whole.
 * 2. Links before list markers, so a link label stops at a list item's line as it stops at the end of its paragraph.
 * 3. Bare checkboxes before list markers, so only a checkbox the note opens a line with is read as one, and the `[ ]` left after the task in `- [ ] [ ] x` stays.
 * 4. List markers before emphasis, so an emphasized `*-*` that leaves `-` at the start of a line keeps it, and `* a *b*` loses its marker before emphasis pairs the asterisks.
 * 5. Bold and italic (`***`) before bold (`**`) before italic (`*`), longer runs first, and the same for underscores.
 * 6. Tags of elements laid out on lines of their own before the generic tag sweep, which drops a tag with nothing in its place.
 *
 * Each entry carries its own replacement rather than inferring one from the match, because capture-group counts differ per pattern and a shared heuristic silently mis-substitutes when a pattern has no groups.
 */
const markdownPatterns: MarkdownPattern[] = [
  // Same marker each time, as Reading view requires: `-_-` is text
  { pattern: /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, replacement: '' }, // Thematic breaks
  {
    pattern: new RegExp(String.raw`!\[${LINK_LABEL}\]${LINK_DESTINATION}`, 'g'),
    replacement: '', // Markdown images (before links, strip entirely)
  },
  {
    pattern: new RegExp(
      String.raw`\[(${LINK_LABEL})\]${LINK_DESTINATION}`,
      'g'
    ),
    replacement: '$1', // Links
  },
  {
    // Bare task checkboxes at the start of a line, a choice of the plugin's own, since Reading view shows `[x] text` as written; a digit is a citation such as `[1] Smith 2020`, and one mid-line is prose
    pattern: /^[ \t]*\[[^\]\d]\](?=[ \t]|$)/gm,
    replacement: '',
  },
  {
    // `[ \t]` because `\s` crosses a newline, and a bare `- ` a cut block leaves would swallow the next line's marker
    pattern: new RegExp(String.raw`^[ \t]*${LIST_MARKER_RUN}`, 'gm'),
    replacement: keepOrderedMarkers,
  },
  { pattern: /\*\*\*((?:(?!\*\*\*).)+)\*\*\*/g, replacement: '$1' }, // Bold + italic asterisks (before ** and *)
  { pattern: /___((?:(?!___).)+)___/g, replacement: '$1' }, // Bold + italic underscores (before __ and _)
  { pattern: /\*\*((?:(?!\*\*).)+)\*\*/g, replacement: '$1' }, // Bold asterisks (before *)
  { pattern: /__((?:(?!__).)+)__/g, replacement: '$1' }, // Bold underscores (before _)
  { pattern: /\*((?:(?!\*).)+)\*/g, replacement: '$1' }, // Italic asterisks
  {
    // Italic underscores: an underscore with a letter or digit after it sits inside a word and neither closes nor ends the content, so `my_file_name` and `snake_case` keep theirs. ASCII only, as in Reading view, where `é_x_é` is italic
    pattern: /_((?:[^_\n]|_(?=[A-Za-z0-9]))+?)_(?![A-Za-z0-9])/g,
    replacement: '$1',
  },
  { pattern: /~~((?:(?!~~).)+)~~/g, replacement: '$1' }, // Strikethrough
  {
    // Highlight, in two arms because a color marker changes what an empty highlight means. Marked: the marker is syntax, not content, and what follows may be nothing — Obsidian renders `==<marker>==` as an empty `<mark>`, which is invisible, so the whole run must go. Unmarked: content is required and must open with a solid character, because `====` and `== x==` are not highlights at all and have to survive as literal text. Only one arm ever participates, so `$1$2` yields whichever matched. The `u` flag keeps each marker a single code point; it would only become load-bearing if the markers were rewritten as a character class, which without it splits surrogate pairs and leaves half an emoji in the preview.
    pattern: new RegExp(
      String.raw`==${HIGHLIGHT_COLOR_MARKERS}((?:${HIGHLIGHT_CONTENT_ANY_CHAR}*${HIGHLIGHT_CONTENT_SOLID_CHAR})?)==` +
        String.raw`|==(${HIGHLIGHT_CONTENT_SOLID_CHAR}(?:${HIGHLIGHT_CONTENT_ANY_CHAR}*${HIGHLIGHT_CONTENT_SOLID_CHAR})?)==`,
      'gu'
    ),
    replacement: '$1$2',
  },
  {
    // Tags: whitespace or the start of the text before `#`, and at least one character that is not an ASCII digit, since `#123` and `#12.5` are not tags while `#1a` and `#١٢٣` are
    pattern: new RegExp(
      String.raw`(^|\s)#(?=[0-9]*(?![0-9])${TAG_CHAR})${TAG_CHAR}+`,
      'gu'
    ),
    replacement: '$1',
  },
  { pattern: /^#{1,6}(?:[ \t].*)?$/gm, replacement: '' }, // Heading lines (full removal, [ \t] prevents cross-newline matching)
  { pattern: new RegExp(INLINE_FOOTNOTE, 'g'), replacement: '' }, // Inline footnotes
  { pattern: /\[\^[^\]\n]+\]/g, replacement: '' }, // Footnote markers
  {
    // Declarations and processing instructions render as nothing. The tag sweep below deliberately requires a letter after `<` so `a < b` survives, which leaves these to be handled here.
    pattern: /<!(?:DOCTYPE|\[CDATA\[)[\s\S]*?>|<\?[\s\S]*?\?>/gi,
    replacement: '',
  },
  {
    // A space, which the preview's whitespace collapse keeps one of, where Reading view breaks the line
    pattern: new RegExp(
      String.raw`<(?:\/?(?:${SEPARATING_ELEMENTS})|hr)(?![a-zA-Z0-9-])[^>]*>`,
      'gi'
    ),
    replacement: ' ',
  },
  // Tags only, at any nesting depth — dropping open and close markers alike keeps the text between them, so `<b>a <i>b</i> c</b>` collapses to `a b c`
  { pattern: new RegExp(HTML_TAG, 'g'), replacement: '' },
];

/** Values set aside behind placeholder tokens, so no pattern reads them as syntax. */
interface Placeholders<T> {
  values: T[];
  /** Matches every token, the value's index in group 1; only for `replace`, which resets its `lastIndex` */
  tokenPattern: RegExp;
  token: (index: number) => string;
}

/**
 * Placeholders whose fence, a run of `fenceChar`, does not occur in `text`.
 *
 * A note may hold the literal token text, and a fixed fence would see the author's own words rewritten with set-aside values; widening until the text is clean makes the substitution collision-proof. Escapes and literal spans fence with different characters, so the end of one kind's token and the start of the next can never fence a token of the other kind. No Markdown pattern in this module treats `§` or `¶` as syntax.
 */
function createPlaceholders<T>(
  text: string,
  label: string,
  fenceChar: string
): Placeholders<T> {
  let fence = fenceChar.repeat(2);
  while (text.includes(fence)) fence += fenceChar;
  return {
    values: [],
    tokenPattern: new RegExp(`${fence}${label}(\\d+)${fence}`, 'g'),
    token: (index) => `${fence}${label}${index}${fence}`,
  };
}

/** `text` with each span, ascending and non-overlapping, replaced by a token holding `valueOf(span)`. */
function setAside<S extends TextRange, T>(
  text: string,
  spans: readonly S[],
  placeholders: Placeholders<T>,
  valueOf: (span: S) => T
): string {
  if (spans.length === 0) return text;
  let result = '';
  let cursor = 0;
  for (const span of spans) {
    result +=
      text.slice(cursor, span.start) +
      placeholders.token(placeholders.values.length);
    placeholders.values.push(valueOf(span));
    cursor = span.end;
  }
  return result + text.slice(cursor);
}

/** A backslash escape: the escaped character, with the escape's span. */
interface Escape extends TextRange {
  char: string;
}

/** Only ASCII punctuation is escapable in Markdown, so a backslash before any other character stays: `C:\dir\file` keeps both backslashes. */
const ESCAPE_REGEX = /\\([!-/:-@[-`{-~])/g;

/** `ESCAPE_REGEX` without the pipe, since the table cut reads an escaped pipe as a pipe, as Reading view does: `a \| b` can head a table. */
const ESCAPE_EXCEPT_PIPE_REGEX = /\\([!-/:-@[-`{}~])/g;

/** Every backslash escape `escapeRegex` matches in `text` outside the literal spans, where a backslash is shown as written. */
function findEscapes(
  text: string,
  literalSpans: readonly TextRange[],
  escapeRegex = ESCAPE_REGEX
): Escape[] {
  if (!text.includes('\\')) return [];
  const escapes: Escape[] = [];
  let spanIndex = 0;
  for (const match of text.matchAll(escapeRegex)) {
    const start = match.index;
    while (
      spanIndex < literalSpans.length &&
      literalSpans[spanIndex].end <= start
    ) {
      spanIndex++;
    }
    const span = literalSpans[spanIndex];
    if (span && span.start <= start) continue;
    escapes.push({ start, end: start + match[0].length, char: match[1] });
  }
  return escapes;
}

/** A literal span's shown text, and whether character references in it are decoded: in an autolink, but not in code. */
interface LiteralValue {
  text: string;
  decodesEntities: boolean;
}

interface LiteralSpan extends TextRange {
  value: LiteralValue;
}

/** A construct whose text emphasis opened before it may break (`dropSpansBrokenByEmphasis`): a literal span, or a Markdown link or image, whose text the link pattern reads. */
interface BreakableSpan extends BreakableRange {
  /** The value set aside while the construct stays whole; null for a link */
  value: LiteralValue | null;
  /** The character at `start` set aside once emphasis breaks the construct, so no later pattern reads what is left of it as one: an autolink's `<`, which the tag sweep would otherwise cut with the address, and a link's `[`; null for code and wikilinks, which no pattern reads once broken */
  breakShield: string | null;
}

/** An autolink, `<scheme:...>` or `<address@host>`; group 1 is an email address, with any `mailto:` dropped as Reading view drops it, and group 2 a URI. */
const AUTOLINK_REGEX = new RegExp(
  String.raw`<(?:(?:mailto:)?(${AUTOLINK_EMAIL})|(${AUTOLINK_URI}))>`,
  'gi'
);

/** Code span text as Reading view shows it: one space comes off each end when both ends hold one and the code is not all spaces, so `` x` y `z `` shows `xyz` while `` x` y`z `` shows `x yz`. */
function trimCodeSpanPadding(code: string): string {
  return code.startsWith(' ') && code.endsWith(' ') && code.trim() !== ''
    ? code.slice(1, -1)
    : code;
}

/** A wikilink or embed; group 1 holds its text between the brackets. */
const WIKILINK_REGEX = new RegExp(
  String.raw`!?\[\[(${WIKILINK_CHAR}+)\]\]`,
  'g'
);

/** Every wikilink, which Reading view shows as `showWikilinkText` reads it, and every embed, which shows no text here. A backslash before `[[` makes it text, and one before an embed's `!` leaves a wikilink, so `\![[a]]` shows `!a`. */
function findWikilinkSpans(text: string): BreakableSpan[] {
  if (!text.includes('[[')) return [];
  const spans: BreakableSpan[] = [];
  for (const match of text.matchAll(WIKILINK_REGEX)) {
    const isEmbed = match[0].startsWith('!');
    const escaped = isEscaped(text, match.index);
    if (escaped && !isEmbed) continue;
    spans.push({
      start: escaped ? match.index + 1 : match.index,
      end: match.index + match[0].length,
      value: {
        text: isEmbed && !escaped ? '' : showWikilinkText(match[1]),
        decodesEntities: false,
      },
      breakShield: null,
    });
  }
  return spans;
}

/** Every autolink, which shows its address with character references decoded. */
function findAutolinkSpans(text: string): BreakableSpan[] {
  if (!text.includes('<')) return [];
  return Array.from(text.matchAll(AUTOLINK_REGEX), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
    value: { text: match[1] ?? match[2], decodesEntities: true },
    breakShield: '<',
  }));
}

/** A link, its text in group 1, in which Reading view shows a `#tag` as written, not as a tag. */
const LINK_TEXT_REGEX = new RegExp(
  String.raw`\[(${LINK_LABEL})\]${LINK_DESTINATION}`,
  'g'
);

/** Every Markdown link and image from its `[`, each holding whole any literal span it overlaps; one a literal span cuts across, or sits inside, is left to that span, as the link pattern leaves it. `literal` ascend and do not overlap. */
function findLinkSpans(
  text: string,
  literal: readonly TextRange[]
): BreakableSpan[] {
  if (!text.includes('](')) return [];
  const links: BreakableSpan[] = [];
  let literalIndex = 0;
  for (const match of text.matchAll(LINK_TEXT_REGEX)) {
    const start = match.index;
    const end = start + match[0].length;
    while (
      literalIndex < literal.length &&
      literal[literalIndex].end <= start
    ) {
      literalIndex++;
    }
    let holdsWhole = true;
    for (
      let index = literalIndex;
      index < literal.length && literal[index].start < end;
      index++
    ) {
      if (literal[index].start <= start || literal[index].end > end) {
        holdsWhole = false;
        break;
      }
    }
    if (holdsWhole) {
      links.push({
        start,
        end,
        textEnd: start + 1 + match[1].length,
        value: null,
        breakShield: '[',
      });
    }
  }
  return links;
}

/**
 * Every span whose text Reading view shows as written, never as syntax, ascending: inline code, which shows its code, autolinks, which show their address, and wikilinks and embeds. A backslash inside any of them is literal.
 *
 * Where spans overlap, the one that starts first wins, as in Reading view: `` `[[a` b]] `` is code, `` [[a`b]] c` `` a wikilink. Emphasis takes part too: a code span, wikilink, autolink, Markdown link or image that an emphasis opened before it closes inside is broken, so `*x [[b|c*]] y*` shows `x [[b|c]] y*` and `*x [a*](u) y*` shows `x [a](u) y*` (`dropSpansBrokenByEmphasis`). A broken autolink or link leaves its opening `<` or `[` as a one-character span, which no pattern reads. Each kind is found on its own, so a backtick inside a wikilink or autolink still pairs with a later one, and the code span that pairing makes is dropped whole, its closing backtick shown as text, even where emphasis then breaks the wikilink; rare enough not to model.
 */
function findLiteralSpans(text: string): LiteralSpan[] {
  const code: BreakableSpan[] = findInlineCodeSpans(text).map((span) => ({
    start: span.start,
    end: span.end,
    value: {
      text: trimCodeSpanPadding(text.slice(span.codeStart, span.codeEnd)),
      decodesEntities: false,
    },
    breakShield: null,
  }));
  const others = [...findWikilinkSpans(text), ...findAutolinkSpans(text)];
  const literal =
    others.length === 0 ? code : keepFirstStarting([...code, ...others]);
  const links = findLinkSpans(text, literal);
  // An outer link sorts before the spans its text holds, as `dropSpansBrokenByEmphasis` needs
  const spans =
    links.length === 0
      ? literal
      : [...literal, ...links].sort(
          (a, b) => a.start - b.start || b.end - a.end
        );
  const kept = new Set(dropSpansBrokenByEmphasis(text, spans));
  const result: LiteralSpan[] = [];
  for (const span of spans) {
    if (kept.has(span)) {
      if (span.value) {
        result.push({ start: span.start, end: span.end, value: span.value });
      }
    } else if (span.breakShield !== null) {
      result.push({
        start: span.start,
        end: span.start + 1,
        value: { text: span.breakShield, decodesEntities: false },
      });
    }
  }
  return result;
}

/** `spans` ascending, each that overlaps one starting before it dropped. */
function keepFirstStarting<S extends TextRange>(spans: S[]): S[] {
  const kept: S[] = [];
  let keptEnd = 0;
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    if (span.start < keptEnd) continue;
    kept.push(span);
    keptEnd = span.end;
  }
  return kept;
}

/** Named character references Reading view decodes: the HTML syntax characters and the typographic ones notes use. Any other name stays as written. */
const NAMED_ENTITIES = new Map<string, string>([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', '\u00a0'],
  ['shy', '\u00ad'],
  ['mdash', '—'],
  ['ndash', '–'],
  ['hellip', '…'],
  ['bull', '•'],
  ['middot', '·'],
  ['lsquo', '‘'],
  ['rsquo', '’'],
  ['ldquo', '“'],
  ['rdquo', '”'],
  ['laquo', '«'],
  ['raquo', '»'],
  ['copy', '©'],
  ['reg', '®'],
  ['trade', '™'],
  ['times', '×'],
  ['deg', '°'],
  ['euro', '€'],
  ['para', '¶'],
  ['sect', '§'],
]);

/** A character reference: group 1 holds a decimal code point, group 2 a hexadecimal one, group 3 a name. Legacy references without the `;`, which Reading view also decodes, stay as written. */
const ENTITY_SOURCE = String.raw`&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z][a-zA-Z0-9]{1,31}));`;
const ENTITY_REGEX = new RegExp(ENTITY_SOURCE, 'g');

/** The text a character reference shows: a code point of 0, past U+10FFFF or in the surrogate range shows U+FFFD, and an unknown name shows as written. */
function decodeEntity(
  reference: string,
  decimal: string | undefined,
  hex: string | undefined,
  name: string | undefined
): string {
  if (name !== undefined) return NAMED_ENTITIES.get(name) ?? reference;
  const codePoint =
    decimal !== undefined ? parseInt(decimal, 10) : parseInt(hex ?? '', 16);
  return codePoint === 0 ||
    codePoint > 0x10ffff ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
    ? '\uFFFD'
    : String.fromCodePoint(codePoint);
}

function decodeEntities(text: string): string {
  return text.includes('&')
    ? text.replace(
        ENTITY_REGEX,
        (reference, decimal?: string, hex?: string, name?: string) =>
          decodeEntity(reference, decimal, hex, name)
      )
    : text;
}

/** `text` with each escape token written back as the backslash and character the note holds: inside a literal span, and in a reference label, which matches as written. */
function writeEscapesAsTyped(
  text: string,
  escapes: Placeholders<string>
): string {
  return escapes.values.length === 0
    ? text
    : text.replace(
        escapes.tokenPattern,
        (_token, index: string) => `\\${escapes.values[Number(index)]}`
      );
}

/**
 * Put every set-aside value back and decode character references, in one pass, so no restored or decoded text is read again: a decoded `&sect;` or an author's `§` can never complete a token.
 *
 * References decode after the patterns have run, since `&lt;b&gt;` and `&#42;x&#42;` show as text, never as a tag or emphasis.
 */
function restoreText(
  text: string,
  escapes: Placeholders<string>,
  literals: Placeholders<LiteralValue>
): string {
  if (
    escapes.values.length === 0 &&
    literals.values.length === 0 &&
    !text.includes('&')
  ) {
    return text;
  }
  const pattern = new RegExp(
    `${escapes.tokenPattern.source}|${literals.tokenPattern.source}|${ENTITY_SOURCE}`,
    'g'
  );
  return text.replace(
    pattern,
    (
      match,
      escapeIndex?: string,
      literalIndex?: string,
      decimal?: string,
      hex?: string,
      name?: string
    ) => {
      if (escapeIndex !== undefined) return escapes.values[Number(escapeIndex)];
      if (literalIndex === undefined) {
        return decodeEntity(match, decimal, hex, name);
      }
      const literal = literals.values[Number(literalIndex)];
      const shown = writeEscapesAsTyped(literal.text, escapes);
      return literal.decodesEntities ? decodeEntities(shown) : shown;
    }
  );
}

/** A block ID (`^abc-123`) at the end of a line, after a space or tab or alone on the line, so `x^2` in prose is no ID. */
const BLOCK_ID_REGEX = /(^|[ \t])\^[a-zA-Z0-9-]+$/gm;

/** A backslash at the end of a line, which is a hard line break where the paragraph goes on. */
const HARD_BREAK_REGEX = /\\$/gm;

/**
 * `text` without the block IDs Reading view hides, those that end a paragraph, and without the backslash of each hard line break, which Reading view shows as the break alone.
 *
 * An ID mid-paragraph shows as text, and so does one alone on the note's first line, which has no block before it to name. A backslash where the paragraph ends shows as written.
 */
function cutBlockIdsAndHardBreaks(text: string): string {
  let result = text;
  if (result.includes('^')) {
    const firstTextAt = result.search(/\S/);
    result = result.replace(
      BLOCK_ID_REGEX,
      (match, lead: string, offset: number, source: string) => {
        if (lead === '' && offset === firstTextAt) return match;
        return isParagraphContinued(
          source,
          lineStartAt(source, offset),
          lineEndAt(source, offset)
        )
          ? match
          : lead;
      }
    );
  }
  if (result.includes('\\')) {
    result = result.replace(
      HARD_BREAK_REGEX,
      (match, offset: number, source: string) =>
        isParagraphContinued(
          source,
          lineStartAt(source, offset),
          lineEndAt(source, offset)
        )
          ? ''
          : match
    );
  }
  return result;
}

/** Whether a line holds a `>` past 4 or more columns of indentation after its quote prefix, which the plain prefix strip leaves. */
function holdsDeepQuoteMarker(line: string): boolean {
  const lead = measureIndent(line, readQuotePrefix(line).end);
  return lead.column > 3 && line[lead.end] === '>';
}

/** `text` with the `>` markers that open a quote inside a list item 4 or more columns in cut, with the indentation before them: a quote may sit up to 3 columns past its item's content offset, so `- a\n    > q` holds one, while `a\n    > q` and `- a\n      > q` show their `>` as text. */
function stripQuoteMarkersInListItems(text: string): string {
  const lines = text.split('\n');
  if (!lines.some(holdsDeepQuoteMarker)) return text;
  const itemAt = createInnermostRangeReader(findHiddenBlocks(text).listItems);
  let lineStart = 0;
  return lines
    .map((line) => {
      const start = lineStart;
      lineStart += line.length + 1;
      if (!holdsDeepQuoteMarker(line)) return line;
      const item = itemAt(start);
      if (!item) return line;
      const outer = readQuotePrefix(line, 0, item.depth);
      const inner = readQuoteInItem(line, outer.end, item.contentOffset);
      return inner.depth > 0
        ? line.slice(0, outer.end) + line.slice(inner.end)
        : line;
    })
    .join('\n');
}

/** A `>` opening a quote inside the item a run of list markers opens; group 1 holds the run. */
const QUOTE_AFTER_LIST_MARKERS_REGEX = new RegExp(
  String.raw`^([ \t]*${LIST_MARKER_RUN})>[ \t]?`,
  'gm'
);

/** Elements Reading view draws something for with no text inside them: a picture, a rule, a player, a frame, a canvas, which takes up its box though blank, or a form control. An `<audio>` draws a player only with `controls`, so `SELF_DRAWN_NAME` reads it apart; a `<datalist>` draws nothing. */
const SELF_DRAWN_ELEMENTS =
  'img|hr|video|iframe|canvas|input|select|button|meter|progress';

/** An open tag's name, past its `<`, that draws something: one of `SELF_DRAWN_ELEMENTS`, or `audio` with a `controls` attribute, which a quoted value such as `title="no controls"` does not hold. */
const SELF_DRAWN_NAME = String.raw`(?:(?:${SELF_DRAWN_ELEMENTS})(?![a-zA-Z0-9-])|audio(?![a-zA-Z0-9-])(?=(?:[^>\n"']|"[^"\n]*"|'[^'\n]*')*?\scontrols(?![a-zA-Z0-9_.:-])))`;

/** A tag that draws nothing on its own: an end tag, or an open tag that is not `SELF_DRAWN_NAME`'s, such as `<div>`, `<span>` or an `<audio>` without `controls`. */
const UNDRAWN_TAG = String.raw`<(?:\/[a-zA-Z]|(?!${SELF_DRAWN_NAME})[a-zA-Z])[^>\n]*>`;

/** Lines at the start of the text that show nothing: only spaces, tabs, `>` quote markers and tags that draw nothing on their own, so a `<div>` opening the note is not its first line while an `<img>` is, as an embed is. */
const LEADING_EMPTY_LINES_REGEX = new RegExp(
  String.raw`^(?:(?:[ \t>]|${UNDRAWN_TAG})*\r?\n)+`
);

/** Blank lines at the start of the text, each holding only spaces or tabs. */
const LEADING_BLANK_LINES_REGEX = /^(?:[ \t]*\r?\n)+/;

/** Longest text preview, in code points, before it is cut and ends in an ellipsis. */
const MAX_TEXT_PREVIEW_LENGTH = 1000;

/**
 * Maximum raw content stripped for one preview (20KB).
 *
 * A preview is capped at `MAX_TEXT_PREVIEW_LENGTH` (1,000) characters, and the worst measured *finite* stripped-to-raw ratio is 0.26 (link-dense reference lists). Rounding that down to 0.20 gives 5,000 raw characters per 1,000 of output; 20KB is that with 4x headroom for a note whose lead-in is not prose.
 *
 * Accepted limitation: a note whose first 20KB is entirely images, tables, or code previews as empty rather than reaching the prose below.
 */
const MAX_TEXT_PREVIEW_CONTENT_SIZE = 20_000;

/** `text` with each `#` set aside behind an escape token, so the tag pattern never reads one in a link's text. */
function shieldHashes(text: string, escapes: Placeholders<string>): string {
  return text.replace(/#/g, () => {
    escapes.values.push('#');
    return escapes.token(escapes.values.length - 1);
  });
}

/** `text` with the `#` in each link's text set aside, as `shieldHashes` does; a wikilink's text is set aside whole before this runs. */
function shieldLinkTextHashes(
  text: string,
  escapes: Placeholders<string>
): string {
  if (!text.includes('#')) return text;
  return text.replace(LINK_TEXT_REGEX, (match, label: string) =>
    label.includes('#')
      ? `[${shieldHashes(label, escapes)}${match.slice(1 + label.length)}`
      : match
  );
}

/**
 * Strip Markdown syntax from text while preserving content. The steps run in this order, each for the reason given:
 * 1. Hidden blocks (fenced and indented code, block math, block comments, hidden raw HTML blocks) and inline comments are cut from the raw text in one scan, the one the image extractor reads: `>` prefixes still mark the quotes that end a block, and the scan needs the real backslashes, since a backslash escapes a comment opener but not a closer, and an escaped `%` still makes `%%` inline.
 * 2. Escaped characters outside inline code, autolinks and wikilinks are set aside, so no later step reads one as syntax, while a backslash inside any of them stays literal and a code span such as `` `a\` `` still closes. An escaped pipe stays until step 9, for the table cut.
 * 3. Block IDs and hard-break backslashes are cut where a paragraph ends or goes on, read while the `>` prefixes still mark quote depth.
 * 4. Footnote and link reference definitions are cut where no paragraph is open, and the link reference labels kept.
 * 5. Leading lines that show nothing are dropped, so a hidden block, comment, definition or line of tags such as `<div>` opening the note does not count as its first line, while a heading, embed, `<img>`, callout title or table there still counts as it.
 * 6. Tables are cut whole, and then setext headings, dropped as `#` headings are: after the leading lines are dropped, so a table or heading opening the note leaves its empty line as the first line; before inline math, since a cell or an underline ends a span; before the `>` passes, since a table's rows and a heading's underline keep to their quote.
 * 7. Inline math is cut: after comments, so a `$` inside a comment opened first is never a delimiter; before the `>` passes, so a change of quote depth still ends a span; before inline code is set aside, so a closer can sit inside a code span.
 * 8. Callout titles and `>` quote markers are stripped, those of a quote opened 4 or more columns deep in a list item included.
 * 9. Inline code, autolinks, wikilinks and embeds are set aside, so their literal text is never read as syntax, and the escapes left are set aside too: every escaped pipe outside them, and any escape the math cut moved out of a code span. A code span, autolink, wikilink, Markdown link or image that an emphasis opened before it closes inside stays in place, so the patterns pair that emphasis as Reading view does, with a broken autolink's `<` or link's `[` set aside, so neither the tag sweep nor the link patterns read what is left of it.
 * 10. Reference links whose label is defined are resolved to their text, and the `#` in each link's text is set aside, since Reading view shows a tag there as written.
 * 11. The patterns in `markdownPatterns` run.
 * 12. Set-aside text is restored and character references decoded, in one pass.
 */
export function stripMarkdownSyntax(text: string): string {
  if (!text || text.trim().length === 0) return '';

  let result = scanOpaque(text).cutHidden();

  const escapes = createPlaceholders<string>(result, 'ESCAPED', '§');
  result = setAside(
    result,
    findEscapes(result, findLiteralSpans(result), ESCAPE_EXCEPT_PIPE_REGEX),
    escapes,
    (escape) => escape.char
  );

  result = cutBlockIdsAndHardBreaks(result);

  const definitions = cutDefinitions(result);
  result = definitions.text.replace(LEADING_EMPTY_LINES_REGEX, '');

  result = cutTables(result);
  result = cutSetextHeadings(result);

  result = cutInlineMath(result);

  result = stripQuoteMarkersInListItems(result);
  // Up to 3 spaces may precede the first `>`, so a quote under a list item loses its markers while `a\n    > x` keeps its `>`, as Obsidian shows it
  result = result.replace(/^ {0,3}(?:>[ \t]*)+\[![\w-]+\][+-]?.*$/gm, '');
  result = result.replace(/^ {0,3}(?:>[ \t]*)+/gm, '');
  // A `>` after a run of list markers, as in `- >text`, `- [-] >text` or `1. - > text`; a marker needs a space after it, so `->` in prose keeps its `>`
  result = result.replace(QUOTE_AFTER_LIST_MARKERS_REGEX, '$1');

  // The spans found here can differ from step 2's: a comment ending inside a span leaves that span's opening backtick unpaired, and Obsidian shows that backtick as literal text too
  const literals = createPlaceholders<LiteralValue>(result, 'LITERAL', '¶');
  result = setAside(
    result,
    findLiteralSpans(result),
    literals,
    (span) => span.value
  );
  result = setAside(
    result,
    findEscapes(result, []),
    escapes,
    (escape) => escape.char
  );

  if (definitions.referenceLabels.length > 0) {
    const definedLabels = new Set(
      definitions.referenceLabels.map((label) =>
        normalizeReferenceLabel(writeEscapesAsTyped(label, escapes))
      )
    );
    result = resolveReferenceLinks(
      result,
      (label) =>
        definedLabels.has(
          normalizeReferenceLabel(writeEscapesAsTyped(label, escapes))
        ),
      (linkText) => shieldHashes(linkText, escapes)
    );
  }
  result = shieldLinkTextHashes(result, escapes);

  for (const { pattern, replacement } of markdownPatterns) {
    // Two identical calls, since `replace` has an overload for a string and one for a function but none for their union
    result =
      typeof replacement === 'string'
        ? result.replace(pattern, replacement)
        : result.replace(pattern, replacement);
  }

  return restoreText(result, escapes, literals);
}

/** `text` without the line breaks and blank lines that end it, its last line's trailing spaces and tabs kept, since without them the empty task `- [ ] ` would show as `[ ]`. */
function trimTrailingBlankLines(text: string): string {
  return withoutCarriageReturn(
    text.slice(0, lineEndAt(text, text.trimEnd().length))
  );
}

/**
 * Build a note's text preview from its content.
 * @param content - Raw Markdown content, properties included
 * @param omitFirstLineInTextPreview - When to drop the preview's first line: always, never, or only when it matches `fileName` or `titleString`
 * @param fileName - The note's file name, compared against the first line
 * @param titleString - The note's title, compared against the first line
 * @returns Sanitized text preview, at most `MAX_TEXT_PREVIEW_LENGTH` code points plus an ellipsis
 */
export function sanitizeForTextPreview(
  content: string,
  omitFirstLineInTextPreview: OmitFirstLineMode = 'ifMatchesTitle',
  fileName?: string,
  titleString?: string
): string {
  // Only blank lines are trimmed: trimming the first line's indentation would show indented code that opens the note
  const cleaned = trimTrailingBlankLines(
    stripFrontmatter(content).replace(LEADING_BLANK_LINES_REGEX, '')
  );
  // A cut inside a fence must not leak code as prose: the cut leaves the block unclosed, and an unclosed block hides everything after it
  let stripped = stripMarkdownSyntax(
    truncateAtLineBoundary(cleaned, MAX_TEXT_PREVIEW_CONTENT_SIZE)
  );

  const firstLineEnd = stripped.indexOf('\n');
  const firstLine = (
    firstLineEnd !== -1 ? stripped.substring(0, firstLineEnd) : stripped
  ).trim();

  const shouldOmit =
    omitFirstLineInTextPreview === 'always' ||
    (omitFirstLineInTextPreview === 'ifMatchesTitle' &&
      ((fileName && firstLine === fileName) ||
        (titleString && firstLine === titleString)));

  if (shouldOmit) {
    stripped =
      firstLineEnd !== -1 ? stripped.substring(firstLineEnd + 1).trim() : '';
  }

  const normalized = stripped.replace(/\s+/g, ' ').trim();

  // Truncate to MAX_TEXT_PREVIEW_LENGTH code points. `normalized.length` counts UTF-16 code units, which is always >= the code point count, so a string short enough by that measure can never exceed the cap in code points either — the walk below never runs for it. When it might, walk with for...of (which yields whole surrogate pairs, unlike indexing) and stop as soon as the cap is reached, rather than materializing the whole string as an array first.
  if (normalized.length <= MAX_TEXT_PREVIEW_LENGTH) return normalized;

  let position = 0;
  let count = 0;
  for (const char of normalized) {
    if (count === MAX_TEXT_PREVIEW_LENGTH) break;
    position += char.length;
    count++;
  }

  return normalized.slice(0, position).trimEnd() + '…';
}

/** Whether a text preview property value is present and non-blank — a string or number that isn't empty once trimmed. Shared by content-loader's answer-without-reading and by the text preview property loop and first-line title gate in `src/bases/utils.ts`, so "does this count as a value" is answered identically in every place. */
export function hasTextPreviewValue(value: unknown): boolean {
  return (
    value != null &&
    (typeof value === 'string' || typeof value === 'number') &&
    String(value).trim().length > 0
  );
}

/**
 * Read a note and build its text preview from its content. Whether the note is read at all, which a text preview property value or the note content setting decides, is the caller's to answer.
 * @param omitFirstLineInTextPreview - When to drop the preview's first line
 * @param fileName - The note's file name, compared against the first line
 * @param titleString - The note's title, compared against the first line
 */
export async function loadNoteContentPreview(
  file: TFile,
  app: App,
  omitFirstLineInTextPreview: OmitFirstLineMode,
  fileName?: string,
  titleString?: string
): Promise<string> {
  const text = await readNote(app, file);
  // A warm read resolves without leaving the microtask queue, so the reads of every load in flight resolve together, and parsed as they resolve they would run as one long task
  return runInLoadSlice(() =>
    sanitizeForTextPreview(
      text,
      omitFirstLineInTextPreview,
      fileName,
      titleString
    )
  );
}
