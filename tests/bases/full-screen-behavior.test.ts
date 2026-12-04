import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
// Ahead of the controller: the fixtures install the StatusBar stub it captures when its module loads
import {
  statusBar,
  mobileNavigation,
  setNativeChrome,
  makeDOM,
  makePlugin,
  stubLiftLayout,
  addSearchRow,
  addMaskedRootSplit,
  deliverResize,
  setKeyboardHeight,
  scrollListTo,
  touch,
  mousedown,
  activateLeaf,
  addDrawers,
  setDrawerOpen,
  resetWorkspace,
  leafChangeListenerCount,
  type FullScreenDOM,
} from '../helpers/full-screen-fixtures';
import { createFullScreenController } from '../../src/bases/full-screen';
import type { MobileNavigation } from '../../src/bases/full-screen/system-chrome';
import {
  installAnimateRecorder,
  type AnimateRecorder,
} from '../helpers/viewer-fixtures';
import { StubResizeObserver } from '../helpers/resize-observer';

type Platform = 'android' | 'ios';
const PLATFORMS: Platform[] = ['android', 'ios'];

const ENABLED = 'dynamic-views-full-screen-enabled';
const MOUNTED = 'dynamic-views-full-screen-mounted';
const LIFT = 'dynamic-views-full-screen-lift';
const HIDDEN = 'dynamic-views-full-screen-hidden';
const SHIELDED = 'dynamic-views-full-screen-shielded';
const INSTANT = 'dynamic-views-full-screen-instant';
const COVER = '.dynamic-views-full-screen-cover';
const SHIELD = '.dynamic-views-full-screen-shield';
const SHIFT_VAR = '--dynamic-views-full-screen-shift';
const PANE_VAR = '--dynamic-views-full-screen-pane';
const SCROLL_PAST_END = '--dynamic-views-scroll-past-end';
const ACTIVE = 'full-screen-active';
const SHOW_ATTR = 'data-dynamic-views-show';
const SPACER = '.dynamic-views-spacer';
const SPACER_COVER = 'dynamic-views-spacer-cover';
const TOOLBAR_BG = '.dynamic-views-toolbar-bg';
const SHOW_OVERLAY = 'dynamic-views-show-overlay';
const TAP_SHIELD = 'dynamic-views-tap-shield';
const HEADER_SHOW = 'dynamic-views-header-show';
const HEADER_OPAQUE = 'dynamic-views-header-opaque';
const NAVBAR_HIDDEN = 'dynamic-views-navbar-hidden';
const NAVBAR_ANIMATED = 'dynamic-views-navbar-animated';
const HIDDEN_NAV = 'is-hidden-nav';
const OPAQUE_MASK = 'linear-gradient(rgb(0,0,0),rgb(0,0,0))';
const RULE_MASK = 'linear-gradient(rgb(0,0,0) 80%, transparent)';

/** `mask` as an inline mask-image reads back, so an expectation matches the gradient the source wrote in whatever form the serializer gives it (jsdom spaces the arguments). */
function inlineMask(mask: string): string {
  const probe = document.createElement('div');
  probe.style.setProperty('mask-image', mask);
  return probe.style.getPropertyValue('mask-image');
}

/** `mask` as the root mask restores a split's own gradient: taken from the computed style, then read back from the inline one (jsdom's computed value also spells transparent as rgba(0, 0, 0, 0)). */
function restoredMask(mask: string): string {
  const probe = document.body.appendChild(document.createElement('div'));
  probe.style.setProperty('mask-image', mask);
  const computed = getComputedStyle(probe).getPropertyValue('mask-image');
  probe.remove();
  return inlineMask(computed);
}
const FADE = { animation: 'FADE' };
const HEADER_OUT =
  'translateY(calc(-1 * calc(var(--view-header-height, 44px) + var(--view-header-top-offset, 0px))))';
const NAVBAR_OUT =
  'translateY(calc(var(--navbar-height, 52px) + var(--navbar-bottom-offset, 0px)))';

// Fixed, so every Date.now the controller reads is a known offset from it
const START_TIME = new Date('2026-01-05T09:00:00Z');

interface MountOptions {
  scrollTop?: number;
  paneHeight?: number;
  scrollerClientHeight?: number;
  searchRow?: boolean;
  maskedSplit?: boolean;
  autoFullScreen?: boolean;
  fullScreenSetting?: boolean;
  /** Whether the leaf is laid out, as it is not while its tab is in the background. */
  layout?: boolean;
  /** Obsidian's `--safe-area-inset-top`, with `--view-header-height` at 44px, which the body carries and the leaf inherits. */
  safeAreaTop?: number;
  /** `app.mobileNavbar`: the navigation stub unless a test passes another, or null as on an app without one. */
  navigation?: MobileNavigation | null;
}

/** jsdom lays nothing out: give view-content a phone's 99px top margin, so the bars sum to 151 with the toolbar, the leaf an offsetParent while it is laid out, and the scroller sizes a test can change. */
function stubPhoneGeometry(
  dom: FullScreenDOM,
  scrollerClientHeight: number,
  layout: boolean
) {
  const header = dom.leafContent.querySelector<HTMLElement>('.view-header')!;
  const navbar = document.querySelector<HTMLElement>('.mobile-navbar')!;
  let scrollerHeight = 700;
  let clientHeight = scrollerClientHeight;
  let laidOut = layout;
  dom.viewContent.style.marginTop = '99px';
  Object.defineProperty(dom.leafContent, 'offsetParent', {
    configurable: true,
    get: () => (laidOut ? document.body : null),
  });
  // The list's top as the bars leave it: below the margin, toolbar and search row, or at the leaf's top once full-screen-active collapses them
  Object.defineProperty(dom.scrollEl, 'getBoundingClientRect', {
    configurable: true,
    value: () => {
      const searchRow =
        dom.leafContent.querySelector<HTMLElement>('.bases-search-row');
      const top = dom.leafContent.classList.contains(ACTIVE)
        ? 0
        : 99 + dom.toolbar.offsetHeight + (searchRow?.offsetHeight ?? 0);
      return { top } as DOMRect;
    },
  });
  Object.defineProperty(dom.scrollEl, 'offsetHeight', {
    configurable: true,
    get: () => scrollerHeight,
  });
  Object.defineProperty(dom.scrollEl, 'clientHeight', {
    configurable: true,
    get: () => clientHeight,
  });
  return {
    header,
    navbar,
    setScrollerHeight: (height: number): void => {
      scrollerHeight = height;
    },
    setScrollerClientHeight: (height: number): void => {
      clientHeight = height;
    },
    setLayout: (next: boolean): void => {
      laidOut = next;
    },
  };
}

// Unmounted after each test, so no controller's window resize listener outlives its test
const unmounts: Array<() => void> = [];

function mountView(platform: Platform, options: MountOptions = {}) {
  const {
    scrollTop = 1000,
    paneHeight = 600,
    scrollerClientHeight = 700,
    searchRow = false,
    maskedSplit = false,
    autoFullScreen = true,
    fullScreenSetting = true,
    layout = true,
    safeAreaTop,
    navigation = mobileNavigation,
  } = options;
  document.body.classList.add('is-phone');
  if (autoFullScreen) document.body.classList.add('auto-full-screen');
  if (platform === 'android') document.body.classList.add('is-android');
  const split = maskedSplit ? addMaskedRootSplit() : null;
  const dom = makeDOM();
  if (safeAreaTop !== undefined) {
    document.body.style.setProperty(
      '--safe-area-inset-top',
      `${safeAreaTop}px`
    );
    document.body.style.setProperty('--view-header-height', '44px');
  }
  const setPaneHeight = stubLiftLayout(dom, paneHeight);
  const search = searchRow ? addSearchRow(dom) : null;
  const geometry = stubPhoneGeometry(dom, scrollerClientHeight, layout);
  dom.scrollEl.scrollTop = scrollTop;
  const register = vi.fn<(cleanup: () => void) => void>();
  const controller = createFullScreenController(
    dom.scrollEl,
    dom.containerEl,
    makePlugin(fullScreenSetting, navigation),
    register
  )!;
  const unmount = register.mock.calls[0][0];
  unmounts.push(unmount);
  return {
    ...dom,
    ...geometry,
    platform,
    split,
    search,
    setPaneHeight,
    controller,
    unmount,
  };
}

type View = ReturnType<typeof mountView>;

function scrollTo(view: View, top: number): void {
  scrollListTo(view.scrollEl, top);
}

function scrollBy(view: View, dy: number): void {
  scrollTo(view, view.scrollEl.scrollTop + dy);
}

function wait(ms: number): void {
  vi.advanceTimersByTime(ms);
}

function waitUntil(time: number): void {
  vi.advanceTimersByTime(time - Date.now());
}

/** Android commits a toggle in the frame after it, so its DOM is read there; iOS commits at once. */
function runToggleFrame(view: View): void {
  if (view.platform === 'android') vi.advanceTimersToNextFrame();
}

/** Whether the bars are hidden, read from the DOM after the toggle's frame. */
function barsHidden(view: View): boolean {
  runToggleFrame(view);
  return view.platform === 'android'
    ? view.navbar.classList.contains(NAVBAR_HIDDEN)
    : view.leafContent.classList.contains(HIDDEN);
}

/** Runs a show's frames up to its system bars: Android gives them back one frame after the show frame, iOS at once. */
function runShowFrames(view: View): void {
  if (view.platform !== 'android') return;
  vi.advanceTimersToNextFrame();
  vi.advanceTimersToNextFrame();
}

/** Runs a show's frames up to Obsidian's navigation restore, two frames after its system bars call. */
function runRestoreFrames(view: View): void {
  runShowFrames(view);
  vi.advanceTimersToNextFrame();
  vi.advanceTimersToNextFrame();
}

/** Hidden through a settle, read at once: Android's settled header is the tap shield, which a show drops in the same call. */
function settledHidden(view: View): boolean {
  return view.platform === 'android'
    ? view.header.classList.contains(TAP_SHIELD)
    : view.leafContent.classList.contains(HIDDEN);
}

/** A 31px step down, the smallest run that hides, then every timer the hide armed: Android's settle makes the header a tap shield, iOS grows its shield, and the cooldown is over. */
function hideAndSettle(view: View): void {
  scrollBy(view, 31);
  wait(600);
}

/** Hides, then moves the list to `top` 100ms later, inside the cooldown, which ignores the move but tracks it. Returns the hide's time. */
function hideThenMoveTo(view: View, top: number): number {
  scrollBy(view, 31);
  const hiddenAt = Date.now();
  waitUntil(hiddenAt + 100);
  scrollTo(view, top);
  return hiddenAt;
}

function hideCount(): number {
  return statusBar.hide.mock.calls.length;
}

