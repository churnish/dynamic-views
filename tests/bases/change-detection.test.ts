import { describe, it, expect, vi } from 'vitest';
import type { BasesEntry, TFile } from 'obsidian';
import type { PluginSettings, ResolvedSettings } from '../../src/types';
import {
  computeRenderHashes,
  detectEntryChanges,
  commitMtimes,
  applyCustomClasses,
  releaseCustomClasses,
  scheduleLateConfigRechecks,
  cancelLateConfigRechecks,
  CSS_ONLY_SETTINGS_KEYS,
  CSS_ONLY_PLUGIN_KEYS,
  RENDERED_DISPLAY_KEYS,
  RENDER_INERT_PLUGIN_KEYS,
  WIDTH_AFFECTING_PLUGIN_KEYS,
  anyChangeAffectsWidths,
  anyChangeIsCssOnly,
  anyChangeIsRenderedDisplay,
  anyCssOnlyChangeAffectsWidths,
} from '../../src/bases/change-detection';
import { DISPLAY_SETTINGS, DISPLAY_SETTING_KEYS } from '../../src/constants';
import {
  VIEW_BACKGROUND_SETTING,
  VIEW_COLOR_SETTINGS,
} from '../../src/core/view-colors';

function makeEntry(path: string, mtime: number): BasesEntry {
  return { file: { path, stat: { mtime } } } as BasesEntry;
}

