import { readFileSync } from 'fs';
import { resolve } from 'path';
import { INVERTED_IMAGE_URL_FRAGMENT } from '../../src/core/image';

// The image viewer deliberately shows an `#invert` embed uninverted, as Obsidian's own image viewer does. Its clone keeps the marker in its src and is mounted on body, so only a rule scoped to the card view container keeps it out.
describe('#invert rule scope', () => {
  const css = readFileSync(resolve(__dirname, '../../styles.css'), 'utf8');
  const selectors = [...css.matchAll(/([^{}]+)\{/g)]
    .flatMap((m) => m[1].split(','))
    .map((s) => s.replace(/\/\*[\s\S]*?\*\//g, '').trim())
    .filter((s) => s.includes(INVERTED_IMAGE_URL_FRAGMENT));

  it('has a rule keyed on the marker', () => {
    expect(selectors.length).toBeGreaterThan(0);
  });

  it.each(selectors)(
    'scopes %s to the card view container, out of the image viewer',
    (selector) => {
      expect(selector).toMatch(/\.dynamic-views\s/);
      expect(selector).not.toMatch(/is-zoomed|dynamic-views-image-embed/);
    }
  );
});
