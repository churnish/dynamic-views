/**
 * The multi-image preload queue.
 *
 * Which frames it warms, how many it warms at once, what an abort stops, and
 * what a preemption stops. The window matters on a phone: started together,
 * the whole set would make the frame the user is about to reach compete with
 * every other frame for the same radio, and a swipe would land before index 1
 * had arrived and show a placeholder. A frame the user navigates to jumps that
 * order: `focusFrame` makes it the demand the next free slot takes.
 *
 * A worker loads every frame through an `Image` built on the card's window, which `DeferredImage` stands in for: a load the test has not settled holds one slot open, which is what makes the concurrency window and the abort observable. `requestUrl` is the seam of the status probe behind a failed native load, reached through `probeExternalImageStatus`'s module-local binding, so a spy on that export never sees the call.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Mock } from 'vitest';

const requestUrl = vi.hoisted(() => vi.fn());
vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  requestUrl,
}));

import {
  brokenImageUrls,
  createReserveRefill,
  forgetBrokenUrls,
  markImageBroken,
} from '../../../src/core/image-loader';
import { YOUTUBE_RUNG_TIMEOUT_MS } from '../../../src/core/constants';
import {
  clearYouTubeThumbnailCache,
  recordMissingRung,
} from '../../../src/core/youtube-preview';
import { youtubeThumbnailUrl } from '../../helpers/thumbnail-urls';
import {
  claimPreload,
  createPreloadBrokenHandler,
  createPreloadState,
  focusFrame,
  isFrameReady,
  markShownNatively,
  outwardOrder,
  releaseFocus,
  setupImagePreload,
  showFrameUnclaimed,
  type FrameRequest,
  type FrameResult,
} from '../../../src/core/multi-image/preload';
import { setupCardHoverIntent } from '../../../src/core/hover-and-touch';
import {
  createSlideNavigator,
  setupSwipeGestures,
} from '../../../src/core/multi-image/slide';
import type { OwnerWindow } from '../../../src/utils/owner-window';
import {
  DeferredImage,
  deferred,
  HttpFailingImage,
  LoadingImage,
  mockStatus,
  requestedUrls as requestedUrlsOf,
  timeoutError,
  usePreloadStubs,
  type StatusResponse,
} from '../../helpers/preload-fixtures';
import {
  firePointer,
  fireTouch,
  flushMicrotasks,
  mainWindowPreloadState,
  mountDualImageEmbed,
} from '../../helpers/multi-image-fixtures';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** `app://` rather than `https://` — the internal arm is the one whose own bookkeeping is visible, with no status probe behind it. */
const INTERNAL = [
  'app://local/0.png',
  'app://local/1.png',
  'app://local/2.png',
  'app://local/3.png',
  'app://local/4.png',
];

/** Hops that let the workers' await chain advance — the external arm goes through the status probe's own chain and needs several. */
const QUEUE_HOPS = 12;

/** Every URL `requestUrl` has been asked about, in call order: the frames whose native load failed with no element to report it. */
const requestedUrls = (): string[] => requestedUrlsOf(requestUrl);

/** A card whose first frame is a vault image and every later one a web image. */
const webCard = (tag: string, count: number): string[] => [
  `app://local/${tag}-0.png`,
  ...Array.from(
    { length: count - 1 },
    (_, i) => `https://example.com/${tag}-${i + 1}.png`
  ),
];

/** The outcome a display request waits on. */
const pendingOf = (request: FrameRequest): Promise<FrameResult> => {
  if (!('pending' in request)) throw new Error('frame was ready');
  return request.pending;
};

/** Another card taking the slot, holding nothing of its own to load. Abort the controller it returns when done. */
function claimAnotherCard(): AbortController {
  const other = new AbortController();
  claimPreload(
    mainWindowPreloadState(['app://local/other-0.png'], other.signal)
  );
  return other;
}

