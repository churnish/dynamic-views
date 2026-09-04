/**
 * Soft fade at the top and bottom edge of an embedded view, so a capped embed
 * reads as scrollable rather than cut off.
 *
 * Kept out of scroll-gradient.ts: that module masks small inline elements
 * horizontally, this drives opacity on a scroll container vertically —
 * different axis, element and mechanism.
 *
 * A scroll listener writing the opacity is the only approach that works.
 * CSS scroll-driven animations were tried and rejected on-device: an
 * `animation-timeline` on `.bases-view`, or on any ancestor of Masonry/Grid's
 * absolutely positioned cards, breaks card rendering outright on both engines.
 * Hosting the timeline elsewhere survived that, but never painted on WebKit —
 * measured against the pseudo-element prototype the real strips below replaced,
 * so it indicts the timeline, not the elements. See docs/dev/embed-scroll-fade.md.
 */

import { getOwnerWindow } from '../utils/owner-window';
import { hasBodyClass } from '../utils/style-settings';

/** Fade distance in px. The strip height in _grid-masonry-shared.scss must match. */
export const FADE_DISTANCE = 28;

/**
 * Both strips are real elements, never pseudo-elements.
 *
 * The bottom one has no choice: app.css paints its drag-drop tint on
 * `.bases-view.is-being-dragged-over::after` and an element has only one
 * `::after`, so a plugin rule there would force either the drop target or the
 * fade to lose for the duration of a drag.
 *
 * The top one could have stayed `::before`, but a pseudo-element's opacity can
 * only be driven through a custom property on the scroller, and custom
 * properties inherit — every write marked all mounted cards for style recalc
 * (2.1ms forced recalc per in-zone scroll event on a 12-card embed, scaling
 * with card count). Writing `style.opacity` on an element measured 0ms.
 */
const TOP_FADE_CLASS = 'dynamic-views-embed-fade-top';
const BOTTOM_FADE_CLASS = 'dynamic-views-embed-fade-bottom';

/** Style Settings opt-out. Every rule that sizes and paints the strips is gated on its absence. */
const HIDE_FADE_CLASS = 'dynamic-views-hide-embed-scroll-fade';

/** Opacity of each edge fade, 0–1. */
export interface EdgeFadeProgress {
  top: number;
  bottom: number;
}

/**
 * Continuous rather than a binary threshold, so the fade tracks how far into the
 * first/last FADE_DISTANCE px the view is scrolled. A view shorter than its pane
 * has no overflow at either edge and yields 0 for both.
 */
export function computeEdgeFade(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number
): EdgeFadeProgress {
  const overflow = scrollHeight - clientHeight;
  if (overflow <= 0) return { top: 0, bottom: 0 };
  const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));
  return {
    top: clamp01(scrollTop / FADE_DISTANCE),
    bottom: clamp01((overflow - scrollTop) / FADE_DISTANCE),
  };
}

export interface EmbedScrollFadeController {
  /** Recompute both edges from the current scroll position. */
  update(): void;
  /** Stop observing and remove both strips. */
  destroy(): void;
}

/**
 * Drive the two fade strips on an embedded view's scroller.
 *
 * The ResizeObserver is required, not defensive: Masonry and Grid finish laying
 * out asynchronously after mount, so scrollHeight changes after any initial
 * check would have run.
 *
 * @param scrollEl - the `.bases-view` scroller carrying the fade strips
 * @param contentEl - the element whose height drives scrollHeight
 */
export function createEmbedScrollFade(
  scrollEl: HTMLElement,
  contentEl: HTMLElement
): EmbedScrollFadeController {
  let lastTop = -1;
  let lastBottom = -1;

  // Derived from the element, never a bare global — this runs in popouts.
  const win = getOwnerWindow(scrollEl);
  // Window-level createDiv, because update() is what parents these.
  const topFade = win.createDiv(TOP_FADE_CLASS);
  const bottomFade = win.createDiv(BOTTOM_FADE_CLASS);

  const update = (): void => {
    // Nothing to drive while the opt-out is set — the strips get no height,
    // paint or sticky offset, so their opacity is unobservable.
    if (hasBodyClass(HIDE_FADE_CLASS)) return;
    // Re-attach rather than assume: a re-render can empty the scroller, and a
    // detached strip fails silently — the fade just stops appearing. Position
    // matters as much as presence: the sticky top/bottom offsets and the
    // negative margins that keep the strips out of layout only resolve when the
    // pair brackets the content, so first and last child is the contract.
    if (scrollEl.firstElementChild !== topFade) scrollEl.prepend(topFade);
    if (scrollEl.lastElementChild !== bottomFade) scrollEl.append(bottomFade);
    const { top, bottom } = computeEdgeFade(
      scrollEl.scrollTop,
      scrollEl.scrollHeight,
      scrollEl.clientHeight
    );
    // Runs on every scroll event, so skip the style write when nothing moved —
    // at rest and past the fade distance the values pin to 0 and 1.
    if (top !== lastTop) {
      lastTop = top;
      topFade.style.opacity = String(top);
    }
    if (bottom !== lastBottom) {
      lastBottom = bottom;
      bottomFade.style.opacity = String(bottom);
    }
  };

  const observer = new win.ResizeObserver(update);
  observer.observe(scrollEl);
  if (contentEl !== scrollEl) observer.observe(contentEl);

  update();

  return {
    update,
    destroy(): void {
      observer.disconnect();
      topFade.remove();
      bottomFade.remove();
    },
  };
}
