import { afterEach, beforeEach, vi, type Mock } from 'vitest';
import { cleanupImageCaches, initImageCaches } from '../../src/core/slideshow';

// Stubs for driving the preload workers and the external blob cache under jsdom, shared by the blob-cache and preload suites. A worker loads every frame through the `Image` stub, and `requestUrl` is the seam of the blob fallback behind a failed one: each suite hoists its own mock and hands it to `mockFrame` and `useBlobCacheStubs`.

export const MB = 1024 * 1024;

/**
 * jsdom's Blob copies every byte handed to it, so a 24MB entry would really
 * allocate 24MB and a ceiling test would allocate hundreds. The production path
 * reads nothing off the blob but `size`, so a stub carrying the declared byte
 * count is the whole contract — and it keeps these tests off the allocator.
 */
export class SizedBlob {
  size: number;
  type: string;
  constructor(parts: { byteLength: number }[], options?: { type?: string }) {
    this.size = parts.reduce((total, part) => total + part.byteLength, 0);
    this.type = options?.type ?? '';
  }
}

/** Settles its load on the next microtask, with valid dimensions — `validateBlobUrl` blocks on it before a frame can be cached, and a worker's native load of a frame settles through it too, while the global stub from tests/setup.ts never fires one. Every instance is recorded, so a suite can read which frames were loaded natively. */
export class LoadingImage {
  /** Every instance built since `installBlobCacheStubs` last ran, in construction order. */
  static instances: LoadingImage[] = [];
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 320;
  naturalHeight = 180;
  /** False until the load settles either way, as the browser's own flag reads. */
  complete = false;
  private value = '';

  constructor() {
    LoadingImage.instances.push(this);
  }

  /** The source each recorded instance was given for a frame, `blob:` validations left out. */
  static get srcs(): string[] {
    return frameSources(LoadingImage.instances);
  }

  get src(): string {
    return this.value;
  }

  set src(next: string) {
    this.value = next;
    if (next) queueMicrotask(() => this.settle(next));
  }

  /** Whether a source loads. Every one does here. */
  protected loads(_src: string): boolean {
    return true;
  }

  private settle(src: string): void {
    this.complete = true;
    if (this.loads(src)) this.onload?.();
    else this.onerror?.();
  }
}

/** A `LoadingImage` for the fallback and failure cases: a web source errors, as a native load of a frame a host refuses or cannot serve does, while a `blob:` one — the fallback's own validation — still loads. */
export class HttpFailingImage extends LoadingImage {
  protected override loads(src: string): boolean {
    return !/^https?:/i.test(src);
  }
}

/**
 * An `Image` whose frame load never settles on its own, so a test decides when each one finishes, and how, and can read what is in flight between them. A `blob:` source — the fallback's own validation — still loads on the next microtask.
 */
export class DeferredImage {
  /** Every instance built since the last `reset()`, in construction order. */
  static instances: DeferredImage[] = [];
  /** Frame loads started and not yet settled. */
  static outstanding = 0;
  /** The most frame loads ever outstanding at once. */
  static peak = 0;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 320;
  naturalHeight = 180;
  /** False until the load settles either way, as the browser's own flag reads. */
  complete = false;
  private value = '';

  constructor() {
    DeferredImage.instances.push(this);
  }

  /** Forget every instance and count, for a test starting clean. */
  static reset(): void {
    DeferredImage.instances = [];
    DeferredImage.outstanding = 0;
    DeferredImage.peak = 0;
  }

  /** The source each instance was given for a frame, in order, `blob:` validations left out. */
  static get srcs(): string[] {
    return frameSources(DeferredImage.instances);
  }

  /** The latest instance given `src`. */
  static of(src: string): DeferredImage {
    const img = [...DeferredImage.instances]
      .reverse()
      .find((each) => each.src === src);
    if (!img) throw new Error(`No image was given ${src}`);
    return img;
  }

  get src(): string {
    return this.value;
  }

  set src(next: string) {
    this.value = next;
    if (!next) return;
    if (next.startsWith('blob:')) {
      queueMicrotask(() => this.settle(true));
      return;
    }
    DeferredImage.outstanding++;
    DeferredImage.peak = Math.max(
      DeferredImage.peak,
      DeferredImage.outstanding
    );
  }

