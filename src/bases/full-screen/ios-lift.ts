/**
 * iOS lift layout: for the whole mount the list is laid out under the bars (margin-top SHIFT) at full pane height (PANE). A hide translates the list up by SHIFT and its content down by SHIFT, so nothing on screen moves but the bars, the list never resizes, and scrollTop is never written mid-fling. See the lift block in _full-screen.scss.
 */

import { afterTwoFrames } from '../../utils/after-two-frames';
import {
  ENABLED_CLASS,
  setInline,
  type BarsBackend,
  type BarsHost,
  type LeafElements,
} from './backend';
import {
  clearNavbarHidden,
  isKeyboardUp,
  pinNavbarHidden,
} from './system-chrome';
import { BAR_MOTION, NAVBAR_TRAVEL, SCROLL_RULES } from './tuning';

// All on the leaf, shared by every view in it
const MOUNTED_CLASS = 'dynamic-views-full-screen-mounted';
const LIFT_CLASS = 'dynamic-views-full-screen-lift';
const HIDDEN_CLASS = 'dynamic-views-full-screen-hidden';
const SHIELDED_CLASS = 'dynamic-views-full-screen-shielded';
const INSTANT_CLASS = 'dynamic-views-full-screen-instant';
const COVER_CLASS = 'dynamic-views-full-screen-cover';
const SHIELD_CLASS = 'dynamic-views-full-screen-shield';
const SHIFT_VAR = '--dynamic-views-full-screen-shift';
const PANE_VAR = '--dynamic-views-full-screen-pane';

/** Layout offset of `el`'s top within `ancestor` along the offsetParent chain, which transforms do not change. A leaf with no layout has a null offsetParent, which ends the walk. */
function offsetTopWithin(el: HTMLElement, ancestor: HTMLElement): number {
  let top = 0;
  let node: HTMLElement | null = el;
  while (node && node !== ancestor) {
    top += node.offsetTop;
    const parent: Element | null = node.offsetParent;
    node = parent instanceof HTMLElement ? parent : null;
  }
  return top;
}

export class IosLift implements BarsBackend {
  readonly blocksScroll = false;
  private readonly parts: LeafElements;
  private readonly host: BarsHost;
  private mounted = false;
  private cover: HTMLElement | null = null;
  private shield: HTMLElement | null = null;
  private shieldTimer: number | null = null;
  private topZoneTimer: number | null = null;
  private viewContentObserver: ResizeObserver | null = null;
  // Last values written to the leaf, compared before each write: a write on the leaf restyles every card under it
  private writtenShift = 0;
  private writtenPane = 0;
  private shift = 0;

  constructor(parts: LeafElements, host: BarsHost) {
    this.parts = parts;
    this.host = host;
  }

  // The shield's own synthesized click, so a reveal tap does nothing but reveal
  private readonly onShieldClick = (e: MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
  };

  mount(): void {
    const { leafContent, scrollEl, win } = this.parts;
    this.mounted = true;
    // Positions the list's parent once, for the whole mount: switching it on every show killed the fling's momentum
    leafContent.classList.add(MOUNTED_CLASS);
    // Read in the native layout, ahead of the lift
    this.host.setScrollPastEnd(scrollEl.clientHeight);
    this.writtenShift = 0;
    this.writtenPane = 0;
    this.clearTimers();

    // Adopted when present: a Grid ↔ Masonry switch can mount the next view before the old one unmounts
    this.cover = this.adoptOrCreate(COVER_CLASS);
    this.shield = this.adoptOrCreate(SHIELD_CLASS);
    this.shield.addEventListener('touchend', this.host.bandTap.onTouchEnd);
    this.shield.addEventListener('click', this.onShieldClick, {
      capture: true,
    });

    this.activate();

    // Activates a mount without layout (a hidden tab, a stale-view rebuild) or with the keyboard up once that ends, and writes PANE in the frame a rotation changes it rather than at the resize's settled pass
    if (!this.viewContentObserver) {
      this.viewContentObserver = new win.ResizeObserver(() => {
        if (leafContent.classList.contains(LIFT_CLASS)) this.syncGeometry();
        else this.activate();
      });
      this.viewContentObserver.observe(this.parts.viewContent);
    }
  }

