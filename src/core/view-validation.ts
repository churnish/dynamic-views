/**
 * Shared validation constants, and the per-key repair pass shared by the config repair (planViewConfigRepair, bases/view-config-repair.ts) and the stored-template cleanup (cleanupTemplateSettings, persistence.ts).
 */

import type { SettingsTemplate, ViewDefaults, ViewKind } from '../types';
import {
  fromMinimumColumnsYaml,
  getMinimumColumnsDefault,
  toMinimumColumnsYaml,
  VIEW_DEFAULTS,
} from '../constants';
import {
  CARD_BACKGROUND_PRESETS,
  SHADOW_COLOR_PRESETS,
  SHADOW_DEPTH_PRESETS,
  TEXT_COLOR_PRESETS,
  VIEW_BACKGROUND_PRESETS,
} from './preset-values';

/** Valid enum values for ViewDefaults string-enum fields. */
export const VALID_VIEW_VALUES = {
  showFileImages: ['always', 'if-unavailable', 'never'],
  imageFormat: ['thumbnail', 'cover', 'poster', 'backdrop'],
  imageDisplayMode: ['fade', 'overlay'],
  // Deliberately default-first rather than in the type union's order
  // ('dark' | 'light' | 'adapt'). Position carries NO meaning: repairEnumValue
  // resets an invalid value to VIEW_DEFAULTS[key], and nothing reads index 0 —
  // imagePosition, iconPosition and subtitlePosition all lead with something
  // other than their default. Leading with 'adapt' is a readability choice
  // only, so a reorder here is safe if a reader prefers one.
  tint: ['adapt', 'dark', 'light'],
  imagePosition: ['left', 'right', 'top', 'bottom'],
  imageFit: ['crop', 'contain'],
  propertyNames: ['hide', 'inline', 'above'],
  iconPosition: ['left', 'top', 'title'],
  subtitlePosition: ['above', 'below'],
  titleColor: TEXT_COLOR_PRESETS,
  iconColor: TEXT_COLOR_PRESETS,
  subtitleColor: TEXT_COLOR_PRESETS,
  textPreviewColor: TEXT_COLOR_PRESETS,
  propertyNameColor: TEXT_COLOR_PRESETS,
  propertyValueColor: TEXT_COLOR_PRESETS,
  cardBackgroundColor: CARD_BACKGROUND_PRESETS,
  cardBorderColor: TEXT_COLOR_PRESETS,
  cardShadowDepth: SHADOW_DEPTH_PRESETS,
  cardShadowColor: SHADOW_COLOR_PRESETS,
  viewBackgroundColor: VIEW_BACKGROUND_PRESETS,
} as const satisfies Partial<Record<keyof ViewDefaults, readonly string[]>>;

/** Keys VALID_VIEW_VALUES actually validates — narrower than `keyof ViewDefaults`
 *  since most fields are not enums. Indexing VALID_VIEW_VALUES with anything
 *  outside this type (e.g. 'cardSize') fails to compile. */
export type ValidatedViewKey = keyof typeof VALID_VIEW_VALUES;

/** Each key's runtime `typeof` in a defaults table — the type a stored value must carry to be trusted. Shared by this module's ViewDefaults table and persistence.ts's plugin settings one. */
export function valueTypesOf(defaults: object): Record<string, string> {
  const types: Record<string, string> = {};
  for (const [key, value] of Object.entries(defaults)) {
    types[key] = typeof value;
  }
  return types;
}

/** Expected runtime types for ViewDefaults fields */
export const VIEW_DEFAULTS_TYPES: Record<string, string> =
  valueTypesOf(VIEW_DEFAULTS);

/** The entries of `values` that differ from `defaults` — the sparse form plugin settings (setPluginSettings) and view templates (extractBasesTemplate) are both stored in. */
export function keepNonDefaultValues<T extends object>(
  values: Partial<T>,
  defaults: T
): Partial<T> {
  const sparse: Partial<T> = {};
  for (const key of Object.keys(values) as (keyof T)[]) {
    if (values[key] !== defaults[key]) sparse[key] = values[key];
  }
  return sparse;
}

