import { describe, expect, it, vi } from 'vitest';
import { watchUserScrollIntent } from '../../src/core/user-scroll-intent';

/**
 * The DOM `scroll` event can't tell a user scroll from a script-driven one, so
 * watchUserScrollIntent listens for the inputs that precede a real one
 * instead. These drive every listener the module installs, plus the one
 * exemption — a scroll key a card handler already consumed must not count.
 */
describe('watchUserScrollIntent', () => {
  function mountScrollEl(): HTMLElement {
    const el = document.createElement('div');
    document.body.appendChild(el);
    return el;
  }

  it('fires on a wheel event', () => {
    const el = mountScrollEl();
    const onIntent = vi.fn();
    watchUserScrollIntent(el, onIntent);

    el.dispatchEvent(new Event('wheel', { bubbles: true, cancelable: true }));

    expect(onIntent).toHaveBeenCalledTimes(1);
  });

  it('fires on a touchstart event', () => {
    const el = mountScrollEl();
    const onIntent = vi.fn();
    watchUserScrollIntent(el, onIntent);

    el.dispatchEvent(
      new Event('touchstart', { bubbles: true, cancelable: true })
    );

    expect(onIntent).toHaveBeenCalledTimes(1);
  });

  // A finger already down when the watch starts raises no touchstart, so its drag is caught on the first move instead.
  it('fires on a touchmove event', () => {
    const el = mountScrollEl();
    const onIntent = vi.fn();
    watchUserScrollIntent(el, onIntent);

    el.dispatchEvent(
      new Event('touchmove', { bubbles: true, cancelable: true })
    );

    expect(onIntent).toHaveBeenCalledTimes(1);
  });

  // Covers scrollbar drag and middle-click autoscroll, neither of which raises wheel, touchstart or keydown.
  it('fires on a pointerdown event', () => {
    const el = mountScrollEl();
    const onIntent = vi.fn();
    watchUserScrollIntent(el, onIntent);

    el.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, cancelable: true })
    );

    expect(onIntent).toHaveBeenCalledTimes(1);
  });

  it('fires on an unconsumed scroll key', () => {
    const el = mountScrollEl();
    const onIntent = vi.fn();
    watchUserScrollIntent(el, onIntent);

    el.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'PageDown',
        bubbles: true,
        cancelable: true,
      })
    );

    expect(onIntent).toHaveBeenCalledTimes(1);
  });

  // With nothing focused, as after a click on the pane, a scroll key targets body, which the scroller never sees
  it('fires on an unconsumed scroll key aimed at body', () => {
    const el = mountScrollEl();
    const onIntent = vi.fn();
    watchUserScrollIntent(el, onIntent);

    document.body.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'PageDown',
        bubbles: true,
        cancelable: true,
      })
    );

    expect(onIntent).toHaveBeenCalledTimes(1);
  });

  it('does not fire on a scroll key aimed at another pane', () => {
    const el = mountScrollEl();
    const otherPane = mountScrollEl();
    const onIntent = vi.fn();
    watchUserScrollIntent(el, onIntent);

    otherPane.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'PageDown',
        bubbles: true,
        cancelable: true,
      })
    );

    expect(onIntent).not.toHaveBeenCalled();
  });

  // A card's own keydown handler sits on a descendant and runs in the target
  // phase, ahead of this bubble-phase listener, calling preventDefault() on the
  // keys it acts on — arrow navigation, Enter/Space to open. Those presses must
  // not read as scroll intent.
  it('does not fire when the same key was already consumed', () => {
    const el = mountScrollEl();
    const card = document.createElement('div');
    el.appendChild(card);
    card.addEventListener('keydown', (e) => e.preventDefault());
    const onIntent = vi.fn();
    watchUserScrollIntent(el, onIntent);

    card.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        bubbles: true,
        cancelable: true,
      })
    );

    expect(onIntent).not.toHaveBeenCalled();
  });

  it('does not fire on a key that never scrolls', () => {
    const el = mountScrollEl();
    const onIntent = vi.fn();
    watchUserScrollIntent(el, onIntent);

    el.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'a',
        bubbles: true,
        cancelable: true,
      })
    );

    expect(onIntent).not.toHaveBeenCalled();
  });

  it('fires at most once per watch', () => {
    const el = mountScrollEl();
    const onIntent = vi.fn();
    watchUserScrollIntent(el, onIntent);

    el.dispatchEvent(new Event('wheel', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new Event('wheel', { bubbles: true, cancelable: true }));

    expect(onIntent).toHaveBeenCalledTimes(1);
  });

  it('disposer removes every listener', () => {
    const el = mountScrollEl();
    const onIntent = vi.fn();
    const dispose = watchUserScrollIntent(el, onIntent);

    dispose();
    el.dispatchEvent(new Event('wheel', { bubbles: true, cancelable: true }));
    el.dispatchEvent(
      new Event('touchstart', { bubbles: true, cancelable: true })
    );
    el.dispatchEvent(
      new Event('touchmove', { bubbles: true, cancelable: true })
    );
    el.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, cancelable: true })
    );
    el.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        bubbles: true,
        cancelable: true,
      })
    );

    expect(onIntent).not.toHaveBeenCalled();
  });
});
