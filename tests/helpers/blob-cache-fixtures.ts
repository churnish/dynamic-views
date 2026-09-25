import { vi, type Mock } from 'vitest';

// Stubs for driving the external blob cache — `getExternalBlobUrl` and the preload queue on top of it — under jsdom, shared by the blob-cache and preload suites. `requestUrl` is the seam: each suite hoists its own mock and hands it to `mockFrame`.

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

/** Resolves its load on the next microtask with valid dimensions — `validateBlobUrl` blocks on it before a frame can be cached, and the global stub from tests/setup.ts never fires one. */
export class LoadingImage {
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

/** The blob URLs revoked since the stubs went in, plus the restore for the two URL statics — patched directly because jsdom does not implement them, so there is nothing for a spy to wrap. */
export interface BlobCacheStubs {
  revoked: string[];
  restore: () => void;
}

/** Stub everything the blob cache touches: sized Blobs, promptly loading Images, and deterministic `blob:` URLs whose revokes are recorded. Undo with `restore()` plus `vi.unstubAllGlobals()`. */
export function installBlobCacheStubs(): BlobCacheStubs {
  const realCreateObjectURL = URL.createObjectURL;
  const realRevokeObjectURL = URL.revokeObjectURL;
  const revoked: string[] = [];
  let blobUrlSeq = 0;
  URL.createObjectURL = () => `blob:dynamic-views/${++blobUrlSeq}`;
  URL.revokeObjectURL = (blobUrl: string) => {
    revoked.push(blobUrl);
  };
  vi.stubGlobal('Blob', SizedBlob);
  vi.stubGlobal('Image', LoadingImage);
  return {
    revoked,
    restore: () => {
      URL.createObjectURL = realCreateObjectURL;
      URL.revokeObjectURL = realRevokeObjectURL;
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
