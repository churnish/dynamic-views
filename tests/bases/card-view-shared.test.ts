/**
 * Tests for the stale-config fallback scoping in card-view-shared.ts.
 *
 * staleConfigFallback and recordRenderedSettings are protected but touch only
 * three instance fields, so they are invoked off the prototype with a minimal
 * stub as `this` — the same pattern proportional-layout.test.ts uses.
 *
 * These drive the shipped methods rather than a replica: deleting the view-id
 * comparison, or splitting the paired write, fails them.
 */

import { describe, it, expect, vi } from 'vitest';
import type { Mock } from 'vitest';
import { TFile } from 'obsidian';
import { CardViewShared } from '../../src/bases/card-view-shared';
import type { ResolvedSettings } from '../../src/types';

// syncEmbedScrollFade's contract is when it builds and releases a controller, not
// what the controller does — the real one needs a laid-out scroller jsdom cannot give.
const createEmbedScrollFade = vi.hoisted(() => vi.fn());
vi.mock('../../src/core/embed-scroll-fade', () => ({ createEmbedScrollFade }));

// ---------------------------------------------------------------------------
// Prototype access + stub
// ---------------------------------------------------------------------------

interface FallbackStub {
  viewId: string | null;
  config: object | null;
  lastRenderedViewId: string | null;
  lastRenderedConfig: unknown;
  lastRenderedSettings: ResolvedSettings | null;
}

/** Stand-ins for the per-view Bases config objects; only identity matters. */
const CONFIG_A = { view: 'a' };
const CONFIG_B = { view: 'b' };

const proto = CardViewShared.prototype as unknown as {
  staleConfigFallback: (this: FallbackStub) => ResolvedSettings | undefined;
  recordRenderedSettings: (this: FallbackStub, s: ResolvedSettings) => void;
};
const staleConfigFallback = proto.staleConfigFallback;
const recordRenderedSettings = proto.recordRenderedSettings;

/** Only the two fields the guard reads matter; the rest of ResolvedSettings is irrelevant here. */
const BACKDROP = {
  imageFormat: 'backdrop',
  propertyNames: 'above',
} as unknown as ResolvedSettings;
const THUMBNAIL = {
  imageFormat: 'thumbnail',
  propertyNames: 'inline',
} as unknown as ResolvedSettings;

