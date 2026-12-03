/**
 * Regex sources for inline syntax that both the text preview's patterns and the inline math cut's literal spans read, so the two agree on where a link, an embed, a footnote, an autolink or a tag ends.
 *
 * Each is a self-contained group or atom, so an interpolation cannot leak an alternation into the pattern around it. None crosses a line break: Reading view shows a wikilink or a link destination broken across lines as written.
 */

/** A link label: plain characters, or one nested `[...]` group, since Obsidian renders `[[FR] Feature request](url)` as a link with brackets in its text. */
export const LINK_LABEL = String.raw`(?:[^[\]\n]|\[[^[\]\n]*\])*`;

/** A link destination in parentheses, with any title inside them. */
export const LINK_DESTINATION = String.raw`\([^)\n]*\)`;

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
