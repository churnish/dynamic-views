import { describe, it, expect, vi } from 'vitest';
import type { BasesEntry, BasesPropertyId } from 'obsidian';
import { StringValue } from 'obsidian';
import type { ResolvedSettings } from '../../src/types';
import {
  computeRenderHashes,
  detectEntryChanges,
  commitMtimes,
  applyMovedMtimes,
  applyCustomClasses,
  releaseCustomClasses,
  scheduleLateConfigRechecks,
  cancelLateConfigRechecks,
  CSS_ONLY_SETTINGS_KEYS,
  CSS_ONLY_PLUGIN_KEYS,
  RENDERED_DISPLAY_KEYS,
  RENDER_INERT_PLUGIN_KEYS,
  anyChangeIsCssOnly,
  anyChangeIsRenderedDisplay,
  detectFormulaResultChanges,
  formulaDefinitionsKey,
  findMovedPaths,
  sameFoldSet,
  chooseRenderPath,
  type RenderPath,
  type RenderPathInputs,
} from '../../src/bases/change-detection';
import { DISPLAY_SETTINGS, DISPLAY_SETTING_KEYS } from '../../src/constants';
import {
  VIEW_BACKGROUND_SETTING,
  VIEW_COLOR_SETTINGS,
} from '../../src/core/view-colors';

function makeEntry(path: string, mtime: number): BasesEntry {
  return { file: { path, stat: { mtime } } } as BasesEntry;
}

function makeSettings(overrides: Record<string, unknown> = {}) {
  return {
    cardSize: 300,
    titleProperty: 'file.name',
    textPreviewLines: 5,
    ...overrides,
  } as unknown as ResolvedSettings;
}

function makeParams(overrides: Record<string, unknown> = {}) {
  return {
    settings: makeSettings(),
    visibleProperties: ['note.a', 'note.b'],
    sortMethod: 'name-asc',
    groupByProperty: undefined,
    groupedData: [{ hasKey: () => true, key: 'Group A' }],
    isShuffled: false,
    shuffleGeneration: 0,
    orderingKey: 'name:ASC',
    propertyLabels: 'note.a\u0001a\0note.b\u0001b',
    formulasKey: '',
    ...overrides,
  };
}

