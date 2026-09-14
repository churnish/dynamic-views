import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleArrowNavigation } from '../../src/core/keyboard-nav';

/**
 * Vertical arrow navigation prefers the same column, so a run down a column stays
 * in it. Columns run out though — a partial last row in Grid, uneven column heights
 * in Masonry — and the strict pass then matches nothing, which made the arrow key
 * look dead. These cover the fallback to the nearest card in the same direction.
 *
 * The strict pass can also match something too far away — a same-column card
 * several rows down — which bypasses a nearer, shorter row instead of finding
 * nothing. The last two describe blocks below cover that cap: overlapping
 * neighbours and large gaps that must not trigger it, and short rows/groups
 * that must.
 */

/** Cards are positioned by stubbing their rects; jsdom lays nothing out.
 *  Per-position `h` overrides the shared size — needed to build rows/columns
 *  of differing height, since equal heights give equal centerY, which the
 *  candidate filter drops before anything can overlap. */
function makeGrid(
  positions: { x: number; y: number; h?: number }[],
  size = { w: 80, h: 60 }
): { container: HTMLElement; cards: HTMLElement[] } {
  const container = document.createElement('div');
  const cards = positions.map(({ x, y, h }) => {
    const height = h ?? size.h;
    const card = document.createElement('div');
    card.className = 'card';
    card.tabIndex = 0;
    card.scrollIntoView = vi.fn();
    card.getBoundingClientRect = () => ({
      left: x,
      top: y,
      width: size.w,
      height,
      right: x + size.w,
      bottom: y + height,
      x,
      y,
      toJSON: () => ({}),
    });
    container.appendChild(card);
    return card;
  });
  return { container, cards };
}

function press(
  key: string,
  card: HTMLElement,
  container: HTMLElement
): number | null {
  let landedOn: number | null = null;
  handleArrowNavigation(
    new KeyboardEvent('keydown', { key }),
    card,
    container,
    (_target, index) => {
      landedOn = index;
    }
  );
  return landedOn;
}

describe('arrow navigation across ragged rows', () => {
  // 0 1 2   <- full row
  // 3 4     <- partial row, nothing under card 2
  let container: HTMLElement;
  let cards: HTMLElement[];

  beforeEach(() => {
    ({ container, cards } = makeGrid([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 200, y: 0 },
      { x: 0, y: 100 },
      { x: 100, y: 100 },
    ]));
  });

  it('moves down to the nearest card in the row below when its own column ends', () => {
    expect(press('ArrowDown', cards[2], container)).toBe(4);
  });

  it('still prefers the card directly below when its column continues', () => {
    expect(press('ArrowDown', cards[0], container)).toBe(3);
  });

  it('moves up to the nearest card above when its own column has none', () => {
    const { container: c, cards: k } = makeGrid([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 200, y: 100 },
    ]);
    expect(press('ArrowUp', k[2], c)).toBe(1);
  });

  it('stays put when nothing lies in that direction at all', () => {
    expect(press('ArrowUp', cards[0], container)).toBeNull();
    expect(press('ArrowDown', cards[3], container)).toBeNull();
  });

  it('leaves horizontal navigation picking the nearest card on that side', () => {
    expect(press('ArrowRight', cards[0], container)).toBe(1);
    expect(press('ArrowLeft', cards[2], container)).toBe(1);
  });

  it('does not send right off the end of a short row into the row above', () => {
    // Card 4 ends the partial row; card 2 sits to its right but a row up.
    expect(press('ArrowRight', cards[4], container)).toBeNull();
  });

  it('does not send left off the start of a short row into the row above', () => {
    const { container: c, cards: k } = makeGrid([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]);
    expect(press('ArrowLeft', k[2], c)).toBeNull();
  });
});

describe('arrow navigation across staggered columns', () => {
  // Masonry has no rows: columns are independent and cards differ in height, so
  // horizontal movement has to work on vertical overlap rather than shared rows.
  it('moves sideways between columns that merely overlap', () => {
    const { container, cards } = makeGrid(
      [
        { x: 0, y: 0 },
        { x: 100, y: 40 },
      ],
      { w: 80, h: 100 }
    );
    expect(press('ArrowRight', cards[0], container)).toBe(1);
    expect(press('ArrowLeft', cards[1], container)).toBe(0);
  });

  it('stops at a card that no other column reaches', () => {
    const { container, cards } = makeGrid(
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 0, y: 400 },
      ],
      { w: 80, h: 100 }
    );
    // Card 2 hangs below the end of the neighbouring column.
    expect(press('ArrowRight', cards[2], container)).toBeNull();
  });
});

