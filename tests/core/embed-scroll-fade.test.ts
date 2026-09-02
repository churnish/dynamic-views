import {
  computeEdgeFade,
  FADE_DISTANCE,
} from '../../src/core/embed-scroll-fade';

describe('computeEdgeFade', () => {
  // A 400px pane over 1000px of content: 600px of overflow.
  const scrollHeight = 1000;
  const clientHeight = 400;

  it('shows no top fade at rest', () => {
    expect(computeEdgeFade(0, scrollHeight, clientHeight).top).toBe(0);
  });

  it('shows a full bottom fade at rest', () => {
    expect(computeEdgeFade(0, scrollHeight, clientHeight).bottom).toBe(1);
  });

  it('reaches a full top fade at the fade distance', () => {
    expect(computeEdgeFade(FADE_DISTANCE, scrollHeight, clientHeight).top).toBe(
      1
    );
  });

  it('clamps the top fade past the fade distance', () => {
    expect(computeEdgeFade(500, scrollHeight, clientHeight).top).toBe(1);
  });

  it('tracks the top fade continuously through the first half', () => {
    expect(
      computeEdgeFade(FADE_DISTANCE / 2, scrollHeight, clientHeight).top
    ).toBe(0.5);
  });

  it('mirrors the bottom fade against the remaining overflow', () => {
    const overflow = scrollHeight - clientHeight;
    expect(
      computeEdgeFade(overflow - FADE_DISTANCE / 2, scrollHeight, clientHeight)
        .bottom
    ).toBe(0.5);
  });

  it('drops the bottom fade at the end of the scroll', () => {
    const overflow = scrollHeight - clientHeight;
    expect(computeEdgeFade(overflow, scrollHeight, clientHeight).bottom).toBe(
      0
    );
  });

  it('shows both edges mid-scroll', () => {
    const result = computeEdgeFade(300, scrollHeight, clientHeight);
    expect(result.top).toBe(1);
    expect(result.bottom).toBe(1);
  });

  it('yields zero at both edges when the content fits the pane', () => {
    // A zero divisor would give NaN, which CSS drops as an invalid opacity.
    expect(computeEdgeFade(0, 400, 400)).toEqual({ top: 0, bottom: 0 });
  });

  it('yields zero at both edges when the pane exceeds the content', () => {
    expect(computeEdgeFade(0, 200, 400)).toEqual({ top: 0, bottom: 0 });
  });
});