describe('computeRenderHashes', () => {
  it('produces identical hashes for identical inputs', () => {
    expect(computeRenderHashes(makeParams())).toEqual(
      computeRenderHashes(makeParams())
    );
  });

  // The map names every property present in the view's notes, so a property appearing on or vanishing from any note changes it. Hashing it made that edit pass for a settings change.
  it('a change to the properties present in the notes changes no hash', () => {
    const before = computeRenderHashes(
      makeParams({
        settings: makeSettings({ _displayNameMap: { 'note.a': 'a' } }),
      })
    );
    const after = computeRenderHashes(
      makeParams({
        settings: makeSettings({
          _displayNameMap: { 'note.a': 'a', 'note.new': 'new' },
        }),
      })
    );
    expect(after).toEqual(before);
  });

  // Labels feed no cached text preview or image, so a rename must not drop them, but a reorder sharing its update must still miss the reorder fast path
  it('renaming a shown property moves settingsHash and renderHashExcludingOrder, not settingsHashExcludingOrder', () => {
    const before = computeRenderHashes(makeParams());
    const after = computeRenderHashes(
      makeParams({ propertyLabels: 'note.a\u0001Renamed\0note.b\u0001b' })
    );
    expect(after.settingsHash).not.toBe(before.settingsHash);
    expect(after.renderHashExcludingOrder).not.toBe(
      before.renderHashExcludingOrder
    );
    expect(after.settingsHashExcludingOrder).toBe(
      before.settingsHashExcludingOrder
    );
    expect(after.propertySetHash).toBe(before.propertySetHash);
  });

  // What both views' cache drop and batch reset read: showing a property changes no cached content
  it('showing a property leaves settingsHashExcludingOrder untouched', () => {
    const before = computeRenderHashes(makeParams());
    const after = computeRenderHashes(
      makeParams({
        visibleProperties: ['note.a', 'note.b', 'note.c'],
        propertyLabels: 'note.a\u0001a\0note.b\u0001b\0note.c\u0001c',
      })
    );
    expect(after.settingsHash).not.toBe(before.settingsHash);
    expect(after.propertySetHash).not.toBe(before.propertySetHash);
    expect(after.settingsHashExcludingOrder).toBe(
      before.settingsHashExcludingOrder
    );
  });

  it('changing a CSS-only settings key changes no hash', () => {
    const before = computeRenderHashes(makeParams());
    const after = computeRenderHashes(
      makeParams({ settings: makeSettings({ textPreviewLines: 9 }) })
    );
    expect(after).toEqual(before);
  });

  // The title is a stored property name, so it moves BOTH
  // hashes, which is what keeps a title change off the reorder fast path.
  it('changing the title property moves every settings hash', () => {
    const before = computeRenderHashes(makeParams());
    const after = computeRenderHashes(
      makeParams({ settings: makeSettings({ titleProperty: 'note.title' }) })
    );
    expect(after.settingsHash).not.toBe(before.settingsHash);
    expect(after.renderHash).not.toBe(before.renderHash);
    expect(after.settingsHashExcludingOrder).not.toBe(
      before.settingsHashExcludingOrder
    );
    expect(after.renderHashExcludingOrder).not.toBe(
      before.renderHashExcludingOrder
    );
    expect(after.propertySetHash).toBe(before.propertySetHash);
  });

  // The one thing both order-excluding hashes omit: a pure reorder must leave renderHashExcludingOrder untouched or updatePropertyOrder never runs.
  it('a property reorder leaves both order-excluding hashes untouched', () => {
    const before = computeRenderHashes(makeParams());
    const after = computeRenderHashes(
      makeParams({ visibleProperties: ['note.b', 'note.a'] })
    );
    expect(after.settingsHash).not.toBe(before.settingsHash);
    expect(after.renderHash).not.toBe(before.renderHash);
    expect(after.settingsHashExcludingOrder).toBe(
      before.settingsHashExcludingOrder
    );
    expect(after.renderHashExcludingOrder).toBe(
      before.renderHashExcludingOrder
    );
  });

  it('shuffle-order changes affect only the render hashes', () => {
    const before = computeRenderHashes(makeParams());
    const after = computeRenderHashes(
      makeParams({ isShuffled: true, shuffleGeneration: 1 })
    );
    expect(after.renderHash).not.toBe(before.renderHash);
    expect(after.settingsHash).toBe(before.settingsHash);
    expect(after.propertySetHash).toBe(before.propertySetHash);
    expect(after.settingsHashExcludingOrder).toBe(
      before.settingsHashExcludingOrder
    );
    // Any render input but the order must keep a reorder sharing its update off the reorder fast path
    expect(after.renderHashExcludingOrder).not.toBe(
      before.renderHashExcludingOrder
    );
  });

  it('property reorder changes settingsHash but not propertySetHash', () => {
    const before = computeRenderHashes(makeParams());
    const after = computeRenderHashes(
      makeParams({ visibleProperties: ['note.b', 'note.a'] })
    );
    expect(after.settingsHash).not.toBe(before.settingsHash);
    expect(after.propertySetHash).toBe(before.propertySetHash);
  });

  it('a non-CSS-only settings change varies renderHash', () => {
    const before = computeRenderHashes(makeParams());
    const after = computeRenderHashes(
      makeParams({ settings: makeSettings({ cardSize: 420 }) })
    );
    expect(after.renderHash).not.toBe(before.renderHash);
    expect(after.settingsHash).not.toBe(before.settingsHash);
  });

  it('group order changes vary the render hashes but no other hash', () => {
    const before = computeRenderHashes(makeParams());
    const after = computeRenderHashes(
      makeParams({
        groupedData: [{ hasKey: () => true, key: 'Group B' }],
      })
    );
    expect(after.renderHash).not.toBe(before.renderHash);
    expect(after.settingsHash).toBe(before.settingsHash);
    expect(after.propertySetHash).toBe(before.propertySetHash);
    expect(after.settingsHashExcludingOrder).toBe(
      before.settingsHashExcludingOrder
    );
    // Any render input but the order must keep a reorder sharing its update off the reorder fast path
    expect(after.renderHashExcludingOrder).not.toBe(
      before.renderHashExcludingOrder
    );
  });

  // orderingKey carries group direction and every sort entry, which
  // groupByProperty/sortMethod alone cannot — a direction flip or a secondary-sort
  // change must still reach a full render, so both hashes have to move.
  it('an ordering key change moves settingsHash and settingsHashExcludingOrder', () => {
    const before = computeRenderHashes(makeParams());
    const after = computeRenderHashes(makeParams({ orderingKey: 'name:DESC' }));
    expect(after.settingsHash).not.toBe(before.settingsHash);
    expect(after.settingsHashExcludingOrder).not.toBe(
      before.settingsHashExcludingOrder
    );
  });

  it("never produces the empty string, so lastRenderHash = '' always invalidates", () => {
    expect(computeRenderHashes(makeParams()).renderHash).not.toBe('');
  });

  // A formula edit changes card values but no file's mtime, so renderHash is the only thing that can see it — and it must stay out of settingsHash, whose change resets a deep scroll to the first batch.
  it('a formula edit moves the render hashes and no settings hash', () => {
    const before = computeRenderHashes(
      makeParams({
        formulasKey: formulaDefinitionsKey({ icon: { text: '"🖼️"' } }),
      })
    );
    const after = computeRenderHashes(
      makeParams({
        formulasKey: formulaDefinitionsKey({ icon: { text: '"🎨"' } }),
      })
    );
    expect(after.renderHash).not.toBe(before.renderHash);
    expect(after.settingsHash).toBe(before.settingsHash);
    expect(after.propertySetHash).toBe(before.propertySetHash);
    expect(after.settingsHashExcludingOrder).toBe(
      before.settingsHashExcludingOrder
    );
    // Any render input but the order must keep a reorder sharing its update off the reorder fast path
    expect(after.renderHashExcludingOrder).not.toBe(
      before.renderHashExcludingOrder
    );
  });
});

describe('sameFoldSet', () => {
  it('reads no fold set as drawn before a render has claimed one', () => {
    expect(sameFoldSet(new Set(), null)).toBe(false);
  });

  it.each([
    ['the same folds in another order', ['A', 'B'], ['B', 'A'], true],
    ['both sets empty', [], [], true],
    ['a fold not drawn', ['A', 'B'], ['A'], false],
    ['a drawn fold since unfolded', ['A'], ['A', 'B'], false],
    ['a different fold of the same count', ['A'], ['B'], false],
    // Group values can serialize to '' (a string key, a Value whose data is '')
    ['only the empty-string key against the empty set', [''], [], false],
  ])('%s', (_case, live, drawn, same) => {
    expect(sameFoldSet(new Set(live), new Set(drawn))).toBe(same);
  });
});

