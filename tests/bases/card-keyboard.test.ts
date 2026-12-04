/**
 * A card's keyboard handling, driven through renderCard against the real keyboard-nav module: Enter/Space, Escape, arrows, the delete key, the Mod+Arrow open, and the roving tab stop.
 *
 * A suite of its own because tests/bases/shared-renderer.test.ts mocks keyboard-nav away. jsdom lays nothing out, so no card has a scroll port and every reveal takes the `nearest` path, through a stubbed scrollIntoView.
 */

import {
  vi,
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  type Mock,
} from 'vitest';
import { Platform, Scope, TFile } from 'obsidian';
import type { BasesEntry } from 'obsidian';
import { SharedCardRenderer } from '../../src/bases/shared-renderer';
import { DynamicViewsGridView } from '../../src/bases/grid-view';
import { CardViewShared } from '../../src/bases/card-view-shared';
import type { VirtualItem } from '../../src/core/virtual-scroll';
import type { CardData, CardHandle } from '../../src/core/card-data';
import {
  initializeContainerFocus,
  isKeyboardNavActive,
  readKeyboardNavHold,
  setKeyboardNavActive,
} from '../../src/core/keyboard-nav/focus-state';
import {
  toVirtualCardRect,
  type VirtualCardRect,
} from '../../src/core/keyboard-nav/nav-target';
import { PLUGIN_SETTINGS, VIEW_DEFAULTS } from '../../src/constants';
import { MARKER_SENTINEL } from '../../src/core/constants';
import type { CardNavMemory, ResolvedSettings } from '../../src/types';
import { deferred, flushMicrotasks, type Deferred } from '../helpers/async';
import {
  makeGridContainer,
  pressKey as press,
  rect,
} from '../helpers/scroll-port';
import { noticeLog, resetNoticeLog } from '../__mocks__/obsidian';
import { InertResizeObserver } from '../helpers/resize-observer';

