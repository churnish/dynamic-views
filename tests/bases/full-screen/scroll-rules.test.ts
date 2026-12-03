import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  createScrollRules,
  type ScrollRules,
  type ScrollStepInput,
} from '../../../src/bases/full-screen/scroll-rules';

// Clear of the 50px top zone and of the 151px iOS floor
const MID_LIST = 1000;

let rules: ScrollRules;
let top: number;
let now: number;

beforeEach(() => {
  rules = createScrollRules();
  top = MID_LIST;
  now = 10_000;
  rules.syncTop(top);
});

/** One step of `dy` px, `dt` ms after the previous one, on Android unless the overrides say otherwise. */
function stepBy(
  dy: number,
  dt = 16,
  overrides: Partial<ScrollStepInput> = {}
): ReturnType<ScrollRules['step']> {
  top += dy;
  now += dt;
  return rules.step({
    top,
    now,
    hidden: false,
    isAndroid: true,
    hideFloor: 0,
    keyboardUp: () => false,
    ...overrides,
  });
}

describe('scroll rules', () => {
  it('reports each step’s movement from the previous position', () => {
    expect(stepBy(7).delta).toBe(7);
    expect(stepBy(-3).delta).toBe(-3);
  });

  it('hides once the run down passes 30px, not at 30', () => {
    expect(stepBy(15).action).toBeNull();
    expect(stepBy(15).action).toBeNull();
    expect(stepBy(1).action).toBe('hide');
  });

  it('shows once the run up passes 20px, not at 20', () => {
    const hidden = { hidden: true };
    expect(stepBy(-10, 16, hidden).action).toBeNull();
    expect(stepBy(-10, 16, hidden).action).toBeNull();
    expect(stepBy(-1, 16, hidden).action).toBe('show');
  });

  it('starts the run over when the direction reverses', () => {
    stepBy(25);
    stepBy(-1);
    expect(stepBy(30).action).toBeNull();
    expect(stepBy(1).action).toBe('hide');
  });

  it('starts the run over after a toggle', () => {
    stepBy(31);
    rules.noteToggle(now);
    now += 300;
    expect(stepBy(30, 0).action).toBeNull();
  });

  it('ignores every step within 300ms of a toggle and drops the run on each', () => {
    rules.noteToggle(now);
    expect(stepBy(40, 299).action).toBeNull();
    expect(stepBy(30, 1).action).toBeNull();
    expect(stepBy(1).action).toBe('hide');
  });

  it('reports the movement of a step within the cooldown', () => {
    rules.noteToggle(now);
    expect(stepBy(12, 100).delta).toBe(12);
  });

  it('starts the run over on resetRun', () => {
    stepBy(25);
    rules.resetRun();
    expect(stepBy(10).action).toBeNull();
  });

  it('takes a synced position as the previous one without judging it', () => {
    rules.syncTop(MID_LIST + 500);
    top = MID_LIST + 500;
    expect(stepBy(5).delta).toBe(5);
  });

  it('takes the first step after resyncOnNextStep as the position alone', () => {
    rules.resyncOnNextStep();
    top = 0;
    rules.syncTop(0);

    const resynced = stepBy(MID_LIST);
    expect(resynced).toEqual({ action: null, delta: 0 });
    expect(stepBy(5).delta).toBe(5);
    expect(stepBy(26).action).toBe('hide');
  });

  describe('soft keyboard', () => {
    it('refuses a hide while the keyboard is up, and drops the run', () => {
      const keyboardUp = { keyboardUp: () => true };
      stepBy(20, 16, keyboardUp);
      expect(stepBy(11, 16, keyboardUp).action).toBeNull();
      expect(stepBy(30).action).toBeNull();
      expect(stepBy(1).action).toBe('hide');
    });

    it('asks only when a hide would fire', () => {
      const keyboardUp = vi.fn(() => false);
      stepBy(30, 16, { keyboardUp });
      stepBy(-5, 16, { keyboardUp, hidden: true });
      expect(keyboardUp).not.toHaveBeenCalled();

      stepBy(31, 16, { keyboardUp });
      expect(keyboardUp).toHaveBeenCalledOnce();
    });
  });

  describe('top zone', () => {
    it.each([
      { label: 'a step up', dy: -1 },
      { label: 'a still step', dy: 0 },
    ])('shows on $label that lands at 50 while hidden', ({ dy }) => {
      top = 50 - dy;
      rules.syncTop(top);
      expect(stepBy(dy, 16, { hidden: true }).action).toBe('show');
    });

    it('does nothing on a step down into the zone while hidden', () => {
      top = 40;
      rules.syncTop(top);
      expect(stepBy(5, 16, { hidden: true }).action).toBeNull();
    });

    it('does nothing at 51', () => {
      top = 52;
      rules.syncTop(top);
      expect(stepBy(-1, 16, { hidden: true }).action).toBeNull();
    });

    it('never hides inside the zone', () => {
      top = 0;
      rules.syncTop(top);
      expect(stepBy(40).action).toBeNull();
    });

    it('widens to the floor on iOS while hidden and the run is up', () => {
      const ios = { hidden: true, isAndroid: false, hideFloor: 151 };
      top = 165;
      rules.syncTop(top);
      expect(stepBy(-10, 100, ios).action).toBeNull();
      expect(stepBy(-4, 100, ios).action).toBe('show');
    });

    it('stays at 50 on Android while hidden and the run is up', () => {
      top = 165;
      rules.syncTop(top);
      expect(stepBy(-10, 100, { hidden: true }).action).toBeNull();
      expect(stepBy(-4, 100, { hidden: true }).action).toBeNull();
    });
  });

  describe('iOS hold', () => {
    const ios = { isAndroid: false, hideFloor: 151 };

    it('holds a toggle 79ms after the last direction change, keeping the run', () => {
      stepBy(-5, 100, ios);
      stepBy(10, 100, ios);
      expect(stepBy(21, 79, ios).action).toBeNull();
      expect(stepBy(1, 1, ios).action).toBe('hide');
    });

    it('toggles 80ms after the last direction change', () => {
      stepBy(-5, 100, ios);
      stepBy(10, 100, ios);
      expect(stepBy(21, 80, ios).action).toBe('hide');
    });

    it('does not hold on Android', () => {
      stepBy(-5, 100);
      expect(stepBy(31, 1).action).toBe('hide');
    });
  });

  describe('hide floor', () => {
    it('refuses a hide that leaves the list below the floor, and drops the run', () => {
      top = 119;
      rules.syncTop(top);
      expect(stepBy(31, 100, { hideFloor: 151 }).action).toBeNull();
      expect(stepBy(29, 100, { hideFloor: 151 }).action).toBeNull();
    });

    it('hides at the floor', () => {
      top = 120;
      rules.syncTop(top);
      expect(stepBy(31, 100, { hideFloor: 151 }).action).toBe('hide');
    });

    it('refuses every hide with an infinite floor', () => {
      expect(stepBy(100, 100, { hideFloor: Infinity }).action).toBeNull();
    });
  });
});
