/**
 * Captures two rungs from BOTH of Obsidian's `--color-base-*` scales, so
 * over-image card text can follow the installed theme.
 *
 * Only one scale is live at a time — the theme class on `body` decides which —
 * and a dark veil needs light ink whatever the app's mode is. The rungs that ink
 * comes from therefore belong to whichever scale is NOT currently live.
 *
 * A theme class on a card would reach the other scale, but it is an all-or-
 * nothing switch: measured, it re-points 55 custom properties, nine of which this
 * plugin consumes for its colour presets and accent. Reading the two rungs off a
 * hidden probe instead keeps the boundary at exactly two values per scale, and
 * keeps it there as themes add variables.
 */

import { getOwnerWindow } from '../utils/owner-window';

/** Rungs the over-image text colours are built from. See `_backdrop.scss`. */
const RUNGS = ['10', '30'] as const;

/**
 * Written on `body`, consumed by `overlay-text-colors()` and the poster fade
 * block. Named for what they are rather than the role they serve, because which
 * role reads which one is the tint's decision, not this module's.
 */
const publishedName = (theme: 'light' | 'dark', rung: string): string =>
  `--dynamic-views-scale-${theme}-${rung}`;

/**
 * Reads the rungs a theme class resolves to, without rendering anything.
 *
 * The probe is hidden rather than off-screen: custom properties resolve during
 * style, which runs for a `display: none` element, while layout and paint do not
 * — measured at 0.0ms with sixty cards mounted, against 11.8ms for one forced
 * layout on the same container. The element must be IN the document; a detached
 * one resolves no variables at all.
 */
function readScale(doc: Document, theme: 'light' | 'dark'): string[] | null {
  const win = getOwnerWindow(doc.body);
  const probe = doc.body.createDiv({
    cls: [`theme-${theme}`, 'dynamic-views-scale-probe'],
  });
  try {
    const computed = win.getComputedStyle(probe);
    const values = RUNGS.map((rung) =>
      computed.getPropertyValue(`--color-base-${rung}`).trim()
    );
    return values.every((value) => value.length > 0) ? values : null;
  } finally {
    probe.remove();
  }
}

/**
 * Publishes both scales' rungs onto each document's body.
 *
 * Safe to call at any time and as often as needed: it writes four properties and
 * reads no layout. A scale that resolves to nothing — a theme mid-swap, or a
 * document without Obsidian's stylesheet — leaves the previous values in place
 * rather than clearing them, so the SCSS fallbacks are only ever reached before
 * the first successful run.
 */
export function publishColorScales(docs: readonly Document[]): void {
  for (const doc of docs) {
    if (!doc.body) continue;
    for (const theme of ['light', 'dark'] as const) {
      const values = readScale(doc, theme);
      if (!values) continue;
      RUNGS.forEach((rung, i) => {
        doc.body.style.setProperty(publishedName(theme, rung), values[i]);
      });
    }
  }
}

/** Removes what `publishColorScales` wrote. Unload only. */
export function clearColorScales(docs: readonly Document[]): void {
  for (const doc of docs) {
    if (!doc.body) continue;
    for (const theme of ['light', 'dark'] as const) {
      RUNGS.forEach((rung) => {
        doc.body.style.removeProperty(publishedName(theme, rung));
      });
    }
  }
}