describe('claimPreload', () => {
  let controller: AbortController;
  let onBroken: Mock;

  beforeEach(() => {
    DeferredImage.reset();
    vi.stubGlobal('Image', DeferredImage);
    controller = new AbortController();
    onBroken = vi.fn();
    requestUrl.mockReset();
    // isPreloadPickable skips anything already in the global broken set, and
    // markImageBroken runs even for an errored fetch that lands post-abort —
    // so a mark left by an earlier test on the shared INTERNAL fixture would
    // otherwise make a later test's claim silently skip that frame.
    brokenImageUrls.clear();
  });

  afterEach(() => {
    // Releases the slot so a leftover claim cannot leak into the next test.
    controller.abort();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Index 0 was given to its element raw at render, so the element loads it itself — a worker load would spend the first slot on a frame already on screen.
  it('starts at index 1, holds at most two in flight, and pulls the next only as one finishes', async () => {
    const state = mainWindowPreloadState(INTERNAL, controller.signal, onBroken);

    claimPreload(state);

    expect(DeferredImage.srcs).not.toContain(INTERNAL[0]);
    expect(DeferredImage.srcs).toEqual([INTERNAL[1], INTERNAL[2]]);

    DeferredImage.instances[0].onload?.();
    await flushMicrotasks(QUEUE_HOPS);
    expect(DeferredImage.srcs).toEqual([INTERNAL[1], INTERNAL[2], INTERNAL[3]]);

    DeferredImage.instances[1].onload?.();
    await flushMicrotasks(QUEUE_HOPS);
    expect(DeferredImage.srcs).toHaveLength(4);
  });

  it('spawns nothing on a re-claim once every local frame has loaded', async () => {
    const state = mainWindowPreloadState(INTERNAL, controller.signal, onBroken);
    claimPreload(state);

    DeferredImage.instances[0].onload?.();
    DeferredImage.instances[1].onload?.();
    await flushMicrotasks(QUEUE_HOPS);
    DeferredImage.instances[2].onload?.();
    DeferredImage.instances[3].onload?.();
    await flushMicrotasks(QUEUE_HOPS);

    expect(claimPreload(state)).toBe(false);
    expect(DeferredImage.instances).toHaveLength(4);
  });

  it('stops pulling once the signal aborts', async () => {
    const state = mainWindowPreloadState(INTERNAL, controller.signal, onBroken);
    claimPreload(state);
    expect(DeferredImage.instances).toHaveLength(2);

    controller.abort();
    DeferredImage.instances[0].onload?.();
    DeferredImage.instances[1].onload?.();
    await flushMicrotasks(QUEUE_HOPS);

    expect(DeferredImage.instances).toHaveLength(2);
  });

  // The card this handler would splice from is gone by then — its render was
  // superseded, which is what aborted the signal.
  it('does not report a break that lands after the abort', async () => {
    const state = mainWindowPreloadState(INTERNAL, controller.signal, onBroken);
    claimPreload(state);

    controller.abort();
    DeferredImage.instances[0].onerror?.();
    await flushMicrotasks(QUEUE_HOPS);

    expect(onBroken).not.toHaveBeenCalled();
  });

  it('reports a break that lands while the signal is still live', async () => {
    const state = mainWindowPreloadState(INTERNAL, controller.signal, onBroken);
    claimPreload(state);

    DeferredImage.instances[0].onerror?.();
    await flushMicrotasks(QUEUE_HOPS);

    expect(onBroken).toHaveBeenCalledWith(INTERNAL[1]);
  });

  it('re-claiming while a worker is still mid-fetch never exceeds the concurrency cap', () => {
    const state = mainWindowPreloadState(INTERNAL, controller.signal, onBroken);
    claimPreload(state);
    expect(DeferredImage.instances).toHaveLength(2);

    // Neither in-flight fetch has settled — re-claiming must not spawn past the cap.
    claimPreload(state);

    expect(DeferredImage.instances).toHaveLength(2);
  });

  it('a claim against the already-active, saturated card returns false and starts nothing', () => {
    const state = mainWindowPreloadState(INTERNAL, controller.signal, onBroken);
    claimPreload(state);

    expect(claimPreload(state)).toBe(false);
    expect(DeferredImage.instances).toHaveLength(2);
  });

  // A drained card still has to bump the previous holder — the user has moved
  // on to it even though there is nothing left to fetch.
  it('a claim from a drained card returns false but still preempts the previous holder', async () => {
    const stateY = mainWindowPreloadState(
      [
        'app://local/y0.png',
        'app://local/y1.png',
        'app://local/y2.png',
        'app://local/y3.png',
      ],
      controller.signal,
      onBroken
    );
    claimPreload(stateY);
    expect(DeferredImage.srcs).toEqual([
      'app://local/y1.png',
      'app://local/y2.png',
    ]);

    const controllerX = new AbortController();
    // A single-URL set has nothing to queue — index 0 is the only entry.
    const stateX = mainWindowPreloadState(
      ['app://local/x0.png'],
      controllerX.signal,
      onBroken
    );

    expect(claimPreload(stateX)).toBe(false);

    // Y's two already-in-flight fetches still resolve, but preemption stops it
    // pulling the third queued item.
    DeferredImage.instances[0].onload?.();
    DeferredImage.instances[1].onload?.();
    await flushMicrotasks(QUEUE_HOPS);

    expect(DeferredImage.srcs).toEqual([
      'app://local/y1.png',
      'app://local/y2.png',
    ]);

    controllerX.abort();
  });

  // An aborted state can never hold the slot, so a live card mid-queue is
  // undisturbed by it.
  it('a claim against an aborted state returns false and does not take the slot from a live holder', async () => {
    const stateY = mainWindowPreloadState(
      [
        'app://local/y0.png',
        'app://local/y1.png',
        'app://local/y2.png',
        'app://local/y3.png',
      ],
      controller.signal,
      onBroken
    );
    claimPreload(stateY);

    const controllerZ = new AbortController();
    controllerZ.abort();
    const stateZ = mainWindowPreloadState(
      ['app://local/z0.png', 'app://local/z1.png'],
      controllerZ.signal,
      onBroken
    );

    expect(claimPreload(stateZ)).toBe(false);
    expect(DeferredImage.instances).toHaveLength(2);

    // Y still owns the slot — its first fetch settling still pulls the third.
    DeferredImage.instances[0].onload?.();
    await flushMicrotasks(QUEUE_HOPS);

    expect(DeferredImage.srcs).toEqual([
      'app://local/y1.png',
      'app://local/y2.png',
      'app://local/y3.png',
    ]);
  });

  // Preemption and resume together: B taking the slot stops A partway through
  // its queue, and reclaiming later picks up exactly where A left off.
  it('preemption stops a partial queue, and a later re-claim resumes it without re-requesting earlier items', async () => {
    const stateA = mainWindowPreloadState(
      INTERNAL,
      controller.signal,
      onBroken
    );
    const controllerB = new AbortController();
    const stateB = mainWindowPreloadState(
      ['app://local/b0.png', 'app://local/b1.png', 'app://local/b2.png'],
      controllerB.signal,
      onBroken
    );

    claimPreload(stateA);
    claimPreload(stateB);
    expect(DeferredImage.srcs).toEqual([
      INTERNAL[1],
      INTERNAL[2],
      'app://local/b1.png',
      'app://local/b2.png',
    ]);

    // A's two already-in-flight fetches resolve, but preemption stops it
    // pulling further; B is undisturbed and finishes its own queue.
    DeferredImage.instances.forEach((img) => img.onload?.());
    await flushMicrotasks(QUEUE_HOPS);
    expect(DeferredImage.srcs).toEqual([
      INTERNAL[1],
      INTERNAL[2],
      'app://local/b1.png',
      'app://local/b2.png',
    ]);

    // A reclaims — resumes its queue, never re-requesting items it already loaded.
    claimPreload(stateA);

    expect(DeferredImage.srcs).toEqual([
      INTERNAL[1],
      INTERNAL[2],
      'app://local/b1.png',
      'app://local/b2.png',
      INTERNAL[3],
      INTERNAL[4],
    ]);

    controllerB.abort();
  });

  // The external arm loads natively too, probing the frame's HTTP status only once that fails, and the same abort/report rules have to hold there.
  describe('external frames', () => {
    /**
     * A URL set of its own per case. The status probe deduplicates concurrent
     * probes of a URL at module scope, and remembers the ones it found dead, so
     * a case reusing one another case left behind never sees its own answer.
     */
    const external = (tag: string) => [
      'app://local/0.png',
      `https://example.com/${tag}-b.png`,
      `https://example.com/${tag}-c.png`,
      `https://example.com/${tag}-d.png`,
    ];

    it('holds the same two-load window open, loading natively rather than through requestUrl', () => {
      const urls = external('window');
      const state = mainWindowPreloadState(urls, controller.signal, onBroken);

      claimPreload(state);

      expect(DeferredImage.srcs).toEqual([urls[1], urls[2]]);
      expect(requestUrl).not.toHaveBeenCalled();
    });

    // An HTTP error status is the one answer that means the image itself is
    // unusable, so it is the only one that should drop the frame.
    it('reports a frame whose native load fails and whose host answers with an HTTP error status', async () => {
      const urls = external('fails');
      mockStatus(requestUrl, 404);
      const state = mainWindowPreloadState(urls, controller.signal, onBroken);

      claimPreload(state);
      DeferredImage.of(urls[1]).settle(false);
      await flushMicrotasks();

      expect(requestedUrls()).toEqual([urls[1]]);
      expect(onBroken).toHaveBeenCalledTimes(1);
      expect(onBroken).toHaveBeenCalledWith(urls[1]);
      expect(brokenImageUrls.has(urls[1])).toBe(true);
    });

    it('stays silent about a frame its status probe finds broken after the abort', async () => {
      const urls = external('aborted');
      mockStatus(requestUrl, 404);
      const state = mainWindowPreloadState(urls, controller.signal, onBroken);

      claimPreload(state);
      controller.abort();
      DeferredImage.of(urls[1]).settle(false);
      await flushMicrotasks();

      expect(onBroken).not.toHaveBeenCalled();
    });

    // A timeout, a dropped connection, or DNS failure rejects with no `status` —
    // the image itself may well be fine, so the frame stays queued instead of
    // being dropped, and the next claim gets another shot at it.
    it('leaves a frame in place when its native load and its status probe fail without an HTTP status, and retries it on the next claim', async () => {
      const urls = [
        'app://local/0.png',
        'https://example.com/transient-b.png',
        'https://example.com/transient-c.png',
      ];
      requestUrl.mockRejectedValueOnce(timeoutError());
      const state = mainWindowPreloadState(urls, controller.signal, onBroken);

      claimPreload(state);
      DeferredImage.of(urls[1]).settle(false);
      await flushMicrotasks();

      expect(onBroken).not.toHaveBeenCalled();
      expect(brokenImageUrls.has(urls[1])).toBe(false);
      expect(requestedUrls()).toEqual([urls[1]]);

      // c's worker is still awaiting a load that never settles, so only the
      // slot b's worker vacated is free — b is the only frame loaded again.
      claimPreload(state);

      expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[1]]);
    });

    // The retry still happens, but behind the card's other cold frames: one host
    // that just timed out must not hold the nearest slots on the next claim.
    it('retries a transiently failed frame only after the card’s other cold frames', async () => {
      const urls = external('order');
      requestUrl.mockRejectedValue(timeoutError());
      const state = mainWindowPreloadState(urls, controller.signal, onBroken);

      claimPreload(state);
      // b fails, natively and through its status probe, and another card takes the slot before b's worker can pull d
      DeferredImage.of(urls[1]).settle(false);
      const other = claimAnotherCard();
      await flushMicrotasks();
      expect(DeferredImage.srcs).toEqual([urls[1], urls[2]]);

      // Back on this card with c's worker still holding one slot: d goes first
      claimPreload(state);
      expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[3]]);

      // d fails the same way, which frees the worker for b
      DeferredImage.of(urls[3]).settle(false);
      await flushMicrotasks();
      expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[3], urls[1]]);

      other.abort();
    });
  });
});

