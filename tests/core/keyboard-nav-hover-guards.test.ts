import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasOpenViewer } from '../../src/core/image-viewer';
import { setupHoverKeyboardNavigation } from '../../src/core/keyboard-nav';
import {
  isKeyboardNavActive,
  setKeyboardNavActive,
} from '../../src/core/keyboard-nav/focus-state';
import {
  makeCard,
  makeGridContainer,
  makeScrollPort,
  pressKey,
  rect,
} from '../helpers/scroll-port';

// The registry of open image viewers is module state the viewer itself fills, so the guard's cheap check is stubbed here and each test opens or closes it
vi.mock('../../src/core/image-viewer', () => ({
  hasOpenViewer: vi.fn(() => false),
}));

/**
 * The hover handler listens on the whole document, once per open view, so it sees every arrow typed anywhere in the window. These pin what it leaves alone — editors, modals, an open image viewer, presses with no card in play, a DOM-focused card's own press — and that two views' handlers settle a press the same way in either attach order.
 */

/** A Grid container in a port, the port in `parent` when one is given. */
function makeView(parent?: HTMLElement): HTMLElement {
  return makeGridContainer(makeScrollPort({ parent }));
}

/** The hover handler for `container`, with `hovered` holding hover intent. */
function attach(container: HTMLElement, hovered: HTMLElement | null) {
  const onNavigationStart = vi.fn();
  const handle = setupHoverKeyboardNavigation(
    () => hovered,
    () => container,
    onNavigationStart,
    {
      viewScroller: container.parentElement,
      onSmoothScroll: vi.fn(),
      unhide: vi.fn(),
    }
  );
  return { onNavigationStart, cleanup: handle.cleanup };
}

function pressArrowDown(target: EventTarget = document): KeyboardEvent {
  return pressKey(target, 'ArrowDown');
}

