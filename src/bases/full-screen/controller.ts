/**
 * Phone full screen for one card view: hides the view header, toolbar, search row, navbar and the bars outside the page as the list scrolls down and brings them back as it scrolls up or on any press. Owns the scroll rules, the idle settle, the band tap, resize handling and the leaf's comings and goings; the platform backend moves the bars.
 */

import type { Workspace, WorkspaceLeaf } from 'obsidian';
import {
  isImageViewerOpenPress,
  isImageViewerPress,
} from '../../core/image-viewer';
import { getOwnerWindow, type OwnerWindow } from '../../utils/owner-window';
import { AndroidBars } from './android-bars';
import {
  ENABLED_CLASS,
  setInline,
  type BarsBackend,
  type BarsHost,
  type LeafElements,
} from './backend';
import { createBandTap, type BandTap } from './band-tap';
import { IosLift } from './ios-lift';
import { createScrollRules, type ScrollRules } from './scroll-rules';
import { createSettleSlot, type SettleSlot } from './settle-slot';
import {
  HIDDEN_NAV_CLASS,
  createRootMask,
  createSystemBars,
  isKeyboardUp,
  type MobileNavigation,
} from './system-chrome';
import { RESIZE, SCROLL_PAST_END_FRACTION, SETTLE } from './tuning';

const SCROLL_PAST_END_VAR = '--dynamic-views-scroll-past-end';
// On the container while Interact to show details is off (shared-renderer.ts), when a tap on a poster shows no details
const POSTER_STATIC_CLASS = 'poster-static';
const POSTER_DETAILS_SELECTOR = '.image-format-poster.has-poster';

export type FullScreenWorkspace = Pick<
  Workspace,
  'on' | 'offref' | 'leftSplit' | 'rightSplit'
>;

export interface FullScreenElements {
  scrollEl: HTMLElement;
  container: HTMLElement;
  viewContent: HTMLElement;
  navbar: HTMLElement;
}

export class FullScreenController {
  private readonly parts: LeafElements;
  private readonly workspace: FullScreenWorkspace;
  private readonly isAndroid: boolean;
  private readonly rules: ScrollRules = createScrollRules();
  private readonly settle: SettleSlot;
  private readonly bandTap: BandTap;
  private readonly host: BarsHost;
  private readonly backend: BarsBackend;
  private mounted = false;
  private hidden = false;
  // From a resize until its settled pass: the safe area variables are still moving, so no step toggles
  private resizeSettling = false;
  private resizeSettleTimer: number | null = null;
  private resizeRecheckTimer: number | null = null;
  // The window the resize listener went on, so it comes off the same one
  private resizeWin: OwnerWindow | null = null;
  private searchRowObserver: ResizeObserver | null = null;
  // Only while this view holds Obsidian's navigation
  private navigationObserver: MutationObserver | null = null;
  // Only while hidden
  private drawerObserver: MutationObserver | null = null;
  private leafChangeRef: ReturnType<FullScreenWorkspace['on']> | null = null;
  // Compared before each write: the variable sits on the container, so a write restyles every card under it
  private writtenScrollPastEnd = '';

  constructor(
    elements: FullScreenElements,
    workspace: FullScreenWorkspace,
    navigation: MobileNavigation | null
  ) {
    const { scrollEl, container, viewContent, navbar } = elements;
    const doc = scrollEl.ownerDocument;
    const leafContent = viewContent.parentElement!;
    this.parts = {
      win: getOwnerWindow(scrollEl),
      doc,
      leafContent,
      viewHeader: leafContent.querySelector<HTMLElement>('.view-header'),
      viewContent,
      toolbar: leafContent.querySelector<HTMLElement>('.bases-header'),
      searchRow: leafContent.querySelector<HTMLElement>('.bases-search-row'),
      scrollEl,
      container,
      navbar,
    };
    this.workspace = workspace;
    this.isAndroid = doc.body.classList.contains('is-android');
    this.settle = createSettleSlot(
      this.isAndroid ? SETTLE.androidIdleMs : SETTLE.iosIdleMs
    );
    this.bandTap = createBandTap({
      isHidden: () => this.hidden,
      reveal: () => this.requestShow(),
    });
    this.host = {
      settle: this.settle,
      bandTap: this.bandTap,
      rules: this.rules,
      mask: createRootMask(doc),
      systemBars: createSystemBars({
        doc,
        win: this.parts.win,
        navigation,
        isHidden: () => this.hidden,
        // Only once the navigation is held: the navigation hide runs two frames after the hide, and a show ahead of it drops it
        onNavigationHeld: () => this.observeNavigation(),
      }),
      isHidden: () => this.hidden,
      isResizeSettling: () => this.resizeSettling,
      requestShow: () => this.requestShow(),
      setScrollPastEnd: (scrollerHeight) =>
        this.setScrollPastEnd(scrollerHeight),
      isActiveHider: false,
    };
    this.backend = this.isAndroid
      ? new AndroidBars(this.parts, this.host)
      : new IosLift(this.parts, this.host);
  }

