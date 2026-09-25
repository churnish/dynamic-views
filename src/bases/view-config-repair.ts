/**
 * Plan and read a Dynamic Views card view's config repair — initialization
 * (marker, title seed, template gap-fill) and the shared enum/type/sparse
 * repair — entirely in memory, so the caller applies the result through
 * `config.set()` and rides Obsidian's own save of the instance holding the
 * config. Nothing here writes an open `.base` file from outside Obsidian.
 */

import type { BasesViewConfig } from 'obsidian';
import type { SettingsTemplate, ViewDefaults, ViewKind } from '../types';
import {
  getMinimumColumnsDefault,
  SEEDED_TITLE_PROPERTY,
  toMinimumColumnsYaml,
  VIEW_DEFAULTS,
} from '../constants';
import { repairViewSettingsRecord } from '../core/view-validation';
import { isUninitializedViewRecord } from './base-file';

/**
 * Keys allowed in a view's config record — the `data` a live config's `getAll()` returns, or the same shape `createBaseFile` builds for a new view.
 *
 * Bases' own properties (`type`, `name`, `filters`, `groupBy`, `order`, `sort`, `limit`, `summaries`) live on the config itself and never enter that record, so they need no entry.
 *
 * The native keys below are what Obsidian's own Table, Cards, List and Board views store in `data`. A layout switch keeps the view's `data`, so they stay allowed: stripping them would reset those settings when the view is switched back. `cardSize` and `imageFit` are also Dynamic Views' own keys and get this plugin's validation.
 *
 * Checked against Obsidian 1.14.2 (app.js). Forward-compatibility risk accepted: a native key a later version adds is stripped until it is listed here.
 */
const ALLOWED_VIEW_KEYS = new Set<string>([
  // Table
  'columnSize',
  'rowHeight',
  // Cards
  'cardSize',
  // Cards, Board
  'image',
  'imageFit',
  'imageAspectRatio',
  // List
  'markers',
  'indentProperties',
  'separator',
  // Board
  'hideEmptyGroups',
  'groupOrder',
  'columnWidth',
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
 * `undefined` — a picker-cleared key — is skipped: `config.set(key, null)` on
 * a key that is already absent is not a no-op — it still serializes the whole
 * query and runs `controller.update()` (see below) — so skipping it avoids
 * that wasted save and update rather than avoiding a no-op.
 *
 * The order matters beyond readability: `config.set()` appends a new key at
 * the end of Obsidian's own key order, and Obsidian serializes `data` in that
 * order when it saves the `.base` file — so the order this function emits the
 * patch in becomes the order the keys are written to disk.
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
 *
 * `previousKind`, when given and different from `viewKind`, is the layout this same config rendered as just before a layout switch — used only to carry `minimumColumns` over, since it is the one setting whose default differs by layout.
 */
export function planViewConfigRepair(
  record: Readonly<Record<string, unknown>>,
  viewKind: ViewKind,
  template?: SettingsTemplate,
  previousKind?: ViewKind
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
            ? toMinimumColumnsYaml(value as 1 | 2)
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

  // A layout switch carries the previous layout's column count into a record that never stored one — minimumColumns is the only setting whose default differs by layout, so leaving this to the new layout's own default would otherwise change the column count of a view that never made that choice.
  if (
    previousKind !== undefined &&
    previousKind !== viewKind &&
    !('minimumColumns' in clone)
  ) {
    clone.minimumColumns = toMinimumColumnsYaml(
      getMinimumColumnsDefault(previousKind)
    );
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
 * Apply a `planViewConfigRepair()` patch to a plain record: `null` deletes the
 * key, anything else assigns it — the same semantics `BasesViewConfig.set()`
 * uses on a live config, so this is what `createBaseFile` calls to complete a
 * brand-new view's data record before the file is written.
 */
export function applyViewConfigPatch(
  record: Record<string, unknown>,
  patch: Map<string, unknown>
): void {
  for (const [key, value] of patch) {
    if (value === null) delete record[key];
    else record[key] = value;
  }
}

/**
 * The current in-memory contents of one view's config, as a plain record `planViewConfigRepair` can clone and diff, or undefined when the build has no `getAll()`.
 *
 * `config.getAll()` is the live `data` object, or a fresh `{}` while nothing is stored. It is undocumented but present in Obsidian 1.14.2, and the plugin's minimum app version is 1.14.0, so no fallback rebuilds the record from `get()`: the caller skips the repair instead of guessing.
 */
export function readViewConfigRecord(
  config: BasesViewConfig
): Record<string, unknown> | undefined {
  return config.getAll?.();
}
