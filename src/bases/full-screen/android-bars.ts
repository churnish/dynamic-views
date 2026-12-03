/**
 * Android: collapsing the bars is a layout change (`full-screen-active` drops `.view-content`'s top margin and folds the toolbar and search row away), so an in-flow spacer inside the list stands in for what collapsed, and the bars move with WAAPI, which Android WebView's single-threaded compositor schedules better than CSS transitions. A transform inside the list cannot do the spacer's work (docs/dev/full-screen.md).
 */

import {
  ENABLED_CLASS,
  setInline,
  type BarsBackend,
  type BarsHost,
  type LeafElements,
} from './backend';
import {
  NAVBAR_HIDDEN_CLASS,
  clearBodyBackgrounds,
  clearNavbarHidden,
  pinNavbarHidden,
  setBodyBackgrounds,
} from './system-chrome';
import { BAR_MOTION, HEADER_TRAVEL, NAVBAR_TRAVEL, SETTLE } from './tuning';

const ACTIVE_CLASS = 'full-screen-active';
// An attribute, not a class or variable: only the two pseudo-element rules that name it restyle when it changes
const SHOW_ATTR = 'data-dynamic-views-show';
const SPACER_CLASS = 'dynamic-views-spacer';
const SPACER_COVER_CLASS = 'dynamic-views-spacer-cover';
const TOOLBAR_BG_CLASS = 'dynamic-views-toolbar-bg';
const SHOW_OVERLAY_CLASS = 'dynamic-views-show-overlay';
const TAP_SHIELD_CLASS = 'dynamic-views-tap-shield';
const HEADER_SHOW_CLASS = 'dynamic-views-header-show';
const HEADER_OPAQUE_CLASS = 'dynamic-views-header-opaque';
const NAVBAR_ANIMATED_CLASS = 'dynamic-views-navbar-animated';

const HEADER_OUT = `translateY(calc(-1 * ${HEADER_TRAVEL}))`;
const NAVBAR_OUT = `translateY(${NAVBAR_TRAVEL})`;

// One animation per property, since WAAPI has no per-property timing; fill holds the end until the settle cancels it
const HEADER_SLIDE: KeyframeAnimationOptions = {
  duration: BAR_MOTION.slideMs,
  easing: BAR_MOTION.headerCurve,
  fill: 'forwards',
};
const NAVBAR_SLIDE: KeyframeAnimationOptions = {
  duration: BAR_MOTION.slideMs,
  easing: BAR_MOTION.navbarCurve,
  fill: 'forwards',
};
const BAR_FADE: KeyframeAnimationOptions = {
  duration: BAR_MOTION.fadeMs,
  easing: BAR_MOTION.fadeCurve,
  fill: 'forwards',
};
// The plugin's own: the toolbar and search row fade in over the slide's length
const OVERLAY_FADE: KeyframeAnimationOptions = {
  duration: BAR_MOTION.slideMs,
  easing: BAR_MOTION.fadeCurve,
  fill: 'forwards',
};
const FADE_OUT: Keyframe[] = [{ opacity: 1 }, { opacity: 0 }];
const FADE_IN: Keyframe[] = [{ opacity: 0 }, { opacity: 1 }];

// Resolved at paint from the live variables, which move during a rotation, so the toolbar overlay tracks the scrim drawn from the same ones; the gap is read from the same variables with the same fallbacks
const SAFE_AREA_EXPR =
  'var(--safe-area-inset-top, env(safe-area-inset-top, 0px))';
const HEADER_HEIGHT_FALLBACK_PX = 44;
const HEADER_HEIGHT_EXPR = `var(--view-header-height, ${HEADER_HEIGHT_FALLBACK_PX}px)`;

export class AndroidBars implements BarsBackend {
  private readonly parts: LeafElements;
  private readonly host: BarsHost;
  private spacer: HTMLElement | null = null;
  // The spacer stays in from the first hide until the list rests at the top, across shows and hides
  private spacerActive = false;
  // view-content's top margin less the safe area and header height; measured: 8px. Read with full-screen-active off and held while it is on
  private headerToContentGap = 0;
  private programmaticScroll = false;
  private toggleFrame: number | null = null;
  private statusBarFrame: number | null = null;
  private searchSyncFrame: number | null = null;
  private resolveTimer: number | null = null;
  private barAnims: Animation[] = [];
  // Opaque backing under the toolbar and search row while they fade in over the spacer
  private toolbarBg: HTMLElement | null = null;

