import { describe, it, expect } from 'vitest';
import { TFile, type BasesViewConfig } from 'obsidian';
import {
  getConfigBaseFile,
  isUninitializedViewConfig,
  isUninitializedViewRecord,
} from '../../src/bases/base-file';
import { createBasesConfigStub } from '../helpers/bases-config';

/** The function reads one undocumented member, so a stub carries that member and nothing else. */
const stub = (shape: unknown) => shape as BasesViewConfig | null | undefined;

describe('getConfigBaseFile', () => {
  it('returns the file a standalone or wikilink-embedded view saves into', () => {
    const file = new TFile();
    expect(getConfigBaseFile(stub({ query: { file } }))).toBe(file);
  });

  // A ```base block is parsed from note text and never gets a file. Writing its
  // config re-serializes the block into the user's Markdown, so the caller must
  // be able to tell this case apart from a resolution failure.
  it('returns null for a code block, which has no file', () => {
    expect(getConfigBaseFile(stub({ query: {} }))).toBeNull();
  });

  it.each([
    ['a config with no query', {}],
    ['a non-file value', { query: { file: 'Some/Path.base' } }],
    ['null', null],
    ['undefined', undefined],
  ])('returns null for %s', (_label, config) => {
    expect(getConfigBaseFile(stub(config))).toBeNull();
  });
});

describe('isUninitializedViewRecord', () => {
  const readKey = (obj: Record<string, unknown>) => (key: string) => obj[key];

  it('reads a view with newView: false as initialized', () => {
    expect(isUninitializedViewRecord(readKey({ newView: false }))).toBe(false);
  });

  it.each([
    ['newView absent', {}],
    ['newView: true', { newView: true }],
  ])('reads a view with %s as uninitialized', (_label, obj) => {
    expect(isUninitializedViewRecord(readKey(obj))).toBe(true);
  });

  // Transitional: a view written before `newView` existed carries the retired
  // `id` field instead, and that alone is evidence it was already initialized —
  // without this clause every pre-upgrade view would re-seed and re-stamp.
  it('reads a view carrying the retired id as initialized, even with no newView key', () => {
    expect(isUninitializedViewRecord(readKey({ id: 'oebzbo Masonry' }))).toBe(
      false
    );
  });

  it('does not treat a non-string id as evidence of initialization', () => {
    expect(isUninitializedViewRecord(readKey({ id: 42 }))).toBe(true);
  });
});

describe('isUninitializedViewConfig', () => {
  const configWith = (
    values: Record<string, unknown>,
    hasFile: boolean
  ): BasesViewConfig =>
    stub(
      createBasesConfigStub(values, { file: hasFile ? undefined : false })
    ) as BasesViewConfig;

  it('reads a fresh view with a file as uninitialized', () => {
    expect(isUninitializedViewConfig(configWith({}, true))).toBe(true);
  });

  it('reads a view with newView: false and a file as initialized', () => {
    expect(
      isUninitializedViewConfig(configWith({ newView: false }, true))
    ).toBe(false);
  });

  // A ```base code block has no file to persist the marker into, so without
  // this guard it would read as new on every render and be re-seeded forever.
  it('reads a fileless code-block config as initialized regardless of newView', () => {
    expect(isUninitializedViewConfig(configWith({}, false))).toBe(false);
  });

  it.each([[null], [undefined]])('reads %s as initialized', (config) => {
    expect(isUninitializedViewConfig(config)).toBe(false);
  });
});