function click(target: EventTarget): MouseEvent {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

/** A child of `parent` that counts the clicks reaching it, as the header's title or menu button would. */
function clickCounter(parent: HTMLElement): {
  el: HTMLElement;
  count: () => number;
} {
  const el = document.createElement('div');
  parent.appendChild(el);
  let clicks = 0;
  el.addEventListener('click', () => {
    clicks += 1;
  });
  return { el, count: () => clicks };
}

let animate: AnimateRecorder;

beforeEach(() => {
  document.body.replaceChildren();
  document.body.className = '';
  document.body.removeAttribute('style');
  StubResizeObserver.instances = [];
  vi.stubGlobal('ResizeObserver', StubResizeObserver);
  resetWorkspace();
  vi.useFakeTimers();
  vi.setSystemTime(START_TIME);
  statusBar.show.mockClear();
  statusBar.hide.mockClear();
  mobileNavigation.hideNavigation.mockClear();
  mobileNavigation.restoreNavigation.mockClear();
  // jsdom has no Web Animations API, and the Android toggles move the bars through Element.animate
  animate = installAnimateRecorder();
});

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  animate.restore();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.documentElement.style.removeProperty('--keyboard-height');
});

describe('mount gates', () => {
  it.each(PLATFORMS)(
    'mounts nothing without auto-full-screen on the body (%s)',
    (platform) => {
      const view = mountView(platform, { autoFullScreen: false });

      expect(view.containerEl.classList.contains(ENABLED)).toBe(false);
      expect(view.containerEl.style.getPropertyValue(SCROLL_PAST_END)).toBe('');
      expect(view.leafContent.querySelector(COVER)).toBeNull();
      scrollBy(view, 100);
      expect(statusBar.hide).not.toHaveBeenCalled();
    }
  );

  it.each(PLATFORMS)(
    'mounts nothing with the Full screen setting off (%s)',
    (platform) => {
      const view = mountView(platform, { fullScreenSetting: false });

      expect(view.containerEl.classList.contains(ENABLED)).toBe(false);
      expect(view.containerEl.style.getPropertyValue(SCROLL_PAST_END)).toBe('');
      expect(view.leafContent.querySelector(COVER)).toBeNull();
      scrollBy(view, 100);
      expect(statusBar.hide).not.toHaveBeenCalled();
    }
  );

  it.each(PLATFORMS)(
    'measures nothing again on a second mount() (%s)',
    (platform) => {
      const view = mountView(platform);
      const observers = StubResizeObserver.instances.length;
      const scrollPastEnd =
        view.containerEl.style.getPropertyValue(SCROLL_PAST_END);
      view.setScrollerClientHeight(900);
      view.setScrollerHeight(650);
      view.setPaneHeight(900);

      view.controller.mount();

      expect(view.containerEl.style.getPropertyValue(SCROLL_PAST_END)).toBe(
        scrollPastEnd
      );
      expect(StubResizeObserver.instances).toHaveLength(observers);
      expect(view.leafContent.querySelectorAll(COVER)).toHaveLength(
        platform === 'ios' ? 1 : 0
      );
      expect(view.scrollEl.style.height).toBe(
        platform === 'android' ? '700px' : ''
      );
    }
  );

  it('sets the scroll-past-end variable to half the scroller height on Android, rounded', () => {
    const view = mountView('android', { scrollerClientHeight: 701 });

    expect(view.containerEl.style.getPropertyValue(SCROLL_PAST_END)).toBe(
      '351px'
    );
  });

  // The lifted list runs SHIFT past the pane bottom, so the height it shows is PANE − SHIFT
  it('sets the scroll-past-end variable to half of PANE − SHIFT on iOS, rounded', () => {
    const view = mountView('ios', { paneHeight: 754 });

    expect(view.containerEl.style.getPropertyValue(SCROLL_PAST_END)).toBe(
      '302px'
    );
  });
});

describe('hide', () => {
  it.each(PLATFORMS)(
    'hides once 31px have run down, not at 30 (%s)',
    (platform) => {
      const view = mountView(platform);
      for (let i = 0; i < 3; i++) {
        wait(16);
        scrollBy(view, 10);
      }
      expect(statusBar.hide).not.toHaveBeenCalled();

      wait(16);
      scrollBy(view, 1);

      expect(statusBar.hide).toHaveBeenCalledOnce();
      expect(barsHidden(view)).toBe(true);
    }
  );

  it.each(PLATFORMS)(
    'starts the run over when the direction reverses (%s)',
    (platform) => {
      const view = mountView(platform);
      wait(100);
      scrollBy(view, 20);
      wait(100);
      scrollBy(view, -1);
      wait(100);
      scrollBy(view, 30);
      expect(statusBar.hide).not.toHaveBeenCalled();

      wait(100);
      scrollBy(view, 1);

      expect(statusBar.hide).toHaveBeenCalledOnce();
    }
  );

  it.each(PLATFORMS)(
    'starts the run over on a touchstart on the scroller (%s)',
    (platform) => {
      const view = mountView(platform);
      wait(16);
      scrollBy(view, 25);
      touch(view.containerEl, 'touchstart');

      wait(16);
      scrollBy(view, 10);

      expect(statusBar.hide).not.toHaveBeenCalled();
    }
  );

  it.each(PLATFORMS)(
    'hides on the same steps with no touchstart between them (%s)',
    (platform) => {
      const view = mountView(platform);
      wait(16);
      scrollBy(view, 25);

      wait(16);
      scrollBy(view, 10);

      expect(statusBar.hide).toHaveBeenCalledOnce();
    }
  );

  it('hides on Android in the same moment the direction reverses', () => {
    const view = mountView('android');
    wait(100);
    scrollBy(view, -5);

    wait(1);
    scrollBy(view, 31);

    expect(statusBar.hide).toHaveBeenCalledOnce();
  });

  it('holds an iOS hide 79ms after the last direction change, keeping the run for the next step', () => {
    const view = mountView('ios');
    wait(100);
    scrollBy(view, -5);
    wait(100);
    scrollBy(view, 10);

    wait(79);
    scrollBy(view, 21);
    expect(statusBar.hide).not.toHaveBeenCalled();

    wait(1);
    scrollBy(view, 1);
    expect(statusBar.hide).toHaveBeenCalledOnce();
  });

  it('hides on iOS 80ms after the last direction change', () => {
    const view = mountView('ios');
    wait(100);
    scrollBy(view, -5);
    wait(100);
    scrollBy(view, 10);

    wait(80);
    scrollBy(view, 21);

    expect(statusBar.hide).toHaveBeenCalledOnce();
  });
});

describe('show', () => {
  it.each(PLATFORMS)(
    'shows once 21px have run up, not at 20 (%s)',
    (platform) => {
      const view = mountView(platform);
      hideAndSettle(view);
      wait(16);
      scrollBy(view, -10);
      wait(16);
      scrollBy(view, -10);
      expect(barsHidden(view)).toBe(true);

      wait(16);
      scrollBy(view, -1);

      expect(barsHidden(view)).toBe(false);
    }
  );

  it('holds an iOS show 79ms after the last direction change, keeping the run for the next step', () => {
    const view = mountView('ios');
    hideAndSettle(view);
    wait(100);
    scrollBy(view, 5);
    wait(100);
    scrollBy(view, -10);

    wait(79);
    scrollBy(view, -11);
    expect(barsHidden(view)).toBe(true);

    wait(1);
    scrollBy(view, -1);
    expect(barsHidden(view)).toBe(false);
  });
});

// An edge swipe sends no press, and the drawer's leaf turns active only on a touch inside it
describe('sidebar drawer', () => {
  /** Lets the drawers' mutation records reach their observer. */
  async function deliverMutations(): Promise<void> {
    await Promise.resolve();
  }

  it.each(
    PLATFORMS.flatMap((platform) =>
      (['left', 'right'] as const).map((side) => [platform, side] as const)
    )
  )(
    'shows the view as a drawer opens while hidden (%s, %s)',
    async (platform, side) => {
      addDrawers();
      const view = mountView(platform);
      hideAndSettle(view);

      setDrawerOpen(side, true);
      await deliverMutations();

      expect(barsHidden(view)).toBe(false);
    }
  );

  it.each(PLATFORMS)(
    'stays hidden as a drawer closes (%s)',
    async (platform) => {
      addDrawers();
      setDrawerOpen('left', true);
      setDrawerOpen('left', false);
      const view = mountView(platform);
      hideAndSettle(view);

      document.querySelector<HTMLElement>('.mod-left')!.style.opacity = '1';
      await deliverMutations();

      expect(settledHidden(view)).toBe(true);
    }
  );

  it.each(PLATFORMS)(
    'stays hidden through a drawer that opens and closes before the hide (%s)',
    async (platform) => {
      addDrawers();
      const view = mountView(platform);
      setDrawerOpen('right', true);
      setDrawerOpen('right', false);
      hideAndSettle(view);
      await deliverMutations();

      expect(settledHidden(view)).toBe(true);
    }
  );
});

// A render's scroll restore lands a frame after mount, as on a switch from another view type
describe('view scroll restore', () => {
  it.each(PLATFORMS)(
    'takes a position the view writes as no run down (%s)',
    (platform) => {
      const view = mountView(platform, { scrollTop: 0 });
      wait(16);
      view.scrollEl.scrollTop = 9500;
      view.controller.noteViewScroll();

      scrollTo(view, 9500);

      expect(barsHidden(view)).toBe(false);
    }
  );

  it.each(PLATFORMS)(
    'hides on the same jump the view did not write (%s)',
    (platform) => {
      const view = mountView(platform, { scrollTop: 0 });
      wait(16);

      scrollTo(view, 9500);

      expect(barsHidden(view)).toBe(true);
    }
  );
});

