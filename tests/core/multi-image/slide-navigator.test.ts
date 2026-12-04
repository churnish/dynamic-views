/**
 * The Slide cover navigator's failure handling and animation timing.
 *
 * A cover whose every image fails has to reach `onAllFailed`, or the renderer
 * never swaps in its placeholder and the cover stays collapsed and empty.
 * Failures outside the navigator — a preload download, the image viewer —
 * mark a frame broken without telling it, so exhaustion has to count the
 * global broken set too.
 *
 * A broken download also splices its frame out of the live set, wherever the
 * user stands, so every step starts from the frame on screen rather than from
 * an index the splice has moved. A frame the navigator showed raw that then fails is only marked broken, by the navigator's own listeners.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Mock } from 'vitest';

// The seam under the status probe, which a navigator handed a preload state reaches only once a frame's native load fails
const requestUrl = vi.hoisted(() => vi.fn());
vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  requestUrl,
}));

import { processImagePaths } from '../../../src/core/image';
import {
  brokenImageUrls,
  createReserveRefill,
  markImageBroken,
  setupImageLoadHandler,
} from '../../../src/core/image-loader';
import {
  claimPreload,
  type PreloadState,
} from '../../../src/core/multi-image/preload';
import {
  createSlideNavigator,
  type SlideNavigatorOptions,
} from '../../../src/core/multi-image/slide';
import {
  firstUnbrokenIndex,
  getNextImageIndex,
  stepFromShownFrame,
} from '../../../src/core/multi-image/steps';
import {
  assignFrame,
  awaitingFrame,
  awaitsFrame,
  frameRaw,
  heldFrame,
  roleElements,
} from '../../../src/core/multi-image/frame-state';
import {
  DeferredImage,
  HttpFailingImage,
  LoadingImage,
  usePreloadStubs,
} from '../../helpers/preload-fixtures';
import {
  detachedBrokenHandler,
  drainedPreloadState,
  flushMicrotasks,
  mainWindowPreloadState,
  mountDualImageEmbed,
} from '../../helpers/multi-image-fixtures';

/** An embed built the way renderSlideCover builds one, with a navigator over it. A case that hands it no preload state gets a drained one, so each step shows its frame at once and warms nothing: the navigation, not the preload, is what those cases pin. */
function mountNavigator(
  urls: string[],
  options: Omit<
    SlideNavigatorOptions,
    'imageUrls' | 'imageEmbed' | 'preloadState'
  > & { preloadState?: PreloadState }
) {
  const cover = document.createElement('div');
  cover.className = 'card-cover card-cover-slide';
  document.body.appendChild(cover);
  const { embed, currImg, nextImg } = mountDualImageEmbed(cover, urls[0]);

  const { navigate, reset } = createSlideNavigator({
    ...options,
    imageUrls: urls,
    imageEmbed: embed,
    preloadState:
      options.preloadState ?? drainedPreloadState(urls, options.signal),
  });
  return { navigate, reset, embed, currImg, nextImg };
}

// The step both engines share — the Slide navigator and the touch swipe
describe('stepFromShownFrame', () => {
  const SET = ['a.png', 'b.png', 'c.png', 'd.png'];

  /** An element showing `raw`, recorded as every display path records it. */
  function showing(raw: string): HTMLImageElement {
    const img = document.createElement('img');
    assignFrame(img, raw);
    return img;
  }

  describe('with the frame on screen still in the set', () => {
    // The stored index is deliberately stale — what an earlier splice leaves behind
    it('steps forward and back from where the frame sits now', () => {
      expect(stepFromShownFrame(showing('b.png'), SET, 3, 1)).toEqual({
        shownIndex: 1,
        landingIndex: 2,
      });
      expect(stepFromShownFrame(showing('b.png'), SET, 3, -1)).toEqual({
        shownIndex: 1,
        landingIndex: 0,
      });
    });

    it('wraps at either end', () => {
      expect(stepFromShownFrame(showing('d.png'), SET, 0, 1)).toEqual({
        shownIndex: 3,
        landingIndex: 0,
      });
      expect(stepFromShownFrame(showing('a.png'), SET, 3, -1)).toEqual({
        shownIndex: 0,
        landingIndex: 3,
      });
    });

    it('finds a frame the element still waits on', () => {
      const img = document.createElement('img');
      awaitingFrame(img, 'c.png');

      expect(stepFromShownFrame(img, SET, 0, 1)).toEqual({
        shownIndex: 2,
        landingIndex: 3,
      });
    });
  });

  // No index is the frame on screen and the caller kept no neighbors, so the stored one — where the frame sat before its splice — is where its successor sits now
  describe('with the frame on screen spliced out', () => {
    const WITHOUT_B = ['a.png', 'c.png', 'd.png'];

    it('lands a forward step on its successor', () => {
      expect(stepFromShownFrame(showing('b.png'), WITHOUT_B, 1, 1)).toEqual({
        shownIndex: null,
        landingIndex: 1,
      });
    });

    it('lands a backward step on its predecessor', () => {
      expect(stepFromShownFrame(showing('b.png'), WITHOUT_B, 1, -1)).toEqual({
        shownIndex: null,
        landingIndex: 0,
      });
    });

    it('wraps at either end', () => {
      // The last frame went, so its successor is the first
      expect(
        stepFromShownFrame(showing('d.png'), ['a.png', 'b.png', 'c.png'], 3, 1)
      ).toEqual({ shownIndex: null, landingIndex: 0 });
      // The first frame went, so its predecessor is the last
      expect(
        stepFromShownFrame(showing('a.png'), ['b.png', 'c.png', 'd.png'], 0, -1)
      ).toEqual({ shownIndex: null, landingIndex: 2 });
    });
  });

  // d was stepped to from a, wrapping, so its neighbors are c before and a after. The stored index, 3, is past the end of every set below.
  describe('with the frame on screen spliced out, placed by its neighbors', () => {
    const OF_D = { before: 'c.png', after: 'a.png' };

    it('lands on the entry after it, or just before that entry', () => {
      const WITHOUT_C_D = ['a.png', 'b.png'];

      expect(
        stepFromShownFrame(showing('d.png'), WITHOUT_C_D, 3, 1, OF_D)
      ).toEqual({ shownIndex: null, landingIndex: 0 });
      expect(
        stepFromShownFrame(showing('d.png'), WITHOUT_C_D, 3, -1, OF_D)
      ).toEqual({ shownIndex: null, landingIndex: 1 });
    });

    it('falls back to the entry before it once the entry after it is gone too', () => {
      const WITHOUT_A_D = ['b.png', 'c.png'];

      expect(
        stepFromShownFrame(showing('d.png'), WITHOUT_A_D, 3, 1, OF_D)
      ).toEqual({ shownIndex: null, landingIndex: 0 });
      expect(
        stepFromShownFrame(showing('d.png'), WITHOUT_A_D, 3, -1, OF_D)
      ).toEqual({ shownIndex: null, landingIndex: 1 });
    });

    it('falls back to the stored index once both are gone', () => {
      expect(
        stepFromShownFrame(showing('d.png'), ['b.png', 'e.png'], 1, 1, OF_D)
      ).toEqual({ shownIndex: null, landingIndex: 1 });
    });
  });

  // A picture from the note's reserve took the slot: landing one past it would skip it until the next lap
  describe('with the frame on screen replaced in place', () => {
    const OF_B = { before: 'a.png', after: 'c.png' };
    const B_REPLACED = ['a.png', 'r.png', 'c.png', 'd.png'];

    it('lands a forward and a backward step on the picture that took its slot', () => {
      expect(
        stepFromShownFrame(showing('b.png'), B_REPLACED, 1, 1, OF_B)
      ).toEqual({ shownIndex: null, landingIndex: 1 });
      expect(
        stepFromShownFrame(showing('b.png'), B_REPLACED, 1, -1, OF_B)
      ).toEqual({ shownIndex: null, landingIndex: 1 });
    });

    it('finds the slot across the wrap', () => {
      // a was first, so its neighbors were d before and b after
      expect(
        stepFromShownFrame(
          showing('a.png'),
          ['r.png', 'b.png', 'c.png', 'd.png'],
          0,
          1,
          { before: 'd.png', after: 'b.png' }
        )
      ).toEqual({ shownIndex: null, landingIndex: 0 });
    });

    it('lands on 0 in a set of one', () => {
      expect(
        stepFromShownFrame(showing('a.png'), ['r.png'], 0, -1, {
          before: 'r.png',
          after: 'r.png',
        })
      ).toEqual({ shownIndex: null, landingIndex: 0 });
    });

    // Scrub keeps no neighbors: its stored index is the slot itself
    it('keeps the stored index without neighbors', () => {
      expect(stepFromShownFrame(showing('b.png'), B_REPLACED, 1, 1)).toEqual({
        shownIndex: null,
        landingIndex: 1,
      });
    });
  });
});