function stub(overrides: Partial<FallbackStub> = {}): FallbackStub {
  return {
    viewId: null,
    config: CONFIG_A,
    lastRenderedViewId: null,
    lastRenderedConfig: CONFIG_A,
    lastRenderedSettings: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// staleConfigFallback
// ---------------------------------------------------------------------------

describe('staleConfigFallback', () => {
  it('passes the fallback through for a repeat render of the same view', () => {
    const s = stub({
      viewId: '50ddae-Grid',
      lastRenderedViewId: '50ddae-Grid',
      lastRenderedSettings: BACKDROP,
    });
    expect(staleConfigFallback.call(s)).toBe(BACKDROP);
  });

  it('drops the fallback after a switch to another view of the same base', () => {
    const s = stub({
      viewId: '50ddae-Grid',
      lastRenderedViewId: 'xiwhsx-Grid 2',
      lastRenderedSettings: BACKDROP,
    });
    expect(staleConfigFallback.call(s)).toBeUndefined();
  });

  it('drops the fallback on the first render, before any view id is recorded', () => {
    const s = stub({ viewId: '50ddae-Grid', lastRenderedSettings: BACKDROP });
    expect(staleConfigFallback.call(s)).toBeUndefined();
  });

  it('keeps the fallback in an embed when the config object is the same view', () => {
    // Embedded bases never resolve a viewId, so config identity carries the check.
    const s = stub({ lastRenderedSettings: BACKDROP });
    expect(staleConfigFallback.call(s)).toBe(BACKDROP);
  });

  it('drops the fallback in an embed when the config object changed', () => {
    // Both ids null — only config identity can tell these two views apart.
    const s = stub({
      config: CONFIG_B,
      lastRenderedConfig: CONFIG_A,
      lastRenderedSettings: BACKDROP,
    });
    expect(staleConfigFallback.call(s)).toBeUndefined();
  });

  it('returns undefined rather than null when nothing has rendered yet', () => {
    const s = stub({
      viewId: '50ddae-Grid',
      lastRenderedViewId: '50ddae-Grid',
    });
    expect(staleConfigFallback.call(s)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// recordRenderedSettings — the paired write the scoping depends on
// ---------------------------------------------------------------------------

describe('recordRenderedSettings', () => {
  it('records the settings and the view they were resolved for together', () => {
    const s = stub({ viewId: '50ddae-Grid' });
    recordRenderedSettings.call(s, BACKDROP);
    expect(s.lastRenderedSettings).toBe(BACKDROP);
    expect(s.lastRenderedViewId).toBe('50ddae-Grid');
  });

  it('makes the fallback available to the very next render of that view', () => {
    const s = stub({ viewId: '50ddae-Grid' });
    recordRenderedSettings.call(s, BACKDROP);
    expect(staleConfigFallback.call(s)).toBe(BACKDROP);
  });

  it('withholds the fallback once the view id moves on, then restores it after the next record', () => {
    const s = stub({ viewId: '50ddae-Grid' });
    recordRenderedSettings.call(s, BACKDROP);

    // Switch to the other view of the same base: config is swapped and viewId refreshed
    s.viewId = 'xiwhsx-Grid 2';
    s.config = CONFIG_B;
    expect(staleConfigFallback.call(s)).toBeUndefined();

    recordRenderedSettings.call(s, THUMBNAIL);
    expect(staleConfigFallback.call(s)).toBe(THUMBNAIL);
  });
});

// ---------------------------------------------------------------------------
// basesStateKey — collapse state shared between a base view and its embeds
// ---------------------------------------------------------------------------

interface StateKeyStub {
  viewId: string | null;
  isEmbedded: boolean;
  config: { name?: string; get?: (k: string) => unknown } | null;
  currentFile: { path: string } | null;
}

const keyDescriptor = Object.getOwnPropertyDescriptor(
  CardViewShared.prototype,
  'basesStateKey'
);
const basesStateKey = keyDescriptor?.get as (
  this: StateKeyStub
) => string | undefined;

function keyStub(overrides: Partial<StateKeyStub> = {}): StateKeyStub {
  return {
    viewId: null,
    isEmbedded: false,
    config: { name: 'Grid', get: () => undefined },
    currentFile: { path: 'Notes/Host.md' },
    ...overrides,
  };
}

describe('basesStateKey', () => {
  it('uses the assigned view id for a standalone view', () => {
    const key = basesStateKey.call(keyStub({ viewId: 'ab12cd-Grid' }));
    expect(key).toBe('ab12cd-Grid');
  });

  it('persists nothing for a standalone view with no id yet', () => {
    expect(basesStateKey.call(keyStub())).toBeUndefined();
  });

  // The id lives in the same .base YAML the embed parses, so reading it back
  // makes an embed fold in step with the view opened from the file itself
  it('reuses the base file id so an embed shares folds with its own view', () => {
    const key = basesStateKey.call(
      keyStub({
        isEmbedded: true,
        config: {
          name: 'Grid',
          get: (k) => (k === 'id' ? 'ab12cd-Grid' : undefined),
        },
      })
    );
    expect(key).toBe('ab12cd-Grid');
  });

  // A code block has no .base file, so there is no id and nothing to share with
  it('falls back to the host note for an embed with no id', () => {
    const key = basesStateKey.call(keyStub({ isEmbedded: true }));
    expect(key).toBe('embed:Notes/Host.md::Grid');
  });

  it('keeps two id-less embeds in different notes independent', () => {
    const a = basesStateKey.call(keyStub({ isEmbedded: true }));
    const b = basesStateKey.call(
      keyStub({ isEmbedded: true, currentFile: { path: 'Notes/Other.md' } })
    );
    expect(a).not.toBe(b);
  });

  it.each([
    ['no host file', { currentFile: null }],
    ['no view name', { config: { get: () => undefined } }],
  ])('writes nothing rather than half a key when there is %s', (_l, over) => {
    const key = basesStateKey.call(keyStub({ isEmbedded: true, ...over }));
    expect(key).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// State-key consumers — the commands that persist folds
// ---------------------------------------------------------------------------

/** Two groups whose keys survive serializeGroupKey unchanged. */
function groupedData() {
  return [
    { hasKey: () => true, key: 'Alpha', entries: [] },
    { hasKey: () => true, key: 'Beta', entries: [] },
  ];
}

/**
 * Built on the real prototype so the getters under test — basesStateKey, and the
 * plugin lookup it is handed to — run rather than being stubbed out.
 *
 * Embedded with no view id is the case the key has to work hardest for: viewId is
 * null there, so a consumer left on the old `this.viewId` writes under undefined
 * and the fold is silently dropped.
 */
function commandStub(setBasesState: Mock) {
  return Object.assign(Object.create(CardViewShared.prototype), {
    isEmbedded: true,
    viewId: null,
    _resolvedFile: null,
    config: {
      name: 'Grid',
      get: (k: string) => (k === 'id' ? 'ab12cd-Grid' : undefined),
    },
    app: {
      plugins: {
        plugins: { 'dynamic-views': { persistenceManager: { setBasesState } } },
      },
    },
    data: { groupedData: groupedData() },
    collapsedGroups: new Set<string>(),
    renderState: { lastRenderHash: 'stale' },
    onDataUpdated: vi.fn(),
  });
}

// The per-view collapse toggle and the latch that loads folds back read the same
// key, but both live on the view subclasses and stay uncovered here.
describe('fold and unfold commands', () => {
  it('persists every group under the shared key rather than the null view id', () => {
    const setBasesState = vi.fn();
    const view = commandStub(setBasesState);

    CardViewShared.prototype.foldAllGroups.call(view);

    expect(setBasesState).toHaveBeenCalledWith('ab12cd-Grid', {
      collapsedGroups: ['Alpha', 'Beta'],
    });
  });

  it('clears the persisted folds under the same key', () => {
    const setBasesState = vi.fn();
    const view = commandStub(setBasesState);
    view.collapsedGroups = new Set(['Alpha']);

    CardViewShared.prototype.unfoldAllGroups.call(view);

    expect(setBasesState).toHaveBeenCalledWith('ab12cd-Grid', {
      collapsedGroups: [],
    });
    expect(view.collapsedGroups.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// normalizeEmbeddedHeightLocal — which configs the writer may reach
// ---------------------------------------------------------------------------

interface HeightStub {
  isEmbedded: boolean;
  config: {
    get: (k: string) => unknown;
    set: Mock;
    query?: { file?: unknown };
  };
}

const normalizeEmbeddedHeightLocal = (
  CardViewShared.prototype as unknown as {
    normalizeEmbeddedHeightLocal: (this: HeightStub) => void;
  }
).normalizeEmbeddedHeightLocal;

/** A numeric cap is the only value the settings field cannot render, so it is the only input that asks for a write. */
function heightStub(
  isEmbedded: boolean,
  query?: { file?: unknown }
): HeightStub {
  return {
    isEmbedded,
    config: {
      get: (k) => (k === 'embeddedHeight' ? 300 : undefined),
      set: vi.fn(),
      query,
    },
  };
}

describe('normalizeEmbeddedHeightLocal', () => {
  // cleanUpBaseFile already repairs the file, and a config write here would race
  // its vault.process()
  it('writes nothing for a standalone view', () => {
    const s = heightStub(false, { file: new TFile() });
    normalizeEmbeddedHeightLocal.call(s);
    expect(s.config.set).not.toHaveBeenCalled();
  });

  // A ```base block's config lives in the host note, so config.set would
  // re-serialise the block into a user's Markdown through a CM6 transaction
  it('writes nothing for an embedded code block', () => {
    const s = heightStub(true, {});
    normalizeEmbeddedHeightLocal.call(s);
    expect(s.config.set).not.toHaveBeenCalled();
  });

  it('repairs a wikilink embed, whose config lives in a .base file', () => {
    const s = heightStub(true, { file: new TFile() });
    normalizeEmbeddedHeightLocal.call(s);
    expect(s.config.set).toHaveBeenCalledWith('embeddedHeight', '300');
  });
});

// ---------------------------------------------------------------------------
// syncEmbedScrollFade — when the edge fade exists at all
// ---------------------------------------------------------------------------

const syncEmbedScrollFade = (
  CardViewShared.prototype as unknown as {
    syncEmbedScrollFade: (this: unknown) => void;
  }
).syncEmbedScrollFade;

/** Built on the real prototype so teardownEmbedScrollFade runs rather than being stubbed out. */
function fadeStub(isEmbedded: boolean, embeddedHeight: number) {
  return Object.assign(Object.create(CardViewShared.prototype), {
    isEmbedded,
    scrollEl: document.createElement('div'),
    containerEl: document.createElement('div'),
    lastRenderedSettings: { embeddedHeight } as unknown as ResolvedSettings,
    embedScrollFade: null,
  });
}

describe('syncEmbedScrollFade', () => {
  // A standalone view's scroller is the pane itself, which native Bases leaves
  // unfaded — the fade is an affordance for a capped excerpt only
  it('builds nothing for a standalone view, cap or no cap', () => {
    createEmbedScrollFade.mockClear();
    const view = fadeStub(false, 400);

    syncEmbedScrollFade.call(view);

    expect(createEmbedScrollFade).not.toHaveBeenCalled();
    expect(view.embedScrollFade).toBeNull();
  });

  // Called from scroll setup, which runs on every render
  it('builds one controller for a capped embed and reuses it', () => {
    createEmbedScrollFade.mockClear();
    createEmbedScrollFade.mockReturnValue({
      update: vi.fn(),
      destroy: vi.fn(),
    });
    const view = fadeStub(true, 400);

    syncEmbedScrollFade.call(view);
    syncEmbedScrollFade.call(view);

    expect(createEmbedScrollFade).toHaveBeenCalledTimes(1);
    expect(view.embedScrollFade).not.toBeNull();
  });

  // Cap 0 means "no cap", so the scroller grows to its content and can never
  // overflow — both edges would pin to 0 forever
  it('releases the controller when the cap is lifted', () => {
    createEmbedScrollFade.mockClear();
    const destroy = vi.fn();
    createEmbedScrollFade.mockReturnValue({ update: vi.fn(), destroy });
    const view = fadeStub(true, 400);

    syncEmbedScrollFade.call(view);
    view.lastRenderedSettings = { embeddedHeight: 0 };
    syncEmbedScrollFade.call(view);

    expect(destroy).toHaveBeenCalledTimes(1);
    expect(view.embedScrollFade).toBeNull();
  });
});
