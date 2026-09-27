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
  VIEW_KINDS,
  DISPLAY_SLIDER_RANGES,
  type SliderKey,
} from './constants';
import { sanitizeObject } from './utils/sanitize';
import { isPlainRecord } from './utils/plain-record';
import {
  keepNonDefaultValues,
  repairViewSettingsRecord,
  valueTypesOf,
} from './core/view-validation';
import {
  CROP_ALIGNMENT_PRESETS,
  VIEW_SCOPE_PRESETS,
  COVER_SHADOW_PRESETS,
  COVER_NAVIGATION_PRESETS,
  FILE_TYPE_INDICATOR_PRESETS,
  OMIT_FIRST_LINE_PRESETS,
  HIDE_EMPTY_PROPERTIES_PRESETS,
  PROPERTY_ALIGNMENT_PRESETS,
  TAG_STYLE_PRESETS,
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
  fileTypeIndicator: FILE_TYPE_INDICATOR_PRESETS,
  omitFirstLine: OMIT_FIRST_LINE_PRESETS,
  hideEmptyProperties: HIDE_EMPTY_PROPERTIES_PRESETS,
  fullRowPropertyAlignment: PROPERTY_ALIGNMENT_PRESETS,
  tagStyle: TAG_STYLE_PRESETS,
  backdropCrop: CROP_ALIGNMENT_PRESETS,
  posterCrop: CROP_ALIGNMENT_PRESETS,
  trimPosterBars: VIEW_SCOPE_PRESETS,
  thumbnailCrop: CROP_ALIGNMENT_PRESETS,
  coverCrop: CROP_ALIGNMENT_PRESETS,
  trimCoverBars: VIEW_SCOPE_PRESETS,
  showCoverPlaceholder: VIEW_SCOPE_PRESETS,
  coverShadow: COVER_SHADOW_PRESETS,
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

    // A slider value outside its range can only come from a hand edit — the same treatment as an invalid enum: deleted, not clamped, so the setting falls back to its (in-range) default.
    const range: { min: number; max: number } | undefined =
      DISPLAY_SLIDER_RANGES[key as SliderKey];
    const value = settings[key];
    if (
      range &&
      typeof value === 'number' &&
      (value < range.min || value > range.max)
    ) {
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
      // Empty whether cleanup emptied it or it was saved from all-default settings as {} — it overrides nothing either way. The {} case marks nothing dirty: it is inert, so the next save persists its removal rather than a write of its own.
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

  /** Save one kind's template, or clear it with `null` — an arm no UI path reaches any more, kept for programmatic use beside `clearSettingsTemplates()`, which clears both kinds in one save. */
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
    for (const kind of VIEW_KINDS) delete this.data.templates[kind];
    await this.save();
  }

  /** Resets every plugin setting to its default in one save. */
  async clearPluginSettings(): Promise<void> {
    const previous = this.data.pluginSettings;
    const changedKeys = diffSparseSettingsKeys(previous, {});
    if (changedKeys.size === 0) return;

    this.data.pluginSettings = {};
    try {
      await this.save();
    } catch (error) {
      this.data.pluginSettings = previous;
      throw error;
    }
    this.plugin.app.workspace.trigger(PLUGIN_SETTINGS_CHANGE, changedKeys);
  }
}
