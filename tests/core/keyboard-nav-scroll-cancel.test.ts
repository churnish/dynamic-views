import { describe, expect, it, vi } from 'vitest';
import { handleArrowNavigation } from '../../src/core/keyboard-nav';

/**
 * A reveal's post-scroll correction re-samples the port for up to
 * SCROLL_SETTLE_SAMPLES intervals, re-asserting the target's edge on each one.
 * Left running under a genuine user scroll it re-asserts over the user's own
 * input, so a wheel event on the port must clear the scheduled sample
 * immediately rather than let it fire.
 */
function rect(
  left: number,
  top: number,
  width: number,
  height: number
): DOMRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({}),
  };
}

describe('post-reveal correction cancellation', () => {
  it('cancels a pending correction on a wheel event over the scroll port', () => {
    const port = document.createElement('div');
    port.style.overflowY = 'auto';
    // scrollHeight/clientHeight are getter-only in jsdom; a direct assignment
    // throws under strict mode, which every ES module runs in.
    Object.defineProperty(port, 'scrollHeight', {
      value: 1000,
      configurable: true,
    });
    Object.defineProperty(port, 'clientHeight', {
      value: 400,
      configurable: true,
    });
    port.getBoundingClientRect = () => rect(0, 0, 800, 400);
    document.body.appendChild(port);

    const container = document.createElement('div');
    port.appendChild(container);

    // Two cards side by side, both inside the port's visible band, so ArrowRight
    // targets cardB with a plan of 'nearest' — the reveal path that schedules a
    // correction synchronously, with no RAF delay to drive in this test.
    const cardA = document.createElement('div');
    cardA.className = 'card';
    cardA.tabIndex = 0;
    cardA.getBoundingClientRect = () => rect(0, 100, 80, 60);
    container.appendChild(cardA);

    const cardB = document.createElement('div');
    cardB.className = 'card';
    cardB.tabIndex = 0;
    cardB.scrollIntoView = vi.fn();
    cardB.getBoundingClientRect = () => rect(100, 100, 80, 60);
    container.appendChild(cardB);

    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout');

    handleArrowNavigation(
      new KeyboardEvent('keydown', { key: 'ArrowRight' }),
      cardA,
      container
    );

    expect(setTimeoutSpy).toHaveBeenCalled();
    const scheduledId = setTimeoutSpy.mock.results.at(-1)?.value;

    port.dispatchEvent(new Event('wheel', { bubbles: true, cancelable: true }));

    expect(clearTimeoutSpy).toHaveBeenCalledWith(scheduledId);
  });
});
