/** Scroll pin: holds an on-screen card still across a layout pass by measuring where it moved, rather than predicting the move from the layout model. */

import { getOwnerWindow } from '../utils/owner-window';

/** Where one on-screen card sat before a layout pass: top on screen, and height. */
export interface ScrollPinSample {
  el: HTMLElement;
  top: number;
  height: number;
}

export interface ScrollPin {
  paneWidth: number;
  samples: ScrollPinSample[];
}

/** Whether the browser itself holds content in place when content above it resizes: Chromium yes, and WebKit from Safari 27, whose scroll anchoring the iPhone's Obsidian WebView already runs (measured September 2026). */
const NATIVE_SCROLL_ANCHORING =
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('overflow-anchor', 'auto');

/** Whether the browser anchors this scroller itself: native anchoring, not switched off on the scroller. The iOS full screen lift switches it off, since WebKit counts the lift's slide as the anchor moving. */
export function scrollerAnchors(scrollEl: HTMLElement): boolean {
  return (
    NATIVE_SCROLL_ANCHORING &&
    getOwnerWindow(scrollEl)
      .getComputedStyle(scrollEl)
      .getPropertyValue('overflow-anchor') !== 'none'
  );
}

/** How far a pane width or a card height may move and still count as unchanged — sub-pixel layout noise, not a resize. */
const PIN_TOLERANCE_PX = 0.5;

/** Sample every card in `cards` that shows in the pane, in the order given, or null when the pane is collapsed or no card shows. */
export function captureScrollPin(
  scrollEl: HTMLElement,
  cards: Iterable<HTMLElement>
): ScrollPin | null {
  const pane = scrollEl.getBoundingClientRect();
  if (pane.height === 0) return null;
  const samples: ScrollPinSample[] = [];
  for (const el of cards) {
    const rect = el.getBoundingClientRect();
    if (rect.height > 0 && rect.bottom > pane.top && rect.top < pane.bottom) {
      samples.push({ el, top: rect.top, height: rect.height });
    }
  }
  return samples.length > 0 ? { paneWidth: pane.width, samples } : null;
}

/** How far the pinned card has moved on screen since the capture: the first sample still connected and at its sampled height, else the first connected one. Null when the pane width changed or no sample is connected. */
export function scrollPinDrift(
  pin: ScrollPin,
  scrollEl: HTMLElement
): number | null {
  const pane = scrollEl.getBoundingClientRect();
  // A width change reflows every row, and re-anchoring after one is the resize settle pass's job
  if (Math.abs(pane.width - pin.paneWidth) > PIN_TOLERANCE_PX) return null;
  let firstConnectedDrift: number | null = null;
  for (const sample of pin.samples) {
    if (!sample.el.isConnected) continue;
    const rect = sample.el.getBoundingClientRect();
    // On screen, not against the pane top: the iOS full screen lift slides the scroller while its cards hold still, and WebKit advances a running slide between the capture and this read, so a pane-relative drift turned the slide into a scrollTop write. A pass changes nothing outside the scroller, so the pane moves on screen only by such a transform.
    const drift = rect.top - sample.top;
    if (Math.abs(rect.height - sample.height) <= PIN_TOLERANCE_PX) return drift;
    // A card that resized still moved only by the rows above it, the delta the model anchor measured, so a pass that resizes everything on screen (the deferred-mount lock release) keeps its correction
    firstConnectedDrift ??= drift;
  }
  return firstConnectedDrift;
}
