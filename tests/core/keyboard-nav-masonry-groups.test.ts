import { describe, expect, it } from 'vitest';
import {
  makeGridRects,
  makeMasonryRects,
  pressArrow,
} from '../helpers/virtual-card-rects';

/**
 * Masonry restarts every group's columns at 0, so a group with fewer cards
 * than columns only fills the leftmost ones. A strict same-column vertical
 * search, and the plain nearest-with-overlap horizontal search Grid uses,
 * both jump straight past such a group to a later one that happens to reach
 * the pressed column — these cover the group-by-group walk Masonry uses in
 * their place, and confirm Grid and a group-less Masonry view are untouched
 * by it.
 *
 * `group` is set directly on each rect, as Masonry's getVirtualRects numbers
 * its groups, rather than derived from DOM structure the test does not
 * otherwise need.
 */

describe('vertical navigation across a group boundary in Masonry', () => {
  it("goes down into the next group's nearest column when it lacks the pressed column, without reaching a further group", () => {
    const masonry = makeMasonryRects([
      { x: 0, y: 0, group: 0 },
      { x: 100, y: 0, group: 0 },
      { x: 200, y: 0, group: 0 },
      { x: 300, y: 0, group: 0 },
      { x: 400, y: 0, group: 0 }, // current: group 0, column 400
      { x: 0, y: 100, group: 1 },
      { x: 100, y: 100, group: 1 }, // group 1's only column near 400
      { x: 0, y: 200, group: 2 },
      { x: 100, y: 200, group: 2 },
      { x: 200, y: 200, group: 2 },
      { x: 300, y: 200, group: 2 },
      { x: 400, y: 200, group: 2 }, // has column 400 — must NOT be reached
    ]);
    expect(pressArrow('ArrowDown', masonry, 4)).toBe(6);
  });

  it("goes up into the previous group's nearest column when it lacks the pressed column, landing on that column's bottommost card", () => {
    const masonry = makeMasonryRects([
      { x: 0, y: 0, group: 0 },
      { x: 100, y: 0, group: 0 },
      { x: 200, y: 0, group: 0 },
      { x: 300, y: 0, group: 0 },
      { x: 400, y: 0, group: 0 }, // has column 400 — must NOT be reached
      { x: 100, y: 100, h: 50, group: 1 }, // topmost of group 1's column 100
      { x: 100, y: 160, h: 50, group: 1 }, // bottommost — the target
      { x: 0, y: 300, group: 2 },
      { x: 100, y: 300, group: 2 },
      { x: 200, y: 300, group: 2 },
      { x: 300, y: 300, group: 2 },
      { x: 400, y: 300, group: 2 }, // current: group 2, column 400
    ]);
    expect(pressArrow('ArrowUp', masonry, 11)).toBe(6);
  });

  it('stays within the group when a same-column card is still ahead in it', () => {
    const masonry = makeMasonryRects([
      { x: 0, y: 0, group: 0 },
      { x: 0, y: 100, group: 0 }, // same column, still in group 0
      { x: 0, y: 200, group: 1 }, // must not be reached
    ]);
    expect(pressArrow('ArrowDown', masonry, 0)).toBe(1);
  });

  it('does not move past the last group', () => {
    const masonry = makeMasonryRects([
      { x: 0, y: 0, group: 0 },
      { x: 0, y: 100, group: 1 }, // current, in the final group
    ]);
    expect(pressArrow('ArrowDown', masonry, 1)).toBeNull();
  });
});

describe('vertical navigation into a group that has the pressed column', () => {
  it('goes down into the same column, landing on its topmost card', () => {
    const masonry = makeMasonryRects([
      { x: 0, y: 0, group: 0 },
      { x: 100, y: 0, group: 0 }, // current
      { x: 200, y: 0, group: 0 },
      { x: 0, y: 100, group: 1 },
      { x: 100, y: 100, h: 50, group: 1 }, // topmost — the target
      { x: 100, y: 160, h: 50, group: 1 }, // bottommost of the same column
      { x: 200, y: 100, group: 1 },
    ]);
    expect(pressArrow('ArrowDown', masonry, 1)).toBe(4);
  });

  it('goes up into the same column, landing on its bottommost card', () => {
    const masonry = makeMasonryRects([
      { x: 0, y: 0, group: 0 },
      { x: 100, y: 0, h: 50, group: 0 }, // topmost of group 0's column 100
      { x: 100, y: 60, h: 50, group: 0 }, // bottommost — the target
      { x: 200, y: 0, group: 0 },
      { x: 0, y: 200, group: 1 },
      { x: 100, y: 200, group: 1 }, // current
      { x: 200, y: 200, group: 1 },
    ]);
    expect(pressArrow('ArrowUp', masonry, 5)).toBe(2);
  });
});

describe('vertical navigation without group identity (Grid rects, or a group-less Masonry view)', () => {
  it('still finds a same-column card below, matching the strict pass', () => {
    const masonry = makeMasonryRects([
      { x: 0, y: 0 },
      { x: 0, y: 100 },
    ]);
    expect(pressArrow('ArrowDown', masonry, 0)).toBe(1);
  });

  it('does not fall back to an off-column card when nothing shares the column', () => {
    const masonry = makeMasonryRects([
      { x: 0, y: 0 },
      { x: 100, y: 50 }, // off column — a relaxed/Grid pass would prefer this
    ]);
    expect(pressArrow('ArrowDown', masonry, 0)).toBeNull();
  });
});

describe('horizontal navigation in Masonry', () => {
  it('moves right into a shorter column, landing on its bottom card', () => {
    const masonry = makeMasonryRects([
      { x: 100, y: 0, h: 100 }, // column 100, upper card
      { x: 100, y: 110, h: 100 }, // column 100, lower card — the target
      { x: 0, y: 300 }, // current: hangs below column 100's bottom (210)
    ]);
    expect(pressArrow('ArrowRight', masonry, 2)).toBe(1);
  });

  it('does not move right from the rightmost column', () => {
    const masonry = makeMasonryRects([
      { x: 0, y: 0 },
      { x: 100, y: 0 }, // rightmost column
    ]);
    expect(pressArrow('ArrowRight', masonry, 1)).toBeNull();
  });

  it('still moves between overlapping columns as before', () => {
    const masonry = makeMasonryRects(
      [
        { x: 0, y: 0 },
        { x: 100, y: 40 },
      ],
      { w: 80, h: 100 }
    );
    expect(pressArrow('ArrowRight', masonry, 0)).toBe(1);
    expect(pressArrow('ArrowLeft', masonry, 1)).toBe(0);
  });

  it("does not cross into another group from a short group's last column", () => {
    const masonry = makeMasonryRects([
      { x: 0, y: 0, group: 0 },
      { x: 100, y: 0, group: 0 },
      { x: 200, y: 0, group: 0 },
      { x: 300, y: 0, group: 0 },
      { x: 400, y: 0, group: 0 }, // would be "to the right" without the group filter
      { x: 0, y: 100, group: 1 },
      { x: 100, y: 100, group: 1 }, // current: group 1's last column
    ]);
    expect(pressArrow('ArrowRight', masonry, 6)).toBeNull();
  });
});

describe('horizontal navigation in Grid (row layout, unaffected)', () => {
  it('does not send right off the end of a short row into the row above', () => {
    const grid = makeGridRects([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 200, y: 0 }, // full row above
      { x: 0, y: 100 },
      { x: 100, y: 100 }, // short row below — card 4 ends it
    ]);
    expect(pressArrow('ArrowRight', grid, 4)).toBeNull();
  });
});
