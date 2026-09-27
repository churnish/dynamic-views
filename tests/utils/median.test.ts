import { describe, it, expect } from 'vitest';
import { median } from '../../src/utils/median';

describe('median', () => {
  it('is 0 for no values', () => {
    expect(median([])).toBe(0);
  });

  it('is the middle value of an odd count, whatever the input order', () => {
    expect(median([30, 10, 20])).toBe(20);
  });

  it('is the mean of the two middle values of an even count', () => {
    expect(median([40, 10, 30, 20])).toBe(25);
  });

  // Callers pass a layout's live heights array, whose order is the card order
  it('leaves the input in its own order', () => {
    const heights = [30, 10, 20];

    median(heights);

    expect(heights).toEqual([30, 10, 20]);
  });
});
