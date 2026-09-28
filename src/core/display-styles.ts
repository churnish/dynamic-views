/**
 * Writes DisplaySettings onto the page as the body classes the consuming SCSS
 * reads — the job a third-party settings plugin used to do, now sourced from
 * the plugin's own typed settings. The output is for the stylesheet alone: JS
 * reads the typed settings directly, never these classes.
 *
 * DisplaySettings keys with no entry in DISPLAY_STYLE_OUTPUTS are read by JS
 * alone: nothing on the page ever consumed a class or variable for them.
 */

import type { DisplaySettings } from '../types';
import {
  CROP_ALIGNMENT_PRESETS,
  VIEW_SCOPE_PRESETS,
  FILE_TYPE_INDICATOR_PRESETS,
  TAG_STYLE_PRESETS,
} from './preset-values';

/** One key's page output: a class toggled by a boolean, or one class per
 *  option for a select (only one is ever true at a time). */
export type DisplayStyleOutput =
  | { kind: 'toggle'; className: string }
  | { kind: 'select'; stem: string; values: readonly string[] };

/**
 * Page output for the DisplaySettings keys that reach the DOM. The others carry
 * no entry — they are read by JS alone (coverNavigation, the free-text
 * property fields, etc).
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
  // Properties
  truncatePropertyValues: {
    kind: 'toggle',
    className: 'dynamic-views-truncate-property-values',
  },
  tagStyle: {
    kind: 'select',
    stem: 'dynamic-views-tag-style',
    values: TAG_STYLE_PRESETS,
  },
  // Dates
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
  posterOverlayBlur: {
    kind: 'toggle',
    className: 'dynamic-views-poster-overlay-blur',
  },
  trimPosterBars: {
    kind: 'select',
    stem: 'dynamic-views-trim-poster-bars',
    values: VIEW_SCOPE_PRESETS,
  },
  // Thumbnail
  thumbnailCrop: {
    kind: 'select',
    stem: 'dynamic-views-thumbnail-crop',
    values: CROP_ALIGNMENT_PRESETS,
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
  coverDisableHoverZoom: {
    kind: 'toggle',
    className: 'dynamic-views-cover-disable-hover-zoom',
  },
  // View
  showGroupResultCount: {
    kind: 'toggle',
    className: 'dynamic-views-show-group-result-count',
  },
};

/** Computed once — every call below walks the same fixed key list. */
const DISPLAY_STYLE_KEYS = Object.keys(
  DISPLAY_STYLE_OUTPUTS
) as (keyof DisplaySettings)[];

const DISPLAY_STYLE_KEY_SET: ReadonlySet<string> = new Set(DISPLAY_STYLE_KEYS);

/** Whether any changed key writes a class this module owns. */
function touchesDisplayStyles(changedKeys: ReadonlySet<string>): boolean {
  for (const key of changedKeys) {
    if (DISPLAY_STYLE_KEY_SET.has(key)) return true;
  }
  return false;
}

/**
 * Translate settings into the classes they own. Pure — every owned class
 * appears with its on/off state (a select contributes one entry per option,
 * exactly one of them true).
 */
export function resolveDisplayStyles(
  settings: DisplaySettings
): Map<string, boolean> {
  const classes = new Map<string, boolean>();

  for (const key of DISPLAY_STYLE_KEYS) {
    const output = DISPLAY_STYLE_OUTPUTS[key];
    if (!output) continue;
    const value = settings[key];

    if (output.kind === 'toggle') {
      classes.set(output.className, Boolean(value));
    } else {
      for (const option of output.values) {
        classes.set(`${output.stem}-${option}`, value === option);
      }
    }
  }

  return classes;
}

/**
 * Apply settings to every open document's body.
 *
 * classList.toggle(class, on) is the forced two-argument form: it queues no
 * mutation when the state already matches, where classList.remove() always
 * mutates even when the class is already absent (verified live in Obsidian's
 * Chromium) — so a re-apply of unchanged settings touches nothing.
 *
 * `changedKeys`, when given, skips the whole pass for a settings write that touched no display key (a folder command toggle, a debounced date format).
 */
export function applyDisplayStyles(
  docs: readonly Document[],
  settings: DisplaySettings,
  changedKeys?: ReadonlySet<string>
): void {
  if (changedKeys && !touchesDisplayStyles(changedKeys)) return;
  const classes = resolveDisplayStyles(settings);

  for (const doc of docs) {
    const body = doc.body;
    for (const [className, on] of classes) {
      body.classList.toggle(className, on);
    }
  }
}

/** Remove every class this module owns from every open document's body — plugin unload. */
export function clearDisplayStyles(docs: readonly Document[]): void {
  for (const doc of docs) {
    const body = doc.body;
    for (const key of DISPLAY_STYLE_KEYS) {
      const output = DISPLAY_STYLE_OUTPUTS[key];
      if (!output) continue;

      if (output.kind === 'toggle') {
        body.classList.remove(output.className);
      } else {
        for (const option of output.values) {
          body.classList.remove(`${output.stem}-${option}`);
        }
      }
    }
  }
}
