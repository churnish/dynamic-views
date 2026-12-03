import {
  stripFrontmatter,
  truncateAtLineBoundary,
} from '../../src/utils/note-content';

describe('stripFrontmatter', () => {
  it('strips a block whose lines end in CRLF', () => {
    expect(stripFrontmatter('---\r\ntitle: x\r\n---\r\nBody')).toBe('\r\nBody');
  });

  it('strips a block whose closing line ends the file', () => {
    expect(stripFrontmatter('---\ntitle: x\n---')).toBe('');
  });

  it('strips an empty block at its own closing line', () => {
    expect(stripFrontmatter('---\n---\nIntro\n\n---\n\nRest')).toBe(
      '\nIntro\n\n---\n\nRest'
    );
  });

  it('leaves content whose block never closes unchanged', () => {
    const content = '---\ntitle: x\nBody';

    expect(stripFrontmatter(content)).toBe(content);
  });
});

describe('truncateAtLineBoundary', () => {
  it('cuts at the limit itself when no line break falls inside it', () => {
    expect(truncateAtLineBoundary('abcdefgh\nij', 5)).toBe('abcde');
  });

  it('keeps a whole line whose break sits just past the limit', () => {
    expect(truncateAtLineBoundary('abcde\nfg', 5)).toBe('abcde');
  });

  it('cuts to nothing when the only break inside the limit is the first character', () => {
    expect(truncateAtLineBoundary('\nabcdefgh', 5)).toBe('');
  });

  it('returns content exactly the limit long whole, break and all', () => {
    expect(truncateAtLineBoundary('abc\nde', 6)).toBe('abc\nde');
  });
});