// The skip loop both engines and the image viewer's steps share
describe('getNextImageIndex', () => {
  const urls = ['a', 'b', 'c', 'd'];
  const noneBroken = () => false;
  const brokenSet = (...broken: string[]) => {
    const set = new Set(broken);
    return (url: string) => set.has(url);
  };

  describe('stepping', () => {
    it('steps forward', () => {
      expect(getNextImageIndex(0, 1, urls, noneBroken)).toBe(1);
    });

    it('steps backward', () => {
      expect(getNextImageIndex(2, -1, urls, noneBroken)).toBe(1);
    });

    it('wraps forward past the end', () => {
      expect(getNextImageIndex(3, 1, urls, noneBroken)).toBe(0);
    });

    it('wraps back past the start', () => {
      expect(getNextImageIndex(0, -1, urls, noneBroken)).toBe(3);
    });
  });

  describe('broken entries', () => {
    it('skips a single broken middle entry', () => {
      expect(getNextImageIndex(0, 1, urls, brokenSet('b'))).toBe(2);
    });

    it('skips a run of broken entries', () => {
      expect(getNextImageIndex(0, 1, urls, brokenSet('b', 'c'))).toBe(3);
    });

    it('skips broken entries backward', () => {
      expect(getNextImageIndex(3, -1, urls, brokenSet('c', 'b'))).toBe(0);
    });

    it('wraps past the end while skipping broken entries', () => {
      expect(getNextImageIndex(1, 1, urls, brokenSet('c', 'd'))).toBe(0);
    });

    it('returns -1 when every entry is broken', () => {
      expect(getNextImageIndex(0, 1, urls, brokenSet('a', 'b', 'c', 'd'))).toBe(
        -1
      );
    });

    it('returns -1 when only the current entry is valid', () => {
      expect(getNextImageIndex(0, 1, urls, brokenSet('b', 'c', 'd'))).toBe(-1);
    });

    it('steps away from a broken current entry', () => {
      expect(getNextImageIndex(1, 1, urls, brokenSet('b'))).toBe(2);
    });

    it('wraps away from a broken current entry at the end', () => {
      expect(getNextImageIndex(3, 1, urls, brokenSet('d'))).toBe(0);
    });
  });

  describe('degenerate input', () => {
    it('returns -1 for a single-entry array', () => {
      expect(getNextImageIndex(0, 1, ['a'], noneBroken)).toBe(-1);
    });

    it('returns -1 for an empty array', () => {
      expect(getNextImageIndex(0, 1, [], noneBroken)).toBe(-1);
    });
  });
});

// The Slide navigator's skip loop calls this directly, with a stop the stepper never passes: the frame on screen, or null once that frame was spliced out
describe('firstUnbrokenIndex', () => {
  const urls = ['a', 'b', 'c', 'd'];
  const brokenSet = (...broken: string[]) => {
    const set = new Set(broken);
    return (url: string) => set.has(url);
  };

  it('returns the start itself when it is not broken', () => {
    expect(firstUnbrokenIndex(2, 1, urls, brokenSet())).toBe(2);
  });

  it('skips broken entries forward from the start', () => {
    expect(firstUnbrokenIndex(1, 1, urls, brokenSet('b', 'c'))).toBe(3);
  });

  it('skips broken entries backward, wrapping past the start', () => {
    expect(firstUnbrokenIndex(1, -1, urls, brokenSet('b', 'a'))).toBe(3);
  });

  it('wraps past the end going forward', () => {
    expect(firstUnbrokenIndex(3, 1, urls, brokenSet('d'))).toBe(0);
  });

  it('returns -1 when every entry is broken', () => {
    expect(firstUnbrokenIndex(0, 1, urls, brokenSet('a', 'b', 'c', 'd'))).toBe(
      -1
    );
  });

  it('returns -1 when the first unbroken entry is the stop', () => {
    expect(firstUnbrokenIndex(2, 1, urls, brokenSet('c', 'd'), 0)).toBe(-1);
  });

  it('returns an entry found before the stop', () => {
    expect(firstUnbrokenIndex(2, 1, urls, brokenSet('c'), 0)).toBe(3);
  });

  it('with no stop, returns the only unbroken entry wherever it is', () => {
    expect(firstUnbrokenIndex(1, 1, urls, brokenSet('b', 'c', 'd'))).toBe(0);
  });

  it('returns -1 for an empty array', () => {
    expect(firstUnbrokenIndex(0, 1, [], brokenSet())).toBe(-1);
  });
});