  constructor(parts: LeafElements, host: BarsHost) {
    this.parts = parts;
    this.host = host;
  }

  get blocksScroll(): boolean {
    return this.programmaticScroll;
  }

  mount(): void {
    this.programmaticScroll = false;
    this.readMarginTop();
    this.relockHeight();
    // Promoted ahead of the first slide, which would otherwise stall on the promotion; the header is promoted by the full-screen-active rule
    this.parts.navbar.classList.add(NAVBAR_ANIMATED_CLASS);
  }

  /** view-content's top margin, from styles, which resolve in a leaf with no layout. full-screen-active zeroes it, so under the class it is rebuilt from the live safe area and header height plus the gap last read with the class off, which a rotation's safe area change would otherwise leave stale in the spacer. */
  private readMarginTop(): number {
    const { leafContent, viewContent, win } = this.parts;
    const styles = win.getComputedStyle(viewContent);
    const safeAreaTop =
      parseFloat(styles.getPropertyValue('--safe-area-inset-top')) || 0;
    const headerHeight =
      parseFloat(styles.getPropertyValue('--view-header-height')) ||
      HEADER_HEIGHT_FALLBACK_PX;
    if (leafContent.classList.contains(ACTIVE_CLASS))
      return safeAreaTop + headerHeight + this.headerToContentGap;
    const marginTop = parseFloat(styles.marginTop) || 0;
    this.headerToContentGap = marginTop - safeAreaTop - headerHeight;
    return marginTop;
  }

  /** The bars' block (margin, toolbar, search row) from live heights, in one layout read; the parts are returned so a caller needs no second read. */
  private readBarsBlock(): {
    height: number;
    toolbarHeight: number;
    searchHeight: number;
  } {
    const marginTop = this.readMarginTop();
    const toolbarHeight = this.parts.toolbar?.offsetHeight ?? 0;
    const searchHeight = this.parts.searchRow?.offsetHeight ?? 0;
    return {
      height: marginTop + toolbarHeight + searchHeight,
      toolbarHeight,
      searchHeight,
    };
  }

  hide(): void {
    this.clearResolveTimer();
    this.cancelToggleFrame();
    this.cancelStatusBarFrame();
    if (this.spacerActive) {
      this.hideAgain();
      return;
    }
    // Live, ahead of the writes below: full-screen-active is off whenever no spacer is in, and the bars may have changed since any earlier read
    const barsHeight = this.readBarsBlock().height;
    // A show's state may still be live when a hide follows it quickly
    this.cancelAnimations();
    clearNavbarHidden(this.parts.navbar);
    this.clearHeaderInlines();
    this.hideFirst(barsHeight);
  }

  /** The spacer and full-screen-active are already in place, so only the bars move. */
  private hideAgain(): void {
    const { viewHeader } = this.parts;
    // At once: a show's gradient left until the frame shows as a white strip
    this.host.mask.makeOpaque();
    this.programmaticScroll = true;
    const headerFrom =
      viewHeader?.style.getPropertyValue('transform') || 'translateY(0)';

    this.toggleFrame = this.parts.win.requestAnimationFrame(() => {
      this.programmaticScroll = false;
      this.host.rules.syncTop(this.parts.scrollEl.scrollTop);
      // The hide's animations start before the show's are canceled: the newer one wins the composite, while a cancel first would drop the fill and flash the bars for a frame
      const showAnims = this.barAnims;
      this.barAnims = [];
      if (viewHeader) {
        this.barAnims.push(
          viewHeader.animate(
            [{ transform: headerFrom }, { transform: HEADER_OUT }],
            HEADER_SLIDE
          ),
          viewHeader.animate(FADE_OUT, BAR_FADE)
        );
      }
      this.slideNavbarOut();
      for (const anim of showAnims) anim.cancel();
      // The toolbar and search row go at once, uncovering the scrim
      this.clearBarInlines();
      this.coverSpacer();
    });

    this.queueHideSettle();
  }

