import { vi, type Mock } from 'vitest';

// Mock slideshow before importing the module under test. claimPreload is a
// plain spy — this file only has to verify the handler calls it with the
// right state and acts on its return value, not reproduce its real dedup
// logic (covered separately in slideshow-preload.test.ts). The rest stays
// real: the role swap and slide classes are shared with the Slide navigator,
// and createPreloadState is the only way to build a handle.
vi.mock('../../src/core/slideshow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/slideshow')>()),
  getCachedBlobUrl: vi.fn((url: string) => url),
  claimPreload: vi.fn(),
}));

// Mock image-loader. markImageBroken is a spy the broken-frame cases assert on;
// the rest stays real, so an incoming frame standing in for an unloaded first
// frame readies the card through the actual load handler.
vi.mock('../../src/core/image-loader', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/image-loader')>()),
  markImageBroken: vi.fn(),
}));

import {
  computeScrubIndex,
  applyScrubImage,
  setupTouchSwipeNavigation,
  observeVisibilityReset,
  unobserveVisibilityReset,
} from '../../src/core/multi-image-nav';
import {
  claimPreload,
  createPreloadState,
  getCachedBlobUrl,
  type PreloadState,
} from '../../src/core/slideshow';
import { markImageBroken } from '../../src/core/image-loader';
import {
  SCROLL_THROTTLE_MS,
  SLIDESHOW_ANIMATION_MS,
} from '../../src/core/constants';

// Obsidian's addClass/removeClass extensions on HTMLElement (not present in jsdom)
function patchObsidianMethods(el: HTMLElement): void {
  (el as any).addClass = function (cls: string) {
    this.classList.add(cls);
  };
  (el as any).removeClass = function (cls: string) {
    this.classList.remove(cls);
  };
}

function firePointer(
  el: HTMLElement,
  type: string,
  init?: PointerEventInit
): void {
  el.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      ...init,
    })
  );
}

/**
 * Create a dual-image thumbnail DOM matching shared-renderer output.
 *
 * The `.bases-view` ancestor and the `.thumbnail-indicator` are both load
 * bearing: without them `scrubEl.closest('.bases-view')` and the lazy indicator
 * query resolve to null, and the scroll-restore registration and the indicator
 * exclusivity claim are skipped in every case that uses this fixture.
 */
function createDualImageThumb(): {
  thumbEl: HTMLElement;
  currImg: HTMLImageElement;
  nextImg: HTMLImageElement;
  cardEl: HTMLElement;
  basesView: HTMLElement;
  indicator: HTMLElement;
} {
  const thumbEl = document.createElement('div');
  const embedContainer = document.createElement('div');
  embedContainer.classList.add('dynamic-views-image-embed');
  thumbEl.appendChild(embedContainer);

  const currImg = document.createElement('img');
  currImg.classList.add('slideshow-img', 'slideshow-img-current');
  patchObsidianMethods(currImg);
  embedContainer.appendChild(currImg);

  const nextImg = document.createElement('img');
  nextImg.classList.add('slideshow-img', 'slideshow-img-next');
  patchObsidianMethods(nextImg);
  embedContainer.appendChild(nextImg);

  const indicator = document.createElement('div');
  indicator.classList.add('thumbnail-indicator');
  thumbEl.appendChild(indicator);

  const cardEl = document.createElement('div');
  cardEl.classList.add('card');
  cardEl.appendChild(thumbEl);

  const basesView = document.createElement('div');
  basesView.classList.add('bases-view');
  basesView.appendChild(cardEl);
  document.body.appendChild(basesView);

  return { thumbEl, currImg, nextImg, cardEl, basesView, indicator };
}

// ── computeScrubIndex ─────────────────────────────────────────────────────

