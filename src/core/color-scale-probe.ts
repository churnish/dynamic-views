/**
 * Captures rungs from BOTH of Obsidian's `--color-base-*` scales, so over-image card text and the title icon can follow the installed theme, and the dark theme's hue colors and accent, for the dark-veil preset palette in `_property-colors.scss`.
 *
 * Only one scale is live at a time — the theme class on `body` decides which — and a dark veil needs light ink whatever the app's mode is. The rungs that ink comes from therefore belong to whichever scale is NOT currently live. The same holds for a preset color on a dark veil in light mode: it needs the dark theme's value, which the live palette does not carry.
 *
 * A theme class on a card would reach the other theme, but it is an all-or-nothing switch: measured, it re-points 55 custom properties, nine of which this plugin consumes for its color presets and accent. Reading named values off a hidden probe instead keeps the boundary at exactly the values listed here, and keeps it there as themes add variables.
 */

import { getOwnerWindow } from '../utils/owner-window';
import { THEME_COLOR_PRESETS } from './preset-values';

type Theme = 'light' | 'dark';

/** Rungs each theme's probe publishes: both themes' 10 and 30 for the over-image text colors (see `_backdrop.scss`), and the dark theme's 50 and 70 for the dark-veil title icon's Muted and Faint (see `_property-colors.scss`), which come from the scale because the theme's own text tokens cannot be probed: `--text-normal` and its siblings are declared on body and substitute there, so a `theme-dark` probe reads the light value. Nothing reads the light theme's 50 or 70, so they are not written. */
const RUNGS: Readonly<Record<Theme, readonly string[]>> = {
  light: ['10', '30'],
  dark: ['10', '30', '50', '70'],
};

/** The dark theme's preset colors, read off the dark probe only: the eight hue colors and the accent text color, each with the name it is published under. */
const DARK_PALETTE: readonly { source: string; published: string }[] = [
  ...THEME_COLOR_PRESETS.map((hue) => ({
    source: `--color-${hue}`,
    published: `--dynamic-views-dark-color-${hue}`,
  })),
  { source: '--text-accent', published: '--dynamic-views-dark-text-accent' },
];

/**
 * Written on `body`, consumed by `overlay-text-colors()`, the poster fade block and the dark-veil icon ladder. Named for what they are rather than the role they serve, because which role reads which one is the consumer's decision, not this module's.
 */
const publishedName = (theme: Theme, rung: string): string =>
  `--dynamic-views-scale-${theme}-${rung}`;

/** Custom properties one theme's probe pass reads, the rungs first. */
const probedNames = (theme: Theme): string[] => [
  ...RUNGS[theme].map((rung) => `--color-base-${rung}`),
  ...(theme === 'dark' ? DARK_PALETTE.map((entry) => entry.source) : []),
];

/**
 * Reads what a theme class resolves the named custom properties to, without rendering anything. An unresolved name reads as an empty string.
 *
 * The probe is hidden rather than off-screen: custom properties resolve during style, which runs for a `display: none` element, while layout and paint do not. A read costs no layout and ~0 ms on clean styles, but forces the pending style recalculation when styles are dirty (measured 14.6 ms median, 180 cards, M4 Pro) — accepted for theme and accent changes, which are rare and user-driven. The element must be IN the document; a detached one resolves no variables at all.
 */
function readProbe(
  doc: Document,
  theme: Theme,
  names: readonly string[]
): string[] {
  const win = getOwnerWindow(doc.body);
  const probe = doc.body.createDiv({
    cls: [`theme-${theme}`, 'dynamic-views-scale-probe'],
  });
  try {
    const computed = win.getComputedStyle(probe);
    return names.map((name) => computed.getPropertyValue(name).trim());
  } finally {
    probe.remove();
  }
}

/**
 * Publishes both scales' rungs, and the dark theme's preset palette, onto each document's body.
 *
 * Safe to call at any time and as often as needed: it writes at most fifteen properties and reads no layout, though a read forces any pending style recalculation (see `readProbe`). A scale that resolves to nothing in any rung — a theme mid-swap, or a document without Obsidian's stylesheet — leaves the previous rungs in place rather than clearing them, and so does each palette value that reads empty, so the SCSS fallbacks are only ever reached before the first successful run.
 */
export function publishColorScales(docs: readonly Document[]): void {
  for (const doc of docs) {
    if (!doc.body) continue;
    for (const theme of ['light', 'dark'] as const) {
      const values = readProbe(doc, theme, probedNames(theme));
      const rungs = RUNGS[theme];
      const rungValues = values.slice(0, rungs.length);
      if (rungValues.every((value) => value.length > 0)) {
        rungs.forEach((rung, i) => {
          doc.body.style.setProperty(publishedName(theme, rung), rungValues[i]);
        });
      }
      if (theme !== 'dark') continue;
      DARK_PALETTE.forEach((entry, i) => {
        const value = values[rungs.length + i];
        if (value) doc.body.style.setProperty(entry.published, value);
      });
    }
  }
}

/** Removes what `publishColorScales` wrote. Unload only. */
export function clearColorScales(docs: readonly Document[]): void {
  for (const doc of docs) {
    if (!doc.body) continue;
    for (const theme of ['light', 'dark'] as const) {
      RUNGS[theme].forEach((rung) => {
        doc.body.style.removeProperty(publishedName(theme, rung));
      });
    }
    DARK_PALETTE.forEach((entry) => {
      doc.body.style.removeProperty(entry.published);
    });
  }
}
