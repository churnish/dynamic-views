import { afterEach, describe, expect, it } from 'vitest';
import {
  holdKeyboardNavAcrossDelete,
  initializeContainerFocus,
  isKeyboardNavActive,
  setKeyboardNavActive,
} from '../../src/core/keyboard-nav/focus-state';
import {
  makeCard,
  makeGridContainer,
  rect,
  stubFocusVisible,
} from '../helpers/scroll-port';

/**
 * initializeContainerFocus owns the two focus events that switch the ring on and off without an arrow key: a Tab into a card turns it on, and focus leaving the view's cards turns it off. Events are dispatched by hand, since jsdom neither sets `relatedTarget` reliably nor tells a keyboard focus from a click by `:focus-visible`.
 */

/** A card in `parent`; where it sits on screen plays no part in focus handling. */
function addCard(parent: HTMLElement): HTMLElement {
  return makeCard(parent, rect(0, 0, 80, 60));
}

function focusIn(target: HTMLElement): void {
  target.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
}

function focusOut(from: HTMLElement, to: EventTarget | null): void {
  from.dispatchEvent(
    new FocusEvent('focusout', { bubbles: true, relatedTarget: to })
  );
}

describe('initializeContainerFocus', () => {
  const cleanups: (() => void)[] = [];

  function init(container: HTMLElement): void {
    cleanups.push(initializeContainerFocus(container));
  }

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    document.body.empty();
  });

  describe('focusin', () => {
    it('switches the ring on for a keyboard focus on a card', () => {
      const container = makeGridContainer();
      init(container);
      const card = addCard(container);
      stubFocusVisible(card, true);
      focusIn(card);
      expect(isKeyboardNavActive(container)).toBe(true);
    });

    it('leaves the ring off for a focus that is not keyboard-visible, as a click gives', () => {
      const container = makeGridContainer();
      init(container);
      const card = addCard(container);
      stubFocusVisible(card, false);
      focusIn(card);
      expect(isKeyboardNavActive(container)).toBe(false);
    });

    it('leaves the ring off for the focus an image viewer hands back as it closes', () => {
      const container = makeGridContainer();
      init(container);
      const card = addCard(container);
      stubFocusVisible(card, true);
      // The value closeImageViewer's teardown writes
      card.dataset.viewerDismissing = '1';
      focusIn(card);
      expect(isKeyboardNavActive(container)).toBe(false);
    });

    // `:focus-visible` matches the focused element alone, so a Tab onto a control inside a card leaves the card unmatched: the control's own indicator shows, not the ring
    it('leaves the ring off for a keyboard focus on a control inside a card', () => {
      const container = makeGridContainer();
      init(container);
      const link = addCard(container).createEl('a');
      stubFocusVisible(link, true);
      focusIn(link);
      expect(isKeyboardNavActive(container)).toBe(false);
    });
  });

  describe('focusout', () => {
    function activeView(): {
      container: HTMLElement;
      card: HTMLElement;
    } {
      const container = makeGridContainer();
      init(container);
      setKeyboardNavActive(container, true, { animate: false });
      return { container, card: addCard(container) };
    }

    it('keeps the ring on when focus moves to another card in the same view', () => {
      const { container, card } = activeView();
      focusOut(card, addCard(container));
      expect(isKeyboardNavActive(container)).toBe(true);
    });

    it('switches the ring off when focus moves to a card in another view', () => {
      const { container, card } = activeView();
      const otherView = makeGridContainer();
      init(otherView);
      focusOut(card, addCard(otherView));
      expect(isKeyboardNavActive(container)).toBe(false);
    });

    it('switches the ring off when focus moves to something that is not a card', () => {
      const { container, card } = activeView();
      focusOut(card, document.body.createEl('input'));
      expect(isKeyboardNavActive(container)).toBe(false);
    });

    it('switches the ring off when focus leaves for nothing at all', () => {
      const { container, card } = activeView();
      focusOut(card, null);
      expect(isKeyboardNavActive(container)).toBe(false);
    });

    it("keeps the ring on while a delete's prompt holds focus", () => {
      const { container, card } = activeView();
      holdKeyboardNavAcrossDelete(container);
      focusOut(card, null);
      expect(isKeyboardNavActive(container)).toBe(true);
    });
  });

  it('registers its handlers once, however often it is called', () => {
    const container = makeGridContainer();
    const cleanup = initializeContainerFocus(container);
    cleanups.push(cleanup);
    expect(initializeContainerFocus(container)).toBe(cleanup);
  });

  it('stops handling focus once cleaned up', () => {
    const container = makeGridContainer();
    initializeContainerFocus(container)();
    const card = addCard(container);
    stubFocusVisible(card, true);
    focusIn(card);
    expect(isKeyboardNavActive(container)).toBe(false);
  });
});
