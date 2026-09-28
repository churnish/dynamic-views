/**
 * captureScrollPin and scrollPinDrift: which cards a pin samples, and which sample its drift is read from.
 *
 * jsdom lays nothing out, so every rect is stubbed. Each stub reads a mutable box, so a test moves or resizes a card after the capture the way a layout pass would.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { captureScrollPin, scrollPinDrift } from '../../src/bases/scroll-pin';

interface Box {
  top: number;
  height: number;
  width: number;
}

/** Stub `el`'s rect to read `box` on every call. */
function stubRect(el: HTMLElement, box: Box): void {
  el.getBoundingClientRect = () => ({
    top: box.top,
    bottom: box.top + box.height,
    left: 0,
    right: box.width,
    width: box.width,
    height: box.height,
    x: 0,
    y: box.top,
    toJSON: () => ({}),
  });
}

/** A 500px-tall pane whose top sits 100px down the window. */
function makePane(): { scrollEl: HTMLElement; box: Box } {
  const scrollEl = document.createElement('div');
  document.body.appendChild(scrollEl);
  const box = { top: 100, height: 500, width: 800 };
  stubRect(scrollEl, box);
  return { scrollEl, box };
}

/** A card attached to the document, with its rect at `top` and `height` in window coordinates. */
function makeCard(top: number, height: number): { el: HTMLElement; box: Box } {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const box = { top, height, width: 200 };
  stubRect(el, box);
  return { el, box };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('captureScrollPin', () => {
  it('keeps only the cards that show in the pane, in the order given', () => {
    const { scrollEl } = makePane();
    const above = makeCard(0, 90);
    const overhangingTop = makeCard(50, 100);
    const inside = makeCard(300, 100);
    const overhangingBottom = makeCard(550, 100);
    const below = makeCard(600, 100);
    const collapsed = makeCard(400, 0);

    const pin = captureScrollPin(scrollEl, [
      above.el,
      overhangingTop.el,
      inside.el,
      overhangingBottom.el,
      below.el,
      collapsed.el,
    ]);

    expect(pin).not.toBeNull();
    expect(pin!.paneWidth).toBe(800);
    expect(pin!.samples).toEqual([
      { el: overhangingTop.el, top: 50, height: 100 },
      { el: inside.el, top: 300, height: 100 },
      { el: overhangingBottom.el, top: 550, height: 100 },
    ]);
  });

  it('returns null when no card shows in the pane', () => {
    const { scrollEl } = makePane();
    const below = makeCard(700, 100);

    expect(captureScrollPin(scrollEl, [below.el])).toBeNull();
  });

  it('returns null when the pane is collapsed', () => {
    const { scrollEl, box } = makePane();
    box.height = 0;
    const card = makeCard(100, 100);

    expect(captureScrollPin(scrollEl, [card.el])).toBeNull();
  });
});

describe('scrollPinDrift', () => {
  it('reads the drift from the first sample that kept its height', () => {
    const { scrollEl } = makePane();
    const first = makeCard(150, 100);
    const second = makeCard(260, 100);
    const pin = captureScrollPin(scrollEl, [first.el, second.el])!;

    first.box.top += 7;
    second.box.top += 7;

    expect(scrollPinDrift(pin, scrollEl)).toBe(7);
  });

  it('skips a sample whose height changed', () => {
    const { scrollEl } = makePane();
    const resized = makeCard(150, 100);
    const kept = makeCard(260, 100);
    const pin = captureScrollPin(scrollEl, [resized.el, kept.el])!;

    // The top row grew by 40, pushing the row below it down by as much
    resized.box.height = 140;
    kept.box.top += 40;

    expect(scrollPinDrift(pin, scrollEl)).toBe(40);
  });

  it('skips a sample that was detached', () => {
    const { scrollEl } = makePane();
    const unmounted = makeCard(150, 100);
    const kept = makeCard(260, 100);
    const pin = captureScrollPin(scrollEl, [unmounted.el, kept.el])!;

    unmounted.el.remove();
    kept.box.top -= 12;

    expect(scrollPinDrift(pin, scrollEl)).toBe(-12);
  });

  it('counts a height change within half a pixel as kept', () => {
    const { scrollEl } = makePane();
    const card = makeCard(150, 100);
    const pin = captureScrollPin(scrollEl, [card.el])!;

    card.box.height = 100.4;
    card.box.top += 3;

    expect(scrollPinDrift(pin, scrollEl)).toBe(3);
  });

  // The iOS full screen lift: the scroller slides up while its content drops by as much, and WebKit advances the running slide between the capture and the read
  it('reads no drift when the pane slides on screen while its cards hold still', () => {
    const { scrollEl, box } = makePane();
    const card = makeCard(150, 100);
    const pin = captureScrollPin(scrollEl, [card.el])!;

    box.top -= 40;

    expect(scrollPinDrift(pin, scrollEl)).toBe(0);
  });

  it('returns null when the pane width changed', () => {
    const { scrollEl, box } = makePane();
    const card = makeCard(150, 100);
    const pin = captureScrollPin(scrollEl, [card.el])!;

    box.width = 640;
    card.box.top += 7;

    expect(scrollPinDrift(pin, scrollEl)).toBeNull();
  });

  // The deferred-mount lock release resizes everything on screen, and still has to keep its correction
  it('reads the drift from the first connected sample when every sample changed height', () => {
    const { scrollEl } = makePane();
    const unmounted = makeCard(120, 100);
    const firstConnected = makeCard(230, 100);
    const secondConnected = makeCard(340, 100);
    const pin = captureScrollPin(scrollEl, [
      unmounted.el,
      firstConnected.el,
      secondConnected.el,
    ])!;

    unmounted.el.remove();
    firstConnected.box.height = 130;
    firstConnected.box.top += 30;
    secondConnected.box.height = 160;
    secondConnected.box.top += 60;

    expect(scrollPinDrift(pin, scrollEl)).toBe(30);
  });

  it('returns null when every sample was detached', () => {
    const { scrollEl } = makePane();
    const first = makeCard(150, 100);
    const second = makeCard(260, 100);
    const pin = captureScrollPin(scrollEl, [first.el, second.el])!;

    first.el.remove();
    second.el.remove();

    expect(scrollPinDrift(pin, scrollEl)).toBeNull();
  });
});
