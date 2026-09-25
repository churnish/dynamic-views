/**
 * Shared validation constants and repair predicates for ViewDefaults cleanup.
 *
 * Consumers: cleanupTemplateSettings (persistence.ts) and planViewConfigRepair
 * (bases/view-config-repair.ts) for enum/type repair on load and config
 * cleanup; settings-schema.ts for getValidEnum, the slider ranges in
 * getBasesViewOptions, the fractional-keys list, and parseEmbeddedHeight;
 * view-colors.ts for its per-setting option lists; shared-renderer.ts for its
 * own enum reads and class-group derivation; and youtube-preview.ts, which
 * reads VIEW_DEFAULTS_RANGES.thumbnailSize as the thumbnail's CSS width
 * ceiling.
 */

import type { SettingsTemplate, ViewDefaults, ViewKind } from '../types';
import {
  BASES_DEFAULTS,
  fromMinimumColumnsYaml,
  getMinimumColumnsDefault,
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
  posterDisplayMode: ['fade', 'overlay'],
  // Deliberately default-first rather than in the type union's order
  // ('dark' | 'light' | 'adapt'). Position carries NO meaning: repairEnumValue
  // resets an invalid value to VIEW_DEFAULTS[key], and nothing reads index 0 —
  // imagePosition, iconPosition, subtitlePosition and rightSidePropertyPosition all
  // lead with something other than their default. Leading with 'adapt' is a
  // readability choice only, so a reorder here is safe if a reader prefers one.
  tint: ['adapt', 'dark', 'light'],
  imagePosition: ['left', 'right', 'top', 'bottom'],
  imageFit: ['crop', 'contain'],
  propertyNamePosition: ['hide', 'inline', 'above'],
  rightSidePropertyPosition: ['left', 'column', 'right'],
  minimumColumns: ['one', 'two'],
  iconPosition: ['left', 'right', 'top', 'bottom', 'title'],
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
  cardShadowDepthHover: SHADOW_DEPTH_PRESETS,
  cardShadowColor: SHADOW_COLOR_PRESETS,
  viewBackgroundColor: VIEW_BACKGROUND_PRESETS,
} as const satisfies Partial<Record<keyof ViewDefaults, readonly string[]>>;

/** Keys VALID_VIEW_VALUES actually validates — narrower than `keyof ViewDefaults`
 *  since most fields are not enums. Indexing VALID_VIEW_VALUES with anything
 *  outside this type (e.g. 'cardSize') now fails to compile. */
export type ValidatedViewKey = keyof typeof VALID_VIEW_VALUES;

/** Expected runtime types for ViewDefaults fields */
export const VIEW_DEFAULTS_TYPES: Record<string, string> = {};
for (const [key, value] of Object.entries(VIEW_DEFAULTS)) {
  VIEW_DEFAULTS_TYPES[key] = typeof value;
}

/** Where a stored ViewDefaults value came from — the two disagree on type for some keys. */
export type ViewSettingStore = 'yaml' | 'template';

/**
 * Whether `value` carries the type `key` expects in the given store. A key with
 * no entry in VIEW_DEFAULTS_TYPES is not ours to judge and always passes.
 *
 * Two keys are exempt because their stored type legitimately differs from the
 * VIEW_DEFAULTS one, and deleting a valid value is the worst outcome here:
 * minimumColumns is a YAML-only exemption — Bases YAML holds 'one'/'two'
 * against a numeric default, while a template stores the coerced number and
 * needs no exemption. embeddedHeight rides a text control, so Bases YAML holds
 * "300" where the default is a number; a template stores the cap already
 * parsed, so only the YAML side of embeddedHeight is exempt.
 */
export function hasExpectedValueType(
  key: string,
  value: unknown,
  store: ViewSettingStore
): boolean {
  const expectedType = VIEW_DEFAULTS_TYPES[key];
  if (!expectedType) return true;
  if (key === 'minimumColumns' && store === 'yaml') return true;
  if (key === 'embeddedHeight' && store === 'yaml') return true;
  return typeof value === expectedType;
}

/**
 * The value `key` should hold: `value` when it is a valid option for an enum
 * field, the VIEW_DEFAULTS value when it is not, and `value` untouched for any
 * field that is not an enum. Callers compare against what they passed in to
 * learn whether a repair happened.
 *
 * minimumColumns is exempt because a template holds it as the number 1 or 2,
 * which VALID_VIEW_VALUES' string list ('one'/'two') would flag as invalid and
 * reset to the default — the YAML store's own 'one'/'two' strings already pass
 * that same check unexempted.
 */
export function repairEnumValue(key: string, value: unknown): unknown {
  if (key === 'minimumColumns') return value;
  // Explicitly widened: most callers pass a non-enum key (cardSize,
  // imageProperty, ...), so VALID_VIEW_VALUES genuinely has no entry for it —
  // the annotation keeps that possibility in the type despite
  // VALID_VIEW_VALUES's own keys now being a narrower literal union.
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
  thumbnailSize: [64, 128],
  imageRatio: [0.25, 2.5],
};

/** Numeric fields that accept fractional values — every other range is clamped and rounded. */
export const FRACTIONAL_VIEW_DEFAULTS = new Set<string>(['imageRatio']);