describe('cooldown', () => {
  it.each(PLATFORMS)('ignores a step 299ms after a toggle (%s)', (platform) => {
    const view = mountView(platform);
    hideAndSettle(view);
    scrollBy(view, -21);
    const shownAt = Date.now();

    waitUntil(shownAt + 299);
    scrollBy(view, 40);

    expect(hideCount()).toBe(1);
  });

  it.each(PLATFORMS)('counts a step 300ms after a toggle (%s)', (platform) => {
    const view = mountView(platform);
    hideAndSettle(view);
    scrollBy(view, -21);
    const shownAt = Date.now();

    waitUntil(shownAt + 300);
    scrollBy(view, 31);

    expect(hideCount()).toBe(2);
  });

  it.each(PLATFORMS)(
    'counts no step within the cooldown toward the next run (%s)',
    (platform) => {
      const view = mountView(platform);
      hideAndSettle(view);
      scrollBy(view, -21);
      const shownAt = Date.now();
      waitUntil(shownAt + 100);
      scrollBy(view, 20);
      waitUntil(shownAt + 299);
      scrollBy(view, 20);

      waitUntil(shownAt + 300);
      scrollBy(view, 20);
      expect(hideCount()).toBe(1);

      wait(16);
      scrollBy(view, 11);
      expect(hideCount()).toBe(2);
    }
  );

  // A band tap reveal keeps the run it interrupts, so only the cooldown's reset drops it
  it.each(PLATFORMS)(
    'drops the run a band tap reveal left on the first step within the cooldown (%s)',
    (platform) => {
      const view = mountView(platform);
      hideAndSettle(view);
      for (let i = 0; i < 3; i++) {
        wait(16);
        scrollBy(view, 3);
      }
      touch(view.header, 'touchend');
      wait(100);
      const shownAt = Date.now();
      expect(settledHidden(view)).toBe(false);
      waitUntil(shownAt + 100);
      scrollBy(view, 1);

      waitUntil(shownAt + 300);
      scrollBy(view, 22);
      expect(hideCount()).toBe(1);

      wait(16);
      scrollBy(view, 9);
      expect(hideCount()).toBe(2);
    }
  );
});

describe('top zone', () => {
  it('shows on Android on a step that does not move down, landing at scrollTop 50', () => {
    const view = mountView('android');
    const hiddenAt = hideThenMoveTo(view, 50);

    waitUntil(hiddenAt + 300);
    scrollTo(view, 50);

    expect(barsHidden(view)).toBe(false);
  });

  it('leaves the bars hidden on Android on a step that does not move down, landing at scrollTop 51', () => {
    const view = mountView('android');
    const hiddenAt = hideThenMoveTo(view, 51);

    waitUntil(hiddenAt + 300);
    scrollTo(view, 51);

    expect(barsHidden(view)).toBe(true);
  });

  it('leaves the bars hidden on Android on a step down inside the top zone, and shows on the next step up', () => {
    const view = mountView('android');
    const hiddenAt = hideThenMoveTo(view, 30);

    waitUntil(hiddenAt + 300);
    scrollTo(view, 40);
    expect(barsHidden(view)).toBe(true);
    waitUntil(hiddenAt + 400);
    scrollTo(view, 45);
    expect(barsHidden(view)).toBe(true);

    waitUntil(hiddenAt + 500);
    scrollTo(view, 44);
    expect(barsHidden(view)).toBe(false);
  });

  it('widens the top zone to SHIFT on iOS while hidden and moving up', () => {
    const view = mountView('ios');
    const hiddenAt = hideThenMoveTo(view, 160);
    waitUntil(hiddenAt + 300);
    scrollTo(view, 155);
    expect(barsHidden(view)).toBe(true);

    waitUntil(hiddenAt + 400);
    scrollTo(view, 151);

    expect(barsHidden(view)).toBe(false);
  });

  it('keeps the top zone at 50 on Android while hidden and moving up', () => {
    const view = mountView('android');
    const hiddenAt = hideThenMoveTo(view, 160);
    waitUntil(hiddenAt + 300);
    scrollTo(view, 155);

    waitUntil(hiddenAt + 400);
    scrollTo(view, 151);

    expect(barsHidden(view)).toBe(true);
  });
});

describe('iOS hide gate', () => {
  it('refuses a hide whose step ends below SHIFT', () => {
    const view = mountView('ios', { scrollTop: 119 });

    scrollTo(view, 150);

    expect(statusBar.hide).not.toHaveBeenCalled();
    expect(barsHidden(view)).toBe(false);
  });

  it('hides from a step that ends at SHIFT', () => {
    const view = mountView('ios', { scrollTop: 120 });

    scrollTo(view, 151);

    expect(barsHidden(view)).toBe(true);
  });

  it('starts the run over after a refused hide', () => {
    const view = mountView('ios', { scrollTop: 119 });
    scrollTo(view, 150);
    wait(16);
    scrollTo(view, 160);
    expect(statusBar.hide).not.toHaveBeenCalled();

    wait(16);
    scrollTo(view, 181);

    expect(statusBar.hide).toHaveBeenCalledOnce();
  });

  it('refuses a hide before the leaf has the lift class', () => {
    const view = mountView('ios', { paneHeight: 0 });
    expect(view.leafContent.classList.contains(LIFT)).toBe(false);

    scrollBy(view, 31);

    expect(statusBar.hide).not.toHaveBeenCalled();
  });

  it('refuses a hide while a keyboard up at mount keeps the lift class off, and hides once it closes', () => {
    setKeyboardHeight(328);
    const view = mountView('ios', { paneHeight: 516 });
    wait(16);
    scrollBy(view, 31);
    expect(statusBar.hide).not.toHaveBeenCalled();

    setKeyboardHeight(0);
    view.setPaneHeight(844);
    deliverResize(view.viewContent);
    wait(16);
    scrollBy(view, 31);

    expect(statusBar.hide).toHaveBeenCalledOnce();
  });
});

describe('iOS top-zone timer', () => {
  it('shows the bars 300ms after a hide when the list then sits above SHIFT', () => {
    const view = mountView('ios');
    const hiddenAt = hideThenMoveTo(view, 150);

    waitUntil(hiddenAt + 299);
    expect(barsHidden(view)).toBe(true);

    waitUntil(hiddenAt + 300);
    expect(barsHidden(view)).toBe(false);
    expect(statusBar.show).toHaveBeenCalledWith(FADE);
  });

  it('leaves the bars hidden when the list sits at SHIFT 300ms after the hide', () => {
    const view = mountView('ios');
    const hiddenAt = hideThenMoveTo(view, 151);

    waitUntil(hiddenAt + 300);

    expect(barsHidden(view)).toBe(true);
  });

  it('does nothing while a resize is settling', () => {
    const view = mountView('ios');
    scrollBy(view, 31);
    const hiddenAt = Date.now();
    waitUntil(hiddenAt + 50);
    window.dispatchEvent(new Event('resize'));
    waitUntil(hiddenAt + 100);
    scrollTo(view, 100);

    waitUntil(hiddenAt + 300);
    expect(barsHidden(view)).toBe(true);
    waitUntil(hiddenAt + 3000);
    expect(barsHidden(view)).toBe(true);
  });
});

/** A card image the image viewer opens on, as the renderer builds it: an image in a card's `.dynamic-views-image-embed`. */
function addViewerImage(
  view: View,
  cardClasses: string[] = []
): HTMLImageElement {
  const card = document.createElement('div');
  card.classList.add('card', ...cardClasses);
  const embed = document.createElement('div');
  embed.classList.add('dynamic-views-image-embed');
  const img = document.createElement('img');
  embed.appendChild(img);
  card.appendChild(embed);
  view.containerEl.appendChild(card);
  return img;
}

describe.each(PLATFORMS)('tap reveal (%s)', (platform) => {
  /** `.card` in the container, with a body, a cover and a title link to press. */
  function addCard(view: View, classes: string[] = []) {
    const card = document.createElement('div');
    card.classList.add('card', ...classes);
    const body = document.createElement('div');
    const cover = document.createElement('div');
    cover.classList.add('card-cover');
    const coverImg = document.createElement('img');
    cover.appendChild(coverImg);
    const title = document.createElement('div');
    title.classList.add('card-title');
    const titleLink = document.createElement('a');
    title.appendChild(titleLink);
    card.append(title, body, cover);
    view.containerEl.appendChild(card);
    return { card, body, coverImg, titleLink };
  }

  it('shows the bars on a press outside a card', () => {
    const view = mountView(platform);
    hideAndSettle(view);
    const gap = document.createElement('div');
    view.containerEl.appendChild(gap);

    mousedown(gap);

    expect(barsHidden(view)).toBe(false);
  });

  it.each([
    { part: 'body', classes: [] },
    { part: 'coverImg', classes: [] },
    { part: 'titleLink', classes: [] },
  ] as const)(
    'shows the bars on a press on a card $part ($classes)',
    ({ part, classes }) => {
      const view = mountView(platform);
      hideAndSettle(view);
      const card = addCard(view, [...classes]);

      mousedown(card[part]);

      expect(barsHidden(view)).toBe(false);
    }
  );

  // A tap on a poster that shows its details on tap shows or hides them, so it goes straight to the card
  it('shows the bars on a press on a poster only while Interact to show details is off', () => {
    const view = mountView(platform);
    hideAndSettle(view);
    const card = addCard(view, ['image-format-poster', 'has-poster']);

    mousedown(card.body);
    expect(barsHidden(view)).toBe(true);

    view.containerEl.classList.add('poster-static');
    mousedown(card.body);
    expect(barsHidden(view)).toBe(false);
  });

  it('shows the bars on a press on a group heading', () => {
    const view = mountView(platform);
    hideAndSettle(view);
    const heading = document.createElement('div');
    heading.classList.add('bases-group-heading');
    const label = document.createElement('span');
    heading.appendChild(label);
    view.containerEl.appendChild(heading);

    mousedown(label);

    expect(barsHidden(view)).toBe(false);
  });

  // The press's own action, such as opening the card or the image viewer, still runs
  it('lets the press through to the element pressed', () => {
    const view = mountView(platform);
    hideAndSettle(view);
    const card = addCard(view);
    const presses = vi.fn();
    card.coverImg.addEventListener('mousedown', presses);

    const press = mousedown(card.coverImg);

    expect(presses).toHaveBeenCalledOnce();
    expect(press.defaultPrevented).toBe(false);
  });

  it('leaves the bars hidden on a press that opens the image viewer, and lets it through', () => {
    const view = mountView(platform);
    hideAndSettle(view);
    const img = addViewerImage(view);
    const windowPresses = vi.fn();
    window.addEventListener('mousedown', windowPresses);

    mousedown(img);
    wait(1000);

    window.removeEventListener('mousedown', windowPresses);
    expect(barsHidden(view)).toBe(true);
    expect(windowPresses).toHaveBeenCalledOnce();
  });

  it('shows the bars on a card image press while the image viewer is disabled', () => {
    const view = mountView(platform);
    hideAndSettle(view);
    const img = addViewerImage(view);
    document.body.classList.add('dynamic-views-image-viewer-disabled');

    mousedown(img);

    document.body.classList.remove('dynamic-views-image-viewer-disabled');
    expect(barsHidden(view)).toBe(false);
  });

  it('shows the bars on an image press on a card with no image left to show', () => {
    const view = mountView(platform);
    hideAndSettle(view);
    const img = addViewerImage(view, ['no-valid-images']);

    mousedown(img);

    expect(barsHidden(view)).toBe(false);
  });

  it('does nothing on a press while the bars show', () => {
    const view = mountView(platform);
    const gap = document.createElement('div');
    view.containerEl.appendChild(gap);

    mousedown(gap);
    wait(1000);

    expect(statusBar.show).not.toHaveBeenCalled();
    expect(animate.animateCalls).toHaveLength(0);
  });
});

