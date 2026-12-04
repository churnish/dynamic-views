import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  publishColorScales,
  clearColorScales,
} from '../../src/core/color-scale-probe';
import { THEME_COLOR_PRESETS } from '../../src/core/preset-values';

/** Every rung each theme's probe publishes. */
const RUNGS = ['10', '30', '50', '70'] as const;

/** Stand-in rung values, distinct per theme and rung so a crossed wire shows. */
const rungValue = (theme: 'light' | 'dark', rung: string): string =>
  `#${theme === 'light' ? 'f' : '2'}${rung.padStart(3, '0')}0a`;

/** Stand-in hue value per theme, so a light read published as dark shows. */
const hueValue = (theme: 'light' | 'dark', hue: string): string =>
  `${theme}-${hue}`;

/** Installs what the probe reads, mirroring what Obsidian's stylesheet declares on `.theme-light` / `.theme-dark`: the base scale rungs, the hue colors and `--color-accent` on both, and `--text-accent` on `.theme-dark` only (light mode's is declared on body). The two accent names carry different values, so a read of the wrong one shows. */
function installThemeStylesheet(doc: Document): void {
  const block = (theme: 'light' | 'dark'): string =>
    [
      ...RUNGS.map(
        (rung) => `--color-base-${rung}: ${rungValue(theme, rung)};`
      ),
      ...THEME_COLOR_PRESETS.map(
        (hue) => `--color-${hue}: ${hueValue(theme, hue)};`
      ),
      `--color-accent: ${theme}-color-accent;`,
      ...(theme === 'dark' ? ['--text-accent: dark-accent;'] : []),
    ].join(' ');
  const style = doc.createElement('style');
  style.textContent = `
    .theme-light { ${block('light')} }
    .theme-dark { ${block('dark')} }
  `;
  doc.head.appendChild(style);
}

const bodyValue = (name: string): string =>
  document.body.style.getPropertyValue(name);

const paletteNames = (theme: 'light' | 'dark'): string[] => [
  ...THEME_COLOR_PRESETS.map((hue) => `--dynamic-views-${theme}-color-${hue}`),
  `--dynamic-views-${theme}-text-accent`,
];

