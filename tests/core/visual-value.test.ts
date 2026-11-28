/**
 * The resolver both the Icon property and the image property call. A Bases
 * function decides the kind outright; for plain text the order is the
 * contract: color, then icon, then image, then emoji or symbol, then text.
 */

import {
  isLinkOrUrl,
  leadGlyph,
  resolveVisualValue,
} from '../../src/core/visual-value';
import type { PropertyValueItem } from '../../src/core/property-extraction';

// jsdom has no color parser, so isCssColor's engine call is stubbed for the whole file: it memoizes per value at module scope, and a value judged under a narrower stub would answer from that memo. `wheat` and `menu` are the two names both a CSS color and a Lucide icon.
const COLORS = new Set(['wheat', 'menu', '#e06c75', 'red']);
let originalSupports: unknown;

beforeAll(() => {
  originalSupports = (globalThis as any).CSS.supports;
  (globalThis as any).CSS.supports = (property: string, value: string) =>
    property === 'color' && COLORS.has(value);
});

afterAll(() => {
  (globalThis as any).CSS.supports = originalSupports;
});

/** A plain value: note text, a number, a date or a plain formula string. */
const plain = (text: string): PropertyValueItem => ({ text, type: null });

/** What plain text with no leading emoji or symbol resolves to: the whole text, led by its first grapheme. */
const asText = (text: string, lead: string = text.charAt(0)) => ({
  kind: 'text',
  value: text,
  lead: { kind: 'symbol', text: lead },
});

