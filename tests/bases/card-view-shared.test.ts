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

import { describe, it, expect, vi, type Mock } from 'vitest';
import { Notice, TFile } from 'obsidian';
import { CardViewShared } from '../../src/bases/card-view-shared';
import { isUninitializedViewConfig } from '../../src/bases/base-file';
import { getCardSpacing } from '../../src/utils/style-settings';
import { sanitizeString } from '../../src/utils/sanitize';
import type { PendingDeleteFocus, ResolvedSettings } from '../../src/types';
import { createBasesConfigStub } from '../helpers/bases-config';

// syncEmbedScrollFade's contract is when it builds and releases a controller, not
// what the controller does — the real one needs a laid-out scroller jsdom cannot give.
const createEmbedScrollFade = vi.hoisted(() => vi.fn());
vi.mock('../../src/core/embed-scroll-fade', () => ({ createEmbedScrollFade }));

// The store's own round trip is covered in tests/core/group-fold-store.test.ts;
// here the question is only which key and which folds the commands hand it.
const saveGroupFolds = vi.hoisted(() => vi.fn());
const loadGroupFolds = vi.hoisted(() => vi.fn(() => [] as string[]));
vi.mock('../../src/core/group-fold-store', () => ({
  saveGroupFolds,
  loadGroupFolds,
}));

// cleanUpForView's contract is the latch — which pass counts as having processed this view — not the YAML rewrite, which tests/bases/cleanup.test.ts drives against the real function.
const cleanUpBaseFile = vi.hoisted(() => vi.fn());
vi.mock('../../src/bases/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/bases/utils')>()),
  cleanUpBaseFile,
}));

// The re-clip pass's contract is which cards it hands the clipper, not the clip
// itself, which needs laid-out text jsdom cannot give.
const clipPosterStaticOverflowBatch = vi.hoisted(() => vi.fn());
vi.mock('../../src/core/poster', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/poster')>()),
  clipPosterStaticOverflowBatch,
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
  propertyNamePosition: 'above',
} as unknown as ResolvedSettings;
const THUMBNAIL = {
  imageFormat: 'thumbnail',
  propertyNamePosition: 'inline',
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

  // Every behavioral case — neither marker, newView true/false, the retired
  // id, and the fileless code-block form — is isUninitializedViewConfig's own
  // to prove (see base-file.ts). This only has to show the render-side method
  // is a pure delegation to it, for an arbitrary config.
  it("delegates to isUninitializedViewConfig with the view's own config", () => {
    const config = createBasesConfigStub({ newView: true });
    expect(isUninitializedView.call({ config })).toBe(
      isUninitializedViewConfig(config as never)
    );
  });
});

// ---------------------------------------------------------------------------
// getCollapseKey — the one place fold keys are sanitized before use
// ---------------------------------------------------------------------------

/**
 * saveGroupFolds (core/group-fold-store.ts) sanitizes again on write, so a raw
 * key here would compare unequal to the sanitized one loadGroupFolds reads
 * back after a reload — silently losing the fold. Sanitizing at this single
 * boundary keeps the Set, the render hash, and the store all in agreement.
 */
describe('getCollapseKey', () => {
  const getCollapseKey = (
    CardViewShared.prototype as unknown as {
      getCollapseKey: (this: unknown, groupKey: string | undefined) => string;
    }
  ).getCollapseKey;

  it('sanitizes a control character out of a group key the same way the store does', () => {
    const dirty = 'Fiction\x00Shelf';
    const key = getCollapseKey.call(undefined, dirty);

    expect(key).toBe(sanitizeString(dirty));
    // A fixed point: re-sanitizing the output must not change it, or a save
    // (which sanitizes again) and a fresh getCollapseKey call could still land
    // on two different strings for the same group.
    expect(sanitizeString(key)).toBe(key);
  });
});

// ---------------------------------------------------------------------------
// handleTemplateToggle — the one-shot template snapshot and its code-block guard
// ---------------------------------------------------------------------------

