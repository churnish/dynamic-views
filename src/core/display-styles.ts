/**
 * Writes DisplaySettings onto the page as the body classes the consuming SCSS
 * reads. The output is for the stylesheet: JS reads the typed settings
 * directly, with one exception — the property gradient pass
 * (`initializeGradientFields`) reads the Truncate long properties class off the
 * document it measures, since it has no settings in reach and what it measures
 * is the layout that class produces.
 *
 * DisplaySettings keys with no entry in DISPLAY_STYLE_OUTPUTS are read by JS
 * alone: nothing on the page consumes a class or variable for them.
 */

import type { DisplaySettings } from '../types';
import { VIEW_SCOPE_PRESETS } from './preset-values';

/** One key's page output: a class toggled by a boolean, or one class per
 *  option for a select (only one is ever true at a time). */
export type DisplayStyleOutput =
  | { kind: 'toggle'; className: string }
  | { kind: 'select'; stem: string; values: readonly string[] };

/** The body class the Disable image viewer setting writes, which the image viewer's press check reads too. */
export const IMAGE_VIEWER_DISABLED_CLASS =
  'dynamic-views-image-viewer-disabled';

/**
 * Page output for the DisplaySettings keys that reach the DOM. The others carry
 * no entry — they are read by JS alone (coverNavigationMode, the free-text
 * property fields, etc).
 */
export const DISPLAY_STYLE_OUTPUTS: Partial<
  Record<keyof DisplaySettings, DisplayStyleOutput>
> = {
  // Title
  showFileTypeBadge: {
    kind: 'toggle',
    className: 'dynamic-views-show-file-type-badge',
  },
  // Properties
  truncateLongProperties: {
    kind: 'toggle',
    className: 'dynamic-views-truncate-property-values',
  },
  // Dates
  // Images
  disableImageViewer: {
    kind: 'toggle',
    className: IMAGE_VIEWER_DISABLED_CLASS,
  },
  dimImagesInDarkMode: {
    kind: 'toggle',
    className: 'dynamic-views-dim-images-in-dark-mode',
  },
  // Poster
  disableHoverZoom: {
    kind: 'toggle',
    className: 'dynamic-views-disable-hover-zoom',
  },
  trimLetterboxBars: {
    kind: 'select',
    stem: 'dynamic-views-trim-letterbox-bars',
    values: VIEW_SCOPE_PRESETS,
  },
  // Cover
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
