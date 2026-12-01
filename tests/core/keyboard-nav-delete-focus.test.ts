import { describe, expect, it } from 'vitest';
import {
  findNearestIndex,
  resolveEmptiedGroupSuccessor,
  resolveSuccessorIndex,
} from '../../src/core/keyboard-nav/delete-successor';

/**
 * Deleting a card moves the ring to whichever card takes its place, inside the
 * same group. These are the two pure resolvers that decide which card that is —
 * Grid by entry order, Masonry by proximity.
 */
describe('resolveSuccessorIndex', () => {
  // A render renumbers items from scratch, so a group of four whose second card
  // was deleted comes back as [0, 1, 2] — the deleted index is never present and
  // the indices below it name DIFFERENT cards than they did before.
  const renumberedGroup = [0, 1, 2].map((index) => ({ index }));

  it('focuses the card that shifted into the deleted slot', () => {
    expect(resolveSuccessorIndex(renumberedGroup, 0)).toBe(0);
    expect(resolveSuccessorIndex(renumberedGroup, 1)).toBe(1);
    // Guards the inverted reading: a resolver that focused the PREVIOUS card
    // would answer 1 here, which is the card above the deleted one rather than
    // the one that moved up into its place.
    expect(resolveSuccessorIndex(renumberedGroup, 2)).toBe(2);
  });

  it('falls back to the group last card when the deleted card was last', () => {
    expect(resolveSuccessorIndex(renumberedGroup, 3)).toBe(2);
  });

  it('focuses nothing when the delete emptied the group', () => {
    expect(resolveSuccessorIndex([], 0)).toBeNull();
  });
});

/**
 * Deleting a group's only card empties the group, and focus crosses into a
 * neighbor: the first card of the nearest group below, else the last card of
 * the nearest group above. The groups arrive as keys, nearest group first, with
 * a lookup for each group's post-render cards; a folded group renders no cards.
 */
describe('resolveEmptiedGroupSuccessor', () => {
  /** A lookup over `groups`, recording which keys the walk read. */
  function cardsBy(groups: Record<string, number[]>) {
    const read: string[] = [];
    const cardsIn = (key: string) => {
      read.push(key);
      return groups[key]?.map((index) => ({ index }));
    };
    return { cardsIn, read };
  }

  it('focuses the first card of the group below', () => {
    const { cardsIn } = cardsBy({ b: [4, 5, 6], c: [7, 8], a: [0, 1, 2, 3] });

    expect(resolveEmptiedGroupSuccessor(['b', 'c'], ['a'], cardsIn)).toBe(4);
  });

  it('skips a folded group below for the next one that has cards', () => {
    const { cardsIn } = cardsBy({ b: [], c: [4, 5], a: [0, 1] });

    expect(resolveEmptiedGroupSuccessor(['b', 'c'], ['a'], cardsIn)).toBe(4);
  });

  it('passes over a group with no cards rendered at all', () => {
    const { cardsIn } = cardsBy({ c: [4, 5] });

    expect(resolveEmptiedGroupSuccessor(['b', 'c'], [], cardsIn)).toBe(4);
  });

  it('falls back to the last card of the group above when nothing below has cards', () => {
    const above = cardsBy({ b: [2, 3], a: [0, 1] });
    expect(resolveEmptiedGroupSuccessor([], ['b', 'a'], above.cardsIn)).toBe(3);

    const folded = cardsBy({ c: [], b: [], a: [0, 1] });
    expect(
      resolveEmptiedGroupSuccessor(['c'], ['b', 'a'], folded.cardsIn)
    ).toBe(1);
  });

  it('reads no group past the one it settles on', () => {
    const { cardsIn, read } = cardsBy({ b: [4], c: [7], a: [0] });

    resolveEmptiedGroupSuccessor(['b', 'c'], ['a'], cardsIn);

    expect(read).toEqual(['b']);
  });

  it('focuses nothing when no other group has a card', () => {
    expect(
      resolveEmptiedGroupSuccessor([], [], cardsBy({}).cardsIn)
    ).toBeNull();
    const folded = cardsBy({ b: [], a: [] });
    expect(
      resolveEmptiedGroupSuccessor(['b'], ['a'], folded.cardsIn)
    ).toBeNull();
  });
});

describe('findNearestIndex', () => {
  const candidates = [
    { index: 7, x: 0, y: 0 },
    { index: 8, x: 300, y: 0 },
    { index: 9, x: 0, y: 400 },
  ];

  it('returns the nearest candidate index', () => {
    expect(findNearestIndex(candidates, { x: 290, y: 10 })).toBe(8);
    expect(findNearestIndex(candidates, { x: 10, y: 380 })).toBe(9);
  });

  it('gives a tie to the first candidate', () => {
    expect(
      findNearestIndex(
        [
          { index: 4, x: 0, y: 0 },
          { index: 5, x: 100, y: 0 },
        ],
        { x: 50, y: 0 }
      )
    ).toBe(4);
  });

  it('focuses nothing when the delete emptied the group', () => {
    expect(findNearestIndex([], { x: 0, y: 0 })).toBeNull();
  });
});
