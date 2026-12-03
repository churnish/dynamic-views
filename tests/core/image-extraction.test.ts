import { vi } from 'vitest';
import { extractImageEmbeds } from '../../src/core/image-extraction';
import { App, TFile } from 'obsidian';
import { youtubeThumbnailUrl } from '../helpers/thumbnail-urls';
import { flushMicrotasks } from '../helpers/async';
import { LOAD_SLICE_MS } from '../../src/utils/load-slice';

/** The extracted URLs alone — all most cases here assert on. The extraction starts on the call, as a direct call's does. */
async function extractUrls(
  ...args: Parameters<typeof extractImageEmbeds>
): Promise<string[]> {
  return (await extractImageEmbeds(...args)).urls;
}

/** Every instance of the mock `Image` from `tests/setup.ts` built since a case reset it — extraction must build none. */
const mockImages = (): unknown[] => (global as any).__imageInstances;

describe('image-extraction', () => {
  describe('extractImageEmbeds', () => {
    let mockApp: App;
    let mockFile: TFile;

    beforeEach(() => {
      mockApp = new App();
      mockFile = { path: 'note.md', extension: 'md' } as TFile;
      mockApp.vault.cachedRead = vi.fn().mockResolvedValue('');
    });

    // Warm reads resolve together without leaving the microtask queue, so extracting each as it resolves ran a view's whole pass as one long task
    it('extracts from reads that resolve together only as far as the load slice, leaving the rest to a later task', async () => {
      // Ends the run earlier tests started, so this one starts its own
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      let clock = 0;
      // Each clock read lands half a slice later, as if an extraction ran since the one before
      const nowSpy = vi
        .spyOn(performance, 'now')
        .mockImplementation(() => (clock += LOAD_SLICE_MS / 2));
      const settled: number[] = [];

      try {
        const loads = Array.from({ length: 4 }, (_, i) =>
          extractImageEmbeds(
            { path: `slice/${i}.md`, extension: 'md' } as TFile,
            mockApp
          ).then((result) => {
            settled.push(i);
            return result;
          })
        );
        await flushMicrotasks();
        expect(mockApp.vault.cachedRead).toHaveBeenCalledTimes(4);
        expect(settled).toHaveLength(2);

        await Promise.all(loads);
        expect(settled).toHaveLength(4);
      } finally {
        nowSpy.mockRestore();
      }
    });

    it('should return empty array for empty file', async () => {
      mockApp.vault.cachedRead = vi.fn().mockResolvedValue('');

      const result = await extractUrls(mockFile, mockApp);

      expect(result).toEqual([]);
    });

    it('should extract wikilink embeds', async () => {
      const mockImageFile = { extension: 'png' } as TFile;
      mockApp.vault.cachedRead = vi
        .fn()
        .mockResolvedValue('Some text\n![[image.png]]\nMore text');
      mockApp.metadataCache.getFirstLinkpathDest = vi
        .fn()
        .mockReturnValue(mockImageFile);
      mockApp.vault.getResourcePath = vi
        .fn()
        .mockReturnValue('app://local/image.png');

      const result = await extractUrls(mockFile, mockApp);

      expect(result).toContain('app://local/image.png');
    });

    it('should skip cardlink images when disabled', async () => {
      mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`
\`\`\`cardlink
url: https://example.com
image: https://example.com/cover.png
\`\`\`
      `);

      const result = await extractUrls(mockFile, mockApp, {
        includeCardLink: false,
      });

      expect(result).toEqual([]);
    });

    describe('code syntax exclusions', () => {
      // Every link resolves to an image of its own, so an embed wrongly kept fills a slot instead of landing in `unresolvedLinkPaths` or deduplicating into another
      beforeEach(() => {
        mockApp.metadataCache.getFirstLinkpathDest = vi.fn((path: string) => ({
          extension: 'jpg',
          path,
        })) as any;
        mockApp.vault.getResourcePath = vi.fn(
          (file: TFile) => `app://local/${file.path}`
        );
      });

      it('should skip embeds in inline code (single backticks)', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('`![[image_1.jpg]]`');

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual([]);
      });

      it('should skip embeds in fenced code block (3 backticks)', async () => {
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`
\`\`\`
![[image_2.jpg]]
\`\`\`
        `);

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual([]);
      });

      it('should skip embeds in fenced code block (4 backticks)', async () => {
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`
\`\`\`\`
![[image_3.jpg]]
\`\`\`\`
        `);

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual([]);
      });

      it('should skip embeds in fenced code block with language', async () => {
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`
\`\`\`markdown
![[image_4.jpg]]
\`\`\`
        `);

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual([]);
      });

      it('should skip embeds in fenced code block (3 tildes)', async () => {
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`
~~~
![[image_5.jpg]]
~~~
        `);

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual([]);
      });

      it('should skip embeds in fenced code block (4 tildes)', async () => {
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`
~~~~
![[image_6.jpg]]
~~~~
        `);

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual([]);
      });

      it('should skip embeds in indented code block (tab)', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('\t![[image_7.jpg]]');

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual([]);
      });

      it('should skip embeds in indented code block (4 spaces)', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('    ![[image_8.jpg]]');

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual([]);
      });

      it('should skip Markdown images in inline code', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('`![alt](https://example.com/image_9.png)`');

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual([]);
      });

      it('should skip Markdown images in fenced block', async () => {
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`
\`\`\`
![alt](https://example.com/image_10.png)
\`\`\`
        `);

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual([]);
      });

      it('should NOT treat single backticks on separate lines as code', async () => {
        const mockImageFile = { extension: 'jpg' } as TFile;
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`
\`

![[valid_image.jpg]]

\`
        `);
        mockApp.metadataCache.getFirstLinkpathDest = vi
          .fn()
          .mockReturnValue(mockImageFile);
        mockApp.vault.getResourcePath = vi
          .fn()
          .mockReturnValue('app://local/valid_image.jpg');

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toContain('app://local/valid_image.jpg');
      });

      it('should only extract non-code-wrapped image from mixed content', async () => {
        // Each indented embed follows a blank line: indented code cannot interrupt a paragraph
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`
\`![[image_1.jpg]]\`

\`\`\`
![[image_2.jpg]]
\`\`\`

~~~
![[image_5.jpg]]
~~~

\t![[image_7.jpg]]

    ![[image_8.jpg]]

![[image_87.jpg]]
        `);

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual(['app://local/image_87.jpg']);
      });

      it('should NOT skip indented embed without preceding blank line', async () => {
        const mockImageFile = { extension: 'jpg' } as TFile;
        // Indented code cannot interrupt a paragraph, so this embed is indented paragraph text
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`Some text
    ![[image.jpg]]`);
        mockApp.metadataCache.getFirstLinkpathDest = vi
          .fn()
          .mockReturnValue(mockImageFile);
        mockApp.vault.getResourcePath = vi
          .fn()
          .mockReturnValue('app://local/image.jpg');

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toContain('app://local/image.jpg');
      });

      it('should skip indented embed WITH preceding blank line', async () => {
        // After a blank line the paragraph has ended, so this is indented code
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`Some text

    ![[image.jpg]]`);

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual([]);
      });

      it('should handle nested fenced blocks (4 backticks containing 3)', async () => {
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`
\`\`\`\`
\`\`\`
![[nested.jpg]]
\`\`\`
\`\`\`\`

![[valid.jpg]]
        `);

        const result = await extractUrls(mockFile, mockApp);

        // Only valid.jpg should be extracted, nested.jpg is inside outer block
        expect(result).toEqual(['app://local/valid.jpg']);
      });

      it('should skip embeds in fenced block with complex info string', async () => {
        // An info string may hold any characters except, for a backtick fence, a backtick
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`
\`\`\`python {.class title="example"}
![[image.jpg]]
\`\`\`
        `);

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual([]);
      });

      it('should extract cardlink image from block with complex info string', async () => {
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`
\`\`\`cardlink {.some-class}
url: https://example.com
image: https://example.com/cover.png
\`\`\`
        `);

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toContain('https://example.com/cover.png');
      });

      it('should not extract embeds after an unclosed fence', async () => {
        // An unclosed fence hides everything after it
        const mockImageFile = { extension: 'jpg' } as TFile;
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`
\`\`\`
![[image.jpg]]`);
        mockApp.metadataCache.getFirstLinkpathDest = vi
          .fn()
          .mockReturnValue(mockImageFile);
        mockApp.vault.getResourcePath = vi
          .fn()
          .mockReturnValue('app://local/image.jpg');

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual([]);
      });

      it('should close a fence with a longer closer', async () => {
        // A closer run at least as long as the opener's closes it
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`
\`\`\`
![[inside.jpg]]
\`\`\`\`

![[outside.jpg]]
        `);
        // A URL per file, so the assertion can tell both embeds from one
        mockApp.metadataCache.getFirstLinkpathDest = vi.fn((path: string) => ({
          extension: 'jpg',
          path,
        })) as any;
        mockApp.vault.getResourcePath = vi.fn(
          (file: TFile) => `app://local/${file.path}`
        );

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual(['app://local/outside.jpg']);
      });

      it('should NOT close fence when closing line has trailing content', async () => {
        // Per CommonMark, closing fences must have no content after fence chars
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`
\`\`\`
![[inside.jpg]]
\`\`\`python
![[outside.jpg]]
\`\`\`
        `);

        const result = await extractUrls(mockFile, mockApp);

        // Both embeds inside the block (first "closing" fence has content, doesn't close)
        // Only the final ``` properly closes, so all embeds are inside code
        expect(result).toEqual([]);
      });

      it('should extract embed at position 0 (start of file)', async () => {
        const mockImageFile = { extension: 'jpg' } as TFile;
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue('![[image.jpg]]');
        mockApp.metadataCache.getFirstLinkpathDest = vi
          .fn()
          .mockReturnValue(mockImageFile);
        mockApp.vault.getResourcePath = vi
          .fn()
          .mockReturnValue('app://local/image.jpg');

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toContain('app://local/image.jpg');
      });

      it('should handle frontmatter without closing delimiter', async () => {
        const mockImageFile = { extension: 'jpg' } as TFile;
        // Malformed frontmatter (no closing ---) - content should still be parsed
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`---
key: value
![[image.jpg]]`);
        mockApp.metadataCache.getFirstLinkpathDest = vi
          .fn()
          .mockReturnValue(mockImageFile);
        mockApp.vault.getResourcePath = vi
          .fn()
          .mockReturnValue('app://local/image.jpg');

        const result = await extractUrls(mockFile, mockApp);

        // Embed should be extracted since frontmatter is malformed
        expect(result).toContain('app://local/image.jpg');
      });
    });

    // Obsidian hides comment contents in Reading view, so embeds inside them
    // are not note images (#379). Verified against Obsidian's own renderer.
    describe('comment exclusions', () => {
      beforeEach(() => {
        mockApp.metadataCache.getFirstLinkpathDest = vi
          .fn()
          .mockReturnValue({ extension: 'jpg' });
        mockApp.vault.getResourcePath = vi
          .fn()
          .mockReturnValue('app://local/image.jpg');
      });

      it('should skip embeds in a block Obsidian comment', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('Text\n%%\n![[image.jpg]]\n%%\nMore');

        expect(await extractUrls(mockFile, mockApp)).toEqual([]);
      });

      it('should skip embeds in an inline Obsidian comment', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('Text %%![[image.jpg]]%% more');

        expect(await extractUrls(mockFile, mockApp)).toEqual([]);
      });

      it('should skip embeds in an HTML comment', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('Text\n<!-- ![[image.jpg]] -->\nMore');

        expect(await extractUrls(mockFile, mockApp)).toEqual([]);
      });

      it('should skip Markdown images in an HTML comment', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('<!-- ![alt](https://example.org/a.png) -->');

        expect(await extractUrls(mockFile, mockApp)).toEqual([]);
      });

      it('should skip embeds after an unclosed Obsidian comment', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('Text\n%%\n![[image.jpg]]\nno closing delimiter');

        expect(await extractUrls(mockFile, mockApp)).toEqual([]);
      });

      it('should skip embeds after an unclosed HTML comment', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue(
            'Text\n<!--\n![[image.jpg]]\nno closing delimiter'
          );

        expect(await extractUrls(mockFile, mockApp)).toEqual([]);
      });

      // The rest of the line after a `<!--` block's closer is raw HTML, where Reading view renders no embed
      it.each([
        '<!-- a --> ![[image.jpg]] t',
        '<!--\nx\n--> ![[image.jpg]]',
        '<pre>x</pre> ![[image.jpg]]',
      ])(
        'should skip an embed after a raw HTML block closer in %j',
        async (text) => {
          mockApp.vault.cachedRead = vi.fn().mockResolvedValue(text);

          expect(await extractUrls(mockFile, mockApp)).toEqual([]);
        }
      );

      it('should still extract embeds outside a comment', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('%%hidden%%\n![[image.jpg]]');

        expect(await extractUrls(mockFile, mockApp)).toContain(
          'app://local/image.jpg'
        );
      });

      it('should not treat a comment delimiter inside code as a comment', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('`%%`\n![[image.jpg]]');

        expect(await extractUrls(mockFile, mockApp)).toContain(
          'app://local/image.jpg'
        );
      });

      it('should not treat a delimiter inside a cardlink block as a comment', async () => {
        // Cardlink blocks are exempt from code detection so their image field is
        // parsed — a delimiter in one must still be literal, or it opens a
        // comment that never closes and hides every later image
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`\`\`\`cardlink
url: https://example.com
image: https://example.com/cover.png
description: Save 50%% now
\`\`\`

![[image.jpg]]`);

        expect(await extractUrls(mockFile, mockApp)).toContain(
          'app://local/image.jpg'
        );
      });

      it('should not treat an HTML delimiter inside a cardlink block as a comment', async () => {
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`\`\`\`cardlink
url: https://example.com
description: a <!-- b
\`\`\`

![[image.jpg]]`);

        expect(await extractUrls(mockFile, mockApp)).toContain(
          'app://local/image.jpg'
        );
      });

      it('should not treat a delimiter inside a plain fenced block as a comment', async () => {
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`\`\`\`
%%
\`\`\`

![[image.jpg]]`);

        expect(await extractUrls(mockFile, mockApp)).toContain(
          'app://local/image.jpg'
        );
      });

      // The block scan opens no fence inside a block comment, so the cardlink's image is never read
      it('should open no cardlink block inside a block comment', async () => {
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`%%
\`\`\`cardlink
url: https://example.com
image: https://example.com/cover.png
\`\`\`
%%`);

        expect(await extractUrls(mockFile, mockApp)).toEqual([]);
      });
    });

    // A YouTube embed is the first rung of the ladder the card's width selects, written at once: the element that shows it checks the rung, so extraction waits on no network
    describe('YouTube thumbnails', () => {
      const VIDEO_A = 'AAAAAAAAAAA';
      const VIDEO_B = 'BBBBBBBBBBB';

      beforeEach(() => {
        (global as any).__imageInstances = [];
        (global as any).__lastImage = null;
      });

      it('fills each slot with the ladder’s first rung, in document order, creating no Image', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue(
            `![](https://www.youtube.com/watch?v=${VIDEO_A})\n\n![](https://youtu.be/${VIDEO_B})`
          );

        expect(await extractUrls(mockFile, mockApp)).toEqual([
          youtubeThumbnailUrl(VIDEO_A),
          youtubeThumbnailUrl(VIDEO_B),
        ]);
        expect(mockImages()).toEqual([]);
      });

      it('starts at the rung the target width selects', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue(`![](https://www.youtube.com/watch?v=${VIDEO_A})`);

        expect(
          await extractUrls(mockFile, mockApp, { youtubeTargetWidth: 384 })
        ).toEqual([youtubeThumbnailUrl(VIDEO_A, 'hqdefault')]);
      });

      it('gives a YouTube embed no slot when YouTube is disabled', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue(`![](https://www.youtube.com/watch?v=${VIDEO_A})`);

        expect(
          await extractUrls(mockFile, mockApp, { includeYoutube: false })
        ).toEqual([]);
        expect(mockImages()).toEqual([]);
      });

      it('leaves a non-YouTube external image as written', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('![](https://example.org/a.png)');

        expect(await extractUrls(mockFile, mockApp)).toEqual([
          'https://example.org/a.png',
        ]);
      });

      // Neither a video nor an image, so it must not hold a slot a real image could fill
      it('should give a YouTube page that names no video no slot', async () => {
        mockApp.metadataCache.getFirstLinkpathDest = vi
          .fn()
          .mockReturnValue({ extension: 'png' });
        mockApp.vault.getResourcePath = vi
          .fn()
          .mockReturnValue('app://local/one.png');
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue(
            '![](https://www.youtube.com/watch?v=)\n![[one.png]]'
          );

        expect(await extractUrls(mockFile, mockApp, undefined, 1)).toEqual([
          'app://local/one.png',
        ]);
      });

      // getYouTubeVideoId returns whatever text the URL carries, whose thumbnail answers the stand-in and could never be recognized as a rung to step down from
      it.each([
        ['a short link with a second path segment', 'https://youtu.be/abc/def'],
        [
          'a watch link whose v carries a second query',
          `https://www.youtube.com/watch?v=${VIDEO_A}?t=10`,
        ],
      ])('gives %s no slot', async (_, url) => {
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`![](${url})`);

        expect(await extractUrls(mockFile, mockApp)).toEqual([]);
      });
    });

    // Every image past the cap is kept, so a slot whose picture fails at runtime takes the next one the note holds
    describe('reserve', () => {
      /** Every internal link resolves to a PNG of its own name. */
      const resolveLinksAsImages = () => {
        mockApp.metadataCache.getFirstLinkpathDest = vi.fn((path: string) => ({
          extension: 'png',
          path,
        })) as any;
        mockApp.vault.getResourcePath = vi.fn(
          (file: TFile) => `app://local/${file.path}`
        );
      };

      it('holds every image past the slots, in document order and uncapped', async () => {
        resolveLinksAsImages();
        const names = Array.from({ length: 25 }, (_, i) => `img-${i}.png`);
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue(names.map((name) => `![[${name}]]`).join('\n'));

        const { urls, reserve } = await extractImageEmbeds(
          mockFile,
          mockApp,
          undefined,
          3
        );

        expect(urls).toEqual(names.slice(0, 3).map((n) => `app://local/${n}`));
        expect(reserve).toEqual(names.slice(3).map((n) => `app://local/${n}`));
      });

      it('is empty when the slots hold every image', async () => {
        resolveLinksAsImages();
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue('![[one.png]]');

        expect((await extractImageEmbeds(mockFile, mockApp)).reserve).toEqual(
          []
        );
      });

      // An image created later could only reach the reserve, which no event needs to follow
      it('reports no unresolved link past the last slot', async () => {
        mockApp.metadataCache.getFirstLinkpathDest = vi.fn((path: string) =>
          path.startsWith('present')
            ? ({ extension: 'png', path } as TFile)
            : null
        );
        mockApp.vault.getResourcePath = vi.fn(
          (file: TFile) => `app://local/${file.path}`
        );
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue(
            '![[before.png]]\n![[present.png]]\n![[after.png]]\n![[present-2.png]]'
          );

        const { urls, reserve, unresolvedLinkPaths } = await extractImageEmbeds(
          mockFile,
          mockApp,
          undefined,
          1
        );

        expect(urls).toEqual(['app://local/present.png']);
        expect(reserve).toEqual(['app://local/present-2.png']);
        expect(unresolvedLinkPaths).toEqual(['before.png']);
      });
    });

    // Two paths to one picture take one slot, so the next picture takes the other instead of the renderer's own dedup showing one fewer
    describe('deduplication by URL', () => {
      it('gives two URL forms of one video one slot', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue(
            '![](https://youtu.be/AAAAAAAAAAA)\n![](https://www.youtube.com/watch?v=AAAAAAAAAAA)\n![](https://example.org/b.png)'
          );

        expect(await extractUrls(mockFile, mockApp)).toEqual([
          youtubeThumbnailUrl('AAAAAAAAAAA'),
          'https://example.org/b.png',
        ]);
      });

      it('gives a wikilink and a Markdown embed of one file one slot', async () => {
        mockApp.metadataCache.getFirstLinkpathDest = vi.fn((path: string) => ({
          extension: 'png',
          path: path === 'a.png' ? 'a.png' : path,
        })) as any;
        mockApp.vault.getResourcePath = vi.fn(
          (file: TFile) => `app://local/${file.path}`
        );
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('![[a.png]]\n![](a.png)\n![[b.png]]');

        expect(await extractUrls(mockFile, mockApp, undefined, 2)).toEqual([
          'app://local/a.png',
          'app://local/b.png',
        ]);
      });

      it('skips an embed repeating one of the caller’s own images, in the slots and the reserve', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue(
            '![](https://example.org/a.png)\n![](https://example.org/b.png)\n![](https://example.org/c.png)\n![](https://example.org/a.png?x)'
          );

        const { urls, reserve } = await extractImageEmbeds(
          mockFile,
          mockApp,
          undefined,
          1,
          ['https://example.org/a.png', 'https://example.org/c.png']
        );

        expect(urls).toEqual(['https://example.org/b.png']);
        expect(reserve).toEqual(['https://example.org/a.png?x']);
      });
    });

    // Broken-URL bookkeeping compares these against img.src, which the browser
    // normalizes on assignment — so a URL extracted from a note body must be
    // serialized the same way processImagePaths already serializes properties (image.ts)
    describe('external URL normalization', () => {
      it('percent-encodes a space', async () => {
        const raw = 'https://example.com/my photo.png';
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`![](<${raw}>)`);

        const result = await extractUrls(mockFile, mockApp);

        const img = document.createElement('img');
        img.src = raw;
        expect(result).toEqual([img.src]);
      });

      it('percent-encodes non-ASCII characters', async () => {
        const raw = 'https://example.com/фото.png';
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`![](${raw})`);

        const result = await extractUrls(mockFile, mockApp);

        const img = document.createElement('img');
        img.src = raw;
        expect(result).toEqual([img.src]);
      });

      it('lowercases an uppercase host', async () => {
        const raw = 'https://EXAMPLE.com/photo.png';
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`![](${raw})`);

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual(['https://example.com/photo.png']);
      });

      // img.src reports an unparseable value raw, so the raw string still matches
      it('keeps a URL the parser rejects as written', async () => {
        const raw = 'https://exa mple.com/a.png';
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`![](<${raw}>)`);

        const result = await extractUrls(mockFile, mockApp);

        expect(result).toEqual([raw]);
      });
    });

    // Obsidian resolves link targets containing square brackets (#200)
    describe('square brackets in file names', () => {
      it('should extract a wikilink embed with brackets in the name', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('![[Image[1355x762].png]]');
        const getDest = vi.fn().mockReturnValue({ extension: 'png' });
        mockApp.metadataCache.getFirstLinkpathDest = getDest;
        mockApp.vault.getResourcePath = vi
          .fn()
          .mockReturnValue('app://local/bracket.png');

        const result = await extractUrls(mockFile, mockApp);

        expect(getDest).toHaveBeenCalledWith('Image[1355x762].png', 'note.md');
        expect(result).toContain('app://local/bracket.png');
      });

      it('should keep the caption out of a bracketed wikilink path', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('![[Image[1].png|A caption]]');
        const getDest = vi.fn().mockReturnValue({ extension: 'png' });
        mockApp.metadataCache.getFirstLinkpathDest = getDest;
        mockApp.vault.getResourcePath = vi
          .fn()
          .mockReturnValue('app://local/bracket.png');

        await extractUrls(mockFile, mockApp);

        expect(getDest).toHaveBeenCalledWith('Image[1].png', 'note.md');
      });

      it('should extract a Markdown image with brackets in the alt text', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('![Alt [1355x762]](https://example.org/a.png)');

        expect(await extractUrls(mockFile, mockApp)).toContain(
          'https://example.org/a.png'
        );
      });

      // Reading view renders an image whose alt text runs onto the next line of its paragraph
      it('should extract a Markdown image whose alt text spans lines', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('x ![a\nb](https://example.org/a.png) y');

        expect(await extractUrls(mockFile, mockApp)).toContain(
          'https://example.org/a.png'
        );
      });

      // Reading view reads a destination and title across one line break of the paragraph
      it.each([
        'x ![a](https://example.org/a.png\n"t") y',
        'x ![a](\nhttps://example.org/a.png) y',
      ])(
        'should extract a Markdown image whose destination or title sits on the next line in %j',
        async (text) => {
          mockApp.vault.cachedRead = vi.fn().mockResolvedValue(text);

          expect(await extractUrls(mockFile, mockApp)).toEqual([
            'https://example.org/a.png',
          ]);
        }
      );

      // Reading view shows each as text: a blank line ends the alt text or the gap before a title, and a bare destination holds no space
      it.each([
        'x ![a\n\nb](https://example.org/a.png) y',
        'x ![a](https://example.org/a.png\n\n"t") y',
        'x ![a](https://example.org/my image.png) y',
        'x ![a](https://example.org/a.png q) y',
      ])(
        'should not extract the image Reading view shows as text in %j',
        async (text) => {
          mockApp.vault.cachedRead = vi.fn().mockResolvedValue(text);

          expect(await extractUrls(mockFile, mockApp)).toEqual([]);
        }
      );
    });

    // A Markdown destination may be wrapped in angle brackets, the form that
    // admits spaces without percent-encoding them
    describe('angle-bracket destinations', () => {
      it('should resolve a vault path written in angle brackets', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('![](<Attachments/my image.png>)');
        const getDest = vi.fn().mockReturnValue({ extension: 'png' });
        mockApp.metadataCache.getFirstLinkpathDest = getDest;
        mockApp.vault.getResourcePath = vi
          .fn()
          .mockReturnValue('app://local/my-image.png');

        const result = await extractUrls(mockFile, mockApp);

        expect(getDest).toHaveBeenCalledWith(
          'Attachments/my image.png',
          'note.md'
        );
        expect(result).toEqual(['app://local/my-image.png']);
      });

      it('should read a URL written in angle brackets as external, title and all', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('![](<https://example.org/a b.png> "Title")');

        expect(await extractUrls(mockFile, mockApp)).toEqual([
          'https://example.org/a%20b.png',
        ]);
      });
    });

    // Both readers of note content strip frontmatter the same way, including a
    // closing line that ends the file
    it('should not read an embed out of frontmatter whose closing line ends the file', async () => {
      mockApp.vault.cachedRead = vi
        .fn()
        .mockResolvedValue('---\nbanner: "![[hero.png]]"\n---');
      mockApp.metadataCache.getFirstLinkpathDest = vi
        .fn()
        .mockReturnValue({ extension: 'png' });
      mockApp.vault.getResourcePath = vi
        .fn()
        .mockReturnValue('app://local/hero.png');

      expect(await extractUrls(mockFile, mockApp)).toEqual([]);
    });

    // An image that does not exist yet yields no URL, so the caller needs its link path to notice the image arriving
    it('should report each embed whose link resolves to no file', async () => {
      mockApp.metadataCache.getFirstLinkpathDest = vi.fn((path: string) =>
        path === 'present.png' ? ({ extension: 'png' } as TFile) : null
      );
      mockApp.vault.getResourcePath = vi
        .fn()
        .mockReturnValue('app://local/present.png');
      mockApp.vault.cachedRead = vi
        .fn()
        .mockResolvedValue(
          '![[present.png]]\n![[Assets/missing.png]]\n![](missing%20two.png)'
        );

      const { urls, unresolvedLinkPaths } = await extractImageEmbeds(
        mockFile,
        mockApp
      );

      expect(urls).toEqual(['app://local/present.png']);
      expect(unresolvedLinkPaths).toEqual([
        'Assets/missing.png',
        'missing two.png',
      ]);
    });

    describe('size cap and frontmatter', () => {
      beforeEach(() => {
        mockApp.metadataCache.getFirstLinkpathDest = vi.fn((path: string) => ({
          extension: 'png',
          path,
        })) as any;
        mockApp.vault.getResourcePath = vi.fn(
          (file: TFile) => `app://local/${file.path}`
        );
      });

      it('reads no embed past the 100 KB cap', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue('padding line\n'.repeat(9000) + '![[late.png]]\n');

        const { urls, unresolvedLinkPaths } = await extractImageEmbeds(
          mockFile,
          mockApp
        );

        expect(urls).toEqual([]);
        expect(unresolvedLinkPaths).toEqual([]);
      });

      // Stripped before the cap, as the text preview does, so a frontmatter block longer than the cap is still closed and never read as body
      it('counts the cap from the end of the frontmatter', async () => {
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue(
            '---\nbanner: "![[hero.png]]"\n' +
              'key: value\n'.repeat(10_000) +
              '---\n![[body.png]]'
          );

        expect(await extractUrls(mockFile, mockApp)).toEqual([
          'app://local/body.png',
        ]);
      });
    });

    describe('cardlink image field', () => {
      it('drops the quotes around the value', async () => {
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`\`\`\`cardlink
url: https://example.com
image: "https://example.com/c.png"
\`\`\``);

        expect(await extractUrls(mockFile, mockApp)).toEqual([
          'https://example.com/c.png',
        ]);
      });

      it('reads an empty field as no image, not the next line', async () => {
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`\`\`\`cardlink
url: https://example.com
image:
favicon: https://example.com/f.ico
\`\`\``);

        const { urls, unresolvedLinkPaths } = await extractImageEmbeds(
          mockFile,
          mockApp
        );

        expect(urls).toEqual([]);
        expect(unresolvedLinkPaths).toEqual([]);
      });
    });

    it('reads a Markdown destination as property links do: title, angle brackets, then encoding', async () => {
      const getDest = vi.fn().mockReturnValue(null);
      mockApp.metadataCache.getFirstLinkpathDest = getDest;
      mockApp.vault.cachedRead = vi
        .fn()
        .mockResolvedValue("![](<my%20pic.png> 'Title')");

      await extractUrls(mockFile, mockApp);

      expect(getDest).toHaveBeenCalledWith('my pic.png', 'note.md');
    });

    // An embed whose link text ends in `#invert` is drawn inverted in a dark color scheme, so its URL carries the marker the stylesheet matches
    describe('#invert embeds', () => {
      const MARKED = 'app://local/a.png?1#dynamic-views-invert';
      const PLAIN = 'app://local/a.png?1';
      /** Link paths that name a file, and the file each names. */
      const files: Record<string, string> = {
        'a.png': 'a.png',
        'Attachments/a.png': 'a.png',
        'C# diagram.png': 'C# diagram.png',
      };
      let getDest: ReturnType<typeof vi.fn>;

      beforeEach(() => {
        getDest = vi.fn((path: string) =>
          path in files
            ? ({ extension: 'png', path: files[path] } as TFile)
            : null
        );
        mockApp.metadataCache.getFirstLinkpathDest = getDest as any;
        mockApp.vault.getResourcePath = vi.fn(
          (file: TFile) => `app://local/${file.path}?1`
        );
      });

      /** What extraction yields for a note holding `content`, beside the caller's own `seenUrls`. */
      const extractFrom = (content: string, seenUrls?: string[]) => {
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(content);
        return extractImageEmbeds(
          mockFile,
          mockApp,
          undefined,
          undefined,
          seenUrls
        );
      };

      it('marks a wikilink embed ending in #invert', async () => {
        expect((await extractFrom('![[a.png#invert]]')).urls).toEqual([MARKED]);
      });

      it.each([
        '![[a.png#invert|100]]',
        '![[a.png#x#invert]]',
        '| ![[a.png#invert\\|100]] |',
      ])(
        'marks %s, whose link text before the pipe ends in #invert',
        async (content) => {
          expect((await extractFrom(content)).urls).toEqual([MARKED]);
        }
      );

      it('resolves a sized embed in a table, whose escaped pipe leaves a backslash on the target', async () => {
        expect((await extractFrom('| ![[a.png\\|100]] |')).urls).toEqual([
          PLAIN,
        ]);
        expect(getDest).toHaveBeenCalledWith('a.png', 'note.md');
      });

      it('resolves a sized embed with an escaped pipe outside a table too', async () => {
        expect((await extractFrom('x ![[a.png\\|100]] y')).urls).toEqual([
          PLAIN,
        ]);
        expect(getDest).toHaveBeenCalledWith('a.png', 'note.md');
      });

      // Reading view shows nothing for it (Obsidian 1.16.0): the backslash stays in the target
      it('keeps the backslash before a fragment, so the embed names no image', async () => {
        expect((await extractFrom('x ![[a.png\\#h]] y')).urls).toEqual([]);
        expect(getDest).toHaveBeenCalledWith('a.png\\', 'note.md');
      });

      // Native inverts neither: the suffix sits after the pipe, or its case differs
      it.each(['![[a.png|100#invert]]', '![[a.png#Invert]]'])(
        'leaves %s unmarked',
        async (content) => {
          expect((await extractFrom(content)).urls).toEqual([PLAIN]);
        }
      );

      it('resolves a Markdown embed without its #invert fragment, and marks it', async () => {
        expect((await extractFrom('![](a.png#invert)')).urls).toEqual([MARKED]);
        expect(getDest).toHaveBeenCalledWith('a.png', 'note.md');
      });

      it('resolves a Markdown embed with another fragment, unmarked', async () => {
        expect((await extractFrom('![](a.png#page=2)')).urls).toEqual([PLAIN]);
      });

      // An encoded `#` is part of the file name, as native reads it
      it('keeps an encoded #invert in the path, unmarked', async () => {
        const { urls } = await extractFrom('![](a.png%23invert)');

        expect(getDest).toHaveBeenCalledWith('a.png#invert', 'note.md');
        expect(urls).toEqual([]);
      });

      it('decodes an encoded # in a file name', async () => {
        await extractFrom('![](C%23%20diagram.png)');

        expect(getDest).toHaveBeenCalledWith('C# diagram.png', 'note.md');
      });

      // Native does not invert an external image
      it('leaves an external URL ending in #invert as written, unmarked', async () => {
        expect(
          (await extractFrom('![](https://x.com/a.png#invert)')).urls
        ).toEqual(['https://x.com/a.png#invert']);
      });

      // One picture takes one slot, inverted or not; the first in document order decides which
      it.each([
        ['![[a.png]]\n![[a.png#invert]]', PLAIN],
        ['![[a.png]]\n![](a.png#invert)', PLAIN],
        ['![[a.png#invert]]\n![[a.png]]', MARKED],
        ['![[a.png]]\n![[Attachments/a.png#invert]]', PLAIN],
        ['![[Attachments/a.png#invert]]\n![[a.png]]', MARKED],
      ])('gives %j one slot', async (content, url) => {
        expect((await extractFrom(content)).urls).toEqual([url]);
      });

      it('skips an inverted embed repeating one of the caller’s own images', async () => {
        const { urls, reserve } = await extractFrom('![[a.png#invert]]', [
          PLAIN,
        ]);

        expect(urls).toEqual([]);
        expect(reserve).toEqual([]);
      });

      it('reports an unresolved Markdown embed by its path without the fragment', async () => {
        expect(
          (await extractFrom('![](missing.png#invert)')).unresolvedLinkPaths
        ).toEqual(['missing.png']);
      });
    });

    // Reading view splits a table row at each unescaped pipe, so an embed a cell's end cuts shows as text, while one whose pipe is escaped renders
    describe('table cells', () => {
      const URL = 'app://local/a.png';

      beforeEach(() => {
        mockApp.metadataCache.getFirstLinkpathDest = vi.fn((path: string) =>
          path === 'a.png' ? ({ extension: 'png', path } as TFile) : null
        );
        mockApp.vault.getResourcePath = vi.fn(
          (file: TFile) => `app://local/${file.path}`
        );
      });

      const extractFrom = async (content: string) => {
        mockApp.vault.cachedRead = vi.fn().mockResolvedValue(content);
        return (await extractImageEmbeds(mockFile, mockApp)).urls;
      };

      it.each([
        '| ![[a.png|100]] | b |\n| - | - |',
        '| a | b |\n| - | - |\n| ![[a.png|100]] | d |',
        'a | b\n- | -\nc | ![[a.png|100]]',
        '| a | b |\n| - | - |\n| ![x|y](a.png) | d |',
        'a | b\n- | -\nc | ![x\ny](a.png)',
        '- | a | b |\n  | - | - |\n  | ![[a.png|100]] | d |',
      ])('skips the embed a cell splits in %j', async (content) => {
        expect(await extractFrom(content)).toEqual([]);
      });

      // Reading view drops every cell past the delimiter row's count, the header's included
      it.each([
        '| a |\n| - |\n| b | ![[a.png]] |',
        '| a | b |\n| - |\n| c | ![[a.png]] |',
        '| a | ![[a.png]] |\n| - |',
        'a | b\n- | -\nc | d | ![[a.png]]',
        '| a | b |\n| - | - |\n| c | d |![](a.png)',
        '> | a |\n> | - |\n| b | ![[a.png]] |',
      ])('skips the embed in a dropped cell in %j', async (content) => {
        expect(await extractFrom(content)).toEqual([]);
      });

      it.each([
        '| ![[a.png\\|100]] | b |\n| - | - |',
        '| a | b |\n| - | - |\n| ![x\\|y](a.png) | d |',
        '| a | b |\n| - | - |\n| `x|y` ![[a.png]] | d |',
        '| a | b |\n| - | - |\n| ![[a.png]] | d |',
        '| a |\n| - | - |\n| b | ![[a.png]] |',
        '| a |\n| - |\n| b \\| ![[a.png]] |',
        // No delimiter row, so no table
        '| ![[a.png|100]] | b |',
        'x ![[a.png|100]] y',
      ])('extracts the embed in %j', async (content) => {
        expect(await extractFrom(content)).toEqual([URL]);
      });
    });

    describe('file types', () => {
      // A PDF or video read as text costs a full read and decode for nothing
      it.each(['pdf', 'mp4', 'zip'])('reads no .%s file', async (extension) => {
        const file = { path: `doc.${extension}`, extension } as TFile;

        expect(await extractImageEmbeds(file, mockApp)).toEqual({
          urls: [],
          reserve: [],
          unresolvedLinkPaths: [],
        });
        expect(mockApp.vault.cachedRead).not.toHaveBeenCalled();
      });

      it('reads a canvas, whose text nodes hold Markdown', async () => {
        mockApp.metadataCache.getFirstLinkpathDest = vi
          .fn()
          .mockReturnValue({ extension: 'png' });
        mockApp.vault.getResourcePath = vi
          .fn()
          .mockReturnValue('app://local/a.png');
        mockApp.vault.cachedRead = vi
          .fn()
          .mockResolvedValue(
            '{"nodes":[{"id":"1","type":"text","text":"![[a.png]]"}]}'
          );
        const file = { path: 'board.canvas', extension: 'canvas' } as TFile;

        expect(await extractUrls(file, mockApp)).toEqual(['app://local/a.png']);
      });
    });
  });
});