  /** Settle the load: its `load` when `loaded`, its `error` otherwise. One already settled is left alone. */
  settle(loaded: boolean): void {
    if (this.complete) return;
    this.complete = true;
    if (!this.value.startsWith('blob:')) DeferredImage.outstanding--;
    if (loaded) this.onload?.();
    else this.onerror?.();
  }
}

/** The sources a set of image stubs were given for frames, in order — the `blob:` ones only ever validate a fallback's download. */
function frameSources(images: { src: string }[]): string[] {
  return images
    .map((img) => img.src)
    .filter((src) => src !== '' && !src.startsWith('blob:'));
}

/** The blob URLs revoked since the stubs went in, plus the restore for the two URL statics — patched directly because jsdom does not implement them, so there is nothing for a spy to wrap. */
export interface BlobCacheStubs {
  revoked: string[];
  restore: () => void;
}

/** Stub everything the preload workers and the blob cache touch: sized Blobs, Images — `image`, which defaults to one that always loads at once — and deterministic `blob:` URLs whose revokes are recorded. Undo with `restore()` plus `vi.unstubAllGlobals()`. */
export function installBlobCacheStubs(
  image: new () => object = LoadingImage
): BlobCacheStubs {
  const realCreateObjectURL = URL.createObjectURL;
  const realRevokeObjectURL = URL.revokeObjectURL;
  const revoked: string[] = [];
  let blobUrlSeq = 0;
  URL.createObjectURL = () => `blob:dynamic-views/${++blobUrlSeq}`;
  URL.revokeObjectURL = (blobUrl: string) => {
    revoked.push(blobUrl);
  };
  LoadingImage.instances = [];
  DeferredImage.reset();
  vi.stubGlobal('Blob', SizedBlob);
  vi.stubGlobal('Image', image);
  return {
    revoked,
    restore: () => {
      URL.createObjectURL = realCreateObjectURL;
      URL.revokeObjectURL = realRevokeObjectURL;
    },
  };
}

/** Wrap every test of the calling describe block — or file, called at its top level — in `installBlobCacheStubs(image)`, a reset `requestUrl` and an empty blob cache, all taken down after it. Returns a view of the running test's revokes. */
export function useBlobCacheStubs(
  requestUrl: Mock,
  image?: new () => object
): Pick<BlobCacheStubs, 'revoked'> {
  let stubs: BlobCacheStubs;
  beforeEach(() => {
    stubs = installBlobCacheStubs(image);
    requestUrl.mockReset();
    cleanupImageCaches();
    initImageCaches();
  });
  afterEach(() => {
    cleanupImageCaches();
    // Re-initialised as well as cleaned: cleanup alone leaves the cache refusing every fetch for the suites after this one
    initImageCaches();
    stubs.restore();
    vi.unstubAllGlobals();
  });
  return {
    get revoked() {
      return stubs.revoked;
    },
  };
}

/** The subset of `requestUrl`'s response `getExternalBlobUrl` reads. */
export interface FrameResponse {
  headers: Record<string, string>;
  arrayBuffer: { byteLength: number };
}

/** A `requestUrl` response of a declared weight. */
export function frameResponse(megabytes: number): FrameResponse {
  return {
    headers: { 'content-type': 'image/jpeg' },
    arrayBuffer: { byteLength: megabytes * MB },
  };
}

/** Queue one `requestUrl` success of a declared weight. */
export function mockFrame(requestUrl: Mock, megabytes: number): void {
  requestUrl.mockResolvedValueOnce(frameResponse(megabytes));
}

/** The rejection `requestUrl` gives a 404: an Error carrying a numeric `status`, the one shape that marks an image unusable rather than transiently unreachable. */
export function notFoundError(): Error & { status: number } {
  return Object.assign(new Error('Request failed, status 404'), {
    status: 404,
  });
}

/** The rejection `requestUrl` gives a request that timed out: no `status`, so the image itself may well be fine. */
export function timeoutError(): Error {
  return new Error('Request failed. The request timed out.');
}

/** A promise the test settles, standing in for one in-flight `requestUrl` or load. */
export function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
