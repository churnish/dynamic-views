import { vi } from 'vitest';
import { App, TFile } from 'obsidian';
import { scanOpaque } from '../../../src/core/markdown-parsing/opaque-scan';
import { extractImageEmbeds } from '../../../src/core/image-extraction';
import { sanitizeForTextPreview } from '../../../src/core/text-preview';

/** Cut every hidden block and inline comment out of `content`. */
function cut(content: string): string {
  return scanOpaque(content).cutHidden();
}

/** The best of five timings of `run`, which damps a garbage collection pause landing in one of them. */
function bestOfFive(run: () => void): number {
  let best = Infinity;
  for (let attempt = 0; attempt < 5; attempt++) {
    const started = performance.now();
    run();
    best = Math.min(best, performance.now() - started);
  }
  return best;
}

describe('opaque-scan', () => {
  describe('cutHidden', () => {
    it('should cut a closed Obsidian comment', () => {
      expect(cut('ab %%hide%% cd')).toBe('ab  cd');
    });

    it('should cut a closed HTML comment', () => {
      expect(cut('ab <!--hide--> cd')).toBe('ab  cd');
    });

    it('should treat the earliest opener as the comment', () => {
      // The `%%` sits inside the HTML comment, so it is comment text — the trailing content must survive. Matches Obsidian's renderer.
      expect(cut('A <!-- %% --> tail')).toBe('A  tail');
    });

    it('should let an Obsidian comment span an HTML opener', () => {
      expect(cut('B %% <!-- %% tail')).toBe('B  tail');
    });

    it('should ignore an opener inside inline code', () => {
      expect(cut('Code `%%` here. Tail.')).toBe('Code `%%` here. Tail.');
    });

    // The block goes as one empty line, and the `%%` inside it opens nothing that could hide `b`
    it('should ignore an opener inside a fenced block', () => {
      expect(cut('a\n```\n%%\n```\nb')).toBe('a\n\nb');
    });

    it('should ignore an opener inside indented code', () => {
      expect(cut('text\n\n    %% indented\n\ntail')).toBe('text\n\n\n\ntail');
    });

    it('should resume scanning after a skipped in-code opener', () => {
      // The backticked `%%` must not pair with the real comment that follows
      expect(cut('`%%` a %%hidden%% b')).toBe('`%%` a  b');
    });

    it('should leave content without comments alone', () => {
      expect(cut('plain text')).toBe('plain text');
    });

    it('should handle empty content', () => {
      expect(cut('')).toBe('');
    });

    it('should handle degenerate delimiter forms', () => {
      // `%%` opens and closes with the same token, and `<!-->` closes inside the opener's own characters — both are easy to scan into an infinite or runaway range
      expect(cut('%%%%')).toBe('');
      expect(cut('%%a%%b%%c%%')).toBe('b');
      expect(cut('x<!-->y')).toBe('xy');
      expect(cut('x<!--->y')).toBe('xy');
      expect(cut('x<!---->y')).toBe('xy');
    });

    it('should cut every comment in an interleaved fixture', () => {
      // Fenced, indented, and inline code all shielding an opener, with a real comment on either side of them
      const input = [
        'intro %%one%% text',
        '',
        '```',
        '%% fenced literal',
        '```',
        '',
        '    %% indented literal',
        '',
        'tail `%%` and %%two%% end',
      ].join('\n');

      expect(cut(input)).toBe(
        ['intro  text', '', '', '', '', '', 'tail `%%` and  end'].join('\n')
      );
    });

    // Each search for a closer must start past the last comment, or a stale `-->` is reused
    it('should cut two inline HTML comments on one line', () => {
      expect(cut('x <!-- a --> y <!-- b --> z')).toBe('x  y  z');
    });

    it('should leave an escaped opener as literal text', () => {
      expect(cut('a \\%%b%% c')).toBe('a \\%%b%% c');
      expect(cut('a \\<!-- b --> c')).toBe('a \\<!-- b --> c');
    });

    it('should read an opener after an escaped backslash as an opener', () => {
      expect(cut('a \\\\%%b%% c')).toBe('a \\\\ c');
    });

    // Matches Obsidian's renderer: a backslash inside a comment is comment text
    it('should close a comment at an escaped closer', () => {
      expect(cut('a %% x \\%% y %% b')).toBe('a  y %% b');
      expect(cut('a <!-- x \\--> y --> b')).toBe('a  y --> b');
    });

    it('should cut a block and the inline comment after its closer in one pass', () => {
      // The text after a block comment's closer stays where it was, so its `%%` is read as inline and stays literal unclosed
      expect(cut('text\n\n<!-- c --> %% x\nrest')).toBe(
        'text\n\n\n %% x\nrest'
      );
    });

    // One long paragraph of openers whose only closer sits past a blank line: each opener's `-->` search fails at the same place, which the scan must learn once
    it('grows near linearly on a paragraph of unclosed HTML openers', () => {
      const time = (repeats: number) =>
        bestOfFive(() => cut('a <!-- b\n'.repeat(repeats) + '\n-->'));
      expect(time(8000) / time(1000)).toBeLessThan(25);
    });
  });

  describe('cutHidden in a shown raw HTML block', () => {
    it('should leave a `%%` comment as text', () => {
      expect(cut('<div>\n%% a %%\n</div>')).toBe('<div>\n%% a %%\n</div>');
    });

    it('should cut an HTML comment, which is HTML', () => {
      expect(cut('<div>\n<!-- a --> b\n</div>')).toBe('<div>\n b\n</div>');
      expect(cut('<div>\n<!--\nx\n-->\n</div>')).toBe('<div>\n\n</div>');
    });
  });

  describe('cutHidden inline vs block form', () => {
    it('should leave an unclosed inline opener as literal text', () => {
      expect(cut('Visible AAA %% rest of this line BBB')).toBe(
        'Visible AAA %% rest of this line BBB'
      );
      expect(cut('x <!-- y')).toBe('x <!-- y');
    });

    it('should leave an unclosed inline opener at the end of content', () => {
      expect(cut('tail %%')).toBe('tail %%');
      expect(cut('tail <!--')).toBe('tail <!--');
    });

    it('should not treat a lone third percent sign as a closer', () => {
      // `%%%` is inline form (the line has a further `%` after the opener) with no closer, so nothing is hidden
      expect(cut('%%%')).toBe('%%%');
    });

    it('should run an unclosed block opener to the end of content', () => {
      expect(cut('a\n%%\nhidden')).toBe('a\n\n');
      expect(cut('a\n<!--\nhidden')).toBe('a\n\n');
    });

    it('should close a block opener at a later line', () => {
      expect(cut('%%\nhidden\n%%\nafter')).toBe('\n\nafter');
    });
  });

  describe('isOpaque', () => {
    it('should cover a fenced block through its terminating newline', () => {
      const input = '```\nx\n```\nafter';
      const scan = scanOpaque(input);
      const afterIndex = input.indexOf('after');
      expect(scan.isOpaque(afterIndex - 1)).toBe(true); // newline closing the fence
      expect(scan.isOpaque(afterIndex)).toBe(false);
    });

    it('should cover an indented block through its terminating newline', () => {
      const input = 'x\n\n    code\n\nafter';
      const scan = scanOpaque(input);
      const codeIndex = input.indexOf('code');
      expect(scan.isOpaque(codeIndex)).toBe(true);
      expect(scan.isOpaque(codeIndex + 'code'.length)).toBe(true); // newline
      expect(scan.isOpaque(input.indexOf('after'))).toBe(false);
    });

    it('should treat an inline code span end as outside', () => {
      const input = 'a `x` b';
      const scan = scanOpaque(input);
      const closingBacktick = input.lastIndexOf('`');
      expect(scan.isOpaque(closingBacktick)).toBe(true);
      expect(scan.isOpaque(closingBacktick + 1)).toBe(false);
    });

    it('should not treat a cardlink block as code', () => {
      const input = '```cardlink\nimage: a.png\n```';
      const scan = scanOpaque(input);
      expect(scan.isOpaque(input.indexOf('image:'))).toBe(false);
    });

    it('should treat a commented position as opaque', () => {
      const input = 'a %%hidden%% b';
      const scan = scanOpaque(input);
      expect(scan.isOpaque(input.indexOf('hidden'))).toBe(true);
      expect(scan.isOpaque(input.indexOf(' b'))).toBe(false);
    });

    // Obsidian shows `![[a.png]] z`, the embed as code: the backtick inside the comment pairs with nothing
    it('should read a code span after a block comment closer mid-line', () => {
      const input = '%%\nx ` %% `![[a.png]]` z';
      const scan = scanOpaque(input);
      expect(scan.isOpaque(input.indexOf('![['))).toBe(true);
      expect(scan.isOpaque(input.indexOf(' z'))).toBe(false);
    });

    it('should treat a raw HTML block as opaque', () => {
      const input = '<pre>\n![[a.png]]\n</pre>\n\nafter';
      const scan = scanOpaque(input);
      expect(scan.isOpaque(input.indexOf('![['))).toBe(true);
      expect(scan.isOpaque(input.indexOf('after'))).toBe(false);
    });

    // Reading view parses no Markdown inside a block shown as text, so an embed there renders nothing
    it('should treat a shown raw HTML block as opaque', () => {
      const input = '<div>\n![[a.png]] x\n</div>\n\nafter';
      const scan = scanOpaque(input);
      expect(scan.isOpaque(input.indexOf('![['))).toBe(true);
      expect(scan.isOpaque(input.indexOf('after'))).toBe(false);
    });
  });

  describe('cardlinkBlocks', () => {
    it('should expose a cardlink fence with its body', () => {
      const input = 'intro\n\n```cardlink\nimage: a.png\n```\n';
      expect(scanOpaque(input).cardlinkBlocks).toEqual([
        { start: input.indexOf('```cardlink'), content: 'image: a.png\n' },
      ]);
    });

    it('should omit a cardlink fence inside a comment', () => {
      const input = '%%\n```cardlink\nimage: a.png\n```\n%%';
      expect(scanOpaque(input).cardlinkBlocks).toEqual([]);
    });

    it('should return no blocks for a plain fence', () => {
      expect(scanOpaque('```js\nlet a = 1;\n```').cardlinkBlocks).toEqual([]);
    });
  });

  /**
   * Both consumers of the scan read the same ranges, and a change to it can move one without the other. These fixtures assert MUTUAL AGREEMENT — that the extractor and the preview reach the same verdict about a region — not fidelity to how Obsidian renders it. Renderer fidelity is asserted in each consumer's own suite.
   */
  describe('consumer agreement', () => {
    const RESOURCE_PATH = 'app://local/a.png';
    /** One embed for the extractor to report on, one marker for the preview. */
    const REGION = '![[a.png]] MARKER';
    const KEPT = { embedKept: true, markerKept: true };
    const HIDDEN = { embedKept: false, markerKept: false };

    let mockApp: App;
    let mockFile: TFile;

    beforeEach(() => {
      mockApp = new App();
      mockFile = { path: 'note.md', extension: 'md' } as TFile;
      mockApp.metadataCache.getFirstLinkpathDest = vi
        .fn()
        .mockReturnValue({ extension: 'png' });
      mockApp.vault.getResourcePath = vi.fn().mockReturnValue(RESOURCE_PATH);
    });

    /**
     * What each consumer kept from one fixture.
     *
     * The embed answers for the extractor and the marker word for the preview, because the preview strips embeds and the extractor never sees prose. Both sit in the same region, so a disagreement about whether that region renders shows up as one surviving without the other.
     */
    async function verdicts(content: string) {
      mockApp.vault.cachedRead = vi.fn().mockResolvedValue(content);
      const embeds = await extractImageEmbeds(mockFile, mockApp);
      return {
        embedKept: embeds.urls.includes(RESOURCE_PATH),
        markerKept: sanitizeForTextPreview(content, 'never').includes('MARKER'),
      };
    }

    it('should agree on a closed block comment', async () => {
      expect(await verdicts(`Intro\n%%\n${REGION}\n%%\nTail`)).toEqual(HIDDEN);
    });

    it('should agree on a closed inline comment', async () => {
      expect(await verdicts(`Intro %%${REGION}%% tail`)).toEqual(HIDDEN);
    });

    it('should agree on a closed HTML comment', async () => {
      expect(await verdicts(`Intro <!-- ${REGION} --> tail`)).toEqual(HIDDEN);
    });

    it('should agree on an unclosed block opener', async () => {
      expect(await verdicts(`Intro\n%%\n${REGION}`)).toEqual(HIDDEN);
      expect(await verdicts(`Intro\n<!--\n${REGION}`)).toEqual(HIDDEN);
    });

    it('should agree on an unclosed inline opener', async () => {
      expect(await verdicts(`Intro %% ${REGION}`)).toEqual(KEPT);
      expect(await verdicts(`Intro <!-- ${REGION}`)).toEqual(KEPT);
    });

    it('should agree on an opener inside inline code', async () => {
      expect(await verdicts(`Intro \`%%\` and ${REGION}`)).toEqual(KEPT);
    });

    it('should agree on an opener inside a fenced block', async () => {
      // The region sits after the block on purpose: an embed written inside a fence is dropped by both consumers for reasons that have nothing to do with the comment scan, so that phrasing would pass vacuously
      expect(
        await verdicts(['```', '%%', '```', '', REGION].join('\n'))
      ).toEqual(KEPT);
    });

    it('should agree on an opener inside an indented fenced block', async () => {
      // A fence inside a list item has an indented closer too: a scan that missed it would leave the block open and hide the region after it
      expect(
        await verdicts(
          ['- item:', '', '    ```js', '    %%', '    ```', '', REGION].join(
            '\n'
          )
        )
      ).toEqual(KEPT);
    });

    it('should agree on an opener inside indented code', async () => {
      // Region after the block for the same reason as the fenced fixture
      expect(
        await verdicts(['Intro', '', '    %% indented', '', REGION].join('\n'))
      ).toEqual(KEPT);
    });

    it('should agree on a closer inside inline code', async () => {
      // Closers are not code-aware, so the comment ends at the backticked `%%`
      expect(await verdicts(`Intro %% hidden \`%%\` ${REGION}`)).toEqual(KEPT);
    });

    it('should agree on a comment holding the other delimiter', async () => {
      expect(await verdicts(`Intro <!-- %% --> ${REGION}`)).toEqual(KEPT);
    });

    it('should agree on a degenerate empty HTML comment', async () => {
      expect(await verdicts(`Intro <!--> ${REGION}`)).toEqual(KEPT);
    });

    it('should agree on a region inside block math', async () => {
      expect(await verdicts(`Intro\n$$\n${REGION}\n$$\nTail`)).toEqual(HIDDEN);
    });

    it('should agree on a region after an unclosed fence', async () => {
      expect(await verdicts(`Intro\n\`\`\`\ncode\n\n${REGION}`)).toEqual(
        HIDDEN
      );
    });

    it('should agree on a region inside a fence in a quote', async () => {
      expect(await verdicts(`> \`\`\`\n> ${REGION}\n> \`\`\`\n\nTail`)).toEqual(
        HIDDEN
      );
    });

    it('should agree on a fence opener inside a block comment', async () => {
      expect(await verdicts(`%%\n\`\`\`\n%%\n\n${REGION}`)).toEqual(KEPT);
    });

    it('should agree on a closed block comment in a quote', async () => {
      expect(await verdicts(`> %%\n> ${REGION}\n> %%\n\nTail`)).toEqual(HIDDEN);
    });

    it('should agree on a fence opened after a list marker', async () => {
      expect(
        await verdicts(`1. \`\`\`bash\n   x\n   \`\`\`\n2. y\n\n${REGION}`)
      ).toEqual(KEPT);
    });

    it('should agree on an inline HTML comment spanning two lines of a paragraph', async () => {
      expect(await verdicts(`Intro <!-- a\n${REGION} --> tail`)).toEqual(
        HIDDEN
      );
    });

    it('should agree on an inline HTML comment interrupted by block math', async () => {
      // The `-->` search stops at the math block, so the opener stays literal
      expect(
        await verdicts(`para <!-- x\n$$\nm\n$$\n${REGION} --> tail`)
      ).toEqual(KEPT);
    });

    // The text after a block comment's closer keeps its place mid-line, so its unclosed `%%` stays literal: Obsidian shows `text %% x`, then the region
    it('should agree on an unclosed opener after a block comment closer', async () => {
      expect(
        await verdicts(`text\n\n<!-- c --> %% x\n${REGION}\nmore`)
      ).toEqual(KEPT);
    });

    // The quote's end closes its fence, and the indented line after it renders nothing
    it('should agree on an indented comment after a fence closed by its quote', async () => {
      expect(await verdicts(`> \`\`\`\n    <!-- ${REGION} -->`)).toEqual(
        HIDDEN
      );
    });

    // A later `%` on the line, escaped or not, makes the `%%` inline, and with no closer it stays literal
    it('should agree on a `%%` line holding an escaped percent sign', async () => {
      expect(await verdicts(`Intro\n%% 50\\% off\n${REGION}\n\nTail`)).toEqual(
        KEPT
      );
    });

    it('should agree on an inline comment after a line an escape keeps from opening math', async () => {
      expect(
        await verdicts(`Intro\n\n$$ a \\$$\nmore %%${REGION}%% tail\n\nTail`)
      ).toEqual(HIDDEN);
    });

    it('should agree on an inline comment after a fence line refused for its info string', async () => {
      expect(
        await verdicts(`Intro\n\n\`\`\`js\\\`\nmore %%${REGION}%% tail\n\nTail`)
      ).toEqual(HIDDEN);
    });

    it('should agree on an escaped opener', async () => {
      expect(await verdicts(`Intro \\%% ${REGION} %% tail`)).toEqual(KEPT);
    });

    it('should agree on a raw HTML block', async () => {
      expect(await verdicts(`<pre>\n${REGION}\n</pre>\n\nTail`)).toEqual(
        HIDDEN
      );
    });
  });
});
