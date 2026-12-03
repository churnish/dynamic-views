import {
  confinesInlineSpanToLine,
  findHiddenBlocks,
  findInlineSearchEnd,
  holdsParagraphText,
  innermostMarker,
  isInlineSpanStopLine,
  isParagraphContinued,
  isSetextUnderline,
  isSetextUnderlineShaped,
  lineEndAt,
  lineStartAt,
  meetOpenParagraph,
  opensRawHtmlBlock,
  readListMarker,
  type HiddenBlocks,
  type TextRange,
} from '../../../src/core/markdown-parsing/blocks';

type RangeKind = keyof HiddenBlocks;

/** The source text of each range of one kind, so a fixture reads as what it hides. */
function hidden(content: string, kind: RangeKind = 'all'): string[] {
  return findHiddenBlocks(content)[kind].map(({ start, end }) =>
    content.slice(start, end)
  );
}

describe('findHiddenBlocks', () => {
  describe('quote end', () => {
    it('should run an unclosed quoted fence through lazy lines', () => {
      expect(hidden('> ```\nCODE\nAFTER', 'fenced')).toEqual([
        '> ```\nCODE\nAFTER',
      ]);
    });

    it('should end a quoted fence at a lower-depth blank line', () => {
      expect(hidden('> ```\n> CODE\n\nAFTER', 'fenced')).toEqual([
        '> ```\n> CODE\n',
      ]);
    });

    it('should end a quoted fence at a lower-depth line indented 4 columns', () => {
      const input = '> ```\n> code\n    X\nAFTER';
      expect(hidden(input, 'fenced')).toEqual(['> ```\n> code\n']);
      expect(hidden(input, 'indented')).toEqual([]);
    });

    it('should end a quoted fence at a lower-depth block math opener', () => {
      const input = '> ```\n> code\n$$\nm\n$$\nAFTER';
      expect(hidden(input, 'fenced')).toEqual(['> ```\n> code\n']);
      expect(hidden(input, 'math')).toEqual(['$$\nm\n$$\n']);
    });

    it('should end a quoted comment at a lower-depth marker line', () => {
      expect(hidden('> %%\n> hidden\n- item', 'comments')).toEqual([
        '> %%\n> hidden\n',
      ]);
    });
  });

  describe('list item end', () => {
    it('should end a block at a marker below the item content offset', () => {
      expect(hidden('1. a\n   ```\n   code\n  - b\n\nAFTER', 'fenced')).toEqual(
        ['   ```\n   code\n']
      );
    });

    it('should keep a nested marker inside the block', () => {
      expect(hidden('- a\n  ```\n  - b\n  ```\nAFTER', 'fenced')).toEqual([
        '  ```\n  - b\n  ```\n',
      ]);
    });

    it('should end a block at rel indent 0 after a blank line', () => {
      expect(hidden('- item\n  ```\n  code\n\nAFTER', 'fenced')).toEqual([
        '  ```\n  code\n\n',
      ]);
    });

    it('should count a tab-only line as blank for the item end', () => {
      expect(hidden('- a\n  ```\n  code\n\t\nAFTER', 'fenced')).toEqual([
        '  ```\n  code\n\t\n',
      ]);
    });

    it('should end a block at text below the item content offset after a blank line', () => {
      expect(
        hidden(
          '- a\n  - b\n    ```\n    code\n\n  parent text\n\nAFTER',
          'fenced'
        )
      ).toEqual(['    ```\n    code\n\n']);
    });

    it('should end a block at a line that closes the list', () => {
      expect(hidden('- item\n  ```\n  code\n```\nAFTER', 'fenced')).toEqual([
        '  ```\n  code\n',
        '```\nAFTER',
      ]);
    });
  });

  describe('list item end wins over a closer', () => {
    it('should reopen a fence on the line that ends the item', () => {
      expect(hidden('- item\n  ```\n  code\n\n```\nAFTER', 'fenced')).toEqual([
        '  ```\n  code\n\n',
        '```\nAFTER',
      ]);
    });

    it('should reopen block math on the line that ends the item', () => {
      expect(hidden('- item\n  $$\n  x\n\n$$\nAFTER', 'math')).toEqual([
        '  $$\n  x\n\n',
        '$$\nAFTER',
      ]);
    });

    it('should reopen a block comment on the line that ends the item', () => {
      expect(hidden('- item\n  %%\n  hidden\n\n%%\nAFTER', 'comments')).toEqual(
        ['  %%\n  hidden\n\n', '%%\nAFTER']
      );
    });
  });

  describe('list state', () => {
    it('should close the list before an opener below the content offset opens', () => {
      expect(hidden('- item\n```\ncode\n\nmore\n```\nAFTER', 'fenced')).toEqual(
        ['```\ncode\n\nmore\n```\n']
      );
      expect(
        hidden('- item\n%%\nhidden\n\nmore hidden\n%%\nAFTER', 'comments')
      ).toEqual(['%%\nhidden\n\nmore hidden\n%%']);
    });

    it('should close the list at a fence or comment opener below the outermost content offset', () => {
      expect(
        hidden('1. a\n  ```\n  code\n\nmore\n  ```\nAFTER', 'fenced')
      ).toEqual(['  ```\n  code\n\nmore\n  ```\n']);
      expect(
        hidden('1. a\n  %%\n  hidden\n\nmore\n  %%\nAFTER', 'comments')
      ).toEqual(['  %%\n  hidden\n\nmore\n  %%']);
    });

    it('should keep the list open at a math opener', () => {
      expect(hidden('1. a\n  $$\n  x\n\nmore\n  $$\nAFTER', 'math')).toEqual([
        '  $$\n  x\n\n',
        '  $$\nAFTER',
      ]);
      const input = '- item\n$$\nx\n$$\n\n    X\nAFTER';
      expect(hidden(input, 'math')).toEqual(['$$\nx\n$$\n']);
      expect(hidden(input, 'indented')).toEqual([]);
    });

    it('should open no indented code while a list is open', () => {
      expect(hidden('- item\n\n    code', 'indented')).toEqual([]);
    });

    it('should close the list at text at rel indent 0 after a blank line', () => {
      expect(hidden('- item\n\nAFTER\n\n    code', 'indented')).toEqual([
        '    code',
      ]);
    });

    it('should close the list at a quote after a blank line', () => {
      expect(hidden('- item\n\n> q\n\n    code', 'indented')).toEqual([
        '    code',
      ]);
    });

    it('should close the list at a fall in depth', () => {
      expect(hidden('> - item\n\n    code', 'indented')).toEqual(['    code']);
    });
  });

  // A non-marker line back at a parent item's indent belongs to that item, so a block it opens ends only with the parent
  describe('block at a parent item indent', () => {
    it('should keep a blank line inside a fence opened after a nested item', () => {
      expect(
        hidden(
          '1. Install deps\n   - note: needs node 20\n   ```bash\n   npm install\n\n   npm run build\n   ```\n2. Next\n\nAFTER',
          'fenced'
        )
      ).toEqual(['   ```bash\n   npm install\n\n   npm run build\n   ```\n']);
    });

    it('should keep marker-like body lines inside the fence', () => {
      expect(
        hidden(
          '- a\n  - b\n  ```yaml\n  - key: value\n  - other: thing\n  ```\n- next\n\nAFTER',
          'fenced'
        )
      ).toEqual(['  ```yaml\n  - key: value\n  - other: thing\n  ```\n']);
    });

    it('should tie a fence after parent text to the parent item', () => {
      expect(
        hidden(
          '- a\n  - b\n\n  parent text\n\n  ```js\n  const x = 1;\n\n  const y = 2;\n  ```\n- next',
          'fenced'
        )
      ).toEqual(['  ```js\n  const x = 1;\n\n  const y = 2;\n  ```\n']);
    });

    it('should keep the list open for a quote at the parent item offset after a blank line', () => {
      expect(
        hidden('- a\n  - b\n\n  > quote\n\n    X\n\nAFTER', 'indented')
      ).toEqual([]);
    });
  });

  describe('quote in a list item', () => {
    it('should count a tab-indented quote at the content offset', () => {
      expect(
        hidden('- item\n\t> ```\n\t> code\n\t> ```\n- next', 'fenced')
      ).toEqual(['\t> ```\n\t> code\n\t> ```\n']);
    });

    it('should count a quote indented 4 spaces past an ordered marker', () => {
      expect(
        hidden('1. item\n    > ```\n    > code\n    > ```\n2. next', 'fenced')
      ).toEqual(['    > ```\n    > code\n    > ```\n']);
    });

    it('should keep the list open for a quote that continues a paragraph', () => {
      expect(hidden('- item\n> ```\n> code\n> ```\nAFTER', 'fenced')).toEqual([
        '> ```\n> code\n> ```\n',
      ]);
      expect(hidden('- item\n> %%\n> hidden\n> %%\nAFTER', 'comments')).toEqual(
        ['> %%\n> hidden\n> %%']
      );
      expect(
        hidden(
          '1. one\n2. two\n> [!tip]\n> ```bash\n> npm i\n> ```\n\nAFTER',
          'fenced'
        )
      ).toEqual(['> ```bash\n> npm i\n> ```\n']);
    });

    it('should keep the list open for a quote at the content offset after a blank line', () => {
      expect(
        hidden('- item\n  > quote\n\n    continuation', 'indented')
      ).toEqual([]);
    });

    it('should keep the list open for an unindented quote after a non-blank line', () => {
      expect(hidden('- item\n> q\n\n    X\nAFTER', 'indented')).toEqual([]);
    });
  });

  describe('marker-line openers', () => {
    it('should start the range at the opener after the marker', () => {
      expect(
        hidden('1. ```bash\n   npm install\n   ```\n2. Then run', 'fenced')
      ).toEqual(['```bash\n   npm install\n   ```\n']);
      expect(hidden('- $$\n  x\n  $$\n- next', 'math')).toEqual([
        '$$\n  x\n  $$\n',
      ]);
      expect(hidden('- %%\n  hidden\n  %%\n- next', 'comments')).toEqual([
        '%%\n  hidden\n  %%',
      ]);
      expect(hidden('- <!--\n  hidden\n  -->\n- next', 'comments')).toEqual([
        '<!--\n  hidden\n  -->',
      ]);
    });

    it('should read the opener after a task checkbox', () => {
      expect(hidden('- [ ] ```\n  code\n  ```\n- next', 'fenced')).toEqual([
        '```\n  code\n  ```\n',
      ]);
    });

    it('should read the opener after a nested marker', () => {
      expect(
        hidden('- a\n\t- ```\n\t  CODE\n\t  ```\n\t- sib\n- next', 'fenced')
      ).toEqual(['```\n\t  CODE\n\t  ```\n']);
    });

    it('should read the opener after two markers on one line, inside the inner item', () => {
      expect(hidden('- - ```\n    CODE\n    ```\n- next', 'fenced')).toEqual([
        '```\n    CODE\n    ```\n',
      ]);
      expect(hidden('- 1. $$\n     m\n     $$\n- next', 'math')).toEqual([
        '$$\n     m\n     $$\n',
      ]);
      expect(hidden('* + %%\n    c\n    %%\n- next', 'comments')).toEqual([
        '%%\n    c\n    %%',
      ]);
    });

    it('should end a block opened in the inner item at a line below its content offset after a blank line', () => {
      expect(hidden('- - ```\n    code\n\n  AFTER', 'fenced')).toEqual([
        '```\n    code\n\n',
      ]);
    });
  });

  describe('cut-off math opener', () => {
    it.each([
      '- $$$ Fancy place\n- $$ Mid place\n- $ Cheap\n\nAFTER',
      '- $ Cheap\n- $$ Mid\n- $$$ Fancy\n\nAFTER',
      '- Food\n\t- $ Cheap\n\t- $$ Mid\n\n- Hotels\n\t- $$ Mid\n\t- $$$ Fancy\n\nAFTER',
      '- a\n\t- $$ b\n\n- next',
      '- a\n  - $$ b\n\n  parent text\n- next',
      '- $$ a\n\nAFTER',
      '- $$ a\n\n1. next\n\nAFTER',
      '- item\n$$ a\n\nAFTER',
      '- item\n\n  $$\n\nAFTER',
      '> $$ a\n\nAFTER',
      '> Prices:\n> $$ for two',
      'para\n\n$$ is what I paid',
      '$$ a',
    ])('should leave %j as text', (input) => {
      expect(hidden(input, 'math')).toEqual([]);
    });

    it.each([
      ['- $$$ Fancy\n  more\n\nAFTER', '$$$ Fancy\n  more\n\n'],
      ['- $$ a\n\n- next\n\nAFTER', '$$ a\n\n'],
      ['- $$ a\n  \n- next', '$$ a\n  \n'],
      ['> $$ a\n>\n\nAFTER', '> $$ a\n>\n'],
      ['- $$ a\n\n  b\n\nAFTER', '$$ a\n\n  b\n\n'],
      ['- item\n$$\nx\n\nAFTER', '$$\nx\n\n'],
      ['$$ a\n\nAFTER', '$$ a\n\nAFTER'],
      ['$$ a\n', '$$ a\n'],
    ])('should read %j as math', (input, math) => {
      expect(hidden(input, 'math')).toEqual([math]);
    });
  });

  describe('fenced code', () => {
    it('should open no fence past 3 columns with no list open', () => {
      expect(hidden('para\n    ```\nX\n```\nAFTER', 'fenced')).toEqual([
        '```\nAFTER',
      ]);
    });

    it('should open no backtick fence whose info string holds a backtick', () => {
      expect(hidden('```js`\nCODE\n```\nAFTER', 'fenced')).toEqual([
        '```\nAFTER',
      ]);
    });

    it('should let a tilde fence info string hold tildes', () => {
      expect(hidden('~~~hi~~~\nCODE\nAFTER', 'fenced')).toEqual([
        '~~~hi~~~\nCODE\nAFTER',
      ]);
    });

    it('should close at a longer run of the same character', () => {
      expect(hidden('```\nCODE\n````\nAFTER', 'fenced')).toEqual([
        '```\nCODE\n````\n',
      ]);
    });

    it('should not close at a closer with text after it or past 3 columns', () => {
      expect(hidden('```\nCODE\n```` x\nAFTER', 'fenced')).toEqual([
        '```\nCODE\n```` x\nAFTER',
      ]);
      expect(hidden('```\nCODE\n    ```\nAFTER', 'fenced')).toEqual([
        '```\nCODE\n    ```\nAFTER',
      ]);
    });
  });

  describe('block math', () => {
    it('should leave a line holding a second `$$` to inline math', () => {
      expect(hidden('$$x$$ tail', 'math')).toEqual([]);
    });

    it('should close at a line ending with a long enough `$` run', () => {
      expect(hidden('$$\nM\ntext $$\nAFTER', 'math')).toEqual([
        '$$\nM\ntext $$\n',
      ]);
      expect(hidden('$$\nM\n$$ x\n$$\nAFTER', 'math')).toEqual([
        '$$\nM\n$$ x\n$$\n',
      ]);
      expect(hidden('$$$\nM\n$$\nAFTER\n$$$\nTAIL', 'math')).toEqual([
        '$$$\nM\n$$\nAFTER\n$$$\n',
      ]);
    });

    it('should close at an escaped closer', () => {
      expect(hidden('$$\nx \\$$\nAFTER\n$$\nEND', 'math')).toEqual([
        '$$\nx \\$$\n',
        '$$\nEND',
      ]);
    });

    it('should interrupt a paragraph', () => {
      expect(hidden('Intro\n$$\nx\n$$\nOutro', 'math')).toEqual([
        '$$\nx\n$$\n',
      ]);
    });
  });

  describe('indented code', () => {
    it('should open only after a line that allows it', () => {
      expect(hidden('para\n    X\nAFTER', 'indented')).toEqual([]);
      expect(hidden('# H\n    X\nAFTER', 'indented')).toEqual(['    X\n']);
      expect(hidden('***\n    X', 'indented')).toEqual(['    X']);
      expect(hidden('```\na\n```\n    X\nAFTER', 'indented')).toEqual([
        '    X\n',
      ]);
      expect(hidden('    INDENTED\n    MORE\n\nAFTER', 'indented')).toEqual([
        '    INDENTED\n    MORE\n',
      ]);
    });

    it('should open after a block comment closer only with nothing after it', () => {
      expect(hidden('para\n%%\nc\n%% tail\n    X\nAFTER', 'indented')).toEqual(
        []
      );
      expect(hidden('para\n%%\nc\n%%\n    X\nAFTER', 'indented')).toEqual([
        '    X\n',
      ]);
    });

    it('should not open after a tab-only line that continues a paragraph', () => {
      expect(hidden('para\n\t\n    X', 'indented')).toEqual([]);
    });

    it('should open after a tab-only line where no paragraph is open', () => {
      expect(hidden('para\n\n\t\n    X\n\nAFTER', 'indented')).toEqual([
        '    X\n',
      ]);
      expect(hidden('\t\n    X\nAFTER', 'indented')).toEqual(['    X\n']);
    });

    it('should end at a change of quote depth', () => {
      expect(hidden('    code\n>     x\nafter', 'indented')).toEqual([
        '    code\n',
      ]);
    });

    it('should continue through blank lines and exclude trailing ones', () => {
      expect(hidden('para\n\n    X\n\n    Y\n\n\nAFTER', 'indented')).toEqual([
        '    X\n\n    Y\n',
      ]);
    });

    it('should count a tab as 4 columns', () => {
      expect(hidden('para\n\n\tTAB\n\nAFTER', 'indented')).toEqual(['\tTAB\n']);
    });
  });

  describe('block comments', () => {
    it('should close a `%%` block at the first later `%%`', () => {
      expect(hidden('%%\nhidden\n%% tail\nAFTER', 'comments')).toEqual([
        '%%\nhidden\n%%',
      ]);
    });

    it('should open no `%%` block on a line with a later `%`', () => {
      expect(hidden('%% 50% off\nhidden\n%%\nAFTER', 'comments')).toEqual([
        '%%\nAFTER',
      ]);
    });

    it('should close a `<!--` block on its own line', () => {
      expect(hidden('<!-- a --> tail\nAFTER', 'comments')).toEqual([
        '<!-- a -->',
      ]);
      expect(hidden('<!-->\nhidden\n-->\nAFTER', 'comments')).toEqual([
        '<!-->',
      ]);
      expect(hidden('<!--->\nhidden', 'comments')).toEqual(['<!--->']);
    });

    it('should close a `<!--` block on a later line', () => {
      expect(hidden('<!--\nhidden\n-->\nAFTER', 'comments')).toEqual([
        '<!--\nhidden\n-->',
      ]);
    });

    it('should end an unclosed comment with its quote', () => {
      expect(hidden('> %%\n> hidden\n\nAFTER', 'comments')).toEqual([
        '> %%\n> hidden\n',
      ]);
      expect(hidden('> %%\n> hidden\n%%\nAFTER', 'comments')).toEqual([
        '> %%\n> hidden\n',
        '%%\nAFTER',
      ]);
    });

    it('should run an unclosed comment in a list item to the end of the list', () => {
      expect(
        hidden('- item\n  <!--\n  hidden\n- next\n\nAFTER', 'comments')
      ).toEqual(['  <!--\n  hidden\n- next\n\n']);
      expect(
        hidden('> a\n> > <!--\n> > x\n>\n> b\n\nAFTER', 'comments')
      ).toEqual(['> > <!--\n> > x\n>\n> b\n']);
    });

    // Reading view writes a `-->` as typed, so one anywhere later in the list or quote closes the comment, in code included
    it('should close a comment past its list item at the first later closer', () => {
      expect(hidden('- a\n  <!--\n- b -->\n- c\n\nAFTER', 'comments')).toEqual([
        '  <!--\n- b -->',
      ]);
      expect(
        hidden('- a\n  <!--\n  x\n- b\n\n  ```\n  -->\n  ```\n- d', 'comments')
      ).toEqual(['  <!--\n  x\n- b\n\n  ```\n  -->']);
    });

    it('should show the rest of a closing line as raw HTML', () => {
      expect(hidden('<!-- a --> **b**\nAFTER', 'shownHtml')).toEqual([
        ' **b**\n',
      ]);
      expect(hidden('<!--\nx\n--> ![[i.png]]\nAFTER', 'shownHtml')).toEqual([
        ' ![[i.png]]\n',
      ]);
      expect(hidden('<!-- a -->  \nAFTER', 'shownHtml')).toEqual([]);
      expect(hidden('%% a %% **b**\nAFTER', 'shownHtml')).toEqual([]);
    });

    it('should open a comment at 4 spaces or a tab inside a list item', () => {
      expect(hidden('- item\n\n    %%\n    text\n\nAFTER', 'comments')).toEqual(
        ['    %%\n    text\n\n']
      );
      expect(
        hidden('- item\n\t%%\n\thidden\n\t%%\n- next', 'comments')
      ).toEqual(['\t%%\n\thidden\n\t%%']);
    });

    it('should open nothing while a comment is open', () => {
      const percent = '%%\n```\n%%\nAFTER';
      expect(hidden(percent, 'comments')).toEqual(['%%\n```\n%%']);
      expect(hidden(percent, 'fenced')).toEqual([]);
      const html = '<!--\n```\n-->\nAFTER';
      expect(hidden(html, 'comments')).toEqual(['<!--\n```\n-->']);
      expect(hidden(html, 'fenced')).toEqual([]);
      const indented = '%%\n\n    indented %%\n\nAFTER';
      expect(hidden(indented, 'comments')).toEqual(['%%\n\n    indented %%']);
      expect(hidden(indented, 'indented')).toEqual([]);
      expect(hidden('> %%\n> ```\n> %%\n> AFTER', 'comments')).toEqual([
        '> %%\n> ```\n> %%',
      ]);
    });

    it('should leave a comment opener inside block math literal', () => {
      const input = '$$\n%%\n$$\nAFTER';
      expect(hidden(input, 'math')).toEqual(['$$\n%%\n$$\n']);
      expect(hidden(input, 'comments')).toEqual([]);
    });
  });

  // Nothing inside `<pre>`, `<script>`, `<style>` or `<textarea>` is Markdown, and the block runs to the first line holding any of their closing tags
  describe('raw HTML blocks', () => {
    it('should open nothing inside the block', () => {
      const input =
        '<pre><code>```js\ncode\n```</code></pre>\n\nProse after the example.';
      expect(hidden(input, 'html')).toEqual([
        '<pre><code>```js\ncode\n```</code></pre>',
      ]);
      expect(hidden(input, 'fenced')).toEqual([]);
      expect(hidden('<style>\n%%\n</style>\n\nAFTER', 'comments')).toEqual([]);
    });

    it('should run across blank lines to the closing tag', () => {
      expect(
        hidden('<pre>\n```\n\nstill pre\n</pre> tail\n\nAFTER', 'html')
      ).toEqual(['<pre>\n```\n\nstill pre\n</pre>']);
    });

    it('should close at any of the four closing tags, in any case', () => {
      expect(hidden('<script>\n```\n</textarea>\nAFTER', 'html')).toEqual([
        '<script>\n```\n</textarea>',
      ]);
      expect(hidden('<PRE>\n```\n</Pre> tail\n\nAFTER', 'html')).toEqual([
        '<PRE>\n```\n</Pre>',
      ]);
    });

    it('should close on its own line', () => {
      expect(hidden('<pre>x</pre> tail\n```\ncode\n```', 'html')).toEqual([
        '<pre>x</pre>',
      ]);
    });

    it('should interrupt a paragraph', () => {
      expect(hidden('para\n<pre>\n```\n</pre>\nAFTER', 'html')).toEqual([
        '<pre>\n```\n</pre>',
      ]);
    });

    it('should not open on a longer tag name', () => {
      expect(hidden('<prefix>\n```\ncode', 'html')).toEqual([]);
    });

    // Obsidian holds a block opened on a lazy line of a list item to that line, so the fence after it opens
    it('should hold a block on a lazy list line to that line', () => {
      const input = '- item\n<pre>\n```\n</pre>\n\n    X\nAFTER';
      expect(hidden(input, 'html')).toEqual(['<pre>\n']);
      expect(hidden(input, 'fenced')).toEqual(['```\n</pre>\n\n    X\nAFTER']);
    });

    it('should hide a processing instruction, declaration or CDATA section through its closer', () => {
      expect(hidden('para\n<?php\n```\n?> tail\n\nAFTER', 'html')).toEqual([
        '<?php\n```\n?>',
      ]);
      expect(hidden('<!X y\n```\nz> tail\n\nAFTER', 'html')).toEqual([
        '<!X y\n```\nz>',
      ]);
      expect(hidden('<![CDATA[ a\n```\nb ]]> tail', 'html')).toEqual([
        '<![CDATA[ a\n```\nb ]]>',
      ]);
      expect(hidden('<? a\n\nb ?> c', 'html')).toEqual(['<? a\n\nb ?>']);
      expect(hidden('a\n<!DOCTYPE html> tail\nb', 'html')).toEqual([
        '<!DOCTYPE html>',
      ]);
    });

    it('should not open a declaration without a letter after `<!`', () => {
      expect(hidden('a\n<!1>\nb', 'html')).toEqual([]);
    });

    it('should show the rest of a closing line as raw HTML', () => {
      expect(hidden('<pre>\nx\n</pre> **b**\nAFTER', 'shownHtml')).toEqual([
        ' **b**\n',
      ]);
      expect(hidden('para\n<?php x ?> **b**\nmore', 'shownHtml')).toEqual([
        ' **b**\n',
      ]);
    });

    // The browser reads a raw text element to its end tag, past the end of its list item, while the item's end closes a `<pre>`
    it('should run an unclosed raw text block in a list item to the end of the list', () => {
      expect(hidden('- a\n  <script>\n  x\n- b\n- c\n\nAFTER', 'html')).toEqual(
        ['  <script>\n  x\n- b\n- c\n\n']
      );
      expect(
        hidden('- a\n  <script>\n  x\n- b </script> c\n- d', 'html')
      ).toEqual(['  <script>\n  x\n- b </script>']);
      expect(hidden('- a\n  <pre>\n  x\n- b\n\nAFTER', 'html')).toEqual([
        '  <pre>\n  x\n',
      ]);
      expect(hidden('- a\n  <?php\n  x\n- b\n\nAFTER', 'html')).toEqual([
        '  <?php\n  x\n',
      ]);
    });
  });

  // Text 5 or more columns past a list marker is indented code, which goes on while lines sit 4 columns past the item's content offset
  describe('indented code on a marker line', () => {
    it.each<[string, string[]]>([
      ['-     code\n\nAFTER', ['code\n']],
      ['1.     code\n\nAFTER', ['code\n']],
      ['- -     code\n\nAFTER', ['code\n']],
      [
        '- a\n  -     code\n        more code\n\nAFTER',
        ['code\n        more code\n'],
      ],
      ['- a\n  -      code\n  more\n\nAFTER', ['code\n']],
      ['- a\n  -  \t  code\n\nAFTER', ['code\n']],
      ['-     <!--\n\nAFTER', ['<!--\n']],
    ])('should find the code in %j', (input, code) => {
      expect(hidden(input, 'indented')).toEqual(code);
    });

    it('should leave text 4 columns past the marker as the item text', () => {
      expect(hidden('-    x\n\nAFTER', 'indented')).toEqual([]);
      expect(hidden('- a\n  -\tcode\n\nAFTER', 'indented')).toEqual([]);
    });

    it('should open no block inside the code', () => {
      expect(hidden('-     <!--\n\nAFTER', 'comments')).toEqual([]);
    });
  });

  // Each list item runs from its marker and each quote from its `>`, to the start of the line that ends it, without trailing blank lines
  describe('list items and quotes', () => {
    it('should record each item and the list', () => {
      const input = '- a\n  - b\n- c\n\nAFTER';
      expect(hidden(input, 'containers')).toEqual([
        '- a\n  - b\n',
        '- b\n',
        '- c\n',
      ]);
      expect(hidden(input, 'sections')).toEqual(['- a\n  - b\n- c\n']);
    });

    it('should keep an item open across a blank line it continues past', () => {
      const input = '- a\n\n  P1\n- b';
      expect(hidden(input, 'containers')).toEqual(['- a\n\n  P1\n', '- b']);
      expect(hidden(input, 'sections')).toEqual([input]);
    });

    it('should record each quote, a lazy line included', () => {
      const input = '> a\n> > b\nlazy\n>\n> c\n\nAFTER';
      expect(hidden(input, 'containers')).toEqual([
        '> a\n> > b\nlazy\n>\n> c\n',
        '> b\nlazy\n',
      ]);
      expect(hidden(input, 'sections')).toEqual(['> a\n> > b\nlazy\n>\n> c\n']);
    });

    it('should hold a quote opened in a list item inside the list', () => {
      const input = '- > a\n  > b\n- c\n\nAFTER';
      expect(hidden(input, 'containers')).toEqual([
        '- > a\n  > b\n',
        '> a\n  > b\n',
        '- c\n',
      ]);
      expect(hidden(input, 'sections')).toEqual(['- > a\n  > b\n- c\n']);
    });

    it('should hold a list inside a quote in the quote', () => {
      const input = '> - a\n> - b\n\nAFTER';
      expect(hidden(input, 'containers')).toEqual([
        '> - a\n> - b\n',
        '- a\n',
        '- b\n',
      ]);
      expect(hidden(input, 'sections')).toEqual(['> - a\n> - b\n']);
    });

    it('should record nothing for a note without a list or quote', () => {
      expect(findHiddenBlocks('a\n\nb').containers).toEqual([]);
      expect(findHiddenBlocks('a\n\nb').sections).toEqual([]);
    });

    it('should record each list item with its content offset and the quote depth of its list', () => {
      const input = '- a\n  1.  b\n\n> * c\n\nAFTER';
      const items = findHiddenBlocks(input).listItems;
      expect(
        items.map(({ start, end, contentOffset, depth }) => [
          input.slice(start, end),
          contentOffset,
          depth,
        ])
      ).toEqual([
        ['- a\n  1.  b\n', 2, 0],
        ['1.  b\n', 6, 0],
        ['* c\n', 2, 1],
      ]);
    });
  });

  // A block-level tag or a lone tag opens a block Reading view shows as raw text, parsing no Markdown inside it, until a line of spaces
  describe('shown raw HTML blocks', () => {
    it('should open nothing inside the block', () => {
      const input = '<div>\n```\n</div>\n\nAFTER';
      expect(hidden(input, 'shownHtml')).toEqual(['<div>\n```\n</div>\n']);
      expect(hidden(input, 'fenced')).toEqual([]);
      expect(hidden('<div>\n%%\nx\n\nAFTER', 'comments')).toEqual([]);
    });

    it('should leave the block out of `all`', () => {
      expect(findHiddenBlocks('<div>\nx\n</div>').all).toEqual([]);
    });

    it('should run through a tab-only line', () => {
      expect(hidden('<div>\nx\t\n\t\n```\n\nAFTER', 'shownHtml')).toEqual([
        '<div>\nx\t\n\t\n```\n',
      ]);
    });

    it('should interrupt a paragraph at a block-level tag, opening or closing', () => {
      expect(hidden('para\n<div>\n```\n\nAFTER', 'fenced')).toEqual([]);
      expect(hidden('para\n</pre>\n```\n\nAFTER', 'fenced')).toEqual([]);
      expect(hidden('para\n<meta>\n```\n\nAFTER', 'fenced')).toEqual([]);
    });

    it('should not interrupt a paragraph at a lone tag', () => {
      expect(hidden('para\n<span>\n```\nAFTER', 'fenced')).toEqual([
        '```\nAFTER',
      ]);
      expect(hidden('para\n</script>\n```\nAFTER', 'fenced')).toEqual([
        '```\nAFTER',
      ]);
    });

    it('should open a lone tag where no paragraph is open', () => {
      expect(hidden('<span>\n```\n\nAFTER', 'shownHtml')).toEqual([
        '<span>\n```\n',
      ]);
      expect(hidden('</script>\n```\n\nAFTER', 'shownHtml')).toEqual([
        '</script>\n```\n',
      ]);
      expect(hidden('- <span>\n  ```\n\nAFTER', 'shownHtml')).toEqual([
        '<span>\n  ```\n',
      ]);
      expect(
        hidden('<custom-tag a="1" b=\'2\' c=3 d>\n```\n\nAFTER', 'shownHtml')
      ).toHaveLength(1);
    });

    it('should not read a tag with text after it as a lone tag', () => {
      expect(hidden('<span>x</span>\n```\nAFTER', 'fenced')).toEqual([
        '```\nAFTER',
      ]);
    });

    it('should end a quoted block at a lower-depth block-level tag, while a lone tag is lazy content', () => {
      expect(hidden('> ```\n> code\n<div>\nAFTER', 'fenced')).toEqual([
        '> ```\n> code\n',
      ]);
      expect(hidden('> ```\n> code\n<span>\nAFTER', 'fenced')).toEqual([
        '> ```\n> code\n<span>\nAFTER',
      ]);
    });
  });

  it('should order `all` by start across kinds', () => {
    expect(
      hidden('    code\n\n```\nf\n```\n\n<pre>\np\n</pre>\n\n$$\nm\n$$')
    ).toEqual(['    code\n', '```\nf\n```\n', '<pre>\np\n</pre>', '$$\nm\n$$']);
  });

  describe('cardlink content', () => {
    it('should expose a closed cardlink body', () => {
      expect(findHiddenBlocks('```cardlink\nimage: a.png\n```').fenced).toEqual(
        [{ start: 0, end: 28, isCardlink: true, content: 'image: a.png\n' }]
      );
    });

    it('should expose an unclosed cardlink body to where it ends', () => {
      const [block] = findHiddenBlocks('```embed\nurl: x\nimage: a.png').fenced;
      expect(block.isCardlink).toBe(true);
      expect(block.content).toBe('url: x\nimage: a.png\n');
    });

    it('should strip the quote prefix and the opener indentation', () => {
      expect(
        findHiddenBlocks('> ```cardlink\n> image: a.png\n> ```').fenced[0]
          .content
      ).toBe('image: a.png\n');
      expect(
        findHiddenBlocks('- ```cardlink\n  image: a.png\n  ```').fenced[0]
          .content
      ).toBe('image: a.png\n');
    });

    it('should leave a plain fence without content', () => {
      expect(findHiddenBlocks('```js\nlet a;\n```').fenced[0]).toMatchObject({
        isCardlink: false,
        content: '',
      });
    });
  });

  it('should read CRLF input', () => {
    expect(hidden('```\r\ncode\r\n```\r\nAFTER', 'fenced')).toEqual([
      '```\r\ncode\r\n```\r\n',
    ]);
    expect(hidden('> %%\r\n> hidden\r\n\r\nAFTER', 'comments')).toEqual([
      '> %%\r\n> hidden\r\n',
    ]);
    expect(hidden('para\r\n\r\n    X\r\n\r\nAFTER', 'indented')).toEqual([
      '    X\r\n',
    ]);
  });
});

