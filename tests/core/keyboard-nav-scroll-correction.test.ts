import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cancelPendingReveal,
  revealIfClipped,
} from '../../src/core/keyboard-nav/card-reveal';
import { setKeyboardNavActive } from '../../src/core/keyboard-nav/focus-state';
import { installFakeRaf, type FakeRaf } from '../helpers/frame-queue';
import {
  makeCard,
  makeGridContainer,
  makeScrollPort,
  rect,
} from '../helpers/scroll-port';
import { makeGridRects, pressArrow } from '../helpers/virtual-card-rects';

/**
 * After a reveal's scroll, the post-scroll correction samples the port until the scroll stops, then judges the landing once: an aligned reveal is held to its edge within a few pixels, a `nearest` one only to fitting. It corrects at most once, stops early once the landing holds, and stands down for a newer reveal, a deactivation or a user scroll. Driven through the public reveals, with the port's scrollTop moved by hand between samples.
 */

/** SCROLL_SETTLE_INTERVAL_MS, SCROLL_SETTLE_SAMPLES and SCROLL_DRIFT_TOLERANCE, written out so the suite pins them. */
const SAMPLE_MS = 120;
const SAMPLE_CEILING = 12;
const TOLERANCE = 4;

const CARD_HEIGHT = 100;

interface Fixture {
  port: HTMLElement;
  container: HTMLElement;
  card: HTMLElement;
}

/** A 400px port, and a card `contentTop` down its content whose on-screen top follows the port's scrollTop. */
function setup(contentTop: number, scrollTop = 0): Fixture {
  const port = makeScrollPort({ rect: rect(0, 0, 80, 400), scrollTop });
  const container = makeGridContainer(port);
  setKeyboardNavActive(container, true, { animate: false });
  const card = makeCard(container, () =>
    rect(0, contentTop - port.scrollTop, 80, CARD_HEIGHT)
  );
  return { port, container, card };
}

function sample(count = 1): void {
  vi.advanceTimersByTime(SAMPLE_MS * count);
}

/** The corrective scrolls of `port`, which are instant where the reveal's own was smooth. */
function correctionsOf(port: HTMLElement): unknown[][] {
  // The reveal calls the options form only, which the mock's types, read off the last overload, cannot express
  const calls = vi.mocked(port.scrollTo).mock.calls as unknown as [
    ScrollToOptions,
  ][];
  return calls.filter(([options]) => options.behavior === 'auto');
}

