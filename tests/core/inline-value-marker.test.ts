import { describe, it, expect } from 'vitest';
import { IconValue, ImageValue, StringValue } from 'obsidian';
import {
  parseInlineValueMarker,
  toInlineValueMarker,
} from '../../src/core/inline-value-marker';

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

    it('starts each marker with the prefix the parser tests', () => {
      expect(toInlineValueMarker(new ImageValue('x.png'))).toMatch(
        /^\{"type":"image"/
      );
      expect(toInlineValueMarker(new IconValue('star'))).toMatch(
        /^\{"type":"icon"/
      );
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

    it('gives null for an image value holding no data', () => {
      const value = new ImageValue('x.png');
      (value as unknown as { data: unknown }).data = null;

      expect(toInlineValueMarker(value)).toBeNull();
    });
  });

  describe('parseInlineValueMarker', () => {
    it.each([
      ['an ordinary value', 'x.png'],
      ['a checkbox marker', '{"type":"checkbox","checked":true}'],
      ['truncated JSON', '{"type":"image","reference":"x.png"'],
      ['an image marker without a reference', '{"type":"image","text":"x"}'],
      [
        'an image marker with an empty reference',
        '{"type":"image","reference":"","text":"x"}',
      ],
      ['an icon marker without a name', '{"type":"icon","text":"x"}'],
      ['a marker without text', '{"type":"icon","name":"lucide-star"}'],
      [
        'a marker whose text is not a string',
        '{"type":"image","reference":"x.png","text":1}',
      ],
    ])('gives null for %s', (_label, value) => {
      expect(parseInlineValueMarker(value)).toBeNull();
    });
  });
});
