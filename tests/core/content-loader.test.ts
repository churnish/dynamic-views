import { vi } from 'vitest';
import type { Mock } from 'vitest';
import { TFile, App } from 'obsidian';
import {
  loadImageForEntry,
  loadImagesForEntries,
  loadTextPreviewForEntry,
  loadTextPreviewsForEntries,
  clearInFlightLoads,
  invalidateContentCacheForPath,
  invalidateImageResultsReferencing,
} from '../../src/core/content-loader';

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
    it('should skip if path already in cache', async () => {
      const imageCache: Record<string, string | string[]> = {
        'test/file.md': 'cached-image.png',
      };
      const hasImageCache: Record<string, boolean> = { 'test/file.md': true };

      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        [],
        'never',
        imageCache,
        hasImageCache
      );

      expect(mockImageUtils.processImagePaths).not.toHaveBeenCalled();
    });

    it('should store single image as string', async () => {
      const imageCache: Record<string, string | string[]> = {};
      const hasImageCache: Record<string, boolean> = {};

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['https://example.com/image.png'],
      });

      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        ['https://example.com/image.png'],
        'never',
        imageCache,
        hasImageCache
      );

      expect(imageCache['test/file.md']).toBe('https://example.com/image.png');
      expect(hasImageCache['test/file.md']).toBe(true);
    });

    it('should store multiple images as array', async () => {
      const imageCache: Record<string, string | string[]> = {};
      const hasImageCache: Record<string, boolean> = {};

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['img1.png', 'img2.png'],
      });

      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        ['img1.png', 'img2.png'],
        'never',
        imageCache,
        hasImageCache
      );

      expect(imageCache['test/file.md']).toEqual(['img1.png', 'img2.png']);
      expect(hasImageCache['test/file.md']).toBe(true);
    });

    it('should resolve internal image paths', async () => {
      const imageCache: Record<string, string | string[]> = {};
      const hasImageCache: Record<string, boolean> = {};

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: ['assets/image.png'],
        externalUrls: [],
      });
      mockImageUtils.resolveInternalImagePaths.mockReturnValue([
        'app://vault/assets/image.png',
      ]);

      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        ['assets/image.png'],
        'never',
        imageCache,
        hasImageCache
      );

      expect(mockImageUtils.resolveInternalImagePaths).toHaveBeenCalledWith(
        ['assets/image.png'],
        'test/file.md',
        mockApp
      );
      expect(imageCache['test/file.md']).toBe('app://vault/assets/image.png');
      expect(hasImageCache['test/file.md']).toBe(true);
    });

    it('should append embeds when showFileImages is "always"', async () => {
      const imageCache: Record<string, string | string[]> = {};
      const hasImageCache: Record<string, boolean> = {};

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['property.png'],
      });
      mockImageUtils.extractImageEmbeds.mockResolvedValue(['embed.png']);

      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        ['property.png'],
        'always',
        imageCache,
        hasImageCache
      );

      expect(imageCache['test/file.md']).toEqual(['property.png', 'embed.png']);
      expect(mockImageUtils.extractImageEmbeds).toHaveBeenCalledWith(
        mockFile,
        mockApp,
        undefined
      );
    });

    it('should use embeds only when unavailable with showFileImages "if-unavailable"', async () => {
      const imageCache: Record<string, string | string[]> = {};
      const hasImageCache: Record<string, boolean> = {};

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: [],
      });
      mockImageUtils.extractImageEmbeds.mockResolvedValue(['embed.png']);

      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        [],
        'if-unavailable',
        imageCache,
        hasImageCache
      );

      expect(imageCache['test/file.md']).toBe('embed.png');
    });

    it('should not use embeds when property images exist with "if-unavailable"', async () => {
      const imageCache: Record<string, string | string[]> = {};
      const hasImageCache: Record<string, boolean> = {};

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['property.png'],
      });

      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        ['property.png'],
        'if-unavailable',
        imageCache,
        hasImageCache
      );

      expect(mockImageUtils.extractImageEmbeds).not.toHaveBeenCalled();
      expect(imageCache['test/file.md']).toBe('property.png');
    });

    it('should ignore embeds completely when showFileImages is "never"', async () => {
      const imageCache: Record<string, string | string[]> = {};
      const hasImageCache: Record<string, boolean> = {};

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: [],
      });

      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        [],
        'never',
        imageCache,
        hasImageCache
      );

      expect(mockImageUtils.extractImageEmbeds).not.toHaveBeenCalled();
      expect(imageCache['test/file.md']).toBeUndefined();
    });

    it('should catch errors and not throw', async () => {
      const imageCache: Record<string, string | string[]> = {};
      const hasImageCache: Record<string, boolean> = {};

      mockImageUtils.processImagePaths.mockImplementation(() => {
        throw new Error('Test error');
      });
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      await expect(
        loadImageForEntry(
          'test/file.md',
          mockFile,
          mockApp,
          [],
          'never',
          imageCache,
          hasImageCache
        )
      ).resolves.not.toThrow();

      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });

    it('should self-assign image file when showFileImages is not never', async () => {
      const imageCache: Record<string, string | string[]> = {};
      const hasImageCache: Record<string, boolean> = {};

      const imageFile = new TFile();
      imageFile.path = 'photos/sunset.png';
      imageFile.extension = 'png';

      (mockApp.vault as any).getResourcePath = vi
        .fn()
        .mockReturnValue('app://vault/photos/sunset.png');

      await loadImageForEntry(
        'photos/sunset.png',
        imageFile,
        mockApp,
        [],
        'always',
        imageCache,
        hasImageCache
      );

      expect(imageCache['photos/sunset.png']).toBe(
        'app://vault/photos/sunset.png'
      );
      expect(hasImageCache['photos/sunset.png']).toBe(true);
      // Should not proceed to property/embed loading
      expect(mockImageUtils.processImagePaths).not.toHaveBeenCalled();
    });

    it('should not self-assign image file when showFileImages is never', async () => {
      const imageCache: Record<string, string | string[]> = {};
      const hasImageCache: Record<string, boolean> = {};

      const imageFile = new TFile();
      imageFile.path = 'photos/sunset.png';
      imageFile.extension = 'png';

      await loadImageForEntry(
        'photos/sunset.png',
        imageFile,
        mockApp,
        [],
        'never',
        imageCache,
        hasImageCache
      );

      // Should proceed to normal loading (no self-assign)
      expect(mockImageUtils.processImagePaths).toHaveBeenCalled();
    });

    it('should skip self-assign for image file already in cache', async () => {
      const imageCache: Record<string, string | string[]> = {
        'photos/sunset.png': 'pre-existing-url',
      };
      const hasImageCache: Record<string, boolean> = {
        'photos/sunset.png': true,
      };

      const imageFile = new TFile();
      imageFile.path = 'photos/sunset.png';
      imageFile.extension = 'png';

      await loadImageForEntry(
        'photos/sunset.png',
        imageFile,
        mockApp,
        [],
        'always',
        imageCache,
        hasImageCache
      );

      // Should return early from the hasImageCache guard
      expect(imageCache['photos/sunset.png']).toBe('pre-existing-url');
      expect(mockImageUtils.processImagePaths).not.toHaveBeenCalled();
    });

    it('should not self-assign image file when imagePropertyValues are present', async () => {
      const imageCache: Record<string, string | string[]> = {};
      const hasImageCache: Record<string, boolean> = {};

      const imageFile = new TFile();
      imageFile.path = 'photos/sunset.png';
      imageFile.extension = 'png';

      // Property image takes priority over self-image
      await loadImageForEntry(
        'photos/sunset.png',
        imageFile,
        mockApp,
        ['[[other-cover.jpg]]'],
        'always',
        imageCache,
        hasImageCache
      );

      // Should proceed to property loading, not self-assign
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledWith([
        '[[other-cover.jpg]]',
      ]);
    });

    it('should not self-assign for non-image files', async () => {
      const imageCache: Record<string, string | string[]> = {};
      const hasImageCache: Record<string, boolean> = {};

      // .md is not an image extension
      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        [],
        'always',
        imageCache,
        hasImageCache
      );

      // Should proceed to normal loading (no self-assign)
      expect(mockImageUtils.processImagePaths).toHaveBeenCalled();
    });
  });

  describe('loadImagesForEntries', () => {
    it('should process multiple entries in parallel', async () => {
      const imageCache: Record<string, string | string[]> = {};
      const hasImageCache: Record<string, boolean> = {};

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
          { path: 'file1.md', file: file1, imagePropertyValues: ['img1.png'] },
          { path: 'file2.md', file: file2, imagePropertyValues: ['img2.png'] },
        ],
        'never',
        mockApp,
        imageCache,
        hasImageCache
      );

      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(2);
      expect(imageCache['file1.md']).toBe('image.png');
      expect(imageCache['file2.md']).toBe('image.png');
    });
  });

  describe('loadTextPreviewForEntry', () => {
    it('should skip if path already in cache', async () => {
      const textPreviewCache: Record<string, string> = {
        'test/file.md': 'cached text preview',
      };

      await loadTextPreviewForEntry(
        'test/file.md',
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
      const textPreviewCache: Record<string, string> = {};

      await loadTextPreviewForEntry(
        'test/file.md',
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
        { fallbackToContent: true, omitFirstLine: 'never' },
        undefined,
        undefined
      );
      expect(textPreviewCache['test/file.md']).toBe('preview text');
    });

    it('should pass optional fileName and titleString parameters', async () => {
      const textPreviewCache: Record<string, string> = {};

      await loadTextPreviewForEntry(
        'test/file.md',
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
        { fallbackToContent: true, omitFirstLine: 'always' },
        'myFile',
        'My Title'
      );
    });

    it('should return empty string for non-.md files', async () => {
      const textPreviewCache: Record<string, string> = {};

      const pdfFile = new TFile();
      pdfFile.path = 'document.pdf';
      pdfFile.extension = 'pdf';

      await loadTextPreviewForEntry(
        'document.pdf',
        pdfFile,
        mockApp,
        null,
        true,
        'never',
        textPreviewCache
      );

      expect(mockPreviewUtils.loadNotePreview).not.toHaveBeenCalled();
      expect(textPreviewCache['document.pdf']).toBe('');
    });

    it('should catch errors and store empty string', async () => {
      const textPreviewCache: Record<string, string> = {};

      mockPreviewUtils.loadNotePreview.mockRejectedValue(
        new Error('Test error')
      );
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      await loadTextPreviewForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        null,
        true,
        'never',
        textPreviewCache
      );

      expect(textPreviewCache['test/file.md']).toBe('');
      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });
  });

  describe('loadTextPreviewsForEntries', () => {
    it('should process multiple entries in parallel', async () => {
      const textPreviewCache: Record<string, string> = {};

      const file1 = new TFile();
      file1.path = 'file1.md';
      file1.extension = 'md';

      const file2 = new TFile();
      file2.path = 'file2.md';
      file2.extension = 'md';

      await loadTextPreviewsForEntries(
        [
          { path: 'file1.md', file: file1, textPreviewData: 'preview1' },
          { path: 'file2.md', file: file2, textPreviewData: 'preview2' },
        ],
        true,
        'never',
        mockApp,
        textPreviewCache
      );

      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(2);
      expect(textPreviewCache['file1.md']).toBe('preview text');
      expect(textPreviewCache['file2.md']).toBe('preview text');
    });

    it('should pass preserveHeadings and preserveNewlines to loadTextPreviewForEntry', async () => {
      const textPreviewCache: Record<string, string> = {};

      const file1 = new TFile();
      file1.path = 'file1.md';
      file1.extension = 'md';

      await loadTextPreviewsForEntries(
        [{ path: 'file1.md', file: file1, textPreviewData: null }],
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
          fallbackToContent: true,
          omitFirstLine: 'never',
          preserveHeadings: true,
          preserveNewlines: true,
        },
        undefined,
        undefined
      );
    });

    it('should produce independent cache results for different preserve settings', async () => {
      const file1 = new TFile();
      file1.path = 'file1.md';
      file1.extension = 'md';

      mockPreviewUtils.loadNotePreview
        .mockResolvedValueOnce('plain preview')
        .mockResolvedValueOnce('preserved preview');

      // Load without preserve params
      const cache1: Record<string, string> = {};
      await loadTextPreviewsForEntries(
        [{ path: 'file1.md', file: file1, textPreviewData: null }],
        true,
        'never',
        mockApp,
        cache1
      );

      // Load with preserve params (fresh cache, cleared in-flight)
      clearInFlightLoads();
      const cache2: Record<string, string> = {};
      await loadTextPreviewsForEntries(
        [{ path: 'file1.md', file: file1, textPreviewData: null }],
        true,
        'never',
        mockApp,
        cache2,
        true,
        true
      );

      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(2);
      expect(cache1['file1.md']).toBe('plain preview');
      expect(cache2['file1.md']).toBe('preserved preview');
    });
  });

  describe('concurrent Promise sharing', () => {
    it('should share Promise for concurrent image loads with same settings', async () => {
      const imageCache1: Record<string, string | string[]> = {};
      const hasImageCache1: Record<string, boolean> = {};
      const imageCache2: Record<string, string | string[]> = {};
      const hasImageCache2: Record<string, boolean> = {};

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['image.png'],
      });

      // Launch concurrent loads with same path and settings
      const promise1 = loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        ['image.png'],
        'never',
        imageCache1,
        hasImageCache1
      );
      const promise2 = loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        ['image.png'],
        'never',
        imageCache2,
        hasImageCache2
      );

      await Promise.all([promise1, promise2]);

      // processImagePaths should only be called once (shared Promise)
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);
      // Both caches should have the result
      expect(imageCache1['test/file.md']).toBe('image.png');
      expect(imageCache2['test/file.md']).toBe('image.png');
    });

    it('should load independently for different showFileImages values', async () => {
      const imageCache1: Record<string, string | string[]> = {};
      const hasImageCache1: Record<string, boolean> = {};
      const imageCache2: Record<string, string | string[]> = {};
      const hasImageCache2: Record<string, boolean> = {};

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: [],
      });
      mockImageUtils.extractImageEmbeds.mockResolvedValue(['embed.png']);

      // Launch concurrent loads with same path but different showFileImages
      const promise1 = loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        [],
        'never',
        imageCache1,
        hasImageCache1
      );
      const promise2 = loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        [],
        'if-unavailable',
        imageCache2,
        hasImageCache2
      );

      await Promise.all([promise1, promise2]);

      // processImagePaths should be called twice (different settings)
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(2);
      // "never" should have no images
      expect(hasImageCache1['test/file.md']).toBe(false);
      // "if-unavailable" should have embed
      expect(imageCache2['test/file.md']).toBe('embed.png');
    });

    it('should load independently for different embedOptions', async () => {
      const imageCache1: Record<string, string | string[]> = {};
      const hasImageCache1: Record<string, boolean> = {};
      const imageCache2: Record<string, string | string[]> = {};
      const hasImageCache2: Record<string, boolean> = {};

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: [],
      });
      mockImageUtils.extractImageEmbeds.mockResolvedValue(['embed.png']);

      // Launch concurrent loads with different embedOptions
      const promise1 = loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        [],
        'always',
        imageCache1,
        hasImageCache1,
        { includeYoutube: true, includeCardLink: false }
      );
      const promise2 = loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        [],
        'always',
        imageCache2,
        hasImageCache2,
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
      const imageCache: Record<string, string | string[]> = {};
      const hasImageCache: Record<string, boolean> = {};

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

      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        [],
        'always',
        imageCache,
        hasImageCache
      );

      expect(hasImageCache['test/file.md']).toBe(false);
      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });

    it('should share Promise for concurrent text preview loads with same settings', async () => {
      const textPreviewCache1: Record<string, string> = {};
      const textPreviewCache2: Record<string, string> = {};

      // Launch concurrent loads with same path and settings
      const promise1 = loadTextPreviewForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        null,
        true,
        'never',
        textPreviewCache1
      );
      const promise2 = loadTextPreviewForEntry(
        'test/file.md',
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
      expect(textPreviewCache1['test/file.md']).toBe('preview text');
      expect(textPreviewCache2['test/file.md']).toBe('preview text');
    });

    it('should load independently for different omitFirstLine values', async () => {
      const textPreviewCache1: Record<string, string> = {};
      const textPreviewCache2: Record<string, string> = {};

      mockPreviewUtils.loadNotePreview
        .mockResolvedValueOnce('full preview')
        .mockResolvedValueOnce('omitted preview');

      // Launch concurrent loads with different omitFirstLine
      const promise1 = loadTextPreviewForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        null,
        true,
        'never',
        textPreviewCache1
      );
      const promise2 = loadTextPreviewForEntry(
        'test/file.md',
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
      expect(textPreviewCache1['test/file.md']).toBe('full preview');
      expect(textPreviewCache2['test/file.md']).toBe('omitted preview');
    });

    it('should load independently for different titleString with ifMatchesTitle', async () => {
      const textPreviewCache1: Record<string, string> = {};
      const textPreviewCache2: Record<string, string> = {};

      mockPreviewUtils.loadNotePreview
        .mockResolvedValueOnce('preview with title A comparison')
        .mockResolvedValueOnce('preview with title B comparison');

      // Launch concurrent loads with same omitFirstLine="ifMatchesTitle" but different titleStrings
      const promise1 = loadTextPreviewForEntry(
        'test/file.md',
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
        'test/file.md',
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
      expect(textPreviewCache1['test/file.md']).toBe(
        'preview with title A comparison'
      );
      expect(textPreviewCache2['test/file.md']).toBe(
        'preview with title B comparison'
      );
    });

    it('should share Promise when titleString same with ifMatchesTitle', async () => {
      const textPreviewCache1: Record<string, string> = {};
      const textPreviewCache2: Record<string, string> = {};

      mockPreviewUtils.loadNotePreview.mockResolvedValue('shared preview');

      // Launch concurrent loads with same omitFirstLine="ifMatchesTitle" and same titleString
      const promise1 = loadTextPreviewForEntry(
        'test/file.md',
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
        'test/file.md',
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
      expect(textPreviewCache1['test/file.md']).toBe('shared preview');
      expect(textPreviewCache2['test/file.md']).toBe('shared preview');
    });

    it('should serve cached result for sequential loads with same settings', async () => {
      const imageCache1: Record<string, string | string[]> = {};
      const hasImageCache1: Record<string, boolean> = {};

      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['image.png'],
      });

      // First load completes and populates module cache
      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        ['image.png'],
        'never',
        imageCache1,
        hasImageCache1
      );

      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);

      // Second load with fresh caller caches — module cache serves it
      const imageCache2: Record<string, string | string[]> = {};
      const hasImageCache2: Record<string, boolean> = {};

      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        ['image.png'],
        'never',
        imageCache2,
        hasImageCache2
      );

      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);
      expect(imageCache2['test/file.md']).toBe('image.png');
    });

    it('should serve cached result for sequential text preview loads with same settings', async () => {
      const textPreviewCache1: Record<string, string> = {};

      // First load completes and populates module cache
      await loadTextPreviewForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        null,
        true,
        'never',
        textPreviewCache1
      );

      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(1);

      // Second load with fresh caller cache — module cache serves it
      const textPreviewCache2: Record<string, string> = {};

      await loadTextPreviewForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        null,
        true,
        'never',
        textPreviewCache2
      );

      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(1);
      expect(textPreviewCache2['test/file.md']).toBe('preview text');
    });

    it('should re-load after invalidateContentCacheForPath', async () => {
      const imageCache1: Record<string, string | string[]> = {};
      const hasImageCache1: Record<string, boolean> = {};
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['image.png'],
      });

      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        ['image.png'],
        'never',
        imageCache1,
        hasImageCache1
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);

      invalidateContentCacheForPath('test/file.md');

      const imageCache2: Record<string, string | string[]> = {};
      const hasImageCache2: Record<string, boolean> = {};
      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        ['image.png'],
        'never',
        imageCache2,
        hasImageCache2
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
        'test/file.md',
        mockFile,
        mockApp,
        ['pic one.jpg'],
        'never',
        {},
        {}
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);

      invalidateImageResultsReferencing('Utility/pic one.jpg');

      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        ['pic one.jpg'],
        'never',
        {},
        {}
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(2);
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
        'test/file.md',
        mockFile,
        mockApp,
        ['pic one.jpg'],
        'never',
        {},
        {}
      );

      invalidateImageResultsReferencing('Utility/other.jpg');

      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        ['pic one.jpg'],
        'never',
        {},
        {}
      );
      // Second call served from cache — the loader never re-ran
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);
    });

    it('should re-load text preview after invalidateContentCacheForPath', async () => {
      const cache1: Record<string, string> = {};
      await loadTextPreviewForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        null,
        true,
        'never',
        cache1
      );
      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(1);

      invalidateContentCacheForPath('test/file.md');

      const cache2: Record<string, string> = {};
      await loadTextPreviewForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        null,
        true,
        'never',
        cache2
      );
      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(2);
    });

    it('should not evict cache for path with shared prefix', async () => {
      // Load both notes/foo.md and notes/foobar.md into module cache
      const fooFile = new TFile();
      fooFile.path = 'notes/foo.md';
      fooFile.extension = 'md';
      const foobarFile = new TFile();
      foobarFile.path = 'notes/foobar.md';
      foobarFile.extension = 'md';

      mockPreviewUtils.loadNotePreview.mockResolvedValue('foo preview');
      await loadTextPreviewForEntry(
        'notes/foo.md',
        fooFile,
        mockApp,
        null,
        true,
        'never',
        {}
      );

      mockPreviewUtils.loadNotePreview.mockResolvedValue('foobar preview');
      await loadTextPreviewForEntry(
        'notes/foobar.md',
        foobarFile,
        mockApp,
        null,
        true,
        'never',
        {}
      );
      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(2);

      // Invalidate only notes/foo.md — must not touch notes/foobar.md
      invalidateContentCacheForPath('notes/foo.md');

      // foo.md should re-load (cache miss)
      mockPreviewUtils.loadNotePreview.mockResolvedValue('foo updated');
      const cache3: Record<string, string> = {};
      await loadTextPreviewForEntry(
        'notes/foo.md',
        fooFile,
        mockApp,
        null,
        true,
        'never',
        cache3
      );
      expect(mockPreviewUtils.loadNotePreview).toHaveBeenCalledTimes(3);

      // foobar.md should still be cached (no re-load)
      const cache4: Record<string, string> = {};
      await loadTextPreviewForEntry(
        'notes/foobar.md',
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
      const imageCache1: Record<string, string | string[]> = {};
      const hasImageCache1: Record<string, boolean> = {};
      mockImageUtils.processImagePaths.mockReturnValue({
        internalPaths: [],
        externalUrls: ['image.png'],
      });

      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        ['image.png'],
        'never',
        imageCache1,
        hasImageCache1
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(1);

      clearInFlightLoads();

      const imageCache2: Record<string, string | string[]> = {};
      const hasImageCache2: Record<string, boolean> = {};
      await loadImageForEntry(
        'test/file.md',
        mockFile,
        mockApp,
        ['image.png'],
        'never',
        imageCache2,
        hasImageCache2
      );
      expect(mockImageUtils.processImagePaths).toHaveBeenCalledTimes(2);
    });
  });
});