// ---------------------------------------------------------------------------
// The broken-frame handler every preload state is built with
// ---------------------------------------------------------------------------

describe('createPreloadBrokenHandler', () => {
  let cardEl: HTMLElement;
  let onReduced: Mock;

  beforeEach(() => {
    brokenImageUrls.clear();
    cardEl = document.createElement('div');
    onReduced = vi.fn();
  });

  afterEach(() => {
    brokenImageUrls.clear();
  });

  it('splices the broken frame out of the live set and leaves the rest in order', () => {
    const urls = ['a.png', 'b.png', 'c.png'];

    createPreloadBrokenHandler(urls, cardEl, onReduced)('b.png');

    expect(urls).toEqual(['a.png', 'c.png']);
    expect(onReduced).not.toHaveBeenCalled();
  });

  it('calls onReduced once one frame is left', () => {
    const urls = ['a.png', 'b.png'];

    createPreloadBrokenHandler(urls, cardEl, onReduced)('b.png');

    expect(urls).toEqual(['a.png']);
    expect(onReduced).toHaveBeenCalledTimes(1);
    expect(cardEl.classList.contains('no-valid-images')).toBe(false);
  });

  // No worker loads index 0, which its element was given raw, so only the element reports it — and a Slide cover's marks it broken without a splice, which leaves it outliving every other splice.
  it('drops a broken index 0 once it is the only frame left', () => {
    const urls = ['a.png', 'b.png', 'c.png'];
    brokenImageUrls.add('a.png');
    const onBroken = createPreloadBrokenHandler(urls, cardEl, onReduced);

    // Two frames still standing: index 0 is left for its own handler
    onBroken('c.png');
    expect(urls).toEqual(['a.png', 'b.png']);

    onBroken('b.png');
    expect(urls).toEqual([]);
    expect(onReduced).toHaveBeenCalledTimes(1);
    expect(cardEl.classList.contains('no-valid-images')).toBe(true);
  });

  // The broken set is every card's: another card's failure of a shared picture says nothing about the copy this card already shows
  describe('with the surface whose frame on screen holds the last frame', () => {
    /** A surface whose frame on screen holds `raw`, its load ended with `naturalWidth` pixels across. */
    const surfaceShowing = (raw: string, naturalWidth: number): HTMLElement => {
      const surface = document.createElement('div');
      const { currImg } = mountDualImageEmbed(surface, raw);
      Object.defineProperty(currImg, 'complete', { value: true });
      Object.defineProperty(currImg, 'naturalWidth', { value: naturalWidth });
      return surface;
    };

    it('keeps a last frame another card marked broken while this card shows it loaded', () => {
      const urls = ['a.png', 'b.png'];
      brokenImageUrls.add('a.png');
      const onBroken = createPreloadBrokenHandler(
        urls,
        cardEl,
        onReduced,
        undefined,
        surfaceShowing('a.png', 400)
      );

      onBroken('b.png');

      expect(urls).toEqual(['a.png']);
      expect(cardEl.classList.contains('no-valid-images')).toBe(false);
    });

    it('drops it once this card’s own load of it failed', () => {
      const urls = ['a.png', 'b.png'];
      brokenImageUrls.add('a.png');
      const onBroken = createPreloadBrokenHandler(
        urls,
        cardEl,
        onReduced,
        undefined,
        surfaceShowing('a.png', 0)
      );

      onBroken('b.png');

      expect(urls).toEqual([]);
      expect(cardEl.classList.contains('no-valid-images')).toBe(true);
    });
  });

  it('marks the card no-valid-images when the last frame goes', () => {
    const urls = ['a.png'];

    createPreloadBrokenHandler(urls, cardEl, onReduced)('a.png');

    expect(urls).toEqual([]);
    expect(onReduced).toHaveBeenCalledTimes(1);
    expect(cardEl.classList.contains('no-valid-images')).toBe(true);
  });

  // The next picture the note holds takes the broken frame's slot, so a card whose 4th picture fails still shows ten
  it('gives the broken frame’s slot to the next reserve picture, and splices only once the reserve is spent', () => {
    const urls = ['a.png', 'b.png', 'c.png'];
    const onBroken = createPreloadBrokenHandler(
      urls,
      cardEl,
      onReduced,
      createReserveRefill(['a.png', 'r1.png'])
    );

    // a.png is live, so the reserve's own copy of it is skipped
    onBroken('b.png');
    expect(urls).toEqual(['a.png', 'r1.png', 'c.png']);

    brokenImageUrls.add('r1.png');
    onBroken('r1.png');
    expect(urls).toEqual(['a.png', 'c.png']);
    expect(onReduced).not.toHaveBeenCalled();
  });

  // The second place a frame leaves the set refills the same way
  it('refills a broken index 0 once it is the only frame left, rather than emptying the set', () => {
    const urls = ['a.png', 'b.png'];
    brokenImageUrls.add('a.png');
    // Nothing for b's slot, then one picture for a's
    const refill = vi
      .fn<(live: readonly string[]) => string | null>()
      .mockReturnValueOnce(null)
      .mockReturnValueOnce('r1.png');

    createPreloadBrokenHandler(urls, cardEl, onReduced, refill)('b.png');

    expect(urls).toEqual(['r1.png']);
    expect(onReduced).toHaveBeenCalledTimes(1);
    expect(cardEl.classList.contains('no-valid-images')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// A YouTube frame: the worker loads the start rung and steps down on the stand-in, and its failure splits on the missing-rung memo instead of a status probe
// ---------------------------------------------------------------------------

describe('claimPreload on a YouTube frame', () => {
  /** Every worker image built, a real jsdom img so the step-down's capture listener and stopImmediatePropagation run as in the browser. */
  let built: HTMLImageElement[];
  let controller: AbortController;
  let onBroken: Mock;

  /** Decode the worker image as `width` wide and fire its load. */
  const loadAt = (img: HTMLImageElement, width: number): void => {
    Object.defineProperty(img, 'naturalWidth', {
      configurable: true,
      value: width,
    });
    img.dispatchEvent(new Event('load'));
  };

  beforeEach(() => {
    built = [];
    vi.stubGlobal(
      'Image',
      class {
        constructor() {
          const img = document.createElement('img');
          built.push(img);
          return img;
        }
      }
    );
    controller = new AbortController();
    onBroken = vi.fn();
    requestUrl.mockReset();
    brokenImageUrls.clear();
    clearYouTubeThumbnailCache();
  });

  afterEach(() => {
    controller.abort();
    vi.unstubAllGlobals();
    brokenImageUrls.clear();
  });

  it('loads the first rung not known missing, the one the element shown it later is given', () => {
    const entry = youtubeThumbnailUrl('preloadStrt');
    recordMissingRung(entry);
    const state = mainWindowPreloadState(
      ['app://local/0.png', entry],
      controller.signal,
      onBroken
    );

    claimPreload(state);

    expect(built.map((img) => img.getAttribute('src'))).toEqual([
      youtubeThumbnailUrl('preloadStrt', 'sddefault'),
    ]);
  });

  it('keeps a frame whose stepped rung loads, reporting nothing', async () => {
    const entry = youtubeThumbnailUrl('preloadReal', 'hqdefault');
    const state = mainWindowPreloadState(
      ['app://local/0.png', entry],
      controller.signal,
      onBroken
    );

    claimPreload(state);
    loadAt(built[0], 120);
    expect(built[0].getAttribute('src')).toBe(
      youtubeThumbnailUrl('preloadReal', 'mqdefault')
    );
    loadAt(built[0], 320);
    await flushMicrotasks();

    expect(isFrameReady(state, entry)).toBe(true);
    expect(onBroken).not.toHaveBeenCalled();
    expect(requestUrl).not.toHaveBeenCalled();
  });

  // A video without mqdefault has no rung at all, so the worker reports it ahead of the user, as a dead external picture is reported
  it('reports a frame whose last rung answered the stand-in, without asking for its status', async () => {
    const entry = youtubeThumbnailUrl('preloadDead', 'hqdefault');
    const state = mainWindowPreloadState(
      ['app://local/0.png', entry],
      controller.signal,
      onBroken
    );

    claimPreload(state);
    loadAt(built[0], 120);
    loadAt(built[0], 120);
    await flushMicrotasks();

    expect(onBroken).toHaveBeenCalledExactlyOnceWith(entry);
    expect(brokenImageUrls.has(entry)).toBe(true);
    expect(requestUrl).not.toHaveBeenCalled();
  });

  // The status probe would ask about the entry's own rung, which answers 404 for a video lacking it, and remember a transient failure as a dead picture
  it('defers a frame that failed on the network, without asking for its status, and loads it again on the next claim', async () => {
    const entry = youtubeThumbnailUrl('preloadNetw');
    const state = mainWindowPreloadState(
      ['app://local/0.png', entry],
      controller.signal,
      onBroken
    );

    claimPreload(state);
    built[0].dispatchEvent(new Event('error'));
    await flushMicrotasks();

    expect(onBroken).not.toHaveBeenCalled();
    expect(brokenImageUrls.has(entry)).toBe(false);
    expect(requestUrl).not.toHaveBeenCalled();

    claimPreload(state);
    expect(built).toHaveLength(2);
    expect(built[1].getAttribute('src')).toBe(entry);
  });

  // An unreachable host takes 42–141s to fire error: the worker gives the rung the elements' own limit, and an unanswered one is a network failure
  it('settles a rung unanswered at the time limit as a network failure: deferred, unreported and unrecorded', async () => {
    vi.useFakeTimers();
    try {
      const entry = youtubeThumbnailUrl('preloadHold', 'hqdefault');
      const state = mainWindowPreloadState(
        ['app://local/0.png', entry],
        controller.signal,
        onBroken
      );

      claimPreload(state);
      vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS - 1);
      await flushMicrotasks();
      expect(isFrameReady(state, entry)).toBe(true);

      vi.advanceTimersByTime(1);
      await flushMicrotasks();

      expect(isFrameReady(state, entry)).toBe(false);
      expect(onBroken).not.toHaveBeenCalled();
      expect(brokenImageUrls.has(entry)).toBe(false);
      expect(requestUrl).not.toHaveBeenCalled();
      // Nothing recorded missing: the next claim asks for the same rung again
      claimPreload(state);
      expect(built).toHaveLength(2);
      expect(built[1].getAttribute('src')).toBe(entry);
    } finally {
      vi.useRealTimers();
    }
  });
});

// ---------------------------------------------------------------------------
// The status probe behind a failed native load, driven through real claims.
// Every native load of a web frame fails, so every web frame reaches it.
// ---------------------------------------------------------------------------

describe('claimPreload against the external image status probe', () => {
  usePreloadStubs(requestUrl, HttpFailingImage);
  let controller: AbortController;
  let onBroken: Mock;

  beforeEach(() => {
    controller = new AbortController();
    onBroken = vi.fn();
    brokenImageUrls.clear();
  });

  afterEach(() => {
    controller.abort();
    brokenImageUrls.clear();
  });

  // The host serves the image, but the engine will not load it: nothing shows it from a copy, so each claim tries the frame natively again, while the host's answer holds for the plugin session
  it('loads a frame the host serves natively again on the next claim, without asking the host again', async () => {
    const urls = ['app://local/0.png', 'https://host/served.jpg'];
    mockStatus(requestUrl, 200, 200);
    const state = mainWindowPreloadState(urls, controller.signal, onBroken);

    claimPreload(state);
    await flushMicrotasks();
    expect(isFrameReady(state, urls[1])).toBe(false);
    claimPreload(state);
    await flushMicrotasks();

    expect(LoadingImage.srcs).toEqual([urls[1], urls[1]]);
    expect(requestedUrls()).toEqual([urls[1]]);
    expect(onBroken).not.toHaveBeenCalled();
    expect(state.imageUrls).toEqual(urls);
  });

  // A later draw forgets the card's broken frames and tries each natively once more, while the host's answer holds for the plugin session
  it('splices a frame found dead again on a later draw without asking the host a second time', async () => {
    const urls = () => ['app://local/0.png', 'https://host/dead.jpg'];
    mockStatus(requestUrl, 404);
    const first = mainWindowPreloadState(urls(), controller.signal, onBroken);

    claimPreload(first);
    await flushMicrotasks();
    expect(onBroken).toHaveBeenCalledExactlyOnceWith('https://host/dead.jpg');

    const redraw = new AbortController();
    const second = mainWindowPreloadState(urls(), redraw.signal, onBroken);
    forgetBrokenUrls(second.imageUrls);
    claimPreload(second);
    await flushMicrotasks();

    expect(LoadingImage.srcs).toEqual([
      'https://host/dead.jpg',
      'https://host/dead.jpg',
    ]);
    expect(onBroken).toHaveBeenCalledTimes(2);
    expect(requestUrl).toHaveBeenCalledTimes(1);
    redraw.abort();
  });
});

// ---------------------------------------------------------------------------
// The order the rest of a set warms in, around the frame on screen
// ---------------------------------------------------------------------------

describe('outwardOrder', () => {
  it('runs right then left at each distance, skipping indices past either end', () => {
    expect(outwardOrder(5, 10, false)).toEqual([6, 4, 7, 3, 8, 2, 9, 1, 0]);
    expect(outwardOrder(0, 5, false)).toEqual([1, 2, 3, 4]);
    expect(outwardOrder(4, 5, false)).toEqual([3, 2, 1, 0]);
  });

  it('wraps modulo the length when navigation wraps, listing each index once', () => {
    expect(outwardOrder(0, 5, true)).toEqual([1, 4, 2, 3]);
    expect(outwardOrder(4, 5, true)).toEqual([0, 3, 1, 2]);
    // An even length meets itself on the far side, and that index is listed once
    expect(outwardOrder(1, 4, true)).toEqual([2, 0, 3]);
  });

  it('is empty for a set holding nothing but the focus', () => {
    expect(outwardOrder(0, 1, false)).toEqual([]);
    expect(outwardOrder(0, 1, true)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The frame on screen — the demand every user-initiated frame change registers
// ---------------------------------------------------------------------------

/** Settle the load a worker started for `url`, then let the worker's chain, the status probe included, run on. */
async function settleLoad(url: string, loaded: boolean): Promise<void> {
  DeferredImage.of(url).settle(loaded);
  await flushMicrotasks();
}

describe('focusFrame', () => {
  usePreloadStubs(requestUrl, DeferredImage);
  let controller: AbortController;

  beforeEach(() => {
    // A native load failing with no element to report it is probed here, and the probe times out unless a case says otherwise
    requestUrl.mockRejectedValue(timeoutError());
    controller = new AbortController();
  });

  afterEach(() => {
    controller.abort();
    vi.useRealTimers();
  });

  it('makes the demanded frame the first load on a card with nothing in flight', () => {
    const urls = webCard('first', 6);
    const state = mainWindowPreloadState(urls, controller.signal);

    const request = focusFrame(state, urls[3], false);

    expect('pending' in request).toBe(true);
    // The other slot starts outward from the focus, right first
    expect(DeferredImage.srcs).toEqual([urls[3], urls[4]]);
  });

  // The element waiting on the frame joins the worker's load rather than waiting for it to finish
  it('settles a demand native the moment a worker starts loading its frame', async () => {
    const urls = webCard('demand-native', 3);
    const state = mainWindowPreloadState(urls, controller.signal);

    const request = focusFrame(state, urls[1], false);

    expect(DeferredImage.of(urls[1]).complete).toBe(false);
    await expect(pendingOf(request)).resolves.toEqual({ kind: 'native' });
    expect(isFrameReady(state, urls[1])).toBe(true);
  });

  it('makes the demand the next load when both slots are busy', async () => {
    const urls = webCard('busy', 6);
    const state = mainWindowPreloadState(urls, controller.signal);
    claimPreload(state);

    focusFrame(state, urls[5], false);
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2]]);

    await settleLoad(urls[1], true);

    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[5]]);
  });

  it('never holds more than two loads in flight', async () => {
    const urls = webCard('cap', 8);
    const state = mainWindowPreloadState(urls, controller.signal);

    claimPreload(state);
    focusFrame(state, urls[4], true);
    focusFrame(state, urls[6], false);
    focusFrame(state, urls[2], true);
    expect(DeferredImage.outstanding).toBe(2);

    await settleLoad(urls[1], true);
    focusFrame(state, urls[7], false);
    await settleLoad(urls[2], false);
    focusFrame(state, urls[3], true);
    await flushMicrotasks();

    expect(DeferredImage.srcs.length).toBeGreaterThan(2);
    expect(DeferredImage.peak).toBe(2);
  });

  it('answers a frame a worker is already loading as ready, starting no second load', () => {
    const urls = webCard('inflight', 4);
    const state = mainWindowPreloadState(urls, controller.signal);
    claimPreload(state);

    const request = focusFrame(state, urls[2], false);

    expect(request).toEqual({ ready: true });
    expect(DeferredImage.srcs.filter((url) => url === urls[2])).toHaveLength(1);
  });

  // A server that accepts the connection and never answers would otherwise pin
  // both slots, and the frame on screen with them.
  it('frees the slot of a load that stalls, and still uses its late result', async () => {
    vi.useFakeTimers();
    const urls = webCard('stall', 4);
    const state = mainWindowPreloadState(urls, controller.signal);

    const request = focusFrame(state, urls[1], false);
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2]]);
    await expect(pendingOf(request)).resolves.toEqual({ kind: 'native' });

    vi.advanceTimersByTime(30_000);
    await flushMicrotasks();

    // Both slots let go, and the one frame left takes a freed one; the stalled frames are not loaded again
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[3]]);

    await settleLoad(urls[1], true);

    // Held warm for the next visit, and loaded no second time
    expect(isFrameReady(state, urls[1])).toBe(true);
    claimPreload(state);
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[3]]);
  });

  it('clears the stall timer once the load settles', async () => {
    vi.useFakeTimers();
    const urls = webCard('timer', 2);
    const state = mainWindowPreloadState(urls, controller.signal);

    focusFrame(state, urls[1], false);
    expect(vi.getTimerCount()).toBe(1);

    await settleLoad(urls[1], true);

    expect(vi.getTimerCount()).toBe(0);
  });

  // Every hover scrub frame change is such a focus move: retrying at each one would request every held-back frame again per change
  it('holds a preload frame that failed without an HTTP status back through the slot holder’s focus moves, and retries it on the next engagement', async () => {
    const urls = webCard('held', 6);
    const state = mainWindowPreloadState(urls, controller.signal);
    claimPreload(state);
    await settleLoad(urls[2], true);
    // No element holds frame 1, so its failed load is probed through requestUrl, which times out
    await settleLoad(urls[1], false);
    expect(requestedUrls()).toEqual([urls[1]]);
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[3], urls[4]]);

    // Frame 2 is held loaded, so this claim demands nothing and orders outward from it
    focusFrame(state, urls[2], false);
    await settleLoad(urls[3], true);
    await settleLoad(urls[4], true);
    await settleLoad(urls[5], true);
    expect(DeferredImage.srcs).toEqual([
      urls[1],
      urls[2],
      urls[3],
      urls[4],
      urls[5],
    ]);

    // A new hover session on the card engages it again
    claimPreload(state);

    expect(DeferredImage.srcs).toEqual([
      urls[1],
      urls[2],
      urls[3],
      urls[4],
      urls[5],
      urls[1],
    ]);
  });

  // The slot holder's focus moves no longer drain the held-back frames, so a demand on one has to take it out itself, or no worker would ever pick it
  it('loads a held-back frame the user navigates to', async () => {
    const urls = webCard('held-demand', 4);
    const state = mainWindowPreloadState(urls, controller.signal);
    claimPreload(state);
    await settleLoad(urls[2], true);
    await settleLoad(urls[1], false);
    await settleLoad(urls[3], true);
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[3]]);

    const request = focusFrame(state, urls[1], false);

    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[3], urls[1]]);
    await expect(pendingOf(request)).resolves.toEqual({ kind: 'native' });
  });

  // Across cards, only the card the user is on starts preloads — but a card
  // left behind still owes its frame on screen a download, as one of its two.
  it('lets a preempted card load its demand, but nothing else', async () => {
    const urls = webCard('preempted', 6);
    const state = mainWindowPreloadState(urls, controller.signal);
    claimPreload(state);
    focusFrame(state, urls[5], false);
    const other = claimAnotherCard();

    await settleLoad(urls[1], false);
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[5]]);

    await settleLoad(urls[2], true);
    await settleLoad(urls[5], true);

    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[5]]);
    other.abort();
  });

  // The demand is the only fetchable frame here — the first is on screen
  // already — so spawning only for `pending` would load nothing at all.
  it('loads the demand on a two-image card', () => {
    const urls = [
      'https://example.com/pair-0.png',
      'https://example.com/pair-1.png',
    ];
    const state = mainWindowPreloadState(urls, controller.signal);

    focusFrame(state, urls[1], true);

    expect(DeferredImage.srcs).toEqual([urls[1]]);
  });

  it('orders the rest outward from the focus, wrapping only when navigation wraps', async () => {
    const wrapping = webCard('wrap', 6);
    const wrappingState = mainWindowPreloadState(wrapping, controller.signal);
    focusFrame(wrappingState, wrapping[5], true);
    await settleLoad(wrapping[4], true);

    // Past the end to index 1 — index 0 is on screen already, so never loaded
    expect(DeferredImage.srcs).toEqual([wrapping[5], wrapping[4], wrapping[1]]);

    const clamped = webCard('clamp', 6);
    const clampedState = mainWindowPreloadState(clamped, controller.signal);
    focusFrame(clampedState, clamped[5], false);
    await settleLoad(clamped[4], true);

    expect(DeferredImage.srcs.slice(3)).toEqual([
      clamped[5],
      clamped[4],
      clamped[3],
    ]);
  });

  it('answers a ready frame at once, registering no demand', async () => {
    const urls = webCard('ready', 3);
    const state = mainWindowPreloadState(urls, controller.signal);
    markShownNatively(state, urls[2]);

    const request = focusFrame(state, urls[2], false);

    expect(request).toEqual({ ready: true });
    // Only the rest of the set is loaded, never the frame already in hand
    expect(DeferredImage.srcs).toEqual([urls[1]]);
  });

  // The user moved on from a waiting frame to one already in hand: the frame on
  // screen needs no slot, and the one left behind must not jump the order.
  it('stops taking a left frame first once the focus lands on a ready one', async () => {
    const urls = webCard('left', 6);
    const state = mainWindowPreloadState(urls, controller.signal);
    markShownNatively(state, urls[3]);
    claimPreload(state);
    focusFrame(state, urls[5], false);

    focusFrame(state, urls[3], false);
    await settleLoad(urls[1], true);

    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[4]]);
  });

  it('resolves transient at once for a torn-down card, loading nothing', async () => {
    const urls = webCard('aborted', 3);
    const state = mainWindowPreloadState(urls, controller.signal);
    controller.abort();

    const request = focusFrame(state, urls[1], false);

    await expect(pendingOf(request)).resolves.toEqual({ kind: 'transient' });
    expect(DeferredImage.srcs).toEqual([]);
  });

  it('releases a demand still waiting when its card is torn down', async () => {
    const urls = webCard('released', 5);
    const state = mainWindowPreloadState(urls, controller.signal);
    // Both slots busy, so the demand waits for one
    claimPreload(state);
    const request = focusFrame(state, urls[4], false);

    controller.abort();

    await expect(pendingOf(request)).resolves.toEqual({ kind: 'transient' });
  });

  it('orders the next claim from index 0 once the focus is released', async () => {
    const urls = webCard('release', 7);
    const state = mainWindowPreloadState(urls, controller.signal);
    focusFrame(state, urls[5], false);
    expect(DeferredImage.srcs).toEqual([urls[5], urls[6]]);

    releaseFocus(state);
    claimPreload(state);
    await settleLoad(urls[5], true);

    expect(DeferredImage.srcs).toEqual([urls[5], urls[6], urls[1]]);
  });
});

