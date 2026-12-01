/** A Grid or Masonry view built off its prototype, with a minimal stub as `this`, for driving processDataUpdate and onDataUpdated in jsdom without the constructor. */

import { vi } from 'vitest';
import type { BasesEntry } from 'obsidian';
import { CardViewShared } from '../../src/bases/card-view-shared';
import { PLUGIN_SETTINGS, VIEW_DEFAULTS } from '../../src/constants';
import type {
  RenderState,
  ResolvedSettings,
  SettingsTemplate,
  ViewKind,
} from '../../src/types';

/** What a full render throws once `haltAtSort` is set. Its own catch rethrows it, and processDataUpdate logs it as `Dynamic Views: render failed`. */
export const RENDER_HALT = new Error(
  'render halted at its first sort state read'
);

/** The initial batch every stub's full render takes, since jsdom has no layout to size one from. */
export const INITIAL_COUNT = 10;

/** A group as processDataUpdate reads it off `data.groupedData`. */
export interface StubGroup {
  hasKey(): boolean;
  key?: string;
  entries: BasesEntry[];
}

export interface ViewStubConfig {
  name: string | undefined;
  query: { formulas?: Record<string, { text: string }> };
  groupBy?: { property: string };
  get(key: string): unknown;
  getSort(): unknown[];
  getOrder(): string[];
  getDisplayName(id: string): string;
}

export interface ViewStub {
  /** Read live by readCurrentSettings, so a test changes them between updates. */
  settings: ResolvedSettings;
  /** Once set, every full render throws RENDER_HALT at its first sort state read: past its hash claim and the batch reset, before it sizes its window or loads anything. */
  haltAtSort: boolean;
  scrollEl: HTMLElement;
  containerEl: HTMLElement;
  config: ViewStubConfig;
  data: { groupedData: StubGroup[]; data: BasesEntry[] };
  isLoading: boolean;
  pendingDataUpdate: boolean;
  pendingHiddenRender: boolean;
  collapsedGroups: Set<string>;
  shuffleGeneration: number;
  lastDataUpdateTime: { value: number };
  renderState: RenderState;
  processDataUpdate(): void;
  onDataUpdated(): void;
}

export interface ViewStubOptions {
  /** The layout the view registers as; unset when omitted. */
  viewKind?: ViewKind;
  /** The stored view options `config.get` returns, read live, so a test changes one between calls. */
  values?: Record<string, unknown>;
  /** Stands in for the layout's default settings; none when omitted. */
  getSettingsTemplate?: (kind: ViewKind) => SettingsTemplate | undefined;
  /** Keeps the view's own isPaneHidden, which reads jsdom's unlaid-out 0×0 pane as hidden. Otherwise the pane reads as shown. */
  hiddenPane?: boolean;
}

/** CardViewShared's own renderState initializer, so a field added to RenderState reaches every stub. The class is abstract to the type checker alone and has no constructor of its own, so constructing it runs the shared field initializers and nothing else. Only renderState is kept: the arrow-function fields are bound to the throwaway instance. */
function initialRenderState(): RenderState {
  const SharedView = CardViewShared as unknown as new (controller: never) => {
    renderState: RenderState;
  };
  return new SharedView({} as never).renderState;
}

/** A view of `proto` over an empty result, holding what processDataUpdate reads from its start to the full render's first sort state read. Fields take the class defaults; a method is replaced where the real one would read the plugin's settings, the fold store or layout, repair the config, or report a change no test made. A suite sets its result, its own spies and whatever the render's tail reads on the returned stub. */
export function createViewStub(
  proto: object,
  options: ViewStubOptions = {}
): ViewStub {
  const {
    viewKind,
    values = {},
    getSettingsTemplate = () => undefined,
    hiddenPane = false,
  } = options;
  const scrollEl = document.createElement('div');
  const containerEl = document.createElement('div');
  scrollEl.appendChild(containerEl);
  let lastMethod: string | null = null;
  const stub: ViewStub = Object.assign(Object.create(proto), {
    settings: {
      ...PLUGIN_SETTINGS,
      ...VIEW_DEFAULTS,
    } as unknown as ResolvedSettings,
    haltAtSort: false,
    app: {
      plugins: {
        plugins: {
          'dynamic-views': { persistenceManager: { getSettingsTemplate } },
        },
      },
    },
    viewKind,
    scrollEl,
    containerEl,
    config: {
      name: undefined,
      query: {},
      get: (key: string) => values[key],
      getSort: () => [],
      getOrder: () => [],
      getDisplayName: (id: string) => id,
    },
    data: { groupedData: [], data: [] },
    isLoading: false,
    pendingDataUpdate: false,
    // The class default: no field initializer runs on the stub, and undefined would read as an expand loading
    expandLoading: null,
    pendingHiddenRender: false,
    hiddenRenderRevealObserver: null,
    collapsedGroups: new Set<string>(),
    // The fold set is the suite's own: the real load replaces it with the store's on the first update
    loadCollapsedGroupsForView: vi.fn(),
    trailingUpdate: { timeoutId: null, callback: null },
    lastDataUpdateTime: { value: 0 },
    renderState: initialRenderState(),
    repairConfig: vi.fn(),
    // totalEntries is the suite's own to set
    recalculateTotalEntries: vi.fn(),
    readCurrentSettings: () => stub.settings,
    shuffleGeneration: 0,
    sortState: {
      isShuffled: false,
      order: [],
      get lastMethod(): string | null {
        if (stub.haltAtSort) throw RENDER_HALT;
        return lastMethod;
      },
      set lastMethod(value: string | null) {
        lastMethod = value;
      },
    },
    contentCache: { textPreviews: new WeakMap(), images: new WeakMap() },
    virtualItems: [],
    virtualItemsByGroup: new Map(),
    pendingShuffleScroll: null,
    pendingDeleteFocus: null,
    scrollPreservation: null,
    cardContainerRef: { current: null },
    // No search, filter edit or vault delete: the real ones read state a field initializer sets, and the filter check counts a first update as a change
    consumeSearchChange: () => false,
    consumeQueryScopeChange: () => false,
    takeDeletionOnlyChange: () => false,
    calculateInitialCount: () => INITIAL_COUNT,
  }) as ViewStub;
  if (!hiddenPane) {
    // jsdom lays nothing out, so the real check reads every pane as hidden
    Object.assign(stub, { isPaneHidden: () => false });
  }
  return stub;
}

/** createViewStub's view, driven through onDataUpdated: its own processDataUpdate is a spy, so the queued render stays out of the way, and everything up to it, the CSS fast path included, runs synchronously. */
export function createFastPathStub(
  proto: object,
  options: ViewStubOptions = {}
): ViewStub {
  const view = createViewStub(proto, options);
  return Object.assign(view, {
    currentDoc: view.containerEl.ownerDocument,
    recordEmbedContext: vi.fn(),
    handleTemplateToggle: vi.fn(),
    processDataUpdate: vi.fn(),
  });
}
