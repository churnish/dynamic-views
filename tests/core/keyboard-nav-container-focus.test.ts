import { afterEach, describe, expect, it } from 'vitest';
import {
  holdKeyboardNavAcrossDelete,
  initializeContainerFocus,
  setKeyboardNavActive,
  type FocusManagedContainer,
} from '../../src/core/keyboard-nav';

/**
 * initializeContainerFocus owns the two focus events that switch the ring on and off without an arrow key: a Tab into a card turns it on, and focus leaving the view's cards turns it off. Events are dispatched by hand, since jsdom neither sets `relatedTarget` reliably nor matches `:focus-visible`.
 */

function makeView(): FocusManagedContainer {
  const container: FocusManagedContainer = document.createElement('div');
  container.className = 'dynamic-views-grid';
  document.body.appendChild(container);
  return container;
}

function makeCard(parent: HTMLElement): HTMLElement {
  const card = parent.createDiv('card');
  card.tabIndex = -1;
  return card;
}

/** Makes `card` answer `:focus-visible` as a keyboard focus does. */
function matchFocusVisible(card: HTMLElement): void {
  const matches = card.matches.bind(card);
  card.matches = (selector: string) =>
    selector === ':focus-visible' || matches(selector);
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

  function init(container: FocusManagedContainer): void {
    cleanups.push(initializeContainerFocus(container));
  }

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    document.body.empty();
  });

  describe('focusin', () => {
    it('switches the ring on for a keyboard focus on a card', () => {
      const container = makeView();
      init(container);
      const card = makeCard(container);
      matchFocusVisible(card);
      focusIn(card);
      expect(container._keyboardNavActive).toBe(true);
    });

    it('leaves the ring off for a focus that is not keyboard-visible, as a click gives', () => {
      const container = makeView();
      init(container);
      focusIn(makeCard(container));
      expect(container._keyboardNavActive).toBe(false);
    });

    it('leaves the ring off for the focus an image viewer hands back as it closes', () => {
      const container = makeView();
      init(container);
      const card = makeCard(container);
      matchFocusVisible(card);
      card.dataset.viewerDismissing = 'true';
      focusIn(card);
      expect(container._keyboardNavActive).toBe(false);
    });

    it('switches the ring on for a keyboard focus inside a card', () => {
      const container = makeView();
      init(container);
      const card = makeCard(container);
      matchFocusVisible(card);
      focusIn(card.createEl('a'));
      expect(container._keyboardNavActive).toBe(true);
    });
  });

  describe('focusout', () => {
    function activeView(): {
      container: FocusManagedContainer;
      card: HTMLElement;
    } {
      const container = makeView();
      init(container);
      setKeyboardNavActive(container, true, { animate: false });
      return { container, card: makeCard(container) };
    }

    it('keeps the ring on when focus moves to another card in the same view', () => {
      const { container, card } = activeView();
      focusOut(card, makeCard(container));
      expect(container._keyboardNavActive).toBe(true);
    });

    it('switches the ring off when focus moves to a card in another view', () => {
      const { container, card } = activeView();
      const otherView = makeView();
      init(otherView);
      focusOut(card, makeCard(otherView));
      expect(container._keyboardNavActive).toBe(false);
    });

    it('switches the ring off when focus moves to something that is not a card', () => {
      const { container, card } = activeView();
      focusOut(card, document.body.createEl('input'));
      expect(container._keyboardNavActive).toBe(false);
    });

    it('switches the ring off when focus leaves for nothing at all', () => {
      const { container, card } = activeView();
      focusOut(card, null);
      expect(container._keyboardNavActive).toBe(false);
    });

    it("keeps the ring on while a delete's prompt holds focus", () => {
      const { container, card } = activeView();
      holdKeyboardNavAcrossDelete(container);
      focusOut(card, null);
      expect(container._keyboardNavActive).toBe(true);
    });
  });

  it('registers its handlers once, however often it is called', () => {
    const container = makeView();
    const cleanup = initializeContainerFocus(container);
    cleanups.push(cleanup);
    expect(initializeContainerFocus(container)).toBe(cleanup);
  });

  it('stops handling focus once cleaned up', () => {
    const container = makeView();
    initializeContainerFocus(container)();
    const card = makeCard(container);
    matchFocusVisible(card);
    focusIn(card);
    expect(container._keyboardNavActive).toBe(false);
  });
});