describe('detectFormulaResultChanges', () => {
  // An entry whose formula results are fixed at construction, as Bases caches them per entry object
  function formulaEntry(
    path: string,
    results: Record<string, string>
  ): BasesEntry {
    return {
      file: { path, stat: { mtime: 1 } },
      getValue: (id: string) =>
        id in results ? new StringValue(results[id]) : null,
    } as unknown as BasesEntry;
  }
  const ids = ['formula.icon', 'formula.age'] as BasesPropertyId[];

  it('reports a rebuilt entry whose result changed', () => {
    const drawn = formulaEntry('a.md', { 'formula.age': '1 day' });
    const fresh = formulaEntry('a.md', { 'formula.age': '2 days' });
    expect(
      detectFormulaResultChanges(new Map([['a.md', drawn]]), [fresh], ids)
    ).toEqual({ changed: [fresh], equal: [] });
  });

  // The card adopts it, so the next update meets the same object and compares nothing
  it('reports a rebuilt entry whose results are all equal as equal', () => {
    const drawn = formulaEntry('a.md', { 'formula.icon': '🖼️' });
    const fresh = formulaEntry('a.md', { 'formula.icon': '🖼️' });
    expect(
      detectFormulaResultChanges(new Map([['a.md', drawn]]), [fresh], ids)
    ).toEqual({ changed: [], equal: [fresh] });
  });

  it('never compares an entry Bases did not rebuild', () => {
    const entry = formulaEntry('a.md', { 'formula.icon': '🖼️' });
    const getValue = vi.spyOn(entry, 'getValue');
    expect(
      detectFormulaResultChanges(new Map([['a.md', entry]]), [entry], ids)
    ).toEqual({ changed: [], equal: [] });
    expect(getValue).not.toHaveBeenCalled();
  });

  it('ignores entries with no card drawn, which are built fresh when a batch reaches them', () => {
    const fresh = formulaEntry('b.md', { 'formula.icon': '🎨' });
    expect(detectFormulaResultChanges(new Map(), [fresh], ids)).toEqual({
      changed: [],
      equal: [],
    });
  });

  it('reports a result that appeared or vanished', () => {
    const drawn = formulaEntry('a.md', {});
    const fresh = formulaEntry('a.md', { 'formula.icon': '🎨' });
    expect(
      detectFormulaResultChanges(new Map([['a.md', drawn]]), [fresh], ids)
        .changed
    ).toEqual([fresh]);
    expect(
      detectFormulaResultChanges(new Map([['a.md', fresh]]), [drawn], ids)
        .changed
    ).toEqual([drawn]);
  });

  it('does nothing when no formula is shown', () => {
    const drawn = formulaEntry('a.md', { 'formula.icon': '🖼️' });
    const fresh = formulaEntry('a.md', { 'formula.icon': '🎨' });
    expect(
      detectFormulaResultChanges(new Map([['a.md', drawn]]), [fresh], [])
    ).toEqual({ changed: [], equal: [] });
  });
});

describe('formulaDefinitionsKey', () => {
  it('changes when a formula’s source changes', () => {
    expect(formulaDefinitionsKey({ a: { text: 'file.name' } })).not.toBe(
      formulaDefinitionsKey({ a: { text: 'file.ext' } })
    );
  });

  it('changes when a formula is added, removed or renamed', () => {
    const one = formulaDefinitionsKey({ a: { text: 'x' } });
    expect(
      formulaDefinitionsKey({ a: { text: 'x' }, b: { text: 'y' } })
    ).not.toBe(one);
    expect(formulaDefinitionsKey({})).not.toBe(one);
    expect(formulaDefinitionsKey({ b: { text: 'x' } })).not.toBe(one);
  });

  it('ignores the order formulas are listed in', () => {
    expect(formulaDefinitionsKey({ a: { text: 'x' }, b: { text: 'y' } })).toBe(
      formulaDefinitionsKey({ b: { text: 'y' }, a: { text: 'x' } })
    );
  });

  it('does not let a name and source boundary shift pass for the same key', () => {
    expect(formulaDefinitionsKey({ ab: { text: 'c' } })).not.toBe(
      formulaDefinitionsKey({ a: { text: 'bc' } })
    );
  });

  it('reads a missing formulas object or source as empty', () => {
    expect(formulaDefinitionsKey(undefined)).toBe('');
    expect(formulaDefinitionsKey({ a: undefined })).toBe(
      formulaDefinitionsKey({ a: { text: '' } })
    );
  });
});

describe('computeRenderHashes — display settings', () => {
  /** Settings carrying every display key at its default, as ResolvedSettings always does. */
  const displaySettings = (overrides: Record<string, unknown> = {}) =>
    makeSettings({ ...DISPLAY_SETTINGS, ...overrides });

  /** A value unlike the key's default, whatever its type. */
  const changedValue = (key: keyof typeof DISPLAY_SETTINGS): unknown => {
    const value = DISPLAY_SETTINGS[key];
    if (typeof value === 'boolean') return !value;
    return `${String(value)}-changed`;
  };

  /** The display keys in `set`, typed — the exported sets hold plain strings. */
  const displayKeysIn = (set: ReadonlySet<string>) =>
    DISPLAY_SETTING_KEYS.filter((key) => set.has(key));

  // A CSS-only key reaches the page through display-styles.ts alone — a render for it would rebuild every card for nothing
  it.each(displayKeysIn(CSS_ONLY_PLUGIN_KEYS))(
    'a %s change leaves renderHash and settingsHash equal',
    (key) => {
      const before = computeRenderHashes(
        makeParams({ settings: displaySettings() })
      );
      const after = computeRenderHashes(
        makeParams({ settings: displaySettings({ [key]: changedValue(key) }) })
      );
      expect(after.renderHash).toBe(before.renderHash);
      expect(after.settingsHash).toBe(before.settingsHash);
    }
  );

  // settingsHash must not move: a settings change drops every image outcome and restarts a deep scroll from the first batch
  it.each(displayKeysIn(RENDERED_DISPLAY_KEYS))(
    'a %s change moves both render hashes and leaves settingsHash equal',
    (key) => {
      const before = computeRenderHashes(
        makeParams({ settings: displaySettings() })
      );
      const after = computeRenderHashes(
        makeParams({ settings: displaySettings({ [key]: changedValue(key) }) })
      );
      expect(after.renderHash).not.toBe(before.renderHash);
      expect(after.renderHashExcludingOrder).not.toBe(
        before.renderHashExcludingOrder
      );
      expect(after.settingsHash).toBe(before.settingsHash);
      expect(after.settingsHashExcludingOrder).toBe(
        before.settingsHashExcludingOrder
      );
    }
  );

  it('splits every display key into exactly one of the two sets', () => {
    for (const key of DISPLAY_SETTING_KEYS) {
      expect(CSS_ONLY_PLUGIN_KEYS.has(key)).toBe(
        !RENDERED_DISPLAY_KEYS.has(key)
      );
    }
    expect(CSS_ONLY_PLUGIN_KEYS.size + RENDERED_DISPLAY_KEYS.size).toBe(
      DISPLAY_SETTING_KEYS.length
    );
  });
});

