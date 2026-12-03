/**
 * One pending cleanup job, run once the list has been still for a set time. Each toggle queues the cleanup its bars state needs, replacing any earlier one.
 */

export interface SettleSlot {
  /** Replaces the pending job and starts its wait. */
  queue(job: () => void): void;
  /** Restarts the wait, if a job is pending: every scroll step does. */
  rearm(): void;
  /** Stops the wait and keeps the job, for a pass that re-arms it later. */
  stopTimer(): void;
  clear(): void;
  has(): boolean;
}

export function createSettleSlot(delayMs: number): SettleSlot {
  let job: (() => void) | null = null;
  let timer: number | null = null;

  const stopTimer = (): void => {
    if (timer === null) return;
    window.clearTimeout(timer);
    timer = null;
  };

  const rearm = (): void => {
    stopTimer();
    if (!job) return;
    timer = window.setTimeout(() => {
      timer = null;
      const pending = job;
      job = null;
      pending?.();
    }, delayMs);
  };

  return {
    queue(next) {
      job = next;
      rearm();
    },
    rearm,
    stopTimer,
    clear() {
      stopTimer();
      job = null;
    },
    has: () => job !== null,
  };
}
