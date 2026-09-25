import { vi, type Mock } from 'vitest';
import { TFile } from 'obsidian';
import type { BasesPropertyId } from 'obsidian';

interface BasesConfigStub {
  get: (key: string) => unknown;
  getOrder: () => BasesPropertyId[];
  query: { file?: TFile };
}

/** The live-config surface `live: true` adds. */
interface LiveBasesConfigMethods {
  set: Mock;
  getAll: () => Record<string, unknown>;
}

export type LiveBasesConfigStub = BasesConfigStub & LiveBasesConfigMethods;

/**
 * Minimal stand-in for the parts of BasesViewConfig the settings and repair
 * code paths read: `.get()`, `.getOrder()`, and `.query.file` — the same shape
 * several test files each hand-built before this existed.
 *
 * A `.base` file is attached by default because the new-view predicate
 * (isUninitializedViewConfig) resolves one first and answers "not new"
 * without it — a fileless config reads as a ```base code block, which has
 * nowhere to persist the marker. Pass `file: false` for that case; pass an
 * explicit TFile for a custom path.
 *
 * `live: true` adds `.set()` and `.getAll()`, mirroring the real Bases
 * config: `set` deletes on `null` and assigns otherwise, into the same
 * `values` object `.get()`/`.getAll()` read, so a repair patch applied
 * through the stub is visible on the very next read. Omitted by default, so a
 * stub can stand in for a build without `getAll`, where the repair is skipped.
 */
export function createBasesConfigStub(
  values: Record<string, unknown>,
  options: { file?: TFile | false; order?: string[]; live: true }
): LiveBasesConfigStub;
export function createBasesConfigStub(
  values: Record<string, unknown>,
  options?: { file?: TFile | false; order?: string[]; live?: false }
): BasesConfigStub;
export function createBasesConfigStub(
  values: Record<string, unknown>,
  options: { file?: TFile | false; order?: string[]; live?: boolean } = {}
): BasesConfigStub | LiveBasesConfigStub {
  const { file, order = [], live = false } = options;
  const base: BasesConfigStub = {
    get: (key: string) => values[key],
    // Fixtures feed bare names too, which a real getOrder() never returns.
    getOrder: () => order as BasesPropertyId[],
    query:
      file === false
        ? {}
        : { file: file ?? Object.assign(new TFile(), { path: 'Cards.base' }) },
  };
  if (!live) return base;
  return {
    ...base,
    // Bases-faithful: null deletes the key, anything else assigns it — the
    // same semantics repairConfig()'s config.set() and applyViewConfigPatch both rely on.
    set: vi.fn((key: string, value: unknown) => {
      if (value === null) delete values[key];
      else values[key] = value;
    }),
    getAll: () => values,
  };
}