/**
 * Resolve the embed height cap from a raw config value, in pixels, where 0 means
 * "no cap" — the sentinel both consumers already read.
 *
 * Deliberately outside VIEW_DEFAULTS_RANGES and its getNumber clamp: the setting
 * rides a text field, so Bases hands back a string that getNumber would reject,
 * and the field carries no ceiling because a tall pane can legitimately exceed
 * any number one would pick. Every value that is not a whole pixel count of 1 or
 * more — empty, 0, negative, fractional below 1, free text — lifts the cap
 * silently, so typing "0" shows the cap lift rather than an error state.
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

/** Options distinguishing the two repairViewSettingsRecord() callers. */
export interface RepairViewSettingsOptions {
  /** Passed through to hasExpectedValueType's per-store type exemptions. */
  store: ViewSettingStore;
  /** The full set of keys this record may carry — Bases-native keys plus
   *  ViewDefaults for YAML, ViewDefaults alone for a template. */
  allowedKeys: ReadonlySet<string>;
  /** View-type-specific minimumColumns default, for a template's sparse
   *  carve-out and (when clampNumbers is set) the numeric validity check. */
  viewType: ViewKind;
  /** Templates clamp out-of-range numbers to the slider bounds and reject a
   *  minimumColumns value that isn't exactly 1 or 2. YAML does neither: Bases'
   *  own controls already keep a hand-set value in range, and a hand-edited
   *  minimumColumns is a string outside repairEnumValue's reach either way. */
  clampNumbers?: boolean;
  /** The active template, when there is one. YAML's sparse pass preserves a
   *  VIEW_DEFAULTS-matching key the template shadows with a different value —
   *  the VIEW_DEFAULTS value is then a meaningful, explicit choice rather than
   *  an accidental default. A template has no other template to compare
   *  against, so it never passes this. */
  template?: SettingsTemplate;
  /** YAML's embeddedHeight rides a text control, so it is compared and
   *  normalized through parseEmbeddedHeight rather than a raw equality check.
   *  A template stores the cap already parsed and needs neither. */
  normalizeEmbeddedHeight?: boolean;
}

/**
 * Shared per-key repair pass for a Dynamic Views settings record — one view's
 * config record (planViewConfigRepair, bases/view-config-repair.ts) or a
 * stored template (cleanupTemplateSettings, persistence.ts). Mutates `record`
 * in place and returns whether anything changed.
 *
 * Skeleton: an allowlist filter, a type check, enum repair, then a sparse pass
 * that drops VIEW_DEFAULTS-matching keys — skipping BASES_DEFAULTS keys, and
 * carving out minimumColumns: a template drops it against its view-type
 * default, a view's config never drops a valid value. The options above cover
 * the real differences between the two callers.
 */
export function repairViewSettingsRecord(
  record: Record<string, unknown>,
  options: RepairViewSettingsOptions
): boolean {
  const {
    store,
    allowedKeys,
    viewType,
    clampNumbers,
    template,
    normalizeEmbeddedHeight,
  } = options;
  let changed = false;

  for (const key of Object.keys(record)) {
    if (!allowedKeys.has(key)) {
      delete record[key];
      changed = true;
      continue;
    }

    if (!hasExpectedValueType(key, record[key], store)) {
      delete record[key];
      changed = true;
      continue;
    }

    if (clampNumbers) {
      // minimumColumns has no VIEW_DEFAULTS_RANGES entry and is exempt from
      // repairEnumValue below, so it needs its own validity check here —
      // anything but exactly 1 or 2 is a corrupted or hand-edited value with
      // no per-field default to repair it to.
      if (key === 'minimumColumns') {
        if (record[key] !== 1 && record[key] !== 2) {
          delete record[key];
          changed = true;
        }
        continue;
      }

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
    if (key in BASES_DEFAULTS) continue;
    const value = record[key];
    if (value === undefined) continue;

    if (key === 'minimumColumns') {
      if (store === 'yaml') {
        // No per-field default to repair an unparseable value to, unlike
        // every other enum — delete rather than reset.
        if (fromMinimumColumnsYaml(value) === undefined) {
          delete record[key];
          changed = true;
        }
        // Never stripped as default-equal: a stored value is always a deliberate choice (the dropdown or a template), and the default differs per layout, so stripping it would change the column count after a layout switch.
      } else if (
        value === getMinimumColumnsDefault(viewType) &&
        !(template && key in template)
      ) {
        delete record[key];
        changed = true;
      }
      continue;
    }

    const isDefault =
      normalizeEmbeddedHeight && key === 'embeddedHeight'
        ? parseEmbeddedHeight(value) === VIEW_DEFAULTS[key]
        : value === VIEW_DEFAULTS[key];

    if (isDefault) {
      // Preserve if the active template would change the effective default.
      if (template && key in template) continue;
      delete record[key];
      changed = true;
    } else if (normalizeEmbeddedHeight && key === 'embeddedHeight') {
      // Bases' text control assigns its value only when it is a string, so a
      // number here — hand-edited, or injected from a template — leaves the
      // field blank while the cap is live. Store the parsed string form so the
      // field always shows the cap the view is actually using.
      const normalized = String(parseEmbeddedHeight(value));
      if (record[key] !== normalized) {
        record[key] = normalized;
        changed = true;
      }
    }
  }

  return changed;
}
