import {
  findInlineCodeSpans,
  isEscaped,
} from '../../../src/core/markdown-parsing/inline-code';

/** Each span's whole source and its code text, so a fixture reads as what Reading view shows. */
function spans(text: string, from?: number, to?: number): string[][] {
  return findInlineCodeSpans(text, from, to).map((span) => [
    text.slice(span.start, span.end),
    text.slice(span.codeStart, span.codeEnd),
  ]);
}

describe('findInlineCodeSpans', () => {
  it('should find nothing in text without backticks', () => {
    expect(spans('plain text')).toEqual([]);
  });

  it('should pair runs of one length', () => {
    expect(spans('a `x` b ``y`` c')).toEqual([
      ['`x`', 'x'],
      ['``y``', 'y'],
    ]);
  });

  // Every expected value below matches Obsidian 1.16.0's Reading view
  it('should close a run only at a run of exactly its length', () => {
    expect(spans('``a`b`` c')).toEqual([['``a`b``', 'a`b']]);
    expect(spans('`a``b`')).toEqual([['`a``b`', 'a``b']]);
    expect(spans('`` ` ``')).toEqual([['`` ` ``', ' ` ']]);
  });

  it('should give up the first backtick of a run with no closer and read the rest again', () => {
    expect(spans('```a`')).toEqual([['`a`', 'a']]);
    expect(spans('``a`b')).toEqual([['`a`', 'a']]);
    expect(spans('x ``` y ` z ` w')).toEqual([['` y `', ' y ']]);
  });

  it('should resume after a span, leaving a lone backtick literal', () => {
    expect(spans('`a`b`')).toEqual([['`a`', 'a']]);
  });

  it('should leave an escaped opener literal', () => {
    expect(spans('\\`a`')).toEqual([]);
    expect(spans('\\``foo`')).toEqual([['`foo`', 'foo']]);
  });

  it('should read an opener after an escaped backslash as an opener', () => {
    expect(spans('\\\\`a`')).toEqual([['`a`', 'a']]);
  });

  // A backslash inside code is literal, so it cannot escape the closer
  it('should close at a backtick after a backslash', () => {
    expect(spans('`a\\`')).toEqual([['`a\\`', 'a\\']]);
  });

  it('should not pair runs across a line break', () => {
    expect(spans('`a\nb`')).toEqual([]);
    expect(spans('`a\n`b`')).toEqual([['`b`', 'b']]);
  });

  it('should treat `to` as a line end', () => {
    expect(spans('x `a` `b`', 0, 6)).toEqual([['`a`', 'a']]);
    expect(spans('`a ` b`', 0, 4)).toEqual([['`a `', 'a ']]);
  });

  it('should count escapes no further back than `from`', () => {
    expect(spans('\\`a`', 1)).toEqual([['`a`', 'a']]);
  });
});

describe('isEscaped', () => {
  it.each([
    ['`', 0, false],
    ['\\`', 1, true],
    ['\\\\`', 2, false],
    ['\\\\\\`', 3, true],
  ])('%j at %i -> %s', (text, position, expected) => {
    expect(isEscaped(text, position)).toBe(expected);
  });
});