describe('handleTemplateToggle', () => {
  interface ToggleStub {
    config: { get: Mock; set: Mock; getOrder: Mock; query: { file?: TFile } };
    viewKind: 'grid' | 'masonry';
    plugin: { persistenceManager: { setSettingsTemplate: Mock } };
    templateInitialized: boolean;
    templateCooldownTimer: number | null;
  }

  const handleTemplateToggle = (
    CardViewShared.prototype as unknown as {
      handleTemplateToggle: (this: ToggleStub) => void;
    }
  ).handleTemplateToggle;

  /** A synthetic `this` holding only what the method reads, with the two private fields seeded as their initialisers would. `query.file` is what getConfigBaseFile resolves — `withFile: false` is the code-block case. */
  function toggleStub(
    initial: Record<string, unknown>,
    options: {
      viewKind?: 'grid' | 'masonry';
      initialized?: boolean;
      cooldownTimer?: number | null;
      withFile?: boolean;
    } = {}
  ): ToggleStub {
    const store = new Map(Object.entries(initial));
    return {
      config: {
        get: vi.fn((key: string) => store.get(key)),
        // Bases' real config.set deletes the key only on null, not undefined.
        set: vi.fn((key: string, value: unknown) => {
          if (value === null) store.delete(key);
          else store.set(key, value);
        }),
        getOrder: vi.fn(() => []),
        query: options.withFile === false ? {} : { file: new TFile() },
      },
      viewKind: options.viewKind ?? 'grid',
      plugin: {
        persistenceManager: {
          setSettingsTemplate: vi.fn().mockResolvedValue(undefined),
        },
      },
      templateInitialized: options.initialized ?? false,
      templateCooldownTimer: options.cooldownTimer ?? null,
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('first call (initialization)', () => {
    it('should set templateInitialized and return without action when isTemplate is false', () => {
      const view = toggleStub({ isTemplate: false });

      handleTemplateToggle.call(view);

      expect(view.templateInitialized).toBe(true);
      expect(view.config.set).not.toHaveBeenCalled();
      expect(view.templateCooldownTimer).toBeNull();
    });

    it('should reset stale isTemplate and start cooldown on first call', () => {
      const view = toggleStub({ isTemplate: true });

      handleTemplateToggle.call(view);

      expect(view.templateInitialized).toBe(true);
      expect(view.config.set).toHaveBeenCalledWith('isTemplate', null);
      expect(view.templateCooldownTimer).not.toBeNull();
      // Should NOT save template or show notice on first call
      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).not.toHaveBeenCalled();
    });

    it('should clear cooldown after 3s timeout', () => {
      const view = toggleStub({ isTemplate: true });

      handleTemplateToggle.call(view);
      expect(view.templateCooldownTimer).not.toBeNull();

      vi.advanceTimersByTime(3000);
      expect(view.templateCooldownTimer).toBeNull();
    });
  });

  describe('normal toggle (after initialization)', () => {
    it('should skip when isTemplate is false', () => {
      const view = toggleStub({ isTemplate: false }, { initialized: true });

      handleTemplateToggle.call(view);

      expect(view.config.set).not.toHaveBeenCalled();
      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).not.toHaveBeenCalled();
    });

    it('should save template, show notice, and start cooldown on toggle ON', () => {
      const view = toggleStub({ isTemplate: true }, { initialized: true });

      handleTemplateToggle.call(view);

      // Resets the one-shot toggle
      expect(view.config.set).toHaveBeenCalledWith('isTemplate', null);
      // Saves template
      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).toHaveBeenCalledWith('grid', expect.any(Object));
      // Starts cooldown
      expect(view.templateCooldownTimer).not.toBeNull();
    });

    it('should use correct label for Masonry view type', () => {
      const view = toggleStub(
        { isTemplate: true },
        { initialized: true, viewKind: 'masonry' }
      );

      handleTemplateToggle.call(view);

      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).toHaveBeenCalledWith('masonry', expect.any(Object));
    });
  });

  describe('cooldown suppression', () => {
    it('should reset isTemplate but skip save/notice during cooldown', () => {
      const view = toggleStub(
        { isTemplate: true },
        { initialized: true, cooldownTimer: window.setTimeout(() => {}, 9999) }
      );

      handleTemplateToggle.call(view);

      // Still resets the toggle (one-shot)
      expect(view.config.set).toHaveBeenCalledWith('isTemplate', null);
      // But does NOT save or show notice
      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).not.toHaveBeenCalled();
    });

    it('should save template after cooldown expires', () => {
      const view = toggleStub({ isTemplate: true }, { initialized: true });

      // First toggle — starts cooldown
      handleTemplateToggle.call(view);
      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).toHaveBeenCalledTimes(1);

      // Expire the cooldown
      vi.advanceTimersByTime(3000);
      expect(view.templateCooldownTimer).toBeNull();

      // Second toggle — should save again
      view.config.get.mockReturnValue(true);
      handleTemplateToggle.call(view);
      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).toHaveBeenCalledTimes(2);
    });
  });

  describe('notice container re-attach', () => {
    it('should re-attach disconnected notice container to document body', () => {
      const view = toggleStub({ isTemplate: true }, { initialized: true });

      // Create a detached container to simulate the stale cache bug
      const noticeContainer = document.createElement('div');
      const containerEl = document.createElement('div');
      noticeContainer.appendChild(containerEl);
      // noticeContainer is NOT in the document — isConnected will be false

      // Override Notice prototype to set containerEl on instances
      Object.defineProperty(Notice.prototype, 'containerEl', {
        value: containerEl,
        writable: true,
        configurable: true,
      });
      // activeWindow is an Obsidian global (maps to the current window) that jsdom lacks; the re-attach appends into its document
      const globals = globalThis as unknown as { activeWindow?: Window };
      globals.activeWindow = window;

      // finally, not a trailing statement — the patch is on a prototype shared by every
      // later test in this file, so an early throw here would leak into all of them.
      try {
        handleTemplateToggle.call(view);

        // The detached container should now be in document.body
        expect(noticeContainer.isConnected).toBe(true);
      } finally {
        delete (Notice.prototype as unknown as { containerEl?: HTMLElement })
          .containerEl;
        delete globals.activeWindow;
        noticeContainer.remove();
      }
    });
  });

  /** A code block resolves to no `.base` file, so the toggle's config.set writes would land nowhere useful — they'd just re-serialize the block into the note on every render whenever a stale `isTemplate: true` survives in its YAML. The guard skips the toggle entirely in that case. */
  describe('code-block guard', () => {
    it('skips the toggle for a code block with no backing .base file', () => {
      const view = toggleStub({ isTemplate: true }, { withFile: false });

      handleTemplateToggle.call(view);

      expect(view.config.set).not.toHaveBeenCalled();
      expect(view.templateInitialized).toBe(false);
    });

    it('runs the toggle for a view backed by a .base file', () => {
      const view = toggleStub({ isTemplate: true });

      handleTemplateToggle.call(view);

      expect(view.config.set).toHaveBeenCalledWith('isTemplate', null);
      expect(view.templateInitialized).toBe(true);
    });
  });
});

// ---------------------------------------------------------------------------
// teardownTemplateCooldown — the one teardown both views' onunload call
// ---------------------------------------------------------------------------

