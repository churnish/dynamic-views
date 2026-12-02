/**
 * Tests for CardViewShared, the behavior the Grid and Masonry views share.
 *
 * Its methods are protected and most touch only a few instance fields, so they
 * are invoked off the prototype with a minimal stub as `this` — the same
 * pattern proportional-layout.test.ts uses.
 *
 * These drive the shipped methods rather than a replica: deleting the config
 * comparison in staleConfigFallback, or splitting the paired write in
 * recordRenderedSettings, fails them.
 */

import { describe, it, expect, vi, type Mock } from 'vitest';
import {
  Notice,
  Platform,
  StringValue,
  TFile,
  type BasesEntry,
  type BasesPropertyId,
} from 'obsidian';
import {
  CardViewShared,
  createRevealCatchUp,
  findGroupFirstIndex,
  type RevealCatchUp,
} from '../../src/bases/card-view-shared';
import { DynamicViewsGridView } from '../../src/bases/grid-view';
import { DynamicViewsMasonryView } from '../../src/bases/masonry-view';
import { getCardSpacing } from '../../src/utils/card-spacing';
import type { VirtualItem } from '../../src/core/virtual-scroll';
import { sanitizeString } from '../../src/utils/sanitize';
import type {
  PendingDeleteFocus,
  ResolvedSettings,
  SettingsTemplate,
  ViewKind,
} from '../../src/types';
import {
  PLUGIN_SETTINGS,
  PLUGIN_SETTINGS_CHANGE,
  SETTINGS_TEMPLATE_CHANGE,
} from '../../src/constants';
import { createBasesConfigStub } from '../helpers/bases-config';
import { flushMicrotasks } from '../helpers/async';
import { noticeLog, resetNoticeLog } from '../__mocks__/obsidian';
import { REDRAW_NO_FADE_CLASS } from '../../src/core/image-loader';
import {
  initializeContainerFocus,
  isKeyboardNavActive,
  setKeyboardNavActive,
} from '../../src/core/keyboard-nav/focus-state';
import {
  CONTENT_HIDDEN_CLASS,
  markStaleTextPreviewClamp,
} from '../../src/core/content-visibility';
import { installFakeRaf } from '../helpers/frame-queue';
import { PENDING_DELETE_FOCUS_TTL_MS } from '../../src/core/constants';
import type { VirtualCardRect } from '../../src/core/keyboard-nav';
import { matchFocusVisible } from '../helpers/scroll-port';
import { CardViewHarness } from '../helpers/card-view-harness';
import { StubResizeObserver } from '../helpers/resize-observer';
import {
  lastRenderedKind,
  recordConfigKind,
} from '../../src/bases/view-context';

// syncEmbedScrollFade's contract is when it builds and releases a controller, not
// what the controller does — the real one needs a laid-out scroller jsdom cannot give.
const createEmbedScrollFade = vi.hoisted(() => vi.fn());
vi.mock('../../src/core/embed-scroll-fade', () => ({ createEmbedScrollFade }));

// initFullScreen's contract is which views get a controller at all — tests/bases/full-screen-factory.test.ts drives the real one.
const createFullScreenController = vi.hoisted(() => vi.fn());
vi.mock('../../src/bases/full-screen', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/bases/full-screen')>()),
  createFullScreenController,
}));

// The store's own round trip is covered in tests/core/group-fold-store.test.ts;
// here the question is only which key and which folds the commands hand it.
const saveGroupFolds = vi.hoisted(() => vi.fn());
const loadGroupFolds = vi.hoisted(() => vi.fn(() => [] as string[]));
vi.mock('../../src/core/group-fold-store', () => ({
  saveGroupFolds,
  loadGroupFolds,
}));

// repairConfig's contract is which patch it applies through config.set, and in
// what order — not planViewConfigRepair's own repair logic, which
// tests/bases/view-config-repair.test.ts drives against the real function.
const planViewConfigRepair = vi.hoisted(() => vi.fn());
vi.mock('../../src/bases/view-config-repair', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../src/bases/view-config-repair')
  >()),
  planViewConfigRepair,
}));

// The re-clip pass's contract is which cards it hands the clipper, not the clip
// itself, which needs laid-out text jsdom cannot give.
const clipPosterStaticOverflowBatch = vi.hoisted(() => vi.fn());
vi.mock('../../src/core/poster', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/poster')>()),
  clipPosterStaticOverflowBatch,
}));

// The settings listener's contract is when it re-runs the gradient pass, not the pass itself, which tests/core/scroll-gradient.test.ts covers.
const initializeScrollGradients = vi.hoisted(() => vi.fn());
// Spies over the real passes, so the reveal catch-up's order can be read off them while every other suite keeps their behavior
const initializeScrollGradientsForCards = vi.hoisted(() => vi.fn());
vi.mock('../../src/core/scroll-gradient', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/core/scroll-gradient')>();
  initializeScrollGradientsForCards.mockImplementation(
    actual.initializeScrollGradientsForCards
  );
  return {
    ...actual,
    initializeScrollGradients,
    initializeScrollGradientsForCards,
  };
});
const initializeTextPreviewClampForCards = vi.hoisted(() => vi.fn());
vi.mock('../../src/core/text-preview-dom', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/core/text-preview-dom')>();
  initializeTextPreviewClampForCards.mockImplementation(
    actual.initializeTextPreviewClampForCards
  );
  return { ...actual, initializeTextPreviewClampForCards };
});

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
    // A group expand still loading has reopened its heading without recording its fold set as drawn, and fold-all can restore the exact set last drawn — only the clear forces the render that folds that heading again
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

/** Built on the real prototype so teardownEmbedScrollFade runs rather than being stubbed out. `wrapperClass`, when given, wraps the scroller the way Obsidian wraps a view it embeds. */
function fadeStub(wrapperClass?: string) {
  const scrollEl = document.createElement('div');
  if (wrapperClass) {
    const wrapperEl = document.createElement('div');
    wrapperEl.className = wrapperClass;
    wrapperEl.appendChild(scrollEl);
  }
  return Object.assign(Object.create(CardViewShared.prototype), {
    isEmbedded: !!wrapperClass,
    scrollEl,
    containerEl: document.createElement('div'),
    embedScrollFade: null,
  });
}

