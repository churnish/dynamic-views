/**
 * CardViewShared's key-scroll guard: which keys stamp the scroll sources, which targets count, which reveals stamp, and when isKeyScrollRunning closes again.
 *
 * The key watch is an arrow-function field, which exists only on a constructed view, so this drives the constructed harness rather than the prototype with a stub.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'obsidian';
import { KEY_SCROLL_MAX_MS } from '../../src/core/constants';
import { revealIfClipped } from '../../src/core/keyboard-nav';
import { CardViewHarness } from '../helpers/card-view-harness';
import { installFakeRaf, type FakeRaf } from '../helpers/frame-queue';
import { pressKey as press } from '../helpers/scroll-port';

// The slip reveal's contract here is when it runs and where, not how it scrolls, which tests/core/keyboard-nav-reveal-plan.test.ts covers
vi.mock('../../src/core/keyboard-nav', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/keyboard-nav')>()),
  revealIfClipped: vi.fn(),
}));

/** card-view-shared.ts's GLIDE_QUIET_MS and GLIDE_HOLD_CAP_MS, which it keeps to itself. */
const GLIDE_QUIET_MS = 80;
const GLIDE_HOLD_CAP_MS = 1500;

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

/** Makes `card` consume the keys a card's own keydown handler acts on, as arrow navigation and Enter or Space do. */
function consumeKeys(card: HTMLElement): void {
  card.addEventListener('keydown', (e) => e.preventDefault());
}

beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.mocked(revealIfClipped).mockClear();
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

  it('a key on another Grid or Masonry view stamps only that view', () => {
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

  /** A base in a Live Preview note: the leaf's editor holds the base, toolbar search included, in a contenteditable="false" widget. */
  function embedView() {
    const leaf = document.body.appendChild(document.createElement('div'));
    leaf.className = 'workspace-leaf';
    const editor = leaf.appendChild(document.createElement('div'));
    editor.setAttribute('contenteditable', 'true');
    const line = editor.appendChild(document.createElement('div'));
    const widget = editor.appendChild(document.createElement('div'));
    widget.setAttribute('contenteditable', 'false');
    const search = widget.appendChild(document.createElement('input'));
    const scrollEl = widget.appendChild(document.createElement('div'));
    const containerEl = scrollEl.appendChild(document.createElement('div'));
    const view = new CardViewHarness(scrollEl, containerEl);
    const placed = vi
      .spyOn(
        view as unknown as { placeTabStopInPane(): void },
        'placeTabStopInPane'
      )
      .mockImplementation(() => {});
    return { scrollEl, line, search, placed };
  }

  // The editor keeps Tab, so focus never moves into the view
  it('leaves the stop alone, and holds no gesture, for a Tab typed in the note around an embed', () => {
    const { scrollEl, line, placed } = embedView();
    scrollEl.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));

    press(line, 'Tab');

    expect(placed).not.toHaveBeenCalled();
    expect(scrollEl.classList.contains('dynamic-views-glide-hold')).toBe(false);
  });

  it("places the stop for a Tab from the embed's own toolbar search, which hands Tab on", () => {
    const { search, placed } = embedView();
    press(search, 'Tab');
    expect(placed).toHaveBeenCalledTimes(1);
  });
});

