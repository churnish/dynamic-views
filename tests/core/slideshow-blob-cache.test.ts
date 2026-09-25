/**
 * The external blob cache's eviction bound.
 *
 * Each entry retains a Blob of the full compressed image, so an entry count says
 * nothing about what the cache costs: the same 150 entries is tens of megabytes
 * of small posters or hundreds of megabytes of full-size photos, and the second
 * figure is jetsam territory on the phones this plugin is benchmarked against.
 * These drive the eviction through `getExternalBlobUrl`, whose `requestUrl` seam
 * is the only place a test can decide how many bytes an image weighs.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const requestUrl = vi.hoisted(() => vi.fn());
vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  requestUrl,
}));

import { Platform } from 'obsidian';
import {
  cleanupImageCaches,
  getCachedBlobUrl,
  getExternalBlobUrl,
  initImageCaches,
} from '../../src/core/slideshow';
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

let stubs: BlobCacheStubs;

/** Fetch and cache one external image of a declared weight. */
async function cacheImage(url: string, megabytes: number): Promise<void> {
  mockFrame(requestUrl, megabytes);
  await getExternalBlobUrl(url);
}

/** The cache answers with the original URL for anything it does not hold. */
const isCached = (url: string) => getCachedBlobUrl(url) !== url;

beforeEach(() => {
  stubs = installBlobCacheStubs();
  requestUrl.mockReset();
  cleanupImageCaches();
  initImageCaches();
});