describe('teardownTemplateCooldown', () => {
  const teardownTemplateCooldown = (
    CardViewShared.prototype as unknown as {
      teardownTemplateCooldown: (this: {
        templateCooldownTimer: number | null;
      }) => void;
    }
  ).teardownTemplateCooldown;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('cancels a pending cooldown so its timer never fires', () => {
    const fired = vi.fn();
    const view = { templateCooldownTimer: window.setTimeout(fired, 3000) };

    teardownTemplateCooldown.call(view);
    vi.advanceTimersByTime(3000);

    expect(fired).not.toHaveBeenCalled();
    expect(view.templateCooldownTimer).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// cleanUpForView — the once-per-view-name latch over the YAML cleanup pass
// ---------------------------------------------------------------------------

/**
 * The pass runs `vault.process()`, which races Obsidian's 2s debounced config
 * write, so it must run once per view name and no more. But "ran" is not the same
 * as "processed this view": both the caller-name guard and the type filter return
 * the file untouched while still producing a Map, so the latch has to read the Map
 * rather than the call.
 *
 * The pass is also not awaited by the render any more, so every latch assertion
 * here has to settle it first — and the two calls that make up a burst have to be
 * made without settling in between, which is the case the dedup covers.
 */
describe('cleanUpForView', () => {
  const cleanUpForView = (
    CardViewShared.prototype as unknown as {
      cleanUpForView: (this: LatchStub, viewName: string | undefined) => void;
    }
  ).cleanUpForView;

  interface LatchStub {
    cleanedUpForViewName: string | undefined;
    cleanUpPass: Promise<void> | null;
    cleanUpPassViewName: string | undefined;
  }

  /** Real prototype so the `plugin`, file and marker readers all run. */
  function latchStub(
    values: Record<string, unknown> = {},
    query: { file?: TFile } = {}
  ) {
    if (!('file' in query)) {
      const file = new TFile();
      file.path = 'Bases/Cards.base';
      query = { file };
    }
    return Object.assign(Object.create(CardViewShared.prototype), {
      app: { plugins: { plugins: { 'dynamic-views': {} } } },
      cleanedUpForViewName: undefined,
      cleanUpPass: null,
      cleanUpPassViewName: undefined,
      config: { get: (k: string) => values[k], query },
    }) as LatchStub;
  }

  /** Wait out the pass the last call started. It writes the latch and clears the
   *  in-flight field as it finishes, so a test that asks what the NEXT update
   *  does must come through here first. */
  const settlePass = (view: LatchStub) => view.cleanUpPass ?? Promise.resolve();

  /** A pass held open, so the burst case can make its second call while the first is still in flight. */
  function heldPass() {
    let release!: (result: Map<string, boolean> | null) => void;
    cleanUpBaseFile.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      })
    );
    return release;
  }

  beforeEach(() => cleanUpBaseFile.mockReset());

  // The whole point of the split: cleanUpForView only starts the pass — it no
  // longer reports isNew itself, so nothing here waits on a `.base` read (a
  // Capacitor bridge hop on iOS) before the latch settles.
  it('leaves the latch unset until the pass it started settles', async () => {
    const release = heldPass();
    const view = latchStub();

    cleanUpForView.call(view, 'Grid');
    expect(view.cleanedUpForViewName).toBeUndefined();

    release(new Map([['Grid', true]]));
    await settlePass(view);
    expect(view.cleanedUpForViewName).toBe('Grid');
  });

  // Updates arrive in bursts. Without the in-flight field the second one would
  // queue its own vault.process behind the first, serializing a read-modify-write
  // cycle per update against Obsidian's own debounced config write.
  it('joins the pass already in flight instead of queueing a second', async () => {
    const release = heldPass();
    const view = latchStub();

    cleanUpForView.call(view, 'Grid');
    cleanUpForView.call(view, 'Grid');

    expect(cleanUpBaseFile).toHaveBeenCalledTimes(1);

    release(new Map([['Grid', true]]));
    await settlePass(view);

    expect(cleanUpBaseFile).toHaveBeenCalledTimes(1);
    expect(view.cleanedUpForViewName).toBe('Grid');
  });

  // Nothing awaits the pass now, so a throw would surface as an unhandled
  // rejection and take the latch with it either way — it is not an answer about
  // this view, so the next update has to ask again.
  it('logs a pass that threw and retries it on the next update', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    cleanUpBaseFile.mockRejectedValueOnce(new Error('vault busy'));
    cleanUpBaseFile.mockResolvedValue(new Map([['Grid', true]]));
    const view = latchStub();

    cleanUpForView.call(view, 'Grid');
    await settlePass(view);
    expect(view.cleanedUpForViewName).toBeUndefined();
    expect(consoleError).toHaveBeenCalled();

    cleanUpForView.call(view, 'Grid');
    await settlePass(view);

    expect(cleanUpBaseFile).toHaveBeenCalledTimes(2);
    expect(view.cleanedUpForViewName).toBe('Grid');
    consoleError.mockRestore();
  });

  it('runs the pass once for a view the pass reports on', async () => {
    cleanUpBaseFile.mockResolvedValue(new Map([['Grid', true]]));
    const view = latchStub();

    cleanUpForView.call(view, 'Grid');
    await settlePass(view);
    cleanUpForView.call(view, 'Grid');
    await settlePass(view);

    expect(cleanUpBaseFile).toHaveBeenCalledTimes(1);
    expect(cleanUpBaseFile).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ path: 'Bases/Cards.base' }),
      expect.anything(),
      'Grid'
    );
  });

  // The caller-name guard returns from inside vault.process before the view loop,
  // so the Map is built and never filled — truthy, but not an answer about this
  // view. A view still typed `table` on disk goes missing the same way. Both
  // windows last up to the save debounce and must be retried.
  it('retries after a pass that produced an empty map', async () => {
    cleanUpBaseFile.mockResolvedValue(new Map());
    const view = latchStub();

    cleanUpForView.call(view, 'Grid');
    await settlePass(view);
    cleanUpForView.call(view, 'Grid');
    await settlePass(view);

    expect(cleanUpBaseFile).toHaveBeenCalledTimes(2);
    expect(view.cleanedUpForViewName).toBeUndefined();
  });

  // null is the no-file answer — a code block, or a leaf whose file has not
  // resolved yet. Neither is a reason to stop asking.
  it('retries after a pass that returned nothing at all', async () => {
    cleanUpBaseFile.mockResolvedValue(null);
    const view = latchStub();

    cleanUpForView.call(view, 'Grid');
    await settlePass(view);
    cleanUpForView.call(view, 'Grid');
    await settlePass(view);

    expect(cleanUpBaseFile).toHaveBeenCalledTimes(2);
  });

  // A Map naming OTHER views is still not an answer about this one.
  it('retries when the map reports only the base’s other views', async () => {
    cleanUpBaseFile.mockResolvedValue(new Map([['Masonry', false]]));
    const view = latchStub();

    cleanUpForView.call(view, 'Grid');
    await settlePass(view);
    cleanUpForView.call(view, 'Grid');
    await settlePass(view);

    expect(cleanUpBaseFile).toHaveBeenCalledTimes(2);
  });

  // Switching views inside one base reuses this instance and swaps config, and a
  // view added to an open base is seeded only because the latch is name-keyed.
  it('runs again for a second view name on the same instance', async () => {
    cleanUpBaseFile.mockImplementation(
      async (_a, _f, _p, name: string) => new Map([[name, true]])
    );
    const view = latchStub();

    cleanUpForView.call(view, 'Grid');
    await settlePass(view);
    cleanUpForView.call(view, 'Masonry');
    await settlePass(view);
    cleanUpForView.call(view, 'Masonry');
    await settlePass(view);

    expect(cleanUpBaseFile).toHaveBeenCalledTimes(2);
    expect(view.cleanedUpForViewName).toBe('Masonry');
  });

  // The file tracks the config, not the leaf. For an embed the leaf's file is the
  // HOST note, which cleanUpBaseFile rejects at its extension check — so an
  // embedded view was never initialized at all until the pass read this instead.
  it('hands the pass the .base file the config is saved into', async () => {
    cleanUpBaseFile.mockResolvedValue(new Map([['Grid', true]]));
    const embedded = new TFile();
    embedded.path = 'Bases/Embedded.base';
    const view = latchStub({}, { file: embedded });

    cleanUpForView.call(view, 'Grid');
    await settlePass(view);

    expect(cleanUpBaseFile).toHaveBeenCalledWith(
      expect.anything(),
      embedded,
      expect.anything(),
      'Grid'
    );
  });

  // A ```base code block is parsed from note text and never gets a file. null is
  // what cleanUpBaseFile already rejects on its first line, so cleanUpForView
  // now short-circuits before ever starting a pass into it — no round trip, and
  // still no latch.
  it('never calls cleanUpBaseFile for a config with no file, and does not latch', async () => {
    const view = latchStub({}, { file: undefined });

    cleanUpForView.call(view, 'Grid');
    await settlePass(view);

    expect(cleanUpBaseFile).not.toHaveBeenCalled();
    expect(view.cleanedUpForViewName).toBeUndefined();
  });

  // A view switch mid-flight starts a second pass before the first settles —
  // its own .finally guard (`if (this.cleanUpPass === pass)`) must leave the
  // newer pass's bookkeeping alone once the older, superseded one resolves.
  //
  // The two held promises are built OUTSIDE mockReturnValueOnce's callback —
  // vi.fn().mockImplementation(() => new Promise(...)) hangs the test runner
  // in this Vitest version, even though the test body itself completes and
  // every assertion inside it passes (confirmed with diagnostic logging).
  // mockReturnValueOnce with a pre-built promise does not.
  it("does not clear the newer pass's fields when an older, superseded pass settles later", async () => {
    let releaseGrid!: (result: Map<string, boolean> | null) => void;
    let releaseMasonry!: (result: Map<string, boolean> | null) => void;
    const gridPass = new Promise<Map<string, boolean> | null>((resolve) => {
      releaseGrid = resolve;
    });
    const masonryPass = new Promise<Map<string, boolean> | null>((resolve) => {
      releaseMasonry = resolve;
    });
    cleanUpBaseFile
      .mockReturnValueOnce(gridPass)
      .mockReturnValueOnce(masonryPass);
    const view = latchStub();

    cleanUpForView.call(view, 'Grid');
    const firstPass = view.cleanUpPass;
    cleanUpForView.call(view, 'Masonry');
    const secondPass = view.cleanUpPass;

    expect(firstPass).not.toBe(secondPass);

    // The Grid pass settles after Masonry's has already taken over the fields.
    releaseGrid(new Map([['Grid', true]]));
    await firstPass;

    expect(view.cleanUpPass).toBe(secondPass);
    expect(view.cleanUpPassViewName).toBe('Masonry');

    releaseMasonry(new Map([['Masonry', true]]));
    await settlePass(view);
    expect(view.cleanedUpForViewName).toBe('Masonry');
  });
});

