/**
 * Tests for the per-device group fold store.
 *
 * Both functions take `app` as a parameter, so a plain object carrying the two
 * localStorage methods stands in for it — no obsidian mock changes needed.
 */

import { describe, it, expect, vi } from 'vitest';
import type { App } from 'obsidian';
import {
  loadGroupFolds,
  saveGroupFolds,
} from '../../src/core/group-fold-store';

const BASE = 'Bases/Books.base';
const KEY = `dynamic-views-group-fold-${BASE}`;

/**
 * A vault localStorage fake. `saveLocalStorage(key, null)` clears the entry, per
 * Obsidian's own contract — the store relies on it to leave nothing behind.
 */
function createApp(seed: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>(Object.entries(seed));
  const app = {
    loadLocalStorage: vi.fn((key: string) => store.get(key) ?? null),
    saveLocalStorage: vi.fn((key: string, data: unknown) => {
      if (data === null) store.delete(key);
      else store.set(key, data);
    }),
  };
  return { app: app as unknown as App, store };
}

describe('group fold store', () => {
  it('round-trips a view’s collapsed group keys', () => {
    const { app } = createApp();

    saveGroupFolds(app, BASE, 'Grid', ['Fiction', 'Poetry']);

    expect(loadGroupFolds(app, BASE, 'Grid')).toEqual(['Fiction', 'Poetry']);
  });

  it('reads an empty list for a base file with no record', () => {
    const { app } = createApp();
    expect(loadGroupFolds(app, BASE, 'Grid')).toEqual([]);
  });

  // One record per file, keyed by view name inside — a write for one view must
  // not take the file's other views down with it.
  it('keeps two views of one base independent', () => {
    const { app } = createApp();

    saveGroupFolds(app, BASE, 'Grid', ['Fiction']);
    saveGroupFolds(app, BASE, 'Masonry', ['Poetry']);

    expect(loadGroupFolds(app, BASE, 'Grid')).toEqual(['Fiction']);
    expect(loadGroupFolds(app, BASE, 'Masonry')).toEqual(['Poetry']);
  });

  it('deletes only the unfolded view’s entry, leaving its siblings', () => {
    const { app, store } = createApp();
    saveGroupFolds(app, BASE, 'Grid', ['Fiction']);
    saveGroupFolds(app, BASE, 'Masonry', ['Poetry']);

    saveGroupFolds(app, BASE, 'Grid', []);

    expect(store.get(KEY)).toEqual({ Masonry: ['Poetry'] });
    expect(loadGroupFolds(app, BASE, 'Grid')).toEqual([]);
  });

  // A file whose every view is unfolded leaves nothing behind, rather than an
  // empty object accumulating per base file forever.
  it('removes the whole key once the last view is unfolded', () => {
    const { app, store } = createApp();
    saveGroupFolds(app, BASE, 'Grid', ['Fiction']);

    saveGroupFolds(app, BASE, 'Grid', []);

    expect(store.has(KEY)).toBe(false);
  });

  // A ```base code block has no file to key on — native skips fold persistence
  // there too, so both directions are no-ops rather than writing under undefined.
  it.each([
    ['base path', undefined, 'Grid'],
    ['view name', BASE, undefined],
  ])('writes and reads nothing with no %s', (_label, basePath, viewName) => {
    const { app } = createApp();

    saveGroupFolds(app, basePath, viewName, ['Fiction']);

    expect(app.saveLocalStorage).not.toHaveBeenCalled();
    expect(loadGroupFolds(app, basePath, viewName)).toEqual([]);
  });

  // localStorage content is not ours to trust: a hand-edited or corrupted record
  // must read as "nothing folded", never throw.
  it.each([
    ['a non-object record', { [KEY]: 'corrupted' }],
    ['an array record', { [KEY]: ['Fiction'] }],
    ['a non-array entry', { [KEY]: { Grid: 'Fiction' } }],
    ['entries of the wrong type', { [KEY]: { Grid: [7, null, {}] } }],
  ])('reads an empty list from %s', (_label, seed) => {
    const { app } = createApp(seed);
    expect(loadGroupFolds(app, BASE, 'Grid')).toEqual([]);
  });

  it('keeps the string items of a partly corrupted entry', () => {
    const { app } = createApp({ [KEY]: { Grid: ['Fiction', 7, null] } });
    expect(loadGroupFolds(app, BASE, 'Grid')).toEqual(['Fiction']);
  });

  // Native Bases uses `bases-group-fold-<path>`. The plugin's own prefix is what
  // stops a Dynamic Views view and a native view overwriting each other.
  it('never touches the native fold key', () => {
    const nativeKey = `bases-group-fold-${BASE}`;
    const { app, store } = createApp({ [nativeKey]: { Grid: ['Native'] } });

    expect(loadGroupFolds(app, BASE, 'Grid')).toEqual([]);
    saveGroupFolds(app, BASE, 'Grid', ['Fiction']);

    expect(app.loadLocalStorage).not.toHaveBeenCalledWith(nativeKey);
    expect(app.saveLocalStorage).not.toHaveBeenCalledWith(
      nativeKey,
      expect.anything()
    );
    expect(store.get(nativeKey)).toEqual({ Grid: ['Native'] });
  });
});
