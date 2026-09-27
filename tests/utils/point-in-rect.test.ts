import { pointInRect } from '../../src/utils/point-in-rect';

const RECT = { left: 10, top: 20, right: 110, bottom: 70 };

describe('pointInRect', () => {
  it('holds a point strictly inside', () => {
    expect(pointInRect(50, 40, RECT)).toBe(true);
  });

  it.each([
    [10, 40],
    [110, 40],
    [50, 20],
    [50, 70],
  ])('holds a point on an edge (%d, %d)', (x, y) => {
    expect(pointInRect(x, y, RECT)).toBe(true);
  });

  it.each([
    [9.5, 40],
    [110.5, 40],
    [50, 19.5],
    [50, 70.5],
  ])('rejects a point just outside (%d, %d)', (x, y) => {
    expect(pointInRect(x, y, RECT)).toBe(false);
  });
});
