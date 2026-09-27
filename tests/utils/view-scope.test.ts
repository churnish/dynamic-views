import { describe, it, expect } from 'vitest';
import { viewScopeIncludes } from '../../src/utils/view-scope';

describe('viewScopeIncludes', () => {
  it.each([
    ['grid', 'grid', true],
    ['grid', 'masonry', false],
    ['masonry', 'grid', false],
    ['masonry', 'masonry', true],
    ['both', 'grid', true],
    ['both', 'masonry', true],
    ['none', 'grid', false],
    ['none', 'masonry', false],
  ] as const)('%s applies to %s: %s', (preset, kind, expected) => {
    expect(viewScopeIncludes(preset, kind)).toBe(expected);
  });
});
