import {
  publishColorScales,
  clearColorScales,
} from '../../src/core/color-scale-probe';
import { THEME_COLOR_PRESETS } from '../../src/core/preset-values';

const RUNGS = {
  light: ['10', '30'],
  dark: ['10', '30', '50', '70'],
} as const;
/** Every rung either theme's stand-in stylesheet declares. */
const ALL_RUNGS = RUNGS.dark;

/** Stand-in rung values, distinct per theme and rung so a crossed wire shows. */
const rungValue = (theme: 'light' | 'dark', rung: string): string =>
  `#${theme === 'light' ? 'f' : '2'}${rung.padStart(3, '0')}0a`;

/** Stand-in hue value per theme, so a light read published as dark shows. */
const hueValue = (theme: 'light' | 'dark', hue: string): string =>
  `${theme}-${hue}`;

/** Installs what the probe reads, mirroring what a real theme's stylesheet declares on `.theme-light` / `.theme-dark`: the base scale rungs, the hue colors and the accent text color. */
function installThemeStylesheet(doc: Document): void {
  const block = (theme: 'light' | 'dark'): string =>
    [
      ...ALL_RUNGS.map(
        (rung) => `--color-base-${rung}: ${rungValue(theme, rung)};`
      ),
      ...THEME_COLOR_PRESETS.map(
        (hue) => `--color-${hue}: ${hueValue(theme, hue)};`
      ),
      `--text-accent: ${theme}-accent;`,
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

const darkPaletteNames = [
  ...THEME_COLOR_PRESETS.map((hue) => `--dynamic-views-dark-color-${hue}`),
  '--dynamic-views-dark-text-accent',
];

describe('color-scale-probe', () => {
  beforeEach(() => {
    installThemeStylesheet(document);
  });

  afterEach(() => {
    clearColorScales([document]);
    document.head.innerHTML = '';
  });

  describe('publishColorScales', () => {
    it("publishes each theme's rungs onto the document body, and no light 50 or 70", () => {
      publishColorScales([document]);

      for (const theme of ['light', 'dark'] as const) {
        for (const rung of RUNGS[theme]) {
          expect(bodyValue(`--dynamic-views-scale-${theme}-${rung}`)).toBe(
            rungValue(theme, rung)
          );
        }
      }
      expect(bodyValue('--dynamic-views-scale-light-50')).toBe('');
      expect(bodyValue('--dynamic-views-scale-light-70')).toBe('');
    });

    it('publishes the nine dark palette values from the theme-dark probe', () => {
      publishColorScales([document]);

      for (const hue of THEME_COLOR_PRESETS) {
        expect(bodyValue(`--dynamic-views-dark-color-${hue}`)).toBe(
          hueValue('dark', hue)
        );
      }
      expect(bodyValue('--dynamic-views-dark-text-accent')).toBe('dark-accent');
    });

    it('does not throw for a document with no body', () => {
      const noBodyDoc = { body: null } as unknown as Document;
      expect(() => publishColorScales([noBodyDoc])).not.toThrow();
    });

    // A scale mid-theme-swap, or a document without Obsidian's stylesheet,
    // resolves nothing — the previous values must survive rather than clear.
    it('leaves previous values in place when a scale stops resolving', () => {
      publishColorScales([document]);
      document.head.innerHTML = '';

      publishColorScales([document]);

      expect(bodyValue('--dynamic-views-scale-light-10')).toBe(
        rungValue('light', '10')
      );
      expect(bodyValue('--dynamic-views-scale-dark-70')).toBe(
        rungValue('dark', '70')
      );
    });

    it('keeps a previous dark palette value when its read comes back empty', () => {
      publishColorScales([document]);
      document.head.innerHTML = '';
      const style = document.createElement('style');
      style.textContent = '.theme-dark { --color-red: dark-red-2; }';
      document.head.appendChild(style);

      publishColorScales([document]);

      expect(bodyValue('--dynamic-views-dark-color-red')).toBe('dark-red-2');
      expect(bodyValue('--dynamic-views-dark-color-blue')).toBe(
        hueValue('dark', 'blue')
      );
      expect(bodyValue('--dynamic-views-dark-text-accent')).toBe('dark-accent');
    });

    it('removes the probe element after reading it', () => {
      publishColorScales([document]);

      expect(document.querySelector('.dynamic-views-scale-probe')).toBeNull();
    });
  });

  describe('clearColorScales', () => {
    it('removes what publishColorScales wrote', () => {
      publishColorScales([document]);

      clearColorScales([document]);

      for (const theme of ['light', 'dark'] as const) {
        for (const rung of RUNGS[theme]) {
          expect(bodyValue(`--dynamic-views-scale-${theme}-${rung}`)).toBe('');
        }
      }
      for (const name of darkPaletteNames) {
        expect(bodyValue(name)).toBe('');
      }
    });

    it('does not throw for a document with no body', () => {
      const noBodyDoc = { body: null } as unknown as Document;
      expect(() => clearColorScales([noBodyDoc])).not.toThrow();
    });
  });
});
