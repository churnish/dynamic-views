/**
 * Plan and read a Dynamic Views card view's config repair — initialization
 * (marker, title seed, template gap-fill) and the shared enum/type/sparse
 * repair — entirely in memory, so the caller applies the result through
 * `config.set()` and rides Obsidian's own save of the instance holding the
 * config. Nothing here writes an open `.base` file from outside Obsidian.
 */

import type { BasesViewConfig } from 'obsidian';
import type { SettingsTemplate, ViewKind } from '../types';
import {
  carriedMinimumColumnsKind,
  getMinimumColumnsDefault,
  SEEDED_TITLE_PROPERTY,
  toMinimumColumnsYaml,
} from '../constants';
import { repairViewSettingsRecord } from '../core/view-validation';
import { isUninitializedViewRecord } from '../core/base-file';

/**
 * Keys this plugin wrote into a view's config record in an earlier version and no longer reads — the only keys the repair deletes outright.
 *
 * A denylist rather than an allowlist because the record is not this plugin's alone. Obsidian round-trips unknown view keys, and a layout switch keeps the view's `data`, so the record also holds Obsidian's own Table, Cards, List and Kanban settings and other plugins' keys — Obsidian's Maps view stores `center`, `defaultZoom`, `mapTiles` and more there. Deleting those would reset them on a switch to Grid or Masonry and back.
 *
 * Derived from main-line git history, not recalled: every key the view defaults object ever held (`DEFAULT_VIEW_SETTINGS`, renamed `VIEW_DEFAULTS`, and its former `BASES_DEFAULTS` overlay, all in `src/constants.ts`), every `key` the Bases view options schema ever declared (`getBasesViewOptions` and `getMasonryViewOptions`, in `src/shared/settings-schema.ts` and later `src/core/settings-schema.ts`), and every key the plugin set on a view itself through `config.set()` or a direct `.base` rewrite — minus today's `VIEW_DEFAULTS` keys, the live markers `newView` and `saveAsDefaultSettings`, and `imageAspectRatio`, which is also a native Cards and Kanban key. Keys only the early combined `DEFAULT_SETTINGS` table held never reached a view's config, so they are not listed. Nor are the keys renamed to match their setting names: their old copies are left in `.base` files, by decision.
 *
 * A key retired from `VIEW_DEFAULTS` later must be added here, or it lingers in every `.base` file that ever stored it. The shipped-keys guard in `tests/bases/view-config-repair.test.ts` fails until it is.
 */
export const RETIRED_VIEW_KEYS: ReadonlySet<string> = new Set<string>([
  // Markers the plugin set on a view itself
  '__isTemplate',
  '__templateSetAt',
  '_dvInitialized',
  '_dynamic-views-initialized',
  // `id` and `ctime` were written too, but are names another plugin's view could use for its own data, so they are left in place: a stale one is inert, a deleted foreign one is lost
  'templateSetAt',
  // The numbered property and metadata slots of the early layouts
  'metadataDisplay1',
  'metadataDisplay2',
  'metadataDisplay3',
  'metadataDisplay4',
  'metadataDisplayLeft',
  'metadataDisplayRight',
  'metadataLayout12SideBySide',
  'metadataLayout34SideBySide',
  'propertyDisplay1',
  'propertyDisplay2',
  'propertyDisplay3',
  'propertyDisplay4',
  'propertyDisplay5',
  'propertyDisplay6',
  'propertyDisplay7',
  'propertyDisplay8',
  'propertyDisplay9',
  'propertyDisplay10',
  'propertyDisplay11',
  'propertyDisplay12',
  'propertyDisplay13',
  'propertyDisplay14',
  'propertyGroup1Position',
  'propertyGroup1SideBySide',
  'propertyGroup2Position',
  'propertyGroup2SideBySide',
  'propertyGroup3Position',
  'propertyGroup3SideBySide',
  'propertyGroup4Position',
  'propertyGroup4SideBySide',
  'propertyGroup5Position',
  'propertyGroup5SideBySide',
  'propertyGroup6Position',
  'propertyGroup6SideBySide',
  'propertyGroup7Position',
  'propertyGroup7SideBySide',
  'propertyLayout12SideBySide',
  'propertyLayout34SideBySide',
  'propertyLayout56SideBySide',
  'propertyLayout78SideBySide',
  'propertyLayout910SideBySide',
  'propertyLayout1112SideBySide',
  'propertyLayout1314SideBySide',
  'propertySet1Above',
  'propertySet1Position',
  'propertySet1PositionOnTop',
  'propertySet1SideBySide',
  'propertySet2Above',
  'propertySet2Position',
  'propertySet2PositionOnTop',
  'propertySet2SideBySide',
  'propertySet3Above',
  'propertySet3Position',
  'propertySet3PositionOnTop',
  'propertySet3SideBySide',
  'propertySet4Above',
  'propertySet4Position',
  'propertySet4PositionOnTop',
  'propertySet4SideBySide',
  'propertySet5Above',
  'propertySet5Position',
  'propertySet5PositionOnTop',
  'propertySet5SideBySide',
  'propertySet6Above',
  'propertySet6Position',
  'propertySet6PositionOnTop',
  'propertySet6SideBySide',
  'propertySet7Above',
  'propertySet7Position',
  'propertySet7PositionOnTop',
  'propertySet7SideBySide',
  // Every other retired setting
  'addCardBackground',
  'alwaysOmitFirstLine',
  'ambientBackground',
  'cardBottomDisplay',
  'cardColor',
  'cardColorCustom',
  'cardGapDesktop',
  'cardGapPhone',
  'cardShadowDepthHover',
  'coverFitMode',
  'createdProperty',
  'descriptionProperty',
  'displayFirstAsTitle',
  'displaySecondAsSubtitle',
  'fallbackToContent',
  'fallbackToCtime',
  'fallbackToEmbeds',
  'fallbackToMtime',
  'formatFirstAsTitle',
  'formatSecondAsSubtitle',
  'invertPositionForProperty',
  'invertPropertyPosition',
  'listMarker',
  'minMasonryColumns',
  'modifiedProperty',
  'openFileAction',
  'pairProperties',
  'pairedPropertyLayout',
  'posterInteractToReveal',
  'propertyLabels',
  'queryHeight',
  'rightPropertyPosition',
  'rightSidePropertyPosition',
  'showPropertiesAbove',
  'showTextPreview',
  'showThumbnails',
  'showTimestamp',
  'showTimestampIcon',
  'showTitle',
  'thumbnailCacheSize',
  'thumbnailPosition',
  'viewBackground',
  'viewBackgroundCustom',
]);

