import { vi } from 'vitest';
import {
  getBasesPropertyValue,
  getFirstBasesPropertyValue,
  getAllPropertyValueStrings,
} from '../../src/core/property-extraction';
import { App, TFile } from 'obsidian';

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

  describe('getAllPropertyValueStrings', () => {
    let mockApp: App;
    let mockEntry: any;

    beforeEach(() => {
      mockApp = new App();
      mockEntry = {
        getValue: vi.fn(),
      };
    });

    it('should return empty array for empty property string', () => {
      expect(getAllPropertyValueStrings(mockApp, mockEntry, '')).toEqual([]);
    });

    it('should collect string values', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({ data: 'image.png' });

      const result = getAllPropertyValueStrings(mockApp, mockEntry, 'img');
      expect(result).toEqual(['image.png']);
    });

    it('should collect array values', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({
        data: ['img1.png', 'img2.jpg', 'img3.gif'],
      });

      const result = getAllPropertyValueStrings(mockApp, mockEntry, 'images');
      expect(result).toEqual(['img1.png', 'img2.jpg', 'img3.gif']);
    });

    // One setting names one property. A comma can only reach here from a
    // hand-edited file, and the names after the first are ignored rather than
    // resolving as a list the pickers can neither write nor display.
    it('reads the first name only from a comma value', () => {
      mockEntry.getValue = vi
        .fn()
        .mockReturnValueOnce({ data: 'img1.png' })
        .mockReturnValueOnce({ data: 'img2.png' });

      const result = getAllPropertyValueStrings(
        mockApp,
        mockEntry,
        'prop1, prop2'
      );
      expect(result).toEqual(['img1.png']);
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

      const result = getAllPropertyValueStrings(mockApp, mockEntry, 'a, b');
      expect(result).toEqual([]);
    });

    it('should skip null/empty values', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({ data: null });

      const result = getAllPropertyValueStrings(mockApp, mockEntry, 'a');
      expect(result).toEqual([]);
    });

    it('should convert numbers to strings', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({ data: 123 });

      const result = getAllPropertyValueStrings(mockApp, mockEntry, 'num');
      expect(result).toEqual(['123']);
    });

    it('should handle mixed arrays', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({
        data: ['img1.png', 42, 'img2.jpg'],
      });

      const result = getAllPropertyValueStrings(mockApp, mockEntry, 'mixed');
      expect(result).toEqual(['img1.png', '42', 'img2.jpg']);
    });

    it('should not try formula prefix for bare names', () => {
      mockEntry.getValue = vi.fn().mockReturnValue({ icon: 'error' });

      const result = getAllPropertyValueStrings(mockApp, mockEntry, 'img');
      expect(mockEntry.getValue).toHaveBeenCalledWith('img');
      expect(mockEntry.getValue).not.toHaveBeenCalledWith('formula.img');
      expect(result).toEqual([]);
    });
  });
});