describe('inline span line tests', () => {
  it.each([
    ['', 0],
    ['  ', 0],
    ['>', 1],
    ['> q', 0],
    ['q', 1],
    ['# H', 0],
    ['    - item', 0],
    ['2. item', 0],
    ['```', 0],
    ['***', 0],
    ['---', 0],
    ['<div>', 0],
    ['</details>', 0],
    ['<meta>', 0],
    ['</pre>', 0],
    ['<?php', 0],
    ['<!DOCTYPE html>', 0],
    ['<![CDATA[', 0],
  ] as const)('should stop a search at %j from depth %i', (line, depth) => {
    expect(isInlineSpanStopLine(line, depth, null)).toBe(true);
  });

  it.each([
    ['\t', 0],
    ['text', 0],
    ['<span>y</span>', 0],
    ['<span>', 0],
    ['</script>', 0],
    ['<search>', 0],
    ['<b>bold</b>', 0],
    ['<https://x.com>', 0],
    ['```js`', 0],
    ['    # not a heading', 0],
    ['> q', 1],
    ['=====', 0],
    ['--', 0],
  ] as const)(
    'should continue a search through %j at depth %i',
    (line, depth) => {
      expect(isInlineSpanStopLine(line, depth, null)).toBe(false);
    }
  );

  it("should stop at a run of `=` or `-` only where it underlines the paragraph's one line", () => {
    expect(isInlineSpanStopLine('=====', 0, 'a $x')).toBe(true);
    expect(isInlineSpanStopLine('--', 0, 'a $x')).toBe(true);
    expect(isInlineSpanStopLine('> ===', 1, '> a $x')).toBe(true);
    // Under a paragraph of two or more lines, or indented past the text, the run is text
    expect(isInlineSpanStopLine('=====', 0, null)).toBe(false);
    expect(isInlineSpanStopLine(' ==', 0, 'a $x')).toBe(false);
    // `---` is a thematic break wherever it does not underline
    expect(isInlineSpanStopLine('---', 0, null)).toBe(true);
  });

  describe('findInlineSearchEnd', () => {
    /** Where a search for a span opened on the first line of `text` stops, with no closer limiting it. */
    function searchEndFromFirstLine(text: string): number {
      return findInlineSearchEnd(text, 0, lineEndAt(text, 0), text.length);
    }

    it.each([
      // Under a paragraph of two lines Reading view shows the run as text, and math or a comment spans it (Obsidian 1.16.0)
      'a $x\nb\n===\nc$',
      'a $x\nb\n--\nc$',
      '> a $x\n> b\n> ===\n> c$',
      'z\na $x\n===\nc$',
    ])('should search %j through its run of `=` or `-`', (text) => {
      expect(searchEndFromFirstLine(text)).toBe(text.length);
    });

    it.each([
      ['a $x\n===\nc$', 5],
      ['- a $x\n  ===\n  c$', 7],
    ])(
      'should stop the search in %j at the underline of a one-line paragraph',
      (text, end) => {
        expect(searchEndFromFirstLine(text)).toBe(end);
      }
    );

    // Reading view shows `a <!-- x` as a heading under each block (Obsidian 1.16.0): the block ends any paragraph above it, so `a` is its paragraph's only line, which `===` underlines
    it.each([
      '```\nc\n```\na <!-- x\n===\n-->',
      '```\nx\n\ny\n```\na <!-- x\n===\n-->',
      '$$\nm\n$$\na <!-- x\n===\n-->',
      '%%\nc\n%%\na <!-- x\n===\n-->',
      '<!--\nc\n-->\na <!-- x\n===\n-->',
      '    code\na <!-- x\n===\n-->',
      '> ```\n> c\n> ```\n> a <!-- x\n> ===\n> -->',
    ])(
      'should stop the search in %j at the underline, given the blocks raw text holds',
      (text) => {
        const openerStart = text.indexOf('a <!--');
        const search = (blocks: readonly TextRange[]) =>
          findInlineSearchEnd(
            text,
            openerStart,
            lineEndAt(text, openerStart),
            text.length,
            blocks
          );
        expect(search(findHiddenBlocks(text).all)).toBe(
          text.indexOf('===', openerStart) - (text.includes('> ===') ? 2 : 0)
        );
      }
    );

    it('should read a block’s lines as paragraph text when given no blocks, as for text with them cut', () => {
      const text = '```\nc\n```\na <!-- x\n===\n-->';
      const openerStart = text.indexOf('a <!--');
      expect(
        findInlineSearchEnd(
          text,
          openerStart,
          lineEndAt(text, openerStart),
          text.length
        )
      ).toBe(text.length);
    });

    it('should read a paragraph opened after a setext heading as one line', () => {
      const text = 'x\n===\na $b\n===\nc$';
      const openerStart = text.indexOf('a $b');
      expect(
        findInlineSearchEnd(
          text,
          openerStart,
          lineEndAt(text, openerStart),
          text.length
        )
      ).toBe(text.indexOf('===', openerStart));
    });
  });

  describe('isParagraphContinued', () => {
    /** Whether the paragraph holding the first line of `text` goes on past it. */
    function firstLineContinues(text: string): boolean {
      const newline = text.indexOf('\n');
      return isParagraphContinued(
        text,
        0,
        newline === -1 ? text.length : newline
      );
    }

    it.each([
      'a\nb',
      '> a\nb',
      '> a\n> b',
      '- a\n  b',
      'a\n\tb',
      'a\n    b',
      'a\r\nb',
      'a\n ==',
    ])('should continue the first line of %j', (text) => {
      expect(firstLineContinues(text)).toBe(true);
    });

    it.each([
      'a',
      'a\n',
      'a\n\nb',
      'a\n- b',
      'a\n> b',
      'a\n# H',
      '# H\nb',
      '---\nb',
      '\nb',
      'a\n<div>',
      'a\n===',
      'a\n--',
    ])('should end the paragraph at the first line of %j', (text) => {
      expect(firstLineContinues(text)).toBe(false);
    });

    it('should continue a paragraph of two lines through a run of `=` or `-`, which is text there', () => {
      const text = 'a\nb\n===';
      expect(isParagraphContinued(text, 2, 3)).toBe(true);
      expect(isParagraphContinued('a\nb\n--', 2, 3)).toBe(true);
    });
  });

  it('should confine a span opened on a heading or callout title line', () => {
    expect(confinesInlineSpanToLine('# H $x')).toBe(true);
    expect(confinesInlineSpanToLine('> [!note] Budget: $500')).toBe(true);
    expect(confinesInlineSpanToLine('[!note] not in a quote')).toBe(false);
    expect(confinesInlineSpanToLine('para $x')).toBe(false);
  });
});