/**
 * Dynamic Views settings whose names Obsidian's own layouts also read from the same view data, with defaults of their own (native Cards sizes cards at 200, this plugin at 300).
 *
 * Never stripped as default-equal: a Cards view sized 300 that is switched to Grid and back must still be 300, not Cards' own default.
 */
const KEYS_SHARED_WITH_NATIVE_VIEWS: ReadonlySet<string> = new Set([
  'cardSize',
  'imageFit',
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
  // The marker `newView` replaced, recognized before the repair below strips it. Read as new, such a view would get back every title its user cleared, and gap-fill would stamp the template over each setting it holds at the default: sparse storage dropped those keys, so on an initialized view an absent key means the default, not a gap.
  if (clone['_dynamic-views-initialized'] === true) {
    clone.newView = false;
  }

  if (isUninitializedViewRecord((key) => clone[key])) {
    // Fills gaps rather than overwriting: an uninitialized view can already carry keys of its own — a hand-edited file, or a picker cleared before the first visible render reached the view — and those are its user's choices. Identical to overwriting for a genuinely new view, whose every template key is absent, and matches the reader, which is `config.get(key) ?? defaults`.
    if (template) {
      for (const [key, value] of Object.entries(template)) {
        // A template's numeric minimumColumns goes in as is: the repair below rewrites any readable number to the dropdown's 'one'/'two' spelling
        if (!(key in clone)) {
          clone[key] = value;
        }
      }
    }
    // Seeded after template injection, so a template naming its own title wins by getting there first, and gated on key PRESENCE rather than the value — a property picker clears titleProperty by assigning undefined, which counts as present here and is dropped on save, so a stored '' never came from a picker and reaches here only by hand edit or an older build. Such a view is left titleless rather than re-seeded; there is no default value that could mean "already seeded" instead.
    if (!('titleProperty' in clone)) {
      clone.titleProperty = SEEDED_TITLE_PROPERTY;
    }
    clone.newView = false;
  }

  // A layout switch carries the previous layout's column count into a record that never stored one — written rather than only resolved, so it survives the reload that forgets which layout the view last showed.
  const carriedKind = carriedMinimumColumnsKind(
    viewKind,
    previousKind,
    clone.minimumColumns
  );
  if (carriedKind) {
    clone.minimumColumns = toMinimumColumnsYaml(
      getMinimumColumnsDefault(carriedKind)
    );
  }

  repairViewSettingsRecord(clone, {
    store: 'yaml',
    retiredKeys: RETIRED_VIEW_KEYS,
    keepDefaultEqualKeys: KEYS_SHARED_WITH_NATIVE_VIEWS,
    template,
    normalizeEmbeddedHeight: true,
  });

  // Diff last, in clone key order — an added key's position (appended during
  // the uninitialized branch above) is what gives the patch its stated ordering.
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