// ---------------------------------------------------------------------------
// loadCollapsedGroupsForView — when the fold store is re-read
// ---------------------------------------------------------------------------

/**
 * Shared by both views, each calling it once per data update. The store may be
 * read on the first render and on a view-name change, and at no other time: in
 * between, the in-memory Set is authoritative, and a Style Settings-triggered
 * update arrives with stale persistence that would wipe it.
 */
describe('loadCollapsedGroupsForView', () => {
  const loadCollapsedGroupsForView = (
    CardViewShared.prototype as unknown as {
      loadCollapsedGroupsForView: (
        this: FoldStub,
        viewName: string | undefined
      ) => void;
    }
  ).loadCollapsedGroupsForView;

  interface FoldStub {
    collapsedGroups: Set<string>;
    config: { name?: string; query: { file?: unknown } };
  }

  /** Real prototype so `baseFilePath` resolves the config's own file, which is the store's key. */
  function foldStub(hasFile = true): FoldStub {
    const file = new TFile();
    file.path = 'Bases/Cards.base';
    return Object.assign(Object.create(CardViewShared.prototype), {
      app: {},
      config: { name: 'Grid', query: hasFile ? { file } : {} },
      collapsedGroups: new Set<string>(),
      collapsedGroupsLoaded: false,
      collapsedGroupsViewName: null,
    }) as FoldStub;
  }

  beforeEach(() => {
    loadGroupFolds.mockReset();
    loadGroupFolds.mockReturnValue([]);
  });

  it('reads the store on the first render, keyed by base file and view name', () => {
    const view = foldStub();
    loadGroupFolds.mockReturnValue(['Fiction']);

    loadCollapsedGroupsForView.call(view, 'Grid');

    expect(loadGroupFolds).toHaveBeenCalledWith({}, 'Bases/Cards.base', 'Grid');
    expect([...view.collapsedGroups]).toEqual(['Fiction']);
  });

  // The in-memory Set is authoritative between reads — every toggle persists
  // itself, and a re-read here would hand back whatever the store held before.
  it('leaves folds made since the load alone on a repeat update', () => {
    const view = foldStub();
    loadCollapsedGroupsForView.call(view, 'Grid');
    view.collapsedGroups.add('Fiction');

    loadCollapsedGroupsForView.call(view, 'Grid');

    expect(loadGroupFolds).toHaveBeenCalledTimes(1);
    expect([...view.collapsedGroups]).toEqual(['Fiction']);
  });

  // Switching views inside one base reuses the instance and swaps config. Without
  // the name check the second view renders the first's folds, and its next toggle
  // persists them under the second view's key.
  it('re-reads under the new name after a view switch', () => {
    const view = foldStub();
    loadCollapsedGroupsForView.call(view, 'Grid');
    view.collapsedGroups.add('Fiction');
    loadGroupFolds.mockReturnValue(['Poetry']);

    loadCollapsedGroupsForView.call(view, 'Masonry');

    expect(loadGroupFolds).toHaveBeenCalledTimes(2);
    expect(loadGroupFolds).toHaveBeenLastCalledWith(
      {},
      'Bases/Cards.base',
      'Masonry'
    );
    expect([...view.collapsedGroups]).toEqual(['Poetry']);
  });

  // A ```base code block has no name to key on, and its folds live only in this
  // Set — re-reading would clear them on every render instead of once.
  it('loads a nameless view once and never re-reads it', () => {
    const view = foldStub(false);
    loadCollapsedGroupsForView.call(view, undefined);
    view.collapsedGroups.add('Fiction');

    loadCollapsedGroupsForView.call(view, undefined);

    expect(loadGroupFolds).toHaveBeenCalledTimes(1);
    expect([...view.collapsedGroups]).toEqual(['Fiction']);
  });

  // Naming a view that had none is a rename, so its stored folds apply from here.
  it('re-reads once a nameless view gains a name', () => {
    const view = foldStub();
    loadCollapsedGroupsForView.call(view, undefined);
    loadGroupFolds.mockReturnValue(['Fiction']);

    loadCollapsedGroupsForView.call(view, 'Grid');

    expect(loadGroupFolds).toHaveBeenCalledTimes(2);
    expect([...view.collapsedGroups]).toEqual(['Fiction']);
  });
});

