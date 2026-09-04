/**
 * Shared validation constants for ViewDefaults cleanup.
 * Used by cleanupTemplateSettings (persistence.ts) and cleanUpBaseFile (bases/utils.ts).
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
export const VALID_VIEW_VALUES: Partial<
  Record<keyof ViewDefaults, readonly string[]>
> = {
  showFileImages: ['always', 'if-unavailable', 'never'],
  imageFormat: ['thumbnail', 'cover', 'poster', 'backdrop'],
  posterDisplayMode: ['fade', 'overlay'],
  tint: ['adapt', 'dark', 'light'],
  imagePosition: ['right', 'left', 'top', 'bottom'],
  imageFit: ['crop', 'contain'],
  propertyNames: ['hide', 'inline', 'above'],
  rightPropertyPosition: ['column', 'left', 'right'],
  minimumColumns: ['one', 'two'],
  titleColor: TEXT_COLOR_PRESETS,
  subtitleColor: TEXT_COLOR_PRESETS,
  textPreviewColor: TEXT_COLOR_PRESETS,
  propertyNameColor: TEXT_COLOR_PRESETS,
  propertyValueColor: TEXT_COLOR_PRESETS,
  cardColor: CARD_BACKGROUND_PRESETS,
  cardBorderColor: TEXT_COLOR_PRESETS,
  cardShadowDepth: SHADOW_DEPTH_PRESETS,
  cardShadowDepthHover: SHADOW_DEPTH_PRESETS,
  cardShadowColor: SHADOW_COLOR_PRESETS,
  viewBackground: VIEW_BACKGROUND_PRESETS,
};

/** Expected runtime types for ViewDefaults fields */
export const VIEW_DEFAULTS_TYPES: Record<string, string> = {};
for (const [key, value] of Object.entries(VIEW_DEFAULTS)) {
  VIEW_DEFAULTS_TYPES[key] = typeof value;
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
  cardGapDesktop: [0, 64],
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
