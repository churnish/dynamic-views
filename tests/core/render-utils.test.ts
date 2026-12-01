import {
  formatTimestamp,
  getTimestampIcon,
  isTimestampProperty,
  isBasesDateValue,
  extractTimestamp,
  resolveListSeparator,
  type TimestampFormatSettings,
} from '../../src/core/render-utils';
import type { ResolvedSettings } from '../../src/types';

describe('render-utils', () => {
  describe('formatTimestamp', () => {
    /** Both shortening rules on, as most cases below want — each case overrides what it tests. */
    const makeFormat = (
      overrides: Partial<TimestampFormatSettings> = {}
    ): TimestampFormatSettings => ({
      dateFormat: 'YYYY-MM-DD',
      timeFormat: 'HH:mm',
      dateTimeFormat: 'YYYY-MM-DD, HH:mm',
      shortenRecentTimestamps: true,
      shortenPastTimestamps: true,
      ...overrides,
    });

    it('should format date-only timestamps using date format', () => {
      const timestamp = 1000000;
      const result = formatTimestamp(timestamp, makeFormat(), true, false);
      expect(result).toBe(`${timestamp}-YYYY-MM-DD`);
    });

    it('should format recent styled timestamps as time only when setting enabled', () => {
      const now = Date.now();
      const recentTimestamp = now - 1000; // 1 second ago

      const result = formatTimestamp(
        recentTimestamp,
        makeFormat(),
        false,
        true
      );
      expect(result).toBe(`${recentTimestamp}-HH:mm`);
    });

    it('should format older styled timestamps as date only when setting enabled', () => {
      const now = Date.now();
      const oldTimestamp = now - 86400000 * 2; // 2 days ago

      const result = formatTimestamp(oldTimestamp, makeFormat(), false, true);
      expect(result).toBe(`${oldTimestamp}-YYYY-MM-DD`);
    });

    it('should treat yesterday at 11pm as older (not today), not recent', () => {
      // Even if yesterday 11pm is only 13 hours ago at 10am today,
      // it should be "older" because it's not today's calendar date
      const today = new Date();
      const yesterday = new Date(today);
      yesterday.setDate(yesterday.getDate() - 1);
      yesterday.setHours(23, 0, 0, 0); // 11pm yesterday

      const result = formatTimestamp(
        yesterday.getTime(),
        makeFormat(),
        false,
        true
      );
      expect(result).toBe(`${yesterday.getTime()}-YYYY-MM-DD`);
    });

    it('should treat earlier today as recent (same calendar date)', () => {
      // A timestamp from earlier today should be "recent" (same calendar date)
      const now = new Date();
      const earlierToday = new Date(now);
      earlierToday.setHours(
        Math.max(0, now.getHours() - 1),
        now.getMinutes(),
        0,
        0
      ); // 1 hour ago, same day

      const result = formatTimestamp(
        earlierToday.getTime(),
        makeFormat(),
        false,
        true
      );
      expect(result).toBe(`${earlierToday.getTime()}-HH:mm`);
    });

    it('should format styled timestamps as full datetime when settings disabled', () => {
      const format = makeFormat({
        shortenRecentTimestamps: false,
        shortenPastTimestamps: false,
      });

      const now = Date.now();
      const recentTimestamp = now - 1000;

      const result = formatTimestamp(recentTimestamp, format, false, true);
      expect(result).toBe(`${recentTimestamp}-YYYY-MM-DD, HH:mm`);
    });

    it('should format non-styled timestamps using datetime format', () => {
      const timestamp = 1000000;
      const result = formatTimestamp(timestamp, makeFormat(), false, false);
      expect(result).toBe(`${timestamp}-YYYY-MM-DD, HH:mm`);
    });

    it('should handle zero timestamp with datetime format', () => {
      const result = formatTimestamp(0, makeFormat(), false, false);
      expect(result).toBe('0-YYYY-MM-DD, HH:mm');
    });

    it('should handle NaN timestamp gracefully', () => {
      const result = formatTimestamp(NaN, makeFormat(), false, true);
      // NaN comparisons fail (isToday = false), treated as "older" → date only
      expect(result).toBe('NaN-YYYY-MM-DD');
    });

    it('should treat future timestamp on same calendar day as today', () => {
      const now = new Date();
      const laterToday = new Date(now);
      laterToday.setHours(23, 59, 59, 999);

      const result = formatTimestamp(
        laterToday.getTime(),
        makeFormat(),
        false,
        true
      );
      expect(result).toBe(`${laterToday.getTime()}-HH:mm`);
    });

    it('should show full datetime for future day timestamps', () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(12, 0, 0, 0);

      const result = formatTimestamp(
        tomorrow.getTime(),
        makeFormat(),
        false,
        true
      );
      expect(result).toBe(`${tomorrow.getTime()}-YYYY-MM-DD, HH:mm`);
    });

    it('should show full datetime for older timestamps when past shortening is off', () => {
      const format = makeFormat({ shortenPastTimestamps: false });

      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);

      const result = formatTimestamp(yesterday.getTime(), format, false, true);
      expect(result).toBe(`${yesterday.getTime()}-YYYY-MM-DD, HH:mm`);
    });

    it('should show full datetime for today when recent shortening is off', () => {
      const format = makeFormat({ shortenRecentTimestamps: false });

      const now = Date.now();
      const result = formatTimestamp(now - 1000, format, false, true);
      expect(result).toBe(`${now - 1000}-YYYY-MM-DD, HH:mm`);
    });

    // A cleared format field reads as the locale's own pattern rather than printing nothing
    it.each([
      ['date', 'L', true, false, 1000000],
      ['datetime', 'L LT', false, false, 1000000],
      ['time', 'LT', false, true, Date.now() - 1000],
    ] as const)(
      'should fall back to the locale %s pattern when that format is empty',
      (_label, token, isDateOnly, styled, timestamp) => {
        const format = makeFormat({
          dateFormat: '',
          timeFormat: '',
          dateTimeFormat: '',
        });

        expect(formatTimestamp(timestamp, format, isDateOnly, styled)).toBe(
          `${timestamp}-${token}`
        );
      }
    );
  });

  describe('resolveListSeparator', () => {
    it('returns the setting as written, its spaces kept', () => {
      expect(resolveListSeparator({ listSeparator: ' · ' })).toBe(' · ');
    });

    it('reads an empty setting as a single space', () => {
      expect(resolveListSeparator({ listSeparator: '' })).toBe(' ');
    });
  });

  describe('getTimestampIcon', () => {
    const standardSettings = {
      createdTimeProperty: '',
    } as ResolvedSettings;

    it('should return "calendar" for file.ctime', () => {
      expect(getTimestampIcon('file.ctime', standardSettings)).toBe('calendar');
    });

    it('should return "calendar" for "created time"', () => {
      expect(getTimestampIcon('created time', standardSettings)).toBe(
        'calendar'
      );
    });

    it('should return "calendar" for custom createdTimeProperty', () => {
      const settings = {
        ...standardSettings,
        createdTimeProperty: 'date_created',
      } as ResolvedSettings;
      expect(getTimestampIcon('date_created', settings)).toBe('calendar');
    });

    it('should return "clock" for other properties', () => {
      expect(getTimestampIcon('file.mtime', standardSettings)).toBe('clock');
      expect(getTimestampIcon('modified time', standardSettings)).toBe('clock');
      expect(getTimestampIcon('updated', standardSettings)).toBe('clock');
    });

    it('should return "calendar" for note.-prefixed custom created property', () => {
      const settings = {
        createdTimeProperty: 'ctd',
      } as ResolvedSettings;
      expect(getTimestampIcon('note.ctd', settings)).toBe('calendar');
    });

    it('should return "clock" for note.-prefixed custom modified property', () => {
      const settings = {
        createdTimeProperty: 'ctd',
      } as ResolvedSettings;
      expect(getTimestampIcon('note.upd', settings)).toBe('clock');
    });

    it('should return "calendar" when both property and setting have note. prefix', () => {
      const settings = {
        createdTimeProperty: 'note.created',
      } as ResolvedSettings;
      // Both stripped to "created" via stripNotePrefix
      expect(getTimestampIcon('note.created', settings)).toBe('calendar');
    });
  });

  describe('isTimestampProperty', () => {
    const makeSettings = (
      overrides: Partial<ResolvedSettings> = {}
    ): ResolvedSettings =>
      ({
        matchTimestampToSortOrder: false,
        createdTimeProperty: '',
        modifiedTimeProperty: '',
        ...overrides,
      }) as ResolvedSettings;

    it('should return true for hardcoded names regardless of matchTimestampToSortOrder', () => {
      const settings = makeSettings({ matchTimestampToSortOrder: false });
      expect(isTimestampProperty('file.mtime', settings)).toBe(true);
      expect(isTimestampProperty('file.ctime', settings)).toBe(true);
      expect(isTimestampProperty('modified time', settings)).toBe(true);
      expect(isTimestampProperty('created time', settings)).toBe(true);
    });

    // Match timestamp to sort order governs only the switch to whichever timestamp the view sorts by
    it('should return true for custom names when matchTimestampToSortOrder is OFF', () => {
      const settings = makeSettings({
        matchTimestampToSortOrder: false,
        createdTimeProperty: 'ctd',
        modifiedTimeProperty: 'upd',
      });
      expect(isTimestampProperty('ctd', settings)).toBe(true);
      expect(isTimestampProperty('upd', settings)).toBe(true);
    });

    it('should return true for custom names when matchTimestampToSortOrder is ON', () => {
      const settings = makeSettings({
        matchTimestampToSortOrder: true,
        createdTimeProperty: 'ctd',
        modifiedTimeProperty: 'upd',
      });
      expect(isTimestampProperty('ctd', settings)).toBe(true);
      expect(isTimestampProperty('upd', settings)).toBe(true);
    });

    it('should return true for note.-prefixed custom names when matchTimestampToSortOrder is ON', () => {
      const settings = makeSettings({
        matchTimestampToSortOrder: true,
        createdTimeProperty: 'ctd',
        modifiedTimeProperty: 'upd',
      });
      expect(isTimestampProperty('note.ctd', settings)).toBe(true);
      expect(isTimestampProperty('note.upd', settings)).toBe(true);
    });

    it('should return true when both property and setting have note. prefix', () => {
      const settings = makeSettings({
        matchTimestampToSortOrder: true,
        createdTimeProperty: 'note.created',
        modifiedTimeProperty: 'note.modified',
      });
      // Both stripped to "created"/"modified" via stripNotePrefix
      expect(isTimestampProperty('note.created', settings)).toBe(true);
      expect(isTimestampProperty('note.modified', settings)).toBe(true);
    });

    it('should return false for unrelated properties when matchTimestampToSortOrder is ON', () => {
      const settings = makeSettings({
        matchTimestampToSortOrder: true,
        createdTimeProperty: 'ctd',
        modifiedTimeProperty: 'upd',
      });
      expect(isTimestampProperty('tags', settings)).toBe(false);
      expect(isTimestampProperty('note.tags', settings)).toBe(false);
    });

    // An empty field names the file's own timestamp: never a note property carrying the display name, nor any name that strips to empty
    it("should read an empty Created or Modified time property as the file's own timestamp alone", () => {
      const settings = makeSettings({
        createdTimeProperty: '',
        modifiedTimeProperty: '',
      });
      expect(isTimestampProperty('file.ctime', settings)).toBe(true);
      expect(isTimestampProperty('file.mtime', settings)).toBe(true);
      expect(isTimestampProperty('note.created time', settings)).toBe(false);
      expect(isTimestampProperty('note.', settings)).toBe(false);
      expect(getTimestampIcon('note.', settings)).toBe('clock');
    });
  });

  describe('isBasesDateValue', () => {
    it('should return true for valid DateValue with time:true', () => {
      const value = { date: new Date(), time: true };
      expect(isBasesDateValue(value)).toBe(true);
    });

    it('should return true for valid DateValue with time:false', () => {
      const value = { date: new Date(), time: false };
      expect(isBasesDateValue(value)).toBe(true);
    });

    it('should return false for object missing time property', () => {
      const value = { date: new Date() };
      expect(isBasesDateValue(value)).toBe(false);
    });

    it('should return false for null/undefined/primitives', () => {
      expect(isBasesDateValue(null)).toBe(false);
      expect(isBasesDateValue(undefined)).toBe(false);
      expect(isBasesDateValue('2024-01-01')).toBe(false);
      expect(isBasesDateValue(1704067200000)).toBe(false);
      expect(isBasesDateValue({})).toBe(false);
    });

    it('should return false for invalid Date objects', () => {
      const invalidDate = new Date(NaN);
      const value = { date: invalidDate, time: true };
      expect(isBasesDateValue(value)).toBe(false);
    });
  });

  describe('extractTimestamp', () => {
    it('should extract timestamp from valid DateValue with time:true', () => {
      const date = new Date('2024-01-01T12:00:00Z');
      const value = { date, time: true };

      const result = extractTimestamp(value);

      expect(result).toEqual({
        timestamp: date.getTime(),
        isDateOnly: false,
      });
    });

    it('should extract timestamp from valid DateValue with time:false', () => {
      const date = new Date('2024-01-01');
      const value = { date, time: false };

      const result = extractTimestamp(value);

      expect(result).toEqual({
        timestamp: date.getTime(),
        isDateOnly: true,
      });
    });

    it('should return null for invalid values', () => {
      expect(extractTimestamp(null)).toBeNull();
      expect(extractTimestamp(undefined)).toBeNull();
      expect(extractTimestamp('2024-01-01')).toBeNull();
      expect(extractTimestamp({ date: new Date() })).toBeNull();
    });
  });
});
