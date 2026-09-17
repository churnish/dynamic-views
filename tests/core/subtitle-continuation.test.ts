import { describe, expect, it } from 'vitest';

import {
  selectTailRight,
  type LineRect,
} from '../../src/core/subtitle-continuation';

/** A line box at `top`, one line height tall, ending at `right`. */
const line = (top: number, right: number, left = 0): LineRect => ({
  top,
  bottom: top + 19.5,
  right,
  width: right - left,
});

describe('selectTailRight', () => {
  const boxBottom = 39;

  it('returns the only line of a single-line title', () => {
    expect(selectTailRight([line(0, 85)], 19.5)).toEqual({
      right: 85,
      dropped: false,
    });
  });

  it('returns the lower line of a two-line title', () => {
    const result = selectTailRight([line(0, 260), line(19.5, 60)], boxBottom);
    expect(result).toEqual({ right: 60, dropped: false });
  });

  it('ignores a badge rect sitting a pixel above the text line', () => {
    // A float or vertical-align: top badge rounds to its own group; the text's
    // group has the larger top and must win.
    const result = selectTailRight(
      [{ top: 18.6, bottom: 34, right: 300, width: 14 }, line(19.5, 60)],
      boxBottom
    );
    expect(result?.right).toBe(60);
  });

  it('picks the largest top, not the last rect in document order', () => {
    const result = selectTailRight([line(19.5, 60), line(0, 260)], boxBottom);
    expect(result?.right).toBe(60);
  });

  it('drops lines the clamp hid and reports it', () => {
    const result = selectTailRight(
      [line(0, 260), line(19.5, 223.48), line(39, 140)],
      boxBottom
    );
    expect(result).toEqual({ right: 223.48, dropped: true });
  });

  it('takes the max right of a line split into several rects', () => {
    // A trailing extension-suffix span splits its line; the line ends at the
    // rightmost fragment, which is not necessarily the last one listed.
    const result = selectTailRight(
      [line(19.5, 110.1), line(19.5, 96, 60)],
      boxBottom
    );
    expect(result?.right).toBe(110.1);
  });

  it('skips zero-width rects', () => {
    const result = selectTailRight(
      [line(19.5, 60), { top: 19.5, bottom: 39, right: 999, width: 0 }],
      boxBottom
    );
    expect(result?.right).toBe(60);
  });

  it('returns null when every rect is below the box', () => {
    expect(selectTailRight([line(39, 140), line(58.5, 90)], 19.5)).toBeNull();
  });

  it('returns null for no rects at all', () => {
    expect(selectTailRight([], boxBottom)).toBeNull();
  });
});
