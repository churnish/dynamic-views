import { beforeEach, describe, expect, it } from 'vitest';
import {
  makeGridRects,
  pressArrow,
  type NavFixture,
} from '../helpers/virtual-card-rects';

/**
 * Vertical arrow navigation prefers the same column, so a run down a column stays
 * in it. Columns run out though — a partial last row in Grid, uneven column heights
 * in Masonry — and the strict pass then matches nothing, which made the arrow key
 * look dead. These cover the fallback to the nearest card in the same direction.
 *
 * The strict pass can also match something too far away — a same-column card
 * several rows down — which bypasses a nearer, shorter row instead of finding
 * nothing. The last two describe blocks below cover that cap: overlapping
 * neighbors and large gaps that must not trigger it, and short rows/groups
 * that must.
 */

describe('arrow navigation across ragged rows', () => {
  // 0 1 2   <- full row
  // 3 4     <- partial row, nothing under card 2
  let cards: NavFixture['cards'];
  let rects: NavFixture['rects'];

  beforeEach(() => {
    ({ cards, rects } = makeGridRects([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 200, y: 0 },
      { x: 0, y: 100 },
      { x: 100, y: 100 },
    ]));
  });

  it('moves down to the nearest card in the row below when its own column ends', () => {
    expect(pressArrow('ArrowDown', cards[2], rects)).toBe(4);
  });

  it('still prefers the card directly below when its column continues', () => {
    expect(pressArrow('ArrowDown', cards[0], rects)).toBe(3);
  });

  it('moves up to the nearest card above when its own column has none', () => {
    const { cards: k, rects: r } = makeGridRects([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 200, y: 100 },
    ]);
    expect(pressArrow('ArrowUp', k[2], r)).toBe(1);
  });

  it('stays put when nothing lies in that direction at all', () => {
    expect(pressArrow('ArrowUp', cards[0], rects)).toBeNull();
    expect(pressArrow('ArrowDown', cards[3], rects)).toBeNull();
  });

  it('leaves horizontal navigation picking the nearest card on that side', () => {
    expect(pressArrow('ArrowRight', cards[0], rects)).toBe(1);
    expect(pressArrow('ArrowLeft', cards[2], rects)).toBe(1);
  });

  it('does not send right off the end of a short row into the row above', () => {
    // Card 4 ends the partial row; card 2 sits to its right but a row up.
    expect(pressArrow('ArrowRight', cards[4], rects)).toBeNull();
  });

  it('does not send left off the start of a short row into the row above', () => {
    const { cards: k, rects: r } = makeGridRects([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]);
    expect(pressArrow('ArrowLeft', k[2], r)).toBeNull();
  });
});

describe('arrow navigation across staggered columns', () => {
  // Masonry has no rows: columns are independent and cards differ in height, so
  // horizontal movement has to work on vertical overlap rather than shared rows.
  it('moves sideways between columns that merely overlap', () => {
    const { cards, rects } = makeGridRects(
      [
        { x: 0, y: 0 },
        { x: 100, y: 40 },
      ],
      { w: 80, h: 100 }
    );
    expect(pressArrow('ArrowRight', cards[0], rects)).toBe(1);
    expect(pressArrow('ArrowLeft', cards[1], rects)).toBe(0);
  });

  it('stops at a card that no other column reaches', () => {
    const { cards, rects } = makeGridRects(
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 0, y: 400 },
      ],
      { w: 80, h: 100 }
    );
    // Card 2 hangs below the end of the neighboring column.
    expect(pressArrow('ArrowRight', cards[2], rects)).toBeNull();
  });
});

