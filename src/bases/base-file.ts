/**
 * Resolve the `.base` file a Bases view config is saved into.
 */

import { TFile, type BasesViewConfig } from 'obsidian';

/**
 * The `.base` file this view's config is persisted to, or null when there is none.
 *
 * NOT `queryController.currentFile`, which is the formula-evaluation context — the
 * workspace's active file, shared by every open view, and the HOST note for an embed.
 *
 * Obsidian stamps the file onto the query at load time in the two paths that have one:
 * the standalone reader and the `![[file.base]]` embed loader. A ```base code block is
 * parsed from note text and never gets one, so null means "this config lives in a
 * Markdown note", not "resolution failed".
 *
 * The instanceof stays despite the augmented type: `query.file` is undocumented, so
 * the declaration is a claim about today's build rather than a guarantee.
 */
export function getConfigBaseFile(
  config: BasesViewConfig | null | undefined
): TFile | null {
  const file = config?.query?.file;
  return file instanceof TFile ? file : null;
}