// ---------------------------------------------------------------------------
// Native prefetch — the window a load is built on, what an element holding a
// frame means for a failed load of it, and how long a card's loads stay held
// ---------------------------------------------------------------------------

describe('native frame prefetch', () => {
  usePreloadStubs(requestUrl, DeferredImage);
  let controller: AbortController;

  beforeEach(() => {
    requestUrl.mockRejectedValue(timeoutError());
    controller = new AbortController();
  });

  afterEach(() => {
    controller.abort();
  });

  // A download is shared between clients of one document only, so a load built on the main window would be a second download of a frame a popout card streams
  it("loads an external frame through an Image built on the card's own window, never through requestUrl", () => {
    const cardWindowSrcs: string[] = [];
    class CardWindowImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      complete = false;
      private value = '';
      get src(): string {
        return this.value;
      }
      set src(next: string) {
        this.value = next;
        cardWindowSrcs.push(next);
      }
    }
    const win = { Image: CardWindowImage } as unknown as OwnerWindow;
    const urls = webCard('own-window', 3);
    const state = createPreloadState(urls, controller.signal, () => {}, win);

    claimPreload(state);

    expect(cardWindowSrcs).toEqual([urls[1], urls[2]]);
    // The main window's Image, which the stubs replace, built nothing
    expect(DeferredImage.instances).toHaveLength(0);
    expect(requestUrl).not.toHaveBeenCalled();
  });

  it('loads a frame no second time while its card holds the slot', async () => {
    const urls = webCard('held-slot', 3);
    const state = mainWindowPreloadState(urls, controller.signal);
    claimPreload(state);
    await settleLoad(urls[1], true);
    await settleLoad(urls[2], true);

    expect(claimPreload(state)).toBe(false);
    expect(focusFrame(state, urls[2], false)).toEqual({ ready: true });
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2]]);
  });

  it('records a frame focusFrame answers as ready as shown natively', async () => {
    const urls = webCard('marks', 4);
    const state = mainWindowPreloadState(urls, controller.signal);
    claimPreload(state);
    await settleLoad(urls[1], true);
    await settleLoad(urls[2], true);

    expect(focusFrame(state, urls[2], false)).toEqual({ ready: true });
    // Another card's claim drops both finished loads, and only the frame an element was given stays ready
    const other = claimAnotherCard();

    expect(isFrameReady(state, urls[2])).toBe(true);
    expect(isFrameReady(state, urls[1])).toBe(false);
    other.abort();
  });

  it('records a frame shown unclaimed from its worker load as shown natively', async () => {
    const urls = webCard('unclaimed', 3);
    const state = mainWindowPreloadState(urls, controller.signal);
    claimPreload(state);
    await settleLoad(urls[1], true);
    const img = document.createElement('img');

    showFrameUnclaimed(state, img, urls[1]);

    expect(img.getAttribute('src')).toBe(urls[1]);
    const other = claimAnotherCard();
    expect(isFrameReady(state, urls[1])).toBe(true);
    other.abort();
  });

  // The element reports the failure through its own error, which marks the frame broken, so a status probe would only ask the host again
  it('leaves a failed load to the element holding its frame: no status probe, and a retry on the next claim', async () => {
    const urls = webCard('held-by-element', 4);
    const state = mainWindowPreloadState(urls, controller.signal);
    claimPreload(state);
    markShownNatively(state, urls[1]);

    await settleLoad(urls[1], false);

    expect(requestUrl).not.toHaveBeenCalled();
    expect(brokenImageUrls.has(urls[1])).toBe(false);
    // No longer counted as shown, so nothing answers for it at once
    expect(isFrameReady(state, urls[1])).toBe(false);
    // Held back: this claim's worker moves on, and the next claim retries it after the frames still loading
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[3]]);
    claimPreload(state);
    await settleLoad(urls[2], true);
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[3], urls[1]]);
  });

  describe('a failed load no element will report', () => {
    it('marks the frame broken when its host answers with an HTTP error status', async () => {
      const urls = webCard('probe-broken', 3);
      const onBroken = vi.fn();
      mockStatus(requestUrl, 404);
      const state = mainWindowPreloadState(urls, controller.signal, onBroken);
      claimPreload(state);

      await settleLoad(urls[1], false);

      expect(requestedUrls()).toEqual([urls[1]]);
      expect(brokenImageUrls.has(urls[1])).toBe(true);
      expect(onBroken).toHaveBeenCalledWith(urls[1]);
    });

    // The host serves the image the engine would not load: the frame is never shown from a copy, and only a later native load can show it
    it('holds the frame back for the next claim, never ready, when its host serves it', async () => {
      const urls = webCard('probe-served', 3);
      mockStatus(requestUrl, 200);
      const state = mainWindowPreloadState(urls, controller.signal);
      claimPreload(state);

      await settleLoad(urls[1], false);

      expect(brokenImageUrls.has(urls[1])).toBe(false);
      expect(isFrameReady(state, urls[1])).toBe(false);
      expect(DeferredImage.srcs).toEqual([urls[1], urls[2]]);
      claimPreload(state);
      expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[1]]);
    });

    it('holds the frame back for the next claim when its status probe fails without an HTTP status', async () => {
      const urls = webCard('probe-transient', 3);
      const state = mainWindowPreloadState(urls, controller.signal);
      claimPreload(state);

      await settleLoad(urls[1], false);

      expect(brokenImageUrls.has(urls[1])).toBe(false);
      expect(isFrameReady(state, urls[1])).toBe(false);
      expect(DeferredImage.srcs).toEqual([urls[1], urls[2]]);
      claimPreload(state);
      expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[1]]);
    });

    // The user reaching the frame while its status probe is out is the one time a demand waits past the start of its frame's load
    it.each([
      [404, 'broken'],
      [200, 'transient'],
    ])(
      'hands a demand that arrives while the probe runs the probe’s outcome: %i is %s',
      async (status, kind) => {
        const urls = webCard(`probe-demand-${status}`, 3);
        const answer = deferred<StatusResponse>();
        requestUrl.mockReturnValueOnce(answer.promise);
        const state = mainWindowPreloadState(urls, controller.signal);
        claimPreload(state);
        await settleLoad(urls[1], false);

        const request = focusFrame(state, urls[1], false);
        answer.resolve({ status });
        await flushMicrotasks();

        await expect(pendingOf(request)).resolves.toEqual({ kind });
      }
    );
  });

  describe('what a card keeps', () => {
    it('drops its finished loads when another card claims, and its unfinished ones as they settle', async () => {
      const urls = webCard('release', 5);
      const state = mainWindowPreloadState(urls, controller.signal);
      claimPreload(state);
      // Frame 1 done, frames 2 and 3 still loading
      await settleLoad(urls[1], true);

      const other = claimAnotherCard();

      expect(isFrameReady(state, urls[1])).toBe(false);
      expect(isFrameReady(state, urls[2])).toBe(true);
      await settleLoad(urls[2], true);
      expect(isFrameReady(state, urls[2])).toBe(false);
      other.abort();
    });

    // A popout closing mid-load leaves its Image complete with neither load nor error (measured)
    it('drops a load a closed popout orphaned when another card claims', () => {
      const urls = webCard('orphaned', 3);
      const state = mainWindowPreloadState(urls, controller.signal);
      claimPreload(state);
      DeferredImage.of(urls[1]).complete = true;

      const other = claimAnotherCard();

      expect(isFrameReady(state, urls[1])).toBe(false);
      other.abort();
    });

    it('reloads a released frame on its next claim, but never one an element was given', async () => {
      const urls = webCard('reload', 4);
      const state = mainWindowPreloadState(urls, controller.signal);
      claimPreload(state);
      await settleLoad(urls[1], true);
      await settleLoad(urls[2], true);
      await settleLoad(urls[3], true);
      // An element was given frame 2 while its load was held
      showFrameUnclaimed(state, document.createElement('img'), urls[2]);
      const other = claimAnotherCard();

      claimPreload(state);

      expect(DeferredImage.srcs).toEqual([
        urls[1],
        urls[2],
        urls[3],
        urls[1],
        urls[3],
      ]);
      other.abort();
    });

    it('drops every load it holds once its render is torn down', async () => {
      const urls = webCard('teardown', 3);
      const state = mainWindowPreloadState(urls, controller.signal);
      claimPreload(state);
      await settleLoad(urls[1], true);

      controller.abort();

      expect(isFrameReady(state, urls[1])).toBe(false);
    });
  });
});