  private adoptOrCreate(cls: string): HTMLElement {
    const { leafContent, win } = this.parts;
    const existing = leafContent.querySelector<HTMLElement>(`.${cls}`);
    if (existing) return existing;
    const el = win.createDiv({ cls });
    leafContent.appendChild(el);
    return el;
  }

  /** The lift class goes on only once SHIFT and PANE are written: before that every var() in the lift rules is invalid and the list sizes to its content. */
  private activate(): void {
    if (!this.syncGeometry()) return;
    this.parts.leafContent.classList.add(LIFT_CLASS);
  }

  /** Measures SHIFT (the layout bottom of the bars within the leaf) and PANE (the leaf's height, since `.view-content` shrinks by its top margin in the native layout) and writes them. Offset-based, so it reads the same under the hidden transforms as in the native layout. False, writing nothing, while the leaf has no layout, while Bases hides the toolbar for a query error, or while the keyboard is up before any PANE was written. */
  private syncGeometry(): boolean {
    const { leafContent, searchRow, toolbar, win } = this.parts;
    const bars = searchRow && searchRow.offsetHeight > 0 ? searchRow : toolbar;
    if (!bars) return false;
    const shift = Math.round(
      offsetTopWithin(bars, leafContent) + bars.offsetHeight
    );
    const pane = leafContent.clientHeight;
    if (shift <= 0 || pane <= 0) return false;
    // PANE holds while the keyboard is up, and the lift's padding carries the keyboard instead: growing the box mid-coast pushes the scroll position on iOS 27 as on 26 and 18, and the hide's blur closes the keyboard mid-coast. Read ahead of the writes, so it forces no second style pass.
    const holdPane = pane !== this.writtenPane && isKeyboardUp(win);
    // A first PANE taken with the keyboard up would count the keyboard twice with the padding; the leaf's resize when it closes runs this again
    if (holdPane && this.writtenPane === 0) return false;

    const changed = shift !== this.writtenShift || pane !== this.writtenPane;
    if (shift !== this.writtenShift) {
      // Transitions off for the write: under the hidden class the transforms would otherwise animate for the slide's length while the margin and padding jump, uncovering up to the difference at the screen edge
      leafContent.classList.add(INSTANT_CLASS);
      setInline(leafContent, SHIFT_VAR, `${shift}px`);
      this.writtenShift = shift;
      afterTwoFrames(win, () => leafContent.classList.remove(INSTANT_CLASS), {
        isStale: () => !this.mounted,
      });
    }
    if (pane !== this.writtenPane && !holdPane) {
      setInline(leafContent, PANE_VAR, `${pane}px`);
      this.writtenPane = pane;
    }
    // The lifted list runs SHIFT past the pane's bottom, so the height it shows is PANE − SHIFT
    if (changed)
      this.host.setScrollPastEnd(this.writtenPane - this.writtenShift);
    this.shift = shift;
    return true;
  }

  /** The bars slide and fade while the list lifts and its content drops by SHIFT in one restyle; the list's box does not change, so a coasting list keeps its momentum and its position. */
  hide(): void {
    const { leafContent, navbar } = this.parts;
    // In the same tick: a toggle within two frames of a SHIFT write would otherwise snap the list while the bars slide
    leafContent.classList.remove(INSTANT_CLASS);
    leafContent.classList.add(HIDDEN_CLASS);

    this.clearTimers();
    this.shieldTimer = window.setTimeout(() => {
      this.shieldTimer = null;
      if (this.host.isHidden()) leafContent.classList.add(SHIELDED_CLASS);
    }, BAR_MOTION.slideMs);
    // A reversal that ends inside the hidden band during the cooldown would otherwise leave the band blank until the next step
    this.topZoneTimer = window.setTimeout(() => {
      this.topZoneTimer = null;
      if (
        !this.host.isHidden() ||
        this.host.isResizeSettling() ||
        this.parts.scrollEl.scrollTop >= this.shift
      )
        return;
      this.host.requestShow();
      this.host.rules.resetRun();
    }, SCROLL_RULES.cooldownMs);

    // Obsidian's own `.mobile-navbar` transition animates `translate` (measured on 1.16.0; no transform transition), so a transform pin jumped
    pinNavbarHidden(navbar, 'translate', `0 ${NAVBAR_TRAVEL}`);
    this.host.mask.makeOpaque();
    this.host.settle.clear();
  }