describe('computeScrubIndex', () => {
  it('returns 0 for x=0', () => {
    expect(computeScrubIndex(0, 200, 5)).toBe(0);
  });

  it('returns count-1 for x=width', () => {
    expect(computeScrubIndex(200, 200, 5)).toBe(4);
  });

  it('returns correct index for midpoint', () => {
    // 100 / 200 * 5 = 2.5 → floor = 2
    expect(computeScrubIndex(100, 200, 5)).toBe(2);
  });

  it('clamps negative x to 0', () => {
    expect(computeScrubIndex(-50, 200, 5)).toBe(0);
  });

  it('handles count=1', () => {
    expect(computeScrubIndex(50, 200, 1)).toBe(0);
    expect(computeScrubIndex(200, 200, 1)).toBe(0);
  });
});

// ── applyScrubImage ───────────────────────────────────────────────────────

describe('applyScrubImage', () => {
  let imgEl: HTMLImageElement;

  beforeEach(() => {
    imgEl = document.createElement('img');
    patchObsidianMethods(imgEl);
    vi.mocked(getCachedBlobUrl).mockImplementation((url) => url);
  });

  it('adds scrub-loading for uncached external URL', () => {
    const url = 'https://example.com/img.jpg';
    applyScrubImage(imgEl, url);
    expect(imgEl.classList.contains('scrub-loading')).toBe(true);
    expect(imgEl.src).toContain(url);
  });

  it('removes scrub-loading on img load for external URL', () => {
    const url = 'https://example.com/img.jpg';
    applyScrubImage(imgEl, url);
    expect(imgEl.classList.contains('scrub-loading')).toBe(true);
    imgEl.dispatchEvent(new Event('load'));
    expect(imgEl.classList.contains('scrub-loading')).toBe(false);
  });

  it('removes scrub-loading and dynamic-views-hidden for cached URL', () => {
    const url = 'https://example.com/img.jpg';
    const blobUrl = 'blob:http://localhost/abc';
    vi.mocked(getCachedBlobUrl).mockReturnValue(blobUrl);
    imgEl.classList.add('scrub-loading');
    imgEl.classList.add('dynamic-views-hidden');

    applyScrubImage(imgEl, url);

    expect(imgEl.classList.contains('scrub-loading')).toBe(false);
    expect(imgEl.classList.contains('dynamic-views-hidden')).toBe(false);
    expect(imgEl.src).toContain(blobUrl);
  });

  it('skips src assignment when already set to resolved URL', () => {
    const url = '/local/img.jpg';
    imgEl.src = url;
    const srcBefore = imgEl.src;

    applyScrubImage(imgEl, url);

    // src should not have been re-assigned (no side effect)
    expect(imgEl.src).toBe(srcBefore);
  });

  // Android serves vault files over http://localhost/_capacitor_file_/, which
  // loads locally — hiding the frame behind the placeholder only flashes it.
  it('treats an Android local file URL as local, with no loading placeholder', () => {
    const url =
      'http://localhost/_capacitor_file_/storage/emulated/0/Vault/img.jpg';
    imgEl.classList.add('dynamic-views-hidden');

    applyScrubImage(imgEl, url);

    expect(imgEl.classList.contains('scrub-loading')).toBe(false);
    expect(imgEl.classList.contains('dynamic-views-hidden')).toBe(false);
    expect(imgEl.src).toBe(url);
  });
});

// ── setupTouchSwipeNavigation ─────────────────────────────────────────────