describe('isFrameReady', () => {
  usePreloadStubs(requestUrl);
  let controller: AbortController;

  beforeEach(() => {
    controller = new AbortController();
  });

  afterEach(() => {
    controller.abort();
  });

  it('holds for a vault image', () => {
    const urls = ['app://local/vault-0.png', 'app://local/vault-1.png'];
    const state = mainWindowPreloadState(urls, controller.signal);

    expect(isFrameReady(state, urls[1])).toBe(true);
  });

  it('holds for a web frame once an element was given it raw, and not before', () => {
    const urls = [
      'https://example.com/native-0.png',
      'https://example.com/native-1.png',
    ];
    const state = mainWindowPreloadState(urls, controller.signal);

    // The first frame is rendered raw, so it starts out shown natively
    expect(isFrameReady(state, urls[0])).toBe(true);
    expect(isFrameReady(state, urls[1])).toBe(false);

    markShownNatively(state, urls[1]);

    expect(isFrameReady(state, urls[1])).toBe(true);
  });

  it('holds for a web frame while a worker of its card holds a load of it', () => {
    const urls = [
      'app://local/loading-0.png',
      'https://example.com/loading-1.png',
    ];
    const state = mainWindowPreloadState(urls, controller.signal);
    expect(isFrameReady(state, urls[1])).toBe(false);

    claimPreload(state);

    expect(isFrameReady(state, urls[1])).toBe(true);
  });

  it('fails for a broken frame, whatever else holds for it', () => {
    const urls = [
      'https://example.com/broken-0.png',
      'app://local/broken-1.png',
      'https://example.com/broken-2.png',
    ];
    const state = mainWindowPreloadState(urls, controller.signal);
    claimPreload(state);

    urls.forEach(markImageBroken);

    expect(isFrameReady(state, urls[0])).toBe(false);
    expect(isFrameReady(state, urls[1])).toBe(false);
    expect(isFrameReady(state, urls[2])).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The touch trigger — a finger landing on a cover is not a navigation
// ---------------------------------------------------------------------------

/**
 * `createSlideNavigator` claims the preload slot for its user navigations, through `focusFrame`, and slide-navigator.test.ts covers those claims. This suite wires the navigator and swipe gestures together as the renderer does, so the touch trigger shows end to end: a finger landing on the cover warms nothing, and only the navigation a swipe commits does.
 */
describe('slide-mode preload trigger', () => {
  const SLIDE = [
    'app://local/slide-0.png',
    'app://local/slide-1.png',
    'app://local/slide-2.png',
  ];

  let controller: AbortController;
  let cover: HTMLElement;

  /** A cover wired exactly as the renderer wires one on a touch-primary device: navigator and swipe gestures over the same card, with its preload state. */
  function mountCover(): void {
    const card = document.createElement('div');
    card.className = 'card';
    cover = document.createElement('div');
    cover.className = 'card-cover card-cover-slide';
    const { embed } = mountDualImageEmbed(cover, SLIDE[0]);
    card.appendChild(cover);
    document.body.appendChild(card);

    const { navigate } = createSlideNavigator({
      imageUrls: SLIDE,
      imageEmbed: embed,
      signal: controller.signal,
      preloadState: mainWindowPreloadState(SLIDE, controller.signal),
    });
    setupSwipeGestures(cover, card, navigate, controller.signal, false);
  }

  beforeEach(() => {
    DeferredImage.reset();
    vi.stubGlobal('Image', DeferredImage);
    controller = new AbortController();
  });

  afterEach(() => {
    controller.abort();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('warms nothing when a finger merely lands on the cover', () => {
    mountCover();

    fireTouch(cover, 'touchstart', 50);

    expect(DeferredImage.instances).toHaveLength(0);
  });

  it('warms the set once a touch swipe navigates', () => {
    mountCover();

    fireTouch(cover, 'touchstart', 50);
    fireTouch(cover, 'touchmove', 10);

    // The swipe steps to slide 1, a vault frame shown at once, and the claim warms outward from it: slide 2, as slide 0 is on screen already
    expect(DeferredImage.srcs).toEqual([SLIDE[2]]);
  });
});

describe('hover-intent preload trigger', () => {
  let cardController: AbortController;
  let stateController: AbortController;
  let card: HTMLElement;

  /** A bare card with its own hover intent wired, as the renderer wires it before any surface subscribes. */
  function mountCard(): void {
    card = document.createElement('div');
    card.className = 'card';
    setupCardHoverIntent(
      card,
      { onStart: () => {}, onEnd: () => {} },
      cardController.signal
    );
  }

  function hover(): void {
    firePointer(card, 'pointerenter', { pointerType: 'mouse' });
    firePointer(card, 'pointermove', { pointerType: 'mouse' });
  }

  beforeEach(() => {
    DeferredImage.reset();
    vi.stubGlobal('Image', DeferredImage);
    cardController = new AbortController();
    stateController = new AbortController();
  });

  afterEach(() => {
    // Releases the slot so a leftover claim cannot leak into the next test
    stateController.abort();
    cardController.abort();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("claims the slot on the card's hover intent, not on entry alone", () => {
    mountCard();
    const state = mainWindowPreloadState(INTERNAL, stateController.signal);
    setupImagePreload(card, state, true);

    // Entry alone is a card scrolled under a still pointer
    firePointer(card, 'pointerenter', { pointerType: 'mouse' });
    expect(DeferredImage.instances).toHaveLength(0);

    firePointer(card, 'pointermove', { pointerType: 'mouse' });
    expect(DeferredImage.srcs).toContain(INTERNAL[1]);
  });

  it('claims nothing where no hover-capable input exists', () => {
    mountCard();
    const state = mainWindowPreloadState(INTERNAL, stateController.signal);
    setupImagePreload(card, state, false);

    hover();

    expect(DeferredImage.instances).toHaveLength(0);
  });

  // Its own controller, so the card's intent still runs and the claim's own abort check is what holds
  it("claims nothing once the preload state's signal aborts", () => {
    mountCard();
    const state = mainWindowPreloadState(INTERNAL, stateController.signal);
    setupImagePreload(card, state, true);

    stateController.abort();
    hover();

    expect(DeferredImage.instances).toHaveLength(0);
  });
});
