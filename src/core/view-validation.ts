/**
 * Shared validation constants and repair predicates for ViewDefaults cleanup.
 *
 * Consumers: cleanupTemplateSettings (persistence.ts) and cleanUpBaseFile
 * (bases/utils.ts) for enum/type repair on load and YAML cleanup;
 * settings-schema.ts for getValidEnum, the slider ranges in
 * getBasesViewOptions, the fractional-keys list, and parseEmbeddedHeight;
 * view-colors.ts for its per-setting option lists; shared-renderer.ts for its
 * own enum reads and class-group derivation; and youtube-preview.ts, which
 * reads VIEW_DEFAULTS_RANGES.thumbnailSize as the thumbnail's CSS width
 * ceiling.
 */

import type { ViewDefaults } from '../types';
import { VIEW_DEFAULTS } from '../constants';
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
 * minimumColumns is exempt for the same reason as the type check — its stored
 * strings never match the numeric default, so every store would look invalid.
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
 * Valid [min, max] for numeric ViewDefaults fields. Must agree with the slider
 * bounds in getBasesViewOptions() — a hand-edited .base file can carry any number.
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
