/**
 * The contract between the controller and the two platform backends: Android's spacer and iOS's lift layout.
 */

import type { OwnerWindow } from '../../utils/owner-window';
import type { BandTap } from './band-tap';
import type { ScrollRules } from './scroll-rules';
import type { SettleSlot } from './settle-slot';
import type { RootMask, SystemBars } from './system-chrome';

/** On the container of every mounted view: the leaf's shared state goes only once no container in it carries the class. */
export const ENABLED_CLASS = 'dynamic-views-full-screen-enabled';

/** The leaf's parts, resolved once by the controller. */
export interface LeafElements {
  win: OwnerWindow;
  doc: Document;
  /** `.workspace-leaf-content`, which carries both platforms' state classes so a toggle restyles one leaf, not the document. */
  leafContent: HTMLElement;
  viewHeader: HTMLElement | null;
  viewContent: HTMLElement;
  /** `.bases-header`. */
  toolbar: HTMLElement | null;
  searchRow: HTMLElement | null;
  /** `.bases-view`. */
  scrollEl: HTMLElement;
  container: HTMLElement;
  navbar: HTMLElement;
}

/** What the controller lends a backend. */
export interface BarsHost {
  readonly settle: SettleSlot;
  readonly bandTap: BandTap;
  readonly rules: ScrollRules;
  readonly mask: RootMask;
  readonly systemBars: SystemBars;
  isHidden(): boolean;
  isResizeSettling(): boolean;
  requestShow(): void;
  /** Writes the space below the last card from the height the list scrolls in. */
  setScrollPastEnd(scrollerHeight: number): void;
  /** True while this view holds the mask and leaf state its hide took, so an unmount gives them back only then. */
  isActiveHider: boolean;
}

export interface BarsBackend {
  mount(): void;
  hide(): void;
  show(): void;
  /** Every step that is neither blocked nor inside a resize's settling, cooldown steps included. */
  onScrollStep(top: number): void;
  onResizeStart(): void;
  /** The settled pass after a resize, and its recheck. */
  remeasure(): void;
  onSearchRowResize(): void;
  /** The leaf went to the background while hidden: back to the shown state at once, with no frame, animation or measurement, since the leaf reads every size as 0. */
  leaveHidden(): void;
  /** The leaf is active again. */
  returnToLeaf(): void;
  unmount(restoreChrome: boolean): void;
  hideFloor(): number;
  /** True while the backend's own layout change moves scrollTop, which no step may read as the user's. */
  readonly blocksScroll: boolean;
}

/** Inline writes are kept to Obsidian's own elements, whose rules a plugin class cannot outrank, and to measured values. */
export function setInline(
  el: HTMLElement,
  property: string,
  value: string,
  important = false
): void {
  el.style.setProperty(property, value, important ? 'important' : '');
}
