/**
 * Captures rungs from BOTH of Obsidian's `--color-base-*` scales, so over-image card text and the title icon can follow the installed theme, and both themes' hue colors and accent, for the veil preset palettes in `_property-colors.scss`.
 *
 * Only one scale is live at a time — the theme class on `body` decides which — and a dark veil needs light ink whatever the app's mode is, a light veil dark ink. The rungs that ink comes from therefore belong to whichever scale is NOT currently live. The same holds for a preset color on a veil the opposite of the app's mode: a dark veil in light mode needs the dark theme's value, a light veil in dark mode the light theme's, and the live palette carries neither.
 *
 * A theme class on a card would reach the other theme, but it is an all-or-nothing switch: measured, it re-points 55 custom properties, nine of which this plugin consumes for its color presets and accent. Reading named values off a hidden probe instead keeps the boundary at exactly the values listed here, and keeps it there as themes add variables.
 *
 * Probed and written on the main window's document only. Obsidian mirrors every `--` inline property of the main body onto each popout's body, adding, changing and removing as the main body does, a popout opened later included (Obsidian 1.15.1), so the popouts follow without a probe of their own. One would read the previous theme anyway: `css-change` fires as the main window's theme stylesheet changes, and the popouts receive that stylesheet from the same mirror a microtask later.
 */

import { getOwnerWindow } from '../utils/owner-window';
import { THEME_COLOR_PRESETS } from './preset-values';

type Theme = 'light' | 'dark';

const THEMES: readonly Theme[] = ['light', 'dark'];

/** Rungs each theme's probe publishes: 10 and 30 for the over-image text colors (see `_backdrop.scss`), and 50 and 70 for the title icon's Muted and Faint on a veil of that theme in the other mode (see `_property-colors.scss`), which come from the scale because the theme's own text tokens cannot be probed: `--text-normal` and its siblings are declared on body and substitute there, so a probe of the other theme reads the live value. */
const RUNGS: readonly string[] = ['10', '30', '50', '70'];

/** A preset color one theme's probe reads, and the name it is published under. */
interface PaletteEntry {
  source: string;
  published: string;
}

/** One theme's preset colors: the eight hue colors and the accent text color, read as `accentSource`. */
const themePalette = (theme: Theme, accentSource: string): PaletteEntry[] => [
  ...THEME_COLOR_PRESETS.map((hue) => ({
    source: `--color-${hue}`,
    published: `--dynamic-views-${theme}-color-${hue}`,
  })),
  { source: accentSource, published: `--dynamic-views-${theme}-text-accent` },
];

/**
 * Each theme's preset colors, read off that theme's probe.
 *
 * The light accent is read as `--color-accent`, not `--text-accent`: Obsidian declares the light text accent on body (`--text-accent: var(--color-accent)`), where it substitutes against the live theme, and only `.theme-dark` re-declares it, so in dark mode a `theme-light` probe inherits the dark value. `--color-accent` is declared on `.theme-light` itself, and is what the light text accent resolves to (app.css 1.15.1).
 */
const PALETTE: Readonly<Record<Theme, readonly PaletteEntry[]>> = {
  light: themePalette('light', '--color-accent'),
  dark: themePalette('dark', '--text-accent'),
};

/** The theme variable a rung is read from. */
const rungSource = (rung: string): string => `--color-base-${rung}`;

/**
 * Written on `body`, consumed by `overlay-text-colors()` and the veil icon ladders. Named for what they are rather than the role they serve, because which role reads which one is the consumer's decision, not this module's.
 */
const publishedName = (theme: Theme, rung: string): string =>
  `--dynamic-views-scale-${theme}-${rung}`;

/** Custom properties one theme's probe reads. */
const probedNames = (theme: Theme): string[] => [
  ...RUNGS.map(rungSource),
  ...PALETTE[theme].map((entry) => entry.source),
];

/**
 * Reads what each theme class resolves its probed custom properties to, without rendering anything, keyed by property name. An unresolved name reads as an empty string.
 *
 * The probes are hidden rather than off-screen: custom properties resolve during style, which runs for a `display: none` element, while layout and paint do not. A read costs no layout and ~0 ms on clean styles, but forces the pending style recalculation when styles are dirty (measured 14.6 ms median, 180 cards, M4 Pro) — accepted for theme and accent changes, which are rare and user-driven. Both probes are inserted before either is read, and nothing is written until both are read, so a call forces that recalculation once rather than once per probe. A probe must be IN the document; a detached one resolves no variables at all.
 */
function readProbes(doc: Document): Record<Theme, Map<string, string>> {
  const win = getOwnerWindow(doc.body);
  const probes = THEMES.map((theme) => ({
    theme,
    el: doc.body.createDiv({
      cls: [`theme-${theme}`, 'dynamic-views-scale-probe'],
    }),
  }));
  try {
    const values = {} as Record<Theme, Map<string, string>>;
    for (const { theme, el } of probes) {
      const computed = win.getComputedStyle(el);
      values[theme] = new Map(
        probedNames(theme).map((name) => [
          name,
          computed.getPropertyValue(name).trim(),
        ])
      );
    }
    return values;
  } finally {
    for (const { el } of probes) el.remove();
  }
}

/**
 * Publishes both scales' rungs, and both themes' preset palettes, onto the main window's body; the popouts take them from Obsidian's body mirror (see the module doc).
 *
 * Safe to call at any time and as often as needed: it writes only the rungs and palette values listed above and reads no layout, though a read forces any pending style recalculation (see `readProbes`). A scale that resolves to nothing in any rung — a theme mid-swap, or a document without Obsidian's stylesheet — leaves all its previous rungs in place rather than clearing them or publishing half a scale, and so does each palette value that reads empty, so the SCSS fallbacks are only ever reached before the first successful run.
 */
export function publishColorScales(doc: Document): void {
  if (!doc.body) return;
  const read = readProbes(doc);
  for (const theme of THEMES) {
    const rungValues = RUNGS.map(
      (rung) => read[theme].get(rungSource(rung)) ?? ''
    );
    if (rungValues.every((value) => value.length > 0)) {
      RUNGS.forEach((rung, i) => {
        doc.body.style.setProperty(publishedName(theme, rung), rungValues[i]);
      });
    }
    for (const entry of PALETTE[theme]) {
      const value = read[theme].get(entry.source);
      if (value) doc.body.style.setProperty(entry.published, value);
    }
  }
}

/** Removes what `publishColorScales` wrote; the body mirror removes the popouts' copies. Unload only. */
export function clearColorScales(doc: Document): void {
  if (!doc.body) return;
  for (const theme of THEMES) {
    RUNGS.forEach((rung) => {
      doc.body.style.removeProperty(publishedName(theme, rung));
    });
    PALETTE[theme].forEach((entry) => {
      doc.body.style.removeProperty(entry.published);
    });
  }
}
