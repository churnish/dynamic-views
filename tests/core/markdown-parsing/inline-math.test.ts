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
      'see <a$b@x.com> y$ c',
      'see https://x.com/$a y$ c',
      'see www.x.com/$a y$ c',
      'see <span title="$a"> y$ c',
    ])('should leave an opener inside %j', (input) => {
      expect(cutInlineMath(input)).toBe(input);
    });
  });

  // An opener inside a link's text, or inside brackets holding no bracket, closes only before their `]`, while one outside them may close inside
  describe('brackets', () => {
    it.each<[string, string]>([
      ['x [a $b$ c](https://example.com) y', 'x [a  c](https://example.com) y'],
      [
        'x [a [n $b$] c](https://example.com) y',
        'x [a [n ] c](https://example.com) y',
      ],
      ['x $a [b$](https://example.com) y', 'x ](https://example.com) y'],
      ['x $a [b](https://example.com) c$ y', 'x  y'],
      [
        'x [a $b](https://example.com) $c$ y',
        'x [a $b](https://example.com)  y',
      ],
      ['x [a $b c$ y', 'x [a  y'],
      ['x $a] b$ y', 'x  y'],
      ['x [a $b [c] d] e$ f', 'x [a  f'],
      ['x [a [c] $b] e$ f', 'x [a [c]  f'],
      ['x [^a $b] c$ y', 'x [^a  y'],
    ])('should cut %j to %j', (input, expected) => {
      expect(cutInlineMath(input)).toBe(expected);
    });

    it.each([
      'x [a $b] c$ y',
      'x [a $b c] d$ y',
      'x [a $b](u v) c$ y',
      'x [a [c] $b](https://example.com) e$ f',
      'x [a $b\nc] d$ y',
    ])('should leave %j', (input) => {
      expect(cutInlineMath(input)).toBe(input);
    });
  });

  it('should not pair `$` across the empty line a cut block leaves', () => {
    const cut = scanOpaque('a $x\n```\ncode\n```\ny$ b').cutHidden();
    expect(cutInlineMath(cut)).toBe(cut);
  });

  // Each span's closer search starts past the last one, so a closer found for an earlier opener is never reused
  it('should cut every span on a line', () => {
    expect(cutInlineMath('a $x$ b $y$ c $z$ d')).toBe('a  b  c  d');
  });

  it('should cut a span after an opener whose closer search failed', () => {
    expect(cutInlineMath('a $x\n\ny$ b $z$ c')).toBe('a $x\n\ny$ b  c');
    expect(cutInlineMath('a $$x\n\ny$$ b $$z$$ c')).toBe('a $$x\n\nyz$$ c');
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
        cutInlineMath(scanOpaque(input).cutHidden());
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

  // Growth, not wall-clock time: a time bound either misses a quadratic scan on a fast machine or flakes on a slow one. Eight times the input must cost well under 64 times the time.
  describe('cost', () => {
    /** The best of five timings of `run`, which damps a garbage collection pause landing in one of them. */
    const bestOfFive = (run: () => void): number => {
      let best = Infinity;
      for (let attempt = 0; attempt < 5; attempt++) {
        const started = performance.now();
        run();
        best = Math.min(best, performance.now() - started);
      }
      return best;
    };
    const growth = (input: (repeats: number) => string): number =>
      bestOfFive(() => cutInlineMath(input(16_000))) /
      bestOfFive(() => cutInlineMath(input(2_000)));

    it('grows near linearly on a price table', () => {
      expect(
        growth((repeats) => '| Item | $5 | $10 |\n'.repeat(repeats))
      ).toBeLessThan(25);
    });

    it('grows near linearly on a price paragraph', () => {
      expect(
        growth((repeats) => 'Cost $5 and $10 then $15. '.repeat(repeats))
      ).toBeLessThan(25);
    });
  });
});
