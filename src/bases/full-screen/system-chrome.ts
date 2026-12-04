/**
 * The window chrome around the leaf that a hide takes over: the bars outside the page (the system status bar, and with Native interface on the native bars around the page), the root split's mask, the background behind the leaf, the navbar, and the soft keyboard's height.
 */

import type { App } from 'obsidian';
import { afterTwoFrames } from '../../utils/after-two-frames';
import { getOwnerWindow, type OwnerWindow } from '../../utils/owner-window';
import { setInline } from './backend';

type StatusBarAnimation = 'FADE' | 'NONE' | 'SLIDE';

interface StatusBarShowOptions {
  animation?: StatusBarAnimation;
}

interface CapacitorStatusBar {
  show(options?: StatusBarShowOptions): Promise<void>;
  hide(): Promise<void>;
}

// Captured at load: Capacitor registers the plugin before any community plugin loads, so this is the proxy a call-time lookup would return
const capacitorStatusBar = (
  window as { Capacitor?: { Plugins?: { StatusBar?: CapacitorStatusBar } } }
).Capacitor?.Plugins?.StatusBar;

// measured: Obsidian hides its own status bar with no options and brings it back with this one
const STATUS_BAR_FADE: StatusBarShowOptions = { animation: 'FADE' };

export type MobileNavigation = NonNullable<App['mobileNavbar']>;
export const HIDDEN_NAV_CLASS = 'is-hidden-nav';

/** The bars outside the page a hide takes away: the status bar, and with Native interface on the native bars around the page, which only Obsidian's own navigation hide moves (measured: it fades the status bar with them and leaves the page's size unchanged). */
export interface SystemBars {
  hide(): void;
  /** Gives back what the last hide took, once; nothing when nothing is held. A navigation hide still waiting for its frames took nothing, so a show drops it. */
  show(): void;
  /** Gives back at once what the last hide took, a restore still waiting for its frames included, and drops any pending frame: a leave or unmount runs no slide, and no frame may outlive it. */
  release(): void;
}

export interface SystemBarsOptions {
  doc: Document;
  /** The leaf's window, whose frames the navigation calls wait for. */
  win: OwnerWindow;
  navigation: MobileNavigation | null;
  /** Read as a navigation hide runs: on Android a show's system bars call comes two frames after the show, too late to drop a hide that runs before it. */
  isHidden: () => boolean;
  /** Each time a hide holds Obsidian's navigation: when its navigation hide takes it, or at once when it finds the navigation still held. */
  onNavigationHeld: () => void;
}

/** Obsidian's Native interface setting, on the body. */
export function isNativeChrome(doc: Document): boolean {
  return doc.body.classList.contains('has-native-chrome');
}

/** Each show gives back what its hide took, so a Native interface change between the two, or a navigation hide that added no `is-hidden-nav`, still pairs the calls. Obsidian's navigation hide and restore run two frames after the call, out of the task of the view's own toggle: measured on an iPhone (iOS 18.7, a base of ~2,900 elements), their body class change costs a 90–125ms whole-page style recalculation, and in the toggle's task it left the bar 57% of the way back by the first frame drawn after a show, a snap, since the lift's transitions start at the last drawn frame's time; two frames later, the first frame after a show came 60ms in with the bar 9% along. */
export function createSystemBars({
  doc,
  win,
  navigation,
  isHidden,
  onNavigationHeld,
}: SystemBarsOptions): SystemBars {
  // 'navigation' from when the navigation hide takes it until its restore runs
  let held: 'navigation' | 'status-bar' | null = null;
  let pending: 'hide' | 'restore' | null = null;
  // Bumped by every drop, so a dropped call's frames stand down
  let generation = 0;

  const dropPending = (): void => {
    generation += 1;
    pending = null;
  };

  const afterNavigationFrames = (
    kind: 'hide' | 'restore',
    run: () => void
  ): void => {
    dropPending();
    const token = generation;
    pending = kind;
    afterTwoFrames(
      win,
      () => {
        pending = null;
        run();
      },
      { isStale: () => token !== generation }
    );
  };

  const hideStatusBar = (): void => {
    void capacitorStatusBar?.hide();
    held = 'status-bar';
  };

  const giveBack = (): void => {
    if (held === 'navigation') navigation?.restoreNavigation(true);
    else if (held === 'status-bar')
      void capacitorStatusBar?.show(STATUS_BAR_FADE);
    held = null;
  };

  // What is held is decided here, as the hide runs, not when it was asked for
  const takeNavigation = (): void => {
    if (!navigation || !isHidden()) return;
    navigation.hideNavigation();
    if (!doc.body.classList.contains(HIDDEN_NAV_CLASS)) {
      hideStatusBar();
      return;
    }
    held = 'navigation';
    onNavigationHeld();
  };

  return {
    hide: () => {
      // The navigation is still hidden, so it is held again rather than taken anew
      if (pending === 'restore') dropPending();
      if (held === 'navigation') {
        onNavigationHeld();
        return;
      }
      if (held || pending) return;
      if (navigation && isNativeChrome(doc))
        afterNavigationFrames('hide', takeNavigation);
      else hideStatusBar();
    },
    show: () => {
      // A pending hide has taken nothing yet, and a pending restore already gives back what was taken
      if (pending) {
        if (pending === 'hide') dropPending();
        return;
      }
      if (held === 'navigation') afterNavigationFrames('restore', giveBack);
      else giveBack();
    },
    release: () => {
      dropPending();
      giveBack();
    },
  };
}

