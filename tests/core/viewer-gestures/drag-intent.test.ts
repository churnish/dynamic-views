import { describe, it, expect } from 'vitest';

import {
  dismissChromeOpacity,
  dismissCommits,
  pinchCloseChromeOpacity,
  readOneFingerIntent,
  swipeOutcome,
} from '../../../src/core/viewer-gestures/drag-intent';

describe('readOneFingerIntent', () => {
  describe('at 1x', () => {
    const read = (dx: number, dy: number) =>
      readOneFingerIntent({ dx, dy, zoom: 1, panX: 0, reachX: 0 });

    it.each([
      ['20.5px across', 20.5, 0, 'swipe'],
      ['20px across', 20, 0, 'undecided'],
      ['30px leftward', -30, 0, 'swipe'],
      ['30px across and 11.9px down', 30, 11.9, 'swipe'],
      ['30px across and 12px down', 30, 12, 'undecided'],
      ['21px down', 0, 21, 'dismiss'],
      ['20px down', 0, 20, 'undecided'],
      ['30px down and 19.9px across', 19.9, 30, 'dismiss'],
      ['30px down and 20px across', 20, 30, 'undecided'],
      ['100px up', 0, -100, 'undecided'],
    ] as const)('reads a drag %s as %s', (_label, dx, dy, intent) => {
      expect(read(dx, dy)).toBe(intent);
    });

    it('swipes both ways whatever the pan, since there is none to run out of', () => {
      expect(
        readOneFingerIntent({ dx: 30, dy: 0, zoom: 1, panX: 40, reachX: 100 })
      ).toBe('swipe');
      expect(
        readOneFingerIntent({ dx: -30, dy: 0, zoom: 1, panX: 40, reachX: 100 })
      ).toBe('swipe');
    });
  });

  describe('zoomed', () => {
    const read = (dx: number, dy: number, panX: number) =>
      readOneFingerIntent({ dx, dy, zoom: 2, panX, reachX: 100 });

    it.each([
      ['rightward at the left edge', 30, 95, 'swipe'],
      ['leftward at the left edge', -30, 95, 'held'],
      ['leftward at the right edge', -30, -95, 'swipe'],
      ['rightward away from both edges', 30, 0, 'held'],
      ['leftward away from both edges', -30, 0, 'held'],
      ['rightward 10.5px short of the edge', 30, 89.5, 'held'],
      ['rightward 9.5px short of the edge', 30, 90.5, 'swipe'],
    ] as const)('reads a drag %s as %s', (_label, dx, panX, intent) => {
      expect(read(dx, 0, panX)).toBe(intent);
    });

    it('never dismisses', () => {
      expect(read(0, 100, 0)).toBe('undecided');
    });
  });
});

describe('swipeOutcome', () => {
  const width = 400;

  it.each([
    ['commits a fling however short', -20, -0.5, 1, 1],
    ['springs back a zoomed fling under a tenth of the width', -20, -0.5, 2, 0],
    ['commits a zoomed fling past a tenth of the width', -50, -0.5, 2, 1],
    ['commits a slow drag past a third of the width', 140, 0.1, 1, -1],
    ['springs back a slow drag short of a third of the width', 120, 0.1, 1, 0],
    ['follows a fling against the drag', -60, 0.5, 1, -1],
    ['springs back at exactly 0.4 px/ms', -20, -0.4, 1, 0],
  ] as const)('%s', (_label, dx, velocity, zoom, outcome) => {
    expect(swipeOutcome({ dx, velocity, zoom, width })).toBe(outcome);
  });
});

describe('dismissCommits', () => {
  const height = 400;

  it.each([
    ['a slow drag at a third of the height', 132, 0.1, false],
    ['a slow drag past a third of the height', 133, 0.1, true],
    ['a short drag at 0.41 px/ms', 40, 0.41, true],
    ['a short drag at 0.39 px/ms', 40, 0.39, false],
    ['a fast flick back up', 60, -1, false],
  ])('%s commits: %s', (_label, distance, downwardVelocity, commits) => {
    expect(dismissCommits({ distance, downwardVelocity, height })).toBe(
      commits
    );
  });
});

describe('dismissChromeOpacity', () => {
  // 60% of an 800px clone is 480px
  it.each([
    [0, 1],
    [240, 0.5],
    [600, 0.1],
  ])('fades the chrome at a %ipx drag-down to %d', (offset, opacity) => {
    expect(dismissChromeOpacity(offset, 800)).toBeCloseTo(opacity, 10);
  });
});

describe('pinchCloseChromeOpacity', () => {
  it.each([
    [1, 1],
    [0.65, 0.5],
    [0.3, 0.1],
    [0.1, 0.1],
  ])('fades the chrome at %fx to %f', (zoom, opacity) => {
    expect(pinchCloseChromeOpacity(zoom)).toBeCloseTo(opacity, 10);
  });
});