/** Where a stored ViewDefaults value came from — the two disagree on type for some keys. */
export type ViewSettingStore = 'yaml' | 'template';

/**
 * Whether `value` carries the type `key` expects in the given store. A key with
 * no entry in VIEW_DEFAULTS_TYPES is not ours to judge and always passes.
 *
 * A string embeddedHeight is exempt on the YAML side only, because deleting a valid value is the worst outcome here: it rides a text control, so Bases YAML holds "300" where the default is a number, while a template stores the cap already parsed. Any other type is still deleted, so a hand-edited `null` or list falls back to the default cap exactly as the reader resolves it (getEmbeddedHeight). minimumColumns needs no exemption although the two stores hold it as different types — repairViewSettingsRecord settles it against its store's own rule before this check.
 */
export function hasExpectedValueType(
  key: string,
  value: unknown,
  store: ViewSettingStore
): boolean {
  const expectedType = VIEW_DEFAULTS_TYPES[key];
  if (!expectedType) return true;
  if (key === 'embeddedHeight' && store === 'yaml' && typeof value === 'string')
    return true;
  return typeof value === expectedType;
}

/**
 * The value `key` should hold: `value` when it is a valid option for an enum
 * field, the VIEW_DEFAULTS value when it is not, and `value` untouched for any
 * field that is not an enum. Callers compare against what they passed in to
 * learn whether a repair happened.
 */
export function repairEnumValue(key: string, value: unknown): unknown {
  // Explicitly widened: most callers pass a non-enum key (cardSize,
  // imageProperty, ...), so VALID_VIEW_VALUES genuinely has no entry for it —
  // the annotation keeps that possibility in the type despite
  // VALID_VIEW_VALUES's own keys being a narrower literal union.
  const validValues: readonly string[] | undefined =
    VALID_VIEW_VALUES[key as ValidatedViewKey];
  if (!validValues || validValues.includes(String(value))) return value;
  return VIEW_DEFAULTS[key as keyof ViewDefaults];
}

/**
 * Valid [min, max] for numeric ViewDefaults fields. The schema's sliders in
 * getBasesViewOptions() read their min/max bounds from here directly — a
 * hand-edited .base file can still carry any number outside them.
 */
export const VIEW_DEFAULTS_RANGES: Record<string, [number, number]> = {
  cardSize: [50, 800],
  titleLines: [1, 5],
  subtitleLines: [1, 5],
  textPreviewLines: [1, 10],
  cardGap: [0, 64],
  cardBorderThickness: [0, 16],
  // The max is also the YouTube thumbnail's CSS width ceiling (youtube-preview.ts)
  imageSize: [64, 128],
  imageRatio: [0.25, 2.5],
};

/** Numeric fields that accept fractional values — every other range is clamped and rounded. */
export const FRACTIONAL_VIEW_DEFAULTS = new Set<string>(['imageRatio']);

/**
 * Resolve the embed height cap from a raw config value, in whole pixels, where 0 means "no cap".
 *
 * Deliberately outside VIEW_DEFAULTS_RANGES and its getNumber clamp: the setting rides a text field, so Bases hands back a string that getNumber would reject, and the field carries no ceiling because a tall pane can legitimately exceed any number one would pick. Every value that is not a whole pixel count of 1 or more — empty, 0, negative, fractional below 1, free text — lifts the cap silently, so typing "0" shows the cap lift rather than an error state.
 */
export function parseEmbeddedHeight(value: unknown): number {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number(normalizeNumericText(value))
        : Number.NaN;
  if (!Number.isFinite(numeric) || numeric < 1) return 0;
  return Math.round(numeric);
}