describe('orderingKey and consumeOrderingChange', () => {
  /** One view's config object, held for the test's lifetime — orderingKey and
   *  consumeOrderingChange key their "changed" answer on THIS reference staying
   *  the same, so a same-view change has to mutate its groupBy/getSort rather
   *  than replace it. Replacing it simulates a switch to another view instead. */
  const makeView = () => {
    const config: {
      groupBy?: { property?: string; direction?: string };
      getSort: () => Array<{ property: string; direction: string }>;
    } = { getSort: () => [] };
    return Object.assign(Object.create(CardViewShared.prototype), {
      config,
      lastOrderingKey: undefined,
      lastOrderingConfig: null,
    }) as {
      config: typeof config;
      orderingKey(): string;
      consumeOrderingChange(key: string): boolean;
    };
  };

  it('reports no change on the first render, which has no previous ordering', () => {
    const view = makeView();
    view.config.groupBy = { property: 'note.group', direction: 'ASC' };
    expect(view.consumeOrderingChange(view.orderingKey())).toBe(false);
  });

  it('reports turning grouping on, turning it off, and regrouping by another property', () => {
    const view = makeView();
    view.consumeOrderingChange(view.orderingKey());
    view.config.groupBy = { property: 'note.group', direction: 'ASC' };
    expect(view.consumeOrderingChange(view.orderingKey())).toBe(true);
    view.config.groupBy = { property: 'file.folder', direction: 'ASC' };
    expect(view.consumeOrderingChange(view.orderingKey())).toBe(true);
    view.config.groupBy = undefined;
    expect(view.consumeOrderingChange(view.orderingKey())).toBe(true);
  });

  // Unlike the old grouping-only check, a direction flip now moves the key — it
  // rides in the render hash too, so a single-group flip still reaches a render.
  it('reports a group direction flip', () => {
    const view = makeView();
    view.config.groupBy = { property: 'file.folder', direction: 'ASC' };
    view.consumeOrderingChange(view.orderingKey());
    view.config.groupBy = { property: 'file.folder', direction: 'DESC' };
    expect(view.consumeOrderingChange(view.orderingKey())).toBe(true);
  });

  it('reports a sort property change', () => {
    const view = makeView();
    view.config.getSort = () => [{ property: 'file.name', direction: 'ASC' }];
    view.consumeOrderingChange(view.orderingKey());
    view.config.getSort = () => [{ property: 'file.mtime', direction: 'ASC' }];
    expect(view.consumeOrderingChange(view.orderingKey())).toBe(true);
  });

  it('reports a sort direction change', () => {
    const view = makeView();
    view.config.getSort = () => [{ property: 'file.name', direction: 'ASC' }];
    view.consumeOrderingChange(view.orderingKey());
    view.config.getSort = () => [{ property: 'file.name', direction: 'DESC' }];
    expect(view.consumeOrderingChange(view.orderingKey())).toBe(true);
  });

  // getSortMethod's own string encodes only the first sort entry — this key must
  // not share that blind spot.
  it('reports a change to a secondary sort entry', () => {
    const view = makeView();
    view.config.getSort = () => [
      { property: 'file.name', direction: 'ASC' },
      { property: 'file.ctime', direction: 'ASC' },
    ];
    view.consumeOrderingChange(view.orderingKey());
    view.config.getSort = () => [
      { property: 'file.name', direction: 'ASC' },
      { property: 'file.mtime', direction: 'ASC' },
    ];
    expect(view.consumeOrderingChange(view.orderingKey())).toBe(true);
  });

  it('reports nothing when the ordering is unchanged between renders', () => {
    const view = makeView();
    view.config.groupBy = { property: 'note.group', direction: 'ASC' };
    view.config.getSort = () => [{ property: 'file.name', direction: 'ASC' }];
    view.consumeOrderingChange(view.orderingKey());
    expect(view.consumeOrderingChange(view.orderingKey())).toBe(false);
  });

  // A switch to another view of the same base swaps the whole config object —
  // that view's first key must never compare against the config just left.
  it('resets rather than reporting a change across a config-identity swap', () => {
    const view = makeView();
    view.config.groupBy = { property: 'note.group', direction: 'ASC' };
    view.consumeOrderingChange(view.orderingKey());
    view.config = { getSort: () => [] };
    expect(view.consumeOrderingChange(view.orderingKey())).toBe(false);
  });
});

describe('adjacentGroupKeys', () => {
  const makeView = (keys: string[]) =>
    Object.assign(Object.create(CardViewShared.prototype), {
      data: {
        groupedData: keys.map((key) => ({
          hasKey: () => true,
          key,
          entries: [],
        })),
      },
    }) as {
      adjacentGroupKeys(groupKey: string | undefined): {
        below: (string | undefined)[];
        above: (string | undefined)[];
      };
    };

  it('lists the groups below and above in render order, nearest first', () => {
    const view = makeView(['A', 'B', 'C', 'D']);
    expect(view.adjacentGroupKeys('B')).toEqual({
      below: ['C', 'D'],
      above: ['A'],
    });
  });

  it('has nothing below the last group and nothing above the first', () => {
    const view = makeView(['A', 'B', 'C']);
    expect(view.adjacentGroupKeys('C')).toEqual({
      below: [],
      above: ['B', 'A'],
    });
    expect(view.adjacentGroupKeys('A')).toEqual({
      below: ['B', 'C'],
      above: [],
    });
  });

  it('finds no neighbors for a group the data does not hold', () => {
    expect(makeView(['A']).adjacentGroupKeys('Z')).toEqual({
      below: [],
      above: [],
    });
  });
});

// ---------------------------------------------------------------------------
// Resize settle pass — scheduleResizeSettle, topmostVisibleCardPath, viewTopInset
// ---------------------------------------------------------------------------

/** A manual frame queue standing in for requestAnimationFrame, so each poll of
 *  the settle pass runs only when a test steps it. Honours cancellation. */
