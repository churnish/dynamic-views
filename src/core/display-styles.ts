/**
 * Writes DisplaySettings onto the page as the body classes and CSS custom
 * properties the consuming SCSS already reads — the same classes and
 * variables a third-party settings plugin used to write, now sourced from
 * the plugin's own typed settings. Class and variable names are unchanged,
 * so no SCSS needs editing. The output is for the stylesheet alone: JS reads
 * the typed settings directly, never these classes and variables.
 *
 * 18 of the 69 DisplaySettings keys have no entry in DISPLAY_STYLE_OUTPUTS:
 * they are read by JS alone, and nothing on the page ever consumed a class or
 * variable for them.
 */

import type { DisplaySettings } from '../types';
import { DISPLAY_SLIDER_RANGES } from '../constants';
import {
  CROP_ALIGNMENT_PRESETS,
  VIEW_SCOPE_PRESETS,
  COVER_SHADOW_PRESETS,
  FILE_TYPE_INDICATOR_PRESETS,
  PROPERTY_ALIGNMENT_PRESETS,
  TAG_STYLE_PRESETS,
} from './preset-values';

/** One key's page output: a class toggled by a boolean, one class per option
 *  for a select (only one is ever true at a time), or a CSS variable. */
export type DisplayStyleOutput =
  | { kind: 'toggle'; className: string }
  | { kind: 'select'; stem: string; values: readonly string[] }
  | { kind: 'variable'; name: string; unit: '' | 'px' };

/**
 * Page output for the 51 DisplaySettings keys that reach the DOM. The other
 * 18 keys carry no entry — they are read by JS alone (compactBreakpoint,
 * coverNavigation, the free-text property fields, etc).
 */
export const DISPLAY_STYLE_OUTPUTS: Partial<
  Record<keyof DisplaySettings, DisplayStyleOutput>