describe('band tap', () => {
  it.each(PLATFORMS)(
    'reveals the bars 100ms after a header tap (%s)',
    (platform) => {
      const view = mountView(platform);
      hideAndSettle(view);

      touch(view.header, 'touchend');
      wait(99);
      expect(settledHidden(view)).toBe(true);

      wait(1);
      expect(settledHidden(view)).toBe(false);
    }
  );

  it.each(PLATFORMS)(
    'eats the one click that follows a header tap reveal (%s)',
    (platform) => {
      const view = mountView(platform);
      const title = clickCounter(view.header);
      hideAndSettle(view);
      touch(view.header, 'touchend');
      wait(100);

      const eaten = click(title.el);
      expect(eaten.defaultPrevented).toBe(true);
      expect(title.count()).toBe(0);

      click(title.el);
      expect(title.count()).toBe(1);
    }
  );

  it.each(PLATFORMS)(
    'calls preventDefault on a header tap while hidden (%s)',
    (platform) => {
      const view = mountView(platform);
      hideAndSettle(view);

      const tapEvent = touch(view.header, 'touchend');

      expect(tapEvent.defaultPrevented).toBe(true);
    }
  );

  it.each(PLATFORMS)(
    'leaves a header tap alone while the bars show (%s)',
    (platform) => {
      const view = mountView(platform);
      const title = clickCounter(view.header);

      const tapEvent = touch(view.header, 'touchend');
      wait(100);

      expect(tapEvent.defaultPrevented).toBe(false);
      click(title.el);
      expect(title.count()).toBe(1);
      expect(statusBar.show).not.toHaveBeenCalled();
    }
  );

  it('reveals the bars 100ms after a shield tap on iOS, with preventDefault', () => {
    const view = mountView('ios');
    hideAndSettle(view);
    const shield = view.leafContent.querySelector<HTMLElement>(SHIELD)!;

    const tapEvent = touch(shield, 'touchend');
    expect(tapEvent.defaultPrevented).toBe(true);
    wait(99);
    expect(settledHidden(view)).toBe(true);

    wait(1);
    expect(settledHidden(view)).toBe(false);
  });

  it('arms the click eater on the shield, not the header, after a shield tap on iOS', () => {
    const view = mountView('ios');
    const title = clickCounter(view.header);
    hideAndSettle(view);
    const shield = view.leafContent.querySelector<HTMLElement>(SHIELD)!;
    touch(shield, 'touchend');
    wait(100);

    click(title.el);

    expect(title.count()).toBe(1);
  });

  it.each(PLATFORMS)(
    'cancels a pending reveal on a step of more than 3px down within the 100ms (%s)',
    (platform) => {
      const view = mountView(platform);
      hideAndSettle(view);
      touch(view.header, 'touchend');

      wait(50);
      scrollBy(view, 4);
      wait(500);

      expect(settledHidden(view)).toBe(true);
    }
  );

  it.each(PLATFORMS)(
    'keeps a pending reveal through a 3px step down (%s)',
    (platform) => {
      const view = mountView(platform);
      hideAndSettle(view);
      touch(view.header, 'touchend');

      wait(50);
      scrollBy(view, 3);
      wait(50);

      expect(settledHidden(view)).toBe(false);
    }
  );

  it.each(PLATFORMS)(
    'refuses a header tap 199ms after a step of more than 3px down, and eats one click (%s)',
    (platform) => {
      const view = mountView(platform);
      const title = clickCounter(view.header);
      hideAndSettle(view);
      scrollBy(view, 4);

      wait(199);
      const tapEvent = touch(view.header, 'touchend');
      wait(500);

      expect(tapEvent.defaultPrevented).toBe(true);
      expect(settledHidden(view)).toBe(true);
      click(title.el);
      expect(title.count()).toBe(0);
      click(title.el);
      expect(title.count()).toBe(1);
    }
  );

  it.each(PLATFORMS)(
    'takes a header tap 200ms after a step of more than 3px down (%s)',
    (platform) => {
      const view = mountView(platform);
      hideAndSettle(view);
      scrollBy(view, 4);

      wait(200);
      touch(view.header, 'touchend');
      wait(100);

      expect(settledHidden(view)).toBe(false);
    }
  );
});

describe('status bar', () => {
  it.each(PLATFORMS)(
    'hides the status bar with a bare hide() (%s)',
    (platform) => {
      const view = mountView(platform);

      scrollBy(view, 31);

      expect(statusBar.hide).toHaveBeenCalledOnce();
      expect(statusBar.hide).toHaveBeenCalledWith();
    }
  );

  it('shows the status bar with a fade, at once, on iOS', () => {
    const view = mountView('ios');
    hideAndSettle(view);

    scrollBy(view, -21);

    expect(statusBar.show).toHaveBeenCalledOnce();
    expect(statusBar.show).toHaveBeenCalledWith(FADE);
  });

  it('shows the status bar with a fade on Android, one frame after the show frame', () => {
    const view = mountView('android');
    hideAndSettle(view);

    scrollBy(view, -21);
    expect(statusBar.show).not.toHaveBeenCalled();
    vi.advanceTimersToNextFrame();
    expect(statusBar.show).not.toHaveBeenCalled();

    vi.advanceTimersToNextFrame();
    expect(statusBar.show).toHaveBeenCalledOnce();
    expect(statusBar.show).toHaveBeenCalledWith(FADE);
  });
});

