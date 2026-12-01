import { vi, type Mock } from 'vitest';
import { Platform } from 'obsidian';

// The seam under the status probe, for the cases that run the real preload scheduler
const requestUrl = vi.hoisted(() => vi.fn());
vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  requestUrl,
}));

// Mock the preload module before importing the module under test. focusFrame is a spy
// that answers every frame as ready — the swipe cases only have to verify the
// handler claims with the right state, frame and wrap, not reproduce the
// demand scheduling behind it (covered in preload.test.ts). The
// applyScrubImage cases swap the real one back in, to run against the workers'
// native loads and the status probe. The rest stays real: the display paths are
// shared with the Slide navigator, and createPreloadState is the only way to
// build a handle. The role swap and the step classes in steps.ts are not mocked.
vi.mock('../../../src/core/multi-image/preload', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../src/core/multi-image/preload')
  >()),
  focusFrame: vi.fn(() => ({ ready: true })),
}));

// Mock image-loader. markImageBroken is a spy the broken-frame cases assert on;
// the rest stays real, so an incoming frame standing in for an unloaded first
// frame readies the card through the actual load handler.
vi.mock('../../../src/core/image-loader', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/core/image-loader')>()),
  markImageBroken: vi.fn(),
}));

import {
  computeScrubIndex,
  applyScrubImage,
  setupScrubSurface,
  type ScrubSurfaceOptions,
  type TouchSwipeHandle,
} from '../../../src/core/multi-image/scrub';
import {
  observeVisibilityReset,
  unobserveVisibilityReset,
} from '../../../src/core/multi-image/steps';
import {
  claimPreload,
  createPreloadBrokenHandler,
  focusFrame,
  isFrameReady,
  markShownNatively,
  type PreloadState,
} from '../../../src/core/multi-image/preload';
import {
  assignFrame,
  awaitingFrame,
  awaitsFrame,
  frameRaw,
  heldFrame,
  roleElements,
} from '../../../src/core/multi-image/frame-state';
import {
  brokenImageUrls,
  createReserveRefill,
  markImageBroken,
  type ReserveRefill,
} from '../../../src/core/image-loader';
import { FRAME_STEP_ANIMATION_MS } from '../../../src/core/constants';
import {
  deferred,
  HttpFailingImage,
  LoadingImage,
  requestedUrls,
  timeoutError,
  usePreloadStubs,
  type StatusResponse,
} from '../../helpers/preload-fixtures';
import {
  firePointer,
  flushMicrotasks,
  mainWindowPreloadState,
  mountDualImageEmbed,
} from '../../helpers/multi-image-fixtures';

/** Every frame answered as ready, as the focusFrame spy starts out. */
const readyEverywhere = () => ({ ready: true }) as const;

