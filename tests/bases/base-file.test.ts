import { describe, it, expect } from 'vitest';
import { TFile } from 'obsidian';
import { getConfigBaseFile } from '../../src/bases/base-file';

describe('getConfigBaseFile', () => {
  it('returns the file a standalone or wikilink-embedded view saves into', () => {
    const file = new TFile();
    expect(getConfigBaseFile({ query: { file } })).toBe(file);
  });

  // A ```base block is parsed from note text and never gets a file. Writing its
  // config re-serialises the block into the user's Markdown, so the caller must
  // be able to tell this case apart from a resolution failure.
  it('returns null for a code block, which has no file', () => {
    expect(getConfigBaseFile({ query: {} })).toBeNull();
  });

  it.each([
    ['a config with no query', {}],
    ['a non-file value', { query: { file: 'Some/Path.base' } }],
    ['null', null],
    ['undefined', undefined],
  ])('returns null for %s', (_label, config) => {
    expect(getConfigBaseFile(config)).toBeNull();
  });
});