> = {
  // Title
  fileTypeIndicator: {
    kind: 'select',
    stem: 'dynamic-views-file-type',
    values: FILE_TYPE_INDICATOR_PRESETS,
  },
  titleExtensionSolid: {
    kind: 'toggle',
    className: 'dynamic-views-title-extension-solid',
  },
  titleDivider: { kind: 'toggle', className: 'dynamic-views-title-divider' },
  titleOverflowScroll: {
    kind: 'toggle',
    className: 'dynamic-views-title-overflow-scroll',
  },
  titleHyphenate: {
    kind: 'toggle',
    className: 'dynamic-views-title-hyphenate',
  },
  // Subtitle
  subtitleHyphenate: {
    kind: 'toggle',
    className: 'dynamic-views-subtitle-hyphenate',
  },
  // Text preview
  textPreviewHyphenate: {
    kind: 'toggle',
    className: 'dynamic-views-text-preview-hyphenate',
  },
  // Properties
  fullRowPropertyAlignment: {
    kind: 'select',
    stem: 'dynamic-views-full-row-align',
    values: PROPERTY_ALIGNMENT_PRESETS,
  },
  tagStyle: {
    kind: 'select',
    stem: 'dynamic-views-tag-style',
    values: TAG_STYLE_PRESETS,
  },
  // Dates
  dateSeparatorsSolid: {
    kind: 'toggle',
    className: 'dynamic-views-date-separators-solid',
  },
  dateSeparatorsUnpadded: {
    kind: 'toggle',
    className: 'dynamic-views-date-separators-unpadded',
  },
  // Images
  imageViewerDisabled: {
    kind: 'toggle',
    className: 'dynamic-views-image-viewer-disabled',
  },
  disableImageHdr: {
    kind: 'toggle',
    className: 'dynamic-views-disable-image-hdr',
  },
  dimImagesInDarkMode: {
    kind: 'toggle',
    className: 'dynamic-views-dim-images-in-dark-mode',
  },
  // Backdrop
  backdropCrop: {
    kind: 'select',
    stem: 'dynamic-views-backdrop-crop',
    values: CROP_ALIGNMENT_PRESETS,
  },
  backdropOverlayLight: {
    kind: 'variable',
    name: '--dynamic-views-backdrop-overlay-light',
    unit: DISPLAY_SLIDER_RANGES.backdropOverlayLight.unit,
  },
  backdropOverlayDark: {
    kind: 'variable',
    name: '--dynamic-views-backdrop-overlay-dark',
    unit: DISPLAY_SLIDER_RANGES.backdropOverlayDark.unit,
  },
  backdropOverlayBlur: {
    kind: 'variable',
    name: '--dynamic-views-backdrop-overlay-blur',
    unit: DISPLAY_SLIDER_RANGES.backdropOverlayBlur.unit,
  },
  backdropHoverZoom: {
    kind: 'toggle',
    className: 'dynamic-views-backdrop-hover-zoom',
  },
  // Poster
  posterCrop: {
    kind: 'select',
    stem: 'dynamic-views-poster-crop',
    values: CROP_ALIGNMENT_PRESETS,
  },
  posterDisableRevealZoom: {
    kind: 'toggle',
    className: 'dynamic-views-poster-disable-reveal-zoom',
  },
  posterDisableScroll: {
    kind: 'toggle',
    className: 'dynamic-views-poster-disable-scroll',
  },
  posterOverlayLight: {
    kind: 'variable',
    name: '--dynamic-views-poster-overlay-light',
    unit: DISPLAY_SLIDER_RANGES.posterOverlayLight.unit,
  },
  posterOverlayDark: {
    kind: 'variable',
    name: '--dynamic-views-poster-overlay-dark',
    unit: DISPLAY_SLIDER_RANGES.posterOverlayDark.unit,
  },
  posterOverlayBlur: {
    kind: 'variable',
    name: '--dynamic-views-poster-overlay-blur',
    unit: DISPLAY_SLIDER_RANGES.posterOverlayBlur.unit,
  },
  trimPosterBars: {
    kind: 'select',
    stem: 'dynamic-views-trim-poster-bars',
    values: VIEW_SCOPE_PRESETS,
  },
  // Thumbnail
  thumbnailBorderRadius: {
    kind: 'variable',
    name: '--dynamic-views-thumbnail-border-radius',
    unit: DISPLAY_SLIDER_RANGES.thumbnailBorderRadius.unit,
  },
  thumbnailCrop: {
    kind: 'select',
    stem: 'dynamic-views-thumbnail-crop',
    values: CROP_ALIGNMENT_PRESETS,
  },
  showThumbnailPlaceholder: {
    kind: 'toggle',
    className: 'dynamic-views-show-thumbnail-placeholder',
  },
  hideThumbnailIcon: {
    kind: 'toggle',
    className: 'dynamic-views-hide-thumbnail-icon',
  },
  // Cover
  coverCrop: {
    kind: 'select',
    stem: 'dynamic-views-cover-crop',
    values: CROP_ALIGNMENT_PRESETS,
  },
  trimCoverBars: {
    kind: 'select',
    stem: 'dynamic-views-trim-cover-bars',
    values: VIEW_SCOPE_PRESETS,
  },
  showCoverPlaceholder: {
    kind: 'select',
    stem: 'dynamic-views-show-cover-placeholder',
    values: VIEW_SCOPE_PRESETS,
  },
  leftRightCoverHeight: {
    kind: 'variable',
    name: '--dynamic-views-left-right-cover-height',
    unit: DISPLAY_SLIDER_RANGES.leftRightCoverHeight.unit,
  },
  roundCovers: { kind: 'toggle', className: 'dynamic-views-round-covers' },
  coverBorderRadius: {
    kind: 'variable',
    name: '--dynamic-views-cover-border-radius',
    unit: DISPLAY_SLIDER_RANGES.coverBorderRadius.unit,
  },
  coverInset: {
    kind: 'variable',
    name: '--dynamic-views-cover-inset',
    unit: DISPLAY_SLIDER_RANGES.coverInset.unit,
  },
  coverDisableHoverZoom: {
    kind: 'toggle',
    className: 'dynamic-views-cover-disable-hover-zoom',
  },
  showCoverDivider: {
    kind: 'toggle',
    className: 'dynamic-views-show-cover-divider',
  },
  coverShadow: {
    kind: 'select',
    stem: 'dynamic-views-cover-shadow',
    values: COVER_SHADOW_PRESETS,
  },
  hideCoverIcon: {
    kind: 'toggle',
    className: 'dynamic-views-hide-cover-icon',
  },
  // Cards
  cardPadding: {
    kind: 'variable',
    name: '--dynamic-views-card-padding',
    unit: DISPLAY_SLIDER_RANGES.cardPadding.unit,
  },
  cardBorderRadius: {
    kind: 'variable',
    name: '--dynamic-views-card-border-radius',
    unit: DISPLAY_SLIDER_RANGES.cardBorderRadius.unit,
  },
  cardHoverEnlarge: {
    kind: 'toggle',
    className: 'dynamic-views-card-hover-enlarge',
  },
  cardHoverLift: {
    kind: 'toggle',
    className: 'dynamic-views-card-hover-lift',
  },
  cardHoverNoBackgroundShift: {
    kind: 'toggle',
    className: 'dynamic-views-card-hover-no-background-shift',
  },
  hideScrollGradients: {
    kind: 'toggle',
    className: 'dynamic-views-hide-scroll-gradients',
  },
  // View
  hideEmbedScrollFade: {
    kind: 'toggle',
    className: 'dynamic-views-hide-embed-scroll-fade',
  },
  hideEndIndicator: {
    kind: 'toggle',
    className: 'dynamic-views-hide-end-indicator',
  },
  hideGroupDividerLine: {
    kind: 'toggle',
    className: 'dynamic-views-hide-group-divider-line',
  },
  showGroupResultCount: {
    kind: 'toggle',
    className: 'dynamic-views-show-group-result-count',
  },
};

