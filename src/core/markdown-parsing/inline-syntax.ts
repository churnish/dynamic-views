/**
 * Regex sources for inline syntax that both the text preview's patterns and the inline math cut's literal spans read, so the two agree on where a link, an embed, a footnote, an autolink or a tag ends.
 *
 * Each is a self-contained group or atom, so an interpolation cannot leak an alternation into the pattern around it. A link label, the gaps around a link destination and a link title cross a line break, as Reading view reads them across the lines of their paragraph; the rest stop at one, since Reading view shows a wikilink or a destination broken across lines as written.
 */

/** A line break inside a paragraph: one not followed by a line that ends it, a blank or `>`-only line, a heading or a list item; the `>` covers text that still holds its quote prefixes. */
const PARAGRAPH_LINE_BREAK = String.raw`\n(?![ \t>]*(?:\r?\n|$|(?:#{1,6}|[-*+]|\d{1,9}[.)])(?:[ \t\r\n]|$)))`;

/** One character of a link label other than a bracket. */
const LINK_LABEL_CHAR = String.raw`(?:[^[\]\n]|${PARAGRAPH_LINE_BREAK})`;

/** A link label: plain characters, or one nested `[...]` group, since Obsidian renders `[[FR] Feature request](url)` as a link with brackets in its text. */
export const LINK_LABEL = String.raw`(?:${LINK_LABEL_CHAR}|\[${LINK_LABEL_CHAR}*\])*`;

/** Text between brackets that holds no bracket of its own, across the lines of its paragraph. */
export const BRACKET_FREE_LABEL = String.raw`${LINK_LABEL_CHAR}+`;

/** A line break inside a paragraph with the next line's indentation, and its quote prefixes while the text still holds them. */
const LINK_LINE_BREAK = String.raw`\r?${PARAGRAPH_LINE_BREAK}[ \t>]*`;

/** Spaces and tabs with at most one line break among them: the gap Reading view allows inside a link's parentheses. */
const LINK_GAP = String.raw`[ \t]*(?:${LINK_LINE_BREAK})?`;

/** A gap of at least one space, tab or line break, which must separate a destination from its title. */
const LINK_TITLE_SEPARATOR = String.raw`(?:[ \t]+(?:${LINK_LINE_BREAK})?|${LINK_LINE_BREAK})`;

/** A destination: in angle brackets, or a run without spaces that does not open with `<`, its parentheses balanced one level deep. Reading view reads `[a](my file.md)` as text, so a space ends a bare destination. */
const DESTINATION = String.raw`(?:<[^<>\n]*>|(?!<)(?:[^\s()]|\([^\s()]*\))+)`;

/** A link title in double quotes, single quotes or parentheses, which may run across the lines of its paragraph. */
const TITLE = String.raw`(?:"(?:[^"\n]|${PARAGRAPH_LINE_BREAK})*"|'(?:[^'\n]|${PARAGRAPH_LINE_BREAK})*'|\((?:[^()\n]|${PARAGRAPH_LINE_BREAK})*\))`;

/** What a link's parentheses hold: an optional destination and, after it, an optional title. */
export const LINK_DESTINATION_BODY = String.raw`${LINK_GAP}(?:${DESTINATION}(?:${LINK_TITLE_SEPARATOR}${TITLE})?${LINK_GAP})?`;

/** A link destination in parentheses, with any title inside them. */
export const LINK_DESTINATION = String.raw`\(${LINK_DESTINATION_BODY}\)`;

/** One character of a wikilink or embed: anything but a line break or the `]]` that closes it. */
export const WIKILINK_CHAR = String.raw`(?:[^\]\n]|\](?!\]))`;

/** An inline footnote, `^[...]`. */
export const INLINE_FOOTNOTE = String.raw`\^\[[^\]]*\]`;

/** An HTML open or end tag; a letter must follow `<`, so `a < b` is no tag. */
export const HTML_TAG = String.raw`<\/?[a-zA-Z][^>]*>`;

/** An autolink's URI, without its angle brackets: a scheme of 2 to 32 characters, a colon, and no space, `<` or `>`. */
export const AUTOLINK_URI = String.raw`[a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*`;

/** An autolink's email address, without its angle brackets; `\x60` is a backtick, which a template literal cannot hold bare. */
export const AUTOLINK_EMAIL = String.raw`[a-zA-Z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*`;
