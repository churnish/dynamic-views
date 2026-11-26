import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  setupHoverKeyboardNavigation,
  type FocusManagedContainer,
} from '../../src/core/keyboard-nav';

/**
 * An arrow press with the ring showing navigates from the focused card. Once that card has scrolled wholly out of the pane, though, a card holding hover intent takes the press instead: navigating from the unseen card scrolled the pane away from where the pointer said the user was.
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

function makeCard(parent: HTMLElement, top: number): HTMLElement {
  const card = document.createElement('div');
  card.className = 'card';
  card.tabIndex = -1;
  card.getBoundingClientRect = () => rect(top);
  parent.appendChild(card);
  return card;
}

/** A 400px port holding a Grid container whose ring is showing on a card at `focusedTop`. */
function setup(focusedTop: number) {
  const port = document.createElement('div');
  port.style.overflowY = 'auto';
  // Getter-only in jsdom, and strict mode makes a plain assignment throw
  Object.defineProperty(port, 'scrollHeight', { value: 4000 });
  Object.defineProperty(port, 'clientHeight', { value: 400 });
  port.getBoundingClientRect = () => rect(0, 400);
  document.body.appendChild(port);
  const container: FocusManagedContainer = document.createElement('div');
  container.className = 'dynamic-views-grid';
  port.appendChild(container);
  const focused = makeCard(container, focusedTop);
  const hovered = makeCard(container, 200);
  container._keyboardNavActive = true;
  focused.focus();
  const onNavigationStart = vi.fn();
  const handle = setupHoverKeyboardNavigation(
    () => hovered,
    () => container,
    vi.fn(),
    onNavigationStart
  );
  return { focused, hovered, onNavigationStart, handle };
}

function pressArrowDown(): KeyboardEvent {
  const e = new KeyboardEvent('keydown', {
    key: 'ArrowDown',
    cancelable: true,
  });
  document.dispatchEvent(e);
  return e;
}

describe('hovered card takes an arrow press from a ring off the pane', () => {
  let cleanup: (() => void) | null = null;

  beforeEach(() => {
    // jsdom has no requestAnimationFrame; the hover branch only clears a flag in it
    window.requestAnimationFrame = (cb: FrameRequestCallback): number => {
      cb(0);
      return 0;
    };
  });

  afterEach(() => {
    cleanup?.();
    cleanup = null;
    document.body.empty();
  });

  it('focuses the hovered card when the ring is wholly above the pane', () => {
    const { hovered, onNavigationStart, handle } = setup(-3000);
    cleanup = handle.cleanup;
    const e = pressArrowDown();
    expect(document.activeElement).toBe(hovered);
    expect(onNavigationStart).toHaveBeenCalledOnce();
    expect(e.defaultPrevented).toBe(true);
  });

  it('focuses the hovered card when the ring is wholly below the pane', () => {
    const { hovered, handle } = setup(400);
    cleanup = handle.cleanup;
    pressArrowDown();
    expect(document.activeElement).toBe(hovered);
  });

  it('leaves the press to the focused card while any of its ring is in view', () => {
    const { focused, onNavigationStart, handle } = setup(-40);
    cleanup = handle.cleanup;
    const e = pressArrowDown();
    expect(document.activeElement).toBe(focused);
    expect(onNavigationStart).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(false);
  });
});
