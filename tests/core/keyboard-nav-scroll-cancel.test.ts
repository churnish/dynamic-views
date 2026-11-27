import { afterEach, describe, expect, it, vi } from 'vitest';
import { cancelPendingReveal } from '../../src/core/keyboard-nav/card-reveal';
import { makeScrollPort } from '../helpers/scroll-port';
import { makeGridRects, pressArrow } from '../helpers/virtual-card-rects';

/**
 * A reveal's post-scroll correction re-samples the port for up to
 * SCROLL_SETTLE_SAMPLES intervals, re-asserting the target's edge on each one.
 * Left running under a genuine user scroll it re-asserts over the user's own
 * input, so a wheel event on the port must clear the scheduled sample
 * immediately rather than let it fire.
 */
describe('post-reveal correction cancellation', () => {
  afterEach(() => {
    cancelPendingReveal();
    vi.restoreAllMocks();
    document.body.empty();
  });

  it('cancels a pending correction on a wheel event over the scroll port', () => {
    const port = makeScrollPort();
    // Side by side: ArrowRight from card 0 lands on card 1, whose bottom the
    // port clips, so its plan is 'nearest' — the reveal path that schedules a
    // correction synchronously, with no frame delay to drive in this test.
    const { cards, rects } = makeGridRects(
      [
        { x: 0, y: 300 },
        { x: 100, y: 350, h: 100 },
      ],
      { w: 80, h: 60 },
      port
    );

    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout');

    pressArrow('ArrowRight', cards[0], rects);

    expect(cards[1].scrollIntoView).toHaveBeenCalledWith({
      block: 'nearest',
      behavior: 'smooth',
    });
    expect(setTimeoutSpy).toHaveBeenCalled();
    const scheduledId = setTimeoutSpy.mock.results.at(-1)?.value;

    port.dispatchEvent(new Event('wheel', { bubbles: true, cancelable: true }));

    expect(clearTimeoutSpy).toHaveBeenCalledWith(scheduledId);
  });
});
