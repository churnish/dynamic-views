/**
 * A card's keyboard handling, driven through renderCard against the real keyboard-nav module: Enter/Space, Escape, arrows, the delete key, the Mod+Arrow open, and the roving tab stop.
 *
 * A suite of its own because tests/bases/shared-renderer.test.ts mocks keyboard-nav away. jsdom lays nothing out, so no card has a scroll port and every reveal takes the `nearest` path, through a stubbed scrollIntoView.
 */

import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Platform, Scope, TFile } from 'obsidian';
import type { BasesEntry } from 'obsidian';
import { SharedCardRenderer } from '../../src/bases/shared-renderer';
import type { CardData, CardHandle } from '../../src/core/card-data';
import {
  isKeyboardNavActive,
  readKeyboardNavHold,
  setKeyboardNavActive,
} from '../../src/core/keyboard-nav/focus-state';
import {
  toVirtualCardRect,
  type VirtualCardRect,
} from '../../src/core/keyboard-nav/nav-target';
import { VIEW_DEFAULTS } from '../../src/constants';
import type { ResolvedSettings } from '../../src/types';
import { flushMicrotasks } from '../helpers/async';
import { noticeLog, resetNoticeLog } from '../__mocks__/obsidian';

// The real pair reads matchMedia, which jsdom lacks; no card here needs hover
vi.mock('../../src/core/hover-and-touch', () => ({
  canHover: vi.fn(() => false),
  canHoverInput: vi.fn(() => false),
  canPrimaryHover: vi.fn(() => false),
  isHoverPointer: vi.fn(() => false),
  setInteractSource: vi.fn(),
  setupHoverIntent: vi.fn(),
  setupTouchPress: vi.fn(),
}));

// The Mod+Arrow open's contract here is when its completion hands focus back, not which pane it opens in, which tests/core/pane-target.test.ts covers
const paneTarget = vi.hoisted(() => ({
  getOwningLeaf: vi.fn(),
  openFileAtTarget: vi.fn(),
  resolveNavigateOpenPlan: vi.fn(),
}));
vi.mock('../../src/core/pane-target', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/pane-target')>()),
  ...paneTarget,
}));

const NOTE_ENTRY = { file: { basename: 'Note' } } as unknown as BasesEntry;
const SETTINGS = { ...VIEW_DEFAULTS } as ResolvedSettings;
const CARD_WIDTH = 100;
const CARD_HEIGHT = 80;

/** jsdom has no ResizeObserver, and renderCard reads one off the card's own window. */
class InertResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeApp() {
  return {
    isMobile: false,
    scope: new Scope(),
    workspace: {
      trigger: vi.fn(),
      openLinkText: vi.fn(),
      setActiveLeaf: vi.fn(),
    },
    vault: {
      getAbstractFileByPath: vi.fn((path: string) =>
        Object.assign(new TFile(), { path })
      ),
    },
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
    fileManager: { promptForDeletion: vi.fn() },
  };
}

type TestApp = ReturnType<typeof makeApp>;

/** One rendered row of cards in a Grid-like container, with the hooks a view would hand renderCard. */
interface Fixture {
  app: TestApp;
  renderer: SharedCardRenderer;
  container: HTMLElement;
  handles: CardHandle[];
  cards: HTMLElement[];
  hooks: {
    onFocusChange: ReturnType<typeof vi.fn>;
    onCardDeleteRequested: ReturnType<typeof vi.fn>;
    onCardDeleteSettled: ReturnType<typeof vi.fn>;
  };
  /** Render one more card at `index`, as a view's mount would, with the tab stop seeded from `focusableCardIndex`. */
  mount: (index: number, focusableCardIndex: number) => CardHandle;
}