  /** No spacer yet: it goes in now, and full-screen-active, which collapses the bars it stands in for, in the next frame. */
  private hideFirst(barsHeight: number): void {
    const { leafContent, scrollEl, searchRow, toolbar, viewHeader } =
      this.parts;
    // Pinned where they are until the frame's animations take over
    if (viewHeader) {
      setInline(viewHeader, 'transform', 'translateY(0)', true);
      setInline(viewHeader, 'opacity', '1', true);
    }
    if (toolbar) setInline(toolbar, 'opacity', '1', true);
    if (searchRow) setInline(searchRow, 'opacity', '1', true);

    const spacer = this.ensureSpacer();
    this.programmaticScroll = true;
    // measured: the height lock's removal alongside the spacer's insertion is what keeps the list still; with no inline height to remove, the first hide jumped by the bars' height
    scrollEl.style.removeProperty('height');
    setInline(spacer, 'height', `${barsHeight}px`);

    this.toggleFrame = this.parts.win.requestAnimationFrame(() => {
      leafContent.classList.add(ACTIVE_CLASS);
      this.spacerActive = true;
      // Under the active class the search row collapses to no height; as overlays it measures for the read below, and they are cleared before this frame paints
      this.applyShowOverlays();
      const block = this.readBarsBlock();
      setInline(spacer, 'height', `${block.height}px`);
      this.syncToolbarBgHeight(block.toolbarHeight, block.searchHeight);
      setBodyBackgrounds(this.parts.doc);
      this.host.mask.makeOpaque();

      this.programmaticScroll = false;
      this.host.rules.syncTop(scrollEl.scrollTop);

      // Started before the old ones are canceled, as in hideAgain()
      const oldAnims = this.barAnims;
      this.barAnims = [];
      this.clearHeaderInlines();
      if (viewHeader) {
        this.barAnims.push(
          viewHeader.animate(
            [{ transform: 'translateY(0)' }, { transform: HEADER_OUT }],
            HEADER_SLIDE
          ),
          viewHeader.animate(FADE_OUT, BAR_FADE)
        );
      }
      this.slideNavbarOut();
      for (const anim of oldAnims) anim.cancel();
      this.clearBarInlines();
      this.coverSpacer();
      this.queueHideSettle();
    });
  }

  private slideNavbarOut(): void {
    const { navbar } = this.parts;
    this.barAnims.push(
      navbar.animate(
        [{ transform: 'translateY(0)' }, { transform: NAVBAR_OUT }],
        NAVBAR_SLIDE
      ),
      navbar.animate(FADE_OUT, BAR_FADE)
    );
    // A class, not an inline: the opacity stays with the animation, which an important inline would outrank
    navbar.classList.add(NAVBAR_HIDDEN_CLASS);
  }

  private queueHideSettle(): void {
    this.host.settle.queue(() => {
      this.settleHide();
      this.relockHeight();
    });
  }

  /** Ends the hide's animations and holds their end state: navbar inlines, and the header as the band's tap shield. */
  private settleHide(): void {
    const { navbar, viewHeader } = this.parts;
    this.cancelAnimations();
    this.clearBarInlines();
    this.coverSpacer();
    pinNavbarHidden(navbar, 'transform', NAVBAR_OUT);
    navbar.classList.add(NAVBAR_HIDDEN_CLASS);
    this.clearHeaderInlines();
    viewHeader?.classList.add(TAP_SHIELD_CLASS);
  }

