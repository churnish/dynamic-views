import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  setupHoverKeyboardNavigation,
  type FocusManagedContainer,
} from '../../src/core/keyboard-nav';

/**
 * setupHoverKeyboardNavigation used to poll for its container ref via a
 * zero-delay setTimeout — a view Bases never feeds data to (e.g. the hidden
 * editor copy of an embedded base) never renders one, so the poll ran
 * forever. It now binds only once the view calls reattach() after creating
 * its container, and never polls.
 */
function buildGridContainer(): FocusManagedContainer {
  const container: FocusManagedContainer = document.createElement('div');
  container.className = 'dynamic-views-grid';
  document.body.appendChild(container);
  return container;
}

function buildHoveredCard(parent: HTMLElement): HTMLElement {
  const card = document.createElement('div');
  card.className = 'card';
  card.tabIndex = -1;
  parent.appendChild(card);
  return card;
}

function pressArrowRight(): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
}

describe('setupHoverKeyboardNavigation container attach', () => {
  let handle: { cleanup: () => void; reattach: () => void } | null = null;

  beforeEach(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    // jsdom defines no requestAnimationFrame at all here, so vi.spyOn has
    // nothing to wrap — assign it directly and flush synchronously so the
    // hover branch's frame (which clears _intentionalFocus) does not depend
    // on a real one.
    window.requestAnimationFrame = (cb: FrameRequestCallback): number => {
      cb(0);
      return 0;
    };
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
      vi.fn(),
      onNavigationStart
    );
    expect(vi.getTimerCount()).toBe(0);

    hoveredCard = document.createElement('div');
    hoveredCard.className = 'card';
    document.body.appendChild(hoveredCard);

    pressArrowRight();

    expect(onNavigationStart).not.toHaveBeenCalled();
  });

  it('binds once the container exists and reattach() runs, focusing the hovered card', () => {
    const onNavigationStart = vi.fn();
    let container: FocusManagedContainer | null = null;
    let hoveredCard: HTMLElement | null = null;
    handle = setupHoverKeyboardNavigation(
      () => hoveredCard,
      () => container,
      vi.fn(),
      onNavigationStart
    );

    container = buildGridContainer();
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
    let container: FocusManagedContainer | null = null;
    let hoveredCard: HTMLElement | null = null;
    handle = setupHoverKeyboardNavigation(
      () => hoveredCard,
      () => container,
      vi.fn(),
      onNavigationStart
    );

    container = buildGridContainer();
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
    let container: FocusManagedContainer | null = null;
    let hoveredCard: HTMLElement | null = null;
    handle = setupHoverKeyboardNavigation(
      () => hoveredCard,
      () => container,
      vi.fn(),
      onNavigationStart
    );

    container = buildGridContainer();
    hoveredCard = buildHoveredCard(container);
    handle.reattach();
    handle.cleanup();

    pressArrowRight();

    expect(onNavigationStart).not.toHaveBeenCalled();
  });
});
