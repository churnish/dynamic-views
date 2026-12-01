/**
 * CardViewShared's key-scroll guard: which keys stamp the scroll sources, which targets count, which reveals stamp, and when isKeyScrollRunning closes again.
 *
 * The key watch is an arrow-function field, which exists only on a constructed view, so this drives the constructed harness rather than the prototype with a stub.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'obsidian';
import { KEY_SCROLL_MAX_MS } from '../../src/core/constants';
import { CardViewHarness } from '../helpers/card-view-harness';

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
    view: new CardViewHarness(scrollEl, containerEl),
    scrollEl,
    card,
    search,
    explorerItem,
  };
}

function press(target: EventTarget, key: string, init: KeyboardEventInit = {}) {
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    })
  );
}

/** Makes `card` consume the keys a card's own keydown handler acts on, as arrow navigation and Enter or Space do. */
function consumeKeys(card: HTMLElement): void {
  card.addEventListener('keydown', (e) => e.preventDefault());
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

  // Only their reveal knows whether a press scrolls, and it reports the smooth scrolls it issues itself
  it('Left and Right stamp nothing, first press or repeat', () => {
    const { view, card } = makeLeafView();

    press(card, 'ArrowLeft');
    press(card, 'ArrowRight', { repeat: true });

    expect(view.stamps).toEqual(UNSTAMPED);
    expect(view.running).toBe(false);
  });

  it('a step key a card consumes stamps its input but holds no correction off', () => {
    const { view, card } = makeLeafView();
    consumeKeys(card);

    press(card, 'ArrowDown');
    press(card, ' ');

    expect(view.stamps).toEqual({ ...UNSTAMPED, scrollInputAt: 1000 });
    expect(view.running).toBe(false);
  });

  it('an edge key a card consumes still counts as an edge key, but holds no correction off', () => {
    const { view, card } = makeLeafView();
    consumeKeys(card);

    press(card, 'ArrowUp', { metaKey: true });

    expect(view.stamps).toEqual({ ...UNSTAMPED, edgeKeyAt: 1000 });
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
    const view = new CardViewHarness(scrollEl, containerEl);

    press(elsewhere, 'Home');
    expect(view.running).toBe(false);

    press(card, 'Home');
    expect(view.running).toBe(true);
  });
});