  /** Over the spacer, resolved only at the top. No scrollTop write in the frame: one there repaints the scroll layer, which flashes the workspace background on Android WebView. */
  show(): void {
    const { navbar, scrollEl, searchRow, toolbar, viewHeader } = this.parts;
    this.cancelToggleFrame();
    this.programmaticScroll = true;

    // The tap shield class goes, and these inlines hold the hidden look until the frame's animations start; the transform is the hidden one, so the slide in reads the right start
    if (viewHeader) {
      setInline(viewHeader, 'opacity', '0', true);
      setInline(viewHeader, 'transform', HEADER_OUT, true);
      viewHeader.classList.remove(TAP_SHIELD_CLASS);
    }
    // Read now, while the hide's fill still holds
    const navbarFrom = navbar.style.getPropertyValue('transform') || NAVBAR_OUT;
    const headerFrom =
      viewHeader?.style.getPropertyValue('transform') || HEADER_OUT;

    this.toggleFrame = this.parts.win.requestAnimationFrame(() => {
      this.uncoverSpacer();
      // First: the overlay inlines make the search row measurable
      this.applyShowOverlays();
      const block = this.readBarsBlock();
      const spacer = this.ensureSpacer();
      // Scroll anchoring absorbs a height change of a spacer already in place
      setInline(spacer, 'height', `${block.height}px`);
      this.spacerActive = true;
      this.syncToolbarBgHeight(block.toolbarHeight, block.searchHeight);
      this.host.mask.restore();

      this.programmaticScroll = false;
      this.host.rules.syncTop(scrollEl.scrollTop);

      // Started before the hide's are canceled, as in hideAgain()
      const hideAnims = this.barAnims;
      this.barAnims = [];
      if (viewHeader) {
        this.barAnims.push(
          viewHeader.animate(
            [{ transform: headerFrom }, { transform: 'translateY(0)' }],
            HEADER_SLIDE
          ),
          viewHeader.animate(FADE_IN, BAR_FADE)
        );
      }
      for (const anim of hideAnims) anim.cancel();
      this.clearHeaderInlines();
      // Again after clearHeaderInlines: header-show collapses the tap shield's height, which would otherwise cover the toolbar overlay, and the opaque header keeps the list from showing through it during the slide
      viewHeader?.classList.add(HEADER_SHOW_CLASS, HEADER_OPAQUE_CLASS);

      this.barAnims.push(
        navbar.animate(
          [{ transform: navbarFrom }, { transform: 'translateY(0)' }],
          NAVBAR_SLIDE
        ),
        navbar.animate(FADE_IN, BAR_FADE)
      );
      clearNavbarHidden(navbar);
      if (toolbar) this.barAnims.push(toolbar.animate(FADE_IN, OVERLAY_FADE));
      if (searchRow)
        this.barAnims.push(searchRow.animate(FADE_IN, OVERLAY_FADE));

      this.statusBarFrame = this.parts.win.requestAnimationFrame(() => {
        this.statusBarFrame = null;
        this.host.systemBars.show();
      });
    });

    this.host.settle.queue(() => {
      if (scrollEl.scrollTop <= 1) {
        this.resolveSpacer();
        return;
      }
      // A held fill blocks the CSS transitions on those elements until it is canceled
      this.cancelAnimations();
    });
  }

  /** Shown over the spacer at the very top: the spacer and full-screen-active can go together. */
  onScrollStep(top: number): void {
    if (!this.spacerActive || this.host.isHidden()) return;
    if (top > 1) {
      this.clearResolveTimer();
      return;
    }
    if (this.resolveTimer !== null) return;
    this.resolveTimer = window.setTimeout(() => {
      this.resolveTimer = null;
      if (this.parts.scrollEl.scrollTop > 1) return;
      this.host.settle.clear();
      this.resolveSpacer();
    }, SETTLE.androidTopResolveMs);
  }

  /** In one block: the spacer's removal lifts the cards by what the class's removal lowers the list by, so nothing moves. */
  private resolveSpacer(): void {
    this.clearResolveTimer();
    this.programmaticScroll = true;
    this.releaseLeaf();
    this.clearBars();

    this.toggleFrame = this.parts.win.requestAnimationFrame(() => {
      this.programmaticScroll = false;
      this.host.rules.syncTop(this.parts.scrollEl.scrollTop);
      this.host.rules.resetRun();
      this.relockHeight();
    });
  }

  hideFloor(): number {
    return 0;
  }

  /** The pending settle is kept and waits for the settled pass: dropped, a hide was left with no tap shield and a show with its animations held. */
  onResizeStart(): void {
    this.host.settle.stopTimer();
    this.relockHeight(false);
  }

  remeasure(): void {
    this.relockHeight();
    if (this.spacerActive && !this.host.isHidden()) {
      const block = this.readBarsBlock();
      if (this.spacer) setInline(this.spacer, 'height', `${block.height}px`);
      // Its position was taken before the rotation
      this.toolbarBg?.remove();
      this.toolbarBg = null;
      this.clearBarInlines();
      this.applyShowOverlays();
      this.syncToolbarBgHeight(block.toolbarHeight, block.searchHeight);
    }
    this.host.settle.rearm();
  }

