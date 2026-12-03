import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
// Ahead of the controller: the fixtures install the StatusBar stub it captures when its module loads
import {
  statusBar,
  mobileNavigation,
  makeDOM,
  makePlugin,
  stubLiftLayout,
  addSearchRow,
  addMaskedRootSplit,
  deliverResize,
  setKeyboardHeight,
  scrollListTo,
  mousedown,
} from '../../helpers/full-screen-fixtures';
import { createFullScreenController } from '../../../src/bases/full-screen';
import {
  installAnimateRecorder,
  type AnimateRecorder,
} from '../../helpers/viewer-fixtures';
import { StubResizeObserver } from '../../helpers/resize-observer';

describe('createFullScreenController', () => {
  beforeEach(() => {
    // Clear DOM and body classes between tests
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    document.body.className = '';
    // Every mount without is-android takes the iOS path, which observes .view-content
    StubResizeObserver.instances = [];
    vi.stubGlobal('ResizeObserver', StubResizeObserver);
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
      register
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
      register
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
      register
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
      register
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
      register
    );
    expect(result).not.toBeNull();
    expect(
      containerEl.classList.contains('dynamic-views-full-screen-enabled')
    ).toBe(true);

    vi.restoreAllMocks();
  });

  it('should put full-screen-active on leafContent, not body, at the first hide and not before (Android)', () => {
    vi.useFakeTimers();
    // jsdom has no Web Animations API, and the hide slides the bars through Element.animate
    const animateRecorder = installAnimateRecorder();
    document.body.classList.add('is-android', 'is-phone', 'auto-full-screen');
    const { scrollEl, containerEl, leafContent } = makeDOM();
    scrollEl.scrollTop = 1000;
    const bodySpy = vi.spyOn(document.body.classList, 'add');
    const leafSpy = vi.spyOn(leafContent.classList, 'add');
    const register = vi.fn<(cleanup: () => void) => void>();

    createFullScreenController(
      scrollEl,
      containerEl,
      makePlugin(true),
      register
    );
    expect(leafSpy).not.toHaveBeenCalledWith('full-screen-active');

    scrollListTo(scrollEl, 1031);
    vi.advanceTimersToNextFrame();

    expect(leafSpy).toHaveBeenCalledWith('full-screen-active');
    expect(bodySpy).not.toHaveBeenCalledWith('full-screen-active');
    register.mock.calls[0][0]();
    animateRecorder.restore();
    vi.useRealTimers();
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
      register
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
        register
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
        registerFirst
      );
      createFullScreenController(
        scrollEl,
        nextContainerEl,
        makePlugin(true),
        registerNext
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
        vi.fn()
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
    /** The controller's 2000ms iOS idle delay, after which a pending settle runs. */
    const IDLE_MS = 2000;
    /** The controller ignores every scroll step within 300ms of a toggle. */
    const COOLDOWN_MS = 300;
    /** An iOS toggle needs its direction held this long, so the hide and show drivers space their steps by it. */
    const HOLD_MS = 80;
    /** Past SHIFT with the search row open (203), the lowest list position iOS hides from, and clear of the 50px top zone. */
    const MID_LIST = 1000;
    /** A fixed clock, so the controller's toggle times line up with the drivers' waits on every run. */
    const START_TIME = new Date('2026-01-05T09:00:00Z');

    function mountLift(paneHeight = 600) {
      const dom = makeDOM();
      const setPaneHeight = stubLiftLayout(dom, paneHeight);
      const search = addSearchRow(dom);
      // Set before the mount, which takes it as the list's starting position without a scroll step
      dom.scrollEl.scrollTop = MID_LIST;
      const register = vi.fn<(cleanup: () => void) => void>();
      createFullScreenController(
        dom.scrollEl,
        dom.containerEl,
        makePlugin(true),
        register
      );
      return {
        ...dom,
        ...search,
        setPaneHeight,
        unmount: register.mock.calls[0][0],
      };
    }

    /** Hides as a drag down does: once any earlier toggle's cooldown is over, two steps totaling 31px, one past the hide threshold, the second a hold after the first. */
    function hideBars(scrollEl: HTMLElement): void {
      vi.advanceTimersByTime(COOLDOWN_MS);
      scrollListTo(scrollEl, scrollEl.scrollTop + 16);
      vi.advanceTimersByTime(HOLD_MS);
      scrollListTo(scrollEl, scrollEl.scrollTop + 15);
    }

    /** Shows as a drag up does: once the hide's cooldown is over, two steps totaling 21px, one past the show threshold, the second a hold after the first. */
    function showBars(scrollEl: HTMLElement): void {
      vi.advanceTimersByTime(COOLDOWN_MS);
      scrollListTo(scrollEl, scrollEl.scrollTop - 11);
      vi.advanceTimersByTime(HOLD_MS);
      scrollListTo(scrollEl, scrollEl.scrollTop - 10);
    }

    const navbar = (): HTMLElement =>
      document.querySelector<HTMLElement>('.mobile-navbar')!;

    beforeEach(() => {
      document.body.classList.add('is-phone', 'auto-full-screen');
      statusBar.show.mockClear();
      statusBar.hide.mockClear();
      mobileNavigation.hideNavigation.mockClear();
      mobileNavigation.restoreNavigation.mockClear();
      // Fakes the idle settle's timer, the two frames afterTwoFrames waits for, and the clock the scroll rules read
      vi.useFakeTimers();
      vi.setSystemTime(START_TIME);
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
      deliverResize(viewContent);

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
      const { leafContent, scrollEl, unmount } = mountLift();

      hideBars(scrollEl);

      expect(leafContent.classList.contains(HIDDEN)).toBe(true);
      // `translate`, the property Obsidian's navbar transition animates; the distance resolves from Obsidian's navbar variables, live
      expect(navbar().style.getPropertyValue('translate')).toBe(
        '0 calc(var(--navbar-height, 52px) + var(--navbar-bottom-offset, 0px))'
      );
      expect(navbar().style.getPropertyPriority('translate')).toBe('important');
      expect(navbar().style.getPropertyValue('transform')).toBe('');
      expect(navbar().style.getPropertyValue('opacity')).toBe('0');
      expect(navbar().style.getPropertyValue('pointer-events')).toBe('none');
      unmount();
    });

    it('should keep focus on a focused card in the view when hiding', () => {
      const { containerEl, scrollEl, unmount } = mountLift();
      // jsdom focuses a div only when it has a tabIndex
      const card = document.createElement('div');
      card.tabIndex = 0;
      containerEl.appendChild(card);
      card.focus();

      hideBars(scrollEl);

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

        hideBars(lift.scrollEl);

        expect(document.activeElement).not.toBe(input);
        lift.unmount();
      }
    );

    it('should drop hidden and arm the idle settle on show', () => {
      const split = addMaskedRootSplit();
      const { leafContent, scrollEl, unmount } = mountLift();

      hideBars(scrollEl);
      showBars(scrollEl);

      expect(leafContent.classList.contains(HIDDEN)).toBe(false);
      expect(navbar().style.getPropertyValue('translate')).toBe('');
      // The settle armed by the show is what clears the mask it restored, IDLE_MS after it
      vi.advanceTimersByTime(IDLE_MS - 1);
      expect(split.style.getPropertyValue('mask-image')).not.toBe('');
      vi.advanceTimersByTime(1);
      expect(split.style.getPropertyValue('mask-image')).toBe('');
      unmount();
    });

    it('should clear the inline mask and leave the classes as they were when the idle settle runs, with no scroll after the reveal', () => {
      const split = addMaskedRootSplit();
      const { leafContent, scrollEl, unmount } = mountLift();

      hideBars(scrollEl);
      showBars(scrollEl);
      expect(split.style.getPropertyValue('mask-image')).not.toBe('');
      const classesBeforeSettle = leafContent.className;
      vi.advanceTimersByTime(IDLE_MS);

      expect(split.style.getPropertyValue('mask-image')).toBe('');
      expect(leafContent.className).toBe(classesBeforeSettle);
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
      const { leafContent, scrollEl, searchRow, setSearchRowHeight, unmount } =
        mountLift();
      setSearchRowHeight(52);
      deliverResize(searchRow);
      // The hide drops -instant, so the class below comes from the close's own SHIFT write
      hideBars(scrollEl);
      const hiddenTop = scrollEl.scrollTop;

      setSearchRowHeight(0);
      deliverResize(searchRow);

      expect(leafContent.style.getPropertyValue(SHIFT_VAR)).toBe('151px');
      expect(leafContent.classList.contains(INSTANT)).toBe(true);
      expect(scrollEl.scrollTop).toBe(hiddenTop);

      showBars(scrollEl);
      const shownTop = scrollEl.scrollTop;
      vi.advanceTimersByTime(IDLE_MS);
      expect(leafContent.style.getPropertyValue(SHIFT_VAR)).toBe('151px');
      expect(scrollEl.scrollTop).toBe(shownTop);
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
      // Hidden before the next view mounts: both views read the one scroller, so a drag after would hide both
      hideBars(first.scrollEl);
      const nextContainerEl = document.createElement('div');
      first.scrollEl.appendChild(nextContainerEl);
      const registerNext = vi.fn();
      createFullScreenController(
        first.scrollEl,
        nextContainerEl,
        makePlugin(true),
        registerNext
      );

      expect(first.leafContent.querySelectorAll(COVER)).toHaveLength(1);
      expect(first.leafContent.querySelectorAll(SHIELD)).toHaveLength(1);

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
      const { scrollEl, unmount } = mountLift();

      hideBars(scrollEl);
      expect(statusBar.hide).toHaveBeenCalledOnce();
      expect(statusBar.hide).toHaveBeenCalledWith();

      showBars(scrollEl);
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
      /** The controller's 500ms Android idle delay, after which a pending settle runs. */
      const ANDROID_IDLE_MS = 500;
      let animateRecorder: AnimateRecorder;

      const viewHeader = (): HTMLElement =>
        document.querySelector<HTMLElement>('.view-header')!;

      /** Android: mount, hide the bars, then bring them back, running the frame each toggle does its work in. */
      function mountAndroidShownAgain() {
        document.body.classList.add('is-android');
        const android = mountLift();
        hideBars(android.scrollEl);
        vi.advanceTimersToNextFrame();
        showBars(android.scrollEl);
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
        const { scrollEl, unmount } = mountAndroidShownAgain();
        expect(viewHeader().classList.contains(OPAQUE)).toBe(true);

        hideBars(scrollEl);
        vi.advanceTimersToNextFrame();
        vi.advanceTimersByTime(ANDROID_IDLE_MS);

        expect(viewHeader().classList.contains(OPAQUE)).toBe(false);
        unmount();
      });

      // onScroll arms the settle before the hide runs in the same event, so the hide must arm its own
      it('should settle an Android hide that no scroll event follows', () => {
        document.body.classList.add('is-android');
        const { scrollEl, unmount } = mountLift();

        // The drag's last step hides the bars, and nothing scrolls after it
        hideBars(scrollEl);
        vi.advanceTimersToNextFrame();
        vi.advanceTimersByTime(ANDROID_IDLE_MS);

        expect(
          viewHeader().classList.contains('dynamic-views-tap-shield')
        ).toBe(true);
        unmount();
      });

      it('should settle an Android reveal that no scroll event follows', () => {
        document.body.classList.add('is-android');
        const { scrollEl, containerEl, unmount } = mountLift();
        hideBars(scrollEl);
        vi.advanceTimersToNextFrame();
        // Inside the hide's cooldown, which tracks the move to the top without toggling, so the press below is what reveals
        scrollListTo(scrollEl, 0);
        mousedown(containerEl);
        vi.advanceTimersToNextFrame();
        expect(viewHeader().classList.contains(OPAQUE)).toBe(true);

        // A press reveal at the top: its own settle resolves the spacer, which clears the header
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
        const { scrollEl, unmount } = mountLift();

        hideBars(scrollEl);
        expect(viewHeader().classList.contains(OPAQUE)).toBe(false);

        showBars(scrollEl);
        vi.advanceTimersByTime(IDLE_MS);
        expect(viewHeader().classList.contains(OPAQUE)).toBe(false);
        unmount();
      });
    });
  });
});