/** `slots` renders each card into a slot of its own, as both views do, rather than straight into the container. */
function renderRow(
  count: number,
  focusableCardIndex = 0,
  slots = false
): Fixture {
  const app = makeApp();
  const renderer = new SharedCardRenderer(app as never, {} as never, {
    current: null,
  });
  const container = document.createElement('div');
  container.className = 'dynamic-views-grid';
  document.body.appendChild(container);
  const containerRef = { current: container };
  const handles: CardHandle[] = [];
  const hooks = {
    onFocusChange: vi.fn(),
    onCardDeleteRequested: vi.fn(),
    onCardDeleteSettled: vi.fn(),
  };
  const rects = (): VirtualCardRect[] =>
    handles.map((handle, index) =>
      toVirtualCardRect(
        {
          x: index * CARD_WIDTH,
          y: 0,
          width: CARD_WIDTH,
          height: CARD_HEIGHT,
          el: handle.el.isConnected ? handle.el : null,
        },
        index,
        0
      )
    );
  const mount = (index: number, focusable: number): CardHandle => {
    const parent = slots
      ? container.appendChild(document.createElement('div'))
      : container;
    const handle = renderer.renderCard(
      parent,
      { path: `Note ${index}.md`, title: `Note ${index}` } as CardData,
      NOTE_ENTRY,
      SETTINGS,
      {
        index,
        focusableCardIndex: focusable,
        containerRef,
        ...hooks,
        getVirtualRects: rects,
        onMountItem: () => null,
      }
    );
    handle.el.scrollIntoView = vi.fn();
    handles[index] = handle;
    return handle;
  };
  for (let index = 0; index < count; index++) mount(index, focusableCardIndex);
  return {
    app,
    renderer,
    container,
    handles,
    cards: handles.map((handle) => handle.el),
    hooks,
    mount,
  };
}