const OPAQUE_MASK = 'linear-gradient(rgb(0,0,0),rgb(0,0,0))';

export interface RootMask {
  /** Takes the split's own gradient ahead of anything that swaps it: measured, the split's mask reads `--view-bottom-fade-mask`, which the navigation hide redefines to an opaque gradient, and a gradient taken after it was restored on the next show. */
  capture(): void;
  makeOpaque(): void;
  restore(): void;
  /** Removing the mask rebuilds the split's render surface, so only where no scroll is running. */
  clear(): void;
  /** Clears only while the inline is still this view's restored gradient: another view may have made it opaque since. */
  clearIfRestored(): void;
}

/** The root split's mask fades the list under the bars. A hide swaps in an opaque gradient and a show swaps the split's own back, rather than removing it: a gradient-to-gradient swap only updates the mask texture, while removing the mask recreates a render surface of about 66MB and rasterizes the whole subtree, past the frame budget of Android WebView's single-threaded compositor. */
export function createRootMask(doc: Document): RootMask {
  const split = doc.body.querySelector<HTMLElement>(
    '.workspace-split.mod-root'
  );
  // Taken at the first hide, not when the view is built: measured, a view built while another was hidden read that view's opaque swap
  let ownGradient: string | undefined;
  // As the split reads it back, which can differ from the spelling written
  let restoredInline = '';

  const capture = (): void => {
    if (!split || ownGradient !== undefined) return;
    // Any inline is another view's swap, opaque or restored, and the opaque one cannot be matched by the constant: measured, it reads back as `linear-gradient(rgb(0, 0, 0), rgb(0, 0, 0))`. Caching nothing leaves restore() to clear.
    if (split.style.getPropertyValue('mask-image')) {
      ownGradient = '';
      return;
    }
    const computed = getOwnerWindow(split).getComputedStyle(split);
    ownGradient =
      computed.getPropertyValue('-webkit-mask-image') ||
      computed.getPropertyValue('mask-image');
  };

  // Inline rather than a class: a class on the root split restyles far more than one property
  const write = (gradient: string): void => {
    if (!split) return;
    setInline(split, '-webkit-mask-image', gradient, true);
    setInline(split, 'mask-image', gradient, true);
  };

  const clear = (): void => {
    split?.style.removeProperty('-webkit-mask-image');
    split?.style.removeProperty('mask-image');
    restoredInline = '';
  };

  return {
    capture,
    makeOpaque: () => {
      capture();
      write(OPAQUE_MASK);
    },
    restore: () => {
      if (!ownGradient) {
        clear();
        return;
      }
      write(ownGradient);
      restoredInline = split?.style.getPropertyValue('mask-image') ?? '';
    },
    clear,
    clearIfRestored: () => {
      if (
        restoredInline &&
        split?.style.getPropertyValue('mask-image') === restoredInline
      )
        clear();
    },
  };
}

const BODY_BACKGROUND = 'var(--dynamic-views-background-primary)';

/** The elements above the leaf that show through while the bars are hidden, out of reach of the leaf's class. */
function backgroundTargets(doc: Document): HTMLElement[] {
  const targets = [doc.body];
  for (const selector of ['.app-container', '.workspace']) {
    const el = doc.body.querySelector<HTMLElement>(selector);
    if (el) targets.push(el);
  }
  return targets;
}

export function setBodyBackgrounds(doc: Document): void {
  for (const el of backgroundTargets(doc))
    setInline(el, 'background-color', BODY_BACKGROUND, true);
}

export function clearBodyBackgrounds(doc: Document): void {
  for (const el of backgroundTargets(doc))
    el.style.removeProperty('background-color');
}

export const NAVBAR_HIDDEN_CLASS = 'dynamic-views-navbar-hidden';

/** Inline: the distance is measured, and on Android the opacity cannot sit in a class with important, which would outrank the slide it is added under. Android pins `transform`, the property its WAAPI slide animates and Obsidian does not transition; iOS pins `translate`, which Obsidian 1.16's `.mobile-navbar` transitions (`translate 0.3s ease-out`). */
export function pinNavbarHidden(
  navbar: HTMLElement,
  property: 'transform' | 'translate',
  value: string
): void {
  setInline(navbar, property, value, true);
  setInline(navbar, 'opacity', '0', true);
  setInline(navbar, 'pointer-events', 'none', true);
}

export function clearNavbarHidden(navbar: HTMLElement): void {
  navbar.classList.remove(NAVBAR_HIDDEN_CLASS);
  for (const property of [
    'transform',
    'translate',
    'opacity',
    'pointer-events',
  ])
    navbar.style.removeProperty(property);
}

/** Obsidian sets `--keyboard-height` on the document element while the soft keyboard is up. */
export function isKeyboardUp(win: OwnerWindow): boolean {
  const height =
    parseFloat(
      win
        .getComputedStyle(win.document.documentElement)
        .getPropertyValue('--keyboard-height')
    ) || 0;
  return height > 0;
}