afterEach(() => {
  cleanupImageCaches();
  document.body.replaceChildren();
  Platform.isMobile = false;
  stubs.restore();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// Byte ceiling
// ---------------------------------------------------------------------------

describe('external blob cache byte ceiling', () => {
  it('evicts oldest-first once the mobile ceiling is exceeded', async () => {
    Platform.isMobile = true;

    await cacheImage('https://host/a.jpg', 24);
    const oldest = getCachedBlobUrl('https://host/a.jpg');
    await cacheImage('https://host/b.jpg', 24);
    await cacheImage('https://host/c.jpg', 24);

    expect(isCached('https://host/a.jpg')).toBe(false);
    expect(isCached('https://host/b.jpg')).toBe(true);
    expect(isCached('https://host/c.jpg')).toBe(true);
    // Dropping the Map entry without this leaks the bytes it was holding.
    expect(stubs.revoked).toContain(oldest);
  });

  // 72MB clears the mobile ceiling and sits well under the desktop one, so the
  // same three images are the whole test for the platform branch.
  it('keeps the same set under the desktop ceiling', async () => {
    Platform.isMobile = false;

    await cacheImage('https://host/a.jpg', 24);
    await cacheImage('https://host/b.jpg', 24);
    await cacheImage('https://host/c.jpg', 24);

    expect(isCached('https://host/a.jpg')).toBe(true);
    expect(isCached('https://host/b.jpg')).toBe(true);
    expect(isCached('https://host/c.jpg')).toBe(true);
    expect(stubs.revoked).toHaveLength(0);
  });

  // The running total has to come back down with each eviction, or one oversized
  // image would leave the cache permanently over its ceiling and evict on every
  // subsequent fetch.
  it('admits later images without evicting again once the total has come down', async () => {
    Platform.isMobile = true;

    await cacheImage('https://host/a.jpg', 24);
    await cacheImage('https://host/b.jpg', 24);
    await cacheImage('https://host/c.jpg', 24);
    expect(stubs.revoked).toHaveLength(1);

    await cacheImage('https://host/d.jpg', 1);

    expect(stubs.revoked).toHaveLength(1);
    expect(isCached('https://host/b.jpg')).toBe(true);
    expect(isCached('https://host/d.jpg')).toBe(true);
  });

  // A blob URL an <img> is displaying cannot be revoked — the card would blank.
  // The scan moves to the next-oldest candidate instead.
  it('skips an entry a displayed img is holding and evicts the next one', async () => {
    Platform.isMobile = true;

    await cacheImage('https://host/a.jpg', 24);
    const displayed = getCachedBlobUrl('https://host/a.jpg');
    const img = document.createElement('img');
    img.src = displayed;
    document.body.appendChild(img);

    await cacheImage('https://host/b.jpg', 24);
    const nextOldest = getCachedBlobUrl('https://host/b.jpg');
    await cacheImage('https://host/c.jpg', 24);

    expect(isCached('https://host/a.jpg')).toBe(true);
    expect(isCached('https://host/b.jpg')).toBe(false);
    expect(stubs.revoked).toEqual([nextOldest]);
  });

  // Four 16MB images sit exactly at the 64MB mobile ceiling, and the fifth frees the cache down to 80% of it: the two oldest go, not just the one the fifth needs
  it('frees the cache down to 80% of the byte ceiling once it is reached', async () => {
    Platform.isMobile = true;

    for (const name of ['a', 'b', 'c', 'd', 'e']) {
      await cacheImage(`https://host/${name}.jpg`, 16);
    }

    expect(stubs.revoked).toHaveLength(2);
    expect(isCached('https://host/a.jpg')).toBe(false);
    expect(isCached('https://host/b.jpg')).toBe(false);
    for (const name of ['c', 'd', 'e']) {
      expect(isCached(`https://host/${name}.jpg`)).toBe(true);
    }
  });

  // Finding what is on screen queries every open document, so one eviction has to buy the fetches after it some headroom
  it('walks the open documents once per eviction rather than on every fetch past the ceiling', async () => {
    Platform.isMobile = true;
    const querySelectorAll = vi.spyOn(document, 'querySelectorAll');
    const walks = (): number =>
      querySelectorAll.mock.calls.filter(
        ([selector]) => selector === 'img[src^="blob:"]'
      ).length;

    try {
      for (const name of ['a', 'b', 'c', 'd', 'e']) {
        await cacheImage(`https://host/${name}.jpg`, 16);
      }
      expect(walks()).toBe(1);

      await cacheImage('https://host/f.jpg', 16);

      expect(walks()).toBe(1);
      expect(isCached('https://host/f.jpg')).toBe(true);
    } finally {
      querySelectorAll.mockRestore();
    }
  });

  // Every candidate is on screen, so the cache overshoots rather than blanking a
  // card. The alternative is revoking a URL that is currently being rendered.
  it('overshoots rather than revoking an entry that is on screen', async () => {
    Platform.isMobile = true;

    await cacheImage('https://host/a.jpg', 24);
    await cacheImage('https://host/b.jpg', 24);
    for (const url of ['https://host/a.jpg', 'https://host/b.jpg']) {
      const img = document.createElement('img');
      img.src = getCachedBlobUrl(url);
      document.body.appendChild(img);
    }

    await cacheImage('https://host/c.jpg', 24);

    expect(stubs.revoked).toHaveLength(0);
    expect(isCached('https://host/a.jpg')).toBe(true);
    expect(isCached('https://host/b.jpg')).toBe(true);
    expect(isCached('https://host/c.jpg')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Entry ceiling
// ---------------------------------------------------------------------------

/** The count is the secondary bound: without it a vault of tiny images would
 *  grow the Map without end, since their bytes never reach the ceiling. */
describe('external blob cache entry ceiling', () => {
  // The 151st image reaches the 150-entry ceiling, and the cache frees down to 80% of it: 120 entries, the new one included
  it('frees the cache down to 120 entries once it reaches 150, when every image is tiny', async () => {
    for (let i = 0; i < 151; i++) {
      await cacheImage(`https://host/${i}.jpg`, 0);
    }

    expect(stubs.revoked).toHaveLength(31);
    expect(isCached('https://host/0.jpg')).toBe(false);
    expect(isCached('https://host/30.jpg')).toBe(false);
    expect(isCached('https://host/31.jpg')).toBe(true);
    expect(isCached('https://host/150.jpg')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// In-flight fetches
// ---------------------------------------------------------------------------

describe('getExternalBlobUrl in-flight fetches', () => {
  // The preload queue and the image viewer can both ask for one frame while its fetch
  // is still out — a second request would download the image twice.
  it('hands two concurrent callers the one pending fetch', async () => {
    const response = deferred<FrameResponse>();
    requestUrl.mockReturnValueOnce(response.promise);

    const first = getExternalBlobUrl('https://host/shared.jpg');
    const second = getExternalBlobUrl('https://host/shared.jpg');
    response.resolve(frameResponse(1));
    const results = await Promise.all([first, second]);

    expect(requestUrl).toHaveBeenCalledTimes(1);
    expect(results[0]).toEqual({
      kind: 'cached',
      blobUrl: 'blob:dynamic-views/1',
    });
    expect(results[1]).toEqual(results[0]);
  });

  // Unload lands while the request is out. The blob the fetch goes on to create
  // must be revoked on arrival rather than cached into a cleaned-up module.
  it('abandons a fetch that cleanupImageCaches lands in the middle of', async () => {
    const response = deferred<FrameResponse>();
    requestUrl.mockReturnValueOnce(response.promise);

    const pending = getExternalBlobUrl('https://host/unload.jpg');
    cleanupImageCaches();
    response.resolve(frameResponse(1));

    expect(await pending).toEqual({ kind: 'transient' });
    expect(stubs.revoked).toEqual(['blob:dynamic-views/1']);
    expect(isCached('https://host/unload.jpg')).toBe(false);
    // A caller arriving after the cleanup is turned away without a request
    expect(await getExternalBlobUrl('https://host/late.jpg')).toEqual({
      kind: 'transient',
    });
    expect(requestUrl).toHaveBeenCalledTimes(1);
  });
});
