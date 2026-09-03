import {
  invalidateCacheForFile,
  handleImageLoad,
  handleAllImagesFailed,
  getCachedAspectRatio,
  initAspectRatioPersistence,
  flushAspectRatioPersistence,
} from '../../src/core/image-loader';

// Mock slideshow module to prevent fetch calls during tests
vi.mock('../../src/core/slideshow', () => ({
  cacheExternalImage: vi.fn(),
}));

describe('image-loader', () => {
  describe('invalidateCacheForFile', () => {
    // Note: invalidateCacheForFile operates on an internal cache that we can't directly access
    // These tests verify the function doesn't throw and handles various inputs correctly

    it('should handle simple file paths', () => {
      // Should not throw for valid file paths
      expect(() => invalidateCacheForFile('images/photo.png')).not.toThrow();
      expect(() => invalidateCacheForFile('folder/image.jpg')).not.toThrow();
    });

    it('should handle file paths with spaces', () => {
      expect(() =>
        invalidateCacheForFile('My Folder/my image.png')
      ).not.toThrow();
    });

    it('should handle file paths with special characters', () => {
      expect(() =>
        invalidateCacheForFile('folder/image%20name.png')
      ).not.toThrow();
      expect(() => invalidateCacheForFile('folder/image(1).png')).not.toThrow();
    });

    it('should handle Windows-style path separators', () => {
      // The function checks for both / and \ separators
      expect(() =>
        invalidateCacheForFile('folder\\subfolder\\image.png')
      ).not.toThrow();
    });

    it('should handle nested paths', () => {
      expect(() => invalidateCacheForFile('a/b/c/d/e/image.png')).not.toThrow();
    });

    it('should handle root-level files', () => {
      expect(() => invalidateCacheForFile('image.png')).not.toThrow();
    });

    it('should handle empty string gracefully', () => {
      expect(() => invalidateCacheForFile('')).not.toThrow();
    });

    it('should handle file paths with timestamps in app:// URLs', () => {
      // The cache uses app://local/<path>?timestamp format
      // invalidateCacheForFile strips query params before matching
      expect(() =>
        invalidateCacheForFile('attachments/photo.jpg')
      ).not.toThrow();
    });

    it('should handle file paths matching multiple URL patterns', () => {
      // Function should handle files that might match multiple cache entries
      // with different timestamps
      expect(() => invalidateCacheForFile('common/image.png')).not.toThrow();
    });

    it('should handle Unicode characters in paths', () => {
      expect(() =>
        invalidateCacheForFile('folder/image_name.png')
      ).not.toThrow();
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
});
