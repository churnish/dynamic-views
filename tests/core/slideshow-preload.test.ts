/**
 * The multi-image preload queue.
 *
 * Which frames it warms, how many it warms at once, what an abort stops, and
 * what a preemption stops. The window matters on a phone: the whole set used
 * to start together, and the frame the user was about to reach competed with
 * every other frame for the same radio — a swipe landed before index 1 was
 * cached and showed a placeholder.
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
import { brokenImageUrls } from '../../src/core/image-loader';
import {
  claimPreload,
  cleanupExternalBlobCache,
  createPreloadState,
  createSlideshowNavigator,
  getCachedBlobUrl,
  initExternalBlobCache,
  setupSwipeGestures,
} from '../../src/core/slideshow';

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

/** A promise the test settles, standing in for one in-flight `requestUrl`. */
function deferred<T>(): {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
} {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Let the workers' await chain advance. Each hop is a microtask, never a timer —
 *  the external arm goes through the blob cache's own chain and needs several. */
async function settleQueue(): Promise<void> {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

describe('claimPreload', () => {
  let controller: AbortController;
  let onBroken: Mock;

  beforeEach(() => {
    DeferredImage.instances = [];
    vi.stubGlobal('Image', DeferredImage);
    // markImageBroken and the blob cache both log their reasons
    vi.spyOn(console, 'debug').mockImplementation(() => {});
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
    expect(state.running).toBe(2);

    // Neither in-flight fetch has settled — re-claiming must not spawn past the cap.
    claimPreload(state);

    expect(state.running).toBe(2);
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
  });
});

// ---------------------------------------------------------------------------
// Eviction and the per-claim snapshot bound — these exercise the external
// blob cache's own byte ceiling, so they need its stubs (Blob, Image,
// CSS.escape, deterministic blob URLs) rather than DeferredImage's.
// ---------------------------------------------------------------------------

describe('claimPreload against the external blob cache', () => {
  const MB = 1024 * 1024;

  /** Matches the subset of requestUrl's response getExternalBlobUrl reads. */
  type FrameResponse = {
    headers: Record<string, string>;
    arrayBuffer: { byteLength: number };
  };

  /** Fires onload on the next microtask with valid dimensions — validateBlobUrl
   *  (inside getExternalBlobUrl) blocks on it before a frame can be cached. */
  class LoadingImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 320;
    naturalHeight = 180;
    private value = '';
    get src(): string {
      return this.value;
    }
    set src(next: string) {
      this.value = next;
      if (next) queueMicrotask(() => this.onload?.());
    }
  }

  /** jsdom's real Blob copies every byte handed to it — a stub carrying only
   *  the declared size is the whole contract the production path reads. */
  class SizedBlob {
    size: number;
    type: string;
    constructor(parts: { byteLength: number }[], options?: { type?: string }) {
      this.size = parts.reduce((total, part) => total + part.byteLength, 0);
      this.type = options?.type ?? '';
    }
  }

  const realCreateObjectURL = URL.createObjectURL;
  const realRevokeObjectURL = URL.revokeObjectURL;
  let blobUrlSeq = 0;
  let revoked: string[] = [];
  let controller: AbortController;
  let onBroken: Mock;

  /** Queue one requestUrl success of a declared weight. */
  const mockFrame = (megabytes: number): void => {
    requestUrl.mockResolvedValueOnce({
      headers: { 'content-type': 'image/jpeg' },
      arrayBuffer: { byteLength: megabytes * MB },
    });
  };

  beforeEach(() => {
    Platform.isMobile = true;
    blobUrlSeq = 0;
    revoked = [];
    URL.createObjectURL = () => `blob:dynamic-views/${++blobUrlSeq}`;
    URL.revokeObjectURL = (blobUrl: string) => {
      revoked.push(blobUrl);
    };
    vi.stubGlobal('Blob', SizedBlob);
    vi.stubGlobal('Image', LoadingImage);
    // tests/setup.ts installs a CSS stub carrying only `supports`; eviction's
    // in-use scan builds its selector with CSS.escape.
    vi.stubGlobal('CSS', {
      ...CSS,
      escape: (value: string) => value.replace(/["\\]/g, '\\$&'),
    });
    requestUrl.mockReset();
    cleanupExternalBlobCache();
    initExternalBlobCache();
    controller = new AbortController();
    onBroken = vi.fn();
  });

  afterEach(() => {
    controller.abort();
    cleanupExternalBlobCache();
    Platform.isMobile = false;
    URL.createObjectURL = realCreateObjectURL;
    URL.revokeObjectURL = realRevokeObjectURL;
    vi.unstubAllGlobals();
  });

  it('re-fetches frames that were warmed, then cleared from the cache', async () => {
    const urls = [
      'app://local/0.png',
      'https://host/warm-a.jpg',
      'https://host/warm-b.jpg',
      'https://host/warm-c.jpg',
    ];
    mockFrame(1);
    mockFrame(1);
    mockFrame(1);
    const state = createPreloadState(urls, controller.signal, onBroken);

    claimPreload(state);
    await vi.waitFor(() => expect(state.running).toBe(0));

    for (const url of urls.slice(1)) {
      expect(getCachedBlobUrl(url)).not.toBe(url);
    }
    expect(onBroken).not.toHaveBeenCalled();

    cleanupExternalBlobCache();
    initExternalBlobCache();
    mockFrame(1);
    mockFrame(1);
    mockFrame(1);

    claimPreload(state);
    await vi.waitFor(() => expect(state.running).toBe(0));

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
      frames[i].resolve({
        headers: { 'content-type': 'image/jpeg' },
        arrayBuffer: { byteLength: 20 * MB },
      });
      const url = urls[i + 1];
      await vi.waitFor(() => expect(getCachedBlobUrl(url)).not.toBe(url));
    }
    await vi.waitFor(() => expect(state.running).toBe(0));

    expect(revoked.length).toBeGreaterThan(0);
    expect(getCachedBlobUrl(urls[1])).toBe(urls[1]); // earliest queued — evicted
    expect(getCachedBlobUrl(urls[5])).not.toBe(urls[5]); // latest — still warm
    expect(requestUrl).toHaveBeenCalledTimes(5);

    // A second claim only re-requests the frame(s) cold at its own start — it
    // must not chase further evictions caused within this same claim.
    mockFrame(20);
    mockFrame(20);
    claimPreload(state);
    await vi.waitFor(() => expect(state.running).toBe(0));

    expect(requestUrl).toHaveBeenCalledTimes(7);
    expect(requestUrl.mock.calls[5][0]).toBe(urls[1]);
    expect(requestUrl.mock.calls[6][0]).toBe(urls[2]);
  });
});

// ---------------------------------------------------------------------------
// The touch trigger — claiming the preload slot is the renderer's job, not
// the navigator's
// ---------------------------------------------------------------------------

/**
 * `createSlideshowNavigator`'s `navigate()` no longer touches the preload
 * queue at all — claiming moved to `userNavigate()` in shared-renderer.ts,
 * which wraps `navigate` and calls `claimPreload` before it (exercised in
 * shared-renderer.test.ts). This suite wires the navigator and swipe gestures
 * alone, so it can only demonstrate the negative: neither a bare touchdown
 * nor a committed navigation reaches into the preload queue from here.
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

  it('does not warm the set on navigation — claiming is the renderer’s job now', () => {
    mountCover();

    navigate(1, true);

    expect(DeferredImage.instances).toHaveLength(0);
  });

  it('warms the set once something actually claims the slot', () => {
    mountCover();

    claimPreload(createPreloadState(SLIDE, controller.signal));

    expect(DeferredImage.srcs).toEqual([SLIDE[1], SLIDE[2]]);
  });
});