describe('computeRenderHashes — color property mode', () => {
  /** Both render hashes move — the views gate isPropertyReorderOnly on the second — and neither settings hash, whose change drops the content caches and resets a deep scroll to the first batch. */
  function expectRenderHashesAloneDiffer(
    before: Record<string, unknown>,
    after: Record<string, unknown>
  ): void {
    const a = computeRenderHashes(
      makeParams({ settings: makeSettings(before) })
    );
    const b = computeRenderHashes(
      makeParams({ settings: makeSettings(after) })
    );
    expect(b.renderHash).not.toBe(a.renderHash);
    expect(b.renderHashExcludingOrder).not.toBe(a.renderHashExcludingOrder);
    expect(b.settingsHash).toBe(a.settingsHash);
    expect(b.settingsHashExcludingOrder).toBe(a.settingsHashExcludingOrder);
  }

  it('entering property mode moves the render hashes alone', () => {
    expectRenderHashesAloneDiffer(
      { titleColor: 'accent', titleColorProperty: 'note.swatch' },
      { titleColor: 'property', titleColorProperty: 'note.swatch' }
    );
  });

  it('leaving property mode moves the render hashes alone', () => {
    expectRenderHashesAloneDiffer(
      { titleColor: 'property', titleColorProperty: 'note.swatch' },
      { titleColor: 'accent', titleColorProperty: 'note.swatch' }
    );
  });

  it('re-pointing the property moves the render hashes alone', () => {
    expectRenderHashesAloneDiffer(
      {
        cardBackgroundColor: 'property',
        cardBackgroundColorProperty: 'note.swatch',
      },
      {
        cardBackgroundColor: 'property',
        cardBackgroundColorProperty: 'note.tint',
      }
    );
  });

  it('clearing the property moves the render hashes alone', () => {
    expectRenderHashesAloneDiffer(
      { cardShadowColor: 'property', cardShadowColorProperty: 'note.swatch' },
      { cardShadowColor: 'property', cardShadowColorProperty: '' }
    );
  });

  it('an unrelated color edit moves no hash', () => {
    const before = computeRenderHashes(
      makeParams({
        settings: makeSettings({
          titleColor: 'accent',
          subtitleColorProperty: 'note.swatch',
        }),
      })
    );
    const after = computeRenderHashes(
      makeParams({
        settings: makeSettings({
          titleColor: 'red',
          subtitleColorProperty: 'note.swatch',
        }),
      })
    );
    expect(after).toEqual(before);
  });

  // Nothing to compute, so nothing to re-render for.
  it('entering property mode with no property chosen moves no hash', () => {
    const before = computeRenderHashes(
      makeParams({ settings: makeSettings({ cardBorderColor: 'accent' }) })
    );
    const after = computeRenderHashes(
      makeParams({ settings: makeSettings({ cardBorderColor: 'property' }) })
    );
    expect(after).toEqual(before);
  });
});

describe('entry churn is detectEntryChanges-only', () => {
  // renderHash embeds no per-entry path:mtime segment, which would duplicate
  // work detectEntryChanges already does. These pin the split.
  it('renderHash is blind to entry edits, additions and reordering', () => {
    const hash = computeRenderHashes(makeParams()).renderHash;
    // No entry input reaches computeRenderHashes at all — the same config
    // produces the same hash whatever the query returned.
    expect(computeRenderHashes(makeParams()).renderHash).toBe(hash);
  });

  it('detectEntryChanges is what sees an mtime edit', () => {
    const lastMtimes = new Map([['a.md', 1]]);
    expect(
      detectEntryChanges([makeEntry('a.md', 2)], lastMtimes).changedPaths
    ).toEqual(new Set(['a.md']));
  });

  it('detectEntryChanges is what sees an addition', () => {
    const lastMtimes = new Map([['a.md', 1]]);
    const result = detectEntryChanges(
      [makeEntry('a.md', 1), makeEntry('b.md', 2)],
      lastMtimes
    );
    expect(result.pathsUnchanged).toBe(false);
  });

  it('detectEntryChanges is what sees a reorder', () => {
    const lastMtimes = new Map([
      ['a.md', 1],
      ['b.md', 2],
    ]);
    const result = detectEntryChanges(
      [makeEntry('b.md', 2), makeEntry('a.md', 1)],
      lastMtimes
    );
    expect(result.orderUnchanged).toBe(false);
  });
});

describe('detectEntryChanges', () => {
  it('reports an mtime bump as a changed path with paths and order unchanged', () => {
    const lastMtimes = new Map([
      ['a.md', 1],
      ['b.md', 2],
    ]);
    const result = detectEntryChanges(
      [makeEntry('a.md', 99), makeEntry('b.md', 2)],
      lastMtimes
    );
    expect(result.changedPaths).toEqual(new Set(['a.md']));
    expect(result.movedMtimes).toEqual(new Map([['a.md', 99]]));
    expect(result.pathsUnchanged).toBe(true);
    expect(result.orderUnchanged).toBe(true);
  });

  it('reports pathsUnchanged false when a path is added', () => {
    const lastMtimes = new Map([['a.md', 1]]);
    const result = detectEntryChanges(
      [makeEntry('a.md', 1), makeEntry('b.md', 2)],
      lastMtimes
    );
    expect(result.pathsUnchanged).toBe(false);
  });

  it('reports pathsUnchanged false when a path is removed', () => {
    const lastMtimes = new Map([
      ['a.md', 1],
      ['b.md', 2],
    ]);
    const result = detectEntryChanges([makeEntry('a.md', 1)], lastMtimes);
    expect(result.pathsUnchanged).toBe(false);
  });

  it('reports reorder as pathsUnchanged true, orderUnchanged false', () => {
    const lastMtimes = new Map([
      ['a.md', 1],
      ['b.md', 2],
    ]);
    const result = detectEntryChanges(
      [makeEntry('b.md', 2), makeEntry('a.md', 1)],
      lastMtimes
    );
    expect(result.pathsUnchanged).toBe(true);
    expect(result.orderUnchanged).toBe(false);
    expect(result.changedPaths.size).toBe(0);
  });

  it('reports no changed paths on first render (empty map)', () => {
    const result = detectEntryChanges(
      [makeEntry('a.md', 1), makeEntry('b.md', 2)],
      new Map()
    );
    expect(result.changedPaths.size).toBe(0);
  });

  it('treats an empty query against an empty map as unchanged', () => {
    const result = detectEntryChanges([], new Map());
    expect(result.pathsUnchanged).toBe(true);
    expect(result.orderUnchanged).toBe(true);
    expect(result.changedPaths.size).toBe(0);
  });

  it('reports orderUnchanged false when entries are removed, not just moved', () => {
    const lastMtimes = new Map([
      ['a.md', 1],
      ['b.md', 2],
    ]);
    const result = detectEntryChanges([makeEntry('a.md', 1)], lastMtimes);
    expect(result.orderUnchanged).toBe(false);
    expect(result.pathsUnchanged).toBe(false);
  });

  it('detects a trailing reorder, not just a leading one', () => {
    const lastMtimes = new Map([
      ['a.md', 1],
      ['b.md', 2],
      ['c.md', 3],
    ]);
    const result = detectEntryChanges(
      [makeEntry('a.md', 1), makeEntry('c.md', 3), makeEntry('b.md', 2)],
      lastMtimes
    );
    expect(result.pathsUnchanged).toBe(true);
    expect(result.orderUnchanged).toBe(false);
  });
});

