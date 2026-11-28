import { afterEach, beforeEach, vi, type Mock } from 'vitest';
import {
  cleanupImageCaches,
  initImageCaches,
} from '../../src/core/multi-image/preload';

// Stubs for driving the preload workers and the external image status probe under jsdom, shared by the status probe and preload suites. A worker loads every frame through the `Image` stub, and `requestUrl` is the seam of the status probe behind a failed one: each suite hoists its own mock and hands it to `usePreloadStubs` and the response helpers below.

/** Settles its load on the next microtask, with valid dimensions — a worker's native load of a frame settles through it, while the global stub from tests/setup.ts never fires one. Every instance is recorded, so a suite can read which frames were loaded natively. */
export class LoadingImage {
  /** Every instance built since `installPreloadStubs` last ran, in construction order. */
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

  /** The source each recorded instance was given for a frame. */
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

/** A `LoadingImage` for the failure cases: a web source errors, as a native load of a frame a host refuses or cannot serve does, while a vault one still loads. */
export class HttpFailingImage extends LoadingImage {
  protected override loads(src: string): boolean {
    return !/^https?:/i.test(src);
  }
}

/**
 * An `Image` whose frame load never settles on its own, so a test decides when each one finishes, and how, and can read what is in flight between them.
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

  /** The source each instance was given for a frame, in order. */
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
    DeferredImage.outstanding--;
    if (loaded) this.onload?.();
    else this.onerror?.();
  }
}

/** The sources a set of image stubs were given for frames, in order. */
function frameSources(images: { src: string }[]): string[] {
  return images.map((img) => img.src).filter((src) => src !== '');
}

/** Stub the `Image` every worker load is built on — `image`, which defaults to one that always loads at once — and forget the instances an earlier test recorded. Undo with `vi.unstubAllGlobals()`. */
export function installPreloadStubs(
  image: new () => object = LoadingImage
): void {
  LoadingImage.instances = [];
  DeferredImage.reset();
  vi.stubGlobal('Image', image);
}

/** Wrap every test of the calling describe block — or file, called at its top level — in `installPreloadStubs(image)`, a reset `requestUrl` and fresh module-level image state, all taken down after it. */
export function usePreloadStubs(
  requestUrl: Mock,
  image?: new () => object
): void {
  beforeEach(() => {
    installPreloadStubs(image);
    requestUrl.mockReset();
    cleanupImageCaches();
    initImageCaches();
  });
  afterEach(() => {
    cleanupImageCaches();
    // Re-initialized as well as cleaned: cleanup alone leaves the probe refusing every request for the suites after this one
    initImageCaches();
    vi.unstubAllGlobals();
  });
}

/** The subset of `requestUrl`'s response the status probe reads. */
export interface StatusResponse {
  status: number;
}

/** Queue one `requestUrl` answer per status, in call order. */
export function mockStatus(requestUrl: Mock, ...statuses: number[]): void {
  for (const status of statuses) {
    requestUrl.mockResolvedValueOnce({ status } satisfies StatusResponse);
  }
}

/** Every URL `requestUrl` has been asked about, in call order. */
export function requestedUrls(requestUrl: Mock): string[] {
  return requestUrl.mock.calls.map(
    ([request]) => (request as { url: string }).url
  );
}

/** The rejection `requestUrl` gives a 404 when `throw: false` is left off: an Error carrying a numeric `status`, the one rejection that marks an image unusable rather than transiently unreachable. */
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