function press(
  target: HTMLElement,
  key: string,
  init: KeyboardEventInit = {}
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

/** The scope a focused card pushed. The mock Scope keeps its handlers in registration order: Mod+Enter, then the delete key. */
function pushedScope(app: TestApp): Scope & {
  handlers: Array<(e: KeyboardEvent) => unknown>;
} {
  const calls = app.keymap.pushScope.mock.calls;
  return calls[calls.length - 1][0] as never;
}

const tabIndices = (cards: readonly HTMLElement[]) =>
  cards.map((card) => card.tabIndex);

let renderers: SharedCardRenderer[] = [];

beforeEach(() => {
  (window as unknown as { ResizeObserver: unknown }).ResizeObserver =
    InertResizeObserver;
  resetNoticeLog();
});

afterEach(() => {
  for (const renderer of renderers) renderer.cleanup(true);
  renderers = [];
  document.body.replaceChildren();
  vi.clearAllMocks();
});

/** renderRow, with the renderer torn down after the test so no Mod release listener outlives it. */
function row(count: number, focusableCardIndex = 0, slots = false): Fixture {
  const fixture = renderRow(count, focusableCardIndex, slots);
  renderers.push(fixture.renderer);
  return fixture;
}

describe('card keydown: Enter and Space', () => {
  it.each(['Enter', ' '])('%j on the card opens its note', (key) => {
    const { app, cards } = row(1);
    cards[0].focus();

    const event = press(cards[0], key);

    expect(app.workspace.openLinkText).toHaveBeenCalledWith(
      'Note 0.md',
      '',
      false
    );
    expect(event.defaultPrevented).toBe(true);
  });

  it('Space on a checkbox inside the card toggles the checkbox, not the note', () => {
    const { app, cards } = row(1);
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    cards[0].appendChild(checkbox);
    checkbox.focus();

    const event = press(checkbox, ' ');

    expect(app.workspace.openLinkText).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});

describe('card keydown: Escape', () => {
  it('switches the ring off and takes focus off the card', () => {
    const { cards, container } = row(1);
    cards[0].focus();
    setKeyboardNavActive(container, true);

    press(cards[0], 'Escape');

    expect(isKeyboardNavActive(container)).toBe(false);
    expect(container.classList.contains('dynamic-views-keyboard-nav')).toBe(
      false
    );
    expect(document.activeElement).not.toBe(cards[0]);
  });
});

describe('card keydown: arrows', () => {
  it('moves focus to the neighboring card, switches the ring on and reports the target once', () => {
    const { cards, container, hooks } = row(3);
    cards[0].focus();
    hooks.onFocusChange.mockClear();

    const event = press(cards[0], 'ArrowRight');

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(cards[1]);
    expect(isKeyboardNavActive(container)).toBe(true);
    // The target's own focus listener is the one report; the navigate callback no longer makes a second
    expect(hooks.onFocusChange).toHaveBeenCalledTimes(1);
    expect(hooks.onFocusChange).toHaveBeenCalledWith(cards[1], 1);
  });
});

describe('roving tab stop', () => {
  it('seeds the stop on the card at the recorded index', () => {
    const { cards } = row(3, 1);

    expect(tabIndices(cards)).toEqual([-1, 0, -1]);
  });

  it('puts the stop on the first card when the recorded card is not among them', () => {
    const { cards } = row(3, 7);

    expect(tabIndices(cards)).toEqual([0, -1, -1]);
  });

  it('moves the stop to whichever card takes focus, arrow navigation included', () => {
    const { cards } = row(3);

    cards[2].focus();
    expect(tabIndices(cards)).toEqual([-1, -1, 0]);

    press(cards[2], 'ArrowLeft');
    expect(document.activeElement).toBe(cards[1]);
    expect(tabIndices(cards)).toEqual([-1, 0, -1]);
  });

  it('hands the stop to the first card still mounted when its card unmounts, and gives it back when that card remounts', () => {
    const fixture = row(3);
    const { cards, handles } = fixture;
    cards[2].focus();
    cards[2].blur();

    handles[2].cleanup();
    cards[2].remove();
    expect(tabIndices(cards.slice(0, 2))).toEqual([0, -1]);

    // The view's recorded index is still 2, so the remounted card takes the stop back from its stand-in
    const remounted = fixture.mount(2, 2).el;
    expect(tabIndices([cards[0], cards[1], remounted])).toEqual([-1, -1, 0]);
  });

  it("hands the stop to the next slot's card without querying the container when the window's first card scrolls away", () => {
    const { cards, container, handles } = row(3, 0, true);
    const query = vi.spyOn(container, 'querySelector');

    handles[0].cleanup();
    cards[0].remove();

    expect(tabIndices(cards.slice(1))).toEqual([0, -1]);
    expect(query).not.toHaveBeenCalled();
  });

  it('keeps the stop on a mounted last-focused card when a card mounts at a stale recorded index', () => {
    const fixture = row(2);
    fixture.cards[1].focus();

    // A group collapse renumbered the focused card from 2 to 1, so the index the view still records names the card mounting here
    const mounted = fixture.mount(2, 2).el;

    expect(tabIndices([...fixture.cards, mounted])).toEqual([-1, 0, -1]);
  });

  it('leaves no stop behind once the renderer is cleaned up, so the next render seeds afresh', () => {
    const fixture = row(2);
    fixture.cards[1].focus();
    fixture.renderer.cleanup();

    const next = fixture.mount(0, 0).el;

    expect(next.tabIndex).toBe(0);
  });
});

describe('card key scope', () => {
  it('is built at the first focus and reused for later ones', () => {
    const { app, cards } = row(1);
    expect(app.keymap.pushScope).not.toHaveBeenCalled();

    cards[0].focus();
    const first = pushedScope(app);
    cards[0].blur();
    cards[0].focus();

    expect(app.keymap.pushScope).toHaveBeenCalledTimes(2);
    expect(pushedScope(app)).toBe(first);
    expect(app.keymap.popScope).toHaveBeenCalledWith(first);
  });

  it('is popped when a focused card unmounts', () => {
    const { app, cards, handles } = row(1);
    cards[0].focus();
    const scope = pushedScope(app);

    handles[0].cleanup();

    expect(app.keymap.popScope).toHaveBeenCalledWith(scope);
  });
});

describe('card delete key', () => {
  const RING_HELD_CLASS = 'dynamic-views-ring-held';

  /** Focus the first card with the ring showing, press the delete key, and hand back the prompt's pending answer. Focus moves to a stand-in for the confirmation modal, as Obsidian's does. */
  function startDelete() {
    const fixture = row(2);
    const prompt = deferred<boolean>();
    fixture.app.fileManager.promptForDeletion.mockReturnValue(prompt.promise);
    fixture.cards[0].focus();
    setKeyboardNavActive(fixture.container, true);
    const modal = document.body.appendChild(document.createElement('button'));

    const handled = pushedScope(fixture.app).handlers[1](
      new KeyboardEvent('keydown', {
        key: Platform.isMacOS ? 'Backspace' : 'Delete',
      })
    );
    modal.focus();
    return { ...fixture, prompt, handled };
  }

  it('records the delete, holds nav and draws the ring while the prompt is open', () => {
    const { cards, container, hooks, handled } = startDelete();

    expect(handled).toBe(false);
    expect(hooks.onCardDeleteRequested).toHaveBeenCalledWith('Note 0.md');
    expect(readKeyboardNavHold(container).held).toBe(true);
    expect(cards[0].classList.contains(RING_HELD_CLASS)).toBe(true);
    // The modal's focusout from the card left the ring on
    expect(isKeyboardNavActive(container)).toBe(true);
  });

  it('settles a confirmed delete: drops the held ring, keeps the hold to its ceiling and reports the settle', async () => {
    const { cards, container, hooks, prompt } = startDelete();

    prompt.resolve(true);
    await flushMicrotasks();

    expect(cards[0].classList.contains(RING_HELD_CLASS)).toBe(false);
    expect(readKeyboardNavHold(container).held).toBe(true);
    expect(readKeyboardNavHold(container).ceilingArmed).toBe(true);
    expect(hooks.onCardDeleteSettled).toHaveBeenCalledWith('Note 0.md');
    expect(hooks.onCardDeleteRequested).not.toHaveBeenCalledWith(null);
  });

  it('abandons a canceled delete: forgets the record, releases the hold and refocuses the card', async () => {
    const { cards, container, hooks, prompt } = startDelete();

    prompt.resolve(false);
    await flushMicrotasks();

    expect(hooks.onCardDeleteRequested).toHaveBeenLastCalledWith(null);
    expect(readKeyboardNavHold(container).held).toBe(false);
    expect(cards[0].classList.contains(RING_HELD_CLASS)).toBe(false);
    expect(document.activeElement).toBe(cards[0]);
    expect(hooks.onCardDeleteSettled).not.toHaveBeenCalled();
    expect(noticeLog).toEqual([]);
  });

  it('abandons a failed delete the same way, and says it failed', async () => {
    const { cards, container, hooks, prompt } = startDelete();

    prompt.reject(new Error('locked'));
    await flushMicrotasks();

    expect(hooks.onCardDeleteRequested).toHaveBeenLastCalledWith(null);
    expect(readKeyboardNavHold(container).held).toBe(false);
    expect(cards[0].classList.contains(RING_HELD_CLASS)).toBe(false);
    expect(document.activeElement).toBe(cards[0]);
    expect(hooks.onCardDeleteSettled).not.toHaveBeenCalled();
    expect(noticeLog).toEqual(['Failed to delete file']);
  });
});

describe('Mod+Arrow open', () => {
  const MOD = { metaKey: true, ctrlKey: true };

  /** A row whose opens each wait on their own deferred, in the order they start. */
  function rowWithPendingOpens(count: number) {
    const fixture = row(count);
    const leaf = { id: 'base-leaf' };
    const opens: Deferred<void>[] = [];
    paneTarget.getOwningLeaf.mockReturnValue(leaf);
    paneTarget.resolveNavigateOpenPlan.mockReturnValue({
      target: 'tab',
      retainFocus: true,
    });
    paneTarget.openFileAtTarget.mockImplementation(() => {
      const open = deferred<void>();
      opens.push(open);
      return open.promise;
    });
    return { ...fixture, leaf, opens };
  }

  it('opens on every press, and only the newest open hands focus back', async () => {
    const { app, cards, leaf, opens } = rowWithPendingOpens(3);
    cards[0].focus();
    const focusB = vi.spyOn(cards[1], 'focus');
    const focusC = vi.spyOn(cards[2], 'focus');

    press(cards[0], 'ArrowRight', MOD);
    press(cards[1], 'ArrowRight', { ...MOD, repeat: true });
    expect(opens).toHaveLength(2);
    expect(
      paneTarget.openFileAtTarget.mock.calls.map((call) => call[1])
    ).toEqual(['Note 1.md', 'Note 2.md']);
    focusB.mockClear();
    focusC.mockClear();

    // The first press's open lands after the second press started its own
    opens[0].resolve();
    await flushMicrotasks();
    expect(app.workspace.setActiveLeaf).not.toHaveBeenCalled();
    expect(focusB).not.toHaveBeenCalled();

    opens[1].resolve();
    await flushMicrotasks();
    expect(app.workspace.setActiveLeaf).toHaveBeenCalledTimes(1);
    expect(app.workspace.setActiveLeaf).toHaveBeenCalledWith(leaf, {
      focus: true,
    });
    expect(focusC).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('hands focus back for a hover-started open too, unless a newer one started', async () => {
    const { app, renderer, cards, opens } = rowWithPendingOpens(2);
    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', ...MOD });

    renderer.handleNavigationStart(event, cards[0]);
    renderer.handleNavigationStart(event, cards[1]);
    opens[1].resolve();
    opens[0].resolve();
    await flushMicrotasks();

    expect(app.workspace.setActiveLeaf).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(cards[1]);
  });
});
