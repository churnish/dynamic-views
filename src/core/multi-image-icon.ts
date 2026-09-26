/**
 * Two responsibilities, both serving the multi-image corner icon.
 *
 * 1. The one owner of the hidden-icon slot. The touch swipe in
 *    `multi-image-nav.ts` claims the icon it swipes, which hides it and marks
 *    its cover or thumbnail swiped, and the restore triggers — the view's
 *    scroll here, a tap elsewhere and the pane losing focus in
 *    `src/bases/utils.ts` — bring both back. Exclusivity holds only while every
 *    one of them reads and writes the same slot, so it lives in a module of its
 *    own that every caller imports, rather than in any one of them.
 *
 * 2. A per-container throttled scroll registry, which is what restores the
 *    hidden indicator on the next vertical scroll. Generic in shape, but it
 *    exists only for that restore and shares the exclusivity slot's callers, so
 *    splitting it into its own module would separate the two halves of one
 *    behaviour for no gain.
 */

import { SCROLL_THROTTLE_MS } from './constants';

// ── Indicator exclusivity ────────────────────────────────────────────────

/** Tracks the most recently hidden indicator so a new swipe restores the previous one. */
let activeIndicator: HTMLElement | null = null;

/** Hides a multi-image icon — `styles/_utilities.scss`, reinforced in `styles/card/_slideshow.scss`. */
const ICON_HIDDEN_CLASS = 'dynamic-views-icon-hidden';

/** Marks the cover or thumbnail whose icon a swipe hid: Dim images in dark mode holds that surface at full strength (`styles/card/_image.scss`). */
const SWIPED_SURFACE_CLASS = 'dynamic-views-swiped';

/** Hides or shows an indicator together with its surface's swiped mark, so every trigger that brings the icon back also returns the image to the dim. */
function setIndicatorHidden(indicator: HTMLElement, hidden: boolean): void {
  indicator.classList.toggle(ICON_HIDDEN_CLASS, hidden);
  indicator
    .closest('.card-cover, .card-thumbnail')
    ?.classList.toggle(SWIPED_SURFACE_CLASS, hidden);
}

/** Hide an indicator and take the hidden slot, restoring whichever indicator held it. */
export function claimIndicator(indicator: HTMLElement): void {
  if (activeIndicator && activeIndicator !== indicator) {
    setIndicatorHidden(activeIndicator, false);
  }
  activeIndicator = indicator;
  setIndicatorHidden(indicator, true);
}

/**
 * Restore one specific indicator and give up the hidden slot if it held it.
 *
 * The class comes off unconditionally — the caller knows which indicator it hid
 * — while clearing the slot is guarded, so a late restore cannot strand an
 * indicator another card has since claimed.
 */
export function releaseIndicator(indicator: HTMLElement | null): void {
  if (!indicator) return;
  setIndicatorHidden(indicator, false);
  if (activeIndicator === indicator) activeIndicator = null;
}

/**
 * Bring back the indicator the most recent swipe hid, if any.
 *
 * Only one is ever hidden at a time — claimIndicator enforces that — so this
 * needs no argument and is safe to call when nothing is hidden.
 */
export function restoreActiveIndicator(): void {
  if (!activeIndicator) return;
  setIndicatorHidden(activeIndicator, false);
  activeIndicator = null;
}

// ── Shared scroll listener for indicator icon restore ───────────────────

const scrollIndicatorCallbacks = new WeakMap<Element, Set<() => void>>();
const scrollThrottleState = new WeakMap<Element, number>();
const scrollListenerControllers = new WeakMap<Element, AbortController>();

/** Register a restore callback on a scroll container. One throttled listener is
 *  shared by every card registering on that container, so cards do not
 *  accumulate listeners on the view they all sit in.
 *
 *  The listener cannot ride any single card's signal — it serves every card on
 *  the container, so the first unmount would strand the rest. It gets its own
 *  controller instead, aborted when the last callback deregisters. Without that,
 *  the listener outlives the plugin: the scroll container belongs to Obsidian,
 *  not to us, so a disable/enable cycle leaves the old module reachable. */
export function addScrollIndicatorRestore(
  scrollContainer: Element,
  callback: () => void,
  signal: AbortSignal
): void {
  let callbacks = scrollIndicatorCallbacks.get(scrollContainer);
  if (!callbacks) {
    callbacks = new Set();
    scrollIndicatorCallbacks.set(scrollContainer, callbacks);
    const controller = new AbortController();
    scrollListenerControllers.set(scrollContainer, controller);
    scrollContainer.addEventListener(
      'scroll',
      () => {
        const now = Date.now();
        const last = scrollThrottleState.get(scrollContainer) ?? 0;
        if (now - last < SCROLL_THROTTLE_MS) return;
        scrollThrottleState.set(scrollContainer, now);
        const cbs = scrollIndicatorCallbacks.get(scrollContainer);
        if (cbs) for (const cb of cbs) cb();
      },
      { passive: true, signal: controller.signal }
    );
  }
  const registered = callbacks;
  registered.add(callback);
  signal.addEventListener(
    'abort',
    () => {
      registered.delete(callback);
      if (registered.size > 0) return;
      scrollListenerControllers.get(scrollContainer)?.abort();
      scrollListenerControllers.delete(scrollContainer);
      scrollIndicatorCallbacks.delete(scrollContainer);
      scrollThrottleState.delete(scrollContainer);
    },
    { once: true }
  );
}
