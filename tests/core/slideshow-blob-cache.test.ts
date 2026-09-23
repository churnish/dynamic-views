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
  cleanupExternalBlobCache,
  getCachedBlobUrl,
  getExternalBlobUrl,
  initExternalBlobCache,
} from '../../src/core/slideshow';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const MB = 1024 * 1024;

/**
 * jsdom's Blob copies every byte handed to it, so a 24MB entry would really
 * allocate 24MB and a ceiling test would allocate hundreds. The production path
 * reads nothing off the blob but `size`, so a stub carrying the declared byte
 * count is the whole contract — and it keeps these tests off the allocator.
 */
class SizedBlob {
  size: number;
  type: string;
  constructor(parts: { byteLength: number }[], options?: { type?: string }) {
    this.size = parts.reduce((total, part) => total + part.byteLength, 0);
    this.type = options?.type ?? '';
  }
}

/** Resolves its load on the next microtask — `validateBlobUrl` blocks on it, and
 *  the global stub from tests/setup.ts never fires one. */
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

const realCreateObjectURL = URL.createObjectURL;
const realRevokeObjectURL = URL.revokeObjectURL;

let blobUrlSeq = 0;
let revoked: string[] = [];

/** Fetch and cache one external image of a declared weight. */
async function cacheImage(url: string, megabytes: number): Promise<void> {
  requestUrl.mockResolvedValueOnce({
    headers: { 'content-type': 'image/jpeg' },
    arrayBuffer: { byteLength: megabytes * MB },
  });
  await getExternalBlobUrl(url);
}

/** The cache answers with the original URL for anything it does not hold. */
const isCached = (url: string) => getCachedBlobUrl(url) !== url;

beforeEach(() => {
  blobUrlSeq = 0;
  revoked = [];
  URL.createObjectURL = () => `blob:dynamic-views/${++blobUrlSeq}`;
  URL.revokeObjectURL = (blobUrl: string) => {
    revoked.push(blobUrl);
  };

  vi.stubGlobal('Blob', SizedBlob);
  vi.stubGlobal('Image', LoadingImage);
  // tests/setup.ts installs a CSS stub carrying only `supports`, and the in-use
  // test below builds its selector with CSS.escape.
  vi.stubGlobal('CSS', {
    ...CSS,
    escape: (value: string) => value.replace(/["\\]/g, '\\$&'),
  });

  requestUrl.mockReset();
  cleanupExternalBlobCache();
  initExternalBlobCache();
});

afterEach(() => {
  cleanupExternalBlobCache();
  document.body.replaceChildren();
  Platform.isMobile = false;
  URL.createObjectURL = realCreateObjectURL;
  URL.revokeObjectURL = realRevokeObjectURL;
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
    expect(revoked).toContain(oldest);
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
    expect(revoked).toHaveLength(0);
  });

  // The running total has to come back down with each eviction, or one oversized
  // image would leave the cache permanently over its ceiling and evict on every
  // subsequent fetch.
  it('admits later images without evicting again once the total has come down', async () => {
    Platform.isMobile = true;

    await cacheImage('https://host/a.jpg', 24);
    await cacheImage('https://host/b.jpg', 24);
    await cacheImage('https://host/c.jpg', 24);
    expect(revoked).toHaveLength(1);

    await cacheImage('https://host/d.jpg', 1);

    expect(revoked).toHaveLength(1);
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
    expect(revoked).toEqual([nextOldest]);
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

    expect(revoked).toHaveLength(0);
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
  it('still caps the cache at 150 entries when every image is tiny', async () => {
    for (let i = 0; i < 151; i++) {
      await cacheImage(`https://host/${i}.jpg`, 0);
    }

    expect(revoked).toHaveLength(1);
    expect(isCached('https://host/0.jpg')).toBe(false);
    expect(isCached('https://host/1.jpg')).toBe(true);
    expect(isCached('https://host/150.jpg')).toBe(true);
  });
});