describe('findMovedPaths', () => {
  const entries = (...paths: string[]) => paths.map((p) => makeEntry(p, 1));

  it('moves no card when a note is added above the others', () => {
    expect(
      findMovedPaths(['a', 'b', 'c'], entries('new', 'a', 'b', 'c'))
    ).toEqual(new Set());
  });

  // A removed card is still in the previous render's items, so the anchor must skip it too
  it('reports only the removed card when a note is removed or renamed', () => {
    expect(
      findMovedPaths(['a', 'old', 'b', 'c'], entries('renamed', 'a', 'b', 'c'))
    ).toEqual(new Set(['old']));
  });

  it('reads a one-shot iterator of the previous order', () => {
    const previous = new Map([
      ['a', 1],
      ['gone', 1],
      ['b', 1],
    ]);
    expect(findMovedPaths(previous.keys(), entries('b', 'a'))).toEqual(
      new Set(['gone', 'b'])
    );
  });

  it('reports only the card an edit lifted to the front', () => {
    expect(
      findMovedPaths(
        ['a', 'b', 'c', 'd', 'e'],
        entries('d', 'a', 'b', 'c', 'e')
      )
    ).toEqual(new Set(['d']));
  });

  it('reports only the card an edit sent from the front to the end', () => {
    expect(
      findMovedPaths(['a', 'b', 'c', 'd'], entries('b', 'c', 'd', 'a'))
    ).toEqual(new Set(['a']));
  });

  it('keeps the longest run in order when several cards move', () => {
    const moved = findMovedPaths(
      ['a', 'b', 'c', 'd', 'e', 'f'],
      entries('e', 'a', 'b', 'f', 'c', 'd')
    );
    expect(moved).toEqual(new Set(['e', 'f']));
  });

  it('moves every card but one when the order is reversed', () => {
    expect(findMovedPaths(['a', 'b', 'c'], entries('c', 'b', 'a')).size).toBe(
      2
    );
  });
});

describe('chooseRenderPath', () => {
  type Terms = Omit<RenderPathInputs, 'changedCardsKeepGroups'> & {
    keepGroups: boolean;
  };

  /** The inputs from plain terms, with changedCardsKeepGroups a spy answering `keepGroups`. */
  function inputs(terms: Terms): {
    inputs: RenderPathInputs;
    keepGroups: ReturnType<typeof vi.fn>;
  } {
    const { keepGroups: answer, ...rest } = terms;
    const keepGroups = vi.fn(() => answer);
    return {
      inputs: { ...rest, changedCardsKeepGroups: keepGroups },
      keepGroups,
    };
  }

  /** Every term a pass would leave alone, as an update that changed nothing finds them. */
  const UNCHANGED: Terms = {
    hashUnchanged: true,
    hashExcludingOrderUnchanged: true,
    foldSetDrawn: true,
    hasChangedPaths: false,
    orderUnchanged: true,
    containerHasChildren: true,
    settingsChanged: false,
    propertySetUnchanged: true,
    invertPairingForProperty: false,
    formulasChanged: false,
    keepGroups: true,
  };
  // A note edit, with no cards on screen so a term it loses cannot land on the early return instead
  const NOTE_EDIT: Terms = {
    ...UNCHANGED,
    hasChangedPaths: true,
    containerHasChildren: false,
  };
  // A pure reorder moves renderHash and settingsHash, never the order-excluding render hash
  const REORDER: Terms = {
    ...UNCHANGED,
    hashUnchanged: false,
    settingsChanged: true,
  };

  it.each([
    ['skip', UNCHANGED],
    ['in-place', NOTE_EDIT],
    ['reorder', REORDER],
    ['full', { ...REORDER, hashExcludingOrderUnchanged: false }],
  ] as const)('takes %s', (path, terms) => {
    expect(chooseRenderPath(inputs(terms).inputs)).toBe(path);
  });

  // Each row flips one term of its arm, which must then fall through to the path named
  it.each<[string, Terms, Partial<Terms>, RenderPath]>([
    ['skip', UNCHANGED, { hashUnchanged: false }, 'full'],
    ['skip', UNCHANGED, { foldSetDrawn: false }, 'full'],
    ['skip', UNCHANGED, { orderUnchanged: false }, 'full'],
    ['skip', UNCHANGED, { hasChangedPaths: true }, 'in-place'],
    ['skip', UNCHANGED, { containerHasChildren: false }, 'full'],
    ['in-place', NOTE_EDIT, { hasChangedPaths: false }, 'full'],
    ['in-place', NOTE_EDIT, { hashUnchanged: false }, 'full'],
    ['in-place', NOTE_EDIT, { foldSetDrawn: false }, 'full'],
    ['in-place', NOTE_EDIT, { settingsChanged: true }, 'full'],
    ['in-place', NOTE_EDIT, { formulasChanged: true }, 'full'],
    ['in-place', NOTE_EDIT, { orderUnchanged: false }, 'full'],
    ['in-place', NOTE_EDIT, { keepGroups: false }, 'full'],
    ['reorder', REORDER, { settingsChanged: false }, 'full'],
    ['reorder', REORDER, { propertySetUnchanged: false }, 'full'],
    ['reorder', REORDER, { invertPairingForProperty: true }, 'full'],
    ['reorder', REORDER, { orderUnchanged: false }, 'full'],
    ['reorder', REORDER, { hasChangedPaths: true }, 'full'],
    ['reorder', REORDER, { formulasChanged: true }, 'full'],
    ['reorder', REORDER, { foldSetDrawn: false }, 'full'],
    ['reorder', REORDER, { hashExcludingOrderUnchanged: false }, 'full'],
  ])('leaves %s for %o, taking %s', (_arm, terms, flip, path) => {
    expect(chooseRenderPath(inputs({ ...terms, ...flip }).inputs)).toBe(path);
  });

  it('asks whether the changed cards keep their groups only once every other in-place term holds', () => {
    const chosen = inputs(NOTE_EDIT);
    expect(chooseRenderPath(chosen.inputs)).toBe('in-place');
    expect(chosen.keepGroups).toHaveBeenCalledTimes(1);

    for (const flip of [
      { hasChangedPaths: false },
      { hashUnchanged: false },
      { foldSetDrawn: false },
      { settingsChanged: true },
      { formulasChanged: true },
      { orderUnchanged: false },
    ]) {
      const refused = inputs({ ...NOTE_EDIT, ...flip });
      chooseRenderPath(refused.inputs);
      expect(refused.keepGroups).not.toHaveBeenCalled();
    }

    // The early return is decided first, and needs no group walk
    const skipped = inputs(UNCHANGED);
    expect(chooseRenderPath(skipped.inputs)).toBe('skip');
    expect(skipped.keepGroups).not.toHaveBeenCalled();
  });
});