/**
 * Create a dual-image thumbnail DOM matching shared-renderer output.
 *
 * The `.bases-view` ancestor and the `.thumbnail-indicator` are both load bearing: without them `scrubEl.closest('.bases-view')` and the lazy indicator query resolve to null, and the scroll lock and the indicator exclusivity claim are skipped in every case that uses this fixture.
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
  const { currImg, nextImg } = mountDualImageEmbed(thumbEl);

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
  usePreloadStubs(requestUrl);
  let imgEl: HTMLImageElement;
  let controller: AbortController;
  let onFrameBroken: Mock;

  /** A card on web images, its first frame shown natively as every card's is. */
  const webState = (tag: string): PreloadState =>
    mainWindowPreloadState(
      [`https://example.com/${tag}-0.jpg`, `https://example.com/${tag}-1.jpg`],
      controller.signal
    );

  beforeEach(async () => {
    imgEl = document.createElement('img');
    controller = new AbortController();
    onFrameBroken = vi.fn();
    // The real one, so readiness comes from the workers themselves
    const actual = await vi.importActual<
      typeof import('../../../src/core/multi-image/preload')
    >('../../../src/core/multi-image/preload');
    vi.mocked(focusFrame).mockClear();
    vi.mocked(focusFrame).mockImplementation(actual.focusFrame);
  });

  afterEach(() => {
    controller.abort();
    vi.mocked(focusFrame).mockImplementation(readyEverywhere);
  });

  /** Start the card's preload with every native load failing, and let the one of frame 1 fail: its status probe is then out, answering with `response`, and a hover reaching the frame meanwhile waits on it. */
  async function failNativelyThenProbe(
    state: PreloadState,
    response: Promise<StatusResponse>
  ): Promise<void> {
    vi.stubGlobal('Image', HttpFailingImage);
    requestUrl.mockReturnValueOnce(response);
    claimPreload(state);
    await flushMicrotasks();
    expect(requestedUrls(requestUrl)).toEqual([state.imageUrls[1]]);
  }

  it('streams an uncached web frame into the element once a worker starts loading it, with no placeholder', async () => {
    const state = webState('uncached');
    const url = state.imageUrls[1];

    applyScrubImage(imgEl, url, state, onFrameBroken);

    // Waiting until a worker takes the frame, which on an idle card is at once
    expect(awaitsFrame(imgEl, url)).toBe(true);
    await flushMicrotasks();
    expect(imgEl.getAttribute('src')).toBe(url);
    expect(imgEl.classList.contains('scrub-loading')).toBe(false);
    // The one load is the worker's, which the element shares
    expect(LoadingImage.srcs).toEqual([url]);
    expect(requestUrl).not.toHaveBeenCalled();
  });

  // An element holding a picture keeps painting it until the new one is complete, and clearing its src the usual way fires an error of its own
  it('empties the element before handing it the raw URL, firing no error', async () => {
    const state = webState('emptied');
    const [first, second] = state.imageUrls;
    assignFrame(imgEl, first);
    const onError = vi.fn();
    imgEl.addEventListener('error', onError);
    const removeAttribute = vi.spyOn(imgEl, 'removeAttribute');
    const setSrc = vi.spyOn(HTMLImageElement.prototype, 'src', 'set');

    try {
      applyScrubImage(imgEl, second, state, onFrameBroken);
      await flushMicrotasks();

      expect(removeAttribute).toHaveBeenCalledWith('src');
      // One src write, the raw URL — never the empty one whose clearing fires an error
      expect(setSrc).toHaveBeenCalledTimes(1);
      expect(setSrc).toHaveBeenCalledWith(second);
      expect(removeAttribute.mock.invocationCallOrder[0]).toBeLessThan(
        setSrc.mock.invocationCallOrder[0]
      );
      expect(imgEl.getAttribute('src')).toBe(second);
      expect(imgEl.classList.contains('scrub-loading')).toBe(false);
      expect(onError).not.toHaveBeenCalled();
    } finally {
      setSrc.mockRestore();
    }
  });

  it('shows a ready frame at once, clearing the placeholder and the hidden state', () => {
    const state = webState('ready');
    const url = state.imageUrls[1];
    markShownNatively(state, url);
    imgEl.classList.add('scrub-loading', 'dynamic-views-hidden');

    applyScrubImage(imgEl, url, state, onFrameBroken);

    expect(imgEl.classList.contains('scrub-loading')).toBe(false);
    expect(imgEl.classList.contains('dynamic-views-hidden')).toBe(false);
    expect(imgEl.getAttribute('src')).toBe(url);
  });

  // Every pointermove inside one frame's band lands here, and only the first
  // may claim.
  it('leaves a frame the element already holds alone', () => {
    const state = webState('same');
    assignFrame(imgEl, state.imageUrls[0]);

    applyScrubImage(imgEl, state.imageUrls[0], state, onFrameBroken);

    expect(focusFrame).not.toHaveBeenCalled();
  });

  // Android serves vault files over http://localhost/_capacitor_file_/, which
  // loads locally — hiding the frame behind the placeholder only flashes it.
  it('treats an Android local file URL as local, with no loading placeholder', () => {
    const url =
      'http://localhost/_capacitor_file_/storage/emulated/0/Vault/img.jpg';
    const state = mainWindowPreloadState(
      ['app://local/android-0.jpg', url],
      controller.signal
    );
    imgEl.classList.add('dynamic-views-hidden');

    applyScrubImage(imgEl, url, state, onFrameBroken);

    expect(imgEl.classList.contains('scrub-loading')).toBe(false);
    expect(imgEl.classList.contains('dynamic-views-hidden')).toBe(false);
    expect(imgEl.getAttribute('src')).toBe(url);
    expect(requestUrl).not.toHaveBeenCalled();
  });

  // The host serving the frame, or no answer at all: either way nothing copies it, and the element tries the raw URL itself
  it.each([
    ['the host serves it', 'served', { status: 200 }],
    ['its probe times out', 'timeout', timeoutError()],
  ])(
    'streams the raw URL after a transient failure, with no placeholder, when %s',
    async (_, tag, outcome) => {
      const state = webState(`transient-${tag}`);
      const url = state.imageUrls[1];
      const answer = deferred<StatusResponse>();
      await failNativelyThenProbe(state, answer.promise);

      applyScrubImage(imgEl, url, state, onFrameBroken);
      if (outcome instanceof Error) answer.reject(outcome);
      else answer.resolve(outcome);
      await flushMicrotasks();

      expect(imgEl.getAttribute('src')).toBe(url);
      expect(imgEl.classList.contains('scrub-loading')).toBe(false);
      // The element fetches it from here on, so a later visit waits on nothing
      expect(isFrameReady(state, url)).toBe(true);
    }
  );

  it('hands a frame whose download proves broken to the recovery path', async () => {
    const state = webState('broken');
    const url = state.imageUrls[1];
    const answer = deferred<StatusResponse>();
    await failNativelyThenProbe(state, answer.promise);

    applyScrubImage(imgEl, url, state, onFrameBroken);
    answer.resolve({ status: 404 });
    await flushMicrotasks();

    expect(onFrameBroken).toHaveBeenCalledWith(url, imgEl);
  });

  it('drops a late answer for a frame the hover has moved off, and keeps that frame warm', async () => {
    const state = webState('moved');
    const [first, second] = state.imageUrls;

    applyScrubImage(imgEl, second, state, onFrameBroken);
    applyScrubImage(imgEl, first, state, onFrameBroken);
    await flushMicrotasks();

    expect(imgEl.getAttribute('src')).toBe(first);
    expect(imgEl.classList.contains('scrub-loading')).toBe(false);
    // The worker's load of it is held for the next visit
    expect(isFrameReady(state, second)).toBe(true);
  });
});

// ── setupTouchSwipeNavigation ─────────────────────────────────────────────

