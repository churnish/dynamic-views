import {
  computeBatchRanges,
  type BatchGroupInput,
} from '../../src/bases/batch-slicing';

describe('computeBatchRanges', () => {
  const group = (
    key: string | undefined,
    count: number,
    collapsed = false
  ): BatchGroupInput => ({ key, count, collapsed });

  it('should slice a window that starts and ends inside the same group (partial-group boundary)', () => {
    // Group A fully rendered; window [5, 8) covers only part of group B
    const ranges = computeBatchRanges([group('a', 5), group('b', 10)], 5, 8);

    expect(ranges).toEqual([
      { key: 'a', start: 5, end: 5 },
      { key: 'b', start: 0, end: 3 },
    ]);
  });

  it('should split a window that crosses a group boundary', () => {
    // Window [3, 7): last 2 entries of A plus first 2 of B
    const ranges = computeBatchRanges([group('a', 5), group('b', 10)], 3, 7);

    expect(ranges).toEqual([
      { key: 'a', start: 3, end: 5 },
      { key: 'b', start: 0, end: 2 },
    ]);
  });

  it('should skip a collapsed middle group without advancing the flat window', () => {
    // B is collapsed: A's 5 entries are flat [0, 5), C's flat [5, 13)
    const ranges = computeBatchRanges(
      [group('a', 5), group('b', 4, true), group('c', 8)],
      5,
      10
    );

    expect(ranges).toEqual([
      { key: 'a', start: 5, end: 5 },
      { key: 'b', start: 0, end: 0 },
      { key: 'c', start: 0, end: 5 },
    ]);
  });

  it('should resume appending after an expand raised prevCount past earlier groups (expand-then-append shape)', () => {
    // A (5) and B (4) fully rendered after B's expand; append window extends C
    const ranges = computeBatchRanges(
      [group('a', 5), group('b', 4), group('c', 8)],
      9,
      14
    );

    expect(ranges).toEqual([
      { key: 'a', start: 5, end: 5 },
      { key: 'b', start: 4, end: 4 },
      { key: 'c', start: 0, end: 5 },
    ]);
  });

  it('should return all-empty ranges when prevCount equals currCount', () => {
    const ranges = computeBatchRanges([group('a', 5), group('b', 3)], 5, 5);

    expect(ranges).toEqual([
      { key: 'a', start: 5, end: 5 },
      { key: 'b', start: 0, end: 0 },
    ]);
    expect(ranges.every((r) => r.start === r.end)).toBe(true);
  });

  it('should handle boundaries exactly at group edges', () => {
    // Window [5, 8) is exactly group B — neighbors get empty ranges
    const ranges = computeBatchRanges(
      [group('a', 5), group('b', 3), group('c', 4)],
      5,
      8
    );

    expect(ranges).toEqual([
      { key: 'a', start: 5, end: 5 },
      { key: 'b', start: 0, end: 3 },
      { key: 'c', start: 0, end: 0 },
    ]);
  });

  it('should clamp a window that extends beyond the data', () => {
    const ranges = computeBatchRanges([group('a', 3)], 0, 10);

    expect(ranges).toEqual([{ key: 'a', start: 0, end: 3 }]);
  });

  it('should emit one range per group aligned by index, including undefined keys', () => {
    // Ungrouped mode uses a single undefined-keyed group
    const ranges = computeBatchRanges([group(undefined, 6)], 2, 4);

    expect(ranges).toEqual([{ key: undefined, start: 2, end: 4 }]);
  });
});
