import { describe, it, expect } from 'vitest';

import { isTouchSynthesizedMouseEvent } from '../../../src/core/viewer-gestures/input-census';

describe('isTouchSynthesizedMouseEvent', () => {
  it('a touch still down counts as synthesized', () => {
    expect(isTouchSynthesizedMouseEvent(1, Infinity)).toBe(true);
  });

  it('a touch that ended 399ms ago still counts as synthesized', () => {
    expect(isTouchSynthesizedMouseEvent(0, 399)).toBe(true);
  });

  it('a touch that ended 400ms ago no longer counts as synthesized', () => {
    expect(isTouchSynthesizedMouseEvent(0, 400)).toBe(false);
  });
});