describe('hover keyboard navigation guards', () => {
  const cleanups: (() => void)[] = [];

  beforeEach(() => {
    vi.mocked(hasOpenViewer).mockReturnValue(false);
    (document.activeElement as HTMLElement | null)?.blur?.();
  });

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    vi.restoreAllMocks();
    document.body.empty();
  });

  it('leaves an arrow typed into an editor to the editor while a card holds hover intent', () => {
    const container = makeView();
    const hovered = makeCard(container, rect(0, 100, 80, 60));
    const { onNavigationStart, cleanup } = attach(container, hovered);
    cleanups.push(cleanup);
    const line = document.body
      .createDiv('cm-editor')
      .createDiv({ cls: 'cm-content', attr: { contenteditable: 'true' } })
      .createDiv('cm-line');

    const e = pressArrowDown(line);

    expect(onNavigationStart).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(hovered);
    expect(e.defaultPrevented).toBe(false);
  });

  it('leaves an arrow to an open modal', () => {
    const container = makeView();
    const hovered = makeCard(container, rect(0, 100, 80, 60));
    const { onNavigationStart, cleanup } = attach(container, hovered);
    cleanups.push(cleanup);
    document.body.createDiv('modal-container');

    pressArrowDown();

    expect(onNavigationStart).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(hovered);
  });

  it('leaves an arrow to an open image viewer', () => {
    const container = makeView();
    const hovered = makeCard(container, rect(0, 100, 80, 60));
    const { onNavigationStart, cleanup } = attach(container, hovered);
    cleanups.push(cleanup);
    vi.mocked(hasOpenViewer).mockReturnValue(true);
    document.body.createDiv('dynamic-views-image-embed is-zoomed');

    pressArrowDown();

    expect(onNavigationStart).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(hovered);
  });

  it('no longer defers to an image viewer that is closing', () => {
    const container = makeView();
    const hovered = makeCard(container, rect(0, 100, 80, 60));
    const { onNavigationStart, cleanup } = attach(container, hovered);
    cleanups.push(cleanup);
    vi.mocked(hasOpenViewer).mockReturnValue(true);
    document.body
      .createDiv('dynamic-views-image-embed is-zoomed')
      .setAttribute('data-closing', '');

    pressArrowDown();

    expect(onNavigationStart).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(hovered);
  });

  it('lets the hovered card take a press on a focused card in a Live Preview widget, which edits nothing', () => {
    // A base in a note in Live Preview: a contenteditable="false" widget inside the editor's content
    const widget = document.body
      .createDiv('cm-editor')
      .createDiv({ cls: 'cm-content', attr: { contenteditable: 'true' } })
      .createDiv({ cls: 'cm-embed-block', attr: { contenteditable: 'false' } });
    const container = makeView(widget);
    const focused = makeCard(container, rect(0, 0, 80, 60));
    const hovered = makeCard(container, rect(0, 100, 80, 60));
    focused.focus();
    const { onNavigationStart, cleanup } = attach(container, hovered);
    cleanups.push(cleanup);

    pressArrowDown(focused);

    expect(onNavigationStart).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(hovered);
  });

  it("queries nothing for a press the ring's own card handles", () => {
    const container = makeView();
    const focused = makeCard(container, rect(0, 100, 80, 60));
    focused.focus();
    setKeyboardNavActive(container, true, { animate: false });
    const { onNavigationStart, cleanup } = attach(container, null);
    cleanups.push(cleanup);
    // An open viewer would make both document guards query, so a query here means they ran ahead of the ring's early return
    vi.mocked(hasOpenViewer).mockReturnValue(true);
    const query = vi.spyOn(document, 'querySelector');

    const e = pressArrowDown(focused);

    expect(query).not.toHaveBeenCalled();
    expect(onNavigationStart).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(false);
  });

  it('queries nothing for a press with no hovered or focused card', () => {
    const container = makeView();
    makeCard(container, rect(0, 100, 80, 60));
    const { onNavigationStart, cleanup } = attach(container, null);
    cleanups.push(cleanup);
    // An open viewer would make both document guards query, so a query here means they ran ahead of the no-card return
    vi.mocked(hasOpenViewer).mockReturnValue(true);
    const query = vi.spyOn(document, 'querySelector');

    const e = pressArrowDown();

    expect(query).not.toHaveBeenCalled();
    expect(onNavigationStart).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(false);
  });

  // The card's own keydown handler switches the ring on, in tests/bases/card-keyboard.test.ts
  it("leaves a DOM-focused card's press, ring and all, to the card's own handler", () => {
    const container = makeView();
    const focused = makeCard(container, rect(0, 100, 80, 60));
    focused.focus();
    const { cleanup } = attach(container, null);
    cleanups.push(cleanup);

    const e = pressArrowDown(focused);

    expect(isKeyboardNavActive(container)).toBe(false);
    expect(document.activeElement).toBe(focused);
    expect(e.defaultPrevented).toBe(false);
  });

  it("leaves a DOM-focused card in another view to that view's handler", () => {
    const focusedView = makeView();
    const focused = makeCard(focusedView, rect(0, 100, 80, 60));
    focused.focus();
    const otherView = makeView();
    const { cleanup } = attach(otherView, null);
    cleanups.push(cleanup);

    pressArrowDown(focused);

    expect(isKeyboardNavActive(focusedView)).toBe(false);
    expect(isKeyboardNavActive(otherView)).toBe(false);
  });

  // Each view attaches its own capture listener to the document, in whatever order the views loaded
  it.each(['focused view first', 'hovered view first'])(
    "hands a ringless card's press to the card hovered in another view, with the %s",
    (order) => {
      const focusedView = makeView();
      const focused = makeCard(focusedView, rect(0, 100, 80, 60));
      focused.focus();
      const hoveredView = makeView();
      const hovered = makeCard(hoveredView, rect(0, 100, 80, 60));
      const attachFocused = () => attach(focusedView, null);
      const attachHovered = () => attach(hoveredView, hovered);
      const [first, second] =
        order === 'focused view first'
          ? [attachFocused(), attachHovered()]
          : [attachHovered(), attachFocused()];
      cleanups.push(first.cleanup, second.cleanup);

      const e = pressArrowDown(focused);

      expect(document.activeElement).toBe(hovered);
      expect(isKeyboardNavActive(hoveredView)).toBe(true);
      expect(isKeyboardNavActive(focusedView)).toBe(false);
      expect(e.defaultPrevented).toBe(true);
    }
  );
});
