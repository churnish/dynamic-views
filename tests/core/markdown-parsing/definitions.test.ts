import {
  cutDefinitions,
  normalizeReferenceLabel,
  resolveReferenceLinks,
} from '../../../src/core/markdown-parsing/definitions';

describe('cutDefinitions', () => {
  it('should leave text without a definition alone', () => {
    expect(cutDefinitions('a [b] c')).toEqual({
      text: 'a [b] c',
      referenceLabels: [],
    });
  });

  it('should cut a footnote definition and the lines that continue it', () => {
    expect(cutDefinitions('a\n\n[^1]: def\nlazy\n- item').text).toBe(
      'a\n\n- item'
    );
    expect(cutDefinitions('[^1]: def\n\tb\nc').text).toBe('');
    expect(cutDefinitions('> [^1]: def\nlazy').text).toBe('');
  });

  it('should cut a link reference definition and keep its label', () => {
    expect(cutDefinitions('a\n\n[Ref One]: https://x "T"\nb')).toEqual({
      text: 'a\n\nb',
      referenceLabels: ['Ref One'],
    });
  });

  it('should cut a definition whose destination or title sits on the next line', () => {
    expect(cutDefinitions('[ab]: \n  https://x\n\nc')).toEqual({
      text: '\nc',
      referenceLabels: ['ab'],
    });
    expect(cutDefinitions('[ab]: https://x\n"title"\nnext').text).toBe('next');
  });

  it.each<[string, string]>([
    ['[a\nb]: https://example.com\n\nAFTER', 'a\nb'],
    ['[a\n\nb]: https://example.com\n\nAFTER', 'a\n\nb'],
    ['[a\n# H\nb]: https://example.com\n\nAFTER', 'a\n# H\nb'],
    ['[a\n    b]: https://example.com\n\nAFTER', 'a\n    b'],
    ['> [a\n> b]: https://example.com\n\nAFTER', 'a\nb'],
    ['> [a\n>\n> b]: https://example.com\n\nAFTER', 'a\n\nb'],
    ['> [a\nb]: https://example.com\n\nAFTER', 'a\nb'],
    ['- [a\nb]: https://example.com\n\nAFTER', 'a\nb'],
    ['- [a\n\n  b]: https://example.com\n\nAFTER', 'a\n\n  b'],
    ['- [a\n  - b]: https://example.com\n\nAFTER', 'a\n  - b'],
  ])(
    'should read a label running across the lines of its container in %j',
    (text, label) => {
      expect(cutDefinitions(text)).toEqual({
        text: '\nAFTER',
        referenceLabels: [label],
      });
    }
  );

  it.each([
    '> [a\n\nb]: https://example.com\n\nAFTER',
    '- [a\n- b]: https://example.com\n\nAFTER',
    '- [a\n\nb]: https://example.com\n\nAFTER',
    'para\n[a\nb]: https://example.com\n\nAFTER',
    '    [a\nb]: https://example.com\n\nAFTER',
  ])('should end a label with its quote or list item in %j', (text) => {
    expect(cutDefinitions(text)).toEqual({ text, referenceLabels: [] });
  });

  it.each([
    '[ab]:\n\n\n\nAFTER\n\nMORE',
    '[ab]: \n\nAFTER "t"\n\nMORE',
    '[ab]: https://example.com\n\n(t)\n\nMORE',
  ])(
    'should read the space before a destination or title across blank lines in %j',
    (text) => {
      expect(cutDefinitions(text)).toEqual({
        text: '\nMORE',
        referenceLabels: ['ab'],
      });
    }
  );

  it.each([
    '- [ab]: https://example.com',
    '1. [ab]: https://example.com',
    '- - [ab]: https://example.com',
    '- [ ] [ab]: https://example.com',
    '> - [ab]: https://example.com',
  ])('should cut a definition after a list marker in %j', (text) => {
    expect(cutDefinitions(text)).toEqual({ text: '', referenceLabels: ['ab'] });
  });

  it('should cut a definition item between other items', () => {
    expect(cutDefinitions('- x\n- [ab]: https://example.com\n- y').text).toBe(
      '- x\n- y'
    );
    expect(cutDefinitions('- [^1]: note\n\nAFTER').text).toBe('\nAFTER');
  });

  it('should read definitions one after another', () => {
    expect(cutDefinitions('[^1]: a\n[bc]: x\n[^2]: b\nmore')).toEqual({
      text: '',
      referenceLabels: ['bc'],
    });
  });

  it('should not start a definition under an open paragraph', () => {
    expect(cutDefinitions('a\n[^1]: x').text).toBe('a\n[^1]: x');
    expect(cutDefinitions('> a\n[bc]: x').referenceLabels).toEqual([]);
    expect(cutDefinitions('a\n\t\n[bc]: x').referenceLabels).toEqual([]);
  });

  it('should start a definition after a blank line, heading or deeper quote', () => {
    expect(cutDefinitions('a\n\n\t\n[bc]: x').referenceLabels).toEqual(['bc']);
    expect(cutDefinitions('# H\n[bc]: x').text).toBe('# H');
    expect(cutDefinitions('a\n> [bc]: x').text).toBe('a');
  });

  it.each([
    '-\n[r]: https://example.com',
    '1.\n[r]: https://example.com',
    'a\n*\n[r]: https://example.com',
    '- a\n-\n[r]: https://example.com',
    'a\n--\n[r]: https://example.com',
    'a\n-\n[r]: https://example.com',
    'a\n==\n[r]: https://example.com',
    '> a\n--\n[r]: https://example.com',
  ])(
    'should start a definition after a list item with no text or a setext underline in %j',
    (text) => {
      expect(cutDefinitions(text).referenceLabels).toEqual(['r']);
    }
  );

  it('should start a definition under a setext underline only where it underlines a paragraph of one line', () => {
    expect(cutDefinitions('a\n--\n[^1]: note').text).toBe('a\n--');
    expect(cutDefinitions('a\nb\n--\n[^1]: note').text).toBe(
      'a\nb\n--\n[^1]: note'
    );
    expect(
      cutDefinitions('a\n== \n[r]: https://example.com').referenceLabels
    ).toEqual([]);
  });

  it.each([
    '[bc]: x junk',
    '[bc]:',
    '[bc]: <>',
    '[a [x] b]: https://example.com',
    '[ab]: https://example.com\n"t" junk\nAFTER',
    '[ab]: https://example.com\n\n"t" junk\n\nAFTER',
    '[ab]: https://example.com\n"t\n\nAFTER',
    '[ab]: https://example.com "t"x\nAFTER',
  ])('should not read %j as a definition', (text) => {
    expect(cutDefinitions(text)).toEqual({ text, referenceLabels: [] });
  });
});

describe('normalizeReferenceLabel', () => {
  it('should ignore case and runs of whitespace', () => {
    expect(normalizeReferenceLabel('  A \t B  ')).toBe('a b');
  });
});

describe('resolveReferenceLinks', () => {
  const isDefined = (label: string) => normalizeReferenceLabel(label) === 'a b';

  it.each([
    ['x [A  b] y', 'x A  b y'],
    ['x [t][a b] y', 'x t y'],
    ['x [a b][] y', 'x a b y'],
    ['x ![i][A B] y', 'x  y'],
    ['x [t][nope] y', 'x [t][nope] y'],
    ['x [a b](url) y', 'x [a b](url) y'],
    ['x ^[a b] y', 'x ^[a b] y'],
    // A label runs across the lines of its paragraph, and stops at a blank line or a list item
    ['x [a\nb] y', 'x a\nb y'],
    ['x [t\nu][a b] y', 'x t\nu y'],
    ['x [a\n\nb] y', 'x [a\n\nb] y'],
    ['x [a\n- b] y', 'x [a\n- b] y'],
  ])('should render %j as %j', (text, expected) => {
    expect(resolveReferenceLinks(text, isDefined)).toBe(expected);
  });
});
