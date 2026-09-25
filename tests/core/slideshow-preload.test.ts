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
 * `getExternalBlobUrl` is reached through its module-local binding, so a spy on
 * the export never sees the call. `requestUrl` is the seam underneath it: a
 * deferred response holds one fetch open, which is what makes the concurrency
 * window and the abort observable on the external arm.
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
  type ExternalBlobResult,
  type FrameRequest,
} from '../../src/core/slideshow';
import { assignFrame } from '../../src/core/frame-state';
import {
  deferred,
  frameResponse,
  installBlobCacheStubs,
  mockFrame,
  type BlobCacheStubs,
  type FrameResponse,
} from '../helpers/blob-cache-fixtures';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** `app://` rather than `https://` — the internal arm is the one that loads
 *  through `Image`, and it is where the queue's own bookkeeping is visible. */
const INTERNAL = [
  'app://local/0.png',
  'app://local/1.png',
  'app://local/2.png',
  'app://local/3.png',
  'app://local/4.png',
];

/**
 * An `Image` that never settles on its own, so a test decides when each load
 * finishes and the queue's in-flight count can be read between them.
 */
class DeferredImage {
  static instances: DeferredImage[] = [];
  src = '';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor() {
    DeferredImage.instances.push(this);
  }

  static get srcs(): string[] {
    return DeferredImage.instances.map((img) => img.src);
  }
}

/** Let the workers' await chain advance. Each hop is a microtask, never a timer —
 *  the external arm goes through the blob cache's own chain and needs several. */
