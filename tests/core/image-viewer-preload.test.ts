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

import {
  handleImageViewerTrigger,
  setViewerImageSet,
} from '../../src/core/image-viewer';
import { VIEWER_DISMISS_SUPPRESS_MS } from '../../src/core/constants';
import {
  createPreloadState,
  focusFrame,
  type ExternalBlobResult,
  type FrameResult,
} from '../../src/core/slideshow';
import {
  assignFrame,
  awaitingFrame,
  clearFrame,
} from '../../src/core/frame-state';
import { brokenImageUrls } from '../../src/core/image-loader';
import { setupImageViewerGestures } from '../../src/core/image-viewer-gestures';
import { deferred } from '../helpers/blob-cache-fixtures';
import {
  flushMicrotasks,
  mountDualImageEmbed,
} from '../helpers/multi-image-fixtures';
import {
  buildCard,
  CARD_RECT,
  finishAnimations,
  lastScopeHandler,
  setupViewerHarness,
  stubRect,
  teardownViewerHarness,
  triggerClick,
  type AnimateCall,
} from '../helpers/viewer-fixtures';

/** Whether the image viewer opened last has its gestures attached, probed through the key zoom — a no-op until they are — and put back to 1x after. */
function gesturesAttached(): boolean {
  const result = vi.mocked(setupImageViewerGestures).mock.results.at(-1);
  if (result?.type !== 'return') {
    throw new Error('No image viewer gesture setup to probe');
  }
  const controls = result.value;
  controls.zoomByStep(1);
  const attached = controls.getCloseState().zoom > 1;
  controls.resetZoom();
  return attached;
}

/** `buildCard(tag)`'s shape with vault pictures: raw `app://` URLs the engine fetches, and can stream, itself — no blob stands between them and the image viewer, as one does for an external frame. */
function buildVaultCard(tag: string): { embed: HTMLElement; urls: string[] } {
  const card = document.createElement('div');
  card.className = 'card';
  const embed = document.createElement('div');
  embed.className = 'dynamic-views-image-embed';
  const img = document.createElement('img');
  const urls = [1, 2, 3].map((n) => `app://local/${tag}-${n}.png`);
  img.setAttribute('src', urls[0]);
  embed.appendChild(img);
  card.appendChild(embed);
  document.body.appendChild(card);
  stubRect(card, CARD_RECT);
  setViewerImageSet(
    embed,
    createPreloadState(urls, new AbortController().signal)
  );
  return { embed, urls };
}