describe('syncEmbedScrollFade', () => {
  beforeEach(() => {
    createEmbedScrollFade.mockClear();
    createEmbedScrollFade.mockReturnValue({
      update: vi.fn(),
      destroy: vi.fn(),
    });
  });

  // A standalone view's scroller is the pane itself, which native Bases leaves unfaded
  it('builds nothing outside an embed', () => {
    const view = fadeStub();

    syncEmbedScrollFade.call(view);

    expect(createEmbedScrollFade).not.toHaveBeenCalled();
    expect(view.embedScrollFade).toBeNull();
  });

  // Capped or not: the cap can come from CSS the view cannot read, and the fade shows nothing while the scroller has no overflow. Called from scroll setup, which runs on every render.
  it.each([
    ['a note embed', 'internal-embed bases-embed'],
    ['a code block base', 'block-language-base bases-embed'],
  ])('builds one controller in %s and reuses it', (_label, wrapperClass) => {
    const view = fadeStub(wrapperClass);

    syncEmbedScrollFade.call(view);
    syncEmbedScrollFade.call(view);

    expect(createEmbedScrollFade).toHaveBeenCalledTimes(1);
    expect(view.embedScrollFade).not.toBeNull();
  });

  // A Canvas node sizes its view to the node, which is why the stylesheet's cap rule leaves it out too
  it('builds nothing in a Canvas node', () => {
    const view = fadeStub('canvas-node-content bases-embed');

    syncEmbedScrollFade.call(view);

    expect(createEmbedScrollFade).not.toHaveBeenCalled();
    expect(view.embedScrollFade).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// bindEmbedChromeMeasure — the drag overlay's chrome offset, measured as a drag enters
// ---------------------------------------------------------------------------

const bindEmbedChromeMeasure = (
  CardViewShared.prototype as unknown as {
    bindEmbedChromeMeasure: (this: unknown) => void;
  }
).bindEmbedChromeMeasure;

/** Built on the real prototype, inside an embed wrapper when `embedded`, with registerDomEvent forwarded to the element as the harness does. jsdom lays nothing out, so the wrapper and scroller carry the tops a drag would measure: 48px of chrome. */
function chromeStub(embedded: boolean) {
  const embedEl = document.createElement('div');
  embedEl.className = embedded
    ? 'internal-embed bases-embed'
    : 'workspace-leaf';
  const scrollEl = embedEl.createDiv('bases-view');
  const card = scrollEl.createDiv('card');
  vi.spyOn(embedEl, 'getBoundingClientRect').mockReturnValue({
    top: 100,
  } as DOMRect);
  vi.spyOn(scrollEl, 'getBoundingClientRect').mockReturnValue({
    top: 148,
  } as DOMRect);
  const registerDomEvent = vi.fn(
    (
      el: EventTarget,
      type: string,
      callback: EventListener,
      options?: AddEventListenerOptions
    ) => el.addEventListener(type, callback, options)
  );
  const view = Object.assign(Object.create(CardViewShared.prototype), {
    isEmbedded: embedded,
    scrollEl,
    registerDomEvent,
  });
  return { view, embedEl, scrollEl, card, registerDomEvent };
}

const embedChromeOf = (el: HTMLElement): string =>
  el.style.getPropertyValue('--dynamic-views-embed-chrome');

describe('bindEmbedChromeMeasure', () => {
  // dragenter bubbles from whatever the pointer crosses into, so a drag over a card reaches the scroller
  it('measures the chrome when a drag enters the view', () => {
    const { view, embedEl, card } = chromeStub(true);
    bindEmbedChromeMeasure.call(view);

    expect(embedChromeOf(embedEl)).toBe('');
    card.dispatchEvent(new Event('dragenter', { bubbles: true }));

    expect(embedChromeOf(embedEl)).toBe('48px');
  });

  // Obsidian's drag manager registers its dragenter listener on .bases-view first, at construction, and it adds the drop class: the measure must run before it, on a layout that write has not dirtied
  it('measures before a bubbling dragenter listener registered earlier on the scroller', () => {
    const { view, embedEl, scrollEl, card } = chromeStub(true);
    const seenByDragManager: string[] = [];
    scrollEl.addEventListener('dragenter', () => {
      seenByDragManager.push(embedChromeOf(embedEl));
    });
    bindEmbedChromeMeasure.call(view);

    card.dispatchEvent(new Event('dragenter', { bubbles: true }));

    expect(seenByDragManager).toEqual(['48px']);
  });

  // The overlay's offset rule and the wrapper measured against exist only in an embed
  it('registers nothing in a standalone view', () => {
    const { view, registerDomEvent } = chromeStub(false);

    bindEmbedChromeMeasure.call(view);

    expect(registerDomEvent).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// initFullScreen — which views get a full screen controller
// ---------------------------------------------------------------------------

const initFullScreen = (
  CardViewShared.prototype as unknown as {
    initFullScreen: (this: unknown) => void;
  }
).initFullScreen;

/** Built on the real prototype so the plugin getter resolves through the registry as a view's does. Both call sites check Platform.isPhone before calling, so a direct call is the phone case. */
function fullScreenStub(isEmbedded: boolean): { fullScreen: unknown } {
  return Object.assign(Object.create(CardViewShared.prototype), {
    isEmbedded,
    app: {
      plugins: {
        plugins: {
          'dynamic-views': {
            persistenceManager: {
              getPluginSettings: () => ({ fullScreen: true }),
            },
          },
        },
      },
    },
    scrollEl: document.createElement('div'),
    containerEl: document.createElement('div'),
    fullScreen: null,
  });
}

describe('initFullScreen', () => {
  beforeEach(() => {
    createFullScreenController.mockClear();
    createFullScreenController.mockReturnValue({
      mount: vi.fn(),
      unmount: vi.fn(),
    });
  });

  // Native full screen follows the note's own scroll, so a controller here would hide the bars from the embed's scroll alone
  it('creates no controller for an embedded view', () => {
    const view = fullScreenStub(true);

    initFullScreen.call(view);

    expect(createFullScreenController).not.toHaveBeenCalled();
    expect(view.fullScreen).toBeNull();
  });

  it('creates a controller for a standalone view', () => {
    const view = fullScreenStub(false);

    initFullScreen.call(view);

    expect(createFullScreenController).toHaveBeenCalledOnce();
    expect(view.fullScreen).not.toBeNull();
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
    config: import('../helpers/bases-config').LiveBasesConfigStub;
    viewKind: 'grid' | 'masonry';
    plugin: { persistenceManager: { setSettingsTemplate: Mock } };
    templateInitialized: boolean;
    templateCooldownTimer: number | null;
    isPaneHidden: () => boolean;
  }

  const handleTemplateToggle = (
    CardViewShared.prototype as unknown as {
      handleTemplateToggle: (this: ToggleStub) => void;
    }
  ).handleTemplateToggle;

  /** A synthetic `this` holding only what the method reads, with the two private fields seeded as their initializers would, on a visible pane — the hidden pane has a suite of its own. `withFile: false` is the code-block case. */
  function toggleStub(
    initial: Record<string, unknown>,
    options: {
      viewKind?: 'grid' | 'masonry';
      initialized?: boolean;
      cooldownTimer?: number | null;
      withFile?: boolean;
    } = {}
  ): ToggleStub {
    return {
      config: createBasesConfigStub(initial, {
        live: true,
        file: options.withFile === false ? false : undefined,
      }),
      viewKind: options.viewKind ?? 'grid',
      plugin: {
        persistenceManager: {
          setSettingsTemplate: vi.fn().mockResolvedValue(undefined),
        },
      },
      templateInitialized: options.initialized ?? false,
      templateCooldownTimer: options.cooldownTimer ?? null,
      isPaneHidden: () => false,
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('first call (initialization)', () => {
    it('should set templateInitialized and return without action when saveAsDefaultSettings is false', () => {
      const view = toggleStub({ saveAsDefaultSettings: false });

      handleTemplateToggle.call(view);

      expect(view.templateInitialized).toBe(true);
      expect(view.config.set).not.toHaveBeenCalled();
      expect(view.templateCooldownTimer).toBeNull();
    });

    it('should reset stale saveAsDefaultSettings and start cooldown on first call', () => {
      const view = toggleStub({ saveAsDefaultSettings: true });

      handleTemplateToggle.call(view);

      expect(view.templateInitialized).toBe(true);
      expect(view.config.set).toHaveBeenCalledWith(
        'saveAsDefaultSettings',
        null
      );
      expect(view.templateCooldownTimer).not.toBeNull();
      // Should NOT save template or show notice on first call
      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).not.toHaveBeenCalled();
    });

    it('should clear cooldown after 3s timeout', () => {
      const view = toggleStub({ saveAsDefaultSettings: true });

      handleTemplateToggle.call(view);
      expect(view.templateCooldownTimer).not.toBeNull();

      vi.advanceTimersByTime(3000);
      expect(view.templateCooldownTimer).toBeNull();
    });
  });

  describe('normal toggle (after initialization)', () => {
    it('should skip when saveAsDefaultSettings is false', () => {
      const view = toggleStub(
        { saveAsDefaultSettings: false },
        { initialized: true }
      );

      handleTemplateToggle.call(view);

      expect(view.config.set).not.toHaveBeenCalled();
      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).not.toHaveBeenCalled();
    });

    it('should save template, show notice, and start cooldown on toggle ON', () => {
      const view = toggleStub(
        { saveAsDefaultSettings: true },
        { initialized: true }
      );

      handleTemplateToggle.call(view);

      // Resets the one-shot toggle
      expect(view.config.set).toHaveBeenCalledWith(
        'saveAsDefaultSettings',
        null
      );
      // Saves template
      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).toHaveBeenCalledWith('grid', expect.any(Object));
      // Starts cooldown
      expect(view.templateCooldownTimer).not.toBeNull();
    });

    it('should use correct label for Masonry view type', async () => {
      const view = toggleStub(
        { saveAsDefaultSettings: true },
        { initialized: true, viewKind: 'masonry' }
      );
      resetNoticeLog();

      handleTemplateToggle.call(view);
      await flushMicrotasks();

      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).toHaveBeenCalledWith('masonry', expect.any(Object));
      expect(noticeLog).toEqual([
        'Saved as default settings for new Masonry views. Enable again to update.',
      ]);
    });

    // A notice raised before the write settles would confirm a save that may still fail
    it('confirms only once the save resolves', async () => {
      const view = toggleStub(
        { saveAsDefaultSettings: true },
        { initialized: true }
      );
      resetNoticeLog();

      handleTemplateToggle.call(view);
      expect(noticeLog).toEqual([]);

      await flushMicrotasks();
      expect(noticeLog).toEqual([
        'Saved as default settings for new Grid views. Enable again to update.',
      ]);
    });

    it('reports a failed save with a notice instead of the confirmation', async () => {
      const view = toggleStub(
        { saveAsDefaultSettings: true },
        { initialized: true }
      );
      view.plugin.persistenceManager.setSettingsTemplate.mockRejectedValueOnce(
        new Error('disk full')
      );
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      resetNoticeLog();

      try {
        handleTemplateToggle.call(view);
        await flushMicrotasks();

        expect(noticeLog).toEqual([
          'Failed to save default settings for new Grid views.',
        ]);
        expect(consoleError).toHaveBeenCalledTimes(1);
      } finally {
        consoleError.mockRestore();
      }
    });

    // A failed save leaves nothing a phantom re-fire could reproduce, so the retry the failure notice invites must not be swallowed by the cooldown
    it('saves a retry inside the cooldown after a failed save', async () => {
      const view = toggleStub(
        { saveAsDefaultSettings: true },
        { initialized: true }
      );
      view.plugin.persistenceManager.setSettingsTemplate.mockRejectedValueOnce(
        new Error('disk full')
      );
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      try {
        handleTemplateToggle.call(view);
        await flushMicrotasks();

        view.config.set('saveAsDefaultSettings', true);
        handleTemplateToggle.call(view);

        expect(
          view.plugin.persistenceManager.setSettingsTemplate
        ).toHaveBeenCalledTimes(2);
      } finally {
        consoleError.mockRestore();
      }
    });
  });

  describe('cooldown suppression', () => {
    // Bases' debounced write races the file reload, so the toggle can read ON
    // again with nothing changed — the snapshot it would save is the one just saved
    it('skips a phantom re-fire inside the cooldown that reproduces the snapshot just saved', () => {
      const view = toggleStub(
        { saveAsDefaultSettings: true },
        { initialized: true }
      );
      handleTemplateToggle.call(view);

      view.config.set('saveAsDefaultSettings', true);
      handleTemplateToggle.call(view);

      // Still resets the toggle (one-shot)
      expect(view.config.get('saveAsDefaultSettings')).toBeUndefined();
      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).toHaveBeenCalledTimes(1);
    });

    // The notice promises "Enable again to update"
    it('saves a second toggle inside the cooldown once a setting changed', () => {
      const view = toggleStub(
        { saveAsDefaultSettings: true },
        { initialized: true }
      );
      handleTemplateToggle.call(view);

      view.config.set('cardSize', 400);
      view.config.set('saveAsDefaultSettings', true);
      handleTemplateToggle.call(view);

      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).toHaveBeenCalledTimes(2);
      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).toHaveBeenLastCalledWith(
        'grid',
        expect.objectContaining({ cardSize: 400 })
      );
    });

    // The first-call reset of a stale toggle saved nothing, so its cooldown has
    // no snapshot to tell a phantom from a real toggle, and saves nothing either
    it('saves nothing inside the cooldown the first-call reset starts', () => {
      const view = toggleStub({ saveAsDefaultSettings: true });
      handleTemplateToggle.call(view);

      view.config.set('cardSize', 400);
      view.config.set('saveAsDefaultSettings', true);
      handleTemplateToggle.call(view);

      expect(view.config.get('saveAsDefaultSettings')).toBeUndefined();
      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).not.toHaveBeenCalled();
    });

    it('should save template after cooldown expires', () => {
      const view = toggleStub(
        { saveAsDefaultSettings: true },
        { initialized: true }
      );

      // First toggle — starts cooldown
      handleTemplateToggle.call(view);
      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).toHaveBeenCalledTimes(1);

      // Expire the cooldown
      vi.advanceTimersByTime(3000);
      expect(view.templateCooldownTimer).toBeNull();

      // Second toggle — should save again
      view.config.set('saveAsDefaultSettings', true);
      handleTemplateToggle.call(view);
      expect(
        view.plugin.persistenceManager.setSettingsTemplate
      ).toHaveBeenCalledTimes(2);
    });
  });

  describe('notice container re-attach', () => {
    it('should re-attach disconnected notice container to document body', async () => {
      const view = toggleStub(
        { saveAsDefaultSettings: true },
        { initialized: true }
      );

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
        await flushMicrotasks();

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

  /** A code block resolves to no `.base` file, so the toggle's config.set writes would land nowhere useful — they'd just re-serialize the block into the note on every render whenever a stale `saveAsDefaultSettings: true` survives in its YAML. The guard skips the toggle entirely in that case. */
  describe('code-block guard', () => {
    it('skips the toggle for a code block with no backing .base file', () => {
      const view = toggleStub(
        { saveAsDefaultSettings: true },
        { withFile: false }
      );

      handleTemplateToggle.call(view);

      expect(view.config.set).not.toHaveBeenCalled();
      expect(view.templateInitialized).toBe(false);
    });

    it('runs the toggle for a view backed by a .base file', () => {
      const view = toggleStub({ saveAsDefaultSettings: true });

      handleTemplateToggle.call(view);

      expect(view.config.set).toHaveBeenCalledWith(
        'saveAsDefaultSettings',
        null
      );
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
// repairConfig — the once-per-config-object initialization and repair pass
// ---------------------------------------------------------------------------

/**
 * repairConfig() gates on config identity — once per config object, and again
 * once a reload or view switch hands the view a new one — then applies
 * planViewConfigRepair()'s patch to config.set(), in order.
 */
describe('repairConfig', () => {
  const repairConfig = (
    CardViewShared.prototype as unknown as {
      repairConfig: (this: RepairStub) => void;
    }
  ).repairConfig;

  interface RepairStub {
    repairedConfig: unknown;
    config: {
      get: (key: string) => unknown;
      set: Mock;
      getAll?: () => Record<string, unknown>;
      query: { file?: TFile };
    };
    viewKind: 'grid' | 'masonry';
  }

  /** Real prototype so the `plugin` getter and the file/repair readers all run. */
  function repairStub(hasFile = true): RepairStub {
    return Object.assign(Object.create(CardViewShared.prototype), {
      app: {
        plugins: {
          plugins: {
            'dynamic-views': {
              persistenceManager: { getSettingsTemplate: vi.fn() },
            },
          },
        },
      },
      repairedConfig: null,
      viewKind: 'grid',
      config: createBasesConfigStub(
        {},
        { file: hasFile ? undefined : false, live: true }
      ),
    }) as RepairStub;
  }

  beforeEach(() => planViewConfigRepair.mockReset());

  it('applies the planned patch to config.set, in order', () => {
    const view = repairStub();
    planViewConfigRepair.mockReturnValue(
      new Map<string, unknown>([
        ['titleProperty', 'file.name'],
        ['newView', false],
      ])
    );

    repairConfig.call(view);

    expect(view.config.set.mock.calls).toEqual([
      ['titleProperty', 'file.name'],
      ['newView', false],
    ]);
  });

  // A reload or view switch hands the view a new config object, so a file
  // changed from outside is repaired again rather than latched out forever.
  it('runs once per config object, and again for a new one', () => {
    const view = repairStub();
    planViewConfigRepair.mockReturnValue(new Map([['newView', false]]));

    repairConfig.call(view);
    repairConfig.call(view);
    expect(view.config.set).toHaveBeenCalledTimes(1);

    view.config = createBasesConfigStub({}, { live: true });
    repairConfig.call(view);

    expect(view.config.set).toHaveBeenCalledTimes(1);
  });

  // No getAll means no trustworthy record to diff, so the pass skips rather than guess from get().
  it('skips the repair when the config exposes no getAll', () => {
    const view = repairStub();
    view.config = createBasesConfigStub({}) as never;
    planViewConfigRepair.mockReturnValue(new Map([['newView', false]]));

    repairConfig.call(view);

    expect(planViewConfigRepair).not.toHaveBeenCalled();
  });

  // A disabled plugin's template is unreadable, so the pass writes nothing and leaves the config unrecorded — a re-enable then repairs it with its gap-fill rather than never.
  it('skips while the plugin is disabled, then repairs the same config once it is back', () => {
    const view = repairStub();
    const { plugins } = (
      view as unknown as {
        app: { plugins: { plugins: Record<string, unknown> } };
      }
    ).app.plugins;
    const plugin = plugins['dynamic-views'];
    delete plugins['dynamic-views'];
    planViewConfigRepair.mockReturnValue(new Map([['newView', false]]));

    repairConfig.call(view);

    expect(planViewConfigRepair).not.toHaveBeenCalled();
    expect(view.config.set).not.toHaveBeenCalled();
    expect(lastRenderedKind(view.config)).toBeUndefined();

    plugins['dynamic-views'] = plugin;
    repairConfig.call(view);

    expect(view.config.set).toHaveBeenCalledWith('newView', false);
    expect(lastRenderedKind(view.config)).toBe('grid');
  });

  // A ```base code block is parsed from note text and never gets a file — its
  // saveFn rewrites the host note's code block text 100ms after any set, so
  // this never writes into one.
  it('does not repair a fileless config', () => {
    const view = repairStub(false);
    planViewConfigRepair.mockReturnValue(new Map([['newView', false]]));

    repairConfig.call(view);

    expect(planViewConfigRepair).not.toHaveBeenCalled();
    expect(view.config.set).not.toHaveBeenCalled();
  });

  it('makes no config.set call for a clean, initialized config', () => {
    const view = repairStub();
    planViewConfigRepair.mockReturnValue(new Map());

    repairConfig.call(view);

    expect(view.config.set).not.toHaveBeenCalled();
  });

  // previousKind — the layout view-context.ts recorded this config as last
  // rendering, handed to planViewConfigRepair so a layout switch can carry
  // minimumColumns over. Uses the real view-context functions, not a mock: the
  // question here is the wiring between repairConfig and that module.
  it('hands the previously recorded kind to planViewConfigRepair as previousKind', () => {
    const view = repairStub();
    recordConfigKind(view.config, 'masonry');
    planViewConfigRepair.mockReturnValue(new Map());

    repairConfig.call(view);

    expect(planViewConfigRepair).toHaveBeenCalledWith(
      {},
      'grid',
      undefined,
      'masonry'
    );
  });

  it('records its own kind once the patch is applied', () => {
    const view = repairStub();
    planViewConfigRepair.mockReturnValue(new Map());

    repairConfig.call(view);

    expect(lastRenderedKind(view.config)).toBe('grid');
  });

  // A code block never gets writes, so it must neither carry a previous kind
  // into planViewConfigRepair nor record one of its own — both guarded by the
  // same fileless bail this suite already covers for config.set.
  it('does not record a fileless config', () => {
    const view = repairStub(false);

    repairConfig.call(view);

    expect(lastRenderedKind(view.config)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// readCurrentSettings — the render path's fallback for a config repairConfig()
// has not initialized yet
// ---------------------------------------------------------------------------

describe('readCurrentSettings — new-view fallback', () => {
  const readCurrentSettings = (
    CardViewShared.prototype as unknown as {
      readCurrentSettings: (this: object) => ResolvedSettings;
    }
  ).readCurrentSettings;

  /** Real prototype, so the plugin getter, the new-view predicate and the whole read path run. The config stores nothing, as a view Obsidian just created does; `hasFile: false` is the code-block case. */
  function settingsStub(
    options: { template?: SettingsTemplate; hasFile?: boolean } = {}
  ): object {
    const config = Object.assign(
      createBasesConfigStub(
        {},
        {
          file: options.hasFile === false ? false : undefined,
          order: ['file.name', 'note.heading'],
        }
      ),
      // What the read path's property-name-above map and sort lookup call besides get and getOrder
      { getDisplayName: (id: string) => id, getSort: () => [] }
    );
    return Object.assign(Object.create(CardViewShared.prototype), {
      app: {
        plugins: {
          plugins: {
            'dynamic-views': {
              persistenceManager: {
                getPluginSettings: () => PLUGIN_SETTINGS,
                getSettingsTemplate: vi.fn(() => options.template),
              },
            },
          },
        },
      },
      viewKind: 'grid',
      config,
      allProperties: [],
      lastRenderedSettings: null,
      lastRenderedConfig: null,
    }) as object;
  }

  it('seeds file.name as the title of an uninitialized file-backed view', () => {
    expect(readCurrentSettings.call(settingsStub()).titleProperty).toBe(
      'file.name'
    );
  });

  it("lets a saved template's title beat the seed", () => {
    const view = settingsStub({ template: { titleProperty: 'note.heading' } });

    expect(readCurrentSettings.call(view).titleProperty).toBe('note.heading');
  });

  // A code block has no file to carry the marker, so it would read as new on
  // every render — it keeps whatever its own YAML says instead, here nothing.
  it('gives a fileless code-block view neither the seed nor the template', () => {
    const view = settingsStub({
      hasFile: false,
      template: { titleProperty: 'note.heading', imageFormat: 'cover' },
    });

    const settings = readCurrentSettings.call(view);

    expect(settings.titleProperty).toBe('');
    expect(settings.imageFormat).toBe('thumbnail');
  });
});

// ---------------------------------------------------------------------------
// loadCollapsedGroupsForView — when the fold store is re-read
// ---------------------------------------------------------------------------

/** Shared by both views, each calling it once per data update. The store may be read on the first render and on a view-name change, and at no other time: in between, the in-memory Set is authoritative, and an update triggered by another plugin's option change arrives with stale persistence that would wipe it. */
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
      collapsedGroupsViewName: undefined,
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

// Decides whether a changed card set sends the pane to the top: only a change the user made to what the query selects does — a note created or edited into the view keeps the place, as native Bases views do.
describe('consumeQueryScopeChange', () => {
  type ScopeConfig = { query?: { filters?: unknown }; filters?: unknown };
  type ScopeView = {
    config: ScopeConfig;
    data: object;
    consumeQueryScopeChange(): boolean;
  };
  const makeView = (config: ScopeConfig) =>
    Object.assign(Object.create(CardViewShared.prototype), {
      config,
      data: {},
      lastScopeConfig: null,
      lastFiltersKey: '',
      queryScopeChangePending: false,
      lastScopeData: null,
    }) as ScopeView;
  /** A Bases notification: each one brings a new data object. */
  const notify = (view: ScopeView) => {
    view.data = {};
    return view.consumeQueryScopeChange();
  };

  it('counts the first render as changed', () => {
    expect(makeView({}).consumeQueryScopeChange()).toBe(true);
  });

  it('reports nothing while the config and its filters stay the same', () => {
    const view = makeView({ query: { filters: { rule: 'a' } } });
    view.consumeQueryScopeChange();
    expect(notify(view)).toBe(false);
  });

  it('reports a global filter edit', () => {
    const view = makeView({ query: { filters: { rule: 'a' } } });
    view.consumeQueryScopeChange();
    view.config.query = { filters: { rule: 'b' } };
    expect(notify(view)).toBe(true);
  });

  it('reports a view filter added or removed', () => {
    const view = makeView({});
    view.consumeQueryScopeChange();
    view.config.filters = { rule: 'a' };
    expect(notify(view)).toBe(true);
    delete view.config.filters;
    expect(notify(view)).toBe(true);
  });

  it('reports a switch to another view, even with the same filters', () => {
    const view = makeView({});
    view.consumeQueryScopeChange();
    view.config = {};
    expect(notify(view)).toBe(true);
  });

  // A late config recheck, the trailing throttle or a settings event runs with the new config but the data the last render saw: the change waits for the results Bases computes from the new scope
  it('keeps a change pending through updates that reuse the previous data', () => {
    const view = makeView({});
    view.consumeQueryScopeChange();
    view.config.filters = { rule: 'a' };
    expect(view.consumeQueryScopeChange()).toBe(false);
    expect(view.consumeQueryScopeChange()).toBe(false);
    expect(notify(view)).toBe(true);
    expect(notify(view)).toBe(false);
  });

  it('reports a change once, however many notifications follow', () => {
    const view = makeView({});
    view.consumeQueryScopeChange();
    view.config = {};
    expect(notify(view)).toBe(true);
    expect(view.consumeQueryScopeChange()).toBe(false);
    expect(notify(view)).toBe(false);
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

  // A direction flip moves the key — it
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
 *  the settle pass runs only when a test steps it. Honors cancellation. */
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
  idleTopLeftPath: string | null;
  motionTopLeftPath: string | null;
  motionAtReflow: boolean;
  motionBurst: boolean;
  scheduleResizeSettle(width: number): void;
  teardownResizeSettle(): void;
  trackViewScroll(): void;
  resizeRestoreAnchorPath(): string | null;
  resizeAnchorPath(): string | null;
  recordIdleTopLeft(): void;
  onLayoutSettled(): void;
  getKeyboardNavContainer(): HTMLElement | null;
}

/** Built on the real prototype so topmostVisibleCardPath, viewTopInset and
 *  focusedCardPath all run. Field initializers do not, so the settle state the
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
    idleTopLeftPath: null,
    scrollMotionAt: -Infinity,
    scrollMotionWidth: -1,
    scrollMotionTop: 0,
    scrollMotionPrevAt: -Infinity,
    scrollMotionPrevTop: 0,
    motionTopLeftPath: null,
    motionRecordFrozen: false,
    motionAtReflow: false,
    motionBurst: false,
    overflowHoldRelease: null,
    landedAnchorPath: null,
    lastSettleWidth: -1,
    resizeEventSeq: 0,
    resizeSettleRafId: null,
    resizeSettleIntentDispose: null,
    // Nothing visibly focused in these tests — resizeAnchorPath falls through to the DOM read.
    getKeyboardNavContainer: () => null,
    // No card was ever focused, so recording the top-left card puts the tab stop on it
    cardNavMemory: { lastFocusedPath: null, hoveredCard: null },
    cardRenderer: { moveTabStop: vi.fn() },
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

/** Stubs `scrollEl.clientWidth` as a value the test can change mid-run, returning the setter. */
function stubClientWidth(
  el: HTMLElement,
  initial: number
): (width: number) => void {
  let width = initial;
  Object.defineProperty(el, 'clientWidth', {
    configurable: true,
    get: () => width,
  });
  return (next: number) => {
    width = next;
  };
}

describe('fullScreenNotchInset', () => {
  /** Runs the shipped method against a body carrying `safeTop` as its safe area inset, the way Obsidian publishes it. */
  function notchInset(safeTop: number, portTop: number): number {
    const containerEl = document.createElement('div');
    document.body.appendChild(containerEl);
    document.body.style.setProperty('--safe-area-inset-top', `${safeTop}px`);
    try {
      const view = Object.assign(Object.create(CardViewShared.prototype), {
        containerEl,
      }) as { fullScreenNotchInset(portTop: number): number };
      return view.fullScreenNotchInset(portTop);
    } finally {
      document.body.style.removeProperty('--safe-area-inset-top');
      containerEl.remove();
    }
  }

  it('covers the whole band when the pane top sits at the screen top (iOS bars hidden)', () => {
    expect(notchInset(47, 0)).toBe(47);
  });

  it('covers nothing when the pane starts below the band (bars shown)', () => {
    expect(notchInset(47, 151)).toBe(0);
  });

  it('covers only the part of the band the pane runs under', () => {
    expect(notchInset(47, 20)).toBe(27);
  });

  it('covers nothing without a band, even for a pane scrolled above the window', () => {
    expect(notchInset(0, -300)).toBe(0);
  });
});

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

  // Re-picking each poll would follow the drag instead of resisting it: the
  // anchor scrolls away and a later poll adopts whatever is topmost by then.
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

  // Landing even a fraction of a pixel below the mark left the row above a
  // sliver on screen; the sliver still counts as the top-left card, so the next
  // resize anchored that row and the view climbed one.
  describe('landing at the mark', () => {
    /** Replaces the harness scrollTop with one that stores what `store` makes of each write, like an engine rounding or clamping it. */
    function scrollTopStoring(
      view: SettleView,
      store: (written: number) => number
    ): { value: () => number; writes: () => number } {
      let value = 1000;
      let writes = 0;
      Object.defineProperty(view.scrollEl, 'scrollTop', {
        configurable: true,
        get: () => value,
        set: (v: number) => {
          value = store(v);
          writes++;
        },
      });
      return { value: () => value, writes: () => writes };
    }

    function startBurst(): {
      view: ReturnType<typeof settleView>;
      card: HTMLElement;
      gap: number;
    } {
      const view = settleView();
      const card = addCard(view, 'a.md', { top: 10, left: 0, height: 100 });
      view.scheduleResizeSettle(800);
      view.scheduleResizeSettle(700);
      return { view, card, gap: getCardSpacing(view.containerEl) };
    }

    it('parks a mark a fraction of a pixel away on the next whole pixel, never below it', () => {
      const { view, card, gap } = startBurst();

      stubRect(card, { top: gap + 0.4, left: 0, height: 100 });
      frames.step();

      expect(view.scrollTopValue()).toBe(1001);
    });

    it('leaves an anchor under a pixel above its mark alone', () => {
      const { view, card, gap } = startBurst();
      const scroll = scrollTopStoring(view, (v) => v);

      stubRect(card, { top: gap - 0.6, left: 0, height: 100 });
      frames.step();

      expect(scroll.writes()).toBe(0);
    });

    it('still pulls down an anchor sitting well above its mark', () => {
      const { view, card, gap } = startBurst();

      stubRect(card, { top: gap - 3, left: 0, height: 100 });
      frames.step();

      expect(view.scrollTopValue()).toBe(997);
    });

    // Chromium rounds a write to the nearest device pixel, so at a fractional
    // ratio a whole-pixel write can still fall short of the mark.
    it('steps one pixel further when the engine rounds the write short of the mark', () => {
      const { view, card, gap } = startBurst();
      const scroll = scrollTopStoring(
        view,
        (v) => Math.round(v * 2.625) / 2.625
      );

      // Mark 1100.98: a write of 1101 is stored as 1100.952
      stubRect(card, { top: gap + 100.98, left: 0, height: 100 });
      frames.step();

      expect(scroll.value()).toBeGreaterThanOrEqual(1100.98);
      expect(scroll.value()).toBeLessThan(1102.5);
    });

    // Per the user, back-and-forth resizes keep one card at the top until the
    // view scrolls away from it: in Masonry the 1px rule alone picks a card
    // overhanging from another column after every landing (measured: four
    // resizes pushed the original card 276px down).
    describe('the landed anchor', () => {
      function landWithOverhang(): {
        view: ReturnType<typeof settleView>;
        landed: HTMLElement;
        gap: number;
      } {
        const view = settleView();
        const gap = getCardSpacing(view.containerEl);
        const landed = addCard(view, 'landed.md', {
          top: gap,
          left: 0,
          height: 100,
        });
        // Another column's card, starting above the pane top and overhanging it
        addCard(view, 'overhang.md', { top: -80, left: 200, height: 200 });
        view.idleTopLeftPath = 'landed.md';
        view.scheduleResizeSettle(800);
        view.scheduleResizeSettle(700);
        return { view, landed, gap };
      }

      function runToRelease(view: SettleView): void {
        for (let i = 0; i < 200 && view.settleAnchorPath !== null; i++) {
          frames.step();
        }
      }

      it('stays the top-left record while it sits at its mark', () => {
        const { view } = landWithOverhang();
        runToRelease(view);

        view.recordIdleTopLeft();

        expect(view.idleTopLeftPath).toBe('landed.md');
        expect(view.resizeAnchorPath()).toBe('landed.md');
      });

      it('yields to the 1px rule for good once the view scrolls away from it', () => {
        const { view, landed, gap } = landWithOverhang();
        runToRelease(view);

        stubRect(landed, { top: gap + 40, left: 0, height: 100 });
        view.recordIdleTopLeft();
        expect(view.idleTopLeftPath).toBe('overhang.md');

        // Scrolling back does not bring the hold back
        stubRect(landed, { top: gap, left: 0, height: 100 });
        view.recordIdleTopLeft();
        expect(view.idleTopLeftPath).toBe('overhang.md');
      });

      it('is not held when the user cuts the pass short', () => {
        const { view } = landWithOverhang();

        view.scrollEl.dispatchEvent(new WheelEvent('wheel'));
        view.recordIdleTopLeft();

        expect(view.idleTopLeftPath).toBe('overhang.md');
      });

      it('is dropped at teardown', () => {
        const { view } = landWithOverhang();
        runToRelease(view);

        view.teardownResizeSettle();
        view.recordIdleTopLeft();

        expect(view.idleTopLeftPath).toBe('overhang.md');
      });
    });

    // A clamped write at the end of the content moves nothing; counted as
    // steady, the pass releases instead of writing every frame to its hard cap.
    it('releases when the mark lies past the end of the content', () => {
      const { view, card } = startBurst();
      scrollTopStoring(view, (v) => Math.min(v, 1000));

      stubRect(card, { top: 200, left: 0, height: 100 });
      for (let i = 0; i < 150 && view.settleAnchorPath !== null; i++) {
        frames.step();
      }

      expect(view.settleAnchorPath).toBeNull();
    });
  });

  // The poll runs every frame of the burst, so a container-wide attribute query
  // per frame would be wasted while the same element stays mounted.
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

  // A rotation mid-scroll must not anchor on idleTopLeftPath, which stays stale until the scroll goes idle — so the settle pass needs its own, per-scroll top-left record and a velocity-based verdict for "a scroll just moved this view".
  describe('trackViewScroll / scrollWasInMotion', () => {
    // 16ms apart, 8px moved — 0.5px/ms, above the motion threshold.
    it('freezes the pre-reflow top-left card through a width change and starts the pass on it', () => {
      Platform.isMobile = true;
      try {
        const view = settleView();
        const setWidth = stubClientWidth(view.scrollEl, 800);
        view.scheduleResizeSettle(800);
        const pre = addCard(view, 'pre.md', { top: 10, left: 0, height: 100 });
        const post = addCard(view, 'post.md', {
          top: 200,
          left: 0,
          height: 100,
        });

        const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
        view.trackViewScroll(); // bootstrap: width -1 -> 800
        view.trackViewScroll(); // first same-width scroll

        now.mockReturnValue(1016);
        view.scrollEl.scrollTop = 1008; // +8px over 16ms
        view.trackViewScroll(); // second same-width scroll

        // The reflow reorders which card is topmost.
        stubRect(pre, { top: 300, left: 0, height: 100 });
        stubRect(post, { top: 5, left: 0, height: 100 });

        now.mockReturnValue(1020);
        setWidth(700);
        view.trackViewScroll(); // the reflow's own scroll, at the new width

        expect(view.motionAtReflow).toBe(true);
        expect(view.motionTopLeftPath).toBe('pre.md');

        view.scheduleResizeSettle(700); // first width callback
        expect(view.motionBurst).toBe(true);
        expect(view.settleAnchorPath).toBe('pre.md');

        view.scheduleResizeSettle(650); // second width callback, same burst
        expect(view.settleAnchorPath).toBe('pre.md');

        view.teardownResizeSettle();
      } finally {
        Platform.isMobile = false;
      }
    });

    // Control: 0.3px over the same 16ms — below the motion threshold.
    it('does not classify a slow scroll as motion, and the pass still starts on the record', () => {
      Platform.isMobile = true;
      try {
        const view = settleView();
        const setWidth = stubClientWidth(view.scrollEl, 800);
        view.scheduleResizeSettle(800);
        addCard(view, 'a.md', { top: 10, left: 0, height: 100 });

        const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
        view.trackViewScroll(); // bootstrap
        view.trackViewScroll(); // first same-width scroll

        now.mockReturnValue(1016);
        view.scrollEl.scrollTop = 1000.3; // +0.3px over 16ms
        view.trackViewScroll(); // second same-width scroll

        now.mockReturnValue(1020);
        setWidth(700);
        view.trackViewScroll(); // the reflow's own scroll, at the new width
        expect(view.motionAtReflow).toBe(false);

        view.scheduleResizeSettle(700);

        expect(view.motionBurst).toBe(false);
        expect(view.settleAnchorPath).toBe('a.md');

        view.teardownResizeSettle();
      } finally {
        Platform.isMobile = false;
      }
    });

    // A velocity is only meaningful within one width — the pair is discarded across a width change.
    it('does not count a single same-width scroll after a width change as motion', () => {
      const view = settleView();
      const setWidth = stubClientWidth(view.scrollEl, 800);
      view.scheduleResizeSettle(800);
      addCard(view, 'a.md', { top: 10, left: 0, height: 100 });

      const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
      view.trackViewScroll(); // bootstrap at 800

      now.mockReturnValue(1010);
      setWidth(700);
      view.trackViewScroll(); // width change: discards the sample pair

      now.mockReturnValue(1026);
      view.scrollEl.scrollTop = 1100;
      view.trackViewScroll(); // one same-width scroll at 700 — no partner to pair with

      expect(
        (
          view as unknown as { scrollWasInMotion(): boolean }
        ).scrollWasInMotion()
      ).toBe(false);

      view.teardownResizeSettle();
    });

    it('does not freeze the record on the first scroll at width -1, so the next same-width scroll updates it', () => {
      Platform.isMobile = true;
      try {
        const view = settleView();
        stubClientWidth(view.scrollEl, 800);
        view.scheduleResizeSettle(800);
        addCard(view, 'a.md', { top: 10, left: 0, height: 100 });
        vi.spyOn(performance, 'now').mockReturnValue(1000);

        view.trackViewScroll(); // first-ever call: width -1 -> 800
        expect(view.motionTopLeftPath).toBeNull();

        view.trackViewScroll(); // genuine same-width scroll
        expect(view.motionTopLeftPath).toBe('a.md');

        view.teardownResizeSettle();
      } finally {
        Platform.isMobile = false;
      }
    });
  });

  describe('killMomentum', () => {
    const killMomentum = (view: SettleView) =>
      (view as unknown as { killMomentum(): void }).killMomentum();

    it('hides the scroller overflow for two frames on mobile, then restores', () => {
      Platform.isMobile = true;
      try {
        const view = settleView();
        killMomentum(view);

        expect(
          view.scrollEl.classList.contains('dynamic-views-momentum-kill')
        ).toBe(true);
        frames.step();
        expect(
          view.scrollEl.classList.contains('dynamic-views-momentum-kill')
        ).toBe(true);
        frames.step();
        expect(
          view.scrollEl.classList.contains('dynamic-views-momentum-kill')
        ).toBe(false);
      } finally {
        Platform.isMobile = false;
      }
    });

    it('never adds the class on desktop', () => {
      const view = settleView();
      killMomentum(view);

      expect(
        view.scrollEl.classList.contains('dynamic-views-momentum-kill')
      ).toBe(false);
    });
  });

  describe('momentum fuse', () => {
    // Deceleration re-basing onto the pinned position on every poll: the pre-write
    // scrollTop reads 300px past the last write once one exists, tripping the
    // "far" arm on the second poll after the first write.
    it('stops writing once a surviving glide keeps overriding the pin, and drops the anchor', () => {
      const view = settleView();
      stubClientWidth(view.scrollEl, 800);
      view.scheduleResizeSettle(800);
      addCard(view, 'a.md', { top: 400, left: 0, height: 100 });
      view.motionAtReflow = true;

      let lastWrittenExternally: number | null = null;
      let writeCount = 0;
      Object.defineProperty(view.scrollEl, 'scrollTop', {
        configurable: true,
        get: () =>
          lastWrittenExternally === null ? 1000 : lastWrittenExternally + 300,
        set: (v: number) => {
          lastWrittenExternally = v;
          writeCount++;
        },
      });

      view.scheduleResizeSettle(700);
      expect(writeCount).toBe(0);

      frames.step(); // poll 1 — first write
      expect(writeCount).toBe(1);

      frames.step(); // poll 2 — second write; the far arm reaches its first frame
      expect(writeCount).toBe(2);

      frames.step(); // poll 3 — the far arm trips; no write
      expect(writeCount).toBe(2);
      expect(view.settleAnchorPath).toBeNull();

      frames.step(); // poll 4 — still tripped
      expect(writeCount).toBe(2);

      view.teardownResizeSettle();
    });
  });

  describe('resizeAnchorPath mid-scroll', () => {
    it('desktop: prefers the live top-left over a stale idle record during a motion burst', () => {
      Platform.isMobile = false;
      const view = settleView();
      addCard(view, 'live.md', { top: 10, left: 0, height: 100 });
      view.idleTopLeftPath = 'stale.md';
      view.motionBurst = true;

      expect(view.resizeAnchorPath()).toBe('live.md');
    });
  });

  describe('resizeRestoreAnchorPath', () => {
    it('returns a held settleAnchorPath over anything else', () => {
      const view = settleView();
      addCard(view, 'a.md', { top: 10, left: 0, height: 100 });
      view.settleAnchorPath = 'held.md';

      expect(view.resizeRestoreAnchorPath()).toBe('held.md');
    });

    it('falls through to the visibly focused card when nothing is held', () => {
      const view = settleView();
      const card = addCard(view, 'focused.md', {
        top: 10,
        left: 0,
        height: 100,
      });
      card.tabIndex = -1;
      card.focus();
      setKeyboardNavActive(view.containerEl, true);
      view.getKeyboardNavContainer = () => view.containerEl;

      expect(view.resizeRestoreAnchorPath()).toBe('focused.md');
    });

    it('returns null with nothing held and nothing visibly focused', () => {
      const view = settleView();
      addCard(view, 'a.md', { top: 10, left: 0, height: 100 });

      expect(view.resizeRestoreAnchorPath()).toBeNull();
    });
  });
});

// ---------------------------------------------------------------------------
// onLayoutSettled — the tab stop stays on the last-focused card while all of it shows in the pane, else on the top-left card
// ---------------------------------------------------------------------------

describe('onLayoutSettled: the tab stop', () => {
  // tests/setup.ts installs a CSS stub carrying only supports(); the card query escapes its path
  const cssGlobal = CSS as unknown as { escape?: (value: string) => string };

  beforeEach(() => {
    cssGlobal.escape = (value) => value.replace(/["\\]/g, '\\$&');
  });

  afterEach(() => {
    delete cssGlobal.escape;
    document.body.replaceChildren();
  });

  /** A settle view, its 500px pane at top 0, with the last-focused note recorded as `lastFocusedPath` and, unless `topLeft` is false, a card at the pane's top-left. */
  function tabStopView(
    lastFocusedPath: string | null,
    { topLeft = true }: { topLeft?: boolean } = {}
  ) {
    const view = settleView();
    // A pane with a box: jsdom lays nothing out, and a pane 0 tall and 0 wide reads as hidden
    Object.defineProperty(view.scrollEl, 'clientHeight', {
      configurable: true,
      value: 500,
    });
    const moveTabStop = vi.fn();
    Object.assign(view, {
      cardNavMemory: { lastFocusedPath, hoveredCard: null },
      cardRenderer: { moveTabStop },
    });
    const topLeftCard = topLeft
      ? addCard(view, 'top-left.md', { top: 10, left: 0, height: 100 })
      : null;
    return { view, moveTabStop, topLeft: topLeftCard };
  }

  it('keeps the stop on the last-focused card while it shows whole inside the pane', () => {
    const { view, moveTabStop } = tabStopView('focused.md');
    const focused = addCard(view, 'focused.md', {
      top: 300,
      left: 200,
      height: 100,
    });

    view.onLayoutSettled();

    expect(view.idleTopLeftPath).toBe('top-left.md');
    expect(moveTabStop).toHaveBeenCalledExactlyOnceWith(focused);
  });

  // Chromium's focus scroll centers a card that shows only in part: measured, a card 56px above the pane top moved the pane 393px when Tab focused it
  it('hands the stop to the top-left card when the last-focused card is cut by the pane edge', () => {
    const { view, moveTabStop, topLeft } = tabStopView('focused.md');
    addCard(view, 'focused.md', { top: 450, left: 200, height: 100 });

    view.onLayoutSettled();

    expect(moveTabStop).toHaveBeenCalledExactlyOnceWith(topLeft);
  });

  it('skips a top-left card the pane top cuts for the first card that shows whole', () => {
    const { view, moveTabStop } = tabStopView(null, { topLeft: false });
    addCard(view, 'cut.md', { top: -56, left: 0, height: 100 });
    const whole = addCard(view, 'whole.md', { top: 60, left: 0, height: 100 });

    view.onLayoutSettled();

    expect(view.idleTopLeftPath).toBe('cut.md');
    expect(moveTabStop).toHaveBeenCalledExactlyOnceWith(whole);
  });

  // Cards taller than the pane: Chromium scrolls a card that covers the pane not at all, and one showing a sliver a long way
  it('takes the card that shows most when no card shows whole', () => {
    const { view, moveTabStop } = tabStopView(null, { topLeft: false });
    addCard(view, 'sliver.md', { top: -895, left: 0, height: 900 });
    const covering = addCard(view, 'covering.md', {
      top: 15,
      left: 0,
      height: 900,
    });

    view.onLayoutSettled();

    expect(view.idleTopLeftPath).toBe('sliver.md');
    expect(moveTabStop).toHaveBeenCalledExactlyOnceWith(covering);
  });

  // Tab would focus a card above the pane, and the browser's focus scroll would throw the pane back to it
  it('hands the stop to the top-left card once the last-focused card has scrolled out of the pane', () => {
    const { view, moveTabStop, topLeft } = tabStopView('focused.md');
    addCard(view, 'focused.md', { top: -900, left: 0, height: 100 });

    view.onLayoutSettled();

    expect(moveTabStop).toHaveBeenCalledExactlyOnceWith(topLeft);
  });

  it('hands the stop to the top-left card when the last-focused card is content-hidden', () => {
    const { view, moveTabStop, topLeft } = tabStopView('focused.md');
    const focused = addCard(view, 'focused.md', {
      top: 300,
      left: 0,
      height: 100,
    });
    focused.classList.add(CONTENT_HIDDEN_CLASS);

    view.onLayoutSettled();

    expect(moveTabStop).toHaveBeenCalledExactlyOnceWith(topLeft);
  });

  // A full render that left the note's card unmounted, or dropped the note from the results
  it('hands the stop to the top-left card when no card renders the last-focused note', () => {
    const { view, moveTabStop, topLeft } = tabStopView('gone.md');

    view.onLayoutSettled();

    expect(moveTabStop).toHaveBeenCalledExactlyOnceWith(topLeft);
  });

  it('puts a stop no card has taken focus on onto the top-left card', () => {
    const { view, moveTabStop, topLeft } = tabStopView(null);
    addCard(view, 'above.md', { top: -900, left: 0, height: 100 });

    view.onLayoutSettled();

    expect(moveTabStop).toHaveBeenCalledExactlyOnceWith(topLeft);
  });

  // A background tab measures every card at zero, so each would pass as wholly on screen: the stop would move to a card never checked against the pane
  it('leaves the stop alone in a pane with no box, reading no card', () => {
    const { view, moveTabStop } = tabStopView('focused.md');
    Object.defineProperty(view.scrollEl, 'clientHeight', {
      configurable: true,
      value: 0,
    });
    const zero = { top: 0, left: 0, height: 0 };
    stubRect(view.scrollEl, zero);
    for (const card of view.containerEl.querySelectorAll<HTMLElement>(
      '.card'
    )) {
      stubRect(card, zero);
    }
    const focused = addCard(view, 'focused.md', zero);
    const readFocused = vi.spyOn(focused, 'getBoundingClientRect');

    view.onLayoutSettled();
    expect(moveTabStop).not.toHaveBeenCalled();

    readFocused.mockClear();
    (view as unknown as { placeTabStopInPane(): void }).placeTabStopInPane();
    expect(moveTabStop).not.toHaveBeenCalled();
    expect(readFocused).not.toHaveBeenCalled();
  });

  it('records the top-left card without placing the stop when recordIdleTopLeft runs alone', () => {
    const { view, moveTabStop } = tabStopView(null);

    view.recordIdleTopLeft();

    expect(view.idleTopLeftPath).toBe('top-left.md');
    expect(moveTabStop).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// visiblyFocusedCardPath — DOM focus gated on the ring actually showing
// ---------------------------------------------------------------------------

describe('visiblyFocusedCardPath', () => {
  interface FocusView {
    containerEl: HTMLElement;
    getKeyboardNavContainer(): HTMLElement | null;
    visiblyFocusedCardPath(): string | null;
  }

  /** A DOM-focused card inside a container whose keyboard nav is active as given. */
  function focusView(navActive: boolean): {
    view: FocusView;
    card: HTMLElement;
  } {
    const containerEl = document.createElement('div');
    document.body.appendChild(containerEl);
    const card = document.createElement('div');
    card.className = 'card';
    card.tabIndex = -1;
    card.dataset.path = 'a.md';
    containerEl.appendChild(card);
    card.focus();
    setKeyboardNavActive(containerEl, navActive);
    const view = Object.assign(Object.create(CardViewShared.prototype), {
      containerEl,
      getKeyboardNavContainer: () => containerEl,
    }) as FocusView;
    return { view, card };
  }

  afterEach(() => document.body.replaceChildren());

  // A tap leaves the card with DOM focus but no ring — must not win a resize anchor race.
  it('ignores a DOM-focused card while keyboard nav is not visibly active', () => {
    const { view, card } = focusView(false);
    expect(document.activeElement).toBe(card);
    expect(view.visiblyFocusedCardPath()).toBeNull();
  });

  it('returns the focused card while keyboard nav is visibly active', () => {
    const { view, card } = focusView(true);
    expect(document.activeElement).toBe(card);
    expect(view.visiblyFocusedCardPath()).toBe('a.md');
  });
});

// ---------------------------------------------------------------------------
// isCullExempt — the cull guard both views' unmountVirtualItem ask first
// ---------------------------------------------------------------------------

describe('isCullExempt', () => {
  interface CullView {
    settleAnchorPath: string | null;
    idleTopLeftPath: string | null;
    motionTopLeftPath: string | null;
    getKeyboardNavContainer(): HTMLElement | null;
    isCullExempt(el: HTMLElement): boolean;
  }

  /** A view whose keyboard-nav container holds one card at `a.md`, with nothing recorded and the ring off. */
  function cullView(): {
    view: CullView;
    container: HTMLElement;
    card: HTMLElement;
  } {
    const container = document.body.appendChild(document.createElement('div'));
    const card = container.appendChild(document.createElement('div'));
    card.className = 'card';
    card.tabIndex = -1;
    card.dataset.path = 'a.md';
    const view = Object.assign(Object.create(CardViewShared.prototype), {
      settleAnchorPath: null,
      idleTopLeftPath: null,
      motionTopLeftPath: null,
      getKeyboardNavContainer: () => container,
    }) as CullView;
    return { view, container, card };
  }

  afterEach(() => document.body.replaceChildren());

  it('spares the focused card while the ring shows', () => {
    const { view, container, card } = cullView();
    card.focus();
    setKeyboardNavActive(container, true);
    expect(view.isCullExempt(card)).toBe(true);
  });

  // A card focused by a click, or handed focus by the image viewer's close, has no ring to lose
  it('culls the focused card while the ring is off', () => {
    const { view, card } = cullView();
    card.focus();
    expect(view.isCullExempt(card)).toBe(false);
  });

  it('culls an unfocused card while the ring shows', () => {
    const { view, container, card } = cullView();
    setKeyboardNavActive(container, true);
    expect(view.isCullExempt(card)).toBe(false);
  });

  it.each([
    'settleAnchorPath',
    'idleTopLeftPath',
    'motionTopLeftPath',
  ] as const)('spares the unfocused card %s names, ring off', (anchor) => {
    const { view, card } = cullView();
    view[anchor] = 'a.md';
    expect(view.isCullExempt(card)).toBe(true);
  });

  it.each([
    'settleAnchorPath',
    'idleTopLeftPath',
    'motionTopLeftPath',
  ] as const)('culls a card %s does not name', (anchor) => {
    const { view, card } = cullView();
    view[anchor] = 'other.md';
    expect(view.isCullExempt(card)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// resizeAnchorPath — the idle top-left record vs. a live DOM read
// ---------------------------------------------------------------------------

describe('resizeAnchorPath', () => {
  interface AnchorView {
    containerEl: HTMLElement;
    scrollEl: HTMLElement;
    idleTopLeftPath: string | null;
    getKeyboardNavContainer(): HTMLElement | null;
    resizeAnchorPath(): string | null;
  }

  // tests/setup.ts installs a CSS stub carrying only supports(); the anchor query escapes its path
  const cssGlobal = CSS as unknown as { escape?: (value: string) => string };

  function anchorView(): AnchorView {
    const scrollEl = document.createElement('div');
    const containerEl = document.createElement('div');
    scrollEl.appendChild(containerEl);
    document.body.appendChild(scrollEl);
    stubRect(scrollEl, { top: 0, left: 0, height: 500 });
    return Object.assign(Object.create(CardViewShared.prototype), {
      scrollEl,
      containerEl,
      idleTopLeftPath: null,
      // Nothing visibly focused in any test in this block.
      getKeyboardNavContainer: () => null,
    }) as AnchorView;
  }

  function mountCard(containerEl: HTMLElement, path: string): HTMLElement {
    const card = document.createElement('div');
    card.className = 'card';
    card.dataset.path = path;
    containerEl.appendChild(card);
    return card;
  }

  beforeEach(() => {
    cssGlobal.escape = (value) => value.replace(/["\\]/g, '\\$&');
  });

  afterEach(() => {
    delete cssGlobal.escape;
    document.body.replaceChildren();
  });

  it('prefers the idle record while its card is still mounted', () => {
    const view = anchorView();
    view.idleTopLeftPath = 'idle.md';
    mountCard(view.containerEl, 'idle.md');
    const other = mountCard(view.containerEl, 'other.md');
    stubRect(other, { top: 10, left: 0, height: 100 });

    expect(view.resizeAnchorPath()).toBe('idle.md');
  });

  it('falls back to a live DOM read once the idle record unmounts', () => {
    const view = anchorView();
    view.idleTopLeftPath = 'gone.md';
    const other = mountCard(view.containerEl, 'other.md');
    stubRect(other, { top: 10, left: 0, height: 100 });

    expect(view.resizeAnchorPath()).toBe('other.md');
  });
});

// ---------------------------------------------------------------------------
// Hidden pane and the reveal watch
// ---------------------------------------------------------------------------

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

// A render skipped while the pane was hidden replays at the reveal. Forcing it to a full render would rebuild every card on every tab return, even after an update that changed nothing
describe('replayHiddenRender', () => {
  const makeView = (cardCount: number) => {
    const view = Object.assign(Object.create(CardViewShared.prototype), {
      pendingHiddenRender: true,
      pendingRevealCssChanges: new Set(['cardTitleFontSize']),
      lastDataUpdateTime: { value: 1234 },
      virtualItems: Array.from({ length: cardCount }, () => ({})),
      invalidateRender: vi.fn(),
      flushRevealCssChanges: vi.fn(),
      onDataUpdated: vi.fn(),
    }) as {
      pendingHiddenRender: boolean;
      pendingRevealCssChanges: Set<string> | null;
      lastDataUpdateTime: { value: number };
      invalidateRender: ReturnType<typeof vi.fn>;
      flushRevealCssChanges: ReturnType<typeof vi.fn>;
      onDataUpdated: ReturnType<typeof vi.fn>;
      replayHiddenRender(keepsLayout: boolean): void;
    };
    return view;
  };

  it('lets the update choose its path when the cards keep their layout', () => {
    const view = makeView(3);
    view.replayHiddenRender(true);
    expect(view.invalidateRender).not.toHaveBeenCalled();
    expect(view.flushRevealCssChanges).toHaveBeenCalledTimes(1);
    expect(view.pendingHiddenRender).toBe(false);
    expect(view.lastDataUpdateTime.value).toBe(0);
    expect(view.onDataUpdated).toHaveBeenCalledTimes(1);
  });

  it('forces a full render at another width', () => {
    const view = makeView(3);
    view.replayHiddenRender(false);
    expect(view.invalidateRender).toHaveBeenCalledTimes(1);
    expect(view.flushRevealCssChanges).not.toHaveBeenCalled();
    expect(view.pendingRevealCssChanges).toBeNull();
    expect(view.onDataUpdated).toHaveBeenCalledTimes(1);
  });

  it('forces a full render when the pane has no cards yet', () => {
    const view = makeView(0);
    view.replayHiddenRender(true);
    expect(view.invalidateRender).toHaveBeenCalledTimes(1);
    expect(view.pendingRevealCssChanges).toBeNull();
  });
});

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
// Embedded pane watch — a cap raised by CSS reaches the view with no render
// ---------------------------------------------------------------------------

interface PaneWatchView {
  scrollEl: HTMLElement;
  embedScrollFade: { destroy: () => void } | null;
  onEmbedPaneResize: Mock;
  syncEmbedPaneObserver(): void;
  handleDocumentChange(): void;
}

/** Built on the real prototype so the watch, its teardown and the document change run as shipped; the per-view steps a document change also takes are stubbed. */
function paneWatchView(isEmbedded = true): PaneWatchView {
  return Object.assign(Object.create(CardViewShared.prototype), {
    isEmbedded,
    scrollEl: document.createElement('div'),
    containerEl: document.createElement('div'),
    embedScrollFade: null,
    hiddenRenderRevealObserver: null,
    renderState: { lastRenderHash: 'stale' },
    teardownObservers: vi.fn(),
    attachScrollKeyWatch: vi.fn(),
    onEmbedPaneResize: vi.fn(),
  }) as PaneWatchView;
}

describe('syncEmbedPaneObserver', () => {
  beforeEach(() => {
    StubResizeObserver.instances = [];
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver =
      StubResizeObserver;
  });

  // The first delivery is the height the render just filled
  it('calls the view back once per height change, not on the first delivery or an unchanged height', () => {
    const view = paneWatchView();
    view.syncEmbedPaneObserver();
    const observer = StubResizeObserver.instances[0];
    expect(observer.observed).toEqual([view.scrollEl]);

    observer.deliver(800, 600);
    observer.deliver(800, 600);
    expect(view.onEmbedPaneResize).not.toHaveBeenCalled();

    observer.deliver(800, 900);
    observer.deliver(800, 900);
    expect(view.onEmbedPaneResize).toHaveBeenCalledTimes(1);

    observer.deliver(800, 400);
    expect(view.onEmbedPaneResize).toHaveBeenCalledTimes(2);
  });

  // Called from scroll setup, which runs on every render
  it('builds one observer however many renders sync it', () => {
    const view = paneWatchView();

    view.syncEmbedPaneObserver();
    view.syncEmbedPaneObserver();

    expect(StubResizeObserver.instances).toHaveLength(1);
  });

  it('builds nothing for a standalone view', () => {
    paneWatchView(false).syncEmbedPaneObserver();

    expect(StubResizeObserver.instances).toHaveLength(0);
  });

  // A hidden pane shows nothing to fill, so only a return at a new height calls back
  it('ignores a hidden pane, measuring the return against the height last shown', () => {
    const view = paneWatchView();
    view.syncEmbedPaneObserver();
    const observer = StubResizeObserver.instances[0];

    observer.deliver(800, 600);
    observer.deliver(0, 0);
    observer.deliver(800, 600);
    expect(view.onEmbedPaneResize).not.toHaveBeenCalled();

    observer.deliver(0, 0);
    observer.deliver(800, 700);
    expect(view.onEmbedPaneResize).toHaveBeenCalledTimes(1);
  });

  // An observer built in the previous window stops delivering silently, so a popout move releases both and the next render rebuilds them
  it('is torn down with the fade on a document change', () => {
    const view = paneWatchView();
    const destroy = vi.fn();
    view.embedScrollFade = { destroy };
    view.syncEmbedPaneObserver();
    StubResizeObserver.instances[0].deliver(800, 600);

    view.handleDocumentChange();

    expect(destroy).toHaveBeenCalledTimes(1);
    expect(view.embedScrollFade).toBeNull();
    expect(StubResizeObserver.instances[0].disconnected).toBe(true);

    // The rebuilt watch's first delivery is a fresh baseline, whatever the old one saw
    view.syncEmbedPaneObserver();
    expect(StubResizeObserver.instances).toHaveLength(2);
    StubResizeObserver.instances[1].deliver(800, 300);
    expect(view.onEmbedPaneResize).not.toHaveBeenCalled();
  });
});

describe('onEmbedPaneResize', () => {
  /** Only what the handler reads, with both scroll steps as spies. */
  function handlerView(proto: object, hasUserScrolled: boolean) {
    return Object.assign(Object.create(proto), {
      hasUserScrolled,
      lastRenderedSettings: {} as ResolvedSettings,
      scheduleVirtualScrollSync: vi.fn(),
      checkAndLoadMore: vi.fn(),
    });
  }

  const views = [
    ['Grid', DynamicViewsGridView.prototype],
    ['Masonry', DynamicViewsMasonryView.prototype],
  ] as const;

  // Every loaded card has DOM until then, so the sync would only pay for a group offset read before bailing. A pane change is no user scroll, so the flag stays down.
  it.each(views)(
    '%s runs the fill check alone before the first user scroll',
    (_label, proto) => {
      const view = handlerView(proto, false);

      view.onEmbedPaneResize();

      expect(view.scheduleVirtualScrollSync).not.toHaveBeenCalled();
      expect(view.checkAndLoadMore).toHaveBeenCalledTimes(1);
      expect(view.hasUserScrolled).toBe(false);
    }
  );

  it.each(views)(
    '%s also syncs the virtual scroll once the user has scrolled',
    (_label, proto) => {
      const view = handlerView(proto, true);

      view.onEmbedPaneResize();

      expect(view.scheduleVirtualScrollSync).toHaveBeenCalledTimes(1);
      expect(view.checkAndLoadMore).toHaveBeenCalledTimes(1);
    }
  );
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
    virtualItems: VirtualItem[];
    virtualItemsByGroup: Map<string | undefined, { index: number }[]>;
    resolveInGroupSuccessor: Mock;
    getKeyboardNavContainer: Mock;
    mountVirtualItemByIndex: Mock;
    deferredDeleteFocus: { el: HTMLElement; path: string } | null;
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
    settled: true,
  };

  /** A prototype stub over six items, the successor's note at index 5. */
  function restoreStub(): RestoreStub {
    return Object.assign(Object.create(CardViewShared.prototype), {
      scrollEl: { scrollTop: 0 },
      virtualItems: Array.from(
        { length: 6 },
        (_, index) =>
          ({
            index,
            el: null,
            cardData: { path: index === 5 ? 'successor.md' : `${index}.md` },
          }) as unknown as VirtualItem
      ),
      virtualItemsByGroup: new Map(),
      resolveInGroupSuccessor: vi.fn(),
      getKeyboardNavContainer: vi.fn(() => null),
      mountVirtualItemByIndex: vi.fn(() => null),
      deferredDeleteFocus: null,
      lastRenderedSettings: null,
    }) as RestoreStub;
  }

  const focusDeferredDeleteSuccessor = (
    CardViewShared.prototype as unknown as {
      focusDeferredDeleteSuccessor: (this: RestoreStub) => void;
    }
  ).focusDeferredDeleteSuccessor;

  /** A focusable card in `parent`, returned as the successor the mount hook yields. */
  function stubSuccessor(
    view: RestoreStub,
    parent: HTMLElement = document.body
  ): HTMLElement {
    const card = document.createElement('div');
    card.className = 'card';
    card.tabIndex = -1;
    card.dataset.path = 'successor.md';
    parent.appendChild(card);
    view.virtualItemsByGroup.set(PENDING.groupKey, [{ index: 5 }]);
    view.resolveInGroupSuccessor.mockReturnValue(5);
    view.mountVirtualItemByIndex.mockReturnValue(card);
    return card;
  }

  /** A keyboard-nav container with its focus listeners, as bindKeyboardNavContainer sets one up, made the stub's. */
  function navContainer(view: RestoreStub): HTMLElement {
    const container = document.body.appendChild(document.createElement('div'));
    cleanups.push(initializeContainerFocus(container));
    view.getKeyboardNavContainer.mockReturnValue(container);
    return container;
  }

  const cleanups: (() => void)[] = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    document.body.replaceChildren();
  });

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

  it('focuses the successor straight away once the prompt has settled', () => {
    const view = restoreStub();
    const card = stubSuccessor(view);

    restoreFocusAfterDelete.call(view, PENDING);

    expect(document.activeElement).toBe(card);
    expect(card.classList.contains('dynamic-views-ring-held')).toBe(false);
    expect(view.deferredDeleteFocus).toBeNull();
    card.remove();
  });

  // Obsidian's unlinked-attachment question opens before the delete's render and holds the keyboard until it closes
  // Invariant 10: after keyboard input a script focus matches :focus-visible, so focusing before the no-fade activation would start the fade through handleFocusin
  it('switches the ring on before focusing the successor, so it shows without the fade', () => {
    const view = restoreStub();
    const container = navContainer(view);
    const card = stubSuccessor(view, container);
    matchFocusVisible(card);

    restoreFocusAfterDelete.call(view, PENDING);

    expect(document.activeElement).toBe(card);
    expect(isKeyboardNavActive(container)).toBe(true);
    expect(
      container.classList.contains('dynamic-views-keyboard-nav-fading')
    ).toBe(false);
  });

  it('holds the ring on the successor without taking focus while the prompt is still open', () => {
    const view = restoreStub();
    const card = stubSuccessor(view);

    restoreFocusAfterDelete.call(view, { ...PENDING, settled: false });

    expect(document.activeElement).not.toBe(card);
    expect(card.classList.contains('dynamic-views-ring-held')).toBe(true);
    expect(view.deferredDeleteFocus).toEqual({
      el: card,
      path: 'successor.md',
    });
    card.remove();
  });

  it('hands a held successor focus once the prompt settles, then drops the held ring', () => {
    const view = restoreStub();
    const card = stubSuccessor(view);
    restoreFocusAfterDelete.call(view, { ...PENDING, settled: false });

    focusDeferredDeleteSuccessor.call(view);

    expect(document.activeElement).toBe(card);
    expect(card.classList.contains('dynamic-views-ring-held')).toBe(false);
    expect(view.deferredDeleteFocus).toBeNull();
    card.remove();
  });

  // A full render landing while the attachment prompt is open replaces the held card, captures no focus (it sits in the prompt) and starts its new container with the ring off
  it("focuses the successor's new card, ring on without the fade, once a later render replaced the held one", () => {
    const view = restoreStub();
    const card = stubSuccessor(view);
    restoreFocusAfterDelete.call(view, { ...PENDING, settled: false });
    card.remove();
    const container = navContainer(view);
    const fresh = container.appendChild(document.createElement('div'));
    fresh.className = 'card';
    fresh.tabIndex = -1;
    matchFocusVisible(fresh);
    view.mountVirtualItemByIndex.mockReset().mockReturnValue(fresh);

    focusDeferredDeleteSuccessor.call(view);

    expect(view.mountVirtualItemByIndex).toHaveBeenCalledWith(5);
    expect(document.activeElement).toBe(fresh);
    expect(isKeyboardNavActive(container)).toBe(true);
    expect(
      container.classList.contains('dynamic-views-keyboard-nav-fading')
    ).toBe(false);
    expect(card.classList.contains('dynamic-views-ring-held')).toBe(false);
    expect(view.deferredDeleteFocus).toBeNull();
  });

  it('drops the held ring and focuses nothing when the replaced successor left the view', () => {
    const view = restoreStub();
    const card = stubSuccessor(view);
    restoreFocusAfterDelete.call(view, { ...PENDING, settled: false });
    card.remove();
    view.virtualItems = [];
    view.mountVirtualItemByIndex.mockReset();

    focusDeferredDeleteSuccessor.call(view);

    expect(view.mountVirtualItemByIndex).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
    expect(card.classList.contains('dynamic-views-ring-held')).toBe(false);
    expect(view.deferredDeleteFocus).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// captureCardFocus / restoreCardFocus — focus put back after a redraw
// ---------------------------------------------------------------------------

describe('card focus restore after a redraw', () => {
  interface RedrawFocusView {
    containerEl: HTMLElement;
    virtualItems: VirtualItem[];
    mountVirtualItemByIndex: Mock;
    captureCardFocus(): object | null;
    restoreCardFocus(snapshot: object | null): void;
  }

  const cleanups: (() => void)[] = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    document.body.replaceChildren();
  });

  /** A card for a.md as the renderer draws one: a property text element and two checkboxes, so a control's ordinal is tested past the first. */
  function drawCard(feed: HTMLElement): HTMLElement {
    const card = feed.appendChild(document.createElement('div'));
    card.className = 'card';
    card.tabIndex = -1;
    card.dataset.path = 'a.md';
    const text = card.appendChild(document.createElement('div'));
    text.tabIndex = -1;
    for (let i = 0; i < 2; i++) {
      card.appendChild(document.createElement('input')).type = 'checkbox';
    }
    return card;
  }

  /** A keyboard-nav container with its focus listeners, as bindKeyboardNavContainer sets one up. */
  function createFeed(root: HTMLElement): HTMLElement {
    const feed = root.appendChild(document.createElement('div'));
    cleanups.push(initializeContainerFocus(feed));
    return feed;
  }

  /** A view showing one card for a.md, with stand-ins for the two redraws that replace it. */
  function redrawHarness() {
    const root = document.body.appendChild(document.createElement('div'));
    let feed = createFeed(root);
    const card = drawCard(feed);
    const item = {
      index: 0,
      el: card,
      cardData: { path: 'a.md' },
    } as unknown as VirtualItem;
    const view = Object.assign(Object.create(CardViewShared.prototype), {
      containerEl: root,
      virtualItems: [item],
      // As both views': a mounted item's card comes straight back
      mountVirtualItemByIndex: vi.fn(() => item.el),
      getKeyboardNavContainer: () => feed,
    }) as RedrawFocusView;
    return {
      view,
      item,
      card,
      feed: () => feed,
      /** A full render: the keyboard-nav container and every card in it are replaced, and the note's item holds its new card. */
      fullRender(): HTMLElement {
        feed.remove();
        feed = createFeed(root);
        const fresh = drawCard(feed);
        item.el = fresh;
        return fresh;
      },
      /** An in-place update: the note's card alone is replaced, in the same container. */
      replaceCard(): HTMLElement {
        item.el?.remove();
        const fresh = drawCard(feed);
        item.el = fresh;
        return fresh;
      },
    };
  }

  it('puts focus and the ring back on a ring card a full render replaced, without the fade', () => {
    const h = redrawHarness();
    h.card.focus();
    setKeyboardNavActive(h.feed(), true, { animate: false });
    const snapshot = h.view.captureCardFocus();

    const fresh = h.fullRender();
    // As after keyboard input, so a focus made before the activation would start the fade through handleFocusin
    matchFocusVisible(fresh);
    expect(document.activeElement).toBe(document.body);
    h.view.restoreCardFocus(snapshot);

    expect(document.activeElement).toBe(fresh);
    expect(isKeyboardNavActive(h.feed())).toBe(true);
    expect(
      h.feed().classList.contains('dynamic-views-keyboard-nav-fading')
    ).toBe(false);
  });

  it('mounts the card when the rebuild left it unmounted, and focuses it shown', () => {
    const h = redrawHarness();
    h.card.focus();
    setKeyboardNavActive(h.feed(), true, { animate: false });
    const snapshot = h.view.captureCardFocus();

    const fresh = h.fullRender();
    fresh.classList.add(CONTENT_HIDDEN_CLASS);
    h.item.el = null;
    h.view.mountVirtualItemByIndex.mockReturnValue(fresh);
    h.view.restoreCardFocus(snapshot);

    expect(h.view.mountVirtualItemByIndex).toHaveBeenCalledWith(0);
    expect(document.activeElement).toBe(fresh);
    expect(fresh.classList.contains(CONTENT_HIDDEN_CLASS)).toBe(false);
  });

  it('puts focus back on a mouse-focused checkbox at the same ordinal, with no focus indicator and the ring left off', () => {
    const h = redrawHarness();
    h.card.querySelectorAll('input')[1].focus();
    const snapshot = h.view.captureCardFocus();

    const fresh = h.replaceCard();
    const box = fresh.querySelectorAll('input')[1];
    const focus = vi.spyOn(box, 'focus');
    h.view.restoreCardFocus(snapshot);

    expect(document.activeElement).toBe(box);
    expect(focus).toHaveBeenCalledWith({
      preventScroll: true,
      focusVisible: false,
    });
    expect(isKeyboardNavActive(h.feed())).toBe(false);
  });

  it('keeps the focus indicator of a keyboard-focused checkbox', () => {
    const h = redrawHarness();
    const box = h.card.querySelectorAll('input')[0];
    box.focus();
    matchFocusVisible(box);
    const snapshot = h.view.captureCardFocus();

    const freshBox = h.replaceCard().querySelectorAll('input')[0];
    const focus = vi.spyOn(freshBox, 'focus');
    h.view.restoreCardFocus(snapshot);

    expect(document.activeElement).toBe(freshBox);
    expect(focus).toHaveBeenCalledWith({
      preventScroll: true,
      focusVisible: true,
    });
  });

  it('leaves focus on body when the note lost the focused control', () => {
    const h = redrawHarness();
    h.card.querySelectorAll('input')[1].focus();
    const snapshot = h.view.captureCardFocus();

    h.replaceCard().querySelectorAll('input')[1].remove();
    h.view.restoreCardFocus(snapshot);

    expect(document.activeElement).toBe(document.body);
  });

  it('puts focus back on a ringless card without a focus indicator, the ring left off', () => {
    const h = redrawHarness();
    h.card.focus();
    const snapshot = h.view.captureCardFocus();

    const fresh = h.fullRender();
    const focus = vi.spyOn(fresh, 'focus');
    h.view.restoreCardFocus(snapshot);

    expect(document.activeElement).toBe(fresh);
    expect(focus).toHaveBeenCalledWith({
      preventScroll: true,
      focusVisible: false,
    });
    expect(isKeyboardNavActive(h.feed())).toBe(false);
  });

  // Engines before Chrome 145 and Safari 18.4 ignore focusVisible, so after keyboard input the script focus matches :focus-visible and handleFocusin lights the ring
  it('switches off a ring an engine ignoring focusVisible lit on a ringless card', () => {
    const h = redrawHarness();
    h.card.focus();
    const snapshot = h.view.captureCardFocus();

    const fresh = h.fullRender();
    matchFocusVisible(fresh);
    let litOnFocus = false;
    h.feed().addEventListener('focusin', () => {
      litOnFocus = isKeyboardNavActive(h.feed());
    });
    h.view.restoreCardFocus(snapshot);

    expect(litOnFocus).toBe(true);
    expect(document.activeElement).toBe(fresh);
    expect(isKeyboardNavActive(h.feed())).toBe(false);
  });

  // Restoring it as the card would make the next Enter or Space open the note
  it('captures nothing for a focused property text element', () => {
    const h = redrawHarness();
    (h.card.firstElementChild as HTMLElement).focus();

    expect(h.view.captureCardFocus()).toBeNull();
  });

  it('leaves focus alone when it moved elsewhere before the restore', () => {
    const h = redrawHarness();
    h.card.focus();
    setKeyboardNavActive(h.feed(), true, { animate: false });
    const snapshot = h.view.captureCardFocus();

    const fresh = h.fullRender();
    const elsewhere = document.body.appendChild(
      document.createElement('input')
    );
    elsewhere.focus();
    h.view.restoreCardFocus(snapshot);

    expect(document.activeElement).toBe(elsewhere);
    expect(document.activeElement).not.toBe(fresh);
  });

  it('does nothing when the note left the view', () => {
    const h = redrawHarness();
    h.card.focus();
    const snapshot = h.view.captureCardFocus();

    h.fullRender();
    h.view.virtualItems = [];

    expect(() => h.view.restoreCardFocus(snapshot)).not.toThrow();
    expect(document.activeElement).toBe(document.body);
    expect(h.view.mountVirtualItemByIndex).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// bindPluginSettingsListener — what a settings tab change redoes
// ---------------------------------------------------------------------------

describe('bindPluginSettingsListener', () => {
  type SettingsListener = (changedKeys?: ReadonlySet<string>) => void;

  /** Real prototype, so the listener resolves the plugin through the registry as a view does. `hidden` is the pane the view sits in. */
  function listenerStub(hidden = false): {
    fire: SettingsListener;
    flushRevealCssChanges: () => boolean;
    containerEl: HTMLElement;
    onDataUpdated: Mock;
    remeasureTextMetrics: Mock;
    contentCache: {
      textPreviews: WeakMap<object, string>;
      images: WeakMap<object, unknown>;
    };
  } {
    let listener: SettingsListener | null = null;
    const containerEl = document.createElement('div');
    const onDataUpdated = vi.fn();
    const remeasureTextMetrics = vi.fn();
    const contentCache = {
      textPreviews: new WeakMap<object, string>(),
      images: new WeakMap<object, unknown>(),
    };
    const view = Object.assign(Object.create(CardViewShared.prototype), {
      app: {
        isMobile: false,
        workspace: {
          on: vi.fn((name: string, callback: unknown) => {
            if (name === PLUGIN_SETTINGS_CHANGE)
              listener = callback as SettingsListener;
            return {};
          }),
        },
        plugins: {
          plugins: {
            'dynamic-views': {
              persistenceManager: {
                getPluginSettings: () => ({
                  fullScreen: true,
                  disableSidebarSwipe: true,
                }),
              },
            },
          },
        },
      },
      containerEl,
      fullScreen: null,
      contentCache,
      onDataUpdated,
      remeasureTextMetrics,
      isPaneHidden: () => hidden,
    }) as {
      bindPluginSettingsListener: () => void;
      flushRevealCssChanges: () => boolean;
    };
    view.bindPluginSettingsListener();
    return {
      fire: (changedKeys) => listener?.(changedKeys),
      flushRevealCssChanges: () => view.flushRevealCssChanges(),
      containerEl,
      onDataUpdated,
      remeasureTextMetrics,
      contentCache,
    };
  }

  beforeEach(() => {
    initializeScrollGradients.mockClear();
  });

  it.each([
    'matchTimestampToSortOrder',
    'createdTimeProperty',
    'modifiedTimeProperty',
  ])('re-renders when %s changes', (key) => {
    const { fire, onDataUpdated } = listenerStub();

    fire(new Set([key]));

    expect(onDataUpdated).toHaveBeenCalledTimes(1);
  });

  it('re-renders for a key that prints no property text', () => {
    const { fire, onDataUpdated } = listenerStub();

    fire(new Set(['openFilesFromTitle']));

    expect(onDataUpdated).toHaveBeenCalledTimes(1);
  });

  it('does not re-render for a render-inert key', () => {
    const { fire, onDataUpdated } = listenerStub();

    fire(new Set(['folderCommands']));

    expect(onDataUpdated).not.toHaveBeenCalled();
  });

  // A rendered display key moves renderHash alone, so nothing else would drop previews extracted under the old value
  it('drops the text previews, not the images, when a rendered display key changes', () => {
    const { fire, onDataUpdated, remeasureTextMetrics, contentCache } =
      listenerStub();
    const { textPreviews, images } = contentCache;

    fire(new Set(['omitFirstLineInTextPreview']));

    expect(contentCache.textPreviews).not.toBe(textPreviews);
    expect(contentCache.images).toBe(images);
    expect(remeasureTextMetrics).not.toHaveBeenCalled();
    expect(onDataUpdated).toHaveBeenCalledTimes(1);
  });

  // No render follows a CSS-only key, and the text it moves sits in an unchanged card box
  it('re-measures text metrics and keeps the caches for a CSS-only display key', () => {
    const { fire, onDataUpdated, remeasureTextMetrics, contentCache } =
      listenerStub();
    const { textPreviews } = contentCache;

    fire(new Set(['showFileTypeBadge']));

    expect(remeasureTextMetrics).toHaveBeenCalledTimes(1);
    expect(contentCache.textPreviews).toBe(textPreviews);
    expect(onDataUpdated).toHaveBeenCalledTimes(1);
  });

  // Truncation changes no card width, so nothing else re-reads which rows overflow or which link each ellipsis cuts
  it('runs the gradient pass over the container, after the re-render, when truncation changes', () => {
    const { fire, containerEl, onDataUpdated } = listenerStub();

    fire(new Set(['truncateLongProperties']));

    expect(initializeScrollGradients).toHaveBeenCalledTimes(1);
    expect(initializeScrollGradients).toHaveBeenCalledWith(containerEl);
    expect(
      initializeScrollGradients.mock.invocationCallOrder[0]
    ).toBeGreaterThan(onDataUpdated.mock.invocationCallOrder[0]);
  });

  it('runs no gradient pass for a change that leaves truncation alone', () => {
    const { fire } = listenerStub();

    fire(new Set(['showFileTypeBadge']));

    expect(initializeScrollGradients).not.toHaveBeenCalled();
  });

  // No hash can move, and the update would only reach the hidden bail, whose replay rebuilds every card at the reveal
  it('leaves a hidden view to re-measure at its reveal for a CSS-only key', () => {
    const { fire, flushRevealCssChanges, onDataUpdated, remeasureTextMetrics } =
      listenerStub(true);

    fire(new Set(['showFileTypeBadge']));

    expect(onDataUpdated).not.toHaveBeenCalled();
    expect(remeasureTextMetrics).not.toHaveBeenCalled();

    expect(flushRevealCssChanges()).toBe(true);
    expect(remeasureTextMetrics).toHaveBeenCalledTimes(1);
    // Nothing left for a second reveal
    expect(flushRevealCssChanges()).toBe(false);
    expect(remeasureTextMetrics).toHaveBeenCalledTimes(1);
  });

  it('runs the truncation gradient pass at the reveal of a hidden view', () => {
    const { fire, flushRevealCssChanges, containerEl } = listenerStub(true);

    fire(new Set(['truncateLongProperties']));
    expect(initializeScrollGradients).not.toHaveBeenCalled();

    flushRevealCssChanges();
    expect(initializeScrollGradients).toHaveBeenCalledWith(containerEl);
  });

  it('still updates a hidden view for a key a render reads', () => {
    const { fire, flushRevealCssChanges, onDataUpdated } = listenerStub(true);

    fire(new Set(['showFileTypeBadge', 'omitFirstLineInTextPreview']));

    expect(onDataUpdated).toHaveBeenCalledTimes(1);
    expect(flushRevealCssChanges()).toBe(false);
  });

  it('has nothing to run at the reveal of a view that was shown', () => {
    const { fire, flushRevealCssChanges, remeasureTextMetrics } =
      listenerStub();

    fire(new Set(['showFileTypeBadge']));

    expect(remeasureTextMetrics).toHaveBeenCalledTimes(1);
    expect(flushRevealCssChanges()).toBe(false);
  });

  it('registers no template listener', () => {
    const on = vi.fn(() => ({}));
    const view = Object.assign(Object.create(CardViewShared.prototype), {
      app: { workspace: { on } },
    }) as { bindPluginSettingsListener: () => void };

    view.bindPluginSettingsListener();

    expect(on).not.toHaveBeenCalledWith(
      SETTINGS_TEMPLATE_CHANGE,
      expect.anything()
    );
  });
});

// ---------------------------------------------------------------------------
// bindSettingsTemplateListener — what a default settings save or reset redoes
// ---------------------------------------------------------------------------

describe('bindSettingsTemplateListener', () => {
  type TemplateListener = (kind: ViewKind) => void;

  /** A Grid view on the real prototype, its title color on Property, whose layout's default settings `template` returns. The plugin resolves through the registry as a view's does. */
  function templateListenerStub(template: () => SettingsTemplate | undefined): {
    fireTemplate: TemplateListener;
    containerEl: HTMLElement;
    onDataUpdated: Mock;
    getSettingsTemplate: Mock;
  } {
    let templateListener: TemplateListener | null = null;
    const containerEl = document.createElement('div');
    const onDataUpdated = vi.fn();
    const getSettingsTemplate = vi.fn(template);
    const view = Object.assign(Object.create(CardViewShared.prototype), {
      app: {
        workspace: {
          on: vi.fn((name: string, callback: unknown) => {
            if (name === SETTINGS_TEMPLATE_CHANGE)
              templateListener = callback as TemplateListener;
            return {};
          }),
        },
        plugins: {
          plugins: {
            'dynamic-views': { persistenceManager: { getSettingsTemplate } },
          },
        },
      },
      viewKind: 'grid',
      config: createBasesConfigStub({ titleColor: 'property' }),
      containerEl,
      onDataUpdated,
    }) as { bindSettingsTemplateListener: () => void };
    view.bindSettingsTemplateListener();
    return {
      fireTemplate: (kind) => templateListener?.(kind),
      containerEl,
      onDataUpdated,
      getSettingsTemplate,
    };
  }

  // A Property color setting paints its uncolored cards from the layout's template, and nothing else re-applies it
  it("repaints the Property fallback from its own layout's new default settings", () => {
    let template: SettingsTemplate | undefined = { titleColor: 'red' };
    const { fireTemplate, containerEl, getSettingsTemplate } =
      templateListenerStub(() => template);

    fireTemplate('grid');
    expect(
      containerEl.classList.contains('dynamic-views-title-color-red')
    ).toBe(true);
    expect(
      containerEl.classList.contains('dynamic-views-title-color-property')
    ).toBe(true);
    expect(getSettingsTemplate).toHaveBeenCalledWith('grid');

    template = undefined;
    fireTemplate('grid');
    expect(
      containerEl.classList.contains('dynamic-views-title-color-red')
    ).toBe(false);
    expect(
      containerEl.classList.contains('dynamic-views-title-color-normal')
    ).toBe(true);
  });

  // A full update would rerun a no-op pass, and in a hidden view queue a full rebuild for its reveal
  it('runs no full update', () => {
    const { fireTemplate, onDataUpdated } = templateListenerStub(() => ({
      titleColor: 'red',
    }));

    fireTemplate('grid');

    expect(onDataUpdated).not.toHaveBeenCalled();
  });

  it("ignores a change to the other layout's default settings", () => {
    const { fireTemplate, containerEl, getSettingsTemplate } =
      templateListenerStub(() => ({ titleColor: 'red' }));

    fireTemplate('masonry');

    expect(getSettingsTemplate).not.toHaveBeenCalled();
    expect(containerEl.className).toBe('');
  });
});

// ---------------------------------------------------------------------------
// End-of-view line — showEndIndicatorIfComplete and removeEndIndicator
// ---------------------------------------------------------------------------

describe('end-of-view line', () => {
  interface EndLineView {
    containerEl: HTMLElement;
    isEmbedded: boolean;
    totalEntries: number;
    showEndIndicatorIfComplete(displayedCount: number): void;
    removeEndIndicator(): void;
  }

  /** On the real prototype, its container connected unless `connected` is false. */
  function endLineView(
    options: { embedded?: boolean; connected?: boolean } = {}
  ): EndLineView {
    const containerEl = document.createElement('div');
    if (options.connected !== false) document.body.appendChild(containerEl);
    return Object.assign(Object.create(CardViewShared.prototype), {
      containerEl,
      isEmbedded: options.embedded ?? false,
      totalEntries: 3,
      endIndicatorEl: null,
    }) as EndLineView;
  }

  const lines = (view: EndLineView) =>
    view.containerEl.querySelectorAll('.dynamic-views-end-indicator').length;

  afterEach(() => {
    document.body.empty();
  });

  it('shows once every entry is displayed, and only once', () => {
    const view = endLineView();

    view.showEndIndicatorIfComplete(2);
    expect(lines(view)).toBe(0);

    view.showEndIndicatorIfComplete(3);
    view.showEndIndicatorIfComplete(3);
    expect(lines(view)).toBe(1);
  });

  it('shows nothing at 0 results', () => {
    const view = endLineView();
    view.totalEntries = 0;

    view.showEndIndicatorIfComplete(0);

    expect(lines(view)).toBe(0);
  });

  it('shows nothing in an embed', () => {
    const view = endLineView({ embedded: true });

    view.showEndIndicatorIfComplete(3);

    expect(lines(view)).toBe(0);
  });

  // A frame callback can land after the view is destroyed
  it('shows nothing in a disconnected container', () => {
    const view = endLineView({ connected: false });

    view.showEndIndicatorIfComplete(3);

    expect(lines(view)).toBe(0);
  });

  // A full render empties the container without telling the cached line
  it('shows again after a full render emptied the container', () => {
    const view = endLineView();
    view.showEndIndicatorIfComplete(3);

    view.containerEl.empty();
    view.showEndIndicatorIfComplete(3);

    expect(lines(view)).toBe(1);
  });

  it('takes the line down, and can show it again after', () => {
    const view = endLineView();
    view.showEndIndicatorIfComplete(3);

    view.removeEndIndicator();
    expect(lines(view)).toBe(0);

    view.showEndIndicatorIfComplete(3);
    expect(lines(view)).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// bindFontChangeRemeasure — what a css-change redoes
// ---------------------------------------------------------------------------

describe('bindFontChangeRemeasure', () => {
  /** Real prototype, with the two passes the handler runs stubbed so their order can be read. */
  function cssChangeStub(connected = true): {
    fire: () => void;
    invalidateCardMetrics: Mock;
    reclipPostersForTextMetrics: Mock;
  } {
    let listener: (() => void) | null = null;
    // Abstract on CardViewShared, so the prototype has none to fall back on
    const invalidateCardMetrics = vi.fn();
    const reclipPostersForTextMetrics = vi.fn();
    const view = Object.assign(Object.create(CardViewShared.prototype), {
      containerEl: { isConnected: connected },
      app: {
        workspace: {
          on: vi.fn((name: string, callback: () => void) => {
            if (name === 'css-change') listener = callback;
            return {};
          }),
        },
      },
      invalidateCardMetrics,
      reclipPostersForTextMetrics,
    }) as { bindFontChangeRemeasure: () => void };
    view.bindFontChangeRemeasure();
    return {
      fire: () => listener?.(),
      invalidateCardMetrics,
      reclipPostersForTextMetrics,
    };
  }

  // Card padding changes only through a snippet or theme, and no render follows to re-read the padding content-hidden cards are sized by
  it('invalidates the cached card metrics before re-clipping', () => {
    const { fire, invalidateCardMetrics, reclipPostersForTextMetrics } =
      cssChangeStub();

    fire();

    expect(invalidateCardMetrics).toHaveBeenCalledTimes(1);
    expect(reclipPostersForTextMetrics).toHaveBeenCalledTimes(1);
    expect(invalidateCardMetrics.mock.invocationCallOrder[0]).toBeLessThan(
      reclipPostersForTextMetrics.mock.invocationCallOrder[0]
    );
  });

  // A detached view's cards compute no padding, so a read there would cache NaN
  it('leaves the cached card metrics alone in a detached view', () => {
    const { fire, invalidateCardMetrics, reclipPostersForTextMetrics } =
      cssChangeStub(false);

    fire();

    expect(invalidateCardMetrics).not.toHaveBeenCalled();
    expect(reclipPostersForTextMetrics).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// Pending delete expiry — the record's TTL timer, armed and cleared
// ---------------------------------------------------------------------------

/**
 * Timer ids belong to the window that armed them, so a clear sent to another window cancels nothing there. For a view in a popout, the stranded timer fires later and clobbers whatever expiry handle came after it.
 */
describe('pending delete expiry', () => {
  interface ExpiryStub {
    containerEl: { ownerDocument: { defaultView: unknown } };
    pendingDeleteFocus: PendingDeleteFocus | null;
    pendingDeleteExpiry: number | undefined;
    deferredDeleteFocus: HTMLElement | null;
  }

  const expiryProto = CardViewShared.prototype as unknown as {
    expirePendingDeleteFocus: (this: ExpiryStub, path: string) => void;
    clearPendingDeleteFocus: (this: ExpiryStub) => void;
  };

  /** A popout stand-in keeping its own timer list, as every real window does. */
  function popoutWindow(): {
    timers: Map<number, () => void>;
    setTimeout: (callback: () => void) => number;
    clearTimeout: (id?: number) => void;
  } {
    const timers = new Map<number, () => void>();
    let nextId = 0;
    return {
      timers,
      setTimeout: (callback) => {
        timers.set(++nextId, callback);
        return nextId;
      },
      clearTimeout: (id) => {
        if (id !== undefined) timers.delete(id);
      },
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('leaves no expiry timer armed in any window once a popout view clears its record', () => {
    const popout = popoutWindow();
    const view = Object.assign(Object.create(CardViewShared.prototype), {
      containerEl: { ownerDocument: { defaultView: popout } },
      pendingDeleteFocus: { path: 'deleted.md', settled: false },
      pendingDeleteExpiry: undefined,
      deferredDeleteFocus: null,
    }) as ExpiryStub;

    expiryProto.expirePendingDeleteFocus.call(view, 'deleted.md');
    expiryProto.clearPendingDeleteFocus.call(view);

    expect(popout.timers.size + vi.getTimerCount()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The pending delete record — recorded at the keypress, settled with the prompt, consumed by its render
// ---------------------------------------------------------------------------

describe('pending delete record lifecycle', () => {
  interface RecordStub {
    scrollEl: { scrollTop: number };
    data: { groupedData: { hasKey(): boolean; key?: unknown }[] };
    virtualItems: VirtualItem[];
    pendingDeleteFocus: PendingDeleteFocus | null;
    pendingDeleteExpiry: number | undefined;
    deferredDeleteFocus: { el: HTMLElement; path: string } | null;
    restoreFocusAfterDelete: Mock;
  }

  const lifecycle = CardViewShared.prototype as unknown as {
    recordPendingDeleteFocus: (this: RecordStub, path: string | null) => void;
    expirePendingDeleteFocus: (this: RecordStub, path: string) => void;
    deleteRenderFor: (
      this: RecordStub,
      allEntries: readonly BasesEntry[]
    ) => PendingDeleteFocus | null;
    consumeDeleteRender: (
      this: RecordStub,
      pending: PendingDeleteFocus
    ) => void;
  };

  const group = (key: string) => ({ hasKey: () => true, key });

  /** Three groups, the deleted note b.md the second of two in Nonfiction. */
  function recordStub(): RecordStub {
    const item = (
      index: number,
      path: string,
      groupKey: string,
      x: number,
      y: number
    ) =>
      ({
        index,
        el: null,
        cardData: { path },
        groupKey,
        x,
        y,
      }) as unknown as VirtualItem;
    return Object.assign(Object.create(CardViewShared.prototype), {
      scrollEl: { scrollTop: 340 },
      data: {
        groupedData: [group('Fiction'), group('Nonfiction'), group('Poetry')],
      },
      virtualItems: [
        item(0, 'a.md', 'Fiction', 0, 0),
        item(1, 'b.md', 'Nonfiction', 0, 0),
        item(2, 'c.md', 'Nonfiction', 300, 120),
        item(3, 'd.md', 'Poetry', 0, 0),
      ],
      pendingDeleteFocus: null,
      pendingDeleteExpiry: undefined,
      deferredDeleteFocus: null,
      restoreFocusAfterDelete: vi.fn(),
    }) as RecordStub;
  }

  const entries = (...paths: string[]) =>
    paths.map((path) => ({ file: { path } }) as unknown as BasesEntry);

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("records where the card sat: its index, group, the neighboring groups nearest first, group-local position and the pane's scroll", () => {
    const view = recordStub();

    lifecycle.recordPendingDeleteFocus.call(view, 'c.md');

    expect(view.pendingDeleteFocus).toEqual({
      path: 'c.md',
      index: 2,
      groupKey: 'Nonfiction',
      groupsBelow: ['Poetry'],
      groupsAbove: ['Fiction'],
      x: 300,
      y: 120,
      scrollTop: 340,
      settled: false,
    });
  });

  it('records nothing for a path no item renders', () => {
    const view = recordStub();

    lifecycle.recordPendingDeleteFocus.call(view, 'gone.md');

    expect(view.pendingDeleteFocus).toBeNull();
  });

  it('an abandoned delete focuses a successor its render held back, then clears the record', () => {
    const view = recordStub();
    lifecycle.recordPendingDeleteFocus.call(view, 'c.md');
    const held = document.body.appendChild(document.createElement('div'));
    held.tabIndex = -1;
    held.classList.add('dynamic-views-ring-held');
    view.deferredDeleteFocus = { el: held, path: 'b.md' };

    lifecycle.recordPendingDeleteFocus.call(view, null);

    expect(document.activeElement).toBe(held);
    expect(held.classList.contains('dynamic-views-ring-held')).toBe(false);
    expect(view.deferredDeleteFocus).toBeNull();
    expect(view.pendingDeleteFocus).toBeNull();
  });

  it('settling marks the record and drops it once the expiry runs out', () => {
    const view = recordStub();
    lifecycle.recordPendingDeleteFocus.call(view, 'c.md');

    lifecycle.expirePendingDeleteFocus.call(view, 'c.md');

    expect(view.pendingDeleteFocus?.settled).toBe(true);
    vi.advanceTimersByTime(PENDING_DELETE_FOCUS_TTL_MS - 1);
    expect(view.pendingDeleteFocus).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(view.pendingDeleteFocus).toBeNull();
  });

  it("another path's settle leaves the record unsettled and arms no expiry", () => {
    const view = recordStub();
    lifecycle.recordPendingDeleteFocus.call(view, 'c.md');

    lifecycle.expirePendingDeleteFocus.call(view, 'a.md');

    expect(view.pendingDeleteFocus?.settled).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("an expiry drops only its own record, never a later delete's", () => {
    const view = recordStub();
    lifecycle.recordPendingDeleteFocus.call(view, 'c.md');
    lifecycle.expirePendingDeleteFocus.call(view, 'c.md');
    lifecycle.recordPendingDeleteFocus.call(view, 'a.md');
    const later = view.pendingDeleteFocus;

    vi.advanceTimersByTime(PENDING_DELETE_FOCUS_TTL_MS);

    expect(view.pendingDeleteFocus).toBe(later);
  });

  it('a render whose full result lost the path is the delete render, whatever the rendered window holds', () => {
    const view = recordStub();
    lifecycle.recordPendingDeleteFocus.call(view, 'c.md');

    expect(
      lifecycle.deleteRenderFor.call(view, entries('a.md', 'b.md', 'd.md'))
    ).toBe(view.pendingDeleteFocus);
  });

  // virtualItems holds only the rendered window, so the full result is the only sound test
  it('a render whose full result still holds the path is not, though no item renders it', () => {
    const view = recordStub();
    lifecycle.recordPendingDeleteFocus.call(view, 'c.md');
    view.virtualItems = [];

    expect(
      lifecycle.deleteRenderFor.call(view, entries('a.md', 'c.md'))
    ).toBeNull();
  });

  it('no render is a delete render while no delete is waiting', () => {
    expect(lifecycle.deleteRenderFor.call(recordStub(), entries())).toBeNull();
  });

  it('consuming restores focus for its record and retires it', () => {
    const view = recordStub();
    lifecycle.recordPendingDeleteFocus.call(view, 'c.md');
    const record = view.pendingDeleteFocus!;

    lifecycle.consumeDeleteRender.call(view, record);

    expect(view.restoreFocusAfterDelete).toHaveBeenCalledWith(record);
    expect(view.pendingDeleteFocus).toBeNull();
  });

  it("consuming leaves a later delete's record alone", () => {
    const view = recordStub();
    lifecycle.recordPendingDeleteFocus.call(view, 'c.md');
    const record = view.pendingDeleteFocus!;
    lifecycle.recordPendingDeleteFocus.call(view, 'a.md');
    const later = view.pendingDeleteFocus;

    lifecycle.consumeDeleteRender.call(view, record);

    expect(view.restoreFocusAfterDelete).toHaveBeenCalledWith(record);
    expect(view.pendingDeleteFocus).toBe(later);
  });
});

// ---------------------------------------------------------------------------
// getVirtualRects — the navigation input built from the view's items
// ---------------------------------------------------------------------------

describe('getVirtualRects', () => {
  interface RectsStub {
    virtualItems: VirtualItem[];
    cachedGroupOffsets: Map<string | undefined, number>;
    groupOffsetsDirty: boolean;
    groupContainers: Map<string | undefined, HTMLElement>;
    scrollEl: HTMLElement;
    getVirtualRects(): readonly VirtualCardRect[];
  }

  const item = (
    index: number,
    groupKey: string | undefined,
    y: number,
    el: HTMLElement | null = null
  ) =>
    ({
      index,
      groupKey,
      x: index * 10,
      y,
      width: 100,
      height: 80,
      el,
    }) as unknown as VirtualItem;

  function rectsStub(
    grouped: boolean,
    virtualItems: VirtualItem[],
    offsets: [string | undefined, number][] = []
  ): RectsStub {
    const view = Object.assign(Object.create(CardViewShared.prototype), {
      virtualItems,
      cachedGroupOffsets: new Map(offsets),
      groupOffsetsDirty: false,
      groupContainers: new Map(),
      scrollEl: document.createElement('div'),
      navigationRects: [],
      navigationGroupOrdinals: new Map(),
    }) as RectsStub;
    // A getter on the prototype, read off the config and data, which no test here needs
    Object.defineProperty(view, 'isGrouped', { value: grouped });
    return view;
  }

  it('numbers groups by first appearance, the no-value group among them, and lifts each y by its group offset', () => {
    const el = document.createElement('div');
    const view = rectsStub(
      true,
      [
        item(0, 'Fiction', 0, el),
        item(1, 'Fiction', 100),
        item(2, undefined, 0),
        item(3, 'Poetry', 20),
      ],
      [
        ['Fiction', 40],
        [undefined, 500],
        ['Poetry', 900],
      ]
    );

    const rects = view.getVirtualRects();

    expect(rects.map((r) => r.group)).toEqual([0, 0, 1, 2]);
    expect(rects.map((r) => r.top)).toEqual([40, 140, 500, 920]);
    expect(rects.map((r) => r.index)).toEqual([0, 1, 2, 3]);
    expect(rects[0]).toMatchObject({
      el,
      left: 0,
      bottom: 120,
      centerX: 50,
      centerY: 80,
    });
  });

  it('leaves every group undefined in an ungrouped view, which has nothing to walk into', () => {
    const view = rectsStub(
      false,
      [item(0, undefined, 0), item(1, undefined, 90)],
      [[undefined, 12]]
    );

    const rects = view.getVirtualRects();

    expect(rects.map((r) => r.group)).toEqual([undefined, undefined]);
    expect(rects.map((r) => r.top)).toEqual([12, 102]);
  });

  // Masonry leaves offsets dirty after a layout until the first user scroll, and a press then would land on offsets from before it
  it('reads dirty offsets again before building, and clears the flag', () => {
    const view = rectsStub(
      true,
      [item(0, 'A', 0), item(1, 'B', 10)],
      [
        ['A', 0],
        ['B', 100],
      ]
    );
    view.groupOffsetsDirty = true;
    const container = (top: number) => {
      const el = document.body.appendChild(document.createElement('div'));
      el.getBoundingClientRect = () => ({ top }) as DOMRect;
      return el;
    };
    view.groupContainers.set('A', container(-50));
    view.groupContainers.set('B', container(350));
    view.scrollEl.getBoundingClientRect = () => ({ top: -50 }) as DOMRect;
    view.scrollEl.scrollTop = 200;

    const rects = view.getVirtualRects();

    expect(rects.map((r) => r.top)).toEqual([200, 610]);
    expect(view.groupOffsetsDirty).toBe(false);
    document.body.replaceChildren();
  });

  it('reads no layout while the offsets are current', () => {
    const view = rectsStub(true, [item(0, 'A', 0)], [['A', 0]]);
    const container = document.body.appendChild(document.createElement('div'));
    const read = vi.spyOn(container, 'getBoundingClientRect');
    view.groupContainers.set('A', container);

    view.getVirtualRects();

    expect(read).not.toHaveBeenCalled();
    document.body.replaceChildren();
  });

  it('overwrites one array and its rects in place, following the item count', () => {
    const view = rectsStub(false, [
      item(0, undefined, 0),
      item(1, undefined, 90),
    ]);
    const first = view.getVirtualRects();
    const firstRect = first[0];

    view.virtualItems = [item(0, undefined, 30)];
    const shrunk = view.getVirtualRects();
    expect(shrunk).toBe(first);
    expect(shrunk).toHaveLength(1);
    expect(shrunk[0]).toBe(firstRect);
    expect(shrunk[0].top).toBe(30);

    view.virtualItems = [0, 1, 2].map((i) => item(i, undefined, i * 90));
    const grown = view.getVirtualRects();
    expect(grown).toBe(first);
    expect(grown.map((r) => r.top)).toEqual([0, 90, 180]);
  });
});

describe('currentIndexOf', () => {
  const item = (index: number, el: HTMLElement | null) =>
    ({ index, el }) as VirtualItem;

  function harness(): CardViewHarness {
    const scrollEl = document.createElement('div');
    return new CardViewHarness(
      scrollEl,
      scrollEl.appendChild(document.createElement('div'))
    );
  }

  it('reads the index a group collapse renumbered the card to, not the one it rendered at', () => {
    const view = harness();
    const card = document.createElement('div');
    view.setItems([item(0, null), item(1, card)]);

    expect(view.indexOf(card, 4)).toBe(1);
  });

  it('keeps the rendered index while it still names the card', () => {
    const view = harness();
    const card = document.createElement('div');
    view.setItems([item(0, null), item(1, card)]);

    expect(view.indexOf(card, 1)).toBe(1);
  });

  it('finds nothing for a card no item renders', () => {
    const view = harness();
    view.setItems([item(0, null)]);

    expect(view.indexOf(document.createElement('div'), 0)).toBeUndefined();
  });
});

describe('bindKeyboardNavContainer', () => {
  it('makes the new container the keyboard-nav container and forgets the hovered card the old one held', () => {
    const view = Object.assign(Object.create(CardViewShared.prototype), {
      cardNavMemory: {
        lastFocusedPath: null,
        hoveredCard: document.createElement('div'),
      },
      cardContainerRef: { current: null },
      keyboardNav: null,
      focusCleanup: null,
    }) as {
      cardNavMemory: { hoveredCard: HTMLElement | null };
      cardContainerRef: { current: HTMLElement | null };
      focusCleanup: (() => void) | null;
      bindKeyboardNavContainer(el: HTMLElement): void;
    };
    const container = document.createElement('div');

    view.bindKeyboardNavContainer(container);

    expect(view.cardContainerRef.current).toBe(container);
    expect(view.cardNavMemory.hoveredCard).toBeNull();
    view.focusCleanup?.();
  });
});

// ---------------------------------------------------------------------------
// takeDeletionOnlyChange — a delete from anywhere keeps the pane in place
// ---------------------------------------------------------------------------

/**
 * A render that only loses files the vault reported deleted is a delete, which
 * must leave the pane where it was. Losing any other file is a search or filter
 * change, which returns to the top. Only the vault's delete event can tell the
 * two apart: a narrowed search drops entries in the same order a delete does.
 */
describe('takeDeletionOnlyChange', () => {
  interface DeletionStub {
    deletedPaths: Set<string>;
    renderState: { lastMtimes: Map<string, number> };
  }

  const takeDeletionOnlyChange = (
    CardViewShared.prototype as unknown as {
      takeDeletionOnlyChange: (
        this: DeletionStub,
        allEntries: readonly { file: { path: string } }[]
      ) => boolean;
    }
  ).takeDeletionOnlyChange;

  const entries = (...paths: string[]) =>
    paths.map((path) => ({ file: { path } }));

  function deletionStub(shown: string[], deleted: string[]): DeletionStub {
    return {
      deletedPaths: new Set(deleted),
      renderState: { lastMtimes: new Map(shown.map((path) => [path, 1])) },
    };
  }

  it('recognizes a render that only lost deleted files, and consumes them', () => {
    const view = deletionStub(['a.md', 'b.md', 'c.md'], ['b.md']);

    expect(takeDeletionOnlyChange.call(view, entries('a.md', 'c.md'))).toBe(
      true
    );
    expect(view.deletedPaths.size).toBe(0);
  });

  it('treats losing a file nobody deleted as a search or filter change', () => {
    const view = deletionStub(['a.md', 'b.md', 'c.md'], ['b.md']);

    expect(takeDeletionOnlyChange.call(view, entries('a.md'))).toBe(false);
  });

  it('treats a render that also gained a file as more than a delete', () => {
    const view = deletionStub(['a.md', 'b.md'], ['b.md']);

    expect(takeDeletionOnlyChange.call(view, entries('a.md', 'd.md'))).toBe(
      false
    );
  });

  it('keeps a deleted path the data still carries, for the render that drops it', () => {
    const view = deletionStub(['a.md', 'b.md'], ['b.md']);

    expect(takeDeletionOnlyChange.call(view, entries('a.md', 'b.md'))).toBe(
      false
    );
    expect(view.deletedPaths.has('b.md')).toBe(true);
  });

  it('forgets a deleted path the view never showed', () => {
    const view = deletionStub(['a.md'], ['elsewhere.md']);

    expect(takeDeletionOnlyChange.call(view, entries('a.md'))).toBe(false);
    expect(view.deletedPaths.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// propertyLabelsKey — the labels a render prints, for the settings hash
// ---------------------------------------------------------------------------

describe('propertyLabelsKey', () => {
  const propertyLabelsKey = (
    CardViewShared.prototype as unknown as {
      propertyLabelsKey: (
        this: { config: { getDisplayName: (id: string) => string } },
        visibleProperties: readonly string[],
        groupByProperty: string | undefined
      ) => string;
    }
  ).propertyLabelsKey;

  const view = (names: Record<string, string>) => ({
    config: { getDisplayName: (id: string) => names[id] ?? id },
  });

  it('ignores the order of the shown properties', () => {
    const v = view({ 'note.a': 'A', 'note.b': 'B' });
    expect(propertyLabelsKey.call(v, ['note.a', 'note.b'], undefined)).toBe(
      propertyLabelsKey.call(v, ['note.b', 'note.a'], undefined)
    );
  });

  it("moves when a shown property's label is renamed", () => {
    const before = propertyLabelsKey.call(
      view({ 'note.a': 'A' }),
      ['note.a'],
      undefined
    );
    const after = propertyLabelsKey.call(
      view({ 'note.a': 'Renamed' }),
      ['note.a'],
      undefined
    );
    expect(after).not.toBe(before);
  });

  it("carries the group-by property's label, which the group headings print", () => {
    const before = propertyLabelsKey.call(
      view({ 'note.g': 'Status' }),
      ['note.a'],
      'note.g'
    );
    const after = propertyLabelsKey.call(
      view({ 'note.g': 'Stage' }),
      ['note.a'],
      'note.g'
    );
    expect(after).not.toBe(before);
  });
});

// ---------------------------------------------------------------------------
// consumeSearchChange — the search-box baseline for the grouped-search scroll exception
// ---------------------------------------------------------------------------

describe('consumeSearchChange', () => {
  interface SearchStub {
    queryController?: { getSearchQuery?: () => string | null };
    lastSearchQuery: string | null;
  }

  const consumeSearchChange = (
    CardViewShared.prototype as unknown as {
      consumeSearchChange: (this: SearchStub) => boolean;
    }
  ).consumeSearchChange;

  const stub = (query: string | null): SearchStub => ({
    queryController: { getSearchQuery: () => query },
    lastSearchQuery: null,
  });

  it('reports no change on the first render, which only records the baseline', () => {
    const view = stub('fiction');
    expect(consumeSearchChange.call(view)).toBe(false);
    expect(view.lastSearchQuery).toBe('fiction');
  });

  it('reports no change when the query is the same as last render', () => {
    const view = stub('fiction');
    consumeSearchChange.call(view);
    expect(consumeSearchChange.call(view)).toBe(false);
  });

  it('reports a change when the query differs from last render', () => {
    const view = stub('fiction');
    consumeSearchChange.call(view);
    view.queryController = { getSearchQuery: () => 'nonfiction' };
    expect(consumeSearchChange.call(view)).toBe(true);
  });

  it('treats a null query and an empty string as the same query', () => {
    const view = stub(null);
    consumeSearchChange.call(view);
    view.queryController = { getSearchQuery: () => '' };
    expect(consumeSearchChange.call(view)).toBe(false);

    view.queryController = { getSearchQuery: () => null };
    expect(consumeSearchChange.call(view)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// findGroupFirstIndex — flat render-order index of a group's first entry
// ---------------------------------------------------------------------------

describe('findGroupFirstIndex', () => {
  const groups = [
    { key: 'Fiction', count: 3 },
    { key: 'Nonfiction', count: 2 },
    { key: undefined, count: 4 },
  ];

  it('returns 0 for the first group', () => {
    expect(findGroupFirstIndex(groups, 'Fiction')).toBe(0);
  });

  it('sums the entry counts of every group before a later one', () => {
    expect(findGroupFirstIndex(groups, 'Nonfiction')).toBe(3);
  });

  it('finds a group keyed undefined the same way as any other key', () => {
    expect(findGroupFirstIndex(groups, undefined)).toBe(5);
  });

  it('returns -1 for a key no group carries', () => {
    expect(findGroupFirstIndex(groups, 'Poetry')).toBe(-1);
  });
});

// ---------------------------------------------------------------------------
// handleTemplateToggle on a hidden pane — an embed's hidden Live Preview instance holds its own copy of the query, and a write would flush that copy
// ---------------------------------------------------------------------------

describe('handleTemplateToggle — hidden pane', () => {
  const handleTemplateToggle = (
    CardViewShared.prototype as unknown as {
      handleTemplateToggle: (this: object) => void;
    }
  ).handleTemplateToggle;

  /** Real prototype, so the pane test runs as shipped: jsdom lays nothing out, so the pane measures 0x0, as a hidden instance does. The config carries a stale `saveAsDefaultSettings: true`. */
  function hiddenToggleStub(initialized: boolean) {
    const config = createBasesConfigStub(
      { saveAsDefaultSettings: true },
      { live: true }
    );
    const setSettingsTemplate = vi.fn().mockResolvedValue(undefined);
    const view = Object.assign(Object.create(CardViewShared.prototype), {
      app: {
        plugins: {
          plugins: {
            'dynamic-views': { persistenceManager: { setSettingsTemplate } },
          },
        },
      },
      config,
      viewKind: 'grid',
      scrollEl: document.createElement('div'),
      containerEl: document.createElement('div'),
      templateInitialized: initialized,
      templateCooldownTimer: null,
      templateCooldownSnapshot: null,
    }) as object;
    return { view, config, setSettingsTemplate };
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['the first update, which resets a stale toggle', false],
    ['a later update, which saves a template', true],
  ])('writes nothing on %s', (_label, initialized) => {
    const { view, config, setSettingsTemplate } = hiddenToggleStub(initialized);

    handleTemplateToggle.call(view);

    expect(config.set).not.toHaveBeenCalled();
    expect(config.get('saveAsDefaultSettings')).toBe(true);
    expect(setSettingsTemplate).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------

/** A view whose key watch last saw an edge key at `edgeKeyAt`, scrolled in a 5000px tall pane of 1000px. The motion fields let trackResizeScrollState run its same-width branch. */
function makeEdgeJumpView(edgeKeyAt: number) {
  return Object.assign(Object.create(CardViewShared.prototype), {
    edgeKeyAt,
    scrollInputAt: -Infinity,
    scrollSessionAt: -Infinity,
    edgeJumpLatch: null,
    scrollEl: {
      scrollTop: 0,
      scrollHeight: 5000,
      clientHeight: 1000,
      clientWidth: 800,
    },
    scrollMotionWidth: 800,
    scrollMotionAt: -Infinity,
    scrollMotionPrevAt: -Infinity,
    motionRecordFrozen: false,
    resizeSettleRafId: null,
    containerEl: null,
  }) as { scrollEl: { scrollTop: number } };
}

describe('isEdgeJump', () => {
  const isEdgeJump = (
    CardViewShared.prototype as unknown as {
      isEdgeJump: (this: unknown, scrollTop: number) => boolean;
    }
  ).isEdgeJump;

  const trackViewScroll = (
    CardViewShared.prototype as unknown as {
      trackViewScroll: (this: unknown) => void;
    }
  ).trackViewScroll;

  function at(now: number) {
    vi.spyOn(performance, 'now').mockReturnValue(now);
  }

  it('holds a landing past the edge-key window while the pane stays on that edge', () => {
    const view = makeEdgeJumpView(10_000);
    at(10_200);
    expect(isEdgeJump.call(view, 0)).toBe(true);
    // A slow landing fill is still running seconds later
    at(14_000);
    expect(isEdgeJump.call(view, 0)).toBe(true);
    vi.restoreAllMocks();
  });

  it('releases the landing once the pane leaves the edge, so a later scroll to it fills in its own direction', () => {
    const view = makeEdgeJumpView(10_000);
    at(10_200);
    expect(isEdgeJump.call(view, 0)).toBe(true);
    at(14_000);
    expect(isEdgeJump.call(view, 600)).toBe(false);
    expect(isEdgeJump.call(view, 0)).toBe(false);
    vi.restoreAllMocks();
  });

  it('does not count a scroll that reaches an edge with no edge key', () => {
    const view = makeEdgeJumpView(-Infinity);
    at(10_200);
    expect(isEdgeJump.call(view, 0)).toBe(false);
    expect(isEdgeJump.call(view, 4000)).toBe(false);
    vi.restoreAllMocks();
  });

  it('does not count an edge key whose scroll stops short of an edge', () => {
    const view = makeEdgeJumpView(10_000);
    at(10_200);
    expect(isEdgeJump.call(view, 2000)).toBe(false);
    vi.restoreAllMocks();
  });

  // Masonry asks isEdgeJump only while scrolling up, so a single-step jump down never reaches its own release check
  it('releases a held landing on the first scroll that leaves its edge', () => {
    const view = makeEdgeJumpView(10_000);
    at(10_200);
    expect(isEdgeJump.call(view, 0)).toBe(true);
    view.scrollEl.scrollTop = 3000;
    trackViewScroll.call(view);
    at(14_000);
    expect(isEdgeJump.call(view, 0)).toBe(false);
    vi.restoreAllMocks();
  });

  it('keeps a held landing through scrolls that stay on its edge', () => {
    const view = makeEdgeJumpView(10_000);
    at(10_200);
    expect(isEdgeJump.call(view, 0)).toBe(true);
    trackViewScroll.call(view);
    at(14_000);
    expect(isEdgeJump.call(view, 0)).toBe(true);
    vi.restoreAllMocks();
  });
});

// ---------------------------------------------------------------------------
// skipImageFadeForRedraw — the fade skip a full render over drawn cards sets
// ---------------------------------------------------------------------------

const skipImageFadeForRedraw = (
  CardViewShared.prototype as unknown as {
    skipImageFadeForRedraw: (this: { containerEl: HTMLElement }) => void;
  }
).skipImageFadeForRedraw;

describe('skipImageFadeForRedraw', () => {
  it('marks a container holding cards, and lifts the mark two frames out', () => {
    const raf = installFakeRaf();
    try {
      const containerEl = document.createElement('div');
      containerEl.createDiv('card');
      skipImageFadeForRedraw.call({ containerEl });
      expect(containerEl.classList.contains(REDRAW_NO_FADE_CLASS)).toBe(true);
      raf.flush();
      // One frame can share a rendering update with the render, so the mark must outlast it
      expect(containerEl.classList.contains(REDRAW_NO_FADE_CLASS)).toBe(true);
      raf.flush();
      expect(containerEl.classList.contains(REDRAW_NO_FADE_CLASS)).toBe(false);
    } finally {
      raf.restore();
    }
  });

  // A first render draws pictures nobody has seen yet, so they keep their fade
  it('leaves an empty container unmarked', () => {
    const raf = installFakeRaf();
    try {
      const containerEl = document.createElement('div');
      skipImageFadeForRedraw.call({ containerEl });
      expect(containerEl.classList.contains(REDRAW_NO_FADE_CLASS)).toBe(false);
      expect(raf.pending()).toBe(0);
    } finally {
      raf.restore();
    }
  });
});

// ---------------------------------------------------------------------------
// Formula results that change with no edit — which cards redraw, and which adopt the new entry
// ---------------------------------------------------------------------------

/** An entry whose formula results are fixed at construction, as Bases caches them per entry object. `file` is shared across rebuilds of one path, as Bases reuses the TFile. */
function formulaEntry(
  file: { path: string },
  results: Record<string, string>
): BasesEntry {
  return {
    file,
    getValue: vi.fn((id: string) =>
      id in results ? new StringValue(results[id]) : null
    ),
  } as unknown as BasesEntry;
}

/** A loaded card drawn from `entry`, in `groupKey`'s group. */
function loadedItem(
  entry: BasesEntry,
  groupKey: string | undefined = undefined
): VirtualItem {
  return {
    cardData: { path: entry.file.path },
    entry,
    groupKey,
  } as unknown as VirtualItem;
}

describe('addFormulaResultChanges', () => {
  interface FormulaStub {
    virtualItems: VirtualItem[];
  }
  const addFormulaResultChanges = (
    CardViewShared.prototype as unknown as {
      addFormulaResultChanges: (
        this: FormulaStub,
        allEntries: BasesEntry[],
        changedPaths: Set<string>,
        formulaIds: readonly BasesPropertyId[]
      ) => void;
    }
  ).addFormulaResultChanges;
  const ids = ['formula.age'] as BasesPropertyId[];
  const fileA = { path: 'a.md' };

  it('compares nothing when the view shows no formula', () => {
    const drawn = formulaEntry(fileA, { 'formula.age': '1 day' });
    const fresh = formulaEntry(fileA, { 'formula.age': '2 days' });
    const changedPaths = new Set<string>();
    addFormulaResultChanges.call(
      { virtualItems: [loadedItem(drawn)] },
      [fresh],
      changedPaths,
      []
    );
    expect(changedPaths.size).toBe(0);
    expect(fresh.getValue).not.toHaveBeenCalled();
  });

  // The card still shows the old result until its redraw, so it keeps the entry it was drawn from
  it('adds a replaced entry with a different result, leaving the card its drawn entry', () => {
    const drawn = formulaEntry(fileA, { 'formula.age': '1 day' });
    const fresh = formulaEntry(fileA, { 'formula.age': '2 days' });
    const item = loadedItem(drawn);
    const changedPaths = new Set<string>();
    addFormulaResultChanges.call(
      { virtualItems: [item] },
      [fresh],
      changedPaths,
      ids
    );
    expect(changedPaths).toEqual(new Set(['a.md']));
    expect(item.entry).toBe(drawn);
  });

  it('hands every card of a replaced entry with equal results the new entry, so the next call compares nothing', () => {
    const drawn = formulaEntry(fileA, { 'formula.age': '1 day' });
    const fresh = formulaEntry(fileA, { 'formula.age': '1 day' });
    // Bases draws each file once; two items for one path pin the defensive per-path list
    const items = [loadedItem(drawn, 'x'), loadedItem(drawn, 'y')];
    const view = { virtualItems: items };
    const changedPaths = new Set<string>();
    addFormulaResultChanges.call(view, [fresh], changedPaths, ids);
    expect(changedPaths.size).toBe(0);
    expect(items.map((item) => item.entry)).toEqual([fresh, fresh]);

    vi.mocked(fresh.getValue).mockClear();
    addFormulaResultChanges.call(view, [fresh], changedPaths, ids);
    expect(fresh.getValue).not.toHaveBeenCalled();
  });

  it('skips an entry Bases did not replace', () => {
    const entry = formulaEntry(fileA, { 'formula.age': '1 day' });
    const changedPaths = new Set<string>();
    addFormulaResultChanges.call(
      { virtualItems: [loadedItem(entry)] },
      [entry],
      changedPaths,
      ids
    );
    expect(changedPaths.size).toBe(0);
    expect(entry.getValue).not.toHaveBeenCalled();
  });

  // A card past the loaded window is built from the current entry when a batch reaches it
  it('skips a card outside the loaded window', () => {
    const fresh = formulaEntry({ path: 'far.md' }, { 'formula.age': '2 days' });
    const changedPaths = new Set<string>();
    addFormulaResultChanges.call(
      { virtualItems: [] },
      [fresh],
      changedPaths,
      ids
    );
    expect(changedPaths.size).toBe(0);
    expect(fresh.getValue).not.toHaveBeenCalled();
  });

  // Bases evaluates a formula on its first read, so an unshown one must never be read
  it('compares only the shown formulas', () => {
    const drawn = formulaEntry(fileA, {
      'formula.age': '1 day',
      'formula.hidden': 'old',
    });
    const fresh = formulaEntry(fileA, {
      'formula.age': '1 day',
      'formula.hidden': 'new',
    });
    const changedPaths = new Set<string>();
    addFormulaResultChanges.call(
      { virtualItems: [loadedItem(drawn)] },
      [fresh],
      changedPaths,
      ids
    );
    expect(changedPaths.size).toBe(0);
    expect(vi.mocked(fresh.getValue).mock.calls).toEqual([['formula.age']]);
  });
});

describe('shownFormulaIds', () => {
  const shownFormulaIds = (
    CardViewShared.prototype as unknown as {
      shownFormulaIds: (
        settings: Partial<ResolvedSettings>,
        visibleProperties: readonly string[],
        groupByProperty: string | undefined
      ) => string[];
    }
  ).shownFormulaIds;

  it('collects the formulas the shown properties, the picker settings and the group-by name, once each', () => {
    const ids = shownFormulaIds(
      {
        titleProperty: 'formula.title',
        imageProperty: 'note.cover, formula.cover',
        iconProperty: 'formula.title',
        cardBackgroundColorProperty: 'formula.tint',
      },
      ['note.status', 'formula.age'],
      'formula.bucket'
    );
    expect(new Set(ids)).toEqual(
      new Set([
        'formula.age',
        'formula.title',
        'formula.cover',
        'formula.tint',
        'formula.bucket',
      ])
    );
    expect(ids).toHaveLength(5);
  });

  it('returns nothing when no shown property is a formula', () => {
    expect(
      shownFormulaIds(
        { titleProperty: 'file.name' },
        ['note.status'],
        'note.status'
      )
    ).toEqual([]);
  });
});

describe('dropCachedContentFor', () => {
  interface CacheStub {
    contentCache: {
      textPreviews: WeakMap<object, string>;
      images: WeakMap<object, unknown>;
    };
  }
  const dropCachedContentFor = (
    CardViewShared.prototype as unknown as {
      dropCachedContentFor: (
        this: CacheStub,
        changedPaths: ReadonlySet<string>,
        allEntries: readonly BasesEntry[]
      ) => void;
    }
  ).dropCachedContentFor;

  // A full render — an edit that also moved the note in the sort — rebuilds the card from these caches
  it('drops both caches for every changed file and keeps the rest', () => {
    const edited = { path: 'edited.md' };
    const untouched = { path: 'untouched.md' };
    const view: CacheStub = {
      contentCache: { textPreviews: new WeakMap(), images: new WeakMap() },
    };
    for (const file of [edited, untouched]) {
      view.contentCache.textPreviews.set(file, 'text');
      view.contentCache.images.set(file, {});
    }
    const entries = [edited, untouched].map(
      (file) => ({ file }) as unknown as BasesEntry
    );
    dropCachedContentFor.call(view, new Set(['edited.md']), entries);
    expect(view.contentCache.textPreviews.has(edited)).toBe(false);
    expect(view.contentCache.images.has(edited)).toBe(false);
    expect(view.contentCache.textPreviews.has(untouched)).toBe(true);
    expect(view.contentCache.images.has(untouched)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// changedCardsKeepGroups — whether a note edit can be patched where its card sits
// ---------------------------------------------------------------------------

describe('changedCardsKeepGroups', () => {
  interface GroupStub {
    virtualItems: VirtualItem[];
  }
  const changedCardsKeepGroups = (
    CardViewShared.prototype as unknown as {
      changedCardsKeepGroups: (
        this: GroupStub,
        changedPaths: ReadonlySet<string>,
        groupedData: readonly {
          entries: readonly BasesEntry[];
          hasKey(): boolean;
          key?: unknown;
        }[]
      ) => boolean;
    }
  ).changedCardsKeepGroups;

  const entry = (path: string) => ({ file: { path } }) as unknown as BasesEntry;
  const group = (key: string, ...paths: string[]) => ({
    key,
    hasKey: () => true,
    entries: paths.map(entry),
  });
  const drawn = (path: string, groupKey: string) =>
    loadedItem(entry(path), groupKey);

  it('keeps an ungrouped view on the in-place path', () => {
    const view = { virtualItems: [loadedItem(entry('a.md'))] };
    const ungrouped = { hasKey: () => false, entries: [entry('a.md')] };
    expect(
      changedCardsKeepGroups.call(view, new Set(['a.md']), [ungrouped])
    ).toBe(true);
  });

  it('keeps a card still in the group it is drawn in', () => {
    const view = {
      virtualItems: [drawn('a.md', 'todo'), drawn('b.md', 'done')],
    };
    expect(
      changedCardsKeepGroups.call(view, new Set(['a.md']), [
        group('todo', 'a.md'),
        group('done', 'b.md'),
      ])
    ).toBe(true);
  });

  // The sort does not read the group-by property, so the flat order holds while the card changes group
  it('refuses a card edited into another loaded group', () => {
    const view = {
      virtualItems: [drawn('a.md', 'todo'), drawn('b.md', 'done')],
    };
    expect(
      changedCardsKeepGroups.call(view, new Set(['a.md']), [
        group('todo'),
        group('done', 'a.md', 'b.md'),
      ])
    ).toBe(false);
  });

  it('refuses a card that left its group for one past the loaded window', () => {
    const view = {
      virtualItems: [drawn('a.md', 'todo'), drawn('b.md', 'todo')],
    };
    expect(
      changedCardsKeepGroups.call(view, new Set(['a.md']), [
        group('todo', 'b.md'),
        group('later', 'a.md'),
      ])
    ).toBe(false);
  });

  // A group with no card loaded — collapsed, or past the window — is built from the current data when reached
  it('ignores a group the card joined that has no card loaded', () => {
    const view = { virtualItems: [drawn('a.md', 'todo')] };
    expect(
      changedCardsKeepGroups.call(view, new Set(['a.md']), [
        group('todo', 'a.md'),
        group('later', 'a.md'),
      ])
    ).toBe(true);
  });

  // Bases lists each file in exactly one group; the check refuses one listed in a second loaded group anyway
  it('refuses a card the data also lists in another loaded group', () => {
    const view = { virtualItems: [drawn('a.md', 'x'), drawn('b.md', 'y')] };
    expect(
      changedCardsKeepGroups.call(view, new Set(['a.md']), [
        group('x', 'a.md'),
        group('y', 'a.md', 'b.md'),
      ])
    ).toBe(false);
  });

  it('ignores changed paths with no card loaded', () => {
    const view = { virtualItems: [drawn('b.md', 'todo')] };
    expect(
      changedCardsKeepGroups.call(view, new Set(['far.md']), [
        group('todo', 'b.md'),
        group('done', 'far.md'),
      ])
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// displayIndexOf — the anchor's position among the cards a render collects
// ---------------------------------------------------------------------------

describe('displayIndexOf', () => {
  const displayIndexOf = (
    CardViewShared.prototype as unknown as {
      displayIndexOf: (
        this: { collapsedGroups: Set<string> },
        path: string,
        processedGroups: readonly {
          group: { hasKey(): boolean; key?: unknown };
          entries: readonly BasesEntry[];
        }[],
        isGrouped: boolean
      ) => number;
    }
  ).displayIndexOf;
  const processed = (key: string, ...paths: string[]) => ({
    group: { key, hasKey: () => true },
    entries: paths.map((path) => ({ file: { path } }) as unknown as BasesEntry),
  });
  const groups = [
    processed('a', 'a1', 'a2'),
    processed('b', 'b1', 'b2', 'b3'),
    processed('c', 'c1'),
  ];
  /** The prototype's own getCollapseKey, so the stub keys folds as a view does. */
  const view = (collapsed: string[]) =>
    Object.assign(Object.create(CardViewShared.prototype), {
      collapsedGroups: new Set(collapsed.map((key) => sanitizeString(key))),
    }) as { collapsedGroups: Set<string> };

  it('counts the cards of every group shown before the anchor', () => {
    expect(displayIndexOf.call(view([]), 'b2', groups, true)).toBe(3);
  });

  // The flat sort index would load content for every card of the folded group
  it('skips a collapsed group, as the render collection does', () => {
    expect(displayIndexOf.call(view(['b']), 'c1', groups, true)).toBe(2);
    expect(displayIndexOf.call(view(['b']), 'b2', groups, true)).toBe(-1);
  });

  it('ignores folds while the view is ungrouped', () => {
    expect(displayIndexOf.call(view(['b']), 'c1', groups, false)).toBe(5);
  });

  it('reads the order within a group as given, shuffle included', () => {
    const shuffled = [processed('a', 'a2', 'a1')];
    expect(displayIndexOf.call(view([]), 'a1', shuffled, true)).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// bindDeletedPathTracking — which vault deletes a view records
// ---------------------------------------------------------------------------

describe('bindDeletedPathTracking', () => {
  it('records only deletes of files the view last rendered', () => {
    let onDelete: ((file: { path: string }) => void) | undefined;
    const view = Object.assign(Object.create(CardViewShared.prototype), {
      app: {
        vault: {
          on: (_name: string, cb: (file: { path: string }) => void) => {
            onDelete = cb;
            return {};
          },
        },
      },
      registerEvent: vi.fn(),
      deletedPaths: new Set<string>(),
      renderState: { lastMtimes: new Map([['shown.md', 1]]) },
    }) as {
      bindDeletedPathTracking(): void;
      deletedPaths: Set<string>;
    };
    view.bindDeletedPathTracking();
    onDelete?.({ path: 'attachment.png' });
    onDelete?.({ path: 'shown.md' });
    expect(view.deletedPaths).toEqual(new Set(['shown.md']));
  });
});

// ---------------------------------------------------------------------------
// shuffle — the shuffle command's entry point
// ---------------------------------------------------------------------------

describe('shuffle', () => {
  interface ShuffleView {
    scrollEl: HTMLElement;
    containerEl: HTMLElement;
    onDataUpdated: Mock;
    sortState: { isShuffled: boolean; order: TFile[]; lastMethod: null };
    shuffleGeneration: number;
    pendingShuffleScroll: { groupIndex: number | null } | null;
    shuffledOrder: TFile[];
    shuffle(files: TFile[]): void;
  }

  function makeShuffleView(containerEl: HTMLElement): ShuffleView {
    const scrollEl = document.createElement('div');
    scrollEl.appendChild(containerEl);
    return Object.assign(Object.create(CardViewShared.prototype), {
      scrollEl,
      containerEl,
      onDataUpdated: vi.fn(),
      sortState: { isShuffled: false, order: [], lastMethod: null },
      shuffleGeneration: 0,
      pendingShuffleScroll: null,
    }) as ShuffleView;
  }

  it('sets the order, counts the write for the render hash and re-renders', () => {
    const view = makeShuffleView(document.createElement('div'));
    const files = [new TFile(), new TFile()];
    view.shuffle(files);
    expect(view.sortState.isShuffled).toBe(true);
    expect(view.sortState.order).toBe(files);
    expect(view.shuffleGeneration).toBe(1);
    // Ungrouped: the render goes to the very top
    expect(view.pendingShuffleScroll).toEqual({ groupIndex: null });
    expect(view.onDataUpdated).toHaveBeenCalledTimes(1);
  });

  it('keeps the group at the pane top as its target', () => {
    const containerEl = document.createElement('div');
    containerEl.classList.add('is-grouped');
    const view = makeShuffleView(containerEl);
    Object.defineProperty(view.scrollEl, 'scrollTop', { value: 500 });
    for (const top of [-500, -100, 300]) {
      const section = containerEl.createDiv('dynamic-views-group-section');
      section.getBoundingClientRect = () => ({ top }) as DOMRect;
    }
    view.shuffle([]);
    expect(view.pendingShuffleScroll).toEqual({ groupIndex: 1 });
  });

  it('counts every write of the order, a reset included', () => {
    const view = makeShuffleView(document.createElement('div'));
    view.shuffledOrder = [];
    view.shuffledOrder = [];
    expect(view.shuffleGeneration).toBe(2);
  });
});

// The clamp rewrites a poster's paragraph budget, which the clip reads, so a card a hidden clamp pass skipped is clamped first at its reveal
describe('CardViewShared reveal catch-up — text preview clamp', () => {
  const shared = CardViewShared.prototype as unknown as {
    unhideCard: (el: HTMLElement, revealed: RevealCatchUp) => void;
    clearContentHidden: (el: HTMLElement) => void;
    catchUpRevealedPasses: (revealed: RevealCatchUp) => void;
  };

  /** A clippable poster card: clippable only under poster-static while it keeps its poster. */
  function posterCard(): HTMLElement {
    const host = document.body.createDiv('poster-static');
    return host.createDiv('card image-format-poster has-poster');
  }

  beforeEach(() => {
    initializeTextPreviewClampForCards.mockClear();
    initializeScrollGradientsForCards.mockClear();
    clipPosterStaticOverflowBatch.mockClear();
  });

  afterEach(() => {
    document.body.replaceChildren();
  });

  it('queues a card a clamp pass skipped while it was hidden', () => {
    const card = posterCard();
    card.classList.add(CONTENT_HIDDEN_CLASS);
    markStaleTextPreviewClamp(card);
    const revealed = createRevealCatchUp();

    shared.unhideCard.call(shared, card, revealed);

    expect(revealed.clamps).toEqual([card]);
  });

  it('clamps first, ahead of the row fades and the poster clip', () => {
    const card = posterCard();

    shared.catchUpRevealedPasses.call(shared, {
      ...createRevealCatchUp(),
      clamps: [card],
      gradients: [card],
      posterClips: [card],
    });

    expect(initializeTextPreviewClampForCards).toHaveBeenCalledExactlyOnceWith([
      card,
    ]);
    const [clampOrder] =
      initializeTextPreviewClampForCards.mock.invocationCallOrder;
    const [gradientOrder] =
      initializeScrollGradientsForCards.mock.invocationCallOrder;
    const [clipOrder] = clipPosterStaticOverflowBatch.mock.invocationCallOrder;
    expect(clampOrder).toBeLessThan(gradientOrder);
    expect(gradientOrder).toBeLessThan(clipOrder);
  });

  // Ahead of the poster clip's early return, which a card with nothing to clip takes
  it('clamps with no poster clip recorded', () => {
    const card = document.body.createDiv('card');

    shared.catchUpRevealedPasses.call(shared, {
      ...createRevealCatchUp(),
      clamps: [card],
    });

    expect(initializeTextPreviewClampForCards).toHaveBeenCalledExactlyOnceWith([
      card,
    ]);
    expect(clipPosterStaticOverflowBatch).not.toHaveBeenCalled();
  });
});
