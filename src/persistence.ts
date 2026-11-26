import { Plugin } from 'obsidian';
import type {
  PluginData,
  PluginSettings,
  ViewKind,
  SettingsTemplate,
} from './types';
import {
  PLUGIN_SETTINGS,
  PLUGIN_SETTINGS_CHANGE,
  SETTINGS_TEMPLATE_CHANGE,
  VIEW_DEFAULTS,
  VIEW_KINDS,
} from './constants';
import { sanitizeObject } from './utils/sanitize';
import { isPlainRecord } from './utils/plain-record';
import {
  keepNonDefaultValues,
  repairViewSettingsRecord,
  valueTypesOf,
} from './core/view-validation';
import {
  VIEW_SCOPE_PRESETS,
  COVER_NAVIGATION_PRESETS,
  OMIT_FIRST_LINE_PRESETS,
  HIDE_EMPTY_PROPERTIES_PRESETS,
} from './core/preset-values';

const VIEW_DEFAULTS_KEYS = new Set(Object.keys(VIEW_DEFAULTS));
const PLUGIN_SETTINGS_KEYS = new Set(Object.keys(PLUGIN_SETTINGS));

/** Expected runtime type for each PluginSettings key, computed once from PLUGIN_SETTINGS. */
const PLUGIN_SETTINGS_TYPES = valueTypesOf(PLUGIN_SETTINGS);

/**
 * Migrate a stale string `preventSidebarSwipe` ('disabled' / any other legacy
 * string) to the current boolean shape. Returns whether a migration ran.
 * Ordered against cleanupPluginSettings() at its call site in load().
 */
function migratePreventSidebarSwipe(
  settings: Record<string, unknown>
): boolean {
  const swipeVal = settings.preventSidebarSwipe;
  if (typeof swipeVal !== 'string') return false;

  if (swipeVal === 'disabled') {
    settings.preventSidebarSwipe = false;
  } else {
    // Any other string maps to true (the default) — remove for sparse storage
    delete settings.preventSidebarSwipe;
  }
  return true;
}

/** PluginSettings keys holding one of a fixed set of strings — every string key but the free-text ones, derived so a preset setting added without an entry below fails to compile. */
type PresetPluginSettingKey = {
  [K in keyof PluginSettings]: string extends PluginSettings[K]
    ? never
    : PluginSettings[K] extends string
      ? K
      : never;
}[keyof PluginSettings];

/** Every value each string-enum plugin setting can hold — the options its dropdown offers. */
const VALID_PLUGIN_SETTINGS_VALUES: {
  readonly [K in PresetPluginSettingKey]: readonly PluginSettings[K][];
} = {
  revealInNotebookNavigator: ['disable', 'files-folders', 'tags', 'all'],
  omitFirstLine: OMIT_FIRST_LINE_PRESETS,
  hideEmptyProperties: HIDE_EMPTY_PROPERTIES_PRESETS,
  trimLetterboxBars: VIEW_SCOPE_PRESETS,
  coverNavigation: COVER_NAVIGATION_PRESETS,
};

/**
 * Strip stale keys and default-valued keys from stored plugin settings.
 * Only PluginSettings keys are allowed. Returns true if any changes were made.
 *
 * Writes are already sparse, so a default-valued key can only arrive from an
 * older build or a hand-edited data.json — and nothing rewrites pluginSettings
 * until the user changes some setting, so it has to be stripped on load.
 */
function cleanupPluginSettings(settings: Record<string, unknown>): boolean {
  let changed = false;

  for (const key of Object.keys(settings)) {
    if (!PLUGIN_SETTINGS_KEYS.has(key)) {
      delete settings[key];
      changed = true;
      continue;
    }

    // Delete values whose type doesn't match PLUGIN_SETTINGS — an allowed key
    // holding the wrong type (e.g. a hand-edited "true" string) would otherwise
    // survive untouched and override the correctly-typed default at read time.
    if (typeof settings[key] !== PLUGIN_SETTINGS_TYPES[key]) {
      delete settings[key];
      changed = true;
      continue;
    }

    // A value no dropdown offers can only come from a hand edit, so it goes the way a default-valued key does and the setting reads its default
    const validValues: readonly string[] | undefined =
      VALID_PLUGIN_SETTINGS_VALUES[
        key as keyof typeof VALID_PLUGIN_SETTINGS_VALUES
      ];
    if (validValues && !validValues.includes(String(settings[key]))) {
      delete settings[key];
      changed = true;
      continue;
    }

    if (settings[key] === PLUGIN_SETTINGS[key as keyof PluginSettings]) {
      delete settings[key];
      changed = true;
    }
  }

  return changed;
}