describe('setupTouchSwipeNavigation', () => {
  let thumbEl: HTMLElement;
  let currImg: HTMLImageElement;
  let nextImg: HTMLImageElement;
  let cardEl: HTMLElement;
  let basesView: HTMLElement;
  let indicator: HTMLElement;
  let imageUrls: string[];
  let controller: AbortController;
  let preloadState: PreloadState;
  let brokenHandler: Mock;

  beforeEach(() => {
    vi.useFakeTimers();
    ({ thumbEl, currImg, nextImg, cardEl, basesView, indicator } =
      createDualImageThumb());

    imageUrls = ['/img/a.jpg', '/img/b.jpg', '/img/c.jpg'];
    controller = new AbortController();
    brokenHandler = vi.fn();
    preloadState = createPreloadState(
      imageUrls,
      controller.signal,
      brokenHandler
    );
    vi.mocked(getCachedBlobUrl).mockImplementation((url) => url);
    vi.mocked(claimPreload).mockReset();
    vi.mocked(markImageBroken).mockClear();

    // Mock getBoundingClientRect for thumb
    thumbEl.getBoundingClientRect = vi.fn(() => ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 300,
      bottom: 50,
      width: 300,
      height: 50,
      toJSON: () => {},
    }));
  });

  afterEach(() => {
    controller.abort();
    vi.useRealTimers();
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  // ── Preload trigger ─────────────────────────────────────────────────────
  //
  // Entry is not intent. A finger landing on a scrubbable surface is as often
  // the start of a vertical scroll flick as of a swipe, so the claim waits
  // for the first frame the gesture actually commits — even though that costs
  // the first swipe on a cold card a placeholder. Every later commit claims
  // too; claimPreload's own dedup decides whether that starts new work.

  /** Wire the handler under test with this suite's shared fixtures. */
  function mountSwipe(): void {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });
  }

  /** A left swipe past the direction threshold — one committed frame change. */
  function swipeLeft(): void {
    firePointer(thumbEl, 'pointerdown', { pointerType: 'touch', clientX: 50 });
    firePointer(thumbEl, 'pointermove', { pointerType: 'touch', clientX: 38 });
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });
  }

  it('warms nothing when a finger merely lands on the surface', () => {
    mountSwipe();

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });

    expect(claimPreload).not.toHaveBeenCalled();
  });

  // The scroll flick this whole change exists for: the touch lands, the gesture
  // locks vertical, and no frame ever changes.
  it('warms nothing when the gesture locks vertical', () => {
    mountSwipe();

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
      clientY: 10,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 55,
      clientY: 25,
    });

    expect(claimPreload).not.toHaveBeenCalled();
  });

  it('claims the preload slot on the first committed frame change', () => {
    vi.mocked(claimPreload).mockReturnValue(true);
    mountSwipe();

    swipeLeft();

    expect(claimPreload).toHaveBeenCalledTimes(1);
    expect(claimPreload).toHaveBeenCalledWith(preloadState);
  });

  // Every commit claims — claimPreload's own idempotency, not anything this
  // handler tracks, is what makes a saturated active card a no-op.
  it('claims again on the next committed frame change', () => {
    vi.mocked(claimPreload).mockReturnValue(true);
    mountSwipe();

    swipeLeft();
    swipeLeft();

    expect(claimPreload).toHaveBeenCalledTimes(2);
  });

  it('enters scrub mode on pointermove > 10px delta', () => {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    // Negative delta (left swipe) — advances to next image (natural scrolling)
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 38,
    });

    expect(thumbEl.classList.contains('scrub-hover')).toBe(true);
  });

  it('does NOT enter scrub mode when vertical movement dominates', () => {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
      clientY: 10,
    });
    // deltaX=5, deltaY=15 — vertical dominates → direction locked to vertical
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 55,
      clientY: 25,
    });

    expect(thumbEl.classList.contains('scrub-hover')).toBe(false);
    // No animation classes on children
    const imgs = thumbEl.querySelectorAll('.slideshow-img');
    for (const img of imgs) {
      expect(img.classList.contains('slideshow-exit-left')).toBe(false);
      expect(img.classList.contains('slideshow-exit-right')).toBe(false);
      expect(img.classList.contains('slideshow-enter-left')).toBe(false);
      expect(img.classList.contains('slideshow-enter-right')).toBe(false);
    }

    // Subsequent horizontal move past threshold — STILL no scrub (locked to vertical)
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 70,
      clientY: 30,
    });

    expect(thumbEl.classList.contains('scrub-hover')).toBe(false);
  });

  it('does NOT enter scrub mode on pointermove < 10px delta', () => {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 55,
    });

    expect(thumbEl.classList.contains('scrub-hover')).toBe(false);
  });

  it('fires onFrameChange exactly once for a committed swipe', () => {
    const onFrameChange = vi.fn();
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
      onFrameChange,
    });

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 38,
    });

    expect(onFrameChange).toHaveBeenCalledTimes(1);
  });

  it('does NOT fire onFrameChange below the movement threshold', () => {
    const onFrameChange = vi.fn();
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
      onFrameChange,
    });

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 55,
    });

    expect(onFrameChange).not.toHaveBeenCalled();
  });

  it('applies animation classes on swipe (left swipe → exit-left + enter-left = next)', () => {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    // Left swipe (negative delta) → next image (natural scrolling)
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 38,
    });

    expect(currImg.classList.contains('slideshow-exit-left')).toBe(true);
    expect(nextImg.classList.contains('slideshow-enter-left')).toBe(true);
    expect(nextImg.src).toContain('/img/b.jpg');
  });

  it('applies correct direction for right swipe (exit-right + enter-right = previous)', () => {
    // Advance to index 1 first via left swipe
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    // Left swipe to advance to index 1
    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 38,
    });
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });

    // Finish animation to swap roles
    vi.runAllTimers();

    // Right swipe to go back — re-query after role swap
    const newCurr = thumbEl.querySelector<HTMLImageElement>(
      '.slideshow-img-current'
    )!;
    const newNext = thumbEl.querySelector<HTMLImageElement>(
      '.slideshow-img-next'
    )!;

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    // Positive delta → previous image
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 62,
    });

    expect(newCurr.classList.contains('slideshow-exit-right')).toBe(true);
    expect(newNext.classList.contains('slideshow-enter-right')).toBe(true);
  });

  it('cancel-and-restart: finishes previous animation before starting new one', () => {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    // First swipe (left — advance)
    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 38,
    });
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });

    // Animation is in progress — exit-left on currImg
    expect(currImg.classList.contains('slideshow-exit-left')).toBe(true);

    // Second swipe (left again) — should cancel first and start new
    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 38,
    });

    // After cancel-and-restart, roles should have swapped (finishSwipeAnimation ran)
    // The new current img should now have the exit class
    const newCurr = thumbEl.querySelector<HTMLImageElement>(
      '.slideshow-img-current'
    )!;
    const newNext = thumbEl.querySelector<HTMLImageElement>(
      '.slideshow-img-next'
    )!;
    expect(newCurr.classList.contains('slideshow-exit-left')).toBe(true);
    expect(newNext.classList.contains('slideshow-enter-left')).toBe(true);
  });

  it('suppresses click after scrub on pointerup', () => {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 62,
    });
    firePointer(thumbEl, 'pointerup', {
      pointerType: 'touch',
      clientX: 62,
    });

    const clickHandler = vi.fn();
    cardEl.addEventListener('click', clickHandler);
    cardEl.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true })
    );
    expect(clickHandler).not.toHaveBeenCalled();
  });

  it('does NOT suppress click when no scrub occurred', () => {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    // No move above threshold
    firePointer(thumbEl, 'pointerup', {
      pointerType: 'touch',
      clientX: 50,
    });

    const clickHandler = vi.fn();
    cardEl.addEventListener('click', clickHandler);
    cardEl.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true })
    );
    expect(clickHandler).toHaveBeenCalledTimes(1);
  });

  it('click suppressor expires after 300ms (does not eat next deliberate tap)', () => {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    // Horizontal swipe to enter scrub mode
    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 62,
    });
    firePointer(thumbEl, 'pointerup', {
      pointerType: 'touch',
      clientX: 62,
    });

    // Wait for click suppressor to expire
    vi.advanceTimersByTime(301);

    // Next click should NOT be suppressed
    const clickHandler = vi.fn();
    cardEl.addEventListener('click', clickHandler);
    cardEl.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true })
    );
    expect(clickHandler).toHaveBeenCalledTimes(1);
  });

  it('cleans up on pointercancel', () => {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 62,
    });
    expect(thumbEl.classList.contains('scrub-hover')).toBe(true);

    firePointer(thumbEl, 'pointercancel', { pointerType: 'touch' });
    expect(thumbEl.classList.contains('scrub-hover')).toBe(false);
  });

  it('ignores mouse pointer events', () => {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'mouse',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'mouse',
      clientX: 62,
    });

    expect(thumbEl.classList.contains('scrub-hover')).toBe(false);
    expect(claimPreload).not.toHaveBeenCalled();
  });

  it('reset function cancels animation, resets index, and restores images', () => {
    const reset = setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    // Swipe to advance
    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 62,
    });

    // Call reset while the animation is in progress
    reset();

    // After reset: current img shows first URL
    const curr = thumbEl.querySelector<HTMLImageElement>(
      '.slideshow-img-current'
    )!;
    expect(curr.src).toContain('/img/a.jpg');
    // Animation classes removed
    expect(curr.classList.contains('slideshow-exit-right')).toBe(false);
    expect(curr.classList.contains('slideshow-exit-left')).toBe(false);
  });

  it('signal abort mid-scrub restores scroll-locked and removes scrub-hover', () => {
    const reset = setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    // Enter scrub mode via horizontal swipe
    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 38,
    });

    expect(thumbEl.classList.contains('scrub-hover')).toBe(true);
    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      true
    );

    // Call reset mid-scrub
    reset();

    expect(thumbEl.classList.contains('scrub-hover')).toBe(false);
    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      false
    );
  });

  it('wraps from last to first on left swipe at end (looping default)', () => {
    imageUrls = ['/img/a.jpg', '/img/b.jpg'];
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    // Left swipe → advance to index 1
    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 38,
    });
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });
    vi.runAllTimers();

    // Now at index 1 (last). Left swipe again — should wrap to 0
    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 38,
    });

    // Animation should fire (wrapping to first image)
    const curr = thumbEl.querySelector<HTMLImageElement>(
      '.slideshow-img-current'
    )!;
    expect(curr.classList.contains('slideshow-exit-left')).toBe(true);
  });

  it('hides the corner indicator for the duration of a swipe', () => {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    expect(indicator.classList.contains('dynamic-views-icon-hidden')).toBe(
      false
    );

    firePointer(thumbEl, 'pointerdown', { pointerType: 'touch', clientX: 50 });
    firePointer(thumbEl, 'pointermove', { pointerType: 'touch', clientX: 38 });

    expect(indicator.classList.contains('dynamic-views-icon-hidden')).toBe(
      true
    );
  });

  it('restores the hidden indicator on the next scroll of the view', () => {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    firePointer(thumbEl, 'pointerdown', { pointerType: 'touch', clientX: 50 });
    firePointer(thumbEl, 'pointermove', { pointerType: 'touch', clientX: 38 });
    expect(indicator.classList.contains('dynamic-views-icon-hidden')).toBe(
      true
    );

    // Past the shared listener's throttle window, which starts unset
    vi.advanceTimersByTime(SCROLL_THROTTLE_MS + 1);
    basesView.dispatchEvent(new Event('scroll'));

    expect(indicator.classList.contains('dynamic-views-icon-hidden')).toBe(
      false
    );
  });

  // Every image failed validation and was spliced out. The wrap modulo would
  // produce NaN on an empty set, so the swipe path bails before committing.
  it('ignores a swipe on a zero-length image set', () => {
    const onFrameChange = vi.fn();
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls: [],
      signal: controller.signal,
      preloadState,
      onFrameChange,
    });

    firePointer(thumbEl, 'pointerdown', { pointerType: 'touch', clientX: 50 });
    firePointer(thumbEl, 'pointermove', { pointerType: 'touch', clientX: 38 });

    expect(onFrameChange).not.toHaveBeenCalled();
    expect(thumbEl.classList.contains('scrub-hover')).toBe(false);
    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      false
    );
    expect(indicator.classList.contains('dynamic-views-icon-hidden')).toBe(
      false
    );
    // No frame committed, so nothing was loaded into the incoming element
    expect(nextImg.getAttribute('src')).toBeNull();
    for (const img of thumbEl.querySelectorAll('.slideshow-img')) {
      expect(img.className).not.toContain('slideshow-exit');
      expect(img.className).not.toContain('slideshow-enter');
    }
  });

  it('swaps roles and clears src on timeout completion', () => {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    // Left swipe to advance
    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 38,
    });

    // Before timeout: currImg is still "current"
    expect(currImg.classList.contains('slideshow-img-current')).toBe(true);
    expect(nextImg.classList.contains('slideshow-img-next')).toBe(true);

    // After timeout: roles swapped
    vi.runAllTimers();

    expect(currImg.classList.contains('slideshow-img-next')).toBe(true);
    expect(nextImg.classList.contains('slideshow-img-current')).toBe(true);
    // Animation classes removed
    expect(currImg.classList.contains('slideshow-exit-left')).toBe(false);
    expect(nextImg.classList.contains('slideshow-enter-left')).toBe(false);
  });

  // ── Broken destination frame ────────────────────────────────────────────

  /** Touch down and cross the direction threshold leftward — commits the next frame without lifting. */
  function commitLeftSwipe(): void {
    firePointer(thumbEl, 'pointerdown', { pointerType: 'touch', clientX: 50 });
    firePointer(thumbEl, 'pointermove', { pointerType: 'touch', clientX: 38 });
  }

  // Finishing the slide used to hand the broken frame the current role, and the
  // splice left the index pointing one past the frame that replaced it.
  it('keeps the shown frame when the destination fails mid-slide, and the next swipe lands on the next valid frame', () => {
    currImg.src = '/img/a.jpg';
    const onReduced = vi.fn();
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
      onReduced,
    });

    commitLeftSwipe();
    expect(nextImg.src).toContain('/img/b.jpg');
    nextImg.dispatchEvent(new Event('error'));
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });

    expect(currImg.classList.contains('slideshow-img-current')).toBe(true);
    expect(currImg.src).toContain('/img/a.jpg');
    expect(nextImg.classList.contains('slideshow-img-next')).toBe(true);
    expect(nextImg.getAttribute('src')).toBe('');
    for (const img of [currImg, nextImg]) {
      expect(img.className).not.toContain('slideshow-exit');
      expect(img.className).not.toContain('slideshow-enter');
    }
    expect(imageUrls).toEqual(['/img/a.jpg', '/img/c.jpg']);
    expect(markImageBroken).toHaveBeenCalledWith('/img/b.jpg');
    expect(onReduced).not.toHaveBeenCalled();

    // The abandoned slide's own timer must not swap the roles later
    vi.advanceTimersByTime(SLIDESHOW_ANIMATION_MS);
    expect(currImg.classList.contains('slideshow-img-current')).toBe(true);

    commitLeftSwipe();
    expect(nextImg.src).toContain('/img/c.jpg');
  });

  // The error can arrive after the slide already finished — a slow 404 — by
  // which point the broken frame holds the current role and is on screen.
  it('steps to the first valid frame when the destination fails after the slide finished', () => {
    currImg.src = '/img/a.jpg';
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    commitLeftSwipe();
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });
    vi.advanceTimersByTime(SLIDESHOW_ANIMATION_MS);
    expect(nextImg.classList.contains('slideshow-img-current')).toBe(true);

    nextImg.dispatchEvent(new Event('error'));

    expect(nextImg.classList.contains('slideshow-img-current')).toBe(true);
    expect(nextImg.src).toContain('/img/a.jpg');
    expect(imageUrls).toEqual(['/img/a.jpg', '/img/c.jpg']);

    // The index followed the frame on screen, so the next swipe moves on from it
    commitLeftSwipe();
    expect(currImg.src).toContain('/img/c.jpg');
  });

  // A finished slide clears the outgoing element, and the error that fires must
  // not reach a listener an earlier, successful swipe left on that element.
  it('ignores the error a cleared src fires', () => {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    commitLeftSwipe();
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });
    vi.advanceTimersByTime(SLIDESHOW_ANIMATION_MS);
    commitLeftSwipe();
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });
    vi.advanceTimersByTime(SLIDESHOW_ANIMATION_MS);
    // nextImg took the first swipe and has now been cleared as the outgoing frame
    expect(nextImg.getAttribute('src')).toBe('');

    nextImg.dispatchEvent(new Event('error'));

    expect(imageUrls).toEqual(['/img/a.jpg', '/img/b.jpg', '/img/c.jpg']);
    expect(markImageBroken).not.toHaveBeenCalled();
  });

  // ── First frame not yet loaded ──────────────────────────────────────────
  //
  // A swipe that lands before the first frame loads puts the card's first load
  // on the incoming element. Nothing else watched that element, so the card
  // never became ready and the frame stayed hidden behind the fade-in gate.

  it('readies a card whose first frame never loaded once the incoming frame loads', () => {
    const onLayoutUpdate = vi.fn();
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
      onLayoutUpdate,
    });
    Object.defineProperty(nextImg, 'naturalWidth', { value: 200 });
    Object.defineProperty(nextImg, 'naturalHeight', { value: 100 });

    commitLeftSwipe();
    nextImg.dispatchEvent(new Event('load'));
    vi.runAllTimers();

    expect(cardEl.classList.contains('image-ready')).toBe(true);
    // The incoming frame's own measurement, not the fallback ratio
    expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe('0.5');
    expect(onLayoutUpdate).toHaveBeenCalledTimes(1);
  });

  it('leaves a card that is already ready alone', () => {
    cardEl.classList.add('image-ready');
    cardEl.style.setProperty('--actual-aspect-ratio', '1.5');
    const onLayoutUpdate = vi.fn();
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
      onLayoutUpdate,
    });

    commitLeftSwipe();
    nextImg.dispatchEvent(new Event('load'));
    vi.runAllTimers();

    expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe('1.5');
    expect(onLayoutUpdate).not.toHaveBeenCalled();
  });

  // The first frame can still finish loading between the commit and the
  // incoming frame's load, and the card it readied keeps its ratio.
  it('stands down when the card becomes ready before the incoming frame loads', () => {
    const onLayoutUpdate = vi.fn();
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
      onLayoutUpdate,
    });

    commitLeftSwipe();
    cardEl.classList.add('image-ready');
    cardEl.style.setProperty('--actual-aspect-ratio', '1.5');
    nextImg.dispatchEvent(new Event('load'));
    vi.runAllTimers();

    expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe('1.5');
    expect(onLayoutUpdate).not.toHaveBeenCalled();
  });

  // The first frame's load sets the ratio flag at once but the ready class two frames later, so a load landing in between must still keep its ratio.
  it('keeps the ratio of a first frame that loaded but has not made the card ready yet', () => {
    const onLayoutUpdate = vi.fn();
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
      onLayoutUpdate,
    });

    commitLeftSwipe();
    cardEl.dataset.aspectRatioSet = '1';
    cardEl.style.setProperty('--actual-aspect-ratio', '1.5');
    nextImg.dispatchEvent(new Event('load'));
    vi.runAllTimers();

    expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe('1.5');
    expect(onLayoutUpdate).not.toHaveBeenCalled();
  });
});

