/**
 * CardViewShared's key-scroll guard: which keys stamp the scroll sources, which targets count, and when isKeyScrollRunning closes again.
 *
 * The key watch is an arrow-function field, which exists only on a constructed view, so this builds a minimal subclass rather than driving the prototype with a stub. The mock Component registers nothing, so the subclass forwards registerDomEvent to the element: the guard's scrollend listener goes through it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardViewShared } from '../../src/bases/card-view-shared';
import { KEY_SCROLL_MAX_MS } from '../../src/core/constants';
import type { VirtualItem } from '../../src/core/virtual-scroll';

class KeyScrollView extends CardViewShared {
  readonly type = 'key-scroll-test';
  protected readonly viewKind = 'grid' as const;

  constructor(scrollEl: HTMLElement, containerEl: HTMLElement) {
    super({} as never);
    this.scrollEl = scrollEl;
    this.containerEl = containerEl;
    this.registerScrollSourceWatch();
  }

  // One loose signature that every overload of the real method is assignable to
  registerDomEvent(
    el: EventTarget,
    type: string,
    callback: (ev: never) => unknown,
    options?: boolean | AddEventListenerOptions
  ): void {
    el.addEventListener(type, callback, options);
  }

  onDataUpdated(): void {}
  protected teardownObservers(): void {}
  protected invalidateCardMetrics(): void {}
  protected resolveInGroupSuccessor(): number | null {
    return null;
  }
  protected getKeyboardNavContainer(): HTMLElement | null {
    return null;
  }
  protected mountVirtualItemByIndex(): HTMLElement | null {
    return null;
  }
  protected onEmbedPaneResize(): void {}

  get running(): boolean {
    return this.isKeyScrollRunning();
  }

  /** The three stamps, read past their privacy. */
  get stamps(): {
    edgeKeyAt: number;
    scrollInputAt: number;
    keyScrollAt: number;
  } {
    const self = this as unknown as Record<string, number>;
    return {
      edgeKeyAt: self.edgeKeyAt,
      scrollInputAt: self.scrollInputAt,
      keyScrollAt: self.keyScrollAt,
    };
  }

  indexOf(el: HTMLElement, renderedIndex: number): number | undefined {
    return this.currentIndexOf(el, renderedIndex);
  }

  setItems(items: VirtualItem[]): void {
    this.virtualItems = items;
  }
}

const UNSTAMPED = {
  edgeKeyAt: -Infinity,
  scrollInputAt: -Infinity,
  keyScrollAt: -Infinity,
};

let now = 1000;

/** A view in a leaf of its own, beside a second leaf standing in for the file explorer. */
function makeLeafView() {
  const leaf = document.body.appendChild(document.createElement('div'));
  leaf.className = 'workspace-leaf';
  const search = leaf.appendChild(document.createElement('input'));
  const scrollEl = leaf.appendChild(document.createElement('div'));
  const containerEl = scrollEl.appendChild(document.createElement('div'));
  const card = containerEl.appendChild(document.createElement('div'));
  card.className = 'card';
  const otherLeaf = document.body.appendChild(document.createElement('div'));
  otherLeaf.className = 'workspace-leaf';
  const explorerItem = otherLeaf.appendChild(document.createElement('div'));
  return {
    view: new KeyScrollView(scrollEl, containerEl),
    scrollEl,
    card,
    search,
    explorerItem,
  };
}

function press(target: EventTarget, key: string, init: KeyboardEventInit = {}) {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, ...init })
  );
}

beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('key-scroll guard: which keys stamp', () => {
  it('an edge key stamps the edge key and the key scroll', () => {
    const { view } = makeLeafView();

    press(document.body, 'Home');

    expect(view.stamps).toEqual({
      ...UNSTAMPED,
      edgeKeyAt: 1000,
      keyScrollAt: 1000,
    });
    expect(view.running).toBe(true);
  });

  it('Mod+Up is an edge key', () => {
    const { view, card } = makeLeafView();

    press(card, 'ArrowUp', { metaKey: true });

    expect(view.stamps).toEqual({
      ...UNSTAMPED,
      edgeKeyAt: 1000,
      keyScrollAt: 1000,
    });
  });

  it('a step key stamps scroll input and the key scroll', () => {
    const { view, card } = makeLeafView();

    press(card, 'PageDown');

    expect(view.stamps).toEqual({
      ...UNSTAMPED,
      scrollInputAt: 1000,
      keyScrollAt: 1000,
    });
  });

  it('a first Left or Right press stamps the key scroll alone', () => {
    const { view, card } = makeLeafView();

    press(card, 'ArrowRight');

    expect(view.stamps).toEqual({ ...UNSTAMPED, keyScrollAt: 1000 });
  });

  it('a Left or Right repeat stamps nothing, since its reveal jumps', () => {
    const { view, card } = makeLeafView();

    press(card, 'ArrowLeft', { repeat: true });
    press(card, 'ArrowRight', { repeat: true });

    expect(view.stamps).toEqual(UNSTAMPED);
    expect(view.running).toBe(false);
  });

  it('an Up or Down repeat still stamps, since with no card focused it scrolls natively', () => {
    const { view } = makeLeafView();

    press(document.body, 'ArrowDown', { repeat: true });

    expect(view.stamps).toEqual({
      ...UNSTAMPED,
      scrollInputAt: 1000,
      keyScrollAt: 1000,
    });
  });

  it('a key that scrolls nothing stamps nothing', () => {
    const { view, card } = makeLeafView();

    press(card, 'Enter');
    press(card, 'a');

    expect(view.stamps).toEqual(UNSTAMPED);
  });
});

describe('key-scroll guard: which targets count', () => {
  it('a key typed in a field of its own leaf stamps its source but holds no correction off', () => {
    const { view, search } = makeLeafView();

    press(search, 'PageDown');
    press(search, 'End');

    expect(view.stamps).toEqual({
      ...UNSTAMPED,
      edgeKeyAt: 1000,
      scrollInputAt: 1000,
    });
    expect(view.running).toBe(false);
  });

  it('a key aimed at another leaf stamps nothing', () => {
    const { view, explorerItem } = makeLeafView();

    press(explorerItem, 'Home');
    press(explorerItem, 'PageDown');
    press(explorerItem, 'ArrowRight');

    expect(view.stamps).toEqual(UNSTAMPED);
    expect(view.running).toBe(false);
  });

  it('a key on another card view stamps only that view', () => {
    const first = makeLeafView();
    const second = makeLeafView();

    press(second.card, 'PageDown');

    expect(first.view.running).toBe(false);
    expect(second.view.running).toBe(true);
  });

  it('a view in no leaf counts keys inside its own scroller only', () => {
    const scrollEl = document.body.appendChild(document.createElement('div'));
    const containerEl = scrollEl.appendChild(document.createElement('div'));
    const card = containerEl.appendChild(document.createElement('div'));
    const elsewhere = document.body.appendChild(document.createElement('div'));
    const view = new KeyScrollView(scrollEl, containerEl);

    press(elsewhere, 'Home');
    expect(view.running).toBe(false);

    press(card, 'Home');
    expect(view.running).toBe(true);
  });
});

describe('key-scroll guard: when it closes', () => {
  it("the pane's scrollend closes it, and a later key opens it again", () => {
    const { view, scrollEl } = makeLeafView();
    press(document.body, 'PageDown');

    now = 1150;
    scrollEl.dispatchEvent(new Event('scrollend'));
    expect(view.running).toBe(false);

    now = 1200;
    press(document.body, 'PageUp');
    expect(view.running).toBe(true);
  });

  it('closes on its own after KEY_SCROLL_MAX_MS when no scrollend comes', () => {
    const { view } = makeLeafView();
    press(document.body, 'End');

    now = 1000 + KEY_SCROLL_MAX_MS - 1;
    expect(view.running).toBe(true);

    now = 1000 + KEY_SCROLL_MAX_MS;
    expect(view.running).toBe(false);
  });
});

describe('currentIndexOf', () => {
  const item = (index: number, el: HTMLElement | null) =>
    ({ index, el }) as VirtualItem;

  it('reads the index a group collapse renumbered the card to, not the one it rendered at', () => {
    const { view } = makeLeafView();
    const card = document.createElement('div');
    view.setItems([item(0, null), item(1, card)]);

    expect(view.indexOf(card, 4)).toBe(1);
  });

  it('keeps the rendered index while it still names the card', () => {
    const { view } = makeLeafView();
    const card = document.createElement('div');
    view.setItems([item(0, null), item(1, card)]);

    expect(view.indexOf(card, 1)).toBe(1);
  });

  it('finds nothing for a card no item renders', () => {
    const { view } = makeLeafView();
    view.setItems([item(0, null)]);

    expect(view.indexOf(document.createElement('div'), 0)).toBeUndefined();
  });
});
