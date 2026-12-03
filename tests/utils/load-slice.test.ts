import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushMicrotasks } from '../helpers/async';

type LoadSliceModule = typeof import('../../src/utils/load-slice');

describe('runInLoadSlice', () => {
  let slice: LoadSliceModule;
  let clock: number;

  beforeEach(async () => {
    // A fresh module per test: the run's start is module state
    vi.resetModules();
    slice = await import('../../src/utils/load-slice');
    clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('runs work in the calling task while the run is under the slice', () => {
    let ran = false;
    void slice.runInLoadSlice(() => (ran = true));
    expect(ran).toBe(true);
  });

  it('holds work for a later task once the run passes the slice, measured as each piece is about to run', async () => {
    const ran: number[] = [];
    // Each piece advances the clock as a parse would, so the third call finds the run spent though no await came between the calls
    const parse = (id: number) => () => {
      ran.push(id);
      clock += slice.LOAD_SLICE_MS / 2;
    };
    const done = [1, 2, 3, 4].map((id) => slice.runInLoadSlice(parse(id)));
    await flushMicrotasks();
    expect(ran).toEqual([1, 2]);

    await Promise.all(done);
    expect(ran).toEqual([1, 2, 3, 4]);
  });

  it('starts a fresh run in the task a waiter resumes in, so work that follows it there does not wait again', async () => {
    const ran: string[] = [];
    const spendRun = () => (clock += slice.LOAD_SLICE_MS);
    void slice.runInLoadSlice(spendRun);
    // Another task starts a run of its own before the waiter's turn, and spends it too
    window.setTimeout(() => void slice.runInLoadSlice(spendRun), 0);
    const waiter = slice
      .runInLoadSlice(() => ran.push('waiter'))
      .then(() => slice.runInLoadSlice(() => ran.push('follow-up')));
    // Fires right after the waiter's task, ahead of any timer that task schedules
    const afterWaiterTask = new Promise<string[]>((resolve) =>
      window.setTimeout(() => resolve([...ran]), 0)
    );

    expect(await afterWaiterTask).toEqual(['waiter', 'follow-up']);
    await waiter;
  });

  it('returns what work returns', async () => {
    await expect(slice.runInLoadSlice(() => 'parsed')).resolves.toBe('parsed');
  });
});