// A pixel setting invites a pixel unit, and a four-digit one invites a thousands
// separator — both parse as NaN, which would silently read as "no cap" rather
// than as the number plainly written. Signs and decimal points are deliberately
// left for Number() to judge: stripping every non-digit would turn 12.7 into 127
// and -5 into a 5px cap, inventing a value the user never typed.
function normalizeNumericText(raw: string): string {
  return raw.trim().replace(/[\s,]/g, '').replace(/px$/i, '');
}

/**
 * The Embedded height text field's form of a cap: the whole pixel count, or an empty field for no cap.
 *
 * No cap is written as an empty field, never `0` and never deleted: the 800 default means an absent key caps the embed, so only a stored value can keep it uncapped, and an empty field shows the placeholder that names it.
 */
export function formatEmbeddedHeight(value: unknown): string {
  const px = parseEmbeddedHeight(value);
  return px > 0 ? String(px) : '';
}

/** A stored template's repair (cleanupTemplateSettings, persistence.ts). */
interface TemplateRepairOptions {
  store: 'template';
  /** Every key a template may carry — ViewDefaults alone. A template is plugin-owned data, so any other key is stale and deleted. */
  allowedKeys: ReadonlySet<string>;
  /** The view type the template belongs to, read only by the minimumColumns carve-out: a template value equal to this type's own default is stripped. */
  viewType: ViewKind;
  /** Clamp out-of-range numbers to the slider bounds, rounding every non-fractional one. A template's alone: it comes from a hand-editable data.json, where a view's config sits behind Bases' own controls and the reader's clamp. */
  clampNumbers?: boolean;
}

/** One view's config record repair (planViewConfigRepair, bases/view-config-repair.ts). */
interface ConfigRepairOptions {
  store: 'yaml';
  /** This plugin's own retired keys, deleted wherever they appear. Every other key is left untouched: a view's config also carries Bases-native settings and other plugins' keys, and a layout switch keeps them all. */
  retiredKeys: ReadonlySet<string>;
  /** Keys the sparse pass never strips as default-equal, because another layout reads the same key with a default of its own. */
  keepDefaultEqualKeys?: ReadonlySet<string>;
  /** The active template, when there is one. YAML's sparse pass preserves a
   *  VIEW_DEFAULTS-matching key the template shadows with a different value —
   *  the VIEW_DEFAULTS value is then a meaningful, explicit choice rather than
   *  an accidental default. A stored template has no other template to compare
   *  against, which is why its own options carry no such field. */
  template?: SettingsTemplate;
  /** YAML's embeddedHeight rides a text control, so it is compared and
   *  normalized through parseEmbeddedHeight rather than a raw equality check.
   *  A template stores the cap already parsed and needs neither. */
  normalizeEmbeddedHeight?: boolean;
}

/** Options distinguishing the two repairViewSettingsRecord() callers. `store` selects the stale-key filter, hasExpectedValueType's type exemptions and the minimumColumns rule. */
export type RepairViewSettingsOptions =
  TemplateRepairOptions | ConfigRepairOptions;

/**
 * The value a stored minimumColumns should hold, or undefined to delete it — each store's whole rule, applied once. Unlike every other enum field there is no per-field default to repair an invalid value to, so it is deleted rather than reset.
 *
 * A view's config holds Bases' dropdown spelling: a readable number is rewritten to it, because the dropdown displays only its own strings. A valid value there is never stripped as default-equal — it is always a deliberate choice (the dropdown, a template, or a layout switch's carry-over), and the default differs per layout, so stripping it would change the column count after a switch.
 *
 * A template holds the resolved number, stripped against its own view type's default like any other default-equal key.
 */
function repairMinimumColumns(
  value: unknown,
  options: RepairViewSettingsOptions
): unknown {
  if (options.store === 'yaml') {
    const columns = fromMinimumColumnsYaml(value);
    return columns === undefined ? undefined : toMinimumColumnsYaml(columns);
  }
  if (value !== 1 && value !== 2) return undefined;
  return value === getMinimumColumnsDefault(options.viewType)
    ? undefined
    : value;
}

