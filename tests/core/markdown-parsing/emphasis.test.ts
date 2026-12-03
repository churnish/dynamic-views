import {
  dropSpansBrokenByEmphasis,
  type BreakableRange,
} from '../../../src/core/markdown-parsing/emphasis';

/** A span over the first occurrence of `inner` in `text`. */
function spanOf(text: string, inner: string): BreakableRange {
  const start = text.indexOf(inner);
  return { start, end: start + inner.length };
}

/** A Markdown link span over the first occurrence of `inner` in `text`, its text ending at the first `](` inside it. */
function linkOf(text: string, inner: string): BreakableRange {
  const start = text.indexOf(inner);
  return {
    start,
    end: start + inner.length,
    textEnd: start + inner.indexOf(']('),
  };
}

/** The text of each span `dropSpansBrokenByEmphasis` keeps. */
function keptTexts(text: string, spans: BreakableRange[]): string[] {
  return dropSpansBrokenByEmphasis(text, spans).map((span) =>
    text.slice(span.start, span.end)
  );
}

describe('dropSpansBrokenByEmphasis', () => {
  it('should drop a span an emphasis opened before it closes inside', () => {
    const text = '*x [[b|c*]] y*';
    expect(keptTexts(text, [spanOf(text, '[[b|c*]]')])).toEqual([]);
  });

  it('should keep a span whose own delimiters open after its start', () => {
    const text = '[[b|*c]] x* y';
    expect(keptTexts(text, [spanOf(text, '[[b|*c]]')])).toEqual(['[[b|*c]]']);
  });

  it('should break only the span holding the closer, an earlier one inside the emphasis staying whole', () => {
    const text = '*x [[b|c]] [[d|e*]] y';
    expect(
      keptTexts(text, [spanOf(text, '[[b|c]]'), spanOf(text, '[[d|e*]]')])
    ).toEqual(['[[b|c]]']);
  });

  it('should break a span a nested emphasis closes inside', () => {
    const text = '*a **x [[b|c**]] y* z';
    expect(keptTexts(text, [spanOf(text, '[[b|c**]]')])).toEqual([]);
  });

  // Reading view (Obsidian 1.16.0): `*x <http://a/c*> [[b|c*]] y` shows italic `x <http://a/c`, then `> c* y`
  it('should break an autolink, the emphasis then closed before a later span', () => {
    const text = '*x <http://a/c*> [[b|c*]] y';
    expect(
      keptTexts(text, [spanOf(text, '<http://a/c*>'), spanOf(text, '[[b|c*]]')])
    ).toEqual(['[[b|c*]]']);
  });

  it('should break a link the emphasis closes inside, in its text or its destination', () => {
    const inText = '*x [a*](u) y*';
    expect(keptTexts(inText, [linkOf(inText, '[a*](u)')])).toEqual([]);
    const inDestination = '*x [a](u*) y*';
    expect(
      keptTexts(inDestination, [linkOf(inDestination, '[a](u*)')])
    ).toEqual([]);
  });

  // Reading view (Obsidian 1.16.0): `*x [a `b*` c](u) y*` shows italic ``x [a `b``, then `` ` c](u) y* ``
  it('should break a link and the code span in its text holding the closer', () => {
    const text = '*x [a `b*` c](u) y*';
    expect(
      keptTexts(text, [linkOf(text, '[a `b*` c](u)'), spanOf(text, '`b*`')])
    ).toEqual([]);
  });

  it('should keep a code span the emphasis holds whole inside the link it breaks', () => {
    const text = '*x [a `c` b*](u) y*';
    expect(
      keptTexts(text, [linkOf(text, '[a `c` b*](u)'), spanOf(text, '`c`')])
    ).toEqual(['`c`']);
  });

  // Reading view (Obsidian 1.16.0): `[a *b `c*` d](u) e*` links `a b `c` d`, its emphasis breaking the code span
  it('should read emphasis inside an intact link’s text there, breaking a span nested in it', () => {
    const text = '[a *b `c*` d](u) e*';
    expect(
      keptTexts(text, [linkOf(text, '[a *b `c*` d](u)'), spanOf(text, '`c*`')])
    ).toEqual(['[a *b `c*` d](u)']);
  });

  it('should keep a link whose text holds the whole emphasis', () => {
    const text = '[a *b*](u) c*';
    expect(keptTexts(text, [linkOf(text, '[a *b*](u)')])).toEqual([
      '[a *b*](u)',
    ]);
  });

  it('should pass over a span nested in an intact span with no Markdown text', () => {
    const text = '[[a|`b*`]] *c';
    expect(
      keptTexts(text, [spanOf(text, '[[a|`b*`]]'), spanOf(text, '`b*`')])
    ).toEqual(['[[a|`b*`]]', '`b*`']);
  });

  it('should read a list marker opening the line as no delimiter', () => {
    const text = '* x [[b|c*]] y';
    expect(keptTexts(text, [spanOf(text, '[[b|c*]]')])).toEqual(['[[b|c*]]']);
  });

  it('should pair delimiters on the span’s own line only', () => {
    const text = '*x\n[[b|c*]] y';
    expect(keptTexts(text, [spanOf(text, '[[b|c*]]')])).toEqual(['[[b|c*]]']);
  });

  it('should read a run whose first character is escaped as one shorter', () => {
    const text = '\\**x [[b|c*]] y';
    expect(keptTexts(text, [spanOf(text, '[[b|c*]]')])).toEqual([]);
  });
});