describe('native interface', () => {
  /** Mounted with Obsidian's Native interface on. */
  function mountNative(platform: Platform, options: MountOptions = {}): View {
    setNativeChrome(true);
    return mountView(platform, options);
  }

  function leaveWithoutLayout(view: View): void {
    view.setLayout(false);
    activateLeaf(document.createElement('div'));
  }

  /** Lets the body's mutation records reach their observers. */
  async function deliverMutations(): Promise<void> {
    await Promise.resolve();
  }

  it.each(PLATFORMS)(
    'hides through Obsidian’s navigation hide two frames after the hide, with no status bar call (%s)',
    (platform) => {
      const view = mountNative(platform);

      scrollBy(view, 31);
      vi.advanceTimersToNextFrame();
      expect(mobileNavigation.hideNavigation).not.toHaveBeenCalled();
      vi.advanceTimersToNextFrame();

      expect(mobileNavigation.hideNavigation).toHaveBeenCalledOnce();
      expect(document.body.classList.contains(HIDDEN_NAV)).toBe(true);
      expect(statusBar.hide).not.toHaveBeenCalled();
      expect(barsHidden(view)).toBe(true);
    }
  );

  it.each(PLATFORMS)(
    'follows the navigation only once the navigation hide, two frames after the hide, has taken it (%s)',
    (platform) => {
      const view = mountNative(platform);
      const img = addViewerImage(view);
      const windowPresses = vi.fn();
      window.addEventListener('mousedown', windowPresses);

      scrollBy(view, 31);
      mousedown(img);
      expect(mobileNavigation.hideNavigation).not.toHaveBeenCalled();
      expect(windowPresses).toHaveBeenCalledOnce();

      vi.advanceTimersToNextFrame();
      vi.advanceTimersToNextFrame();
      mousedown(img);
      window.removeEventListener('mousedown', windowPresses);
      expect(mobileNavigation.hideNavigation).toHaveBeenCalledOnce();
      expect(windowPresses).toHaveBeenCalledOnce();
    }
  );

  it.each(PLATFORMS)(
    'takes and follows nothing for a hide a press reveals ahead of its navigation hide (%s)',
    (platform) => {
      const view = mountNative(platform);
      const img = addViewerImage(view);

      scrollBy(view, 31);
      mousedown(view.containerEl);
      wait(1000);
      expect(mobileNavigation.hideNavigation).not.toHaveBeenCalled();
      expect(document.body.classList.contains(HIDDEN_NAV)).toBe(false);

      // The next hide's navigation hide is still two frames away, so nothing yet keeps the press from the window
      const windowPresses = vi.fn();
      window.addEventListener('mousedown', windowPresses);
      scrollBy(view, 31);
      mousedown(img);
      window.removeEventListener('mousedown', windowPresses);
      expect(windowPresses).toHaveBeenCalledOnce();
      expect(barsHidden(view)).toBe(true);
    }
  );

  // Obsidian's restore on the window would bring every bar back through the navigation observer
  it.each(PLATFORMS)(
    'keeps a press on a poster that shows its details on tap from the window while holding the navigation, and not once Interact to show details is off (%s)',
    async (platform) => {
      const view = mountNative(platform);
      hideAndSettle(view);
      const poster = document.createElement('div');
      poster.classList.add('card', 'image-format-poster', 'has-poster');
      view.containerEl.appendChild(poster);
      const windowPresses = vi.fn();
      window.addEventListener('mousedown', windowPresses);

      mousedown(poster);
      expect(windowPresses).not.toHaveBeenCalled();
      await deliverMutations();
      expect(barsHidden(view)).toBe(true);

      view.containerEl.classList.add('poster-static');
      mousedown(poster);
      window.removeEventListener('mousedown', windowPresses);
      expect(windowPresses).toHaveBeenCalledOnce();
    }
  );

  // Obsidian restores its navigation from a window mousedown listener, which would show the native bars before the image viewer covers them
  it.each(PLATFORMS)(
    'keeps a press that opens the image viewer from the window while holding the navigation, and no other press (%s)',
    (platform) => {
      const view = mountNative(platform);
      hideAndSettle(view);
      const img = addViewerImage(view);
      const gap = document.createElement('div');
      view.containerEl.appendChild(gap);
      const windowPresses = vi.fn();
      window.addEventListener('mousedown', windowPresses);

      mousedown(img);
      expect(windowPresses).not.toHaveBeenCalled();
      expect(barsHidden(view)).toBe(true);
      expect(document.body.classList.contains(HIDDEN_NAV)).toBe(true);

      mousedown(gap);
      window.removeEventListener('mousedown', windowPresses);
      expect(windowPresses).toHaveBeenCalledOnce();
    }
  );

  it.each(PLATFORMS)(
    'keeps every press on an open image viewer from the window while holding the navigation, and none once shown (%s)',
    (platform) => {
      const view = mountNative(platform);
      hideAndSettle(view);
      const clone = document.createElement('div');
      clone.classList.add('dynamic-views-image-embed', 'is-zoomed');
      const closeButton = document.createElement('div');
      clone.appendChild(closeButton);
      document.body.appendChild(clone);
      const windowPresses = vi.fn();
      window.addEventListener('mousedown', windowPresses);

      mousedown(closeButton);
      expect(windowPresses).not.toHaveBeenCalled();
      expect(barsHidden(view)).toBe(true);

      scrollBy(view, -21);
      wait(1000);
      mousedown(closeButton);
      window.removeEventListener('mousedown', windowPresses);
      clone.remove();
      expect(windowPresses).toHaveBeenCalledOnce();
    }
  );

  it('restores the navigation with animation two frames after an iOS show, with no status bar call', () => {
    const view = mountNative('ios');
    hideAndSettle(view);

    scrollBy(view, -21);
    expect(view.leafContent.classList.contains(HIDDEN)).toBe(false);
    vi.advanceTimersToNextFrame();
    expect(mobileNavigation.restoreNavigation).not.toHaveBeenCalled();

    vi.advanceTimersToNextFrame();
    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledOnce();
    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledWith(true);
    expect(statusBar.show).not.toHaveBeenCalled();
  });

  it('restores the navigation with animation on an Android show two frames after its system bars call, one frame after the show frame, with no status bar call', () => {
    const view = mountNative('android');
    hideAndSettle(view);

    scrollBy(view, -21);
    runShowFrames(view);
    vi.advanceTimersToNextFrame();
    expect(mobileNavigation.restoreNavigation).not.toHaveBeenCalled();

    vi.advanceTimersToNextFrame();
    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledOnce();
    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledWith(true);
    expect(statusBar.show).not.toHaveBeenCalled();
  });

  it.each(PLATFORMS)(
    'restores the navigation once on a leave while hidden, and not again at the unmount (%s)',
    (platform) => {
      const view = mountNative(platform);
      hideAndSettle(view);

      leaveWithoutLayout(view);
      expect(mobileNavigation.restoreNavigation).toHaveBeenCalledOnce();
      expect(mobileNavigation.restoreNavigation).toHaveBeenCalledWith(true);

      view.unmount();
      expect(mobileNavigation.restoreNavigation).toHaveBeenCalledOnce();
      expect(statusBar.show).not.toHaveBeenCalled();
    }
  );

  it.each(PLATFORMS)(
    'restores the navigation once on an unmount while hidden (%s)',
    (platform) => {
      const view = mountNative(platform);
      hideAndSettle(view);

      view.unmount();

      expect(mobileNavigation.restoreNavigation).toHaveBeenCalledOnce();
      expect(mobileNavigation.restoreNavigation).toHaveBeenCalledWith(true);
      expect(statusBar.show).not.toHaveBeenCalled();
    }
  );

  it.each(PLATFORMS)(
    'takes nothing for a hide the leaf leaves ahead of its navigation hide (%s)',
    (platform) => {
      const view = mountNative(platform);

      scrollBy(view, 31);
      leaveWithoutLayout(view);
      wait(1000);

      expect(mobileNavigation.hideNavigation).not.toHaveBeenCalled();
      expect(mobileNavigation.restoreNavigation).not.toHaveBeenCalled();
      expect(statusBar.show).not.toHaveBeenCalled();
    }
  );

  it('gives back at once, on an unmount, a restore an iOS show left waiting for its frames', () => {
    const view = mountNative('ios');
    hideAndSettle(view);
    scrollBy(view, -21);
    expect(mobileNavigation.restoreNavigation).not.toHaveBeenCalled();

    view.unmount();
    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledOnce();
    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledWith(true);

    wait(1000);
    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledOnce();
  });

  it('gives nothing back on an Android unmount after a show over the spacer', () => {
    const view = mountNative('android');
    hideAndSettle(view);
    scrollBy(view, -21);
    runRestoreFrames(view);
    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledOnce();

    view.unmount();

    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledOnce();
    expect(statusBar.show).not.toHaveBeenCalled();
  });

  it.each(PLATFORMS)(
    'falls back to the status bar when the navigation hide adds no is-hidden-nav (%s)',
    (platform) => {
      mobileNavigation.hideNavigation.mockImplementationOnce(() => {});
      const view = mountNative(platform);

      hideAndSettle(view);
      expect(mobileNavigation.hideNavigation).toHaveBeenCalledOnce();
      expect(statusBar.hide).toHaveBeenCalledOnce();

      scrollBy(view, -21);
      runShowFrames(view);
      expect(statusBar.show).toHaveBeenCalledOnce();
      expect(statusBar.show).toHaveBeenCalledWith(FADE);
      expect(mobileNavigation.restoreNavigation).not.toHaveBeenCalled();
    }
  );

  it.each(PLATFORMS)(
    'takes the status bar path with no navigation on the app (%s)',
    (platform) => {
      const view = mountNative(platform, { navigation: null });

      hideAndSettle(view);
      expect(statusBar.hide).toHaveBeenCalledOnce();

      scrollBy(view, -21);
      runShowFrames(view);
      expect(statusBar.show).toHaveBeenCalledOnce();
      expect(statusBar.show).toHaveBeenCalledWith(FADE);
      expect(mobileNavigation.hideNavigation).not.toHaveBeenCalled();
    }
  );

  it.each(PLATFORMS)(
    'gives back the navigation its hide took after Native interface turns off (%s)',
    (platform) => {
      const view = mountNative(platform);
      hideAndSettle(view);
      setNativeChrome(false);

      scrollBy(view, -21);
      runRestoreFrames(view);

      expect(mobileNavigation.restoreNavigation).toHaveBeenCalledOnce();
      expect(mobileNavigation.restoreNavigation).toHaveBeenCalledWith(true);
      expect(statusBar.show).not.toHaveBeenCalled();
    }
  );

  it.each(PLATFORMS)(
    'gives back the status bar its hide took after Native interface turns on (%s)',
    (platform) => {
      const view = mountView(platform);
      hideAndSettle(view);
      setNativeChrome(true);

      scrollBy(view, -21);
      runShowFrames(view);

      expect(statusBar.show).toHaveBeenCalledOnce();
      expect(statusBar.show).toHaveBeenCalledWith(FADE);
      expect(mobileNavigation.restoreNavigation).not.toHaveBeenCalled();
    }
  );

  it.each(PLATFORMS)(
    'shows the view when Obsidian restores its navigation on its own while hidden (%s)',
    async (platform) => {
      const view = mountNative(platform);
      hideAndSettle(view);

      document.body.classList.remove(HIDDEN_NAV);
      expect(settledHidden(view)).toBe(true);
      await deliverMutations();

      expect(barsHidden(view)).toBe(false);
      if (platform === 'android')
        expect(view.leafContent.hasAttribute(SHOW_ATTR)).toBe(true);
    }
  );

  it.each(PLATFORMS)(
    'follows no navigation change with Native interface off (%s)',
    async (platform) => {
      const view = mountView(platform);
      hideAndSettle(view);

      document.body.classList.add(HIDDEN_NAV);
      await deliverMutations();
      document.body.classList.remove(HIDDEN_NAV);
      await deliverMutations();

      expect(settledHidden(view)).toBe(true);
    }
  );

  it.each(PLATFORMS)(
    'restores the split’s own gradient, taken before the navigation hide redefines it (%s)',
    (platform) => {
      const view = mountNative(platform, { maskedSplit: true });
      // Stands in for the navigation hide's opaque `--view-bottom-fade-mask`
      const navigationRule = document.createElement('style');
      navigationRule.textContent = `.${HIDDEN_NAV} .workspace-split.mod-root { mask-image: ${OPAQUE_MASK}; }`;
      document.body.append(navigationRule);
      hideAndSettle(view);

      scrollBy(view, -21);
      runToggleFrame(view);

      expect(view.split!.style.getPropertyValue('mask-image')).toBe(
        restoredMask(RULE_MASK)
      );
    }
  );
});

describe('mask', () => {
  it.each(PLATFORMS)(
    'writes the opaque gradient inline on hide (%s)',
    (platform) => {
      const view = mountView(platform, { maskedSplit: true });

      scrollBy(view, 31);
      runToggleFrame(view);

      expect(view.split!.style.getPropertyValue('mask-image')).toBe(
        inlineMask(OPAQUE_MASK)
      );
      expect(view.split!.style.getPropertyPriority('mask-image')).toBe(
        'important'
      );
    }
  );

  it.each(PLATFORMS)(
    'restores the stylesheet rule gradient inline on show (%s)',
    (platform) => {
      const view = mountView(platform, { maskedSplit: true });
      hideAndSettle(view);

      scrollBy(view, -21);
      runToggleFrame(view);

      expect(view.split!.style.getPropertyValue('mask-image')).toBe(
        restoredMask(RULE_MASK)
      );
      expect(view.split!.style.getPropertyPriority('mask-image')).toBe(
        'important'
      );
    }
  );

  it('clears the inline mask 2000ms after an iOS show', () => {
    const view = mountView('ios', { maskedSplit: true });
    hideAndSettle(view);
    scrollBy(view, -21);
    const shownAt = Date.now();

    waitUntil(shownAt + 1999);
    expect(view.split!.style.getPropertyValue('mask-image')).toBe(
      restoredMask(RULE_MASK)
    );

    waitUntil(shownAt + 2000);
    expect(view.split!.style.getPropertyValue('mask-image')).toBe('');
  });

  it('clears the inline mask 50ms after an Android show reaches scrollTop 1', () => {
    const view = mountView('android', { maskedSplit: true });
    hideAndSettle(view);
    scrollBy(view, -21);
    wait(400);
    scrollTo(view, 1);
    const atTop = Date.now();

    waitUntil(atTop + 49);
    expect(view.split!.style.getPropertyValue('mask-image')).toBe(
      restoredMask(RULE_MASK)
    );

    waitUntil(atTop + 50);
    expect(view.split!.style.getPropertyValue('mask-image')).toBe('');
  });

  it('clears the inline mask when iOS unmounts before the show settles', () => {
    const view = mountView('ios', { maskedSplit: true });
    hideAndSettle(view);
    scrollBy(view, -21);
    wait(100);

    view.unmount();

    expect(view.split!.style.getPropertyValue('mask-image')).toBe('');
  });
});