function manualFrames() {
  const pending = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  const request = vi
    .spyOn(window, 'requestAnimationFrame')
    .mockImplementation((cb) => {
      const id = nextId++;
      pending.set(id, cb);
      return id;
    });
  const cancel = vi
    .spyOn(window, 'cancelAnimationFrame')
    .mockImplementation((id) => {
      pending.delete(id);
    });
  return {
    request,
    cancel,
    get size() {
      return pending.size;
    },
    /** Run every frame queued so far — anything they queue waits for the next step. */
    step() {
      const due = [...pending];
      pending.clear();
      for (const [, cb] of due) cb(0);
    },
  };
}

type Rect = { top: number; left: number; height: number };

function stubRect(el: HTMLElement, rect: Rect): void {
  el.getBoundingClientRect = () =>
    ({
      top: rect.top,
      left: rect.left,
      height: rect.height,
      bottom: rect.top + rect.height,
      right: rect.left + 100,
      width: 100,
      x: rect.left,
      y: rect.top,
    }) as DOMRect;
}

interface SettleView {
  scrollEl: HTMLElement;
  containerEl: HTMLElement;
  settleAnchorPath: string | null;
  lastSettleWidth: number;
  resizeSettleRafId: number | null;
  scheduleResizeSettle(width: number): void;
  teardownResizeSettle(): void;
}

/** Built on the real prototype so topmostVisibleCardPath, viewTopInset and
 *  focusedCardPath all run. Field initialisers do not, so the settle state the
 *  constructor would seed is seeded here. */
function settleView(): SettleView & { scrollTopValue: () => number } {
  const scrollEl = document.createElement('div');
  const containerEl = document.createElement('div');
  scrollEl.appendChild(containerEl);
  document.body.appendChild(scrollEl);
  stubRect(scrollEl, { top: 0, left: 0, height: 500 });
  let scrollTop = 1000;
  Object.defineProperty(scrollEl, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (v: number) => {
      scrollTop = v;
    },
  });
  const view = Object.assign(Object.create(CardViewShared.prototype), {
    scrollEl,
    containerEl,
    settleAnchorPath: null,
    lastSettleWidth: -1,
    resizeEventSeq: 0,
    resizeSettleRafId: null,
    resizeSettleIntentDispose: null,
  }) as SettleView;
  return Object.assign(view, { scrollTopValue: () => scrollTop });
}

function addCard(view: SettleView, path: string, rect: Rect): HTMLElement {
  const card = document.createElement('div');
  card.className = 'card';
  card.dataset.path = path;
  stubRect(card, rect);
  view.containerEl.appendChild(card);
  return card;
}

