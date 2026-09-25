/**
 * Image viewer preload claim: opening the image viewer and stepping through it with arrow keys take the card's preload slot exactly like a hover session or a swipe. Recovery paths — the navigation error retry, a click that only closes an already-open image viewer — must never claim.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { App } from 'obsidian';

vi.mock('../../src/core/slideshow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/slideshow')>()),
  focusFrame: vi.fn((_state: unknown, url: string) => ({ src: url })),
}));

// Wraps the real gestures backend so it still runs, but exposes setupImageViewerGestures as a mock: its call args capture onSwipeNavigate, and mockImplementationOnce lets one test force it to throw.
vi.mock('../../src/core/image-viewer-gestures', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../src/core/image-viewer-gestures')
    >();
  return {
    ...actual,
    setupImageViewerGestures: vi.fn(actual.setupImageViewerGestures),
  };
});

import { handleImageViewerTrigger } from '../../src/core/image-viewer';
import { focusFrame, type ExternalBlobResult } from '../../src/core/slideshow';
import { brokenImageUrls } from '../../src/core/image-loader';
import { setupImageViewerGestures } from '../../src/core/image-viewer-gestures';
import { deferred } from '../helpers/blob-cache-fixtures';
import {
  buildCard,
  lastScopeHandler,
  setupViewerHarness,
  teardownViewerHarness,
  triggerClick,
} from '../helpers/viewer-fixtures';

describe('Image viewer preload claim', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;

  const open = (embed: HTMLElement) =>
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );

  beforeEach(() => {
    ({ app, cleanupFns, clones } = setupViewerHarness());
    vi.mocked(focusFrame).mockClear();
  });

  afterEach(() => {
    teardownViewerHarness({ app, cleanupFns, clones });
  });

  it('claims the registered state once on open', () => {
    const { embed, state } = buildCard('open');

    open(embed);

    expect(focusFrame).toHaveBeenCalledTimes(1);
    expect(focusFrame).toHaveBeenCalledWith(state, state.imageUrls[0], true);
  });

  it('claims again on an arrow step', () => {
    const { embed, state } = buildCard('step');
    open(embed);
    vi.mocked(focusFrame).mockClear();

    lastScopeHandler(app)(new KeyboardEvent('keydown', { key: 'ArrowRight' }));

    expect(focusFrame).toHaveBeenCalledTimes(1);
    expect(focusFrame).toHaveBeenCalledWith(state, state.imageUrls[1], true);
  });

  it('a swipe claims', () => {
    const { embed, state } = buildCard('swipe');
    open(embed);
    vi.mocked(focusFrame).mockClear();
    const onSwipeNavigate = vi
      .mocked(setupImageViewerGestures)
      .mock.calls.at(-1)?.[4];
    const img = clones.get(embed)!.querySelector('img')!;
    const srcBefore = img.src;

    const moved = onSwipeNavigate?.(1);

    expect(moved).toBe(true);
    expect(focusFrame).toHaveBeenCalledTimes(1);
    expect(focusFrame).toHaveBeenCalledWith(state, state.imageUrls[1], true);
    expect(img.src).not.toBe(srcBefore);
  });

  // The hotkey catch-all runs first, and a claim (rather than `undefined`) means it consumed the key — the image viewer's own arrow handling must not run too
  it('a hotkey claim leaves an arrow unhandled by the image viewer', () => {
    const { embed } = buildCard('hotkey');
    open(embed);
    vi.mocked(focusFrame).mockClear();
    vi.mocked(app.scope.handleKey).mockReturnValueOnce(false);

    const result = lastScopeHandler(app)(
      new KeyboardEvent('keydown', { key: 'ArrowRight' })
    );

    expect(result).toBe(false);
    expect(focusFrame).not.toHaveBeenCalled();
  });

  it('does not claim on a navigation error retry', () => {
    const { embed } = buildCard('error');
    open(embed);
    lastScopeHandler(app)(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    vi.mocked(focusFrame).mockClear();

    const clone = clones.get(embed)!;
    clone.querySelector('img')!.dispatchEvent(new Event('error'));

    expect(focusFrame).not.toHaveBeenCalled();
  });

  it('does not claim when a click only closes an already open image viewer', () => {
    const { embed } = buildCard('close');
    open(embed);
    vi.mocked(focusFrame).mockClear();

    open(embed);

    expect(focusFrame).not.toHaveBeenCalled();
  });

  it('does not claim for a card marked no-valid-images', () => {
    const { card, embed } = buildCard('noval');
    card.classList.add('no-valid-images');

    open(embed);

    expect(focusFrame).not.toHaveBeenCalled();
    expect(clones.size).toBe(0);
  });

  it('a setup that throws claims nothing', () => {
    const { embed } = buildCard('throws');
    vi.mocked(setupImageViewerGestures).mockImplementationOnce(() => {
      throw new Error('setup boom');
    });

    open(embed);

    expect(focusFrame).not.toHaveBeenCalled();
    expect(clones.size).toBe(0);
  });

  it('does not claim when the image viewer is disabled', () => {
    document.body.classList.add('dynamic-views-image-viewer-disabled');
    const { embed } = buildCard('disabled');

    open(embed);

    expect(focusFrame).not.toHaveBeenCalled();
    expect(app.workspace.openLinkText).toHaveBeenCalled();
  });
});

describe('Image viewer navigation to an image still loading', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;

  const stepRight = () =>
    lastScopeHandler(app)(new KeyboardEvent('keydown', { key: 'ArrowRight' }));

  /**
   * `img.complete` true only for a src marked loaded — a src-aware stand-in for the browser's own flag, read against whatever `img.src` currently is rather than a value pinned at stub time. Catches an order bug where the loading class is toggled before the new `src` is assigned: reading `complete` too early would still see the *previous* src's loaded state.
   */
  const markLoaded = (img: HTMLImageElement, loadedUrls: Set<string>): void => {
    Object.defineProperty(img, 'complete', {
      configurable: true,
      get: () => loadedUrls.has(img.src),
    });
  };

  beforeEach(() => {
    ({ app, cleanupFns, clones } = setupViewerHarness());
  });

  afterEach(() => {
    teardownViewerHarness({ app, cleanupFns, clones });
  });

  it('keeps the image hidden until the new source loads', () => {
    const { embed } = buildCard('pending');
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );
    const img = clones.get(embed)!.querySelector('img')!;
    // Only the opening image is loaded — the step below targets a cold one
    markLoaded(img, new Set([img.src]));

    stepRight();
    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(true);

    img.dispatchEvent(new Event('load'));
    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(false);
  });

  it('leaves an already available image visible', () => {
    const { embed, state } = buildCard('cached');
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );
    const img = clones.get(embed)!.querySelector('img')!;
    markLoaded(img, new Set(state.imageUrls));

    stepRight();

    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(false);
  });
});

