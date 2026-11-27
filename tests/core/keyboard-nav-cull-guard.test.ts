import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { holdsFocus } from '../../src/core/keyboard-nav/focus-state';

/**
 * Virtual scroll must not cull a card that holds DOM focus — unmounting it
 * drops focus to `body`, which silently clears the keyboard-nav ring.
 * holdsFocus is the guard's sole authority on "does this element hold focus
 * right now".
 *
 * Fixtures are appended to `document.body` and focused for real: jsdom only
 * moves `activeElement` for a connected, focusable target, and leaves it on
 * `body` when `.focus()` targets a `div` with no `tabindex` at all.
 */
describe('holdsFocus', () => {
  let card: HTMLElement;

  beforeEach(() => {
    card = document.createElement('div');
    card.tabIndex = -1;
    document.body.appendChild(card);
  });

  afterEach(() => {
    card.remove();
  });

  it('is false for a null element', () => {
    expect(holdsFocus(null)).toBe(false);
  });

  it('is false for a detached element', () => {
    card.focus();
    card.remove();
    expect(holdsFocus(card)).toBe(false);
  });

  it('is false for a mounted element when focus is on body', () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(document.activeElement).toBe(document.body);
    expect(holdsFocus(card)).toBe(false);
  });

  it('is true when the element itself is focused', () => {
    card.focus();
    expect(holdsFocus(card)).toBe(true);
  });

  it('is true when a focusable descendant is focused', () => {
    const link = document.createElement('a');
    link.href = '#';
    card.appendChild(link);
    link.focus();
    expect(holdsFocus(card)).toBe(true);
  });

  it('is false for a sibling of the focused element', () => {
    const sibling = document.createElement('div');
    sibling.tabIndex = -1;
    document.body.appendChild(sibling);
    sibling.focus();
    expect(holdsFocus(card)).toBe(false);
    sibling.remove();
  });
});
