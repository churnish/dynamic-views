import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFullScreenController } from '../../src/bases/full-screen';
import {
  installAnimateRecorder,
  type AnimateRecorder,
} from '../helpers/viewer-fixtures';

// full-screen.ts captures the Capacitor StatusBar plugin at module load; vi.hoisted runs this ahead of the import above, so the capture finds the stub.
const statusBar = vi.hoisted(() => {
  const stub = {
    show: vi.fn(() => Promise.resolve()),
    hide: vi.fn(() => Promise.resolve()),
  };
  (window as unknown as { Capacitor: unknown }).Capacitor = {
    Plugins: { StatusBar: stub },
  };
  return stub;
});

/** jsdom has no ResizeObserver; this one records each observer so a test can deliver a callback by hand. */
class ResizeObserverStub {
  static instances: ResizeObserverStub[] = [];
  readonly targets: Element[] = [];
  constructor(readonly callback: ResizeObserverCallback) {
    ResizeObserverStub.instances.push(this);
  }
  observe(target: Element): void {
    this.targets.push(target);
  }
  unobserve(): void {}
  disconnect(): void {}
}

// FullScreenController.mount reads CSS variables + getBoundingClientRect —
// stub just enough DOM to avoid throws in jsdom.
function makeDOM(opts: { hasNavbar?: boolean; hasViewContent?: boolean } = {}) {
  const { hasNavbar = true, hasViewContent = true } = opts;

  const viewContent = document.createElement('div');
  viewContent.classList.add('view-content');

  // The header and toolbar exist so the controller resolves viewHeaderEl and toolbarEl, as it does in a real leaf.
  const viewHeader = document.createElement('div');
  viewHeader.classList.add('view-header');
  const toolbar = document.createElement('div');
  toolbar.classList.add('bases-header');
  viewContent.appendChild(toolbar);

  const leafContent = document.createElement('div');
  leafContent.setAttribute('data-type', 'bases');
  leafContent.append(viewHeader, viewContent);

  const containerEl = document.createElement('div');

  // When hasViewContent is false, scrollEl is standalone (no .view-content ancestor)
  let scrollEl: HTMLElement;
  if (hasViewContent) {
    scrollEl = document.createElement('div');
    viewContent.appendChild(scrollEl);
    scrollEl.appendChild(containerEl);
    document.body.appendChild(leafContent);
  } else {
    scrollEl = document.createElement('div');
    scrollEl.appendChild(containerEl);
    document.body.appendChild(scrollEl);
  }

  if (hasNavbar) {
    const navbar = document.createElement('div');
    navbar.classList.add('mobile-navbar');
    document.body.appendChild(navbar);
  }

  return { scrollEl, containerEl, leafContent, viewContent, toolbar };
}

function makePlugin(fullScreen: boolean) {
  return {
    persistenceManager: {
      getPluginSettings: () => ({ fullScreen }),
    },
  };
}

