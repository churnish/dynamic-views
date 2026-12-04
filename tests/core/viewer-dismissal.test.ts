import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  armViewerDismissal,
  isViewerDismissing,
} from '../../src/core/viewer-dismissal';

describe('viewer dismissal flag', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads as dismissing for the armed window only', () => {
    vi.useFakeTimers();
    const card = document.createElement('div');
    expect(isViewerDismissing(card)).toBe(false);
    armViewerDismissal(card, 300);
    expect(isViewerDismissing(card)).toBe(true);
    vi.advanceTimersByTime(299);
    expect(isViewerDismissing(card)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isViewerDismissing(card)).toBe(false);
  });

  // A second close of the same card's image viewer inside the first window
  it('lasts the full window from the latest arm', () => {
    vi.useFakeTimers();
    const card = document.createElement('div');
    armViewerDismissal(card, 300);
    vi.advanceTimersByTime(200);
    armViewerDismissal(card, 300);

    // Past the first arm's window
    vi.advanceTimersByTime(299);
    expect(isViewerDismissing(card)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isViewerDismissing(card)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
