import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cancelPendingReveal } from '../../src/core/keyboard-nav/card-reveal';
import { installFakeRaf, type FakeRaf } from '../helpers/frame-queue';
import { makeScrollPort, rect } from '../helpers/scroll-port';
import {
  buildCardsAndRects,
  makeGridRects,
  pressArrow,
  type NavFixture,
} from '../helpers/virtual-card-rects';

/**
 * A held arrow key's repeats restarted the reveal's smooth scroll from rest every 30-80ms, so the pane fell behind the focus and the ring ran off the pane until the key came up. A repeat jumps in the same task as the focus and re-asserts the jump two frames out, and a reveal a newer one has superseded stands down rather than pulling the pane back.
 */

/** A 400px port holding one column of cards 100px apart, 60px tall from 20px down: the first four fit, the rest sit below the port. */
function makeColumn(count: number): NavFixture {
  const port = makeScrollPort({ rect: rect(0, 0, 80, 400) });
  return makeGridRects(
    Array.from({ length: count }, (_, i) => ({ x: 0, y: i * 100 + 20 })),
    { w: 80, h: 60 },
    port
  );
}

function pressDown(
  { cards, rects }: NavFixture,
  from: number,
  repeat: boolean
): void {
  pressArrow('ArrowDown', cards[from], rects, { repeat });
}

describe('held arrow key reveal', () => {
  let raf: FakeRaf;

  beforeEach(() => {
    raf = installFakeRaf();
  });

  afterEach(() => {
    cancelPendingReveal();
    raf.restore();
    document.body.empty();
  });

  it('jumps a repeat press to the pane edge before the next frame', () => {
    const column = makeColumn(5);
    pressDown(column, 3, true);
    expect(column.cards[4].scrollIntoView).toHaveBeenCalledExactlyOnceWith({
      block: 'end',
      behavior: 'instant',
    });
  });

  it('re-asserts the jump instantly once two frames have passed', () => {
    const column = makeColumn(5);
    pressDown(column, 3, true);
    raf.flush();
    expect(column.cards[4].scrollIntoView).toHaveBeenCalledTimes(1);
    raf.flush();
    expect(column.cards[4].scrollIntoView).toHaveBeenCalledTimes(2);
    expect(column.cards[4].scrollIntoView).toHaveBeenLastCalledWith({
      block: 'end',
      behavior: 'instant',
    });
  });

  it('keeps the first press of a key smooth, two frames out', () => {
    const column = makeColumn(5);
    pressDown(column, 3, false);
    expect(column.cards[4].scrollIntoView).not.toHaveBeenCalled();
    raf.flush();
    raf.flush();
    expect(column.cards[4].scrollIntoView).toHaveBeenCalledWith({
      block: 'end',
      behavior: 'smooth',
    });
  });

  it('stands down a pending reveal once a newer reveal takes over', () => {
    const column = makeColumn(6);
    pressDown(column, 3, false);
    pressDown(column, 4, true);
    raf.flush();
    raf.flush();
    expect(column.cards[4].scrollIntoView).not.toHaveBeenCalled();
    expect(column.cards[5].scrollIntoView).toHaveBeenLastCalledWith({
      block: 'end',
      behavior: 'instant',
    });
  });

  it('jumps a repeat into the view top row to the very top, and re-asserts it there', () => {
    const port = makeScrollPort({ rect: rect(0, 0, 80, 400), scrollTop: 100 });
    const container = document.createElement('div');
    container.className = 'dynamic-views-grid';
    port.appendChild(container);
    const section = document.createElement('div');
    section.className = 'dynamic-views-group-section';
    section.getBoundingClientRect = () => rect(0, -80, 80, 1000);
    container.appendChild(section);
    // Card 0 sits 20px into its section, so in the view's first row; card 1 is a row below it
    const { cards, rects } = buildCardsAndRects(section, [
      { x: 0, y: -60 },
      { x: 0, y: 60 },
    ]);

    pressArrow('ArrowUp', cards[1], rects, { repeat: true });
    expect(port.scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 0,
      behavior: 'instant',
    });
    raf.flush();
    raf.flush();
    expect(port.scrollTo).toHaveBeenCalledTimes(2);
    expect(port.scrollTo).toHaveBeenLastCalledWith({
      top: 0,
      behavior: 'instant',
    });
    expect(cards[0].scrollIntoView).not.toHaveBeenCalled();
  });
});
