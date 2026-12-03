import { vi } from 'vitest';
import {
  getBasesPropertyValue,
  getFirstBasesPropertyValue,
  getAllPropertyValues,
} from '../../src/core/property-extraction';
import {
  App,
  HTMLValue,
  IconValue,
  ImageValue,
  LinkValue,
  StringValue,
  TFile,
  UrlValue,
} from 'obsidian';
import {
  PlaceholderUrlValue,
  placeholderAddress,
  placeholderList,
} from '../helpers/url-values';

describe('property-extraction', () => {
  describe('getBasesPropertyValue', () => {
    let mockApp: App;
    let mockEntry: any;

    beforeEach(() => {
      mockApp = new App();
      mockEntry = {
        getValue: vi.fn(),
      };
    });

    it('should not try formula prefix for bare names', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({ icon: 'error' });

      const result = getBasesPropertyValue(mockApp, mockEntry, 'customProp');
      expect(mockEntry.getValue).toHaveBeenCalledWith('customProp');
      expect(mockEntry.getValue).not.toHaveBeenCalledWith('formula.customProp');
      expect(result).toBeNull();
    });

    it('should return null when getValue throws', () => {
      mockEntry.getValue = vi.fn(() => {
        throw new Error('null property data');
      });

      expect(getBasesPropertyValue(mockApp, mockEntry, 'prop')).toBeNull();
    });

    it('should return file-typed value carrying the file on .file', () => {
      const file = new TFile();
      file.path = 'Notes/Test.md';
      file.basename = 'Test';
      const fileValue = { icon: 'file', app: mockApp, file };
      mockEntry.getValue = vi.fn().mockReturnValue(fileValue);

      const result = getBasesPropertyValue(mockApp, mockEntry, 'formula.file');
      expect(result).toBe(fileValue);
    });

    it('should not treat a non-TFile .file value as a file-typed value', () => {
      mockEntry.getValue = vi
        .fn()
        .mockReturnValue({ icon: 'file', file: { path: 'Notes/Test.md' } });

      const result = getBasesPropertyValue(mockApp, mockEntry, 'formula.file');
      expect(result).toBeNull();
    });
  });

  describe('getFirstBasesPropertyValue', () => {
    let mockApp: App;
    let mockEntry: any;

    beforeEach(() => {
      mockApp = new App();
      mockEntry = {
        getValue: vi.fn(),
      };
    });

    it('should return null for an empty name list', () => {
      expect(getFirstBasesPropertyValue(mockApp, mockEntry, [])).toBeNull();
      expect(mockEntry.getValue).not.toHaveBeenCalled();
    });

    it('should return first property with valid value', () => {
      mockEntry.getValue = vi
        .fn()
        .mockReturnValueOnce(null) // First property doesn't exist
        .mockReturnValueOnce({ data: 'test value' }); // Second property exists

      const result = getFirstBasesPropertyValue(mockApp, mockEntry, [
        'prop1',
        'prop2',
      ]);
      expect(result).toEqual({ data: 'test value' });
    });

    it('should walk every name in order', () => {
      mockEntry.getValue = vi
        .fn()
        .mockReturnValueOnce(null)
        .mockReturnValueOnce(null)
        .mockReturnValueOnce({ data: 'third value' });

      const result = getFirstBasesPropertyValue(mockApp, mockEntry, [
        'a',
        'b',
        'c',
      ]);
      expect(result).toEqual({ data: 'third value' });
      expect(
        mockEntry.getValue.mock.calls.map((call: unknown[]) => call[0])
      ).toEqual(['a', 'b', 'c']);
    });

    it('should return null when no properties have values', () => {
      mockEntry.getValue = vi.fn().mockReturnValue(null);

      const result = getFirstBasesPropertyValue(mockApp, mockEntry, [
        'prop1',
        'prop2',
        'prop3',
      ]);
      expect(result).toBeNull();
    });

    // A throw costs that one name, never the rest of the list
    it('should move on to the next name when getValue throws', () => {
      mockEntry.getValue = vi
        .fn()
        .mockImplementationOnce(() => {
          throw new Error('null property data');
        })
        .mockReturnValueOnce({ data: 'second value' });

      const result = getFirstBasesPropertyValue(mockApp, mockEntry, [
        'broken',
        'fine',
      ]);
      expect(result).toEqual({ data: 'second value' });
    });
  });

  describe('getBasesPropertyValue date validation', () => {
    let mockApp: App;
    let mockEntry: any;

    beforeEach(() => {
      mockApp = new App();
      mockEntry = {
        getValue: vi.fn(),
        file: { path: 'test.md' },
      };
    });

    it('should accept valid date object with Date instance', () => {
      const validDate = new Date('2024-01-01');
      mockEntry.getValue = vi.fn().mockReturnValue({
        icon: 'calendar',
        date: validDate,
        time: null,
      });

      const result = getBasesPropertyValue(mockApp, mockEntry, 'dateProp');
      expect(result).toEqual({ icon: 'calendar', date: validDate, time: null });
    });

    it('should reject malformed date object with string date', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({
        icon: 'calendar',
        date: '2024-01-01', // String, not Date
        time: null,
      });

      // Should fall through to other checks, not return malformed value
      const result = getBasesPropertyValue(mockApp, mockEntry, 'dateProp');
      expect(result).not.toEqual(
        expect.objectContaining({ date: '2024-01-01' })
      );
    });

    it('should reject date object with invalid Date (NaN)', () => {
      const invalidDate = new Date('invalid');
      mockEntry.getValue = vi.fn().mockReturnValue({
        icon: 'calendar',
        date: invalidDate,
        time: null,
      });

      const result = getBasesPropertyValue(mockApp, mockEntry, 'dateProp');
      // Invalid date should not be returned as valid date value
      expect(result).not.toEqual(
        expect.objectContaining({ date: invalidDate })
      );
    });
  });

  describe('getAllPropertyValues', () => {
    let mockApp: App;
    let mockEntry: any;

    /** The date settings the reader prints dates with; the shared moment mock prints `<timestamp>-<format>`. */
    const dateFormat = {
      dateFormat: 'YYYY-MM-DD',
      timeFormat: 'HH:mm',
      dateTimeFormat: 'YYYY-MM-DD HH:mm',
      shortenRecentTimestamps: true,
      shortenPastTimestamps: true,
    };

    const read = (propertyString: string) =>
      getAllPropertyValues(mockApp, mockEntry, propertyString, dateFormat);

    const plain = (...texts: string[]) =>
      texts.map((text) => ({ text, type: null }));

    beforeEach(() => {
      mockApp = new App();
      mockEntry = {
        getValue: vi.fn(),
      };
    });

    it('should return empty array for empty property string', () => {
      expect(read('')).toEqual([]);
    });

    it('should collect string values', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({ data: 'image.png' });

      expect(read('img')).toEqual(plain('image.png'));
    });

    it('should collect array values', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({
        data: ['img1.png', 'img2.jpg', 'img3.gif'],
      });

      expect(read('images')).toEqual(plain('img1.png', 'img2.jpg', 'img3.gif'));
    });

    // One setting names one property. A comma can only reach here from a
    // hand-edited file, and the names after the first are ignored rather than
    // resolving as a list the pickers can neither write nor display.
    it('reads the first name only from a comma value', () => {
      mockEntry.getValue = vi
        .fn()
        .mockReturnValueOnce({ data: 'img1.png' })
        .mockReturnValueOnce({ data: 'img2.png' });

      expect(read('prop1, prop2')).toEqual(plain('img1.png'));
      expect(mockEntry.getValue).toHaveBeenCalledTimes(1);
      expect(mockEntry.getValue).toHaveBeenCalledWith('prop1');
    });

    // No fall-through: an empty first name is the answer, not a reason to try
    // the next one.
    it('returns nothing when the first name is empty', () => {
      mockEntry.getValue = vi
        .fn()
        .mockReturnValueOnce({ data: '' })
        .mockReturnValueOnce({ data: 'valid.png' });

      expect(read('a, b')).toEqual([]);
    });

    it('should skip null/empty values', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({ data: null });

      expect(read('a')).toEqual([]);
    });

    it('should convert numbers to strings', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({ data: 123 });

      expect(read('num')).toEqual(plain('123'));
    });

    it('should handle mixed arrays', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({
        data: ['img1.png', 42, 'img2.jpg'],
      });

      expect(read('mixed')).toEqual(plain('img1.png', '42', 'img2.jpg'));
    });

    it('skips whitespace-only items', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({
        data: ['  ', 'a.png', new StringValue(' ')],
      });

      expect(read('list')).toEqual(plain('a.png'));
    });

    it('should not try formula prefix for bare names', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({ icon: 'error' });

      const result = read('img');
      expect(mockEntry.getValue).toHaveBeenCalledWith('img');
      expect(mockEntry.getValue).not.toHaveBeenCalledWith('formula.img');
      expect(result).toEqual([]);
    });

    // A note's list holds raw strings, with no function behind them
    it('reads a note list of raw strings as plain values', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({
        data: ['wheat', '[[cover.png]]'],
      });

      expect(read('note.list')).toEqual(plain('wheat', '[[cover.png]]'));
    });

    // A formula's list holds Value objects, which the string reader dropped
    it('reads a formula list of Value objects with their functions', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({
        data: [
          new IconValue('wheat'),
          new ImageValue('a.png'),
          new HTMLValue('<b>x</b>'),
          new StringValue('red'),
          { data: 5 },
        ],
      });

      expect(read('formula.list')).toEqual([
        { text: 'wheat', type: 'icon' },
        { text: 'a.png', type: 'image' },
        { text: '<b>x</b>', type: 'html' },
        { text: 'red', type: null },
        { text: '5', type: null },
      ]);
    });

    it.each([
      [new IconValue('wheat'), 'wheat', 'icon'],
      [new ImageValue('a.png'), 'a.png', 'image'],
      [new HTMLValue('<b>x</b>'), '<b>x</b>', 'html'],
      [new LinkValue('cover.png'), 'cover.png', 'link'],
      [new UrlValue('https://example.com/a'), 'https://example.com/a', 'link'],
      [new StringValue('red'), 'red', null],
    ])(
      'reads a top-level %o with its text and function',
      (value, text, type) => {
        mockEntry.getValue = vi.fn().mockReturnValue(value);

        expect(read('formula.value')).toEqual([{ text, type }]);
      }
    );

    // A wikilink value holds its link text before any alias as written; the path is what the metadata cache links
    it.each([
      ['x.png\\', 'x.png'],
      ['x.png#h', 'x.png'],
      ['x.png\\#h', 'x.png\\'],
      ['x.png\\\\', 'x.png\\'],
    ])('reads a wikilink value holding %s as the path %s', (data, text) => {
      mockEntry.getValue = vi.fn().mockReturnValue(new LinkValue(data));

      expect(read('note.cover')).toEqual([{ text, type: 'link' }]);
    });

    it('reads a wikilink value in a formula list as its path', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({
        data: [new LinkValue('a.png\\'), new UrlValue('https://a.b/c.png#f')],
      });

      expect(read('formula.list')).toEqual([
        { text: 'a.png', type: 'link' },
        { text: 'https://a.b/c.png#f', type: 'link' },
      ]);
    });

    // Frontmatter Markdown Links leaves a placeholder on data and puts the real address on the value's drawing
    it('reads a URL value as the address it draws', () => {
      mockEntry.getValue = vi
        .fn()
        .mockReturnValue(
          new PlaceholderUrlValue(
            placeholderAddress(1),
            'https://obsidian.md/images/banner.png',
            'Banner'
          )
        );

      expect(read('note.cover')).toEqual([
        { text: 'https://obsidian.md/images/banner.png', type: 'link' },
      ]);
    });

    it('reads each raw placeholder in a note list as the address its value draws', () => {
      mockEntry.getValue = vi.fn().mockReturnValue(
        placeholderList([
          { url: 'https://a.b/1.png', caption: 'One' },
          { url: 'https://a.b/2.png', caption: 'Two' },
        ])
      );

      expect(read('note.covers')).toEqual(
        plain('https://a.b/1.png', 'https://a.b/2.png')
      );
    });

    it('reads a date in the date settings', () => {
      const date = new Date(2026, 10, 27);
      mockEntry.getValue = vi.fn().mockReturnValue({ date, time: false });

      expect(read('note.due')).toEqual(plain(`${date.getTime()}-YYYY-MM-DD`));
    });

    it('reads a datetime in full, never shortened', () => {
      const date = new Date(2026, 10, 27, 9, 30);
      mockEntry.getValue = vi.fn().mockReturnValue({ date, time: true });

      expect(read('note.due')).toEqual(
        plain(`${date.getTime()}-YYYY-MM-DD HH:mm`)
      );
    });

    it('reads dates inside a list', () => {
      const date = new Date(2026, 10, 27);
      mockEntry.getValue = vi.fn().mockReturnValue({
        data: [{ date, time: false }, 'a.png'],
      });

      expect(read('formula.dates')).toEqual(
        plain(`${date.getTime()}-YYYY-MM-DD`, 'a.png')
      );
    });

    it('returns nothing when getValue throws', () => {
      mockEntry.getValue = vi.fn(() => {
        throw new Error('internal data is null');
      });

      expect(read('img')).toEqual([]);
    });
  });
});
