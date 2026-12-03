import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createSettleSlot } from '../../../src/bases/full-screen/settle-slot';

const DELAY = 500;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('settle slot', () => {
  it('runs a queued job once the delay has passed, and only once', () => {
    const slot = createSettleSlot(DELAY);
    const job = vi.fn();
    slot.queue(job);

    vi.advanceTimersByTime(DELAY - 1);
    expect(job).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(job).toHaveBeenCalledOnce();
    expect(slot.has()).toBe(false);

    slot.rearm();
    vi.advanceTimersByTime(DELAY * 2);
    expect(job).toHaveBeenCalledOnce();
  });

  it('replaces the pending job on queue', () => {
    const slot = createSettleSlot(DELAY);
    const first = vi.fn();
    const second = vi.fn();
    slot.queue(first);
    slot.queue(second);

    vi.advanceTimersByTime(DELAY);

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  it('restarts the wait on rearm', () => {
    const slot = createSettleSlot(DELAY);
    const job = vi.fn();
    slot.queue(job);
    vi.advanceTimersByTime(DELAY - 100);

    slot.rearm();
    vi.advanceTimersByTime(DELAY - 1);
    expect(job).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(job).toHaveBeenCalledOnce();
  });

  it('arms nothing on rearm with no job pending', () => {
    const slot = createSettleSlot(DELAY);

    slot.rearm();

    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the job through stopTimer, for a later rearm to run', () => {
    const slot = createSettleSlot(DELAY);
    const job = vi.fn();
    slot.queue(job);

    slot.stopTimer();
    vi.advanceTimersByTime(DELAY * 2);
    expect(job).not.toHaveBeenCalled();
    expect(slot.has()).toBe(true);

    slot.rearm();
    vi.advanceTimersByTime(DELAY);
    expect(job).toHaveBeenCalledOnce();
  });

  it('drops the job and its wait on clear', () => {
    const slot = createSettleSlot(DELAY);
    const job = vi.fn();
    slot.queue(job);

    slot.clear();
    slot.rearm();
    vi.advanceTimersByTime(DELAY * 2);

    expect(job).not.toHaveBeenCalled();
    expect(slot.has()).toBe(false);
  });

  it('keeps a job the running job queues', () => {
    const slot = createSettleSlot(DELAY);
    const next = vi.fn();
    slot.queue(() => slot.queue(next));

    vi.advanceTimersByTime(DELAY * 2);

    expect(next).toHaveBeenCalledOnce();
  });
});
