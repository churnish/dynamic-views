/**
 * The one owner of the multi-image corner icon's hidden slot. The touch swipe in `scrub.ts` claims the icon it swipes, which hides it and marks its cover or thumbnail swiped, and the restore triggers in `src/bases/utils.ts` — the view's scroll, a tap elsewhere and the pane losing focus — bring both back. Exclusivity holds only while every one of them reads and writes the same slot, so it lives in a module of its own that every caller imports, rather than in any one of them.
 */

/** Tracks the most recently hidden indicator so a new swipe restores the previous one. */
let activeIndicator: HTMLElement | null = null;

/** Hides a multi-image icon — `styles/_utilities.scss`, reinforced in `styles/card/_multi-image.scss`. */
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
 * The class comes off unconditionally — the caller knows which indicator it hid — while clearing the slot is guarded, so a late restore cannot strand an indicator another card has since claimed.
 */
export function releaseIndicator(indicator: HTMLElement | null): void {
  if (!indicator) return;
  setIndicatorHidden(indicator, false);
  if (activeIndicator === indicator) activeIndicator = null;
}

/**
 * Bring back the indicator the most recent swipe hid, if any.
 *
 * Only one is ever hidden at a time — claimIndicator enforces that — so this needs no argument and is safe to call when nothing is hidden.
 */
export function restoreActiveIndicator(): void {
  if (!activeIndicator) return;
  setIndicatorHidden(activeIndicator, false);
  activeIndicator = null;
}

/** Bring back the hidden indicator only when it sits inside `root` — a view's own scroll restores its own cards' icon, never one another open view hid. */
export function restoreActiveIndicatorWithin(root: Element): void {
  if (activeIndicator && root.contains(activeIndicator)) {
    restoreActiveIndicator();
  }
}