describe('Android hide', () => {
  it("expands the spacer to the bars' live sum at once, ahead of full-screen-active", () => {
    const view = mountView('android');

    scrollBy(view, 31);

    const spacer = view.scrollEl.querySelector<HTMLElement>(SPACER)!;
    expect(spacer.nextElementSibling).toBe(view.containerEl);
    expect(spacer.style.height).toBe('151px');
    expect(view.scrollEl.style.height).toBe('');
    expect(view.leafContent.classList.contains(ACTIVE)).toBe(false);
  });

  it('adds full-screen-active in the next frame and slides the header and navbar out', () => {
    const view = mountView('android');
    scrollBy(view, 31);

    vi.advanceTimersToNextFrame();

    expect(view.leafContent.classList.contains(ACTIVE)).toBe(true);
    expect(
      animate.animateCalls.map(({ target, keyframes, options }) => ({
        target,
        keyframes,
        options,
      }))
    ).toEqual([
      {
        target: view.header,
        keyframes: [{ transform: 'translateY(0)' }, { transform: HEADER_OUT }],
        options: { duration: 300, easing: 'ease-in-out', fill: 'forwards' },
      },
      {
        target: view.header,
        keyframes: [{ opacity: 1 }, { opacity: 0 }],
        options: { duration: 200, easing: 'ease-in-out', fill: 'forwards' },
      },
      {
        target: view.navbar,
        keyframes: [{ transform: 'translateY(0)' }, { transform: NAVBAR_OUT }],
        options: { duration: 300, easing: 'ease-out', fill: 'forwards' },
      },
      {
        target: view.navbar,
        keyframes: [{ opacity: 1 }, { opacity: 0 }],
        options: { duration: 200, easing: 'ease-in-out', fill: 'forwards' },
      },
    ]);
  });

  it("resizes the spacer to the bars' sum and covers it in the hide frame, with no show overlays left", () => {
    const view = mountView('android');
    scrollBy(view, 31);

    vi.advanceTimersToNextFrame();

    const spacer = view.scrollEl.querySelector<HTMLElement>(SPACER)!;
    expect(spacer.classList.contains(SPACER_COVER)).toBe(true);
    expect(spacer.style.height).toBe('151px');
    expect(view.leafContent.hasAttribute(SHOW_ATTR)).toBe(false);
    expect(view.leafContent.querySelector(TOOLBAR_BG)).toBeNull();
    expect(view.toolbar.classList.contains(SHOW_OVERLAY)).toBe(false);
    expect(view.navbar.classList.contains(NAVBAR_HIDDEN)).toBe(true);
  });

  it('settles 500ms after the hide frame with no scroll after the hide: header tap shield, navbar inlines, animations ended', () => {
    const view = mountView('android');
    scrollBy(view, 31);
    vi.advanceTimersToNextFrame();
    const frameAt = Date.now();

    waitUntil(frameAt + 499);
    expect(view.header.classList.contains(TAP_SHIELD)).toBe(false);

    waitUntil(frameAt + 500);
    expect(view.header.classList.contains(TAP_SHIELD)).toBe(true);
    expect(view.navbar.style.getPropertyValue('transform')).toBe(NAVBAR_OUT);
    expect(view.navbar.style.getPropertyPriority('transform')).toBe(
      'important'
    );
    expect(view.navbar.style.getPropertyValue('opacity')).toBe('0');
    expect(view.navbar.style.getPropertyValue('pointer-events')).toBe('none');
    for (const { animation } of animate.animateCalls)
      expect(animation.cancel).toHaveBeenCalled();
  });

  it('reuses the spacer on a hide after a show', () => {
    const view = mountView('android');
    hideAndSettle(view);
    const spacer = view.scrollEl.querySelector(SPACER);
    scrollBy(view, -21);
    const shownAt = Date.now();
    vi.advanceTimersToNextFrame();
    waitUntil(shownAt + 300);

    scrollBy(view, 31);
    vi.advanceTimersToNextFrame();

    expect(view.scrollEl.querySelectorAll(SPACER)).toHaveLength(1);
    expect(view.scrollEl.querySelector(SPACER)).toBe(spacer);
    expect(spacer!.classList.contains(SPACER_COVER)).toBe(true);
    expect(view.leafContent.classList.contains(ACTIVE)).toBe(true);
  });
});

describe('Android show', () => {
  it('puts up the show overlays in the next frame and slides the bars in', () => {
    const view = mountView('android');
    hideAndSettle(view);
    const callsBefore = animate.animateCalls.length;

    scrollBy(view, -21);
    expect(view.leafContent.hasAttribute(SHOW_ATTR)).toBe(false);
    vi.advanceTimersToNextFrame();

    expect(view.leafContent.hasAttribute(SHOW_ATTR)).toBe(true);
    expect(view.toolbar.classList.contains(SHOW_OVERLAY)).toBe(true);
    expect(view.leafContent.querySelector(TOOLBAR_BG)).not.toBeNull();
    expect(view.header.classList.contains(HEADER_SHOW)).toBe(true);
    expect(view.header.classList.contains(HEADER_OPAQUE)).toBe(true);
    expect(
      animate.animateCalls
        .slice(callsBefore)
        .map(({ target, keyframes, options }) => ({
          target,
          keyframes,
          options,
        }))
    ).toEqual([
      {
        target: view.header,
        keyframes: [{ transform: HEADER_OUT }, { transform: 'translateY(0)' }],
        options: { duration: 300, easing: 'ease-in-out', fill: 'forwards' },
      },
      {
        target: view.header,
        keyframes: [{ opacity: 0 }, { opacity: 1 }],
        options: { duration: 200, easing: 'ease-in-out', fill: 'forwards' },
      },
      {
        target: view.navbar,
        keyframes: [{ transform: NAVBAR_OUT }, { transform: 'translateY(0)' }],
        options: { duration: 300, easing: 'ease-out', fill: 'forwards' },
      },
      {
        target: view.navbar,
        keyframes: [{ opacity: 0 }, { opacity: 1 }],
        options: { duration: 200, easing: 'ease-in-out', fill: 'forwards' },
      },
      {
        target: view.toolbar,
        keyframes: [{ opacity: 0 }, { opacity: 1 }],
        options: { duration: 300, easing: 'ease-in-out', fill: 'forwards' },
      },
    ]);
  });

  it('resolves the spacer and drops full-screen-active at the show idle when the list sits at scrollTop 1', () => {
    const view = mountView('android');
    hideAndSettle(view);
    scrollTo(view, 1);
    const shownAt = Date.now();

    waitUntil(shownAt + 499);
    expect(view.scrollEl.querySelector(SPACER)).not.toBeNull();
    expect(view.leafContent.classList.contains(ACTIVE)).toBe(true);

    waitUntil(shownAt + 500);
    expect(view.scrollEl.querySelector(SPACER)).toBeNull();
    expect(view.leafContent.classList.contains(ACTIVE)).toBe(false);
    expect(view.leafContent.hasAttribute(SHOW_ATTR)).toBe(false);
    expect(view.leafContent.querySelector(TOOLBAR_BG)).toBeNull();
    expect(view.header.classList.contains(HEADER_OPAQUE)).toBe(false);
  });

  it('keeps the spacer at the show idle when the list sits at scrollTop 2, and ends the show animations', () => {
    const view = mountView('android');
    hideAndSettle(view);
    scrollTo(view, 2);
    const shownAt = Date.now();
    vi.advanceTimersToNextFrame();
    const showCalls = animate.animateCalls.slice(-5);

    waitUntil(shownAt + 500);

    expect(view.scrollEl.querySelector(SPACER)).not.toBeNull();
    expect(view.leafContent.classList.contains(ACTIVE)).toBe(true);
    for (const { animation } of showCalls)
      expect(animation.cancel).toHaveBeenCalled();
  });
});

describe('Android search row', () => {
  it('keeps the bars shown when the search row opens while they show over the spacer', () => {
    const view = mountView('android', { searchRow: true });
    hideAndSettle(view);
    scrollBy(view, -21);
    vi.advanceTimersToNextFrame();
    wait(400);
    const top = view.scrollEl.scrollTop;

    view.search!.setSearchRowHeight(52);
    deliverResize(view.search!.searchRow);
    // Scroll anchoring's compensation as the spacer grows by the row
    scrollTo(view, top + 52);
    vi.advanceTimersToNextFrame();
    scrollTo(view, top + 52);

    expect(hideCount()).toBe(1);
    expect(barsHidden(view)).toBe(false);
    expect(view.scrollEl.querySelector<HTMLElement>(SPACER)!.style.height).toBe(
      '203px'
    );
  });
});

describe('resize', () => {
  it.each(PLATFORMS)(
    'ignores steps for 500ms after a resize but tracks them, so the first step after does not jump (%s)',
    (platform) => {
      const view = mountView(platform);
      window.dispatchEvent(new Event('resize'));
      const resizedAt = Date.now();
      waitUntil(resizedAt + 100);
      scrollBy(view, 100);
      waitUntil(resizedAt + 499);
      scrollBy(view, 40);
      expect(statusBar.hide).not.toHaveBeenCalled();

      waitUntil(resizedAt + 516);
      scrollBy(view, 10);
      expect(statusBar.hide).not.toHaveBeenCalled();

      wait(16);
      scrollBy(view, 21);
      expect(statusBar.hide).toHaveBeenCalledOnce();
    }
  );

  it('remeasures iOS 500ms and 2500ms after a resize', () => {
    const view = mountView('ios');
    window.dispatchEvent(new Event('resize'));
    const resizedAt = Date.now();
    view.setPaneHeight(700);

    waitUntil(resizedAt + 499);
    expect(view.leafContent.style.getPropertyValue(PANE_VAR)).toBe('600px');
    waitUntil(resizedAt + 500);
    expect(view.leafContent.style.getPropertyValue(PANE_VAR)).toBe('700px');

    view.setPaneHeight(800);
    waitUntil(resizedAt + 2499);
    expect(view.leafContent.style.getPropertyValue(PANE_VAR)).toBe('700px');
    waitUntil(resizedAt + 2500);
    expect(view.leafContent.style.getPropertyValue(PANE_VAR)).toBe('800px');
  });

  it('relocks the Android scroller at once, then 500ms and 2500ms after a resize', () => {
    const view = mountView('android');
    view.setScrollerHeight(650);

    window.dispatchEvent(new Event('resize'));
    const resizedAt = Date.now();
    expect(view.scrollEl.style.height).toBe('650px');

    view.setScrollerHeight(640);
    waitUntil(resizedAt + 499);
    expect(view.scrollEl.style.height).toBe('650px');
    waitUntil(resizedAt + 500);
    expect(view.scrollEl.style.height).toBe('640px');

    view.setScrollerHeight(630);
    waitUntil(resizedAt + 2499);
    expect(view.scrollEl.style.height).toBe('640px');
    waitUntil(resizedAt + 2500);
    expect(view.scrollEl.style.height).toBe('630px');
  });

  it('keeps a pending Android hide settle through a resize 100ms after the hide, running it 500ms after the remeasure with no scroll after', () => {
    const view = mountView('android');
    scrollBy(view, 31);
    const hiddenAt = Date.now();
    vi.advanceTimersToNextFrame();
    waitUntil(hiddenAt + 100);

    window.dispatchEvent(new Event('resize'));
    waitUntil(hiddenAt + 1099);
    expect(view.header.classList.contains(TAP_SHIELD)).toBe(false);
    waitUntil(hiddenAt + 1100);

    expect(view.header.classList.contains(TAP_SHIELD)).toBe(true);
    expect(view.navbar.style.getPropertyValue('transform')).toBe(NAVBAR_OUT);
  });

  // At scrollTop 2 the top resolve stays out of it, so only the show settle could end the animations
  it('keeps a pending Android show settle through a resize, ending the show animations with no scroll after', () => {
    const view = mountView('android');
    hideAndSettle(view);
    scrollTo(view, 2);
    const shownAt = Date.now();
    vi.advanceTimersToNextFrame();
    const showCalls = animate.animateCalls.slice(-5);
    waitUntil(shownAt + 100);

    window.dispatchEvent(new Event('resize'));
    wait(1000);

    expect(view.scrollEl.querySelector(SPACER)).not.toBeNull();
    for (const { animation } of showCalls)
      expect(animation.cancel).toHaveBeenCalled();
  });

  it('keeps a pending iOS show settle through a resize, running it 2000ms after the remeasure', () => {
    const view = mountView('ios', { maskedSplit: true });
    hideAndSettle(view);
    scrollBy(view, -21);
    const shownAt = Date.now();
    waitUntil(shownAt + 100);

    window.dispatchEvent(new Event('resize'));

    waitUntil(shownAt + 2599);
    expect(view.split!.style.getPropertyValue('mask-image')).toBe(
      restoredMask(RULE_MASK)
    );
    waitUntil(shownAt + 2600);
    expect(view.split!.style.getPropertyValue('mask-image')).toBe('');
  });
});

