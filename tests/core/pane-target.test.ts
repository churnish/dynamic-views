import { describe, it, expect, vi } from 'vitest';
import { App } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import {
  getOwningLeaf,
  isLeafPinned,
  openUrlInPane,
  resolveFileOpenTarget,
  resolveUrlPaneType,
} from '../../src/core/pane-target';

/** Fake leaf carrying only the pinned state resolveFilePaneType/resolveUrlPaneType read. */
function leaf(pinned?: boolean): WorkspaceLeaf {
  return {
    getViewState: () => (pinned === undefined ? {} : { pinned }),
  } as unknown as WorkspaceLeaf;
}

/** Mod is ctrlKey by default — Platform.isMacOS is false in the mock. */
function modEvent(opts: { alt?: boolean; shift?: boolean } = {}): MouseEvent {
  return new MouseEvent('click', {
    ctrlKey: true,
    altKey: !!opts.alt,
    shiftKey: !!opts.shift,
  });
}

function plainEvent(): MouseEvent {
  return new MouseEvent('click');
}

function middleClickEvent(): MouseEvent {
  return new MouseEvent('click', { button: 1 });
}

describe('resolveUrlPaneType', () => {
  it('opens a new tab with no modifier when the source is unpinned', () => {
    expect(resolveUrlPaneType(plainEvent(), leaf(false))).toBe('tab');
  });

  it('stays in the same pane with no modifier when the source is pinned', () => {
    expect(resolveUrlPaneType(plainEvent(), leaf(true))).toBe(false);
  });

  it('opens a new tab when Mod is held, regardless of pin state', () => {
    expect(resolveUrlPaneType(modEvent(), leaf(true))).toBe('tab');
  });

  it('opens a split with Mod+Alt', () => {
    expect(resolveUrlPaneType(modEvent({ alt: true }), leaf(false))).toBe(
      'split'
    );
  });

  it('opens a new window with Mod+Alt+Shift', () => {
    expect(
      resolveUrlPaneType(modEvent({ alt: true, shift: true }), leaf(false))
    ).toBe('window');
  });

  it('opens a new tab with Mod+Shift (no Alt)', () => {
    expect(resolveUrlPaneType(modEvent({ shift: true }), leaf(false))).toBe(
      'tab'
    );
  });

  it('opens a new tab on a middle-click even when the source is pinned', () => {
    expect(resolveUrlPaneType(middleClickEvent(), leaf(true))).toBe('tab');
  });
});

describe('resolveFileOpenTarget', () => {
  it('opens a new tab in the base own group when the setting is on and the source is unpinned', () => {
    expect(resolveFileOpenTarget(null, true, leaf(false))).toEqual({
      kind: 'sourceGroup',
    });
  });

  it('spills into the counterpart pane when the source is pinned', () => {
    expect(resolveFileOpenTarget(null, true, leaf(true))).toEqual({
      kind: 'pane',
      paneType: false,
    });
  });

  it('replaces the base itself when the setting is off and the source is unpinned', () => {
    expect(resolveFileOpenTarget(null, false, leaf(false))).toEqual({
      kind: 'sourceLeaf',
    });
  });

  it('still spills into the counterpart pane when the setting is off and the source is pinned', () => {
    expect(resolveFileOpenTarget(null, false, leaf(true))).toEqual({
      kind: 'pane',
      paneType: false,
    });
  });

  it('inverts the setting when Mod is held', () => {
    expect(resolveFileOpenTarget(modEvent(), false, leaf(false))).toEqual({
      kind: 'sourceGroup',
    });
  });

  it('passes split and window through unchanged even when the source is pinned', () => {
    expect(
      resolveFileOpenTarget(modEvent({ alt: true }), true, leaf(true))
    ).toEqual({
      kind: 'pane',
      paneType: 'split',
    });
    expect(
      resolveFileOpenTarget(
        modEvent({ alt: true, shift: true }),
        true,
        leaf(true)
      )
    ).toEqual({ kind: 'pane', paneType: 'window' });
  });

  it('defers to Obsidian when there is no source leaf to anchor to', () => {
    expect(resolveFileOpenTarget(null, true, null)).toEqual({
      kind: 'pane',
      paneType: true,
    });
  });
});