describe('setupScrubSurface', () => {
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
  let onReduced: Mock;
  let onAllFailed: Mock;

  beforeEach(() => {
    vi.useFakeTimers();
    // The surface registers with the visibility reset observer, which jsdom lacks
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      }
    );
    ({ thumbEl, currImg, nextImg, cardEl, basesView, indicator } =
      createDualImageThumb());
    onReduced = vi.fn();
    onAllFailed = vi.fn();

    imageUrls = ['/img/a.jpg', '/img/b.jpg', '/img/c.jpg'];
    controller = new AbortController();
    brokenHandler = vi.fn();
    preloadState = mainWindowPreloadState(
      imageUrls,
      controller.signal,
      brokenHandler
    );
    vi.mocked(focusFrame).mockClear();
    vi.mocked(focusFrame).mockImplementation(readyEverywhere);
    vi.mocked(markImageBroken).mockClear();
  });

  afterEach(() => {
    controller.abort();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    brokenImageUrls.clear();
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  /** Wire the surface through the renderer's own call, splicing through the same kind of broken handler the renderer builds. Off mobile unless an override says otherwise. */
  function mountSurface(
    overrides: Partial<ScrubSurfaceOptions> = {},
    refill?: ReserveRefill
  ): TouchSwipeHandle {
    const urls = overrides.imageUrls ?? imageUrls;
    // Through the record, as renderImage shows it: a swipe finds the frame on screen by it
    if (urls.length > 0) assignFrame(currImg, urls[0]);
    return setupScrubSurface({
      scrubEl: thumbEl,
      cardEl,
      elements: [currImg, nextImg],
      imageUrls: urls,
      preloadState,
      spliceBroken: createPreloadBrokenHandler(urls, cardEl, onReduced, refill),
      onAllFailed,
      isMobile: false,
      signal: controller.signal,
      ...overrides,
    }).swipe;
  }

  /** Touch down and cross the direction threshold leftward — commits the next frame without lifting. */
  function commitLeftSwipe(): void {
    firePointer(thumbEl, 'pointerdown', { pointerType: 'touch', clientX: 50 });
    firePointer(thumbEl, 'pointermove', { pointerType: 'touch', clientX: 38 });
  }

  /** A left swipe past the direction threshold, then the lift — one committed frame change. */
  function swipeLeft(): void {
    commitLeftSwipe();
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });
  }

  /** A pen pressing on the surface and swiping left past the direction threshold, as pointer `pointerId` — the default pointer when omitted. */
  function penSwipeLeft(pointerId?: number): void {
    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'pen',
      pressure: 0.5,
      pointerId,
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'pen',
      pressure: 0.5,
      pointerId,
      clientX: 38,
    });
  }

  // ── Preload trigger ─────────────────────────────────────────────────────
  //
  // Entry is not intent. A finger landing on a scrubbable surface is as often
  // the start of a vertical scroll flick as of a swipe, so the claim waits
  // for the first frame the gesture actually commits — even though that costs
  // the first swipe on a cold card a placeholder. Every later commit claims
  // too; the claim's own dedup decides whether that starts new work.

  it('warms nothing when a finger merely lands on the surface', () => {
    mountSurface();

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });

    expect(focusFrame).not.toHaveBeenCalled();
  });

  // The scroll flick this whole change exists for: the touch lands, the gesture
  // locks vertical, and no frame ever changes.
  it('warms nothing when the gesture locks vertical', () => {
    mountSurface();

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

    expect(focusFrame).not.toHaveBeenCalled();
  });

  it('claims the preload slot on the first committed frame change', () => {
    mountSurface();

    swipeLeft();

    // The destination as focus, wrapping like the swipe itself
    expect(focusFrame).toHaveBeenCalledTimes(1);
    expect(focusFrame).toHaveBeenCalledWith(preloadState, '/img/b.jpg', true);
  });

  // Every commit claims — the claim's own idempotency, not anything this
  // handler tracks, is what makes a saturated active card a no-op.
  it('claims again on the next committed frame change', () => {
    mountSurface();

    swipeLeft();
    swipeLeft();

    expect(focusFrame).toHaveBeenCalledTimes(2);
  });

  it('enters scrub mode on pointermove > 10px delta', () => {
    mountSurface();

    // Negative delta (left swipe) — advances to next image (natural scrolling)
    commitLeftSwipe();

    expect(thumbEl.classList.contains('swipe-active')).toBe(true);
  });

  it('does NOT enter scrub mode when vertical movement dominates', () => {
    mountSurface();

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

    expect(thumbEl.classList.contains('swipe-active')).toBe(false);
    // No animation classes on children
    const imgs = thumbEl.querySelectorAll('.multi-image-frame');
    for (const img of imgs) {
      expect(img.classList.contains('multi-image-exit-left')).toBe(false);
      expect(img.classList.contains('multi-image-exit-right')).toBe(false);
      expect(img.classList.contains('multi-image-enter-left')).toBe(false);
      expect(img.classList.contains('multi-image-enter-right')).toBe(false);
    }

    // Subsequent horizontal move past threshold — STILL no scrub (locked to vertical)
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 70,
      clientY: 30,
    });

    expect(thumbEl.classList.contains('swipe-active')).toBe(false);
  });

  it('does NOT enter scrub mode on pointermove < 10px delta', () => {
    mountSurface();

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 55,
    });

    expect(thumbEl.classList.contains('swipe-active')).toBe(false);
  });

  it('fires onFrameChange exactly once for a committed swipe', () => {
    const onFrameChange = vi.fn();
    mountSurface({
      onFrameChange,
    });

    commitLeftSwipe();

    expect(onFrameChange).toHaveBeenCalledTimes(1);
  });

  it('does NOT fire onFrameChange below the movement threshold', () => {
    const onFrameChange = vi.fn();
    mountSurface({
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
    mountSurface();

    // Left swipe (negative delta) → next image (natural scrolling)
    commitLeftSwipe();

    expect(currImg.classList.contains('multi-image-exit-left')).toBe(true);
    expect(nextImg.classList.contains('multi-image-enter-left')).toBe(true);
    expect(nextImg.src).toContain('/img/b.jpg');
  });

  it('applies correct direction for right swipe (exit-right + enter-right = previous)', () => {
    // Advance to index 1 first via left swipe
    mountSurface();

    // Left swipe to advance to index 1
    swipeLeft();

    // Finish animation to swap roles
    vi.runAllTimers();

    // Right swipe to go back — re-query after role swap
    const { currImg: newCurr, nextImg: newNext } = roleElements(thumbEl)!;

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    // Positive delta → previous image
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 62,
    });

    expect(newCurr.classList.contains('multi-image-exit-right')).toBe(true);
    expect(newNext.classList.contains('multi-image-enter-right')).toBe(true);
  });

  it('cancel-and-restart: finishes previous animation before starting new one', () => {
    mountSurface();

    // First swipe (left — advance)
    swipeLeft();

    // Animation is in progress — exit-left on currImg
    expect(currImg.classList.contains('multi-image-exit-left')).toBe(true);

    // Second swipe (left again) — should cancel first and start new
    commitLeftSwipe();

    // After cancel-and-restart, roles should have swapped (finishSwipeAnimation ran)
    // The new current img should now have the exit class
    const { currImg: newCurr, nextImg: newNext } = roleElements(thumbEl)!;
    expect(newCurr.classList.contains('multi-image-exit-left')).toBe(true);
    expect(newNext.classList.contains('multi-image-enter-left')).toBe(true);
  });

  it('suppresses click after scrub on pointerup', () => {
    mountSurface();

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
    mountSurface();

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
    mountSurface();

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
    mountSurface();

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      clientX: 62,
    });
    expect(thumbEl.classList.contains('swipe-active')).toBe(true);

    firePointer(thumbEl, 'pointercancel', { pointerType: 'touch' });
    expect(thumbEl.classList.contains('swipe-active')).toBe(false);
  });

  it('ignores mouse pointer events', () => {
    mountSurface();

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'mouse',
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'mouse',
      clientX: 62,
    });

    expect(thumbEl.classList.contains('swipe-active')).toBe(false);
    expect(focusFrame).not.toHaveBeenCalled();
  });

  it('reset function cancels animation, resets index, and restores images', () => {
    const { reset } = mountSurface();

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
    const curr = roleElements(thumbEl)!.currImg;
    expect(curr.src).toContain('/img/a.jpg');
    // Animation classes removed
    expect(curr.classList.contains('multi-image-exit-right')).toBe(false);
    expect(curr.classList.contains('multi-image-exit-left')).toBe(false);
  });

  it('signal abort mid-scrub restores scroll-locked and removes swipe-active', () => {
    const { reset } = mountSurface();

    // Enter scrub mode via horizontal swipe
    commitLeftSwipe();

    expect(thumbEl.classList.contains('swipe-active')).toBe(true);
    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      true
    );

    // Call reset mid-scrub
    reset();

    expect(thumbEl.classList.contains('swipe-active')).toBe(false);
    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      false
    );
  });

  // Teardown: the surface is going, so the swipe's state goes with it and no frame is shown
  it('dispose drops a swipe under way and leaves the frames where they are', () => {
    const { dispose } = mountSurface();
    commitLeftSwipe();

    dispose();

    expect(thumbEl.classList.contains('swipe-active')).toBe(false);
    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      false
    );
    // The slide was finished rather than rewound: b holds the current role
    expect(nextImg.classList.contains('multi-image-frame-current')).toBe(true);
    expect(nextImg.getAttribute('src')).toBe('/img/b.jpg');
    for (const img of [currImg, nextImg]) {
      expect(img.className).not.toMatch(/multi-image-(exit|enter)/);
    }
  });

  it('gives the hidden indicator back when torn down mid-swipe', () => {
    mountSurface();
    commitLeftSwipe();
    expect(indicator.classList.contains('dynamic-views-icon-hidden')).toBe(
      true
    );

    controller.abort();

    expect(indicator.classList.contains('dynamic-views-icon-hidden')).toBe(
      false
    );
  });

  // A reset runs on every hover exit and every return into view, and a same-value src write restarts nothing useful
  it('reset writes no src when the first frame is already shown and the incoming element is empty', () => {
    const { reset } = mountSurface();
    nextImg.setAttribute('src', '');
    const setSrc = vi.spyOn(HTMLImageElement.prototype, 'src', 'set');

    try {
      reset();

      expect(setSrc).not.toHaveBeenCalled();
      expect(currImg.getAttribute('src')).toBe('/img/a.jpg');
    } finally {
      setSrc.mockRestore();
    }
  });

  // Marked broken without being spliced from this card's set — another card sharing the image, or the image viewer, found it broken — so showing it only fetches a blank frame for recovery to splice
  it('reset shows the first frame not marked broken, never assigning the one that is', () => {
    const { reset } = mountSurface();
    brokenImageUrls.add('/img/a.jpg');
    const setSrc = vi.spyOn(HTMLImageElement.prototype, 'src', 'set');

    try {
      reset();

      expect(heldFrame(currImg)).toBe('/img/b.jpg');
      expect(setSrc).not.toHaveBeenCalledWith('/img/a.jpg');
    } finally {
      setSrc.mockRestore();
    }
  });

  it('reset reports every image failed when every frame is marked broken, assigning none of them', () => {
    const { reset } = mountSurface();
    for (const url of imageUrls) brokenImageUrls.add(url);
    const setSrc = vi.spyOn(HTMLImageElement.prototype, 'src', 'set');

    try {
      reset();

      expect(onAllFailed).toHaveBeenCalledTimes(1);
      expect(imageUrls).toEqual([]);
      expect(setSrc).not.toHaveBeenCalled();
    } finally {
      setSrc.mockRestore();
    }
  });

  // Each broken entry gives its slot to the next picture the note holds, so the set does not empty, and the surface must show what took the slots rather than nothing
  it('reset shows the first picture that refilled a slot when every frame is marked broken', () => {
    const { reset } = mountSurface(
      {},
      createReserveRefill(['/img/r1.jpg', '/img/r2.jpg'])
    );
    for (const url of imageUrls) brokenImageUrls.add(url);

    reset();

    expect(imageUrls).toEqual(['/img/r1.jpg', '/img/r2.jpg']);
    expect(heldFrame(currImg)).toBe('/img/r1.jpg');
    expect(onAllFailed).not.toHaveBeenCalled();
  });

  it('wraps from last to first on left swipe at end (looping default)', () => {
    imageUrls = ['/img/a.jpg', '/img/b.jpg'];
    mountSurface();

    // Left swipe → advance to index 1
    swipeLeft();
    vi.runAllTimers();

    // Now at index 1 (last). Left swipe again — should wrap to 0
    commitLeftSwipe();

    // Animation should fire (wrapping to first image)
    const curr = roleElements(thumbEl)!.currImg;
    expect(curr.classList.contains('multi-image-exit-left')).toBe(true);
  });

  // The card's broken handler splices a frame out of the set wherever the swipe stands. A stored index then ran one past the frame on screen, and this wrap landed on c.
  it('wraps from last to first after an earlier frame is spliced out', () => {
    imageUrls = ['/img/a.jpg', '/img/b.jpg', '/img/c.jpg', '/img/d.jpg'];
    mountSurface();

    // Right swipe from the first frame wraps back to the last
    firePointer(thumbEl, 'pointerdown', { pointerType: 'touch', clientX: 50 });
    firePointer(thumbEl, 'pointermove', { pointerType: 'touch', clientX: 62 });
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });
    vi.runAllTimers();
    expect(nextImg.getAttribute('src')).toBe('/img/d.jpg');

    // b's download comes back 404
    imageUrls.splice(1, 1);
    swipeLeft();

    expect(currImg.getAttribute('src')).toBe('/img/a.jpg');
  });

  it('hides the corner indicator for the duration of a swipe', () => {
    mountSurface();

    expect(indicator.classList.contains('dynamic-views-icon-hidden')).toBe(
      false
    );

    commitLeftSwipe();

    expect(indicator.classList.contains('dynamic-views-icon-hidden')).toBe(
      true
    );
  });

  // Every image failed validation and was spliced out. The wrap modulo would
  // produce NaN on an empty set, so the swipe path bails before committing.
  it('ignores a swipe on a zero-length image set', () => {
    const onFrameChange = vi.fn();
    mountSurface({ imageUrls: [], onFrameChange });

    commitLeftSwipe();

    expect(onFrameChange).not.toHaveBeenCalled();
    expect(thumbEl.classList.contains('swipe-active')).toBe(false);
    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      false
    );
    expect(indicator.classList.contains('dynamic-views-icon-hidden')).toBe(
      false
    );
    // No frame committed, so nothing was loaded into the incoming element
    expect(nextImg.getAttribute('src')).toBeNull();
    for (const img of thumbEl.querySelectorAll('.multi-image-frame')) {
      expect(img.className).not.toContain('multi-image-exit');
      expect(img.className).not.toContain('multi-image-enter');
    }
  });

  // A surface its failures have left one frame steps back onto that frame. A swipe that armed itself before finding that out would stop the page scrolling under the finger and swallow the next tap.
  it('leaves a one-frame surface idle under a horizontal swipe', () => {
    imageUrls = ['/img/a.jpg'];
    mountSurface();

    commitLeftSwipe();
    const touchmove = new Event('touchmove', { cancelable: true });
    thumbEl.dispatchEvent(touchmove);
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });

    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      false
    );
    expect(thumbEl.classList.contains('swipe-active')).toBe(false);
    expect(indicator.classList.contains('dynamic-views-icon-hidden')).toBe(
      false
    );
    expect(touchmove.defaultPrevented).toBe(false);
    const onClick = vi.fn();
    cardEl.addEventListener('click', onClick);
    cardEl.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true })
    );
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  // A pen is not captured to the surface it pressed, so a lift off the surface never reaches it
  it('holds the swiping pointer to the surface', () => {
    const setPointerCapture = vi.fn();
    thumbEl.setPointerCapture = setPointerCapture;
    mountSurface();

    penSwipeLeft(7);

    expect(setPointerCapture).toHaveBeenCalledWith(7);
  });

  // A lifted pen reports pressure 0, which the swipe filter reads as hovering
  // rather than pressing — yet it is this gesture's own lift
  it('ends a pen swipe on a lift that reports pressure 0', () => {
    mountSurface();
    penSwipeLeft(7);
    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      true
    );

    firePointer(thumbEl, 'pointerup', {
      pointerType: 'pen',
      pressure: 0,
      pointerId: 7,
    });

    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      false
    );
    expect(thumbEl.classList.contains('swipe-active')).toBe(false);
  });

  it('ends a pen swipe on a cancel that reports pressure 0', () => {
    mountSurface();
    penSwipeLeft(7);

    firePointer(thumbEl, 'pointercancel', {
      pointerType: 'pen',
      pressure: 0,
      pointerId: 7,
    });

    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      false
    );
  });

  it('leaves a swipe under way to its own pointer when another one lifts', () => {
    mountSurface();
    penSwipeLeft(7);

    firePointer(thumbEl, 'pointerup', { pointerType: 'touch', pointerId: 9 });

    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      true
    );
  });

  it('drops a swipe whose lift never arrived at the next press', () => {
    mountSurface();
    penSwipeLeft();
    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      true
    );

    // The lift landed off the surface, so the next press is the first event the swipe sees
    firePointer(thumbEl, 'pointerdown', { pointerType: 'mouse', clientX: 50 });

    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      false
    );
    expect(thumbEl.classList.contains('swipe-active')).toBe(false);
  });

  // A primary press means no other pointer of its type is down, so the swipe's own lift went astray
  it('drops a swipe whose lift never arrived at a primary press from another pointer', () => {
    mountSurface();
    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      pointerId: 1,
      clientX: 50,
    });
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      pointerId: 1,
      clientX: 38,
    });

    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      pointerId: 2,
      isPrimary: true,
      clientX: 50,
    });

    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      false
    );
    expect(thumbEl.classList.contains('swipe-active')).toBe(false);
  });

  // ── A second finger ─────────────────────────────────────────────────────
  //
  // A second finger landing on the surface reports itself non-primary. Its
  // press must not end the swipe under way or move the start point the first
  // finger's next move measures from, and its lift must not clear the first
  // finger's direction decision.

  /** Finger 1 pressing at `clientX`, `clientY`. */
  function pressFirstFinger(clientX: number, clientY = 0): void {
    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      pointerId: 1,
      clientX,
      clientY,
    });
  }

  /** Finger 1 moving to `clientX`, `clientY`. */
  function moveFirstFinger(clientX: number, clientY = 0): void {
    firePointer(thumbEl, 'pointermove', {
      pointerType: 'touch',
      pointerId: 1,
      clientX,
      clientY,
    });
  }

  /** Finger 2 landing far from finger 1, while finger 1 is still down. */
  function pressSecondFinger(): void {
    firePointer(thumbEl, 'pointerdown', {
      pointerType: 'touch',
      pointerId: 2,
      isPrimary: false,
      clientX: 200,
    });
  }

  it('leaves a swipe under way, and its scroll lock, to the first finger when a second one presses', () => {
    const onFrameChange = vi.fn();
    mountSurface({ onFrameChange });
    pressFirstFinger(50);
    moveFirstFinger(38);
    expect(onFrameChange).toHaveBeenCalledTimes(1);

    pressSecondFinger();

    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      true
    );
    expect(thumbEl.classList.contains('swipe-active')).toBe(true);

    moveFirstFinger(36);

    expect(onFrameChange).toHaveBeenCalledTimes(1);
    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      true
    );
  });

  it("measures a resting first finger's move from its own press, not a second finger's", () => {
    const onFrameChange = vi.fn();
    mountSurface({ onFrameChange });
    pressFirstFinger(50);

    pressSecondFinger();
    moveFirstFinger(45);

    expect(onFrameChange).not.toHaveBeenCalled();
    expect(thumbEl.classList.contains('swipe-active')).toBe(false);
  });

  it("keeps the first finger's vertical decision through a second finger's press and lift", () => {
    const onFrameChange = vi.fn();
    mountSurface({ onFrameChange });
    pressFirstFinger(50, 10);
    moveFirstFinger(50, 25);

    pressSecondFinger();
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch', pointerId: 2 });
    moveFirstFinger(10, 25);

    expect(onFrameChange).not.toHaveBeenCalled();
    expect(thumbEl.classList.contains('swipe-active')).toBe(false);
  });

  it('swaps roles and clears src on timeout completion', () => {
    mountSurface();

    // Left swipe to advance
    commitLeftSwipe();

    // Before timeout: currImg is still "current"
    expect(currImg.classList.contains('multi-image-frame-current')).toBe(true);
    expect(nextImg.classList.contains('multi-image-frame-next')).toBe(true);

    // After timeout: roles swapped
    vi.runAllTimers();

    expect(currImg.classList.contains('multi-image-frame-next')).toBe(true);
    expect(nextImg.classList.contains('multi-image-frame-current')).toBe(true);
    // Animation classes removed
    expect(currImg.classList.contains('multi-image-exit-left')).toBe(false);
    expect(nextImg.classList.contains('multi-image-enter-left')).toBe(false);
  });

  // ── Broken destination frame ────────────────────────────────────────────

  // Finishing the slide must not hand the broken frame the current role, and the
  // splice must not leave the index pointing one past the frame that replaced it.
  it('keeps the shown frame when the destination fails mid-slide, and the next swipe lands on the next valid frame', () => {
    assignFrame(currImg, '/img/a.jpg');
    mountSurface();

    commitLeftSwipe();
    expect(nextImg.src).toContain('/img/b.jpg');
    nextImg.dispatchEvent(new Event('error'));
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });

    expect(currImg.classList.contains('multi-image-frame-current')).toBe(true);
    expect(currImg.src).toContain('/img/a.jpg');
    expect(nextImg.classList.contains('multi-image-frame-next')).toBe(true);
    expect(nextImg.getAttribute('src')).toBe('');
    for (const img of [currImg, nextImg]) {
      expect(img.className).not.toContain('multi-image-exit');
      expect(img.className).not.toContain('multi-image-enter');
    }
    expect(imageUrls).toEqual(['/img/a.jpg', '/img/c.jpg']);
    expect(markImageBroken).toHaveBeenCalledWith('/img/b.jpg');
    expect(onReduced).not.toHaveBeenCalled();

    // The abandoned slide's own timer must not swap the roles later
    vi.advanceTimersByTime(FRAME_STEP_ANIMATION_MS);
    expect(currImg.classList.contains('multi-image-frame-current')).toBe(true);

    commitLeftSwipe();
    expect(nextImg.src).toContain('/img/c.jpg');
  });

  // The error can arrive after the slide already finished — a slow 404 — by
  // which point the broken frame holds the current role and is on screen.
  it('steps to the first valid frame when the destination fails after the slide finished', () => {
    assignFrame(currImg, '/img/a.jpg');
    mountSurface();

    commitLeftSwipe();
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });
    vi.advanceTimersByTime(FRAME_STEP_ANIMATION_MS);
    expect(nextImg.classList.contains('multi-image-frame-current')).toBe(true);

    nextImg.dispatchEvent(new Event('error'));

    expect(nextImg.classList.contains('multi-image-frame-current')).toBe(true);
    expect(nextImg.src).toContain('/img/a.jpg');
    expect(imageUrls).toEqual(['/img/a.jpg', '/img/c.jpg']);

    // The next swipe moves on from the frame on screen
    commitLeftSwipe();
    expect(currImg.src).toContain('/img/c.jpg');
  });

  // A finished slide clears the outgoing element, and the error that fires must
  // not reach a listener an earlier, successful swipe left on that element.
  it('ignores the error a cleared src fires', () => {
    mountSurface();

    commitLeftSwipe();
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });
    vi.advanceTimersByTime(FRAME_STEP_ANIMATION_MS);
    commitLeftSwipe();
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });
    vi.advanceTimersByTime(FRAME_STEP_ANIMATION_MS);
    // nextImg took the first swipe and has now been cleared as the outgoing frame
    expect(nextImg.getAttribute('src')).toBe('');

    nextImg.dispatchEvent(new Event('error'));

    expect(imageUrls).toEqual(['/img/a.jpg', '/img/b.jpg', '/img/c.jpg']);
    expect(markImageBroken).not.toHaveBeenCalled();
  });

  // ── First frame not yet loaded ──────────────────────────────────────────
  //
  // A swipe that lands before the first frame loads puts the card's first load
  // on the incoming element. Unless that element is watched too, the card
  // never becomes ready and the frame stays hidden behind the fade-in gate.

  it('readies a card whose first frame never loaded once the incoming frame loads', () => {
    const onLayoutUpdate = vi.fn();
    mountSurface({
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
    mountSurface({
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
    mountSurface({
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
    mountSurface({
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

  // ── One recovery path ───────────────────────────────────────────────────
  //
  // Both elements report every error into setupFrameRecovery, which marks and
  // splices, then hands the element to the swipe's recover — judged by the
  // slide running at that moment.

  /** Swipe left once and let the slide finish: the other element now holds the current role. */
  function swapRoles(): void {
    commitLeftSwipe();
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });
    vi.advanceTimersByTime(FRAME_STEP_ANIMATION_MS);
  }

  // A swipe hands the current role to the other element, and a hover frame
  // failing there must be recovered, not left to the swipe's own one-shot
  // listener.
  it('recovers a frame that fails on the element a swipe swapped in', async () => {
    imageUrls.splice(
      0,
      imageUrls.length,
      '/img/a.jpg',
      'https://example.com/swapped-b.jpg',
      'https://example.com/swapped-c.jpg'
    );
    mountSurface();
    swapRoles();
    expect(nextImg.classList.contains('multi-image-frame-current')).toBe(true);

    // The hover's frame waits behind the placeholder until a worker takes it, then streams its raw URL
    vi.mocked(focusFrame).mockReturnValueOnce({
      pending: Promise.resolve({ kind: 'native' }),
    });
    applyScrubImage(nextImg, imageUrls[2], preloadState, vi.fn());
    expect(nextImg.classList.contains('scrub-loading')).toBe(true);
    await Promise.resolve();
    expect(nextImg.getAttribute('src')).toBe(imageUrls[2]);
    nextImg.dispatchEvent(new Event('error'));

    expect(nextImg.classList.contains('scrub-loading')).toBe(false);
    expect(nextImg.getAttribute('src')).toBe('/img/a.jpg');
    expect(imageUrls).toEqual([
      '/img/a.jpg',
      'https://example.com/swapped-b.jpg',
    ]);
  });

  it('recover abandons a slide whose incoming frame broke, keeping the frame on screen', () => {
    imageUrls.push('/img/d.jpg');
    const { recover } = mountSurface();
    swapRoles();
    commitLeftSwipe();

    // What onFrameBroken does before it recovers: c goes
    imageUrls.splice(2, 1);
    recover(currImg);

    expect(nextImg.classList.contains('multi-image-frame-current')).toBe(true);
    expect(nextImg.getAttribute('src')).toBe('/img/b.jpg');
    expect(currImg.getAttribute('src')).toBe('');
    expect(frameRaw(currImg)).toBeUndefined();
    for (const img of [currImg, nextImg]) {
      expect(img.className).not.toMatch(/multi-image-(exit|enter)/);
    }

    // The next swipe steps on from the frame on screen, b, and lands on d
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });
    commitLeftSwipe();
    expect(currImg.getAttribute('src')).toBe('/img/d.jpg');
  });

  it('recover re-finds the destination of a slide already carrying the broken frame out, resetting nothing', () => {
    const { recover } = mountSurface();
    swapRoles();
    commitLeftSwipe();

    imageUrls.splice(1, 1);
    recover(nextImg);

    // The slide carries on to its destination
    expect(nextImg.classList.contains('multi-image-exit-left')).toBe(true);
    expect(currImg.classList.contains('multi-image-enter-left')).toBe(true);
    expect(currImg.getAttribute('src')).toBe('/img/c.jpg');

    // Once the slide lands, the next swipe steps on from c and wraps round to the first frame
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });
    vi.advanceTimersByTime(FRAME_STEP_ANIMATION_MS);
    commitLeftSwipe();
    expect(nextImg.getAttribute('src')).toBe('/img/a.jpg');
  });

  it('recover shows the first frame when the broken frame is the one on screen', () => {
    const { recover } = mountSurface();
    swapRoles();

    imageUrls.splice(1, 1);
    recover(nextImg);

    expect(nextImg.getAttribute('src')).toBe('/img/a.jpg');
    expect(currImg.getAttribute('src')).toBe('');
    // Back on the first frame, so the next swipe lands on the frame after it
    commitLeftSwipe();
    expect(currImg.getAttribute('src')).toBe('/img/c.jpg');
  });

  it('only marks and splices when an error arrives for a frame the element has left', () => {
    imageUrls.splice(
      0,
      imageUrls.length,
      '/img/a.jpg',
      'https://example.com/late-b.jpg',
      'https://example.com/late-c.jpg'
    );
    mountSurface();
    assignFrame(currImg, imageUrls[1]);
    // The hover has moved on to c, which is still downloading
    awaitingFrame(currImg, imageUrls[2]);

    // b's own load fails late
    currImg.dispatchEvent(new Event('error'));

    expect(markImageBroken).toHaveBeenCalledWith(
      'https://example.com/late-b.jpg'
    );
    expect(imageUrls).toEqual(['/img/a.jpg', 'https://example.com/late-c.jpg']);
    expect(awaitsFrame(currImg, 'https://example.com/late-c.jpg')).toBe(true);
    expect(currImg.classList.contains('scrub-loading')).toBe(true);
  });

  // Recovery can land while the finger that swiped is still down, and that
  // swipe must still own the rest of its gesture.
  it('showFirstFrame leaves a swipe still under way', () => {
    const { showFirstFrame } = mountSurface();
    commitLeftSwipe();
    vi.advanceTimersByTime(FRAME_STEP_ANIMATION_MS);

    showFirstFrame();

    expect(nextImg.getAttribute('src')).toBe('/img/a.jpg');
    expect(thumbEl.classList.contains('swipe-active')).toBe(true);
    expect(basesView.classList.contains('dynamic-views-scroll-locked')).toBe(
      true
    );
    // Still one swipe per touch: moving further commits nothing
    firePointer(thumbEl, 'pointermove', { pointerType: 'touch', clientX: 10 });
    for (const img of [currImg, nextImg]) {
      expect(img.className).not.toMatch(/multi-image-(exit|enter)/);
    }
    // And the lift still swallows the click the swipe synthesizes
    firePointer(thumbEl, 'pointerup', { pointerType: 'touch' });
    const onClick = vi.fn();
    cardEl.addEventListener('click', onClick);
    cardEl.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true })
    );
    expect(onClick).not.toHaveBeenCalled();
  });

  // The engine fetches a frame shown from its raw URL itself, so a preload of
  // it would be the same download a second time.
  it('never has the preload download a first frame recovery showed from its raw URL', async () => {
    const urls = [
      'https://example.com/once-0.png',
      'https://example.com/once-1.png',
      'https://example.com/once-2.png',
      'https://example.com/once-3.png',
    ];
    imageUrls.splice(0, imageUrls.length, ...urls);
    preloadState = mainWindowPreloadState(imageUrls, controller.signal);
    assignFrame(currImg, urls[0]);
    mountSurface();

    // The first frame fails at render, and recovery moves onto once-1, first now
    currImg.dispatchEvent(new Event('error'));
    expect(currImg.getAttribute('src')).toBe(urls[1]);

    // The user goes to the far end, and the preload order runs back over it
    LoadingImage.instances = [];
    vi.stubGlobal('Image', LoadingImage);
    requestUrl.mockClear();
    try {
      claimPreload(preloadState, { url: urls[3], wraps: false });

      expect(LoadingImage.srcs).toContain(urls[2]);
      expect(LoadingImage.srcs).not.toContain(urls[1]);
      expect(requestUrl).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // ── Mobile: only a finger may swipe ─────────────────────────────────────
  //
  // On mobile, a mouse, trackpad, or pen already hover-scrubs this surface, so letting the same device also swipe it would fight the scrub. The renderer hands in its `app.isMobile`, the test that chose Scrub for the card.

  describe('on mobile', () => {
    it('a pen pointer sequence does not change the frame', () => {
      mountSurface({ isMobile: true });

      penSwipeLeft();
      firePointer(thumbEl, 'pointerup', { pointerType: 'pen', pressure: 0.5 });

      expect(thumbEl.classList.contains('swipe-active')).toBe(false);
      expect(currImg.classList.contains('multi-image-exit-left')).toBe(false);
    });

    it('a touch sequence still changes the frame', () => {
      mountSurface({ isMobile: true });

      commitLeftSwipe();

      expect(currImg.classList.contains('multi-image-exit-left')).toBe(true);
    });
  });

  // ── Incoming frame decoding ─────────────────────────────────────────────
  //
  // Only the Android app decodes a slide's incoming frame asynchronously: there a large picture's synchronous first decode holds the frame and skips the slide, while desktop Chromium would paint the incoming frame empty and WebKit ignores the attribute.

  describe('incoming frame decoding', () => {
    /** Each decode() the case started, oldest first; jsdom has no decode(), so every case runs on this stand-in. */
    let decodes: (ReturnType<typeof deferred<void>> & {
      el: HTMLImageElement;
    })[];

    beforeEach(() => {
      decodes = [];
      HTMLImageElement.prototype.decode = function (
        this: HTMLImageElement
      ): Promise<void> {
        const d = deferred<void>();
        decodes.push({ ...d, el: this });
        return d.promise;
      };
    });

    afterEach(() => {
      Platform.isAndroidApp = false;
      delete (HTMLImageElement.prototype as Partial<HTMLImageElement>).decode;
    });

    it('hides the frame a swipe slides in until its decode settles in the Android app', async () => {
      Platform.isAndroidApp = true;
      mountSurface({ isMobile: true });

      commitLeftSwipe();

      expect(nextImg.classList.contains('dynamic-views-decode-pending')).toBe(
        true
      );
      expect(currImg.classList.contains('dynamic-views-decode-pending')).toBe(
        false
      );
      decodes[0].resolve();
      await flushMicrotasks();
      expect(nextImg.classList.contains('dynamic-views-decode-pending')).toBe(
        false
      );
    });

    it('lets a frame still downloading stream in without waiting on a decode', async () => {
      Platform.isAndroidApp = true;
      mountSurface({ isMobile: true });

      vi.mocked(focusFrame).mockReturnValueOnce({
        pending: Promise.resolve({ kind: 'native' }),
      });
      commitLeftSwipe();
      await flushMicrotasks();

      expect(nextImg.getAttribute('src')).toBe(imageUrls[1]);
      expect(nextImg.classList.contains('dynamic-views-decode-pending')).toBe(
        false
      );
      expect(decodes).toHaveLength(0);
    });

    it('shows the frame at once when its decode is rejected', async () => {
      Platform.isAndroidApp = true;
      mountSurface({ isMobile: true });

      commitLeftSwipe();
      decodes[0].reject(new DOMException('cannot be decoded', 'EncodingError'));
      await flushMicrotasks();

      expect(nextImg.classList.contains('dynamic-views-decode-pending')).toBe(
        false
      );
    });

    it('shows a slid-in frame still waiting on its decode once a reset swaps it back in place', () => {
      Platform.isAndroidApp = true;
      const swipe = mountSurface({ isMobile: true });

      swipeLeft();
      swipe.reset();

      expect(currImg.classList.contains('dynamic-views-decode-pending')).toBe(
        false
      );
      expect(nextImg.classList.contains('dynamic-views-decode-pending')).toBe(
        false
      );
    });

    it('leaves a later reveal pending when an earlier decode of the same element settles', async () => {
      Platform.isAndroidApp = true;
      mountSurface({ isMobile: true });

      // Three swipes inside one slide: each takes the other element, so the third slides the first one's element in again
      swipeLeft();
      swipeLeft();
      commitLeftSwipe();
      const [first, , third] = decodes;
      expect(third.el).toBe(first.el);
      first.resolve();
      await flushMicrotasks();

      expect(first.el.classList.contains('dynamic-views-decode-pending')).toBe(
        true
      );
      third.resolve();
      await flushMicrotasks();
      expect(first.el.classList.contains('dynamic-views-decode-pending')).toBe(
        false
      );
    });

    it('marks the frame a swipe slides in async in the Android app', () => {
      Platform.isAndroidApp = true;
      mountSurface({ isMobile: true });

      commitLeftSwipe();

      expect(nextImg.getAttribute('decoding')).toBe('async');
      expect(currImg.hasAttribute('decoding')).toBe(false);
    });

    it('drops the attribute from a slid-in frame before a reset swaps it back in place', () => {
      Platform.isAndroidApp = true;
      const swipe = mountSurface({ isMobile: true });

      swipeLeft();
      swipe.reset();

      expect(currImg.hasAttribute('decoding')).toBe(false);
      expect(nextImg.hasAttribute('decoding')).toBe(false);
    });

    it('leaves the incoming frame without the attribute elsewhere', () => {
      mountSurface({ isMobile: true });

      commitLeftSwipe();

      expect(nextImg.hasAttribute('decoding')).toBe(false);
      expect(nextImg.classList.contains('dynamic-views-decode-pending')).toBe(
        false
      );
    });
  });
});

// ── observeVisibilityReset / unobserveVisibilityReset ───────────────────────

describe('observeVisibilityReset / unobserveVisibilityReset', () => {
  let thumbEl: HTMLElement;
  /** The observer the steps module built for the case's window, and the callback handed to it. */
  let observer: { observe: Mock; unobserve: Mock };
  let ioCallback: IntersectionObserverCallback;

  // Each case's surface lives in a fresh iframe's document: the module keeps one observer per window, so a fresh window is what makes the case's own stub the one constructed, whatever ran earlier in the file
  beforeEach(() => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const frameWindow = frame.contentWindow as Window & {
      IntersectionObserver: unknown;
    };
    frameWindow.IntersectionObserver = class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
      constructor(cb: IntersectionObserverCallback) {
        ioCallback = cb;
        // eslint-disable-next-line @typescript-eslint/no-this-alias -- the instance under test, captured as the module builds it
        observer = this;
      }
    };
    thumbEl = frameWindow.document.createElement('div');
  });

  afterEach(() => {
    document.body.replaceChildren();
  });

  /** Fire the observer's callback for `entries`, as the browser batches them. */
  const deliver = (
    ...entries: Array<{ target: Element; isIntersecting: boolean }>
  ): void =>
    ioCallback(
      entries as unknown as IntersectionObserverEntry[],
      observer as unknown as IntersectionObserver
    );

  it('observes the element it registers', () => {
    observeVisibilityReset(thumbEl, vi.fn());

    expect(observer.observe).toHaveBeenCalledWith(thumbEl);
  });

  it('calls onReset when re-entering after being hidden', () => {
    const onReset = vi.fn();
    observeVisibilityReset(thumbEl, onReset);

    deliver({ target: thumbEl, isIntersecting: false });
    deliver({ target: thumbEl, isIntersecting: true });

    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('does not call onReset on first intersection (was never hidden)', () => {
    const onReset = vi.fn();
    observeVisibilityReset(thumbEl, onReset);

    deliver({ target: thumbEl, isIntersecting: true });

    expect(onReset).not.toHaveBeenCalled();
  });

  it('processes ALL entries in batch (not just first)', () => {
    const thumbEl2 = thumbEl.ownerDocument.createElement('div');
    const onReset1 = vi.fn();
    const onReset2 = vi.fn();

    observeVisibilityReset(thumbEl, onReset1);
    observeVisibilityReset(thumbEl2, onReset2);

    deliver(
      { target: thumbEl, isIntersecting: false },
      { target: thumbEl2, isIntersecting: false }
    );
    deliver(
      { target: thumbEl, isIntersecting: true },
      { target: thumbEl2, isIntersecting: true }
    );

    expect(onReset1).toHaveBeenCalledTimes(1);
    expect(onReset2).toHaveBeenCalledTimes(1);
  });

  it('unobserveVisibilityReset stops observing the element and drops its state', () => {
    const onReset = vi.fn();
    observeVisibilityReset(thumbEl, onReset);
    unobserveVisibilityReset(thumbEl);

    expect(observer.unobserve).toHaveBeenCalledWith(thumbEl);
    // A delivery already queued for it is a no-op
    deliver({ target: thumbEl, isIntersecting: false });
    deliver({ target: thumbEl, isIntersecting: true });
    expect(onReset).not.toHaveBeenCalled();
  });
});
