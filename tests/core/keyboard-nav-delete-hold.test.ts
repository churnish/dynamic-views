import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  holdKeyboardNavAcrossDelete,
  initializeContainerFocus,
  lapseKeyboardNavHold,
  readKeyboardNavHold,
  releaseKeyboardNavHold,
  setCardRingHeld,
} from '../../src/core/keyboard-nav/focus-state';

/**
 * A delete's prompts take focus off the card, and the container's focusout would switch the ring off under them. The hold suppresses that from the keypress until the prompt settles: a cancel releases it at once, and a completed delete only starts a ceiling, since its own render normally replaces the container first. The held ring stands in for `:focus` while a prompt has it.
 */

/** NAV_DELETE_HOLD_MS, written out so the suite pins the ceiling. */
const HOLD_CEILING_MS = 2000;

describe('delete hold', () => {
  let container: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds from the keypress for as long as the prompt stays open', () => {
    holdKeyboardNavAcrossDelete(container);
    vi.advanceTimersByTime(HOLD_CEILING_MS * 10);
    expect(readKeyboardNavHold(container).held).toBe(true);
  });

  it('lets a completed delete hold run out at its ceiling', () => {
    holdKeyboardNavAcrossDelete(container);
    lapseKeyboardNavHold(container);
    vi.advanceTimersByTime(HOLD_CEILING_MS - 1);
    expect(readKeyboardNavHold(container).held).toBe(true);
    vi.advanceTimersByTime(1);
    expect(readKeyboardNavHold(container).held).toBe(false);
    expect(readKeyboardNavHold(container).ceilingArmed).toBe(false);
  });

  it('restarts the ceiling when a second completed delete lapses the hold again', () => {
    holdKeyboardNavAcrossDelete(container);
    lapseKeyboardNavHold(container);
    vi.advanceTimersByTime(HOLD_CEILING_MS - 500);
    lapseKeyboardNavHold(container);
    vi.advanceTimersByTime(HOLD_CEILING_MS - 1);
    expect(readKeyboardNavHold(container).held).toBe(true);
    vi.advanceTimersByTime(1);
    expect(readKeyboardNavHold(container).held).toBe(false);
  });

  it('drops a lapsing ceiling when the next delete starts its own hold', () => {
    holdKeyboardNavAcrossDelete(container);
    lapseKeyboardNavHold(container);
    holdKeyboardNavAcrossDelete(container);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(HOLD_CEILING_MS);
    expect(readKeyboardNavHold(container).held).toBe(true);
  });

  it('releases a canceled delete at once, ceiling included', () => {
    holdKeyboardNavAcrossDelete(container);
    lapseKeyboardNavHold(container);
    releaseKeyboardNavHold(container);
    expect(readKeyboardNavHold(container).held).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('releases the hold when the container is cleaned up', () => {
    const cleanup = initializeContainerFocus(container);
    holdKeyboardNavAcrossDelete(container);
    lapseKeyboardNavHold(container);
    cleanup();
    expect(readKeyboardNavHold(container).held).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('tolerates a null container', () => {
    expect(() => {
      holdKeyboardNavAcrossDelete(null);
      lapseKeyboardNavHold(null);
      releaseKeyboardNavHold(null);
    }).not.toThrow();
  });
});

describe('setCardRingHeld', () => {
  it('marks and unmarks the card the ring is drawn on while a prompt has focus', () => {
    const card = document.createElement('div');
    setCardRingHeld(card, true);
    expect(card.classList.contains('dynamic-views-ring-held')).toBe(true);
    setCardRingHeld(card, false);
    expect(card.classList.contains('dynamic-views-ring-held')).toBe(false);
  });
});
