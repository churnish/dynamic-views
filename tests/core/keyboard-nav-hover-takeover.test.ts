import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import {
  makeCard,
  makeGridContainer,
  makeScrollPort,
  pressKey,
  rect,
} from '../helpers/scroll-port';

/**
 * An arrow press with the ring showing navigates from the focused card. Once that card has scrolled wholly out of the pane, though, a card holding hover intent takes the press instead: navigating from the unseen card scrolled the pane away from where the pointer said the user was. A ring whose reveal is still bringing it in keeps the press, so only a user scroll can hand it over.
 */

/** A Grid container in a 400px port, or loose in the document when `port` is false, so no ancestor scrolls. */
function makeView(port = true): HTMLElement {
  return makeGridContainer(port ? makeScrollPort() : undefined);
}

/** A view whose ring shows on a card at `focusedTop`, and the hover handler for the view `hoverView` names — this one when omitted — with that view's card at `hoveredTop`, 200 when omitted, holding hover intent. */
function setup(
  focusedTop: number,
  options: { port?: boolean; hoverView?: HTMLElement; hoveredTop?: number } = {}
) {
  const container = makeView(options.port);
  const focused = makeCard(container, rect(0, focusedTop, 80, 60));
  const hoverView = options.hoverView ?? container;
  const hovered = makeCard(
    hoverView,
    rect(0, options.hoveredTop ?? 200, 80, 60)
  );
  setKeyboardNavActive(container, true);
  focused.focus();
  const onNavigationStart = vi.fn();
  const onSmoothScroll = vi.fn();
  const unhide = vi.fn();
  let hoveredCard: HTMLElement | null = hovered;
  const handle = setupHoverKeyboardNavigation(
    () => hoveredCard,
    () => hoverView,
    onNavigationStart,
    { viewScroller: hoverView.parentElement, onSmoothScroll, unhide }
  );
  return {
    container,
    focused,
    hovered,
    onNavigationStart,
    onSmoothScroll,
    unhide,
    handle,
    setHovered: (card: HTMLElement | null) => {
      hoveredCard = card;
    },
  };
}

function pressArrowDown(): KeyboardEvent {
  return pressKey(document, 'ArrowDown');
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

describe('the hovered card a press focuses comes into view by position', () => {
  let cleanup: (() => void) | null = null;
  let raf: FakeRaf;

  beforeEach(() => {
    raf = installFakeRaf();
  });

  afterEach(() => {
    cleanup?.();
    cleanup = null;
    cancelPendingReveal();
    raf.restore();
    document.body.empty();
  });

  /** Press with `hovered`, its bottom 40px below the 400px pane, holding hover intent, and assert it took focus without the browser's focus scroll and was bottom-aligned by a smooth scroll of the view's scroller, reported to the view. */
  function pressAndExpectRevealed(
    hovered: HTMLElement,
    onSmoothScroll: (scroller: HTMLElement) => void,
    unhide: (card: HTMLElement) => void
  ): void {
    const port = hovered.parentElement!.parentElement!;
    const focus = vi.spyOn(hovered, 'focus');
    pressArrowDown();
    expect(unhide).toHaveBeenCalledExactlyOnceWith(hovered);
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(document.activeElement).toBe(hovered);
    raf.flush();
    raf.flush();
    expect(port.scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 40,
      behavior: 'smooth',
    });
    expect(onSmoothScroll).toHaveBeenCalledExactlyOnceWith(port);
  }

  it('reveals the hovered card a press starts navigation from', () => {
    const { container, hovered, onSmoothScroll, unhide, handle } = setup(100, {
      hoveredTop: 380,
    });
    cleanup = handle.cleanup;
    // No ring yet: this press starts navigation
    setKeyboardNavActive(container, false);
    pressAndExpectRevealed(hovered, onSmoothScroll, unhide);
  });

  it('reveals the hovered card that takes over an unseen ring', () => {
    const { hovered, onSmoothScroll, unhide, handle } = setup(-3000, {
      hoveredTop: 380,
    });
    cleanup = handle.cleanup;
    pressAndExpectRevealed(hovered, onSmoothScroll, unhide);
  });
});
