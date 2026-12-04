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
    expect(landing.primaryPrevious).toEqual(first);
    expect(landing.secondary).toBe(second);
    expect(landing.secondaryPrevious).toBeNull();

    const spread = [finger(1, 80, 100), finger(2, 320, 100)];
    const moving = tracker.update(spread);
    expect(moving.primaryPrevious).toEqual(first);
    expect(moving.secondaryPrevious).toEqual(second);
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

      expect(dropped.primaryPrevious).toEqual(first);
      expect(dropped.secondaryPrevious).toEqual(second);
    });

    it('fills the slot of a lifted second finger with the third, as new', () => {
      const tracker = createFingerTracker();
      tracker.update([first, second]);
      tracker.update([first, second, third]);

      const dropped = tracker.update([first, third]);
      expect(dropped.primaryPrevious).toEqual(first);
      expect(dropped.secondary).toBe(third);
      expect(dropped.secondaryPrevious).toBeNull();

      const next = tracker.update([first, third]);
      expect(next.secondaryPrevious).toEqual(third);
    });

    it('promotes the second and pairs it with the third, as new, when the first lifts', () => {
      const tracker = createFingerTracker();
      tracker.update([first, second]);
      tracker.update([first, second, third]);

      const dropped = tracker.update([second, third]);
      expect(dropped.primary).toBe(second);
      expect(dropped.primaryPrevious).toEqual(second);
      expect(dropped.secondary).toBe(third);
      expect(dropped.secondaryPrevious).toBeNull();

      const next = tracker.update([second, third]);
      expect(next.primaryPrevious).toEqual(second);
      expect(next.secondaryPrevious).toEqual(third);
    });
  });

  // A browser reusing one `Touch` object across events would move a held reference along with the finger, leaving no previous position to move from
  it('keeps each previous position as it was when taken, whatever later happens to the object it came from', () => {
    const tracker = createFingerTracker();
    const first = { identifier: 1, clientX: 100, clientY: 100 };
    const second = { identifier: 2, clientX: 300, clientY: 100 };
    tracker.update([first, second]);

    first.clientX = 80;
    second.clientX = 320;
    const moved = tracker.update([first, second]);

    expect(moved.primaryPrevious).toEqual(finger(1, 100, 100));
    expect(moved.secondaryPrevious).toEqual(finger(2, 300, 100));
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
