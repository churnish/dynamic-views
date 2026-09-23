import {
  publishColorScales,
  clearColorScales,
} from '../../src/core/color-scale-probe';

/** Installs the two theme classes' rungs the probe reads, mirroring what a real
 *  theme's stylesheet declares on `.theme-light` / `.theme-dark`. */
function installScaleStylesheet(doc: Document): void {
  const style = doc.createElement('style');
  style.textContent = `
    .theme-light { --color-base-10: #fafafa; --color-base-30: #e4e4e4; }
    .theme-dark { --color-base-10: #202020; --color-base-30: #303030; }
  `;
  doc.head.appendChild(style);
}

describe('color-scale-probe', () => {
  beforeEach(() => {
    installScaleStylesheet(document);
  });

  afterEach(() => {
    clearColorScales([document]);
    document.head.innerHTML = '';
  });

  describe('publishColorScales', () => {
    it("publishes both scales' rungs onto the document body", () => {
      publishColorScales([document]);

      expect(
        document.body.style.getPropertyValue('--dynamic-views-scale-light-10')
      ).toBe('#fafafa');
      expect(
        document.body.style.getPropertyValue('--dynamic-views-scale-light-30')
      ).toBe('#e4e4e4');
      expect(
        document.body.style.getPropertyValue('--dynamic-views-scale-dark-10')
      ).toBe('#202020');
      expect(
        document.body.style.getPropertyValue('--dynamic-views-scale-dark-30')
      ).toBe('#303030');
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

      expect(
        document.body.style.getPropertyValue('--dynamic-views-scale-light-10')
      ).toBe('#fafafa');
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

      expect(
        document.body.style.getPropertyValue('--dynamic-views-scale-light-10')
      ).toBe('');
      expect(
        document.body.style.getPropertyValue('--dynamic-views-scale-dark-30')
      ).toBe('');
    });

    it('does not throw for a document with no body', () => {
      const noBodyDoc = { body: null } as unknown as Document;
      expect(() => clearColorScales([noBodyDoc])).not.toThrow();
    });
  });
});