describe('Image viewer navigation through a pending frame request', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;

  const open = (embed: HTMLElement) =>
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );

  const stepRight = () =>
    lastScopeHandler(app)(new KeyboardEvent('keydown', { key: 'ArrowRight' }));

  beforeEach(() => {
    ({ app, cleanupFns, clones } = setupViewerHarness());
  });

  afterEach(() => {
    teardownViewerHarness({ app, cleanupFns, clones });
  });

  it('a pending step adds the loading class at once and leaves the image unchanged until it settles', () => {
    const { embed, state } = buildCard('pending-step');
    open(embed);
    const img = clones.get(embed)!.querySelector('img')!;
    const { promise } = deferred<ExternalBlobResult>();
    vi.mocked(focusFrame).mockReturnValueOnce({ pending: promise });

    stepRight();

    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(true);
    expect(img.src).toBe(state.imageUrls[0]);
  });

  it('a cached result sets the blob URL, and its load event clears the loading class', async () => {
    const { embed } = buildCard('pending-cached');
    open(embed);
    const img = clones.get(embed)!.querySelector('img')!;
    const { promise, resolve } = deferred<ExternalBlobResult>();
    vi.mocked(focusFrame).mockReturnValueOnce({ pending: promise });

    stepRight();
    resolve({
      kind: 'cached',
      blobUrl: 'blob:https://example.com/cached-frame',
    });
    await promise;

    expect(img.src).toBe('blob:https://example.com/cached-frame');
    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(true);

    img.dispatchEvent(new Event('load'));

    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(false);
  });

  it('a broken result marks the URL broken and retries onto the next image with no further focusFrame call', async () => {
    const { embed, state } = buildCard('pending-broken');
    open(embed);
    const img = clones.get(embed)!.querySelector('img')!;
    const { promise, resolve } = deferred<ExternalBlobResult>();
    vi.mocked(focusFrame).mockReturnValueOnce({ pending: promise });

    stepRight();
    vi.mocked(focusFrame).mockClear();
    resolve({ kind: 'broken' });
    await promise;

    expect(brokenImageUrls.has(state.imageUrls[1])).toBe(true);
    expect(img.src).toBe(state.imageUrls[2]);
    expect(focusFrame).not.toHaveBeenCalled();
  });

  it('a transient result shows the raw URL with no further focusFrame call', async () => {
    const { embed, state } = buildCard('pending-transient');
    open(embed);
    const img = clones.get(embed)!.querySelector('img')!;
    const { promise, resolve } = deferred<ExternalBlobResult>();
    vi.mocked(focusFrame).mockReturnValueOnce({ pending: promise });

    stepRight();
    vi.mocked(focusFrame).mockClear();
    resolve({ kind: 'transient' });
    await promise;

    expect(img.src).toBe(state.imageUrls[1]);
    expect(focusFrame).not.toHaveBeenCalled();
  });

  it('a result for a step already superseded by a later one changes nothing', async () => {
    const { embed, state } = buildCard('pending-superseded');
    open(embed);
    const { promise, resolve } = deferred<ExternalBlobResult>();
    vi.mocked(focusFrame).mockReturnValueOnce({ pending: promise });
    stepRight();

    vi.mocked(focusFrame).mockReturnValueOnce({ src: state.imageUrls[2] });
    stepRight();

    resolve({
      kind: 'cached',
      blobUrl: 'blob:https://example.com/stale-frame',
    });
    await promise;

    const img = clones.get(embed)!.querySelector('img')!;
    expect(img.src).toBe(state.imageUrls[2]);
  });

  it('a load fired on the image while a step is still pending does not clear the loading class', () => {
    const { embed } = buildCard('pending-stale-load');
    open(embed);
    const img = clones.get(embed)!.querySelector('img')!;
    const { promise } = deferred<ExternalBlobResult>();
    vi.mocked(focusFrame).mockReturnValueOnce({ pending: promise });

    stepRight();
    // The previous source finishing its own load, not the pending step's
    img.dispatchEvent(new Event('load'));

    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(true);
  });
});

