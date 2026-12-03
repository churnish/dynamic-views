import { vi } from 'vitest';
import {
  sanitizeForTextPreview,
  loadNoteContentPreview,
} from '../../src/core/text-preview';
import { LOAD_SLICE_MS } from '../../src/utils/load-slice';
import { App, TFile } from 'obsidian';
import { flushMicrotasks } from '../helpers/async';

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

    it('should show a wikilink heading reference as Reading view does', () => {
      const input = 'See [[Note#Heading]] for details';
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('See Note > Heading for details');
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

    // A checkbox with nothing after it, not even a space, is text, as Reading view shows it
    it('should keep a checkbox with nothing after it', () => {
      expect(sanitizeForTextPreview('- [ ]')).toBe('[ ]');
      expect(sanitizeForTextPreview('- [x]')).toBe('[x]');
      expect(sanitizeForTextPreview('- [-]')).toBe('[-]');
      expect(sanitizeForTextPreview('  - [ ]')).toBe('[ ]');
      expect(sanitizeForTextPreview('* [ ]')).toBe('[ ]');
      expect(sanitizeForTextPreview('1. [ ]')).toBe('1. [ ]');
      expect(sanitizeForTextPreview('2) [x]')).toBe('2) [x]');
      expect(sanitizeForTextPreview('- [ ]\n- b')).toBe('[ ] b');
      expect(sanitizeForTextPreview('- [ ]\n  text')).toBe('[ ] text');
      expect(sanitizeForTextPreview('[ ]')).toBe('');
      expect(sanitizeForTextPreview('[x]')).toBe('');
    });

    // The note's last line keeps its trailing space or tab, so the task stays empty
    it('should strip empty tasks', () => {
      expect(sanitizeForTextPreview('- [ ] ')).toBe('');
      expect(sanitizeForTextPreview('- [ ]\t')).toBe('');
      expect(sanitizeForTextPreview('- [x] \n\n')).toBe('');
      expect(sanitizeForTextPreview('- [ ] \r\n')).toBe('');
      expect(sanitizeForTextPreview('1. [ ] ')).toBe('1.');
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
      expect(sanitizeForTextPreview('- [ ] \nSome other content')).toBe(
        'Some other content'
      );
      expect(sanitizeForTextPreview('- [ ]\nSome other content')).toBe(
        '[ ] Some other content'
      );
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
-    > more indented
- [ ]   >checkbox indented`;
      const result = sanitizeForTextPreview(input);
      expect(result).toBe('indented more indented checkbox indented');
    });

    // A run of `=` or `-` under a paragraph of one line makes it a heading, dropped as a `#` heading is
    it.each<[string, string]>([
      ['Title\n===\nbody', 'body'],
      ['Title\n---\nbody', 'body'],
      ['a\n=\nb', 'b'],
      ['a\n-\nb', 'b'],
      ['*a*\n===\nb', 'b'],
      ['> a\n===\nc', 'c'],
      ['> a\n> ---\nb', 'b'],
      ['- a\n===\nc', 'c'],
      ['- a\n  --\nb', 'b'],
      ['1. a\n   ==\nb', '1. b'],
      ['1. a\n  ==\nb', '1. b'],
      ['a\n===\n===\nb', '=== b'],
      ['a\n===\nb\n---\nc', 'c'],
      // Not under a paragraph of one line, past its text's column, followed by a space, or a lazy `---` or `-`
      ['a\nb\n===\nc', 'a b === c'],
      ['a\nb\n--\nc', 'a b -- c'],
      ['a\n\n===\nb', 'a === b'],
      ['a\n   ==\nb', 'a == b'],
      ['a\n\t==\nb', 'a == b'],
      ['- a\n   ==\nb', 'a == b'],
      ['a\n== \nb', 'a == b'],
      ['a\n== x\nb', 'a == x b'],
      ['> a\n---\nc', 'a c'],
      ['> a\n-\nc', 'a c'],
    ])('should drop the setext heading in %j', (input, expected) => {
      expect(sanitizeForTextPreview(input, 'never')).toBe(expected);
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
      // A table does not interrupt a paragraph, so a blank line comes before it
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

    it('should show degenerate inline HTML comments as text, cutting only the empty comment', () => {
      expect(sanitizeForTextPreview('Alpha <!--> Beta gamma')).toBe(
        'Alpha <!--> Beta gamma'
      );
      expect(sanitizeForTextPreview('Alpha <!---> Beta gamma')).toBe(
        'Alpha <!---> Beta gamma'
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

    // The dropped heading is the first line, so the line under it stays
    it.each(['# Title\nbody\nmore', 'Title\n===\nbody\nmore'])(
      'should count the heading opening %j as its first line',
      (input) => {
        expect(sanitizeForTextPreview(input, 'always')).toBe('body more');
        expect(sanitizeForTextPreview(input, 'ifMatchesTitle', 'body')).toBe(
          'body more'
        );
      }
    );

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
      ['a | b\n- | -\nTitle\nbody', 'Title body'],
    ])(
      'should count a first line that strips to nothing in %j',
      (input, expected) => {
        expect(sanitizeForTextPreview(input, 'always')).toBe(expected);
      }
    );

    it.each([
      ['<div>\nTitle\n</div>\n\nbody', 'body'],
      ['<div align="center">\n\nTitle\n\n</div>\n\nbody', 'body'],
      ['<span>\nTitle\n</span>\n\nbody', 'body'],
      ['<div><span>\nTitle\n</span></div>\n\nbody', 'body'],
      ['<br>\nTitle\nbody', 'body'],
      ['> <div>\n> Title\n> </div>\n\nbody', 'body'],
      [
        '<details>\n<summary>Title</summary>\nhidden\n</details>\n\nbody',
        'body',
      ],
      ['<audio>\n\nTitle\nbody', 'body'],
      ['<audio src="a.mp3"></audio>\nTitle\nbody', 'body'],
      ['<audio data-controls>\n\nTitle\nbody', 'body'],
      ['<audio title="no controls">\n\nTitle\nbody', 'body'],
      ['<noscript>\nTitle\n</noscript>\n\nbody', 'body'],
    ])(
      'should not count a line of tags that draw nothing, opening %j, as the first line',
      (input, expected) => {
        expect(sanitizeForTextPreview(input, 'always')).toBe(expected);
      }
    );

    it.each([
      ['<img src="banner.png">\nTitle\nbody', 'Title body'],
      ['<hr>\nTitle\nbody', 'Title body'],
      ['<video src="clip.mp4"></video>\nTitle\nbody', 'Title body'],
      [
        '<iframe src="https://example.com"></iframe>\nTitle\nbody',
        'Title body',
      ],
      ['<div>\n<img src="banner.png">\nTitle\n</div>\n\nbody', 'Title body'],
      ['<canvas>\n\nTitle\nbody', 'Title body'],
      ['<canvas></canvas>\nTitle\nbody', 'Title body'],
    ])(
      'should count a line of tags that draws something, opening %j, as the first line',
      (input, expected) => {
        expect(sanitizeForTextPreview(input, 'always')).toBe(expected);
      }
    );

    it('should count an `<audio>` line as the first line only when it has `controls`, which draw a player', () => {
      expect(sanitizeForTextPreview('<audio>\n\nTitle\nbody', 'always')).toBe(
        'body'
      );
      expect(
        sanitizeForTextPreview('<audio controls>\n\nTitle\nbody', 'always')
      ).toBe('Title body');
      expect(
        sanitizeForTextPreview(
          '<audio controls="" src="a.mp3"></audio>\nTitle\nbody',
          'always'
        )
      ).toBe('Title body');
    });

    it('should compare the first text after a line of tags with the title', () => {
      expect(
        sanitizeForTextPreview(
          '<div>\nMy Note\n</div>\n\nbody',
          'ifMatchesTitle',
          'My Note'
        )
      ).toBe('body');
    });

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
        // A quote opened up to 3 columns past the item's text offset, a tab included
        ['- item\n\t> quote', 'item quote'],
        ['- a\n    > q', 'a q'],
        ['- a\n\n    > q', 'a q'],
        ['1. a\n    > q', '1. a q'],
        ['- a\n     > q', 'a q'],
        ['10. a\n       > q', '10. a q'],
        ['- a\n    > q\n    > r', 'a q r'],
        ['- a\n  - b\n      > q', 'a b q'],
        // Past that, the `>` is paragraph text
        ['- a\n      > q', 'a > q'],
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
        // The text after a comment's closer is raw HTML, where an unclosed `<!--` runs only to the end of that line
        ['<!-- a --> <!--\nhidden\n-->\nAFTER', 'hidden --> AFTER'],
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
        // The setext heading `a $x` is dropped as a `#` heading is
        ['a $x\n=====\ny$ b', 'y$ b'],
        // Under a paragraph of two lines a run of `=` or `-` is text, which math, a comment, a block ID or a hard break reads past
        ['a $x\nb\n===\nc$ d', 'a d'],
        ['a $x\nb\n--\nc$ d', 'a d'],
        ['a\nb $x\n===\nc$ d', 'a b d'],
        ['> a $x\n> b\n> ===\n> c$ d', 'a d'],
        ['- a $x\n  b\n  ===\n  c$ d', 'a d'],
        ['x\n===\na $b\n===\nc$ d', 'c$ d'],
        ['a <!-- x\nb\n===\n--> c', 'a c'],
        ['a <!-- x\n===\n--> c', '--> c'],
        // A fence, math block, block comment or indented code block directly above is no line of the paragraph
        ['```\nc\n```\na <!-- x\n===\n-->\nb', '--> b'],
        ['$$\nm\n$$\na <!-- x\n===\n-->\nb', '--> b'],
        ['%%\nc\n%%\na <!-- x\n===\n-->\nb', '--> b'],
        ['<!--\nc\n-->\na <!-- x\n===\n-->\nb', '--> b'],
        ['    code\na <!-- x\n===\n-->\nb', '--> b'],
        ['```\nc\n```\na <video>x\n===\n</video>\nb', 'b'],
        ['a\nb ^abc\n===', 'a b ^abc ==='],
        ['a\nb\\\n===', 'a b ==='],
        ['a ^abc\nb', 'a ^abc b'],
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
        // An inline comment closes at its first `--`, and only when a `>` follows; `<!-->` and `<!--->` are text
        ['a <!-- x -- y --> b', 'a <!-- x -- y --> b'],
        ['a <!--> b', 'a <!--> b'],
        ['a <!---> b', 'a <!---> b'],
        ['a <!----> b', 'a b'],
        ['a <!--x---> b', 'a <!--x---> b'],
        ['- a <!-- x -- y --> b', 'a <!-- x -- y --> b'],
        // A comment opening a line is an HTML block, which reads the browser's comment rules instead
        ['<!-- x -- y --> b\nc', 'b c'],
        ['<!--> x\nb', 'x b'],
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
        // HTML elements whose content Reading view hides: a closed `<details>` shows only its first `<summary>`, and an element with no end tag ends with its block
        ['a <details><summary>S</summary>x</details> b', 'a S b'],
        ['a <details>x</details> b', 'a b'],
        ['a <DETAILS>x</DETAILS> b', 'a b'],
        [
          '<details>\n<summary>S</summary>\nbody\n</details>\n\nAFTER',
          'S AFTER',
        ],
        [
          '<details>\n<summary>S</summary>\n\nbody\n\n</details>\n\nAFTER',
          'S body AFTER',
        ],
        ['<details open>\n<summary>S</summary>\nbody\n</details>', 'S body'],
        ['<details>\nbody\n</details>', ''],
        [
          '<details><summary>A</summary><details open><summary>B</summary>c</details>after</details> z',
          'A z',
        ],
        ['<details>x<summary>S</summary>y</details> z', 'S z'],
        [
          '<details><summary>S1</summary><summary>S2</summary>y</details> z',
          'S1 z',
        ],
        [
          '<details>\n<summary>S</summary>\n- one\n- two\n</details>\n\nAFTER',
          'S AFTER',
        ],
        ['<details>\n<summary>S</summary>\n%% c %%\nbody\n</details>', 'S'],
        ['a <details data-x="open">x</details> b', 'a b'],
        ['a <details class=" open">x</details> b', 'a b'],
        ['a <details/> b', 'a'],
        ['a <detailsx>x</detailsx> b', 'a x b'],
        ['a `<details>` b', 'a <details> b'],
        ['a \\<details>x</details> b', 'a <details>x b'],
        ['a <details>x \\</details> y</details> z', 'a z'],
        ['a <details>`</details>` c</details> d', 'a d'],
        [
          '- item <details><summary>S</summary>x</details> tail\n- next',
          'item S tail next',
        ],
        [
          '> <details>\n> <summary>S</summary>\n> body\n> </details>\n\nAFTER',
          'S AFTER',
        ],
        ['a <details>x b\nline2\n\nNEXT', 'a NEXT'],
        ['<details>\nx\n# H\nmore\n\nNEXT', 'NEXT'],
        ['- a <details>x\n- b\n\nNEXT', 'a b NEXT'],
        ['> a <details>x\n> b\n\nNEXT', 'a NEXT'],
        ['a <details>x\n```\ncode\n```\nb', 'a b'],
        ['a <details>x\n<div>\ny\n\nNEXT', 'a y NEXT'],
        ['a <dialog>x</dialog> b', 'a b'],
        ['a <dialog open>x</dialog> b', 'a x b'],
        ['a <dialog data-open>x</dialog> b', 'a b'],
        ['<dialog>\nbody\n</dialog>\n\nAFTER', 'AFTER'],
        ['a <dialog>x b\n\nNEXT', 'a NEXT'],
        ['a <title><b>x</b></title> b', 'a b'],
        ['<title>\nbody\n</title>\n\nAFTER', 'AFTER'],
        ['a <title>x</TITLE> y', 'a y'],
        ['a <title>x</title y> z', 'a'],
        ['a <title>x <!-- c --> y</title> b', 'a b'],
        ['<title>\nx\n\nbody\n\n</title>', 'body'],
        ['a <iframe>x <b>y</b></iframe> b', 'a b'],
        ['a <iframe>x</iframe > z', 'a z'],
        ['a <iframe src="https://example.com"> b\n\nNEXT', 'a NEXT'],
        ['<iframe>\nbody\n</iframe>\n\nAFTER', 'AFTER'],
        ['a <noframes>x</noframes> b', 'a b'],
        ['<noframes>\nbody\n</noframes>\n\nAFTER', 'AFTER'],
        // Reading view renders each top-level block on its own, so an element never runs past its block: the blocks after it show
        [
          'Before\n\n<details><summary>Sum</summary>\n\nHidden body\n\n</details>\n\nAfter',
          'Before Sum Hidden body After',
        ],
        [
          '<details><summary>S</summary>\n\n- item1\n- item2\n\n</details>\n\nAFTER',
          'S item1 item2 AFTER',
        ],
        // The heading pattern drops the heading line `Heading`
        [
          '<details><summary>S</summary>\n\n# Heading\n\n</details>\n\nAFTER',
          'S AFTER',
        ],
        [
          '<details><summary>S</summary>\n\n```\ncode\n```\n\nP2\n\n</details>\n\nAFTER',
          'S P2 AFTER',
        ],
        [
          '<details><summary>S</summary>\n\n$$\nm\n$$\n\nP2\n\n</details>\n\nAFTER',
          'S P2 AFTER',
        ],
        [
          '<details><summary>S</summary>\n\nP1 </details>\n\nAFTER',
          'S P1 AFTER',
        ],
        [
          '<details><summary>S</summary>\n\nP1\nP2</details>\n\nAFTER',
          'S P1 P2 AFTER',
        ],
        [
          '<details><summary>S</summary>\n\nP1\n</details>\nP2\n\nAFTER',
          'S P1 P2 AFTER',
        ],
        ['<details><summary>S</summary>\n\nP1\n\nP2', 'S P1 P2'],
        [
          '<details><summary>S</summary>\n\n<details><summary>T</summary>\n\nP1\n\n</details>\n\nP2\n\n</details>\n\nAFTER',
          'S T P1 P2 AFTER',
        ],
        [
          '<details open><summary>S</summary>\n\nP1\n\n</details>\n\nAFTER',
          'S P1 AFTER',
        ],
        [
          '<details open><summary>S</summary>\n\n<details><summary>T</summary>\n\nP1\n\n</details>\n\nP2\n\n</details>\n\nAFTER',
          'S T P1 P2 AFTER',
        ],
        [
          'a <details><summary>S</summary>x\n\nP1\n\n</details> c\n\nAFTER',
          'a S P1 c AFTER',
        ],
        ['<dialog>\n\nP1\n\n</dialog>\n\nAFTER', 'P1 AFTER'],
        ['<dialog open>\n\nP1\n\n</dialog>\n\nAFTER', 'P1 AFTER'],
        ['<title>\n\nP1\n\n</title>\n\nAFTER', 'P1 AFTER'],
        ['a <title>x\n\nP1\n\n</title> c\n\nAFTER', 'a P1 c AFTER'],
        ['<iframe>\n\nP1\n\n</iframe>\n\nAFTER', 'P1 AFTER'],
        ['<noframes>\n\nP1\n\n</noframes>\n\nAFTER', 'P1 AFTER'],
        ['- a <dialog>x\n- b\n\nNEXT', 'a b NEXT'],
        // Emphasis that leaves a list marker character at the start of a line
        ['*-*', '-'],
        ['*-* x', '- x'],
        ['a\n*-*\nb', 'a - b'],
        ['*+*', '+'],
        ['_-_', '-'],
        ['*- x*', '- x'],
        ['**-**', '-'],
        ['* a *b*', 'a b'],
        // Two or more list markers on one line open nested items, each with any task checkbox
        ['- - [ ] x', 'x'],
        ['- - x', 'x'],
        ['- - - x', 'x'],
        ['* - + x', 'x'],
        ['- - [x] done', 'done'],
        ['  - - [ ] nested', 'nested'],
        ['> - - [ ] x', 'x'],
        ['-  -  [ ]  x', 'x'],
        ['- -[ ] x', '-[ ] x'],
        ['- - [ ]x', '[ ]x'],
        ['- - [] x', '[] x'],
        ['- [ ]x', '[ ]x'],
        ['-[ ] x', '-[ ] x'],
        ['- [ ] [x] y', '[x] y'],
        ['- [ ] - [ ] x', 'x'],
        ['- -', ''],
        ['- * x', 'x'],
        ['+ + x', 'x'],
        ['- - ```\n    CODE\n    ```\n- next', 'next'],
        ['- - $$\n    m\n    $$\n- next', 'next'],
        ['- - %%\n    c\n    %%\n- next', 'next'],
        ['- - <pre>\n    c\n    </pre>\n- next', 'next'],
        ['- -\n    ```\n    code\n    ```\nAFTER', 'AFTER'],
        ['- - x\n    cont $a\n    b$ end', 'x cont end'],
        ['- - > q', 'q'],
        ['- - [ ] > q', 'q'],
        // No pattern strips ordered list markers
        ['1. - [ ] x', '1. x'],
        ['- 1. [ ] x', '1. x'],
        ['1. 2. x', '1. 2. x'],
        ['1. > q', '1. q'],
        ['1) - x', '1) x'],
        // A link label runs across the lines of its paragraph
        ['x [a\nb](https://example.com) y', 'x a b y'],
        ['x [a\nb][r] y\n\n[r]: https://example.com', 'x a b y'],
        ['x [a\nb] y\n\n[a b]: https://example.com', 'x a b y'],
        ['x [a\nb][] y\n\n[a b]: https://example.com', 'x a b y'],
        ['x [a\n\nb](https://example.com) y', 'x [a b](https://example.com) y'],
        ['> x [a\n> b](https://example.com) y', 'x a b y'],
        [
          '> x [a\n>\n> b](https://example.com) y',
          'x [a b](https://example.com) y',
        ],
        ['x [a\n- b](https://example.com) y', 'x [a b](https://example.com) y'],
        ['x ![a\nb](https://example.com/i.png) y', 'x y'],
        ['x ![a\nb][r] y\n\n[r]: https://example.com/i.png', 'x y'],
        ['x [a [b\nc] d](https://example.com) y', 'x a [b c] d y'],
        ['- x [a\n  b](https://example.com) y', 'x a b y'],
        ['x [a\r\nb](https://example.com) y', 'x a b y'],
        ['x [a\nb\nc](https://example.com) y', 'x a b c y'],
        // A raw HTML block takes its own line, so an unclosed `<!--` in it hides only to the end of the block
        ['<pre>\n<!--\n</pre>\n\nAFTER', 'AFTER'],
        ['<!-- a --> <!-- b\nhidden\n\nAFTER', 'hidden AFTER'],
        ['<pre>x</pre> <!-- b\nhidden\n\nAFTER', 'hidden AFTER'],
        ['<div>\n<!-- x\n\nAFTER\n\nMORE', 'AFTER MORE'],
        ['%%\nx\n%% **b**\nAFTER', 'b AFTER'],
        // A list or quote renders as one piece of HTML: an unclosed `<!--` or raw text element in it runs to the first later closer, in code included, else to the end of the whole list or quote, while a `<pre>` ends with its item
        ['- item\n  <!--\n  hidden\n- next\n\nAFTER', 'item AFTER'],
        [
          '- a\n  - item\n    <!--\n    hidden\n  - next\n- outer\n\nAFTER',
          'a item AFTER',
        ],
        ['> <!--\n> hidden\n\nAFTER', 'AFTER'],
        ['> > <!--\n> > hidden\n>\n> more\n\nAFTER', 'AFTER'],
        ['> a\n> > <!--\n> > x\n>\n> b\n\nAFTER', 'a AFTER'],
        ['- a\n  <!--\n- b -->\n- c\n\nAFTER', 'a c AFTER'],
        [
          '- a\n  <!--\n  x\n- b\n\n  ```\n  -->\n  ```\n- d\n\nAFTER',
          'a d AFTER',
        ],
        ['- a\n  <!--\n  x\n- b\n\n      -->\n- d\n\nAFTER', 'a d AFTER'],
        ['- <!-- a --> <!-- b\n  hidden\n  -->\n- AFTER', 'AFTER'],
        ['- <!-- a --> <!-- b\n  hidden\n\n  P\n- next\n\nAFTER', 'AFTER'],
        ['- <!-- a --> <!-- b\n  ```\n  -->\n  ```\n- c\n\nAFTER', 'c AFTER'],
        ['> <!-- a --> <!-- b\n> hidden\n> -->\n\nAFTER', 'AFTER'],
        ['- a\n\n  <div>\n  <!-- x\n\n  P1\n- next\n\nAFTER', 'a AFTER'],
        ['- <div>\n  <!-- x\n\n  P1 --> P2\n- next\n\nAFTER', 'P2 next AFTER'],
        ['- a\n  <script>\n  x\n- b\n- c\n\nAFTER', 'a AFTER'],
        ['- a\n  <script>\n  x\n- b </script> c\n- d\n\nAFTER', 'a c d AFTER'],
        ['- a\n  <style>\n  x\n- b\n\nAFTER', 'a AFTER'],
        ['- a\n  <textarea>\n  x\n- b\n\nAFTER', 'a AFTER'],
        ['- a\n  <pre>\n  x\n- b\n\nAFTER', 'a b AFTER'],
        ['- a\n  <?php\n  x\n- b\n\nAFTER', 'a b AFTER'],
        // Inside a list or quote, a `<details>` or `<dialog>` runs across blank lines and code to its end tag or the end of its item or quote, and a raw text element to its end tag or the end of the whole list or quote
        ['- a <title>x\n- b\n\nNEXT', 'a NEXT'],
        ['- a <iframe>x\n- b\n\nNEXT', 'a NEXT'],
        ['- a <noframes>x\n- b\n\nNEXT', 'a NEXT'],
        ['- a <title>x\n\n  P1\n\nAFTER', 'a AFTER'],
        ['- a <title>x\n- b </title> c\n- d\n\nAFTER', 'a c d AFTER'],
        ['- a <title>x\n  ```\n  code\n  ```\n  P2\n- b\n\nAFTER', 'a AFTER'],
        ['- a <title>x\n> q\n\nAFTER', 'a AFTER'],
        ['- > a <title>x\n  > b\n\n  c\n- d\n\nAFTER', 'a AFTER'],
        ['> > a <title>x\n>\n> b\n\nAFTER', 'a AFTER'],
        ['> a <title>x\n>\n> P1\n\nAFTER', 'a AFTER'],
        [
          '- <details><summary>S</summary>\n\n  P1\n\n  </details>\n- next\n\nAFTER',
          'S next AFTER',
        ],
        [
          '- <details><summary>S</summary>\n\n  P1\n- next\n\nAFTER',
          'S next AFTER',
        ],
        ['- a <details>x\n\n  P1\n- next\n\nAFTER', 'a next AFTER'],
        [
          '- <details><summary>S</summary>\n\n  P1\n\n  </details>\n\n  P2\n- next',
          'S P2 next',
        ],
        ['- a <details>x\n\n  P1\n\n  </details> P2\n- next', 'a P2 next'],
        ['- a <details>x\n  ```\n  code\n  ```\n  P2\n- b', 'a b'],
        ['- a <details>x\n> q\n\nAFTER', 'a AFTER'],
        [
          '- a\n  - b <details>x\n\n    P1\n  - c\n- d\n\nAFTER',
          'a b c d AFTER',
        ],
        ['- a\n  - b <details>x\n- d\n\nAFTER', 'a b d AFTER'],
        ['- a <details>x\n  - b\n  - c\n- d\n\nAFTER', 'a d AFTER'],
        ['> - a <details>x\n> - b\n\nAFTER', 'a b AFTER'],
        ['- > a <details>x\n  > b\n\n  c\n- d\n\nAFTER', 'a c d AFTER'],
        ['> > a <details>x\n>\n> b\n\nAFTER', 'a b AFTER'],
        [
          '> <details><summary>S</summary>\n>\n> P1\n>\n> </details>\n\nAFTER',
          'S AFTER',
        ],
        ['> <details><summary>S</summary>\n>\n> P1\n\nAFTER', 'S AFTER'],
        ['> a <details>x\n>\n> P1\n\nAFTER', 'a AFTER'],
        ['> a <details>x\nlazy\n\nAFTER', 'a AFTER'],
        ['- a <dialog>x\n\n  P1\n- next\n\nAFTER', 'a next AFTER'],
        ['- a <textarea>x\n- b\n\nNEXT', 'a NEXT'],
        ['- a <xmp>x\n- b\n\nNEXT', 'a NEXT'],
        ['- a <noembed>x\n- b\n\nNEXT', 'a NEXT'],
        ['- a <plaintext>x\n- b\n\nNEXT', 'a NEXT'],
        ['- a <template>x\n- b\n\nNEXT', 'a NEXT'],
        ['> a <textarea>x\n>\n> P1\n\nAFTER', 'a AFTER'],
        // Script, style and the other raw text elements hide their text to their end tag or the end of their block
        ['a <script>x</script> b', 'a b'],
        ['a <style>x</style> b', 'a b'],
        ['a <script>x\ny</script> b', 'a b'],
        ['a <script>x\n\ny</script> b', 'a y b'],
        ['a <style>x\n\ny</style> b', 'a y b'],
        ['a <script>x b\n\nNEXT', 'a NEXT'],
        ['a <style>x b\n\nNEXT', 'a NEXT'],
        ['- a <script>x\n- b\n\nNEXT', 'a NEXT'],
        ['- a <style>x\n\n  P1\n\nAFTER', 'a AFTER'],
        ['> a <script>x\n>\n> P1\n\nAFTER', 'a AFTER'],
        ['a <script>x</script y> z', 'a'],
        ['a <script>`</script>` c</script> d', 'a d'],
        ['a <SCRIPT>x</Script> b', 'a b'],
        ['a <script src="x">x</script> b', 'a b'],
        ['a <textarea>x</textarea> b', 'a b'],
        ['a <textarea>x b\n\nNEXT', 'a NEXT'],
        ['a <xmp>x</xmp> b', 'a b'],
        ['a <noembed>x</noembed> b', 'a b'],
        ['a <noscript>x</noscript> b', 'a b'],
        ['a <template>x</template> b', 'a b'],
        ['a <template>x\n\nNEXT', 'a NEXT'],
        ['a <template><template>x</template>y</template> b', 'a b'],
        ['a <plaintext>x b\n\nNEXT', 'a NEXT'],
        ['a <plaintext>x</plaintext> b', 'a'],
        ['a <select><option>x</option></select> b', 'a x b'],
        ['a <object>x</object> b', 'a x b'],
        // A `<video>`, `<audio>`, `<canvas>`, `<meter>`, `<progress>`, `<datalist>` or `<noscript>` hides its content, fallback text included, to its end tag, the end of its paragraph or block, or a tag that closes the paragraph
        ['a <video>x</video> b', 'a b'],
        [
          'a <video src="a.mp4">Your browser does not support it</video> b',
          'a b',
        ],
        [
          'a <audio src="a.mp4" controls>Your browser does not support it.</audio> b',
          'a b',
        ],
        ['a <canvas>x</canvas> b', 'a b'],
        ['a <meter>x</meter> b', 'a b'],
        ['a <progress>x</progress> b', 'a b'],
        ['a <datalist>x</datalist> b', 'a b'],
        ['a <video>x\ny</video> b\n\nNEXT', 'a b NEXT'],
        ['a <audio>x b\nline2\n\nNEXT', 'a NEXT'],
        ['a <canvas>x\n\nP1\n\n</canvas> c\n\nAFTER', 'a P1 c AFTER'],
        ['a <video><source src="a.mp4"><track src="a.vtt">x</video> b', 'a b'],
        [
          'a <video>\n<source src="a.mp4">\nx\n</video> b\n\nNEXT',
          'a x b NEXT',
        ],
        [
          'a <audio>\n<source src="a.mp4">\nx\n</audio> b\n\nNEXT',
          'a x b NEXT',
        ],
        ['a <video><video>x</video>y</video> b', 'a b'],
        ['a <canvas>x</canvas y> z', 'a'],
        ['a <video/> b', 'a'],
        ['a <video>x\n```\ncode\n```\nb', 'a b'],
        ['a <audio>`</audio>` c</audio> d', 'a d'],
        ['a \\<canvas>x</canvas> b', 'a <canvas>x b'],
        ['<video>\nx\n</video>\n\nAFTER', 'AFTER'],
        [
          '<video controls>\n  <source src="a.mp4" type="video/mp4">\n  Your browser does not support it.\n</video>\n\nAFTER',
          'AFTER',
        ],
        [
          '<audio src="a.mp4">\n<source src="a.mp4">\n<track src="a.vtt">\nx\n</audio>\n\nAFTER',
          'AFTER',
        ],
        ['<canvas>x</canvas>\n\nAFTER', 'AFTER'],
        ['<canvas>\nx\n\nAFTER', 'AFTER'],
        ['<video>\nx\n\nP1\n\n</video>\n\nAFTER', 'P1 AFTER'],
        ['<video>\nx\n# H\n- more\n\nNEXT', 'NEXT'],
        ['<meter>\nx\n</meter>\n\nAFTER', 'AFTER'],
        ['<div>\na <video>x</video> b\n</div>\n\nAFTER', 'a b AFTER'],
        ['<span>\na <video>x\nb\n\nAFTER', 'a AFTER'],
        ['<video>\na <noscript>x</noscript> b\n</video>\n\nAFTER', 'AFTER'],
        // A `<noscript>` that is the first node of a top-level raw HTML block, after nothing but end tags, comments and whitespace, shows its content, a nested `<noscript>` included
        ['<noscript>\nx\n</noscript>', 'x'],
        ['<noscript>\nx\n</noscript> tail\nmore\n\nAFTER', 'x tail more AFTER'],
        ['<NOSCRIPT class="c">\nx\n</noscript>\n\nAFTER', 'x AFTER'],
        ['  <noscript>\nx\n</noscript>\n\nAFTER', 'x AFTER'],
        ['<noscript/>\nx\n</noscript>\n\nAFTER', 'x AFTER'],
        ['<noscript>   \nx\n</noscript>\n\nAFTER', 'x AFTER'],
        ['<noscript>\nx\n\nAFTER', 'x AFTER'],
        ['<noscript>\nx\n\ny\n\n</noscript>\n\nAFTER', 'x y AFTER'],
        ['para\n\n<noscript>\nx\n</noscript>\n\nAFTER', 'para x AFTER'],
        ['- item\n\n<noscript>\nx\n</noscript>\n\nAFTER', 'item x AFTER'],
        ['</span>\n<noscript>\nx\n</noscript>\n\nAFTER', 'x AFTER'],
        ['</div>\n<noscript>\nx\n</noscript>\n\nAFTER', 'x AFTER'],
        ['</span>\n</b>\n<noscript>\nx\n</noscript>\n\nAFTER', 'x AFTER'],
        ['</noscript>\n<noscript>\nx\n</noscript>\n\nAFTER', 'x AFTER'],
        ['</span>\n<noscript>x</noscript> y\n\nAFTER', 'x y AFTER'],
        ['</span>\n<!-- c -->\n<noscript>\nx\n</noscript>\n\nAFTER', 'x AFTER'],
        ['<!-- c --> <noscript>y\nz\n\nAFTER', 'y z AFTER'],
        ['<noscript>\n<noscript>\nx\n\nAFTER', 'x AFTER'],
        [
          '<noscript>\n<noscript>\nx\n</noscript>\ny\n</noscript>\n<noscript>\nz\n</noscript>\n\nAFTER',
          'x y AFTER',
        ],
        [
          '<noscript>\nx\n</noscript>\n<noscript>\ny\n</noscript>\n\nAFTER',
          'x AFTER',
        ],
        [
          '<noscript>\nx\n</noscript>\n<span>\n<noscript>\ny\n</noscript>\n\nAFTER',
          'x AFTER',
        ],
        [
          '<noscript>\nx\n</noscript>\na <noscript>z</noscript> b\n\nAFTER',
          'x a b AFTER',
        ],
        [
          '<noscript>\nx\n</noscript>\n\n</span>\ntext\n<noscript>\ny\n</noscript>\n\nAFTER',
          'x text AFTER',
        ],
        [
          '<noscript>\nx\n</noscript>\n\n- <noscript>\n  y\n  </noscript>\n\nAFTER',
          'x AFTER',
        ],
        ['<noscript>\nx <video>v</video> y\n</noscript>\n\nAFTER', 'x y AFTER'],
        [
          '<noscript>\nx <details>d</details> y\n</noscript>\n\nAFTER',
          'x y AFTER',
        ],
        ['<noscript>\n<details>\nd\n</noscript>\nz\n\nAFTER', 'AFTER'],
        ['<noscript>\n<div>x</div>\n</noscript>\n\nAFTER', 'x AFTER'],
        [
          '<noscript>\nx\n<div>\ny\n</div>\nz\n</noscript>\n\nAFTER',
          'x y z AFTER',
        ],
        ['<noscript>\nx <!-- c --> y\n</noscript>\n\nAFTER', 'x y AFTER'],
        ['```\nc\n```\n<noscript>\nx\n</noscript>\n\nAFTER', 'x AFTER'],
        // The heading pattern drops the heading line `H`
        ['# H\n<noscript>\nx\n</noscript>\n\nAFTER', 'x AFTER'],
        // An element in a table cell ends with its cell, so the blocks after the table show; the table pattern drops the table's rows, which Reading view shows
        ['| a <details>x | b |\n| - | - |\n| c | d |\n\nAFTER', 'AFTER'],
        ['| h | h2 |\n| - | - |\n| a <video>x | b |\n\nAFTER', 'AFTER'],
        ['| a <noscript>x | b |\n| - | - |\n\nAFTER', 'AFTER'],
        ['| a <dialog>x | b |\n| - | - |\n\nAFTER', 'AFTER'],
        [
          '| a <details><summary>S</summary>x | b |\n| - | - |\n\nAFTER',
          'AFTER',
        ],
        ['| a <details>x \\| y | b |\n| - | - |\n\nAFTER', 'AFTER'],
        ['| a <details>x `|` y | b |\n| - | - |\n\nAFTER', 'AFTER'],
        ['| a <details>x | b |\n| - |\n\nAFTER', 'AFTER'],
        ['| a <details>x | b |\n| - | - |\nAFTER', 'AFTER'],
        [
          '| a | b |\n| - | - |\n| c <details>x | d |\nmore\n\nNEXT',
          'more NEXT',
        ],
        [
          '| a | b |\n| - | - |\n  | c <details>x | d |\nmore\n\nNEXT',
          'more NEXT',
        ],
        ['| a | b |\n|---|---|\n| c <details>x | d\nmore\n\nNEXT', 'more NEXT'],
        ['> | a <details>x | b |\n> | - | - |\n\nAFTER', 'AFTER'],
        ['- | a <details>x | b |\n  | - | - |\n\nAFTER', 'AFTER'],
        ['- a\n\n| c <details>x | d |\n| - | - |\nmore\n\nNEXT', 'a more NEXT'],
        // The heading pattern drops the heading lines `H`
        ['# H\n| a <details>x | b |\n| - | - |\n\nAFTER', 'AFTER'],
        ['| a <details>x | b |\n| - | - |\n# H\nmore\n\nAFTER', 'more AFTER'],
        // Reading view shows `a`, hiding the rest of the table, and the table pattern drops its rows
        ['| a <script>x | b |\n| - | - |\n\nAFTER', 'AFTER'],
        // A tag that closes the paragraph closes the element inside it, while a `<table>` or an inline element does not
        ['a <video>x <div>y</div> z</video> w', 'a y z w'],
        ['a <audio>x </p> y</audio> z', 'a y z'],
        ['a <canvas>x <p>y</p> z</canvas> w', 'a y z w'],
        ['a <video>x <hr> y</video> z', 'a y z'],
        ['a <video>x <h1>h</h1> y</video> z', 'a h y z'],
        ['a <video>x <ul><li>l</li></ul> y</video> z', 'a l y z'],
        ['a <video>x <blockquote>y</blockquote> z</video> w', 'a y z w'],
        ['a <video>x <section>y</section> z</video> w', 'a y z w'],
        ['a <video>x <details>d</details> y</video> z', 'a y z'],
        ['a <video>x <dialog>y</dialog> z</video> w', 'a z w'],
        ['a <video>x <xmp>y</xmp> z</video> w', 'a z w'],
        ['a <video>x <plaintext>y</plaintext> z</video> w', 'a'],
        ['a <video>x <div class="c">y</div> z</video> w', 'a y z w'],
        ['a <video>x <DIV>y</DIV> z</video> w', 'a y z w'],
        ['a <video>x <div/> z</video> w', 'a z w'],
        ['a <video>x <div\nclass="c">y</div> z</video> w', 'a y z w'],
        ['a <video>x <video>y <div>z</div> u</video> v</video> w', 'a z u v w'],
        ['a <meter>x <div>y</div> z</meter> w', 'a y z w'],
        ['a <noscript>x <div>y</div> z</noscript> w', 'a y z w'],
        ['a <noscript>x </p> y</noscript> z', 'a y z'],
        ['a <video>x <table><tr><td>t</td></tr></table> y</video> z', 'a z'],
        ['a <video>x <span>s</span> y</video> z', 'a z'],
        ['a <video>x <br> y</video> z', 'a z'],
        ['a <video>x </div> y</video> z', 'a z'],
        ['a <video>x <divx>y</divx> z</video> w', 'a w'],
        ['a <video>x \\<div>y</div> z</video> w', 'a w'],
        ['a <video>x `<div>` z</video> w', 'a w'],
        ['a <video>x <!-- <div> --> z</video> w', 'a w'],
        ['a <video>x %%<div>%% z</video> w', 'a w'],
        // In a quote or a loose list's item the paragraph's end closes the element, and in a tight list's item only the item's end
        ['- a <video>x</video> b\n- c', 'a b c'],
        ['- a <video>x\n- b\n\nNEXT', 'a b NEXT'],
        ['- a <audio>x\n  - b\n  - c\n- d\n\nAFTER', 'a d AFTER'],
        ['- a <canvas>x\n- b </canvas> c\n- d', 'a b c d'],
        ['- a <video>x\n  ```\n  code\n  ```\n  P2\n- b', 'a b'],
        ['- a\n  - b <video>x\n- d\n\nAFTER', 'a b d AFTER'],
        ['- <video>\n  x\n  </video>\n- next', 'next'],
        ['- a <video>x <div>y</div> z</video> w\n- c', 'a w c'],
        ['- a <video>x <div>y</div> z</video> w\n\nAFTER', 'a w AFTER'],
        ['- a\n  - b <video>x <div>y</div> z</video> w\n\n- c', 'a b w c'],
        ['- a <progress>x\n- b\n\nNEXT', 'a b NEXT'],
        ['- a <datalist>x\n  - b\n- c\n\nAFTER', 'a c AFTER'],
        ['- a <noscript>x\n- b\n\nNEXT', 'a b NEXT'],
        ['- a <video>x\n\n  P1\n- next\n\nAFTER', 'a P1 next AFTER'],
        ['- a <audio>x\n\n  P1\n\n  </audio> P2\n- next', 'a P1 P2 next'],
        ['- a <canvas>x\n\n- b\n\nAFTER', 'a b AFTER'],
        ['- a <video>x\n\n  P1\n\n- b\n\nAFTER', 'a P1 b AFTER'],
        [
          '- a <video>x\n\n  P1\n- next <video>y\n\n  P2\n\nAFTER',
          'a P1 next P2 AFTER',
        ],
        ['- a <video>x <div>y</div> z</video> w\n\n- c', 'a y z w c'],
        ['- a <meter>x\n\n  P1\n- next\n\nAFTER', 'a P1 next AFTER'],
        ['- a <noscript>x\n\n  P1\n- next\n\nAFTER', 'a P1 next AFTER'],
        ['> - a <video>x\n>\n> - b\n\nAFTER', 'a b AFTER'],
        ['> - a <video>x\n> - b\n\nAFTER', 'a b AFTER'],
        ['> a <video>x</video> b', 'a b'],
        ['> a <video>x\n> b\n\nNEXT', 'a NEXT'],
        ['> a <audio>x\n>\n> P1\n\nAFTER', 'a P1 AFTER'],
        ['> a <canvas>x\nlazy\n\nAFTER', 'a AFTER'],
        ['> > a <video>x\n>\n> b\n\nAFTER', 'a b AFTER'],
        ['- > a <video>x\n  > b\n\n  c\n- d\n\nAFTER', 'a c d AFTER'],
        ['> a <video>x\n> - b\n\nAFTER', 'a b AFTER'],
        ['> a <video>x <div>y</div> z</video> w', 'a y z w'],
        ['> a <noscript>x\n>\n> P1\n\nAFTER', 'a P1 AFTER'],
        ['> a <datalist>x\n> b\n\nNEXT', 'a NEXT'],
        // An `<rp>` hides its text as an element that sits inside a paragraph does, and inside a `<ruby>` ends at the next annotation's open tag or the ruby's end too
        ['a <ruby>漢<rp>(</rp><rt>kan</rt><rp>)</rp></ruby> b', 'a 漢kan b'],
        [
          'a <ruby>漢<rp>(</rp><rt>kan</rt><rp>)</rp>字<rp>(</rp><rt>ji</rt><rp>)</rp></ruby> b',
          'a 漢kan字ji b',
        ],
        ['a <ruby>漢<rp>(<rt>kan<rp>)</ruby> b', 'a 漢kan b'],
        ['a <ruby>b<rp>x <rt>y</rt> z</ruby> w', 'a by z w'],
        ['a <ruby>b<rp>x <rp>y</rp> z</ruby> w', 'a b z w'],
        ['a <ruby>b<rp>x <rb>y</rb> z</ruby> w', 'a by z w'],
        ['a <ruby>b<rp>x <rtc>y</rtc> z</ruby> w', 'a by z w'],
        ['a <ruby>b<rp>x</ruby> c</rp> d', 'a b c d'],
        ['a <rp>x</rp> b', 'a b'],
        ['a <rp>x <rt>y</rt> z</rp> w', 'a w'],
        ['a <rp>x <rp>y</rp> z</rp> w', 'a w'],
        ['a <rp>x</ruby> y</rp> z', 'a z'],
        ['a <ruby>b</ruby> <rp>x <rt>y</rt> z</rp> w', 'a b w'],
        ['a <rp>x <span>s</span> y</rp> z', 'a z'],
        ['a <rp>x\nb\n\nNEXT', 'a NEXT'],
        ['a <rp>x <div>y</div> z</rp> w', 'a y z w'],
        ['<rp>\nx\n</rp>\n\nAFTER', 'AFTER'],
        ['- a <rp>x\n- b\n\nNEXT', 'a b NEXT'],
        // Tags of elements laid out on lines of their own keep the text on either side apart
        ['<div>a</div><div>b</div>', 'a b'],
        ['x <div>a</div><div>b</div> y', 'x a b y'],
        ['<div>a</div>b', 'a b'],
        ['a<div></div>b', 'a b'],
        ['a<div/>b', 'a b'],
        ['x<div>a', 'x a'],
        ['x <DIV>a</DIV> y', 'x a y'],
        ['x <div\nclass="c">a</div> y', 'x a y'],
        ['a<span><div>b</div></span>c', 'a b c'],
        ['a<br>b', 'a b'],
        ['a</br>b', 'a b'],
        ['<p>a</p><p>b</p>', 'a b'],
        ['a</p>b', 'a b'],
        ['a<p/>b', 'a b'],
        ['x <h1>a</h1>b', 'x a b'],
        ['x <hr>b', 'x b'],
        ['a<hr/>b', 'a b'],
        ['a</hr>b', 'ab'],
        ['x <li>a</li><li>b</li> y', 'x a b y'],
        ['x<ul><li>a</li><li>b</li></ul>y', 'x a b y'],
        ['<table><tr><td>a</td><td>b</td></tr></table>', 'a b'],
        ['x<table><tr><td>a</td></tr><tr><td>b</td></tr></table>y', 'x a b y'],
        ['x<details open>a</details>y', 'x a y'],
        ['x<details open><summary>s</summary>a</details>y', 'x s a y'],
        ['a<dialog open>b</dialog>c', 'a b c'],
        ['a<span>b</span>c', 'abc'],
        ['x <b>a</b><i>b</i> y', 'x ab y'],
        ['a<img src="x.png">b', 'ab'],
        // Inline math in a link's text or in brackets holding no bracket closes only before their `]`
        ['x [a $m$](https://example.com) y', 'x a y'],
        ['x [a $m](https://example.com) y$ z', 'x a $m y$ z'],
        ['x [a $b$ c](https://example.com) y', 'x a c y'],
        ['x [a $b](https://example.com) $c$ y', 'x a $b y'],
        ['x [a\n$b$](https://example.com) y', 'x a y'],
        ['x [a [n $b$] c](https://example.com) y', 'x a [n ] c y'],
        ['x [a [c] $b$](https://example.com) f', 'x a [c] f'],
        ['x [a $b [c] d](https://example.com) e$ y', 'x a $b [c] d e$ y'],
        ['x [a [n $b] c](https://example.com) d$ y', 'x a [n $b] c d$ y'],
        ['x [a [c] $b](https://example.com) e$ f', 'x a [c] $b e$ f'],
        ['x [a `$b` c](https://example.com) d$ y', 'x a $b c d$ y'],
        ['x [a $b$][r] y\n\n[r]: https://example.com', 'x a y'],
        ['x [a $b][r] c$ y\n\n[r]: https://example.com', 'x a $b c$ y'],
        ['x ![a $b$](https://example.com/i.png) y', 'x y'],
        ['x [[n|a $m$]] y', 'x a $m$ y'],
        ['x [[a $b]] c$ y', 'x a $b c$ y'],
        ['x $a [b$](https://example.com) y', 'x ](https://example.com) y'],
        ['x $a [b](https://example.com) c$ y', 'x y'],
        ['x [a $b c$ y', 'x [a y'],
        ['x [a $b] c$ y', 'x [a $b] c$ y'],
        ['x [a $b c] d$ y', 'x [a $b c] d$ y'],
        ['x [a $b\nc] d$ y', 'x [a $b c] d$ y'],
        ['x [a $b$ c] d$ y', 'x [a c] d$ y'],
        ['x [a $b]$ y', 'x [a $b]$ y'],
        ['x [$b] c$ y', 'x [$b] c$ y'],
        ['x [a $b] [c] d$ y', 'x [a $b] [c] d$ y'],
        ['x [a $b](u v) c$ y', 'x [a $b](u v) c$ y'],
        ['x [a $b$](u v) y', 'x [a ](u v) y'],
        ['x $a] b$ y', 'x y'],
        ['x [a] $b] c$ y', 'x [a] y'],
        ['x [] $b] c$ y', 'x [] y'],
        ['x [a $b [c] d] e$ f', 'x [a f'],
        ['x [a $b [c] d$ e] f', 'x [a e] f'],
        ['x [a [c] $b] e$ f', 'x [a [c] f'],
        ['x [^a $b] c$ y', 'x [^a y'],
        ['x \\[a $b] c$ y', 'x [a y'],
        ['x [a \\$b] c$ y', 'x [a $b] c$ y'],
        ['x [a\\] $b] c$ y', 'x [a] $b] c$ y'],
        // A tag in a link's text or a wikilink's alias shows as written; a wikilink's heading path shows its parts joined by `>`
        ['x [a #tag](https://example.com) y', 'x a #tag y'],
        ['x [#tag](https://example.com) y', 'x #tag y'],
        ['x [a\n#tag](https://example.com) y', 'x a #tag y'],
        ['x [a [#t] b](https://example.com) y', 'x a [#t] b y'],
        ['x [a ==b== #t **c**](https://example.com) y', 'x a b #t c y'],
        ['x ![a #tag](https://example.com/i.png) y', 'x y'],
        ['x [[n|a #tag]] y', 'x a #tag y'],
        ['x [[n|#tag]] y', 'x #tag y'],
        ['x [a #tag][r] y\n\n[r]: https://example.com', 'x a #tag y'],
        ['x [a #tag] y\n\n[a #tag]: https://example.com', 'x a #tag y'],
        ['x [[a #tag]] y', 'x a > tag y'],
        ['x [[note#heading]] y', 'x note > heading y'],
        ['x [[#heading]] y', 'x heading y'],
        ['x [[note#^id]] y', 'x note > ^id y'],
        ['x [[a#b#c]] y', 'x a > b > c y'],
        ['x [[a#b|c]] y', 'x c y'],
        // An escaped pipe that is a wikilink's first separates its alias as a plain one does, in a table cell or out of one
        ['x [[note\\|alias]] y', 'x alias y'],
        ['x [[note#h\\|alias]] y', 'x alias y'],
        ['x [[a\\|b|c]] y', 'x b|c y'],
        ['x [[a\\\\|b]] y', 'x b y'],
        ['x ![[a.png\\|100]] y', 'x y'],
        ['x `[[a\\|b]]` y', 'x [[a\\|b]] y'],
        ['x [[ a # b ]] y', 'x a > b y'],
        ['x [[a#]] y', 'x a y'],
        // A wikilink's text shows as written: no escape, emphasis, code, math, tag or character reference in it is read
        ['[[a*b*]]', 'a*b*'],
        ['[[a|*b* `c` \\x]]', '*b* `c` \\x'],
        ['[[a|b\\|c]]', 'b\\|c'],
        ['[[a|b\\|c\\|d]]', 'b\\|c\\|d'],
        ['[[a\\|b\\|c]]', 'b\\|c'],
        ['[[a|\\*x\\*]]', '\\*x\\*'],
        ['[[a_b_ ~~c~~ ==d==]]', 'a_b_ ~~c~~ ==d=='],
        ['[[a|x &amp; y <b>z</b> [l](u)]]', 'x &amp; y <b>z</b> [l](u)'],
        ['[[a|<span>x</span>]] end', '<span>x</span> end'],
        ['[[a&amp;b]] end', 'a&amp;b end'],
        ['[[a#b*c*]]', 'a > b*c*'],
        ['x [[a|b $y$ c]] z', 'x b $y$ c z'],
        ['[[a|]] end', 'end'],
        // Of a wikilink and a code span, the one that opens first wins
        ['x [[a`b]] c` d', 'x a`b c` d'],
        ['x `c [[a` b]]', 'x c [[a b]]'],
        // Emphasis that opens before a wikilink or code span and closes inside it wins too, its text then shown as written
        ['*x [[b|c*]] y*', 'x [[b|c]] y*'],
        ['*x [[b|c*]] y', 'x [[b|c]] y'],
        ['*x [[b*]] y*', 'x [[b]] y*'],
        ['*x [[b*|c]] y*', 'x [[b|c]] y*'],
        ['*x [[b#h*]] y*', 'x [[b#h]] y*'],
        ['*x [[b|c*d]] y*', 'x [[b|cd]] y*'],
        ['*x [[b| *c]] y*', 'x [[b| c]] y*'],
        ['*x [[b|c*]]d y*', 'x [[b|c]]d y*'],
        ['*x [[b|c*]]* y', 'x [[b|c]]* y'],
        ['*[[b|c*]]', '[[b|c]]'],
        ['x* [[b|c*]] y', 'x [[b|c]] y'],
        ['a * x [[b|c*]] y', 'a x [[b|c]] y'],
        ['_x [[b|c_]] y_', 'x [[b|c]] y_'],
        ['_x [[b|c_]]', 'x [[b|c]]'],
        ['a_x [[b|c_]] y', 'ax [[b|c]] y'],
        ['**x [[b|c**]] y**', 'x [[b|c]] y**'],
        ['__x [[b|c__]] y__', 'x [[b|c]] y__'],
        ['***x [[b|c***]] y***', 'x [[b|c]] y***'],
        ['~~x [[b|c~~]] y', 'x [[b|c]] y'],
        ['==x [[b|c==]] y', 'x [[b|c]] y'],
        ['*x ![[b|c*]] y*', 'x ![[b|c]] y*'],
        ['*x [[b|c]] [[d|e*]] y', 'x c [[d|e]] y'],
        ['*x [[b|c*]] [[d|e*]]', 'x [[b|c]] e*'],
        ['*x [[b|c*]] y *z*', 'x [[b|c]] y z'],
        ['- *x [[b|c*]] y', 'x [[b|c]] y'],
        ['> *x [[b|c*]] y', 'x [[b|c]] y'],
        ['*x `a*` y', 'x `a` y'],
        ['*x `a*b` c*', 'x `ab` c*'],
        ['**x `a**` y**', 'x `a` y**'],
        ['_x `a_` y_', 'x `a` y_'],
        ['*x `[[b|c*]]` y*', 'x `[[b|c]]` y*'],
        // A Markdown link or autolink breaks the same way, in its text or destination, its text then shown as written
        ['*x [a*](u) y*', 'x [a](u) y*'],
        ['*x [a](u*) y*', 'x [a](u) y*'],
        ['**x [a**](u) y**', 'x [a](u) y**'],
        ['*x ![a*](u) y*', 'x ![a](u) y*'],
        ['*x <http://a.b/c*> y*', 'x <http://a.b/c> y*'],
        ['*x <a*@b.co> y*', 'x <a@b.co> y*'],
        ['*x [[b|c]] [a*](u) y*', 'x c [a](u) y*'],
        // A code span the emphasis holds whole stays one; one holding the closer breaks with the link, and emphasis inside a link's text breaks a code span there
        ['*x [a `c` b*](u) y*', 'x [a c b](u) y*'],
        ['*x [a `b*` c](u) y*', 'x [a `b` c](u) y*'],
        ['[a *b `c*` d](u) e*', 'a b `c` d e*'],
        // A run of another length, an escaped one, an underscore before a letter, a highlight closer after a space, an emphasis closed before the wikilink and one opened inside it leave the wikilink or code span whole
        ['*x [[b|c**]] y*', 'x c** y'],
        ['**x [[b|c*]] y**', 'x c* y'],
        ['__x [[b|c_]] y__', 'x c_ y'],
        ['_x [[b|c_d]] y_', 'x c_d y'],
        ['_x [[b| _c]] y_', 'x _c y'],
        ['*x [[b|c\\*]] y*', 'x c\\* y'],
        ['*x `a\\*` y*', 'x a\\* y'],
        ['==x [[b|c ==]] y==', 'x c == y'],
        ['*a *x [[b|c*]] y*', 'a x c* y*'],
        ['*x* [[b|c*]] y*', 'x c* y*'],
        ['*x [[b|c]] y*', 'x c y'],
        ['*a **b** c*', 'a b c'],
        ['[[b|*c]] x* y', '*c x* y'],
        ['[[b|c*]] x* y', 'c* x* y'],
        ['[[b|**c]] x** y', '**c x** y'],
        ['[[b|_c]] x_ y', '_c x_ y'],
        ['[[b|`c]] x` y', '`c x` y'],
        ['`a *b` c*', 'a *b c*'],
        // An escaped `[` opens no wikilink, and an escaped `!` opens no embed
        ['x \\[[a]] y', 'x [[a]] y'],
        ['x \\![[a]] y', 'x !a y'],
        // A link destination holds no unencoded space, and it and its title may sit on the next line of the paragraph, not past a blank line
        ['x [a](u v) y', 'x [a](u v) y'],
        ['x [a](my file.md) y', 'x [a](my file.md) y'],
        ['x [a](<u v>) y', 'x a y'],
        ['x [a](u "t") y', 'x a y'],
        ['x [a](u\n"t") y', 'x a y'],
        ['x [a](\nb) y', 'x a y'],
        ['x [a](\nu\n"t"\n) y', 'x a y'],
        ['x [a](u "t\nt2") y', 'x a y'],
        ['x [a](u (t)) y', 'x a y'],
        ['x [a](u(v)) y', 'x a y'],
        ['x [a](u\n\n"t") y', 'x [a](u "t") y'],
        ['x [a](\n\nu) y', 'x [a]( u) y'],
        ['x [a](u\nv) y', 'x [a](u v) y'],
        ['x [a](u\n- "t") y', 'x [a](u "t") y'],
        ['> x [a](u\n> "t") y', 'x a y'],
        ['- x [a](u\n  "t") y', 'x a y'],
        [
          'x ![a\n\nb](https://example.com/i.png) y',
          'x ![a b](https://example.com/i.png) y',
        ],
        ['x ![a](\nhttps://example.com/i.png) y', 'x y'],
        ['x ![a](https://example.com/i.png\n"t") y', 'x y'],
        // A link reference definition's label runs across the lines of its quote or list item, and the space before its destination and title across blank lines
        ['[a\nb]: https://example.com\n\nAFTER', 'AFTER'],
        ['[a\nb\nc]: https://example.com\nAFTER', 'AFTER'],
        ['[a\n\nb]: https://example.com\n\nAFTER', 'AFTER'],
        ['[a\n# H\nb]: https://example.com\n\nAFTER', 'AFTER'],
        ['[a\n- b]: https://example.com\n\nAFTER', 'AFTER'],
        ['[a\nb]:\nhttps://example.com\n"t"\nAFTER', 'AFTER'],
        ['[a\nb]: <https://example.com>\nAFTER', 'AFTER'],
        ['x [a b] y\n\n[a\nb]: https://example.com', 'x a b y'],
        ['x [a b] y\n\n[a\n\nb]: https://example.com', 'x a b y'],
        ['> [a\n> b]: https://example.com\n\nAFTER', 'AFTER'],
        ['> [a\n>\n> b]: https://example.com\n\nAFTER', 'AFTER'],
        ['> [a\nb]: https://example.com\n\nAFTER', 'AFTER'],
        [
          '> [a\n\nb]: https://example.com\n\nAFTER',
          '[a b]: https://example.com AFTER',
        ],
        ['- [a\n  b]: https://example.com\n\nAFTER', 'AFTER'],
        ['- [a\nb]: https://example.com\n\nAFTER', 'AFTER'],
        ['- [a\n\n  b]: https://example.com\n\nAFTER', 'AFTER'],
        ['- [a\n  - b]: https://example.com\n\nAFTER', 'AFTER'],
        [
          '- [a\n- b]: https://example.com\n\nAFTER',
          '[a b]: https://example.com AFTER',
        ],
        [
          '- [a\n\nb]: https://example.com\n\nAFTER',
          '[a b]: https://example.com AFTER',
        ],
        ['- x\n\n  [a\n  b]: https://example.com\n\nAFTER', 'x AFTER'],
        [
          'para\n[a\nb]: https://example.com\n\nAFTER',
          'para [a b]: https://example.com AFTER',
        ],
        ['[a\nb] x\n\nAFTER', '[a b] x AFTER'],
        [
          '[a\nb]: https://example.com junk\n\nAFTER',
          '[a b]: https://example.com junk AFTER',
        ],
        [
          '[a\nb]: https://example.com\n"t" junk\nAFTER',
          '[a b]: https://example.com "t" junk AFTER',
        ],
        [
          '[a [x] b]: https://example.com\n\nAFTER',
          '[a [x] b]: https://example.com AFTER',
        ],
        [
          '[a\nb\\]: https://example.com\n\nAFTER',
          '[a b]: https://example.com AFTER',
        ],
        ['[bc]:\n\nx', ''],
        ['[ab]:\n\n\n\nAFTER\n\nMORE', 'MORE'],
        ['[ab]: \n\nAFTER "t"\n\nMORE', 'MORE'],
        ['[ab]: \n\nAFTER\n\n"t"\n\nMORE', 'MORE'],
        ['[ab]: https://example.com\n\n(t)\n\nAFTER', 'AFTER'],
        ['[ab]: https://example.com\n"t"\nAFTER', 'AFTER'],
        [
          '[ab]: https://example.com\n"t" junk\nAFTER',
          '[ab]: https://example.com "t" junk AFTER',
        ],
        [
          '[ab]: https://example.com\n\n"t" junk\n\nAFTER',
          '[ab]: https://example.com "t" junk AFTER',
        ],
        [
          '[ab]: https://example.com\n"t\n\nAFTER',
          '[ab]: https://example.com "t AFTER',
        ],
        ['[ab]: https://example.com\nx\nAFTER', 'x AFTER'],
        ['[ab]: https://example.com\n\nx y\n\nAFTER', 'x y AFTER'],
        ['[bc]: <>\n\nAFTER', '[bc]: <> AFTER'],
        ['- [ab]: https://example.com\n\nAFTER', 'AFTER'],
        ['- [ab]: https://example.com\n  more\n\nAFTER', 'more AFTER'],
        ['- - [ab]: https://example.com\n\nAFTER', 'AFTER'],
        ['- [ ] [ab]: https://example.com\n\nAFTER', 'AFTER'],
        ['> - [ab]: https://example.com\n\nAFTER', 'AFTER'],
        ['- x\n- [ab]: https://example.com\n- y', 'x y'],
        ['- [^1]: note\n\nAFTER', 'AFTER'],
        // Text 5 or more columns past a list marker is indented code
        ['-     code\n\nAFTER', 'AFTER'],
        ['- a\n  -     code\n\nAFTER', 'a AFTER'],
        ['- -     code\n\nAFTER', 'AFTER'],
        ['- a\n  -      code\n  more\n\nAFTER', 'a more AFTER'],
        ['- a\n  -     code\n        more code\n\nAFTER', 'a AFTER'],
        ['- -     code\n      more\n\nAFTER', 'more AFTER'],
        ['- a\n  -     code\n  - b\n\nAFTER', 'a b AFTER'],
        ['- a\n\t-     code\n\nAFTER', 'a AFTER'],
        ['- a\n  -  \t  code\n\nAFTER', 'a AFTER'],
        ['-    x\n\nAFTER', 'x AFTER'],
        ['- a\n  -    x\n\nAFTER', 'a x AFTER'],
        ['- a\n  -\tcode\n\nAFTER', 'a code AFTER'],
        // No pattern strips ordered list markers
        ['1.     code\n\nAFTER', '1. AFTER'],
        ['- a\n  1.      code\n\nAFTER', 'a 1. AFTER'],
        // A table is a header row and a delimiter row, with or without leading pipes, and its rows run to the first line that is no row; the preview drops it whole
        ['a | b\n- | -\nc | d\n\nAFTER', 'AFTER'],
        ['a |\n- |\nb |\n\nAFTER', 'AFTER'],
        ['a | b | c\n- | -\nd | e | f\n\nAFTER', 'AFTER'],
        ['a | b\n:|:\n\nAFTER', 'AFTER'],
        ['a|b\n- |-\n\nAFTER', 'AFTER'],
        ['a \\| b\n- | -\n\nAFTER', 'AFTER'],
        ['\\| a | b\n- | -\n\nAFTER', 'AFTER'],
        ['`a|b`\n- | -\n\nAFTER', 'AFTER'],
        ['a | b\n- | -\nx \\| y\n\nAFTER', 'AFTER'],
        [
          'a | b\n- | -\n# c | d\n- e | f\n> g | h\n1. i | j\n    k | l\n\nAFTER',
          'AFTER',
        ],
        ['a | b\n- | -\n$$ c | d\n\nAFTER', 'AFTER'],
        ['| a | b |\n| - | - |\nx | y\n- | -\nz | w\n\nAFTER', 'AFTER'],
        ['```\ncode\n```\na | b\n- | -\n\nAFTER', 'AFTER'],
        ['- a | b\n  - | -\n  c | d\n\nAFTER', 'AFTER'],
        ['- a | b\n  - | -\n  - c | d\n\nAFTER', 'AFTER'],
        ['- a | b\n  - | -\n- c | d\n\nAFTER', 'c | d AFTER'],
        ['> a | b\n> - | -\n> c | d\n> more\n\nAFTER', 'more AFTER'],
        ['> a | b\n> - | -\n> > c | d\n\nAFTER', 'AFTER'],
        ['text\n> a | b\n> - | -\n\nAFTER', 'text AFTER'],
        // The callout title pattern drops the title line `T`
        ['> [!note] T\n> a | b\n> - | -\n\nAFTER', 'AFTER'],
        // A quote 4 or more spaces deep in a list item holds a table, a list marker row goes on with a table outside any list item, and an empty list item above a header holds no paragraph text
        [
          '- a\n    - > | h | i |\n      > | - | - |\n      > | c | d |\n\nAFTER',
          'a AFTER',
        ],
        [' a | b\n - | -\n- x | y\n\nAFTER', 'AFTER'],
        ['-\n| a | b |\n| - | - |\n\nAFTER', 'AFTER'],
        // A line that opens a raw HTML block heads no table
        ['<div>a | b</div>\n:-|:-\nc | d\n\nAFTER', 'a | b :-|:- c | d AFTER'],
        // Lines with pipes that form no table show as text: a table does not interrupt a paragraph, `|-` and a cell of spaces or other characters make no delimiter row, and a delimiter row's leading pipe matches the header's
        ['| a | b\nplain text\n\nAFTER', '| a | b plain text AFTER'],
        ['| a | b |\n\nAFTER', '| a | b | AFTER'],
        ['|x| + |y| = 2\n\nAFTER', '|x| + |y| = 2 AFTER'],
        [
          'para\n| a | b |\n| - | - |\n| c | d |\n\nAFTER',
          'para | a | b | | - | - | | c | d | AFTER',
        ],
        [
          '- item\n  | a | b |\n  | - | - |\n- next',
          'item | a | b | | - | - | next',
        ],
        [
          '> text\n> | a | b |\n> | - | - |\n\nAFTER',
          'text | a | b | | - | - | AFTER',
        ],
        [
          '> > text\n> | a | b |\n> | - | - |\n\nAFTER',
          'text | a | b | | - | - | AFTER',
        ],
        ['| a |\n|-\n\nAFTER', '| a | |- AFTER'],
        ['| a | b |\n| - || - |\n\nAFTER', '| a | b | | - || - | AFTER'],
        ['| a | b |\n|   | - |\n\nAFTER', '| a | b | | | - | AFTER'],
        ['| a | b |\n| - | x |\n\nAFTER', '| a | b | | - | x | AFTER'],
        ['| a | b |\n- | -\n\nAFTER', '| a | b | | - AFTER'],
        ['a | b\n| - | - |\n\nAFTER', 'a | b | - | - | AFTER'],
        // A row that opens a quote or list item, or sits in a deeper quote, ends a table with leading pipes
        ['| a | b |\n| - | - |\n> | c | d |\n\nAFTER', '| c | d | AFTER'],
        ['| a | b |\n| - | - |\n- | c | d |\n\nAFTER', '| c | d | AFTER'],
        ['> | a | b |\n> | - | - |\n> > | c | d |\n\nAFTER', '| c | d | AFTER'],
        // An element in a table cell ends with its cell in a table after a hidden block or a callout title too
        [
          '```\nc\n```\n| a <details>x | b |\n| - | - |\nmore\n\nNEXT',
          'more NEXT',
        ],
        [
          '> [!note] T\n> | a <details>x | b |\n> | - | - |\n> more\n\nNEXT',
          'more NEXT',
        ],
      ])('should render %j as %j', (input, expected) => {
        expect(sanitizeForTextPreview(input, 'never')).toBe(expected);
      });
    });

    // Each row previews differently from Obsidian 1.16.0 Reading view; the comment says what Obsidian shows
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
        // Obsidian `next`: a list marker after a task checkbox opens a nested item, whose fence hides the code
        ['- [ ] - ```\n      code\n      ```\n- next', '``` code next'],
        // Obsidian reads the fence past the content offset as paragraph text, where the ``` pair shows `code` as an inline code span
        ['- a\n      ```\n      code\n      ```\n- b', 'a b'],
        // Obsidian `AFTER`: a `%%` after a block comment's closer opens a comment that runs to the next `%%`
        ['%%\nhidden\n%% %%\nmore\n%%\nAFTER', '%% more'],
        // Obsidian shows `X` as code
        ['<!-- c --> t\n    X\nAFTER', 't X AFTER'],
        // Obsidian shows nothing: the sanitizer drops a paragraph whose text and HTML both hold markup such as `<!`, so a comment it shows as text takes its paragraph with it
        ['a <!-- x -- y --> b <!-- z --> c', 'a <!-- x -- y --> b c'],
        ['a <!-- x <!-- y --> b', 'a <!-- x b'],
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
        // Obsidian `**bold** text AFTER`: no Markdown inside a shown raw HTML block is parsed, while the preview's patterns still strip it
        ['<div>\n**bold** text\n</div>\n\nAFTER', 'bold text AFTER'],
        // Obsidian `z`: a `<summary>` inside another element is not the summary of its `<details>`
        ['<details><div><summary>S</summary></div>x</details> z', 'S z'],
        // Obsidian `a b c AFTER`: the blank line before `- c` makes the list loose, so the end of the paragraph `a` closes the `<video>`
        ['- a <video>x\n  - b\n\n- c\n\nAFTER', 'a c AFTER'],
        // Obsidian `a y z w b c`: the blank line before `- c` makes the list loose, so the `<div>` closes the paragraph and the `<video>` inside it
        ['- a <video>x <div>y</div> z</video> w\n- b\n\n- c', 'a w b c'],
        // Obsidian `a more NEXT`: the `</div>` closes the element open inside the `<div>`
        ['<div>\na <video>x\n</div>\nmore\n\nNEXT', 'a NEXT'],
        ['<div>\na <details>x\n</div>\nmore\n\nNEXT', 'a NEXT'],
        // Obsidian `ab`: a stray end tag of an element laid out on its own line breaks nothing, while `</p>` and `</br>` do
        ['a</div>b', 'a b'],
        ['a</li>b', 'a b'],
        // Obsidian `**b** %%c%% d AFTER`: the rest of a raw HTML block's closing line is raw HTML too, while the preview's patterns still strip it
        ['<!-- a --> **b** %%c%% d\nAFTER', 'b %%c%% d AFTER'],
        ['<pre>\nx\n</pre> **b** %%c%%\nAFTER', 'b %%c%% AFTER'],
        // Obsidian `![[i.png]] t AFTER`, for the same reason
        ['<!-- a --> ![[i.png]] t\nAFTER', 't AFTER'],
        // Obsidian `x a y`: the label matches the definition with its math, which the preview cuts before matching labels
        ['x [a $b$] y\n\n[a $b$]: https://example.com', 'x [a ] y'],
        // Obsidian `x [a](https://example.com ) y`: math in a link's parentheses is no title, so the link is text, while the preview cuts the math before reading links
        ['x [a](https://example.com $m$) y', 'x a y'],
        // Obsidian `AFTER`: a definition's label runs past a fence opener, which opens a fence here, since the block scan runs before definitions are read
        ['[a\n```\nb]: https://example.com\n\nAFTER', '[a'],
        // Obsidian `a c d AFTER`: a `-->` in a code span closes the comment, leaving the span's closing backtick, which the preview shows as text
        ['- a\n  <!--\n  x\n- b `-->` c\n- d\n\nAFTER', 'a ` c d AFTER'],
        // Obsidian `AFTER`: a line opening a block comment is a row of a table with no leading pipe, while the block scan opens the comment there
        ['a | b\n- | -\n%% c | d\n\nAFTER', ''],
        // Obsidian `a**b`: a leftmost-first scan pairs the `*` with the last `*`, while the preview's patterns pair the `**` run first
        ['*a**b*', 'ab'],
        // Obsidian `*x c*** y*`: the `***` run closes no `*` opener, while the preview's emphasis scan reads only runs of one length
        ['*x [[b|c***]] y*', 'x c*** y'],
        // Obsidian `x [[b|c*]] y**`: a `**` opener closes inside a `***` run, which the preview's emphasis scan does not read
        ['**x [[b|c***]] y**', 'x c*** y'],
        // Obsidian `x [[b|c]] y`: a `***` opener pairs with a `*` and then a `**` run
        ['***x [[b|c*]] y**', '*x c* y'],
        // Obsidian `x\n[[b|c]] y*`: emphasis runs across the lines of its paragraph, while the preview's patterns pair on one line
        ['*x\n[[b|c*]] y*', '*x c* y*'],
        // Obsidian `a *b c*`: the link opens first, so the emphasis cannot close past it, while the preview's patterns pair after the link is stripped
        ['[a *b](u) c*', 'a b c'],
        // Obsidian ``a `b` c``: the link opens first and holds the backtick, while the preview's code span opens first
        ['[a `b](u)` c', '[a b](u) c'],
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

    // Warm reads resolve together without leaving the microtask queue, so parsing each as it resolves ran a view's whole pass as one long task
    it('parses reads that resolve together only as far as the load slice, leaving the rest to a later task', async () => {
      // Ends the run earlier tests started, so this one starts its own
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      let clock = 0;
      // Each clock read lands half a slice later, as if a parse ran since the one before
      const nowSpy = vi
        .spyOn(performance, 'now')
        .mockImplementation(() => (clock += LOAD_SLICE_MS / 2));
      mockApp.vault.cachedRead = vi.fn().mockResolvedValue('Warm note');
      const settled: string[] = [];

      try {
        const loads = Array.from({ length: 4 }, (_, i) => {
          const file = new TFile();
          file.path = `slice/${i}.md`;
          return loadNoteContentPreview(file, mockApp, 'never').then(
            (preview) => {
              settled.push(preview);
              return preview;
            }
          );
        });
        await flushMicrotasks();
        expect(mockApp.vault.cachedRead).toHaveBeenCalledTimes(4);
        expect(settled).toHaveLength(2);

        expect(await Promise.all(loads)).toEqual(Array(4).fill('Warm note'));
      } finally {
        nowSpy.mockRestore();
      }
    });
  });
});