describe('isLeafPinned', () => {
  it('returns false for a null leaf', () => {
    expect(isLeafPinned(null)).toBe(false);
  });

  it('returns false when the pinned key is absent', () => {
    expect(isLeafPinned(leaf())).toBe(false);
  });

  it('returns true when pinned is true', () => {
    expect(isLeafPinned(leaf(true))).toBe(true);
  });
});

describe('getOwningLeaf', () => {
  it('returns the leaf whose view contains the element', () => {
    const el = document.createElement('div');
    const containerA = document.createElement('div');
    const containerB = document.createElement('div');
    containerB.appendChild(el);
    const leafA = { view: { containerEl: containerA } };
    const leafB = { view: { containerEl: containerB } };

    const app = new App();
    app.workspace.iterateAllLeaves = vi.fn((cb) => {
      [leafA, leafB].forEach((l) => cb(l));
    });

    expect(getOwningLeaf(app, el)).toBe(leafB);
  });

  it('returns null when no leaf contains the element', () => {
    const el = document.createElement('div');
    const app = new App();
    app.workspace.iterateAllLeaves = vi.fn();

    expect(getOwningLeaf(app, el)).toBeNull();
  });
});

describe('openUrlInPane', () => {
  /** Minimal window stand-in — only .open is reached by this function. */
  function makeOwnerWindow(): Window {
    return { open: vi.fn() } as unknown as Window;
  }

  it('routes through the Web viewer when enabled and set to open external URLs', () => {
    const openUrl = vi.fn();
    const app = {
      internalPlugins: {
        getEnabledPluginById: vi.fn(() => ({
          options: { openExternalURLs: true },
          openUrl,
        })),
      },
    } as unknown as App;
    const win = makeOwnerWindow();

    openUrlInPane(app, 'https://example.com', 'tab', win);

    expect(openUrl).toHaveBeenCalledWith('https://example.com', 'tab');
    expect(win.open).not.toHaveBeenCalled();
  });

  // A hardcoded openUrl(url, 'tab') in the implementation would pass every
  // other case here — these two prove the pane type is forwarded verbatim.
  it('forwards a same-pane paneType of false to the Web viewer verbatim', () => {
    const openUrl = vi.fn();
    const app = {
      internalPlugins: {
        getEnabledPluginById: vi.fn(() => ({
          options: { openExternalURLs: true },
          openUrl,
        })),
      },
    } as unknown as App;
    const win = makeOwnerWindow();

    openUrlInPane(app, 'https://example.com', false, win);

    expect(openUrl).toHaveBeenCalledWith('https://example.com', false);
  });

  it("forwards a 'window' paneType to the Web viewer verbatim", () => {
    const openUrl = vi.fn();
    const app = {
      internalPlugins: {
        getEnabledPluginById: vi.fn(() => ({
          options: { openExternalURLs: true },
          openUrl,
        })),
      },
    } as unknown as App;
    const win = makeOwnerWindow();

    openUrlInPane(app, 'https://example.com', 'window', win);

    expect(openUrl).toHaveBeenCalledWith('https://example.com', 'window');
  });

  it('falls back to the system browser when the Web viewer does not take external URLs', () => {
    const openUrl = vi.fn();
    const app = {
      internalPlugins: {
        getEnabledPluginById: vi.fn(() => ({
          options: { openExternalURLs: false },
          openUrl,
        })),
      },
    } as unknown as App;
    const win = makeOwnerWindow();

    openUrlInPane(app, 'https://example.com', 'tab', win);

    expect(openUrl).not.toHaveBeenCalled();
    expect(win.open).toHaveBeenCalledWith('https://example.com', '');
  });

  it('falls back to the system browser when the Web viewer plugin is disabled', () => {
    const app = {
      internalPlugins: { getEnabledPluginById: vi.fn(() => null) },
    } as unknown as App;
    const win = makeOwnerWindow();

    openUrlInPane(app, 'https://example.com', 'tab', win);

    expect(win.open).toHaveBeenCalledWith('https://example.com', '');
  });

  it('falls back to the system browser when the Web viewer exposes no openUrl method', () => {
    const app = {
      internalPlugins: {
        getEnabledPluginById: vi.fn(() => ({
          options: { openExternalURLs: true },
        })),
      },
    } as unknown as App;
    const win = makeOwnerWindow();

    openUrlInPane(app, 'https://example.com', 'tab', win);

    expect(win.open).toHaveBeenCalledWith('https://example.com', '');
  });
});
