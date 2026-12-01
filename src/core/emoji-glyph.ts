/**
 * Emoji drawn as svg glyphs in the title icon slot, so an emoji fills exactly
 * the box a Lucide icon or an image does on every platform.
 *
 * Text sizing cannot do that: emoji fonts disagree on how much of the em their
 * glyphs fill. Each svg instead places one glyph by geometry measured once per
 * session against a reference square, which every emoji font draws at its full
 * design size. The same calibrated font measures the width of the text the
 * image area draws, so that text can be sized to fit its box, and draws the
 * Icon property's whole value, any text or html, at Top and Title as one run.
 */

import { getOwnerWindow } from '../utils/owner-window';

/** Where and how large an emoji draws in a 100-unit svg cell, and in which font. */
export interface EmojiGlyphGeometry {
  fontFamily: string;
  fontSize: number;
  x: number;
  y: number;
}

/** U+1F7E5 LARGE RED SQUARE, which fills its font's full design square: Apple Color Emoji draws it at exactly 1.00em, Noto Color Emoji at 1.10em (measured). */
const REFERENCE_SQUARE = '\u{1F7E5}';

/** The size the reference square draws at, so its ink box reads directly in hundredths of an em; desktop Chromium inks it 100px square at this size (measured). */
const REFERENCE_PX = 100;

/** Canvas edge: holds Noto's square, 110px wide on a 124.5px advance at the reference size on Android (measured), with room on every side of the origin. */
const CANVAS_PX = 300;

/** Center-aligned alphabetic origin; desktop Chromium inks the square from 112px to 212px down at it (measured), clear of both canvas edges. */
const ORIGIN = { x: 150, y: 200 };

/** Alpha above which a pixel counts as ink: antialiased edges below half coverage are not part of the square, which inks 100px edge to edge on desktop Chromium at this cut (measured). */
const INK_ALPHA_THRESHOLD = 128;

/** Desktop Chromium's measured geometry, for when no 2D context exists or the square draws no ink: jsdom has no canvas (measured), and a zero ink height would divide by zero. */
const FALLBACK_GEOMETRY: EmojiGlyphGeometry = {
  fontFamily: 'sans-serif',
  fontSize: 100,
  x: 50,
  y: 88,
};

/** Fonts are process-wide, so one measurement serves every window for the session. */
let cachedGeometry: EmojiGlyphGeometry | null = null;

/** Geometry that lands the reference square's ink exactly on a 100-unit cell. Ink edges are exclusive on the right and bottom, measured at REFERENCE_PX against a center-aligned alphabetic origin. */
export function geometryFromInkBox(
  ink: { left: number; top: number; right: number; bottom: number },
  origin: { x: number; y: number },
  fontFamily: string
): EmojiGlyphGeometry {
  const scale = 100 / (ink.bottom - ink.top);
  return {
    fontFamily,
    fontSize: REFERENCE_PX * scale,
    x: 50 - ((ink.left + ink.right) / 2 - origin.x) * scale,
    y: 50 - ((ink.top + ink.bottom) / 2 - origin.y) * scale,
  };
}

/** The bounding box of every pixel whose alpha exceeds the ink threshold, edges exclusive on the right and bottom, or null when nothing drew. */
function scanInkBox(
  data: Uint8ClampedArray,
  size: number
): { left: number; top: number; right: number; bottom: number } | null {
  let left = size;
  let top = size;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (data[(y * size + x) * 4 + 3] <= INK_ALPHA_THRESHOLD) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return null;
  return { left, top, right: right + 1, bottom: bottom + 1 };
}

/** Draw the reference square on a canvas in the body's interface font stack and derive the geometry from its ink, or null when there is no context or no ink. */
function measureEmojiGlyphGeometry(el: Element): EmojiGlyphGeometry | null {
  const win = getOwnerWindow(el);
  const canvas = win.createEl('canvas');
  canvas.width = CANVAS_PX;
  canvas.height = CANVAS_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  let fontFamily =
    win
      .getComputedStyle(win.document.body)
      .getPropertyValue('--font-interface')
      .trim() || 'sans-serif';
  ctx.font = `${REFERENCE_PX}px ${fontFamily}`;
  // Canvas ignores a font string it cannot parse and keeps `10px sans-serif` (measured), which would scale every glyph by 10.
  if (!ctx.font.startsWith(`${REFERENCE_PX}px`)) {
    fontFamily = 'sans-serif';
    ctx.font = `${REFERENCE_PX}px ${fontFamily}`;
  }
  ctx.textAlign = 'center';
  ctx.fillText(REFERENCE_SQUARE, ORIGIN.x, ORIGIN.y);

  const ink = scanInkBox(
    ctx.getImageData(0, 0, CANVAS_PX, CANVAS_PX).data,
    CANVAS_PX
  );
  return ink ? geometryFromInkBox(ink, ORIGIN, fontFamily) : null;
}

/** Measured once per session; the fallback when no 2D context exists or the square draws no ink. */
export function getEmojiGlyphGeometry(el: Element): EmojiGlyphGeometry {
  cachedGeometry ??= measureEmojiGlyphGeometry(el) ?? FALLBACK_GEOMETRY;
  return cachedGeometry;
}