// The real pair reads matchMedia, which jsdom lacks; no card here needs hover
vi.mock('../../src/core/hover-and-touch', () => ({
  canHover: vi.fn(() => false),
  canHoverInput: vi.fn(() => false),
  canPrimaryHover: vi.fn(() => false),
  isHoverPointer: vi.fn(() => false),
  setInteractSource: vi.fn(),
  setupCardHoverIntent: vi.fn(),
  setupTouchPress: vi.fn(),
  subscribeCardHoverIntent: vi.fn(),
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
const SETTINGS = { ...PLUGIN_SETTINGS, ...VIEW_DEFAULTS } as ResolvedSettings;
const CARD_WIDTH = 100;
const CARD_HEIGHT = 80;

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
    onFocusChange: Mock<(path: string) => void>;
    onCardDeleteRequested: ReturnType<typeof vi.fn>;
    onCardDeleteSettled: ReturnType<typeof vi.fn>;
  };
  /** The view's cardNavMemory, whose last-focused note onFocusChange records as the view's own hooks do. */
  memory: CardNavMemory;
  /** Render one more card at `index`, as a view's mount would, for `path` or `Note <index>.md`, with any further card data in `data`. */
  mount: (index: number, path?: string, data?: Partial<CardData>) => CardHandle;
  /** What a view's full render does to the cards: the renderer's cleanup discards them all, then `paths` are drawn afresh. */
  fullRender: (paths: readonly string[]) => HTMLElement[];
  /** Removes the container's focus handlers, which the view's bindKeyboardNavContainer installs. */
  focusCleanup: () => void;
}

/** `slots` renders each card into a slot of its own, as both views do, rather than straight into the container. The container gets the focus handlers a view binds, so focus leaving the cards switches the ring off as it does in a view. */
function renderRow(
  count: number,
  slots = false,
  data?: Partial<CardData>
): Fixture {
  const app = makeApp();
  const renderer = new SharedCardRenderer(app as never, {} as never, {
    current: null,
  });
  const container = makeGridContainer();
  const focusCleanup = initializeContainerFocus(container);
  const containerRef = { current: container };
  const handles: CardHandle[] = [];
  const memory: CardNavMemory = { lastFocusedPath: null, hoveredCard: null };
  const hooks = {
    onFocusChange: vi.fn((path: string) => {
      memory.lastFocusedPath = path;
    }),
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
  const mount = (
    index: number,
    path = `Note ${index}.md`,
    extra = data
  ): CardHandle => {
    const parent = slots
      ? container.appendChild(document.createElement('div'))
      : container;
    const handle = renderer.renderCard(
      parent,
      { path, title: path.replace(/\.md$/, ''), ...extra } as CardData,
      NOTE_ENTRY,
      SETTINGS,
      {
        index,
        containerRef,
        ...hooks,
        // No card here gets hover intent, since canHoverInput is mocked false
        onHoverStart: () => {},
        onHoverEnd: () => {},
        getArrowNavigationInputs: (_cardEl, renderedIndex) => ({
          virtualRects: rects(),
          currentIndex: renderedIndex,
          rowLayout: true,
          viewScroller: null,
          onMountItem: () => null,
          unhide: () => {},
          onSmoothScroll: () => {},
        }),
      }
    );
    handle.el.scrollIntoView = vi.fn();
    handles[index] = handle;
    return handle;
  };
  for (let index = 0; index < count; index++) mount(index);
  const fullRender = (paths: readonly string[]): HTMLElement[] => {
    renderer.cleanup();
    container.replaceChildren();
    handles.length = 0;
    return paths.map((path, index) => mount(index, path).el);
  };
  return {
    app,
    renderer,
    container,
    handles,
    cards: handles.map((handle) => handle.el),
    hooks,
    memory,
    mount,
    fullRender,
    focusCleanup,
  };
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
let focusCleanups: (() => void)[] = [];

beforeEach(() => {
  (window as unknown as { ResizeObserver: unknown }).ResizeObserver =
    InertResizeObserver;
  resetNoticeLog();
});

afterEach(() => {
  for (const renderer of renderers) renderer.cleanup(true);
  renderers = [];
  for (const cleanup of focusCleanups) cleanup();
  focusCleanups = [];
  document.body.replaceChildren();
  vi.clearAllMocks();
});

/** renderRow, with the renderer and the container's focus handlers torn down after the test, so no Mod release listener outlives it. */
function row(count: number, slots = false, data?: Partial<CardData>): Fixture {
  const fixture = renderRow(count, slots, data);
  renderers.push(fixture.renderer);
  focusCleanups.push(fixture.focusCleanup);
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
    // The target's own focus listener is the one report; the navigate callback makes no second
    expect(hooks.onFocusChange).toHaveBeenCalledTimes(1);
    expect(hooks.onFocusChange).toHaveBeenCalledWith('Note 1.md');
  });

  it('switches the ring on for a press with no card to move to', () => {
    const { cards, container } = row(1);
    cards[0].focus();

    const event = press(cards[0], 'ArrowRight');

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(cards[0]);
    expect(isKeyboardNavActive(container)).toBe(true);
  });

  it('leaves the ring off for a press on a control inside the card that moves nowhere', () => {
    const { cards, container } = row(1);
    const link = cards[0].createEl('a', { href: '#' });
    link.focus();

    press(link, 'ArrowRight');

    expect(isKeyboardNavActive(container)).toBe(false);
  });
});

/** A checked checkbox property and a URL button, the controls a card draws in the Tab order. */
const CONTROLS = {
  properties: [
    {
      name: 'done',
      value:
        MARKER_SENTINEL + JSON.stringify({ type: 'checkbox', checked: true }),
    },
  ],
  hasValidUrl: true,
  urlValue: 'https://example.com',
} as unknown as Partial<CardData>;

const checkboxOf = (card: HTMLElement) =>
  card.querySelector<HTMLInputElement>('input.metadata-input-checkbox')!;