describe('scheduleResizeSettle', () => {
  let frames: ReturnType<typeof manualFrames>;
  // tests/setup.ts installs a CSS stub carrying only supports(); the anchor query escapes its path
  const cssGlobal = CSS as unknown as { escape?: (value: string) => string };

  beforeEach(() => {
    frames = manualFrames();
    cssGlobal.escape = (value) => value.replace(/["\\]/g, '\\$&');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete cssGlobal.escape;
    document.body.replaceChildren();
  });

  // Initial render has no previous layout to preserve, and pinning the topmost
  // card there would move the starting scroll position.
  it('treats the first observation as a seed, not a resize', () => {
    const view = settleView();
    addCard(view, 'a.md', { top: 10, left: 0, height: 100 });

    view.scheduleResizeSettle(800);

    expect(frames.request).not.toHaveBeenCalled();
    expect(view.settleAnchorPath).toBeNull();
    expect(view.lastSettleWidth).toBe(800);
  });

  // A hidden pane measures 0 and a revealed one jumps straight back, so a tab
  // switch looks like two resizes; the anchor must not move for either.
  it('ignores width 0 and keeps the last width the view was visible at', () => {
    const view = settleView();
    addCard(view, 'a.md', { top: 10, left: 0, height: 100 });
    view.scheduleResizeSettle(800);

    view.scheduleResizeSettle(0);

    expect(view.lastSettleWidth).toBe(800);
    expect(frames.request).not.toHaveBeenCalled();
  });

  it('ignores a reveal at the width the view was hidden at', () => {
    const view = settleView();
    addCard(view, 'a.md', { top: 10, left: 0, height: 100 });
    view.scheduleResizeSettle(800);
    view.scheduleResizeSettle(0);

    view.scheduleResizeSettle(800);

    expect(frames.request).not.toHaveBeenCalled();
    expect(view.settleAnchorPath).toBeNull();
  });

  it('anchors a real width change on the topmost, then leftmost, visible card', () => {
    const view = settleView();
    addCard(view, 'above.md', { top: -300, left: 0, height: 100 });
    addCard(view, 'right.md', { top: 40, left: 200, height: 100 });
    addCard(view, 'left.md', { top: 40, left: 0, height: 100 });
    view.scheduleResizeSettle(800);

    view.scheduleResizeSettle(700);

    expect(view.settleAnchorPath).toBe('left.md');
    expect(frames.size).toBe(1);
  });

  // Re-picking each poll followed the drag instead of resisting it: the anchor
  // scrolled away and a later poll adopted whatever was topmost by then.
  it('holds the anchor chosen for the burst while the layout shifts under it', () => {
    const view = settleView();
    const first = addCard(view, 'first.md', { top: 10, left: 0, height: 100 });
    const second = addCard(view, 'second.md', {
      top: 200,
      left: 0,
      height: 100,
    });
    view.scheduleResizeSettle(800);
    view.scheduleResizeSettle(700);

    // The drag reflows the view: another card is now topmost
    stubRect(first, { top: 400, left: 0, height: 100 });
    stubRect(second, { top: 5, left: 0, height: 100 });
    view.scheduleResizeSettle(600);
    frames.step();
    view.scheduleResizeSettle(500);

    expect(view.settleAnchorPath).toBe('first.md');
  });

  it('pins the anchor one card gap below the pane top on every frame', () => {
    const view = settleView();
    const card = addCard(view, 'a.md', { top: 10, left: 0, height: 100 });
    view.scheduleResizeSettle(800);
    view.scheduleResizeSettle(700);
    const gap = getCardSpacing(view.containerEl);

    stubRect(card, { top: 150, left: 0, height: 100 });
    frames.step();
    expect(view.scrollTopValue()).toBe(1000 + 150 - gap);

    // Still pinned on the next frame, not only the first
    stubRect(card, { top: 90, left: 0, height: 100 });
    frames.step();
    expect(view.scrollTopValue()).toBe(1000 + 150 - gap + 90 - gap);
  });

  // The poll runs every frame of the burst, so a container-wide attribute query
  // per frame was wasted while the same element stayed mounted.
  it('queries the anchor element once and re-queries only after it is replaced', () => {
    const view = settleView();
    const card = addCard(view, 'a.md', { top: 10, left: 0, height: 100 });
    view.scheduleResizeSettle(800);
    view.scheduleResizeSettle(700);
    const query = vi.spyOn(view.containerEl, 'querySelector');

    frames.step();
    frames.step();
    frames.step();
    expect(query).toHaveBeenCalledTimes(1);

    // A remount swaps the element for the same path
    card.remove();
    addCard(view, 'a.md', { top: 10, left: 0, height: 100 });
    frames.step();
    expect(query).toHaveBeenCalledTimes(2);
  });

  // The scroll event cannot tell the user from this pass's own scrollTop writes,
  // so input events are the only signal that must win over it.
  it('stands down the moment the user scrolls', () => {
    const view = settleView();
    addCard(view, 'a.md', { top: 10, left: 0, height: 100 });
    view.scheduleResizeSettle(800);
    view.scheduleResizeSettle(700);
    expect(frames.size).toBe(1);

    view.scrollEl.dispatchEvent(new WheelEvent('wheel'));

    expect(frames.cancel).toHaveBeenCalled();
    expect(frames.size).toBe(0);
    expect(view.settleAnchorPath).toBeNull();
    expect(view.resizeSettleRafId).toBeNull();
  });

  it('teardown cancels the pending frame and drops the scroll watch', () => {
    const view = settleView();
    addCard(view, 'a.md', { top: 10, left: 0, height: 100 });
    view.scheduleResizeSettle(800);
    view.scheduleResizeSettle(700);

    view.teardownResizeSettle();

    expect(frames.size).toBe(0);
    expect(view.settleAnchorPath).toBeNull();
    const removeListener = vi.spyOn(view.scrollEl, 'removeEventListener');
    view.scrollEl.dispatchEvent(new WheelEvent('wheel'));
    // The watch is already gone, so the wheel reaches no disposer
    expect(removeListener).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Hidden pane and the reveal watch
// ---------------------------------------------------------------------------

/** jsdom has no ResizeObserver; this one records its callback so tests deliver entries by hand. */
class StubResizeObserver {
  static instances: StubResizeObserver[] = [];
  observed: Element[] = [];
  disconnected = false;
  constructor(public callback: (entries: ResizeObserverEntry[]) => void) {
    StubResizeObserver.instances.push(this);
  }
  observe(el: Element): void {
    this.observed.push(el);
  }
  unobserve(): void {}
  disconnect(): void {
    this.disconnected = true;
  }
  deliver(width: number, height: number): void {
    this.callback([
      { contentRect: { width, height } } as unknown as ResizeObserverEntry,
    ]);
  }
}

interface RevealView {
  scrollEl: HTMLElement;
  containerEl: HTMLElement;
  pendingHiddenRender: boolean;
  isPaneHidden(): boolean;
  armHiddenRenderReveal(replay: () => void): void;
  teardownHiddenRenderReveal(): void;
}

function revealView(pane: { width: number; height: number }): RevealView {
  const scrollEl = document.createElement('div');
  const containerEl = document.createElement('div');
  scrollEl.appendChild(containerEl);
  Object.defineProperty(scrollEl, 'clientWidth', { get: () => pane.width });
  Object.defineProperty(scrollEl, 'clientHeight', { get: () => pane.height });
  return Object.assign(Object.create(CardViewShared.prototype), {
    scrollEl,
    containerEl,
    pendingHiddenRender: false,
    hiddenRenderRevealObserver: null,
  }) as RevealView;
}

describe('isPaneHidden', () => {
  it('is false for a pane with any height', () => {
    expect(revealView({ width: 800, height: 400 }).isPaneHidden()).toBe(false);
  });

  it('is true for a pane collapsed to 0x0', () => {
    expect(revealView({ width: 0, height: 0 }).isPaneHidden()).toBe(true);
  });

  // An empty view releases its min-height, so a displayed embed with no results
  // measures 0 tall. Treating that as hidden would strand it: the reveal replay
  // waits on a width change that never comes, so returning results would never render.
  it('is false for a displayed empty view that collapsed to zero height', () => {
    const view = revealView({ width: 800, height: 0 });
    view.containerEl.classList.add('dynamic-views-empty');
    expect(view.isPaneHidden()).toBe(false);
  });

  it('is still true for an empty view whose pane is hidden', () => {
    const view = revealView({ width: 0, height: 0 });
    view.containerEl.classList.add('dynamic-views-empty');
    expect(view.isPaneHidden()).toBe(true);
  });

  it('keeps treating a zero-height pane as hidden when the view is not empty', () => {
    expect(revealView({ width: 800, height: 0 }).isPaneHidden()).toBe(true);
  });
});

describe('armHiddenRenderReveal', () => {
  beforeEach(() => {
    StubResizeObserver.instances = [];
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver =
      StubResizeObserver;
  });

  it('watches the pane and replays once, on the first non-zero size', () => {
    const view = revealView({ width: 0, height: 0 });
    view.pendingHiddenRender = true;
    const replay = vi.fn();

    view.armHiddenRenderReveal(replay);
    const observer = StubResizeObserver.instances[0];
    expect(observer.observed).toEqual([view.scrollEl]);

    observer.deliver(0, 0);
    observer.deliver(800, 0);
    expect(replay).not.toHaveBeenCalled();

    observer.deliver(800, 400);
    expect(replay).toHaveBeenCalledTimes(1);
    expect(observer.disconnected).toBe(true);
  });

  it('arms one watch however many hidden updates arrive', () => {
    const view = revealView({ width: 0, height: 0 });

    view.armHiddenRenderReveal(vi.fn());
    view.armHiddenRenderReveal(vi.fn());

    expect(StubResizeObserver.instances).toHaveLength(1);
  });

  it('disconnects without replaying when something else already rendered', () => {
    const view = revealView({ width: 0, height: 0 });
    view.pendingHiddenRender = true;
    const replay = vi.fn();
    view.armHiddenRenderReveal(replay);

    view.pendingHiddenRender = false;
    StubResizeObserver.instances[0].deliver(800, 400);

    expect(replay).not.toHaveBeenCalled();
    expect(StubResizeObserver.instances[0].disconnected).toBe(true);
  });

  it('teardown disconnects the watch and lets a later hidden update re-arm', () => {
    const view = revealView({ width: 0, height: 0 });
    view.armHiddenRenderReveal(vi.fn());

    view.teardownHiddenRenderReveal();
    expect(StubResizeObserver.instances[0].disconnected).toBe(true);

    view.armHiddenRenderReveal(vi.fn());
    expect(StubResizeObserver.instances).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// runPosterReclipPass — which cards a css-change hands the clipper
// ---------------------------------------------------------------------------

describe('runPosterReclipPass', () => {
  const runPosterReclipPass = (
    CardViewShared.prototype as unknown as {
      runPosterReclipPass: (this: unknown) => void;
    }
  ).runPosterReclipPass;

  function reclipView(
    viewKind: 'grid' | 'masonry',
    imageFormat: string,
    posterStatic: boolean
  ) {
    const containerEl = document.createElement('div');
    containerEl.classList.toggle('poster-static', posterStatic);
    document.body.appendChild(containerEl);
    const addPoster = (hasPoster: boolean) => {
      const card = document.createElement('div');
      card.classList.add('card', 'image-format-poster');
      card.classList.toggle('has-poster', hasPoster);
      containerEl.appendChild(card);
      return card;
    };
    const view = Object.assign(Object.create(CardViewShared.prototype), {
      containerEl,
      viewKind,
      lastRenderedSettings: { imageFormat } as unknown as ResolvedSettings,
    });
    return { view, containerEl, addPoster };
  }

  beforeEach(() => clipPosterStaticOverflowBatch.mockClear());
  afterEach(() => document.body.replaceChildren());

  // Runs on every css-change and again after fonts settle; only posters clip.
  it('does not scan a view whose format is not poster', () => {
    const { view, containerEl } = reclipView('grid', 'cover', true);
    const query = vi.spyOn(containerEl, 'querySelectorAll');

    runPosterReclipPass.call(view);

    expect(query).not.toHaveBeenCalled();
    expect(clipPosterStaticOverflowBatch).not.toHaveBeenCalled();
  });

  it('clips image posters only in static mode, and imageless ones only in Grid', () => {
    const grid = reclipView('grid', 'poster', true);
    const gridImage = grid.addPoster(true);
    const gridImageless = grid.addPoster(false);
    runPosterReclipPass.call(grid.view);
    expect(clipPosterStaticOverflowBatch).toHaveBeenLastCalledWith([
      gridImage,
      gridImageless,
    ]);

    const masonry = reclipView('masonry', 'poster', true);
    const masonryImage = masonry.addPoster(true);
    masonry.addPoster(false);
    runPosterReclipPass.call(masonry.view);
    expect(clipPosterStaticOverflowBatch).toHaveBeenLastCalledWith([
      masonryImage,
    ]);
  });

  it('leaves image posters alone outside static mode', () => {
    const { view, addPoster } = reclipView('masonry', 'poster', false);
    addPoster(true);

    runPosterReclipPass.call(view);

    expect(clipPosterStaticOverflowBatch).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// restoreFocusAfterDelete — in-group successor vs. cross-group fallback
// ---------------------------------------------------------------------------

/**
 * restoreFocusAfterDelete is the driver both views share; only the in-group
 * rule (resolveInGroupSuccessor), the keyboard-nav container accessor, and
 * the mount hook are per-subclass abstract hooks. These tests drive it
 * through stand-in hooks to confirm it calls the in-group rule when the
 * group survived the delete, and falls through to the cross-group resolver
 * — exercised for real, not mocked — only when the group came back empty.
 */
describe('restoreFocusAfterDelete', () => {
  interface RestoreStub {
    scrollEl: { scrollTop: number };
    virtualItemsByGroup: Map<string | undefined, { index: number }[]>;
    resolveInGroupSuccessor: Mock;
    getKeyboardNavContainer: Mock;
    mountVirtualItemByIndex: Mock;
  }

  const restoreFocusAfterDelete = (
    CardViewShared.prototype as unknown as {
      restoreFocusAfterDelete: (
        this: RestoreStub,
        pending: PendingDeleteFocus
      ) => void;
    }
  ).restoreFocusAfterDelete;

  const PENDING: PendingDeleteFocus = {
    path: 'deleted.md',
    index: 2,
    groupKey: 'Fiction',
    groupsBelow: ['Nonfiction'],
    groupsAbove: [],
    x: 10,
    y: 20,
    scrollTop: 50,
  };

  function restoreStub(): RestoreStub {
    return {
      scrollEl: { scrollTop: 0 },
      virtualItemsByGroup: new Map(),
      resolveInGroupSuccessor: vi.fn(),
      getKeyboardNavContainer: vi.fn(() => null),
      mountVirtualItemByIndex: vi.fn(() => null),
    };
  }

  it("asks the subclass's in-group rule when the group still has cards", () => {
    const view = restoreStub();
    const candidates = [{ index: 5 }, { index: 6 }];
    view.virtualItemsByGroup.set(PENDING.groupKey, candidates);
    view.resolveInGroupSuccessor.mockReturnValue(5);

    restoreFocusAfterDelete.call(view, PENDING);

    expect(view.resolveInGroupSuccessor).toHaveBeenCalledWith(
      candidates,
      PENDING
    );
    expect(view.mountVirtualItemByIndex).toHaveBeenCalledWith(5);
    // Restores the pre-delete scroll position unconditionally
    expect(view.scrollEl.scrollTop).toBe(PENDING.scrollTop);
  });

  it('falls through to the cross-group resolver when the delete emptied the group', () => {
    const view = restoreStub();
    // No entry for PENDING.groupKey: the delete left it with no cards, so
    // resolveEmptiedGroupSuccessor must find the successor instead — here,
    // the first card of the nearest group below.
    view.virtualItemsByGroup.set('Nonfiction', [{ index: 10 }, { index: 11 }]);

    restoreFocusAfterDelete.call(view, PENDING);

    expect(view.resolveInGroupSuccessor).not.toHaveBeenCalled();
    expect(view.mountVirtualItemByIndex).toHaveBeenCalledWith(10);
  });

  it('does nothing when no group — the one the delete emptied or any neighbor — has a card left', () => {
    const view = restoreStub();

    restoreFocusAfterDelete.call(view, PENDING);

    expect(view.mountVirtualItemByIndex).not.toHaveBeenCalled();
  });
});
