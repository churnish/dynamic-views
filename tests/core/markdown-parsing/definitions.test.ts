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

  it.each(['[bc]: x junk', '[bc]:', '[bc]: <>', '[bc]:\n\nx'])(
    'should not read %j as a definition',
    (text) => {
      expect(cutDefinitions(text)).toEqual({ text, referenceLabels: [] });
    }
  );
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
  ])('should render %j as %j', (text, expected) => {
    expect(resolveReferenceLinks(text, isDefined)).toBe(expected);
  });
});
