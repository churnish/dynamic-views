import { swapExclusiveClass } from '../../src/utils/class-swap';

describe('swapExclusiveClass', () => {
  it('adds next and removes every other class in the group', () => {
    const el = document.createElement('div');
    el.classList.add('a', 'b');
    swapExclusiveClass(el, ['a', 'b', 'c'], 'c');
    expect(el.classList.contains('a')).toBe(false);
    expect(el.classList.contains('b')).toBe(false);
    expect(el.classList.contains('c')).toBe(true);
  });

  it('leaves classes outside the group untouched', () => {
    const el = document.createElement('div');
    el.classList.add('a', 'keep-me');
    swapExclusiveClass(el, ['a', 'b'], 'b');
    expect(el.classList.contains('keep-me')).toBe(true);
    expect(el.classList.contains('a')).toBe(false);
    expect(el.classList.contains('b')).toBe(true);
  });

  it('adds next even when none of the group is present yet', () => {
    const el = document.createElement('div');
    swapExclusiveClass(el, ['a', 'b'], 'a');
    expect(el.classList.contains('a')).toBe(true);
  });

  // The early return documented in swapExclusiveClass: once `next` is already
  // present it returns before the removal loop, so a sibling group member left
  // over from an earlier bug is not cleaned up by a no-op call.
  it('skips the removal loop entirely once next is already present', () => {
    const el = document.createElement('div');
    el.classList.add('a', 'b');
    swapExclusiveClass(el, ['a', 'b'], 'b');
    expect(el.classList.contains('a')).toBe(true);
    expect(el.classList.contains('b')).toBe(true);
  });

  it('is a true no-op — no class list mutation — when next is already the only group class present', () => {
    const el = document.createElement('div');
    el.classList.add('b', 'unrelated');
    swapExclusiveClass(el, ['a', 'b', 'c'], 'b');
    expect(Array.from(el.classList).sort()).toEqual(['b', 'unrelated']);
  });
});
