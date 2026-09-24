import { TFile } from 'obsidian';
import type { BasesPropertyId } from 'obsidian';

/**
 * Minimal stand-in for the parts of BasesViewConfig the settings and cleanup
 * code paths read: `.get()`, `.getOrder()`, and `.query.file` — the same shape
 * several test files each hand-built before this existed.
 *
 * A `.base` file is attached by default because the new-view predicate
 * (isUninitializedViewConfig) resolves one first and answers "not new"
 * without it — a fileless config reads as a ```base code block, which has
 * nowhere to persist the marker. Pass `file: false` for that case; pass an
 * explicit TFile for a custom path.
 */
export function createBasesConfigStub(
  values: Record<string, unknown>,
  options: { file?: TFile | false; order?: string[] } = {}
) {
  const { file, order = [] } = options;
  return {
    get: (key: string) => values[key],
    // Fixtures feed bare names too, which a real getOrder() never returns.
    getOrder: () => order as BasesPropertyId[],
    query:
      file === false
        ? {}
        : { file: file ?? Object.assign(new TFile(), { path: 'Cards.base' }) },
  };
}