// ── Mobile: only a finger may swipe ───────────────────────────────────────
//
// On mobile, a mouse, trackpad, or pen already hover-scrubs this surface, so
// letting the same device also swipe it would fight the scrub. Body carries
// `is-mobile`, read once at setup — matching the production code path.

describe('setupTouchSwipeNavigation on mobile', () => {
  let thumbEl: HTMLElement;
  let currImg: HTMLImageElement;
  let cardEl: HTMLElement;
  let imageUrls: string[];
  let controller: AbortController;
  let preloadState: PreloadState;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.classList.add('is-mobile');
    ({ thumbEl, currImg, cardEl } = createDualImageThumb());

    imageUrls = ['/img/a.jpg', '/img/b.jpg', '/img/c.jpg'];
    controller = new AbortController();
    preloadState = createPreloadState(imageUrls, controller.signal);
    vi.mocked(getCachedBlobUrl).mockImplementation((url) => url);

    thumbEl.getBoundingClientRect = vi.fn(() => ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 300,
      bottom: 50,
      width: 300,
      height: 50,
      toJSON: () => {},
    }));
  });

  afterEach(() => {
    controller.abort();
    vi.useRealTimers();
    document.body.classList.remove('is-mobile');
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it('a pen pointer sequence does not change the frame', () => {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'pen',
      pressure: 0.5,
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'pen',
      pressure: 0.5,
      clientX: 38,
    });
    firePointer(thumbEl, 'pointerup', { pointerType: 'pen', pressure: 0.5 });

    expect(thumbEl.classList.contains('scrub-hover')).toBe(false);
    expect(currImg.classList.contains('slideshow-exit-left')).toBe(false);
  });

  it('a touch sequence still changes the frame', () => {
    setupTouchSwipeNavigation({
      scrubEl: thumbEl,
      cardEl,
      imageUrls,
      signal: controller.signal,
      preloadState,
    });

    firePointer(thumbEl, 'pointerdown', { pointerType: 'touch', clientX: 50 });
    firePointer(thumbEl, 'pointermove', { pointerType: 'touch', clientX: 38 });

    expect(currImg.classList.contains('slideshow-exit-left')).toBe(true);
  });
});