  /** Idempotent. Needs Obsidian's own Full screen setting, whose fixed header and navbar the hide slides away. */
  mount(): void {
    if (this.mounted) return;
    const {
      doc,
      container,
      leafContent,
      scrollEl,
      searchRow,
      viewHeader,
      win,
    } = this.parts;
    if (!doc.body.classList.contains('auto-full-screen')) return;

    this.mounted = true;
    container.classList.add(ENABLED_CLASS);
    this.backend.mount();

    this.hidden = false;
    this.resizeSettling = false;
    this.host.isActiveHider = false;
    this.rules.syncTop(scrollEl.scrollTop);
    this.rules.resetRun();

    scrollEl.addEventListener('scroll', this.onScroll, { passive: true });
    // A touch starts a new run. Toggles never wait on a finger being down: WebKit sends no touch events for a flick that catches a running fling
    scrollEl.addEventListener('touchstart', this.onTouchStart, {
      passive: true,
    });
    // Capture, so a press still reveals where a child stops its propagation; the press goes on to do whatever it does
    leafContent.addEventListener('mousedown', this.onPress, { capture: true });
    this.resizeWin = win;
    win.addEventListener('resize', this.onResize);
    if (viewHeader) {
      // Non-passive: the band tap calls preventDefault, which also keeps the tap's mousedown from following
      viewHeader.addEventListener('touchend', this.bandTap.onTouchEnd);
      viewHeader.addEventListener('drop', this.onHeaderDrop);
    }
    if (searchRow && !this.searchRowObserver) {
      this.searchRowObserver = new win.ResizeObserver(() =>
        this.backend.onSearchRowResize()
      );
      this.searchRowObserver.observe(searchRow);
    }
    this.leafChangeRef = this.workspace.on(
      'active-leaf-change',
      this.onActiveLeafChange
    );
  }

  /** Takes the list's position as the last step's, unjudged: for a position the view writes itself, such as a render's scroll restore. measured on Android: a switch to Grid from another view type restored the list 9,500px down a frame after mount, which read as a run down and hid the bars. */
  noteViewScroll(): void {
    if (this.mounted) this.rules.syncTop(this.parts.scrollEl.scrollTop);
  }

  /** Idempotent. */
  unmount(): void {
    if (!this.mounted) return;
    this.mounted = false;
    const { container, leafContent, scrollEl, viewHeader } = this.parts;

    scrollEl.removeEventListener('scroll', this.onScroll);
    scrollEl.removeEventListener('touchstart', this.onTouchStart);
    leafContent.removeEventListener('mousedown', this.onPress, {
      capture: true,
    });
    this.resizeWin?.removeEventListener('resize', this.onResize);
    this.resizeWin = null;
    if (viewHeader) {
      viewHeader.removeEventListener('touchend', this.bandTap.onTouchEnd);
      viewHeader.removeEventListener('drop', this.onHeaderDrop);
    }
    this.searchRowObserver?.disconnect();
    this.searchRowObserver = null;
    if (this.leafChangeRef) this.workspace.offref(this.leafChangeRef);
    this.leafChangeRef = null;
    this.bandTap.cancel();
    this.clearResizeTimers();
    this.stopObservingNavigation();
    this.stopObservingDrawers();

    // Ahead of the backend, whose leaf-shared state goes only once no container in the leaf carries the class
    container.classList.remove(ENABLED_CLASS);
    // The mask and leaf state are given back only by the view that took them: with the bars shown, they belong to whoever hid them, such as another view
    this.backend.unmount(this.host.isActiveHider);
    // Whether or not this view is the hider: the system bars give back only what its own hide took, and a show's restore still waiting for its frames must not outlive the view
    this.host.systemBars.release();
    this.host.isActiveHider = false;
    this.settle.clear();
    container.style.removeProperty(SCROLL_PAST_END_VAR);
    this.writtenScrollPastEnd = '';
    this.hidden = false;
    this.resizeSettling = false;
  }