describe('unmount', () => {
  it.each(PLATFORMS)(
    'does nothing on a scroll after unmount (%s)',
    (platform) => {
      const view = mountView(platform);
      view.unmount();

      scrollBy(view, 100);
      wait(1000);

      expect(statusBar.hide).not.toHaveBeenCalled();
      expect(view.leafContent.classList.contains(HIDDEN)).toBe(false);
      expect(view.leafContent.classList.contains(ACTIVE)).toBe(false);
    }
  );

  it('cancels the Android hide frame', () => {
    const view = mountView('android');
    scrollBy(view, 31);

    view.unmount();
    wait(1000);

    expect(view.leafContent.classList.contains(ACTIVE)).toBe(false);
    expect(animate.animateCalls).toHaveLength(0);
  });

  it('cancels the running Android bar animations and the hide settle', () => {
    const view = mountView('android');
    scrollBy(view, 31);
    vi.advanceTimersToNextFrame();

    view.unmount();
    wait(1000);

    expect(animate.animateCalls).toHaveLength(4);
    for (const { animation } of animate.animateCalls)
      expect(animation.cancel).toHaveBeenCalled();
    expect(view.header.classList.contains(TAP_SHIELD)).toBe(false);
    expect(view.navbar.style.getPropertyValue('transform')).toBe('');
  });

  it('cancels the Android show frames, leaving the status bar to the unmount', () => {
    const view = mountView('android');
    hideAndSettle(view);
    scrollBy(view, -21);

    view.unmount();
    wait(1000);

    expect(statusBar.show).toHaveBeenCalledOnce();
    expect(view.leafContent.hasAttribute(SHOW_ATTR)).toBe(false);
  });

  it('cancels the Android status bar frame after the show frame', () => {
    const view = mountView('android');
    hideAndSettle(view);
    scrollBy(view, -21);
    vi.advanceTimersToNextFrame();

    view.unmount();
    wait(1000);

    expect(statusBar.show).toHaveBeenCalledOnce();
  });

  it('cancels a pending Android top resolve', () => {
    const view = mountView('android');
    hideAndSettle(view);
    scrollBy(view, -21);
    wait(400);
    scrollTo(view, 0);

    view.unmount();
    wait(1000);

    expect(view.scrollEl.style.height).toBe('');
  });

  it('runs no pending band reveal after an iOS unmount', () => {
    const view = mountView('ios');
    hideAndSettle(view);
    touch(view.header, 'touchend');

    view.unmount();
    wait(1000);

    expect(statusBar.show).toHaveBeenCalledOnce();
  });

  it('writes no PANE after an iOS unmount during a resize', () => {
    const view = mountView('ios');
    window.dispatchEvent(new Event('resize'));
    view.setPaneHeight(700);

    view.unmount();
    wait(3000);

    expect(view.leafContent.style.getPropertyValue(PANE_VAR)).toBe('');
  });

  it('clears every inline and class an Android hide left', () => {
    const appContainer = document.createElement('div');
    appContainer.classList.add('app-container');
    const workspace = document.createElement('div');
    workspace.classList.add('workspace');
    document.body.append(appContainer, workspace);
    const view = mountView('android', { maskedSplit: true });
    hideAndSettle(view);
    expect(document.body.style.getPropertyValue('background-color')).not.toBe(
      ''
    );
    expect(view.navbar.classList.contains(NAVBAR_ANIMATED)).toBe(true);

    view.unmount();

    expect(view.containerEl.classList.contains(ENABLED)).toBe(false);
    expect(view.containerEl.style.getPropertyValue(SCROLL_PAST_END)).toBe('');
    expect(view.leafContent.classList.contains(ACTIVE)).toBe(false);
    expect(view.leafContent.hasAttribute(SHOW_ATTR)).toBe(false);
    expect(view.scrollEl.querySelector(SPACER)).toBeNull();
    expect(view.scrollEl.style.height).toBe('');
    expect(view.header.className).toBe('view-header');
    expect(view.header.style.cssText).toBe('');
    expect(view.navbar.className).toBe('mobile-navbar');
    expect(view.navbar.style.cssText).toBe('');
    expect(view.split!.style.cssText).toBe('');
    expect(document.body.style.getPropertyValue('background-color')).toBe('');
    expect(appContainer.style.getPropertyValue('background-color')).toBe('');
    expect(workspace.style.getPropertyValue('background-color')).toBe('');
  });

  it('clears every inline, class and element an iOS hide left', () => {
    const view = mountView('ios', { maskedSplit: true });
    hideAndSettle(view);
    expect(view.leafContent.classList.contains(SHIELDED)).toBe(true);

    view.unmount();

    expect(view.containerEl.classList.contains(ENABLED)).toBe(false);
    expect(view.containerEl.style.getPropertyValue(SCROLL_PAST_END)).toBe('');
    for (const cls of [MOUNTED, LIFT, HIDDEN, SHIELDED, INSTANT])
      expect(view.leafContent.classList.contains(cls)).toBe(false);
    expect(view.leafContent.querySelector(COVER)).toBeNull();
    expect(view.leafContent.querySelector(SHIELD)).toBeNull();
    expect(view.leafContent.style.getPropertyValue(SHIFT_VAR)).toBe('');
    expect(view.leafContent.style.getPropertyValue(PANE_VAR)).toBe('');
    expect(view.navbar.style.cssText).toBe('');
    expect(view.split!.style.cssText).toBe('');
  });

  it.each(PLATFORMS)(
    'leaves the status bar alone when the bars were never hidden (%s)',
    (platform) => {
      const view = mountView(platform);

      view.unmount();

      expect(statusBar.show).not.toHaveBeenCalled();
    }
  );

  it('shows the status bar with a fade on an Android unmount while hidden', () => {
    const view = mountView('android');
    hideAndSettle(view);

    view.unmount();

    expect(statusBar.show).toHaveBeenCalledOnce();
    expect(statusBar.show).toHaveBeenCalledWith(FADE);
  });

  it('shows the status bar with a fade on an iOS unmount while hidden', () => {
    const view = mountView('ios');
    hideAndSettle(view);

    view.unmount();

    expect(statusBar.show).toHaveBeenCalledOnce();
    expect(statusBar.show).toHaveBeenCalledWith(FADE);
  });

  it('leaves the status bar alone on an iOS unmount after a show', () => {
    const view = mountView('ios');
    hideAndSettle(view);
    scrollBy(view, -21);

    view.unmount();

    expect(statusBar.show).toHaveBeenCalledOnce();
  });

  // Still the hider while shown over the spacer, but the show already gave the status bar back
  it('leaves the status bar alone on an Android unmount after a show the spacer has not resolved', () => {
    const view = mountView('android');
    hideAndSettle(view);
    scrollBy(view, -21);
    vi.advanceTimersToNextFrame();
    vi.advanceTimersToNextFrame();
    expect(statusBar.show).toHaveBeenCalledOnce();

    view.unmount();

    expect(statusBar.show).toHaveBeenCalledOnce();
  });

  it('keeps the shared navbar promoted until the last mounted Android view unmounts', () => {
    const first = mountView('android');
    const second = mountView('android');
    expect(second.navbar).toBe(first.navbar);

    first.unmount();
    expect(first.navbar.classList.contains(NAVBAR_ANIMATED)).toBe(true);

    second.unmount();
    expect(first.navbar.classList.contains(NAVBAR_ANIMATED)).toBe(false);
  });

  it('leaves the status bar alone on an Android unmount after the spacer resolved', () => {
    const view = mountView('android');
    hideAndSettle(view);
    scrollTo(view, 0);
    wait(1000);
    expect(view.scrollEl.querySelector(SPACER)).toBeNull();

    view.unmount();

    expect(statusBar.show).toHaveBeenCalledOnce();
  });
});