// The reorder fast path redraws only the rows: a move across the title or the text preview changes the card's structure or height, so it must take the full render
describe('chooseRenderPath — moves across the title and the text preview', () => {
  /** The path a pure reorder from `before` to `after` takes, every term read off the two orders' hashes as the views read them. */
  function pathFor(
    before: string[],
    after: string[],
    settings: Record<string, unknown> = {},
    sortMethod = 'name-asc'
  ): RenderPath {
    const resolved = makeSettings({
      subtitleProperty: '',
      textPreviewProperty: '',
      showPropertiesSideBySide: false,
      ...settings,
    });
    const hashesFor = (visibleProperties: string[]) =>
      computeRenderHashes(
        makeParams({
          settings: resolved,
          visibleProperties,
          sortMethod,
          propertyLabels: '',
        })
      );
    const was = hashesFor(before);
    const now = hashesFor(after);
    return chooseRenderPath({
      hashUnchanged: now.renderHash === was.renderHash,
      hashExcludingOrderUnchanged:
        now.renderHashExcludingOrder === was.renderHashExcludingOrder,
      foldSetDrawn: true,
      hasChangedPaths: false,
      orderUnchanged: true,
      containerHasChildren: true,
      settingsChanged: now.settingsHash !== was.settingsHash,
      propertySetUnchanged: now.propertySetHash === was.propertySetHash,
      invertPairingForProperty: false,
      formulasChanged: false,
      changedCardsKeepGroups: () => true,
    });
  }

  const TITLED = { titleProperty: 'note.title' };
  const WITH_PREVIEW = { ...TITLED, textPreviewProperty: 'note.preview' };

  it('keeps the reorder path for a move within the rows below the title', () => {
    expect(
      pathFor(
        ['note.a', 'note.title', 'note.b', 'note.c'],
        ['note.a', 'note.title', 'note.c', 'note.b'],
        TITLED
      )
    ).toBe('reorder');
  });

  it('keeps the reorder path for a move within the rows above the title', () => {
    expect(
      pathFor(
        ['note.a', 'note.b', 'note.title', 'note.c'],
        ['note.b', 'note.a', 'note.title', 'note.c'],
        TITLED
      )
    ).toBe('reorder');
  });

  it('takes the full render for a row moved across the title', () => {
    expect(
      pathFor(
        ['note.a', 'note.title', 'note.b'],
        ['note.title', 'note.a', 'note.b'],
        TITLED
      )
    ).toBe('full');
  });

  it('takes the full render for the title moved across a row', () => {
    expect(
      pathFor(
        ['note.title', 'note.a', 'note.b'],
        ['note.a', 'note.b', 'note.title'],
        TITLED
      )
    ).toBe('full');
  });

  // Smart timestamp swaps the title's row for a plain file.mtime row, and the cut stays at the title's place
  it('takes the full render for a swapped timestamp title moved across a row', () => {
    expect(
      pathFor(
        ['note.a', 'file.ctime', 'note.b'],
        ['file.ctime', 'note.a', 'note.b'],
        {
          titleProperty: 'file.ctime',
          matchTimestampToSortOrder: true,
          createdTimeProperty: '',
          modifiedTimeProperty: '',
        },
        'file.mtime-desc'
      )
    ).toBe('full');
  });

  it('keeps the reorder path for the subtitle moved across the title', () => {
    expect(
      pathFor(
        ['note.sub', 'note.title', 'note.a'],
        ['note.title', 'note.sub', 'note.a'],
        { ...TITLED, subtitleProperty: 'note.sub' }
      )
    ).toBe('reorder');
  });

  it('takes the full render for a row moved across the text preview, with side by side off', () => {
    expect(
      pathFor(
        ['note.title', 'note.a', 'note.preview', 'note.b'],
        ['note.title', 'note.preview', 'note.a', 'note.b'],
        WITH_PREVIEW
      )
    ).toBe('full');
  });

  it('keeps the reorder path for a move of the last row with no text preview property', () => {
    expect(
      pathFor(
        ['note.title', 'note.a', 'note.b', 'note.c'],
        ['note.title', 'note.c', 'note.a', 'note.b'],
        TITLED
      )
    ).toBe('reorder');
  });

  it('keeps the reorder path with no Title property for a move on one side of the text preview', () => {
    expect(
      pathFor(
        ['note.a', 'note.b', 'note.preview', 'note.c'],
        ['note.b', 'note.a', 'note.preview', 'note.c'],
        { titleProperty: '', textPreviewProperty: 'note.preview' }
      )
    ).toBe('reorder');
  });
});