  private setScrollPastEnd(scrollerHeight: number): void {
    const value = `${Math.round(scrollerHeight * SCROLL_PAST_END_FRACTION)}px`;
    if (value === this.writtenScrollPastEnd) return;
    setInline(this.parts.container, SCROLL_PAST_END_VAR, value);
    this.writtenScrollPastEnd = value;
  }

  private readonly onScroll = (): void => {
    const { container, scrollEl, win } = this.parts;
    if (!container.isConnected || this.backend.blocksScroll) return;
    const now = Date.now();
    const top = scrollEl.scrollTop;
    if (this.resizeSettling) {
      // Tracked, so the first step after the resize settles does not jump
      this.rules.syncTop(top);
      return;
    }
    const { action, delta } = this.rules.step({
      top,
      now,
      hidden: this.hidden,
      isAndroid: this.isAndroid,
      hideFloor: this.backend.hideFloor(),
      keyboardUp: () => isKeyboardUp(win),
    });
    this.bandTap.noteScrollStep(delta, now);
    this.settle.rearm();
    this.backend.onScrollStep(top);
    if (action === 'hide') this.hide(now);
    else if (action === 'show') this.show(now);
  };

  private hide(now: number): void {
    this.hidden = true;
    this.rules.noteToggle(now);
    this.host.isActiveHider = true;
    this.blurFocusInBars();
    this.host.mask.capture();
    this.host.systemBars.hide();
    this.backend.hide();
    this.observeDrawers();
  }

  private show(now: number): void {
    this.hidden = false;
    this.rules.noteToggle(now);
    this.stopObservingNavigation();
    this.stopObservingDrawers();
    this.backend.show();
  }

  /** Follows Obsidian bringing its navigation back on its own (measured: any `mousedown` outside the leaf), which would leave the native bars over a still-hidden title and toolbar. */
  private observeNavigation(): void {
    if (this.navigationObserver) return;
    const { doc, win } = this.parts;
    this.navigationObserver = new win.MutationObserver(() => {
      if (this.hidden && !doc.body.classList.contains(HIDDEN_NAV_CLASS))
        this.requestShow();
    });
    this.navigationObserver.observe(doc.body, {
      attributes: true,
      attributeFilter: ['class'],
    });
    doc.addEventListener('mousedown', this.onDocumentPress);
  }

  private stopObservingNavigation(): void {
    if (!this.navigationObserver) return;
    this.navigationObserver.disconnect();
    this.navigationObserver = null;
    this.parts.doc.removeEventListener('mousedown', this.onDocumentPress);
  }

  /** Brings the bars back as a sidebar drawer opens over the hidden view, by a swipe, a command or a button alike. measured: no workspace event marks a drawer opening, and the drawer's inline style changes as it shows, so its public `collapsed` is read then. With Native interface on, Obsidian also restores its navigation as a drawer opens, which the navigation observer follows. */
  private observeDrawers(): void {
    if (this.drawerObserver) return;
    const drawers = this.parts.doc.querySelectorAll('.workspace-drawer');
    if (drawers.length === 0) return;
    this.drawerObserver = new this.parts.win.MutationObserver(() => {
      const { leftSplit, rightSplit } = this.workspace;
      if (this.hidden && (!leftSplit.collapsed || !rightSplit.collapsed))
        this.requestShow();
    });
    for (const drawer of drawers)
      this.drawerObserver.observe(drawer, {
        attributes: true,
        attributeFilter: ['style'],
      });
  }

  private stopObservingDrawers(): void {
    this.drawerObserver?.disconnect();
    this.drawerObserver = null;
  }

  private requestShow(): void {
    this.show(Date.now());
  }

  /** Dismisses the soft keyboard of a search input the hide takes off screen; a focused card in the view keeps its focus. */
  private blurFocusInBars(): void {
    const { doc, searchRow, toolbar, viewHeader } = this.parts;
    const active = doc.activeElement;
    if (
      active instanceof HTMLElement &&
      (viewHeader?.contains(active) ||
        toolbar?.contains(active) ||
        searchRow?.contains(active))
    )
      active.blur();
  }