describe('regression: vertical bypass cap', () => {
  it('goes straight down to the card below, not sideways, when an overlapping neighbour shares its top', () => {
    const { container, cards } = makeGrid([
      { x: 0, y: 0, h: 60 }, // current
      { x: 100, y: 0, h: 150 }, // taller neighbour, overlaps current's band despite passing the centerY filter
      { x: 0, y: 100, h: 60 }, // directly below, same column
    ]);
    expect(press('ArrowDown', cards[0], container)).toBe(2);
  });

  it('goes straight up to the card above, not sideways, when an overlapping neighbour ends below it', () => {
    const { container, cards } = makeGrid([
      { x: 0, y: 100, h: 60 }, // directly above, same column
      { x: 100, y: 240, h: 150 }, // taller neighbour, ends below current's top
      { x: 0, y: 300, h: 60 }, // current
    ]);
    expect(press('ArrowUp', cards[2], container)).toBe(0);
  });

  it('lands in a short row rather than bypassing it for a same-column card several rows down', () => {
    const { container, cards } = makeGrid([
      { x: 0, y: 0, h: 400 }, // row A (current)
      { x: 200, y: 408, h: 350 }, // row B: 8px gap, short — does not reach column 0
      { x: 0, y: 766, h: 400 }, // row C: same column as current, the bypass target
    ]);
    expect(press('ArrowDown', cards[0], container)).toBe(1);
  });

  it('goes straight down across a large card gap, not sideways to an overlapping neighbour', () => {
    // 64px sits at the top of the Card gap slider's range; a tolerance derived
    // from card height instead of the gap comes out short here (see gapBelow).
    const { container, cards } = makeGrid([
      { x: 0, y: 0, h: 200 }, // current
      { x: 100, y: 0, h: 250 }, // overlaps current's band
      { x: 0, y: 264, h: 200 }, // 64px below current, same column
    ]);
    expect(press('ArrowDown', cards[0], container)).toBe(2);
  });
});

describe('feature: vertical bypass lands on the nearest row', () => {
  it("lands on the middle row's rightmost card when the middle row is too short for the current column", () => {
    const { container, cards } = makeGrid([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 200, y: 0 }, // current
      { x: 0, y: 100 },
      { x: 100, y: 100 }, // middle row's rightmost card, short of column 200
      { x: 0, y: 200 },
      { x: 100, y: 200 },
      { x: 200, y: 200 }, // same column as current — the bypass target
    ]);
    expect(press('ArrowDown', cards[2], container)).toBe(4);
  });

  it("moving up from a wide row lands on a short row's rightmost card instead of bypassing it", () => {
    const { container, cards } = makeGrid([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 200, y: 0 }, // same column as current — the bypass target
      { x: 0, y: 100 },
      { x: 100, y: 100 }, // short row's rightmost card, short of column 200
      { x: 0, y: 200 },
      { x: 100, y: 200 },
      { x: 200, y: 200 }, // current
    ]);
    expect(press('ArrowUp', cards[7], container)).toBe(4);
  });

  it('still goes straight down when the row below contains the column, even with a shorter row further below', () => {
    const { container, cards } = makeGrid([
      { x: 0, y: 0 }, // current
      { x: 0, y: 100 }, // directly below, same column
      { x: 100, y: 100 },
      { x: 100, y: 200 }, // shorter row further below, off column
    ]);
    expect(press('ArrowDown', cards[0], container)).toBe(1);
  });

  it('picks the exact column match in a short row rather than its rightmost card', () => {
    const { container, cards } = makeGrid([
      { x: 200, y: 0 }, // current
      { x: 200, y: 100 }, // exact column match
      { x: 300, y: 100 }, // row extends past current's column — its rightmost card
    ]);
    expect(press('ArrowDown', cards[0], container)).toBe(1);
  });

  it('keeps a straight-down run in its column when a neighbouring column starts marginally sooner', () => {
    // Production-like proportions: a tall card with a small gap. The fixture
    // default (60px cards, 40px gap) inverts the real gap-to-height ratio and
    // would not exercise the tolerance's boundary the same way.
    const { container, cards } = makeGrid([
      { x: 0, y: 0, h: 300 }, // current
      { x: 100, y: 304, h: 300 }, // neighbouring column, starts 4px sooner
      { x: 0, y: 308, h: 300 }, // same column, 8px gap
    ]);
    expect(press('ArrowDown', cards[0], container)).toBe(2);
  });
});
