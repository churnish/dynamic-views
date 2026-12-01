import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
 * Restarting the reveal's smooth scroll from rest on each of a held arrow key's repeats, every 30-80ms, leaves the pane behind the focus and the ring off the pane until the key comes up. Instead, a repeat jumps in the same task as the focus and re-asserts the jump two frames out, and a reveal a newer one has superseded stands down rather than pulling the pane back.
 */

/** A 400px port holding one column of cards 100px apart, 60px tall from 20px down: the first four fit, the rest sit below the port, card `i` bottom-aligned at scrollTop `i * 100 - 320`. */
function makeColumn(count: number): { port: HTMLElement; column: NavFixture } {
  const port = makeScrollPort({ rect: rect(0, 0, 80, 400) });
  const column = makeGridRects(
    Array.from({ length: count }, (_, i) => ({ x: 0, y: i * 100 + 20 })),
    { w: 80, h: 60 },
    port
  );
  return { port, column };
}

function pressDown(column: NavFixture, from: number, repeat: boolean): void {
  pressArrow('ArrowDown', column, from, { repeat });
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
    const { port, column } = makeColumn(5);
    pressDown(column, 3, true);
    expect(port.scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 80,
      behavior: 'instant',
    });
  });

  it('re-asserts the jump instantly once two frames have passed', () => {
    const { port, column } = makeColumn(5);
    pressDown(column, 3, true);
    raf.flush();
    expect(port.scrollTo).toHaveBeenCalledTimes(1);
    raf.flush();
    expect(port.scrollTo).toHaveBeenCalledTimes(2);
    expect(port.scrollTo).toHaveBeenLastCalledWith({
      top: 80,
      behavior: 'instant',
    });
  });

  it('keeps the first press of a key smooth, two frames out', () => {
    const { port, column } = makeColumn(5);
    pressDown(column, 3, false);
    expect(port.scrollTo).not.toHaveBeenCalled();
    raf.flush();
    raf.flush();
    expect(port.scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 80,
      behavior: 'smooth',
    });
  });

  it("reports the first press's smooth scroll when it issues it, two frames out, with the port it moves", () => {
    const { port, column } = makeColumn(5);
    const onSmoothScroll = vi.fn();
    pressArrow('ArrowDown', { ...column, onSmoothScroll }, 3);
    expect(onSmoothScroll).not.toHaveBeenCalled();
    raf.flush();
    raf.flush();
    expect(onSmoothScroll).toHaveBeenCalledExactlyOnceWith(port);
  });

  it("reports nothing for a repeat's jump, nor for its re-assert", () => {
    const { column } = makeColumn(5);
    const onSmoothScroll = vi.fn();
    pressArrow('ArrowDown', { ...column, onSmoothScroll }, 3, { repeat: true });
    raf.flush();
    raf.flush();
    expect(onSmoothScroll).not.toHaveBeenCalled();
  });

  it('stands down a pending reveal once a newer reveal takes over', () => {
    const { port, column } = makeColumn(6);
    pressDown(column, 3, false);
    pressDown(column, 4, true);
    raf.flush();
    raf.flush();
    expect(port.scrollTo).not.toHaveBeenCalledWith({
      top: 80,
      behavior: 'smooth',
    });
    expect(port.scrollTo).toHaveBeenLastCalledWith({
      top: 180,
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
    const fixture = buildCardsAndRects(section, [
      { x: 0, y: -60 },
      { x: 0, y: 60 },
    ]);

    pressArrow('ArrowUp', { ...fixture, viewScroller: port }, 1, {
      repeat: true,
    });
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
    expect(fixture.cards[0].scrollIntoView).not.toHaveBeenCalled();
  });
});
