/** Async fixtures any suite can share. */

/**
 * Let `hops` microtasks run, one per await. Microtasks only, so it also advances a promise chain under fake timers.
 *
 * The default is enough for a status probe to answer, and for the display path waiting on it to follow.
 */
export async function flushMicrotasks(hops = 50): Promise<void> {
  for (let i = 0; i < hops; i++) await Promise.resolve();
}

/** A promise the test settles, with the two functions that settle it. */
export interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

/** A promise the test settles, standing in for one in-flight request, load, read or prompt. */
export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
