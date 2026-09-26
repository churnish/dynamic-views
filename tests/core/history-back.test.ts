// Spies on PopoverSuggest.prototype directly, since HistoryBackEntry is private to history-back.ts and no reference to an instance is otherwise reachable.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PopoverSuggest, type App } from 'obsidian';

import { registerHistoryBack } from '../../src/core/history-back';
import { makeApp } from '../helpers/viewer-fixtures';

describe('registerHistoryBack', () => {
  let app: App;

  beforeEach(() => {
    app = makeApp();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('open() runs once with activeWindow set to the main window during the call, and restores the previous value after', () => {
    const stub = {} as Window;
    window.activeWindow = stub;
    let activeWindowDuringCall: Window | undefined;
    const openSpy = vi
      .spyOn(PopoverSuggest.prototype, 'open')
      .mockImplementation(function (this: PopoverSuggest<never>) {
        activeWindowDuringCall = window.activeWindow;
      });

    registerHistoryBack(app, () => {});

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(activeWindowDuringCall).toBe(window);
    expect(window.activeWindow).toBe(stub);
  });

  it('restores activeWindow when open() throws, and rethrows', () => {
    const stub = {} as Window;
    window.activeWindow = stub;
    vi.spyOn(PopoverSuggest.prototype, 'open').mockImplementation(() => {
      throw new Error('open failed');
    });

    expect(() => registerHistoryBack(app, () => {})).toThrow('open failed');
    expect(window.activeWindow).toBe(stub);
  });

  it("popScope runs once, with the entry's own scope, after open()", () => {
    let capturedScope: unknown;
    const openSpy = vi
      .spyOn(PopoverSuggest.prototype, 'open')
      .mockImplementation(function (this: PopoverSuggest<never>) {
        capturedScope = this.scope;
      });

    registerHistoryBack(app, () => {});

    expect(app.keymap.popScope).toHaveBeenCalledTimes(1);
    expect(app.keymap.popScope).toHaveBeenCalledWith(capturedScope);
    const openOrder = openSpy.mock.invocationCallOrder[0];
    const popScopeOrder = vi.mocked(app.keymap.popScope).mock
      .invocationCallOrder[0];
    expect(popScopeOrder).toBeGreaterThan(openOrder);
  });

  it('onHistoryBack() calls onBack once, and the entry has no onHistoryForward', () => {
    const capturedEntries: PopoverSuggest<never>[] = [];
    vi.spyOn(PopoverSuggest.prototype, 'open').mockImplementation(function (
      this: PopoverSuggest<never>
    ) {
      capturedEntries.push(this);
    });
    const onBack = vi.fn();

    registerHistoryBack(app, onBack);

    const entry = capturedEntries[0] as unknown as {
      onHistoryBack: () => void;
      onHistoryForward?: () => void;
    };
    entry.onHistoryBack();

    expect(onBack).toHaveBeenCalledTimes(1);
    expect(entry.onHistoryForward).toBeUndefined();
  });

  it('the returned release calls close() once', () => {
    const closeSpy = vi
      .spyOn(PopoverSuggest.prototype, 'close')
      .mockImplementation(() => {});

    const release = registerHistoryBack(app, () => {});
    release();

    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
