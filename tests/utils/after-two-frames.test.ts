import { vi } from 'vitest';
import { afterTwoFrames } from '../../src/utils/after-two-frames';

/** A window whose frames the test runs one at a time, so each frame's step can be checked apart. */
function frameWindow(): { win: Window; runFrame: () => void } {
  let queued: FrameRequestCallback[] = [];
  const win = {
    requestAnimationFrame: (cb: FrameRequestCallback): number => {
      queued.push(cb);
      return queued.length;
    },
  } as unknown as Window;
  return {
    win,
    runFrame: () => {
      const frame = queued;
      queued = [];
      for (const cb of frame) cb(0);
    },
  };
}

describe('afterTwoFrames', () => {
  it('runs the work on the second frame, not the first', () => {
    const { win, runFrame } = frameWindow();
    const fn = vi.fn();

    afterTwoFrames(win, fn);
    runFrame();
    expect(fn).not.toHaveBeenCalled();
    runFrame();

    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('stands down, once, when the work goes stale before the first frame', () => {
    const { win, runFrame } = frameWindow();
    const fn = vi.fn();
    const onStale = vi.fn();

    afterTwoFrames(win, fn, { isStale: () => true, onStale });
    runFrame();
    runFrame();

    expect(fn).not.toHaveBeenCalled();
    expect(onStale).toHaveBeenCalledTimes(1);
  });

  // The guard reruns in the second frame, since what the work touches can go away between the two
  it('stands down, once, when the work goes stale between the frames', () => {
    const { win, runFrame } = frameWindow();
    const fn = vi.fn();
    const onStale = vi.fn();
    let stale = false;

    afterTwoFrames(win, fn, { isStale: () => stale, onStale });
    runFrame();
    stale = true;
    runFrame();

    expect(fn).not.toHaveBeenCalled();
    expect(onStale).toHaveBeenCalledTimes(1);
  });

  it('runs no stand-down hook when the work stays live', () => {
    const { win, runFrame } = frameWindow();
    const fn = vi.fn();
    const onStale = vi.fn();

    afterTwoFrames(win, fn, { isStale: () => false, onStale });
    runFrame();
    runFrame();

    expect(fn).toHaveBeenCalledTimes(1);
    expect(onStale).not.toHaveBeenCalled();
  });
});