describe('regression: vertical bypass cap', () => {
  it('goes straight down to the card below, not sideways, when an overlapping neighbor shares its top', () => {
    const { cards, rects } = makeGridRects([
      { x: 0, y: 0, h: 60 }, // current
      { x: 100, y: 0, h: 150 }, // taller neighbor, overlaps current's band despite passing the centerY filter
      { x: 0, y: 100, h: 60 }, // directly below, same column
    ]);
    expect(pressArrow('ArrowDown', cards[0], rects)).toBe(2);
  });

  it('goes straight up to the card above, not sideways, when an overlapping neighbor ends below it', () => {
    const { cards, rects } = makeGridRects([
      { x: 0, y: 100, h: 60 }, // directly above, same column
      { x: 100, y: 240, h: 150 }, // taller neighbor, ends below current's top
      { x: 0, y: 300, h: 60 }, // current
    ]);
    expect(pressArrow('ArrowUp', cards[2], rects)).toBe(0);
  });

  it('lands in a short row rather than bypassing it for a same-column card several rows down', () => {
    const { cards, rects } = makeGridRects([
      { x: 0, y: 0, h: 400 }, // row A (current)
      { x: 200, y: 408, h: 350 }, // row B: 8px gap, short — does not reach column 0
      { x: 0, y: 766, h: 400 }, // row C: same column as current, the bypass target
    ]);
    expect(pressArrow('ArrowDown', cards[0], rects)).toBe(1);
  });

  it('goes straight down across a large card gap, not sideways to an overlapping neighbor', () => {
    // 64px sits at the top of the Card gap slider's range; a tolerance derived
    // from card height instead of the gap comes out short here (see gapBelow).
    const { cards, rects } = makeGridRects([
      { x: 0, y: 0, h: 200 }, // current
      { x: 100, y: 0, h: 250 }, // overlaps current's band
      { x: 0, y: 264, h: 200 }, // 64px below current, same column
    ]);
    expect(pressArrow('ArrowDown', cards[0], rects)).toBe(2);
  });
});

describe('feature: vertical bypass lands on the nearest row', () => {
  it("lands on the middle row's rightmost card when the middle row is too short for the current column", () => {
    const { cards, rects } = makeGridRects([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 200, y: 0 }, // current
      { x: 0, y: 100 },
      { x: 100, y: 100 }, // middle row's rightmost card, short of column 200
      { x: 0, y: 200 },
      { x: 100, y: 200 },
      { x: 200, y: 200 }, // same column as current — the bypass target
    ]);
    expect(pressArrow('ArrowDown', cards[2], rects)).toBe(4);
  });

  it("moving up from a wide row lands on a short row's rightmost card instead of bypassing it", () => {
    const { cards, rects } = makeGridRects([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 200, y: 0 }, // same column as current — the bypass target
      { x: 0, y: 100 },
      { x: 100, y: 100 }, // short row's rightmost card, short of column 200
      { x: 0, y: 200 },
      { x: 100, y: 200 },
      { x: 200, y: 200 }, // current
    ]);
    expect(pressArrow('ArrowUp', cards[7], rects)).toBe(4);
  });

  it('still goes straight down when the row below contains the column, even with a shorter row further below', () => {
    const { cards, rects } = makeGridRects([
      { x: 0, y: 0 }, // current
      { x: 0, y: 100 }, // directly below, same column
      { x: 100, y: 100 },
      { x: 100, y: 200 }, // shorter row further below, off column
    ]);
    expect(pressArrow('ArrowDown', cards[0], rects)).toBe(1);
  });

  it('picks the exact column match in a short row rather than its rightmost card', () => {
    const { cards, rects } = makeGridRects([
      { x: 200, y: 0 }, // current
      { x: 200, y: 100 }, // exact column match
      { x: 300, y: 100 }, // row extends past current's column — its rightmost card
    ]);
    expect(pressArrow('ArrowDown', cards[0], rects)).toBe(1);
  });

  it('keeps a straight-down run in its column when a neighboring column starts marginally sooner', () => {
    // Production-like proportions: a tall card with a small gap. The fixture
    // default (60px cards, 40px gap) inverts the real gap-to-height ratio and
    // would not exercise the tolerance's boundary the same way.
    const { cards, rects } = makeGridRects([
      { x: 0, y: 0, h: 300 }, // current
      { x: 100, y: 304, h: 300 }, // neighboring column, starts 4px sooner
      { x: 0, y: 308, h: 300 }, // same column, 8px gap
    ]);
    expect(pressArrow('ArrowDown', cards[0], rects)).toBe(2);
  });
});
