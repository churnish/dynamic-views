/** A `requestAnimationFrame` queue the test flushes itself, shared by the image viewer and image loader suites — a module of its own so neither suite's fixtures is the other's dependency. */

/** A manually flushed `requestAnimationFrame` queue on `window`. */
export interface FakeRaf {
  /** Runs every frame queued so far, all with the same timestamp. */
  flush: (now?: number) => void;
  /** How many frames are queued. */
  pending: () => number;
  /** Puts back the `requestAnimationFrame` and `cancelAnimationFrame` the queue replaced. */
  restore: () => void;
}

/** Replaces `requestAnimationFrame` with a queue the test flushes itself rather than with `vi.useFakeTimers()`: letting the test decide exactly when a frame runs is what makes a mid-tween state — a partial opacity, a still-running slide, the open's two frames one at a time — reachable at all. */
export function installFakeRaf(): FakeRaf {
  const rafBefore = window.requestAnimationFrame;
  const cancelRafBefore = window.cancelAnimationFrame;
  let nextId = 1;
  const callbacks = new Map<number, FrameRequestCallback>();
  window.requestAnimationFrame = (cb: FrameRequestCallback): number => {
    const id = nextId++;
    callbacks.set(id, cb);
    return id;
  };
  window.cancelAnimationFrame = (handle: number): void => {
    callbacks.delete(handle);
  };
  return {
    flush(now = 0) {
      const queued = Array.from(callbacks.values());
      callbacks.clear();
      for (const cb of queued) cb(now);
    },
    pending: () => callbacks.size,
    restore: () => {
      window.requestAnimationFrame = rafBefore;
      window.cancelAnimationFrame = cancelRafBefore;
    },
  };
}
