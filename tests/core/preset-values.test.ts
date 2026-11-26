import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, it, expect } from 'vitest';
import { THEME_COLOR_PRESETS } from '../../src/core/preset-values';

// The stylesheet is the one consumer of the theme colors no compile step reaches: a name missing there appears in every dropdown and paints nothing
describe('THEME_COLOR_PRESETS against the stylesheet', () => {
  it('names the same theme colors as $preset-colors, which adds accent', () => {
    const scss = readFileSync(
      resolve(__dirname, '../../styles/_color-presets.scss'),
      'utf8'
    );
    const list = /^\$preset-colors:([^;]*);/m.exec(scss)?.[1];
    expect(list).toBeDefined();
    const scssColors = [...(list ?? '').matchAll(/'([a-z]+)'/g)].map(
      (match) => match[1]
    );

    expect(new Set(scssColors)).toEqual(
      new Set(['accent', ...THEME_COLOR_PRESETS])
    );
    expect(scssColors).toHaveLength(THEME_COLOR_PRESETS.length + 1);
  });
});
