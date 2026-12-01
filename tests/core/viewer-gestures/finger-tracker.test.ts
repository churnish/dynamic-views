import { describe, it, expect } from 'vitest';

import {
  createFingerTracker,
  type FingerContact,
} from '../../../src/core/viewer-gestures/finger-tracker';

const finger = (
  identifier: number,
  clientX: number,
  clientY: number
): FingerContact => ({ identifier, clientX, clientY });

describe('createFingerTracker', () => {
  it('tracks one finger from its landing on', () => {
    const tracker = createFingerTracker();
    const landed = finger(1, 100, 100);

    expect(tracker.update([landed])).toEqual({
      primary: landed,
      secondary: null,
      primaryPrevious: null,
      secondaryPrevious: null,
    });

    const moved = finger(1, 120, 100);
    expect(tracker.update([moved])).toEqual({
      primary: moved,
      secondary: null,
      primaryPrevious: landed,
      secondaryPrevious: null,
    });
  });

  it('takes a second finger as new on its landing, and as continuing after', () => {
    const tracker = createFingerTracker();
    const first = finger(1, 100, 100);
    tracker.update([first]);

    const second = finger(2, 300, 100);
    const landing = tracker.update([first, second]);
    expect(landing.primaryPrevious).toBe(first);
    expect(landing.secondary).toBe(second);
    expect(landing.secondaryPrevious).toBeNull();

    const spread = [finger(1, 80, 100), finger(2, 320, 100)];
    const moving = tracker.update(spread);
    expect(moving.primaryPrevious).toBe(first);
    expect(moving.secondaryPrevious).toBe(second);
  });

  it('matches fingers by identifier, not list order', () => {
    const tracker = createFingerTracker();
    tracker.update([finger(1, 100, 100), finger(2, 300, 100)]);

    const swapped = tracker.update([finger(2, 310, 100), finger(1, 90, 100)]);

    expect(swapped.primary?.identifier).toBe(1);
    expect(swapped.secondary?.identifier).toBe(2);
  });

  it('promotes the second finger when the first lifts, carrying its last position', () => {
    const tracker = createFingerTracker();
    const second = finger(2, 300, 100);
    tracker.update([finger(1, 100, 100), second]);

    const left = finger(2, 300, 100);
    const lifted = tracker.update([left]);

    expect(lifted).toEqual({
      primary: left,
      secondary: null,
      primaryPrevious: second,
      secondaryPrevious: null,
    });
  });

  describe('three fingers down to two', () => {
    const first = finger(1, 100, 200);
    const second = finger(2, 300, 200);
    const third = finger(3, 100, 350);

    it('keeps both tracked fingers when the untracked third lifts', () => {
      const tracker = createFingerTracker();
      tracker.update([first, second]);
      tracker.update([first, second, third]);

      const dropped = tracker.update([first, second]);

      expect(dropped.primaryPrevious).toBe(first);
      expect(dropped.secondaryPrevious).toBe(second);
    });

    it('fills the slot of a lifted second finger with the third, as new', () => {
      const tracker = createFingerTracker();
      tracker.update([first, second]);
      tracker.update([first, second, third]);

      const dropped = tracker.update([first, third]);
      expect(dropped.primaryPrevious).toBe(first);
      expect(dropped.secondary).toBe(third);
      expect(dropped.secondaryPrevious).toBeNull();

      const next = tracker.update([first, third]);
      expect(next.secondaryPrevious).toBe(third);
    });

    it('promotes the second and pairs it with the third, as new, when the first lifts', () => {
      const tracker = createFingerTracker();
      tracker.update([first, second]);
      tracker.update([first, second, third]);

      const dropped = tracker.update([second, third]);
      expect(dropped.primary).toBe(second);
      expect(dropped.primaryPrevious).toBe(second);
      expect(dropped.secondary).toBe(third);
      expect(dropped.secondaryPrevious).toBeNull();

      const next = tracker.update([second, third]);
      expect(next.primaryPrevious).toBe(second);
      expect(next.secondaryPrevious).toBe(third);
    });
  });

  it('tells coincident fingers apart by identifier', () => {
    const tracker = createFingerTracker();
    tracker.update([finger(1, 200, 200)]);
    tracker.update([finger(1, 200, 200), finger(2, 200, 200)]);

    const parted = tracker.update([finger(1, 150, 200), finger(2, 250, 200)]);

    expect(parted.primary).toEqual(finger(1, 150, 200));
    expect(parted.secondary).toEqual(finger(2, 250, 200));
    expect(parted.primaryPrevious).toEqual(finger(1, 200, 200));
    expect(parted.secondaryPrevious).toEqual(finger(2, 200, 200));
  });

  it('empties both slots once every finger lifts, so the next finger is new', () => {
    const tracker = createFingerTracker();
    tracker.update([finger(1, 100, 100), finger(2, 300, 100)]);

    expect(tracker.update([])).toEqual({
      primary: null,
      secondary: null,
      primaryPrevious: null,
      secondaryPrevious: null,
    });
    expect(tracker.update([finger(1, 100, 100)]).primaryPrevious).toBeNull();
  });
});