describe('readListMarker', () => {
  it('should chain the markers nested on one line, columns counted from the line', () => {
    const marker = readListMarker('- 1. [ ] x', 0);
    expect(marker).toMatchObject({ indent: 0, contentOffset: 2, type: '-' });
    expect(marker?.nested).toMatchObject({
      indent: 2,
      contentOffset: 5,
      type: '.',
      textStart: 9,
      nested: null,
    });
    expect(marker && innermostMarker(marker)).toBe(marker?.nested);
  });

  it('should read no nested marker after a task checkbox, past 4 spaces or in a thematic break', () => {
    expect(readListMarker('- [ ] - x', 0)?.nested).toBeNull();
    expect(readListMarker('-     - x', 0)?.nested).toBeNull();
    expect(readListMarker('- * * *', 0)?.nested).toBeNull();
    expect(readListMarker('- -[ ] x', 0)?.nested).toBeNull();
  });
});

describe('isSetextUnderlineShaped', () => {
  it('should match a run of `=` or `-` alone past a quote prefix and up to 3 columns', () => {
    expect(isSetextUnderlineShaped('===')).toBe(true);
    expect(isSetextUnderlineShaped('   --')).toBe(true);
    expect(isSetextUnderlineShaped('> > =')).toBe(true);
    expect(isSetextUnderlineShaped('    ===')).toBe(false);
    expect(isSetextUnderlineShaped('= =')).toBe(false);
    expect(isSetextUnderlineShaped('=-')).toBe(false);
  });

  it('should not match a run with a space or tab after it, which Reading view shows as text', () => {
    expect(isSetextUnderlineShaped('== ')).toBe(false);
    expect(isSetextUnderlineShaped('--\t')).toBe(false);
  });
});