describe('createSlideNavigator', () => {
  let controller: AbortController;
  let onAllFailed: Mock;

  beforeEach(() => {
    brokenImageUrls.clear();
    controller = new AbortController();
    onAllFailed = vi.fn();
  });

  afterEach(() => {
    controller.abort();
    brokenImageUrls.clear();
    document.body.replaceChildren();
    vi.useRealTimers();
  });

  describe('exhaustion', () => {
    // The whole reported path: index 0 fails at render, recovery steps through
    // every other frame, and each of those fails in turn.
    it('reports every image failed once each frame of a cover has failed', () => {
      const urls = [
        'https://example.com/all-a.png',
        'https://example.com/all-b.png',
        'https://example.com/all-c.png',
      ];
      const { currImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
      });

      currImg.dispatchEvent(new Event('error'));
      expect(currImg.src).toBe(urls[1]);

      currImg.dispatchEvent(new Event('error'));
      expect(currImg.src).toBe(urls[2]);
      expect(onAllFailed).not.toHaveBeenCalled();

      currImg.dispatchEvent(new Event('error'));
      expect(onAllFailed).toHaveBeenCalledTimes(1);
    });

    // Every other frame was marked broken elsewhere after this card rendered, so
    // the recovery step finds nothing left before any load can fail.
    it('reports every image failed when recovery finds every other frame already broken', () => {
      const urls = [
        'https://example.com/pre-a.png',
        'https://example.com/pre-b.png',
      ];
      const { navigate } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
      });

      markImageBroken(urls[1]);
      markImageBroken(urls[0]);
      navigate(1, false, true);

      expect(onAllFailed).toHaveBeenCalledTimes(1);
    });

    // A user step runs with the frame on screen still fine, so finding nothing
    // else to show is not exhaustion.
    it('never reports from a user step', () => {
      const urls = [
        'https://example.com/user-a.png',
        'https://example.com/user-b.png',
        'https://example.com/user-c.png',
      ];
      const { navigate, currImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
      });
      markImageBroken(urls[1]);
      markImageBroken(urls[2]);

      navigate(1);

      expect(onAllFailed).not.toHaveBeenCalled();
      expect(currImg.src).toBe(urls[0]);
    });

    it('does not report while a frame is still left to try', () => {
      const urls = [
        'https://example.com/left-a.png',
        'https://example.com/left-b.png',
        'https://example.com/left-c.png',
      ];
      const { navigate, currImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
      });

      markImageBroken(urls[0]);
      navigate(1, false, true);
      currImg.dispatchEvent(new Event('error'));

      expect(onAllFailed).not.toHaveBeenCalled();
      expect(currImg.src).toBe(urls[2]);
    });
  });

  // The navigator matches a failed load by comparing img.src with the URL it
  // set. A raw frontmatter URL with a space never equals the normalized src,
  // so a comparison against the raw URL would leave the failure unhandled and
  // the broken frame on screen.
  describe('frames whose frontmatter URL needed serializing', () => {
    it.each([
      ['a space', 'https://example.com/my photo.png'],
      ['non-ASCII', 'https://example.com/фото.png'],
    ])('recognizes the failure of a frame whose URL held %s', (_, raw) => {
      const urls = [
        'https://example.com/serialized-first.png',
        ...processImagePaths([raw]).externalUrls,
      ];
      const { navigate, nextImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
      });

      navigate(1);
      nextImg.dispatchEvent(new Event('error'));

      expect(brokenImageUrls.has(urls[1])).toBe(true);
      expect(nextImg.classList.contains('dynamic-views-hidden')).toBe(true);
    });
  });

  // A frame shown in place of another rather than slid in: the first frame, a
  // recovery step's, a reset's. The renderer once watched the first alone,
  // matching its failure through the src getter, which a raw URL with a space
  // or non-ASCII never equals; a reset's had no watch at all.
  describe('a frame shown in place', () => {
    it.each([
      ['a space', 'https://example.com/my first.png'],
      ['non-ASCII', 'https://example.com/первый.png'],
    ])(
      'moves on from a first frame that fails at render, one whose raw URL held %s',
      (_, raw) => {
        const urls = [raw, 'https://example.com/in-place-second.png'];
        const { currImg } = mountNavigator(urls, {
          signal: controller.signal,
          onAllFailed,
        });

        currImg.dispatchEvent(new Event('error'));

        expect(brokenImageUrls.has(raw)).toBe(true);
        expect(currImg.getAttribute('src')).toBe(urls[1]);
        expect(currImg.classList.contains('dynamic-views-hidden')).toBe(false);
        expect(onAllFailed).not.toHaveBeenCalled();
      }
    );

    it('reports every image failed when the first frame fails with every other frame already broken', () => {
      const urls = [
        'https://example.com/in-place-last-a.png',
        'https://example.com/in-place-last-b.png',
      ];
      const { currImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
      });
      markImageBroken(urls[1]);

      currImg.dispatchEvent(new Event('error'));

      expect(onAllFailed).toHaveBeenCalledTimes(1);
    });

    it('moves on from a first frame that fails once a reset has shown it again', () => {
      vi.useFakeTimers();
      const urls = [
        'https://example.com/reshown-a.png',
        'https://example.com/reshown-b.png',
        'https://example.com/reshown-c.png',
      ];
      const { navigate, reset, embed } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
      });
      navigate(1);
      vi.advanceTimersByTime(300);
      reset();
      const current = roleElements(embed)!.currImg;
      expect(current.getAttribute('src')).toBe(urls[0]);

      current.dispatchEvent(new Event('error'));

      expect(brokenImageUrls.has(urls[0])).toBe(true);
      expect(current.getAttribute('src')).toBe(urls[1]);
    });

    // A reset runs every time the cover comes back into view, mostly onto the frame it never left
    it('writes no src on a reset that finds the first frame already shown', () => {
      const urls = [
        'https://example.com/unmoved-a.png',
        'https://example.com/unmoved-b.png',
      ];
      const { reset, currImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
      });
      const setSrc = vi.spyOn(HTMLImageElement.prototype, 'src', 'set');

      try {
        reset();

        expect(setSrc).not.toHaveBeenCalled();
        expect(currImg.getAttribute('src')).toBe(urls[0]);
      } finally {
        setSrc.mockRestore();
      }
    });

    // The element keeps its frame for the whole exit slide, and a failure there must not step on in place from the frame the user has just stepped to
    it('keeps the frame a slide brings in on screen when the frame shown in place fails while sliding out', () => {
      vi.useFakeTimers();
      const urls = [
        'https://example.com/exiting-a.png',
        'https://example.com/exiting-b.png',
        'https://example.com/exiting-c.png',
      ];
      const { navigate, embed, currImg, nextImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
      });

      navigate(1);
      vi.advanceTimersByTime(100);
      currImg.dispatchEvent(new Event('error'));

      // Marked for every later step, and nothing else
      expect(brokenImageUrls.has(urls[0])).toBe(true);
      expect(frameRaw(nextImg)).toBe(urls[1]);
      expect(currImg.classList.contains('dynamic-views-hidden')).toBe(false);

      vi.advanceTimersByTime(200);

      expect(roleElements(embed)!.currImg).toBe(nextImg);
      expect(heldFrame(nextImg)).toBe(urls[1]);
      expect(frameRaw(currImg)).toBeUndefined();
      expect(currImg.classList.contains('dynamic-views-hidden')).toBe(false);
      expect(onAllFailed).not.toHaveBeenCalled();
    });
  });

  // renderSlideCover wires the card's own load handler to the first frame's element as well, and that handler settling the failure itself would take the cover off while the incoming frame still shows
  describe('beside the card load handler', () => {
    it('keeps the cover when the frame shown in place fails while sliding out', () => {
      vi.useFakeTimers();
      const urls = [
        'https://example.com/handler-a.png',
        'https://example.com/handler-b.png',
        'https://example.com/handler-c.png',
      ];
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-cover has-cover';
      const cover = cardEl
        .createDiv('card-cover-wrapper')
        .createDiv('card-cover card-cover-slide');
      document.body.appendChild(cardEl);
      const { embed, currImg, nextImg } = mountDualImageEmbed(cover, urls[0]);
      const onFailed = vi.fn();
      // Wired ahead of the navigator, in renderSlideCover's order
      setupImageLoadHandler(currImg, cardEl, {
        onFailed,
        framesSettleOwnFailure: true,
      });
      const { navigate } = createSlideNavigator({
        imageUrls: urls,
        imageEmbed: embed,
        signal: controller.signal,
        preloadState: drainedPreloadState(urls, controller.signal),
        onAllFailed,
      });

      navigate(1);
      vi.advanceTimersByTime(100);
      currImg.dispatchEvent(new Event('error'));
      // Past the two frames the card's own failure settle waits, with the slide still running
      vi.advanceTimersByTime(50);

      expect(brokenImageUrls.has(urls[0])).toBe(true);
      expect(cardEl.querySelector('.card-cover')).not.toBeNull();
      expect(cardEl.classList.contains('no-valid-images')).toBe(false);
      expect(onFailed).not.toHaveBeenCalled();

      vi.advanceTimersByTime(150);

      // The navigator's own recovery decides, and keeps the frame the user stepped to
      expect(roleElements(embed)!.currImg).toBe(nextImg);
      expect(heldFrame(nextImg)).toBe(urls[1]);
      expect(cardEl.querySelector('.card-cover')).not.toBeNull();
      expect(cardEl.classList.contains('no-valid-images')).toBe(false);
      expect(onFailed).not.toHaveBeenCalled();
      expect(onAllFailed).not.toHaveBeenCalled();
    });
  });

  describe('slide change notice', () => {
    // A recovery step that armed the incoming element's notice as well as its own would fire the stale one beside the next slide's
    it('notifies once per frame brought in, after a recovery step', () => {
      vi.useFakeTimers();
      const onSlideChange = vi.fn();
      const urls = [
        'https://example.com/notice-a.png',
        'https://example.com/notice-b.png',
        'https://example.com/notice-c.png',
      ];
      const { navigate, currImg, nextImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
        onSlideChange,
      });

      // The first frame is broken, and recovery shows b in its place
      markImageBroken(urls[0]);
      navigate(1, false, true);
      currImg.dispatchEvent(new Event('load'));
      expect(onSlideChange).toHaveBeenCalledTimes(1);

      // A step slides c in on the other element
      navigate(1);
      nextImg.dispatchEvent(new Event('load'));

      expect(onSlideChange).toHaveBeenCalledTimes(2);
      expect(onSlideChange).toHaveBeenLastCalledWith(nextImg);
    });

    // A frame that failed kept the notice armed for it, which then fired a second notice on the element's next load
    it("notifies a later frame's load once on an element whose earlier frame failed", () => {
      vi.useFakeTimers();
      const onSlideChange = vi.fn();
      const urls = [
        'https://example.com/stale-a.png',
        'https://example.com/stale-b.png',
        'https://example.com/stale-c.png',
        'https://example.com/stale-d.png',
      ];
      const { navigate, nextImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
        onSlideChange,
      });

      // b fails on its way in, and the move-on slides c in on the other element
      navigate(1);
      nextImg.dispatchEvent(new Event('error'));
      vi.advanceTimersByTime(300 + 50 + 300);

      // The element b failed on brings d in
      navigate(1);
      expect(frameRaw(nextImg)).toBe(urls[3]);
      nextImg.dispatchEvent(new Event('load'));

      expect(onSlideChange).toHaveBeenCalledTimes(1);
      expect(onSlideChange).toHaveBeenCalledWith(nextImg);
    });
  });

  describe('animation timing', () => {
    it('finishes a slide after the duration it is handed', () => {
      vi.useFakeTimers();
      const urls = [
        'https://example.com/time-a.png',
        'https://example.com/time-b.png',
      ];
      const { navigate, embed, currImg, nextImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
        animationDuration: 500,
      });

      navigate(1);
      vi.advanceTimersByTime(499);
      expect(roleElements(embed)!.currImg).toBe(currImg);

      vi.advanceTimersByTime(1);
      expect(roleElements(embed)!.currImg).toBe(nextImg);
      expect(nextImg.className).not.toContain('multi-image-enter');
      expect(currImg.getAttribute('src')).toBe('');
    });

    // A failure after the slide landed has no slide to wait for, so the cover leaves the blank frame at once
    it('moves on at once from a frame that fails after its slide landed', () => {
      vi.useFakeTimers();
      const urls = [
        'https://example.com/late-a.png',
        'https://example.com/late-b.png',
        'https://example.com/late-c.png',
      ];
      const { navigate, currImg, nextImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
      });

      navigate(1);
      vi.advanceTimersByTime(300);
      nextImg.dispatchEvent(new Event('error'));
      expect(frameRaw(currImg)).not.toBe(urls[2]);

      vi.advanceTimersByTime(0);
      expect(frameRaw(currImg)).toBe(urls[2]);
    });

    // A failure mid-slide still lets the slide finish before the move-on starts over it
    it('waits out a running slide before moving on from a frame that fails on its way in', () => {
      vi.useFakeTimers();
      const urls = [
        'https://example.com/early-a.png',
        'https://example.com/early-b.png',
        'https://example.com/early-c.png',
      ];
      const { navigate, currImg, nextImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
      });

      navigate(1);
      nextImg.dispatchEvent(new Event('error'));
      vi.advanceTimersByTime(349);
      expect(frameRaw(currImg)).not.toBe(urls[2]);

      vi.advanceTimersByTime(1);
      expect(frameRaw(currImg)).toBe(urls[2]);
    });

    it('falls back to the default duration when handed none', () => {
      vi.useFakeTimers();
      const urls = [
        'https://example.com/default-a.png',
        'https://example.com/default-b.png',
      ];
      const { navigate, embed, currImg, nextImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
      });

      navigate(1);
      vi.advanceTimersByTime(299);
      expect(roleElements(embed)!.currImg).toBe(currImg);

      vi.advanceTimersByTime(1);
      expect(roleElements(embed)!.currImg).toBe(nextImg);
    });
  });

  // The card's broken handler splices a frame out of the set the navigator steps through, whichever frame the user is on
  describe('a set spliced in place', () => {
    const SET = [
      'https://example.com/splice-a.png',
      'https://example.com/splice-b.png',
      'https://example.com/splice-c.png',
      'https://example.com/splice-d.png',
    ];

    /** A cover on its own copy of SET, stepped forward `steps` times with each slide finished. */
    function mountStepped(steps: number) {
      vi.useFakeTimers();
      const urls = [...SET];
      const mounted = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
      });
      for (let i = 0; i < steps; i++) {
        mounted.navigate(1);
        vi.advanceTimersByTime(300);
      }
      return { urls, ...mounted };
    }

    /** The frame the running slide brings in. */
    const incomingRaw = (embed: HTMLElement): string | undefined =>
      frameRaw(roleElements(embed)!.nextImg);

    it('lands a next step on the successor of the frame on screen once that frame is spliced out', () => {
      const { urls, navigate, embed } = mountStepped(1);

      urls.splice(1, 1);
      navigate(1);

      expect(incomingRaw(embed)).toBe(SET[2]);
    });

    it('lands a previous step on the predecessor of the frame on screen once that frame is spliced out', () => {
      const { urls, navigate, embed } = mountStepped(1);

      urls.splice(1, 1);
      navigate(-1);

      expect(incomingRaw(embed)).toBe(SET[0]);
    });

    // A stored index ran one past the frame on screen here, and wrapped round to the first frame
    it('lands a next step on the successor of the frame on screen once an earlier frame is spliced out', () => {
      const { urls, navigate, embed } = mountStepped(2);

      urls.splice(1, 1);
      navigate(1);

      expect(incomingRaw(embed)).toBe(SET[3]);
    });
  });

  // A frame the navigator showed that fails gives its slot to the next picture the note holds, and the step after it lands there
  describe('a slot refilled from the reserve', () => {
    const SET = [
      'https://example.com/refill-a.png',
      'https://example.com/refill-b.png',
      'https://example.com/refill-c.png',
    ];
    const RESERVE = 'app://local/refill-r.png';

    it('shows the picture that took a failed first frame’s slot in its place', () => {
      const urls = [...SET];
      const { currImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
        refill: createReserveRefill([RESERVE]),
      });

      currImg.dispatchEvent(new Event('error'));

      expect(urls).toEqual([RESERVE, SET[1], SET[2]]);
      expect(heldFrame(currImg)).toBe(RESERVE);
      expect(onAllFailed).not.toHaveBeenCalled();
    });

    it.each([
      ['forward', 1],
      ['backward', -1],
    ] as const)(
      'lands a %s step on the picture that took the slot of the frame on screen',
      (_, direction) => {
        vi.useFakeTimers();
        const urls = [...SET];
        const { navigate, embed } = mountNavigator(urls, {
          signal: controller.signal,
          onAllFailed,
        });
        navigate(1);
        vi.advanceTimersByTime(300);

        // The preload broken handler refilled the slot of the frame on screen
        urls[1] = RESERVE;
        navigate(direction);

        expect(frameRaw(roleElements(embed)!.nextImg)).toBe(RESERVE);
      }
    );

    it('moves on from a frame that failed sliding in onto the picture that took its slot', () => {
      vi.useFakeTimers();
      const urls = [...SET];
      const { navigate, embed } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
        refill: createReserveRefill([RESERVE]),
      });

      navigate(1);
      roleElements(embed)!.nextImg.dispatchEvent(new Event('error'));
      expect(urls).toEqual([SET[0], RESERVE, SET[2]]);
      // The slide finishes, then the move-on steps
      vi.advanceTimersByTime(350);

      expect(frameRaw(roleElements(embed)!.nextImg)).toBe(RESERVE);
    });

    it('keeps a mark a mark when the reserve has nothing left', () => {
      const urls = [...SET];
      const { currImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
        refill: createReserveRefill([]),
      });

      currImg.dispatchEvent(new Event('error'));

      expect(urls).toEqual(SET);
      expect(brokenImageUrls.has(SET[0])).toBe(true);
      expect(heldFrame(currImg)).toBe(SET[1]);
    });
  });

  describe('a set of one frame', () => {
    // The guard stops only an empty set, so a step from the only frame must land back on it and stop there
    it('changes nothing on a user step over a set that has always held one frame', () => {
      vi.useFakeTimers();
      const urls = ['https://example.com/only.png'];
      const { navigate, embed, currImg, nextImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
      });
      const cover = embed.parentElement!;
      const before = cover.outerHTML;

      navigate(1);
      navigate(-1);
      navigate(1, true);
      vi.runAllTimers();

      expect(cover.outerHTML).toBe(before);
      expect(heldFrame(currImg)).toBe(urls[0]);
      expect(frameRaw(nextImg)).toBeUndefined();
      expect(onAllFailed).not.toHaveBeenCalled();
    });
  });

  // Handed the card's preload state, the navigator claims for the user's
  // navigations — arrows, wheel and touchscreen swipes alike — and never for
  // the moves recovery makes on its own, which must not take the slot from
  // the card the user is working.
  describe('preload claims', () => {
    usePreloadStubs(requestUrl);

    beforeEach(() => {
      requestUrl.mockReturnValue(new Promise(() => {}));
    });

    /** A cover on web images, navigated with its card's preload state. */
    function mountClaiming(tag: string, count = 3) {
      const urls = Array.from(
        { length: count },
        (_, i) => `https://example.com/${tag}-${i}.png`
      );
      const state = mainWindowPreloadState(urls, controller.signal);
      return {
        urls,
        ...mountNavigator(urls, {
          signal: controller.signal,
          onAllFailed,
          preloadState: state,
        }),
      };
    }

    it('claims an arrow step, its destination the first load, which the incoming frame streams', async () => {
      const { urls, navigate, nextImg } = mountClaiming('arrow');

      navigate(1);

      expect(LoadingImage.srcs[0]).toBe(urls[1]);
      // Waiting until the worker takes the frame, which on an idle card is at once
      expect(awaitsFrame(nextImg, urls[1])).toBe(true);

      await flushMicrotasks();

      // Handed the raw URL to stream that one download, with no placeholder over it
      expect(nextImg.getAttribute('src')).toBe(urls[1]);
      expect(nextImg.classList.contains('scrub-loading')).toBe(false);
      expect(requestUrl).not.toHaveBeenCalled();
    });

    it('claims a gesture step the same way', () => {
      const { urls, navigate } = mountClaiming('gesture');

      navigate(-1, true);

      expect(LoadingImage.srcs[0]).toBe(urls[2]);
    });

    it('never claims a skip-animation step', () => {
      const { urls, navigate, currImg } = mountClaiming('skip');
      markImageBroken(urls[0]);

      navigate(1, false, true);

      // Shown from its raw URL for the engine to fetch, with no load of its own and none for the rest
      expect(currImg.getAttribute('src')).toBe(urls[1]);
      expect(currImg.classList.contains('scrub-loading')).toBe(false);
      expect(LoadingImage.instances).toHaveLength(0);
    });

    it('never claims the retry after a frame fails mid-slide', async () => {
      vi.useFakeTimers();
      const urls = [
        'app://local/retry-0.png',
        'app://local/retry-1.png',
        'https://example.com/retry-2.png',
      ];
      const state = mainWindowPreloadState(urls, controller.signal);
      const { navigate, currImg, nextImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
        preloadState: state,
      });

      navigate(1);
      await flushMicrotasks();
      // Another card takes the slot, which drops this card's finished load of the retry's destination
      const other = new AbortController();
      claimPreload(
        mainWindowPreloadState(['app://local/retry-other.png'], other.signal)
      );
      const loadsBefore = LoadingImage.instances.length;
      nextImg.dispatchEvent(new Event('error'));
      vi.advanceTimersByTime(300 + 50);

      // The retry's destination is shown at once from its raw URL, loading nothing — a claim would have left it waiting on a worker's load
      expect(currImg.getAttribute('src')).toBe(urls[2]);
      expect(currImg.classList.contains('scrub-loading')).toBe(false);
      expect(LoadingImage.instances).toHaveLength(loadsBefore);
      expect(onAllFailed).not.toHaveBeenCalled();
      other.abort();
    });

    // The frame's element streams the worker's load, so the browser reports the shared download's failure on both, and the element's own error is what moves the cover on
    it('moves on from a frame whose shared download fails, as from one that fails to load, fetching nothing more', async () => {
      vi.useFakeTimers();
      vi.stubGlobal('Image', DeferredImage);
      const urls = [
        'app://local/found-0.png',
        'https://example.com/found-1.png',
        'app://local/found-2.png',
      ];
      const state = mainWindowPreloadState(urls, controller.signal);
      const { navigate, currImg, nextImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
        preloadState: state,
      });

      navigate(1);
      await flushMicrotasks();
      expect(nextImg.getAttribute('src')).toBe(urls[1]);
      DeferredImage.of(urls[1]).settle(false);
      nextImg.dispatchEvent(new Event('error'));
      await flushMicrotasks();

      expect(brokenImageUrls.has(urls[1])).toBe(true);
      expect(nextImg.classList.contains('dynamic-views-hidden')).toBe(true);
      // An element held the frame, so the worker's own failure falls back to no fetch
      expect(requestUrl).not.toHaveBeenCalled();

      vi.advanceTimersByTime(300 + 50);

      expect(currImg.getAttribute('src')).toBe(urls[2]);
      expect(onAllFailed).not.toHaveBeenCalled();
    });

    // The reported card: the arrow onto a frame whose download fails. The navigator marks it broken and steps past it, and the frame stays in the set
    it('moves on from a frame whose download fails onto the frame after it, leaving it in the set', async () => {
      vi.useFakeTimers();
      vi.stubGlobal('Image', HttpFailingImage);
      const urls = [
        'app://local/spliced-0.png',
        'https://example.com/spliced-1.png',
        'app://local/spliced-2.png',
        'app://local/spliced-3.png',
      ];
      const [, broken, after] = urls;
      const state = mainWindowPreloadState(
        urls,
        controller.signal,
        detachedBrokenHandler(urls)
      );
      const { navigate, currImg, nextImg } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
        preloadState: state,
      });

      navigate(1);
      await flushMicrotasks();
      // The worker's load has failed, and the element streaming it reports the failure too, as the browser does for the shared download
      nextImg.dispatchEvent(new Event('error'));

      expect(urls).toContain(broken);
      expect(brokenImageUrls.has(broken)).toBe(true);

      vi.advanceTimersByTime(300 + 50);

      expect(currImg.getAttribute('src')).toBe(after);
      expect(onAllFailed).not.toHaveBeenCalled();
    });

    // The reported two-frame card: the slide onto the other frame finishes before its download answers, then the download fails and leaves only the frame the user left to show
    it('moves on to the one frame left once the frame a finished slide brought in fails', async () => {
      vi.useFakeTimers();
      vi.stubGlobal('Image', DeferredImage);
      const urls = ['app://local/pair-0.png', 'https://example.com/pair-1.png'];
      const [kept, broken] = urls;
      const state = mainWindowPreloadState(
        urls,
        controller.signal,
        detachedBrokenHandler(urls)
      );
      const { navigate, embed } = mountNavigator(urls, {
        signal: controller.signal,
        onAllFailed,
        preloadState: state,
      });
      const current = (): HTMLImageElement => roleElements(embed)!.currImg;

      navigate(1);
      await flushMicrotasks();
      vi.advanceTimersByTime(300);

      // The slide is over, and the frame it brought in is still downloading
      expect(heldFrame(current())).toBe(broken);

      // The shared download fails: the worker's load and the element both report it
      DeferredImage.of(broken).settle(false);
      current().dispatchEvent(new Event('error'));
      await flushMicrotasks();

      expect(urls).toEqual([kept, broken]);
      expect(brokenImageUrls.has(broken)).toBe(true);

      // The move-on, then the slide it starts
      vi.advanceTimersByTime(300 + 50);
      vi.advanceTimersByTime(300);

      expect(current().getAttribute('src')).toBe(kept);
      expect(current().classList.contains('scrub-loading')).toBe(false);
      expect(
        embed.parentElement!.classList.contains('multi-image-single')
      ).toBe(true);
      expect(onAllFailed).not.toHaveBeenCalled();
    });

    // The reported cover: a step back from the first frame wraps to the last, whose download fails, and the one before it is never shown and comes back 404 from its status probe. The stored index still pointed past the splice and landed the move-on on the first frame.
    it.each([
      ['the frame before it fails first', [2, 3]],
      ['the frame itself fails first', [3, 2]],
    ])(
      'moves a step back on to the frame before a failed frame and a spliced out one when %s',
      async (_, failing) => {
        vi.useFakeTimers();
        vi.stubGlobal('Image', DeferredImage);
        const urls = [
          'app://local/neighbor-a.png',
          'https://example.com/neighbor-b.png',
          'https://example.com/neighbor-c.png',
          'https://example.com/neighbor-d.png',
        ];
        const frames = [...urls];
        // No element ever holds c, so its failed load is probed, and its host answers 404
        requestUrl.mockResolvedValue({ status: 404 });
        const state = mainWindowPreloadState(
          urls,
          controller.signal,
          detachedBrokenHandler(urls)
        );
        const { navigate, embed } = mountNavigator(urls, {
          signal: controller.signal,
          onAllFailed,
          preloadState: state,
        });
        const current = (): HTMLImageElement => roleElements(embed)!.currImg;

        navigate(-1);
        await flushMicrotasks();
        vi.advanceTimersByTime(300);
        for (const index of failing) {
          DeferredImage.of(frames[index]).settle(false);
          // d's element streams the download, so it reports the failure too
          if (index === 3) current().dispatchEvent(new Event('error'));
          await flushMicrotasks();
        }
        // c spliced out, d only marked
        expect(urls).toEqual([frames[0], frames[1], frames[3]]);
        expect(brokenImageUrls.has(frames[3])).toBe(true);

        // The move-on, then the slide it starts
        vi.advanceTimersByTime(300 + 50);
        vi.advanceTimersByTime(300);

        expect(current().getAttribute('src')).toBe(frames[1]);
        expect(onAllFailed).not.toHaveBeenCalled();
      }
    );

    it('never claims the recovery from a first frame that fails at render', () => {
      const { urls, currImg } = mountClaiming('first-fails');

      currImg.dispatchEvent(new Event('error'));

      // Shown from its raw URL for the engine to fetch, with no load of its own and none for the rest
      expect(currImg.getAttribute('src')).toBe(urls[1]);
      expect(LoadingImage.instances).toHaveLength(0);
    });

    // The reported cover: a web frame between vault frames, whose download the test fails. The element streaming it reports the failure, which marks the frame broken, and the move-on it arms falls due a slide's duration plus 50ms after it.
    describe('the move-on from a failed download', () => {
      /** The reported cover, not yet stepped. `frames` keeps the set as mounted. */
      function mountHeld(tag: string, animationDuration = 300) {
        vi.useFakeTimers();
        vi.stubGlobal('Image', DeferredImage);
        const urls = [
          `app://local/${tag}-1.png`,
          `https://example.com/${tag}-2.png`,
          `app://local/${tag}-3.png`,
          `app://local/${tag}-4.png`,
        ];
        const frames = [...urls];
        const state = mainWindowPreloadState(
          urls,
          controller.signal,
          detachedBrokenHandler(urls)
        );
        const { navigate, reset, embed } = mountNavigator(urls, {
          signal: controller.signal,
          onAllFailed,
          animationDuration,
          preloadState: state,
        });
        return {
          frames,
          navigate,
          reset,
          /** The element on screen — or, while a slide runs, the one leaving it. */
          current: () => roleElements(embed)!.currImg,
          /** The element a running slide brings in, empty between slides. */
          incoming: () => roleElements(embed)!.nextImg,
          /** Fail the web frame's download, which the worker's load and the element streaming it share, and let both failures land. */
          failDownload: async (): Promise<void> => {
            // The element joins the worker's load a microtask after the step, which fake timers never ran
            await flushMicrotasks();
            DeferredImage.of(frames[1]).settle(false);
            const { currImg, nextImg } = roleElements(embed)!;
            const holder = [currImg, nextImg].find(
              (el) => heldFrame(el) === frames[1]
            );
            holder?.dispatchEvent(new Event('error'));
            await flushMicrotasks();
          },
        };
      }

      const isSliding = (el: HTMLImageElement): boolean =>
        /\bmulti-image-(enter|exit)-/.test(el.className);

      // A step that finishes a running slide empties the outgoing element, its next incoming one, and the error that fires must not use up the listener the incoming frame's own failure needs while it waits on a slot
      it('still moves on from a frame whose wait outlasted a stray error on its element', async () => {
        vi.stubGlobal('Image', DeferredImage);
        const urls = ['a', 'b', 'c', 'd', 'e'].map(
          (tag) => `https://example.com/stray-${tag}.png`
        );
        const state = mainWindowPreloadState(
          urls,
          controller.signal,
          detachedBrokenHandler(urls)
        );
        const { navigate, nextImg } = mountNavigator(urls, {
          signal: controller.signal,
          onAllFailed,
          preloadState: state,
        });
        // Both slots busy, on frames 1 and 2
        claimPreload(state);
        expect(DeferredImage.srcs).toEqual([urls[1], urls[2]]);

        navigate(-1);
        expect(awaitsFrame(nextImg, urls[4])).toBe(true);
        nextImg.dispatchEvent(new Event('error'));

        DeferredImage.of(urls[1]).settle(true);
        await flushMicrotasks();
        expect(heldFrame(nextImg)).toBe(urls[4]);

        DeferredImage.of(urls[4]).settle(false);
        nextImg.dispatchEvent(new Event('error'));
        await flushMicrotasks();

        expect(brokenImageUrls.has(urls[4])).toBe(true);
        expect(nextImg.classList.contains('dynamic-views-hidden')).toBe(true);
      });

      // A duration other than the default, so the due time is pinned to the one handed in
      it('moves on by itself a slide duration plus 50ms after the failure when no step follows it', async () => {
        const { frames, navigate, current, incoming, failDownload } = mountHeld(
          'alone',
          400
        );

        navigate(1);
        vi.advanceTimersByTime(100);
        await failDownload();

        // The slide ended at 400 on the broken frame, hidden, and nothing has moved on yet
        vi.advanceTimersByTime(449);
        expect(frameRaw(current())).toBe(frames[1]);
        expect(current().classList.contains('dynamic-views-hidden')).toBe(true);
        expect(frameRaw(incoming())).toBeUndefined();

        vi.advanceTimersByTime(1);
        expect(frameRaw(incoming())).toBe(frames[2]);
        expect(isSliding(incoming())).toBe(true);

        vi.advanceTimersByTime(400);
        expect(frameRaw(current())).toBe(frames[2]);
        expect(isSliding(current())).toBe(false);
      });

      // The move-on falls due partway through this slide, and stepping the other way shows whether it takes the slide over
      it("lands a step back taken before the move-on fires on the step's own target, after its full duration", async () => {
        const { frames, navigate, current, incoming, failDownload } =
          mountHeld('back');

        navigate(1);
        vi.advanceTimersByTime(299);
        await failDownload();
        vi.advanceTimersByTime(88);
        navigate(-1);

        // Past the move-on's due time, one tick short of this slide's end
        vi.advanceTimersByTime(299);
        expect(frameRaw(incoming())).toBe(frames[0]);
        expect(isSliding(incoming())).toBe(true);

        vi.advanceTimersByTime(1);
        expect(frameRaw(current())).toBe(frames[0]);
        expect(isSliding(current())).toBe(false);

        vi.advanceTimersByTime(1000);
        expect(frameRaw(current())).toBe(frames[0]);
        expect(frameRaw(incoming())).toBeUndefined();
      });

      // The reported sequence: a timer the move-on left behind cut the step after this one short
      it('gives the step after one that superseded the move-on its full duration', async () => {
        const { frames, navigate, current, incoming, failDownload } =
          mountHeld('later');

        navigate(1);
        vi.advanceTimersByTime(299);
        await failDownload();
        vi.advanceTimersByTime(88);
        navigate(1);
        vi.advanceTimersByTime(430);
        expect(frameRaw(current())).toBe(frames[2]);

        navigate(1);
        vi.advanceTimersByTime(299);
        expect(frameRaw(incoming())).toBe(frames[3]);
        expect(isSliding(incoming())).toBe(true);

        vi.advanceTimersByTime(1);
        expect(frameRaw(current())).toBe(frames[3]);
        expect(isSliding(current())).toBe(false);
      });

      // The step starts 21ms after the failure, so its slide ends 29ms before the move-on falls due
      it('never steps past the target of a step whose slide ends before the move-on was due', async () => {
        const { frames, navigate, current, incoming, failDownload } =
          mountHeld('short');

        navigate(1);
        vi.advanceTimersByTime(299);
        await failDownload();
        vi.advanceTimersByTime(21);
        navigate(1);

        vi.advanceTimersByTime(300);
        expect(frameRaw(current())).toBe(frames[2]);

        // Well past the move-on's due time and any slide it could have started
        vi.advanceTimersByTime(1000);
        expect(frameRaw(current())).toBe(frames[2]);
        expect(frameRaw(incoming())).toBeUndefined();
      });

      // The download fails while a step away from its frame runs, so that step began before any move-on could be armed
      it('never steps past the target of a step taken while the failed frame was still downloading', async () => {
        const { frames, navigate, current, incoming, failDownload } =
          mountHeld('early');

        navigate(1);
        vi.advanceTimersByTime(300);
        navigate(1);
        vi.advanceTimersByTime(100);
        await failDownload();

        vi.advanceTimersByTime(200);
        expect(frameRaw(current())).toBe(frames[2]);
        expect(incoming().classList.contains('dynamic-views-hidden')).toBe(
          false
        );

        vi.advanceTimersByTime(1000);
        expect(frameRaw(current())).toBe(frames[2]);
        expect(frameRaw(incoming())).toBeUndefined();
      });

      // Once the superseding step ends, the element the move-on hid is idle, waiting to bring in the next step's frame
      it('unhides the failed frame once a step supersedes its move-on', async () => {
        const { navigate, incoming, failDownload } = mountHeld('unhide');

        navigate(1);
        vi.advanceTimersByTime(299);
        await failDownload();
        vi.advanceTimersByTime(88);
        navigate(1);
        vi.advanceTimersByTime(300);

        expect(incoming().classList.contains('dynamic-views-hidden')).toBe(
          false
        );
      });

      it('drops a pending move-on on reset', async () => {
        const { frames, navigate, reset, current, incoming, failDownload } =
          mountHeld('reset');

        navigate(1);
        vi.advanceTimersByTime(300);
        await failDownload();
        reset();

        vi.advanceTimersByTime(1000);
        expect(frameRaw(current())).toBe(frames[0]);
        expect(current().classList.contains('dynamic-views-hidden')).toBe(
          false
        );
        expect(frameRaw(incoming())).toBeUndefined();
      });

      // A reset during a slide changes nothing, so the move-on is still what takes the cover off the broken frame
      it('keeps a pending move-on through a reset that finds a slide still running', async () => {
        const { frames, navigate, reset, current, failDownload } =
          mountHeld('mid');

        navigate(1);
        vi.advanceTimersByTime(100);
        await failDownload();
        reset();

        vi.advanceTimersByTime(350 + 300);
        expect(frameRaw(current())).toBe(frames[2]);
        expect(isSliding(current())).toBe(false);
      });
    });
  });
});
