/**
 * The Slide cover navigator's failure handling and animation timing.
 *
 * A cover whose every image fails has to reach `onAllFailed`, or the renderer
 * never swaps in its placeholder and the cover stays collapsed and empty. The
 * renderer's own first-image handler marks index 0 broken without telling the
 * navigator, so exhaustion has to count the global broken set too.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Mock } from 'vitest';

import { processImagePaths } from '../../src/core/image';
import { brokenImageUrls, markImageBroken } from '../../src/core/image-loader';
import { createSlideshowNavigator } from '../../src/core/slideshow';

/** An embed built the way renderSlideshow builds one, with a navigator over it. */
function mountNavigator(
  urls: string[],
  signal: AbortSignal,
  onAllFailed: () => void,
  animationDuration?: number
) {
  const embed = document.createElement('div');
  embed.className = 'dynamic-views-image-embed';
  const currImg = document.createElement('img');
  currImg.className = 'slideshow-img slideshow-img-current';
  currImg.src = urls[0];
  const nextImg = document.createElement('img');
  nextImg.className = 'slideshow-img slideshow-img-next';
  embed.append(currImg, nextImg);
  const cover = document.createElement('div');
  cover.className = 'card-cover card-cover-slideshow';
  cover.appendChild(embed);
  document.body.appendChild(cover);

  // Re-queried per call, as the renderer does: a finished slide swaps the roles
  const { navigate } = createSlideshowNavigator(
    urls,
    () => {
      const curr = embed.querySelector<HTMLImageElement>(
        '.slideshow-img-current'
      );
      const next = embed.querySelector<HTMLImageElement>('.slideshow-img-next');
      return curr && next
        ? { imageEmbed: embed, currImg: curr, nextImg: next }
        : null;
    },
    signal,
    { onAllFailed },
    animationDuration
  );
  return { navigate, embed, currImg, nextImg };
}

describe('createSlideshowNavigator', () => {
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
      const { navigate, currImg } = mountNavigator(
        urls,
        controller.signal,
        onAllFailed
      );

      // What the renderer's first-image handler does
      markImageBroken(urls[0]);
      navigate(1, false, true);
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
      const { navigate } = mountNavigator(urls, controller.signal, onAllFailed);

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
      const { navigate, currImg } = mountNavigator(
        urls,
        controller.signal,
        onAllFailed
      );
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
      const { navigate, currImg } = mountNavigator(
        urls,
        controller.signal,
        onAllFailed
      );

      markImageBroken(urls[0]);
      navigate(1, false, true);
      currImg.dispatchEvent(new Event('error'));

      expect(onAllFailed).not.toHaveBeenCalled();
      expect(currImg.src).toBe(urls[2]);
    });
  });

  // The navigator matches a failed load by comparing img.src with the URL it
  // set. A raw frontmatter URL with a space never equalled the normalized src,
  // so the failure went unhandled and the broken frame stayed on screen.
  describe('frames whose frontmatter URL needed serializing', () => {
    it.each([
      ['a space', 'https://example.com/my photo.png'],
      ['non-ASCII', 'https://example.com/фото.png'],
    ])('recognizes the failure of a frame whose URL held %s', (_, raw) => {
      const urls = [
        'https://example.com/serialized-first.png',
        ...processImagePaths([raw]).externalUrls,
      ];
      const { navigate, nextImg } = mountNavigator(
        urls,
        controller.signal,
        onAllFailed
      );

      navigate(1);
      nextImg.dispatchEvent(new Event('error'));

      expect(brokenImageUrls.has(urls[1])).toBe(true);
      expect(nextImg.classList.contains('dynamic-views-hidden')).toBe(true);
    });
  });

  describe('animation timing', () => {
    it('finishes a slide after the duration it is handed', () => {
      vi.useFakeTimers();
      const urls = [
        'https://example.com/time-a.png',
        'https://example.com/time-b.png',
      ];
      const { navigate, embed, currImg, nextImg } = mountNavigator(
        urls,
        controller.signal,
        onAllFailed,
        500
      );

      navigate(1);
      vi.advanceTimersByTime(499);
      expect(embed.querySelector('.slideshow-img-current')).toBe(currImg);

      vi.advanceTimersByTime(1);
      expect(embed.querySelector('.slideshow-img-current')).toBe(nextImg);
      expect(nextImg.className).not.toContain('slideshow-enter');
      expect(currImg.getAttribute('src')).toBe('');
    });

    it('falls back to the default duration when handed none', () => {
      vi.useFakeTimers();
      const urls = [
        'https://example.com/default-a.png',
        'https://example.com/default-b.png',
      ];
      const { navigate, embed, currImg, nextImg } = mountNavigator(
        urls,
        controller.signal,
        onAllFailed
      );

      navigate(1);
      vi.advanceTimersByTime(299);
      expect(embed.querySelector('.slideshow-img-current')).toBe(currImg);

      vi.advanceTimersByTime(1);
      expect(embed.querySelector('.slideshow-img-current')).toBe(nextImg);
    });
  });
});
