/**
 * Tests for the stale-config fallback scoping in card-view-shared.ts.
 *
 * staleConfigFallback and recordRenderedSettings are protected but touch only
 * three instance fields, so they are invoked off the prototype with a minimal
 * stub as `this` — the same pattern proportional-layout.test.ts uses.
 *
 * These drive the shipped methods rather than a replica: deleting the config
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

// The store's own round trip is covered in tests/core/group-fold-store.test.ts;
// here the question is only which key and which folds the commands hand it.
const saveGroupFolds = vi.hoisted(() => vi.fn());
vi.mock('../../src/core/group-fold-store', () => ({
  saveGroupFolds,
  loadGroupFolds: vi.fn(() => []),
}));

// ---------------------------------------------------------------------------
// Prototype access + stub
// ---------------------------------------------------------------------------

interface FallbackStub {
  config: object | null;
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
    config: CONFIG_A,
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
    const s = stub({ lastRenderedSettings: BACKDROP });
    expect(staleConfigFallback.call(s)).toBe(BACKDROP);
  });

  // Config identity is the sole discriminator, standalone and embedded alike:
  // `controller.query.views` holds one object per view and a switch swaps which
  // one `config` points at.
  it('drops the fallback after a switch to another view of the same base', () => {
    const s = stub({
      config: CONFIG_B,
      lastRenderedConfig: CONFIG_A,
      lastRenderedSettings: BACKDROP,
    });
    expect(staleConfigFallback.call(s)).toBeUndefined();
  });

  it('drops the fallback on the first render, before any config is recorded', () => {
    const s = stub({
      lastRenderedConfig: null,
      lastRenderedSettings: BACKDROP,
    });
    expect(staleConfigFallback.call(s)).toBeUndefined();
  });

  it('returns undefined rather than null when nothing has rendered yet', () => {
    expect(staleConfigFallback.call(stub())).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// recordRenderedSettings — the paired write the scoping depends on
// ---------------------------------------------------------------------------

describe('recordRenderedSettings', () => {
  it('records the settings and the view they were resolved for together', () => {
    const s = stub({ config: CONFIG_B });
    recordRenderedSettings.call(s, BACKDROP);
    expect(s.lastRenderedSettings).toBe(BACKDROP);
    expect(s.lastRenderedConfig).toBe(CONFIG_B);
  });

  it('makes the fallback available to the very next render of that view', () => {
    const s = stub();
    recordRenderedSettings.call(s, BACKDROP);
    expect(staleConfigFallback.call(s)).toBe(BACKDROP);
  });

  it('withholds the fallback once the config moves on, then restores it after the next record', () => {
    const s = stub();
    recordRenderedSettings.call(s, BACKDROP);

    // Switch to the other view of the same base: the instance is reused and config swapped
    s.config = CONFIG_B;
    expect(staleConfigFallback.call(s)).toBeUndefined();

    recordRenderedSettings.call(s, THUMBNAIL);
    expect(staleConfigFallback.call(s)).toBe(THUMBNAIL);
  });
});

// ---------------------------------------------------------------------------
// Fold-store consumers — the commands that persist folds
// ---------------------------------------------------------------------------

/** Two groups whose keys survive serializeGroupKey unchanged. */
function groupedData() {
  return [
    { hasKey: () => true, key: 'Alpha', entries: [] },
    { hasKey: () => true, key: 'Beta', entries: [] },
  ];
}

/**
 * Built on the real prototype so the getter under test — baseFilePath — runs
 * rather than being stubbed out. It reads `config.query.file`, never the owning
 * leaf's file, so an embed keys its folds to the same `.base` its standalone view
 * does; a config with no file (a ```base block) would key on undefined and the
 * store would no-op.
 */
function commandStub() {
  const file = new TFile();
  file.path = 'Bases/Cards.base';
  return Object.assign(Object.create(CardViewShared.prototype), {
    isEmbedded: true,
    _resolvedFile: null,
    config: { name: 'Grid', query: { file } },
    app: {},
    data: { groupedData: groupedData() },
    collapsedGroups: new Set<string>(),
    renderState: { lastRenderHash: 'stale' },
    onDataUpdated: vi.fn(),
  });
}

describe('fold and unfold commands', () => {
  beforeEach(() => saveGroupFolds.mockClear());

  it('persists every group under the base file path and view name', () => {
    const view = commandStub();

    CardViewShared.prototype.foldAllGroups.call(view);

    expect(saveGroupFolds).toHaveBeenCalledWith(
      view.app,
      'Bases/Cards.base',
      'Grid',
      ['Alpha', 'Beta']
    );
    // The fold count feeds the end indicator and the render hash, so a stale hash
    // would skip the re-render the fold needs
    expect(view.renderState.lastRenderHash).toBe('');
    expect(view.onDataUpdated).toHaveBeenCalled();
  });

  it('clears the persisted folds under the same key', () => {
    const view = commandStub();
    view.collapsedGroups = new Set(['Alpha']);

    CardViewShared.prototype.unfoldAllGroups.call(view);

    expect(saveGroupFolds).toHaveBeenCalledWith(
      view.app,
      'Bases/Cards.base',
      'Grid',
      []
    );
    expect(view.collapsedGroups.size).toBe(0);
    expect(view.onDataUpdated).toHaveBeenCalled();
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

// ---------------------------------------------------------------------------
// isUninitializedView — the render-side answer to "does this view need seeding"
// ---------------------------------------------------------------------------

/**
 * Asking the `.base` file instead costs a visible flash. A new Bases view is always
 * created as `type: table`, and the user's switch to Grid or Masonry reaches disk
 * only after Obsidian's save debounce — until then cleanUpBaseFile's type filter
 * skips it. Measured at 2058ms of titleless cards, `file.name` rendering as a
 * property row.
 */
describe('isUninitializedView', () => {
  const isUninitializedView = (
    CardViewShared.prototype as unknown as {
      isUninitializedView: (this: { config: unknown }) => boolean;
    }
  ).isUninitializedView;

  /** `query.file` is what getConfigBaseFile reads; omit it for the code-block case. */
  const cfgStub = (values: Record<string, unknown>, withFile = true) => ({
    config: {
      get: (k: string) => values[k],
      query: withFile ? { file: new TFile() } : {},
    },
  });

  it('treats a view with neither marker as needing the seed', () => {
    expect(isUninitializedView.call(cfgStub({}))).toBe(true);
  });

  it('treats an explicit newView: true as needing the seed', () => {
    expect(isUninitializedView.call(cfgStub({ newView: true }))).toBe(true);
  });

  it('leaves an initialized view alone', () => {
    expect(isUninitializedView.call(cfgStub({ newView: false }))).toBe(false);
  });

  // The C1 guarantee at the render layer: a view written before `newView` existed
  // carries the retired id, and re-seeding it would overwrite a cleared title.
  it('leaves a view carrying the retired id alone', () => {
    expect(isUninitializedView.call(cfgStub({ id: 'oebzbo Masonry' }))).toBe(
      false
    );
  });

  // A ```base code block has no file to persist a marker into, so it would read
  // as new on every render and re-seed forever.
  it('leaves a code-block view alone, having nowhere to record the marker', () => {
    expect(isUninitializedView.call(cfgStub({}, false))).toBe(false);
  });
});