async function settleQueue(): Promise<void> {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

/** Every URL `requestUrl` has been asked for, in call order. */
const requestedUrls = (): unknown[] =>
  requestUrl.mock.calls.map(([url]) => url);

describe('claimPreload', () => {
  let controller: AbortController;
  let onBroken: Mock;

  beforeEach(() => {
    DeferredImage.instances = [];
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
    await settleQueue();
    expect(DeferredImage.srcs).toEqual([INTERNAL[1], INTERNAL[2], INTERNAL[3]]);

    DeferredImage.instances[1].onload?.();
    await settleQueue();
    expect(DeferredImage.srcs).toHaveLength(4);
  });

  it('spawns nothing on a re-claim once every local frame has loaded', async () => {
    const state = createPreloadState(INTERNAL, controller.signal, onBroken);
    claimPreload(state);

    DeferredImage.instances[0].onload?.();
    DeferredImage.instances[1].onload?.();
    await settleQueue();
    DeferredImage.instances[2].onload?.();
    DeferredImage.instances[3].onload?.();
    await settleQueue();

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
    await settleQueue();

    expect(DeferredImage.instances).toHaveLength(2);
  });

  // The card this handler would splice from is gone by then — its render was
  // superseded, which is what aborted the signal.
  it('does not report a break that lands after the abort', async () => {
    const state = createPreloadState(INTERNAL, controller.signal, onBroken);
    claimPreload(state);

    controller.abort();
    DeferredImage.instances[0].onerror?.();
    await settleQueue();

    expect(onBroken).not.toHaveBeenCalled();
  });

  it('reports a break that lands while the signal is still live', async () => {
    const state = createPreloadState(INTERNAL, controller.signal, onBroken);
    claimPreload(state);

    DeferredImage.instances[0].onerror?.();
    await settleQueue();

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
    await settleQueue();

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
    await settleQueue();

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
    await settleQueue();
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

  // The external arm fetches through the blob cache instead of <img>, and the
  // same abort/report rules have to hold there.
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

    it('holds the same two-fetch window open', () => {
      const urls = external('window');
      requestUrl.mockReturnValue(deferred<never>().promise);
      const state = createPreloadState(urls, controller.signal, onBroken);

      claimPreload(state);

      expect(requestUrl).toHaveBeenCalledTimes(2);
      expect(requestUrl).toHaveBeenCalledWith(urls[1]);
      expect(requestUrl).toHaveBeenCalledWith(urls[2]);
    });

    // Obsidian's requestUrl throws a numeric `status` for every HTTP error
    // response — that's the one rejection shape that means the image itself is
    // unusable, so it is the only one that should drop the frame.
    it('reports a frame whose fetch fails with an HTTP error status', async () => {
      const urls = external('fails');
      const first = deferred<never>();
      requestUrl.mockReturnValueOnce(first.promise);
      requestUrl.mockReturnValue(deferred<never>().promise);
      const state = createPreloadState(urls, controller.signal, onBroken);

      claimPreload(state);
      first.reject(
        Object.assign(new Error('Request failed, status 404'), { status: 404 })
      );
      await settleQueue();

      expect(onBroken).toHaveBeenCalledTimes(1);
      expect(onBroken).toHaveBeenCalledWith(urls[1]);
      expect(brokenImageUrls.has(urls[1])).toBe(true);
    });

    it('stays silent about a fetch that fails after the abort', async () => {
      const urls = external('aborted');
      const first = deferred<never>();
      requestUrl.mockReturnValueOnce(first.promise);
      requestUrl.mockReturnValue(deferred<never>().promise);
      const state = createPreloadState(urls, controller.signal, onBroken);

      claimPreload(state);
      controller.abort();
      first.reject(
        Object.assign(new Error('Request failed, status 404'), { status: 404 })
      );
      await settleQueue();

      expect(onBroken).not.toHaveBeenCalled();
    });

    // A timeout, a dropped connection, or DNS failure rejects with no `status` —
    // the image itself may well be fine, so the frame stays queued instead of
    // being dropped, and the next claim gets another shot at it.
    it('leaves a frame in place when its fetch fails without an HTTP status, and retries it on the next claim', async () => {
      const urls = [
        'app://local/0.png',
        'https://example.com/transient-b.png',
        'https://example.com/transient-c.png',
      ];
      const b = deferred<never>();
      requestUrl.mockReturnValueOnce(b.promise);
      requestUrl.mockReturnValue(deferred<never>().promise);
      const state = createPreloadState(urls, controller.signal, onBroken);

      claimPreload(state);
      b.reject(new Error('Request failed. The request timed out.'));
      await settleQueue();

      expect(onBroken).not.toHaveBeenCalled();
      expect(brokenImageUrls.has(urls[1])).toBe(false);
      expect(requestUrl).toHaveBeenCalledTimes(2);

      // c's worker is still awaiting a fetch that never settles, so only the
      // slot b's worker vacated is free — b is the only frame requested again.
      claimPreload(state);

      expect(requestUrl).toHaveBeenCalledTimes(3);
      expect(requestUrl).toHaveBeenLastCalledWith(urls[1]);
    });

    // The retry still happens, but behind the card's other cold frames: one host
    // that just timed out must not hold the nearest slots on the next claim.
    it('retries a transiently failed frame only after the card’s other cold frames', async () => {
      const urls = external('order');
      const b = deferred<never>();
      const d = deferred<never>();
      requestUrl.mockReturnValueOnce(b.promise);
      requestUrl.mockReturnValueOnce(deferred<never>().promise); // c never settles
      requestUrl.mockReturnValueOnce(d.promise);
      requestUrl.mockReturnValue(deferred<never>().promise);
      const state = createPreloadState(urls, controller.signal, onBroken);

      claimPreload(state);
      // b times out, and another card takes the slot before b's worker can pull d
      b.reject(new Error('Request failed. The request timed out.'));
      const other = new AbortController();
      claimPreload(createPreloadState(['app://local/x0.png'], other.signal));
      await settleQueue();
      expect(requestedUrls()).toEqual([urls[1], urls[2]]);

      // Back on this card with c's worker still holding one slot: d goes first
      claimPreload(state);
      expect(requestedUrls()).toEqual([urls[1], urls[2], urls[3]]);

      // d times out too, which frees the worker for b
      d.reject(new Error('Request failed. The request timed out.'));
      await settleQueue();
      expect(requestedUrls()).toEqual([urls[1], urls[2], urls[3], urls[1]]);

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
// deterministic blob URLs) rather than DeferredImage.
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
    await settleQueue();
  }

  beforeEach(() => {
    Platform.isMobile = true;
    stubs = installBlobCacheStubs();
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

  // Five 20MB frames against the 64MB mobile ceiling: the fourth and fifth
  // inserts each have to evict the oldest still-cached frame to fit. Each
  // deferred is resolved and drained one at a time so the insertion order —
  // and therefore which frames end up evicted — is deterministic rather than
  // a race between two concurrent workers.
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
    await settleQueue();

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

describe('focusFrame', () => {
  let stubs: BlobCacheStubs;
  let controller: AbortController;
  let requests: ReturnType<typeof holdRequests>;

  /** Enough hops for a fetch to resolve, validate, cache and hand its worker the next frame. Microtasks only, so it also runs under fake timers. */
  async function flush(): Promise<void> {
    for (let i = 0; i < 50; i++) await Promise.resolve();
  }

  /** Every `requestUrl` held open until the test settles it by URL, with a count of how many were ever outstanding at once. */
  function holdRequests() {
    const held = new Map<string, ReturnType<typeof deferred<FrameResponse>>>();
    let outstanding = 0;
    let peak = 0;
    requestUrl.mockImplementation((url: string) => {
      const request = deferred<FrameResponse>();
      held.set(url, request);
      outstanding++;
      peak = Math.max(peak, outstanding);
      const settle = () => {
        outstanding--;
      };
      request.promise.then(settle, settle);
      return request.promise;
    });
    return {
      succeed: (url: string) => held.get(url)!.resolve(frameResponse(1)),
      failTransiently: (url: string) =>
        held
          .get(url)!
          .reject(new Error('Request failed. The request timed out.')),
      get outstanding() {
        return outstanding;
      },
      get peak() {
        return peak;
      },
    };
  }

  /** A card whose first frame is a vault image and every later one a web image. */
  const webCard = (tag: string, count: number): string[] => [
    `app://local/${tag}-0.png`,
    ...Array.from(
      { length: count - 1 },
      (_, i) => `https://example.com/${tag}-${i + 1}.png`
    ),
  ];

  const pendingOf = (request: FrameRequest): Promise<ExternalBlobResult> => {
    if (!('pending' in request)) throw new Error('frame was ready');
    return request.pending;
  };

  beforeEach(() => {
    stubs = installBlobCacheStubs();
    requestUrl.mockReset();
    cleanupImageCaches();
    initImageCaches();
    controller = new AbortController();
    requests = holdRequests();
  });

  afterEach(() => {
    controller.abort();
    cleanupImageCaches();
    stubs.restore();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('makes the demanded frame the first request on a card with nothing in flight', () => {
    const urls = webCard('first', 6);
    const state = createPreloadState(urls, controller.signal);

    const request = focusFrame(state, urls[3], false);

    expect('pending' in request).toBe(true);
    // The other slot starts outward from the focus, right first
    expect(requestedUrls()).toEqual([urls[3], urls[4]]);
  });

  it('makes the demand the next fetch when both slots are busy', async () => {
    const urls = webCard('busy', 6);
    const state = createPreloadState(urls, controller.signal);
    claimPreload(state);

    focusFrame(state, urls[5], false);
    expect(requestedUrls()).toEqual([urls[1], urls[2]]);

    requests.succeed(urls[1]);
    await flush();

    expect(requestedUrls()).toEqual([urls[1], urls[2], urls[5]]);
  });

  it('never holds more than two downloads in flight', async () => {
    const urls = webCard('cap', 8);
    const state = createPreloadState(urls, controller.signal);

    claimPreload(state);
    focusFrame(state, urls[4], true);
    focusFrame(state, urls[6], false);
    focusFrame(state, urls[2], true);
    expect(requests.outstanding).toBe(2);

    requests.succeed(urls[1]);
    await flush();
    focusFrame(state, urls[7], false);
    requests.failTransiently(urls[2]);
    await flush();
    focusFrame(state, urls[3], true);
    await flush();

    expect(requestUrl.mock.calls.length).toBeGreaterThan(2);
    expect(requests.peak).toBe(2);
  });

  it('issues no second request for a demand already in flight', async () => {
    const urls = webCard('inflight', 4);
    const state = createPreloadState(urls, controller.signal);
    claimPreload(state);

    const request = focusFrame(state, urls[2], false);
    expect(requestUrl).toHaveBeenCalledTimes(2);

    requests.succeed(urls[2]);
    await flush();

    await expect(pendingOf(request)).resolves.toEqual({
      kind: 'cached',
      blobUrl: getCachedBlobUrl(urls[2]),
    });
    expect(requestedUrls().filter((url) => url === urls[2])).toHaveLength(1);
  });

  // A server that accepts the connection and never answers would otherwise pin
  // both slots, and the frame on screen with them.
  it('frees the slot of a download that stalls, and still uses its late result', async () => {
    vi.useFakeTimers();
    const urls = webCard('stall', 4);
    const state = createPreloadState(urls, controller.signal);

    const request = focusFrame(state, urls[1], false);
    expect(requestedUrls()).toEqual([urls[1], urls[2]]);

    vi.advanceTimersByTime(30_000);
    await flush();

    // Both slots let go, and the one frame left takes a freed one; the stalled frames are not requested again
    expect(requestedUrls()).toEqual([urls[1], urls[2], urls[3]]);

    requests.succeed(urls[1]);
    await flush();

    await expect(pendingOf(request)).resolves.toEqual({
      kind: 'cached',
      blobUrl: getCachedBlobUrl(urls[1]),
    });
    expect(getCachedBlobUrl(urls[1])).not.toBe(urls[1]);
  });

  it('clears the stall timer once the download settles', async () => {
    vi.useFakeTimers();
    const urls = webCard('timer', 2);
    const state = createPreloadState(urls, controller.signal);

    focusFrame(state, urls[1], false);
    expect(vi.getTimerCount()).toBe(1);

    requests.succeed(urls[1]);
    await flush();

    expect(vi.getTimerCount()).toBe(0);
  });

  // Nearest the new focus, the failed frame would be retried first; held back,
  // it goes behind the frames the claim found cold.
  it('holds a preload frame that failed without an HTTP status back until the next claim, then retries it last', async () => {
    const urls = webCard('held', 6);
    const state = createPreloadState(urls, controller.signal);
    claimPreload(state);
    requests.succeed(urls[2]);
    await flush();
    requests.failTransiently(urls[1]);
    await flush();
    expect(requestedUrls()).toEqual([urls[1], urls[2], urls[3], urls[4]]);

    // Frame 2 is cached, so this claim demands nothing and orders outward from it
    focusFrame(state, urls[2], false);
    requests.succeed(urls[3]);
    await flush();
    requests.succeed(urls[4]);
    await flush();

    expect(requestedUrls()).toEqual([
      urls[1],
      urls[2],
      urls[3],
      urls[4],
      urls[5],
      urls[1],
    ]);
  });

  it('resolves a demand transient when its download fails without an HTTP status', async () => {
    const urls = webCard('demand-transient', 3);
    const state = createPreloadState(urls, controller.signal);

    const request = focusFrame(state, urls[1], false);
    requests.failTransiently(urls[1]);

    await expect(pendingOf(request)).resolves.toEqual({ kind: 'transient' });
    expect(brokenImageUrls.has(urls[1])).toBe(false);
  });

  // Across cards, only the card the user is on starts preloads — but a card
  // left behind still owes its frame on screen a download, as one of its two.
  it('lets a preempted card fetch its demand, but nothing else', async () => {
    const urls = webCard('preempted', 6);
    const state = createPreloadState(urls, controller.signal);
    claimPreload(state);
    focusFrame(state, urls[5], false);
    const other = new AbortController();
    claimPreload(createPreloadState(['app://local/other-0.png'], other.signal));

    requests.failTransiently(urls[1]);
    await flush();
    expect(requestedUrls()).toEqual([urls[1], urls[2], urls[5]]);

    requests.succeed(urls[2]);
    await flush();
    requests.succeed(urls[5]);
    await flush();

    expect(requestedUrls()).toEqual([urls[1], urls[2], urls[5]]);
    other.abort();
  });

  // The demand is the only fetchable frame here — the first is on screen
  // already — so spawning only for `pending` would fetch nothing at all.
  it('fetches the demand on a two-image card', () => {
    const urls = [
      'https://example.com/pair-0.png',
      'https://example.com/pair-1.png',
    ];
    const state = createPreloadState(urls, controller.signal);

    focusFrame(state, urls[1], true);

    expect(requestedUrls()).toEqual([urls[1]]);
  });

  it('orders the rest outward from the focus, wrapping only when navigation wraps', async () => {
    const wrapping = webCard('wrap', 6);
    const wrappingState = createPreloadState(wrapping, controller.signal);
    focusFrame(wrappingState, wrapping[5], true);
    requests.succeed(wrapping[4]);
    await flush();

    // Past the end to index 1 — index 0 is on screen already, so never fetched
    expect(requestedUrls()).toEqual([wrapping[5], wrapping[4], wrapping[1]]);

    requestUrl.mockClear();
    const clamped = webCard('clamp', 6);
    const clampedState = createPreloadState(clamped, controller.signal);
    focusFrame(clampedState, clamped[5], false);
    requests.succeed(clamped[4]);
    await flush();

    expect(requestedUrls()).toEqual([clamped[5], clamped[4], clamped[3]]);
  });

  it('returns a ready frame’s source at once, registering no demand', async () => {
    const urls = webCard('ready', 3);
    const state = createPreloadState(urls, controller.signal);
    const fetched = getExternalBlobUrl(urls[2]);
    requests.succeed(urls[2]);
    await fetched;
    requestUrl.mockClear();

    const request = focusFrame(state, urls[2], false);

    expect(request).toEqual({ src: getCachedBlobUrl(urls[2]) });
    // Only the rest of the set is fetched, never the frame already in hand
    expect(requestedUrls()).toEqual([urls[1]]);
  });

  // The user moved on from a waiting frame to one already in hand: the frame on
  // screen needs no slot, and the one left behind must not jump the order.
  it('stops taking a left frame first once the focus lands on a ready one', async () => {
    const urls = webCard('left', 6);
    const state = createPreloadState(urls, controller.signal);
    const fetched = getExternalBlobUrl(urls[3]);
    requests.succeed(urls[3]);
    await fetched;
    requestUrl.mockClear();
    claimPreload(state);
    focusFrame(state, urls[5], false);

    focusFrame(state, urls[3], false);
    requests.succeed(urls[1]);
    await flush();

    expect(requestedUrls()).toEqual([urls[1], urls[2], urls[4]]);
  });

  it('resolves transient at once for a torn-down card, fetching nothing', async () => {
    const urls = webCard('aborted', 3);
    const state = createPreloadState(urls, controller.signal);
    controller.abort();

    const request = focusFrame(state, urls[1], false);

    await expect(pendingOf(request)).resolves.toEqual({ kind: 'transient' });
    expect(requestUrl).not.toHaveBeenCalled();
  });

  it('releases a demand still waiting when its card is torn down', async () => {
    const urls = webCard('released', 3);
    const state = createPreloadState(urls, controller.signal);
    const request = focusFrame(state, urls[1], false);

    controller.abort();

    await expect(pendingOf(request)).resolves.toEqual({ kind: 'transient' });
  });

  it('orders the next claim from index 0 once the focus is released', async () => {
    const urls = webCard('release', 7);
    const state = createPreloadState(urls, controller.signal);
    focusFrame(state, urls[5], false);
    expect(requestedUrls()).toEqual([urls[5], urls[6]]);

    releaseFocus(state);
    claimPreload(state);
    requests.succeed(urls[5]);
    await flush();

    expect(requestedUrls()).toEqual([urls[5], urls[6], urls[1]]);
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
    const embed = document.createElement('div');
    embed.className = 'dynamic-views-image-embed';
    const currImg = document.createElement('img');
    currImg.className = 'slideshow-img slideshow-img-current';
    assignFrame(currImg, SLIDE[0], SLIDE[0]);
    const nextImg = document.createElement('img');
    nextImg.className = 'slideshow-img slideshow-img-next';
    embed.append(currImg, nextImg);
    cover.appendChild(embed);
    card.appendChild(cover);
    document.body.appendChild(card);

    // Re-queried per call: finishAnimation swaps the two role classes.
    ({ navigate } = createSlideshowNavigator(
      SLIDE,
      () => {
        const curr = embed.querySelector<HTMLImageElement>(
          '.slideshow-img-current'
        );
        const next = embed.querySelector<HTMLImageElement>(
          '.slideshow-img-next'
        );
        return curr && next
          ? { imageEmbed: embed, currImg: curr, nextImg: next }
          : null;
      },
      controller.signal
    ));
    setupSwipeGestures(cover, card, navigate, controller.signal);
  }

  beforeEach(() => {
    DeferredImage.instances = [];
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