const urlButtonOf = (card: HTMLElement) =>
  card.querySelector<HTMLAnchorElement>('a.card-url-button')!;

describe('roving tab stop', () => {
  it('puts the stop on the first card to mount while no card carries one', () => {
    const { cards } = row(3);

    expect(tabIndices(cards)).toEqual([0, -1, -1]);
  });

  it("moves the stop to whichever card takes focus, arrow navigation included, and records that card's note", () => {
    const { cards, memory } = row(3);

    cards[2].focus();
    expect(tabIndices(cards)).toEqual([-1, -1, 0]);

    press(cards[2], 'ArrowLeft');
    expect(document.activeElement).toBe(cards[1]);
    expect(tabIndices(cards)).toEqual([-1, 0, -1]);
    expect(memory.lastFocusedPath).toBe('Note 1.md');
  });

  it('hands the stop to the first card still mounted when its card unmounts, and gives it back when that card remounts', () => {
    const fixture = row(3);
    const { cards, handles } = fixture;
    cards[2].focus();
    cards[2].blur();

    handles[2].cleanup();
    cards[2].remove();
    expect(tabIndices(cards.slice(0, 2))).toEqual([0, -1]);

    // As when an in-place update or a column change rebuilds it: the note that handed the stop off takes it back from its stand-in
    const remounted = fixture.mount(2).el;
    expect(tabIndices([cards[0], cards[1], remounted])).toEqual([-1, -1, 0]);
  });

  it("hands the stop to the next slot's card without querying the container when the window's first card scrolls away", () => {
    const { cards, container, handles } = row(3, true);
    const query = vi.spyOn(container, 'querySelector');

    handles[0].cleanup();
    cards[0].remove();

    expect(tabIndices(cards.slice(1))).toEqual([0, -1]);
    expect(query).not.toHaveBeenCalled();
  });

  // Grid's own unmount: it cleans the card up before detaching it, so the hand-off reaches the next slot. Detached first, it walked every placeholder slot above on each top cull
  it("hands the stop to the next slot's card without querying the container through Grid's real unmount", () => {
    const { cards, container, handles, renderer } = row(3, true);
    const item = {
      el: cards[0],
      handle: handles[0],
      height: CARD_HEIGHT,
    } as unknown as VirtualItem;
    const gridUnmount = (
      DynamicViewsGridView.prototype as unknown as {
        unmountVirtualItem: (this: object, item: VirtualItem) => void;
      }
    ).unmountVirtualItem;
    const stub = {
      isCullExempt: () => false,
      forgetHovered: () => {},
      cardSlots: new WeakMap([[item, cards[0].parentElement!]]),
      placeholderEls: new Map(),
      cardRenderer: renderer,
      cardResizeObserver: null,
      scrollMountLockedEls: new Set(),
    };
    const query = vi.spyOn(container, 'querySelector');

    gridUnmount.call(stub, item);

    expect(cards[0].isConnected).toBe(false);
    expect(tabIndices(cards.slice(1))).toEqual([0, -1]);
    expect(query).not.toHaveBeenCalled();
  });

  it('keeps the stop where it is when another card mounts', () => {
    const fixture = row(2);
    fixture.cards[1].focus();

    const mounted = fixture.mount(2).el;

    expect(tabIndices([...fixture.cards, mounted])).toEqual([-1, 0, -1]);
  });

  // The view places the stop where the pane's visible cards settle; the hand-off's pick sits at the top of the mounted window, well above the pane
  it('moves the stop onto the card the view gives it, after which the note that handed it off no longer takes it back', () => {
    const fixture = row(3, true);
    const { cards, handles, renderer } = fixture;
    handles[0].cleanup();
    cards[0].remove();

    renderer.moveTabStop(cards[2]);
    expect(tabIndices(cards.slice(1))).toEqual([-1, 0]);

    const remounted = fixture.mount(0).el;
    expect(tabIndices([remounted, cards[1], cards[2]])).toEqual([-1, -1, 0]);
  });

  // Otherwise Tab into a scrolled view lands on the first mounted card's control, above the pane, before any card's stop
  it('draws checkbox properties and the URL button in the Tab order only in the stop card, and keeps them there as the stop moves', () => {
    const { cards, renderer } = row(3, false, CONTROLS);
    const boxes = cards.map(checkboxOf);
    const buttons = cards.map(urlButtonOf);
    expect(tabIndices(boxes)).toEqual([0, -1, -1]);
    expect(tabIndices(buttons)).toEqual([0, -1, -1]);

    renderer.moveTabStop(cards[1]);
    expect(tabIndices(boxes)).toEqual([-1, 0, -1]);
    expect(tabIndices(buttons)).toEqual([-1, 0, -1]);
  });

  // A click focuses the control alone, never the card, so without this Tab skipped the card's other controls
  it('moves the stop to the card whose control takes focus', () => {
    const { cards } = row(3, false, CONTROLS);

    checkboxOf(cards[2]).focus();

    expect(tabIndices(cards)).toEqual([-1, -1, 0]);
    expect(tabIndices(cards.map(urlButtonOf))).toEqual([-1, -1, 0]);
  });

  it('rewrites nothing when the stop is placed on the card already holding it', () => {
    const { cards, renderer } = row(2, false, CONTROLS);
    const query = vi.spyOn(cards[0], 'querySelectorAll');

    renderer.moveTabStop(cards[0]);

    expect(query).not.toHaveBeenCalled();
    expect(tabIndices(cards)).toEqual([0, -1]);
  });

  it('leaves no stop behind once the renderer is cleaned up, so the next render seeds afresh', () => {
    const fixture = row(2);
    fixture.cards[1].focus();
    fixture.renderer.cleanup();

    const next = fixture.mount(0).el;

    expect(next.tabIndex).toBe(0);
  });
});

