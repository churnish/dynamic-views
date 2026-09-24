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
  VIEW_DEFAULTS,
} from './constants';
import { sanitizeObject } from './utils/sanitize';
import { repairViewSettingsRecord } from './core/view-validation';

const VIEW_DEFAULTS_KEYS = new Set(Object.keys(VIEW_DEFAULTS));
const PLUGIN_SETTINGS_KEYS = new Set(Object.keys(PLUGIN_SETTINGS));

/** Expected runtime type for each PluginSettings key, computed once from PLUGIN_SETTINGS. */
const PLUGIN_SETTINGS_TYPES: Record<string, string> = {};
for (const [key, value] of Object.entries(PLUGIN_SETTINGS)) {
  PLUGIN_SETTINGS_TYPES[key] = typeof value;
}

/** Whether `value` is a plain object suitable for the sparse settings maps this
 *  module reads and mutates. Malformed data.json (a string or array where an
 *  object is expected) must not reach Object.keys()/delete — deleting an index
 *  of a string primitive throws TypeError in strict mode and would stop the
 *  plugin enabling. */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Migrate a stale string `preventSidebarSwipe` ('disabled' / any other legacy
 * string) to the current boolean shape. Returns whether a migration ran.
 *
 * MUST run before cleanupPluginSettings(): that cleaner would otherwise delete
 * the stale string outright, silently reverting the user's choice to the
 * default `true` instead of the `false` this migration maps 'disabled' to.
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

/** Keys where two sparse PluginSettings objects disagree — present with a
 *  different value in one, or present in only one. An empty result means the
 *  two are equivalent. */
function diffSparseSettingsKeys(
  a: Partial<PluginSettings>,
  b: Partial<PluginSettings>
): Set<keyof PluginSettings> {
  const keys = new Set<keyof PluginSettings>([
    ...(Object.keys(a) as (keyof PluginSettings)[]),
    ...(Object.keys(b) as (keyof PluginSettings)[]),
  ]);
  const changed = new Set<keyof PluginSettings>();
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
    // delete the stale string, silently reverting the user's choice to the
    // default `true` instead of the `false` the migration maps it to.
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
      if (key === 'grid' || key === 'masonry') continue;
      delete (this.data.templates as Record<string, unknown>)[key];
      templatesDirty = true;
    }

    for (const viewType of ['grid', 'masonry'] as const) {
      const template = this.data.templates[viewType];
      if (template === undefined) continue;
      if (!isPlainRecord(template)) {
        delete this.data.templates[viewType];
        templatesDirty = true;
        continue;
      }
      if (cleanupTemplateSettings(template, viewType)) {
        // Remove template entirely if no settings remain after cleanup
        if (Object.keys(template).length === 0) {
          delete this.data.templates[viewType];
        }
        templatesDirty = true;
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
    const sparse: Partial<PluginSettings> = {};
    for (const key of Object.keys(merged) as (keyof PluginSettings)[]) {
      if (merged[key] !== PLUGIN_SETTINGS[key]) {
        (sparse as Record<string, unknown>)[key] = merged[key];
      }
    }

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
    // key (e.g. randomizeAction) never needs.
    this.plugin.app.workspace.trigger(PLUGIN_SETTINGS_CHANGE, changedKeys);
  }

  getSettingsTemplate(viewType: ViewKind): SettingsTemplate | undefined {
    return this.data.templates[viewType];
  }

  async setSettingsTemplate(
    viewType: ViewKind,
    template: SettingsTemplate | null
  ): Promise<void> {
    if (template) {
      this.data.templates[viewType] = template;
    } else {
      delete this.data.templates[viewType];
    }
    await this.save();
  }

  /** Deletes both view-type templates in a single save, so a failure cannot
   *  leave one cleared and the other stale — the two-call sequence the Reset
   *  button used to run (two setSettingsTemplate(..., null) calls) invited
   *  exactly that split. */
  async clearSettingsTemplates(): Promise<void> {
    delete this.data.templates.grid;
    delete this.data.templates.masonry;
    await this.save();
  }
}