describe('resolveVisualValue', () => {
  it('resolves a color', () => {
    expect(resolveVisualValue(plain('#e06c75'))).toEqual({
      kind: 'color',
      value: '#e06c75',
    });
  });

  it('resolves a bare Lucide name to its registered id', () => {
    expect(resolveVisualValue(plain('mails'))).toEqual({
      kind: 'icon',
      value: 'lucide-mails',
    });
  });

  it('resolves the prefixed form as written', () => {
    expect(resolveVisualValue(plain('lucide-star'))).toEqual({
      kind: 'icon',
      value: 'lucide-star',
    });
  });

  it.each([
    ['[[icons/x.png]]', 'icons/x.png'],
    ['https://example.com/favicon.ico', 'https://example.com/favicon.ico'],
  ])('resolves %j to the image reference %j', (value, reference) => {
    expect(resolveVisualValue(plain(value))).toEqual({
      kind: 'image',
      value: reference,
    });
  });

  it.each([
    ['★★★', '★★★', { kind: 'symbol', text: '★' }],
    ['★ Favorite', '★ Favorite', { kind: 'symbol', text: '★' }],
    ['🎉 🔥', '🎉 🔥', { kind: 'emoji', text: '🎉' }],
    ['→', '→', { kind: 'symbol', text: '→' }],
    // A lone text-presentation glyph stays as typed: only a glyph glued to a ZWJ is upgraded
    ['❤', '❤', { kind: 'symbol', text: '❤' }],
    ['❤️', '❤️', { kind: 'emoji', text: '❤️' }],
  ])('resolves %j to the whole text %j', (value, text, lead) => {
    expect(resolveVisualValue(plain(value))).toEqual({
      kind: 'text',
      value: text,
      lead,
    });
  });

  describe('plain text', () => {
    it.each([
      'prose',
      'Favorite',
      'Favorite ★',
      '123',
      '5',
      'photo',
      'TBD',
      'N/A',
      // Paths are not excluded: a path cannot be told from intended text such as `x/y`
      'x/y',
      'notes/cover',
      'cover.jpgg',
      // `hasUriScheme` needs `://`
      'mailto:a@example.com',
      'Read [[Dune]] today',
    ])('shows %j as text, led by its first grapheme', (value) => {
      expect(resolveVisualValue(plain(value))).toEqual(asText(value));
    });

    it('trims the text', () => {
      expect(resolveVisualValue(plain('  Favorite  '))).toEqual(
        asText('Favorite')
      );
    });

    // A code-point split would drop the combining accent off its letter
    it('leads decomposed text with its whole first grapheme', () => {
      const ecole = 'école';
      expect(resolveVisualValue(plain(ecole))).toEqual(asText(ecole, 'é'));
    });

    it.each([
      '[[Reading list]]',
      '![[Reading list]]',
      '[Dune](https://example.com/dune)',
      'obsidian://open?vault=x',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    ])('shows the link or URL %j as nothing', (value) => {
      expect(resolveVisualValue(plain(value))).toBeNull();
    });

    it.each([null, plain(''), plain('   ')])(
      'resolves %j to nothing',
      (item) => {
        expect(resolveVisualValue(item)).toBeNull();
      }
    );
  });

  describe('a Bases function decides the kind', () => {
    // As plain text, `wheat` is a color; as icon() it is only ever an icon
    it('resolves an icon() value as an icon, never a color', () => {
      expect(resolveVisualValue({ text: 'wheat', type: 'icon' })).toEqual({
        kind: 'icon',
        value: 'lucide-wheat',
      });
      expect(resolveVisualValue(plain('wheat'))?.kind).toBe('color');
    });

    it('resolves an icon() value naming no icon to nothing', () => {
      expect(resolveVisualValue({ text: 'Favorite', type: 'icon' })).toBeNull();
    });

    it('resolves an image() value as an image', () => {
      expect(resolveVisualValue({ text: 'a.png', type: 'image' })).toEqual({
        kind: 'image',
        value: 'a.png',
      });
    });

    it.each(['red', 'book-open', 'Favorite'])(
      'resolves an image() value %j naming no image to nothing',
      (text) => {
        expect(resolveVisualValue({ text, type: 'image' })).toBeNull();
      }
    );

    it('resolves an html() value as html, never a color', () => {
      expect(resolveVisualValue({ text: 'red', type: 'html' })).toEqual({
        kind: 'html',
        value: 'red',
      });
    });

    it('keeps the raw HTML, trimmed', () => {
      expect(
        resolveVisualValue({ text: '  <b>Dune</b> ', type: 'html' })
      ).toEqual({ kind: 'html', value: '<b>Dune</b>' });
    });

    // The image area and icon slot draw text and formatting only, so a media-only value leaves the card its own images
    it.each(['', '<img src=x>', '<svg><title>tip</title></svg>', '<b> </b>'])(
      'resolves the html() value %j, with no text, to nothing',
      (text) => {
        expect(resolveVisualValue({ text, type: 'html' })).toBeNull();
      }
    );

    it('resolves a link value naming an image as the image', () => {
      expect(resolveVisualValue({ text: 'cover.png', type: 'link' })).toEqual({
        kind: 'image',
        value: 'cover.png',
      });
    });

    it('never shows a link value as text', () => {
      expect(
        resolveVisualValue({ text: 'Reading list', type: 'link' })
      ).toBeNull();
    });
  });

  describe('order', () => {
    // A Lucide release adding a name that is also a color must never flip an existing card from a swatch to a glyph
    it('lets a color win over a name that is also an icon', () => {
      expect(resolveVisualValue(plain('wheat'))).toEqual({
        kind: 'color',
        value: 'wheat',
      });
      expect(resolveVisualValue(plain('menu'))?.kind).toBe('color');
    });

    it('forces the icon for a colliding name via the lucide- prefix', () => {
      expect(resolveVisualValue(plain('lucide-wheat'))).toEqual({
        kind: 'icon',
        value: 'lucide-wheat',
      });
    });

    // `~` is a math symbol, so the glyph test alone would claim this path
    it('tests an image before a leading symbol', () => {
      expect(resolveVisualValue(plain('~photo.png'))).toEqual({
        kind: 'image',
        value: '~photo.png',
      });
    });

    // A missing cover stays an image, so it never turns into text
    it('tests an image before showing text', () => {
      expect(resolveVisualValue(plain('notes/missing.png'))).toEqual({
        kind: 'image',
        value: 'notes/missing.png',
      });
    });
  });
});

describe('leadGlyph', () => {
  it.each([
    ['🎉 party', { kind: 'emoji', text: '🎉' }],
    ['★ Favorite', { kind: 'symbol', text: '★' }],
    ['Favorite', { kind: 'symbol', text: 'F' }],
    ['  école', { kind: 'symbol', text: 'é' }],
  ])('leads %j with %j', (text, lead) => {
    expect(leadGlyph(text)).toEqual(lead);
  });

  it.each(['', '   '])('gives nothing for the empty text %j', (text) => {
    expect(leadGlyph(text)).toBeNull();
  });
});

describe('isLinkOrUrl', () => {
  it.each([
    '[[Reading list]]',
    '![[cover.png]]',
    '[Dune](notes/Dune.md)',
    '![](cover.png)',
    'https://example.com',
    'obsidian://open?vault=x',
  ])('counts %j', (text) => {
    expect(isLinkOrUrl(text)).toBe(true);
  });

  it.each([
    'Read [[Dune]] today',
    'mailto:a@example.com',
    'tel:+1555',
    'www.example.com',
    'notes/cover',
    'Favorite',
  ])('does not count %j', (text) => {
    expect(isLinkOrUrl(text)).toBe(false);
  });
});