describe('applyMovedMtimes', () => {
  // The key order is the previous render's entry order, which the next orderUnchanged check walks
  it('updates moved mtimes in place, keeping every key where it was', () => {
    const lastMtimes = new Map([
      ['a.md', 1],
      ['b.md', 2],
      ['c.md', 3],
    ]);
    applyMovedMtimes(new Map([['b.md', 20]]), lastMtimes);
    expect(Array.from(lastMtimes.entries())).toEqual([
      ['a.md', 1],
      ['b.md', 20],
      ['c.md', 3],
    ]);
  });

  it('leaves the map as it was when nothing moved', () => {
    const lastMtimes = new Map([['a.md', 1]]);
    applyMovedMtimes(new Map(), lastMtimes);
    expect(Array.from(lastMtimes.entries())).toEqual([['a.md', 1]]);
  });

  it('keeps the next update unchanged once the moved mtimes are written back', () => {
    const lastMtimes = new Map([
      ['a.md', 1],
      ['b.md', 2],
    ]);
    const entries = [makeEntry('a.md', 1), makeEntry('b.md', 5)];
    applyMovedMtimes(
      detectEntryChanges(entries, lastMtimes).movedMtimes,
      lastMtimes
    );
    const next = detectEntryChanges(entries, lastMtimes);
    expect(next.changedPaths.size).toBe(0);
    expect(next.orderUnchanged).toBe(true);
  });
});

describe('commitMtimes', () => {
  it('refills the map in allEntries order', () => {
    const lastMtimes = new Map([
      ['stale.md', 0],
      ['b.md', 1],
    ]);
    commitMtimes(
      [makeEntry('b.md', 2), makeEntry('a.md', 3), makeEntry('c.md', 4)],
      lastMtimes
    );
    expect(Array.from(lastMtimes.keys())).toEqual(['b.md', 'a.md', 'c.md']);
    expect(Array.from(lastMtimes.values())).toEqual([2, 3, 4]);
  });
});

describe('applyCustomClasses', () => {
  it('applies new classes', () => {
    const el = document.createElement('div');
    applyCustomClasses(el, 'alpha, beta');
    expect(el.classList.contains('alpha')).toBe(true);
    expect(el.classList.contains('beta')).toBe(true);
  });

  it('removes dropped classes when the list changes', () => {
    const el = document.createElement('div');
    applyCustomClasses(el, 'alpha, beta');
    applyCustomClasses(el, 'beta');
    expect(el.classList.contains('alpha')).toBe(false);
    expect(el.classList.contains('beta')).toBe(true);
  });

  it('leaves the element untouched when unchanged', () => {
    const el = document.createElement('div');
    applyCustomClasses(el, 'alpha');
    const before = el.className;
    applyCustomClasses(el, 'alpha');
    expect(el.className).toBe(before);
  });

  it('handles empty input without touching the DOM', () => {
    const el = document.createElement('div');
    applyCustomClasses(el, '');
    expect(el.className).toBe('');
  });

  // classList.add throws InvalidCharacterError on a token with whitespace, and
  // the caller is an un-awaited async IIFE — a throw aborts the render before
  // it starts and leaves the view permanently blank. jsdom throws identically, so
  // a value that splits wrong here is a value that blanks the view in Obsidian.
  it.each([
    ['spaces', 'wide cards'],
    ['commas', 'wide,cards'],
    ['both', 'wide, cards  extra'],
  ])('splits a %s separated value into usable tokens', (_label, value) => {
    const el = document.createElement('div');

    expect(() => applyCustomClasses(el, value)).not.toThrow();

    expect(el.classList.contains('wide')).toBe(true);
    expect(el.classList.contains('cards')).toBe(true);
  });
});

describe('releaseCustomClasses', () => {
  it('releases every token of a space-separated value', () => {
    const el = document.createElement('div');
    el.className = 'bases-view';
    applyCustomClasses(el, 'wide cards');

    releaseCustomClasses(el);

    expect(el.className).toBe('bases-view');
  });

  // .bases-view outlives the view and Obsidian hands it to whatever view type
  // renders next, so a leftover class keeps restyling a native Table.
  it('releases the applied classes and leaves foreign ones alone', () => {
    const el = document.createElement('div');
    el.className = 'bases-view';
    applyCustomClasses(el, 'alpha, beta');

    releaseCustomClasses(el);

    expect(el.className).toBe('bases-view');
  });

  it('re-applies after a release rather than treating the list as unchanged', () => {
    const el = document.createElement('div');
    applyCustomClasses(el, 'alpha');
    releaseCustomClasses(el);

    applyCustomClasses(el, 'alpha');

    expect(el.classList.contains('alpha')).toBe(true);
  });

  it('is a no-op on an element that was never written to', () => {
    const el = document.createElement('div');
    el.className = 'bases-view';

    releaseCustomClasses(el);

    expect(el.className).toBe('bases-view');
  });
});

