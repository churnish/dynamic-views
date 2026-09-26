import {
  carriedMinimumColumnsKind,
  fromMinimumColumnsYaml,
  toMinimumColumnsYaml,
} from '../src/constants';

describe('toMinimumColumnsYaml', () => {
  it('spells 1 as one', () => {
    expect(toMinimumColumnsYaml(1)).toBe('one');
  });

  it('spells 2 as two', () => {
    expect(toMinimumColumnsYaml(2)).toBe('two');
  });
});

describe('fromMinimumColumnsYaml', () => {
  it('reads one as 1', () => {
    expect(fromMinimumColumnsYaml('one')).toBe(1);
  });

  it('reads two as 2', () => {
    expect(fromMinimumColumnsYaml('two')).toBe(2);
  });

  // A hand-edited file, or a template injected before the injection converted
  // it, holds the bare number — and a code block is never repaired to fix it.
  it.each([
    [1, 1],
    [2, 2],
  ])('reads the bare number %j as %d', (value, expected) => {
    expect(fromMinimumColumnsYaml(value)).toBe(expected);
  });

  // No per-field default exists to repair an unparseable value to, unlike
  // every other enum field — the caller must delete rather than reset.
  it.each([
    ['an out-of-range number', 3],
    ['a numeric string', '2'],
    ['an unrelated string', 'three'],
    ['undefined', undefined],
    ['null', null],
  ])('rejects %s rather than coerce it', (_label, value) => {
    expect(fromMinimumColumnsYaml(value)).toBeUndefined();
  });
});

describe('carriedMinimumColumnsKind', () => {
  it('carries the previous layout across a switch while nothing is stored', () => {
    expect(carriedMinimumColumnsKind('grid', 'masonry', undefined)).toBe(
      'masonry'
    );
  });

  it('carries nothing once a value is stored', () => {
    expect(carriedMinimumColumnsKind('grid', 'masonry', 'one')).toBeUndefined();
  });

  it('carries nothing without a switch', () => {
    expect(
      carriedMinimumColumnsKind('grid', 'grid', undefined)
    ).toBeUndefined();
    expect(
      carriedMinimumColumnsKind('grid', undefined, undefined)
    ).toBeUndefined();
  });
});