// CardViewShared's placement where the pane's visible cards settle, run against a row's real renderer: Tab lands where the user left only while all of that card shows in the pane, else on the pane's top-left card, so it never scrolls the pane
describe("roving tab stop: the view's placement", () => {
  const PANE_HEIGHT = 400;
  // tests/setup.ts installs a CSS stub carrying only supports(); the view's card query escapes its path
  const cssGlobal = CSS as unknown as { escape?: (value: string) => string };

  beforeEach(() => {
    cssGlobal.escape = (value) => value.replace(/["\\]/g, '\\$&');
  });

  afterEach(() => {
    delete cssGlobal.escape;
  });

  /** Lay `cards` out at `tops` in a pane at the origin, then run the view's layout-settled step, which places the stop, with the row's renderer and memory. */
  function settleLayout(
    fixture: Fixture,
    cards: readonly HTMLElement[],
    tops: readonly number[]
  ): void {
    const scrollEl = document.createElement('div');
    scrollEl.getBoundingClientRect = () => rect(0, 0, 800, PANE_HEIGHT);
    // A pane with a box: a hidden one places no stop
    Object.defineProperty(scrollEl, 'clientHeight', { value: PANE_HEIGHT });
    cards.forEach((card, i) => {
      card.getBoundingClientRect = () =>
        rect(0, tops[i], CARD_WIDTH, CARD_HEIGHT);
    });
    const view = Object.assign(Object.create(CardViewShared.prototype), {
      scrollEl,
      containerEl: fixture.container,
      cardContainerRef: { current: fixture.container },
      cardNavMemory: fixture.memory,
      cardRenderer: fixture.renderer,
      landedAnchorPath: null,
    }) as { onLayoutSettled(): void };
    view.onLayoutSettled();
  }

  it("keeps the stop on the last-focused note's card across a full render while it shows in the pane, wherever the render puts it", () => {
    const fixture = row(3);
    fixture.cards[1].focus();
    fixture.cards[1].blur();

    const next = fixture.fullRender(['Note 2.md', 'Note 0.md', 'Note 1.md']);
    settleLayout(fixture, next, [0, 100, 200]);

    expect(tabIndices(next)).toEqual([-1, -1, 0]);
  });

  it('hands the stop to the top-left whole card while the last-focused card is out of the pane or cut by its edge, and back once it shows whole', () => {
    const fixture = row(3);
    const { cards } = fixture;
    cards[2].focus();
    cards[2].blur();

    settleLayout(fixture, cards, [0, 100, 900]);
    expect(tabIndices(cards)).toEqual([0, -1, -1]);

    // Cut by the pane's bottom edge: Chromium's focus scroll would center it
    settleLayout(fixture, cards, [-300, 0, 350]);
    expect(tabIndices(cards)).toEqual([-1, 0, -1]);

    settleLayout(fixture, cards, [-300, 0, 250]);
    expect(tabIndices(cards)).toEqual([-1, -1, 0]);
  });

  it('hands the stop to the top-left card when a full render dropped the last-focused note', () => {
    const fixture = row(3);
    fixture.cards[1].focus();
    fixture.cards[1].blur();

    const next = fixture.fullRender(['Note 0.md', 'Note 2.md']);
    settleLayout(fixture, next, [-300, 0]);

    expect(tabIndices(next)).toEqual([-1, 0]);
  });

  // Tab from the focused card then leaves the base in page order, instead of landing on the card the stop moved to
  it('keeps the stop on the card holding focus after it scrolls out of the pane', () => {
    const fixture = row(3);
    const { cards } = fixture;
    cards[0].focus();

    settleLayout(fixture, cards, [-300, 0, 100]);

    expect(tabIndices(cards)).toEqual([0, -1, -1]);
    cards[0].blur();
  });

  it('puts a stop no card has taken focus on onto the top-left card, not the first card', () => {
    const fixture = row(3);
    const { cards } = fixture;

    settleLayout(fixture, cards, [-300, 0, 100]);

    expect(tabIndices(cards)).toEqual([-1, 0, -1]);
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

    // The hover-to-start handler starts the open, then focuses the hovered card
    renderer.handleNavigationStart(event, cards[0]);
    cards[0].focus();
    renderer.handleNavigationStart(event, cards[1]);
    cards[1].focus();
    opens[1].resolve();
    opens[0].resolve();
    await flushMicrotasks();

    expect(app.workspace.setActiveLeaf).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(cards[1]);
  });

  it('hands no focus back once a plain arrow press has moved the ring on', async () => {
    const { app, cards, opens } = rowWithPendingOpens(3);
    cards[0].focus();
    press(cards[0], 'ArrowRight', MOD);
    expect(document.activeElement).toBe(cards[1]);

    press(cards[1], 'ArrowRight');
    expect(document.activeElement).toBe(cards[2]);
    opens[0].resolve();
    await flushMicrotasks();

    expect(opens).toHaveLength(1);
    expect(app.workspace.setActiveLeaf).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(cards[2]);
  });

  it('hands no focus back after an Escape, which leaves the tab stop on the card', async () => {
    const { app, cards, opens } = rowWithPendingOpens(2);
    cards[0].focus();
    press(cards[0], 'ArrowRight', MOD);

    press(cards[1], 'Escape');
    expect(cards[1].tabIndex).toBe(0);
    opens[0].resolve();
    await flushMicrotasks();

    expect(app.workspace.setActiveLeaf).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(cards[1]);
  });

  it('hands no focus back once a click has moved focus into an editor', async () => {
    const { app, cards, opens } = rowWithPendingOpens(2);
    const editor = document.body.appendChild(document.createElement('div'));
    editor.tabIndex = -1;
    cards[0].focus();
    press(cards[0], 'ArrowRight', MOD);

    editor.focus();
    opens[0].resolve();
    await flushMicrotasks();

    expect(app.workspace.setActiveLeaf).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(editor);
    editor.remove();
  });
});
