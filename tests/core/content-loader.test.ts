import { vi } from 'vitest';
import type { Mock } from 'vitest';
import { TFile, App } from 'obsidian';
import {
  loadImageForEntry,
  loadImagesForEntries,
  loadTextPreviewForEntry,
  loadTextPreviewsForEntries,
  clearInFlightLoads,
  invalidateContentCacheForFile,
  invalidateImageResultsForFile,
  invalidateImageResultsReferencing,
} from '../../src/core/content-loader';
import type { ImageOutcome } from '../../src/types';

// Mock image utilities
vi.mock('../../src/core/image', () => ({
  processImagePaths: vi.fn(),
  resolveInternalImagePaths: vi.fn(),
}));
vi.mock('../../src/core/image-extraction', () => ({
  extractImageEmbeds: vi.fn(),
}));

// Mock text-preview utility
vi.mock('../../src/core/text-preview', () => ({
  loadNotePreview: vi.fn(),
  hasTextPreviewValue: vi.fn(
    (value: unknown) =>
      value != null &&
      (typeof value === 'string' || typeof value === 'number') &&
      String(value).trim().length > 0
  ),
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
    loadNotePreview: Mock;
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    clearInFlightLoads();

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
    mockImageUtils.resolveInternalImagePaths.mockReturnValue([]);
    mockImageUtils.extractImageEmbeds.mockResolvedValue([]);

    mockPreviewUtils = (await import('../../src/core/text-preview')) as any;
    mockPreviewUtils.loadNotePreview.mockResolvedValue('preview text');
  });

  describe('loadImageForEntry', () => {
    it('should skip if the file is already in the cache', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>([
        [
          mockFile,
          {
            images: 'cached-image.png',
            hasImage: true,
            color: null,
            icon: null,
            emoji: null,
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
        ['https://example.com/image.png'],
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
        ['img1.png', 'img2.png'],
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
      mockImageUtils.resolveInternalImagePaths.mockReturnValue([
        'app://vault/assets/image.png',
      ]);

      await loadImageForEntry(
        mockFile,
        mockApp,
        ['assets/image.png'],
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
      mockImageUtils.extractImageEmbeds.mockResolvedValue(['embed.png']);

      await loadImageForEntry(
        mockFile,
        mockApp,
        ['property.png'],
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
        undefined
      );
    });

    it('should use embeds only when unavailable with showFileImages "if-unavailable"', async () => {
      const imageCache = new WeakMap<TFile, ImageOutcome>();

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: [],
      });
      mockImageUtils.extractImageEmbeds.mockResolvedValue(['embed.png']);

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
        ['property.png'],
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

      await loadImageForEntry(imageFile, mockApp, [], 'never', imageCache);

      // Should proceed to normal loading (no self-assign)
      expect(mockImageUtils.processImagePaths).toHaveBeenCalled();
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
            hasImage: true,
            color: null,
            icon: null,
            emoji: null,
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
        ['[[other-cover.jpg]]'],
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
          { file: file1, imagePropertyValues: ['img1.png'] },
          { file: file2, imagePropertyValues: ['img2.png'] },
        ],
        'never',
        mockApp,
        imageCache
      );

      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(2);
      expect(imageCache.get(file1)?.images).toBe('image.png');
      expect(imageCache.get(file2)?.images).toBe('image.png');
    });
  });

  describe('image property holding a CSS colour', () => {
    // jsdom has no colour parser, so isCssColor's engine call is stubbed. Every
    // value here is unique to this block: isCssColor memoises at module scope,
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
      values: unknown[],
      showFileImages: 'always' | 'if-unavailable' | 'never' = 'never',
      cache = imageCache
    ) => loadImageForEntry(mockFile, mockApp, values, showFileImages, cache);

    it('resolves to a colour instead of an image', async () => {
      await load(['red']);

      expect(imageCache.get(mockFile)?.color).toBe('red');
      expect(imageCache.get(mockFile)?.images).toBeNull();
      expect(imageCache.get(mockFile)?.hasImage).toBe(false);
      expect(mockImageUtils.processImagePaths).not.toHaveBeenCalled();
    });

    it.each(['always', 'if-unavailable'] as const)(
      'suppresses embed extraction in %s mode',
      async (showFileImages) => {
        mockImageUtils.extractImageEmbeds.mockResolvedValue(['embed.png']);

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

    it('clears a stale colour when the path later resolves to an image', async () => {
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

    it('carries the colour to a caller served from the module cache', async () => {
      await load(['blue']);

      const second = new WeakMap<TFile, ImageOutcome>();
      await load(['blue'], 'never', second);

      expect(second.get(mockFile)?.color).toBe('blue');
    });

    it('carries the colour to a caller sharing the in-flight promise', async () => {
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
      values: unknown[],
      showFileImages: 'always' | 'if-unavailable' | 'never' = 'never'
    ) =>
      loadImageForEntry(mockFile, mockApp, values, showFileImages, imageCache);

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

    // Colour is tested first so a future Lucide addition can never flip an
    // existing card from a swatch to a glyph
    it('lets a colour win over a name that is also an icon', async () => {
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
        mockImageUtils.extractImageEmbeds.mockResolvedValue(['embed.png']);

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

    it('clears a stale icon when the path later resolves to a colour', async () => {
      await load(['mails']);
      expect(imageCache.get(mockFile)?.icon).toBe('lucide-mails');

      imageCache.delete(mockFile);

      await load(['wheat']);

      expect(imageCache.get(mockFile)?.color).toBe('wheat');
      expect(imageCache.get(mockFile)?.icon).toBeNull();
    });

    it('leaves prose as neither icon nor colour', async () => {
      await load(['not an icon at all']);

      expect(imageCache.get(mockFile)?.icon).toBeNull();
      expect(imageCache.get(mockFile)?.color).toBeNull();
      expect(mockImageUtils.processImagePaths).toHaveBeenCalled();
    });
  });

  describe('image property holding an emoji', () => {
    let imageCache: WeakMap<TFile, ImageOutcome>;

    beforeEach(() => {
      imageCache = new WeakMap();
    });

    const load = (
      values: unknown[],
      showFileImages: 'always' | 'if-unavailable' | 'never' = 'never'
    ) =>
      loadImageForEntry(mockFile, mockApp, values, showFileImages, imageCache);

    it('resolves an emoji instead of an image', async () => {
      await load(['🎉']);

      expect(imageCache.get(mockFile)?.emoji).toBe('🎉');
      expect(imageCache.get(mockFile)?.images).toBeNull();
      expect(imageCache.get(mockFile)?.color).toBeNull();
      expect(imageCache.get(mockFile)?.icon).toBeNull();
      expect(imageCache.get(mockFile)?.hasImage).toBe(false);
      expect(mockImageUtils.processImagePaths).not.toHaveBeenCalled();
    });

    // The stored value is the normalised one, so the card renders an emoji
    // heart rather than a monochrome text glyph
    it('records the normalised form of a bare glyph', async () => {
      await load(['❤']);

      expect(imageCache.get(mockFile)?.emoji).toBe('❤️');
    });

    it.each(['always', 'if-unavailable'] as const)(
      'suppresses embed extraction in %s mode',
      async (showFileImages) => {
        mockImageUtils.extractImageEmbeds.mockResolvedValue(['embed.png']);

        await load(['🎉'], showFileImages);

        expect(mockImageUtils.extractImageEmbeds).not.toHaveBeenCalled();
        expect(imageCache.get(mockFile)?.emoji).toBe('🎉');
        expect(imageCache.get(mockFile)?.images).toBeNull();
      }
    );

    it('clears a stale emoji when the path later resolves to an image', async () => {
      await load(['🎉']);
      expect(imageCache.get(mockFile)?.emoji).toBe('🎉');

      imageCache.delete(mockFile);
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['photo.png'],
      });

      await load(['photo.png']);

      expect(imageCache.get(mockFile)?.images).toBe('photo.png');
      expect(imageCache.get(mockFile)?.emoji).toBeNull();
    });

    it('judges a list on its first non-empty entry', async () => {
      await load(['', '🎉', 'photo.png']);

      expect(imageCache.get(mockFile)?.emoji).toBe('🎉');
      expect(imageCache.get(mockFile)?.images).toBeNull();
    });

    it('leaves text mixed with an emoji as neither', async () => {
      await load(['hi 🎉']);

      expect(imageCache.get(mockFile)?.emoji).toBeNull();
      expect(imageCache.get(mockFile)?.icon).toBeNull();
      expect(imageCache.get(mockFile)?.color).toBeNull();
      expect(mockImageUtils.processImagePaths).toHaveBeenCalled();
    });
  });

  describe('loadTextPreviewForEntry', () => {
    it('should skip if the file is already in the cache', async () => {
      const textPreviewCache = new WeakMap<TFile, string>([
        [mockFile, 'cached text preview'],
      ]);

      await loadTextPreviewForEntry(
        mockFile,
        mockApp,
        null,
        true,
        'never',
        textPreviewCache
      );

      expect(mockPreviewUtils.loadNotePreview).not.toHaveBeenCalled();
    });

    it('should load text preview via loadNotePreview for .md files', async () => {
      const textPreviewCache = new WeakMap<TFile, string>();

      await loadTextPreviewForEntry(
        mockFile,
        mockApp,
        'preview property',
        true,
        'never',
        textPreviewCache
      );

      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledWith(
        mockFile,
        mockApp,
        'preview property',
        { showNoteContent: true, omitFirstLine: 'never' },
        undefined,
        undefined
      );
      expect(textPreviewCache.get(mockFile)).toBe('preview text');
    });

    it('should pass optional fileName and titleString parameters', async () => {
      const textPreviewCache = new WeakMap<TFile, string>();

      await loadTextPreviewForEntry(
        mockFile,
        mockApp,
        'preview property',
        true,
        'always',
        textPreviewCache,
        'myFile',
        'My Title'
      );

      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledWith(
        mockFile,
        mockApp,
        'preview property',
        { showNoteContent: true, omitFirstLine: 'always' },
        'myFile',
        'My Title'
      );
    });

    it('should return empty string for non-.md files', async () => {
      const textPreviewCache = new WeakMap<TFile, string>();

      const pdfFile = new TFile();
      pdfFile.path = 'document.pdf';
      pdfFile.extension = 'pdf';

      await loadTextPreviewForEntry(
        pdfFile,
        mockApp,
        null,
        true,
        'never',
        textPreviewCache
      );

      expect(mockPreviewUtils.loadNotePreview).not.toHaveBeenCalled();
      expect(textPreviewCache.get(pdfFile)).toBe('');
    });

    it('should catch errors and store empty string', async () => {
      const textPreviewCache = new WeakMap<TFile, string>();

      mockPreviewUtils.loadNotePreview.mockRejectedValue(
        new Error('Test error')
      );
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      await loadTextPreviewForEntry(
        mockFile,
        mockApp,
        null,
        true,
        'never',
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
        true,
        'never',
        mockApp,
        textPreviewCache
      );

      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(2);
      expect(textPreviewCache.get(file1)).toBe('preview text');
      expect(textPreviewCache.get(file2)).toBe('preview text');
    });

    it('should pass preserveHeadings and preserveNewlines to loadTextPreviewForEntry', async () => {
      const textPreviewCache = new WeakMap<TFile, string>();

      const file1 = new TFile();
      file1.path = 'file1.md';
      file1.extension = 'md';

      await loadTextPreviewsForEntries(
        [{ file: file1, textPreviewData: null }],
        true,
        'never',
        mockApp,
        textPreviewCache,
        true,
        true
      );

      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledWith(
        file1,
        mockApp,
        null,
        {
          showNoteContent: true,
          omitFirstLine: 'never',
          preserveHeadings: true,
          preserveNewlines: true,
        },
        undefined,
        undefined
      );
    });

    // A pool, not fixed batches: one slow load holds up only its own worker, so
    // the 33rd entry starts the moment any of the first 32 settles.
    it('keeps 32 loads in flight and starts the next as soon as any one settles', async () => {
      const settleLoads: Array<(text: string) => void> = [];
      mockPreviewUtils.loadNotePreview.mockImplementation(
        () =>
          new Promise<string>((resolve) => {
            settleLoads.push(resolve);
          })
      );
      const flushMicrotasks = async () => {
        for (let i = 0; i < 10; i++) await Promise.resolve();
      };
      const entries = Array.from({ length: 40 }, (_, i) => {
        const file = new TFile();
        file.path = `pool/${i}.md`;
        file.extension = 'md';
        return { file, textPreviewData: null };
      });
      const textPreviewCache = new WeakMap<TFile, string>();

      const done = loadTextPreviewsForEntries(
        entries,
        true,
        'never',
        mockApp,
        textPreviewCache
      );
      await flushMicrotasks();
      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(32);

      settleLoads[5]('settled');
      await flushMicrotasks();
      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(33);

      mockPreviewUtils.loadNotePreview.mockResolvedValue('settled');
      settleLoads.forEach((settle) => settle('settled'));
      await done;

      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(40);
      for (const { file } of entries) {
        expect(textPreviewCache.get(file)).toBe('settled');
      }
    });

    it('should produce independent cache results for different preserve settings', async () => {
      const file1 = new TFile();
      file1.path = 'file1.md';
      file1.extension = 'md';

      mockPreviewUtils.loadNotePreview
        .mockResolvedValueOnce('plain preview')
        .mockResolvedValueOnce('preserved preview');

      // Load without preserve params
      const cache1 = new WeakMap<TFile, string>();
      await loadTextPreviewsForEntries(
        [{ file: file1, textPreviewData: null }],
        true,
        'never',
        mockApp,
        cache1
      );

      // Load with preserve params (fresh cache, cleared in-flight)
      clearInFlightLoads();
      const cache2 = new WeakMap<TFile, string>();
      await loadTextPreviewsForEntries(
        [{ file: file1, textPreviewData: null }],
        true,
        'never',
        mockApp,
        cache2,
        true,
        true
      );

      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(2);
      expect(cache1.get(file1)).toBe('plain preview');
      expect(cache2.get(file1)).toBe('preserved preview');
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
        ['image.png'],
        'never',
        imageCache1
      );
      const promise2 = loadImageForEntry(
        mockFile,
        mockApp,
        ['image.png'],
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
      mockImageUtils.extractImageEmbeds.mockResolvedValue(['embed.png']);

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
      mockImageUtils.extractImageEmbeds.mockResolvedValue(['embed.png']);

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
        { includeYoutube: true, includeCardLink: false }
      );
      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledWith(
        mockFile,
        mockApp,
        { includeYoutube: false, includeCardLink: true }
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
        mockFile,
        mockApp,
        null,
        true,
        'never',
        textPreviewCache1
      );
      const promise2 = loadTextPreviewForEntry(
        mockFile,
        mockApp,
        null,
        true,
        'never',
        textPreviewCache2
      );

      await Promise.all([promise1, promise2]);

      // loadNotePreview should only be called once (shared Promise)
      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(1);
      // Both caches should have the result
      expect(textPreviewCache1.get(mockFile)).toBe('preview text');
      expect(textPreviewCache2.get(mockFile)).toBe('preview text');
    });

    it('should load independently for different omitFirstLine values', async () => {
      const textPreviewCache1 = new WeakMap<TFile, string>();
      const textPreviewCache2 = new WeakMap<TFile, string>();

      mockPreviewUtils.loadNotePreview
        .mockResolvedValueOnce('full preview')
        .mockResolvedValueOnce('omitted preview');

      // Launch concurrent loads with different omitFirstLine
      const promise1 = loadTextPreviewForEntry(
        mockFile,
        mockApp,
        null,
        true,
        'never',
        textPreviewCache1
      );
      const promise2 = loadTextPreviewForEntry(
        mockFile,
        mockApp,
        null,
        true,
        'always',
        textPreviewCache2
      );

      await Promise.all([promise1, promise2]);

      // loadNotePreview should be called twice (different settings)
      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(2);
      expect(textPreviewCache1.get(mockFile)).toBe('full preview');
      expect(textPreviewCache2.get(mockFile)).toBe('omitted preview');
    });

    it('should load independently for different titleString with ifMatchesTitle', async () => {
      const textPreviewCache1 = new WeakMap<TFile, string>();
      const textPreviewCache2 = new WeakMap<TFile, string>();

      mockPreviewUtils.loadNotePreview
        .mockResolvedValueOnce('preview with title A comparison')
        .mockResolvedValueOnce('preview with title B comparison');

      // Launch concurrent loads with same omitFirstLine="ifMatchesTitle" but different titleStrings
      const promise1 = loadTextPreviewForEntry(
        mockFile,
        mockApp,
        null,
        true,
        'ifMatchesTitle',
        textPreviewCache1,
        'file.md',
        'Title A'
      );
      const promise2 = loadTextPreviewForEntry(
        mockFile,
        mockApp,
        null,
        true,
        'ifMatchesTitle',
        textPreviewCache2,
        'file.md',
        'Title B'
      );

      await Promise.all([promise1, promise2]);

      // loadNotePreview should be called twice (different titleStrings create different cache keys)
      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(2);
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

      mockPreviewUtils.loadNotePreview.mockResolvedValue('shared preview');

      // Launch concurrent loads with same omitFirstLine="ifMatchesTitle" and same titleString
      const promise1 = loadTextPreviewForEntry(
        mockFile,
        mockApp,
        null,
        true,
        'ifMatchesTitle',
        textPreviewCache1,
        'file.md',
        'Same Title'
      );
      const promise2 = loadTextPreviewForEntry(
        mockFile,
        mockApp,
        null,
        true,
        'ifMatchesTitle',
        textPreviewCache2,
        'file.md',
        'Same Title'
      );

      await Promise.all([promise1, promise2]);

      // loadNotePreview should only be called once (same cache key, shared Promise)
      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(1);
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
        ['image.png'],
        'never',
        imageCache1
      );

      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);

      // Second load with fresh caller caches — module cache serves it
      const imageCache2 = new WeakMap<TFile, ImageOutcome>();

      await loadImageForEntry(
        mockFile,
        mockApp,
        ['image.png'],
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
        mockFile,
        mockApp,
        null,
        true,
        'never',
        textPreviewCache1
      );

      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(1);

      // Second load with fresh caller cache — module cache serves it
      const textPreviewCache2 = new WeakMap<TFile, string>();

      await loadTextPreviewForEntry(
        mockFile,
        mockApp,
        null,
        true,
        'never',
        textPreviewCache2
      );

      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(1);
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
        ['image.png'],
        'never',
        imageCache1
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);

      invalidateContentCacheForFile(mockFile);

      const imageCache2 = new WeakMap<TFile, ImageOutcome>();
      await loadImageForEntry(
        mockFile,
        mockApp,
        ['image.png'],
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
        ['image.png'],
        'never',
        imageCache1
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);

      invalidateImageResultsForFile(mockFile);

      const imageCache2 = new WeakMap<TFile, ImageOutcome>();
      await loadImageForEntry(
        mockFile,
        mockApp,
        ['image.png'],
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
      mockImageUtils.resolveInternalImagePaths.mockReturnValue([
        'app://x/Users/me/vault/Utility/pic%20one.jpg?111',
      ]);

      await loadImageForEntry(
        mockFile,
        mockApp,
        ['pic one.jpg'],
        'never',
        new WeakMap()
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);

      invalidateImageResultsReferencing('Utility/pic one.jpg');

      await loadImageForEntry(
        mockFile,
        mockApp,
        ['pic one.jpg'],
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
      mockImageUtils.resolveInternalImagePaths.mockReturnValue([
        'app://x/Users/me/vault/Utility/pic%20one.jpg?111',
      ]);
      let resolveEmbeds!: (urls: string[]) => void;
      mockImageUtils.extractImageEmbeds.mockReturnValueOnce(
        new Promise<string[]>((resolve) => {
          resolveEmbeds = resolve;
        })
      );

      const staleCache = new WeakMap<TFile, ImageOutcome>();
      const pending = loadImageForEntry(
        mockFile,
        mockApp,
        ['pic one.jpg'],
        'always',
        staleCache
      );
      invalidateImageResultsReferencing('Utility/pic one.jpg');
      resolveEmbeds([]);
      await pending;
      // The caller that started it still gets what it awaited
      expect(staleCache.get(mockFile)?.images).toBe(
        'app://x/Users/me/vault/Utility/pic%20one.jpg?111'
      );

      mockImageUtils.resolveInternalImagePaths.mockReturnValue([
        'app://x/Users/me/vault/Utility/pic%20one.jpg?222',
      ]);
      const freshCache = new WeakMap<TFile, ImageOutcome>();
      await loadImageForEntry(
        mockFile,
        mockApp,
        ['pic one.jpg'],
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
      mockImageUtils.resolveInternalImagePaths.mockReturnValue([
        'app://x/Users/me/vault/Utility/pic%20one.jpg?111',
      ]);

      await loadImageForEntry(
        mockFile,
        mockApp,
        ['pic one.jpg'],
        'never',
        new WeakMap()
      );

      invalidateImageResultsReferencing('Utility/other.jpg');

      await loadImageForEntry(
        mockFile,
        mockApp,
        ['pic one.jpg'],
        'never',
        new WeakMap()
      );
      // Second call served from cache — the loader never re-ran
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);
    });

    it('should re-load text preview after invalidateContentCacheForFile', async () => {
      const cache1 = new WeakMap<TFile, string>();
      await loadTextPreviewForEntry(
        mockFile,
        mockApp,
        null,
        true,
        'never',
        cache1
      );
      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(1);

      invalidateContentCacheForFile(mockFile);

      const cache2 = new WeakMap<TFile, string>();
      await loadTextPreviewForEntry(
        mockFile,
        mockApp,
        null,
        true,
        'never',
        cache2
      );
      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(2);
    });

    it('should not evict the cache of a different file under the same prefix', async () => {
      // Load both notes/foo.md and notes/foobar.md into module cache
      const fooFile = new TFile();
      fooFile.path = 'notes/foo.md';
      fooFile.extension = 'md';
      const foobarFile = new TFile();
      foobarFile.path = 'notes/foobar.md';
      foobarFile.extension = 'md';

      mockPreviewUtils.loadNotePreview.mockResolvedValue('foo preview');
      await loadTextPreviewForEntry(
        fooFile,
        mockApp,
        null,
        true,
        'never',
        new WeakMap()
      );

      mockPreviewUtils.loadNotePreview.mockResolvedValue('foobar preview');
      await loadTextPreviewForEntry(
        foobarFile,
        mockApp,
        null,
        true,
        'never',
        new WeakMap()
      );
      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(2);

      // Invalidate only notes/foo.md — must not touch notes/foobar.md
      invalidateContentCacheForFile(fooFile);

      // foo.md should re-load (cache miss)
      mockPreviewUtils.loadNotePreview.mockResolvedValue('foo updated');
      const cache3 = new WeakMap<TFile, string>();
      await loadTextPreviewForEntry(
        fooFile,
        mockApp,
        null,
        true,
        'never',
        cache3
      );
      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(3);

      // foobar.md should still be cached (no re-load)
      const cache4 = new WeakMap<TFile, string>();
      await loadTextPreviewForEntry(
        foobarFile,
        mockApp,
        null,
        true,
        'never',
        cache4
      );
      // Still 3 — foobar served from module cache
      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(3);
    });

    it('should re-load after clearInFlightLoads clears module caches', async () => {
      const imageCache1 = new WeakMap<TFile, ImageOutcome>();
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['image.png'],
      });

      await loadImageForEntry(
        mockFile,
        mockApp,
        ['image.png'],
        'never',
        imageCache1
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);

      clearInFlightLoads();

      const imageCache2 = new WeakMap<TFile, ImageOutcome>();
      await loadImageForEntry(
        mockFile,
        mockApp,
        ['image.png'],
        'never',
        imageCache2
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(2);
    });
  });

  describe('text preview cache key includes the resolved value', () => {
    it('loads the second value when the text preview property changes between loads', async () => {
      const cache1 = new WeakMap<TFile, string>();
      mockPreviewUtils.loadNotePreview
        .mockResolvedValueOnce('first value')
        .mockResolvedValueOnce('second value');

      await loadTextPreviewForEntry(
        mockFile,
        mockApp,
        'first property',
        true,
        'never',
        cache1
      );
      expect(cache1.get(mockFile)).toBe('first value');

      const cache2 = new WeakMap<TFile, string>();
      await loadTextPreviewForEntry(
        mockFile,
        mockApp,
        'second property',
        true,
        'never',
        cache2
      );

      // Under the old key (presence flag only, not the value itself) this second
      // load would find the first load's cached result and never call
      // loadNotePreview again, keeping the first property's text on screen
      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(2);
      expect(cache2.get(mockFile)).toBe('second value');
    });
  });

  describe('module cache write race', () => {
    it('does not let an in-flight load overwrite the cache after invalidation', async () => {
      const cache1 = new WeakMap<TFile, string>();

      let resolveFirst!: (value: string) => void;
      const firstLoad = new Promise<string>((resolve) => {
        resolveFirst = resolve;
      });
      mockPreviewUtils.loadNotePreview.mockReturnValueOnce(firstLoad);

      // Start a load — it suspends on the deferred promise above
      const pending = loadTextPreviewForEntry(
        mockFile,
        mockApp,
        null,
        true,
        'never',
        cache1
      );

      // The note changes while the load above is still in flight
      invalidateContentCacheForFile(mockFile);

      // The in-flight load now settles with its (pre-invalidation) result. The
      // caller that started it still gets that result — only the module cache
      // write is guarded.
      resolveFirst('stale preview');
      await pending;
      expect(cache1.get(mockFile)).toBe('stale preview');

      // A fresh load must not be served the stale result from the module cache
      mockPreviewUtils.loadNotePreview.mockResolvedValueOnce('fresh preview');
      const cache2 = new WeakMap<TFile, string>();
      await loadTextPreviewForEntry(
        mockFile,
        mockApp,
        null,
        true,
        'never',
        cache2
      );

      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(2);
      expect(cache2.get(mockFile)).toBe('fresh preview');
    });
  });
});