  /** The bars, list and content slide back. The box is PANE tall in both states, so the slide never uncovers the bottom band. */
  show(): void {
    const { leafContent, navbar } = this.parts;
    this.clearTimers();
    // In the same tick, as in hide()
    leafContent.classList.remove(HIDDEN_CLASS, SHIELDED_CLASS, INSTANT_CLASS);
    this.host.systemBars.show();
    // Obsidian's own `.mobile-navbar` transition animates `translate` back
    clearNavbarHidden(navbar);
    this.host.mask.restore();
    this.host.isActiveHider = false;
    // The restored gradient is the split's own, so removing it changes nothing on screen; left inline it would override any later change to Obsidian's mask and outlive this view
    this.host.settle.queue(() => this.host.mask.clearIfRestored());
  }

  onScrollStep(): void {}

  /** Hidden, the band above the list shows the SHIFT px above scrollTop, empty near the list's top; with no lift there is nothing to hide into. */
  hideFloor(): number {
    return this.parts.leafContent.classList.contains(LIFT_CLASS)
      ? this.shift
      : Infinity;
  }

  /** The settle reads no geometry, so it survives a resize: only its wait stops. */
  onResizeStart(): void {
    this.host.settle.stopTimer();
  }

  remeasure(): void {
    this.syncGeometry();
    // A rotation with no scroll after it would otherwise never settle: steps re-arm the wait only once the resize has settled
    this.host.settle.rearm();
  }

  /** At once, shown or hidden, and scrollTop is left alone, so the cards move by the row's height as Bases moves them: iOS drops a scrollTop write that accompanies a frame change. */
  onSearchRowResize(): void {
    if (this.parts.leafContent.classList.contains(LIFT_CLASS))
      this.syncGeometry();
  }

  leaveHidden(): void {
    const { leafContent, navbar } = this.parts;
    this.clearTimers();
    this.host.settle.clear();
    leafContent.classList.remove(HIDDEN_CLASS, SHIELDED_CLASS, INSTANT_CLASS);
    clearNavbarHidden(navbar);
    // At once rather than at a settle: no scroll runs in a background leaf
    this.host.mask.clear();
    this.host.isActiveHider = false;
    this.host.systemBars.show();
  }

  /** The lift keeps its geometry across a leave, and its own observer writes any size that changed. */
  returnToLeaf(): void {}

  unmount(restoreChrome: boolean): void {
    const { leafContent, navbar } = this.parts;
    this.mounted = false;
    this.clearTimers();
    this.shield?.removeEventListener('touchend', this.host.bandTap.onTouchEnd);
    this.shield?.removeEventListener('click', this.onShieldClick, {
      capture: true,
    });
    this.viewContentObserver?.disconnect();
    this.viewContentObserver = null;

    leafContent.classList.remove(HIDDEN_CLASS, SHIELDED_CLASS, INSTANT_CLASS);
    // The leaf's shared state goes with its last mounted view
    if (!leafContent.querySelector(`.${ENABLED_CLASS}`)) {
      leafContent.classList.remove(MOUNTED_CLASS, LIFT_CLASS);
      this.cover?.remove();
      this.shield?.remove();
      leafContent.style.removeProperty(SHIFT_VAR);
      leafContent.style.removeProperty(PANE_VAR);
    }
    this.cover = null;
    this.shield = null;
    clearNavbarHidden(navbar);

    if (restoreChrome) {
      this.host.mask.clear();
      this.host.systemBars.show();
    } else if (this.host.settle.has()) {
      // A show leaves its restored gradient inline for its settle to remove
      this.host.mask.clearIfRestored();
    }
  }

  private clearTimers(): void {
    if (this.shieldTimer !== null) {
      window.clearTimeout(this.shieldTimer);
      this.shieldTimer = null;
    }
    if (this.topZoneTimer !== null) {
      window.clearTimeout(this.topZoneTimer);
      this.topZoneTimer = null;
    }
  }
}
