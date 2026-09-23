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
  pruneGroupFolds,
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

describe('pruneGroupFolds', () => {
  const APP_ID = 'abc123';
  const PREFIX = `${APP_ID}-dynamic-views-group-fold-`;

  /**
   * The sweep enumerates own properties, as a real `Storage` exposes its keys,
   * so the fake carries them the same way rather than behind `length`/`key(i)`.
   */
  function createPruneApp(livePaths: string[], storedKeys: string[]) {
    const removed: string[] = [];
    const fake: Record<string, unknown> = {};
    for (const k of storedKeys) fake[k] = '{}';
    Object.defineProperty(fake, 'removeItem', {
      value: (k: string) => {
        removed.push(k);
        delete fake[k];
      },
      enumerable: false,
    });
    vi.stubGlobal('localStorage', fake);
    const app = {
      appId: APP_ID,
      vault: {
        getFileByPath: (p: string) => (livePaths.includes(p) ? {} : null),
      },
    } as unknown as App;
    return { app, removed };
  }

  it('removes a record whose base file no longer resolves', () => {
    const { app, removed } = createPruneApp(
      ['Bases/Books.base'],
      [`${PREFIX}Bases/Books.base`, `${PREFIX}Bases/Gone.base`]
    );

    pruneGroupFolds(app);

    expect(removed).toEqual([`${PREFIX}Bases/Gone.base`]);
  });

  it('leaves keys belonging to other prefixes alone', () => {
    const { app, removed } = createPruneApp(
      [],
      [
        `${APP_ID}-bases-group-fold-Bases/Native.base`,
        `${APP_ID}-some-other-key`,
      ]
    );

    pruneGroupFolds(app);

    expect(removed).toEqual([]);
  });

  it('keeps every record when all their files resolve', () => {
    const { app, removed } = createPruneApp(
      ['Bases/A.base', 'Bases/B.base'],
      [`${PREFIX}Bases/A.base`, `${PREFIX}Bases/B.base`]
    );

    pruneGroupFolds(app);

    expect(removed).toEqual([]);
  });
});