describe('tab switch', () => {
  /** Another leaf's content, as the view of the leaf a tab change or a drawer touch makes active. */
  function otherLeaf(): HTMLElement {
    return document.createElement('div');
  }

  /** Leaves for another tab: by the time the event fires, the departed leaf is display: none. */
  function leaveWithoutLayout(view: View): void {
    view.setLayout(false);
    activateLeaf(otherLeaf());
  }

  it('brings the Android bars back at once when the leaf leaves without layout, with no frame and no animation', () => {
    const appContainer = document.createElement('div');
    appContainer.classList.add('app-container');
    document.body.append(appContainer);
    const view = mountView('android', { maskedSplit: true });
    hideAndSettle(view);
    const callsBefore = animate.animateCalls.length;

    leaveWithoutLayout(view);

    expect(view.leafContent.classList.contains(ACTIVE)).toBe(false);
    expect(view.leafContent.hasAttribute(SHOW_ATTR)).toBe(false);
    expect(view.scrollEl.querySelector(SPACER)).toBeNull();
    expect(view.scrollEl.style.height).toBe('');
    expect(view.header.className).toBe('view-header');
    expect(view.header.style.cssText).toBe('');
    expect(view.navbar.style.cssText).toBe('');
    expect(view.navbar.classList.contains(NAVBAR_HIDDEN)).toBe(false);
    expect(view.split!.style.cssText).toBe('');
    expect(document.body.style.getPropertyValue('background-color')).toBe('');
    expect(appContainer.style.getPropertyValue('background-color')).toBe('');
    expect(statusBar.show).toHaveBeenCalledOnce();
    expect(statusBar.show).toHaveBeenCalledWith(FADE);
    wait(1000);
    expect(animate.animateCalls).toHaveLength(callsBefore);
  });

  it('brings the iOS bars back at once when the leaf leaves without layout', () => {
    const view = mountView('ios', { maskedSplit: true });
    hideAndSettle(view);

    leaveWithoutLayout(view);

    for (const cls of [HIDDEN, SHIELDED, INSTANT])
      expect(view.leafContent.classList.contains(cls)).toBe(false);
    expect(view.navbar.style.cssText).toBe('');
    expect(view.split!.style.cssText).toBe('');
    expect(statusBar.show).toHaveBeenCalledOnce();
    expect(statusBar.show).toHaveBeenCalledWith(FADE);
  });

  it.each(PLATFORMS)(
    'gives the status bar back only once, at the leave, when the view later unmounts (%s)',
    (platform) => {
      const view = mountView(platform);
      hideAndSettle(view);
      leaveWithoutLayout(view);

      view.unmount();

      expect(statusBar.show).toHaveBeenCalledOnce();
    }
  );

  it('runs no Android hide settle after a leave 100ms after the hide', () => {
    const view = mountView('android');
    scrollBy(view, 31);
    vi.advanceTimersToNextFrame();
    wait(100);

    leaveWithoutLayout(view);
    wait(600);

    expect(view.navbar.style.getPropertyValue('transform')).toBe('');
    expect(view.header.classList.contains(TAP_SHIELD)).toBe(false);
  });

  it('runs no Android hide frame after a leave inside it', () => {
    const view = mountView('android');
    scrollBy(view, 31);

    leaveWithoutLayout(view);
    vi.advanceTimersToNextFrame();
    vi.advanceTimersToNextFrame();

    expect(view.leafContent.classList.contains(ACTIVE)).toBe(false);
    expect(view.scrollEl.querySelector(SPACER)).toBeNull();
    expect(animate.animateCalls).toHaveLength(0);
  });

  it.each(PLATFORMS)(
    'brings the bars back the usual way when the leaf leaves with layout, as a touch in a sidebar drawer does (%s)',
    (platform) => {
      const view = mountView(platform);
      hideAndSettle(view);
      const callsBefore = animate.animateCalls.length;

      activateLeaf(otherLeaf());

      expect(barsHidden(view)).toBe(false);
      if (platform === 'android') {
        expect(view.leafContent.hasAttribute(SHOW_ATTR)).toBe(true);
        expect(
          animate.animateCalls
            .slice(callsBefore)
            .map(({ keyframes }) => keyframes[1])
        ).toContainEqual({ opacity: 1 });
      }
    }
  );

  it.each(PLATFORMS)(
    'keeps the bars hidden on a change to no leaf or to its own leaf (%s)',
    (platform) => {
      const view = mountView(platform);
      hideAndSettle(view);

      activateLeaf(null);
      activateLeaf(view.leafContent);
      wait(1000);

      expect(settledHidden(view)).toBe(true);
    }
  );

  it.each(PLATFORMS)(
    'leaves a shown view alone on a leave (%s)',
    (platform) => {
      const view = mountView(platform);

      leaveWithoutLayout(view);

      expect(statusBar.show).not.toHaveBeenCalled();
    }
  );

  it('takes the first step after a return as the list’s position, relocks the Android list, and frees it at the next hide', () => {
    const view = mountView('android');
    hideAndSettle(view);
    const hiddenTop = view.scrollEl.scrollTop;
    leaveWithoutLayout(view);
    // The departed list reads scrollTop 0
    scrollTo(view, 0);
    wait(400);

    // A return restores scrollTop with no scroll event
    view.setLayout(true);
    view.scrollEl.scrollTop = hiddenTop;
    activateLeaf(view.leafContent);
    expect(view.scrollEl.style.height).toBe('700px');
    scrollBy(view, -5);
    wait(16);
    scrollBy(view, -5);

    expect(hideCount()).toBe(1);
    expect(statusBar.show).toHaveBeenCalledOnce();

    wait(16);
    scrollBy(view, 31);
    expect(hideCount()).toBe(2);
    expect(view.scrollEl.style.height).toBe('');
  });

  it.each(PLATFORMS)('stops listening on unmount (%s)', (platform) => {
    const view = mountView(platform);
    hideAndSettle(view);
    expect(leafChangeListenerCount()).toBe(1);
    view.unmount();
    expect(leafChangeListenerCount()).toBe(0);

    activateLeaf(document.createElement('div'));

    expect(statusBar.show).toHaveBeenCalledOnce();
  });
});

describe('Android bars height', () => {
  it('expands the first spacer to the bars as they are at the hide, a search row opened after mount included', () => {
    const view = mountView('android', { searchRow: true });
    view.search!.setSearchRowHeight(52);
    deliverResize(view.search!.searchRow);

    scrollBy(view, 31);

    expect(view.scrollEl.querySelector<HTMLElement>(SPACER)!.style.height).toBe(
      '203px'
    );
  });

  // The header has no height and the leaf no offsetParent, while computed styles still resolve
  it('places the toolbar overlay by the gap its styles give, on a mount without layout', () => {
    const view = mountView('android', { layout: false, safeAreaTop: 47 });
    hideAndSettle(view);

    scrollBy(view, -21);
    vi.advanceTimersToNextFrame();

    expect(view.toolbar.style.getPropertyValue('top')).toBe(
      'calc(var(--safe-area-inset-top, env(safe-area-inset-top, 0px)) + var(--view-header-height, 44px) + 8px)'
    );
  });

  it('keeps the spacer when the search row resizes in a leaf with no layout, as one in a background tab does', () => {
    const view = mountView('android', { searchRow: true });
    hideAndSettle(view);
    scrollBy(view, -21);
    vi.advanceTimersToNextFrame();
    wait(400);

    view.setLayout(false);
    view.search!.setSearchRowHeight(52);
    deliverResize(view.search!.searchRow);
    vi.advanceTimersToNextFrame();

    expect(view.scrollEl.querySelector<HTMLElement>(SPACER)!.style.height).toBe(
      '151px'
    );
  });
});

describe('scroll-past-end', () => {
  it('follows a rotation on Android once the resize settles', () => {
    const view = mountView('android');
    view.setScrollerClientHeight(400);

    window.dispatchEvent(new Event('resize'));
    wait(500);

    expect(view.containerEl.style.getPropertyValue(SCROLL_PAST_END)).toBe(
      '200px'
    );
  });

  it('keeps its value through a rotation while the Android bars are hidden', () => {
    const view = mountView('android');
    hideAndSettle(view);
    view.setScrollerClientHeight(400);

    window.dispatchEvent(new Event('resize'));
    wait(500);

    expect(view.containerEl.style.getPropertyValue(SCROLL_PAST_END)).toBe(
      '350px'
    );
  });

  it('follows the list once the Android top resolve lifts full-screen-active', () => {
    const view = mountView('android');
    hideAndSettle(view);
    view.setScrollerClientHeight(400);

    // The show's settle finds the list at the top and resolves the spacer, whose frame writes the value
    scrollTo(view, 0);
    wait(500);
    vi.advanceTimersToNextFrame();

    expect(view.containerEl.style.getPropertyValue(SCROLL_PAST_END)).toBe(
      '200px'
    );
  });

  it('follows a rotation on iOS in the frame the leaf resizes', () => {
    const view = mountView('ios');
    view.setPaneHeight(451);

    deliverResize(view.viewContent);

    expect(view.containerEl.style.getPropertyValue(SCROLL_PAST_END)).toBe(
      '150px'
    );
  });

  it('is written once an Android view mounted without layout returns to its leaf', () => {
    const view = mountView('android', {
      layout: false,
      scrollerClientHeight: 0,
    });
    expect(view.containerEl.style.getPropertyValue(SCROLL_PAST_END)).toBe(
      '0px'
    );

    view.setLayout(true);
    view.setScrollerClientHeight(764);
    activateLeaf(view.leafContent);

    expect(view.containerEl.style.getPropertyValue(SCROLL_PAST_END)).toBe(
      '382px'
    );
  });

  it('is written once an iOS view mounted without layout gets it', () => {
    const view = mountView('ios', { paneHeight: 0, scrollerClientHeight: 0 });
    expect(view.containerEl.style.getPropertyValue(SCROLL_PAST_END)).toBe(
      '0px'
    );

    view.setPaneHeight(915);
    deliverResize(view.viewContent);

    expect(view.containerEl.style.getPropertyValue(SCROLL_PAST_END)).toBe(
      '382px'
    );
  });
});

describe('soft keyboard', () => {
  it.each(PLATFORMS)(
    'refuses a hide while the keyboard is up, and hides once it closes (%s)',
    (platform) => {
      const view = mountView(platform);
      setKeyboardHeight(261);
      wait(16);
      scrollBy(view, 31);
      expect(statusBar.hide).not.toHaveBeenCalled();

      setKeyboardHeight(0);
      wait(16);
      scrollBy(view, 31);

      expect(statusBar.hide).toHaveBeenCalledOnce();
    }
  );
});

describe('mask across views', () => {
  it('leaves another view’s opaque mask in place when its own show settles (iOS)', () => {
    const shown = mountView('ios', { maskedSplit: true });
    const other = mountView('ios');
    hideAndSettle(shown);
    scrollBy(shown, -21);
    const shownAt = Date.now();

    waitUntil(shownAt + 800);
    scrollBy(other, 31);
    waitUntil(shownAt + 2000);

    expect(shown.split!.style.getPropertyValue('mask-image')).toBe(
      inlineMask(OPAQUE_MASK)
    );
  });

  it('restores the split’s own gradient from a view built while another was hidden (iOS)', () => {
    const first = mountView('ios', { maskedSplit: true });
    hideAndSettle(first);
    const late = mountView('ios');
    scrollBy(first, -21);
    wait(2000);

    scrollBy(late, 31);
    wait(600);
    scrollBy(late, -21);

    expect(first.split!.style.getPropertyValue('mask-image')).toBe(
      restoredMask(RULE_MASK)
    );
  });
});

describe('drop', () => {
  it.each(PLATFORMS)(
    'calls preventDefault on a header drop only while hidden (%s)',
    (platform) => {
      const view = mountView(platform);
      const drop = (): Event => {
        const event = new Event('drop', { bubbles: true, cancelable: true });
        view.header.dispatchEvent(event);
        return event;
      };
      expect(drop().defaultPrevented).toBe(false);

      scrollBy(view, 31);
      expect(drop().defaultPrevented).toBe(true);

      wait(600);
      scrollBy(view, -21);
      expect(drop().defaultPrevented).toBe(false);
    }
  );
});