describe('post-scroll correction', () => {
  let raf: FakeRaf;

  beforeEach(() => {
    vi.useFakeTimers();
    raf = installFakeRaf();
  });

  afterEach(() => {
    cancelPendingReveal();
    raf.restore();
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.empty();
  });

  /** Reveal a card the pane is about to bring in from `contentTop`, running the reveal's two frames so its scroll and correction start. */
  function revealFrom(contentTop: number, scrollTop = 0): Fixture {
    const fixture = setup(contentTop, scrollTop);
    revealIfClipped(fixture.card, fixture.port);
    raf.flush();
    raf.flush();
    return fixture;
  }

  it('waits for the scroll to stop before judging it, however far off it is mid-way', () => {
    // 1000px down: bottom-aligned once scrollTop reaches 700
    const { port } = revealFrom(1000);
    expect(port.scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 700,
      behavior: 'smooth',
    });
    for (const scrollTop of [300, 600, 650]) {
      port.scrollTop = scrollTop;
      sample();
    }
    expect(correctionsOf(port)).toHaveLength(0);
    // Stopped 50px short of the bottom edge
    sample();
    expect(correctionsOf(port)).toEqual([[{ top: 700, behavior: 'auto' }]]);
  });

  // The glide stop's reveal after a Tab takes back a few pixels, so it jumps as a held arrow key's reveal does
  it('jumps without the smooth scroll when asked to be instant', () => {
    const { card, port } = setup(1000);
    revealIfClipped(card, port, { instant: true });
    expect(port.scrollTo).toHaveBeenCalledWith({
      top: 700,
      behavior: 'instant',
    });
    expect(port.scrollTo).not.toHaveBeenCalledWith(
      expect.objectContaining({ behavior: 'smooth' })
    );
  });

  // A Tab's glide hold and a momentum stop hide the view scroller's overflow, and programmatic scrolls still move it
  it('reveals in the view scroller while its overflow is hidden', () => {
    const { card, port } = setup(1000);
    port.style.overflowY = 'hidden';
    revealIfClipped(card, port, { instant: true });
    expect(port.scrollTo).toHaveBeenCalledWith({
      top: 700,
      behavior: 'instant',
    });
  });

  it('plans an arrow press against the view scroller while its overflow is hidden', () => {
    const port = makeScrollPort({ rect: rect(0, 0, 400, 400) });
    port.style.overflowY = 'hidden';
    const grid = makeGridRects(
      [
        { x: 0, y: 300 },
        { x: 0, y: 420 },
      ],
      { w: 80, h: 60 },
      port
    );
    setKeyboardNavActive(grid.container, true, { animate: false });
    pressArrow('ArrowDown', grid, 0);
    raf.flush();
    raf.flush();
    // Bottom-aligned in the view's own pane, not left to the browser's scrollIntoView
    expect(port.scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 80,
      behavior: 'smooth',
    });
    expect(grid.cards[1].scrollIntoView).not.toHaveBeenCalled();
  });

  it('falls through to the note around a view whose hidden overflow has nothing to scroll', () => {
    const note = makeScrollPort({ rect: rect(0, 0, 80, 400) });
    const view = makeScrollPort({
      rect: rect(0, 0, 80, 400),
      scrollHeight: 400,
      parent: note,
    });
    view.style.overflowY = 'hidden';
    const card = makeCard(view, rect(0, 420, 80, 60));
    revealIfClipped(card, view, { instant: true });
    expect(view.scrollTo).not.toHaveBeenCalled();
    expect(note.scrollTo).toHaveBeenCalledWith({
      top: 80,
      behavior: 'instant',
    });
  });

  it("holds an end landing to the port's bottom scroll padding", () => {
    const fixture = setup(1000);
    fixture.port.style.scrollPaddingBottom = '6px';
    revealIfClipped(fixture.card, fixture.port);
    raf.flush();
    raf.flush();
    // Flush with the port's bottom edge, 6px past the padding line
    fixture.port.scrollTop = 700;
    sample(2);
    expect(correctionsOf(fixture.port)).toEqual([
      [{ top: 706, behavior: 'auto' }],
    ]);
  });

  it('reads the landing line once, when the correction starts', () => {
    const { port } = revealFrom(1000);
    port.style.scrollPaddingBottom = '6px';
    // On the line the correction started with, though 6px past the padding the port has since gained
    port.scrollTop = 700;
    sample(4);
    expect(correctionsOf(port)).toHaveLength(0);
  });

  it("holds a start landing to the port's scroll padding plus the target's own scroll margin", () => {
    const fixture = setup(100, 500);
    fixture.port.style.scrollPaddingTop = '8px';
    fixture.card.style.scrollMarginTop = '10px';
    revealIfClipped(fixture.card, fixture.port);
    raf.flush();
    raf.flush();
    // Top 18px into the port: on its landing line, which the padding alone would put 10px higher
    expect(fixture.port.scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 82,
      behavior: 'smooth',
    });
    fixture.port.scrollTop = 82;
    sample(4);
    expect(correctionsOf(fixture.port)).toHaveLength(0);
  });

  it('corrects a start landing further off its line than the tolerance, and not one within it', () => {
    const within = setup(100, 500);
    revealIfClipped(within.card, within.port);
    raf.flush();
    raf.flush();
    within.port.scrollTop = 100 - TOLERANCE;
    sample(4);
    expect(correctionsOf(within.port)).toHaveLength(0);

    const beyond = setup(100, 500);
    revealIfClipped(beyond.card, beyond.port);
    raf.flush();
    raf.flush();
    beyond.port.scrollTop = 100 - TOLERANCE - 1;
    sample(2);
    expect(correctionsOf(beyond.port)).toEqual([
      [{ top: 100, behavior: 'auto' }],
    ]);
  });

  describe('nearest', () => {
    /** ArrowRight onto a card whose bottom the port clips, the reveal that plans `nearest`, returning the port. The card's on-screen top follows the port's scrollTop. */
    function pressOntoClippedCard(): HTMLElement {
      const port = makeScrollPort({ rect: rect(0, 0, 400, 400) });
      const grid = makeGridRects(
        [
          { x: 0, y: 300 },
          { x: 100, y: 350, h: CARD_HEIGHT },
        ],
        { w: 80, h: 60 },
        port
      );
      setKeyboardNavActive(grid.container, true, { animate: false });
      grid.cards[1].getBoundingClientRect = () =>
        rect(100, 350 - port.scrollTop, 80, CARD_HEIGHT);
      pressArrow('ArrowRight', grid, 0);
      return port;
    }

    it('starts at once and corrects a target the settled scroll still clips', () => {
      const port = pressOntoClippedCard();
      // The least scroll that brings the target's bottom in
      expect(port.scrollTo).toHaveBeenCalledExactlyOnceWith({
        top: 50,
        behavior: 'smooth',
      });
      sample(2);
      expect(correctionsOf(port)).toEqual([[{ top: 50, behavior: 'auto' }]]);
    });

    it('leaves a target that fits, wherever in the port it settled', () => {
      const port = pressOntoClippedCard();
      port.scrollTop = 50;
      sample(4);
      expect(correctionsOf(port)).toHaveLength(0);
    });
  });

  describe('a target already wholly in view', () => {
    /** Two cards side by side, both wholly inside the port. */
    function makeVisibleRow() {
      const port = makeScrollPort({ rect: rect(0, 0, 400, 400) });
      const row = makeGridRects(
        [
          { x: 0, y: 100 },
          { x: 100, y: 100 },
        ],
        { w: 80, h: 60 },
        port
      );
      return { port, row };
    }

    it('scrolls nowhere, reports no scroll and starts no correction when no reveal is in flight', () => {
      const { port, row } = makeVisibleRow();
      const onSmoothScroll = vi.fn();
      // Not vi.getTimerCount(): jsdom's focus() queues a selectionchange timer of its own
      const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
      pressArrow('ArrowRight', { ...row, onSmoothScroll }, 0);
      expect(port.scrollTo).not.toHaveBeenCalled();
      expect(onSmoothScroll).not.toHaveBeenCalled();
      expect(setTimeoutSpy).not.toHaveBeenCalledWith(
        expect.any(Function),
        SAMPLE_MS
      );
    });

    it('keeps the nearest scroll while an earlier reveal is in flight, and stands that reveal down', () => {
      const earlier = setup(1000);
      revealIfClipped(earlier.card, earlier.port);
      const { port, row } = makeVisibleRow();
      const onSmoothScroll = vi.fn();
      pressArrow('ArrowRight', { ...row, onSmoothScroll }, 0);
      // Nowhere further: the target already fits
      expect(port.scrollTo).toHaveBeenCalledExactlyOnceWith({
        top: 0,
        behavior: 'smooth',
      });
      // A scroll that moves nothing fires no scrollend, so reporting it would hold the view's writes for the guard's whole ceiling
      expect(onSmoothScroll).not.toHaveBeenCalled();
      raf.flush();
      raf.flush();
      expect(earlier.port.scrollTo).not.toHaveBeenCalled();
    });
  });

  it('corrects at most once, then stops watching', () => {
    const { port } = revealFrom(1000);
    port.scrollTop = 600;
    sample(2);
    expect(correctionsOf(port)).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    sample(SAMPLE_CEILING);
    expect(correctionsOf(port)).toHaveLength(1);
  });

  it('stops watching once the landing has held for three samples, well before the ceiling', () => {
    const { port } = revealFrom(1000);
    port.scrollTop = 700;
    // The first sample has nothing to compare against, so the landing holds from the second
    sample(3);
    expect(vi.getTimerCount()).toBe(1);
    sample();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts the held count over when the pane moves again', () => {
    const { port } = revealFrom(1000);
    port.scrollTop = 700;
    sample(3);
    // A late mount shifts the pane after two settled samples
    port.scrollTop = 701;
    sample(3);
    expect(vi.getTimerCount()).toBe(1);
    sample();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('gives up without correcting a scroll that never stops', () => {
    const { port } = revealFrom(1000);
    for (let i = 0; i < SAMPLE_CEILING - 1; i++) {
      port.scrollTop = 10 * (i + 1);
      sample();
      expect(vi.getTimerCount()).toBe(1);
    }
    port.scrollTop += 10;
    sample();
    expect(vi.getTimerCount()).toBe(0);
    expect(correctionsOf(port)).toHaveLength(0);
  });

  describe('cancellation', () => {
    it('stands down when a newer reveal takes over', () => {
      const first = revealFrom(1000);
      first.port.scrollTop = 600;
      const second = setup(2000);
      revealIfClipped(second.card, second.port);
      sample(SAMPLE_CEILING);
      expect(correctionsOf(first.port)).toHaveLength(0);
    });

    it('stands down when the ring is switched off, as Escape does', () => {
      const { port, container } = revealFrom(1000);
      port.scrollTop = 600;
      setKeyboardNavActive(container, false);
      expect(vi.getTimerCount()).toBe(0);
      sample(SAMPLE_CEILING);
      expect(correctionsOf(port)).toHaveLength(0);
    });

    it('stops a reveal still waiting out its two frames when the ring is switched off', () => {
      const { port, container, card } = setup(1000);
      revealIfClipped(card, port);
      setKeyboardNavActive(container, false);
      raf.flush();
      raf.flush();
      expect(port.scrollTo).not.toHaveBeenCalled();
    });

    it("leaves a reveal running when another view's ring is switched off", () => {
      const { port } = revealFrom(1000);
      const otherView = setup(0).container;
      port.scrollTop = 600;
      setKeyboardNavActive(otherView, false);
      sample(2);
      expect(correctionsOf(port)).toHaveLength(1);
    });

    it('stands down on a user scroll over the port', () => {
      const { port } = revealFrom(1000);
      port.scrollTop = 600;
      port.dispatchEvent(new Event('wheel'));
      expect(vi.getTimerCount()).toBe(0);
      sample(SAMPLE_CEILING);
      expect(correctionsOf(port)).toHaveLength(0);
    });

    it('stops watching a card that has been unmounted', () => {
      const { card } = revealFrom(1000);
      card.remove();
      sample();
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