  /** Any press brings the bars back, save one that opens the image viewer or presses a poster that shows its details on tap. measured: Obsidian's own come back on any mousedown, and on Android a tap that stops a fling fires none, so such a tap leaves the bars hidden in both. */
  private readonly onPress = (e: MouseEvent): void => {
    // A tap that opens the image viewer leaves the bars hidden: the viewer covers them at once, and its close returns to the hidden view
    if (
      this.hidden &&
      !isImageViewerOpenPress(e) &&
      !this.isPosterDetailsPress(e)
    )
      this.requestShow();
  };

  /** A tap on a poster that shows its details on tap shows or hides them, so it goes straight to the card rather than first bringing the bars back. */
  private isPosterDetailsPress(e: MouseEvent): boolean {
    return (
      !this.parts.container.classList.contains(POSTER_STATIC_CLASS) &&
      e.target instanceof Element &&
      e.target.closest(POSTER_DETAILS_SELECTOR) !== null
    );
  }

  /** Keeps Obsidian's navigation hidden through the image viewer and a poster's details: the tap that opens the image viewer from this leaf and every press on it, its closing one included, so its close returns to the hidden view, and a tap on a poster in this leaf that shows its details on tap. Stopped at the document, so every element and document listener still sees the press and only the window's miss it. measured: Obsidian restores its navigation on any window mousedown, which showed the native bars for the frames before the image viewer took them away, and brought every bar back on the image viewer's close. */
  private readonly onDocumentPress = (e: MouseEvent): void => {
    if (!this.hidden) return;
    const inLeaf = this.parts.leafContent.contains(e.target as Node);
    if (
      (inLeaf && (isImageViewerOpenPress(e) || this.isPosterDetailsPress(e))) ||
      isImageViewerPress(e)
    )
      e.stopPropagation();
  };

  /** Leaving while hidden gives the bars back. measured: Obsidian's own come back on a tab change; by then the departed leaf is display: none and reads every size as 0, so the bars come back at once with no frame. A touch in a sidebar drawer makes the drawer's leaf active while this one stays on screen, so they come back the usual way. */
  private readonly onActiveLeafChange = (leaf: WorkspaceLeaf | null): void => {
    if (!leaf) return;
    if (leaf.view.containerEl === this.parts.leafContent) {
      // The position the last step saw is stale: measured, on Android a return restores scrollTop with no scroll event, and the view's own scroll restore may move the list after it
      this.rules.resyncOnNextStep();
      this.backend.returnToLeaf();
      return;
    }
    if (!this.hidden) return;
    if (this.parts.leafContent.offsetParent !== null) {
      this.requestShow();
      return;
    }
    this.hidden = false;
    this.rules.noteToggle(Date.now());
    this.stopObservingNavigation();
    this.stopObservingDrawers();
    this.backend.leaveHidden();
  };

  private readonly onResize = (): void => {
    if (!this.mounted) return;
    this.clearResizeTimers();
    this.resizeSettling = true;
    this.backend.onResizeStart();
    this.resizeSettleTimer = window.setTimeout(() => {
      this.resizeSettleTimer = null;
      this.resizeSettling = false;
      if (!this.mounted) return;
      this.backend.remeasure();
      // The safe area variables can swing back after the first pass
      this.resizeRecheckTimer = window.setTimeout(() => {
        this.resizeRecheckTimer = null;
        if (this.mounted) this.backend.remeasure();
      }, RESIZE.recheckMs);
    }, RESIZE.settleMs);
  };

  private clearResizeTimers(): void {
    if (this.resizeSettleTimer !== null) {
      window.clearTimeout(this.resizeSettleTimer);
      this.resizeSettleTimer = null;
    }
    if (this.resizeRecheckTimer !== null) {
      window.clearTimeout(this.resizeRecheckTimer);
      this.resizeRecheckTimer = null;
    }
  }

  // The hidden header is a valid drop target, and a drop inside the header opens the dragged file
  private readonly onHeaderDrop = (e: Event): void => {
    if (this.hidden) e.preventDefault();
  };

  private readonly onTouchStart = (): void => {
    this.rules.resetRun();
  };
}
