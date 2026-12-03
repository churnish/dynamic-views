import { vi } from 'vitest';
import type { Mock } from 'vitest';
import { TFile, App } from 'obsidian';
import {
  loadImageForEntry,
  loadImagesForEntries,
  loadTextPreviewForEntry,
  loadTextPreviewsForEntries,
  clearContentCaches,
  invalidateContentCacheForFile,
  invalidateImageResultsForFile,
  invalidateImageResultsReferencing,
  type TextPreviewEntry,
} from '../../src/core/content-loader';
import type { ImageOutcome } from '../../src/types';
import type { PropertyValueItem } from '../../src/core/property-extraction';
import { MAX_MULTI_IMAGES } from '../../src/core/constants';
import type { ExtractedImageEmbeds } from '../../src/core/image-extraction';
import { deferred } from '../helpers/preload-fixtures';
import { flushMicrotasks } from '../helpers/multi-image-fixtures';

/** Plain values — note text with no Bases function behind it — as the typed reader returns them. */
const plain = (...texts: string[]): PropertyValueItem[] =>
  texts.map((text) => ({ text, type: null }));

/** Each string as a plain value, each item as given. */
const items = (
  values: Array<string | PropertyValueItem>
): PropertyValueItem[] =>
  values.map((value) =>
    typeof value === 'string' ? { text: value, type: null } : value
  );

/** What the mocked resolveInternalImagePaths answers: these URLs, and these paths as resolving to no file. */
const resolvedPaths = (urls: string[], unresolvedLinkPaths: string[] = []) => ({
  urls,
  unresolvedLinkPaths,
});

/** What the mocked extractImageEmbeds answers: these URLs, with any traces the case needs. */
const extractedEmbeds = (
  urls: string[],
  traces: Partial<Omit<ExtractedImageEmbeds, 'urls'>> = {}
): ExtractedImageEmbeds => ({
  urls,
  reserve: [],
  unresolvedLinkPaths: [],
  ...traces,
});

// Mock image utilities — the rest stays real, since the real image-extraction module below reads it
vi.mock('../../src/core/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/image')>()),
  processImagePaths: vi.fn(),
  resolveInternalImagePaths: vi.fn(),
}));
// Real option defaults: the loader applies them before it builds a cache key
vi.mock('../../src/core/image-extraction', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/image-extraction')>()),
  extractImageEmbeds: vi.fn(),
}));

// Only the note read is mocked: the loader's property value gate runs the real hasTextPreviewValue
vi.mock('../../src/core/text-preview', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/text-preview')>()),
  loadNoteContentPreview: vi.fn(),
}));