/**
 * Strip stale keys, wrong-typed values, out-of-range numbers, and invalid enum
 * values from a template's settings. Only ViewDefaults keys are allowed.
 * Returns true if any changes were made.
 */
function cleanupTemplateSettings(
  settings: Record<string, unknown>,
  viewType: ViewKind
): boolean {
  return repairViewSettingsRecord(settings, {
    store: 'template',
    allowedKeys: VIEW_DEFAULTS_KEYS,
    viewType,
    clampNumbers: true,
  });
}

/** Keys where two sparse settings objects disagree — present with a
 *  different value in one, or present in only one. An empty result means the
 *  two are equivalent. Shared by plugin settings and view templates alike, both
 *  of which store only the keys that differ from their defaults. */
export function diffSparseSettingsKeys<T extends object>(
  a: Partial<T>,
  b: Partial<T>
): Set<keyof T> {
  const keys = new Set<keyof T>([
    ...(Object.keys(a) as (keyof T)[]),
    ...(Object.keys(b) as (keyof T)[]),
  ]);
  const changed = new Set<keyof T>();
  for (const key of keys) {
    if (a[key] !== b[key]) changed.add(key);
  }
  return changed;
}

export class PersistenceManager {
  private plugin: Plugin;
  private data: PluginData;

  constructor(plugin: Plugin) {
    this.plugin = plugin;
    this.data = {
      pluginSettings: {},
      templates: {},
    };
  }

  async load(): Promise<void> {
    const loadedData =
      (await this.plugin.loadData()) as Partial<PluginData> | null;

    if (loadedData) {
      // Malformed data.json (a string or array in place of an object) must not
      // reach the cleanup passes below — Object.keys()/delete on a primitive
      // throws in strict mode and would stop the plugin enabling.
      this.data = {
        pluginSettings: isPlainRecord(loadedData.pluginSettings)
          ? loadedData.pluginSettings
          : {},
        templates: isPlainRecord(loadedData.templates)
          ? loadedData.templates
          : {},
      };
    }

    let pluginSettingsDirty = migratePreventSidebarSwipe(
      this.data.pluginSettings
    );

    // Must run AFTER the preventSidebarSwipe migration above: the cleaner would
    // delete the stale string outright, silently reverting the user's choice to
    // the default `true` instead of the `false` the migration maps 'disabled' to.
    if (cleanupPluginSettings(this.data.pluginSettings)) {
      pluginSettingsDirty = true;
    }

    // Clean up stale keys/values in templates
    let templatesDirty = false;

    // Delete template entries under any key other than the two view types —
    // stale data from an older plugin version, or a hand-edited data.json. The
    // loop below only ever looks at 'grid'/'masonry', so a third key would
    // otherwise survive untouched forever.
    for (const key of Object.keys(this.data.templates)) {
      if ((VIEW_KINDS as readonly string[]).includes(key)) continue;
      delete (this.data.templates as Record<string, unknown>)[key];
      templatesDirty = true;
    }

    for (const viewType of VIEW_KINDS) {
      const template = this.data.templates[viewType];
      if (template === undefined) continue;
      if (!isPlainRecord(template)) {
        delete this.data.templates[viewType];
        templatesDirty = true;
        continue;
      }
      if (cleanupTemplateSettings(template, viewType)) templatesDirty = true;
      // Empty whether cleanup emptied it or an older build saved all-default settings as {} — it overrides nothing either way. The {} case marks nothing dirty: it is inert, so the next save persists its removal rather than a write of its own.
      if (Object.keys(template).length === 0) {
        delete this.data.templates[viewType];
      }
    }

    if (pluginSettingsDirty || templatesDirty) {
      await this.save();
    }
  }

