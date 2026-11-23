/**
 * The accepted forms are the RGI set: single emoji, runs, ZWJ sequences,
 * skin-tone modifiers, regional-indicator flags and keycaps. The interesting
 * half is the rejections — `123` is what rules out the looser
 * `\p{Extended_Pictographic}` class, since digits carry `Emoji_Component`.
 */

import { vi } from 'vitest';
import {
  emojiAdvanceUnits,
  layoutEmojiRun,
  resolveEmojiValue,
} from '../../src/utils/emoji-value';

describe('resolveEmojiValue', () => {
  describe('accepted as-is', () => {
    it.each([
      ['a single emoji', '🎉'],
      ['three run together', '🎉🔥✨'],
      ['two separated by a space', '🎉 🔥'],
      ['a ZWJ family', '👨‍👩‍👧‍👦'],
      ['a skin-tone modifier', '👋🏽'],
      ['a regional-indicator flag', '🇯🇵'],
      ['a keycap', '1️⃣'],
      ['a fully-qualified rainbow flag', '🏳️‍🌈'],
    ])('accepts %s', (_label, value) => {
      expect(resolveEmojiValue(value)).toBe(value);
    });

    it('trims before testing', () => {
      expect(resolveEmojiValue('  🎉\n')).toBe('🎉');
    });
  });

  describe('presentation normalisation', () => {
    // Bare text-presentation glyphs fail RGI on their own. Appending VS16 both
    // forces emoji presentation and stops a CSS `color` reaching the glyph.
    it.each([
      ['a bare heart', '❤', '❤️'],
      ['a bare warning sign', '⚠', '⚠️'],
      ['bare scissors', '✂', '✂️'],
    ])('normalises %s and returns the normalised form', (_l, raw, expected) => {
      expect(resolveEmojiValue(raw)).toBe(expected);
    });

    // These four are the cases a blanket append over every
    // \p{Extended_Pictographic} rejects outright: `1F389 FE0F` and
    // `1F468 FE0F 200D …` are not RGI strings.
    it.each([
      ['a bare glyph beside an emoji-presentation one', '❤ 🎉', '❤️ 🎉'],
      ['a bare glyph beside a ZWJ family', '❤ 👨‍👩‍👧‍👦', '❤️ 👨‍👩‍👧‍👦'],
      ['bare heart-on-fire', '❤‍🔥', '❤️‍🔥'],
      ['a bare rainbow flag', '🏳‍🌈', '🏳️‍🌈'],
    ])('normalises %s', (_l, raw, expected) => {
      expect(resolveEmojiValue(raw)).toBe(expected);
    });

    // 1F44D FE0F fails RGI raw and no amount of appending repairs it; some
    // editors and pickers emit exactly that.
    it('strips a stray selector after an emoji-presentation glyph', () => {
      expect(resolveEmojiValue('👍️')).toBe('👍');
    });
  });

  describe('rejected', () => {
    it('rejects digits, which carry Emoji_Component', () => {
      expect(resolveEmojiValue('123')).toBeNull();
    });

    it.each([
      ['prose', 'mails'],
      ['a hex colour', '#e63946'],
      ['an image path', 'photo.png'],
    ])('rejects %s', (_label, value) => {
      expect(resolveEmojiValue(value)).toBeNull();
    });

    it.each([
      ['text before an emoji', 'hi 🎉'],
      ['text after an emoji', '🎉 party'],
    ])('rejects %s', (_label, value) => {
      expect(resolveEmojiValue(value)).toBeNull();
    });

    // The whole-value pattern admits whitespace, so the separate presence test
    // is what rules this out
    it.each([
      ['spaces', '   '],
      ['a tab', '\t'],
      ['a newline', '\n'],
    ])('rejects %s alone', (_label, value) => {
      expect(resolveEmojiValue(value)).toBeNull();
    });

    it('rejects an empty string', () => {
      expect(resolveEmojiValue('')).toBeNull();
    });

    it.each([[null], [undefined], [42], [{}], [['🎉']]])(
      'rejects the non-string %s',
      (value) => {
        expect(resolveEmojiValue(value)).toBeNull();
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

      expect(module.resolveEmojiValue('🎉')).toBeNull();
      expect(module.resolveEmojiValue('❤')).toBeNull();
    });
  });
});

describe('emojiAdvanceUnits', () => {
  it('counts a single emoji as one', () => {
    expect(emojiAdvanceUnits('🎉')).toBe(1);
  });

  it('counts a run glyph by glyph', () => {
    expect(emojiAdvanceUnits('🎉🔥✨')).toBe(3);
  });

  it('charges a quarter of a glyph for the space in a spaced run', () => {
    expect(emojiAdvanceUnits('🎉 🔥')).toBe(2.25);
    expect(emojiAdvanceUnits('🎉 🔥 ✨')).toBe(3.5);
  });

  it('does not charge for leading or trailing whitespace', () => {
    expect(emojiAdvanceUnits('  🎉🔥  ')).toBe(2);
  });

  it('counts a ZWJ family, a skin tone, a flag and a keycap as one each', () => {
    expect(emojiAdvanceUnits('👨‍👩‍👧‍👦')).toBe(1);
    expect(emojiAdvanceUnits('👋🏽')).toBe(1);
    expect(emojiAdvanceUnits('🇯🇵')).toBe(1);
    expect(emojiAdvanceUnits('1️⃣')).toBe(1);
  });

  it('counts a family beside a single glyph as two', () => {
    expect(emojiAdvanceUnits('👨‍👩‍👧‍👦🎉')).toBe(2);
  });

  it('returns zero for a value holding no emoji', () => {
    expect(emojiAdvanceUnits('mails')).toBe(0);
    expect(emojiAdvanceUnits('')).toBe(0);
  });

  it('is not left stateful by a previous call', () => {
    expect(emojiAdvanceUnits('🎉🔥✨')).toBe(3);
    expect(emojiAdvanceUnits('🎉🔥✨')).toBe(3);
  });
});

describe('layoutEmojiRun', () => {
  const advancesOf = (value: string) =>
    layoutEmojiRun(value).map((glyph) => glyph.advance);

  it('lays out a single emoji as one glyph of one width', () => {
    expect(layoutEmojiRun('🎉')).toEqual([{ text: '🎉', advance: 1 }]);
  });

  it('gives glyphs run together one width each', () => {
    expect(layoutEmojiRun('❤️🎉')).toEqual([
      { text: '❤️', advance: 1 },
      { text: '🎉', advance: 1 },
    ]);
  });

  // The quarter-glyph gap belongs to the glyph before the space
  it('widens a glyph that whitespace separates from the next', () => {
    expect(advancesOf('❤️ 🎉')).toEqual([1.25, 1]);
  });

  it('charges nothing for leading or trailing whitespace', () => {
    expect(advancesOf('  🎉🔥  ')).toEqual([1, 1]);
  });

  it('lays out a ZWJ family as one glyph', () => {
    expect(layoutEmojiRun('👨‍👩‍👧‍👦')).toEqual([{ text: '👨‍👩‍👧‍👦', advance: 1 }]);
  });

  it('returns no glyphs for a value holding no emoji', () => {
    expect(layoutEmojiRun('mails')).toEqual([]);
  });
});
