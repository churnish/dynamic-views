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

describe('appendEmojiGlyph', () => {
  let parent: HTMLElement;

  beforeEach(() => {
    parent = document.createElement('span');
    document.body.appendChild(parent);
  });

  afterEach(() => {
    parent.remove();
  });

  it('places the glyph by the geometry, in the measured font', async () => {
    const { appendEmojiGlyph } = await loadModule();
    appendEmojiGlyph(parent, '🎉');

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

describe('appendSymbolGlyph', () => {
  it('draws the symbol as centered text in the title font, filled with the slot color', async () => {
    const { appendSymbolGlyph } = await loadModule();
    const parent = document.createElement('span');
    appendSymbolGlyph(parent, '★');

    const svg = parent.querySelector('svg')!;
    expect(svg.classList.contains('dynamic-views-emoji-glyph')).toBe(true);
    expect(svg.classList.contains('dynamic-views-symbol-glyph')).toBe(true);
    expect(svg.getAttribute('viewBox')).toBe('0 0 100 100');
    expect(svg.hasAttribute('font-family')).toBe(false);
    const text = svg.querySelector('text')!;
    expect(text.getAttribute('dominant-baseline')).toBe('central');
    expect(text.textContent).toBe('★');
  });
});

describe('appendGlyphRun', () => {
  it('draws the whole text as one span in the calibrated font and scale', async () => {
    const { appendGlyphRun } = await loadModule();
    const parent = document.createElement('span');
    appendGlyphRun(parent, (run) => run.setText('★ Favorite'));

    expect(parent.children).toHaveLength(1);
    const run = parent.firstElementChild as HTMLElement;
    expect(run.tagName).toBe('SPAN');
    expect(run.classList.contains('dynamic-views-glyph-run')).toBe(true);
    expect(run.textContent).toBe('★ Favorite');
    expect(run.style.getPropertyValue('--dynamic-views-glyph-run-font')).toBe(
      'sans-serif'
    );
    expect(run.style.getPropertyValue('--dynamic-views-emoji-scale')).toBe('1');
  });

  // An html value's run is filled with its formatted text, so the font and scale must already be on the run its fill receives
  it('hands the appended run, font and scale written, to its fill', async () => {
    const { appendGlyphRun } = await loadModule();
    const parent = document.createElement('span');
    const fill = vi.fn((run: HTMLElement) => {
      expect(run.parentElement).toBe(parent);
      expect(run.style.getPropertyValue('--dynamic-views-emoji-scale')).toBe(
        '1'
      );
    });

    appendGlyphRun(parent, fill);

    expect(fill).toHaveBeenCalledExactlyOnceWith(parent.firstElementChild);
  });
});

describe('measureTextAdvance', () => {
  const nativeGetContext = HTMLCanvasElement.prototype.getContext;
  let fontsStatus: string;

  /** A 2D context whose every code point is 55px wide at whatever size, recording the fonts it was set to. It draws no ink, so the geometry calibration takes its fallback. */
  function stubContext(): { fonts: string[] } {
    const record = { fonts: [] as string[] };
    HTMLCanvasElement.prototype.getContext = (() => {
      let font = '10px sans-serif';
      return {
        get font() {
          return font;
        },
        set font(value: string) {
          font = value;
          record.fonts.push(value);
        },
        textAlign: 'start',
        fillText: () => {},
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4),
        }),
        measureText: (text: string) => ({
          width: 55 * Array.from(text).length,
        }),
      };
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    return record;
  }

  beforeEach(() => {
    fontsStatus = 'loaded';
    // jsdom has no FontFaceSet
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      get: () => ({ status: fontsStatus }),
    });
  });

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = nativeGetContext;
    delete (document as { fonts?: unknown }).fonts;
  });

  it('measures the text in ems in the calibrated font', async () => {
    const record = stubContext();
    const { measureTextAdvance } = await loadModule();

    expect(measureTextAdvance(document.body, '★ Favorite')).toBe(5.5);
    expect(record.fonts.at(-1)).toBe('100px sans-serif');
  });

  it('measures a value once per session', async () => {
    const record = stubContext();
    const { measureTextAdvance } = await loadModule();

    measureTextAdvance(document.body, '★★★');
    const sets = record.fonts.length;
    expect(measureTextAdvance(document.body, '★★★')).toBe(1.65);
    expect(record.fonts).toHaveLength(sets);
  });

  // Any text the image area draws is measured, so the session's distinct values are bounded
  it('evicts the oldest measured text past 500', async () => {
    const record = stubContext();
    const { measureTextAdvance } = await loadModule();

    measureTextAdvance(document.body, 'oldest');
    measureTextAdvance(document.body, 'kept');
    for (let i = 0; i < 499; i++) measureTextAdvance(document.body, `t${i}`);
    const sets = record.fonts.length;

    measureTextAdvance(document.body, 'kept');
    expect(record.fonts).toHaveLength(sets);
    measureTextAdvance(document.body, 'oldest');
    expect(record.fonts.length).toBeGreaterThan(sets);
  });

  // A font still loading measures as its fallback, which must not stick
  it('measures again while fonts are loading', async () => {
    fontsStatus = 'loading';
    const record = stubContext();
    const { measureTextAdvance } = await loadModule();

    measureTextAdvance(document.body, '→');
    const sets = record.fonts.length;
    measureTextAdvance(document.body, '→');
    expect(record.fonts.length).toBeGreaterThan(sets);
  });

  // tests/setup.ts stubs getContext to null, the no-context branch
  it('falls back to one em per code point without a 2D context', async () => {
    const { measureTextAdvance } = await loadModule();

    expect(measureTextAdvance(document.body, '★ Favorite')).toBe(10);
  });
});