// A trackpad gesture is latched to one scroller for its whole life, and only its first wheel event arrives cancelable: a Tab into the view mid-scroll hides the scroller's overflow until the gesture goes quiet or a new one begins
describe('gesture held at the Tab press', () => {
  const HOLD = 'dynamic-views-glide-hold';
  const KILL = 'dynamic-views-momentum-kill';
  let raf: FakeRaf;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    raf = installFakeRaf();
  });

  afterEach(() => {
    raf.restore();
    vi.useRealTimers();
    Platform.isDesktopApp = true;
  });

  /** Moves the mocked clock and the fake timers together, a millisecond at a time, so each timer reads the time it fires at. */
  function advance(ms: number): void {
    for (let i = 0; i < ms; i++) {
      now += 1;
      vi.advanceTimersByTime(1);
    }
  }

  /** One wheel event; `first` marks a new gesture's first event, the only one Chromium sends cancelable. */
  function wheel(el: HTMLElement, first = false): void {
    el.dispatchEvent(
      new WheelEvent('wheel', { deltaY: 20, bubbles: true, cancelable: first })
    );
  }

  /** A view whose card focus can land on, with its scroller's listener calls recorded from here on. */
  function tabView() {
    const fixture = makeLeafView();
    vi.spyOn(
      fixture.view as unknown as { placeTabStopInPane(): void },
      'placeTabStopInPane'
    ).mockImplementation(() => {});
    (
      fixture.view as unknown as {
        cardContainerRef: { current: HTMLElement | null };
      }
    ).cardContainerRef.current = fixture.card.parentElement;
    fixture.card.dataset.path = 'a.md';
    fixture.card.tabIndex = -1;
    const addListener = vi.spyOn(fixture.scrollEl, 'addEventListener');
    const removeListener = vi.spyOn(fixture.scrollEl, 'removeEventListener');
    return { ...fixture, addListener, removeListener };
  }

  /** The Tab keydown from the toolbar search, then focus landing on the card, as the browser moves it after the keydown. */
  function tabIn({ search, card }: ReturnType<typeof tabView>): void {
    press(search, 'Tab');
    card.focus();
  }

  /** The wheel listener the hold added, or undefined. */
  function holdListener(
    addListener: ReturnType<typeof tabView>['addListener']
  ): unknown[] | undefined {
    return addListener.mock.calls.find(([type]) => type === 'wheel');
  }

  it('hides the overflow at a Tab mid-gesture, until the gesture goes quiet', () => {
    const fixture = tabView();
    const { scrollEl } = fixture;
    wheel(scrollEl);
    tabIn(fixture);
    expect(scrollEl.classList.contains(HOLD)).toBe(true);

    // The glide's tail keeps it held, for the quiet gap after its latest event
    advance(60);
    wheel(scrollEl);
    advance(GLIDE_QUIET_MS - 1);
    expect(scrollEl.classList.contains(HOLD)).toBe(true);

    advance(1);
    expect(scrollEl.classList.contains(HOLD)).toBe(false);
  });

  // No card takes focus here: jsdom's focus arms a timer of its own
  it('wakes only when a limit can have passed, rather than polling', () => {
    const setTimer = vi.spyOn(window, 'setTimeout');
    const fixture = tabView();
    wheel(fixture.scrollEl);
    press(fixture.search, 'Tab');

    advance(GLIDE_QUIET_MS);

    expect(fixture.scrollEl.classList.contains(HOLD)).toBe(false);
    expect(setTimer).toHaveBeenCalledTimes(1);
  });

  it("lets a new gesture through at its first event, while the held one's events keep coming", () => {
    const fixture = tabView();
    const { scrollEl } = fixture;
    wheel(scrollEl);
    tabIn(fixture);
    wheel(scrollEl);
    expect(scrollEl.classList.contains(HOLD)).toBe(true);
    wheel(scrollEl, true);
    expect(scrollEl.classList.contains(HOLD)).toBe(false);
  });

  it('listens for that first event non-passively, and only while the hold lasts', () => {
    const fixture = tabView();
    wheel(fixture.scrollEl);
    tabIn(fixture);

    const added = holdListener(fixture.addListener);
    expect(added).toEqual(['wheel', expect.any(Function), { passive: false }]);
    expect(fixture.removeListener).not.toHaveBeenCalled();

    advance(GLIDE_QUIET_MS);
    expect(fixture.removeListener).toHaveBeenCalledWith('wheel', added![1]);
  });

  // The glide slips a few pixels between the keydown and the hidden overflow taking effect
  it('reveals the focused card two frames after the Tab, instantly, in the view scroller', () => {
    const fixture = tabView();
    const { scrollEl, card } = fixture;
    wheel(scrollEl);
    tabIn(fixture);

    raf.flush();
    expect(revealIfClipped).not.toHaveBeenCalled();
    raf.flush();

    expect(revealIfClipped).toHaveBeenCalledExactlyOnceWith(card, scrollEl, {
      instant: true,
    });
  });

  // A new swipe is the user moving the pane on purpose
  it('reveals nothing once a new gesture has begun', () => {
    const fixture = tabView();
    wheel(fixture.scrollEl);
    tabIn(fixture);
    wheel(fixture.scrollEl, true);

    raf.flush();
    raf.flush();

    expect(revealIfClipped).not.toHaveBeenCalled();
  });

  it('holds with the plain momentum kill off desktop, with no first-event listener', () => {
    Platform.isDesktopApp = false;
    const fixture = tabView();
    const { scrollEl } = fixture;
    wheel(scrollEl);
    tabIn(fixture);

    expect(scrollEl.classList.contains(KILL)).toBe(true);
    expect(scrollEl.classList.contains(HOLD)).toBe(false);
    expect(holdListener(fixture.addListener)).toBeUndefined();

    // Nothing reads a new gesture's first event, so only the quiet gap ends it
    wheel(scrollEl, true);
    expect(scrollEl.classList.contains(KILL)).toBe(true);
    advance(GLIDE_QUIET_MS);
    expect(scrollEl.classList.contains(KILL)).toBe(false);
  });

  it("ends at the view's teardown, listener and timer included", () => {
    const fixture = tabView();
    const { scrollEl } = fixture;
    wheel(scrollEl);
    // No card takes focus, whose jsdom timer the count below would include
    press(fixture.search, 'Tab');
    const added = holdListener(fixture.addListener);

    (
      fixture.view as unknown as { teardownResizeSettle(): void }
    ).teardownResizeSettle();

    expect(scrollEl.classList.contains(HOLD)).toBe(false);
    expect(fixture.removeListener).toHaveBeenCalledWith('wheel', added![1]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('holds nothing at a Tab with no gesture under way, so a swipe right after scrolls', () => {
    const fixture = tabView();
    tabIn(fixture);
    expect(fixture.scrollEl.classList.contains(HOLD)).toBe(false);
  });

  it('holds nothing once the last gesture has gone quiet', () => {
    const fixture = tabView();
    wheel(fixture.scrollEl);
    now += 100;
    tabIn(fixture);
    expect(fixture.scrollEl.classList.contains(HOLD)).toBe(false);
  });

  it('ends the hold after the cap, should the wheel events never pause', () => {
    const fixture = tabView();
    const { scrollEl } = fixture;
    wheel(scrollEl);
    tabIn(fixture);
    for (let t = 20; t < GLIDE_HOLD_CAP_MS; t += 20) {
      advance(20);
      wheel(scrollEl);
    }
    advance(19);
    expect(scrollEl.classList.contains(HOLD)).toBe(true);

    advance(1);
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

  it('ends the kill after two frames, as it reveals the focused card in the view scroller', () => {
    Platform.isMobile = true;
    const raf = installFakeRaf();
    try {
      const { scrollEl, search, card, view } = tabView(true);
      (
        view as unknown as {
          cardContainerRef: { current: HTMLElement | null };
        }
      ).cardContainerRef.current = card.parentElement;
      card.dataset.path = 'a.md';
      card.tabIndex = -1;
      press(search, 'Tab');
      card.focus();

      raf.flush();
      expect(scrollEl.classList.contains(KILL)).toBe(true);
      raf.flush();

      expect(scrollEl.classList.contains(KILL)).toBe(false);
      expect(revealIfClipped).toHaveBeenCalledExactlyOnceWith(card, scrollEl, {
        instant: true,
      });
    } finally {
      raf.restore();
    }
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