describe('showIndex data-navigated tracking', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;

  const open = (embed: HTMLElement) =>
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );

  beforeEach(() => {
    ({ app, cleanupFns, clones } = setupViewerHarness());
  });

  afterEach(() => {
    teardownViewerHarness({ app, cleanupFns, clones });
  });

  it('showIndex returning to the opening index deletes data-navigated', () => {
    const { embed } = buildCard('navigated');
    open(embed);
    const clone = clones.get(embed)!;
    expect(clone.dataset.navigated).toBeUndefined();

    lastScopeHandler(app)(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(clone.dataset.navigated).toBe('1');

    lastScopeHandler(app)(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(clone.dataset.navigated).toBeUndefined();
  });
});

describe('Image viewer open on a still-streaming image', () => {
  // cloneNode does not copy an own-property stub — buildCard's own naturalWidth override lives on the trigger img instance, not the clone the open path reads — so the streaming state has to be forced through the prototype instead, restored afterward so no other test inherits it.
  let naturalWidthDescriptor: PropertyDescriptor | undefined;
  let completeDescriptor: PropertyDescriptor | undefined;
  let originalRaf: typeof window.requestAnimationFrame;
  let originalCancelRaf: typeof window.cancelAnimationFrame;

  // A manually-flushed queue, mirroring image-viewer-gestures.test.ts's own rAF stub — lets the test run the open path's single scheduled frame with no `load` event involved.
  interface FakeRaf {
    flush: (now?: number) => void;
  }
  function installFakeRaf(): FakeRaf {
    let nextId = 1;
    const callbacks = new Map<number, FrameRequestCallback>();
    window.requestAnimationFrame = (cb: FrameRequestCallback): number => {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    };
    window.cancelAnimationFrame = (handle: number): void => {
      callbacks.delete(handle);
    };
    return {
      flush(now = 0) {
        const pending = Array.from(callbacks.values());
        callbacks.clear();
        for (const cb of pending) cb(now);
      },
    };
  }

  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;
  let raf: FakeRaf;

  beforeEach(() => {
    ({ app, cleanupFns, clones } = setupViewerHarness());
    originalRaf = window.requestAnimationFrame;
    originalCancelRaf = window.cancelAnimationFrame;
    raf = installFakeRaf();
    naturalWidthDescriptor = Object.getOwnPropertyDescriptor(
      HTMLImageElement.prototype,
      'naturalWidth'
    );
    completeDescriptor = Object.getOwnPropertyDescriptor(
      HTMLImageElement.prototype,
      'complete'
    );
    // A streaming clone: pixels already on screen, file not yet finished.
    Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', {
      configurable: true,
      get: () => 50,
    });
    Object.defineProperty(HTMLImageElement.prototype, 'complete', {
      configurable: true,
      get: () => false,
    });
  });

  afterEach(() => {
    teardownViewerHarness({ app, cleanupFns, clones });
    if (naturalWidthDescriptor) {
      Object.defineProperty(
        HTMLImageElement.prototype,
        'naturalWidth',
        naturalWidthDescriptor
      );
    }
    if (completeDescriptor) {
      Object.defineProperty(
        HTMLImageElement.prototype,
        'complete',
        completeDescriptor
      );
    }
    window.requestAnimationFrame = originalRaf;
    window.cancelAnimationFrame = originalCancelRaf;
  });

  it('reveals the image viewer once the scheduled open frame runs, with no load event', () => {
    const { embed } = buildCard('streaming');
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );
    const img = clones.get(embed)!.querySelector('img')!;
    expect(img.classList.contains('dynamic-views-viewer-measuring')).toBe(true);

    raf.flush();

    expect(img.classList.contains('dynamic-views-viewer-measuring')).toBe(
      false
    );
  });
});
