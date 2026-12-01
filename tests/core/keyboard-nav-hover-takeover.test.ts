import { afterEach, describe, expect, it, vi } from 'vitest';
import { setupHoverKeyboardNavigation } from '../../src/core/keyboard-nav';
import {
  cancelPendingReveal,
  revealIfClipped,
} from '../../src/core/keyboard-nav/card-reveal';
import {
  isKeyboardNavActive,
  setKeyboardNavActive,
} from '../../src/core/keyboard-nav/focus-state';
import { installFakeRaf, type FakeRaf } from '../helpers/frame-queue';
import { makeCard, makeScrollPort, rect } from '../helpers/scroll-port';

/**
 * An arrow press with the ring showing navigates from the focused card. Once that card has scrolled wholly out of the pane, though, a card holding hover intent takes the press instead: navigating from the unseen card scrolled the pane away from where the pointer said the user was. A ring whose reveal is still bringing it in keeps the press, so only a user scroll can hand it over.
 */

/** A Grid container in a 400px port, or loose in the document when `port` is false, so no ancestor scrolls. */
function makeView(port = true): HTMLElement {
  const container = document.createElement('div');
  container.className = 'dynamic-views-grid';
  (port ? makeScrollPort() : document.body).appendChild(container);
  return container;
}

/** A view whose ring shows on a card at `focusedTop`, and the hover handler for the view `hoverView` names — this one when omitted — with that view's card at 200 holding hover intent. */
function setup(
  focusedTop: number,
  options: { port?: boolean; hoverView?: HTMLElement } = {}
) {
  const container = makeView(options.port);
  const focused = makeCard(container, rect(0, focusedTop, 80, 60));
  const hoverView = options.hoverView ?? container;
  const hovered = makeCard(hoverView, rect(0, 200, 80, 60));
  setKeyboardNavActive(container, true);
  focused.focus();
  const onNavigationStart = vi.fn();
  let hoveredCard: HTMLElement | null = hovered;
  const handle = setupHoverKeyboardNavigation(
    () => hoveredCard,
    () => hoverView,
    onNavigationStart
  );
  return {
    container,
    focused,
    hovered,
    onNavigationStart,
    handle,
    setHovered: (card: HTMLElement | null) => {
      hoveredCard = card;
    },
  };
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
  let raf: FakeRaf | null = null;

  afterEach(() => {
    cleanup?.();
    cleanup = null;
    cancelPendingReveal();
    raf?.restore();
    raf = null;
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

  it('leaves the press to the focused card when it is the hovered card itself', () => {
    const { focused, onNavigationStart, handle, setHovered } = setup(-3000);
    cleanup = handle.cleanup;
    setHovered(focused);
    const e = pressArrowDown();
    expect(document.activeElement).toBe(focused);
    expect(onNavigationStart).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(false);
  });

  it('leaves the press to the focused card when the hovered card has been unmounted', () => {
    const { focused, hovered, onNavigationStart, handle } = setup(-3000);
    cleanup = handle.cleanup;
    hovered.remove();
    const e = pressArrowDown();
    expect(document.activeElement).toBe(focused);
    expect(onNavigationStart).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(false);
  });

  it('leaves the press to the focused card when nothing above it scrolls', () => {
    const { focused, onNavigationStart, handle } = setup(-3000, {
      port: false,
    });
    cleanup = handle.cleanup;
    pressArrowDown();
    expect(document.activeElement).toBe(focused);
    expect(onNavigationStart).not.toHaveBeenCalled();
  });

  it("hands another view's unseen ring over to the card hovered in this view", () => {
    const hoverView = makeView();
    const { hovered, handle } = setup(-3000, { hoverView });
    cleanup = handle.cleanup;
    pressArrowDown();
    expect(document.activeElement).toBe(hovered);
    expect(isKeyboardNavActive(hoverView)).toBe(true);
  });

  it("leaves another view's ring its press while any of it is in view", () => {
    const hoverView = makeView();
    const { focused, onNavigationStart, handle } = setup(-40, { hoverView });
    cleanup = handle.cleanup;
    pressArrowDown();
    expect(document.activeElement).toBe(focused);
    expect(onNavigationStart).not.toHaveBeenCalled();
    expect(isKeyboardNavActive(hoverView)).toBe(false);
  });

  it('keeps the press with a ring whose reveal is still bringing it in, until that reveal ends', () => {
    raf = installFakeRaf();
    const { focused, hovered, onNavigationStart, handle } = setup(400);
    cleanup = handle.cleanup;
    // The previous press's reveal, still waiting out its two frames
    revealIfClipped(focused, null);
    const e = pressArrowDown();
    expect(document.activeElement).toBe(focused);
    expect(onNavigationStart).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(false);

    cancelPendingReveal();
    pressArrowDown();
    expect(document.activeElement).toBe(hovered);
  });

  it('hands the press over once a user scroll ends the reveal mid-correction', () => {
    raf = installFakeRaf();
    const { focused, hovered, handle } = setup(400);
    cleanup = handle.cleanup;
    revealIfClipped(focused, null);
    raf.flush();
    raf.flush();
    pressArrowDown();
    expect(document.activeElement).toBe(focused);

    focused.parentElement?.parentElement?.dispatchEvent(new Event('wheel'));
    pressArrowDown();
    expect(document.activeElement).toBe(hovered);
  });
});