describe('holdsParagraphText', () => {
  it('should read a list item with no text as none, a checkbox ending its line as text', () => {
    expect(holdsParagraphText('-')).toBe(false);
    expect(holdsParagraphText('> 1.')).toBe(false);
    expect(holdsParagraphText('- -')).toBe(false);
    expect(holdsParagraphText('- [ ]')).toBe(true);
    expect(holdsParagraphText('--')).toBe(true);
  });
});

describe('isSetextUnderline', () => {
  it.each([
    ['a', '==='],
    ['a', '-'],
    ['a', '--'],
    ['> a', '> ---'],
    ['- a', '  --'],
    ['1. a', '   =='],
    // Left of the item's text or in a shallower quote, the underline continues the text lazily
    ['1. a', '  =='],
    ['- a', '==='],
    ['> a', '=='],
    ['> a', '--'],
  ])('should make %j over %j a heading', (text, underline) => {
    expect(isSetextUnderline(text, underline)).toBe(true);
  });

  it.each([
    ['a', ' =='],
    ['a', '   =='],
    ['a', '\t=='],
    ['- a', '   =='],
    ['a', '== '],
    ['a', '- '],
    ['a', '> ==='],
    // Left of the item's text or in a shallower quote, `---` is a thematic break and `-` a list item
    ['- a', '---'],
    ['> a', '---'],
    ['> a', '-'],
    ['- a', ' -'],
  ])('should leave %j over %j no heading', (text, underline) => {
    expect(isSetextUnderline(text, underline)).toBe(false);
  });
});

