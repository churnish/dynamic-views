/**
 * Shared validation constants for ViewDefaults cleanup.
 * Used by cleanupTemplateSettings (persistence.ts) and cleanUpBaseFile (bases/utils.ts).
 */

import type { ViewDefaults } from '../types';
import { VIEW_DEFAULTS } from '../constants';

/**
 * Colour options shared by every text element and by the card border, ordered so
 * a caller can splice its own default to the front. cleanUpBaseFile() resets an
 * invalid enum to validValues[0], so each entry below must lead with its default.
 */
const TEXT_COLOR_VALUES = [
  'faint',
  'muted',
  'normal',
  'accent',
  'red',
  'orange',
  'yellow',
  'green',
  'cyan',
  'blue',
  'purple',
  'pink',
  'custom',
] as const;

/** TEXT_COLOR_VALUES reordered so `preferred` leads — see the note above. */
function textColorValues(preferred: (typeof TEXT_COLOR_VALUES)[number]) {
  return [preferred, ...TEXT_COLOR_VALUES.filter((v) => v !== preferred)];
}

const SHADOW_DEPTH_VALUES = ['none', 'subtle', 'soft', 'dramatic'] as const;

const SHADOW_COLOR_VALUES = [
  'default',
  'accent',
  'red',
  'orange',
  'yellow',
  'green',
  'cyan',
  'blue',
  'purple',
  'pink',
  'custom',
] as const;

/** Valid enum values for ViewDefaults string-enum fields */
export const VALID_VIEW_VALUES: Partial<
  Record<keyof ViewDefaults, readonly string[]>
> = {
  showFileImages: ['always', 'if-unavailable', 'never'],
  imageFormat: ['thumbnail', 'cover', 'poster', 'backdrop'],
  posterDisplayMode: ['fade', 'overlay'],
  tint: ['adapt', 'dark', 'light'],
  imagePosition: ['left', 'right', 'top', 'bottom'],
  imageFit: ['crop', 'contain'],
  propertyNames: ['hide', 'inline', 'above'],
  rightPropertyPosition: ['left', 'column', 'right'],
  minimumColumns: ['one', 'two'],
  titleColor: textColorValues('normal'),
  subtitleColor: textColorValues('faint'),
  textPreviewColor: textColorValues('muted'),
  propertyNameColor: textColorValues('faint'),
  propertyValueColor: textColorValues('muted'),
  cardColor: [
    'subtle',
    'flat',
    'strong',
    'accent',
    'red',
    'orange',
    'yellow',
    'green',
    'cyan',
    'blue',
    'purple',
    'pink',
    'custom',
  ],
  cardBorderColor: textColorValues('faint'),
  cardShadowDepth: SHADOW_DEPTH_VALUES,
  cardShadowDepthHover: SHADOW_DEPTH_VALUES,
  cardShadowColor: SHADOW_COLOR_VALUES,
  viewBackground: [
    'default',
    'accent',
    'red',
    'orange',
    'yellow',
    'green',
    'cyan',
    'blue',
    'purple',
    'pink',
    'flexoki',
    'ayu',
    'catppuccin',
    'everforest',
    'gruvbox',
    'nord',
    'rose-pine',
    'solarized',
    'custom',
  ],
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
  embeddedHeight: [0, 1000],
  thumbnailSize: [64, 128],
  imageRatio: [0.25, 2.5],
};

/** Numeric fields that accept fractional values — every other range is clamped and rounded. */
export const FRACTIONAL_VIEW_DEFAULTS = new Set<string>(['imageRatio']);