  /** Shown over the spacer, the spacer follows the search row opening or closing. Not in a leaf with no layout, whose sizes all read 0: measured, a background tab's row observer rewrote the spacer from them, and the round trip moved the list 104px with the search row open. */
  onSearchRowResize(): void {
    if (!this.spacerActive || this.host.isHidden()) return;
    if (this.parts.leafContent.offsetParent === null) return;
    // At once: scroll anchoring moves scrollTop as the spacer changes, which a step would read as a scroll down
    this.programmaticScroll = true;
    this.cancelSearchSyncFrame();
    this.searchSyncFrame = this.parts.win.requestAnimationFrame(() => {
      this.searchSyncFrame = null;
      if (!this.spacerActive || this.host.isHidden()) return;
      const block = this.readBarsBlock();
      if (this.spacer) setInline(this.spacer, 'height', `${block.height}px`);
      this.syncToolbarBgHeight(block.toolbarHeight, block.searchHeight);
      this.host.rules.syncTop(this.parts.scrollEl.scrollTop);
      this.programmaticScroll = false;
    });
  }

  leaveHidden(): void {
    this.host.settle.clear();
    this.cancelPending();
    this.programmaticScroll = false;
    this.releaseLeaf();
    this.clearBars();
    this.host.systemBars.show();
  }

  /** The height lock comes back for the next first hide to remove, and scroll-past-end follows a pane that may have changed while away; both only with the bars' block in the native layout. */
  returnToLeaf(): void {
    if (!this.parts.leafContent.classList.contains(ACTIVE_CLASS))
      this.relockHeight();
  }

  unmount(restoreChrome: boolean): void {
    this.cancelPending();
    if (restoreChrome) {
      this.releaseLeaf();
      this.host.systemBars.show();
    }
    this.clearBars();
    // Only with the document's last mounted view, the controller having removed this view's class first: the navbar is shared by every view, and measured, one view's unmount left the others' navbar unpromoted
    if (!this.parts.doc.querySelector(`.${ENABLED_CLASS}`))
      this.parts.navbar.classList.remove(NAVBAR_ANIMATED_CLASS);
  }

  private cancelPending(): void {
    this.cancelToggleFrame();
    this.cancelStatusBarFrame();
    this.cancelSearchSyncFrame();
    this.clearResolveTimer();
  }

  /** Gives back what the hide took above and around the leaf, and the leaf's collapsed layout. */
  private releaseLeaf(): void {
    this.clearShowOverlays();
    this.parts.leafContent.classList.remove(ACTIVE_CLASS);
    clearBodyBackgrounds(this.parts.doc);
    this.host.mask.clear();
    this.host.isActiveHider = false;
  }

  /** Ends the animations and drops every bar inline, the spacer and the height lock. */
  private clearBars(): void {
    this.cancelAnimations();
    clearNavbarHidden(this.parts.navbar);
    this.clearHeaderInlines();
    this.removeSpacer();
    this.parts.scrollEl.style.removeProperty('height');
  }

  /** Pins the list's height inline, for the next first hide to remove (see hideFirst). With the bars in the native layout it also sizes scroll-past-end, since only then is the list's height the height it shows the cards in. */
  private relockHeight(followPane = true): void {
    const { leafContent, scrollEl } = this.parts;
    const height = scrollEl.offsetHeight;
    const nativeLayout =
      followPane && !leafContent.classList.contains(ACTIVE_CLASS);
    const scrollerHeight = nativeLayout ? scrollEl.clientHeight : 0;
    setInline(scrollEl, 'height', `${height}px`);
    if (nativeLayout) this.host.setScrollPastEnd(scrollerHeight);
  }

  private ensureSpacer(): HTMLElement {
    if (this.spacer) return this.spacer;
    const { container, scrollEl, win } = this.parts;
    // Built detached in the list's own window: it goes before the container, which createDiv's parent option cannot place
    this.spacer = win.createDiv({ cls: SPACER_CLASS });
    scrollEl.insertBefore(this.spacer, container);
    return this.spacer;
  }

  private removeSpacer(): void {
    this.spacer?.remove();
    this.spacer = null;
    this.spacerActive = false;
  }

  /** While hidden the spacer is opaque; the scrim, outside the list, still paints over it. */
  private coverSpacer(): void {
    this.parts.leafContent.removeAttribute(SHOW_ATTR);
    // Its z-index would paint it over the scrim
    this.toolbarBg?.remove();
    this.toolbarBg = null;
    this.spacer?.classList.add(SPACER_COVER_CLASS);
  }

