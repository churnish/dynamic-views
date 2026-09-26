/**
 * The multi-image preload queue.
 *
 * Which frames it warms, how many it warms at once, what an abort stops, and
 * what a preemption stops. The window matters on a phone: the whole set used
 * to start together, and the frame the user was about to reach competed with
 * every other frame for the same radio — a swipe landed before index 1 was
 * cached and showed a placeholder. A frame the user navigates to jumps that
 * order: `focusFrame` makes it the demand the next free slot takes.
 *
 * A worker loads every frame through an `Image` built on the card's window, which `DeferredImage` stands in for: a load the test has not settled holds one slot open, which is what makes the concurrency window and the abort observable. `requestUrl` is the seam of the blob fallback behind a failed native load, reached through `getExternalBlobUrl`'s module-local binding, so a spy on that export never sees the call.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Mock } from 'vitest';

const requestUrl = vi.hoisted(() => vi.fn());
vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  requestUrl,
}));

import { Platform } from 'obsidian';
import { brokenImageUrls, markImageBroken } from '../../src/core/image-loader';
import {
  claimPreload,
  cleanupImageCaches,
  createPreloadBrokenHandler,
  createPreloadState,
  createSlideshowNavigator,
  focusFrame,
  getCachedBlobUrl,
  getExternalBlobUrl,
  initImageCaches,
  markShownNatively,
  outwardOrder,
  readyFrameSrc,
  releaseFocus,
  setupSwipeGestures,
  showFrameUnclaimed,
  type FrameRequest,
  type FrameResult,
} from '../../src/core/slideshow';
import { roleElements } from '../../src/core/frame-state';
import type { OwnerWindow } from '../../src/utils/owner-window';
import {
  DeferredImage,
  deferred,
  frameResponse,
  HttpFailingImage,
  installBlobCacheStubs,
  mockFrame,
  notFoundError,
  timeoutError,
  type BlobCacheStubs,
  type FrameResponse,
} from '../helpers/blob-cache-fixtures';
import {
  flushMicrotasks,
  mountDualImageEmbed,
} from '../helpers/multi-image-fixtures';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** `app://` rather than `https://` — the internal arm is the one whose own bookkeeping is visible, with no blob fallback behind it. */
const INTERNAL = [
  'app://local/0.png',
  'app://local/1.png',
  'app://local/2.png',
  'app://local/3.png',
  'app://local/4.png',
];

/** Hops that let the workers' await chain advance — the external arm goes through the blob cache's own chain and needs several. */
const QUEUE_HOPS = 12;