describe('scheduleLateConfigRechecks', () => {
  it('retriggers only when the property order actually changed', () => {
    vi.useFakeTimers();
    const owner = {};
    const onStale = vi.fn();
    let props = ['a', 'b'];
    scheduleLateConfigRechecks(
      owner,
      () => props,
      JSON.stringify(['a', 'b']),
      onStale
    );
    vi.advanceTimersByTime(100);
    expect(onStale).not.toHaveBeenCalled();
    props = ['b', 'a'];
    vi.advanceTimersByTime(150);
    expect(onStale).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(250);
    expect(onStale).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('stays silent across all three checkpoints when order is stable', () => {
    vi.useFakeTimers();
    const owner = {};
    const onStale = vi.fn();
    scheduleLateConfigRechecks(
      owner,
      () => ['a'],
      JSON.stringify(['a']),
      onStale
    );
    vi.advanceTimersByTime(600);
    expect(onStale).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('cancels the previous trio when scheduling a new one for the same owner', () => {
    vi.useFakeTimers();
    const owner = {};
    const onStale = vi.fn();
    // First trio would fire at 500ms if left pending.
    scheduleLateConfigRechecks(
      owner,
      () => ['b'],
      JSON.stringify(['a']),
      onStale
    );
    // Re-scheduled for the same owner before the first trio's earliest checkpoint.
    scheduleLateConfigRechecks(
      owner,
      () => ['a'],
      JSON.stringify(['a']),
      onStale
    );
    vi.advanceTimersByTime(600);
    // The stale first trio never fires — only the second, stable-order trio ran.
    expect(onStale).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('does not cancel a different owner’s pending trio', () => {
    vi.useFakeTimers();
    const ownerA = {};
    const ownerB = {};
    const onStaleA = vi.fn();
    const onStaleB = vi.fn();
    scheduleLateConfigRechecks(
      ownerA,
      () => ['changed'],
      JSON.stringify(['a']),
      onStaleA
    );
    scheduleLateConfigRechecks(
      ownerB,
      () => ['changed'],
      JSON.stringify(['a']),
      onStaleB
    );
    vi.advanceTimersByTime(100);
    expect(onStaleA).toHaveBeenCalledTimes(1);
    expect(onStaleB).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('cancelLateConfigRechecks stops a pending trio from firing', () => {
    vi.useFakeTimers();
    const owner = {};
    const onStale = vi.fn();
    scheduleLateConfigRechecks(
      owner,
      () => ['changed'],
      JSON.stringify(['a']),
      onStale
    );
    cancelLateConfigRechecks(owner);
    vi.advanceTimersByTime(600);
    expect(onStale).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('cancelLateConfigRechecks is a no-op for an owner with nothing pending', () => {
    expect(() => cancelLateConfigRechecks({})).not.toThrow();
  });
});

describe('CSS_ONLY_SETTINGS_KEYS — color table coverage', () => {
  // An omission here would silently route a color setting through a full
  // render instead of the CSS-only fast path.
  it('includes every key, customKey and propertyKey from the color settings table', () => {
    for (const setting of [...VIEW_COLOR_SETTINGS, VIEW_BACKGROUND_SETTING]) {
      expect(CSS_ONLY_SETTINGS_KEYS.has(setting.key)).toBe(true);
      if (setting.customKey) {
        expect(CSS_ONLY_SETTINGS_KEYS.has(setting.customKey)).toBe(true);
      }
      if (setting.propertyKey) {
        expect(CSS_ONLY_SETTINGS_KEYS.has(setting.propertyKey)).toBe(true);
      }
    }
  });
});

describe('showShadowOnHoverOnly — CSS fast path', () => {
  // The container class alone repaints every card's shadow; a full render would clear the caches and scroll a view past its first batch back to the top
  it('is CSS-only and leaves the settings hash alone', () => {
    expect(CSS_ONLY_SETTINGS_KEYS.has('showShadowOnHoverOnly')).toBe(true);
    const before = computeRenderHashes(
      makeParams({
        settings: makeSettings({ showShadowOnHoverOnly: false }),
      })
    );
    const after = computeRenderHashes(
      makeParams({
        settings: makeSettings({ showShadowOnHoverOnly: true }),
      })
    );
    expect(after.settingsHash).toBe(before.settingsHash);
  });
});

describe('embeddedHeight — render path', () => {
  // Its cap is only a CSS variable, but it resizes the pane, which Masonry's virtual scroll and Grid's content-visibility gating both read
  it('stays off the CSS-only fast path and moves the settings hash', () => {
    expect(CSS_ONLY_SETTINGS_KEYS.has('embeddedHeight')).toBe(false);
    const before = computeRenderHashes(
      makeParams({ settings: makeSettings({ embeddedHeight: 800 }) })
    );
    const after = computeRenderHashes(
      makeParams({ settings: makeSettings({ embeddedHeight: 400 }) })
    );
    expect(after.settingsHash).not.toBe(before.settingsHash);
  });
});

describe('RENDER_INERT_PLUGIN_KEYS', () => {
  it.each([
    'fullScreen',
    'disableSidebarSwipe',
    'revealInNotebookNavigator',
    'openRandomFileInNewTab',
    'folderCommands',
  ])('pins %s as render-inert', (key) => {
    expect(RENDER_INERT_PLUGIN_KEYS.has(key)).toBe(true);
  });

  it('changing a render-inert plugin key changes no hash', () => {
    const before = computeRenderHashes(makeParams());
    const after = computeRenderHashes(
      makeParams({
        settings: makeSettings({
          fullScreen: true,
          disableSidebarSwipe: false,
          folderCommands: false,
        }),
      })
    );
    expect(after).toEqual(before);
  });
});

describe('anyChangeIsCssOnly / anyChangeIsRenderedDisplay', () => {
  it('tells a CSS-only display key from a rendered one', () => {
    expect(anyChangeIsCssOnly(new Set(['dimImagesInDarkMode'] as const))).toBe(
      true
    );
    expect(
      anyChangeIsRenderedDisplay(new Set(['dimImagesInDarkMode'] as const))
    ).toBe(false);
    expect(
      anyChangeIsCssOnly(new Set(['omitFirstLineInTextPreview'] as const))
    ).toBe(false);
    expect(
      anyChangeIsRenderedDisplay(
        new Set(['omitFirstLineInTextPreview'] as const)
      )
    ).toBe(true);
  });

  it('answers false for a plugin key that is no display setting', () => {
    const keys = new Set([
      'openFilesFromTitle',
      'matchTimestampToSortOrder',
    ] as const);
    expect(anyChangeIsCssOnly(keys)).toBe(false);
    expect(anyChangeIsRenderedDisplay(keys)).toBe(false);
  });

  // Truncation clips a value without changing its natural width, so a toggle redraws no card
  it('keeps Truncate long properties CSS-only', () => {
    const keys = new Set(['truncateLongProperties'] as const);
    expect(anyChangeIsCssOnly(keys)).toBe(true);
    expect(anyChangeIsRenderedDisplay(keys)).toBe(false);
  });

  it('answers for a change set that mixes the two', () => {
    const keys = new Set([
      'dimImagesInDarkMode',
      'omitFirstLineInTextPreview',
    ] as const);
    expect(anyChangeIsCssOnly(keys)).toBe(true);
    expect(anyChangeIsRenderedDisplay(keys)).toBe(true);
  });
});