  private uncoverSpacer(): void {
    this.spacer?.classList.remove(SPACER_COVER_CLASS);
  }

  /** The toolbar and search row as absolute overlays on the leaf, over the spacer; full-screen-active stays. */
  private applyShowOverlays(): void {
    const { leafContent, searchRow, toolbar, viewHeader, win } = this.parts;
    leafContent.setAttribute(SHOW_ATTR, '');
    // Read ahead of the writes
    const toolbarHeight = toolbar?.offsetHeight ?? 0;
    const toolbarTop = `calc(${SAFE_AREA_EXPR} + ${HEADER_HEIGHT_EXPR} + ${this.headerToContentGap}px)`;
    const searchTop = `calc(${SAFE_AREA_EXPR} + ${HEADER_HEIGHT_EXPR} + ${this.headerToContentGap + toolbarHeight}px)`;

    // The inline opacity is what holds once the fade's animation is canceled
    if (toolbar) {
      toolbar.classList.add(SHOW_OVERLAY_CLASS);
      setInline(toolbar, 'opacity', '1');
      setInline(toolbar, 'top', toolbarTop, true);
    }
    if (searchRow) {
      searchRow.classList.add(SHOW_OVERLAY_CLASS);
      setInline(searchRow, 'opacity', '1');
      setInline(searchRow, 'top', searchTop, true);
    }

    // Checked: a show, hide and show inside one settle reaches here twice
    if (!this.toolbarBg) {
      this.toolbarBg = win.createDiv({ cls: TOOLBAR_BG_CLASS });
      leafContent.appendChild(this.toolbarBg);
      setInline(this.toolbarBg, 'top', toolbarTop);
      setInline(this.toolbarBg, 'height', `${toolbarHeight}px`);
    }

    viewHeader?.classList.add(HEADER_SHOW_CLASS);
  }

  private syncToolbarBgHeight(
    toolbarHeight: number,
    searchHeight: number
  ): void {
    if (this.toolbarBg)
      setInline(this.toolbarBg, 'height', `${toolbarHeight + searchHeight}px`);
  }

  /** The overlays' inlines and header-show; the spacer's cover and the show attribute stay. */
  private clearBarInlines(): void {
    const { searchRow, toolbar, viewHeader } = this.parts;
    for (const bar of [toolbar, searchRow]) {
      if (!bar) continue;
      bar.classList.remove(SHOW_OVERLAY_CLASS);
      bar.style.removeProperty('opacity');
      bar.style.removeProperty('top');
    }
    viewHeader?.classList.remove(HEADER_SHOW_CLASS);
  }

  private clearShowOverlays(): void {
    this.clearBarInlines();
    this.toolbarBg?.remove();
    this.toolbarBg = null;
    this.parts.leafContent.removeAttribute(SHOW_ATTR);
  }

  private clearHeaderInlines(): void {
    const { viewHeader } = this.parts;
    if (!viewHeader) return;
    viewHeader.classList.remove(
      TAP_SHIELD_CLASS,
      HEADER_SHOW_CLASS,
      HEADER_OPAQUE_CLASS
    );
    // The only inline header writes are this backend's own; Obsidian sets none
    viewHeader.style.removeProperty('transform');
    viewHeader.style.removeProperty('opacity');
  }

  private cancelAnimations(): void {
    for (const anim of this.barAnims) anim.cancel();
    this.barAnims = [];
  }

  private cancelToggleFrame(): void {
    if (this.toggleFrame === null) return;
    this.parts.win.cancelAnimationFrame(this.toggleFrame);
    this.toggleFrame = null;
  }

  private cancelStatusBarFrame(): void {
    if (this.statusBarFrame === null) return;
    this.parts.win.cancelAnimationFrame(this.statusBarFrame);
    this.statusBarFrame = null;
  }

  private cancelSearchSyncFrame(): void {
    if (this.searchSyncFrame === null) return;
    this.parts.win.cancelAnimationFrame(this.searchSyncFrame);
    this.searchSyncFrame = null;
  }

  private clearResolveTimer(): void {
    if (this.resolveTimer === null) return;
    window.clearTimeout(this.resolveTimer);
    this.resolveTimer = null;
  }
}