// ── observeVisibilityReset / unobserveVisibilityReset ───────────────────────

describe('observeVisibilityReset / unobserveVisibilityReset', () => {
  let thumbEl: HTMLElement;
  let mockObserve: Mock;
  let mockUnobserve: Mock;
  let ioCallback: IntersectionObserverCallback;

  beforeEach(() => {
    thumbEl = document.createElement('div');
    vi.mocked(getCachedBlobUrl).mockImplementation((url) => url);

    mockObserve = vi.fn();
    mockUnobserve = vi.fn();

    // Capture the IO callback so we can fire it manually
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: IntersectionObserverCallback) {
          ioCallback = cb;
        }
        observe = mockObserve;
        unobserve = mockUnobserve;
        disconnect = vi.fn();
      }
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('calls onReset when re-entering after being hidden', () => {
    const onReset = vi.fn();
    observeVisibilityReset(thumbEl, onReset);

    // Go out of view
    ioCallback([{ target: thumbEl, isIntersecting: false } as any], {} as any);

    // Come back into view
    ioCallback([{ target: thumbEl, isIntersecting: true } as any], {} as any);

    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('does not call onReset on first intersection (was never hidden)', () => {
    const onReset = vi.fn();
    observeVisibilityReset(thumbEl, onReset);

    ioCallback([{ target: thumbEl, isIntersecting: true } as any], {} as any);

    expect(onReset).not.toHaveBeenCalled();
  });

  it('processes ALL entries in batch (not just first)', () => {
    const thumbEl2 = document.createElement('div');
    const onReset1 = vi.fn();
    const onReset2 = vi.fn();

    observeVisibilityReset(thumbEl, onReset1);
    observeVisibilityReset(thumbEl2, onReset2);

    // Simulate both going out of view
    ioCallback(
      [
        { target: thumbEl, isIntersecting: false } as any,
        { target: thumbEl2, isIntersecting: false } as any,
      ],
      {} as any
    );

    // Simulate both coming back
    ioCallback(
      [
        { target: thumbEl, isIntersecting: true } as any,
        { target: thumbEl2, isIntersecting: true } as any,
      ],
      {} as any
    );

    expect(onReset1).toHaveBeenCalledTimes(1);
    expect(onReset2).toHaveBeenCalledTimes(1);
  });

  it('unobserveVisibilityReset removes state so IO callback is a no-op', () => {
    const onReset = vi.fn();
    observeVisibilityReset(thumbEl, onReset);
    unobserveVisibilityReset(thumbEl);

    // IO callback for unobserved element should be a no-op since state was deleted
    ioCallback([{ target: thumbEl, isIntersecting: false } as any], {} as any);
    ioCallback([{ target: thumbEl, isIntersecting: true } as any], {} as any);

    expect(onReset).not.toHaveBeenCalled();
  });
});
