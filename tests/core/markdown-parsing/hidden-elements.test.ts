import {
  findHiddenBlocks,
  type TextRange,
} from '../../../src/core/markdown-parsing/blocks';
import { findHiddenElementRanges } from '../../../src/core/markdown-parsing/hidden-elements';
import { findInlineCodeSpans } from '../../../src/core/markdown-parsing/inline-code';

const isInside = (position: number, ranges: readonly TextRange[]) =>
  ranges.some(({ start, end }) => start <= position && position < end);

/** The source text of each hidden range, so a fixture reads as what it hides. */
function hidden(content: string): string[] {
  const blocks = findHiddenBlocks(content);
  const code = findInlineCodeSpans(content);
  return findHiddenElementRanges(
    content,
    blocks,
    (position) => isInside(position, blocks.all) || isInside(position, code)
  ).map(({ start, end }) => content.slice(start, end));
}

describe('findHiddenElementRanges', () => {
  it('should hide all but the first summary of a closed details', () => {
    expect(hidden('a <details><summary>S</summary>x</details> b')).toEqual([
      'x',
    ]);
    expect(hidden('<details>x<summary>S</summary>y</details>')).toEqual([
      'x',
      'y',
    ]);
    expect(
      hidden('<details><summary>S1</summary><summary>S2</summary>y</details>')
    ).toEqual(['<summary>S2</summary>y']);
  });

  it('should hide nothing in a details or dialog with an `open` attribute', () => {
    expect(hidden('<details open><summary>S</summary>x</details>')).toEqual([]);
    expect(hidden('a <dialog open="">x</dialog> b')).toEqual([]);
    expect(hidden('a <dialog data-open>x</dialog> b')).toEqual(['x']);
    expect(hidden('a <details class=" open">x</details> b')).toEqual(['x']);
  });

  it('should hide the whole text of a dialog, title, iframe or noframes', () => {
    expect(hidden('a <dialog>x</dialog> b')).toEqual(['x']);
    expect(hidden('a <title><b>x</b></title> b')).toEqual(['<b>x</b>']);
    expect(hidden('a <IFRAME>x</iframe > b')).toEqual(['x']);
    expect(hidden('a <noframes>x</noframes> b')).toEqual(['x']);
  });

  it('should end a details at its own end tag, past a nested one', () => {
    expect(
      hidden(
        '<details><summary>A</summary><details open><summary>B</summary>c</details>after</details> z'
      )
    ).toEqual(['<details open><summary>B</summary>c</details>after']);
  });

  it('should find a closed element nested in an open one', () => {
    expect(
      hidden(
        '<details open><summary>A</summary><details><summary>B</summary>c</details>d</details>'
      )
    ).toEqual(['c']);
  });

  it('should end an unclosed element with its paragraph, keeping the line break', () => {
    expect(hidden('a <details>x b\nline2\n\nNEXT')).toEqual(['x b\nline2']);
    expect(hidden('- a <details>x\n- b')).toEqual(['x']);
    expect(hidden('a <title>x\n# H\nNEXT')).toEqual(['x']);
    expect(hidden('a <title>x</title y> z')).toEqual(['x</title y> z']);
  });

  it('should end an unclosed element with its shown raw HTML block only', () => {
    expect(hidden('<details>\nx\n# H\n- more\n\nNEXT')).toEqual([
      '\nx\n# H\n- more',
    ]);
  });

  it('should end an element at the blank line ending its block, so an end tag past it ends nothing', () => {
    expect(
      hidden('<details><summary>S</summary>\n\nbody\n\n</details>')
    ).toEqual([]);
    expect(
      hidden(
        '<details><summary>S</summary>\n\n<details><summary>T</summary>\n\nbody\n\n</details>\n\nmore\n\n</details>'
      )
    ).toEqual([]);
    expect(hidden('a <details>x\n\nbody\n\n</details> c')).toEqual(['x']);
    expect(hidden('<title>\n\nbody\n\n</title>')).toEqual([]);
    expect(hidden('<dialog>\nx\n\nbody\n\n</dialog>')).toEqual(['\nx']);
  });

  it('should never run past the next hidden block', () => {
    expect(hidden('a <details>x\n```\ncode\n```\nb')).toEqual(['x']);
  });

  it('should read no tag inside inline code or a hidden block, or one a backslash escapes', () => {
    expect(hidden('a `<details>` b')).toEqual([]);
    expect(hidden('```\n<details>\n```\nx')).toEqual([]);
    expect(hidden('a \\<details>x</details> b')).toEqual([]);
    expect(hidden('a <details>`</details>` c</details> d')).toEqual([
      '`</details>` c',
    ]);
    expect(hidden('a <details>x \\</details> y</details> z')).toEqual([
      'x \\</details> y',
    ]);
  });

  it('should hide the text of a noscript or a raw text element', () => {
    for (const name of [
      'noscript',
      'script',
      'style',
      'textarea',
      'xmp',
      'noembed',
      'template',
    ]) {
      expect(hidden(`a <${name}>x</${name}> b`)).toEqual(['x']);
    }
    expect(hidden('a <script>x\ny</script> b')).toEqual(['x\ny']);
    expect(hidden('a <script>x\n\ny</script> b')).toEqual(['x']);
    expect(hidden('a <template><template>x</template>y</template> b')).toEqual([
      '<template>x</template>y',
    ]);
  });

  it('should end a plaintext only with its block', () => {
    expect(hidden('a <plaintext>x</plaintext> b')).toEqual(['x</plaintext> b']);
  });

  // A list or quote renders as one piece of HTML, so an element runs across blank lines and code there
  describe('inside a list or quote', () => {
    it('should end a details, dialog or noscript with its list item', () => {
      expect(hidden('- a <details>x\n\n  P1\n- next\n\nAFTER')).toEqual([
        'x\n\n  P1',
      ]);
      expect(hidden('- a <dialog>x\n\n  P1\n- next')).toEqual(['x\n\n  P1']);
      expect(hidden('- a <noscript>x\n- b')).toEqual(['x']);
      expect(
        hidden('- a\n  - b <details>x\n\n    P1\n  - c\n- d\n\nAFTER')
      ).toEqual(['x\n\n    P1']);
      expect(hidden('- a <details>x\n  - b\n  - c\n- d')).toEqual([
        'x\n  - b\n  - c',
      ]);
    });

    it('should run a details past code in its item', () => {
      expect(hidden('- a <details>x\n  ```\n  code\n  ```\n  P2\n- b')).toEqual(
        ['x\n  ```\n  code\n  ```\n  P2']
      );
    });

    it('should end a details at its end tag in a later paragraph of its item', () => {
      expect(
        hidden('- a <details>x\n\n  P1\n\n  </details> P2\n- next')
      ).toEqual(['x\n\n  P1\n\n  ']);
    });

    it('should end a details with its quote', () => {
      expect(hidden('> a <details>x\n>\n> P1\n\nAFTER')).toEqual([
        'x\n>\n> P1',
      ]);
      expect(hidden('> > a <details>x\n>\n> b\n\nAFTER')).toEqual(['x']);
      expect(hidden('- > a <details>x\n  > b\n\n  c\n- d')).toEqual([
        'x\n  > b',
      ]);
    });

    it('should run a raw text element to the end of the whole list or quote', () => {
      expect(hidden('- a <title>x\n- b\n\nNEXT')).toEqual(['x\n- b']);
      expect(hidden('- a <script>x\n\n  P1\n\nAFTER')).toEqual(['x\n\n  P1']);
      expect(hidden('> > a <title>x\n>\n> b\n\nAFTER')).toEqual(['x\n>\n> b']);
      expect(hidden('- > a <title>x\n  > b\n\n  c\n- d\n\nAFTER')).toEqual([
        'x\n  > b\n\n  c\n- d',
      ]);
      expect(
        hidden('- a <title>x\n  ```\n  code\n  ```\n  P2\n- b\n\nAFTER')
      ).toEqual(['x\n  ```\n  code\n  ```\n  P2\n- b']);
    });

    it('should end a raw text element at its end tag in a later item', () => {
      expect(hidden('- a <title>x\n- b </title> c\n- d')).toEqual(['x\n- b ']);
    });
  });

  // A `<video>`, `<audio>`, `<canvas>`, `<meter>`, `<progress>`, `<datalist>` or `<noscript>` sits inside its paragraph, whose end or closing tag closes it too
  describe('an element that sits inside a paragraph', () => {
    it('should hide its content, fallback text included', () => {
      expect(
        hidden(
          'a <video src="a.mp4">Your browser does not support it</video> b'
        )
      ).toEqual(['Your browser does not support it']);
      for (const name of [
        'audio',
        'canvas',
        'meter',
        'progress',
        'datalist',
        'noscript',
      ]) {
        expect(hidden(`a <${name}>x</${name}> b`)).toEqual(['x']);
      }
      expect(
        hidden('a <video><source src="a.mp4"><track src="a.vtt">x</video> b')
      ).toEqual(['<source src="a.mp4"><track src="a.vtt">x']);
      expect(hidden('a <audio><audio>x</audio>y</audio> b')).toEqual([
        '<audio>x</audio>y',
      ]);
    });

    it('should end an unclosed one with its paragraph or shown raw HTML block', () => {
      expect(hidden('a <video>x b\nline2\n\nNEXT')).toEqual(['x b\nline2']);
      expect(hidden('a <canvas>x\n\nP1\n\n</canvas> c')).toEqual(['x']);
      expect(
        hidden(
          '<video controls>\n  <source src="a.mp4">\n  Fallback\n</video>\n\nAFTER'
        )
      ).toEqual(['\n  <source src="a.mp4">\n  Fallback\n']);
      expect(hidden('<audio>\nx\n# H\n- more\n\nNEXT')).toEqual([
        '\nx\n# H\n- more',
      ]);
    });

    it('should end at a `<source>` line, which interrupts the paragraph', () => {
      expect(hidden('a <video>\n<source src="a.mp4">\nx\n</video> b')).toEqual(
        []
      );
    });

    it('should end at a tag that closes the paragraph, and resume the scan there', () => {
      expect(hidden('a <video>x <div>y</div> z</video> w')).toEqual(['x ']);
      expect(hidden('a <audio>x </p> y</audio> z')).toEqual(['x ']);
      expect(
        hidden('a <canvas>x <div\nclass="c">y</div> z</canvas> w')
      ).toEqual(['x ']);
      expect(hidden('a <video>x <details>d</details> y</video> z')).toEqual([
        'x ',
        'd',
      ]);
      expect(
        hidden('a <video>x <video>y <div>z</div> u</video> v</video> w')
      ).toEqual(['x <video>y ']);
    });

    it('should read no closer that is literal or that leaves the paragraph open', () => {
      expect(hidden('a <video>x \\<div>y</div> z</video> w')).toEqual([
        'x \\<div>y</div> z',
      ]);
      expect(hidden('a <video>x `<div>` z</video> w')).toEqual(['x `<div>` z']);
      expect(
        hidden('a <video>x <table><tr><td>t</td></tr></table> y</video> z')
      ).toEqual(['x <table><tr><td>t</td></tr></table> y']);
      expect(hidden('a <video>x <span>s</span> y</video> z')).toEqual([
        'x <span>s</span> y',
      ]);
    });

    it('should read no closer on a heading or callout title line, which it ends with', () => {
      expect(hidden('# a <video>x <div>y</div> z</video> w')).toEqual([
        'x <div>y</div> z',
      ]);
      expect(hidden('> [!note] T <video>x\n> body\n\nAFTER')).toEqual(['x']);
    });

    it('should end with its paragraph in a quote, a lazy line included', () => {
      expect(hidden('> a <video>x\n>\n> P1\n\nAFTER')).toEqual(['x']);
      expect(hidden('> a <noscript>x\n>\n> P1\n\nAFTER')).toEqual(['x']);
      expect(hidden('> a <canvas>x\nlazy\n\nAFTER')).toEqual(['x\nlazy']);
      expect(hidden('> a <video>x\n> - b\n\nAFTER')).toEqual(['x']);
      expect(hidden('- > a <video>x\n  > b\n\n  c\n- d\n\nAFTER')).toEqual([
        'x\n  > b',
      ]);
      expect(hidden('> a <video>x <div>y</div> z</video> w')).toEqual(['x ']);
    });

    it("should end with its paragraph in a loose list's item", () => {
      expect(hidden('- a <video>x\n\n  P1\n- next\n\nAFTER')).toEqual(['x']);
      expect(hidden('- a <video>x <div>y</div> z</video> w\n\n- c')).toEqual([
        'x ',
      ]);
      expect(hidden('> - a <video>x\n>\n> - b\n\nAFTER')).toEqual(['x']);
    });

    it("should run to the end of a tight list's item, past a tag that would close a paragraph", () => {
      expect(hidden('- a <video>x\n  - b\n  - c\n- d\n\nAFTER')).toEqual([
        'x\n  - b\n  - c',
      ]);
      expect(hidden('- a <video>x\n  ```\n  code\n  ```\n  P2\n- b')).toEqual([
        'x\n  ```\n  code\n  ```\n  P2',
      ]);
      expect(hidden('- a <video>x <div>y</div> z</video> w\n- c')).toEqual([
        'x <div>y</div> z',
      ]);
      expect(hidden('- a <video>x <div>y</div> z</video> w\n\nAFTER')).toEqual([
        'x <div>y</div> z',
      ]);
      expect(
        hidden('- a\n  - b <video>x <div>y</div> z</video> w\n\n- c')
      ).toEqual(['x <div>y</div> z']);
      expect(hidden('- <video>\n  x\n  </video>\n- next')).toEqual([
        '\n  x\n  ',
      ]);
    });

    // Reading view shows `a <video>x` as a heading under the fence, the video ending with it (Obsidian 1.16.0)
    it('should end with a paragraph a block above leaves one line long, at its underline', () => {
      expect(hidden('```\nc\n```\na <video>x\n===\nb')).toEqual(['x']);
      expect(hidden('$$\nm\n$$\na <video>x\n===\nb')).toEqual(['x']);
    });
  });

  describe('a `<noscript>` that is the first node of a top-level shown raw HTML block', () => {
    it('should show its content, a nested one included', () => {
      expect(hidden('<noscript>\nx\n</noscript>')).toEqual([]);
      expect(hidden('<NOSCRIPT class="c">\nx\n</noscript> tail')).toEqual([]);
      expect(
        hidden('<noscript>\n<noscript>\nx\n</noscript>\ny\n</noscript>')
      ).toEqual([]);
      expect(hidden('</span>\n<!-- c -->\n<noscript>\nx\n</noscript>')).toEqual(
        []
      );
      expect(hidden('<!-- c --> <noscript>y\nz')).toEqual([]);
    });

    it('should still hide the other elements inside it', () => {
      expect(hidden('<noscript>\nx <video>v</video> y\n</noscript>')).toEqual([
        'v',
      ]);
      expect(hidden('<noscript>\n<details>\nd\n</noscript>\nz')).toEqual([
        '\nd\n</noscript>\nz',
      ]);
    });

    it('should hide a `<noscript>` after it, or one after a node in its block, a list or a quote', () => {
      expect(
        hidden('<noscript>\nx\n</noscript>\n<noscript>\ny\n</noscript>')
      ).toEqual(['\ny\n']);
      expect(
        hidden(
          '<noscript>\nx\n</noscript>\n\n</span>\ntext\n<noscript>\ny\n</noscript>'
        )
      ).toEqual(['\ny\n']);
      expect(
        hidden(
          '<noscript>\nx\n</noscript>\n\n<span>\n<noscript>\ny\n</noscript>'
        )
      ).toEqual(['\ny\n']);
      expect(
        hidden('<noscript>\nx\n</noscript>\n\n- <noscript>\n  y\n  </noscript>')
      ).toEqual(['\n  y\n  ']);
    });
  });

  describe('in a table', () => {
    it('should end an element with its cell', () => {
      expect(hidden('| a <details>x | b </details> c |\n| - | - |')).toEqual([
        'x ',
      ]);
      expect(hidden('| h |\n| - |\n| a <video>x | b |\nmore')).toEqual(['x ']);
      expect(hidden('| a <details>x \\| y | b |\n| - | - |')).toEqual([
        'x \\| y ',
      ]);
      expect(hidden('| a <details>x `|` y | b |\n| - | - |')).toEqual(['x `']);
      expect(hidden('a <details>x | b\n- | -')).toEqual(['x ']);
      expect(hidden('> | a <details>x | b |\n> | - | - |')).toEqual(['x ']);
      expect(hidden('- | a <details>x | b |\n  | - | - |')).toEqual(['x ']);
      expect(hidden('# H\n| a <details>x | b |\n| - | - |')).toEqual(['x ']);
    });

    it('should end an element with its cell in a table after a hidden block, a callout title or a paragraph outside its quote', () => {
      expect(
        hidden('```\nc\n```\n| a <details>x | b |\n| - | - |\nmore')
      ).toEqual(['x ']);
      expect(
        hidden('> [!note] T\n> | a <details>x | b |\n> | - | - |\n> more')
      ).toEqual(['x ']);
      expect(
        hidden('text\n> | a <details>x | b |\n> | - | - |\n> more')
      ).toEqual(['x ']);
    });

    // `|-` is no delimiter row, a delimiter row's leading pipe matches the header's, and a row in a deeper quote ends the table
    it('should read lines that form no table as paragraph text', () => {
      expect(hidden('| a <details>x | b |\n|-\nmore')).toEqual([
        'x | b |\n|-\nmore',
      ]);
      expect(hidden('a <details>x | b\n| - | - |\nmore')).toEqual([
        'x | b\n| - | - |\nmore',
      ]);
      expect(
        hidden('> | a | b |\n> | - | - |\n> > | c <details>x | d |\n> > more')
      ).toEqual(['x | d |\n> > more']);
    });

    // A table does not interrupt a paragraph, and a row below the delimiter row opens with a pipe exactly when the header row does
    it('should read a line no table holds as paragraph text', () => {
      expect(
        hidden(
          '| a <details>x | b |\n| - | - |\n\npara\n| c <details>y | d |\n| - | - |'
        )
      ).toEqual(['x ', 'y | d |\n| - | - |']);
      expect(
        hidden('| a <details>x | b |\n| - | - |\nc <details>y | d\nmore')
      ).toEqual(['x ', 'y | d\nmore']);
      expect(
        hidden('| a <details>x | b |\n| - | - |\n\n| c <details>y | d |\nmore')
      ).toEqual(['x ', 'y | d |\nmore']);
    });
  });

  describe('an `<rp>`', () => {
    it('should end inside a `<ruby>` at the next annotation or the end of the ruby', () => {
      expect(
        hidden('a <ruby>漢<rp>(</rp><rt>kan</rt><rp>)</rp></ruby> b')
      ).toEqual(['(', ')']);
      expect(hidden('a <ruby>漢<rp>(<rt>kan<rp>)</ruby> b')).toEqual([
        '(',
        ')',
      ]);
      expect(hidden('a <ruby>b<rp>x <rp>y</rp> z</ruby> w')).toEqual([
        'x ',
        'y',
      ]);
      expect(hidden('a <ruby>b<rp>x <rb>y</rb> z</ruby> w')).toEqual(['x ']);
      expect(hidden('a <ruby>b<rp>x</ruby> c</rp> d')).toEqual(['x']);
    });

    it('should nest outside a `<ruby>`, running past an annotation', () => {
      expect(hidden('a <rp>x <rt>y</rt> z</rp> w')).toEqual(['x <rt>y</rt> z']);
      expect(hidden('a <rp>x <rp>y</rp> z</rp> w')).toEqual(['x <rp>y</rp> z']);
      expect(hidden('a <rp>x</ruby> y</rp> z')).toEqual(['x</ruby> y']);
      expect(hidden('a <ruby>b</ruby> <rp>x <rt>y</rt> z</rp> w')).toEqual([
        'x <rt>y</rt> z',
      ]);
    });

    it('should end with its paragraph or a tag that closes it, as an element that sits inside a paragraph does', () => {
      expect(hidden('a <rp>x\nb\n\nNEXT')).toEqual(['x\nb']);
      expect(hidden('a <rp>x <div>y</div> z</rp> w')).toEqual(['x ']);
      expect(hidden('- a <rp>x\n- b')).toEqual(['x']);
    });
  });

  it('should read only a complete open tag', () => {
    expect(hidden('a <detailsx>x</detailsx> b')).toEqual([]);
    expect(hidden('a <details b>x</details> c')).toEqual(['x']);
    expect(hidden('a <details/> b')).toEqual([' b']);
  });
});