/** Computed once — every call below walks the same fixed key list. */
const DISPLAY_STYLE_KEYS = Object.keys(
  DISPLAY_STYLE_OUTPUTS
) as (keyof DisplaySettings)[];

/**
 * Translate settings into the classes and variables they own. Pure — every
 * owned class appears with its on/off state (a select contributes one entry
 * per option, exactly one of them true) and every owned variable appears with
 * its value, its unit appended.
 */
export function resolveDisplayStyles(settings: DisplaySettings): {
  classes: Map<string, boolean>;
  variables: Map<string, string>;
} {
  const classes = new Map<string, boolean>();
  const variables = new Map<string, string>();

  for (const key of DISPLAY_STYLE_KEYS) {
    const output = DISPLAY_STYLE_OUTPUTS[key];
    if (!output) continue;
    const value = settings[key];

    if (output.kind === 'toggle') {
      classes.set(output.className, Boolean(value));
    } else if (output.kind === 'select') {
      for (const option of output.values) {
        classes.set(`${output.stem}-${option}`, value === option);
      }
    } else {
      variables.set(output.name, `${String(value)}${output.unit}`);
    }
  }

  return { classes, variables };
}

/**
 * Apply settings to every open document's body.
 *
 * classList.toggle(class, on) is the forced two-argument form: it queues no
 * mutation when the state already matches, where classList.remove() always
 * mutates even when the class is already absent (verified live in Obsidian's
 * Chromium) — so a re-apply of unchanged settings touches nothing. style
 * writes get the same treatment by hand, since setProperty carries no such
 * guarantee.
 */
export function applyDisplayStyles(
  docs: readonly Document[],
  settings: DisplaySettings
): void {
  const { classes, variables } = resolveDisplayStyles(settings);

  for (const doc of docs) {
    const body = doc.body;
    for (const [className, on] of classes) {
      body.classList.toggle(className, on);
    }
    for (const [name, value] of variables) {
      if (body.style.getPropertyValue(name) !== value) {
        body.style.setProperty(name, value);
      }
    }
  }
}

/** Remove every class and variable this module owns from every open document's body — plugin unload. */
export function clearDisplayStyles(docs: readonly Document[]): void {
  for (const doc of docs) {
    const body = doc.body;
    for (const key of DISPLAY_STYLE_KEYS) {
      const output = DISPLAY_STYLE_OUTPUTS[key];
      if (!output) continue;

      if (output.kind === 'toggle') {
        body.classList.remove(output.className);
      } else if (output.kind === 'select') {
        for (const option of output.values) {
          body.classList.remove(`${output.stem}-${option}`);
        }
      } else {
        body.style.removeProperty(output.name);
      }
    }
  }
}
