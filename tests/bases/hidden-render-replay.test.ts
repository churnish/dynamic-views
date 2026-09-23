/**
 * A view whose FIRST update lands while its pane is hidden — a base inside a
 * collapsed callout — must still render once the pane gets a size.
 *
 * The bail sets pendingHiddenRender, and the only thing that used to read it was
 * the container observer — which the skipped full render is what creates. Both
 * views' processDataUpdate are driven off the prototype with a minimal stub as
 * `this`, up to and including the bail: every read before it is synchronous, so
 * the async wrapper has done its work by the time the call returns.
 */

import { describe, it, expect, vi } from 'vitest';
import { DynamicViewsGridView } from '../../src/bases/grid-view';
import { DynamicViewsMasonryView } from '../../src/bases/masonry-view';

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

interface HiddenStub {
  scrollEl: HTMLElement;
  pendingHiddenRender: boolean;
  lastDataUpdateTime: { value: number };
  renderState: { lastRenderHash: string; version: number };
  onDataUpdated: ReturnType<typeof vi.fn>;
  processDataUpdate(): void;
}

/**
 * Only what processDataUpdate reads before its hidden-pane bail. A nameless,
 * fileless config keeps the cleanup pass and the fold store out of the way:
 * both return before touching anything the stub lacks. `containerObserver` is
 * the field each view keeps its container observer in.
 */
function hiddenStub(
  proto: object,
  containerObserver: 'resizeObserver' | 'layoutResizeObserver',
  observerExists: boolean
): HiddenStub {
  const scrollEl = document.createElement('div');
  const containerEl = document.createElement('div');
  scrollEl.appendChild(containerEl);
  // jsdom lays nothing out, so the pane measures 0x0 — exactly the collapsed callout
  return Object.assign(Object.create(proto), {
    scrollEl,
    containerEl,
    app: {},
    config: { name: undefined, query: {}, get: () => undefined },
    data: { groupedData: [], data: [] },
    isLoading: false,
    collapsedGroups: new Set<string>(),
    collapsedGroupsLoaded: false,
    collapsedGroupsViewName: null,
    trailingUpdate: { timeoutId: null, callback: null },
    lastDataUpdateTime: { value: 0 },
    renderState: { lastRenderHash: 'stale', version: 0 },
    pendingHiddenRender: false,
    hiddenRenderRevealObserver: null,
    [containerObserver]: observerExists ? {} : null,
    onDataUpdated: vi.fn(),
  }) as HiddenStub;
}

describe.each([
  ['Grid', DynamicViewsGridView.prototype, 'resizeObserver'],
  ['Masonry', DynamicViewsMasonryView.prototype, 'layoutResizeObserver'],
] as const)('%s hidden first render', (_name, proto, containerObserver) => {
  beforeEach(() => {
    StubResizeObserver.instances = [];
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver =
      StubResizeObserver;
  });

  it('renders after the first non-zero size when the first update lands at zero height', () => {
    const view = hiddenStub(proto, containerObserver, false);

    view.processDataUpdate();

    expect(view.pendingHiddenRender).toBe(true);
    expect(view.onDataUpdated).not.toHaveBeenCalled();
    const watch = StubResizeObserver.instances[0];
    expect(watch.observed).toEqual([view.scrollEl]);

    // The callout is still collapsed, or only half laid out
    watch.deliver(0, 0);
    watch.deliver(640, 0);
    expect(view.onDataUpdated).not.toHaveBeenCalled();

    watch.deliver(640, 300);
    expect(view.onDataUpdated).toHaveBeenCalledTimes(1);
    expect(watch.disconnected).toBe(true);
    // The replay must get past both the throttle and the render hash
    expect(view.pendingHiddenRender).toBe(false);
    expect(view.lastDataUpdateTime.value).toBe(0);
    expect(view.renderState.lastRenderHash).toBe('');
  });

  // The container observer replays the flag itself once a render has created it,
  // so a second watch would replay the same render twice.
  it('arms no watch of its own once a container observer exists', () => {
    const view = hiddenStub(proto, containerObserver, true);

    view.processDataUpdate();

    expect(view.pendingHiddenRender).toBe(true);
    expect(StubResizeObserver.instances).toHaveLength(0);
  });
});
