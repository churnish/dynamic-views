import { type TextRange } from '../../../src/core/markdown-parsing/blocks';
import {
  cutTables,
  findCellEnd,
  findTables,
  isInDroppedCell,
} from '../../../src/core/markdown-parsing/tables';

/** The source text of each table, so a fixture reads as what it finds. */
function tables(
  content: string,
  hiddenBlocks: readonly TextRange[] = []
): string[] {
  return findTables(content, hiddenBlocks).map(({ start, end }) =>
    content.slice(start, end)
  );
}

/** The range of `part`, the first time it occurs in `content`. */
function rangeOf(content: string, part: string): TextRange {
  const start = content.indexOf(part);
  return { start, end: start + part.length };
}

describe('findTables', () => {
  it('should find a table with or without leading pipes, to its last row', () => {
    expect(tables('| a | b |\n| - | - |\n| c | d |\n\nAFTER')).toEqual([
      '| a | b |\n| - | - |\n| c | d |',
    ]);
    expect(tables('a | b\n- | -\nc | d\n\nAFTER')).toEqual([
      'a | b\n- | -\nc | d',
    ]);
    expect(tables('| a |\n| - |')).toEqual(['| a |\n| - |']);
  });

  it('should find no table without a delimiter row', () => {
    expect(tables('| a | b\nplain text')).toEqual([]);
    expect(tables('| a | b |\n\nAFTER')).toEqual([]);
    expect(tables('|x| + |y| = 2')).toEqual([]);
    expect(tables('| a | b |')).toEqual([]);
  });

  it('should take a header holding a pipe past its leading one, an escaped or code span pipe included', () => {
    expect(tables('a |\n- |\nb |')).toEqual(['a |\n- |\nb |']);
    expect(tables('a|\n-|')).toEqual(['a|\n-|']);
    expect(tables('a \\| b\n- | -')).toEqual(['a \\| b\n- | -']);
    expect(tables('`a|b`\n- | -')).toEqual(['`a|b`\n- | -']);
    expect(tables('\\| a | b\n- | -')).toEqual(['\\| a | b\n- | -']);
    expect(tables('| a\n|-|')).toEqual([]);
    expect(tables('a\n-|-')).toEqual([]);
  });

  it('should take a header and delimiter row whose cell counts differ', () => {
    expect(tables('| a | b | c |\n| - | - |\n| d | e | f |')).toHaveLength(1);
    expect(tables('| a |\n| - | - |\n| d | e |')).toHaveLength(1);
  });

  it.each([
    ['| a | b |', '| - | - |'],
    ['| a |', '|:|'],
    ['| a | b |', '| : | :: |'],
    ['| a | b |', '| -:- | - - |'],
    ['| a | b |', '| - :| -- |'],
    ['| a | b |', '|\t-\t|\t-\t|'],
    ['| a | b |', '| - | - |  '],
    ['| a | b |', '    | - | - |'],
    ['a | b', '- |-'],
    ['a | b', '-|'],
    ['a | b', ': | -:'],
  ])('should read %j over %j as a table', (header, delimiter) => {
    expect(tables(`${header}\n${delimiter}`)).toHaveLength(1);
  });

  it.each([
    ['| a |', '|-'],
    ['| a |', '| -'],
    ['| a |', '||'],
    ['| a | b |', '| - || - |'],
    ['| a | b |', '|   | - |'],
    ['| a | b |', '| | |'],
    ['| a | b |', '| - | x |'],
    ['| a | b |', '| - | = |'],
    ['| a | b |', '- | -'],
    ['a | b', '| - | - |'],
    ['\\| a | b |', '| - | - |'],
    ['| a | b |', '\\| - | - |'],
  ])('should read %j over %j as no table', (header, delimiter) => {
    expect(tables(`${header}\n${delimiter}`)).toEqual([]);
  });

  it('should end a table at a line with no pipe past its leading one, or whose leading pipe differs from the header', () => {
    expect(tables('| a | b |\n|---|---|\n| c | d |\n|e|f|\nx | y')).toEqual([
      '| a | b |\n|---|---|\n| c | d |\n|e|f|',
    ]);
    expect(tables('a | b\n-|-\nc | d\n| e | f')).toEqual(['a | b\n-|-\nc | d']);
    expect(tables('| a | b |\n| - | - |\n| c\nmore')).toEqual([
      '| a | b |\n| - | - |',
    ]);
    expect(tables('| a | b |\n| - | - |\n|\nmore')).toEqual([
      '| a | b |\n| - | - |',
    ]);
    expect(tables('| a | b |\n| - | - |\nmore')).toEqual([
      '| a | b |\n| - | - |',
    ]);
    expect(tables('| a | b |\n| - | - |\n| x \\| y')).toEqual([
      '| a | b |\n| - | - |\n| x \\| y',
    ]);
    expect(tables('a | b\n- | -\nx \\| y')).toEqual(['a | b\n- | -\nx \\| y']);
  });

  it('should read a row of a table with no leading pipe as a row, whatever block it would open elsewhere', () => {
    const table =
      'a | b\n- | -\n# c | d\n- e | f\n> g | h\n1. i | j\n    k | l\n$$ m | n';
    expect(tables(`${table}\n\nAFTER`)).toEqual([table]);
    expect(tables('| a | b |\n| - | - |\n    | c | d |')).toHaveLength(1);
  });

  it('should open a table on the line that ends the one before it', () => {
    expect(tables('| a | b |\n| - | - |\nx | y\n- | -\nz | w')).toEqual([
      '| a | b |\n| - | - |',
      'x | y\n- | -\nz | w',
    ]);
    expect(tables('| a | b |\n| - | - |\n\n| c | d |\n| - | - |')).toEqual([
      '| a | b |\n| - | - |',
      '| c | d |\n| - | - |',
    ]);
  });

  it('should not let a table interrupt a paragraph of its quote', () => {
    expect(tables('para\n| a | b |\n| - | - |\n| c | d |')).toEqual([]);
    expect(tables('- item\n  | a | b |\n  | - | - |')).toEqual([]);
    expect(tables('> text\n> | a | b |\n> | - | - |')).toEqual([]);
    expect(tables('> > text\n> | a | b |\n> | - | - |')).toEqual([]);
    expect(tables('text\n> | a | b |\n> | - | - |')).toEqual([
      '> | a | b |\n> | - | - |',
    ]);
    expect(tables('# H\n| a | b |\n| - | - |')).toEqual([
      '| a | b |\n| - | - |',
    ]);
    expect(tables('---\n| a | b |\n| - | - |')).toEqual([
      '| a | b |\n| - | - |',
    ]);
    expect(tables('text\n\n| a | b |\n| - | - |')).toEqual([
      '| a | b |\n| - | - |',
    ]);
  });

  it('should open no table on a heading or callout title line, and one right after a callout title', () => {
    expect(tables('# a | b\n- | -')).toEqual([]);
    expect(tables('> [!note] x | y\n> - | -')).toEqual([]);
    expect(tables('> [!note] T\n> | a | b |\n> | - | - |\n> more')).toEqual([
      '> | a | b |\n> | - | - |',
    ]);
    expect(tables('> [!note]\n> a | b\n> - | -')).toEqual(['> a | b\n> - | -']);
  });

  it('should find a table in a list item, ending it at a list marker left of its text', () => {
    expect(tables('- | a | b |\n  | - | - |\n  | c | d |\n- next')).toEqual([
      '- | a | b |\n  | - | - |\n  | c | d |',
    ]);
    expect(tables('- item\n\n  | a | b |\n  | - | - |\n- next')).toEqual([
      '  | a | b |\n  | - | - |',
    ]);
    expect(tables('- | a | b |\n| - | - |\n| c | d |')).toEqual([
      '- | a | b |\n| - | - |\n| c | d |',
    ]);
    expect(tables('- a | b\n  - | -\n  - c | d\n- e | f')).toEqual([
      '- a | b\n  - | -\n  - c | d',
    ]);
    expect(tables('- item\n\n  a | b\n  - | -\n- c | d')).toEqual([
      '  a | b\n  - | -',
    ]);
    expect(tables('- a | b\n- | -')).toEqual([]);
    expect(tables('1. | a | b |\n   | - | - |\n2. next')).toEqual([
      '1. | a | b |\n   | - | - |',
    ]);
    expect(tables('- [ ] | a | b |\n      | - | - |')).toHaveLength(1);
    expect(tables('- > | a | b |\n  > | - | - |')).toHaveLength(1);
  });

  it('should read rows past as many quote markers as the header sits in', () => {
    expect(tables('> | a | b |\n> | - | - |\n> | c | d |\n> more')).toEqual([
      '> | a | b |\n> | - | - |\n> | c | d |',
    ]);
    expect(tables('> | a | b |\n| - | - |\n| c | d |')).toEqual([
      '> | a | b |\n| - | - |\n| c | d |',
    ]);
    expect(tables('> > | a | b |\n> > | - | - |\n> | c | d |')).toEqual([
      '> > | a | b |\n> > | - | - |\n> | c | d |',
    ]);
    expect(tables('> | a | b |\n> | - | - |\n> > | c | d |')).toEqual([
      '> | a | b |\n> | - | - |',
    ]);
    expect(tables('> a | b\n> - | -\n> > c | d')).toEqual([
      '> a | b\n> - | -\n> > c | d',
    ]);
    expect(tables('| a | b |\n> | - | - |')).toEqual([]);
  });

  it('should count hidden lines as blank', () => {
    const afterFence = '```\ncode\n```\n| a | b |\n| - | - |';
    expect(tables(afterFence)).toEqual([]);
    expect(tables(afterFence, [rangeOf(afterFence, '```\ncode\n```')])).toEqual(
      ['| a | b |\n| - | - |']
    );
    const inFence = '```\n| a | b |\n| - | - |\n```';
    expect(tables(inFence, [rangeOf(inFence, inFence)])).toEqual([]);
    const rowHidden = 'a | b\n- | -\n$$ c | d\nm\n$$\nAFTER';
    expect(tables(rowHidden, [rangeOf(rowHidden, '$$ c | d\nm\n$$')])).toEqual([
      'a | b\n- | -',
    ]);
  });

  it('should read rows in a quote inside a list item past the item’s content offset, 4 or more spaces deep', () => {
    expect(
      tables(
        '- a\n    - > | h | i |\n      > | - | - |\n      > | c | d |\n\nAFTER'
      )
    ).toEqual(['    - > | h | i |\n      > | - | - |\n      > | c | d |']);
    expect(
      tables(
        '- a\n    - b\n      > | h | i |\n      > | - | - |\n      > | c | d |\n\nAFTER'
      )
    ).toEqual(['      > | h | i |\n      > | - | - |\n      > | c | d |']);
    expect(
      tables('- a\n    > | h | i |\n    > | - | - |\n    > | c | d |\n\nAFTER')
    ).toEqual(['    > | h | i |\n    > | - | - |\n    > | c | d |']);
    expect(
      tables('1. a\n   1. b\n      > h | i\n      > - | -\n      > c | d')
    ).toEqual(['      > h | i\n      > - | -\n      > c | d']);
    // A row in a shallower quote goes on with the table, while a marker left of the item's text opens a sibling item
    expect(
      tables(
        '- a\n    - b\n      > | h | i |\n      > | - | - |\n      | c | d |'
      )
    ).toEqual(['      > | h | i |\n      > | - | - |\n      | c | d |']);
    expect(tables('- a\n    - > h | i\n      > - | -\n    - c | d')).toEqual([
      '    - > h | i\n      > - | -',
    ]);
    // The quote's paragraph goes on, and at the top level the indented `>` is paragraph text
    expect(tables('- a\n    > x\n    > | h | i |\n    > | - | - |')).toEqual(
      []
    );
    expect(tables('para\n    > | h | i |\n    > | - | - |')).toEqual([]);
  });

  it('should open no table on a line that opens a raw HTML block', () => {
    expect(tables('<div>a | b</div>\n- | -\nc | d')).toEqual([]);
    expect(tables('</div> a | b\n- | -')).toEqual([]);
    expect(tables('<span title="a|b">\n- | -')).toEqual([]);
    expect(tables('  <div>a | b</div>\n- | -')).toEqual([]);
    expect(tables('- <div>a | b</div>\n  - | -')).toEqual([]);
    expect(tables('> <div>a | b</div>\n> - | -')).toEqual([]);
    expect(tables('<span>a | b</span>\n- | -')).toEqual([
      '<span>a | b</span>\n- | -',
    ]);
    expect(tables('x | y\n- | -\n<div>a | b</div>')).toEqual([
      'x | y\n- | -\n<div>a | b</div>',
    ]);
  });

  it('should read an empty list item or a setext underline above a header as no paragraph text', () => {
    expect(tables('-\n| a | b |\n| - | - |\n| c | d |')).toEqual([
      '| a | b |\n| - | - |\n| c | d |',
    ]);
    expect(tables('- \n| a | b |\n| - | - |')).toHaveLength(1);
    expect(tables('1.\n| a | b |\n| - | - |')).toHaveLength(1);
    expect(tables('- -\n| a | b |\n| - | - |')).toHaveLength(1);
    expect(tables('> -\n> | a | b |\n> | - | - |')).toHaveLength(1);
    expect(tables('Title\n===\n| a | b |\n| - | - |')).toHaveLength(1);
    expect(tables('Title\n--\n| a | b |\n| - | - |')).toHaveLength(1);
    expect(tables('> Title\n> ===\n> | a | b |\n> | - | - |')).toHaveLength(1);
    // An underline continues paragraph text in a deeper quote or a list item lazily
    expect(tables('> Title\n===\n| a | b |\n| - | - |')).toHaveLength(1);
    expect(tables('> > Title\n> ===\n> | a | b |\n> | - | - |')).toHaveLength(
      1
    );
    expect(tables('- Title\n===\n| a | b |\n| - | - |')).toHaveLength(1);
    // A run of `===` lines alternates between underline and paragraph text
    expect(tables('===\n===\n| a | b |\n| - | - |')).toHaveLength(1);
    expect(tables('a\n===\n===\n| a | b |\n| - | - |')).toEqual([]);
  });

  it('should read a line shaped as an underline as paragraph text where no paragraph text at its quote depth or a deeper one sits above it', () => {
    expect(tables('===\n| a | b |\n| - | - |')).toEqual([]);
    expect(tables('para\n\n===\n| a | b |\n| - | - |')).toEqual([]);
    expect(tables('Title\n> ===\n> | a | b |\n> | - | - |')).toEqual([]);
    expect(tables('Title\n> --\n> | a | b |\n> | - | - |')).toEqual([]);
    expect(tables('| x |\n| - |\n===\n| a | b |\n| - | - |')).toEqual([
      '| x |\n| - |',
    ]);
    // A checkbox is the item's text
    expect(tables('- [ ]\n| a | b |\n| - | - |')).toEqual([]);
  });

  it('should read a list marker row as a row of a table outside any list item, however far its header is indented', () => {
    expect(tables(' a | b\n - | -\n- x | y\n\nAFTER')).toEqual([
      ' a | b\n - | -\n- x | y',
    ]);
    expect(tables('  a | b\n  - | -\n- x | y')).toHaveLength(1);
    expect(tables('   a | b\n   - | -\n1. x | y')).toEqual([
      '   a | b\n   - | -\n1. x | y',
    ]);
    expect(tables('>  a | b\n>  - | -\n> - x | y')).toEqual([
      '>  a | b\n>  - | -\n> - x | y',
    ]);
    // Text short of the item's content offset after a blank line ends the list
    expect(tables('1. a\n\n  h | i\n  - | -\n- x | y')).toEqual([
      '  h | i\n  - | -\n- x | y',
    ]);
    // In a list item, only a marker left of the item's content offset ends the table
    expect(
      tables('- item\n\n   a | b\n   - | -\n  - c | d\n- e | f\n\nAFTER')
    ).toEqual(['   a | b\n   - | -\n  - c | d']);
  });

  it('should take the list items it is given rather than find them', () => {
    const content = '- item\n\n  a | b\n  - | -\n- c | d';
    expect(
      findTables(content, [], []).map(({ start, end }) => ({ start, end }))
    ).toEqual([{ start: content.indexOf('  a'), end: content.length }]);
  });

  it('should end a table at a row in a shallower quote that would not continue a paragraph there', () => {
    expect(tables('> a | b\n> - | -\n> c | d\n- e | f\n\nEND')).toEqual([
      '> a | b\n> - | -\n> c | d',
    ]);
    expect(tables('> a | b\n> - | -\n# e | f')).toEqual(['> a | b\n> - | -']);
    expect(tables('> a | b\n> - | -\n1. e | f')).toEqual(['> a | b\n> - | -']);
    expect(tables('> a | b\n> - | -\n```e | f')).toEqual(['> a | b\n> - | -']);
    expect(tables('> a | b\n> - | -\n<div> e | f')).toEqual([
      '> a | b\n> - | -',
    ]);
    expect(tables('> a | b\n> - | -\n  - e | f')).toEqual(['> a | b\n> - | -']);
    expect(tables('> a | b\n> - | -\n    - e | f')).toEqual([
      '> a | b\n> - | -',
    ]);
    expect(tables('>> a | b\n>> - | -\n> - e | f')).toEqual([
      '>> a | b\n>> - | -',
    ]);
    // Lazy paragraph text goes on with the table
    expect(tables('> a | b\n> - | -\ne | f\n\nEND')).toEqual([
      '> a | b\n> - | -\ne | f',
    ]);
  });

  it("should end a table in a list item's quote at a row with no `>` that opens a block at the item's text", () => {
    expect(tables('- > a | b\n  > - | -\n  - c | d\n\nEND')).toEqual([
      '- > a | b\n  > - | -',
    ]);
    expect(tables('- > a | b\n  > - | -\n  # c | d')).toEqual([
      '- > a | b\n  > - | -',
    ]);
    expect(tables('- > a | b\n  > - | -\n  c | d\n\nEND')).toEqual([
      '- > a | b\n  > - | -\n  c | d',
    ]);
  });

  it('should read a run of `=` or `--` under a paragraph of two lines as its text, which a header continues', () => {
    expect(tables('a\nb\n===\n| x | y |\n| - | - |\n| 1 | 2 |')).toEqual([]);
    expect(tables('a\nb\n--\n| x | y |\n| - | - |')).toEqual([]);
    expect(tables('p\n\na\n--\n| x | y |\n| - | - |')).toHaveLength(1);
    // A run with a space after it underlines nothing
    expect(tables('a\n== \n| x | y |\n| - | - |')).toEqual([]);
  });

  it('should read CRLF input, the last row keeping its carriage return', () => {
    expect(tables('| a | b |\r\n| - | - |\r\n| c | d |\r\nmore')).toEqual([
      '| a | b |\r\n| - | - |\r\n| c | d |\r',
    ]);
  });
});

