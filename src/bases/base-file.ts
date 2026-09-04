/**
 * Resolve the `.base` file a Bases view config is saved into.
 */

import { TFile } from 'obsidian';

/** The undocumented back-reference Bases puts on every view config: `config.set` is `data[k]=v; this.query.save()`. */
interface QueryBackedConfig {
  query?: { file?: unknown };
}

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
 */
export function getConfigBaseFile(config: unknown): TFile | null {
  const file = (config as QueryBackedConfig | null)?.query?.file;
  return file instanceof TFile ? file : null;
}