describe('createFullScreenController', () => {
  beforeEach(() => {
    // Clear DOM and body classes between tests
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    document.body.className = '';
    // Every mount without is-android takes the iOS path, which observes .view-content
    ResizeObserverStub.instances = [];
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('should return null when .mobile-navbar is missing', () => {
    const { scrollEl, containerEl } = makeDOM({ hasNavbar: false });
    const register = vi.fn();
    const result = createFullScreenController(
      scrollEl,
      containerEl,
      makePlugin(true),
      register,
      () => false
    );
    expect(result).toBeNull();
    expect(register).not.toHaveBeenCalled();
  });

  it('should return null when .view-content is missing', () => {
    const { scrollEl, containerEl } = makeDOM({ hasViewContent: false });
    const register = vi.fn();
    const result = createFullScreenController(
      scrollEl,
      containerEl,
      makePlugin(true),
      register,
      () => false
    );
    expect(result).toBeNull();
    expect(register).not.toHaveBeenCalled();
  });

  it('should return controller and register cleanup when DOM is complete', () => {
    const { scrollEl, containerEl } = makeDOM();
    const register = vi.fn();
    const result = createFullScreenController(
      scrollEl,
      containerEl,
      makePlugin(false),
      register,
      () => false
    );
    expect(result).not.toBeNull();
    expect(register).toHaveBeenCalledOnce();
    expect(typeof register.mock.calls[0][0]).toBe('function');
  });

  it('should not mount when fullScreen setting is false', () => {
    const { scrollEl, containerEl } = makeDOM();
    const register = vi.fn();
    const result = createFullScreenController(
      scrollEl,
      containerEl,
      makePlugin(false),
      register,
      () => false
    );
    // Controller returned but not mounted — no scroll listener attached,
    // no full-screen-enabled class on container
    expect(result).not.toBeNull();
    expect(
      containerEl.classList.contains('dynamic-views-full-screen-enabled')
    ).toBe(false);
  });

  it('should mount when fullScreen setting is true', () => {
    const { scrollEl, containerEl } = makeDOM();
    const register = vi.fn();

    // mount() requires auto-full-screen body class (Obsidian mobile setting)
    document.body.classList.add('auto-full-screen');

    // mount() reads getComputedStyle + getBoundingClientRect — stub to avoid NaN
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      getPropertyValue: () => '0',
      marginTop: '0',
    } as unknown as CSSStyleDeclaration);

    const result = createFullScreenController(
      scrollEl,
      containerEl,
      makePlugin(true),
      register,
      () => false
    );
    expect(result).not.toBeNull();
    expect(
      containerEl.classList.contains('dynamic-views-full-screen-enabled')
    ).toBe(true);

    vi.restoreAllMocks();
  });

  it('should toggle full-screen-active on leafContent, not body (Android)', () => {
    document.body.classList.add('is-android', 'is-phone', 'auto-full-screen');

    const { scrollEl, containerEl } = makeDOM();
    const register = vi.fn();

    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      getPropertyValue: () => '0',
      marginTop: '0',
    } as unknown as CSSStyleDeclaration);

    const leafContent = scrollEl.closest('.view-content')!.parentElement!;
    const bodySpy = vi.spyOn(document.body.classList, 'add');
    const leafSpy = vi.spyOn(leafContent.classList, 'add');

    createFullScreenController(
      scrollEl,
      containerEl,
      makePlugin(true),
      register,
      () => false
    );

    // mount() toggles full-screen-active for measurement then removes it
    expect(leafSpy).toHaveBeenCalledWith('full-screen-active');
    expect(bodySpy).not.toHaveBeenCalledWith('full-screen-active');

    vi.restoreAllMocks();
  });

  it('should register unmount as cleanup callback', () => {
    const { scrollEl, containerEl } = makeDOM();
    const register = vi.fn();

    document.body.classList.add('auto-full-screen');

    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      getPropertyValue: () => '0',
      marginTop: '0',
    } as unknown as CSSStyleDeclaration);

    createFullScreenController(
      scrollEl,
      containerEl,
      makePlugin(true),
      register,
      () => false
    );

    // Call the registered cleanup — should unmount (remove class + listeners)
    const cleanup = register.mock.calls[0][0] as () => void;
    cleanup();
    expect(
      containerEl.classList.contains('dynamic-views-full-screen-enabled')
    ).toBe(false);

    vi.restoreAllMocks();
  });

  describe('leaf mounted class (iOS)', () => {
    const MOUNTED = 'dynamic-views-full-screen-mounted';

    beforeEach(() => {
      document.body.classList.add('is-phone', 'auto-full-screen');
      vi.spyOn(window, 'getComputedStyle').mockReturnValue({
        getPropertyValue: () => '0',
        marginTop: '0',
      } as unknown as CSSStyleDeclaration);
    });

    it('should hold the class on the leaf from mount until unmount', () => {
      const { scrollEl, containerEl } = makeDOM();
      const leafContent = scrollEl.closest('.view-content')!.parentElement!;
      const register = vi.fn();

      createFullScreenController(
        scrollEl,
        containerEl,
        makePlugin(true),
        register,
        () => false
      );
      expect(leafContent.classList.contains(MOUNTED)).toBe(true);

      (register.mock.calls[0][0] as () => void)();
      expect(leafContent.classList.contains(MOUNTED)).toBe(false);

      vi.restoreAllMocks();
    });

    it('should keep the class while another view in the leaf is still mounted', () => {
      const { scrollEl, containerEl } = makeDOM();
      const leafContent = scrollEl.closest('.view-content')!.parentElement!;
      const nextContainerEl = document.createElement('div');
      scrollEl.appendChild(nextContainerEl);
      const registerFirst = vi.fn();
      const registerNext = vi.fn();

      createFullScreenController(
        scrollEl,
        containerEl,
        makePlugin(true),
        registerFirst,
        () => false
      );
      createFullScreenController(
        scrollEl,
        nextContainerEl,
        makePlugin(true),
        registerNext,
        () => false
      );

      (registerFirst.mock.calls[0][0] as () => void)();
      expect(leafContent.classList.contains(MOUNTED)).toBe(true);

      (registerNext.mock.calls[0][0] as () => void)();
      expect(leafContent.classList.contains(MOUNTED)).toBe(false);

      vi.restoreAllMocks();
    });

    it('should not add the class on Android', () => {
      document.body.classList.add('is-android');
      const { scrollEl, containerEl } = makeDOM();
      const leafContent = scrollEl.closest('.view-content')!.parentElement!;

      createFullScreenController(
        scrollEl,
        containerEl,
        makePlugin(true),
        vi.fn(),
        () => false
      );
      expect(leafContent.classList.contains(MOUNTED)).toBe(false);

      vi.restoreAllMocks();
    });
  });

  describe('lift layout', () => {
    const LIFT = 'dynamic-views-full-screen-lift';
    const HIDDEN = 'dynamic-views-full-screen-hidden';
    const INSTANT = 'dynamic-views-full-screen-instant';
    const MOUNTED = 'dynamic-views-full-screen-mounted';
    const COVER = '.dynamic-views-full-screen-cover';
    const SHIELD = '.dynamic-views-full-screen-shield';
    const SHIFT_VAR = '--dynamic-views-full-screen-shift';
    const PANE_VAR = '--dynamic-views-full-screen-pane';
    /** FULL_SCREEN_SCROLL_IDLE_MS — the iOS idle settle delay */
    const IDLE_MS = 2000;

    /** The private members these tests drive; toggles go through them rather than scroll events, which would need Date.now control for the sustain gate and the SHIFT guard. */
    interface LiftInternals {
      hideBarsUI(): void;
      showBarsUI(): void;
      pendingLayout: (() => void) | null;
      barsHidden: boolean;
    }

    /** jsdom has no layout: give the toolbar the offsets a phone leaf measures (SHIFT = 99 + 52 = 151) and the leaf a height the test can change. */
    function stubLiftLayout(
      dom: ReturnType<typeof makeDOM>,
      paneHeight: number
    ): (height: number) => void {
      let pane = paneHeight;
      Object.defineProperty(dom.toolbar, 'offsetTop', {
        configurable: true,
        value: 99,
      });
      Object.defineProperty(dom.toolbar, 'offsetHeight', {
        configurable: true,
        value: 52,
      });
      Object.defineProperty(dom.toolbar, 'offsetParent', {
        configurable: true,
        value: dom.leafContent,
      });
      Object.defineProperty(dom.leafContent, 'clientHeight', {
        configurable: true,
        get: () => pane,
      });
      return (height: number) => {
        pane = height;
      };
    }

    /** A closed search row under the toolbar, as a phone leaf has, with the offsets it measures once open: SHIFT = 151 + 52 = 203. Must precede the mount, which looks the row up in its constructor. */
    function addSearchRow(dom: ReturnType<typeof makeDOM>) {
      const searchRow = document.createElement('div');
      searchRow.classList.add('bases-search-row');
      dom.toolbar.after(searchRow);
      let height = 0;
      Object.defineProperty(searchRow, 'offsetTop', {
        configurable: true,
        value: 151,
      });
      Object.defineProperty(searchRow, 'offsetHeight', {
        configurable: true,
        get: () => height,
      });
      Object.defineProperty(searchRow, 'offsetParent', {
        configurable: true,
        value: dom.leafContent,
      });
      return {
        searchRow,
        setSearchRowHeight: (next: number): void => {
          height = next;
        },
      };
    }

    function mountLift(paneHeight = 600) {
      const dom = makeDOM();
      const setPaneHeight = stubLiftLayout(dom, paneHeight);
      const search = addSearchRow(dom);
      const register = vi.fn();
      const controller = createFullScreenController(
        dom.scrollEl,
        dom.containerEl,
        makePlugin(true),
        register,
        () => false
      ) as unknown as LiftInternals;
      return {
        ...dom,
        ...search,
        setPaneHeight,
        controller,
        unmount: register.mock.calls[0][0] as () => void,
      };
    }

    /** Deliver the recorded ResizeObserver callback for `target`, as the browser does after it resizes. */
    function deliverResize(target: Element): void {
      const observer = ResizeObserverStub.instances.find((o) =>
        o.targets.includes(target)
      )!;
      observer.callback([], observer);
    }

    /** Hide as onScroll does: the caller sets barsHidden, which hideBarsUI never touches. */
    function hideBars(controller: LiftInternals): void {
      controller.barsHidden = true;
      controller.hideBarsUI();
    }

    /** Show as onScroll does: the caller clears barsHidden, which showBarsUI never touches. */
    function showBars(controller: LiftInternals): void {
      controller.barsHidden = false;
      controller.showBarsUI();
    }

    /** Obsidian writes the soft keyboard's height on the document element at keyboardWillShow and keyboardWillHide. */
    function setKeyboardHeight(height: number): void {
      document.documentElement.style.setProperty(
        '--keyboard-height',
        `${height}px`
      );
    }

    const navbar = (): HTMLElement =>
      document.querySelector<HTMLElement>('.mobile-navbar')!;

    /** A root split masked by a stylesheet rule, so the controller caches a gradient for the show to restore inline. Unprefixed only: jsdom drops -webkit-mask-image. Must precede the mount, which reads the mask in its constructor. */
    function addMaskedRootSplit(): HTMLElement {
      const maskRule = document.createElement('style');
      maskRule.textContent =
        '.workspace-split.mod-root { mask-image: linear-gradient(rgb(0,0,0) 80%, transparent); }';
      const split = document.createElement('div');
      split.classList.add('workspace-split', 'mod-root');
      document.body.append(maskRule, split);
      return split;
    }

    beforeEach(() => {
      document.body.classList.add('is-phone', 'auto-full-screen');
      statusBar.show.mockClear();
      statusBar.hide.mockClear();
      // Fakes the idle settle's timer and the two frames afterTwoFrames waits for
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
      // The document element outlives the per-test DOM reset, which clears only the body
      document.documentElement.style.removeProperty('--keyboard-height');
    });

    it('should stay inactive while the leaf has no layout, and activate once it is resized', () => {
      const { leafContent, viewContent, setPaneHeight, unmount } = mountLift(0);
      expect(leafContent.classList.contains(LIFT)).toBe(false);
      expect(leafContent.style.getPropertyValue(PANE_VAR)).toBe('');

      setPaneHeight(600);
      const observer = ResizeObserverStub.instances.find((o) =>
        o.targets.includes(viewContent)
      )!;
      observer.callback([], observer);

      expect(leafContent.classList.contains(LIFT)).toBe(true);
      expect(leafContent.style.getPropertyValue(PANE_VAR)).toBe('600px');
      unmount();
    });

    it('should mount lifted with one cover, one shield and both measurements', () => {
      const { leafContent, unmount } = mountLift();

      expect(leafContent.classList.contains(MOUNTED)).toBe(true);
      expect(leafContent.classList.contains(LIFT)).toBe(true);
      expect(leafContent.querySelectorAll(COVER)).toHaveLength(1);
      expect(leafContent.querySelectorAll(SHIELD)).toHaveLength(1);
      expect(leafContent.style.getPropertyValue(SHIFT_VAR)).toBe('151px');
      expect(leafContent.style.getPropertyValue(PANE_VAR)).toBe('600px');
      unmount();
    });

    it('should add hidden and slide the navbar out on hide', () => {
      const { leafContent, controller, unmount } = mountLift();

      controller.hideBarsUI();

      expect(leafContent.classList.contains(HIDDEN)).toBe(true);
      // jsdom's navbar has no height, so the controller's 86px fallback applies
      expect(navbar().style.getPropertyValue('transform')).toBe(
        'translateY(86px)'
      );
      expect(navbar().style.getPropertyPriority('transform')).toBe('important');
      expect(navbar().style.getPropertyValue('opacity')).toBe('0');
      expect(navbar().style.getPropertyValue('pointer-events')).toBe('none');
      unmount();
    });

    it('should keep focus on a focused card in the view when hiding', () => {
      const { containerEl, controller, unmount } = mountLift();
      // jsdom focuses a div only when it has a tabIndex
      const card = document.createElement('div');
      card.tabIndex = 0;
      containerEl.appendChild(card);
      card.focus();

      controller.hideBarsUI();

      expect(document.activeElement).toBe(card);
      unmount();
    });

    it.each(['toolbar', 'searchRow'] as const)(
      'should blur a focused input in the %s when hiding',
      (bar) => {
        const lift = mountLift();
        const input = document.createElement('input');
        lift[bar].appendChild(input);
        input.focus();
        expect(document.activeElement).toBe(input);

        lift.controller.hideBarsUI();

        expect(document.activeElement).not.toBe(input);
        lift.unmount();
      }
    );

    it('should drop hidden and arm the idle settle on show', () => {
      const { leafContent, controller, unmount } = mountLift();

      controller.hideBarsUI();
      controller.showBarsUI();

      expect(leafContent.classList.contains(HIDDEN)).toBe(false);
      expect(typeof controller.pendingLayout).toBe('function');
      expect(navbar().style.getPropertyValue('transform')).toBe('');
      unmount();
    });

    it('should clear the inline mask and leave the classes as they were when the idle settle runs, with no scroll after the reveal', () => {
      const split = addMaskedRootSplit();
      const { leafContent, controller, unmount } = mountLift();

      controller.hideBarsUI();
      controller.showBarsUI();
      expect(split.style.getPropertyValue('mask-image')).not.toBe('');
      const classesBeforeSettle = leafContent.className;
      vi.advanceTimersByTime(IDLE_MS);

      expect(split.style.getPropertyValue('mask-image')).toBe('');
      expect(leafContent.className).toBe(classesBeforeSettle);
      expect(controller.pendingLayout).toBeNull();
      unmount();
    });

    it('should write the new SHIFT at once and leave scrollTop alone when the search row opens while the bars show', () => {
      const { leafContent, scrollEl, searchRow, setSearchRowHeight, unmount } =
        mountLift();
      scrollEl.scrollTop = 1000;

      setSearchRowHeight(52);
      deliverResize(searchRow);

      expect(leafContent.style.getPropertyValue(SHIFT_VAR)).toBe('203px');
      expect(scrollEl.scrollTop).toBe(1000);
      unmount();
    });

    it('should write the new SHIFT at once with transitions off, and leave scrollTop alone through the next show and settle, when the search row closes while the bars are hidden', () => {
      const {
        leafContent,
        scrollEl,
        searchRow,
        controller,
        setSearchRowHeight,
        unmount,
      } = mountLift();
      setSearchRowHeight(52);
      deliverResize(searchRow);
      scrollEl.scrollTop = 1000;
      // The hide drops -instant, so the class below comes from the close's own SHIFT write
      hideBars(controller);

      setSearchRowHeight(0);
      deliverResize(searchRow);

      expect(leafContent.style.getPropertyValue(SHIFT_VAR)).toBe('151px');
      expect(leafContent.classList.contains(INSTANT)).toBe(true);
      expect(scrollEl.scrollTop).toBe(1000);

      showBars(controller);
      vi.advanceTimersByTime(IDLE_MS);
      expect(leafContent.style.getPropertyValue(SHIFT_VAR)).toBe('151px');
      expect(scrollEl.scrollTop).toBe(1000);
      unmount();
    });

    it('should hold PANE through a resize that shrinks the leaf while the keyboard is up', () => {
      const { leafContent, viewContent, setPaneHeight, unmount } =
        mountLift(844);

      setKeyboardHeight(328);
      setPaneHeight(516);
      deliverResize(viewContent);

      expect(leafContent.style.getPropertyValue(PANE_VAR)).toBe('844px');
      unmount();
    });

    it('should write PANE as usual once the keyboard is down and the leaf has grown back', () => {
      const { leafContent, viewContent, setPaneHeight, unmount } =
        mountLift(844);
      setKeyboardHeight(328);
      setPaneHeight(516);
      deliverResize(viewContent);

      setKeyboardHeight(0);
      setPaneHeight(844);
      deliverResize(viewContent);
      expect(leafContent.style.getPropertyValue(PANE_VAR)).toBe('844px');

      // The grown-back height equals the held one, so a later resize is what shows the hold released
      setPaneHeight(390);
      deliverResize(viewContent);
      expect(leafContent.style.getPropertyValue(PANE_VAR)).toBe('390px');
      unmount();
    });

    it('should stay inactive while the keyboard is up at mount, and activate once it closes', () => {
      setKeyboardHeight(328);
      const { leafContent, viewContent, setPaneHeight, unmount } =
        mountLift(516);
      expect(leafContent.classList.contains(LIFT)).toBe(false);
      expect(leafContent.style.getPropertyValue(PANE_VAR)).toBe('');

      setKeyboardHeight(0);
      setPaneHeight(844);
      deliverResize(viewContent);

      expect(leafContent.classList.contains(LIFT)).toBe(true);
      expect(leafContent.style.getPropertyValue(PANE_VAR)).toBe('844px');
      unmount();
    });

    it('should share one cover and shield across views in a leaf, and leave the survivor lifted', () => {
      const first = mountLift();
      const nextContainerEl = document.createElement('div');
      first.scrollEl.appendChild(nextContainerEl);
      const registerNext = vi.fn();
      createFullScreenController(
        first.scrollEl,
        nextContainerEl,
        makePlugin(true),
        registerNext,
        () => false
      );

      expect(first.leafContent.querySelectorAll(COVER)).toHaveLength(1);
      expect(first.leafContent.querySelectorAll(SHIELD)).toHaveLength(1);

      first.controller.hideBarsUI();
      first.unmount();

      const leafClasses = first.leafContent.classList;
      expect(leafClasses.contains(LIFT)).toBe(true);
      expect(leafClasses.contains(HIDDEN)).toBe(false);
      expect(first.leafContent.querySelectorAll(COVER)).toHaveLength(1);
      expect(first.leafContent.querySelectorAll(SHIELD)).toHaveLength(1);
      expect(first.leafContent.style.getPropertyValue(SHIFT_VAR)).toBe('151px');

      (registerNext.mock.calls[0][0] as () => void)();
    });

    it('should remove the classes, measurements and elements on the last unmount', () => {
      const { leafContent, unmount } = mountLift();

      unmount();

      expect(leafContent.classList.contains(LIFT)).toBe(false);
      expect(leafContent.classList.contains(MOUNTED)).toBe(false);
      expect(leafContent.querySelectorAll(COVER)).toHaveLength(0);
      expect(leafContent.querySelectorAll(SHIELD)).toHaveLength(0);
      expect(leafContent.style.getPropertyValue(SHIFT_VAR)).toBe('');
      expect(leafContent.style.getPropertyValue(PANE_VAR)).toBe('');
    });

    it('should hide the status bar bare and show it with a fade, as native does', () => {
      const { controller, unmount } = mountLift();

      controller.hideBarsUI();
      expect(statusBar.hide).toHaveBeenCalledOnce();
      expect(statusBar.hide).toHaveBeenCalledWith();

      controller.showBarsUI();
      expect(statusBar.show).toHaveBeenCalledOnce();
      expect(statusBar.show).toHaveBeenCalledWith({ animation: 'FADE' });
      unmount();
    });

    it('should add none of the lift classes or elements on Android', () => {
      document.body.classList.add('is-android');
      const { leafContent, unmount } = mountLift();

      expect(leafContent.classList.contains(LIFT)).toBe(false);
      expect(leafContent.querySelectorAll(COVER)).toHaveLength(0);
      expect(leafContent.querySelectorAll(SHIELD)).toHaveLength(0);
      expect(leafContent.style.getPropertyValue(SHIFT_VAR)).toBe('');
      unmount();
    });

    describe('Android view header and idle settle', () => {
      const OPAQUE = 'dynamic-views-header-opaque';
      /** FULL_SCREEN_SCROLL_IDLE_ANDROID_MS — the Android idle settle delay */
      const ANDROID_IDLE_MS = 500;
      let animateRecorder: AnimateRecorder;

      const viewHeader = (): HTMLElement =>
        document.querySelector<HTMLElement>('.view-header')!;

      /** Android: mount, hide the bars, then bring them back, running the frame each toggle does its work in. */
      function mountAndroidShownAgain() {
        document.body.classList.add('is-android');
        const android = mountLift();
        hideBars(android.controller);
        vi.advanceTimersToNextFrame();
        showBars(android.controller);
        vi.advanceTimersToNextFrame();
        return android;
      }

      beforeEach(() => {
        // jsdom has no Web Animations API, and the Android toggles slide the bars through Element.animate
        animateRecorder = installAnimateRecorder();
      });

      afterEach(() => {
        animateRecorder.restore();
      });

      it('should leave the view header opaque once the bars come back after a hide on Android', () => {
        const { unmount } = mountAndroidShownAgain();

        expect(viewHeader().classList.contains(OPAQUE)).toBe(true);
        unmount();
      });

      it('should drop the opaque view header when the next hide settles on Android', () => {
        const { controller, scrollEl, unmount } = mountAndroidShownAgain();
        expect(viewHeader().classList.contains(OPAQUE)).toBe(true);
        // Mid-view, where a scroll-driven hide happens
        scrollEl.scrollTop = 1000;

        hideBars(controller);
        vi.advanceTimersToNextFrame();
        vi.advanceTimersByTime(ANDROID_IDLE_MS);

        expect(viewHeader().classList.contains(OPAQUE)).toBe(false);
        unmount();
      });

      // onScroll arms the settle before the hide runs in the same event, so the hide must arm its own
      it('should settle an Android hide that no scroll event follows', () => {
        document.body.classList.add('is-android');
        const { scrollEl, unmount } = mountLift();

        // One scroll far enough down hides the bars, and nothing scrolls after it
        scrollEl.scrollTop = 1000;
        scrollEl.dispatchEvent(new Event('scroll'));
        vi.advanceTimersToNextFrame();
        vi.advanceTimersByTime(ANDROID_IDLE_MS);

        expect(
          viewHeader().classList.contains('dynamic-views-tap-shield')
        ).toBe(true);
        unmount();
      });

      it('should settle an Android reveal that no scroll event follows', () => {
        const { unmount } = mountAndroidShownAgain();
        expect(viewHeader().classList.contains(OPAQUE)).toBe(true);

        // A tap reveal at the top: its own settle resolves the spacer, which clears the header
        vi.advanceTimersByTime(ANDROID_IDLE_MS);

        expect(viewHeader().classList.contains(OPAQUE)).toBe(false);
        unmount();
      });

      it('should drop the opaque view header on unmount on Android', () => {
        const { unmount } = mountAndroidShownAgain();
        expect(viewHeader().classList.contains(OPAQUE)).toBe(true);

        unmount();

        expect(viewHeader().classList.contains(OPAQUE)).toBe(false);
      });

      it('should never make the view header opaque on iOS', () => {
        const { controller, unmount } = mountLift();

        hideBars(controller);
        expect(viewHeader().classList.contains(OPAQUE)).toBe(false);

        showBars(controller);
        vi.advanceTimersByTime(IDLE_MS);
        expect(viewHeader().classList.contains(OPAQUE)).toBe(false);
        unmount();
      });
    });
  });
});