describe('isInDroppedCell', () => {
  /** Whether the first `X` in `content` sits in a dropped cell of the table holding it. */
  const dropped = (content: string): boolean => {
    const position = content.indexOf('X');
    const table = findTables(content).find(
      ({ start, end }) => start <= position && position < end
    );
    return table !== undefined && isInDroppedCell(content, table, position);
  };

  it("should drop the cells past the delimiter row's count, in every row", () => {
    expect(dropped('| a |\n| - |\n| b | X |')).toBe(true);
    expect(dropped('| a | b |\n| - |\n| c | d | X |')).toBe(true);
    expect(dropped('| a | b | X |\n| - | - |')).toBe(true);
    expect(dropped('| a | b | c |\n| - | - |\n| d | e | X |')).toBe(true);
    expect(dropped('a | b\n- | -\nc | d | X')).toBe(true);
    expect(dropped('| a | b |\n| - | - |\n| c | d |X')).toBe(true);
    expect(dropped('| a | b |\n| - | - |\n| `c | d` | X |')).toBe(true);
    expect(dropped('> | a |\n> | - |\n| b | X |')).toBe(true);
  });

  it("should keep the cells up to the delimiter row's count, and one an escaped pipe does not end", () => {
    expect(dropped('| a |\n| - | - |\n| b | X |')).toBe(false);
    expect(dropped('| a |\n| - | - | - |\n| b | c | X |')).toBe(false);
    expect(dropped('| a | b |\n| - | - |\n| c | X |')).toBe(false);
    expect(dropped('| a |\n| - |\n| b \\| X |')).toBe(false);
    expect(dropped('| a |\n| - |\n| X |')).toBe(false);
  });
});

describe('cutTables', () => {
  it('should leave one empty line where each table was', () => {
    expect(cutTables('before\n\n| a |\n| - |\nafter')).toBe(
      'before\n\n\nafter'
    );
    expect(cutTables('a | b\n- | -\n\nx\n\n| c |\n|:|')).toBe('\n\nx\n\n');
    expect(cutTables('| a | b\nplain')).toBe('| a | b\nplain');
  });
});

describe('findCellEnd', () => {
  it('should end a cell at its first unescaped pipe, one in a code span included, else at its line end', () => {
    const row = '| a \\| b | c |';
    expect(findCellEnd(row, 1)).toBe(row.indexOf('| c'));
    const code = '| a `|` b |';
    expect(findCellEnd(code, 1)).toBe(code.indexOf('|`'));
    expect(findCellEnd('a b\nc | d', 0)).toBe(3);
  });
});