describe('meetOpenParagraph', () => {
  it('should underline only a paragraph of one line, a longer one taking the run as text', () => {
    expect(meetOpenParagraph('===', 0, 'a')).toBe('underlines');
    expect(meetOpenParagraph('===', 0, null)).toBe('continues');
    expect(meetOpenParagraph('--', 0, null)).toBe('continues');
    expect(meetOpenParagraph(' ==', 0, 'a')).toBe('continues');
    expect(meetOpenParagraph('---', 0, null)).toBe('ends');
    expect(meetOpenParagraph('-', 0, null)).toBe('ends');
    expect(meetOpenParagraph('b', 0, 'a')).toBe('continues');
    expect(meetOpenParagraph('', 0, 'a')).toBe('ends');
  });
});

describe('opensRawHtmlBlock', () => {
  it('should match a block-level tag, a lone tag or a hidden raw HTML block start, not an inline tag with text after it', () => {
    expect(opensRawHtmlBlock('<div>a | b</div>', 0)).toBe(true);
    expect(opensRawHtmlBlock('</div> a', 0)).toBe(true);
    expect(opensRawHtmlBlock('<span title="a|b">', 0)).toBe(true);
    expect(opensRawHtmlBlock('<pre>x', 0)).toBe(true);
    expect(opensRawHtmlBlock('- <div>x', 2)).toBe(true);
    expect(opensRawHtmlBlock('<span>a</span>', 0)).toBe(false);
    expect(opensRawHtmlBlock('a <div>', 0)).toBe(false);
  });
});

describe('lineStartAt', () => {
  it('should find the start of the line holding a position', () => {
    expect(lineStartAt('ab\ncd', 0)).toBe(0);
    expect(lineStartAt('ab\ncd', 2)).toBe(0);
    expect(lineStartAt('ab\ncd', 3)).toBe(3);
    expect(lineStartAt('ab\ncd', 5)).toBe(3);
    expect(lineStartAt('\nab', 0)).toBe(0);
    expect(lineStartAt('\nab', 1)).toBe(1);
  });
});

describe('lineEndAt', () => {
  it('should find the line break ending the line holding a position, or the content end', () => {
    expect(lineEndAt('ab\ncd', 0)).toBe(2);
    expect(lineEndAt('ab\ncd', 2)).toBe(2);
    expect(lineEndAt('ab\ncd', 3)).toBe(5);
    expect(lineEndAt('ab\n', 3)).toBe(3);
  });
});