  async save(): Promise<void> {
    // Only persist non-empty top-level keys
    const sparse: Record<string, unknown> = {};
    if (Object.keys(this.data.pluginSettings).length > 0)
      sparse.pluginSettings = this.data.pluginSettings;
    if (Object.keys(this.data.templates).length > 0)
      sparse.templates = this.data.templates;
    await this.plugin.saveData(sparse);
  }

  /** Returns fully resolved plugin settings (sparse overrides merged with defaults) */
  getPluginSettings(): PluginSettings {
    return { ...PLUGIN_SETTINGS, ...this.data.pluginSettings };
  }

  /** Stores only non-default plugin settings (sparse) */
  async setPluginSettings(settings: Partial<PluginSettings>): Promise<void> {
    const sanitized = sanitizeObject(settings);
    const merged = { ...this.data.pluginSettings, ...sanitized };

    // Diff against defaults — only persist non-default values
    const sparse = keepNonDefaultValues(merged, PLUGIN_SETTINGS);

    // Skip the write and broadcast entirely when the sparse result is
    // unchanged from what is already stored — a declarative text control
    // fires on every keystroke, and most of those (typing then backspacing
    // within one non-default value, for instance) produce an identical sparse
    // object to the one already saved.
    const changedKeys = diffSparseSettingsKeys(
      this.data.pluginSettings,
      sparse
    );
    if (changedKeys.size === 0) return;

    this.data.pluginSettings = sparse;
    await this.save();
    // Carries which keys changed so a listener can skip work a render-inert
    // key (e.g. folderCommands) never needs.
    this.plugin.app.workspace.trigger(PLUGIN_SETTINGS_CHANGE, changedKeys);
  }

  getSettingsTemplate(viewType: ViewKind): SettingsTemplate | undefined {
    return this.data.templates[viewType];
  }

  /** Save one kind's template, or clear its slot with an empty template or `null`. Saving from all-default settings extracts to `{}`, which overrides nothing, so it clears rather than writing `{}` to data.json. The `null` arm no UI path reaches, kept for programmatic use beside `clearSettingsTemplates()`, which clears both kinds in one save. Rejects when the save fails, with memory left matching disk. */
  async setSettingsTemplate(
    viewType: ViewKind,
    template: SettingsTemplate | null
  ): Promise<void> {
    const previous = this.data.templates[viewType];
    const next =
      template && Object.keys(template).length > 0 ? template : undefined;
    // An unchanged template skips the write and the broadcast, as setPluginSettings() does: every open view of the kind answers the broadcast
    if (diffSparseSettingsKeys(previous ?? {}, next ?? {}).size === 0) return;

    if (next) {
      this.data.templates[viewType] = next;
    } else {
      delete this.data.templates[viewType];
    }
    try {
      await this.save();
    } catch (error) {
      // Restored so new views keep taking what data.json holds; skipped if a later call already replaced the slot
      if (this.data.templates[viewType] === next) {
        if (previous) this.data.templates[viewType] = previous;
        else delete this.data.templates[viewType];
      }
      throw error;
    }
    // Open views on Property color settings paint their uncolored cards from this template, and nothing else re-applies it when it changes.
    this.plugin.app.workspace.trigger(SETTINGS_TEMPLATE_CHANGE, viewType);
  }

  /** Deletes both view-type templates in a single save, so a failure cannot leave one cleared and the other stale. With neither stored it skips the write and the broadcast, as setSettingsTemplate() does for an unchanged template. Rejects when the save fails, with both templates restored in memory to match disk. */
  async clearSettingsTemplates(): Promise<void> {
    const previous = { ...this.data.templates };
    // Only a kind that held a template changes, so only its views hear about it
    const clearedKinds = VIEW_KINDS.filter(
      (kind) => previous[kind] !== undefined
    );
    if (clearedKinds.length === 0) return;
    for (const kind of VIEW_KINDS) delete this.data.templates[kind];
    try {
      await this.save();
    } catch (error) {
      // ??= so a template saved while this write was pending is kept
      for (const kind of clearedKinds)
        this.data.templates[kind] ??= previous[kind];
      throw error;
    }
    for (const kind of clearedKinds)
      this.plugin.app.workspace.trigger(SETTINGS_TEMPLATE_CHANGE, kind);
  }
}
