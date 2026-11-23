/**
 * The geometry maths is pinned against ink boxes measured on real devices; the
 * canvas measurement itself cannot run under jsdom, which has no canvas, so the
 * suite pins the fallback that branch takes there instead.
 */

import { vi } from 'vitest';

/** A fresh module per test: the geometry is cached at module scope for the session. */
async function loadModule() {
  vi.resetModules();
  return import('../../src/core/emoji-glyph');
}

/** Rounded to 3 dp, the precision the measured boxes carry. */
const rounded = (geometry: {
  fontSize: number;
  x: number;
  y: number;
}): { fontSize: number; x: number; y: number } => ({
  fontSize: Number(geometry.fontSize.toFixed(3)),
  x: Number(geometry.x.toFixed(3)),
  y: Number(geometry.y.toFixed(3)),
});

describe('geometryFromInkBox', () => {
  it('maps desktop Chromium’s measured square onto the cell', async () => {
    const { geometryFromInkBox } = await loadModule();
    const geometry = geometryFromInkBox(
      { left: 100, top: 112, right: 200, bottom: 212 },
      { x: 150, y: 200 },
      'sans-serif'
    );

    expect(rounded(geometry)).toEqual({ fontSize: 100, x: 50, y: 88 });
    expect(geometry.fontFamily).toBe('sans-serif');
  });

  // Noto draws the square at 1.10em, so the font size comes down by the same factor
  it('maps Android’s measured square onto the cell', async () => {
    const { geometryFromInkBox } = await loadModule();
    const geometry = geometryFromInkBox(
      { left: 94, top: 111, right: 204, bottom: 221 },
      { x: 150, y: 200 },
      'Roboto'
    );

    expect(rounded(geometry)).toEqual({
      fontSize: 90.909,
      x: 50.909,
      y: 80.909,
    });
  });
});

describe('getEmojiGlyphGeometry', () => {
  // tests/setup.ts stubs getContext to null, the no-context branch
  it('falls back to desktop Chromium’s geometry without a 2D context', async () => {
    const { getEmojiGlyphGeometry } = await loadModule();

    expect(getEmojiGlyphGeometry(document.body)).toEqual({
      fontFamily: 'sans-serif',
      fontSize: 100,
      x: 50,
      y: 88,
    });
  });
});

describe('appendEmojiGlyphs', () => {
  let parent: HTMLElement;

  beforeEach(() => {
    parent = document.createElement('span');
    document.body.appendChild(parent);
  });

  afterEach(() => {
    parent.remove();
  });

  it('builds one svg per glyph', async () => {
    const { appendEmojiGlyphs } = await loadModule();
    appendEmojiGlyphs(parent, '🎉🔥✨');

    const svgs = parent.querySelectorAll('svg.dynamic-views-emoji-glyph');
    expect(svgs).toHaveLength(3);
    expect(Array.from(svgs, (svg) => svg.textContent)).toEqual([
      '🎉',
      '🔥',
      '✨',
    ]);
  });

  it('widens the cell of a glyph a space separates from the next', async () => {
    const { appendEmojiGlyphs } = await loadModule();
    appendEmojiGlyphs(parent, '❤️ 🎉');

    const [first, second] = Array.from(
      parent.querySelectorAll<SVGSVGElement>('svg')
    );
    expect(first.getAttribute('viewBox')).toBe('0 0 125 100');
    expect(first.style.getPropertyValue('--dynamic-views-emoji-advance')).toBe(
      '1.25'
    );
    expect(second.getAttribute('viewBox')).toBe('0 0 100 100');
    expect(second.style.getPropertyValue('--dynamic-views-emoji-advance')).toBe(
      ''
    );
  });

  it('places each glyph by the geometry, in the measured font', async () => {
    const { appendEmojiGlyphs } = await loadModule();
    appendEmojiGlyphs(parent, '🎉');

    const svg = parent.querySelector('svg')!;
    expect(svg.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(svg.getAttribute('font-family')).toBe('sans-serif');
    const text = svg.querySelector('text')!;
    expect(text.getAttribute('x')).toBe('50');
    expect(text.getAttribute('y')).toBe('88');
    expect(text.getAttribute('font-size')).toBe('100');
    expect(text.getAttribute('text-anchor')).toBe('middle');
    expect(text.textContent).toBe('🎉');
  });
});
