import { cutInlineMath } from '../../../src/core/markdown-parsing/inline-math';
import { scanOpaque } from '../../../src/core/markdown-parsing/opaque-scan';

describe('cutInlineMath', () => {
  it('should return text without `$` unchanged', () => {
    expect(cutInlineMath('plain text')).toBe('plain text');
  });

  describe('`$` delimiters', () => {
    it.each([
      ['a $\nx$ b', 'a  b'],
      ['> a $x\n> $ b', '> a  b'],
      ['- a $x\n  $ b', '- a  b'],
      ['a $x^2$ b', 'a  b'],
      ['a $x$y b', 'a y b'],
    ])('should cut the math in %j', (input, expected) => {
      expect(cutInlineMath(input)).toBe(expected);
    });

    it.each([
      'a $x\n  $ b',
      'Cost $5 and $10',
      'Price $5-$10 today',
      'a $ x$ b',
      'a $x$5 b',
    ])('should leave %j as written', (input) => {
      expect(cutInlineMath(input)).toBe(input);
    });
  });

  it('should close a `$$` opener at the next `$$`', () => {
    expect(cutInlineMath('a $$x$$ b $$y$$ c')).toBe('a  b  c');
  });

  describe('closer search stop lines', () => {
    it.each([
      'a $x\n\ny$ b',
      'a $x\n# H\ny$ b',
      'a $x\n***\ny$ b',
      'a $x\n> q y$ b',
      '> a $x\n>\n> y$ b',
      '- a $x\n\t- b y$ c',
      'a $x\n=====\ny$ b',
    ])('should leave %j as written', (input) => {
      expect(cutInlineMath(input)).toBe(input);
    });

    it('should not stop at an inline HTML tag', () => {
      expect(cutInlineMath('a $x\n<span>y</span>$ b')).toBe('a  b');
    });
  });

  it.each(['> [!note] Budget: $500\n> We spent 300$ so far', '# H $x\ny$ b'])(
    'should end the search from a heading or callout title line with that line in %j',
    (input) => {
      expect(cutInlineMath(input)).toBe(input);
    }
  );

  it('should let math span lines of one paragraph', () => {
    expect(cutInlineMath('a $x\ny$ b')).toBe('a  b');
  });

  describe('literal spans', () => {
    it.each(['a `$x` b$ c', 'a ^[note $x] y$ b'])(
      'should leave an opener inside a literal span in %j',
      (input) => {
        expect(cutInlineMath(input)).toBe(input);
      }
    );

    it('should leave an opener inside a wikilink', () => {
      expect(cutInlineMath('a [[x$y]] and $z$ b')).toBe('a [[x$y]] and  b');
    });

    it('should not check closers against literal spans', () => {
      expect(cutInlineMath('a $x `y$` z')).toBe('a ` z');
    });

    it.each([
      'see [a $x](b) y$ c',
      'see [a $x][ref] y$ c',
      'see <https://x.com/$a> y$ c',
      'see https://x.com/$a y$ c',
      'see www.x.com/$a y$ c',
      'see <span title="$a"> y$ c',
    ])('should leave an opener inside %j', (input) => {
      expect(cutInlineMath(input)).toBe(input);
    });
  });

  it('should not pair `$` across the empty line a cut block leaves', () => {
    const cut = scanOpaque('a $x\n```\ncode\n```\ny$ b').cutBlocks();
    expect(cutInlineMath(cut)).toBe(cut);
  });

  it('should never read an escape placeholder as a delimiter', () => {
    // The caller replaces `\$` with a placeholder before the cut
    const input = 'a ESCAPED0x$ b';
    expect(cutInlineMath(input)).toBe(input);
  });

  it('should leave an opener with no closer literal and scan on', () => {
    expect(cutInlineMath('a $$ b')).toBe('a $$ b');
    expect(cutInlineMath('a $$ b $x$ c')).toBe('a $$ b  c');
  });

  describe('accepted limitations', () => {
    it('should not let emphasis shield an unbalanced `$`', () => {
      expect(cutInlineMath('a **$x** y$ b')).toBe('a ** b');
    });

    it('should read a `$` pair only after comments are cut', () => {
      const cut = (input: string) =>
        cutInlineMath(scanOpaque(input).cutComments());
      expect(cut('a $x %%c$%% y$ b')).toBe('a  b');
      expect(cut('a $x\n%%c%%\ny$ b')).toBe('a $x\n\ny$ b');
    });

    it.each(['a $x\n2. y$ b', 'a $x\n    - y$ b'])(
      'should stop at a marker line that does not end the paragraph in %j',
      (input) => {
        expect(cutInlineMath(input)).toBe(input);
      }
    );

    it('should stop at a lower-depth lazy line', () => {
      expect(cutInlineMath('> a $x\ny$ b')).toBe('> a $x\ny$ b');
    });

    it('should not stop at a tab-only line inside a list item', () => {
      expect(cutInlineMath('- a $x\n\t\n  y$ b')).toBe('- a  b');
    });

    it("should count a list item's indentation as whitespace in its second paragraph", () => {
      const input = '- a\n\n  b $x\n  $ c';
      expect(cutInlineMath(input)).toBe(input);
    });
  });

  describe('cost', () => {
    it('should cut a 20KB price table in under 50 ms', () => {
      const table = '| Item | $5 | $10 |\n'.repeat(1000);
      const start = performance.now();
      cutInlineMath(table);
      expect(performance.now() - start).toBeLessThan(50);
    });

    it('should cut a 20KB price paragraph in under 50 ms', () => {
      const paragraph = 'Cost $5 and $10 then $15. '.repeat(800);
      const start = performance.now();
      cutInlineMath(paragraph);
      expect(performance.now() - start).toBeLessThan(50);
    });
  });
});
