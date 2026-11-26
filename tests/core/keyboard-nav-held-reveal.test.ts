import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleArrowNavigation } from '../../src/core/keyboard-nav';
import { installFakeRaf, type FakeRaf } from '../helpers/frame-queue';

/**
 * A held arrow key's repeats restarted the reveal's smooth scroll from rest every 30-80ms, so the pane fell behind the focus and the ring ran off the pane until the key came up. A repeat now jumps in the same task as the focus, and a reveal a newer one has superseded stands down rather than pulling the pane back.
 */
function rect(top: number, height = 60): DOMRect {
  return {
    left: 0,
    top,
    right: 80,
    bottom: top + height,
    width: 80,
    height,
    x: 0,
    y: top,
    toJSON: () => ({}),
  };
}

/** A 400px port holding one column of cards 100px apart: the first three fit, the rest sit below the port. */
function makeColumn(count: number): HTMLElement[] {
  const port = document.createElement('div');
  port.style.overflowY = 'auto';
  // Getter-only in jsdom, and strict mode makes a plain assignment throw
  Object.defineProperty(port, 'scrollHeight', { value: 2000 });
  Object.defineProperty(port, 'clientHeight', { value: 400 });
  port.getBoundingClientRect = () => rect(0, 400);
  document.body.appendChild(port);
  const container = document.createElement('div');
  port.appendChild(container);
  return Array.from({ length: count }, (_, i) => {
    const card = document.createElement('div');
    card.className = 'card';
    card.tabIndex = 0;
    card.scrollIntoView = vi.fn();
    card.getBoundingClientRect = () => rect(i * 100 + 20);
    container.appendChild(card);
    return card;
  });
}

function pressDown(card: HTMLElement, repeat: boolean): void {
  handleArrowNavigation(
    new KeyboardEvent('keydown', { key: 'ArrowDown', repeat }),
    card,
    card.parentElement as HTMLElement
  );
}

describe('held arrow key reveal', () => {
  let raf: FakeRaf;

  beforeEach(() => {
    raf = installFakeRaf();
  });

  afterEach(() => {
    raf.restore();
    document.body.empty();
  });

  it('jumps a repeat press to the pane edge before the next frame', () => {
    const cards = makeColumn(5);
    pressDown(cards[3], true);
    expect(cards[4].scrollIntoView).toHaveBeenCalledWith({
      block: 'end',
      behavior: 'instant',
    });
  });

  it('keeps the first press of a key smooth, two frames out', () => {
    const cards = makeColumn(5);
    pressDown(cards[3], false);
    expect(cards[4].scrollIntoView).not.toHaveBeenCalled();
    raf.flush();
    raf.flush();
    expect(cards[4].scrollIntoView).toHaveBeenCalledWith({
      block: 'end',
      behavior: 'smooth',
    });
  });

  it('stands down a pending reveal once a newer reveal takes over', () => {
    const cards = makeColumn(6);
    pressDown(cards[3], false);
    pressDown(cards[4], true);
    raf.flush();
    raf.flush();
    expect(cards[4].scrollIntoView).not.toHaveBeenCalled();
    expect(cards[5].scrollIntoView).toHaveBeenLastCalledWith({
      block: 'end',
      behavior: 'instant',
    });
  });
});
