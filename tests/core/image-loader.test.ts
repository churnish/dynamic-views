import {
  brokenImageUrls,
  filterBrokenUrls,
  markImageBroken,
  invalidateCacheForFile,
  handleImageLoad,
  handleAllImagesFailed,
  scheduleAllImagesFailed,
  setupImageLoadHandler,
  setupBackdropImageLoader,
  DEFAULT_ASPECT_RATIO,
  getCachedAspectRatio,
  initAspectRatioPersistence,
  flushAspectRatioPersistence,
} from '../../src/core/image-loader';

describe('image-loader', () => {
  describe('markImageBroken and filterBrokenUrls', () => {
    // The set is module-scoped and shared with the slideshow and the viewer, so each test starts and ends with it empty.
    beforeEach(() => brokenImageUrls.clear());
    afterEach(() => brokenImageUrls.clear());

    it('records the URL in the set the slideshow and the viewer read', () => {
      markImageBroken('app://x/a.png?1');

      expect(brokenImageUrls.has('app://x/a.png?1')).toBe(true);
    });

    // The common case on every render: no copy is made while nothing has failed.
    it('hands back the same array while no URL is marked', () => {
      const urls = ['app://x/a.png', 'app://x/b.png'];

      expect(filterBrokenUrls(urls)).toBe(urls);
    });

    it('drops a marked URL and keeps the rest in order', () => {
      markImageBroken('app://x/b.png');

      expect(
        filterBrokenUrls(['app://x/a.png', 'app://x/b.png', 'app://x/c.png'])
      ).toEqual(['app://x/a.png', 'app://x/c.png']);
    });

    // Matching is exact: a vault src carries its mtime query, so the same image under a new query — after an edit — is not filtered.
    it('matches the whole URL, query included', () => {
      markImageBroken('app://x/a.png?1');

      expect(
        filterBrokenUrls([
          'app://x/a.png',
          'app://x/a.png?2',
          'app://x/a.png?1',
        ])
      ).toEqual(['app://x/a.png', 'app://x/a.png?2']);
    });

    it('returns an empty array when every URL is marked', () => {
      markImageBroken('app://x/a.png');
      markImageBroken('app://x/b.png');

      expect(filterBrokenUrls(['app://x/a.png', 'app://x/b.png'])).toEqual([]);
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
  });

  describe('scheduleAllImagesFailed', () => {
    // Driven by hand: the schedule is two frames out, and each guard reruns per frame
    let frames: FrameRequestCallback[];
    const runFrame = () => frames.shift()?.(0);
    const runAllFrames = () => {
      while (frames.length > 0) runFrame();
    };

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

    beforeEach(() => {
      frames = [];
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
        frames.push(cb);
        return frames.length;
      });
    });

    afterEach(() => {
      vi.restoreAllMocks();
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
    it('keeps the ratio of a card an earlier image already readied', () => {
      const { cardEl, img } = mountCoverCard();
      cardEl.classList.add('image-ready');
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

    // A lone image's failure used to skip the caller's hook, leaving the
    // renderer's structural classes describing a thumbnail that was gone
    it('runs the caller hook when a single loaded image fails', () => {
      const { cardEl, img } = mountCoverCard();
      img.src = 'https://example.com/lone.png';
      const onFailed = vi.fn();
      setupImageLoadHandler(img, cardEl, undefined, onFailed);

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
      setupImageLoadHandler(img, cardEl, undefined, onFailed);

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

    // The backdrop's copy used to skip the ratio and the hook altogether
    it('gives a failed backdrop the same complete settle', () => {
      const cardEl = document.createElement('div');
      cardEl.className = 'card image-format-backdrop has-backdrop';
      const img = cardEl.createDiv('card-backdrop').createEl('img');
      document.body.appendChild(cardEl);
      const onFailed = vi.fn();
      const onLayoutUpdate = vi.fn();
      setupBackdropImageLoader(
        img,
        cardEl,
        ['https://example.com/backdrop.png'],
        onLayoutUpdate,
        undefined,
        onFailed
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

  describe('setupBackdropImageLoader with several images', () => {
    const URLS = [
      'https://example.com/backdrop-a.png',
      'https://example.com/backdrop-b.png',
      'https://example.com/backdrop-c.png',
    ];

    let frames: FrameRequestCallback[];
    const runAllFrames = () => {
      while (frames.length > 0) frames.shift()?.(0);
    };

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
      setupBackdropImageLoader(img, cardEl, URLS, undefined, signal, onFailed);
      return { cardEl, img, onFailed };
    }

    beforeEach(() => {
      brokenImageUrls.clear();
      frames = [];
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
        frames.push(cb);
        return frames.length;
      });
    });

    afterEach(() => {
      brokenImageUrls.clear();
      vi.restoreAllMocks();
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

  describe('handleImageLoad', () => {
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

    it('adds image-ready synchronously when ancestor has skip-cover-fade', () => {
      const wrapper = document.createElement('div');
      wrapper.classList.add('skip-cover-fade');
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
      loader.setupImageLoadHandler(img, cardEl, onLayoutUpdate);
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
      loader.setupBackdropImageLoader(
        img,
        cardEl,
        urls,
        onLayoutUpdate,
        signal
      );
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

    // Pixels at setup are the streaming-picture case the old one-frame deferral covered: lifting then would pop the image in rather than fade it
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

    // A Masonry/Grid remount adds image-ready at mount, behind skip-image-fade, so that card's own load handler bails without ever setting a ratio — the watch is its only path to one.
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
