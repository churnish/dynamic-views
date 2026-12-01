import { describe, it, expect } from 'vitest';

import { createTapPairDetector } from '../../../src/core/viewer-gestures/tap-pairs';

const tap = (x: number, y: number, time: number, wobble = 0) => ({
  x,
  y,
  time,
  wobble,
});

describe('createTapPairDetector', () => {
  it('waits for a partner on the first tap', () => {
    const pairs = createTapPairDetector();

    expect(pairs.release(tap(500, 400, 1000))).toBe(false);
  });

  it.each([
    ['released 299ms apart pair', 299, 0, true],
    ['released 300ms apart do not', 300, 0, false],
    ['released 39px apart pair', 100, 39, true],
    ['released 40px apart do not', 100, 40, false],
  ])('two taps %s', (_label, gapMs, apartPx, pairs) => {
    const detector = createTapPairDetector();
    detector.release(tap(500, 400, 1000));

    expect(detector.release(tap(500 + apartPx, 400, 1000 + gapMs))).toBe(pairs);
  });

  it('measures the spread as a straight line', () => {
    const detector = createTapPairDetector();
    detector.release(tap(500, 400, 1000));

    // 30 across and 30 down is 42.4px apart
    expect(detector.release(tap(530, 430, 1100))).toBe(false);
  });

  it.each([
    ['9px pairs', 9, true],
    ['10px does not', 10, false],
  ])('a second tap wobbling %s', (_label, wobble, pairs) => {
    const detector = createTapPairDetector();
    detector.release(tap(500, 400, 1000));

    expect(detector.release(tap(500, 400, 1100, wobble))).toBe(pairs);
  });

  it('lets a tap that wobbled too far leave the tap before it waiting', () => {
    const detector = createTapPairDetector();
    detector.release(tap(500, 400, 1000));
    detector.release(tap(500, 400, 1050, 12));

    expect(detector.release(tap(500, 400, 1100))).toBe(true);
  });

  it('starts a fresh pair with a third tap rather than chaining', () => {
    const detector = createTapPairDetector();
    detector.release(tap(500, 400, 1000));
    expect(detector.release(tap(500, 400, 1100))).toBe(true);

    expect(detector.release(tap(500, 400, 1200))).toBe(false);
    expect(detector.release(tap(500, 400, 1300))).toBe(true);
  });

  it('drops the waiting tap on forget', () => {
    const detector = createTapPairDetector();
    detector.release(tap(500, 400, 1000));
    detector.forget();

    expect(detector.release(tap(500, 400, 1100))).toBe(false);
  });
});
