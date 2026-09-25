/**
 * Plan and read a Dynamic Views card view's config repair — initialization
 * (marker, title seed, template gap-fill) and the shared enum/type/sparse
 * repair — entirely in memory, so the caller applies the result through
 * `config.set()` and rides Obsidian's own save of the instance holding the
 * config. Nothing here writes an open `.base` file from outside Obsidian.
 */

import type { BasesViewConfig } from 'obsidian';
import type { SettingsTemplate, ViewDefaults, ViewKind } from '../types';
import { SEEDED_TITLE_PROPERTY, VIEW_DEFAULTS } from '../constants';
import { repairViewSettingsRecord } from '../core/view-validation';
import { isUninitializedViewRecord } from './base-file';

/**
 * Keys allowed in Dynamic Views .base view entries.
 * Intentional allowlist — strips stale keys from older plugin versions.
 * Forward-compatibility risk accepted: if Obsidian adds new Bases-native view
 * keys, they must be added here or they'll be silently removed on first render.
 */
export const ALLOWED_VIEW_KEYS = new Set<string>([
  // Bases-native keys
  'type',
  'name',
  'filters',
  'groupBy',
  'order',
  'sort',
  'columnSize',
  'limit',
  'summaries',
  // Dynamic Views settings (ViewDefaults)
  ...(Object.keys(VIEW_DEFAULTS) as (keyof ViewDefaults)[]),
  // Internal markers
  'isTemplate',
  'newView',
]);

/**
 * Plan the in-memory repair for one view's config record: initialization
 * (retired `id` / initialized-marker mapping, template gap-fill, title seed,
 * `newView` stamp), then the shared enum/type/sparse repair — run against the
 * live config's record, never the `.base` file Obsidian holds open.
 *
 * Pure — clones `record`, never mutates the caller's object. Returns only the
 * keys that changed, in clone key order, then removals: a changed or added key
 * maps to its new value, and a key the clone lost maps to `null`, which
 * `config.set()` deletes. A lost key whose original value was already
 * `undefined` — a picker-cleared key — is skipped: it is already effectively
 * absent, so sending `null` would be a no-op `config.set()` call.
 *
 * A picker-cleared key (present, value `undefined`) counts as present for the
 * `in` checks below, so on an uninitialized view it blocks its template value
 * and the title seed — the user's clear beats the template. On disk the same
 * key is simply absent, since the YAML dumper drops `undefined` on save.
 *
 * Each `config.set()` serializes the whole query about three times plus one
 * `controller.update()` — measured 22ms for 20 sets on an M4 Pro with a
 * 715-byte base, scaling with file size × patch size, once per config object;
 * no documented batch API exists.
 */
export function planViewConfigRepair(
  record: Readonly<Record<string, unknown>>,
  viewKind: ViewKind,
  template: SettingsTemplate | undefined
): Map<string, unknown> {
  const clone: Record<string, unknown> = { ...record };

  // Persist what the legacy `id` clause in isUninitializedViewRecord infers, so the view survives the day that clause is deleted.
  if (typeof clone.id === 'string') {
    clone.newView = false;
  }
  // The marker `newView` replaced, mapped the same way — gap-fill already protects such a view's settings, but not a title its user cleared by deleting the key.
  if (clone['_dynamic-views-initialized'] === true) {
    clone.newView = false;
  }

  if (isUninitializedViewRecord((key) => clone[key])) {
    // Fills gaps rather than overwriting: an uninitialized view can already carry keys of its own — a hand-edited file, or a picker cleared before the first visible render reached the view — and those are its user's choices. Identical to overwriting for a genuinely new view, whose every template key is absent, and matches the reader, which is `config.get(key) ?? defaults`.
    if (template) {
      for (const [key, value] of Object.entries(template)) {
        // Templates store minimumColumns as number (1|2) but
        // Bases YAML uses dropdown keys ('one'|'two')
        const yamlValue =
          key === 'minimumColumns' && typeof value === 'number'
            ? value === 1
              ? 'one'
              : 'two'
            : value;
        if (!(key in clone)) {
          clone[key] = yamlValue;
        }
      }
    }
    // Seeded after template injection, so a template naming its own title wins by getting there first, and gated on key PRESENCE rather than the value — a property picker clears titleProperty by assigning undefined, which counts as present here and is dropped on save, so a stored '' never came from a picker and reaches here only by hand edit or an older build. Such a view is left titleless rather than re-seeded; there is no default value that could mean "already seeded" instead.
    if (!('titleProperty' in clone)) {
      clone.titleProperty = SEEDED_TITLE_PROPERTY;
    }
    clone.newView = false;
  }

  repairViewSettingsRecord(clone, {
    store: 'yaml',
    allowedKeys: ALLOWED_VIEW_KEYS,
    viewType: viewKind,
    template,
    normalizeEmbeddedHeight: true,
  });

  // Diff last, in clone key order — an added key's position (appended during
  // the isNew branch above) is what gives the patch its stated ordering.
  const patch = new Map<string, unknown>();
  for (const key of Object.keys(clone)) {
    if (clone[key] !== record[key]) patch.set(key, clone[key]);
  }
  for (const key of Object.keys(record)) {
    if (!(key in clone) && record[key] !== undefined) patch.set(key, null);
  }
  return patch;
}

/**
 * The current in-memory contents of one view's config, as a plain record
 * `planViewConfigRepair` can clone and diff.
 *
 * `config.getAll()` is the live `data` object — no schema-default fallback,
 * no unknown-key strip — or a fresh `{}` while nothing is stored. When absent
 * (an older Obsidian without the API), rebuild the same shape from `.get()`
 * over the allowed keys plus the two initialization markers this file also
 * reads. The fallback drops the unknown-key strip, and a picker-cleared key
 * vanishes there too, so it no longer blocks the seed or the gap-fill.
 */
export function readViewConfigRecord(
  config: BasesViewConfig
): Record<string, unknown> {
  if (config.getAll) return config.getAll();
  const record: Record<string, unknown> = {};
  for (const key of [
    ...ALLOWED_VIEW_KEYS,
    'id',
    '_dynamic-views-initialized',
  ]) {
    const value = config.get(key);
    if (value !== undefined) record[key] = value;
  }
  return record;
}
