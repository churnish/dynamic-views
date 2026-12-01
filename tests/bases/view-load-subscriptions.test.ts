/**
 * Both card views subscribe to workspace, vault and document events in onload(), never in their constructors. Bases can construct a view and drop it unloaded — a popout closed while its base was opening — and Component.unload() runs registered cleanups only for a loaded component, so a constructor subscription outlived its view: each later css-change reached the dropped view and threw on its closed popout's FontFaceSet, which has no `ready`.
 *
 * Constructs the real views over a stand-in app set on their prototype, which the mocked BasesView leaves unassigned.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { QueryController } from 'obsidian';
import { DynamicViewsGridView } from '../../src/bases/grid-view';
import { DynamicViewsMasonryView } from '../../src/bases/masonry-view';
import { PLUGIN_SETTINGS } from '../../src/constants';
import { installFakeRaf } from '../helpers/frame-queue';

/** The app surface the constructors and onload() read, with every subscription a spy. */
function makeApp() {
  return {
    workspace: {
      on: vi.fn(() => ({})),
      iterateAllLeaves: vi.fn(),
    },
    vault: { on: vi.fn(() => ({})) },
    plugins: {
      plugins: {
        'dynamic-views': {
          persistenceManager: {
            getPluginSettings: () => ({ ...PLUGIN_SETTINGS }),
          },
        },
      },
    },
    isMobile: false,
  };
}

describe.each([
  { name: 'Grid', View: DynamicViewsGridView },
  { name: 'Masonry', View: DynamicViewsMasonryView },
])('$name view subscriptions', ({ View }) => {
  let app: ReturnType<typeof makeApp>;
  let addDocumentListener: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    app = makeApp();
    Object.defineProperty(View.prototype, 'app', {
      configurable: true,
      writable: true,
      value: app,
    });
    addDocumentListener = vi.spyOn(document, 'addEventListener');
  });

  afterEach(() => {
    delete (View.prototype as unknown as { app?: unknown }).app;
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  function construct() {
    const scrollEl = document.body.createDiv('bases-view');
    return new View({} as QueryController, scrollEl);
  }

  // A view Bases drops unloaded never runs the cleanups that would undo these
  it('subscribes to nothing outside itself while constructed', () => {
    construct();

    expect(app.workspace.on).not.toHaveBeenCalled();
    expect(app.vault.on).not.toHaveBeenCalled();
    expect(addDocumentListener).not.toHaveBeenCalledWith(
      'keydown',
      expect.anything(),
      expect.anything()
    );
  });

  it('subscribes once it loads', () => {
    const view = construct();

    view.onload();

    const workspaceEvents = app.workspace.on.mock.calls.map(
      (call) => (call as unknown[])[0]
    );
    expect(workspaceEvents).toContain('css-change');
    expect(workspaceEvents).toContain('layout-change');
    expect(app.vault.on).toHaveBeenCalledWith('delete', expect.any(Function));
    expect(addDocumentListener).toHaveBeenCalledWith(
      'keydown',
      expect.any(Function),
      expect.anything()
    );
  });

  // One capturing listener on the container covers every property row, so a card mount wires none
  it("updates a property row's scroll gradient through its container once it loads", () => {
    const raf = installFakeRaf();
    try {
      const view = construct();
      view.onload();
      const { containerEl } = view as unknown as { containerEl: HTMLElement };
      const wrapper = containerEl
        .createDiv('card')
        .createDiv('property')
        .createDiv('property-value-wrapper');
      const content = wrapper.createDiv('property-value');
      // jsdom lays nothing out: a value twice the row's width, scrolled into the middle
      Object.defineProperties(wrapper, {
        clientWidth: { value: 100 },
        scrollLeft: { value: 50 },
      });
      Object.defineProperties(content, {
        clientWidth: { value: 200 },
        scrollWidth: { value: 200 },
      });

      wrapper.dispatchEvent(new Event('scroll'));
      raf.flush();

      expect(wrapper.classList.contains('scroll-gradient-both')).toBe(true);
    } finally {
      raf.restore();
    }
  });
});
