/**
 * The emoji forms are the RGI set: single emoji, runs, ZWJ sequences,
 * skin-tone modifiers, regional-indicator flags and keycaps. The interesting
 * half is the rejections — `123` is what rules out the looser
 * `\p{Extended_Pictographic}` class, since digits carry `Emoji_Component`.
 */

import { vi } from 'vitest';
import { resolveGlyphText } from '../../src/utils/emoji-value';

describe('resolveGlyphText', () => {
  describe('the first glyph', () => {
    it.each([
      ['🎉', '🎉'],
      ['🎉 🔥', '🎉'],
      ['🔥 hot', '🔥'],
      ['❤️', '❤️'],
      // Glued to a ZWJ, a marker-less glyph is upgraded so the sequence combines
      ['❤‍🔥', '❤️‍🔥'],
      ['👨‍👩‍👧‍👦👍', '👨‍👩‍👧‍👦'],
      ['  ✨', '✨'],
      ['👋🏽', '👋🏽'],
      ['🇯🇵', '🇯🇵'],
      ['1️⃣', '1️⃣'],
      ['🏳️‍🌈', '🏳️‍🌈'],
    ])('leads %j with the emoji %j', (value, text) => {
      expect(resolveGlyphText(value)?.lead).toEqual({ kind: 'emoji', text });
    });

    it.each([
      ['★', '★'],
      ['★★★', '★'],
      ['★ Favorite', '★'],
      ['→', '→'],
      ['♪', '♪'],
      ['€', '€'],
      // Text presentation as typed: no selector, and not glued to a ZWJ
      ['❤', '❤'],
      ['❤ love', '❤'],
      ['⚠', '⚠'],
    ])('leads %j with the symbol %j', (value, text) => {
      expect(resolveGlyphText(value)?.lead).toEqual({ kind: 'symbol', text });
    });

    // FE0E asks for text presentation on purpose, so the glyph is not upgraded and reads as a symbol
    it('keeps a text presentation selector as a symbol', () => {
      expect(resolveGlyphText('❤︎')?.lead).toEqual({
        kind: 'symbol',
        text: '❤︎',
      });
    });
  });

  describe('the whole text', () => {
    it.each([
      ['★★★', '★★★'],
      ['★ Favorite', '★ Favorite'],
      ['🎉 🔥', '🎉 🔥'],
      ['🎉🔥✨', '🎉🔥✨'],
      ['→ next', '→ next'],
      ['  🎉\n', '🎉'],
    ])('keeps %j whole as %j', (value, text) => {
      expect(resolveGlyphText(value)?.text).toBe(text);
    });
  });

  describe('presentation normalization', () => {
    // A glyph that defaults to text stays text unless the value carries VS16
    // itself, so the value shows as typed and takes the icon color.
    it.each([
      ['a bare heart', '❤'],
      ['a bare warning sign', '⚠'],
      ['bare scissors', '✂'],
      ['a bare heart after text', '❤ love'],
      ['a bare glyph beside an emoji-presentation one', '❤ 🎉'],
      ['a bare glyph beside a ZWJ family', '❤ 👨‍👩‍👧‍👦'],
    ])('keeps %s as typed', (_l, raw) => {
      expect(resolveGlyphText(raw)?.text).toBe(raw);
    });

    it('leads a bare text-presentation glyph as a symbol', () => {
      expect(resolveGlyphText('❤')).toEqual({
        text: '❤',
        lead: { kind: 'symbol', text: '❤' },
      });
    });

    // Glued to a ZWJ, a marker-less glyph still gets VS16, so the sequence
    // combines into its emoji as the rest of Obsidian shows it.
    it.each([
      ['bare heart-on-fire', '❤‍🔥', '❤️‍🔥'],
      ['a bare rainbow flag', '🏳‍🌈', '🏳️‍🌈'],
      ['a bare heart inside a couple', '👩‍❤‍👨', '👩‍❤️‍👨'],
      ['a bare eye in speech bubble', '👁‍🗨', '👁️‍🗨️'],
    ])('upgrades %s', (_l, raw, expected) => {
      expect(resolveGlyphText(raw)).toEqual({
        text: expected,
        lead: { kind: 'emoji', text: expected },
      });
    });

    // FE0E asks for text on purpose, so a glued glyph carrying it is left alone
    it('leaves a glued glyph with a text presentation selector alone', () => {
      expect(resolveGlyphText('🏳︎‍🌈')?.text).toBe('🏳︎‍🌈');
    });

    // `★️` names no emoji, so the selector would be noise no font honours
    it('leaves a pictographic symbol with no emoji form as text', () => {
      expect(resolveGlyphText('★')?.text).toBe('★');
    });

    // `261D 1F3FB` is already RGI; a selector between the two would split the skin tone off
    it('leaves a skin-tone modifier sequence alone', () => {
      expect(resolveGlyphText('☝🏻 ❤')).toEqual({
        text: '☝🏻 ❤',
        lead: { kind: 'emoji', text: '☝🏻' },
      });
    });

    // 1F44D FE0F fails RGI raw and no amount of appending repairs it; some
    // editors and pickers emit exactly that.
    it('strips a stray selector after an emoji-presentation glyph', () => {
      expect(resolveGlyphText('👍️')?.text).toBe('👍');
    });
  });

  describe('rejected', () => {
    // A Lucide name, a color and a path never read as one
    it.each([
      'book-open',
      'Favorite ★',
      '#ff0000',
      '123',
      'photo.png',
      '[[a.png]]',
      'hi 🎉',
      '',
      '   ',
      '\n',
    ])(
      'takes nothing from %j, which opens with no emoji or symbol',
      (value) => {
        expect(resolveGlyphText(value)).toBeNull();
      }
    );

    it.each([[null], [undefined], [42], [{}], [['🎉']]])(
      'takes nothing from the non-string %s',
      (value) => {
        expect(resolveGlyphText(value)).toBeNull();
      }
    );
  });

  describe('missing v flag', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.resetModules();
    });

    // Every pattern needs `unicodeSets`: \p{RGI_Emoji} is a property of strings
    // and [A--B] is set notation. Without it the detector resolves nothing
    // rather than throwing on import.
    it('resolves nothing when the engine rejects unicodeSets', async () => {
      const NativeRegExp = globalThis.RegExp;
      function ThrowingRegExp(source: string, flags?: string): RegExp {
        if (flags?.includes('v')) throw new SyntaxError('Invalid flags');
        return new NativeRegExp(source, flags);
      }
      ThrowingRegExp.prototype = NativeRegExp.prototype;
      Object.setPrototypeOf(ThrowingRegExp, NativeRegExp);
      vi.stubGlobal('RegExp', ThrowingRegExp);
      vi.resetModules();

      const module = await import('../../src/utils/emoji-value');

      expect(module.resolveGlyphText('🎉')).toBeNull();
      expect(module.resolveGlyphText('★')).toBeNull();
    });
  });
});
