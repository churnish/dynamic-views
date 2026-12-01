import { describe, it, expect } from 'vitest';

import {
  blendVelocity,
  canLaunchCoast,
  coastFrame,
  exitDuration,
  hasCoastSettled,
  viewerCurve,
} from '../../../src/core/viewer-gestures/motion';

describe('blendVelocity', () => {
  it('weighs the new sample and the running average equally', () => {
    // 20px in 20ms reads 1 px/ms, blended half and half with 0.5
    expect(blendVelocity(0.5, 20, 20)).toBe(0.75);
  });

  it('halves the average when the newest move covers nothing', () => {
    expect(blendVelocity(0.8, 0, 16)).toBe(0.4);
  });

  it('keeps the average when no time has passed', () => {
    expect(blendVelocity(0.6, 30, 0)).toBe(0.6);
  });
});

describe('coastFrame', () => {
  it('moves by the speed first, then decays it by half per 200ms', () => {
    const next = coastFrame({ position: 10, velocity: 1 }, 16);

    expect(next.position).toBe(26);
    expect(next.velocity).toBeCloseTo(Math.pow(0.5, 16 / 200), 12);
  });

  it('halves the speed over a whole half-life', () => {
    expect(coastFrame({ position: 0, velocity: 0.8 }, 200).velocity).toBe(0.4);
  });
});

describe('canLaunchCoast', () => {
  it.each([
    [0.03, 0, true],
    [0.0299, 0, false],
    [0, -0.031, true],
    // 0.025 on each axis is 0.0354 along the diagonal
    [0.025, 0.025, true],
  ])('a release at (%d, %d) px/ms coasts: %s', (vx, vy, coasts) => {
    expect(canLaunchCoast(vx, vy)).toBe(coasts);
  });
});

describe('hasCoastSettled', () => {
  it.each([
    [0.1 / 16 - 1e-6, 0, true],
    [0.1 / 16, 0, false],
    [0.005, 0.005, false],
  ])('a coast at (%d, %d) px/ms has settled: %s', (vx, vy, settled) => {
    expect(hasCoastSettled(vx, vy)).toBe(settled);
  });
});

describe('exitDuration', () => {
  it('runs the full length from a standstill', () => {
    expect(exitDuration(0, 450)).toBe(300);
  });

  it('floors an exit the finger already finished', () => {
    expect(exitDuration(450, 450)).toBe(80);
  });

  it('shortens with the distance already covered', () => {
    expect(exitDuration(225, 450)).toBe(150);
  });

  it('reads a leftward offset by its size', () => {
    expect(exitDuration(-225, 450)).toBe(150);
  });

  // A 411px-wide media box: the swipe exit spans 461px
  it.each([
    [150, 202],
    [300, 105],
    [440, 80],
  ])('a swipe released %ipx out exits over %ims', (offset, durationMs) => {
    expect(exitDuration(offset, 461)).toBe(durationMs);
  });
});

describe('viewerCurve', () => {
  /** The curve solved to full precision, independently of the stepped solver. */
  function exactCurve(progress: number): number {
    const coordinate = (t: number, first: number, second: number) =>
      3 * (1 - t) ** 2 * t * first + 3 * (1 - t) * t ** 2 * second + t ** 3;
    let low = 0;
    let high = 1;
    for (let step = 0; step < 60; step++) {
      const mid = (low + high) / 2;
      if (coordinate(mid, 0.4, 0.22) < progress) low = mid;
      else high = mid;
    }
    return coordinate((low + high) / 2, 0, 1);
  }

  it('pins both ends', () => {
    expect(viewerCurve(0)).toBe(0);
    expect(viewerCurve(1)).toBe(1);
  });

  it('clamps progress outside a run', () => {
    expect(viewerCurve(-0.5)).toBe(0);
    expect(viewerCurve(1.5)).toBe(1);
  });

  it.each([0.1, 0.25, 0.5, 0.75, 0.9])(
    'follows cubic-bezier(0.4, 0, 0.22, 1) at %d',
    (progress) => {
      expect(viewerCurve(progress)).toBeCloseTo(exactCurve(progress), 3);
    }
  );

  it('never runs backward', () => {
    let previous = 0;
    for (let progress = 0.01; progress < 1; progress += 0.01) {
      const eased = viewerCurve(progress);
      expect(eased).toBeGreaterThanOrEqual(previous);
      previous = eased;
    }
  });
});
