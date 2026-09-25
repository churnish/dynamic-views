/**
 * Resolve the `.base` file a Bases view config is saved into, and read the
 * initialization marker that file carries.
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

/**
 * Whether a view has never been initialized — it still needs its title seed and its template stamp.
 *
 * `planViewConfigRepair()` stamps `newView: false` the first time it initializes a view, so any other value — absent or `true` — means the view has never been through that pass.
 *
 * Takes a key reader rather than an object so a plain config record and a live `BasesViewConfig` answer through one predicate. Three hand-written copies drifted apart before this existed.
 *
 * Transitional: a view written before `newView` carries the retired `id`, and that is the only evidence it was already initialized — without the clause every existing view reads as new after upgrade, re-seeding cleared titles and stamping the template over chosen settings. Remove the clause once no `.base` file in the wild carries an `id`.
 */
export function isUninitializedViewRecord(
  readKey: (key: string) => unknown
): boolean {
  return readKey('newView') !== false && typeof readKey('id') !== 'string';
}

/**
 * The same question asked of a live view config, plus the guard a raw YAML object does not need.
 *
 * A ```base code block has no file to carry the marker, so it would read as new on every render. It keeps whatever its own YAML declares instead — and because the settings panel and the render path both ask here, they cannot answer differently and leave the panel offering template values the cards never get.
 */
export function isUninitializedViewConfig(
  config: BasesViewConfig | null | undefined
): boolean {
  if (!getConfigBaseFile(config)) return false;
  return isUninitializedViewRecord((key) => config?.get(key));
}