describe('content-loader', () => {
  let mockApp: App;
  let mockFile: TFile;
  let mockImageUtils: {
    processImagePaths: Mock;
    resolveInternalImagePaths: Mock;
    extractImageEmbeds: Mock;
  };
  let mockPreviewUtils: {
    loadNoteContentPreview: Mock;
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    clearContentCaches();

    mockApp = new App();

    mockFile = new TFile();
    mockFile.path = 'test/file.md';
    mockFile.basename = 'file';
    mockFile.extension = 'md';

    const imageModule = (await import('../../src/core/image')) as any;
    const imageExtractionModule =
      (await import('../../src/core/image-extraction')) as any;
    mockImageUtils = {
      processImagePaths: imageModule.processImagePaths,
      resolveInternalImagePaths: imageModule.resolveInternalImagePaths,
      extractImageEmbeds: imageExtractionModule.extractImageEmbeds,
    };
    mockImageUtils.processImagePaths.mockReturnValue({
      internalPaths: [],
      externalUrls: [],
    });
    mockImageUtils.resolveInternalImagePaths.mockReturnValue(resolvedPaths([]));
    mockImageUtils.extractImageEmbeds.mockResolvedValue(extractedEmbeds([]));

    mockPreviewUtils = (await import('../../src/core/text-preview')) as any;
    mockPreviewUtils.loadNoteContentPreview.mockResolvedValue('preview text');
  });

  describe('loadImageForEntry', () => {
    it('should skip if the file is already in the cache', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>([
        [
          mockFile,
          {
            images: 'cached-image.png',
            reserveImages: null,
            hasImage: true,
            color: null,
            icon: null,
            text: null,
            html: null,
          },
        ],
      ]);

      await loadImageForEntry(mockFile, mockApp, [], 'never', imageCache);

      expect(mockImageUtils.processImagePaths).not.toHaveBeenCalled();
    });

    it('should store single image as string', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['https://example.com/image.png'],
      });

      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('https://example.com/image.png'),
        'never',
        imageCache
      );

      expect(imageCache.get(mockFile)?.images).toBe(
        'https://example.com/image.png'
      );
      expect(imageCache.get(mockFile)?.hasImage).toBe(true);
    });

    it('should store multiple images as array', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['img1.png', 'img2.png'],
      });

      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('img1.png', 'img2.png'),
        'never',
        imageCache
      );

      expect(imageCache.get(mockFile)?.images).toEqual([
        'img1.png',
        'img2.png',
      ]);
      expect(imageCache.get(mockFile)?.hasImage).toBe(true);
    });

    it('should resolve internal image paths', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: ['assets/image.png'],
        externalUrls: [],
      });
      mockImageUtils.resolveInternalImagePaths.mockReturnValue(
        resolvedPaths(['app://vault/assets/image.png'])
      );

      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('assets/image.png'),
        'never',
        imageCache
      );

      expect(mockImageUtils.resolveInternalImagePaths).toHaveBeenCalledWith(
        ['assets/image.png'],
        'test/file.md',
        mockApp
      );
      expect(imageCache.get(mockFile)?.images).toBe(
        'app://vault/assets/image.png'
      );
      expect(imageCache.get(mockFile)?.hasImage).toBe(true);
    });

    it('should append embeds when showFileImages is "always"', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['property.png'],
      });
      mockImageUtils.extractImageEmbeds.mockResolvedValue(
        extractedEmbeds(['embed.png'])
      );

      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('property.png'),
        'always',
        imageCache
      );

      expect(imageCache.get(mockFile)?.images).toEqual([
        'property.png',
        'embed.png',
      ]);
      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledWith(
        mockFile,
        mockApp,
        { includeYoutube: true, includeCardLink: true },
        MAX_MULTI_IMAGES - 1,
        ['property.png']
      );
    });

    // The slots the property images already hold come off the embeds' budget, and an embed repeating one of them takes no slot
    it('hands embed extraction only the slots the property images leave, and the property images as already seen', async () => {
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['a.png', 'b.png', 'c.png'],
      });

      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('a.png', 'b.png', 'c.png'),
        'always',
        new WeakMap()
      );

      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledWith(
        mockFile,
        mockApp,
        expect.anything(),
        MAX_MULTI_IMAGES - 3,
        ['a.png', 'b.png', 'c.png']
      );
    });

    // Extraction reads absent options as their defaults, so the two requests
    // below always produced the same result under two different keys
    it('keys absent embed options the same as the defaults they extract with', async () => {
      await loadImageForEntry(mockFile, mockApp, [], 'always', new WeakMap());
      await loadImageForEntry(mockFile, mockApp, [], 'always', new WeakMap(), {
        includeYoutube: true,
        includeCardLink: true,
      });

      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledTimes(1);
    });

    // A property image listed twice would take two slots, and the renderer's own dedup then shows one fewer
    it('gives a property image listed twice one slot', async () => {
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['a.png', 'b.png', 'a.png'],
      });
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('a.png', 'b.png', 'a.png'),
        'never',
        imageCache
      );

      expect(imageCache.get(mockFile)?.images).toEqual(['a.png', 'b.png']);
    });

    it('should use embeds only when unavailable with showFileImages "if-unavailable"', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: [],
      });
      mockImageUtils.extractImageEmbeds.mockResolvedValue(
        extractedEmbeds(['embed.png'])
      );

      await loadImageForEntry(
        mockFile,
        mockApp,
        [],
        'if-unavailable',
        imageCache
      );

      expect(imageCache.get(mockFile)?.images).toBe('embed.png');
    });

    it('should not use embeds when property images exist with "if-unavailable"', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['property.png'],
      });

      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('property.png'),
        'if-unavailable',
        imageCache
      );

      expect(mockImageUtils.extractImageEmbeds).not.toHaveBeenCalled();
      expect(imageCache.get(mockFile)?.images).toBe('property.png');
    });

    it('should ignore embeds completely when showFileImages is "never"', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: [],
      });

      await loadImageForEntry(mockFile, mockApp, [], 'never', imageCache);

      expect(mockImageUtils.extractImageEmbeds).not.toHaveBeenCalled();
      expect(imageCache.get(mockFile)?.images).toBeNull();
    });

    it('should catch errors and not throw', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      mockImageUtils.processImagePaths.mockImplementation(() => {
        throw new Error('Test error');
      });
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      await expect(
        loadImageForEntry(mockFile, mockApp, [], 'never', imageCache)
      ).resolves.not.toThrow();

      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });

    it('should self-assign image file when showFileImages is not never', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      const imageFile = new TFile();
      imageFile.path = 'photos/sunset.png';
      imageFile.extension = 'png';

      (mockApp.vault as any).getResourcePath = vi
        .fn()
        .mockReturnValue('app://vault/photos/sunset.png');

      await loadImageForEntry(imageFile, mockApp, [], 'always', imageCache);

      expect(imageCache.get(imageFile)?.images).toBe(
        'app://vault/photos/sunset.png'
      );
      expect(imageCache.get(imageFile)?.hasImage).toBe(true);
      // Should not proceed to property/embed loading
      expect(mockImageUtils.processImagePaths).not.toHaveBeenCalled();
    });

    it('should not self-assign image file when showFileImages is never', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      const imageFile = new TFile();
      imageFile.path = 'photos/sunset.png';
      imageFile.extension = 'png';

      (mockApp.vault as any).getResourcePath = vi.fn();

      await loadImageForEntry(imageFile, mockApp, [], 'never', imageCache);

      expect(mockApp.vault.getResourcePath).not.toHaveBeenCalled();
      expect(imageCache.get(imageFile)?.hasImage).toBe(false);
    });

    it('should skip self-assign for image file already in cache', async () => {
      const imageFile = new TFile();
      imageFile.path = 'photos/sunset.png';
      imageFile.extension = 'png';

      const imageCache = new WeakMap<TFile, ImageOutcome>([
        [
          imageFile,
          {
            images: 'pre-existing-url',
            reserveImages: null,
            hasImage: true,
            color: null,
            icon: null,
            text: null,
            html: null,
          },
        ],
      ]);

      await loadImageForEntry(imageFile, mockApp, [], 'always', imageCache);

      // Should return early from the caller-cache guard
      expect(imageCache.get(imageFile)?.images).toBe('pre-existing-url');
      expect(mockImageUtils.processImagePaths).not.toHaveBeenCalled();
    });

    it('should not self-assign image file when imagePropertyValues are present', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      const imageFile = new TFile();
      imageFile.path = 'photos/sunset.png';
      imageFile.extension = 'png';

      // Property image takes priority over self-image
      await loadImageForEntry(
        imageFile,
        mockApp,
        plain('[[other-cover.jpg]]'),
        'always',
        imageCache
      );

      // Should proceed to property loading, not self-assign
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledWith([
        '[[other-cover.jpg]]',
      ]);
    });

    it('should not self-assign for non-image files', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      // .md is not an image extension
      await loadImageForEntry(mockFile, mockApp, [], 'always', imageCache);

      // Should proceed to normal loading (no self-assign)
      expect(mockImageUtils.processImagePaths).toHaveBeenCalled();
    });

    // A PDF or video read as text costs a full read and decode for nothing
    it.each(['pdf', 'mp4', 'zip'])(
      'answers a .%s file with no property image without reading it',
      async (extension) => {
        const imageCache = new WeakMap<TFile, ImageOutcome>();
        const otherFile = new TFile();
        otherFile.path = `files/doc.${extension}`;
        otherFile.extension = extension;

        await loadImageForEntry(otherFile, mockApp, [], 'always', imageCache);

        expect(mockImageUtils.extractImageEmbeds).not.toHaveBeenCalled();
        expect(mockImageUtils.processImagePaths).not.toHaveBeenCalled();
        expect(imageCache.get(otherFile)).toEqual({
          images: null,
          reserveImages: null,
          hasImage: false,
          color: null,
          icon: null,
          text: null,
          html: null,
        });
      }
    );

    it('still reads a canvas for embeds, since its text nodes hold Markdown', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();
      const canvasFile = new TFile();
      canvasFile.path = 'boards/plan.canvas';
      canvasFile.extension = 'canvas';
      mockImageUtils.extractImageEmbeds.mockResolvedValue(
        extractedEmbeds(['app://vault/a.png'])
      );

      await loadImageForEntry(canvasFile, mockApp, [], 'always', imageCache);

      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledTimes(1);
      expect(imageCache.get(canvasFile)?.images).toBe('app://vault/a.png');
    });

    it('still resolves the property images of a file that holds no embeds', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();
      const pdfFile = new TFile();
      pdfFile.path = 'files/doc.pdf';
      pdfFile.extension = 'pdf';
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['https://example.com/cover.png'],
      });

      await loadImageForEntry(
        pdfFile,
        mockApp,
        plain('https://example.com/cover.png'),
        'always',
        imageCache
      );

      expect(imageCache.get(pdfFile)?.images).toBe(
        'https://example.com/cover.png'
      );
    });
  });

  describe('loadImagesForEntries', () => {
    it('should process multiple entries in parallel', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      const file1 = new TFile();
      file1.path = 'file1.md';
      file1.extension = 'md';

      const file2 = new TFile();
      file2.path = 'file2.md';
      file2.extension = 'md';

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['image.png'],
      });

      await loadImagesForEntries(
        [
          { file: file1, imagePropertyValues: plain('img1.png') },
          { file: file2, imagePropertyValues: plain('img2.png') },
        ],
        mockApp,
        'never',
        imageCache
      );

      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(2);
      expect(imageCache.get(file1)?.images).toBe('image.png');
      expect(imageCache.get(file2)?.images).toBe('image.png');
    });

    // The same pool as the text preview loader: one slow note holds up only its
    // own worker, so the 33rd starts the moment any of the first 32 settles
    it('keeps 32 image loads in flight and starts the next as soon as any one settles', async () => {
      const settleEmbeds: Array<(result: ExtractedImageEmbeds) => void> = [];
      mockImageUtils.extractImageEmbeds.mockImplementation(() => {
        const pending = deferred<ExtractedImageEmbeds>();
        settleEmbeds.push(pending.resolve);
        return pending.promise;
      });
      const entries = Array.from({ length: 40 }, (_, i) => {
        const file = new TFile();
        file.path = `pool/${i}.md`;
        file.extension = 'md';
        return { file, imagePropertyValues: [] };
      });
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      const done = loadImagesForEntries(entries, mockApp, 'always', imageCache);
      await flushMicrotasks();
      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledTimes(32);

      settleEmbeds[5](extractedEmbeds([]));
      await flushMicrotasks();
      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledTimes(33);

      mockImageUtils.extractImageEmbeds.mockResolvedValue(extractedEmbeds([]));
      settleEmbeds.forEach((settle) => settle(extractedEmbeds([])));
      await done;

      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledTimes(40);
      for (const { file } of entries) {
        expect(imageCache.has(file)).toBe(true);
      }
    });
  });

  // The pictures past the cap, which refill a slot whose picture fails at runtime
  describe('reserve', () => {
    const names = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, i) => `${prefix}-${i}.png`);

    it('holds the embeds’ reserve after the slots the property images and embeds fill', async () => {
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['p-0.png', 'p-1.png'],
      });
      mockImageUtils.extractImageEmbeds.mockResolvedValue({
        ...extractedEmbeds(names('e', MAX_MULTI_IMAGES - 2)),
        reserve: ['r-0.png', 'r-1.png'],
      });
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('p-0.png', 'p-1.png'),
        'always',
        imageCache
      );

      expect(imageCache.get(mockFile)?.images).toHaveLength(MAX_MULTI_IMAGES);
      expect(imageCache.get(mockFile)?.reserveImages).toEqual([
        'r-0.png',
        'r-1.png',
      ]);
    });

    // Ten or more property images leave no slot for an embed, so extraction never runs
    it.each(['always', 'never'] as const)(
      'holds the property images past the cap alone under %s',
      async (showFileImages) => {
        const properties = names('p', MAX_MULTI_IMAGES + 2);
        mockImageUtils.processImagePaths.mockReturnValue({
          internalPaths: [],
          externalUrls: properties,
        });
        const imageCache = new WeakMap<TFile, ImageOutcome>();

        await loadImageForEntry(
          mockFile,
          mockApp,
          plain(...properties),
          showFileImages,
          imageCache
        );

        expect(mockImageUtils.extractImageEmbeds).not.toHaveBeenCalled();
        expect(imageCache.get(mockFile)?.images).toEqual(
          properties.slice(0, MAX_MULTI_IMAGES)
        );
        expect(imageCache.get(mockFile)?.reserveImages).toEqual(
          properties.slice(MAX_MULTI_IMAGES)
        );
      }
    );

    it('is null when nothing is left past the cap', async () => {
      mockImageUtils.extractImageEmbeds.mockResolvedValue(
        extractedEmbeds(['e-0.png'])
      );
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      await loadImageForEntry(mockFile, mockApp, [], 'always', imageCache);

      expect(imageCache.get(mockFile)?.reserveImages).toBeNull();
    });

    // An edit to a vault picture the outcome would refill a slot with must reach it; a web URL never names a vault file, and an uncapped reserve would fill the index with them
    it('files the reserve’s vault images for an image edit, and its web images not at all', async () => {
      mockImageUtils.extractImageEmbeds.mockResolvedValue({
        ...extractedEmbeds(['app://x/vault/slot.png?1']),
        reserve: [
          'app://x/vault/Utility/reserve.png?2',
          'https://example.com/Utility/web.png',
        ],
      });
      const load = () =>
        loadImageForEntry(mockFile, mockApp, [], 'always', new WeakMap());

      await load();
      invalidateImageResultsReferencing('Utility/web.png');
      await load();
      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledTimes(1);

      invalidateImageResultsReferencing('Utility/reserve.png');
      await load();
      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledTimes(2);
    });
  });

  describe('image property holding a CSS color', () => {
    // jsdom has no color parser, so isCssColor's engine call is stubbed. Every
    // value here is unique to this block: isCssColor memoizes at module scope,
    // and a value another test already ran through the file-wide reject-all stub
    // would answer from that memo instead of this one.
    const COLORS = new Set(['red', 'blue', '#ff0000']);
    let originalSupports: unknown;

    let imageCache: WeakMap<TFile, ImageOutcome>;

    beforeEach(() => {
      originalSupports = (globalThis as any).CSS.supports;
      (globalThis as any).CSS.supports = (property: string, value: string) =>
        property === 'color' && COLORS.has(value);
      imageCache = new WeakMap();
    });

    afterEach(() => {
      (globalThis as any).CSS.supports = originalSupports;
    });

    const load = (
      values: Array<string | PropertyValueItem>,
      showFileImages: 'always' | 'if-unavailable' | 'never' = 'never',
      cache = imageCache
    ) =>
      loadImageForEntry(
        mockFile,
        mockApp,
        items(values),
        showFileImages,
        cache
      );

    it('resolves to a color instead of an image', async () => {
      await load(['red']);

      expect(imageCache.get(mockFile)?.color).toBe('red');
      expect(imageCache.get(mockFile)?.images).toBeNull();
      expect(imageCache.get(mockFile)?.hasImage).toBe(false);
      expect(mockImageUtils.processImagePaths).not.toHaveBeenCalled();
    });

    it.each(['always', 'if-unavailable'] as const)(
      'suppresses embed extraction in %s mode',
      async (showFileImages) => {
        mockImageUtils.extractImageEmbeds.mockResolvedValue(
          extractedEmbeds(['embed.png'])
        );

        await load(['red'], showFileImages);

        expect(mockImageUtils.extractImageEmbeds).not.toHaveBeenCalled();
        expect(imageCache.get(mockFile)?.color).toBe('red');
        expect(imageCache.get(mockFile)?.images).toBeNull();
      }
    );

    it('lets the first entry decide the mode', async () => {
      await load(['red', 'photo.png']);

      expect(imageCache.get(mockFile)?.color).toBe('red');
      expect(imageCache.get(mockFile)?.images).toBeNull();
    });

    it('leaves multi-image alone when the first entry is a path', async () => {
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['photo.png', 'red'],
      });

      await load(['photo.png', 'red']);

      expect(imageCache.get(mockFile)?.images).toEqual(['photo.png', 'red']);
      expect(imageCache.get(mockFile)?.color).toBeNull();
    });

    it('trims the value before storing it', async () => {
      await load(['  red  ']);

      expect(imageCache.get(mockFile)?.color).toBe('red');
    });

    it('clears a stale color when the path later resolves to an image', async () => {
      await load(['red']);
      expect(imageCache.get(mockFile)?.color).toBe('red');

      imageCache.delete(mockFile);
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['photo.png'],
      });

      await load(['photo.png']);

      expect(imageCache.get(mockFile)?.images).toBe('photo.png');
      expect(imageCache.get(mockFile)?.color).toBeNull();
    });

    it('carries the color to a caller served from the module cache', async () => {
      await load(['blue']);

      const second = new WeakMap<TFile, ImageOutcome>();
      await load(['blue'], 'never', second);

      expect(second.get(mockFile)?.color).toBe('blue');
    });

    it('carries the color to a caller sharing the in-flight promise', async () => {
      const second = new WeakMap<TFile, ImageOutcome>();

      await Promise.all([
        load(['#ff0000']),
        load(['#ff0000'], 'never', second),
      ]);

      expect(imageCache.get(mockFile)?.color).toBe('#ff0000');
      expect(second.get(mockFile)?.color).toBe('#ff0000');
    });
  });

  describe('image property naming a Lucide icon', () => {
    let imageCache: WeakMap<TFile, ImageOutcome>;

    beforeEach(() => {
      imageCache = new WeakMap();
    });

    const load = (
      values: Array<string | PropertyValueItem>,
      showFileImages: 'always' | 'if-unavailable' | 'never' = 'never'
    ) =>
      loadImageForEntry(
        mockFile,
        mockApp,
        items(values),
        showFileImages,
        imageCache
      );

    it('resolves a bare name to its prefixed id', async () => {
      await load(['mails']);

      expect(imageCache.get(mockFile)?.icon).toBe('lucide-mails');
      expect(imageCache.get(mockFile)?.images).toBeNull();
      expect(imageCache.get(mockFile)?.color).toBeNull();
      expect(imageCache.get(mockFile)?.hasImage).toBe(false);
      expect(mockImageUtils.processImagePaths).not.toHaveBeenCalled();
    });

    it('accepts an already-prefixed name', async () => {
      await load(['lucide-star']);

      expect(imageCache.get(mockFile)?.icon).toBe('lucide-star');
      expect(imageCache.get(mockFile)?.images).toBeNull();
    });

    // Color is tested first so a future Lucide addition can never flip an
    // existing card from a swatch to a glyph
    it('lets a color win over a name that is also an icon', async () => {
      await load(['wheat']);

      expect(imageCache.get(mockFile)?.color).toBe('wheat');
      expect(imageCache.get(mockFile)?.icon).toBeNull();
    });

    it('forces the icon for a colliding name via the lucide- prefix', async () => {
      await load(['lucide-wheat']);

      expect(imageCache.get(mockFile)?.icon).toBe('lucide-wheat');
      expect(imageCache.get(mockFile)?.color).toBeNull();
    });

    it.each(['always', 'if-unavailable'] as const)(
      'suppresses embed extraction in %s mode',
      async (showFileImages) => {
        mockImageUtils.extractImageEmbeds.mockResolvedValue(
          extractedEmbeds(['embed.png'])
        );

        await load(['mails'], showFileImages);

        expect(mockImageUtils.extractImageEmbeds).not.toHaveBeenCalled();
        expect(imageCache.get(mockFile)?.icon).toBe('lucide-mails');
        expect(imageCache.get(mockFile)?.images).toBeNull();
      }
    );

    it('clears a stale icon when the path later resolves to an image', async () => {
      await load(['mails']);
      expect(imageCache.get(mockFile)?.icon).toBe('lucide-mails');

      // Only the two image caches are cleared, so the assertion below rests on
      // the icon record being overwritten rather than on the caller's delete
      imageCache.delete(mockFile);
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['photo.png'],
      });

      await load(['photo.png']);

      expect(imageCache.get(mockFile)?.images).toBe('photo.png');
      expect(imageCache.get(mockFile)?.icon).toBeNull();
    });

    it('clears a stale icon when the path later resolves to a color', async () => {
      await load(['mails']);
      expect(imageCache.get(mockFile)?.icon).toBe('lucide-mails');

      imageCache.delete(mockFile);

      await load(['wheat']);

      expect(imageCache.get(mockFile)?.color).toBe('wheat');
      expect(imageCache.get(mockFile)?.icon).toBeNull();
    });

    it('shows prose as text, neither icon nor color', async () => {
      await load(['not an icon at all']);

      expect(imageCache.get(mockFile)?.text).toBe('not an icon at all');
      expect(imageCache.get(mockFile)?.icon).toBeNull();
      expect(imageCache.get(mockFile)?.color).toBeNull();
      expect(mockImageUtils.processImagePaths).not.toHaveBeenCalled();
    });
  });

  describe('image property holding an emoji', () => {
    let imageCache: WeakMap<TFile, ImageOutcome>;

    beforeEach(() => {
      imageCache = new WeakMap();
    });

    const load = (
      values: Array<string | PropertyValueItem>,
      showFileImages: 'always' | 'if-unavailable' | 'never' = 'never'
    ) =>
      loadImageForEntry(
        mockFile,
        mockApp,
        items(values),
        showFileImages,
        imageCache
      );

    it('resolves an emoji instead of an image', async () => {
      await load(['🎉']);

      expect(imageCache.get(mockFile)?.text).toBe('🎉');
      expect(imageCache.get(mockFile)?.images).toBeNull();
      expect(imageCache.get(mockFile)?.color).toBeNull();
      expect(imageCache.get(mockFile)?.icon).toBeNull();
      expect(imageCache.get(mockFile)?.hasImage).toBe(false);
      expect(mockImageUtils.processImagePaths).not.toHaveBeenCalled();
    });

    // Only a glyph glued to a ZWJ is upgraded, so a lone heart stays the text glyph it was typed as
    it('records a bare glyph as typed', async () => {
      await load(['❤']);

      expect(imageCache.get(mockFile)?.text).toBe('❤');
    });

    it.each(['always', 'if-unavailable'] as const)(
      'suppresses embed extraction in %s mode',
      async (showFileImages) => {
        mockImageUtils.extractImageEmbeds.mockResolvedValue(
          extractedEmbeds(['embed.png'])
        );

        await load(['🎉'], showFileImages);

        expect(mockImageUtils.extractImageEmbeds).not.toHaveBeenCalled();
        expect(imageCache.get(mockFile)?.text).toBe('🎉');
        expect(imageCache.get(mockFile)?.images).toBeNull();
      }
    );

    it('clears a stale emoji when the path later resolves to an image', async () => {
      await load(['🎉']);
      expect(imageCache.get(mockFile)?.text).toBe('🎉');

      imageCache.delete(mockFile);
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['photo.png'],
      });

      await load(['photo.png']);

      expect(imageCache.get(mockFile)?.images).toBe('photo.png');
      expect(imageCache.get(mockFile)?.text).toBeNull();
    });

    it('judges a list on its first non-empty entry', async () => {
      await load(['', '🎉', 'photo.png']);

      expect(imageCache.get(mockFile)?.text).toBe('🎉');
      expect(imageCache.get(mockFile)?.images).toBeNull();
    });

    it('keeps text that opens with a letter whole', async () => {
      await load(['hi 🎉']);

      expect(imageCache.get(mockFile)?.text).toBe('hi 🎉');
      expect(imageCache.get(mockFile)?.icon).toBeNull();
      expect(imageCache.get(mockFile)?.color).toBeNull();
      expect(mockImageUtils.processImagePaths).not.toHaveBeenCalled();
    });

    // A link or URL never shows as text: the list takes the path route, which can still find an image later in it
    it('reads a link in the first slot as a path', async () => {
      await load(['[[Reading list]]', 'photo.png']);

      expect(imageCache.get(mockFile)?.text).toBeNull();
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledWith([
        '[[Reading list]]',
        'photo.png',
      ]);
    });

    // The image area draws the whole value, not only its first glyph
    it.each([
      ['🎉 party', '🎉 party'],
      ['★★★', '★★★'],
      ['★ Favorite', '★ Favorite'],
    ])('keeps %j whole', async (value, text) => {
      await load([value]);

      expect(imageCache.get(mockFile)?.text).toBe(text);
      expect(mockImageUtils.processImagePaths).not.toHaveBeenCalled();
    });

    // A path can open with a symbol, so the image test runs first and the list takes the path route
    it('reads a path that opens with a symbol as a path', async () => {
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['~photo.png'],
      });

      await load(['~photo.png']);

      expect(imageCache.get(mockFile)?.text).toBeNull();
      expect(imageCache.get(mockFile)?.images).toBe('~photo.png');
    });
  });

  describe('image property holding a Bases function value', () => {
    let imageCache: WeakMap<TFile, ImageOutcome>;
    let originalSupports: unknown;

    beforeEach(() => {
      imageCache = new WeakMap();
      // `crimson` is unique to this block: isCssColor memoizes its verdict per string at module scope
      originalSupports = (globalThis as any).CSS.supports;
      (globalThis as any).CSS.supports = (property: string, value: string) =>
        property === 'color' && value === 'crimson';
    });

    afterEach(() => {
      (globalThis as any).CSS.supports = originalSupports;
    });

    const load = (
      values: Array<string | PropertyValueItem>,
      showFileImages: 'always' | 'if-unavailable' | 'never' = 'never',
      cache = imageCache
    ) =>
      loadImageForEntry(
        mockFile,
        mockApp,
        items(values),
        showFileImages,
        cache
      );

    it('resolves an html() value to html, not the color it names', async () => {
      await load([{ text: 'crimson', type: 'html' }]);

      expect(imageCache.get(mockFile)?.html).toBe('crimson');
      expect(imageCache.get(mockFile)?.color).toBeNull();
      expect(imageCache.get(mockFile)?.text).toBeNull();
      expect(mockImageUtils.processImagePaths).not.toHaveBeenCalled();
    });

    it.each(['always', 'if-unavailable'] as const)(
      'suppresses embed extraction for html in %s mode',
      async (showFileImages) => {
        await load([{ text: '<b>Dune</b>', type: 'html' }], showFileImages);

        expect(mockImageUtils.extractImageEmbeds).not.toHaveBeenCalled();
        expect(imageCache.get(mockFile)?.html).toBe('<b>Dune</b>');
      }
    );

    // A media-only html value draws nothing in the image area, so the note keeps its own images
    it('lets an html() value with no text fall through to the embeds', async () => {
      mockImageUtils.extractImageEmbeds.mockResolvedValue(
        extractedEmbeds(['embed.png'])
      );

      await load([{ text: '<img src=x>', type: 'html' }], 'if-unavailable');

      expect(imageCache.get(mockFile)?.html).toBeNull();
      expect(imageCache.get(mockFile)?.images).toBe('embed.png');
    });

    it('resolves an icon() value to the icon, not the color it names', async () => {
      await load([{ text: 'wheat', type: 'icon' }]);

      expect(imageCache.get(mockFile)?.icon).toBe('lucide-wheat');
      expect(imageCache.get(mockFile)?.color).toBeNull();
    });

    // Neither html() nor icon() ever names an image path, wherever it sits in the list
    it('reads only the image items as paths', async () => {
      await load([
        { text: 'b.png', type: 'image' },
        { text: 'a.png', type: 'html' },
        { text: 'c.png', type: 'icon' },
      ]);

      expect(mockImageUtils.processImagePaths).toHaveBeenCalledWith(['b.png']);
    });

    // A note's `[[cover.png]]` arrives as a link value
    it('reads a link value as a path', async () => {
      await load([{ text: 'cover.png', type: 'link' }]);

      expect(mockImageUtils.processImagePaths).toHaveBeenCalledWith([
        'cover.png',
      ]);
    });

    it('never shows a link value naming no image as text', async () => {
      await load([{ text: 'Reading list', type: 'link' }]);

      expect(imageCache.get(mockFile)?.text).toBeNull();
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledWith([
        'Reading list',
      ]);
    });

    // The module cache is keyed by the values: without the type in the key, the second load would read back the first one's color
    it('keys a value with its function', async () => {
      await load(['crimson']);
      expect(imageCache.get(mockFile)?.color).toBe('crimson');

      const second = new WeakMap<TFile, ImageOutcome>();
      await load([{ text: 'crimson', type: 'html' }], 'never', second);

      expect(second.get(mockFile)?.color).toBeNull();
      expect(second.get(mockFile)?.html).toBe('crimson');
    });
  });

  describe('loadTextPreviewForEntry', () => {
    it('should skip if the file is already in the cache', async () => {
      const textPreviewCache = new WeakMap<TFile, string>([
        [mockFile, 'cached text preview'],
      ]);

      await loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        textPreviewCache
      );

      expect(mockPreviewUtils.loadNoteContentPreview).not.toHaveBeenCalled();
    });

    it('should resolve a property value to itself, trimmed, without reading the note', async () => {
      const textPreviewCache = new WeakMap<TFile, string>();

      await loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: '  preview property  ' },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        textPreviewCache
      );

      expect(mockPreviewUtils.loadNoteContentPreview).not.toHaveBeenCalled();
      expect(textPreviewCache.get(mockFile)).toBe('preview property');
    });

    it('should resolve a property value to itself even with first-line names supplied', async () => {
      const textPreviewCache = new WeakMap<TFile, string>();

      await loadTextPreviewForEntry(
        {
          file: mockFile,
          textPreviewData: 'preview property',
          fileName: 'myFile',
          titleString: 'My Title',
        },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'always',
        },
        textPreviewCache
      );

      expect(mockPreviewUtils.loadNoteContentPreview).not.toHaveBeenCalled();
      expect(textPreviewCache.get(mockFile)).toBe('preview property');
    });

    it('should pass fileName and titleString to loadNoteContentPreview when the note is read', async () => {
      await loadTextPreviewForEntry(
        {
          file: mockFile,
          textPreviewData: null,
          fileName: 'myFile',
          titleString: 'My Title',
        },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'ifMatchesTitle',
        },
        new WeakMap()
      );

      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledWith(
        mockFile,
        mockApp,
        'ifMatchesTitle',
        'myFile',
        'My Title'
      );
    });

    it.each([
      [42, '42'],
      [0, '0'],
    ])(
      'should resolve the number property value %j to its text without reading the note',
      async (textPreviewData, expected) => {
        const textPreviewCache = new WeakMap<TFile, string>();

        await loadTextPreviewForEntry(
          { file: mockFile, textPreviewData },
          mockApp,
          {
            showNoteContentIfPropertyUnavailable: true,
            omitFirstLineInTextPreview: 'never',
          },
          textPreviewCache
        );

        expect(mockPreviewUtils.loadNoteContentPreview).not.toHaveBeenCalled();
        expect(textPreviewCache.get(mockFile)).toBe(expected);
      }
    );

    it.each([null, undefined, '', '   '])(
      'should read the note when the property value is %j',
      async (textPreviewData) => {
        const textPreviewCache = new WeakMap<TFile, string>();

        await loadTextPreviewForEntry(
          { file: mockFile, textPreviewData },
          mockApp,
          {
            showNoteContentIfPropertyUnavailable: true,
            omitFirstLineInTextPreview: 'never',
          },
          textPreviewCache
        );

        expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(
          1
        );
        expect(textPreviewCache.get(mockFile)).toBe('preview text');
      }
    );

    it('should return empty string for non-.md files', async () => {
      const textPreviewCache = new WeakMap<TFile, string>();

      const pdfFile = new TFile();
      pdfFile.path = 'document.pdf';
      pdfFile.extension = 'pdf';

      await loadTextPreviewForEntry(
        { file: pdfFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        textPreviewCache
      );

      expect(mockPreviewUtils.loadNoteContentPreview).not.toHaveBeenCalled();
      expect(textPreviewCache.get(pdfFile)).toBe('');
    });

    it('should answer empty without reading the note when note content is off and no property value is set', async () => {
      const textPreviewCache = new WeakMap<TFile, string>();

      await loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: false,
          omitFirstLineInTextPreview: 'never',
        },
        textPreviewCache
      );

      expect(mockPreviewUtils.loadNoteContentPreview).not.toHaveBeenCalled();
      expect(textPreviewCache.get(mockFile)).toBe('');
    });

    it('should catch errors and store empty string', async () => {
      const textPreviewCache = new WeakMap<TFile, string>();

      mockPreviewUtils.loadNoteContentPreview.mockRejectedValue(
        new Error('Test error')
      );
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      await loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        textPreviewCache
      );

      expect(textPreviewCache.get(mockFile)).toBe('');
      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });
  });

  describe('loadTextPreviewsForEntries', () => {
    it('should process multiple entries in parallel', async () => {
      const textPreviewCache = new WeakMap<TFile, string>();

      const file1 = new TFile();
      file1.path = 'file1.md';
      file1.extension = 'md';

      const file2 = new TFile();
      file2.path = 'file2.md';
      file2.extension = 'md';

      await loadTextPreviewsForEntries(
        [
          { file: file1, textPreviewData: 'preview1' },
          { file: file2, textPreviewData: 'preview2' },
        ],
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        textPreviewCache
      );

      expect(mockPreviewUtils.loadNoteContentPreview).not.toHaveBeenCalled();
      expect(textPreviewCache.get(file1)).toBe('preview1');
      expect(textPreviewCache.get(file2)).toBe('preview2');
    });

    // A pool, not fixed batches: one slow load holds up only its own worker, so
    // the 33rd entry starts the moment any of the first 32 settles.
    it('keeps 32 loads in flight and starts the next as soon as any one settles', async () => {
      const settleLoads: Array<(text: string) => void> = [];
      mockPreviewUtils.loadNoteContentPreview.mockImplementation(() => {
        const pending = deferred<string>();
        settleLoads.push(pending.resolve);
        return pending.promise;
      });
      const entries = Array.from({ length: 40 }, (_, i) => {
        const file = new TFile();
        file.path = `pool/${i}.md`;
        file.extension = 'md';
        return { file, textPreviewData: null };
      });
      const textPreviewCache = new WeakMap<TFile, string>();

      const done = loadTextPreviewsForEntries(
        entries,
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        textPreviewCache
      );
      await flushMicrotasks();
      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(32);

      settleLoads[5]('settled');
      await flushMicrotasks();
      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(33);

      mockPreviewUtils.loadNoteContentPreview.mockResolvedValue('settled');
      settleLoads.forEach((settle) => settle('settled'));
      await done;

      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(40);
      for (const { file } of entries) {
        expect(textPreviewCache.get(file)).toBe('settled');
      }
    });

    it('gives the event loop a turn once loads that never leave the microtask queue run past the slice', async () => {
      // Ends the run earlier tests started, so this one starts its own
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      let clock = 0;
      const nowSpy = vi
        .spyOn(performance, 'now')
        .mockImplementation(() => (clock += 3));
      mockPreviewUtils.loadNoteContentPreview.mockResolvedValue('warm');
      const entries = Array.from({ length: 40 }, (_, i) => {
        const file = new TFile();
        file.path = `slice/${i}.md`;
        file.extension = 'md';
        return { file, textPreviewData: null };
      });
      const textPreviewCache = new WeakMap<TFile, string>();

      try {
        const done = loadTextPreviewsForEntries(
          entries,
          mockApp,
          {
            showNoteContentIfPropertyUnavailable: true,
            omitFirstLineInTextPreview: 'never',
          },
          textPreviewCache
        );
        await flushMicrotasks();
        const callsBeforeTurn =
          mockPreviewUtils.loadNoteContentPreview.mock.calls.length;
        expect(callsBeforeTurn).toBeLessThan(40);

        await done;
        expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(
          40
        );
        for (const { file } of entries) {
          expect(textPreviewCache.get(file)).toBe('warm');
        }
      } finally {
        nowSpy.mockRestore();
      }
    });

    // Every open view reloads on a plugin setting change, and their pools share the main thread, so one view's spent slice holds the other's loads too
    it('holds a second pool started in the same task once the first spent the slice', async () => {
      // Ends the run earlier tests started, so this one starts its own
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      let clock = 0;
      const nowSpy = vi
        .spyOn(performance, 'now')
        .mockImplementation(() => (clock += 3));
      mockPreviewUtils.loadNoteContentPreview.mockResolvedValue('warm');
      const pool = (name: string) =>
        Array.from({ length: 20 }, (_, i) => {
          const file = new TFile();
          file.path = `${name}/${i}.md`;
          file.extension = 'md';
          return { file, textPreviewData: null };
        });
      const first = pool('first');
      const second = pool('second');
      const options = {
        showNoteContentIfPropertyUnavailable: true,
        omitFirstLineInTextPreview: 'never',
      } as const;
      const loadedFrom = (entries: TextPreviewEntry[]) =>
        mockPreviewUtils.loadNoteContentPreview.mock.calls.filter(([file]) =>
          entries.some((entry) => entry.file === file)
        ).length;

      try {
        const done = Promise.all([
          loadTextPreviewsForEntries(first, mockApp, options, new WeakMap()),
          loadTextPreviewsForEntries(second, mockApp, options, new WeakMap()),
        ]);
        await flushMicrotasks();
        expect(loadedFrom(first)).toBeGreaterThan(0);
        expect(loadedFrom(second)).toBe(0);

        await done;
        expect(loadedFrom(first)).toBe(20);
        expect(loadedFrom(second)).toBe(20);
      } finally {
        nowSpy.mockRestore();
      }
    });
  });

  describe('concurrent Promise sharing', () => {
    it('should share Promise for concurrent image loads with same settings', async () => {
      const imageCache1 = new WeakMap<TFile, ImageOutcome>();
      const imageCache2 = new WeakMap<TFile, ImageOutcome>();

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['image.png'],
      });

      // Launch concurrent loads with same path and settings
      const promise1 = loadImageForEntry(
        mockFile,
        mockApp,
        plain('image.png'),
        'never',
        imageCache1
      );
      const promise2 = loadImageForEntry(
        mockFile,
        mockApp,
        plain('image.png'),
        'never',
        imageCache2
      );

      await Promise.all([promise1, promise2]);

      // processImagePaths should only be called once (shared Promise)
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);
      // Both caches should have the result
      expect(imageCache1.get(mockFile)?.images).toBe('image.png');
      expect(imageCache2.get(mockFile)?.images).toBe('image.png');
    });

    it('should load independently for different showFileImages values', async () => {
      const imageCache1 = new WeakMap<TFile, ImageOutcome>();
      const imageCache2 = new WeakMap<TFile, ImageOutcome>();

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: [],
      });
      mockImageUtils.extractImageEmbeds.mockResolvedValue(
        extractedEmbeds(['embed.png'])
      );

      // Launch concurrent loads with same path but different showFileImages
      const promise1 = loadImageForEntry(
        mockFile,
        mockApp,
        [],
        'never',
        imageCache1
      );
      const promise2 = loadImageForEntry(
        mockFile,
        mockApp,
        [],
        'if-unavailable',
        imageCache2
      );

      await Promise.all([promise1, promise2]);

      // processImagePaths should be called twice (different settings)
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(2);
      // "never" should have no images
      expect(imageCache1.get(mockFile)?.hasImage).toBe(false);
      // "if-unavailable" should have embed
      expect(imageCache2.get(mockFile)?.images).toBe('embed.png');
    });

    it('should load independently for different embedOptions', async () => {
      const imageCache1 = new WeakMap<TFile, ImageOutcome>();
      const imageCache2 = new WeakMap<TFile, ImageOutcome>();

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: [],
      });
      mockImageUtils.extractImageEmbeds.mockResolvedValue(
        extractedEmbeds(['embed.png'])
      );

      // Launch concurrent loads with different embedOptions
      const promise1 = loadImageForEntry(
        mockFile,
        mockApp,
        [],
        'always',
        imageCache1,
        { includeYoutube: true, includeCardLink: false }
      );
      const promise2 = loadImageForEntry(
        mockFile,
        mockApp,
        [],
        'always',
        imageCache2,
        { includeYoutube: false, includeCardLink: true }
      );

      await Promise.all([promise1, promise2]);

      // extractImageEmbeds should be called twice with different options
      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledTimes(2);
      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledWith(
        mockFile,
        mockApp,
        { includeYoutube: true, includeCardLink: false },
        MAX_MULTI_IMAGES,
        []
      );
      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledWith(
        mockFile,
        mockApp,
        { includeYoutube: false, includeCardLink: true },
        MAX_MULTI_IMAGES,
        []
      );
    });

    it('should handle extractImageEmbeds errors gracefully', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: [],
      });
      mockImageUtils.extractImageEmbeds.mockRejectedValue(
        new Error('Extract error')
      );
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      await loadImageForEntry(mockFile, mockApp, [], 'always', imageCache);

      expect(imageCache.get(mockFile)?.hasImage).toBe(false);
      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });

    it('should share Promise for concurrent text preview loads with same settings', async () => {
      const textPreviewCache1 = new WeakMap<TFile, string>();
      const textPreviewCache2 = new WeakMap<TFile, string>();

      // Launch concurrent loads with same path and settings
      const promise1 = loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        textPreviewCache1
      );
      const promise2 = loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        textPreviewCache2
      );

      await Promise.all([promise1, promise2]);

      // loadNoteContentPreview should only be called once (shared Promise)
      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(1);
      // Both caches should have the result
      expect(textPreviewCache1.get(mockFile)).toBe('preview text');
      expect(textPreviewCache2.get(mockFile)).toBe('preview text');
    });

    it('should load independently for different omitFirstLineInTextPreview values', async () => {
      const textPreviewCache1 = new WeakMap<TFile, string>();
      const textPreviewCache2 = new WeakMap<TFile, string>();

      mockPreviewUtils.loadNoteContentPreview
        .mockResolvedValueOnce('full preview')
        .mockResolvedValueOnce('omitted preview');

      // Launch concurrent loads with different omitFirstLineInTextPreview
      const promise1 = loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        textPreviewCache1
      );
      const promise2 = loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'always',
        },
        textPreviewCache2
      );

      await Promise.all([promise1, promise2]);

      // loadNoteContentPreview should be called twice (different settings)
      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(2);
      expect(textPreviewCache1.get(mockFile)).toBe('full preview');
      expect(textPreviewCache2.get(mockFile)).toBe('omitted preview');
    });

    it('should load independently for different titleString with ifMatchesTitle', async () => {
      const textPreviewCache1 = new WeakMap<TFile, string>();
      const textPreviewCache2 = new WeakMap<TFile, string>();

      mockPreviewUtils.loadNoteContentPreview
        .mockResolvedValueOnce('preview with title A comparison')
        .mockResolvedValueOnce('preview with title B comparison');

      // Launch concurrent loads with same omitFirstLineInTextPreview="ifMatchesTitle" but different titleStrings
      const promise1 = loadTextPreviewForEntry(
        {
          file: mockFile,
          textPreviewData: null,
          fileName: 'file.md',
          titleString: 'Title A',
        },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'ifMatchesTitle',
        },
        textPreviewCache1
      );
      const promise2 = loadTextPreviewForEntry(
        {
          file: mockFile,
          textPreviewData: null,
          fileName: 'file.md',
          titleString: 'Title B',
        },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'ifMatchesTitle',
        },
        textPreviewCache2
      );

      await Promise.all([promise1, promise2]);

      // loadNoteContentPreview should be called twice (different titleStrings create different cache keys)
      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(2);
      expect(textPreviewCache1.get(mockFile)).toBe(
        'preview with title A comparison'
      );
      expect(textPreviewCache2.get(mockFile)).toBe(
        'preview with title B comparison'
      );
    });

    it('should share Promise when titleString same with ifMatchesTitle', async () => {
      const textPreviewCache1 = new WeakMap<TFile, string>();
      const textPreviewCache2 = new WeakMap<TFile, string>();

      mockPreviewUtils.loadNoteContentPreview.mockResolvedValue(
        'shared preview'
      );

      // Launch concurrent loads with same omitFirstLineInTextPreview="ifMatchesTitle" and same titleString
      const promise1 = loadTextPreviewForEntry(
        {
          file: mockFile,
          textPreviewData: null,
          fileName: 'file.md',
          titleString: 'Same Title',
        },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'ifMatchesTitle',
        },
        textPreviewCache1
      );
      const promise2 = loadTextPreviewForEntry(
        {
          file: mockFile,
          textPreviewData: null,
          fileName: 'file.md',
          titleString: 'Same Title',
        },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'ifMatchesTitle',
        },
        textPreviewCache2
      );

      await Promise.all([promise1, promise2]);

      // loadNoteContentPreview should only be called once (same cache key, shared Promise)
      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(1);
      expect(textPreviewCache1.get(mockFile)).toBe('shared preview');
      expect(textPreviewCache2.get(mockFile)).toBe('shared preview');
    });

    it('should serve cached result for sequential loads with same settings', async () => {
      const imageCache1 = new WeakMap<TFile, ImageOutcome>();

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['image.png'],
      });

      // First load completes and populates module cache
      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('image.png'),
        'never',
        imageCache1
      );

      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);

      // Second load with fresh caller caches — module cache serves it
      const imageCache2 = new WeakMap<TFile, ImageOutcome>();

      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('image.png'),
        'never',
        imageCache2
      );

      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);
      expect(imageCache2.get(mockFile)?.images).toBe('image.png');
    });

    it('should serve cached result for sequential text preview loads with same settings', async () => {
      const textPreviewCache1 = new WeakMap<TFile, string>();

      // First load completes and populates module cache
      await loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        textPreviewCache1
      );

      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(1);

      // Second load with fresh caller cache — module cache serves it
      const textPreviewCache2 = new WeakMap<TFile, string>();

      await loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        textPreviewCache2
      );

      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(1);
      expect(textPreviewCache2.get(mockFile)).toBe('preview text');
    });

    it('should re-load after invalidateContentCacheForFile', async () => {
      const imageCache1 = new WeakMap<TFile, ImageOutcome>();
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['image.png'],
      });

      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('image.png'),
        'never',
        imageCache1
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);

      invalidateContentCacheForFile(mockFile);

      const imageCache2 = new WeakMap<TFile, ImageOutcome>();
      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('image.png'),
        'never',
        imageCache2
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(2);
    });

    it('should re-load after invalidateImageResultsForFile (the rename path)', async () => {
      const imageCache1 = new WeakMap<TFile, ImageOutcome>();
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['image.png'],
      });

      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('image.png'),
        'never',
        imageCache1
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);

      invalidateImageResultsForFile(mockFile);

      const imageCache2 = new WeakMap<TFile, ImageOutcome>();
      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('image.png'),
        'never',
        imageCache2
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(2);
    });

    it('re-loads after invalidateImageResultsReferencing when the cached result references the modified image', async () => {
      // Image results are keyed by NOTE path but store resolved resource URLs;
      // an image-file edit must invalidate by referenced URL, not by key.
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: ['Utility/pic one.jpg'],
        externalUrls: [],
      });
      mockImageUtils.resolveInternalImagePaths.mockReturnValue(
        resolvedPaths(['app://x/Users/me/vault/Utility/pic%20one.jpg?111'])
      );

      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('pic one.jpg'),
        'never',
        new WeakMap()
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);

      invalidateImageResultsReferencing('Utility/pic one.jpg');

      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('pic one.jpg'),
        'never',
        new WeakMap()
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(2);
    });

    // The note's load resolved the property image, then suspended reading the
    // note's embeds; the image is edited before it settles. Its pre-edit URL must
    // not land in the module cache after the invalidation meant to prevent that.
    it('does not let a load in flight across an image edit write its pre-edit result back', async () => {
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: ['Utility/pic one.jpg'],
        externalUrls: [],
      });
      mockImageUtils.resolveInternalImagePaths.mockReturnValue(
        resolvedPaths(['app://x/Users/me/vault/Utility/pic%20one.jpg?111'])
      );
      const embeds = deferred<ExtractedImageEmbeds>();
      mockImageUtils.extractImageEmbeds.mockReturnValueOnce(embeds.promise);

      const staleCache = new WeakMap<TFile, ImageOutcome>();
      const pending = loadImageForEntry(
        mockFile,
        mockApp,
        plain('pic one.jpg'),
        'always',
        staleCache
      );
      invalidateImageResultsReferencing('Utility/pic one.jpg');
      embeds.resolve(extractedEmbeds([]));
      await pending;
      // The caller that started it still gets what it awaited
      expect(staleCache.get(mockFile)?.images).toBe(
        'app://x/Users/me/vault/Utility/pic%20one.jpg?111'
      );

      mockImageUtils.resolveInternalImagePaths.mockReturnValue(
        resolvedPaths(['app://x/Users/me/vault/Utility/pic%20one.jpg?222'])
      );
      const freshCache = new WeakMap<TFile, ImageOutcome>();
      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('pic one.jpg'),
        'always',
        freshCache
      );

      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(2);
      expect(freshCache.get(mockFile)?.images).toBe(
        'app://x/Users/me/vault/Utility/pic%20one.jpg?222'
      );
    });

    it('keeps cached results that do not reference the modified image', async () => {
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: ['Utility/pic one.jpg'],
        externalUrls: [],
      });
      mockImageUtils.resolveInternalImagePaths.mockReturnValue(
        resolvedPaths(['app://x/Users/me/vault/Utility/pic%20one.jpg?111'])
      );

      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('pic one.jpg'),
        'never',
        new WeakMap()
      );

      invalidateImageResultsReferencing('Utility/other.jpg');

      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('pic one.jpg'),
        'never',
        new WeakMap()
      );
      // Second call served from cache — the loader never re-ran
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);
    });

    // The scan visits only results filed under the edited image's name, and a shared name alone must not drop one: the path still has to match
    it('keeps a cached result whose image shares the modified image name in another folder', async () => {
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: ['Utility/pic one.jpg'],
        externalUrls: [],
      });
      mockImageUtils.resolveInternalImagePaths.mockReturnValue(
        resolvedPaths(['app://x/Users/me/vault/Utility/pic%20one.jpg?111'])
      );
      const load = () =>
        loadImageForEntry(
          mockFile,
          mockApp,
          plain('pic one.jpg'),
          'never',
          new WeakMap()
        );

      await load();
      invalidateImageResultsReferencing('Archive/pic one.jpg');
      await load();

      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);
    });

    // A reloaded result is filed again as it is cached, so the next edit to the same image still reaches it
    it('re-loads on every edit to the image a cached result references', async () => {
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: ['Utility/pic one.jpg'],
        externalUrls: [],
      });
      mockImageUtils.resolveInternalImagePaths.mockReturnValue(
        resolvedPaths(['app://x/Users/me/vault/Utility/pic%20one.jpg?111'])
      );
      const load = () =>
        loadImageForEntry(
          mockFile,
          mockApp,
          plain('pic one.jpg'),
          'never',
          new WeakMap()
        );

      await load();
      invalidateImageResultsReferencing('Utility/pic one.jpg');
      await load();
      invalidateImageResultsReferencing('Utility/pic one.jpg');
      await load();

      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(3);
    });

    // An embed naming an image that does not exist yet holds no URL, so only the name it links can connect the note to the image created later
    it('re-loads a note whose embed named a missing image once an image of that name is created', async () => {
      mockImageUtils.extractImageEmbeds.mockResolvedValue(
        extractedEmbeds([], { unresolvedLinkPaths: ['Assets/Pic One.png'] })
      );
      const load = () =>
        loadImageForEntry(mockFile, mockApp, [], 'always', new WeakMap());

      await load();
      invalidateImageResultsReferencing('Assets/other.png');
      await load();
      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledTimes(1);

      // Matched by name, case-insensitively, the way Obsidian resolves a link — so another folder counts too
      invalidateImageResultsReferencing('Attachments/pic one.png');
      await load();
      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledTimes(2);
    });

    it('re-loads a note whose image property named a missing image once an image of that name is created', async () => {
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: ['pic one.png'],
        externalUrls: [],
      });
      mockImageUtils.resolveInternalImagePaths.mockReturnValue(
        resolvedPaths([], ['pic one.png'])
      );
      const load = () =>
        loadImageForEntry(
          mockFile,
          mockApp,
          plain('[[pic one.png]]'),
          'never',
          new WeakMap()
        );

      await load();
      invalidateImageResultsReferencing('Assets/pic one.png');
      await load();

      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(2);
    });

    it('should re-load text preview after invalidateContentCacheForFile', async () => {
      const cache1 = new WeakMap<TFile, string>();
      await loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        cache1
      );
      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(1);

      invalidateContentCacheForFile(mockFile);

      const cache2 = new WeakMap<TFile, string>();
      await loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        cache2
      );
      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(2);
    });

    it('should not evict the cache of a different file under the same prefix', async () => {
      // Load both notes/foo.md and notes/foobar.md into module cache
      const fooFile = new TFile();
      fooFile.path = 'notes/foo.md';
      fooFile.extension = 'md';
      const foobarFile = new TFile();
      foobarFile.path = 'notes/foobar.md';
      foobarFile.extension = 'md';

      mockPreviewUtils.loadNoteContentPreview.mockResolvedValue('foo preview');
      await loadTextPreviewForEntry(
        { file: fooFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        new WeakMap()
      );

      mockPreviewUtils.loadNoteContentPreview.mockResolvedValue(
        'foobar preview'
      );
      await loadTextPreviewForEntry(
        { file: foobarFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        new WeakMap()
      );
      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(2);

      // Invalidate only notes/foo.md — must not touch notes/foobar.md
      invalidateContentCacheForFile(fooFile);

      // foo.md should re-load (cache miss)
      mockPreviewUtils.loadNoteContentPreview.mockResolvedValue('foo updated');
      const cache3 = new WeakMap<TFile, string>();
      await loadTextPreviewForEntry(
        { file: fooFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        cache3
      );
      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(3);

      // foobar.md should still be cached (no re-load)
      const cache4 = new WeakMap<TFile, string>();
      await loadTextPreviewForEntry(
        { file: foobarFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        cache4
      );
      // Still 3 — foobar served from module cache
      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(3);
    });

    it('should re-load after clearContentCaches clears module caches', async () => {
      const imageCache1 = new WeakMap<TFile, ImageOutcome>();
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['image.png'],
      });

      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('image.png'),
        'never',
        imageCache1
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);

      clearContentCaches();

      const imageCache2 = new WeakMap<TFile, ImageOutcome>();
      await loadImageForEntry(
        mockFile,
        mockApp,
        plain('image.png'),
        'never',
        imageCache2
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(2);
    });
  });

  describe('text preview property value', () => {
    it('shows the second value when the text preview property changes between loads', async () => {
      const cache1 = new WeakMap<TFile, string>();
      await loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: 'first property' },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        cache1
      );
      expect(cache1.get(mockFile)).toBe('first property');

      const cache2 = new WeakMap<TFile, string>();
      await loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: 'second property' },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        cache2
      );

      // A value never passes through the module cache, so a changed property cannot be served its predecessor's text
      expect(cache2.get(mockFile)).toBe('second property');
      expect(mockPreviewUtils.loadNoteContentPreview).not.toHaveBeenCalled();
    });
  });

  describe('module cache write race', () => {
    it('does not let an in-flight load overwrite the cache after invalidation', async () => {
      const cache1 = new WeakMap<TFile, string>();

      const firstLoad = deferred<string>();
      mockPreviewUtils.loadNoteContentPreview.mockReturnValueOnce(
        firstLoad.promise
      );

      // Start a load — it suspends on the deferred promise above
      const pending = loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        cache1
      );

      // The note changes while the load above is still in flight
      invalidateContentCacheForFile(mockFile);

      // The in-flight load now settles with its (pre-invalidation) result, which
      // it writes nowhere — not even into the cache of the caller that started
      // it, where it could land on top of the answer that caller's own re-render
      // of the edited note loads next.
      firstLoad.resolve('stale preview');
      await pending;
      expect(cache1.has(mockFile)).toBe(false);

      // A fresh load must not be served the stale result from the module cache
      mockPreviewUtils.loadNoteContentPreview.mockResolvedValueOnce(
        'fresh preview'
      );
      const cache2 = new WeakMap<TFile, string>();
      await loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        cache2
      );

      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(2);
      expect(cache2.get(mockFile)).toBe('fresh preview');
    });
  });

  // An edit invalidates a note while a load that read it is still in flight. The
  // load started after the edit is the one whose answer must survive — in the
  // module cache and in a view cache both loads write into.
  describe('a load in flight across an invalidation that names its file', () => {
    const loadImage = (cache: WeakMap<TFile, ImageOutcome>) =>
      loadImageForEntry(
        mockFile,
        mockApp,
        plain('property.png'),
        'always',
        cache
      );

    const loadText = (cache: WeakMap<TFile, string>) =>
      loadTextPreviewForEntry(
        { file: mockFile, textPreviewData: null },
        mockApp,
        {
          showNoteContentIfPropertyUnavailable: true,
          omitFirstLineInTextPreview: 'never',
        },
        cache
      );

    beforeEach(() => {
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['property.png'],
      });
    });

    it('promotes the image load started after the invalidation, even when the earlier one settles first', async () => {
      const before = deferred<ExtractedImageEmbeds>();
      const after = deferred<ExtractedImageEmbeds>();
      mockImageUtils.extractImageEmbeds
        .mockReturnValueOnce(before.promise)
        .mockReturnValueOnce(after.promise);

      const pendingBefore = loadImage(new WeakMap());
      invalidateContentCacheForFile(mockFile);
      const pendingAfter = loadImage(new WeakMap());
      before.resolve(extractedEmbeds(['old.png']));
      await pendingBefore;
      after.resolve(extractedEmbeds(['new.png']));
      await pendingAfter;

      const later = new WeakMap<TFile, ImageOutcome>();
      await loadImage(later);

      // Served from the module cache: the load after the invalidation was promoted
      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledTimes(2);
      expect(later.get(mockFile)?.images).toEqual(['property.png', 'new.png']);
    });

    it('keeps the fresh image in a view cache the stale load settles into last', async () => {
      const before = deferred<ExtractedImageEmbeds>();
      const after = deferred<ExtractedImageEmbeds>();
      mockImageUtils.extractImageEmbeds
        .mockReturnValueOnce(before.promise)
        .mockReturnValueOnce(after.promise);
      const viewCache = new WeakMap<TFile, ImageOutcome>();

      const pendingBefore = loadImage(viewCache);
      invalidateContentCacheForFile(mockFile);
      // The view drops the edited file's entry and loads it again into the same cache
      viewCache.delete(mockFile);
      const pendingAfter = loadImage(viewCache);
      after.resolve(extractedEmbeds(['new.png']));
      await pendingAfter;
      before.resolve(extractedEmbeds(['old.png']));
      await pendingBefore;

      expect(viewCache.get(mockFile)?.images).toEqual([
        'property.png',
        'new.png',
      ]);
    });

    it('promotes the text preview load started after the invalidation, even when the earlier one settles first', async () => {
      const before = deferred<string>();
      const after = deferred<string>();
      mockPreviewUtils.loadNoteContentPreview
        .mockReturnValueOnce(before.promise)
        .mockReturnValueOnce(after.promise);

      const pendingBefore = loadText(new WeakMap());
      invalidateContentCacheForFile(mockFile);
      const pendingAfter = loadText(new WeakMap());
      before.resolve('old text');
      await pendingBefore;
      after.resolve('new text');
      await pendingAfter;

      const later = new WeakMap<TFile, string>();
      await loadText(later);

      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(2);
      expect(later.get(mockFile)).toBe('new text');
    });

    it('keeps the fresh text preview in a view cache the stale load settles into last', async () => {
      const before = deferred<string>();
      const after = deferred<string>();
      mockPreviewUtils.loadNoteContentPreview
        .mockReturnValueOnce(before.promise)
        .mockReturnValueOnce(after.promise);
      const viewCache = new WeakMap<TFile, string>();

      const pendingBefore = loadText(viewCache);
      invalidateContentCacheForFile(mockFile);
      viewCache.delete(mockFile);
      const pendingAfter = loadText(viewCache);
      after.resolve('new text');
      await pendingAfter;
      before.resolve('old text');
      await pendingBefore;

      expect(viewCache.get(mockFile)).toBe('new text');
    });

    // An image edit cannot name the notes it reaches, so it withholds promotion
    // from the loads under way instead of dropping every note's registration
    it('lets a caller join an image load in flight across an image edit', async () => {
      const inFlight = deferred<ExtractedImageEmbeds>();
      mockImageUtils.extractImageEmbeds.mockReturnValueOnce(inFlight.promise);
      const second = new WeakMap<TFile, ImageOutcome>();

      const pendingFirst = loadImage(new WeakMap());
      invalidateImageResultsReferencing('Images/unrelated.png');
      const pendingSecond = loadImage(second);
      inFlight.resolve(extractedEmbeds(['embed.png']));
      await Promise.all([pendingFirst, pendingSecond]);

      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledTimes(1);
      expect(second.get(mockFile)?.images).toEqual([
        'property.png',
        'embed.png',
      ]);
    });
  });

  // The raw width in the key made every card size change a miss for every file
  describe('YouTube target width in the image key', () => {
    it('shares one result between widths that select the same rung ladder, and not across ladders', async () => {
      mockImageUtils.extractImageEmbeds.mockResolvedValue(
        extractedEmbeds(['embed.png'])
      );
      const load = (youtubeTargetWidth: number) =>
        loadImageForEntry(mockFile, mockApp, [], 'always', new WeakMap(), {
          youtubeTargetWidth,
        });

      await load(400);
      await load(450);
      // Both start at hqdefault, so the second is served from the module cache
      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledTimes(1);

      await load(600);
      // sddefault starts a different ladder, which can resolve a different thumbnail
      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledTimes(2);
    });

    // With YouTube embeds off the rung changes nothing, so a card size change must not miss
    it('shares one result across rung ladders while YouTube embeds are off', async () => {
      mockImageUtils.extractImageEmbeds.mockResolvedValue(
        extractedEmbeds(['embed.png'])
      );
      const load = (youtubeTargetWidth: number) =>
        loadImageForEntry(mockFile, mockApp, [], 'always', new WeakMap(), {
          includeYoutube: false,
          youtubeTargetWidth,
        });

      await load(400);
      await load(1000);

      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledTimes(1);
    });
  });

  // A file keeps only its latest results resident, not one per settings combination it was ever shown under
  describe('module cache bound', () => {
    it('keeps only the two most recently written image results per file', async () => {
      const load = (value: string) =>
        loadImageForEntry(
          mockFile,
          mockApp,
          plain(value),
          'never',
          new WeakMap()
        );

      await load('one.png');
      await load('two.png');
      await load('three.png');
      await load('two.png');
      await load('three.png');
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(3);

      await load('one.png');
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(4);
    });

    it('keeps only the two most recently written text previews per file', async () => {
      // Three first-line modes give three keys: a property value would resolve without a key at all
      const load = (
        omitFirstLineInTextPreview: 'always' | 'ifMatchesTitle' | 'never'
      ) =>
        loadTextPreviewForEntry(
          { file: mockFile, textPreviewData: null },
          mockApp,
          {
            showNoteContentIfPropertyUnavailable: true,
            omitFirstLineInTextPreview,
          },
          new WeakMap()
        );

      await load('never');
      await load('always');
      await load('ifMatchesTitle');
      await load('always');
      await load('ifMatchesTitle');
      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(3);

      await load('never');
      expect(mockPreviewUtils.loadNoteContentPreview).toHaveBeenCalledTimes(4);
    });
  });
});
