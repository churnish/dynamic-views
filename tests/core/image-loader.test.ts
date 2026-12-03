import { JSDOM } from 'jsdom';
import {
  brokenImageUrls,
  forgetBrokenUrls,
  markImageBroken,
  invalidateCacheForFile,
  handleImageLoad,
  handleAllImagesFailed,
  scheduleAllImagesFailed,
  setupImageLoadHandler,
  setupBackdropImageLoader,
  setupSequentialFallback,
  DEFAULT_ASPECT_RATIO,
  REDRAW_NO_FADE_CLASS,
  getCachedAspectRatio,
  initAspectRatioPersistence,
  flushAspectRatioPersistence,
  nextReserveUrl,
  createReserveRefill,
  parkCardPictureIfUnproven,
  type ReserveRefill,
} from '../../src/core/image-loader';
import {
  IMAGE_PENDING_CLASS,
  isPictureParked,
  resetPendingPicturesForTests,
} from '../../src/core/pending-picture';
import { MAX_MULTI_IMAGES } from '../../src/core/constants';
import {
  assignFrame,
  awaitingFrame,
} from '../../src/core/multi-image/frame-state';
import { clearYouTubeThumbnailCache } from '../../src/core/youtube-preview';
import { RUNG_PENDING_CLASS } from '../../src/core/youtube-step-down';
import { installFakeRaf, type FakeRaf } from '../helpers/frame-queue';
import { youtubeThumbnailUrl } from '../helpers/thumbnail-urls';

/** A fresh manual frame queue for each test in the calling describe block, taken down after it. Returns the one-frame and run-until-idle steps its tests drive. */
function useFrameQueue(): { runFrame: () => void; runAllFrames: () => void } {
  let raf: FakeRaf;
  beforeEach(() => {
    raf = installFakeRaf();
  });
  afterEach(() => raf.restore());
  return {
    runFrame: () => raf.flush(),
    runAllFrames: () => {
      while (raf.pending() > 0) raf.flush();
    },
  };
}