describe('color-scale-probe', () => {
  beforeEach(() => {
    installThemeStylesheet(document);
  });

  afterEach(() => {
    clearColorScales(document);
    document.head.innerHTML = '';
  });

  describe('publishColorScales', () => {
    it("publishes each theme's rungs onto the document body", () => {
      publishColorScales(document);

      for (const theme of ['light', 'dark'] as const) {
        for (const rung of RUNGS) {
          expect(bodyValue(`--dynamic-views-scale-${theme}-${rung}`)).toBe(
            rungValue(theme, rung)
          );
        }
      }
    });

    it('publishes the nine dark palette values from the theme-dark probe', () => {
      publishColorScales(document);

      for (const hue of THEME_COLOR_PRESETS) {
        expect(bodyValue(`--dynamic-views-dark-color-${hue}`)).toBe(
          hueValue('dark', hue)
        );
      }
      expect(bodyValue('--dynamic-views-dark-text-accent')).toBe('dark-accent');
    });

    // The light-veil palette in dark mode: Obsidian declares light mode's --text-accent on body, so a theme-light probe in a dark body would inherit the dark accent
    it('publishes the nine light palette values from the theme-light probe, the accent read as --color-accent', () => {
      publishColorScales(document);

      for (const hue of THEME_COLOR_PRESETS) {
        expect(bodyValue(`--dynamic-views-light-color-${hue}`)).toBe(
          hueValue('light', hue)
        );
      }
      expect(bodyValue('--dynamic-views-light-text-accent')).toBe(
        'light-color-accent'
      );
    });

    it('does not throw for a document with no body', () => {
      const noBodyDoc = { body: null } as unknown as Document;
      expect(() => publishColorScales(noBodyDoc)).not.toThrow();
    });

    // A scale mid-theme-swap, or a document without Obsidian's stylesheet,
    // resolves nothing — the previous values must survive rather than clear.
    it('leaves previous values in place when a scale stops resolving', () => {
      publishColorScales(document);
      document.head.innerHTML = '';

      publishColorScales(document);

      expect(bodyValue('--dynamic-views-scale-light-10')).toBe(
        rungValue('light', '10')
      );
      expect(bodyValue('--dynamic-views-scale-dark-70')).toBe(
        rungValue('dark', '70')
      );
    });

    // Publishing the new 10 beside the previous theme's 30 would show half a scale until the next css-change
    it('keeps every previous rung of a scale when only some of its rungs resolve', () => {
      publishColorScales(document);
      document.head.innerHTML = '';
      const style = document.createElement('style');
      style.textContent = `.theme-light { --color-base-10: #f0f0f0; } .theme-dark { ${RUNGS.map((rung) => `--color-base-${rung}: ${rungValue('dark', rung)};`).join(' ')} }`;
      document.head.appendChild(style);

      publishColorScales(document);

      for (const rung of RUNGS) {
        expect(bodyValue(`--dynamic-views-scale-light-${rung}`)).toBe(
          rungValue('light', rung)
        );
      }
    });

    it('keeps a previous palette value of either theme when its read comes back empty', () => {
      publishColorScales(document);
      document.head.innerHTML = '';
      const style = document.createElement('style');
      style.textContent =
        '.theme-light { --color-red: light-red-2; } .theme-dark { --color-red: dark-red-2; }';
      document.head.appendChild(style);

      publishColorScales(document);

      for (const theme of ['light', 'dark'] as const) {
        expect(bodyValue(`--dynamic-views-${theme}-color-red`)).toBe(
          `${theme}-red-2`
        );
        expect(bodyValue(`--dynamic-views-${theme}-color-blue`)).toBe(
          hueValue(theme, 'blue')
        );
      }
      expect(bodyValue('--dynamic-views-light-text-accent')).toBe(
        'light-color-accent'
      );
      expect(bodyValue('--dynamic-views-dark-text-accent')).toBe('dark-accent');
    });

    // One forced style recalculation per call: a write before the second probe's read would dirty body and force another
    it('inserts both probes before reading either, and writes nothing until both are read', () => {
      const realGetComputedStyle = window.getComputedStyle;
      const probeCounts: number[] = [];
      const writesBeforeReads: number[] = [];
      const stylesBefore = document.body.style.length;
      const spy = vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation((el, pseudo) => {
          probeCounts.push(
            document.querySelectorAll('.dynamic-views-scale-probe').length
          );
          writesBeforeReads.push(document.body.style.length - stylesBefore);
          return realGetComputedStyle.call(window, el, pseudo);
        });
      try {
        publishColorScales(document);
      } finally {
        spy.mockRestore();
      }

      expect(probeCounts).toEqual([2, 2]);
      expect(writesBeforeReads).toEqual([0, 0]);
    });

    it('removes the probe element after reading it', () => {
      publishColorScales(document);

      expect(document.querySelector('.dynamic-views-scale-probe')).toBeNull();
    });
  });

  describe('clearColorScales', () => {
    it('removes what publishColorScales wrote', () => {
      publishColorScales(document);

      clearColorScales(document);

      for (const theme of ['light', 'dark'] as const) {
        for (const rung of RUNGS) {
          expect(bodyValue(`--dynamic-views-scale-${theme}-${rung}`)).toBe('');
        }
        for (const name of paletteNames(theme)) {
          expect(bodyValue(name)).toBe('');
        }
      }
    });

    it('does not throw for a document with no body', () => {
      const noBodyDoc = { body: null } as unknown as Document;
      expect(() => clearColorScales(noBodyDoc)).not.toThrow();
    });
  });
});