/** Every URL `requestUrl` has been asked for, in call order: the frames whose native load failed with no element to report it. */
const requestedUrls = (): unknown[] =>
  requestUrl.mock.calls.map(([url]) => url);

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
  claimPreload(createPreloadState(['app://local/other-0.png'], other.signal));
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

  // Index 0 is already on screen and validated by the <img> error handler that
  // rendered it — warming it again would spend the first slot on a decoded frame.
  it('starts at index 1, holds at most two in flight, and pulls the next only as one finishes', async () => {
    const state = createPreloadState(INTERNAL, controller.signal, onBroken);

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
    const state = createPreloadState(INTERNAL, controller.signal, onBroken);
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
    const state = createPreloadState(INTERNAL, controller.signal, onBroken);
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
    const state = createPreloadState(INTERNAL, controller.signal, onBroken);
    claimPreload(state);

    controller.abort();
    DeferredImage.instances[0].onerror?.();
    await flushMicrotasks(QUEUE_HOPS);

    expect(onBroken).not.toHaveBeenCalled();
  });

  it('reports a break that lands while the signal is still live', async () => {
    const state = createPreloadState(INTERNAL, controller.signal, onBroken);
    claimPreload(state);

    DeferredImage.instances[0].onerror?.();
    await flushMicrotasks(QUEUE_HOPS);

    expect(onBroken).toHaveBeenCalledWith(INTERNAL[1]);
  });

  it('re-claiming while a worker is still mid-fetch never exceeds the concurrency cap', () => {
    const state = createPreloadState(INTERNAL, controller.signal, onBroken);
    claimPreload(state);
    expect(DeferredImage.instances).toHaveLength(2);

    // Neither in-flight fetch has settled — re-claiming must not spawn past the cap.
    claimPreload(state);

    expect(DeferredImage.instances).toHaveLength(2);
  });

  it('a claim against the already-active, saturated card returns false and starts nothing', () => {
    const state = createPreloadState(INTERNAL, controller.signal, onBroken);
    claimPreload(state);

    expect(claimPreload(state)).toBe(false);
    expect(DeferredImage.instances).toHaveLength(2);
  });

  // A drained card still has to bump the previous holder — the user has moved
  // on to it even though there is nothing left to fetch.
  it('a claim from a drained card returns false but still preempts the previous holder', async () => {
    const stateY = createPreloadState(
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
    const stateX = createPreloadState(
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
    const stateY = createPreloadState(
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
    const stateZ = createPreloadState(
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
    const stateA = createPreloadState(INTERNAL, controller.signal, onBroken);
    const controllerB = new AbortController();
    const stateB = createPreloadState(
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

  // The external arm loads natively too, falling back to the blob cache only once that fails, and the same abort/report rules have to hold there.
  describe('external frames', () => {
    /**
     * A URL set of its own per case. The blob cache deduplicates concurrent
     * fetches for a URL at module scope, so a case reusing one another case left
     * in flight is handed that first promise and never sees its own.
     */
    const external = (tag: string) => [
      'app://local/0.png',
      `https://example.com/${tag}-b.png`,
      `https://example.com/${tag}-c.png`,
      `https://example.com/${tag}-d.png`,
    ];

    it('holds the same two-load window open, loading natively rather than through requestUrl', () => {
      const urls = external('window');
      const state = createPreloadState(urls, controller.signal, onBroken);

      claimPreload(state);

      expect(DeferredImage.srcs).toEqual([urls[1], urls[2]]);
      expect(requestUrl).not.toHaveBeenCalled();
    });

    // Obsidian's requestUrl throws a numeric `status` for every HTTP error
    // response — that's the one rejection shape that means the image itself is
    // unusable, so it is the only one that should drop the frame.
    it('reports a frame whose native load fails and whose fallback fetch fails with an HTTP error status', async () => {
      const urls = external('fails');
      requestUrl.mockRejectedValueOnce(notFoundError());
      const state = createPreloadState(urls, controller.signal, onBroken);

      claimPreload(state);
      DeferredImage.of(urls[1]).settle(false);
      await flushMicrotasks();

      expect(requestedUrls()).toEqual([urls[1]]);
      expect(onBroken).toHaveBeenCalledTimes(1);
      expect(onBroken).toHaveBeenCalledWith(urls[1]);
      expect(brokenImageUrls.has(urls[1])).toBe(true);
    });

    it('stays silent about a frame its fallback finds broken after the abort', async () => {
      const urls = external('aborted');
      requestUrl.mockRejectedValueOnce(notFoundError());
      const state = createPreloadState(urls, controller.signal, onBroken);

      claimPreload(state);
      controller.abort();
      DeferredImage.of(urls[1]).settle(false);
      await flushMicrotasks();

      expect(onBroken).not.toHaveBeenCalled();
    });

    // A timeout, a dropped connection, or DNS failure rejects with no `status` —
    // the image itself may well be fine, so the frame stays queued instead of
    // being dropped, and the next claim gets another shot at it.
    it('leaves a frame in place when its native load and its fallback fetch fail without an HTTP status, and retries it on the next claim', async () => {
      const urls = [
        'app://local/0.png',
        'https://example.com/transient-b.png',
        'https://example.com/transient-c.png',
      ];
      requestUrl.mockRejectedValueOnce(timeoutError());
      const state = createPreloadState(urls, controller.signal, onBroken);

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
      const state = createPreloadState(urls, controller.signal, onBroken);

      claimPreload(state);
      // b fails, natively and through its fallback, and another card takes the slot before b's worker can pull d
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

  // The queue never fetches index 0 — the card's own <img> validates it — so a
  // first frame its error handler already marked broken outlives every splice.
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

  it('marks the card no-valid-images when the last frame goes', () => {
    const urls = ['a.png'];

    createPreloadBrokenHandler(urls, cardEl, onReduced)('a.png');

    expect(urls).toEqual([]);
    expect(onReduced).toHaveBeenCalledTimes(1);
    expect(cardEl.classList.contains('no-valid-images')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Eviction and the per-claim snapshot bound — these exercise the external
// blob cache's own byte ceiling, so they need its stubs (Blob, Image,
// deterministic blob URLs) rather than DeferredImage. Every native load fails,
// so every frame reaches the cache through its requestUrl fallback.
// ---------------------------------------------------------------------------

describe('claimPreload against the external blob cache', () => {
  let stubs: BlobCacheStubs;
  let controller: AbortController;
  let onBroken: Mock;

  /** Wait until every URL is cached, then let the workers run out their loops. */
  async function waitForCached(urls: string[]): Promise<void> {
    await vi.waitFor(() => {
      for (const url of urls) expect(getCachedBlobUrl(url)).not.toBe(url);
    });
    await flushMicrotasks(QUEUE_HOPS);
  }

  beforeEach(() => {
    Platform.isMobile = true;
    stubs = installBlobCacheStubs(HttpFailingImage);
    requestUrl.mockReset();
    cleanupImageCaches();
    initImageCaches();
    controller = new AbortController();
    onBroken = vi.fn();
  });

  afterEach(() => {
    controller.abort();
    cleanupImageCaches();
    Platform.isMobile = false;
    stubs.restore();
    vi.unstubAllGlobals();
  });

  it('re-fetches frames that were warmed, then cleared from the cache', async () => {
    const urls = [
      'app://local/0.png',
      'https://host/warm-a.jpg',
      'https://host/warm-b.jpg',
      'https://host/warm-c.jpg',
    ];
    mockFrame(requestUrl, 1);
    mockFrame(requestUrl, 1);
    mockFrame(requestUrl, 1);
    const state = createPreloadState(urls, controller.signal, onBroken);

    claimPreload(state);
    await waitForCached(urls.slice(1));

    expect(onBroken).not.toHaveBeenCalled();

    cleanupImageCaches();
    initImageCaches();
    mockFrame(requestUrl, 1);
    mockFrame(requestUrl, 1);
    mockFrame(requestUrl, 1);

    claimPreload(state);
    await waitForCached(urls.slice(1));

    expect(requestUrl).toHaveBeenCalledTimes(6);
    for (const url of urls.slice(1)) {
      expect(requestUrl).toHaveBeenCalledWith(url);
    }
  });

  // Five 20MB frames against the 64MB mobile ceiling: the fourth insert reaches it and frees the cache down to its low-water mark, evicting the two oldest frames, and the fifth fits in the room that left. Each deferred is resolved and drained one at a time so the insertion order — and therefore which frames end up evicted — is deterministic rather than a race between two concurrent workers.
  it('bounds a claim to the frames cold when it began, even once eviction makes room for more', async () => {
    const urls = [
      'app://local/0.png',
      'https://host/bound-a.jpg',
      'https://host/bound-b.jpg',
      'https://host/bound-c.jpg',
      'https://host/bound-d.jpg',
      'https://host/bound-e.jpg',
    ];
    const frames = urls.slice(1).map(() => deferred<FrameResponse>());
    frames.forEach((frame) => requestUrl.mockReturnValueOnce(frame.promise));
    const state = createPreloadState(urls, controller.signal, onBroken);

    claimPreload(state);
    for (let i = 0; i < frames.length; i++) {
      frames[i].resolve(frameResponse(20));
      const url = urls[i + 1];
      await vi.waitFor(() => expect(getCachedBlobUrl(url)).not.toBe(url));
    }
    await flushMicrotasks(QUEUE_HOPS);

    expect(stubs.revoked.length).toBeGreaterThan(0);
    expect(getCachedBlobUrl(urls[1])).toBe(urls[1]); // earliest queued — evicted
    expect(getCachedBlobUrl(urls[5])).not.toBe(urls[5]); // latest — still warm
    expect(requestUrl).toHaveBeenCalledTimes(5);

    // A second claim only re-requests the frame(s) cold at its own start — it
    // must not chase further evictions caused within this same claim.
    mockFrame(requestUrl, 20);
    mockFrame(requestUrl, 20);
    claimPreload(state);
    await waitForCached(urls.slice(1, 3));

    expect(requestUrl).toHaveBeenCalledTimes(7);
    expect(requestUrl.mock.calls[5][0]).toBe(urls[1]);
    expect(requestUrl.mock.calls[6][0]).toBe(urls[2]);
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

/** Settle the load a worker started for `url`, then let the worker's chain, the blob fallback included, run on. */
async function settleLoad(url: string, loaded: boolean): Promise<void> {
  DeferredImage.of(url).settle(loaded);
  await flushMicrotasks();
}

/** Put a frame in the blob cache ahead of a case, through the fallback's own fetch, and forget that fetch. */
async function cacheAsBlob(url: string): Promise<void> {
  mockFrame(requestUrl, 1);
  await getExternalBlobUrl(url);
  requestUrl.mockClear();
}

describe('focusFrame', () => {
  let stubs: BlobCacheStubs;
  let controller: AbortController;

  beforeEach(() => {
    stubs = installBlobCacheStubs(DeferredImage);
    requestUrl.mockReset();
    // A native load failing with no element to report it falls back here, and times out unless a case says otherwise
    requestUrl.mockRejectedValue(timeoutError());
    cleanupImageCaches();
    initImageCaches();
    controller = new AbortController();
  });

  afterEach(() => {
    controller.abort();
    cleanupImageCaches();
    stubs.restore();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('makes the demanded frame the first load on a card with nothing in flight', () => {
    const urls = webCard('first', 6);
    const state = createPreloadState(urls, controller.signal);

    const request = focusFrame(state, urls[3], false);

    expect('pending' in request).toBe(true);
    // The other slot starts outward from the focus, right first
    expect(DeferredImage.srcs).toEqual([urls[3], urls[4]]);
  });

  // The element waiting on the frame joins the worker's load rather than waiting for it to finish
  it('settles a demand native the moment a worker starts loading its frame', async () => {
    const urls = webCard('demand-native', 3);
    const state = createPreloadState(urls, controller.signal);

    const request = focusFrame(state, urls[1], false);

    expect(DeferredImage.of(urls[1]).complete).toBe(false);
    await expect(pendingOf(request)).resolves.toEqual({ kind: 'native' });
    expect(readyFrameSrc(state, urls[1])).toBe(urls[1]);
  });

  it('makes the demand the next load when both slots are busy', async () => {
    const urls = webCard('busy', 6);
    const state = createPreloadState(urls, controller.signal);
    claimPreload(state);

    focusFrame(state, urls[5], false);
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2]]);

    await settleLoad(urls[1], true);

    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[5]]);
  });

  it('never holds more than two loads in flight', async () => {
    const urls = webCard('cap', 8);
    const state = createPreloadState(urls, controller.signal);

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

  it('answers a frame a worker is already loading with its raw URL, starting no second load', () => {
    const urls = webCard('inflight', 4);
    const state = createPreloadState(urls, controller.signal);
    claimPreload(state);

    const request = focusFrame(state, urls[2], false);

    expect(request).toEqual({ src: urls[2] });
    expect(DeferredImage.srcs.filter((url) => url === urls[2])).toHaveLength(1);
  });

  // A server that accepts the connection and never answers would otherwise pin
  // both slots, and the frame on screen with them.
  it('frees the slot of a load that stalls, and still uses its late result', async () => {
    vi.useFakeTimers();
    const urls = webCard('stall', 4);
    const state = createPreloadState(urls, controller.signal);

    const request = focusFrame(state, urls[1], false);
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2]]);
    await expect(pendingOf(request)).resolves.toEqual({ kind: 'native' });

    vi.advanceTimersByTime(30_000);
    await flushMicrotasks();

    // Both slots let go, and the one frame left takes a freed one; the stalled frames are not loaded again
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[3]]);

    await settleLoad(urls[1], true);

    // Held warm for the next visit, and loaded no second time
    expect(readyFrameSrc(state, urls[1])).toBe(urls[1]);
    claimPreload(state);
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[3]]);
  });

  it('clears the stall timer once the load settles', async () => {
    vi.useFakeTimers();
    const urls = webCard('timer', 2);
    const state = createPreloadState(urls, controller.signal);

    focusFrame(state, urls[1], false);
    expect(vi.getTimerCount()).toBe(1);

    await settleLoad(urls[1], true);

    expect(vi.getTimerCount()).toBe(0);
  });

  // Nearest the new focus, the failed frame would be retried first; held back,
  // it goes behind the frames the claim found cold.
  it('holds a preload frame that failed without an HTTP status back until the next claim, then retries it last', async () => {
    const urls = webCard('held', 6);
    const state = createPreloadState(urls, controller.signal);
    claimPreload(state);
    await settleLoad(urls[2], true);
    // No element holds frame 1, so its failed load falls back to requestUrl, which times out
    await settleLoad(urls[1], false);
    expect(requestedUrls()).toEqual([urls[1]]);
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[3], urls[4]]);

    // Frame 2 is held loaded, so this claim demands nothing and orders outward from it
    focusFrame(state, urls[2], false);
    await settleLoad(urls[3], true);
    await settleLoad(urls[4], true);

    expect(DeferredImage.srcs).toEqual([
      urls[1],
      urls[2],
      urls[3],
      urls[4],
      urls[5],
      urls[1],
    ]);
  });

  // Across cards, only the card the user is on starts preloads — but a card
  // left behind still owes its frame on screen a download, as one of its two.
  it('lets a preempted card load its demand, but nothing else', async () => {
    const urls = webCard('preempted', 6);
    const state = createPreloadState(urls, controller.signal);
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
    const state = createPreloadState(urls, controller.signal);

    focusFrame(state, urls[1], true);

    expect(DeferredImage.srcs).toEqual([urls[1]]);
  });

  it('orders the rest outward from the focus, wrapping only when navigation wraps', async () => {
    const wrapping = webCard('wrap', 6);
    const wrappingState = createPreloadState(wrapping, controller.signal);
    focusFrame(wrappingState, wrapping[5], true);
    await settleLoad(wrapping[4], true);

    // Past the end to index 1 — index 0 is on screen already, so never loaded
    expect(DeferredImage.srcs).toEqual([wrapping[5], wrapping[4], wrapping[1]]);

    const clamped = webCard('clamp', 6);
    const clampedState = createPreloadState(clamped, controller.signal);
    focusFrame(clampedState, clamped[5], false);
    await settleLoad(clamped[4], true);

    expect(DeferredImage.srcs.slice(3)).toEqual([
      clamped[5],
      clamped[4],
      clamped[3],
    ]);
  });

  it('returns a ready frame’s source at once, registering no demand', async () => {
    const urls = webCard('ready', 3);
    const state = createPreloadState(urls, controller.signal);
    await cacheAsBlob(urls[2]);

    const request = focusFrame(state, urls[2], false);

    expect(request).toEqual({ src: getCachedBlobUrl(urls[2]) });
    // Only the rest of the set is loaded, never the frame already in hand
    expect(DeferredImage.srcs).toEqual([urls[1]]);
  });

  // The user moved on from a waiting frame to one already in hand: the frame on
  // screen needs no slot, and the one left behind must not jump the order.
  it('stops taking a left frame first once the focus lands on a ready one', async () => {
    const urls = webCard('left', 6);
    const state = createPreloadState(urls, controller.signal);
    await cacheAsBlob(urls[3]);
    claimPreload(state);
    focusFrame(state, urls[5], false);

    focusFrame(state, urls[3], false);
    await settleLoad(urls[1], true);

    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[4]]);
  });

  it('resolves transient at once for a torn-down card, loading nothing', async () => {
    const urls = webCard('aborted', 3);
    const state = createPreloadState(urls, controller.signal);
    controller.abort();

    const request = focusFrame(state, urls[1], false);

    await expect(pendingOf(request)).resolves.toEqual({ kind: 'transient' });
    expect(DeferredImage.srcs).toEqual([]);
  });

  it('releases a demand still waiting when its card is torn down', async () => {
    const urls = webCard('released', 5);
    const state = createPreloadState(urls, controller.signal);
    // Both slots busy, so the demand waits for one
    claimPreload(state);
    const request = focusFrame(state, urls[4], false);

    controller.abort();

    await expect(pendingOf(request)).resolves.toEqual({ kind: 'transient' });
  });

  it('orders the next claim from index 0 once the focus is released', async () => {
    const urls = webCard('release', 7);
    const state = createPreloadState(urls, controller.signal);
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
  let stubs: BlobCacheStubs;
  let controller: AbortController;

  beforeEach(() => {
    stubs = installBlobCacheStubs(DeferredImage);
    requestUrl.mockReset();
    requestUrl.mockRejectedValue(timeoutError());
    cleanupImageCaches();
    initImageCaches();
    controller = new AbortController();
  });

  afterEach(() => {
    controller.abort();
    cleanupImageCaches();
    stubs.restore();
    vi.unstubAllGlobals();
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
    const state = createPreloadState(urls, controller.signal, undefined, win);

    claimPreload(state);

    expect(cardWindowSrcs).toEqual([urls[1], urls[2]]);
    // The main window's Image, which the stubs replace, built nothing
    expect(DeferredImage.instances).toHaveLength(0);
    expect(requestUrl).not.toHaveBeenCalled();
  });

  it('loads a frame no second time while its card holds the slot', async () => {
    const urls = webCard('held-slot', 3);
    const state = createPreloadState(urls, controller.signal);
    claimPreload(state);
    await settleLoad(urls[1], true);
    await settleLoad(urls[2], true);

    expect(claimPreload(state)).toBe(false);
    expect(focusFrame(state, urls[2], false)).toEqual({ src: urls[2] });
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2]]);
  });

  it('records a frame focusFrame answers with its raw URL as shown natively', async () => {
    const urls = webCard('marks', 4);
    const state = createPreloadState(urls, controller.signal);
    claimPreload(state);
    await settleLoad(urls[1], true);
    await settleLoad(urls[2], true);

    expect(focusFrame(state, urls[2], false)).toEqual({ src: urls[2] });
    // Another card's claim drops both finished loads, and only the frame an element was given stays ready
    const other = claimAnotherCard();

    expect(readyFrameSrc(state, urls[2])).toBe(urls[2]);
    expect(readyFrameSrc(state, urls[1])).toBeNull();
    other.abort();
  });

  it('records a frame shown unclaimed from its worker load as shown natively', async () => {
    const urls = webCard('unclaimed', 3);
    const state = createPreloadState(urls, controller.signal);
    claimPreload(state);
    await settleLoad(urls[1], true);
    const img = document.createElement('img');

    showFrameUnclaimed(state, img, urls[1]);

    expect(img.getAttribute('src')).toBe(urls[1]);
    const other = claimAnotherCard();
    expect(readyFrameSrc(state, urls[1])).toBe(urls[1]);
    other.abort();
  });

  // The element reports the failure through its own error, which marks the frame broken, and a fallback fetch would only download it again
  it('leaves a failed load to the element holding its frame: no fallback fetch, and a retry on the next claim', async () => {
    const urls = webCard('held-by-element', 4);
    const state = createPreloadState(urls, controller.signal);
    claimPreload(state);
    markShownNatively(state, urls[1]);

    await settleLoad(urls[1], false);

    expect(requestUrl).not.toHaveBeenCalled();
    expect(brokenImageUrls.has(urls[1])).toBe(false);
    // No longer counted as shown, so nothing answers for it at once
    expect(readyFrameSrc(state, urls[1])).toBeNull();
    // Held back: this claim's worker moves on, and the next claim retries it after the frames still loading
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[3]]);
    claimPreload(state);
    await settleLoad(urls[2], true);
    expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[3], urls[1]]);
  });

  describe('a failed load no element will report', () => {
    it('marks the frame broken when its fallback fetch fails with an HTTP error status', async () => {
      const urls = webCard('fallback-broken', 3);
      const onBroken = vi.fn();
      requestUrl.mockRejectedValueOnce(notFoundError());
      const state = createPreloadState(urls, controller.signal, onBroken);
      claimPreload(state);

      await settleLoad(urls[1], false);

      expect(requestedUrls()).toEqual([urls[1]]);
      expect(brokenImageUrls.has(urls[1])).toBe(true);
      expect(onBroken).toHaveBeenCalledWith(urls[1]);
    });

    it('warms the frame as a blob when its fallback fetch succeeds', async () => {
      const urls = webCard('fallback-cached', 3);
      mockFrame(requestUrl, 1);
      const state = createPreloadState(urls, controller.signal);
      claimPreload(state);

      await settleLoad(urls[1], false);

      expect(getCachedBlobUrl(urls[1])).toMatch(/^blob:/);
      expect(readyFrameSrc(state, urls[1])).toBe(getCachedBlobUrl(urls[1]));
    });

    it('holds the frame back for the next claim when its fallback fetch fails without an HTTP status', async () => {
      const urls = webCard('fallback-transient', 3);
      const state = createPreloadState(urls, controller.signal);
      claimPreload(state);

      await settleLoad(urls[1], false);

      expect(brokenImageUrls.has(urls[1])).toBe(false);
      expect(readyFrameSrc(state, urls[1])).toBeNull();
      expect(DeferredImage.srcs).toEqual([urls[1], urls[2]]);
      claimPreload(state);
      expect(DeferredImage.srcs).toEqual([urls[1], urls[2], urls[1]]);
    });

    // The user reaching the frame while its fallback fetch is out is the one time a demand waits past the start of its frame's load
    it('hands a demand that arrives while the fallback runs the fallback’s outcome', async () => {
      const urls = webCard('fallback-demand', 3);
      const download = deferred<FrameResponse>();
      requestUrl.mockReturnValueOnce(download.promise);
      const state = createPreloadState(urls, controller.signal);
      claimPreload(state);
      await settleLoad(urls[1], false);

      const request = focusFrame(state, urls[1], false);
      download.resolve(frameResponse(1));
      await flushMicrotasks();

      await expect(pendingOf(request)).resolves.toEqual({
        kind: 'cached',
        blobUrl: getCachedBlobUrl(urls[1]),
      });
    });
  });

  describe('what a card keeps', () => {
    it('drops its finished loads when another card claims, and its unfinished ones as they settle', async () => {
      const urls = webCard('release', 5);
      const state = createPreloadState(urls, controller.signal);
      claimPreload(state);
      // Frame 1 done, frames 2 and 3 still loading
      await settleLoad(urls[1], true);

      const other = claimAnotherCard();

      expect(readyFrameSrc(state, urls[1])).toBeNull();
      expect(readyFrameSrc(state, urls[2])).toBe(urls[2]);
      await settleLoad(urls[2], true);
      expect(readyFrameSrc(state, urls[2])).toBeNull();
      other.abort();
    });

    // A popout closing mid-load leaves its Image complete with neither load nor error (measured)
    it('drops a load a closed popout orphaned when another card claims', () => {
      const urls = webCard('orphaned', 3);
      const state = createPreloadState(urls, controller.signal);
      claimPreload(state);
      DeferredImage.of(urls[1]).complete = true;

      const other = claimAnotherCard();

      expect(readyFrameSrc(state, urls[1])).toBeNull();
      other.abort();
    });

    it('reloads a released frame on its next claim, but never one an element was given', async () => {
      const urls = webCard('reload', 4);
      const state = createPreloadState(urls, controller.signal);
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
      const state = createPreloadState(urls, controller.signal);
      claimPreload(state);
      await settleLoad(urls[1], true);

      controller.abort();

      expect(readyFrameSrc(state, urls[1])).toBeNull();
    });
  });
});

describe('readyFrameSrc', () => {
  let stubs: BlobCacheStubs;
  let controller: AbortController;

  beforeEach(() => {
    stubs = installBlobCacheStubs();
    requestUrl.mockReset();
    cleanupImageCaches();
    initImageCaches();
    controller = new AbortController();
  });

  afterEach(() => {
    controller.abort();
    cleanupImageCaches();
    stubs.restore();
    vi.unstubAllGlobals();
  });

  it('returns a vault image as it is', () => {
    const urls = ['app://local/vault-0.png', 'app://local/vault-1.png'];
    const state = createPreloadState(urls, controller.signal);

    expect(readyFrameSrc(state, urls[1])).toBe(urls[1]);
  });

  it('returns a web frame raw once an element was given it raw, and not before', () => {
    const urls = [
      'https://example.com/native-0.png',
      'https://example.com/native-1.png',
    ];
    const state = createPreloadState(urls, controller.signal);

    // The first frame is rendered raw, so it starts out shown natively
    expect(readyFrameSrc(state, urls[0])).toBe(urls[0]);
    expect(readyFrameSrc(state, urls[1])).toBeNull();

    markShownNatively(state, urls[1]);

    expect(readyFrameSrc(state, urls[1])).toBe(urls[1]);
  });

  it('returns a web frame raw while a worker of its card holds a load of it', () => {
    const urls = [
      'app://local/loading-0.png',
      'https://example.com/loading-1.png',
    ];
    const state = createPreloadState(urls, controller.signal);
    expect(readyFrameSrc(state, urls[1])).toBeNull();

    claimPreload(state);

    expect(readyFrameSrc(state, urls[1])).toBe(urls[1]);
  });

  it('returns the blob URL of a cached frame', async () => {
    const urls = [
      'app://local/cached-0.png',
      'https://example.com/cached-1.png',
    ];
    const state = createPreloadState(urls, controller.signal);
    mockFrame(requestUrl, 1);

    await getExternalBlobUrl(urls[1]);

    const blobUrl = getCachedBlobUrl(urls[1]);
    expect(blobUrl).toMatch(/^blob:/);
    expect(readyFrameSrc(state, urls[1])).toBe(blobUrl);
  });

  it('returns null for a broken frame, whatever else holds for it', async () => {
    const urls = [
      'https://example.com/broken-0.png',
      'app://local/broken-1.png',
      'https://example.com/broken-2.png',
    ];
    const state = createPreloadState(urls, controller.signal);
    mockFrame(requestUrl, 1);
    await getExternalBlobUrl(urls[2]);

    urls.forEach(markImageBroken);

    expect(readyFrameSrc(state, urls[0])).toBeNull();
    expect(readyFrameSrc(state, urls[1])).toBeNull();
    expect(readyFrameSrc(state, urls[2])).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The touch trigger — a finger landing on a cover is not a navigation
// ---------------------------------------------------------------------------

/**
 * `createSlideshowNavigator` claims the preload slot for its user
 * navigations, through `focusFrame`, and only when handed the card's preload
 * state — the renderer hands it one, and slideshow-navigator.test.ts covers
 * those claims. This suite wires the navigator and swipe gestures without
 * one, so it can only demonstrate the negative: neither a bare touchdown nor
 * a navigation reaches into the preload queue from here.
 */
describe('slide-mode preload trigger', () => {
  const SLIDE = [
    'app://local/slide-0.png',
    'app://local/slide-1.png',
    'app://local/slide-2.png',
  ];

  let controller: AbortController;
  let cover: HTMLElement;
  let navigate: (direction: 1 | -1, honorGestureDirection?: boolean) => void;

  /** jsdom builds no TouchEvent, and the handler reads only `touches[0]`. */
  function touchStart(el: HTMLElement): void {
    const event = new Event('touchstart', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'touches', {
      value: [{ clientX: 0, clientY: 0 }],
    });
    el.dispatchEvent(event);
  }

  /** A cover wired exactly as the renderer wires one: navigator and swipe
   *  gestures over the same card. */
  function mountCover(): void {
    const card = document.createElement('div');
    card.className = 'card';
    cover = document.createElement('div');
    cover.className = 'card-cover card-cover-slideshow';
    const { embed } = mountDualImageEmbed(cover, SLIDE[0]);
    card.appendChild(cover);
    document.body.appendChild(card);

    // Re-queried per call: finishAnimation swaps the two role classes.
    ({ navigate } = createSlideshowNavigator({
      imageUrls: SLIDE,
      getElements: () => {
        const roles = roleElements(embed);
        return roles ? { imageEmbed: embed, ...roles } : null;
      },
      signal: controller.signal,
    }));
    setupSwipeGestures(cover, card, navigate, controller.signal);
  }

  beforeEach(() => {
    DeferredImage.reset();
    vi.stubGlobal('Image', DeferredImage);
    window.matchMedia = vi.fn(() => ({ matches: false })) as never;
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

    touchStart(cover);

    expect(DeferredImage.instances).toHaveLength(0);
  });

  it('does not warm the set on navigation without the card’s preload state', () => {
    mountCover();

    navigate(1, true);

    expect(DeferredImage.instances).toHaveLength(0);
  });
});
