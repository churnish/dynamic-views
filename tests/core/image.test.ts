import { vi } from 'vitest';
import {
  isClearedImageSrc,
  isExternalUrl,
  getImageDisplayName,
  stripWikilinkSyntax,
  processImagePaths,
  resolveInlineImageSrc,
  resolveInternalImagePaths,
  toInlineImageReference,
} from '../../src/core/image';
import { App, TFile } from 'obsidian';

describe('image', () => {
  describe('isExternalUrl', () => {
    it('should return true for http URLs', () => {
      expect(isExternalUrl('http://example.com/image.png')).toBe(true);
    });

    it('should return true for https URLs', () => {
      expect(isExternalUrl('https://example.com/image.png')).toBe(true);
    });

    it('should be case-insensitive', () => {
      expect(isExternalUrl('HTTP://example.com/image.png')).toBe(true);
      expect(isExternalUrl('HTTPS://example.com/image.png')).toBe(true);
    });

    it('should return false for relative paths', () => {
      expect(isExternalUrl('images/photo.png')).toBe(false);
      expect(isExternalUrl('./images/photo.png')).toBe(false);
      expect(isExternalUrl('../images/photo.png')).toBe(false);
    });

    it('should return false for absolute paths', () => {
      expect(isExternalUrl('/images/photo.png')).toBe(false);
    });

    it('should return false for wikilinks', () => {
      expect(isExternalUrl('[[image.png]]')).toBe(false);
    });

    it('should return false for other protocols', () => {
      expect(isExternalUrl('ftp://example.com/file.png')).toBe(false);
      expect(isExternalUrl('file:///path/to/file.png')).toBe(false);
    });

    it('should return false for Android Capacitor local file URLs', () => {
      expect(
        isExternalUrl(
          'http://localhost/_capacitor_file_/storage/emulated/0/Obsidian/Dev/img.jpg'
        )
      ).toBe(false);
    });
  });

  describe('stripWikilinkSyntax', () => {
    it('should strip basic wikilink syntax', () => {
      expect(stripWikilinkSyntax('[[image.png]]')).toBe('image.png');
    });

    it('should strip embed wikilink syntax', () => {
      expect(stripWikilinkSyntax('![[image.png]]')).toBe('image.png');
    });

    it('should strip wikilink with caption', () => {
      expect(stripWikilinkSyntax('[[image.png|My Caption]]')).toBe('image.png');
    });

    it('should strip embed wikilink with caption', () => {
      expect(stripWikilinkSyntax('![[image.png|Caption]]')).toBe('image.png');
    });

    it('should return unchanged path without wikilink syntax', () => {
      expect(stripWikilinkSyntax('image.png')).toBe('image.png');
      expect(stripWikilinkSyntax('path/to/image.png')).toBe(
        'path/to/image.png'
      );
    });

    it('should trim whitespace from extracted path', () => {
      expect(stripWikilinkSyntax('[[ image.png ]]')).toBe('image.png');
      expect(stripWikilinkSyntax('![[  image.png  |caption]]')).toBe(
        'image.png'
      );
    });

    it('should handle paths with folders', () => {
      expect(stripWikilinkSyntax('[[folder/image.png]]')).toBe(
        'folder/image.png'
      );
    });

    it('should not match partial wikilink syntax', () => {
      expect(stripWikilinkSyntax('[[image.png')).toBe('[[image.png');
      expect(stripWikilinkSyntax('image.png]]')).toBe('image.png]]');
    });

    it('should strip heading fragments', () => {
      expect(stripWikilinkSyntax('[[image.png#heading]]')).toBe('image.png');
      expect(stripWikilinkSyntax('![[photo.jpg#section]]')).toBe('photo.jpg');
    });

    it('should strip block references', () => {
      expect(stripWikilinkSyntax('![[photo.jpg#^block-id]]')).toBe('photo.jpg');
      expect(stripWikilinkSyntax('[[image.png#^abc123]]')).toBe('image.png');
    });

    it('should handle fragment and caption together', () => {
      expect(stripWikilinkSyntax('[[image.png#heading|caption]]')).toBe(
        'image.png'
      );
      expect(stripWikilinkSyntax('![[photo.jpg#^block|alt text]]')).toBe(
        'photo.jpg'
      );
    });

    it('should handle surrounding whitespace', () => {
      expect(stripWikilinkSyntax('  [[image.png]]  ')).toBe('image.png');
      expect(stripWikilinkSyntax('\t![[photo.jpg]]\n')).toBe('photo.jpg');
    });

    it('should return null/undefined as empty string', () => {
      expect(stripWikilinkSyntax(null)).toBe('');
      expect(stripWikilinkSyntax(undefined)).toBe('');
    });

    // As Obsidian's metadata cache, Properties panel and Reading view read it (Obsidian 1.16.0), though native Cards keeps the backslash and draws no cover
    it('should read an escaped pipe as the alias separator, its backslash left out of the path', () => {
      expect(stripWikilinkSyntax('[[image.png\\|100]]')).toBe('image.png');
      expect(stripWikilinkSyntax('![[image.png\\|100]]')).toBe('image.png');
      expect(stripWikilinkSyntax('[[image.png#h\\|cap]]')).toBe('image.png');
      expect(stripWikilinkSyntax('[[image.png\\]]')).toBe('image.png');
    });

    it('should keep a backslash before a fragment, or the second of two before the pipe, which name no image', () => {
      expect(stripWikilinkSyntax('[[image.png\\#h]]')).toBe('image.png\\');
      expect(stripWikilinkSyntax('[[image.png\\\\|100]]')).toBe('image.png\\');
    });

    it('should keep square brackets in the file name', () => {
      expect(stripWikilinkSyntax('![[Image[1355x762].png]]')).toBe(
        'Image[1355x762].png'
      );
      expect(stripWikilinkSyntax('[[Image[1].png|Caption]]')).toBe(
        'Image[1].png'
      );
      expect(stripWikilinkSyntax('[[folder/Image[1].png#heading]]')).toBe(
        'folder/Image[1].png'
      );
    });
  });

  describe('processImagePaths', () => {
    it('should separate internal paths and external URLs', () => {
      const paths = ['image.png', 'https://example.com/image.jpg'];
      const result = processImagePaths(paths);

      expect(result.internalPaths).toEqual(['image.png']);
      expect(result.externalUrls).toEqual(['https://example.com/image.jpg']);
    });

    it('should strip wikilink syntax', () => {
      const paths = ['[[image.png]]', '![[photo.jpg]]'];
      const result = processImagePaths(paths);

      expect(result.internalPaths).toContain('image.png');
      expect(result.internalPaths).toContain('photo.jpg');
    });

    it('should take the path of a wikilink whose alias follows an escaped pipe', () => {
      expect(processImagePaths(['[[cover.png\\|100]]']).internalPaths).toEqual([
        'cover.png',
      ]);
    });

    it('should validate image extensions for internal paths only', () => {
      const paths = ['image.png', 'document.pdf', 'photo.jpg'];
      const result = processImagePaths(paths);

      expect(result.internalPaths).toContain('image.png');
      expect(result.internalPaths).toContain('photo.jpg');
      expect(result.internalPaths).not.toContain('document.pdf');
    });

    it('should pass through external URLs without validation', () => {
      const paths = [
        'https://example.com/valid.png',
        'https://example.com/other.png',
      ];
      const result = processImagePaths(paths);

      // All external URLs pass through - browser handles load/error at render time
      expect(result.externalUrls).toEqual([
        'https://example.com/valid.png',
        'https://example.com/other.png',
      ]);
    });

    it('should skip empty paths', () => {
      const paths = ['', '  ', 'image.png'];
      const result = processImagePaths(paths);

      expect(result.internalPaths).toEqual(['image.png']);
    });

    it('should handle empty array', () => {
      const result = processImagePaths([]);

      expect(result.internalPaths).toEqual([]);
      expect(result.externalUrls).toEqual([]);
    });

    it('should pass through external URLs with query parameters', () => {
      const paths = ['https://example.com/image.png?size=large&v=2'];
      const result = processImagePaths(paths);

      expect(result.externalUrls).toEqual([
        'https://example.com/image.png?size=large&v=2',
      ]);
    });

    it('should pass through external URLs without file extensions', () => {
      const paths = [
        'https://picsum.photos/200',
        'https://api.example.com/image/123',
      ];
      const result = processImagePaths(paths);

      expect(result.externalUrls).toContain('https://picsum.photos/200');
      expect(result.externalUrls).toContain(
        'https://api.example.com/image/123'
      );
    });

    // A page is not an image whether or not it names a video, so it must not load as one and 404
    it('should skip a YouTube page URL that names no video', () => {
      const result = processImagePaths(['https://www.youtube.com/watch?v=']);

      expect(result.externalUrls).toEqual([]);
      expect(result.internalPaths).toEqual([]);
    });

    it('should keep a YouTube thumbnail URL as an image', () => {
      const thumbnail = 'https://img.youtube.com/vi/dQw4w9WgXcQ/0.jpg';

      expect(processImagePaths([thumbnail]).externalUrls).toEqual([thumbnail]);
    });

    it('should accept an .ico path', () => {
      expect(processImagePaths(['favicon.ico']).internalPaths).toEqual([
        'favicon.ico',
      ]);
    });

    // Broken-URL bookkeeping compares these strings against img.src, which the
    // browser normalizes on assignment — so they must already be in that form.
    describe('serializes external URLs the way img.src reads them back', () => {
      it('percent-encodes a space', () => {
        const raw = 'https://example.com/my photo.png';
        const { externalUrls } = processImagePaths([raw]);

        expect(externalUrls).toEqual(['https://example.com/my%20photo.png']);
        const img = document.createElement('img');
        img.src = raw;
        expect(externalUrls[0]).toBe(img.src);
      });

      it('percent-encodes non-ASCII and lowercases the host', () => {
        const raw = 'https://Example.COM/фото.png';
        const { externalUrls } = processImagePaths([raw]);

        expect(externalUrls).toEqual([
          'https://example.com/%D1%84%D0%BE%D1%82%D0%BE.png',
        ]);
        const img = document.createElement('img');
        img.src = raw;
        expect(externalUrls[0]).toBe(img.src);
      });

      it('leaves an already-encoded URL unchanged', () => {
        const { externalUrls } = processImagePaths([
          'https://example.com/my%20photo.png',
        ]);

        expect(externalUrls).toEqual(['https://example.com/my%20photo.png']);
      });

      // img.src reports an unparseable value raw, so the raw string still matches
      it('keeps a URL the parser rejects as written', () => {
        const { externalUrls } = processImagePaths([
          'https://exa mple.com/a.png',
        ]);

        expect(externalUrls).toEqual(['https://exa mple.com/a.png']);
      });
    });
  });

  describe('toInlineImageReference', () => {
    it.each([
      ['a bare path', 'icons/x.png'],
      ['a wikilink', '[[icons/x.png]]'],
      ['an embed with a caption', '![[icons/x.png|cap]]'],
      ['a wikilink with an escaped pipe', '[[icons/x.png\\|100]]'],
    ])('gives the path of %s', (_label, value) => {
      expect(toInlineImageReference(value)).toBe('icons/x.png');
    });

    it('accepts .ico', () => {
      expect(toInlineImageReference('favicon.ico')).toBe('favicon.ico');
    });

    it('gives null for a file without an image extension', () => {
      expect(toInlineImageReference('document.pdf')).toBeNull();
    });

    it('gives an https URL in its serialized form', () => {
      expect(toInlineImageReference('https://Example.COM/my icon.png')).toBe(
        'https://example.com/my%20icon.png'
      );
    });

    it('gives null for a YouTube page URL', () => {
      expect(
        toInlineImageReference('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
      ).toBeNull();
    });

    it('gives null for empty input', () => {
      expect(toInlineImageReference('')).toBeNull();
      expect(toInlineImageReference('   ')).toBeNull();
    });
  });

  describe('resolveInlineImageSrc', () => {
    let mockApp: App;

    beforeEach(() => {
      mockApp = new App();
    });

    it('gives the resource path of a resolved link', () => {
      mockApp.metadataCache.getFirstLinkpathDest = vi
        .fn()
        .mockReturnValue({ extension: 'ico' });
      mockApp.vault.getResourcePath = vi
        .fn()
        .mockReturnValue('app://local/favicon.ico?1');

      expect(resolveInlineImageSrc('favicon.ico', 'note.md', mockApp)).toBe(
        'app://local/favicon.ico?1'
      );
      expect(mockApp.metadataCache.getFirstLinkpathDest).toHaveBeenCalledWith(
        'favicon.ico',
        'note.md'
      );
    });

    it('gives null for a link that names no file', () => {
      mockApp.metadataCache.getFirstLinkpathDest = vi
        .fn()
        .mockReturnValue(null);

      expect(resolveInlineImageSrc('late.png', 'note.md', mockApp)).toBeNull();
    });

    it('passes a URL through without touching the vault', () => {
      mockApp.metadataCache.getFirstLinkpathDest = vi.fn();
      const url = 'https://example.com/favicon.ico';

      expect(resolveInlineImageSrc(url, 'note.md', mockApp)).toBe(url);
      expect(mockApp.metadataCache.getFirstLinkpathDest).not.toHaveBeenCalled();
    });
  });

  describe('isClearedImageSrc', () => {
    it('reads an img with no src as cleared', () => {
      expect(isClearedImageSrc(document.createElement('img'))).toBe(true);
    });

    // An empty src resolves against the document, so the getter reports the
    // page's own URL — the form the error after a clear carries
    it('reads an img whose src was set to empty as cleared', () => {
      const img = document.createElement('img');
      img.src = 'https://example.com/a.png';
      img.src = '';

      expect(img.src).toBe(window.location.href);
      expect(isClearedImageSrc(img)).toBe(true);
    });

    // A popout's about:blank document takes its opener's base URL, so a cleared img there reads a URL that is not the page's own
    it('reads a cleared img as cleared when its base URL is not the page URL, as in a popout', () => {
      const base = document.createElement('base');
      base.href = 'https://example.org/index.html';
      document.head.appendChild(base);
      try {
        const img = document.createElement('img');
        img.src = 'https://example.com/a.png';
        img.src = '';

        expect(img.src).not.toBe(window.location.href);
        expect(isClearedImageSrc(img)).toBe(true);
      } finally {
        base.remove();
      }
    });

    it('does not read an img with a real src as cleared', () => {
      const img = document.createElement('img');
      img.src = 'https://example.com/a.png';

      expect(isClearedImageSrc(img)).toBe(false);
    });
  });

  describe('resolveInternalImagePaths', () => {
    let mockApp: App;

    beforeEach(() => {
      mockApp = new App();
    });

    it('should resolve internal image paths to resource URLs', () => {
      const mockFile = { extension: 'png' } as TFile;
      mockApp.metadataCache.getFirstLinkpathDest = vi
        .fn()
        .mockReturnValue(mockFile);
      mockApp.vault.getResourcePath = vi
        .fn()
        .mockReturnValue('app://local/image.png');

      const { urls } = resolveInternalImagePaths(
        ['image.png'],
        'note.md',
        mockApp
      );

      expect(urls).toEqual(['app://local/image.png']);
      expect(mockApp.metadataCache.getFirstLinkpathDest).toHaveBeenCalledWith(
        'image.png',
        'note.md'
      );
    });

    it('should filter out non-image files', () => {
      const mockFile = { extension: 'pdf' } as TFile;
      mockApp.metadataCache.getFirstLinkpathDest = vi
        .fn()
        .mockReturnValue(mockFile);

      const { urls } = resolveInternalImagePaths(
        ['document.pdf'],
        'note.md',
        mockApp
      );

      expect(urls).toEqual([]);
    });

    it('should skip files that cannot be found', () => {
      mockApp.metadataCache.getFirstLinkpathDest = vi
        .fn()
        .mockReturnValue(null);

      const { urls } = resolveInternalImagePaths(
        ['missing.png'],
        'note.md',
        mockApp
      );

      expect(urls).toEqual([]);
    });

    // An image that does not exist yet resolves to no URL, so its link path is the only trace it leaves
    it('should report each path that resolves to no file', () => {
      mockApp.metadataCache.getFirstLinkpathDest = vi.fn((path: string) =>
        path === 'document.pdf' ? ({ extension: 'pdf' } as TFile) : null
      );
      const { unresolvedLinkPaths } = resolveInternalImagePaths(
        ['missing.png', 'document.pdf'],
        'note.md',
        mockApp
      );

      // A path that resolves to a file that is not an image names no missing file
      expect(unresolvedLinkPaths).toEqual(['missing.png']);
    });

    it('should handle multiple paths', () => {
      const mockFile1 = { extension: 'png' } as TFile;
      const mockFile2 = { extension: 'jpg' } as TFile;

      mockApp.metadataCache.getFirstLinkpathDest = vi
        .fn()
        .mockReturnValueOnce(mockFile1)
        .mockReturnValueOnce(mockFile2);

      mockApp.vault.getResourcePath = vi
        .fn()
        .mockReturnValueOnce('app://local/image1.png')
        .mockReturnValueOnce('app://local/image2.jpg');

      const { urls } = resolveInternalImagePaths(
        ['image1.png', 'image2.jpg'],
        'note.md',
        mockApp
      );

      expect(urls).toEqual([
        'app://local/image1.png',
        'app://local/image2.jpg',
      ]);
    });

    it('should accept all valid image extensions', () => {
      const extensions = [
        'avif',
        'bmp',
        'gif',
        'jpeg',
        'jpg',
        'png',
        'svg',
        'webp',
      ];

      extensions.forEach((ext) => {
        const mockFile = { extension: ext } as TFile;
        mockApp.metadataCache.getFirstLinkpathDest = vi
          .fn()
          .mockReturnValue(mockFile);
        mockApp.vault.getResourcePath = vi
          .fn()
          .mockReturnValue(`app://local/image.${ext}`);

        const { urls } = resolveInternalImagePaths(
          [`image.${ext}`],
          'note.md',
          mockApp
        );

        expect(urls).toHaveLength(1);
      });
    });
  });

  describe('getImageDisplayName', () => {
    it('should return the basename of a vault resource URL', () => {
      expect(
        getImageDisplayName('app://abc123/Users/me/vault/Assets/photo.png')
      ).toBe('photo.png');
    });

    it('should ignore the query string appended to vault resource URLs', () => {
      expect(
        getImageDisplayName('app://abc123/vault/photo.png?1712345678')
      ).toBe('photo.png');
    });

    it('should return the basename of an external URL', () => {
      expect(getImageDisplayName('https://example.com/a/b/cover.jpg')).toBe(
        'cover.jpg'
      );
    });

    it('should ignore the query string on an external URL', () => {
      expect(
        getImageDisplayName('https://example.com/cover.jpg?w=800&h=600')
      ).toBe('cover.jpg');
    });

    it('should decode percent-encoded file names', () => {
      expect(getImageDisplayName('app://abc123/vault/my%20photo%202.png')).toBe(
        'my photo 2.png'
      );
    });

    it('should return empty string for data URIs', () => {
      expect(getImageDisplayName('data:image/png;base64,iVBORw0KGgo=')).toBe(
        ''
      );
    });

    it('should return empty string for input that does not parse as a URL', () => {
      expect(getImageDisplayName('not-a-url')).toBe('');
    });

    it('should return empty string for empty input', () => {
      expect(getImageDisplayName('')).toBe('');
    });
  });
});
