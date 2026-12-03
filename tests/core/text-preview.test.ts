import { vi } from 'vitest';
import {
  sanitizeForTextPreview,
  loadNoteContentPreview,
} from '../../src/core/text-preview';
import { App, TFile } from 'obsidian';

describe('preview', () => {
  describe('sanitizeForTextPreview', () => {
    it('should remove frontmatter', () => {
      const input = `---
title: Test
tags: test
---
Content here`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Content here');
    });

    it('should remove frontmatter with CRLF line endings', () => {
      const input = '---\r\ntitle: Test\r\ntags: test\r\n---\r\nContent here';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Content here');
    });

    it('should handle mixed LF and CRLF in frontmatter', () => {
      // Some frontmatter lines have CRLF, others LF
      const input = '---\r\ntitle: Test\ntags: test\r\n---\nContent here';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Content here');
    });

    it('should handle CRLF in content after frontmatter', () => {
      const input =
        '---\r\ntitle: Test\r\n---\r\nFirst line\r\nSecond line\r\nThird line';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('First line Second line Third line');
    });

    it('should handle CRLF in headings', () => {
      const input = '# Heading\r\n\r\nContent here\r\nMore content';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Content here More content');
    });

    it('should handle CRLF in bullet lists', () => {
      const input = '- Item 1\r\n- Item 2\r\n- Item 3';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Item 1 Item 2 Item 3');
    });

    it('should handle CRLF in code blocks', () => {
      const input = 'Text\r\n```\r\ncode\r\n```\r\nMore text';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Text More text');
    });

    it('should handle CRLF in blockquotes', () => {
      const input = '> Quote line 1\r\n> Quote line 2\r\n\r\nNormal text';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Quote line 1 Quote line 2 Normal text');
    });

    it('should strip inline code', () => {
      const input = 'This has `inline code` in it';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This has inline code in it');
    });

    it('should strip bold asterisks', () => {
      const input = 'This is **bold text** here';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This is bold text here');
    });

    it('should strip bold underscores', () => {
      const input = 'This is __bold text__ here';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This is bold text here');
    });

    it('should strip italic asterisks', () => {
      const input = 'This is *italic text* here';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This is italic text here');
    });

    it('should strip italic underscores', () => {
      const input = 'This is _italic text_ here';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This is italic text here');
    });

    it('should keep underscores inside words', () => {
      expect(
        sanitizeForTextPreview('my_file_name.txt and snake_case_var', 'never')
      ).toBe('my_file_name.txt and snake_case_var');
      expect(
        sanitizeForTextPreview('use my_var and _emphasis_ here', 'never')
      ).toBe('use myvar and _emphasis here');
      expect(sanitizeForTextPreview('x _a_b_ y', 'never')).toBe('x a_b y');
      expect(sanitizeForTextPreview('_foo_bar', 'never')).toBe('_foo_bar');
      // ASCII letters only shield an underscore, as in Reading view
      expect(sanitizeForTextPreview('é_x_é', 'never')).toBe('éxé');
    });

    it('should strip bold+italic combinations', () => {
      const input = 'This is ***bold italic*** and ___also bold italic___';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This is bold italic and also bold italic');
    });

    it('should strip strikethrough', () => {
      const input = 'This has ~~strikethrough~~ text';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This has strikethrough text');
    });

    it('should strip highlight', () => {
      const input = 'This has ==highlighted== text';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This has highlighted text');
    });

    it('should strip a highlight color marker with the highlight', () => {
      const input = 'This has ==\u{1F534}highlighted== text';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This has highlighted text');
    });

    it('should strip every highlight color marker Obsidian accepts', () => {
      const markers = [
        '\u{1F534}',
        '\u{1F7E5}',
        '\u{1F7E0}',
        '\u{1F7E7}',
        '\u{1F7E1}',
        '\u{1F7E8}',
        '\u{1F7E2}',
        '\u{1F7E9}',
        '\u{1F535}',
        '\u{1F7E6}',
        '\u{1F7E3}',
        '\u{1F7EA}',
      ];
      for (const marker of markers) {
        expect(sanitizeForTextPreview(`a ==${marker}b== c`)).toBe('a b c');
      }
    });

    it('should keep an emoji that is not a color marker', () => {
      const input = 'This has ==\u{1F389}party== text';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This has \u{1F389}party text');
    });

    it('should keep an emoji sharing a high surrogate with a color marker', () => {
      const input = 'This has ==\u{1F600}grin== text';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This has \u{1F600}grin text');
    });

    it('should keep a color marker that is not leading a highlight', () => {
      const input = 'A \u{1F534} dot and ==a \u{1F534} dot inside== text';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('A \u{1F534} dot and a \u{1F534} dot inside text');
    });

    it('should strip a highlight whose only content is a color marker', () => {
      const input = 'This has ==\u{1F534}== nothing';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This has nothing');
    });

    it('should leave bare equals runs alone', () => {
      const input = 'This has ==== nothing';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This has ==== nothing');
    });

    it('should leave a highlight whose content opens with a space alone', () => {
      const input = 'This has == \u{1F534}spaced== text';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This has == \u{1F534}spaced== text');
    });

    it('should leave a highlight whose content ends with a space alone', () => {
      const input = 'This has ==trailing == text';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This has ==trailing == text');
    });

    it('should leave a highlight padded on both sides alone', () => {
      const input = 'This has == padded == text';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This has == padded == text');
    });

    it('should allow a space after a color marker', () => {
      const input = 'This has ==\u{1F534} spaced== text';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This has spaced text');
    });

    it('should not run one marked highlight into the next on a line', () => {
      const input = 'a ==\u{1F534}first== mid ==\u{1F7E2}second== b';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('a first mid second b');
    });

    it('should strip six marked highlights in a row', () => {
      const input =
        '==\u{1F534}red== ==\u{1F7E0}orange== ==\u{1F7E1}yellow== ' +
        '==\u{1F7E2}green== ==\u{1F535}blue== ==\u{1F7E3}purple==';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('red orange yellow green blue purple');
    });

    it('should strip a single-character highlight', () => {
      const input = 'This has ==x== text';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This has x text');
    });

    // The lone `=` is why both content atoms carry `(?!==)`: without it the negative lookahead would have nothing to reject and content could run through a closing pair.
    it('should keep a lone equals sign inside a highlight', () => {
      const input = 'x ==a=b== y';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('x a=b y');
    });

    // The unmarked arm requires solid edges, and the emphasis patterns run first, so a highlight wrapping bold reaches it already unwrapped.
    it('should strip a highlight wrapping bold', () => {
      const input = '==**bold**==';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('bold');
    });

    it('should strip bold wrapping a highlight', () => {
      const input = '**==x==**';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('x');
    });

    // KNOWN DIVERGENCE from Obsidian's renderer, accepted deliberately. The solid-edge test runs after the comment cut and after the emphasis patterns, so an edge that is solid in the source can be whitespace by the time the highlight pattern sees it — and the run survives as literal text where Obsidian renders a highlight. Pinned so a regex change cannot move these silently.
    it('should leave a highlight whose solid edge was a comment', () => {
      const input = 'x ==a <!-- c -->== y';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('x ==a == y');
    });

    it('should leave a highlight whose solid edges were emphasis marks', () => {
      const input = 'x ==**  b  **== y';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('x == b == y');
    });

    it('should strip Markdown links', () => {
      const input = 'Visit [Google](https://google.com) for search';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Visit Google for search');
    });

    it('should keep wikilink text', () => {
      const input = 'See [[Other Page]] for details';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('See Other Page for details');
    });

    it('should keep wikilink alias', () => {
      const input = 'See [[Internal Link|Display Text]] here';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('See Display Text here');
    });

    it('should strip embedded wikilinks', () => {
      const input = 'Image: ![[image.png]] shown';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Image: shown');
    });

    it('should strip embedded wikilinks with alias', () => {
      const input = 'Image: ![[image.png|caption]] shown';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Image: shown');
    });

    it('should keep wikilink text with heading reference', () => {
      const input = 'See [[Note#Heading]] for details';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('See Note#Heading for details');
    });

    it('should keep wikilink alias with heading reference', () => {
      const input = 'See [[Note#Heading|Display]] for details';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('See Display for details');
    });

    it('should strip Markdown images', () => {
      const input = 'Image: ![alt text](https://example.org/img.png) shown';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Image: shown');
    });

    it('should strip Markdown images without alt text', () => {
      const input = 'Image: ![](https://example.org/img.png) shown';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Image: shown');
    });

    it('should strip empty Markdown links', () => {
      const input = 'Link: [](https://example.org) here';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Link: here');
    });

    it('should handle empty URL in links', () => {
      const input = 'Link: [text]() here';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Link: text here');
    });

    it('should handle empty URL in images', () => {
      const input = 'Image: ![alt]() here';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Image: here');
    });

    it('should strip tags', () => {
      const input = 'This has #tag and #another-tag in it';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This has and in it');
    });

    it('should keep a number-only hash, which is no tag', () => {
      expect(
        sanitizeForTextPreview('Issue #453 and #12.5 and x #123, y', 'never')
      ).toBe('Issue #453 and #12.5 and x #123, y');
    });

    it('should strip a tag in any script whole', () => {
      expect(
        sanitizeForTextPreview(
          'a #1a b #тег c #日本語 d #café e #a🎉b f #١٢٣ g',
          'never'
        )
      ).toBe('a b c d e f g');
      // A tag ends at punctuation other than `_`, `-` and `/`
      expect(
        sanitizeForTextPreview('see #tag. Then #x/y-z_w, done', 'never')
      ).toBe('see . Then , done');
    });

    it('should strip heading lines completely', () => {
      const input = `# Heading 1
Content here
## Heading 2
More content`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Content here More content');
    });

    it('should strip bare heading syntax', () => {
      expect(sanitizeForTextPreview('#')).toBe('');
      expect(sanitizeForTextPreview('## ')).toBe('');
      expect(sanitizeForTextPreview('#\nContent here')).toBe('Content here');
    });

    it('should strip bullet list markers', () => {
      const input = `- Item 1
* Item 2
+ Item 3`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Item 1 Item 2 Item 3');
    });

    it('should strip task list markers', () => {
      const input = `- [ ] Unchecked task
- [x] Checked task
- [X] Also checked`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Unchecked task Checked task Also checked');
    });

    it('should strip numbered list task markers', () => {
      const input = `1. [x] Task one
2) [ ] Task two`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('1. Task one 2) Task two');
    });

    it('should strip non-standard task checkboxes', () => {
      const input = `- [-] Cancelled
- [/] In progress
- [>] Deferred
- [!] Important`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Cancelled In progress Deferred Important');
    });

    it('should strip non-standard numbered task checkboxes', () => {
      const input = '1. [-] Numbered canceled';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('1. Numbered canceled');
    });

    it('should strip bare task checkboxes without list markers', () => {
      const input = `[ ] Bare unchecked
[x] Bare checked
[X] Bare checked uppercase`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Bare unchecked Bare checked Bare checked uppercase');
    });

    it('should strip bare non-standard checkboxes', () => {
      const input = '[-] Cancelled';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Cancelled');
    });

    it('should strip checklist items with no trailing text', () => {
      expect(sanitizeForTextPreview('- [ ]')).toBe('');
      expect(sanitizeForTextPreview('- [x]')).toBe('');
      expect(sanitizeForTextPreview('- [-]')).toBe('');
      expect(sanitizeForTextPreview('  - [ ]')).toBe('');
      expect(sanitizeForTextPreview('1. [ ]')).toBe('1.');
      expect(sanitizeForTextPreview('2) [x]')).toBe('2)');
      expect(sanitizeForTextPreview('[ ]')).toBe('');
      expect(sanitizeForTextPreview('[x]')).toBe('');
    });

    it('should not strip single-char bracket expressions in prose', () => {
      expect(sanitizeForTextPreview('press [a]b to continue')).toBe(
        'press [a]b to continue'
      );
      expect(sanitizeForTextPreview('option [B].')).toBe('option [B].');
      expect(
        sanitizeForTextPreview('As shown in [1] and [2] the result holds')
      ).toBe('As shown in [1] and [2] the result holds');
      expect(sanitizeForTextPreview('array[i] = x[0] + y[1] ok')).toBe(
        'array[i] = x[0] + y[1] ok'
      );
      expect(sanitizeForTextPreview('Use the [x] button to close')).toBe(
        'Use the [x] button to close'
      );
      expect(sanitizeForTextPreview('[1] Smith 2020', 'never')).toBe(
        '[1] Smith 2020'
      );
    });

    it('should strip checklist items with no text followed by other content', () => {
      const input = `- [ ]
Some other content`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Some other content');
    });

    it('should treat [x](url) as link, not checkbox', () => {
      const input = 'Click [x](https://example.org) here';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Click x here');
    });

    it('should not strip #text without space as heading', () => {
      const input = '#notheading some text';
      const result = sanitizeForTextPreview(input);
      // No space after # — not a heading (entire line NOT removed). #notheading IS stripped as a tag, but "some text" is preserved.
      expect(result).toBe('some text');
    });

    it('should strip blockquote markers in list items', () => {
      const input = `- >smile
- > hello
- [ ] >hi
- [-] >canceled quote`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('smile hello hi canceled quote');
    });

    it('should strip blockquote markers with varied indentation in lists', () => {
      const input = `-   >indented
-     > more indented
- [ ]   >checkbox indented`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('indented more indented checkbox indented');
    });

    it('should strip horizontal rules', () => {
      const input = `Text before
---
Text after`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Text before Text after');
    });

    it('should strip spaced horizontal rules whole', () => {
      expect(
        sanitizeForTextPreview(
          'Before\n\n- - -\n\n_ _ _\n\n* * *\n\nAfter',
          'never'
        )
      ).toBe('Before After');
      // A rule repeats one marker, so a mixed run is text
      expect(sanitizeForTextPreview('-_-', 'never')).toBe('-_-');
    });

    it('should strip tables', () => {
      const input = `Before table
| Col1 | Col2 |
| ---- | ---- |
| A | B |
After table`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Before table After table');
    });

    it('should strip footnote markers', () => {
      const input = 'Text with footnote[^1] here';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Text with footnote here');
    });

    it('should strip inline footnotes', () => {
      const input = 'Text with inline^[footnote content] here';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Text with inline here');
    });

    // Reading view reads a definition directly under a paragraph line as that paragraph's text, showing `1: Footnote definition`, and the preview drops the reference number as it does elsewhere
    it('should strip the marker of a footnote line that follows text', () => {
      const input = `Content
[^1]: Footnote definition
More content`;
      expect(sanitizeForTextPreview(input)).toBe(
        'Content : Footnote definition More content'
      );
    });

    it('should strip a footnote definition after a blank line', () => {
      expect(
        sanitizeForTextPreview('Text[^1] here.\n\n[^1]: The definition text.')
      ).toBe('Text here.');
    });

    it('should strip a footnote definition with its continuation lines', () => {
      expect(
        sanitizeForTextPreview('Intro\n\n[^1]: def\nlazy line\n- item', 'never')
      ).toBe('Intro item');
      expect(sanitizeForTextPreview('> [^1]: def\nlazy', 'never')).toBe('');
      expect(sanitizeForTextPreview('[^1]: a\n[^2]: b\n\nTail', 'never')).toBe(
        'Tail'
      );
    });

    it('should not count a definition opening the note as its first line', () => {
      expect(
        sanitizeForTextPreview('[^1]: note\n\nTitle\nbody', 'always')
      ).toBe('body');
    });

    it('should resolve reference links whose label is defined', () => {
      expect(
        sanitizeForTextPreview(
          'See [docs][1] and [api].\n\n[1]: https://example.com\n[api]: https://api.example.com "API"',
          'never'
        )
      ).toBe('See docs and api.');
      expect(
        sanitizeForTextPreview('x [t][a] y\n\n[a]: <https://x> "T"', 'never')
      ).toBe('x t y');
      expect(sanitizeForTextPreview('x ![i][a] y\n\n[a]: x.png', 'never')).toBe(
        'x y'
      );
      expect(
        sanitizeForTextPreview('[A  b] z\n\n[a b]: https://x', 'never')
      ).toBe('A b z');
      expect(sanitizeForTextPreview('[ab\\*c] z\n\n[ab\\*c]: x', 'never')).toBe(
        'ab*c z'
      );
    });

    it('should read a link reference definition across two lines', () => {
      expect(
        sanitizeForTextPreview('[ab]: \n  https://x\n\n[ab] z', 'never')
      ).toBe('ab z');
      expect(
        sanitizeForTextPreview('[ab]: https://x\n"title"\nnext', 'never')
      ).toBe('next');
    });

    it('should keep an undefined reference link and an invalid definition as written', () => {
      expect(sanitizeForTextPreview('[text][nodef] here', 'never')).toBe(
        '[text][nodef] here'
      );
      expect(
        sanitizeForTextPreview('[ab]: https://x junk\n\n[ab] z', 'never')
      ).toBe('[ab]: https://x junk [ab] z');
      expect(sanitizeForTextPreview('[ab]: <>\n\n[ab] z', 'never')).toBe(
        '[ab]: <> [ab] z'
      );
    });

    it('should read a definition only where no paragraph is open', () => {
      expect(sanitizeForTextPreview('> para\n[ab]: x\n\n[ab] z', 'never')).toBe(
        'para [ab]: x [ab] z'
      );
      expect(sanitizeForTextPreview('para\n> [ab]: x\n\n[ab] z', 'never')).toBe(
        'para ab z'
      );
      expect(sanitizeForTextPreview('x\n\t\n[ab]: y\n\n[ab] z', 'never')).toBe(
        'x [ab]: y [ab] z'
      );
    });

    it('should strip HTML tags but preserve content', () => {
      const input = 'Text with <b>bold</b> and <em>italic</em> tags';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Text with bold and italic tags');
    });

    it('should strip standalone HTML tags', () => {
      const input = 'Text with <br> and <hr> tags';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Text with and tags');
    });

    it('should strip nested HTML tags but preserve content', () => {
      const input = '# Test\n<b>Bold <i>italic</i> bold.</b>';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Bold italic bold.');
    });

    it('should strip an unmatched closing HTML tag without duplicating content', () => {
      const input = 'Text <b>a</b> then </div> stray';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Text a then stray');
    });

    it('should keep the address of an autolink', () => {
      expect(
        sanitizeForTextPreview(
          'See <https://example.com> and <me@example.com> now',
          'never'
        )
      ).toBe('See https://example.com and me@example.com now');
      expect(
        sanitizeForTextPreview('<mailto:a@b.co> <MAILTO:a@b.co>', 'never')
      ).toBe('a@b.co a@b.co');
      // Its address is shown as written: no emphasis or escape inside it, while a character reference decodes
      expect(
        sanitizeForTextPreview(
          '<https://x.com/_a_> <https://x.com/\\_a> <https://x.com/&amp;b>',
          'never'
        )
      ).toBe('https://x.com/_a_ https://x.com/\\_a https://x.com/&b');
      expect(sanitizeForTextPreview('\\<https://x.com>', 'never')).toBe(
        '<https://x.com>'
      );
    });

    it('should decode character references', () => {
      expect(
        sanitizeForTextPreview(
          'a &amp; b &copy; &#x41; &#65; &mdash; &bogus; &#0;',
          'never'
        )
      ).toBe('a & b © A A — &bogus; \uFFFD');
      // A decoded character is text, never syntax
      expect(
        sanitizeForTextPreview('&#42;b&#42; &lt;b&gt;c&lt;/b&gt;', 'never')
      ).toBe('*b* <b>c</b>');
      // Inside code a reference is literal, and an escaped `&` starts none
      expect(sanitizeForTextPreview('`&amp;` &amp; \\&amp;', 'never')).toBe(
        '&amp; & &amp;'
      );
    });

    it('should drop raw-text element contents', () => {
      const input = 'Before <style>.a { color: red; }</style> after';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Before after');
    });

    it('should leave comparison operators alone', () => {
      const input = 'Value a < b and c > d here';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Value a < b and c > d here');
    });

    it('should strip HTML comments', () => {
      expect(sanitizeForTextPreview('Before <!-- hidden --> after')).toBe(
        'Before after'
      );
      // A `>` inside the comment must not end it early
      expect(sanitizeForTextPreview('Before <!-- a > b --> after')).toBe(
        'Before after'
      );
    });

    it('should render an unclosed inline opener literally', () => {
      // An opener with text before it must close on its own line or it is not a comment at all — verified against Obsidian's renderer
      expect(sanitizeForTextPreview('Visible %% rest of this line')).toBe(
        'Visible %% rest of this line'
      );
      expect(sanitizeForTextPreview('Visible <!-- rest of this line')).toBe(
        'Visible <!-- rest of this line'
      );
    });

    it('should hide everything after an unclosed block opener', () => {
      expect(sanitizeForTextPreview('Visible\n%%\nrest is hidden')).toBe(
        'Visible'
      );
      expect(sanitizeForTextPreview('Visible\n<!--\nrest is hidden')).toBe(
        'Visible'
      );
    });

    it('should treat a comment delimiter inside inline code as literal text', () => {
      expect(sanitizeForTextPreview('Code `%%` here.\nTail survives.')).toBe(
        'Code %% here. Tail survives.'
      );
      expect(sanitizeForTextPreview('Code `<!--` here.\nTail survives.')).toBe(
        'Code <!-- here. Tail survives.'
      );
    });

    it('should let a closer inside inline code close the comment', () => {
      // Only openers are code-aware. Obsidian renders this fixture as ``Alpha ` still hidden %% Beta`` — the comment ends at the backticked closer, the span's opening backtick is left unpaired and visible, and the trailing `%%` is an unclosed inline opener that stays literal
      expect(
        sanitizeForTextPreview('Alpha %% hidden `%%` still hidden %% Beta')
      ).toBe('Alpha ` still hidden %% Beta');
    });

    it('should keep text after a comment holding the other delimiter', () => {
      // The `%%` is comment text inside the HTML comment, so it opens nothing
      expect(sanitizeForTextPreview('A <!-- %% --> tail')).toBe('A tail');
      expect(sanitizeForTextPreview('B %% <!-- %% tail')).toBe('B tail');
    });

    it('should hide indented code holding a comment delimiter', () => {
      expect(
        sanitizeForTextPreview('C text\n\n    %% indented code\n\ntail')
      ).toBe('C text tail');
    });

    it('should not let an unpaired backtick shield later block syntax', () => {
      // A code span is line-bounded, so a stray backtick cannot swallow the table/heading/list markup that follows it
      expect(
        sanitizeForTextPreview(
          'Cost is 5` per unit\n\n| Item | Price |\n| --- | --- |\n| A | 1 |\n\nEnd `note` here'
        )
      ).toBe('Cost is 5` per unit End note here');
      expect(
        sanitizeForTextPreview(
          "Don't use ` here\n# Heading text\n- item with `code`"
        )
      ).toBe("Don't use ` here item with code");
    });

    it('should treat a wikilink followed by parentheses as a wikilink', () => {
      // The bracket-balanced link label matches a wikilink's inner brackets, so wikilink patterns must win — otherwise the URL is silently swallowed
      expect(
        sanitizeForTextPreview('[[Some Note]](https://example.com) tail')
      ).toBe('Some Note(https://example.com) tail');
      expect(sanitizeForTextPreview('[[Note|Alias]](url) tail')).toBe(
        'Alias(url) tail'
      );
      expect(sanitizeForTextPreview('![[img.png]](url) tail')).toBe(
        '(url) tail'
      );
    });

    it('should treat degenerate empty HTML comments as closed', () => {
      expect(sanitizeForTextPreview('Alpha <!--> Beta gamma')).toBe(
        'Alpha Beta gamma'
      );
      expect(sanitizeForTextPreview('Alpha <!---> Beta gamma')).toBe(
        'Alpha Beta gamma'
      );
      expect(sanitizeForTextPreview('Alpha <!----> Beta gamma')).toBe(
        'Alpha Beta gamma'
      );
    });

    it('should strip HTML declarations and processing instructions', () => {
      expect(sanitizeForTextPreview('<!DOCTYPE html> Some text')).toBe(
        'Some text'
      );
      expect(sanitizeForTextPreview('<?xml version="1.0"?> Some text')).toBe(
        'Some text'
      );
    });

    it('should not rewrite placeholder text an author wrote themselves', () => {
      expect(
        sanitizeForTextPreview('literal ¶¶LITERAL0¶¶ and `real` code')
      ).toBe('literal ¶¶LITERAL0¶¶ and real code');
      expect(sanitizeForTextPreview('literal §§ESCAPED0§§ and \\* star')).toBe(
        'literal §§ESCAPED0§§ and * star'
      );
      // A decoded reference is never read again, so it cannot complete a token
      expect(
        sanitizeForTextPreview('&sect;&sect;ESCAPED0&sect;&sect; and \\* star')
      ).toBe('§§ESCAPED0§§ and * star');
    });

    it('should keep Markdown syntax inside inline code literal', () => {
      expect(sanitizeForTextPreview('Literal `**bold**` span')).toBe(
        'Literal **bold** span'
      );
    });

    it('should strip link syntax when the link text contains brackets', () => {
      const input = '[[FR] Feature request](https://github.com/path/to/repo)';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('[FR] Feature request');
    });

    it('should strip image syntax when the alt text contains brackets', () => {
      const input = 'Image: ![Alt [1355x762]](https://example.org/a.png) end';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Image: end');
    });

    it('should handle code blocks with backticks', () => {
      const input = `Before code
\`\`\`
const x = 1;
\`\`\`
After code`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Before code After code');
    });

    it('should handle code blocks with tildes', () => {
      const input = `Before code
~~~
const x = 1;
~~~
After code`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Before code After code');
    });

    it('should handle callouts', () => {
      const input = `> [!NOTE]
> Callout content
> More content

Regular text`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Callout content More content Regular text');
    });

    it('should handle nested callouts', () => {
      const input = `> [!NOTE] Title
> Contents
>
> > [!DANGER] Title
> > Contents
> >
> > > [!TLDR] Title
> > > Contents`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Contents Contents Contents');
    });

    it('should handle double-nested blockquotes', () => {
      const input = '> > deeply nested';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('deeply nested');
    });

    it('should handle blockquotes', () => {
      const input = `> Quote line 1
> Quote line 2

Regular text`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Quote line 1 Quote line 2 Regular text');
    });

    it('should preserve escaped characters', () => {
      const input = 'This has \\*escaped\\* characters';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This has *escaped* characters');
    });

    it('should remove a block ID only where it ends a paragraph', () => {
      expect(sanitizeForTextPreview('Text with block ID ^block-123 here')).toBe(
        'Text with block ID ^block-123 here'
      );
      expect(sanitizeForTextPreview('end of para ^abc123')).toBe('end of para');
      expect(sanitizeForTextPreview('para\n^abc', 'never')).toBe('para');
      expect(sanitizeForTextPreview('- item ^abc\n- next', 'never')).toBe(
        'item next'
      );
      expect(sanitizeForTextPreview('x ^abc\n\ny', 'never')).toBe('x y');
      expect(sanitizeForTextPreview('x\n\n^abc\n\ny', 'never')).toBe('x y');
      expect(sanitizeForTextPreview('> ^abc', 'never')).toBe('');
      expect(sanitizeForTextPreview('q `a` ^abc', 'never')).toBe('q a');
    });

    it('should keep a block ID that does not end a paragraph', () => {
      expect(sanitizeForTextPreview('line one ^abc\nline two', 'never')).toBe(
        'line one ^abc line two'
      );
      expect(sanitizeForTextPreview('x ^abc \ny', 'never')).toBe('x ^abc y');
      expect(sanitizeForTextPreview('> para ^abc\nlazy', 'never')).toBe(
        'para ^abc lazy'
      );
      // Alone on the note's first line, there is no block before it to name
      expect(sanitizeForTextPreview('^abc', 'never')).toBe('^abc');
      expect(sanitizeForTextPreview('x ^a_b and x ^ab.c', 'never')).toBe(
        'x ^a_b and x ^ab.c'
      );
    });

    it('should drop the backslash of a hard line break', () => {
      expect(sanitizeForTextPreview('line one\\\nline two', 'never')).toBe(
        'line one line two'
      );
      expect(sanitizeForTextPreview('> a \\\nb', 'never')).toBe('a b');
      expect(sanitizeForTextPreview('- a \\\n  b', 'never')).toBe('a b');
      expect(sanitizeForTextPreview('a \\\n\tb', 'never')).toBe('a b');
      expect(sanitizeForTextPreview('a\\\r\nb', 'never')).toBe('a b');
    });

    it('should keep a backslash where the paragraph ends', () => {
      expect(sanitizeForTextPreview('end \\', 'never')).toBe('end \\');
      expect(sanitizeForTextPreview('a \\\n\nb', 'never')).toBe('a \\ b');
      expect(sanitizeForTextPreview('- a \\\n- b', 'never')).toBe('a \\ b');
      expect(sanitizeForTextPreview('a \\\n> b', 'never')).toBe('a \\ b');
    });

    it('should normalize multiple spaces', () => {
      const input = 'Text    with    multiple     spaces';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Text with multiple spaces');
    });

    it('should preserve multiple periods as-is', () => {
      const input = 'Text with... ellipsis';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Text with... ellipsis');
    });

    it('should truncate to 1000 characters', () => {
      const input = 'a'.repeat(1200);
      const result = sanitizeForTextPreview(input);
      expect(result.length).toBe(1001); // 1000 + ellipsis
      expect(result.endsWith('…')).toBe(true);
    });

    it('should trim trailing whitespace before ellipsis when truncating', () => {
      // Char 1000 lands right after a space: "word " is 5 chars, so 200 of them make 1000 chars ending with a space
      const input = 'word '.repeat(200) + 'extra';
      const result = sanitizeForTextPreview(input);
      // Should be "word word...word…" not "word word...word …"
      expect(result).not.toMatch(/\s…$/);
      expect(result.endsWith('…')).toBe(true);
    });

    it('should not add ellipsis for content under 1000 chars', () => {
      const input = 'Short content';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Short content');
      expect(result.endsWith('…')).toBe(false);
    });

    it('should ignore content past the input cap', () => {
      // Heading lines strip to nothing, so without the 20KB cap the marker below them would reach the preview — the accepted limitation, stated as a test
      const input =
        'Lead prose.\n' + '# Heading\n'.repeat(2500) + 'TAIL_MARKER';
      expect(sanitizeForTextPreview(input, 'never')).toBe('Lead prose.');
    });

    it('should keep prose from within the input cap', () => {
      const input = 'Lead prose.\n' + 'padding line\n'.repeat(2000);
      expect(sanitizeForTextPreview(input, 'never')).toMatch(
        /^Lead prose\. padding line/
      );
    });

    it('should not leak a code block the input cap cut in half', () => {
      // Cutting mid-block leaves the fence unclosed, which must hide the rest of the note rather than show the block body; heading padding keeps the output short enough for a leak to be visible
      const input =
        'Lead prose.\n' +
        '# Heading\n'.repeat(1900) +
        '```\n' +
        'SECRET_TOKEN=abcdef\n'.repeat(500) +
        '```\n';
      expect(sanitizeForTextPreview(input, 'never')).toBe('Lead prose.');
    });

    it('should not treat an indented closer within the cut window as leaving the fence open', () => {
      // A closer indented to match a fence nested in a list item must close the fence, or the block would run on and hide content that fits within the cap
      const input =
        'Lead prose.\n' +
        '- item:\n' +
        '    ```js\n' +
        '    const secret = 1;\n' +
        '    ```\n' +
        'padding line\n'.repeat(2000);
      expect(sanitizeForTextPreview(input, 'never')).toContain('padding line');
    });

    it('should omit first line when omitFirstLineInTextPreview is always', () => {
      const input = `First line
Second line
Third line`;
      const result = sanitizeForTextPreview(input, 'always');
      expect(result).toBe('Second line Third line');
    });

    it('should omit first line when it matches filename (ifMatchesTitle)', () => {
      const input = `My File
Content here`;
      const result = sanitizeForTextPreview(input, 'ifMatchesTitle', 'My File');
      expect(result).toBe('Content here');
    });

    it('should omit first line when it matches title value (ifMatchesTitle)', () => {
      const input = `Page Title
Content here`;
      const result = sanitizeForTextPreview(
        input,
        'ifMatchesTitle',
        undefined,
        'Page Title'
      );
      expect(result).toBe('Content here');
    });

    it('should not omit first line when it does not match (ifMatchesTitle)', () => {
      const input = `Different Title
Content here`;
      const result = sanitizeForTextPreview(
        input,
        'ifMatchesTitle',
        'Another Title'
      );
      expect(result).toBe('Different Title Content here');
    });

    it('should never omit first line when omitFirstLineInTextPreview is never', () => {
      const input = `My File
Content here`;
      const result = sanitizeForTextPreview(input, 'never', 'My File');
      expect(result).toBe('My File Content here');
    });

    it('should omit first line with CRLF when it matches filename (ifMatchesTitle)', () => {
      const input = 'My File\r\nContent here';
      const result = sanitizeForTextPreview(input, 'ifMatchesTitle', 'My File');
      expect(result).toBe('Content here');
    });

    it.each([
      '```\ncode\n```\n\nTitle\nbody',
      '    code\n\nTitle\nbody',
      '$$\nm\n$$\n\nTitle\nbody',
      '%%\nhidden\n%%\nTitle\nbody',
      '%% c %%\nTitle\nbody',
    ])(
      'should not count a hidden block or comment opening %j as the first line',
      (input) => {
        expect(sanitizeForTextPreview(input, 'always')).toBe('body');
      }
    );

    it.each([
      ['# Title\n\nBody para', 'Body para'],
      ['# Title\nline2\nline3', 'line2 line3'],
      ['![[img.png]]\nline2\nline3', 'line2 line3'],
      ['> [!note] T\n> body\n\nnext', 'body next'],
      ['- ![[img.png]]\nTitle\nbody', 'Title body'],
    ])(
      'should count a first line that strips to nothing in %j',
      (input, expected) => {
        expect(sanitizeForTextPreview(input, 'always')).toBe(expected);
      }
    );

    it('should compare the first line after a stripped heading with the title', () => {
      expect(
        sanitizeForTextPreview(
          '# Heading\nMy Note\nbody',
          'ifMatchesTitle',
          'My Note'
        )
      ).toBe('My Note body');
      expect(
        sanitizeForTextPreview(
          '- ![[img.png]]\nTitle\nbody',
          'ifMatchesTitle',
          'Title'
        )
      ).toBe('Title body');
    });

    it('should hide indented code that opens the note', () => {
      const body = '    INDENTED\n    MORE\n\nAFTER';
      expect(sanitizeForTextPreview(body, 'never')).toBe('AFTER');
      expect(
        sanitizeForTextPreview('---\ntitle: x\n---\n' + body, 'never')
      ).toBe('AFTER');
    });

    it('should keep backslashes inside inline code and before non-punctuation', () => {
      expect(sanitizeForTextPreview('Use `C:\\*x` here', 'never')).toBe(
        'Use C:\\*x here'
      );
      expect(sanitizeForTextPreview('path C:\\dir\\file end', 'never')).toBe(
        'path C:\\dir\\file end'
      );
    });

    it('should close a code span at a backtick after a backslash', () => {
      expect(sanitizeForTextPreview('x `a\\` y', 'never')).toBe('x a\\ y');
      expect(sanitizeForTextPreview('`a\\`', 'never')).toBe('a\\');
    });

    it('should drop leading lines that show nothing', () => {
      expect(sanitizeForTextPreview('>\n> Title\nbody', 'always')).toBe('body');
      expect(sanitizeForTextPreview('> \n>\n> Title\n> body', 'always')).toBe(
        'body'
      );
    });

    it('should keep the `>` of an arrow at the start of a line', () => {
      expect(sanitizeForTextPreview('-> arrow', 'never')).toBe('-> arrow');
    });

    it('should handle empty content', () => {
      expect(sanitizeForTextPreview('')).toBe('');
      expect(sanitizeForTextPreview('   ')).toBe('');
    });

    it('should handle complex mixed Markdown', () => {
      const input = `---
title: Test
---

# Heading

This is **bold** and *italic* text with a [[link]] and \`code\`.

- [ ] Task item
- Regular bullet

> [!NOTE]
> Callout content

\`\`\`js
const x = 1;
\`\`\`

More text with #tag and ==highlight==.`;

      expect(sanitizeForTextPreview(input)).toBe(
        'This is bold and italic text with a link and code. Task item Regular bullet Callout content More text with and highlight.'
      );
    });

    it('should handle nested Markdown syntax', () => {
      const input = '**This has *nested* formatting**';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('This has nested formatting');
    });

    it('should handle code blocks with different fence lengths', () => {
      const input = `Text
\`\`\`\`
Code with triple backticks inside \`\`\`
\`\`\`\`
After`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Text After');
    });

    it('should close an indented fence inside a list item', () => {
      // The closer at the fence's own indentation closes it; read as text, it would leave the block open and leak the code body, which the extractor treats as code
      const input = `- item:

    \`\`\`js
    const secret = 1;
    \`\`\`

Tail text.`;
      expect(sanitizeForTextPreview(input)).toBe('item: Tail text.');
    });

    it('should not let a comment inside an indented fence escape', () => {
      const input = `- item:

    \`\`\`js
    %%
    \`\`\`

Tail text.`;
      expect(sanitizeForTextPreview(input)).toBe('item: Tail text.');
    });

    it('should handle malformed/unclosed Markdown links', () => {
      const input = 'Text with [unclosed link and more text';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('Text with [unclosed link and more text');
    });

    it('should handle block IDs in prose', () => {
      // A caret attached to text (x^123) is no block ID
      expect(sanitizeForTextPreview('The value is x^123 or y^abc-def')).toBe(
        'The value is x^123 or y^abc-def'
      );
      // Mid-paragraph, a caret word after a space is text too
      expect(sanitizeForTextPreview('Some text ^block-id here')).toBe(
        'Some text ^block-id here'
      );
      expect(
        sanitizeForTextPreview('Press ^C to stop and x^2 and \\^abc def')
      ).toBe('Press ^C to stop and x^2 and ^abc def');
      expect(sanitizeForTextPreview('escaped \\^abc', 'never')).toBe(
        'escaped ^abc'
      );
    });

    it('should handle deeply nested Markdown syntax', () => {
      const input = '***___~~==deeply nested==~~___***';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('deeply nested');
    });

    it('should truncate emoji strings correctly at character boundary', () => {
      // 1001 emojis (each is 2 code units due to surrogate pairs)
      const input = '😀'.repeat(1001);
      const result = sanitizeForTextPreview(input);
      // Should be exactly 1000 emojis + ellipsis
      expect([...result].length).toBe(1001); // 1000 chars + ellipsis
      expect(result.endsWith('…')).toBe(true);
      // Verify no broken surrogate pairs (would show as replacement chars)
      expect(result).not.toContain('\uFFFD');
    });

    // Rows whose hidden code, math and comments match Obsidian 1.16.0 Reading view; a comment names the preview pattern behind any other difference in the text
    describe('Obsidian rendering parity', () => {
      it.each<[string, string]>([
        // Blank lines, and a quote inside a list item
        ['a $x\n\t\ny$ b', 'a b'],
        ['- a\n  ```\n  code\n\t\nAFTER', 'a AFTER'],
        ['- item\n\t> ```\n\t> code\n\t> ```\n- next', 'item next'],
        // No pattern strips ordered list markers, here and below
        [
          '1. item\n    > ```\n    > code\n    > ```\n2. next',
          '1. item 2. next',
        ],
        ['- item\n  > quote\n\n    continuation', 'item quote continuation'],
        ['- item\n> q\n\n    X\nAFTER', 'item q X AFTER'],
        ['- item\n> ```\n> code\n> ```\nAFTER', 'item AFTER'],
        ['- item\n> %%\n> hidden\n> %%\nAFTER', 'item AFTER'],
        [
          '1. one\n2. two\n> [!tip]\n> ```bash\n> npm i\n> ```\n\nAFTER',
          '1. one 2. two AFTER',
        ],
        // Where an unclosed block ends
        ['> ```\nCODE\nAFTER', ''],
        ['> ```\n> CODE\n\nAFTER', 'AFTER'],
        ['> ```\n> code\n$$\nm\n$$\nAFTER', 'AFTER'],
        ['1. a\n   ```\n   code\n  - b\n\nAFTER', '1. a b AFTER'],
        ['- a\n  - $$ b\n\n  parent text\n- next', 'a $$ b parent text next'],
        [
          '- a\n  - b\n    ```\n    code\n\n  parent text\n\nAFTER',
          'a b parent text AFTER',
        ],
        ['- item\n  ```\n  code\n\nAFTER', 'item AFTER'],
        ['- item\n  ```\n  code\n- next\n\nAFTER', 'item next AFTER'],
        ['- item\n$$\nx\n\nAFTER', 'item AFTER'],
        ['- item\n  ```\n  code\n```\nAFTER', 'item'],
        ['- item\n  ```\n  code\n\n```\nAFTER', 'item'],
        ['- item\n  $$\n  x\n\n$$\nAFTER', 'item'],
        ['- item\n  %%\n  hidden\n\n%%\nAFTER', 'item'],
        ['- item\n```\ncode\n\nmore\n```\nAFTER', 'item AFTER'],
        [
          '1. step\n\n```bash\nnpm i\n\nnpm test\n```\n\n2. next\n\nAFTER',
          '1. step 2. next AFTER',
        ],
        ['- a\n\t- b\n\t\t```\n\t\tcode\n\t- c\n- d', 'a b c d'],
        ['- item\n  ```\n  code\n> q\n  ```\nAFTER', 'item AFTER'],
        // A cut-off math opener is text
        [
          '- Food\n\t- $ Cheap\n\t- $$ Mid\n\n- Hotels\n\t- $$ Mid\n\t- $$$ Fancy\n\nAFTER',
          'Food $ Cheap $$ Mid Hotels $$ Mid $$$ Fancy AFTER',
        ],
        ['- a\n\t- $$ b\n\n- next', 'a $$ b next'],
        ['- $$ a\n\n1. next\n\nAFTER', '$$ a 1. next AFTER'],
        ['para\n\n$$ is what I paid', 'para $$ is what I paid'],
        ['$$ a', '$$ a'],
        [
          '- $$$ Fancy place\n- $$ Mid place\n- $ Cheap\n\nAFTER',
          '$$$ Fancy place $$ Mid place $ Cheap AFTER',
        ],
        [
          '- $ Cheap\n- $$ Mid\n- $$$ Fancy\n\nAFTER',
          '$ Cheap $$ Mid $$$ Fancy AFTER',
        ],
        ['- $$ a\n\nAFTER', '$$ a AFTER'],
        ['- item\n$$ a\n\nAFTER', 'item $$ a AFTER'],
        ['- item\n\n  $$\n\nAFTER', 'item $$ AFTER'],
        ['> $$ a\n\nAFTER', '$$ a AFTER'],
        ['> Prices:\n> $$ for two', 'Prices: $$ for two'],
        // A math opener that is not cut off
        ['- $$$ Fancy\n  more\n\nAFTER', 'AFTER'],
        ['- $$ a\n\n- next\n\nAFTER', 'next AFTER'],
        ['- $$ a\n  \n- next', 'next'],
        ['> $$ a\n>\n\nAFTER', 'AFTER'],
        ['- $$ a\n\n  b\n\nAFTER', 'AFTER'],
        ['$$ a\n\nAFTER', ''],
        // Fenced code
        ['para\n    ```\nX\n```\nAFTER', 'para ``` X'],
        [
          'Steps:\n\n1. ```bash\n   npm install\n   ```\n2. Then run',
          'Steps: 1. 2. Then run',
        ],
        ['```js`\nCODE\n```\nAFTER', '``js CODE'],
        ['~~~hi~~~\nCODE\nAFTER', ''],
        ['```\nCODE\n````\nAFTER', 'AFTER'],
        ['```\nCODE\n```` x\nAFTER', ''],
        ['```\nCODE\n    ```\nAFTER', ''],
        // Block math
        ['$$ not\nAFTER', ''],
        ['$$x$$ tail', 'tail'],
        ['$$\nM\ntext $$\nAFTER', 'AFTER'],
        ['$$\nM\n$$ x\n$$\nAFTER', 'AFTER'],
        ['$$\nMATH $$ more\nAFTER', ''],
        ['$$$\nM\n$$\nAFTER\n$$$\nTAIL', 'TAIL'],
        ['$$\nx \\$$\nAFTER\n$$\nEND', 'AFTER'],
        ['Intro\n$$\nx\n$$\nOutro', 'Intro Outro'],
        // Indented code
        ['para\n    X\nAFTER', 'para X AFTER'],
        // The heading pattern drops the heading line `H`
        ['# H\n    X\nAFTER', 'AFTER'],
        ['para\n%%\nc\n%% tail\n    X\nAFTER', 'para tail X AFTER'],
        ['para\n\n    X\n\nAFTER', 'para AFTER'],
        ['    INDENTED\n    MORE\n\nAFTER', 'AFTER'],
        ['para\n\n\tTAB\n\nAFTER', 'para AFTER'],
        // List state
        ['1. a\n  ```\n  code\n\nmore\n  ```\nAFTER', '1. a AFTER'],
        ['1. a\n  %%\n  hidden\n\nmore\n  %%\nAFTER', '1. a AFTER'],
        ['1. a\n  $$\n  x\n\nmore\n  $$\nAFTER', '1. a more'],
        ['- item\n$$\nx\n$$\n\n    X\nAFTER', 'item X AFTER'],
        ['- item\n%%\nhidden\n\nmore hidden\n%%\nAFTER', 'item AFTER'],
        [
          '- [ ] task\n%% note to self\nhidden\n\nmore\n%%\n\nAFTER',
          'task AFTER',
        ],
        ['- a\n\t- ```\n\t  CODE\n\t  ```\n\t- sib\n- next', 'a sib next'],
        // Block comments
        ['%% 50% off\nhidden\n%%\nAFTER', '%% 50% off hidden'],
        ['%%\nhidden\n%%\nAFTER', 'AFTER'],
        ['<!--\nhidden\n-->\nAFTER', 'AFTER'],
        ['<!-- a --> tail\nAFTER', 'tail AFTER'],
        ['<!-->\nhidden\n-->\nAFTER', 'hidden --> AFTER'],
        ['- item\n\n    %%\n    text\n\nAFTER', 'item AFTER'],
        ['- a\n\t- b\n\t  %%\n\t  hidden\n\t  %%\n\t- c\n- d', 'a b c d'],
        ['- %%\n  hidden\n  %%\n- next', 'next'],
        ['para\n    %%\nhidden\n%%\nAFTER', 'para %% hidden'],
        ['> %%\n> hidden\n\nAFTER', 'AFTER'],
        ['> %%\n> hidden\n%%\nAFTER', ''],
        ['> %%\n> hidden\n%% tail\nAFTER', ''],
        ['%%\n```\n%%\nAFTER', 'AFTER'],
        ['%%\n\n    indented %%\n\nAFTER', 'AFTER'],
        ['> %%\n> ```\n> %%\n> AFTER', 'AFTER'],
        ['$$\n%%\n$$\nAFTER', 'AFTER'],
        ['<!-- a --> <!--\nhidden\n-->\nAFTER', 'AFTER'],
        // Inline comments; the heading pattern drops the heading line `H <!-- x`
        ['# H <!-- x\ny --> b', 'y --> b'],
        ['para <!-- x\nhidden\n--> tail\nAFTER', 'para tail AFTER'],
        [
          'para <!-- x\n- item --> tail\nAFTER',
          'para <!-- x item --> tail AFTER',
        ],
        // The embed pattern drops the embed Obsidian shows as an image
        [
          'para <!-- x\n$$\nm\n$$\n![[a.png]] MARKER --> tail',
          'para <!-- x MARKER --> tail',
        ],
        // Inline math
        ['a $\nx$ b', 'a b'],
        ['> a $x\n> $ b', 'a b'],
        ['- a $x\n  $ b', 'a b'],
        ['a $x\n  $ b', 'a $x $ b'],
        ['a $x^2$ b', 'a b'],
        ['Cost $5 and $10', 'Cost $5 and $10'],
        ['Price $5-$10 today', 'Price $5-$10 today'],
        ['a $ x$ b', 'a $ x$ b'],
        ['a $x$5 b', 'a $x$5 b'],
        ['a $x$y b', 'a y b'],
        ['a $$x$$ b $$y$$ c', 'a b c'],
        ['a $x\n\ny$ b', 'a $x y$ b'],
        // The heading pattern drops the heading line `H`
        ['a $x\n# H\ny$ b', 'a $x y$ b'],
        ['a $x\n***\ny$ b', 'a $x y$ b'],
        ['a $x\n> q y$ b', 'a $x q y$ b'],
        ['> a $x\n>\n> y$ b', 'a $x y$ b'],
        ['- a $x\n\t- b y$ c', 'a $x b y$ c'],
        // No pattern strips a setext underline, which Obsidian renders as a heading rule
        ['a $x\n=====\ny$ b', 'a $x ===== y$ b'],
        ['a $x\n<span>y</span>$ b', 'a b'],
        // The callout title pattern drops the title line
        [
          '> [!note] Budget: $500\n> We spent 300$ so far',
          'We spent 300$ so far',
        ],
        // The heading pattern drops the heading line `H $x`
        ['# H $x\ny$ b', 'y$ b'],
        ['a $x\ny$ b', 'a b'],
        ['a `$x` b$ c', 'a $x b$ c'],
        ['a [[x$y]] and $z$ b', 'a x$y and b'],
        ['a $x `y$` z', 'a ` z'],
        // The inline footnote pattern drops the footnote Obsidian renders as a reference number
        ['a ^[note $x] y$ b', 'a y$ b'],
        ['a $x\n```\ncode\n```\ny$ b', 'a $x y$ b'],
        ['a \\$x$ b', 'a $x$ b'],
        ['a $$ b', 'a $$ b'],
        // Quote prefixes
        ['a\n    > x', 'a > x'],
        // Comments cut in the same scan as the blocks, from the raw text
        [
          'text\n\n<!-- c --> %% x\nrest of note\nmore',
          'text %% x rest of note more',
        ],
        ['> ```\n    <!-- x -->', ''],
        [
          'para\n\n%% 50\\% off\nmore text\n\nAFTER',
          'para %% 50% off more text AFTER',
        ],
        [
          'Intro\n\n$$ a \\$$\nmore %%![[a.png]]%% MARKER\n\nTail',
          'Intro $$ a $$ more MARKER Tail',
        ],
        ['x <!-- a --> y <!-- b --> z', 'x y z'],
        // Escaped comment openers; closers ignore escapes
        ['a \\%%b%% c', 'a %%b%% c'],
        ['a \\<!-- b --> c', 'a <!-- b --> c'],
        ['a \\\\%%b%% c', 'a \\ c'],
        ['a %% x \\%% y %% b', 'a y %% b'],
        ['a <!-- x \\--> y --> b', 'a y --> b'],
        ['a \\`%%b%% c`', 'a ` c`'],
        // Inline code spans
        ['``a`b`` **c**', 'a`b c'],
        ['`a``b`', 'a``b'],
        ['`` ` ``', '`'],
        ['``a`b', '`ab'],
        ['```a`', '``a'],
        ['`a`b`', 'ab`'],
        ['a``b``c``', 'abc``'],
        ['\\``foo`', '`foo'],
        ['x ``` y ` z ` w', 'x ``y z ` w'],
        ['x`` y ``z', 'xyz'],
        ['x` y`z', 'x yz'],
        ['%%\nx ` %% `y` z', 'y z'],
        // A backslash inside code is literal, so it cannot escape the closing backtick
        ['x `a\\`b` y', 'x a\\b` y'],
        // A block opened at a parent item's indent after a nested item; no pattern strips the ordered list markers
        [
          '1. Install deps\n   - note: needs node 20\n   ```bash\n   npm install\n\n   npm run build\n   ```\n2. Next\n\nAFTER',
          '1. Install deps note: needs node 20 2. Next AFTER',
        ],
        [
          '- a\n  - b\n  ```yaml\n  - key: value\n  - other: thing\n  ```\n- next\n\nAFTER',
          'a b next AFTER',
        ],
        [
          '- a\n  - b\n\n  parent text\n\n  ```js\n  const x = 1;\n\n  const y = 2;\n  ```\n- next',
          'a b parent text next',
        ],
        ['- a\n  - b\n\n  > quote\n\n    X\n\nAFTER', 'a b quote X AFTER'],
        // Raw HTML blocks
        [
          '<pre><code>```js\ncode\n```</code></pre>\n\nProse after the example.\n\nMore prose.',
          'Prose after the example. More prose.',
        ],
        ['<script>\n```\n</script>\n\nAFTER', 'AFTER'],
        ['<style>\n%%\n</style>\n\nAFTER', 'AFTER'],
        ['<textarea>\n```\n</textarea>\n\nAFTER', 'AFTER'],
        ['<pre>\n```\n\nstill pre\n</pre> tail\n\nAFTER', 'tail AFTER'],
        ['<PRE>\nMARKER\n</Pre> tail\n\nAFTER', 'tail AFTER'],
        ['<pre>\n%%\n</pre>\nAFTER %% x\n\nTAIL', 'AFTER %% x TAIL'],
        ['para\n<pre>\n```\n</pre>\nAFTER', 'para AFTER'],
        ['> <pre>\n> ```\n> </pre>\n\nAFTER', 'AFTER'],
        ['- item\n<pre>\n```\n</pre>\n\n    X\nAFTER', 'item'],
        // The heading pattern drops the heading line `H`
        ['- # H\n<pre>\n```\n</pre>\n\nAFTER', ''],
        ['para\n<?php x ?> tail\nmore', 'para tail more'],
        ['para\n<!DOCTYPE html> tail\nmore', 'para tail more'],
        ['para\n<![CDATA[ x ]]> tail\nmore', 'para tail more'],
        ['para\n<?php\n```\n?> tail\n\nAFTER', 'para tail AFTER'],
        ['<!X y\n```\nz> tail\n\nAFTER', 'tail AFTER'],
        ['<![CDATA[ a\n```\nb ]]> tail\n\nAFTER', 'tail AFTER'],
        ['<? a\n\nb ?> c', 'c'],
        ['a\n<!x>\nb', 'a b'],
        ['a\n<!1>\nb', 'a <!1> b'],
        ['- item\n<!DOCTYPE x>\n```\nq', 'item'],
        ['> <?php\nlazy ?> t\n\nAFTER', 't AFTER'],
        // Raw HTML blocks shown as text, where no block opens
        ['<div>\n```\n</div>\n\nAFTER', '``` AFTER'],
        ['para\n<meta>\n```\n\nAFTER', 'para ``` AFTER'],
        ['para\n</pre>\n```\n\nAFTER', 'para ``` AFTER'],
        ['para\n<search>\n```\n\nAFTER', 'para'],
        ['para\n</script>\n```\n\nAFTER', 'para'],
        ['<DIV class="x">\n```\n\nAFTER', '``` AFTER'],
        ['   <div>\n```\n\nAFTER', '``` AFTER'],
        ['<div>\nx\t\n\t\n```\n\nAFTER', 'x ``` AFTER'],
        ['<div>\n%% a %%\n</div>', '%% a %%'],
        ['<div>\n<!--\nx\n-->\n</div>\n\nAFTER', 'AFTER'],
        ['<div>\n<!-- a --> b\n</div>', 'b'],
        ['> ```\n> code\n<div>\nAFTER', 'AFTER'],
        ['> %%\n> hidden\n<div>\nAFTER', 'AFTER'],
        ['> <div>\n> x\n<div>\n```\nAFTER', 'x ``` AFTER'],
        ['> <div>\n> x\n<span>\n```\nAFTER', 'x'],
        // A lone tag opens a shown block only where no paragraph is open
        ['para\n<span>\n```\nAFTER', 'para'],
        ['> ```\n> code\n<span>\nAFTER', ''],
        ['---\n<span>\n```\n\nAFTER', '``` AFTER'],
        ['- <span>\n  ```\n\nAFTER', '``` AFTER'],
        ['- item\n\n  <span>\n  ```\n\nAFTER', 'item ``` AFTER'],
        ['<custom-tag a="1" b=\'2\' c=3 d>\n```\n\nAFTER', '``` AFTER'],
        ['</span>\n```\n\nAFTER', '``` AFTER'],
        ['</script>\n```\n\nAFTER', '``` AFTER'],
        ['<span/>\n```\n\nAFTER', '``` AFTER'],
        ['<span>x</span>\n```\nAFTER', 'x'],
        ['<span\n```\n\nAFTER', '<span'],
        // A tab-only line where no paragraph is open
        ['para\n\n\t\n    X\n\nAFTER', 'para AFTER'],
        ['\t\n    X\nAFTER', 'AFTER'],
      ])('should render %j as %j', (input, expected) => {
        expect(sanitizeForTextPreview(input, 'never')).toBe(expected);
      });
    });

    // Each row shows its code, math, comment or raw HTML block differently from Obsidian 1.16.0 Reading view; the comment says what Obsidian shows
    describe('Accepted differences from Obsidian', () => {
      it.each<[string, string]>([
        // Obsidian shows `X` as code
        ['> ```\n> code\n    X\nAFTER', 'X AFTER'],
        // Obsidian renders math: the end trim leaves `$$ a\n` indistinguishable from `$$ a`
        ['$$ a\n', '$$ a'],
        // Obsidian renders math
        ['- $$ a\n  ', '$$ a'],
        // Obsidian shows `code` as code: indented 8 spaces inside a list item
        ['1. item\n\n        code\n\nAFTER', '1. item code AFTER'],
        // Obsidian ends the list at ` b`, so `code` is code
        ['1. a\n\n b\n\n    code\n\nAFTER', '1. a b code AFTER'],
        // Obsidian reads no list marker wider than 9 digits, so the fence is code
        [
          '1234567890. item\n    ```\n    code\n    ```\nAFTER',
          '1234567890. item ``` code ``` AFTER',
        ],
        // Obsidian opens no list at `2.` inside a paragraph, so `code` is code
        ['para\n2. item\n\n    code\n\nAFTER', 'para 2. item code AFTER'],
        // Obsidian shows `code` as code after a table
        ['| a | b |\n| - | - |\n    code\n\nAFTER', 'code AFTER'],
        // Obsidian hides `CODE`: two markers on one line
        ['- - ```\n    CODE\n    ```\n- next', '- ``` CODE next'],
        // Obsidian reads the fence past the content offset as paragraph text, where the ``` pair shows `code` as an inline code span
        ['- a\n      ```\n      code\n      ```\n- b', 'a b'],
        // Obsidian `item`: an unclosed `<!--` hides the rest of the note
        ['- item\n  <!--\n  hidden\n- next\n\nAFTER', 'item next AFTER'],
        // Obsidian `AFTER`: a `%%` after a block comment's closer opens a comment that runs to the next `%%`
        ['%%\nhidden\n%% %%\nmore\n%%\nAFTER', '%% more'],
        // Obsidian shows `X` as code
        ['<!-- c --> t\n    X\nAFTER', 't X AFTER'],
        // Obsidian shows `<!-->` as text
        ['a <!--> b', 'a b'],
        // Obsidian `a $x y$ b`: emphasis around an unbalanced `$` shields it
        ['a **$x** y$ b', 'a ** b'],
        // Obsidian `a %% y$ b`: the math opens before the comment
        ['a $x %%c$%% y$ b', 'a b'],
        // Obsidian renders math
        ['a $x\n%%c%%\ny$ b', 'a $x y$ b'],
        // Obsidian renders math: `2.` does not end the paragraph
        ['a $x\n2. y$ b', 'a $x 2. y$ b'],
        // Obsidian renders math: an indented marker with no list open does not end the paragraph
        ['a $x\n    - y$ b', 'a $x y$ b'],
        // Obsidian renders math: a lazy line continues the paragraph
        ['> a $x\ny$ b', 'a $x y$ b'],
        // Obsidian `a $x y$ b`: a tab-only line inside a list item ends the paragraph
        ['- a $x\n\t\n  y$ b', 'a b'],
        // Obsidian renders math: the item's indentation is not whitespace before the closer
        ['- a\n\n  b $x\n  $ c', 'a b $x $ c'],
        // Obsidian `item quote`: a quote after a tab keeps its `>`
        ['- item\n\t> quote', 'item > quote'],
        // Obsidian `**bold** text AFTER`: no Markdown inside a shown raw HTML block is parsed, while the preview's patterns still strip it
        ['<div>\n**bold** text\n</div>\n\nAFTER', 'bold text AFTER'],
        // Obsidian `x a y`: a link destination may open on the next line, while the preview reads no link across a line break
        ['x [a](\nb) y', 'x [a]( b) y'],
        // Obsidian ``: an unclosed `<!--` inside a raw HTML block hides the rest of the note
        ['<pre>\n<!--\n</pre>\n\nAFTER', 'AFTER'],
      ])('should render %j as %j', (input, expected) => {
        expect(sanitizeForTextPreview(input, 'never')).toBe(expected);
      });
    });
  });

  // Whether to read the note at all is the caller's to decide, and content-loader's suite covers it
  describe('loadNoteContentPreview', () => {
    let mockApp: App;
    let mockFile: TFile;

    beforeEach(() => {
      mockApp = new App();
      mockFile = new TFile();
      mockFile.path = 'test.md';
      mockFile.basename = 'test';
    });

    it('should build the preview from the note content', async () => {
      mockApp.vault.cachedRead = vi.fn().mockResolvedValue('File content');

      const result = await loadNoteContentPreview(mockFile, mockApp, 'never');

      expect(result).toBe('File content');
      expect(mockApp.vault.cachedRead).toHaveBeenCalledWith(mockFile);
    });

    it('should omit the first line when told to always', async () => {
      mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`First line
Second line`);

      const result = await loadNoteContentPreview(mockFile, mockApp, 'always');

      expect(result).toBe('Second line');
    });

    it('should omit a first line matching the file name (ifMatchesTitle)', async () => {
      mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`My File
Content`);

      const result = await loadNoteContentPreview(
        mockFile,
        mockApp,
        'ifMatchesTitle',
        'My File'
      );

      expect(result).toBe('Content');
    });

    it('should omit a first line matching the title (ifMatchesTitle)', async () => {
      mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`Title Here
Content`);

      const result = await loadNoteContentPreview(
        mockFile,
        mockApp,
        'ifMatchesTitle',
        undefined,
        'Title Here'
      );

      expect(result).toBe('Content');
    });

    it('should sanitize the note Markdown', async () => {
      mockApp.vault.cachedRead = vi.fn().mockResolvedValue(`---
title: Test
---

# Heading

**Bold** and *italic* text`);

      const result = await loadNoteContentPreview(mockFile, mockApp, 'never');

      expect(result).toBe('Bold and italic text');
    });

    it('should reject when the read fails', async () => {
      mockApp.vault.cachedRead = vi
        .fn()
        .mockRejectedValue(new Error('Read failed'));

      await expect(
        loadNoteContentPreview(mockFile, mockApp, 'never')
      ).rejects.toThrow('Read failed');
    });

    it('should collapse note content line breaks into a single-line preview', async () => {
      mockApp.vault.cachedRead = vi
        .fn()
        .mockResolvedValue('Line one\nLine two\n\n\nLine three');

      const result = await loadNoteContentPreview(mockFile, mockApp, 'never');

      expect(result).toBe('Line one Line two Line three');
    });
  });
});