describe('key-scroll guard: reveal scrolls', () => {
  it("a reveal's smooth scroll of the pane stamps the key scroll alone", () => {
    const { view, scrollEl } = makeLeafView();

    view.reportRevealScroll(scrollEl);

    expect(view.stamps).toEqual({ ...UNSTAMPED, keyScrollAt: 1000 });
    expect(view.running).toBe(true);
  });

  it("a reveal's smooth scroll of another scroller, such as the note around a base, stamps nothing", () => {
    const { view } = makeLeafView();

    view.reportRevealScroll(document.body.createDiv());

    expect(view.stamps).toEqual(UNSTAMPED);
    expect(view.running).toBe(false);
  });

  it("the pane's scrollend closes a reveal's scroll too", () => {
    const { view, scrollEl } = makeLeafView();
    view.reportRevealScroll(scrollEl);

    now = 1200;
    scrollEl.dispatchEvent(new Event('scrollend'));

    expect(view.running).toBe(false);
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

// The stop placed at scroll idle is stale mid-scroll and after a fold, so a Tab aimed at the view places it again as it presses
describe('tab stop placed at the Tab press', () => {
  function tabView() {
    const fixture = makeLeafView();
    const placed = vi
      .spyOn(
        fixture.view as unknown as { placeTabStopInPane(): void },
        'placeTabStopInPane'
      )
      .mockImplementation(() => {});
    (
      fixture.view as unknown as {
        cardContainerRef: { current: HTMLElement | null };
      }
    ).cardContainerRef.current = fixture.card.parentElement;
    return { ...fixture, placed };
  }

  it.each([
    ['a control in its own leaf', 'search'],
    ['body', 'body'],
  ] as const)('places the stop for a Tab from %s', (_, from) => {
    const fixture = tabView();
    press(from === 'body' ? document.body : fixture.search, 'Tab');
    expect(fixture.placed).toHaveBeenCalledTimes(1);
  });

  it('places it for Shift+Tab too', () => {
    const { search, placed } = tabView();
    press(search, 'Tab', { shiftKey: true });
    expect(placed).toHaveBeenCalledTimes(1);
  });

  it('leaves the stop alone for a Tab aimed at another pane', () => {
    const { explorerItem, placed } = tabView();
    press(explorerItem, 'Tab');
    expect(placed).not.toHaveBeenCalled();
  });

  it('leaves the stop alone for a Tab from inside a card, which moves among its controls', () => {
    const { card, placed } = tabView();
    press(card, 'Tab');
    expect(placed).not.toHaveBeenCalled();
  });
});

// A trackpad gesture is latched to one scroller for its whole life, and only its first wheel event arrives cancelable: a Tab into the view mid-scroll hides the scroller's overflow until the gesture goes quiet or a new one begins
describe('gesture held at the Tab press', () => {
  const HOLD = 'dynamic-views-glide-hold';

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** One wheel event; `first` marks a new gesture's first event, the only one Chromium sends cancelable. */
  function wheel(el: HTMLElement, first = false): void {
    el.dispatchEvent(
      new WheelEvent('wheel', { deltaY: 20, bubbles: true, cancelable: first })
    );
  }

  function tabView() {
    const fixture = makeLeafView();
    vi.spyOn(
      fixture.view as unknown as { placeTabStopInPane(): void },
      'placeTabStopInPane'
    ).mockImplementation(() => {});
    return fixture;
  }

  it('hides the overflow at a Tab mid-gesture, until the gesture goes quiet', () => {
    const { scrollEl, search } = tabView();
    wheel(scrollEl);
    press(search, 'Tab');
    expect(scrollEl.classList.contains(HOLD)).toBe(true);

    // The glide's tail keeps it held
    now += 20;
    wheel(scrollEl);
    vi.advanceTimersByTime(20);
    expect(scrollEl.classList.contains(HOLD)).toBe(true);

    now += 100;
    vi.advanceTimersByTime(20);
    expect(scrollEl.classList.contains(HOLD)).toBe(false);
  });

  it("lets a new gesture through at its first event, while the held one's events keep coming", () => {
    const { scrollEl, search } = tabView();
    wheel(scrollEl);
    press(search, 'Tab');
    wheel(scrollEl);
    expect(scrollEl.classList.contains(HOLD)).toBe(true);
    wheel(scrollEl, true);
    expect(scrollEl.classList.contains(HOLD)).toBe(false);
  });

  it('holds nothing at a Tab with no gesture under way, so a swipe right after scrolls', () => {
    const { scrollEl, search } = tabView();
    press(search, 'Tab');
    expect(scrollEl.classList.contains(HOLD)).toBe(false);
  });

  it('holds nothing once the last gesture has gone quiet', () => {
    const { scrollEl, search } = tabView();
    wheel(scrollEl);
    now += 100;
    press(search, 'Tab');
    expect(scrollEl.classList.contains(HOLD)).toBe(false);
  });

  it('ends the hold after the cap, should the wheel events never pause', () => {
    const { scrollEl, search } = tabView();
    wheel(scrollEl);
    press(search, 'Tab');
    for (let t = 0; t < 1600; t += 20) {
      now += 20;
      wheel(scrollEl);
      vi.advanceTimersByTime(20);
    }
    expect(scrollEl.classList.contains(HOLD)).toBe(false);
  });
});

// A finger flick sends no wheel events: on mobile its glide shows as scroll motion, and a Tab ends it with the two-frame momentum kill
describe('touch glide stopped at the Tab press', () => {
  const KILL = 'dynamic-views-momentum-kill';

  afterEach(() => {
    Platform.isMobile = false;
  });

  function tabView(inMotion: boolean) {
    const fixture = makeLeafView();
    const view = fixture.view as unknown as {
      placeTabStopInPane(): void;
      scrollWasInMotion(): boolean;
    };
    vi.spyOn(view, 'placeTabStopInPane').mockImplementation(() => {});
    vi.spyOn(view, 'scrollWasInMotion').mockReturnValue(inMotion);
    return fixture;
  }

  it('hides the overflow at a Tab on mobile while the view still glides', () => {
    Platform.isMobile = true;
    const { scrollEl, search } = tabView(true);
    press(search, 'Tab');
    expect(scrollEl.classList.contains(KILL)).toBe(true);
  });

  it('holds nothing on mobile once the view is still', () => {
    Platform.isMobile = true;
    const { scrollEl, search } = tabView(false);
    press(search, 'Tab');
    expect(scrollEl.classList.contains(KILL)).toBe(false);
  });

  it('leaves a desktop scroll with no wheel events alone, such as a key or scrollbar scroll', () => {
    const { scrollEl, search } = tabView(true);
    press(search, 'Tab');
    expect(scrollEl.classList.contains(KILL)).toBe(false);
    expect(scrollEl.classList.contains('dynamic-views-glide-hold')).toBe(false);
  });
});