/**
 * Shared per-key repair pass for a Dynamic Views settings record — one view's
 * config record (planViewConfigRepair, bases/view-config-repair.ts) or a
 * stored template (cleanupTemplateSettings, persistence.ts). Mutates `record`
 * in place and returns whether anything changed.
 *
 * Skeleton: a stale-key filter (a template's allowlist, or the config's denylist of retired keys), minimumColumns settled by its store's rule (repairMinimumColumns), a type check, enum repair, then a sparse pass that drops VIEW_DEFAULTS-matching keys — skipping minimumColumns. Type, enum and sparse repair touch only VIEW_DEFAULTS keys, so a key the filter keeps and this plugin does not own is left exactly as found. The options above cover the real differences between the two callers.
 */
export function repairViewSettingsRecord(
  record: Record<string, unknown>,
  options: RepairViewSettingsOptions
): boolean {
  const { store } = options;
  const clampNumbers = options.store === 'template' && options.clampNumbers;
  const template = options.store === 'yaml' ? options.template : undefined;
  const normalizeEmbeddedHeight =
    options.store === 'yaml' && options.normalizeEmbeddedHeight;
  let changed = false;

  for (const key of Object.keys(record)) {
    const isStale =
      options.store === 'template'
        ? !options.allowedKeys.has(key)
        : options.retiredKeys.has(key);
    if (isStale) {
      delete record[key];
      changed = true;
      continue;
    }

    if (key === 'minimumColumns') {
      const repaired = repairMinimumColumns(record[key], options);
      if (repaired !== record[key]) {
        if (repaired === undefined) delete record[key];
        else record[key] = repaired;
        changed = true;
      }
      continue;
    }

    if (!hasExpectedValueType(key, record[key], store)) {
      delete record[key];
      changed = true;
      continue;
    }

    if (clampNumbers) {
      const range = VIEW_DEFAULTS_RANGES[key];
      const rawValue = record[key];
      if (range && typeof rawValue === 'number') {
        const clamped = Math.min(Math.max(rawValue, range[0]), range[1]);
        const rounded = FRACTIONAL_VIEW_DEFAULTS.has(key)
          ? clamped
          : Math.round(clamped);
        if (rounded !== rawValue) {
          record[key] = rounded;
          changed = true;
        }
      }
    }

    const repaired = repairEnumValue(key, record[key]);
    if (repaired !== record[key]) {
      record[key] = repaired;
      changed = true;
    }
  }

  for (const key of Object.keys(VIEW_DEFAULTS) as (keyof ViewDefaults)[]) {
    // minimumColumns was settled in the loop above, by its store's own rule
    if (key === 'minimumColumns') continue;
    let value = record[key];
    if (value === undefined) continue;

    if (normalizeEmbeddedHeight && key === 'embeddedHeight') {
      // Bases' text control assigns its value only when it is a string, so a number here — hand-edited, or injected from a template — leaves the field blank while the cap is live. Normalized before the default check, so a value a template preserves still shows the cap the view is using.
      const normalized = formatEmbeddedHeight(value);
      if (value !== normalized) {
        record[key] = normalized;
        changed = true;
      }
      value = parseEmbeddedHeight(normalized);
    }

    if (value === VIEW_DEFAULTS[key]) {
      // Preserve if the active template would change the effective default.
      if (template && key in template) continue;
      // A template's '' title is a cleared title, not a default: new views start from the title seed, so dropping it would hand them the seed back (extractBasesTemplate)
      if (options.store === 'template' && key === 'titleProperty') continue;
      if (options.store === 'yaml' && options.keepDefaultEqualKeys?.has(key))
        continue;
      delete record[key];
      changed = true;
    }
  }

  return changed;
}
