import {
  confinesInlineSpanToLine,
  findHiddenBlocks,
  isInlineSpanStopLine,
  isParagraphContinued,
  type HiddenBlocks,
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

    it('should end an unclosed comment with its list item', () => {
      expect(
        hidden('- item\n  <!--\n  hidden\n- next\n\nAFTER', 'comments')
      ).toEqual(['  <!--\n  hidden\n']);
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
    ['=====', 0],
    ['--', 0],
    ['<div>', 0],
    ['</details>', 0],
    ['<meta>', 0],
    ['</pre>', 0],
    ['<?php', 0],
    ['<!DOCTYPE html>', 0],
    ['<![CDATA[', 0],
  ] as const)('should stop a search at %j from depth %i', (line, depth) => {
    expect(isInlineSpanStopLine(line, depth)).toBe(true);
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
  ] as const)(
    'should continue a search through %j at depth %i',
    (line, depth) => {
      expect(isInlineSpanStopLine(line, depth)).toBe(false);
    }
  );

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
    ])('should end the paragraph at the first line of %j', (text) => {
      expect(firstLineContinues(text)).toBe(false);
    });
  });

  it('should confine a span opened on a heading or callout title line', () => {
    expect(confinesInlineSpanToLine('# H $x')).toBe(true);
    expect(confinesInlineSpanToLine('> [!note] Budget: $500')).toBe(true);
    expect(confinesInlineSpanToLine('[!note] not in a quote')).toBe(false);
    expect(confinesInlineSpanToLine('para $x')).toBe(false);
  });
});
