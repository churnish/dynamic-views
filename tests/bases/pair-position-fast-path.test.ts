/**
 * A right-side property position change reaches the cards through the CSS fast path alone, and no render follows to re-read which rows overflow, so both views run the gradient pass themselves when the position class moved — and skip it on every other update. Both views' fast path and full render also hand a colour setting on Property its own layout's default settings, which nothing else passes on.
 *
 * Both views' onDataUpdated are driven off the prototype with a minimal stub as `this`: everything up to the queued processDataUpdate is synchronous, and the stub's own processDataUpdate keeps the render out of the way.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DynamicViewsGridView } from '../../src/bases/grid-view';
import { DynamicViewsMasonryView } from '../../src/bases/masonry-view';
import { initializeScrollGradients } from '../../src/core/scroll-gradient';
import { PLUGIN_SETTINGS, VIEW_DEFAULTS } from '../../src/constants';
import type { SettingsTemplate, ViewKind } from '../../src/types';

vi.mock('../../src/core/scroll-gradient', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/core/scroll-gradient')>();
  return { ...actual, initializeScrollGradients: vi.fn() };
});

interface FastPathStub {
  containerEl: HTMLElement;
  onDataUpdated(): void;
}

/** Only what onDataUpdated reads before it queues processDataUpdate. `values` is read live, so a test changes the stored position between calls. `getSettingsTemplate` stands in for the layout's default settings. */
function fastPathStub(
  proto: object,
  values: Record<string, unknown>,
  options: {
    viewKind?: ViewKind;
    getSettingsTemplate?: (kind: ViewKind) => SettingsTemplate | undefined;
  } = {}
): FastPathStub {
  const containerEl = document.createElement('div');
  return Object.assign(Object.create(proto), {
    app: {
      plugins: {
        plugins: {
          'dynamic-views': {
            persistenceManager: {
              getSettingsTemplate:
                options.getSettingsTemplate ?? (() => undefined),
            },
          },
        },
      },
    },
    viewKind: options.viewKind,
    containerEl,
    currentDoc: containerEl.ownerDocument,
    config: { get: (key: string) => values[key] },
    recordEmbedContext: vi.fn(),
    handleTemplateToggle: vi.fn(),
    processDataUpdate: vi.fn(),
  }) as FastPathStub;
}

describe.each([
  ['Grid', DynamicViewsGridView.prototype],
  ['Masonry', DynamicViewsMasonryView.prototype],
] as const)('%s right-side property position fast path', (_name, proto) => {
  beforeEach(() => {
    vi.mocked(initializeScrollGradients).mockClear();
  });

  it('runs the gradient pass when the position changes and not otherwise', () => {
    const values: Record<string, unknown> = {
      rightSidePropertyPosition: 'column',
    };
    const view = fastPathStub(proto, values);
    view.onDataUpdated();
    vi.mocked(initializeScrollGradients).mockClear();

    view.onDataUpdated();
    expect(initializeScrollGradients).not.toHaveBeenCalled();

    values.rightSidePropertyPosition = 'right';
    view.onDataUpdated();
    expect(initializeScrollGradients).toHaveBeenCalledTimes(1);
    expect(initializeScrollGradients).toHaveBeenCalledWith(view.containerEl);

    values.titleLines = 3;
    view.onDataUpdated();
    expect(initializeScrollGradients).toHaveBeenCalledTimes(1);
  });
});

const RENDER_HALT = new Error('render halted after the container styles');

/** A render that reaches its container styles and stops: `getSort` throws right after them, into the render's own catch. Only what processDataUpdate reads up to there. */
function renderStub(
  proto: object,
  viewKind: ViewKind,
  getSettingsTemplate: (kind: ViewKind) => SettingsTemplate | undefined
): { containerEl: HTMLElement; processDataUpdate(): void } {
  const scrollEl = document.createElement('div');
  const containerEl = document.createElement('div');
  scrollEl.appendChild(containerEl);
  return Object.assign(Object.create(proto), {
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
      get: () => undefined,
      getSort: () => {
        throw RENDER_HALT;
      },
    },
    data: { groupedData: [], data: [] },
    isLoading: false,
    collapsedGroups: new Set<string>(),
    collapsedGroupsLoaded: false,
    collapsedGroupsViewName: null,
    trailingUpdate: { timeoutId: null, callback: null },
    lastDataUpdateTime: { value: 0 },
    renderState: { lastRenderHash: '', version: 0, abortController: null },
    hiddenRenderRevealObserver: null,
    isPaneHidden: () => false,
    repairConfig: vi.fn(),
    recalculateTotalEntries: vi.fn(),
    readCurrentSettings: () => ({
      ...PLUGIN_SETTINGS,
      ...VIEW_DEFAULTS,
      titleColor: 'property',
    }),
  }) as { containerEl: HTMLElement; processDataUpdate(): void };
}

describe.each([
  ['Grid', DynamicViewsGridView.prototype, 'grid'],
  ['Masonry', DynamicViewsMasonryView.prototype, 'masonry'],
] as const)('%s Property colour fallback', (_name, proto, viewKind) => {
  // Dropping the template at either call site, or reading the other layout's, would silently paint the built-in default instead
  it("paints the fast path's fallback from its own layout's default settings", () => {
    const getSettingsTemplate = vi.fn((): SettingsTemplate => ({
      titleColor: 'red',
    }));
    const view = fastPathStub(
      proto,
      { titleColor: 'property' },
      { viewKind, getSettingsTemplate }
    );

    view.onDataUpdated();

    expect(getSettingsTemplate).toHaveBeenCalledWith(viewKind);
    expect(
      view.containerEl.classList.contains('dynamic-views-title-color-red')
    ).toBe(true);
    expect(
      view.containerEl.classList.contains('dynamic-views-title-color-property')
    ).toBe(true);
  });

  it("paints the full render's fallback from its own layout's default settings", async () => {
    const getSettingsTemplate = vi.fn((): SettingsTemplate => ({
      titleColor: 'red',
    }));
    const view = renderStub(proto, viewKind, getSettingsTemplate);
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    try {
      view.processDataUpdate();
      await vi.waitFor(() =>
        expect(consoleError).toHaveBeenCalledWith(
          'Dynamic Views: render failed',
          RENDER_HALT
        )
      );

      expect(getSettingsTemplate).toHaveBeenCalledWith(viewKind);
      expect(
        view.containerEl.classList.contains('dynamic-views-title-color-red')
      ).toBe(true);
      expect(
        view.containerEl.classList.contains(
          'dynamic-views-title-color-property'
        )
      ).toBe(true);
    } finally {
      consoleError.mockRestore();
    }
  });
});