// The veil re-points in _property-colors.scss read the names publishColorScales writes, on exactly the cards the tint text arms re-point. Reads the compiled stylesheet, which the build and CI compile before the tests. Every name a re-point reads is published on body with its own name for a value, so a card's resolved value names the variable its declaration read.
describe('veil re-points against the stylesheet', () => {
  let styleEl: HTMLStyleElement;

  /** Every name a veil re-point reads: each theme's hue colors and accent, and the rungs the icon ladders take. */
  const REPOINT_SOURCES = (['light', 'dark'] as const).flatMap((theme) => [
    ...THEME_COLOR_PRESETS.map(
      (hue) => `--dynamic-views-${theme}-color-${hue}`
    ),
    `--dynamic-views-${theme}-text-accent`,
    ...RUNGS.map((rung) => `--dynamic-views-scale-${theme}-${rung}`),
  ]);

  beforeAll(() => {
    styleEl = document.createElement('style');
    styleEl.textContent = readFileSync(
      resolve(__dirname, '../../styles.css'),
      'utf8'
    );
    document.head.append(styleEl);
  });

  beforeEach(() => {
    for (const name of REPOINT_SOURCES) {
      document.body.style.setProperty(name, name);
    }
  });

  afterEach(() => {
    document.body.className = '';
    document.body.removeAttribute('style');
    document.body.empty();
  });

  afterAll(() => {
    styleEl.remove();
  });

  /** The custom properties a card declares, read once: jsdom walks the whole stylesheet per call. */
  const cardDeclarations = (
    bodyClass: string,
    viewClasses: string,
    cardClasses: string
  ): CSSStyleDeclaration => {
    document.body.className = bodyClass;
    const card = document.body
      .createDiv(`dynamic-views ${viewClasses}`)
      .createDiv(`card ${cardClasses}`);
    return getComputedStyle(card);
  };

  const VEIL_FORMATS = [
    ['a Fade poster', 'poster-mode-fade', 'image-format-poster has-poster'],
    [
      'an Overlay poster',
      'poster-mode-overlay',
      'image-format-poster has-poster',
    ],
    ['a backdrop', '', 'image-format-backdrop has-backdrop'],
  ] as const;

  // The mirror runs the other way: the veil theme's palette, base-10 of the opposite scale for Normal, the veil theme's own 70 and 50 for Muted and Faint
  it.each([
    ['dark', 'light', 'theme-light'],
    ['light', 'dark', 'theme-dark'],
  ] as const)(
    "gives every %s-veil format in %s mode the veil theme's palette and icon ladder",
    (veil, ink, bodyClass) => {
      for (const [, mode, cardClasses] of VEIL_FORMATS) {
        const declared = cardDeclarations(
          bodyClass,
          `tint-${veil} ${mode}`,
          cardClasses
        );
        for (const hue of THEME_COLOR_PRESETS) {
          expect(
            declared.getPropertyValue(`--dynamic-views-preset-${hue}`)
          ).toContain(`--dynamic-views-${veil}-color-${hue}`);
        }
        expect(
          declared.getPropertyValue('--dynamic-views-preset-accent')
        ).toContain(`--dynamic-views-${veil}-text-accent`);
        expect(
          declared.getPropertyValue('--dynamic-views-title-icon-normal')
        ).toContain(`--dynamic-views-scale-${ink}-10`);
        expect(
          declared.getPropertyValue('--dynamic-views-title-icon-muted')
        ).toContain(`--dynamic-views-scale-${veil}-70`);
        expect(
          declared.getPropertyValue('--dynamic-views-title-icon-faint')
        ).toContain(`--dynamic-views-scale-${veil}-50`);
        document.body.empty();
      }
    }
  );

  it.each([
    [
      'a light veil in light mode',
      'theme-light',
      'tint-light poster-mode-fade',
      'image-format-poster has-poster',
    ],
    [
      'a dark veil in dark mode',
      'theme-dark',
      'tint-dark',
      'image-format-backdrop has-backdrop',
    ],
    [
      'Tint Adapt in dark mode',
      'theme-dark',
      'tint-adapt poster-mode-fade',
      'image-format-poster has-poster',
    ],
    [
      'Tint Adapt in light mode',
      'theme-light',
      'tint-adapt',
      'image-format-backdrop has-backdrop',
    ],
    // The overlay tint is an img filter, so an icon or text poster has no veil and keeps the live text colors
    [
      'an icon poster in Overlay with Tint Light',
      'theme-dark',
      'tint-light poster-mode-overlay',
      'image-format-poster has-poster has-image-icon',
    ],
    [
      'a text poster in Overlay with Tint Light',
      'theme-dark',
      'tint-light poster-mode-overlay',
      'image-format-poster has-poster has-image-text',
    ],
    [
      'a cover with Tint Light in dark mode',
      'theme-dark',
      'tint-light',
      'image-format-cover has-cover',
    ],
  ])(
    'leaves the live palette and icon ladder on %s',
    (_, bodyClass, viewClasses, cardClasses) => {
      const declared = cardDeclarations(bodyClass, viewClasses, cardClasses);
      // The view's own values, which a card that re-points nothing inherits unchanged
      const live = getComputedStyle(
        document.body.querySelector<HTMLElement>('.dynamic-views')!
      );

      for (const name of [
        '--dynamic-views-preset-red',
        '--dynamic-views-preset-accent',
        '--dynamic-views-title-icon-normal',
      ]) {
        expect(declared.getPropertyValue(name)).toBe(
          live.getPropertyValue(name)
        );
      }
    }
  );
});