/** Each text's advance in the calibrated font, in ems. Fonts are process-wide, so one measurement serves every window, and values repeat across every card of a view. */
const textAdvances = new Map<string, number>();

/** Past this many distinct texts the oldest is evicted: any text the image area draws is measured, not only emoji and symbols, so a vault's distinct values would otherwise accumulate for the session. */
const TEXT_ADVANCE_LIMIT = 500;

/** One 2D context per window, so a measurement never runs against the torn-down document of a closed popout. */
const measureContexts = new WeakMap<Window, CanvasRenderingContext2D | null>();

/**
 * How wide `text` draws in the calibrated font, in multiples of the font size.
 *
 * A canvas `measureText()` in the font the image area's text is pinned to, so emoji, symbols and letters each count at their real advance, with no layout read. Measured at 100px, within the range covers draw at; system fonts draw wider per em at small sizes, which the image area's free width absorbs. Without a 2D context, one em per code point: an emoji's own advance, and wider than most letters and symbols draw.
 */
export function measureTextAdvance(el: Element, text: string): number {
  const cached = textAdvances.get(text);
  if (cached !== undefined) return cached;

  const win = getOwnerWindow(el);
  let ctx = measureContexts.get(win);
  if (ctx === undefined) {
    ctx = win.createEl('canvas').getContext('2d');
    measureContexts.set(win, ctx);
  }
  if (!ctx) return Array.from(text).length;

  // The geometry's family parsed as a canvas font when it was measured, so it needs no fallback here.
  ctx.font = `${REFERENCE_PX}px ${getEmojiGlyphGeometry(el).fontFamily}`;
  const advance = ctx.measureText(text).width / REFERENCE_PX;
  // A font still loading measures as its fallback, which must not stick for the session.
  if (win.document.fonts.status === 'loaded') {
    if (textAdvances.size >= TEXT_ADVANCE_LIMIT) {
      const oldest = textAdvances.keys().next();
      if (!oldest.done) textAdvances.delete(oldest.value);
    }
    textAdvances.set(text, advance);
  }
  return advance;
}

/**
 * Append `symbol` to `parent` as one svg, sized by CSS like a Lucide svg.
 *
 * Unlike an emoji, a symbol is text: it draws in the title's own font, at the title's own size (the 100-unit cell is 1em wide), centered in the cell, and fills with the slot's color, which is the Icon color.
 */
export function appendSymbolGlyph(parent: HTMLElement, symbol: string): void {
  const svg = parent.createSvg('svg', {
    cls: ['dynamic-views-emoji-glyph', 'dynamic-views-symbol-glyph'],
    attr: { viewBox: '0 0 100 100' },
  });
  const textEl = svg.createSvg('text', {
    attr: {
      x: 50,
      y: 50,
      'font-size': 100,
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
    },
  });
  textEl.textContent = symbol;
}

/** Append `emoji`, one emoji, to `parent` as one svg, sized by CSS like a Lucide svg. */
export function appendEmojiGlyph(parent: HTMLElement, emoji: string): void {
  const geometry = getEmojiGlyphGeometry(parent);
  // The font family is the measured one, so the emoji font that draws is the one the geometry describes whatever font the title inherits.
  const svg = parent.createSvg('svg', {
    cls: 'dynamic-views-emoji-glyph',
    attr: { viewBox: '0 0 100 100', 'font-family': geometry.fontFamily },
  });
  const textEl = svg.createSvg('text', {
    attr: {
      x: geometry.x,
      y: geometry.y,
      'font-size': geometry.fontSize,
      'text-anchor': 'middle',
    },
  });
  textEl.textContent = emoji;
}

/**
 * Append one run of the Icon property's whole value to `parent`, filled by `fillContent`: what the slot draws at Top and Title, where `★★★` stays `★★★`. A text value's run holds its text, an html value's the formatted text.
 *
 * Text rather than svg, as the image area draws its text, so the run takes its own width in layout with no measurement, and the stylesheet can end it with an ellipsis where the card is narrower — an svg run would need its width measured and could only scale down or cut a glyph in half. Pinned to the calibrated font with the calibrated scale, so an emoji in the run is the size the single svg glyph is; emoji keep their own colors, and symbols and letters take the slot's color, the Icon color. The font and scale come from the calibration alone, never from the content, so either kind fills the run after they are written.
 */
export function appendGlyphRun(
  parent: HTMLElement,
  fillContent: (run: HTMLElement) => void
): void {
  const geometry = getEmojiGlyphGeometry(parent);
  const run = parent.createSpan('dynamic-views-glyph-run');
  // Per-session measured values, so written here rather than in the stylesheet: the font the geometry was measured in, and its font size over the 100-unit cell — below 1 where the emoji font draws its square larger than the em, as Noto does at 1.10em.
  run.style.setProperty('--dynamic-views-glyph-run-font', geometry.fontFamily);
  run.style.setProperty(
    '--dynamic-views-emoji-scale',
    String(geometry.fontSize / 100)
  );
  fillContent(run);
}
