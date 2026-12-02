import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupHoverKeyboardNavigation } from '../../src/core/keyboard-nav';
import {
  makeCard,
  makeGridContainer,
  pressKey,
  rect,
} from '../helpers/scroll-port';

/**
 * setupHoverKeyboardNavigation binds only once the view calls reattach() after
 * creating its container, and never polls for its container ref: a view Bases
 * never feeds data to (e.g. the hidden editor copy of an embedded base) never
 * renders one, so a poll would run forever.
 */

/** No ancestor scrolls here, so the hovered card's reveal never scrolls and reports nothing. */
const NO_REVEAL = {
  viewScroller: null,
  onSmoothScroll: () => {},
  unhide: () => {},
};

function buildHoveredCard(parent: HTMLElement): HTMLElement {
  return makeCard(parent, rect(0, 0, 80, 60));
}

function pressArrowRight(): void {
  pressKey(document, 'ArrowRight');
}

describe('setupHoverKeyboardNavigation container attach', () => {
  let handle: { cleanup: () => void; reattach: () => void } | null = null;

  beforeEach(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
  });

  afterEach(() => {
    handle?.cleanup();
    handle = null;
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('schedules no timer and ignores a keydown while the container has not mounted', () => {
    vi.useFakeTimers();
    const onNavigationStart = vi.fn();
    let hoveredCard: HTMLElement | null = null;
    handle = setupHoverKeyboardNavigation(
      () => hoveredCard,
      () => null,
      onNavigationStart,
      NO_REVEAL
    );
    expect(vi.getTimerCount()).toBe(0);

    hoveredCard = buildHoveredCard(document.body);

    pressArrowRight();

    expect(onNavigationStart).not.toHaveBeenCalled();
  });

  it('binds once the container exists and reattach() runs, focusing the hovered card', () => {
    const onNavigationStart = vi.fn();
    let container: HTMLElement | null = null;
    let hoveredCard: HTMLElement | null = null;
    handle = setupHoverKeyboardNavigation(
      () => hoveredCard,
      () => container,
      onNavigationStart,
      NO_REVEAL
    );

    container = makeGridContainer();
    const card = buildHoveredCard(container);
    hoveredCard = card;
    handle.reattach();

    pressArrowRight();

    expect(onNavigationStart).toHaveBeenCalledTimes(1);
    expect(onNavigationStart.mock.calls[0][1]).toBe(card);
    expect(document.activeElement).toBe(card);
  });

  it('reattaching more than once still yields exactly one call per keydown', () => {
    const onNavigationStart = vi.fn();
    let container: HTMLElement | null = null;
    let hoveredCard: HTMLElement | null = null;
    handle = setupHoverKeyboardNavigation(
      () => hoveredCard,
      () => container,
      onNavigationStart,
      NO_REVEAL
    );

    container = makeGridContainer();
    const card = buildHoveredCard(container);
    hoveredCard = card;
    handle.reattach();
    handle.reattach();
    handle.reattach();

    pressArrowRight();
    expect(onNavigationStart).toHaveBeenCalledTimes(1);

    // Drop DOM focus so the second press re-enters the hover branch instead
    // of deferring to the now-visibly-focused card's own handler.
    card.blur();
    pressArrowRight();
    expect(onNavigationStart).toHaveBeenCalledTimes(2);
  });

  it('stops responding to keydown after cleanup', () => {
    const onNavigationStart = vi.fn();
    let container: HTMLElement | null = null;
    let hoveredCard: HTMLElement | null = null;
    handle = setupHoverKeyboardNavigation(
      () => hoveredCard,
      () => container,
      onNavigationStart,
      NO_REVEAL
    );

    container = makeGridContainer();
    hoveredCard = buildHoveredCard(container);
    handle.reattach();
    handle.cleanup();

    pressArrowRight();

    expect(onNavigationStart).not.toHaveBeenCalled();
  });
});
