/**
 * Raw note content handling shared by the two readers of a note's body — the text preview and the image embed extractor — so both agree on where the body starts and where a size cap cuts it.
 */

/** Opening `---` line through the first later line starting with `---`, CRLF or LF, even when that closing line ends the file. The body group is lazily optional, so the empty block `---\n---` closes at its own second line rather than at a later `---` line. */
const FRONTMATTER_REGEX = /^---\r?\n(?:[\s\S]*?\r?\n)??---/;

/** `content` without its leading frontmatter block. Content with no closed frontmatter comes back unchanged. */
export function stripFrontmatter(content: string): string {
  return content.replace(FRONTMATTER_REGEX, '');
}

/**
 * The first `maxLength` characters of `content`, cut back to the last line break inside them so no line — and no link, fence or comment on it — is split mid-syntax. Content with no break inside the limit is cut at the limit itself.
 */
export function truncateAtLineBoundary(
  content: string,
  maxLength: number
): string {
  if (content.length <= maxLength) return content;
  const lastNewline = content.lastIndexOf('\n', maxLength);
  return content.slice(0, lastNewline !== -1 ? lastNewline : maxLength);
}