describe('Image viewer preload claim', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;

  const open = (embed: HTMLElement, imageViewerDisabled = false) =>
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false,
      imageViewerDisabled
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
    const { embed } = buildCard('disabled');

    open(embed, true);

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
      false,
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
      false,
      false
    );
    const img = clones.get(embed)!.querySelector('img')!;
    markLoaded(img, new Set(state.imageUrls));

    stepRight();

    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(false);
  });

  // A vault frame is assigned its raw URL at once, which can stream: the image viewer still shows nothing of it until its file is complete
  it('keeps a vault frame hidden until its load, then shows it with gestures', () => {
    const { embed, urls } = buildVaultCard('vault-step');
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false,
      false
    );
    const img = clones.get(embed)!.querySelector('img')!;
    const loaded = new Set([img.src]);
    markLoaded(img, loaded);
    Object.defineProperty(img, 'naturalWidth', {
      configurable: true,
      get: () => (loaded.has(img.src) ? 50 : 0),
    });

    stepRight();

    expect(img.getAttribute('src')).toBe(urls[1]);
    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(true);

    loaded.add(img.src);
    img.dispatchEvent(new Event('load'));

    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(false);
    expect(gesturesAttached()).toBe(true);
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
      false,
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

  // A worker is loading the frame, and the image viewer's own element shares that download — hidden until it completes, as every source is
  it('a native result shows the raw URL, hidden until its load, with no further focusFrame call', async () => {
    const { embed, state } = buildCard('pending-native');
    open(embed);
    const img = clones.get(embed)!.querySelector('img')!;
    const { promise, resolve } = deferred<FrameResult>();
    vi.mocked(focusFrame).mockReturnValueOnce({ pending: promise });

    stepRight();
    vi.mocked(focusFrame).mockClear();
    resolve({ kind: 'native' });
    await promise;

    expect(img.src).toBe(state.imageUrls[1]);
    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(true);
    expect(focusFrame).not.toHaveBeenCalled();

    img.dispatchEvent(new Event('load'));

    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(false);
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
      false,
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

// A manually-flushed queue, mirroring image-viewer-gestures.test.ts's own rAF stub — lets a test see whether the open scheduled a frame at all, and run the normal open's two frames one at a time.
interface FakeRaf {
  flush: (now?: number) => void;
  pending: () => number;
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
    pending: () => callbacks.size,
  };
}

// Matches VIEWER_ANIM_TIMING in image-viewer.ts, the one timing the normal open, the chrome fade over a picture still downloading and every close share.
const VIEWER_TIMING = {
  duration: 200,
  easing: 'cubic-bezier(0.4, 0, 0.22, 1)',
  fill: 'none',
};

// Matches VIEWER_ANIM_FALLBACK_MS in image-viewer.ts.
const ANIM_FALLBACK_MS = 250;

/** Which parts of the image viewer are hidden: the backdrop and titlebar under the open's hidden class, and the image under the open's measuring class or the loading class a picture still downloading waits under. */
const hiddenState = (
  clone: HTMLElement
): { backdrop: boolean; titlebar: boolean; image: boolean } => {
  const img = clone.querySelector('img')!;
  return {
    backdrop: clone
      .querySelector('.dynamic-views-viewer-backdrop')!
      .classList.contains('dynamic-views-viewer-hidden'),
    titlebar: clone
      .querySelector('.dynamic-views-viewer-titlebar')!
      .classList.contains('dynamic-views-viewer-hidden'),
    image:
      img.classList.contains('dynamic-views-viewer-measuring') ||
      img.classList.contains('dynamic-views-viewer-loading'),
  };
};

const ALL_HIDDEN = { backdrop: true, titlebar: true, image: true };
// The chrome up and the picture not yet: the image viewer waiting on a download
const PICTURE_HIDDEN = { backdrop: false, titlebar: false, image: true };
const ALL_SHOWN = { backdrop: false, titlebar: false, image: false };

/** The backdrop and titlebar, in the order every open and close animates them. */
const chromeOf = (clone: HTMLElement): Element[] => [
  clone.querySelector('.dynamic-views-viewer-backdrop')!,
  clone.querySelector('.dynamic-views-viewer-titlebar')!,
];

/** The image prototype properties the blocks below force, since cloneNode does not copy an own-property stub and the open path reads the clone. */
const IMAGE_STATE_KEYS = ['complete', 'naturalWidth', 'naturalHeight'] as const;
type ImageStateDescriptors = Record<
  (typeof IMAGE_STATE_KEYS)[number],
  PropertyDescriptor | undefined
>;

/** Saves the image prototype properties a block is about to force. */
function saveImageState(): ImageStateDescriptors {
  return {
    complete: Object.getOwnPropertyDescriptor(
      HTMLImageElement.prototype,
      'complete'
    ),
    naturalWidth: Object.getOwnPropertyDescriptor(
      HTMLImageElement.prototype,
      'naturalWidth'
    ),
    naturalHeight: Object.getOwnPropertyDescriptor(
      HTMLImageElement.prototype,
      'naturalHeight'
    ),
  };
}

/** Puts the image prototype properties back as they were, so no other test inherits a forced state. */
function restoreImageState(saved: ImageStateDescriptors): void {
  for (const key of IMAGE_STATE_KEYS) {
    const descriptor = saved[key];
    if (descriptor) {
      Object.defineProperty(HTMLImageElement.prototype, key, descriptor);
    } else {
      Reflect.deleteProperty(HTMLImageElement.prototype, key);
    }
  }
}

/** Forces every image's `complete`, `naturalWidth` and `naturalHeight` through the prototype, read per element so a test can answer for exactly the source each one holds. */
function forceImageState(
  complete: (img: HTMLImageElement) => boolean,
  pixels: (img: HTMLImageElement) => number
): void {
  Object.defineProperty(HTMLImageElement.prototype, 'complete', {
    configurable: true,
    get(this: HTMLImageElement) {
      return complete(this);
    },
  });
  for (const key of ['naturalWidth', 'naturalHeight'] as const) {
    Object.defineProperty(HTMLImageElement.prototype, key, {
      configurable: true,
      get(this: HTMLImageElement) {
        return pixels(this);
      },
    });
  }
}

// `pixelsAtOpen` is what a streaming picture has already decoded when the image viewer opens on it — which must change nothing, since the image viewer never paints a partial picture.
describe.each<[label: string, pixelsAtOpen: number]>([
  ['with no pixels yet', 0],
  ['with some rows already decoded', 50],
])(
  'Image viewer open on a picture still downloading, %s',
  (_label, pixelsAtOpen) => {
    let complete = false;
    let pixels = 0;
    let savedImageState: ImageStateDescriptors;
    let originalRaf: typeof window.requestAnimationFrame;
    let originalCancelRaf: typeof window.cancelAnimationFrame;

    let app: App;
    let cleanupFns: Map<HTMLElement, () => void>;
    let clones: Map<HTMLElement, HTMLElement>;
    let animateCalls: AnimateCall[];
    let raf: FakeRaf;

    const open = (
      embed: HTMLElement
    ): { clone: HTMLElement; img: HTMLImageElement } => {
      handleImageViewerTrigger(
        triggerClick(embed, 10, 10),
        'n.md',
        app,
        cleanupFns,
        clones,
        false,
        false
      );
      const clone = clones.get(embed)!;
      return { clone, img: clone.querySelector('img')! };
    };

    /** The picture's file arriving whole: complete, with pixels, then its `load`. */
    const finishDownload = (img: HTMLImageElement): void => {
      complete = true;
      pixels = 50;
      img.dispatchEvent(new Event('load'));
    };

    beforeEach(() => {
      ({ app, cleanupFns, clones, animateCalls } = setupViewerHarness());
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      originalRaf = window.requestAnimationFrame;
      originalCancelRaf = window.cancelAnimationFrame;
      raf = installFakeRaf();
      complete = false;
      pixels = pixelsAtOpen;
      savedImageState = saveImageState();
      forceImageState(
        () => complete,
        () => pixels
      );
    });

    afterEach(() => {
      teardownViewerHarness({ app, cleanupFns, clones });
      restoreImageState(savedImageState);
      window.requestAnimationFrame = originalRaf;
      window.cancelAnimationFrame = originalCancelRaf;
      vi.useRealTimers();
    });

    it("reveals the backdrop and titlebar at once, faded in on the normal open's keyframes and timing, and keeps the picture under the loading class", () => {
      const { clone, img } = open(buildCard('downloading-chrome').embed);

      expect(hiddenState(clone)).toEqual(PICTURE_HIDDEN);
      expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(true);
      expect(animateCalls.map((call) => call.target)).toEqual(chromeOf(clone));
      for (const call of animateCalls) {
        expect(call.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
        expect(call.options).toEqual(VIEWER_TIMING);
      }
      // No normal open is scheduled and no poll runs: the picture's own `load` and `error` are all that is left to wait on. Past the opening click's own guard, no timer remains.
      expect(raf.pending()).toBe(0);
      vi.advanceTimersByTime(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('its load shows the picture in place, with no card-pose animation, and attaches gestures', () => {
      const { clone, img } = open(buildCard('downloading-load').embed);
      expect(gesturesAttached()).toBe(false);

      finishDownload(img);

      expect(hiddenState(clone)).toEqual(ALL_SHOWN);
      // Shown where it sits, as a stepped-to frame appears once its download lands: nothing animates the image, and no open frame is scheduled that would
      expect(animateCalls.some((call) => call.target === img)).toBe(false);
      expect(raf.pending()).toBe(0);
      expect(gesturesAttached()).toBe(true);
    });

    it('closing while it waits fades the chrome out alone, and leaves no clone, timer or listener behind', () => {
      const { clone, img } = open(buildCard('downloading-close').embed);
      // The opening click's own guard
      vi.advanceTimersByTime(1);
      const openingAnimations = animateCalls.length;

      lastScopeHandler(app)(new KeyboardEvent('keydown', { key: 'Escape' }));

      // No shrink back into the card for a picture that never showed
      const closing = animateCalls.slice(openingAnimations);
      expect(closing.map((call) => call.target)).toEqual(chromeOf(clone));
      for (const call of closing) {
        expect(call.keyframes.at(-1)).toEqual({ opacity: 0 });
        expect(call.options).toEqual(VIEWER_TIMING);
      }
      expect(clone.dataset.closing).toBe('1');
      expect(clone.isConnected).toBe(true);

      finishAnimations(animateCalls);

      expect(clone.isConnected).toBe(false);
      expect(clones.size).toBe(0);
      // The fade's backstop went with its finish. What remains is the close's own dismiss-suppression timer.
      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersByTime(VIEWER_DISMISS_SUPPRESS_MS);
      expect(vi.getTimerCount()).toBe(0);
      // The wait's listeners went with the close: the picture finishing now reveals nothing and attaches nothing
      finishDownload(img);
      expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(true);
      expect(gesturesAttached()).toBe(false);
    });

    it('a close whose fade never reports finishing is still torn down, by its backstop', () => {
      const { clone } = open(buildCard('downloading-backstop').embed);

      lastScopeHandler(app)(new KeyboardEvent('keydown', { key: 'Escape' }));
      vi.advanceTimersByTime(ANIM_FALLBACK_MS);

      expect(clone.isConnected).toBe(false);
      expect(clones.size).toBe(0);
    });

    it('an error while it waits takes the bail, revealing the picture without animating', () => {
      const { clone, img } = open(buildCard('downloading-error').embed);

      complete = true;
      pixels = 0;
      img.dispatchEvent(new Event('error'));

      expect(hiddenState(clone)).toEqual(ALL_SHOWN);
      expect(raf.pending()).toBe(0);
      expect(animateCalls.some((call) => call.target === img)).toBe(false);
      // A broken picture never attaches them
      expect(gesturesAttached()).toBe(false);
    });

    // The open would otherwise show the picture it waited on over the frame stepped to
    it("an arrow step while it waits takes over, and the open's own reveal never runs", () => {
      const { clone, img } = open(buildCard('downloading-step').embed);
      const { promise } = deferred<ExternalBlobResult>();
      vi.mocked(focusFrame).mockReturnValueOnce({ pending: promise });

      lastScopeHandler(app)(
        new KeyboardEvent('keydown', { key: 'ArrowRight' })
      );
      // The opened picture finishing after the step: its reveal was the open's, and went with it
      finishDownload(img);

      expect(hiddenState(clone)).toEqual(PICTURE_HIDDEN);
      expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(true);
      expect(gesturesAttached()).toBe(false);
    });
  }
);

describe('Image viewer open on a complete picture', () => {
  let savedImageState: ImageStateDescriptors;
  let originalRaf: typeof window.requestAnimationFrame;
  let originalCancelRaf: typeof window.cancelAnimationFrame;

  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;
  let animateCalls: AnimateCall[];
  let raf: FakeRaf;

  beforeEach(() => {
    ({ app, cleanupFns, clones, animateCalls } = setupViewerHarness());
    originalRaf = window.requestAnimationFrame;
    originalCancelRaf = window.cancelAnimationFrame;
    raf = installFakeRaf();
    savedImageState = saveImageState();
    forceImageState(
      () => true,
      () => 50
    );
  });

  afterEach(() => {
    teardownViewerHarness({ app, cleanupFns, clones });
    restoreImageState(savedImageState);
    window.requestAnimationFrame = originalRaf;
    window.cancelAnimationFrame = originalCancelRaf;
  });

  it('grows the picture out of the card pose while the chrome fades in, and attaches gestures once the grow ends', () => {
    const { embed } = buildCard('complete-open');
    // A measurable pose: a 100px card image, and a 400px image viewer image fitting the picture's 50px natural size
    stubRect(embed.querySelector('img')!, {
      width: 100,
      height: 100,
      right: 100,
      bottom: 100,
    });
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false,
      false
    );
    const clone = clones.get(embed)!;
    const img = clone.querySelector('img')!;
    stubRect(img, { width: 400, height: 400, right: 400, bottom: 400 });
    Object.defineProperty(img, 'offsetWidth', { get: () => 400 });
    Object.defineProperty(img, 'offsetHeight', { get: () => 400 });

    // Nothing shows, and nothing animates, before the open's frames run
    expect(hiddenState(clone)).toEqual(ALL_HIDDEN);
    expect(animateCalls).toHaveLength(0);
    raf.flush();
    // Measured, with the animation a frame away
    expect(hiddenState(clone)).toEqual(ALL_HIDDEN);
    expect(animateCalls).toHaveLength(0);
    raf.flush();

    expect(hiddenState(clone)).toEqual(ALL_SHOWN);
    expect(animateCalls.map((call) => call.target)).toEqual([
      ...chromeOf(clone),
      img,
    ]);
    const [backdropFade, titlebarFade, grow] = animateCalls;
    expect(backdropFade.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(titlebarFade.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(grow.keyframes).toEqual([
      { transform: 'translate(-150px, -150px) scale(0.25)' },
      { transform: 'translate(0px, 0px) scale(1)' },
    ]);
    for (const call of animateCalls) {
      expect(call.options).toEqual(VIEWER_TIMING);
    }
    expect(gesturesAttached()).toBe(false);

    grow.animation.onfinish?.();

    expect(gesturesAttached()).toBe(true);
  });

  // A 100x50 card image against the same 400x400/50x50 image viewer setup: the picture renders at 100x100 (scale 0.25), overflowing the card's 50px height by 50px, so the crop is real and object-position decides which rows the card shows.
  it('grows out of a centred crop when object-position is unset', () => {
    const { embed } = buildCard('complete-open-centered');
    stubRect(embed.querySelector('img')!, {
      width: 100,
      height: 50,
      right: 100,
      bottom: 50,
    });
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false,
      false
    );
    const clone = clones.get(embed)!;
    const img = clone.querySelector('img')!;
    stubRect(img, { width: 400, height: 400, right: 400, bottom: 400 });
    Object.defineProperty(img, 'offsetWidth', { get: () => 400 });
    Object.defineProperty(img, 'offsetHeight', { get: () => 400 });

    raf.flush();
    raf.flush();

    const grow = animateCalls.find((call) => call.target === img)!;
    expect(grow.keyframes).toEqual([
      { transform: 'translate(-150px, -175px) scale(0.25)' },
      { transform: 'translate(0px, 0px) scale(1)' },
    ]);
  });

  it('grows out of the rows a top-aligned crop shows', () => {
    const { embed } = buildCard('complete-open-top');
    const cardImg = embed.querySelector('img')!;
    stubRect(cardImg, { width: 100, height: 50, right: 100, bottom: 50 });
    cardImg.style.objectPosition = '50% 0%';
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false,
      false
    );
    const clone = clones.get(embed)!;
    const img = clone.querySelector('img')!;
    stubRect(img, { width: 400, height: 400, right: 400, bottom: 400 });
    Object.defineProperty(img, 'offsetWidth', { get: () => 400 });
    Object.defineProperty(img, 'offsetHeight', { get: () => 400 });

    raf.flush();
    raf.flush();

    const grow = animateCalls.find((call) => call.target === img)!;
    expect(grow.keyframes).toEqual([
      { transform: 'translate(-150px, -150px) scale(0.25)' },
      { transform: 'translate(0px, 0px) scale(1)' },
    ]);
  });

  // The translate and the clip window follow the card's object-position on both axes. A computed calc() falls back to centred on every piece the split makes of it — before, its `calc(50%` read as a percentage and put NaN in the transform.
  it.each([
    [
      'top',
      '50% 0%',
      'translate(-150px, -150px) scale(0.25)',
      'inset(0px 0px 200px 0px)',
    ],
    [
      'bottom',
      '50% 100%',
      'translate(-150px, -200px) scale(0.25)',
      'inset(200px 0px 0px 0px)',
    ],
    [
      'lengths',
      '10px 20px',
      'translate(-140px, -130px) scale(0.25)',
      'inset(0px 40px 280px 0px)',
    ],
    [
      'calc',
      'calc(50% - 10px) 50%',
      'translate(-150px, -175px) scale(0.25)',
      'inset(100px 0px 100px 0px)',
    ],
  ])(
    'closes a %s crop at object-position %s back into the rows it grew from',
    (tag, objectPosition, transform, clipPath) => {
      const { embed } = buildCard(`complete-close-${tag}`);
      const cardImg = embed.querySelector('img')!;
      stubRect(cardImg, { width: 100, height: 50, right: 100, bottom: 50 });
      cardImg.style.objectPosition = objectPosition;
      handleImageViewerTrigger(
        triggerClick(embed, 10, 10),
        'n.md',
        app,
        cleanupFns,
        clones,
        false,
        false
      );
      const clone = clones.get(embed)!;
      const img = clone.querySelector('img')!;
      stubRect(img, { width: 400, height: 400, right: 400, bottom: 400 });
      Object.defineProperty(img, 'offsetWidth', { get: () => 400 });
      Object.defineProperty(img, 'offsetHeight', { get: () => 400 });
      raf.flush();
      raf.flush();
      animateCalls.find((call) => call.target === img)!.animation.onfinish?.();

      lastScopeHandler(app)(new KeyboardEvent('keydown', { key: 'Escape' }));

      const close = animateCalls.filter((call) => call.target === img).at(-1)!;
      expect(close.keyframes.at(-1)).toEqual({ transform, clipPath });
    }
  );

  it('closes a centred crop back into the rows it grew from', () => {
    const { embed } = buildCard('complete-close-centered');
    stubRect(embed.querySelector('img')!, {
      width: 100,
      height: 50,
      right: 100,
      bottom: 50,
    });
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false,
      false
    );
    const clone = clones.get(embed)!;
    const img = clone.querySelector('img')!;
    stubRect(img, { width: 400, height: 400, right: 400, bottom: 400 });
    Object.defineProperty(img, 'offsetWidth', { get: () => 400 });
    Object.defineProperty(img, 'offsetHeight', { get: () => 400 });
    raf.flush();
    raf.flush();
    animateCalls.find((call) => call.target === img)!.animation.onfinish?.();

    lastScopeHandler(app)(new KeyboardEvent('keydown', { key: 'Escape' }));

    const close = animateCalls.filter((call) => call.target === img).at(-1)!;
    expect(close.keyframes.at(-1)).toEqual({
      transform: 'translate(-150px, -175px) scale(0.25)',
      clipPath: 'inset(100px 0px 100px 0px)',
    });
  });
});

describe('Image viewer open on a frame the card is still waiting on', () => {
  // The blob a cached download of the awaited frame resolves to
  const BLOB_B = 'blob:https://example.com/awaited-frame';

  // Sources whose file is complete, read against each element's own src so an image reports complete, with pixels, for exactly the frame it holds
  let loaded: Set<string>;
  let savedImageState: ImageStateDescriptors;
  let originalRaf: typeof window.requestAnimationFrame;
  let originalCancelRaf: typeof window.cancelAnimationFrame;

  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;
  let animateCalls: AnimateCall[];
  let raf: FakeRaf;

  /** A card showing frame A through the two frame elements, registered with a real `PreloadState` — the shape a scrub surface leaves behind. Frame A is on screen, so its file is complete. */
  const buildFrameCard = (tag: string) => {
    const card = document.createElement('div');
    card.className = 'card';
    document.body.appendChild(card);
    stubRect(card, CARD_RECT);
    const urls = [1, 2, 3].map((n) => `https://example.com/${tag}-${n}.png`);
    const { embed, currImg } = mountDualImageEmbed(card, urls[0]);
    loaded.add(urls[0]);
    const state = createPreloadState(urls, new AbortController().signal);
    setViewerImageSet(embed, state);
    return { embed, currImg, state, urls };
  };

  const open = (
    embed: HTMLElement
  ): { clone: HTMLElement; img: HTMLImageElement } => {
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false,
      false
    );
    const clone = clones.get(embed)!;
    return { clone, img: clone.querySelector('img')! };
  };

  const titlebarText = (clone: HTMLElement): string | null =>
    clone.querySelector('.dynamic-views-viewer-titlebar-text')!.textContent;

  beforeEach(() => {
    ({ app, cleanupFns, clones, animateCalls } = setupViewerHarness());
    vi.mocked(focusFrame).mockClear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    originalRaf = window.requestAnimationFrame;
    originalCancelRaf = window.cancelAnimationFrame;
    raf = installFakeRaf();
    loaded = new Set();
    savedImageState = saveImageState();
    const isLoaded = (img: HTMLImageElement): boolean =>
      loaded.has(img.getAttribute('src') ?? '');
    // An image with no src reads as complete, jsdom's own rule, and the awaited open leaves the clone with none
    forceImageState(
      (img) => !img.getAttribute('src') || isLoaded(img),
      (img) => (isLoaded(img) ? 50 : 0)
    );
  });

  afterEach(() => {
    teardownViewerHarness({ app, cleanupFns, clones });
    restoreImageState(savedImageState);
    window.requestAnimationFrame = originalRaf;
    window.cancelAnimationFrame = originalCancelRaf;
    vi.useRealTimers();
  });

  it('a scrub onto a frame still downloading opens on that frame with the chrome up at once, and the clone never holds the previous one', () => {
    const { embed, currImg, state, urls } = buildFrameCard('awaited-scrub');
    // What a hover scrub onto a frame with no download yet leaves: frame A's src kept, frame B awaited
    awaitingFrame(currImg, urls[1]);
    const { promise } = deferred<ExternalBlobResult>();
    vi.mocked(focusFrame).mockReturnValueOnce({ pending: promise });

    const { clone, img } = open(embed);

    expect(focusFrame).toHaveBeenCalledTimes(1);
    expect(focusFrame).toHaveBeenCalledWith(state, urls[1], true);
    expect(titlebarText(clone)).toBe('awaited-scrub-2.png');
    expect(img.getAttribute('src')).toBeNull();
    // Frame A is complete, so an open on it would have scheduled the normal open's frame
    expect(raf.pending()).toBe(0);
    expect(hiddenState(clone)).toEqual(PICTURE_HIDDEN);
    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(true);
    expect(animateCalls.map((call) => call.target)).toEqual(chromeOf(clone));

    // Opened on B's index, so a step lands on the frame after it
    lastScopeHandler(app)(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(focusFrame).toHaveBeenLastCalledWith(state, urls[2], true);
  });

  it("the awaited frame appears on its blob's load, in place, with gestures and no card-pose animation", async () => {
    const { embed, currImg, urls } = buildFrameCard('awaited-arrives');
    awaitingFrame(currImg, urls[1]);
    const { promise, resolve } = deferred<ExternalBlobResult>();
    vi.mocked(focusFrame).mockReturnValueOnce({ pending: promise });
    const { clone, img } = open(embed);

    resolve({ kind: 'cached', blobUrl: BLOB_B });
    await flushMicrotasks();

    expect(img.getAttribute('src')).toBe(BLOB_B);
    // Assigned, with its file not yet complete
    expect(hiddenState(clone)).toEqual(PICTURE_HIDDEN);
    expect(gesturesAttached()).toBe(false);

    loaded.add(BLOB_B);
    img.dispatchEvent(new Event('load'));

    expect(hiddenState(clone)).toEqual(ALL_SHOWN);
    expect(animateCalls.some((call) => call.target === img)).toBe(false);
    expect(raf.pending()).toBe(0);
    expect(gesturesAttached()).toBe(true);
  });

  it('a Slide step onto a frame still downloading opens on that frame with the chrome up, though the element holds no src at all', () => {
    const { embed, currImg, state, urls } = buildFrameCard('awaited-slide');
    // What a finished slide leaves on the element it hands the current role: emptied, then waiting on the frame the swipe brought in
    clearFrame(currImg);
    awaitingFrame(currImg, urls[1]);
    const { promise } = deferred<ExternalBlobResult>();
    vi.mocked(focusFrame).mockReturnValueOnce({ pending: promise });

    const { clone, img } = open(embed);

    expect(focusFrame).toHaveBeenCalledTimes(1);
    expect(focusFrame).toHaveBeenCalledWith(state, urls[1], true);
    expect(titlebarText(clone)).toBe('awaited-slide-2.png');
    expect(img.getAttribute('src')).toBeNull();
    // An empty src reads as complete with no pixels, which as the opened picture would take the bail at once and show a blank image
    expect(hiddenState(clone)).toEqual(PICTURE_HIDDEN);
  });

  it('an element holding its frame still opens on the frame its src shows', () => {
    const { embed, currImg, state, urls } = buildFrameCard('held');
    assignFrame(currImg, urls[2], urls[2]);

    const { clone, img } = open(embed);

    expect(focusFrame).toHaveBeenCalledTimes(1);
    expect(focusFrame).toHaveBeenCalledWith(state, urls[2], true);
    expect(titlebarText(clone)).toBe('held-3.png');
    expect(img.getAttribute('src')).toBe(urls[2]);
  });

  it('an awaited frame proving broken retries onto the next frame without claiming, and that frame shows on its own load', async () => {
    const { embed, currImg, urls } = buildFrameCard('awaited-broken');
    awaitingFrame(currImg, urls[1]);
    const { promise, resolve } = deferred<ExternalBlobResult>();
    vi.mocked(focusFrame).mockReturnValueOnce({ pending: promise });
    const { clone, img } = open(embed);
    vi.mocked(focusFrame).mockClear();

    resolve({ kind: 'broken' });
    await flushMicrotasks();

    expect(brokenImageUrls.has(urls[1])).toBe(true);
    expect(img.getAttribute('src')).toBe(urls[2]);
    expect(titlebarText(clone)).toBe('awaited-broken-3.png');
    expect(focusFrame).not.toHaveBeenCalled();
    expect(raf.pending()).toBe(0);
    expect(hiddenState(clone)).toEqual(PICTURE_HIDDEN);

    loaded.add(urls[2]);
    img.dispatchEvent(new Event('load'));

    expect(hiddenState(clone)).toEqual(ALL_SHOWN);
  });
});

// With the image viewer disabled, an image click is the card's to open: it never reaches the card as a click of its own, and it opens nothing where the card itself would not
describe('Image viewer trigger with the image viewer disabled', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;

  beforeEach(() => {
    ({ app, cleanupFns, clones } = setupViewerHarness());
  });

  afterEach(() => {
    teardownViewerHarness({ app, cleanupFns, clones });
  });

  const clickWithViewerDisabled = (embed: HTMLElement, openOnTitle: boolean) =>
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      openOnTitle,
      true
    );

  it('opens nothing under open-on-title', () => {
    const { embed } = buildCard('disabled-title');

    clickWithViewerDisabled(embed, true);

    expect(app.workspace.openLinkText).not.toHaveBeenCalled();
    expect(clones.size).toBe(0);
  });

  it.each([false, true])(
    'keeps the click off the card, with open-on-title %s',
    (openOnTitle) => {
      const { card, embed } = buildCard('disabled-bubble');
      const cardClick = vi.fn();
      card.addEventListener('click', cardClick);
      embed.addEventListener('click', (e) =>
        handleImageViewerTrigger(
          e,
          'n.md',
          app,
          cleanupFns,
          clones,
          openOnTitle,
          true
        )
      );

      embed.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(cardClick).not.toHaveBeenCalled();
    }
  );

  it('opens nothing for a card marked no-valid-images, even open-on-card', () => {
    const { card, embed } = buildCard('disabled-noval');
    card.classList.add('no-valid-images');

    clickWithViewerDisabled(embed, false);

    expect(app.workspace.openLinkText).not.toHaveBeenCalled();
    expect(clones.size).toBe(0);
  });
});
