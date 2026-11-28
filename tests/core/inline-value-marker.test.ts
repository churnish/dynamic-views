import { describe, it, expect } from 'vitest';
import { HTMLValue, IconValue, ImageValue, StringValue } from 'obsidian';
import {
  parseInlineValueMarker,
  readHtmlValueText,
  toInlineValueMarker,
} from '../../src/core/inline-value-marker';
import { MARKER_SENTINEL } from '../../src/core/constants';

describe('inline value marker', () => {
  describe('round trip', () => {
    it('carries an image reference and its text', () => {
      const marker = toInlineValueMarker(new ImageValue('[[icons/x.png]]'));

      expect(marker).not.toBeNull();
      expect(parseInlineValueMarker(marker!)).toEqual({
        type: 'image',
        reference: 'icons/x.png',
        text: '[[icons/x.png]]',
      });
    });

    it('carries an icon id and its text', () => {
      const marker = toInlineValueMarker(new IconValue('mails'));

      expect(marker).not.toBeNull();
      expect(parseInlineValueMarker(marker!)).toEqual({
        type: 'icon',
        name: 'lucide-mails',
        text: 'mails',
      });
    });

    it('carries an html value with text as its raw HTML', () => {
      const marker = toInlineValueMarker(new HTMLValue('<b>x</b>'));

      expect(marker).not.toBeNull();
      expect(parseInlineValueMarker(marker!)).toEqual({
        type: 'html',
        text: '<b>x</b>',
      });
    });

    it('carries an html value holding only media', () => {
      const marker = toInlineValueMarker(new HTMLValue('<img src="a.png">'));

      expect(parseInlineValueMarker(marker!)).toEqual({
        type: 'html',
        text: '<img src="a.png">',
      });
    });

    it('starts each marker with the sentinel and the prefix the parser tests', () => {
      expect(
        toInlineValueMarker(new ImageValue('x.png'))?.startsWith(
          `${MARKER_SENTINEL}{"type":"image"`
        )
      ).toBe(true);
      expect(
        toInlineValueMarker(new IconValue('star'))?.startsWith(
          `${MARKER_SENTINEL}{"type":"icon"`
        )
      ).toBe(true);
      expect(
        toInlineValueMarker(new HTMLValue('<b>x</b>'))?.startsWith(
          `${MARKER_SENTINEL}{"type":"html"`
        )
      ).toBe(true);
    });
  });

  describe('toInlineValueMarker', () => {
    it('gives null for an image value without an image extension', () => {
      expect(toInlineValueMarker(new ImageValue('note.md'))).toBeNull();
    });

    it('gives null for an unknown icon name', () => {
      expect(toInlineValueMarker(new IconValue('not-an-icon'))).toBeNull();
    });

    it('gives null for a plain string value', () => {
      expect(toInlineValueMarker(new StringValue('x.png'))).toBeNull();
    });

    it('gives null for null and undefined without throwing', () => {
      expect(toInlineValueMarker(null)).toBeNull();
      expect(toInlineValueMarker(undefined)).toBeNull();
    });

    // Neither text nor media, so the row never prints the raw markup
    it.each(['', '<span></span>', '<button>Go</button>'])(
      'gives null for the html value %j',
      (html) => {
        expect(toInlineValueMarker(new HTMLValue(html))).toBeNull();
      }
    );

    it('gives null for an image value holding no data', () => {
      const value = new ImageValue('x.png');
      (value as unknown as { data: unknown }).data = null;

      expect(toInlineValueMarker(value)).toBeNull();
    });
  });

  describe('readHtmlValueText', () => {
    it('reads the plain text an html value shows', () => {
      expect(readHtmlValueText(new HTMLValue('<b>x</b> <i>y</i>'))).toBe('x y');
    });

    it("gives '' for an html value holding no text", () => {
      expect(readHtmlValueText(new HTMLValue('<img src="a.png">'))).toBe('');
    });
  });

  describe('parseInlineValueMarker', () => {
    it.each([
      ['an ordinary value', 'x.png'],
      [
        'a checkbox marker',
        `${MARKER_SENTINEL}{"type":"checkbox","checked":true}`,
      ],
      [
        'truncated JSON',
        `${MARKER_SENTINEL}{"type":"image","reference":"x.png"`,
      ],
      [
        'an image marker without a reference',
        `${MARKER_SENTINEL}{"type":"image","text":"x"}`,
      ],
      [
        'an image marker with an empty reference',
        `${MARKER_SENTINEL}{"type":"image","reference":"","text":"x"}`,
      ],
      [
        'an icon marker without a name',
        `${MARKER_SENTINEL}{"type":"icon","text":"x"}`,
      ],
      [
        'a marker without text',
        `${MARKER_SENTINEL}{"type":"icon","name":"lucide-star"}`,
      ],
      [
        'a marker whose text is not a string',
        `${MARKER_SENTINEL}{"type":"image","reference":"x.png","text":1}`,
      ],
      [
        'an html marker with empty text',
        `${MARKER_SENTINEL}{"type":"html","text":""}`,
      ],
      // A note's plain text shaped like a marker, from a clipper or an import: without the sentinel it is text
      ['an html marker without the sentinel', '{"type":"html","text":"x"}'],
      [
        'an image marker without the sentinel',
        '{"type":"image","reference":"x.png","text":"x.png"}',
      ],
      [
        'an icon marker without the sentinel',
        '{"type":"icon","name":"lucide-star","text":"star"}',
      ],
    ])('gives null for %s', (_label, value) => {
      expect(parseInlineValueMarker(value)).toBeNull();
    });
  });
});