describe('image-loader', () => {
  describe('markImageBroken and forgetBrokenUrls', () => {
    // The set is module-scoped and shared with multi-image navigation and the image viewer, so each test starts and ends with it empty.
    beforeEach(() => brokenImageUrls.clear());
    afterEach(() => brokenImageUrls.clear());

    it('records the URL in the set multi-image navigation and the image viewer read', () => {
      markImageBroken('app://x/a.png?1');

      expect(brokenImageUrls.has('app://x/a.png?1')).toBe(true);
    });

    it('forgets only the given URLs', () => {
      markImageBroken('app://x/a.png');
      markImageBroken('app://x/b.png');
      markImageBroken('app://x/c.png');

      forgetBrokenUrls(['app://x/a.png', 'app://x/c.png']);

      expect([...brokenImageUrls]).toEqual(['app://x/b.png']);
    });

    it('changes nothing when forgetting an unmarked URL or an empty list', () => {
      markImageBroken('app://x/a.png');

      forgetBrokenUrls(['app://x/b.png']);
      forgetBrokenUrls([]);

      expect([...brokenImageUrls]).toEqual(['app://x/a.png']);
    });

    // Matching is exact: a vault src carries its mtime query, so the same image under another query — after an edit — is another key.
    it('keys on the whole URL, query included', () => {
      markImageBroken('app://x/a.png?1');
      markImageBroken('app://x/a.png?2');

      forgetBrokenUrls(['app://x/a.png', 'app://x/a.png?2']);

      expect([...brokenImageUrls]).toEqual(['app://x/a.png?1']);
    });
  });

  describe('handleAllImagesFailed', () => {
    it('removes .card-poster so no fade paints over an empty box', () => {
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-poster has-poster';
      const posterEl = document.createElement('div');
      posterEl.className = 'card-poster';
      posterEl.appendChild(document.createElement('img'));
      const gradient = document.createElement('div');
      gradient.className = 'poster-gradient';
      posterEl.appendChild(gradient);
      cardEl.appendChild(posterEl);
      document.body.appendChild(cardEl);

      handleAllImagesFailed(cardEl);

      expect(cardEl.querySelector('.card-poster')).toBeNull();
      expect(cardEl.querySelector('.poster-gradient')).toBeNull();
      expect(cardEl.classList.contains('has-poster')).toBe(false);
      expect(cardEl.classList.contains('no-valid-images')).toBe(true);
      cardEl.remove();
    });

    it('removes .card-backdrop for the same reason', () => {
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-backdrop has-backdrop';
      const backdropEl = document.createElement('div');
      backdropEl.className = 'card-backdrop';
      backdropEl.appendChild(document.createElement('img'));
      cardEl.appendChild(backdropEl);
      document.body.appendChild(cardEl);

      handleAllImagesFailed(cardEl);

      expect(cardEl.querySelector('.card-backdrop')).toBeNull();
      expect(cardEl.classList.contains('has-backdrop')).toBe(false);
      cardEl.remove();
    });

    // Cover-present rules, the URL button's over-image style among them, key on has-cover.
    it('swaps has-cover for the placeholder classes the render path gives an imageless cover', () => {
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-cover card-cover-top has-cover';
      const wrapper = document.createElement('div');
      wrapper.className = 'card-cover-wrapper';
      const coverEl = document.createElement('div');
      coverEl.className = 'card-cover';
      coverEl.appendChild(document.createElement('img'));
      wrapper.appendChild(coverEl);
      cardEl.appendChild(wrapper);
      document.body.appendChild(cardEl);

      handleAllImagesFailed(cardEl);

      expect(wrapper.querySelector('.card-cover')).toBeNull();
      expect(wrapper.querySelector('.card-cover-placeholder')).not.toBeNull();
      expect(cardEl.classList.contains('has-cover')).toBe(false);
      expect(cardEl.classList.contains('has-cover-placeholder')).toBe(true);
      expect(cardEl.classList.contains('has-cover-wrapper-placeholder')).toBe(
        true
      );
      cardEl.remove();
    });

    it('marks previews thumbnail-placeholder-only when the failed thumbnail has no text preview sibling', () => {
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-thumbnail';
      const previewsEl = document.createElement('div');
      previewsEl.className = 'card-previews';
      const thumbEl = document.createElement('div');
      thumbEl.className = 'card-thumbnail';
      previewsEl.appendChild(thumbEl);
      cardEl.appendChild(previewsEl);
      document.body.appendChild(cardEl);

      handleAllImagesFailed(cardEl);

      expect(previewsEl.querySelector('.card-thumbnail')).toBeNull();
      expect(
        previewsEl.querySelector('.card-thumbnail-placeholder')
      ).not.toBeNull();
      expect(previewsEl.classList.contains('thumbnail-placeholder-only')).toBe(
        true
      );
      cardEl.remove();
    });

    it('leaves previews in flow when a text preview sits beside the failed thumbnail', () => {
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-thumbnail';
      const previewsEl = document.createElement('div');
      previewsEl.className = 'card-previews has-text-preview';
      const textWrapper = document.createElement('div');
      textWrapper.className = 'card-text-preview-wrapper';
      previewsEl.appendChild(textWrapper);
      const thumbEl = document.createElement('div');
      thumbEl.className = 'card-thumbnail';
      previewsEl.appendChild(thumbEl);
      cardEl.appendChild(previewsEl);
      document.body.appendChild(cardEl);

      handleAllImagesFailed(cardEl);

      expect(previewsEl.classList.contains('thumbnail-placeholder-only')).toBe(
        false
      );
      cardEl.remove();
    });

    // A Masonry card rebuilt in place for a picture change is built from the popout's own document, so its elements are not instances of this window's HTMLElement.
    describe('on a card built from a popout window', () => {
      let popoutWindow: Window & typeof globalThis;

      beforeAll(() => {
        // A real origin, not jsdom's opaque default: under an opaque one a failing case here reports only "localStorage is not available for opaque origins", hiding the assertion.
        popoutWindow = new JSDOM('', { url: 'http://localhost/' }).window;
        // Obsidian installs the main window's DOM helpers on each popout's window; createDiv is the only one handleAllImagesFailed calls.
        popoutWindow.Node.prototype.createDiv = Node.prototype.createDiv;
      });

      afterAll(() => popoutWindow.close());

      it('swaps the cover for its placeholder', () => {
        const doc = popoutWindow.document;
        const cardEl = doc.createElement('div');
        cardEl.className = 'card image-format-cover card-cover-top has-cover';
        const wrapper = cardEl.appendChild(doc.createElement('div'));
        wrapper.className = 'card-cover-wrapper';
        const coverEl = wrapper.appendChild(doc.createElement('div'));
        coverEl.className = 'card-cover';
        coverEl.appendChild(doc.createElement('img'));
        // The premise: a card this window built would pass an instanceof HTMLElement check too, and pin nothing
        expect(cardEl instanceof HTMLElement).toBe(false);

        handleAllImagesFailed(cardEl);

        expect(wrapper.querySelector('.card-cover')).toBeNull();
        expect(wrapper.querySelector('.card-cover-placeholder')).not.toBeNull();
        expect(cardEl.classList.contains('has-cover-placeholder')).toBe(true);
      });

      it('swaps the thumbnail for its placeholder', () => {
        const doc = popoutWindow.document;
        const cardEl = doc.createElement('div');
        cardEl.className = 'card image-format-thumbnail';
        const previewsEl = cardEl.appendChild(doc.createElement('div'));
        previewsEl.className = 'card-previews';
        const thumbEl = previewsEl.appendChild(doc.createElement('div'));
        thumbEl.className = 'card-thumbnail';
        expect(cardEl instanceof HTMLElement).toBe(false);

        handleAllImagesFailed(cardEl);

        expect(previewsEl.querySelector('.card-thumbnail')).toBeNull();
        expect(
          previewsEl.querySelector('.card-thumbnail-placeholder')
        ).not.toBeNull();
      });
    });
  });

  describe('scheduleAllImagesFailed', () => {
    // Driven by hand: the schedule is two frames out, and each guard reruns per frame
    const { runFrame, runAllFrames } = useFrameQueue();

    /** A card with a cover image, connected so the isConnected guards pass. */
    function mountCoverCard(): { cardEl: HTMLElement; img: HTMLImageElement } {
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-cover';
      const img = cardEl
        .createDiv('card-cover-wrapper')
        .createDiv('card-cover')
        .createEl('img');
      document.body.appendChild(cardEl);
      return { cardEl, img };
    }

    afterEach(() => {
      document.body.replaceChildren();
    });

    it('swaps in the placeholder and readies the card at the fallback ratio, two frames out', () => {
      const { cardEl, img } = mountCoverCard();
      const onLayoutUpdate = vi.fn();
      // The caller's hook runs with the placeholder already in — it re-derives state from that DOM
      const onFailed = vi.fn(() => {
        expect(cardEl.querySelector('.card-cover-placeholder')).not.toBeNull();
      });

      scheduleAllImagesFailed(img, cardEl, { onLayoutUpdate, onFailed });
      runFrame();
      expect(cardEl.classList.contains('image-ready')).toBe(false);
      runFrame();

      expect(img.classList.contains('dynamic-views-hidden')).toBe(true);
      expect(cardEl.classList.contains('no-valid-images')).toBe(true);
      expect(cardEl.querySelector('.card-cover')).toBeNull();
      expect(cardEl.classList.contains('image-ready')).toBe(true);
      expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
      expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe(
        String(DEFAULT_ASPECT_RATIO)
      );
      expect(onFailed).toHaveBeenCalledTimes(1);
      expect(onLayoutUpdate).toHaveBeenCalledTimes(1);
    });

    // An earlier image loaded and measured the card; its ratio outranks the fallback
    it('keeps the ratio of a card an earlier image already measured', () => {
      const { cardEl, img } = mountCoverCard();
      cardEl.classList.add('image-ready');
      cardEl.dataset.aspectRatioSet = '1';
      cardEl.style.setProperty('--actual-aspect-ratio', '0.5');
      const onLayoutUpdate = vi.fn();
      const onFailed = vi.fn();

      scheduleAllImagesFailed(img, cardEl, { onLayoutUpdate, onFailed });
      runAllFrames();

      expect(cardEl.querySelector('.card-cover-placeholder')).not.toBeNull();
      expect(onFailed).toHaveBeenCalledTimes(1);
      expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe(
        '0.5'
      );
      expect(onLayoutUpdate).not.toHaveBeenCalled();
    });

    // A remount adds image-ready before any outcome arrives, so that class alone is no measured ratio
    it('gives a remounted card, ready but never measured, the fallback ratio', () => {
      const { cardEl, img } = mountCoverCard();
      cardEl.classList.add('image-ready');
      const onLayoutUpdate = vi.fn();

      scheduleAllImagesFailed(img, cardEl, { onLayoutUpdate });
      runAllFrames();

      expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
      expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe(
        String(DEFAULT_ASPECT_RATIO)
      );
      expect(onLayoutUpdate).toHaveBeenCalledTimes(1);
    });

    it('stands down when the img has moved on from the src that failed', () => {
      const { cardEl, img } = mountCoverCard();
      img.src = 'https://example.com/first.png';

      scheduleAllImagesFailed(img, cardEl, { failedSrc: img.src });
      img.src = 'https://example.com/second.png';
      runAllFrames();

      expect(cardEl.querySelector('.card-cover')).not.toBeNull();
      expect(cardEl.classList.contains('image-ready')).toBe(false);
    });

    it('stands down once its signal aborts', () => {
      const { cardEl, img } = mountCoverCard();
      const controller = new AbortController();

      scheduleAllImagesFailed(img, cardEl, { signal: controller.signal });
      runFrame();
      controller.abort();
      runAllFrames();

      expect(cardEl.querySelector('.card-cover')).not.toBeNull();
      expect(cardEl.classList.contains('image-ready')).toBe(false);
    });

    it('stands down for a card unmounted between the two frames', () => {
      const { cardEl, img } = mountCoverCard();

      scheduleAllImagesFailed(img, cardEl);
      runFrame();
      cardEl.remove();
      runAllFrames();

      expect(cardEl.classList.contains('image-ready')).toBe(false);
      expect(cardEl.classList.contains('no-valid-images')).toBe(false);
    });

    // A lone image's failure that skipped the caller's hook would leave the
    // renderer's structural classes describing a thumbnail that is gone
    it('runs the caller hook when a single loaded image fails', () => {
      const { cardEl, img } = mountCoverCard();
      img.src = 'https://example.com/lone.png';
      const onFailed = vi.fn();
      setupImageLoadHandler(img, cardEl, { onFailed });

      img.dispatchEvent(new Event('error'));
      runAllFrames();

      expect(onFailed).toHaveBeenCalledTimes(1);
      expect(cardEl.querySelector('.card-cover-placeholder')).not.toBeNull();
    });

    // A swipe or slide that finishes before this element's first image loads
    // clears its src, which fires 'error' too — that is not a failed load
    it('ignores an error fired by a cleared src rather than a failed load', () => {
      const { cardEl, img } = mountCoverCard();
      img.src = 'https://example.com/cleared.png';
      const onFailed = vi.fn();
      setupImageLoadHandler(img, cardEl, { onFailed });

      img.src = '';
      img.dispatchEvent(new Event('error'));
      runAllFrames();

      expect(onFailed).not.toHaveBeenCalled();
      expect(brokenImageUrls.has('https://example.com/cleared.png')).toBe(
        false
      );
      expect(cardEl.querySelector('.card-cover-placeholder')).toBeNull();
      expect(cardEl.classList.contains('image-ready')).toBe(false);
    });

    // The backdrop's copy must not skip the ratio and the hook
    it('gives a failed backdrop the same complete settle', () => {
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-backdrop has-backdrop';
      const img = cardEl.createDiv('card-backdrop').createEl('img');
      // The render path gives the img its first entry before the loader is set up, and an error on an img with no src is no failed load
      img.setAttribute('src', 'https://example.com/backdrop.png');
      document.body.appendChild(cardEl);
      const onFailed = vi.fn();
      const onLayoutUpdate = vi.fn();
      setupBackdropImageLoader(
        img,
        cardEl,
        ['https://example.com/backdrop.png'],
        { onLayoutUpdate, onFailed }
      );

      img.dispatchEvent(new Event('error'));
      runAllFrames();

      expect(cardEl.querySelector('.card-backdrop')).toBeNull();
      expect(cardEl.classList.contains('image-ready')).toBe(true);
      expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
      expect(onFailed).toHaveBeenCalledTimes(1);
      expect(onLayoutUpdate).toHaveBeenCalledTimes(1);
    });
  });

  describe('the load handlers on a virtual-scroll remount', () => {
    // Driven by hand like the failure schedule above: the settle is two frames out
    const { runFrame, runAllFrames } = useFrameQueue();

    /** What applyCachedImageMetadata leaves on a card whose ratio is cached. */
    function giveKnownRatio(cardEl: HTMLElement, ratio: string): void {
      cardEl.classList.add('image-ratio-known');
      cardEl.style.setProperty('--actual-aspect-ratio', ratio);
    }

    /** A connected cover card wired the way mountVirtualItem leaves a remount: skip-image-fade before setup, image-ready right after it, ahead of any outcome. */
    function mountRemountedCover(
      src: string,
      options: { knownRatio?: string; framesSettleOwnFailure?: boolean } = {}
    ): {
      cardEl: HTMLElement;
      img: HTMLImageElement;
      onLayoutUpdate: ReturnType<typeof vi.fn>;
      onFailed: ReturnType<typeof vi.fn>;
    } {
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-cover has-cover skip-image-fade';
      if (options.knownRatio !== undefined) {
        giveKnownRatio(cardEl, options.knownRatio);
      }
      const img = cardEl
        .createDiv('card-cover-wrapper')
        .createDiv('card-cover')
        .createEl('img');
      img.setAttribute('src', src);
      document.body.appendChild(cardEl);
      const onLayoutUpdate = vi.fn();
      const onFailed = vi.fn();
      setupImageLoadHandler(img, cardEl, {
        onLayoutUpdate,
        onFailed,
        framesSettleOwnFailure: options.framesSettleOwnFailure,
      });
      cardEl.classList.add('image-ready');
      return { cardEl, img, onLayoutUpdate, onFailed };
    }

    /** The backdrop twin of {@link mountRemountedCover}, wired through setupBackdropImageLoader, which also builds every poster. */
    function mountRemountedBackdrop(
      src: string,
      knownRatio: string
    ): {
      cardEl: HTMLElement;
      img: HTMLImageElement;
      onLayoutUpdate: ReturnType<typeof vi.fn>;
    } {
      const cardEl = document.createElement('div');
      cardEl.className =
        'card image-format-backdrop has-backdrop skip-image-fade';
      giveKnownRatio(cardEl, knownRatio);
      const img = cardEl.createDiv('card-backdrop').createEl('img');
      img.setAttribute('src', src);
      document.body.appendChild(cardEl);
      const onLayoutUpdate = vi.fn();
      setupBackdropImageLoader(img, cardEl, [src], { onLayoutUpdate });
      cardEl.classList.add('image-ready');
      return { cardEl, img, onLayoutUpdate };
    }

    /** A load that arrives in one chunk: complete and the decoded size are set together, then load fires. */
    function loadWhole(img: HTMLImageElement): void {
      Object.defineProperty(img, 'complete', {
        configurable: true,
        value: true,
      });
      Object.defineProperty(img, 'naturalWidth', {
        configurable: true,
        value: 200,
      });
      Object.defineProperty(img, 'naturalHeight', {
        configurable: true,
        value: 100,
      });
      img.dispatchEvent(new Event('load'));
    }

    beforeEach(() => {
      brokenImageUrls.clear();
    });

    afterEach(() => {
      brokenImageUrls.clear();
      document.body.replaceChildren();
    });

    it('marks a failed picture, then settles it at the fallback ratio two frames out', () => {
      const src = 'https://example.com/remount-error.png';
      const { cardEl, img, onLayoutUpdate, onFailed } =
        mountRemountedCover(src);

      img.dispatchEvent(new Event('error'));
      expect(brokenImageUrls.has(src)).toBe(true);
      runFrame();
      expect(cardEl.querySelector('.card-cover-placeholder')).toBeNull();
      runFrame();

      expect(cardEl.querySelector('.card-cover-placeholder')).not.toBeNull();
      expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
      expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe(
        String(DEFAULT_ASPECT_RATIO)
      );
      expect(onFailed).toHaveBeenCalledTimes(1);
      expect(onLayoutUpdate).toHaveBeenCalledTimes(1);
    });

    it('measures a picture that arrives whole, relaying out once', () => {
      const { cardEl, img, onLayoutUpdate } = mountRemountedCover(
        'https://example.com/remount-whole.png'
      );

      loadWhole(img);

      expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
      expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe(
        '0.5'
      );
      expect(onLayoutUpdate).toHaveBeenCalledTimes(1);
    });

    // The ratio is already reserved, so a relayout per remount would buy nothing while scrolling. The load still counts as measured, or the first Slide step after the remount would take the next frame's ratio.
    it('leaves a load alone when the ratio was already cached, but counts it as measured', () => {
      const { cardEl, img, onLayoutUpdate } = mountRemountedCover(
        'https://example.com/remount-cached.png',
        { knownRatio: '0.75' }
      );

      loadWhole(img);

      expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe(
        '0.75'
      );
      expect(onLayoutUpdate).not.toHaveBeenCalled();
      expect(cardEl.dataset.aspectRatioSet).toBe('1');
    });

    // The backdrop loader, which every poster uses too, re-cached, re-persisted and relaid out on every such remount
    it('leaves a remounted backdrop load alone when the ratio was already cached', () => {
      const src = 'https://example.com/remount-backdrop-cached.png';
      const { cardEl, img, onLayoutUpdate } = mountRemountedBackdrop(
        src,
        '0.75'
      );

      loadWhole(img);

      expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe(
        '0.75'
      );
      expect(onLayoutUpdate).not.toHaveBeenCalled();
      expect(getCachedAspectRatio(src)).toBeUndefined();
      expect(cardEl.dataset.aspectRatioSet).toBe('1');
    });

    it('ignores an error that follows a measured load', () => {
      const src = 'https://example.com/remount-measured.png';
      const { cardEl, img, onFailed } = mountRemountedCover(src);
      loadWhole(img);
      expect(cardEl.dataset.aspectRatioSet).toBe('1');

      img.dispatchEvent(new Event('error'));
      runAllFrames();

      expect(brokenImageUrls.has(src)).toBe(false);
      expect(cardEl.querySelector('.card-cover')).not.toBeNull();
      expect(onFailed).not.toHaveBeenCalled();
    });

    // A multi-frame surface's own recovery settles the placeholder; this handler must not take a live frame off
    it('only marks the URL when the surface settles its own failure', () => {
      const src = 'https://example.com/remount-frames.png';
      const { cardEl, img, onLayoutUpdate, onFailed } = mountRemountedCover(
        src,
        { framesSettleOwnFailure: true }
      );

      img.dispatchEvent(new Event('error'));
      runAllFrames();

      expect(brokenImageUrls.has(src)).toBe(true);
      expect(cardEl.querySelector('.card-cover')).not.toBeNull();
      expect(cardEl.classList.contains('no-valid-images')).toBe(false);
      expect(onFailed).not.toHaveBeenCalled();
      expect(onLayoutUpdate).not.toHaveBeenCalled();
    });
  });

  describe('setupBackdropImageLoader with several images', () => {
    const URLS = [
      'https://example.com/backdrop-a.png',
      'https://example.com/backdrop-b.png',
      'https://example.com/backdrop-c.png',
    ];

    const { runAllFrames } = useFrameQueue();

    /** A connected backdrop card showing the first image, its loader wired over the whole set. */
    function mountBackdrop(signal?: AbortSignal): {
      cardEl: HTMLElement;
      img: HTMLImageElement;
      onFailed: ReturnType<typeof vi.fn>;
    } {
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-backdrop has-backdrop';
      const img = cardEl.createDiv('card-backdrop').createEl('img');
      img.setAttribute('src', URLS[0]);
      document.body.appendChild(cardEl);
      const onFailed = vi.fn();
      setupBackdropImageLoader(img, cardEl, URLS, { signal, onFailed });
      return { cardEl, img, onFailed };
    }

    beforeEach(() => {
      brokenImageUrls.clear();
    });

    afterEach(() => {
      brokenImageUrls.clear();
      document.body.replaceChildren();
    });

    it('falls back to the next image on each failure, marking each one broken', () => {
      const { cardEl, img } = mountBackdrop();
      img.classList.add('dynamic-views-hidden');

      img.dispatchEvent(new Event('error'));
      expect(img.getAttribute('src')).toBe(URLS[1]);
      expect(img.classList.contains('dynamic-views-hidden')).toBe(false);

      img.dispatchEvent(new Event('error'));
      expect(img.getAttribute('src')).toBe(URLS[2]);
      runAllFrames();

      expect(brokenImageUrls.has(URLS[0])).toBe(true);
      expect(brokenImageUrls.has(URLS[1])).toBe(true);
      expect(cardEl.querySelector('.card-backdrop')).not.toBeNull();
      expect(cardEl.classList.contains('image-ready')).toBe(false);
    });

    it('settles through the shared failure schedule once the last image fails', () => {
      const { cardEl, img, onFailed } = mountBackdrop();

      for (const _ of URLS) img.dispatchEvent(new Event('error'));
      runAllFrames();

      expect(brokenImageUrls.has(URLS[2])).toBe(true);
      expect(cardEl.querySelector('.card-backdrop')).toBeNull();
      expect(cardEl.classList.contains('image-ready')).toBe(true);
      expect(onFailed).toHaveBeenCalledTimes(1);
    });

    it('stands down once its signal aborts', () => {
      const controller = new AbortController();
      const { img } = mountBackdrop(controller.signal);

      controller.abort();
      img.dispatchEvent(new Event('error'));

      expect(img.getAttribute('src')).toBe(URLS[0]);
      expect(brokenImageUrls.size).toBe(0);
    });
  });

  // Shared by the backdrop loader and the renderer's covers and thumbnails that have several images and no navigation
  describe('setupSequentialFallback', () => {
    const URLS = [
      'https://example.com/sequential-a.png',
      'https://example.com/sequential-b.png',
      'https://example.com/sequential-c.png',
    ];

    const { runAllFrames } = useFrameQueue();

    /** A connected cover card showing the first entry of `urls` — `URLS` unless given — falling back through the set. */
    function mountFallback(
      options: {
        signal?: AbortSignal;
        urls?: readonly string[];
        refill?: ReserveRefill;
      } = {}
    ): {
      cardEl: HTMLElement;
      img: HTMLImageElement;
      onFailed: ReturnType<typeof vi.fn>;
      show: ReturnType<typeof vi.fn>;
    } {
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-cover has-cover';
      const img = cardEl
        .createDiv('card-cover-wrapper')
        .createDiv('card-cover')
        .createEl('img');
      const urls = options.urls ?? URLS;
      img.setAttribute('src', urls[0]);
      document.body.appendChild(cardEl);
      const onFailed = vi.fn();
      const show = vi.fn((raw: string) => img.setAttribute('src', raw));
      setupSequentialFallback(img, cardEl, urls, {
        signal: options.signal,
        onFailed,
        show,
        refill: options.refill,
      });
      return { cardEl, img, onFailed, show };
    }

    beforeEach(() => {
      brokenImageUrls.clear();
    });

    afterEach(() => {
      brokenImageUrls.clear();
      document.body.replaceChildren();
    });

    it('shows the next entry on each failure, marking each failed one', () => {
      const { img, show } = mountFallback();

      img.dispatchEvent(new Event('error'));
      img.dispatchEvent(new Event('error'));

      expect(show.mock.calls).toEqual([[URLS[1]], [URLS[2]]]);
      expect(brokenImageUrls.has(URLS[0])).toBe(true);
      expect(brokenImageUrls.has(URLS[1])).toBe(true);
      expect(brokenImageUrls.has(URLS[2])).toBe(false);
    });

    // The src getter reads an entry with a space back serialized, a key no reader of the broken set looks up
    it('marks a frame by its set entry, never by the serialized src', () => {
      const urls = [
        'https://example.com/sequential a.png',
        'https://example.com/sequential b.png',
        'https://example.com/sequential c.png',
      ];
      const { img } = mountFallback({ urls });

      img.dispatchEvent(new Event('error'));
      const serialized = img.src;
      expect(serialized).toBe('https://example.com/sequential%20b.png');
      img.dispatchEvent(new Event('error'));

      expect(brokenImageUrls.has(urls[1])).toBe(true);
      expect(brokenImageUrls.has(serialized)).toBe(false);
    });

    it('settles through the shared failure schedule once the last entry fails', () => {
      const { cardEl, img, onFailed, show } = mountFallback();

      for (const _ of URLS) img.dispatchEvent(new Event('error'));
      runAllFrames();

      expect(show).toHaveBeenCalledTimes(2);
      expect(brokenImageUrls.has(URLS[2])).toBe(true);
      expect(cardEl.querySelector('.card-cover-placeholder')).not.toBeNull();
      expect(onFailed).toHaveBeenCalledTimes(1);
    });

    it('ignores the error a cleared src fires', () => {
      const { img, show } = mountFallback();
      img.setAttribute('src', '');

      img.dispatchEvent(new Event('error'));

      expect(show).not.toHaveBeenCalled();
      expect(brokenImageUrls.size).toBe(0);
    });

    it('stands down once its signal aborts', () => {
      const controller = new AbortController();
      const { img, show } = mountFallback({ signal: controller.signal });

      controller.abort();
      img.dispatchEvent(new Event('error'));

      expect(show).not.toHaveBeenCalled();
      expect(brokenImageUrls.size).toBe(0);
    });

    it('marks the failure but shows nothing further on an unmounted card', () => {
      const { cardEl, img, show } = mountFallback();
      cardEl.remove();

      img.dispatchEvent(new Event('error'));

      expect(brokenImageUrls.has(URLS[0])).toBe(true);
      expect(show).not.toHaveBeenCalled();
    });

    // A poster whose note holds ten broken pictures and then a good eleventh shows the eleventh
    it('exhausts the set before the reserve, marking each reserve picture by its own URL, then settles', () => {
      const reserve = [
        'https://example.com/sequential-r1.png',
        'https://example.com/sequential-r2.png',
      ];
      const { cardEl, img, onFailed, show } = mountFallback({
        refill: createReserveRefill(reserve),
      });

      for (let i = 0; i < URLS.length + reserve.length; i++) {
        img.dispatchEvent(new Event('error'));
      }
      runAllFrames();

      expect(show.mock.calls).toEqual([
        [URLS[1]],
        [URLS[2]],
        [reserve[0]],
        [reserve[1]],
      ]);
      expect(brokenImageUrls.has(reserve[0])).toBe(true);
      expect(brokenImageUrls.has(reserve[1])).toBe(true);
      expect(onFailed).toHaveBeenCalledTimes(1);
      expect(cardEl.querySelector('.card-cover-placeholder')).not.toBeNull();
    });
  });

  describe('reserve refill', () => {
    beforeEach(() => {
      brokenImageUrls.clear();
    });

    afterEach(() => {
      brokenImageUrls.clear();
    });

    it('takes the first reserve picture neither broken nor already live', () => {
      brokenImageUrls.add('r1.png');

      expect(nextReserveUrl(['r1.png', 'r2.png', 'r3.png'], ['r2.png'])).toBe(
        'r3.png'
      );
      expect(nextReserveUrl(['r1.png'], [])).toBeNull();
      expect(nextReserveUrl([], [])).toBeNull();
    });

    it('answers nothing without a reserve', () => {
      expect(createReserveRefill(undefined)([])).toBeNull();
    });

    // Where a host is unreachable every refill fails too, and unbounded a card would request its whole reserve on every draw
    it('stops refilling a surface after MAX_MULTI_IMAGES takes in one draw, while a fresh draw’s closure starts over', () => {
      const reserve = Array.from(
        { length: MAX_MULTI_IMAGES * 2 },
        (_, i) => `r${i}.png`
      );
      const refill = createReserveRefill(reserve);

      const taken: (string | null)[] = [];
      for (let i = 0; i <= MAX_MULTI_IMAGES; i++) {
        const url = refill([]);
        taken.push(url);
        if (url) brokenImageUrls.add(url);
      }

      expect(taken.slice(0, MAX_MULTI_IMAGES)).toEqual(
        reserve.slice(0, MAX_MULTI_IMAGES)
      );
      expect(taken[MAX_MULTI_IMAGES]).toBeNull();
      expect(createReserveRefill(reserve)([])).toBe(reserve[MAX_MULTI_IMAGES]);
    });

    it('spends no take on an empty answer', () => {
      const reserve = ['r0.png'];
      brokenImageUrls.add('r0.png');
      const refill = createReserveRefill(reserve);

      expect(refill([])).toBeNull();
      brokenImageUrls.delete('r0.png');
      expect(refill([])).toBe('r0.png');
    });
  });

  // A card's YouTube thumbnail is a set entry shown from its first rung not known missing and stepped down past YouTube's 120x90 stand-in; every handler reads the entry, never the rung
  describe('YouTube thumbnails', () => {
    const { runAllFrames } = useFrameQueue();

    /** A connected cover card whose img the case decodes by hand, since jsdom decodes nothing. */
    function mountYouTubeCover(): {
      cardEl: HTMLElement;
      img: HTMLImageElement;
      decode: (width: number, height: number, complete?: boolean) => void;
    } {
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-cover has-cover';
      const img = cardEl
        .createDiv('card-cover-wrapper')
        .createDiv('card-cover')
        .createEl('img');
      let size: [number, number] = [0, 0];
      let complete = false;
      Object.defineProperty(img, 'naturalWidth', { get: () => size[0] });
      Object.defineProperty(img, 'naturalHeight', { get: () => size[1] });
      Object.defineProperty(img, 'complete', { get: () => complete });
      document.body.appendChild(cardEl);
      return {
        cardEl,
        img,
        decode: (width, height, nextComplete = true) => {
          size = [width, height];
          complete = nextComplete;
        },
      };
    }

    let controller: AbortController;

    beforeEach(() => {
      controller = new AbortController();
      brokenImageUrls.clear();
      clearYouTubeThumbnailCache();
    });

    afterEach(() => {
      controller.abort();
      brokenImageUrls.clear();
      document.body.replaceChildren();
    });

    it('marks a stepped element’s final failure by its set entry, and settles the card', () => {
      const entry = youtubeThumbnailUrl('finalFail01', 'hqdefault');
      const { cardEl, img, decode } = mountYouTubeCover();
      assignFrame(img, entry);
      const onFailed = vi.fn();
      setupImageLoadHandler(img, cardEl, {
        signal: controller.signal,
        onFailed,
      });

      // hqdefault, then mqdefault, each the stand-in
      decode(120, 90);
      img.dispatchEvent(new Event('load'));
      expect(img.getAttribute('src')).toBe(
        youtubeThumbnailUrl('finalFail01', 'mqdefault')
      );
      img.dispatchEvent(new Event('load'));
      // Still holding the decoded stand-in through the final error, so still hidden
      expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(true);
      runAllFrames();

      expect(brokenImageUrls.has(entry)).toBe(true);
      expect(
        brokenImageUrls.has(youtubeThumbnailUrl('finalFail01', 'mqdefault'))
      ).toBe(false);
      expect(cardEl.classList.contains('no-valid-images')).toBe(true);
      expect(onFailed).toHaveBeenCalledTimes(1);
    });

    it('caches no ratio for a stand-in, and files a stepped card’s ratio under its set entry, where its next draw reads it back', () => {
      const entry = youtubeThumbnailUrl('ratioKey001');
      const stepped = youtubeThumbnailUrl('ratioKey001', 'sddefault');
      const { cardEl, img, decode } = mountYouTubeCover();
      assignFrame(img, entry);
      setupImageLoadHandler(img, cardEl, { signal: controller.signal });

      decode(120, 90);
      img.dispatchEvent(new Event('load'));
      expect(getCachedAspectRatio(entry)).toBeUndefined();
      expect(cardEl.classList.contains('image-ratio-known')).toBe(false);

      decode(640, 480);
      img.dispatchEvent(new Event('load'));
      expect(getCachedAspectRatio(entry)).toBe(0.75);
      expect(getCachedAspectRatio(stepped)).toBeUndefined();

      // The next draw starts at the stepped rung and reserves the ratio before any load
      const next = mountYouTubeCover();
      assignFrame(next.img, entry);
      expect(next.img.getAttribute('src')).toBe(stepped);
      setupImageLoadHandler(next.img, next.cardEl, {
        signal: controller.signal,
      });
      expect(next.cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe(
        '0.75'
      );
    });

    // The stand-in reads complete at 120 wide before its load in every measured case, which the setup must not take for a loaded picture
    it('does not take a stand-in complete at setup for a loaded picture', () => {
      const entry = youtubeThumbnailUrl('completeAt0');
      const { cardEl, img, decode } = mountYouTubeCover();
      assignFrame(img, entry);
      decode(120, 90);

      setupImageLoadHandler(img, cardEl, { signal: controller.signal });

      expect(cardEl.classList.contains('image-ratio-known')).toBe(false);
      expect(getCachedAspectRatio(entry)).toBeUndefined();
    });

    // frameRaw would name the awaited entry, which never failed; heldFrame names none, and the mark falls back to the src
    it('marks an element awaiting another frame by its src, never by the awaited entry', () => {
      const { cardEl, img } = mountYouTubeCover();
      assignFrame(img, 'https://example.com/await a.png');
      setupImageLoadHandler(img, cardEl, {
        signal: controller.signal,
        framesSettleOwnFailure: true,
      });
      awaitingFrame(img, 'https://example.com/awaited.png');

      img.dispatchEvent(new Event('error'));

      expect(brokenImageUrls.has(img.src)).toBe(true);
      expect(brokenImageUrls.has('https://example.com/awaited.png')).toBe(
        false
      );
    });
  });

  describe('setupImageLoadHandler', () => {
    /** A cover card whose img points at `src`, left unconnected unless the case appends it. */
    function buildCoverCard(src: string): {
      cardEl: HTMLElement;
      img: HTMLImageElement;
    } {
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-cover has-cover';
      const img = cardEl
        .createDiv('card-cover-wrapper')
        .createDiv('card-cover')
        .createEl('img');
      img.setAttribute('src', src);
      return { cardEl, img };
    }

    /** Caches a ratio for `src` the way a load elsewhere does — height over width. */
    function cacheRatioFor(src: string, width: number, height: number): void {
      const cardEl = document.createElement('div');
      cardEl.classList.add('skip-image-fade');
      const img = document.createElement('img');
      img.src = src;
      Object.defineProperty(img, 'naturalWidth', { value: width });
      Object.defineProperty(img, 'naturalHeight', { value: height });
      handleImageLoad(img, cardEl);
    }

    let controller: AbortController;

    beforeEach(() => {
      controller = new AbortController();
    });

    afterEach(() => {
      // Ends the first-rows watch each setup starts, so no poll outlives the case
      controller.abort();
      document.body.replaceChildren();
    });

    // Masonry's in-place image change builds the replacement card detached and inserts it after, so a connection guard would drop the reserve and collapse the contain-fit cover until load
    it('reserves a cached ratio on a card that is not yet connected', () => {
      const src = 'https://example.com/detached-cached.png';
      cacheRatioFor(src, 200, 100);
      const { cardEl, img } = buildCoverCard(src);

      setupImageLoadHandler(img, cardEl, { signal: controller.signal });

      expect(cardEl.isConnected).toBe(false);
      expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
      expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe(
        '0.5'
      );
    });

    it('stops listening once its signal aborts', () => {
      const { cardEl, img } = buildCoverCard(
        'https://example.com/aborted-render.png'
      );
      document.body.appendChild(cardEl);
      const onLayoutUpdate = vi.fn();
      setupImageLoadHandler(img, cardEl, {
        signal: controller.signal,
        onLayoutUpdate,
      });

      controller.abort();
      Object.defineProperty(img, 'naturalWidth', { value: 200 });
      Object.defineProperty(img, 'naturalHeight', { value: 100 });
      img.dispatchEvent(new Event('load'));

      expect(cardEl.classList.contains('image-ratio-known')).toBe(false);
      expect(cardEl.dataset.aspectRatioSet).toBeUndefined();
    });
  });

  describe('handleImageLoad', () => {
    // Driven by hand: the fade's image-ready is two frames out
    const { runFrame } = useFrameQueue();

    it('defers image-ready via rAF when imgEl.complete is true (fade for cached first-mount)', () => {
      const cardEl = document.createElement('div');
      document.body.appendChild(cardEl);
      const imgEl = document.createElement('img');
      imgEl.src = 'test.jpg';
      Object.defineProperty(imgEl, 'complete', { value: true });
      Object.defineProperty(imgEl, 'naturalWidth', { value: 100 });
      Object.defineProperty(imgEl, 'naturalHeight', { value: 100 });

      handleImageLoad(imgEl, cardEl);
      expect(cardEl.classList.contains('image-ready')).toBe(false);
      cardEl.remove();
    });

    it('adds image-ready synchronously when card has skip-image-fade (remount)', () => {
      const cardEl = document.createElement('div');
      cardEl.classList.add('skip-image-fade');
      document.body.appendChild(cardEl);
      const imgEl = document.createElement('img');
      imgEl.src = 'test.jpg';
      Object.defineProperty(imgEl, 'complete', { value: true });
      Object.defineProperty(imgEl, 'naturalWidth', { value: 100 });
      Object.defineProperty(imgEl, 'naturalHeight', { value: 100 });

      handleImageLoad(imgEl, cardEl);
      expect(cardEl.classList.contains('image-ready')).toBe(true);
      cardEl.remove();
    });

    it('defers image-ready via rAF when imgEl.complete is false', () => {
      const cardEl = document.createElement('div');
      document.body.appendChild(cardEl);
      const imgEl = document.createElement('img');
      imgEl.src = 'test.jpg';
      Object.defineProperty(imgEl, 'complete', { value: false });
      Object.defineProperty(imgEl, 'naturalWidth', { value: 100 });
      Object.defineProperty(imgEl, 'naturalHeight', { value: 100 });

      handleImageLoad(imgEl, cardEl);
      expect(cardEl.classList.contains('image-ready')).toBe(false);
      cardEl.remove();
    });

    it('adds image-ready synchronously when ancestor has the redraw no-fade class', () => {
      const wrapper = document.createElement('div');
      wrapper.classList.add(REDRAW_NO_FADE_CLASS);
      const cardEl = document.createElement('div');
      wrapper.appendChild(cardEl);
      document.body.appendChild(wrapper);
      const imgEl = document.createElement('img');
      imgEl.src = 'test.jpg';
      Object.defineProperty(imgEl, 'complete', { value: false });
      Object.defineProperty(imgEl, 'naturalWidth', { value: 100 });
      Object.defineProperty(imgEl, 'naturalHeight', { value: 100 });

      handleImageLoad(imgEl, cardEl);
      expect(cardEl.classList.contains('image-ready')).toBe(true);
      wrapper.remove();
    });

    it('calls onLayoutUpdate synchronously when skip-image-fade is set', () => {
      const cardEl = document.createElement('div');
      cardEl.classList.add('skip-image-fade');
      document.body.appendChild(cardEl);
      const imgEl = document.createElement('img');
      imgEl.src = 'test.jpg';
      Object.defineProperty(imgEl, 'complete', { value: true });
      Object.defineProperty(imgEl, 'naturalWidth', { value: 100 });
      Object.defineProperty(imgEl, 'naturalHeight', { value: 100 });
      const onLayout = vi.fn();

      handleImageLoad(imgEl, cardEl, onLayout);
      expect(onLayout).toHaveBeenCalledOnce();
      cardEl.remove();
    });

    // Deferred with the fade, the layout update landed Grid's row variable a frame after the cover opened on its own ratio, splitting the row for that frame
    it('calls onLayoutUpdate in the load task, after the ratio write, while the fade adds image-ready two frames later', () => {
      const cardEl = document.createElement('div');
      document.body.appendChild(cardEl);
      const imgEl = document.createElement('img');
      imgEl.src = 'test.jpg';
      Object.defineProperty(imgEl, 'naturalWidth', { value: 100 });
      Object.defineProperty(imgEl, 'naturalHeight', { value: 50 });
      const onLayout = vi.fn(() => {
        expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
      });

      handleImageLoad(imgEl, cardEl, onLayout);
      expect(onLayout).toHaveBeenCalledOnce();
      expect(cardEl.classList.contains('image-ready')).toBe(false);

      runFrame();
      expect(cardEl.classList.contains('image-ready')).toBe(false);
      runFrame();
      expect(cardEl.classList.contains('image-ready')).toBe(true);
      expect(onLayout).toHaveBeenCalledOnce();
      cardEl.remove();
    });

    // No measured load, so a later error on the element is still free to settle the card
    it('falls back to the default ratio, caching nothing and marking no measured load, for a picture with no natural size', () => {
      const src = 'https://example.com/no-natural-size.png';
      const cardEl = document.createElement('div');
      cardEl.classList.add('skip-image-fade');
      document.body.appendChild(cardEl);
      const imgEl = document.createElement('img');
      imgEl.src = src;
      Object.defineProperty(imgEl, 'naturalWidth', { value: 0 });
      Object.defineProperty(imgEl, 'naturalHeight', { value: 0 });

      handleImageLoad(imgEl, cardEl);

      expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
      expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe(
        String(DEFAULT_ASPECT_RATIO)
      );
      expect(getCachedAspectRatio(src)).toBeUndefined();
      expect(cardEl.dataset.aspectRatioSet).toBeUndefined();
      cardEl.remove();
    });
  });

  describe('aspect ratio persistence', () => {
    const DEBOUNCE_MS = 2000;
    const MAX_PERSISTED = 2000;

    let saved: (Record<string, number> | null)[] = [];

    /** Install a stub store seeded with `data`, recording every save. */
    function installIO(data: unknown): void {
      saved = [];
      initAspectRatioPersistence({
        load: () => data,
        save: (out) => {
          saved.push(out);
        },
      });
    }

    /** Load an image of the given natural size and return the card it wrote to. */
    function loadImage(src: string, width: number, height: number): void {
      const cardEl = document.createElement('div');
      cardEl.classList.add('skip-image-fade');
      document.body.appendChild(cardEl);
      const imgEl = document.createElement('img');
      imgEl.src = src;
      Object.defineProperty(imgEl, 'complete', { value: true });
      Object.defineProperty(imgEl, 'naturalWidth', { value: width });
      Object.defineProperty(imgEl, 'naturalHeight', { value: height });
      handleImageLoad(imgEl, cardEl);
      cardEl.remove();
    }

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      // Cancels any pending debounce so no timer outlives the test
      flushAspectRatioPersistence();
      vi.useRealTimers();
    });

    it('resolves a persisted ratio for a src whose only difference is the mtime query', () => {
      installIO({ 'app://x/persisted.jpg': 0.75 });
      expect(getCachedAspectRatio('app://x/persisted.jpg?123')).toBe(0.75);
    });

    it('prefers the in-memory ratio over the persisted one', () => {
      installIO(null);
      loadImage('app://x/precedence.jpg?9', 100, 200);
      // Re-seed the store with a conflicting value; in-memory entries survive the reset
      installIO({ 'app://x/precedence.jpg': 0.5 });

      expect(getCachedAspectRatio('app://x/precedence.jpg?9')).toBe(2);
      // A different mtime misses the in-memory cache and falls through to the store
      expect(getCachedAspectRatio('app://x/precedence.jpg?77')).toBe(0.5);
    });

    it('ignores srcs without a pure-numeric query', () => {
      installIO({ 'app://x/token.jpg': 0.9, 'app://x/plain.jpg': 0.9 });
      expect(
        getCachedAspectRatio('app://x/token.jpg?token=abc')
      ).toBeUndefined();
      expect(getCachedAspectRatio('app://x/plain.jpg')).toBeUndefined();
    });

    it('does not write through for a src without a pure-numeric query', () => {
      installIO(null);
      loadImage('app://x/token-write.jpg?token=abc', 100, 100);
      vi.advanceTimersByTime(DEBOUNCE_MS);
      expect(saved).toHaveLength(0);
    });

    it('writes the rounded ratio through after the save debounce', () => {
      installIO(null);
      loadImage('app://x/written.jpg?123', 300, 100);

      expect(saved).toHaveLength(0);
      vi.advanceTimersByTime(DEBOUNCE_MS);
      expect(saved).toHaveLength(1);
      expect(saved[0]).toEqual({ 'app://x/written.jpg': 0.333 });
    });

    // The invert marker follows the mtime query, so a key read with it on would leave an inverted image's ratio unpersisted
    it('persists an inverted embed under the key its plain embed shares', () => {
      installIO(null);
      loadImage('app://local/dir/b.png?1#dynamic-views-invert', 200, 100);
      vi.advanceTimersByTime(DEBOUNCE_MS);

      expect(saved).toEqual([{ 'app://local/dir/b.png': 0.5 }]);
      // Another mtime misses the in-memory entry and reads the persisted one
      expect(getCachedAspectRatio('app://local/dir/b.png?2')).toBe(0.5);
    });

    it('drops the oldest entries when the store exceeds its cap', () => {
      const seeded: Record<string, number> = {};
      for (let i = 0; i < MAX_PERSISTED; i++) {
        seeded[`app://x/seed-${i}.jpg`] = 1;
      }
      installIO(seeded);
      loadImage('app://x/fresh.jpg?123', 100, 100);
      vi.advanceTimersByTime(DEBOUNCE_MS);

      const out = saved[0]!;
      expect(Object.keys(out)).toHaveLength(MAX_PERSISTED);
      expect(out['app://x/seed-0.jpg']).toBeUndefined();
      expect(out['app://x/seed-1.jpg']).toBe(1);
      expect(out['app://x/fresh.jpg']).toBe(1);
    });

    it('removes persisted entries for a modified file and saves', () => {
      installIO({
        'app://local/My%20Folder/my%20image.png': 0.6,
        'app://local/other.png': 0.4,
      });
      invalidateCacheForFile('My Folder/my image.png');
      vi.advanceTimersByTime(DEBOUNCE_MS);

      expect(saved).toHaveLength(1);
      expect(saved[0]).toEqual({ 'app://local/other.png': 0.4 });
      expect(
        getCachedAspectRatio('app://local/My%20Folder/my%20image.png?1')
      ).toBeUndefined();
    });

    // Resource URLs stay percent-encoded; the vault path in a modify event does not
    it('drops a ratio whose encoded src points at the modified file, and keeps the rest', () => {
      installIO(null);
      const modified = 'app://local/My%20Folder/pic%20%C3%A9.png?5';
      const other = 'app://local/My%20Folder/other.png?5';
      loadImage(modified, 100, 50);
      loadImage(other, 100, 25);

      invalidateCacheForFile('My Folder/pic é.png');

      expect(getCachedAspectRatio(modified)).toBeUndefined();
      expect(getCachedAspectRatio(other)).toBe(0.25);
    });

    // The invalidation visits only the entries filed under the file's name, and a shared name alone must not drop one: the path still has to match
    it('keeps the ratios of a same-named image in another folder', () => {
      installIO({
        'app://local/Alpha/shared.png': 0.6,
        'app://local/Beta/shared.png': 0.4,
      });
      const measured = 'app://local/Gamma/shared.png?3';
      loadImage(measured, 100, 50);

      invalidateCacheForFile('Alpha/shared.png');

      expect(
        getCachedAspectRatio('app://local/Alpha/shared.png?1')
      ).toBeUndefined();
      expect(getCachedAspectRatio('app://local/Beta/shared.png?1')).toBe(0.4);
      expect(getCachedAspectRatio(measured)).toBe(0.5);
    });

    // Every load and remount re-measures a stored ratio, and an unchanged one must not cost a full-store write
    it('arms one save for a ratio measured twice', () => {
      installIO(null);
      loadImage('app://x/twice.jpg?4', 200, 100);
      vi.advanceTimersByTime(DEBOUNCE_MS);
      expect(saved).toHaveLength(1);

      loadImage('app://x/twice.jpg?4', 200, 100);
      vi.advanceTimersByTime(DEBOUNCE_MS);

      expect(saved).toHaveLength(1);
    });

    it('arms no save for a ratio equal to the one it hydrated', () => {
      installIO({ 'app://x/hydrated.jpg': 0.5 });

      loadImage('app://x/hydrated.jpg?8', 200, 100);
      vi.advanceTimersByTime(DEBOUNCE_MS);

      expect(saved).toHaveLength(0);
    });

    it('saves a changed ratio', () => {
      installIO({ 'app://x/changed.jpg': 0.5 });

      loadImage('app://x/changed.jpg?8', 100, 100);
      vi.advanceTimersByTime(DEBOUNCE_MS);

      expect(saved).toEqual([{ 'app://x/changed.jpg': 1 }]);
    });

    // The cap evicts the least recently seen, so a re-measure that armed no save still has to reach disk as recency
    it('writes a recency change that armed no save on the unload flush', () => {
      installIO({ 'app://x/older.jpg': 0.5, 'app://x/newer.jpg': 0.5 });
      loadImage('app://x/older.jpg?2', 200, 100);
      vi.advanceTimersByTime(DEBOUNCE_MS);
      expect(saved).toHaveLength(0);

      flushAspectRatioPersistence();

      expect(saved).toHaveLength(1);
      expect(Object.keys(saved[0]!)).toEqual([
        'app://x/newer.jpg',
        'app://x/older.jpg',
      ]);
    });

    it('hydrates empty from malformed payloads without throwing', () => {
      installIO('not an object');
      expect(getCachedAspectRatio('app://x/a.jpg?1')).toBeUndefined();

      installIO([['app://x/a.jpg', 0.5]]);
      expect(getCachedAspectRatio('app://x/a.jpg?1')).toBeUndefined();

      installIO({ 'app://x/a.jpg': NaN, 'app://x/b.jpg': 'nope' });
      expect(getCachedAspectRatio('app://x/a.jpg?1')).toBeUndefined();
      expect(getCachedAspectRatio('app://x/b.jpg?1')).toBeUndefined();
    });
  });

  describe('first-rows watch', () => {
    // Both polls are main-window timeouts, driven here on fake timers. The watch's timer handles are module state, so each test takes a fresh module: a real-time poll left pending by an earlier block would otherwise stand in for the fake one and never fire.
    let loader: typeof import('../../src/core/image-loader');

    // Match FIRST_ROWS_POLL_MS, FIRST_ROWS_SLOW_AFTER_CHECKS and FIRST_ROWS_SLOW_POLL_MS in image-loader.ts.
    const POLL_MS = 100;
    const SLOW_AFTER_CHECKS = 300;
    const SLOW_POLL_MS = 1000;

    /** Pins an img's decoded size without marking it loaded. */
    function givePixels(
      img: HTMLImageElement,
      width = 200,
      height = 100
    ): void {
      Object.defineProperty(img, 'naturalWidth', {
        configurable: true,
        value: width,
      });
      Object.defineProperty(img, 'naturalHeight', {
        configurable: true,
        value: height,
      });
    }

    /** An img that has not finished loading, reporting `pixels` decoded rows at setup — none by default. */
    function pendingImg(
      parent: HTMLElement,
      src: string,
      pixels: [number, number] = [0, 0]
    ): HTMLImageElement {
      const img = parent.createEl('img');
      img.setAttribute('src', src);
      Object.defineProperty(img, 'complete', {
        configurable: true,
        value: false,
      });
      givePixels(img, ...pixels);
      return img;
    }

    /** A connected cover card with a pending <img>, wired through setupImageLoadHandler. */
    function mountPendingCard(
      src: string,
      pixels?: [number, number]
    ): {
      cardEl: HTMLElement;
      img: HTMLImageElement;
      onLayoutUpdate: ReturnType<typeof vi.fn>;
    } {
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-cover';
      const img = pendingImg(
        cardEl.createDiv('card-cover-wrapper').createDiv('card-cover'),
        src,
        pixels
      );
      document.body.appendChild(cardEl);
      const onLayoutUpdate = vi.fn();
      loader.setupImageLoadHandler(img, cardEl, { onLayoutUpdate });
      return { cardEl, img, onLayoutUpdate };
    }

    /** A connected backdrop card with a pending <img> showing `urls[0]`, wired through setupBackdropImageLoader. */
    function mountPendingBackdrop(
      urls: string[],
      signal?: AbortSignal
    ): {
      cardEl: HTMLElement;
      img: HTMLImageElement;
      onLayoutUpdate: ReturnType<typeof vi.fn>;
    } {
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-backdrop has-backdrop';
      const img = pendingImg(cardEl.createDiv('card-backdrop'), urls[0]);
      document.body.appendChild(cardEl);
      const onLayoutUpdate = vi.fn();
      loader.setupBackdropImageLoader(img, cardEl, urls, {
        onLayoutUpdate,
        signal,
      });
      return { cardEl, img, onLayoutUpdate };
    }

    beforeEach(async () => {
      vi.useFakeTimers();
      vi.resetModules();
      loader = await import('../../src/core/image-loader');
    });

    afterEach(() => {
      vi.useRealTimers();
      document.body.replaceChildren();
    });

    // Pixels at setup are the streaming-picture case: lifting then would pop the image in rather than fade it
    it('lifts image-has-pixels and the ratio on the first 100ms poll, not at setup, and load still runs its own path', () => {
      const { cardEl, img, onLayoutUpdate } = mountPendingCard(
        'https://example.com/first-rows-a.png',
        [200, 100]
      );
      expect(cardEl.classList.contains('image-has-pixels')).toBe(false);

      vi.advanceTimersByTime(POLL_MS - 1);
      expect(cardEl.classList.contains('image-has-pixels')).toBe(false);

      vi.advanceTimersByTime(1);
      expect(cardEl.classList.contains('image-has-pixels')).toBe(true);
      expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
      expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe(
        '0.5'
      );
      expect(onLayoutUpdate).toHaveBeenCalledTimes(1);
      expect(cardEl.classList.contains('image-ready')).toBe(false);

      Object.defineProperty(img, 'complete', {
        configurable: true,
        value: true,
      });
      img.dispatchEvent(new Event('load'));
      vi.runAllTimers();

      expect(cardEl.classList.contains('image-ready')).toBe(true);
      expect(onLayoutUpdate).toHaveBeenCalledTimes(2);
    });

    it('adds no ratio and calls no onLayoutUpdate when the card already carries a known ratio', () => {
      const { cardEl, img, onLayoutUpdate } = mountPendingCard(
        'https://example.com/first-rows-b.png'
      );
      cardEl.classList.add('image-ratio-known');
      cardEl.style.setProperty('--actual-aspect-ratio', '0.75');
      givePixels(img);

      vi.advanceTimersByTime(POLL_MS);

      expect(cardEl.classList.contains('image-has-pixels')).toBe(true);
      expect(cardEl.style.getPropertyValue('--actual-aspect-ratio')).toBe(
        '0.75'
      );
      expect(onLayoutUpdate).not.toHaveBeenCalled();
    });

    // A Masonry/Grid remount adds image-ready at mount, behind skip-image-fade, before any outcome arrives: the watch gives a streaming one its ratio at first rows, and caches it, and the load handler handles one that arrives whole.
    it('gives a remounted card its ratio at first rows despite already carrying image-ready', () => {
      const { cardEl, img, onLayoutUpdate } = mountPendingCard(
        'https://example.com/first-rows-c.png'
      );
      cardEl.classList.add('image-ready');
      givePixels(img);

      vi.advanceTimersByTime(POLL_MS);

      expect(cardEl.classList.contains('image-has-pixels')).toBe(true);
      expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
      expect(onLayoutUpdate).toHaveBeenCalledTimes(1);
    });

    // Its load then bails on the two classes, so an uncached ratio would collapse the next remount's contain-fit cover again until first rows
    it('caches the ratio it measures for a streamed remount', () => {
      const src = 'https://example.com/first-rows-cached.png';
      const { cardEl, img } = mountPendingCard(src);
      cardEl.classList.add('skip-image-fade', 'image-ready');
      expect(loader.getCachedAspectRatio(src)).toBeUndefined();

      givePixels(img);
      vi.advanceTimersByTime(POLL_MS);

      expect(loader.getCachedAspectRatio(src)).toBe(0.5);
    });

    it('never adds the class when the image loads before the first poll', () => {
      const { cardEl, img } = mountPendingCard(
        'https://example.com/first-rows-d.png'
      );
      givePixels(img);
      Object.defineProperty(img, 'complete', {
        configurable: true,
        value: true,
      });
      img.dispatchEvent(new Event('load'));

      vi.advanceTimersByTime(POLL_MS);

      expect(cardEl.classList.contains('image-has-pixels')).toBe(false);
      expect(cardEl.classList.contains('image-ready')).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('never adds the class to a broken image, and leaves no timer pending afterward', () => {
      const { cardEl, img } = mountPendingCard(
        'https://example.com/first-rows-e.png'
      );
      Object.defineProperty(img, 'complete', {
        configurable: true,
        value: true,
      });

      vi.advanceTimersByTime(POLL_MS);

      expect(cardEl.classList.contains('image-has-pixels')).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });

    // setupBackdropImageLoader's own fallback rewrites src inside the error handler; the watch is keyed on the element, so it simply continues onto the next source.
    it('keeps watching through a src rewrite in the error handler, and lifts on the new source', () => {
      const urls = [
        'https://example.com/first-rows-fallback-1.png',
        'https://example.com/first-rows-fallback-2.png',
      ];
      const { cardEl, img, onLayoutUpdate } = mountPendingBackdrop(urls);

      vi.advanceTimersByTime(POLL_MS);
      img.dispatchEvent(new Event('error'));
      expect(img.getAttribute('src')).toBe(urls[1]);

      givePixels(img);
      vi.advanceTimersByTime(POLL_MS);

      expect(cardEl.classList.contains('image-has-pixels')).toBe(true);
      expect(onLayoutUpdate).toHaveBeenCalledTimes(1);
    });

    it('ends the watch once the card is disconnected', () => {
      const { cardEl } = mountPendingCard(
        'https://example.com/first-rows-f.png'
      );

      vi.advanceTimersByTime(POLL_MS);
      expect(vi.getTimerCount()).toBe(1);
      cardEl.remove();
      vi.advanceTimersByTime(POLL_MS);

      expect(cardEl.classList.contains('image-has-pixels')).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('moves to the 1s poll after 300 checks, which lifts the fade once pixels arrive and stops once empty', () => {
      const { cardEl, img, onLayoutUpdate } = mountPendingCard(
        'https://example.com/first-rows-slow.png'
      );

      vi.advanceTimersByTime(POLL_MS * SLOW_AFTER_CHECKS);
      // Still on the fast poll: the move happens on the pass after the last check
      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersByTime(POLL_MS);
      expect(vi.getTimerCount()).toBe(1);

      givePixels(img);
      // A fast poll would have lifted it by now
      vi.advanceTimersByTime(SLOW_POLL_MS - 1);
      expect(cardEl.classList.contains('image-has-pixels')).toBe(false);

      vi.advanceTimersByTime(1);
      expect(cardEl.classList.contains('image-has-pixels')).toBe(true);
      expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
      expect(onLayoutUpdate).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('drives two pending images off a single timer', () => {
      const first = mountPendingCard('https://example.com/first-rows-g1.png');
      const second = mountPendingCard('https://example.com/first-rows-g2.png');

      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersByTime(POLL_MS);
      expect(vi.getTimerCount()).toBe(1);

      givePixels(first.img);
      givePixels(second.img);
      vi.advanceTimersByTime(POLL_MS);

      expect(first.cardEl.classList.contains('image-has-pixels')).toBe(true);
      expect(second.cardEl.classList.contains('image-has-pixels')).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    });

    // A pass already pending may come before the next frame, so lifting a card built with pixels in hand on that pass would pop it in rather than fade it
    it('skips the pending pass a watch joins, checking it a full interval later', () => {
      mountPendingCard('https://example.com/first-rows-h1.png');
      vi.advanceTimersByTime(POLL_MS - 10);
      const joiner = mountPendingCard(
        'https://example.com/first-rows-h2.png',
        [200, 100]
      );

      vi.advanceTimersByTime(10);
      expect(joiner.cardEl.classList.contains('image-has-pixels')).toBe(false);

      vi.advanceTimersByTime(POLL_MS);
      expect(joiner.cardEl.classList.contains('image-has-pixels')).toBe(true);
      expect(joiner.onLayoutUpdate).toHaveBeenCalledTimes(1);
    });

    it('lifts a backdrop on the first poll after its first rows arrive', () => {
      const { cardEl, img, onLayoutUpdate } = mountPendingBackdrop([
        'https://example.com/first-rows-backdrop.png',
      ]);
      givePixels(img);

      vi.advanceTimersByTime(POLL_MS);

      expect(cardEl.classList.contains('image-has-pixels')).toBe(true);
      expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
      expect(onLayoutUpdate).toHaveBeenCalledTimes(1);
    });

    // The stand-in reads complete at 120 wide before its load in 46 of 46 loads, and incomplete in 2 of 40: neither may lift the fade or give the card its ratio, and the watch must still catch the next rung at its first rows
    it('keeps watching through a YouTube stand-in, and lifts on the next rung’s first rows, ending its hidden state and caching under the set entry', async () => {
      const frames = await import('../../src/core/multi-image/frame-state');
      const youtube = await import('../../src/core/youtube-preview');
      const stepDown = await import('../../src/core/youtube-step-down');
      const entry = youtube.buildThumbnailUrl('firstRows01', 'maxresdefault');
      const stepped = youtube.buildThumbnailUrl('firstRows01', 'sddefault');
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-cover';
      const img = pendingImg(
        cardEl.createDiv('card-cover-wrapper').createDiv('card-cover'),
        ''
      );
      document.body.appendChild(cardEl);
      frames.assignFrame(img, entry);
      expect(img.classList.contains(stepDown.RUNG_PENDING_CLASS)).toBe(true);
      givePixels(img, 120, 90);
      Object.defineProperty(img, 'complete', {
        configurable: true,
        value: true,
      });
      loader.setupImageLoadHandler(img, cardEl, { onLayoutUpdate: vi.fn() });

      vi.advanceTimersByTime(POLL_MS * 3);
      expect(cardEl.classList.contains('image-has-pixels')).toBe(false);
      expect(cardEl.classList.contains('image-ratio-known')).toBe(false);

      img.dispatchEvent(new Event('load'));
      expect(img.getAttribute('src')).toBe(stepped);
      Object.defineProperty(img, 'complete', {
        configurable: true,
        value: false,
      });
      givePixels(img, 640, 480);
      vi.advanceTimersByTime(POLL_MS);

      expect(cardEl.classList.contains('image-has-pixels')).toBe(true);
      expect(img.classList.contains(stepDown.RUNG_PENDING_CLASS)).toBe(false);
      expect(loader.getCachedAspectRatio(entry)).toBe(0.75);
      expect(loader.getCachedAspectRatio(stepped)).toBeUndefined();
    });

    it('ends a backdrop watch once its signal aborts, leaving no timer pending', () => {
      const controller = new AbortController();
      const { cardEl, img } = mountPendingBackdrop(
        ['https://example.com/first-rows-abort.png'],
        controller.signal
      );

      vi.advanceTimersByTime(POLL_MS);
      controller.abort();
      expect(vi.getTimerCount()).toBe(0);

      givePixels(img);
      vi.advanceTimersByTime(POLL_MS);

      expect(cardEl.classList.contains('image-has-pixels')).toBe(false);
    });
  });
});

describe('pending external pictures', () => {
  /** Pins an img's decoded size and whether it finished loading. */
  function decodeImg(
    img: HTMLImageElement,
    width: number,
    height: number,
    complete = false
  ): void {
    Object.defineProperty(img, 'naturalWidth', {
      configurable: true,
      value: width,
    });
    Object.defineProperty(img, 'naturalHeight', {
      configurable: true,
      value: height,
    });
    Object.defineProperty(img, 'complete', {
      configurable: true,
      value: complete,
    });
  }

  /** A connected cover card whose first frame holds `src`, decoded to `width` x `width / 2`. */
  function mountCover(
    src: string,
    width = 0,
    cardClass = 'card image-format-cover has-cover'
  ): { cardEl: HTMLElement; img: HTMLImageElement } {
    const cardEl = document.body.createDiv(cardClass);
    const img = cardEl
      .createDiv('card-cover-wrapper')
      .createDiv('card-cover')
      .createDiv('dynamic-views-image-embed')
      .createEl('img', { attr: { src } });
    cardEl.createDiv('card-content');
    decodeImg(img, width, width / 2);
    return { cardEl, img };
  }

  let controllers: AbortController[];
  /** A signal aborted after the test, so no watch keeps the shared poll's timer state. */
  const nextSignal = (): AbortSignal => {
    const controller = new AbortController();
    controllers.push(controller);
    return controller.signal;
  };

  beforeEach(() => {
    controllers = [];
  });

  afterEach(() => {
    for (const controller of controllers) controller.abort();
    document.body.replaceChildren();
  });

  describe('park rule and the persisted store', () => {
    let saved: (Record<string, number> | null)[];

    beforeEach(() => {
      vi.useFakeTimers();
      resetPendingPicturesForTests();
      saved = [];
      initAspectRatioPersistence({
        load: () => ({
          'https://cdn.example.com/persisted.jpg': 0.5,
          'app://local/vault/stored.png': 0.6,
        }),
        save: (out) => {
          saved.push(out);
        },
      });
    });

    afterEach(() => {
      for (const controller of controllers) controller.abort();
      vi.clearAllTimers();
      vi.useRealTimers();
    });

    it.each([
      ['a vault picture', 'app://local/vault/park-vault.png?1', 0, false],
      [
        'an external picture with a real width',
        'https://example.com/park-wide.png',
        200,
        false,
      ],
      [
        'an external picture with no width',
        'https://example.com/park-none.png',
        0,
        true,
      ],
      // Its 120 wide answer is no picture
      [
        'a YouTube stand-in with a width',
        'https://i.ytimg.com/vi_webp/parkStand01/hqdefault.webp',
        120,
        true,
      ],
      // A ratio from an earlier app session proves nothing about the host now
      [
        'an external picture only in the persisted store',
        'https://cdn.example.com/persisted.jpg?123',
        0,
        true,
      ],
    ])('parks %s: %s', (_name, src, width, parks) => {
      const { cardEl } = mountCover(src, width);

      expect(parkCardPictureIfUnproven(cardEl, nextSignal(), vi.fn())).toBe(
        parks
      );
      expect(isPictureParked(cardEl)).toBe(parks);
      expect(cardEl.classList.contains(IMAGE_PENDING_CLASS)).toBe(parks);
    });

    it('does not park an external picture measured this session', () => {
      const src = 'https://example.com/park-measured.png';
      const measured = mountCover(src, 200, 'card skip-image-fade');
      handleImageLoad(measured.img, measured.cardEl);
      const { cardEl } = mountCover(src);

      expect(parkCardPictureIfUnproven(cardEl, nextSignal(), vi.fn())).toBe(
        false
      );
    });

    it('does not park a card with no picture img, such as a stand-in', () => {
      const cardEl = document.body.createDiv('card image-format-cover');
      cardEl.createDiv('card-cover-wrapper').createDiv('card-cover');

      expect(parkCardPictureIfUnproven(cardEl, nextSignal(), vi.fn())).toBe(
        false
      );
    });

    it('answers no persisted ratio for an external ?<digits> URL, and the stored one for a vault resource URL', () => {
      expect(
        getCachedAspectRatio('https://cdn.example.com/persisted.jpg?123')
      ).toBeUndefined();
      expect(getCachedAspectRatio('app://local/vault/stored.png?456')).toBe(
        0.6
      );
    });

    it('leaves the persisted store untouched for an external ?<digits> load, while this session remembers it', () => {
      const src = 'https://cdn.example.com/session-only.jpg?789';
      const { cardEl, img } = mountCover(src, 300, 'card skip-image-fade');

      handleImageLoad(img, cardEl);
      vi.advanceTimersByTime(2000);
      flushAspectRatioPersistence();

      expect(saved).toEqual([]);
      expect(getCachedAspectRatio(src)).toBe(0.5);
    });
  });

  describe('proof and failure', () => {
    // The watch's timer handles are module state, so each test takes a fresh loader and the pending-picture module it shares, as the first-rows watch suite does
    let loader: typeof import('../../src/core/image-loader');
    let pending: typeof import('../../src/core/pending-picture');
    let raf: FakeRaf;

    // Match FIRST_ROWS_POLL_MS in image-loader.ts.
    const POLL_MS = 100;

    beforeEach(async () => {
      vi.useFakeTimers();
      // After the fake timers, so the frame queue is the one the two-frame adds reach
      raf = installFakeRaf();
      vi.resetModules();
      loader = await import('../../src/core/image-loader');
      pending = await import('../../src/core/pending-picture');
    });

    afterEach(() => {
      for (const controller of controllers) controller.abort();
      raf.restore();
      vi.useRealTimers();
    });

    /** A parked cover card wired through setupImageLoadHandler, with a record of what had happened when its unpark follow-up ran. */
    function mountParked(src: string, cardClass?: string) {
      const { cardEl, img } = mountCover(src, 0, cardClass);
      const signal = nextSignal();
      const onLayoutUpdate = vi.fn();
      loader.setupImageLoadHandler(img, cardEl, { signal, onLayoutUpdate });
      const atUnpark: Array<{
        ratioKnown: boolean;
        cachedRatio: number | undefined;
        restored: boolean;
        pending: boolean;
        layoutCalls: number;
      }> = [];
      const onUnparked = vi.fn((card: HTMLElement) => {
        atUnpark.push({
          ratioKnown: card.classList.contains('image-ratio-known'),
          cachedRatio: loader.getCachedAspectRatio(src),
          restored: card.querySelector('.card-cover img') === img,
          pending: card.classList.contains(IMAGE_PENDING_CLASS),
          layoutCalls: onLayoutUpdate.mock.calls.length,
        });
      });
      const parked = loader.parkCardPictureIfUnproven(
        cardEl,
        signal,
        onUnparked
      );
      return { cardEl, img, onLayoutUpdate, onUnparked, atUnpark, parked };
    }

    it('lifts a parked card at first rows: the ratio first, then the restore and the follow-up, then the relayout, with the fade two frames out', () => {
      const src = 'https://example.com/parked-first-rows.png';
      const { cardEl, img, onLayoutUpdate, onUnparked, atUnpark, parked } =
        mountParked(src);
      expect(parked).toBe(true);
      expect(cardEl.querySelector('.card-cover img')).toBeNull();

      decodeImg(img, 200, 100);
      vi.advanceTimersByTime(POLL_MS);

      expect(onUnparked).toHaveBeenCalledExactlyOnceWith(cardEl);
      expect(atUnpark).toEqual([
        {
          ratioKnown: true,
          cachedRatio: 0.5,
          restored: true,
          pending: false,
          layoutCalls: 0,
        },
      ]);
      expect(onLayoutUpdate).toHaveBeenCalledTimes(1);
      expect(pending.isPictureParked(cardEl)).toBe(false);
      // Back from a display: none box, the element has no before-change style to fade from in this task
      expect(cardEl.classList.contains('image-has-pixels')).toBe(false);
      raf.flush();
      expect(cardEl.classList.contains('image-has-pixels')).toBe(false);
      raf.flush();
      expect(cardEl.classList.contains('image-has-pixels')).toBe(true);
    });

    it('adds image-has-pixels at once on a parked card that skips the fade', () => {
      const { cardEl, img } = mountParked(
        'https://example.com/parked-no-fade.png',
        'card image-format-cover has-cover skip-image-fade'
      );

      decodeImg(img, 200, 100);
      vi.advanceTimersByTime(POLL_MS);

      expect(cardEl.querySelector('.card-cover img')).toBe(img);
      expect(cardEl.classList.contains('image-has-pixels')).toBe(true);
      expect(raf.pending()).toBe(0);
    });

    it('unparks on load before the ratio and the relayout', () => {
      const src = 'https://example.com/parked-load.png';
      const { cardEl, img, onLayoutUpdate, atUnpark } = mountParked(src);

      decodeImg(img, 300, 150, true);
      loader.handleImageLoad(img, cardEl, onLayoutUpdate);

      expect(atUnpark).toEqual([
        {
          ratioKnown: false,
          cachedRatio: undefined,
          restored: true,
          pending: false,
          layoutCalls: 0,
        },
      ]);
      expect(cardEl.classList.contains('image-ratio-known')).toBe(true);
      expect(onLayoutUpdate).toHaveBeenCalledTimes(1);
    });

    // Without the external gate a persisted-only ?<digits> URL would get image-ratio-known at setup, and both remount early exits would then skip it forever
    describe('a persisted-only ?<digits> external URL on a remount', () => {
      const src = 'https://cdn.example.com/remount.jpg?42';

      beforeEach(() => {
        loader.initAspectRatioPersistence({
          load: () => ({ 'https://cdn.example.com/remount.jpg': 0.5 }),
          save: () => {},
        });
      });

      /** A remount: skip-image-fade before the handlers, image-ready added by the view after them. */
      function mountRemount() {
        const mounted = mountParked(
          src,
          'card image-format-cover skip-image-fade'
        );
        mounted.cardEl.classList.add('image-ready');
        return mounted;
      }

      it('reserves no ratio and parks', () => {
        const { cardEl, parked } = mountRemount();

        expect(cardEl.classList.contains('image-ratio-known')).toBe(false);
        expect(parked).toBe(true);
      });

      it('unparks at first rows', () => {
        const { cardEl, img, onUnparked } = mountRemount();

        decodeImg(img, 200, 100);
        vi.advanceTimersByTime(POLL_MS);

        expect(onUnparked).toHaveBeenCalledExactlyOnceWith(cardEl);
        expect(cardEl.querySelector('.card-cover img')).toBe(img);
      });

      it('unparks at load', () => {
        const { cardEl, img, onUnparked } = mountRemount();

        decodeImg(img, 200, 100, true);
        img.dispatchEvent(new Event('load'));

        expect(onUnparked).toHaveBeenCalledExactlyOnceWith(cardEl);
        expect(cardEl.querySelector('.card-cover img')).toBe(img);
      });
    });

    it('releases a parked card’s picture at once on failure, its structure already imageless', () => {
      const { cardEl, img, onUnparked } = mountParked(
        'https://example.com/parked-failed.png'
      );
      const boxEl = img.closest('.card-cover')!;

      loader.handleAllImagesFailed(cardEl);

      expect(cardEl.classList.contains('no-valid-images')).toBe(true);
      expect(cardEl.classList.contains(IMAGE_PENDING_CLASS)).toBe(false);
      expect(pending.isPictureParked(cardEl)).toBe(false);
      expect(boxEl.isConnected).toBe(false);
      expect(img.hasAttribute('src')).toBe(false);
      expect(cardEl.querySelectorAll('.card-cover-placeholder')).toHaveLength(
        1
      );
      expect(onUnparked).not.toHaveBeenCalled();
    });
  });
});