function makeFile(path: string): TFile {
  return { path } as TFile;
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
    collapsedGroups: new Set<string>(),
    isShuffled: false,
    shuffleOrder: [] as TFile[],
    orderingKey: 'name:ASC',
    propertyLabels: 'note.a\u0001a\0note.b\u0001b',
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

  it('renaming a shown property moves both settings hashes', () => {
    const before = computeRenderHashes(makeParams());
    const after = computeRenderHashes(
      makeParams({ propertyLabels: 'note.a\u0001Renamed\0note.b\u0001b' })
    );
    expect(after.settingsHash).not.toBe(before.settingsHash);
    expect(after.settingsHashExcludingOrder).not.toBe(
      before.settingsHashExcludingOrder
    );
    expect(after.propertySetHash).toBe(before.propertySetHash);
  });

  it('changing a CSS-only settings key changes no hash', () => {
    const before = computeRenderHashes(makeParams());
    const after = computeRenderHashes(
      makeParams({ settings: makeSettings({ textPreviewLines: 9 }) })
    );
    expect(after).toEqual(before);
  });

  // The title is a stored property name now, not a position — so it moves BOTH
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
    expect(after.propertySetHash).toBe(before.propertySetHash);
  });

  // The one thing settingsHashExcludingOrder still omits: a pure reorder must
  // leave it untouched or updatePropertyOrder never runs.
  it('a property reorder leaves settingsHashExcludingOrder untouched', () => {
    const before = computeRenderHashes(makeParams());
    const after = computeRenderHashes(
      makeParams({ visibleProperties: ['note.b', 'note.a'] })
    );
    expect(after.settingsHash).not.toBe(before.settingsHash);
    expect(after.settingsHashExcludingOrder).toBe(
      before.settingsHashExcludingOrder
    );
  });

  it('collapse-set changes affect only renderHash', () => {
    const before = computeRenderHashes(makeParams());
    const after = computeRenderHashes(
      makeParams({ collapsedGroups: new Set(['Group A']) })
    );
    expect(after.renderHash).not.toBe(before.renderHash);
    expect(after.settingsHash).toBe(before.settingsHash);
    expect(after.propertySetHash).toBe(before.propertySetHash);
    expect(after.settingsHashExcludingOrder).toBe(
      before.settingsHashExcludingOrder
    );
  });

  it('shuffle-order changes affect only renderHash', () => {
    const before = computeRenderHashes(makeParams());
    const after = computeRenderHashes(
      makeParams({
        isShuffled: true,
        shuffleOrder: [makeFile('b.md'), makeFile('a.md')],
      })
    );
    expect(after.renderHash).not.toBe(before.renderHash);
    expect(after.settingsHash).toBe(before.settingsHash);
    expect(after.propertySetHash).toBe(before.propertySetHash);
    expect(after.settingsHashExcludingOrder).toBe(
      before.settingsHashExcludingOrder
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

  it('group order changes vary renderHash but no other hash', () => {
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
    'a %s change moves renderHash and leaves settingsHash equal',
    (key) => {
      const before = computeRenderHashes(
        makeParams({ settings: displaySettings() })
      );
      const after = computeRenderHashes(
        makeParams({ settings: displaySettings({ [key]: changedValue(key) }) })
      );
      expect(after.renderHash).not.toBe(before.renderHash);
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

describe('computeRenderHashes — colour property mode', () => {
  /** Both hashes must move: the views gate isPropertyReorderOnly on the second. */
  function expectBothHashesDiffer(
    before: Record<string, unknown>,
    after: Record<string, unknown>
  ): void {
    const a = computeRenderHashes(
      makeParams({ settings: makeSettings(before) })
    );
    const b = computeRenderHashes(
      makeParams({ settings: makeSettings(after) })
    );
    expect(b.settingsHash).not.toBe(a.settingsHash);
    expect(b.settingsHashExcludingOrder).not.toBe(a.settingsHashExcludingOrder);
  }

  it('entering property mode moves both hashes', () => {
    expectBothHashesDiffer(
      { titleColor: 'accent', titleColorProperty: 'note.swatch' },
      { titleColor: 'property', titleColorProperty: 'note.swatch' }
    );
  });

  it('leaving property mode moves both hashes', () => {
    expectBothHashesDiffer(
      { titleColor: 'property', titleColorProperty: 'note.swatch' },
      { titleColor: 'accent', titleColorProperty: 'note.swatch' }
    );
  });

  it('re-pointing the property moves both hashes', () => {
    expectBothHashesDiffer(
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

  it('clearing the property moves both hashes', () => {
    expectBothHashesDiffer(
      { cardShadowColor: 'property', cardShadowColorProperty: 'note.swatch' },
      { cardShadowColor: 'property', cardShadowColorProperty: '' }
    );
  });

  it('an unrelated colour edit moves no hash', () => {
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
  // renderHash used to embed a path:mtime segment per entry, duplicating work
  // detectEntryChanges already did. These pin the split.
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
  // the caller is an un-awaited async IIFE — the throw aborted the render before
  // it started and left the view permanently blank. jsdom throws identically, so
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

describe('CSS_ONLY_SETTINGS_KEYS — colour table coverage', () => {
  // An omission here would silently route a colour setting through a full
  // render instead of the CSS-only fast path.
  it('includes every key, customKey and propertyKey from the colour settings table', () => {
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

describe('RENDER_INERT_PLUGIN_KEYS', () => {
  it.each([
    'fullScreen',
    'preventSidebarSwipe',
    'revealInNotebookNavigator',
    'openRandomInNewTab',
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
          preventSidebarSwipe: false,
          folderCommands: false,
        }),
      })
    );
    expect(after).toEqual(before);
  });
});

// The persistent width cache holds widths measured from property text, so only a
// key that changes that text may reset it — any other re-render reuses them
describe('WIDTH_AFFECTING_PLUGIN_KEYS', () => {
  it.each<keyof PluginSettings>([
    'smartTimestamp',
    'createdTimeProperty',
    'modifiedTimeProperty',
  ])('counts %s as changing measured property text', (key) => {
    expect(WIDTH_AFFECTING_PLUGIN_KEYS.has(key)).toBe(true);
    expect(anyChangeAffectsWidths(new Set([key]))).toBe(true);
  });

  it('leaves a render-affecting key that prints no property text out', () => {
    expect(anyChangeAffectsWidths(new Set(['openOnTitle'] as const))).toBe(
      false
    );
  });

  it('answers for a change set that mixes the two', () => {
    expect(
      anyChangeAffectsWidths(
        new Set(['openOnTitle', 'smartTimestamp'] as const)
      )
    ).toBe(true);
  });

  // Every one of these changes the text a property row prints, or whether a row prints at all
  it.each<keyof PluginSettings>([
    'listSeparator',
    'hideMissingProperties',
    'hideEmptyProperties',
    'dateFormat',
    'timeFormat',
    'datetimeFormat',
    'timestampRecentShort',
    'timestampPastShort',
    'tagStyle',
  ])('counts the display key %s as changing measured property text', (key) => {
    expect(WIDTH_AFFECTING_PLUGIN_KEYS.has(key)).toBe(true);
    expect(anyChangeAffectsWidths(new Set([key]))).toBe(true);
  });
});

describe('anyCssOnlyChangeAffectsWidths', () => {
  it.each<keyof PluginSettings>(['tagStyle'])(
    'is true for the CSS-only width-affecting key %s',
    (key) => {
      expect(anyCssOnlyChangeAffectsWidths(new Set([key]))).toBe(true);
    }
  );

  // listSeparator is width-affecting but rendered, not CSS-only; posterOverlayBlur is CSS-only but does not affect widths; openOnTitle is neither.
  it.each<keyof PluginSettings>([
    'listSeparator',
    'posterOverlayBlur',
    'openOnTitle',
  ])('is false for %s', (key) => {
    expect(anyCssOnlyChangeAffectsWidths(new Set([key]))).toBe(false);
  });
});

describe('anyChangeIsCssOnly / anyChangeIsRenderedDisplay', () => {
  it('tells a CSS-only display key from a rendered one', () => {
    expect(anyChangeIsCssOnly(new Set(['posterOverlayBlur'] as const))).toBe(
      true
    );
    expect(
      anyChangeIsRenderedDisplay(new Set(['posterOverlayBlur'] as const))
    ).toBe(false);
    expect(anyChangeIsCssOnly(new Set(['omitFirstLine'] as const))).toBe(false);
    expect(
      anyChangeIsRenderedDisplay(new Set(['omitFirstLine'] as const))
    ).toBe(true);
  });

  it('answers false for a plugin key that is no display setting', () => {
    const keys = new Set(['openOnTitle', 'smartTimestamp'] as const);
    expect(anyChangeIsCssOnly(keys)).toBe(false);
    expect(anyChangeIsRenderedDisplay(keys)).toBe(false);
  });

  // Truncation clips a value without changing its natural width, which is what pairs are measured from — so a toggle redraws no card and re-measures no pair
  it('keeps Truncate long properties CSS-only and out of the width keys', () => {
    const keys = new Set(['truncatePropertyValues'] as const);
    expect(anyChangeIsCssOnly(keys)).toBe(true);
    expect(anyChangeIsRenderedDisplay(keys)).toBe(false);
    expect(anyChangeAffectsWidths(keys)).toBe(false);
    expect(anyCssOnlyChangeAffectsWidths(keys)).toBe(false);
  });

  it('answers for a change set that mixes the two', () => {
    const keys = new Set(['posterOverlayBlur', 'omitFirstLine'] as const);
    expect(anyChangeIsCssOnly(keys)).toBe(true);
    expect(anyChangeIsRenderedDisplay(keys)).toBe(true);
  });
});
