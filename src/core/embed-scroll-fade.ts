/**
 * Soft fade at the top and bottom edge of an embedded view, so a capped embed
 * reads as scrollable rather than cut off.
 *
 * Kept out of scroll-gradient.ts: that module masks small inline elements
 * horizontally, this drives opacity on a scroll container vertically —
 * different axis, element and mechanism.
 *
 * A scroll listener writing a custom property is the only approach that works.
 * CSS scroll-driven animations were tried and rejected on-device: an
 * `animation-timeline` on `.bases-view`, or on any ancestor of Masonry/Grid's
 * absolutely positioned cards, breaks card rendering outright on both engines,
 * and hosting the timeline elsewhere leaves the pseudo-elements unpainted on
 * WebKit. See docs/dev/embed-scroll-fade.md.
 */

import { getOwnerWindow } from '../utils/owner-window';

/** Fade distance in px. The strip height in _grid-masonry-shared.scss must match. */
export const FADE_DISTANCE = 28;

/**
 * The bottom strip is a real element, not `::after`.
 *
 * app.css paints its drag-drop tint on `.bases-view.is-being-dragged-over::after`
 * and an element has only one `::after`. A plugin rule there outranks it, so
 * either the drop target or the fade had to lose for the duration of a drag.
 * A child element sidesteps the collision entirely and both survive.
 *
 * The top strip stays as `::before`, which nothing competes for.
 */
const BOTTOM_FADE_CLASS = 'dynamic-views-embed-fade-bottom';

const FADE_TOP_VAR = '--dynamic-views-fade-top';
const FADE_BOTTOM_VAR = '--dynamic-views-fade-bottom';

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
  /** Stop observing and clear the variables. */
  destroy(): void;
}

/**
 * Drive the two fade variables on an embedded view's scroller.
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

  const bottomFade = createDiv(BOTTOM_FADE_CLASS);

  const update = (): void => {
    // Re-attach rather than assume: a re-render can empty the scroller, and a
    // detached strip fails silently — the fade just stops appearing.
    if (bottomFade.parentElement !== scrollEl) scrollEl.appendChild(bottomFade);
    const { top, bottom } = computeEdgeFade(
      scrollEl.scrollTop,
      scrollEl.scrollHeight,
      scrollEl.clientHeight
    );
    // Runs on every scroll event, so skip the style write when nothing moved —
    // at rest and past the fade distance the values pin to 0 and 1.
    if (top !== lastTop) {
      lastTop = top;
      scrollEl.style.setProperty(FADE_TOP_VAR, String(top));
    }
    if (bottom !== lastBottom) {
      lastBottom = bottom;
      scrollEl.style.setProperty(FADE_BOTTOM_VAR, String(bottom));
    }
  };

  // Derived from the element, never a bare global — this runs in popouts.
  const win = getOwnerWindow(scrollEl);
  const observer = new win.ResizeObserver(update);
  observer.observe(scrollEl);
  if (contentEl !== scrollEl) observer.observe(contentEl);

  update();

  return {
    update,
    destroy(): void {
      observer.disconnect();
      bottomFade.remove();
      scrollEl.style.removeProperty(FADE_TOP_VAR);
      scrollEl.style.removeProperty(FADE_BOTTOM_VAR);
    },
  };
}
