/** Longest unbroken run of content loading in one task before the rest waits for a later one. A warm `cachedRead` resolves without leaving the microtask queue, so after a setting change empties the content caches, the reads every open view started at once resolve together, and their parsing otherwise runs as one long task: 70–135 ms for 70 notes of 20KB on desktop. */
export const LOAD_SLICE_MS = 8;

/** Start of the current run, or null once a zero-delay timer has fired since, which proves a new task has begun. One clock for every view and pool, since they all share the main thread. */
let sliceStart: number | null = null;

/** Run `work` at once while the current run is under `LOAD_SLICE_MS`, else in a later task. The check and the work run with no await between them: checked first and run after an await, the parses of reads that resolved together all pass the check before any of them runs. */
export async function runInLoadSlice<T>(work: () => T): Promise<T> {
  if (sliceStart !== null && performance.now() - sliceStart >= LOAD_SLICE_MS) {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    // This timer's task is a new one, so the run starts over here: measured from the old start, every waiter would wait again
    sliceStart = null;
  }
  if (sliceStart === null) {
    sliceStart = performance.now();
    window.setTimeout(() => (sliceStart = null), 0);
  }
  return work();
}
