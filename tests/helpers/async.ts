/** Async fixtures any suite can share. */

/**
 * Let `hops` microtasks run, one per await. Microtasks only, so it also advances a promise chain under fake timers.
 *
 * The default is enough for a status probe to answer, and for the display path waiting on it to follow.
 */
export async function flushMicrotasks(hops = 50): Promise<void> {
  for (let i = 0; i < hops; i++) await Promise.resolve();
}
