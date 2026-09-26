/**
 * Shared rendering utilities
 * Pure functions used by Bases (DOM) views
 */

import { moment } from 'obsidian';
import type { PluginSettings, ResolvedSettings } from '../types';
import { isSameProperty } from './property-display';

/** The settings a formatted timestamp reads. */
export type TimestampFormatSettings = Pick<
  PluginSettings,
  | 'dateFormat'
  | 'timeFormat'
  | 'datetimeFormat'
  | 'timestampRecentShort'
  | 'timestampPastShort'
>;

// What an empty format setting reads as: the locale's own date, time, and date + time patterns.
const LOCALE_DATE_FORMAT = 'L';
const LOCALE_TIME_FORMAT = 'LT';
const LOCALE_DATETIME_FORMAT = 'L, LT';

/**
 * The one shape of moment used here.
 *
 * Obsidian re-exports moment's types from the `moment` package, which reaches
 * this plugin only as a transitive dependency of `obsidian`. Tooling that lints
 * the source without installing dependencies — the Obsidian review bot does —
 * cannot resolve them, so `moment` degrades to `any` and every call through it
 * reads as an unsafe call, member access and return. Declaring the shape keeps
 * the boundary typed in either environment, and confines the cast to one place.
 */
type MomentFormatter = { format: (format: string) => string };

function formatWithMoment(timestamp: number, format: string): string {
  return (moment as unknown as (input: number) => MomentFormatter)(
    timestamp
  ).format(format);
}

/**
 * Interface for Bases date values
 * Bases API returns objects with a date property
 */
interface DateValue {
  date: Date;
  time?: boolean; // true for datetime, false for date-only
  icon?: string; // 'lucide-clock' for datetime, 'lucide-calendar' for date
}

/**
 * Check if a timestamp is from today
 */
export function isTimestampToday(timestamp: number): boolean {
  const timestampDate = new Date(timestamp);
  const todayDate = new Date();
  return (
    timestampDate.getFullYear() === todayDate.getFullYear() &&
    timestampDate.getMonth() === todayDate.getMonth() &&
    timestampDate.getDate() === todayDate.getDate()
  );
}

/**
 * Format timestamp using moment.js with the formats from the plugin settings
 * @param timestamp - The timestamp to format
 * @param format - The date, time and shortening settings the timestamp prints with
 * @param isDateOnly - If true, always use date-only format (for date-type properties)
 * @param styled - If true, apply recent/older abbreviation rules
 */
export function formatTimestamp(
  timestamp: number,
  format: TimestampFormatSettings,
  isDateOnly: boolean = false,
  styled: boolean = false
): string {
  const dateFormat = format.dateFormat || LOCALE_DATE_FORMAT;
  const datetimeFormat = format.datetimeFormat || LOCALE_DATETIME_FORMAT;

  // For date-only properties, use date format
  if (isDateOnly) {
    return formatWithMoment(timestamp, dateFormat);
  }

  // For non-styled properties, use full datetime format
  if (!styled) {
    return formatWithMoment(timestamp, datetimeFormat);
  }

  // Determine whether to show time-only or date-only format
  // Each timestamp evaluated independently based on its own date
  const isToday = isTimestampToday(timestamp);
  const isFuture = timestamp > Date.now();
  const showTimeOnly = isToday && format.timestampRecentShort;
  const showDateOnly = !isToday && !isFuture && format.timestampPastShort;

  if (showTimeOnly) {
    return formatWithMoment(timestamp, format.timeFormat || LOCALE_TIME_FORMAT);
  }
  if (showDateOnly) {
    return formatWithMoment(timestamp, dateFormat);
  }

  // Full datetime for styled
  return formatWithMoment(timestamp, datetimeFormat);
}

/**
 * Split a formatted date into value runs and separator runs
 * Value runs are letter/number sequences; every other run is a separator.
 */
export function splitDateSegments(
  formatted: string
): Array<{ text: string; isSeparator: boolean }> {
  const segments: Array<{ text: string; isSeparator: boolean }> = [];
  // Native dims by field structure instead, so two cases diverge: a moment literal word (`[at]`)
  // stays undimmed here, and CJK date units (年 月 日) are letters, so they stay undimmed too
  const valueRun = /[\p{L}\p{N}]+/gu;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = valueRun.exec(formatted)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        text: formatted.slice(lastIndex, match.index),
        isSeparator: true,
      });
    }
    segments.push({ text: match[0], isSeparator: false });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < formatted.length) {
    segments.push({ text: formatted.slice(lastIndex), isSeparator: true });
  }

  return segments;
}

/**
 * Get timestamp icon name based on property being displayed
 */
export function getTimestampIcon(
  propertyName: string,
  settings: ResolvedSettings
): 'calendar' | 'clock' {
  if (
    propertyName === 'file.ctime' ||
    propertyName === 'created time' ||
    (settings.createdTimeProperty &&
      isSameProperty(propertyName, settings.createdTimeProperty))
  ) {
    return 'calendar';
  }

  return 'clock';
}

/**
 * Check if a property is a known or configured timestamp property
 *
 * True for the hardcoded file timestamps, and for the Created and Modified time properties whenever they are set — independent of Smart timestamp, which governs only the switch to whichever timestamp the view sorts by (see resolveSmartTimestampSwap in data-transform.ts).
 */
export function isTimestampProperty(
  propertyName: string,
  settings: ResolvedSettings
): boolean {
  if (
    propertyName === 'file.mtime' ||
    propertyName === 'file.ctime' ||
    propertyName === 'modified time' ||
    propertyName === 'created time'
  ) {
    return true;
  }
  return (
    isSameProperty(propertyName, settings.createdTimeProperty) ||
    isSameProperty(propertyName, settings.modifiedTimeProperty)
  );
}

/**
 * Check if a value is a Bases date value ({date: Date, time: boolean})
 */
export function isBasesDateValue(value: unknown): value is DateValue {
  return (
    value !== null &&
    typeof value === 'object' &&
    'date' in value &&
    value.date instanceof Date &&
    !isNaN(value.date.getTime()) &&
    'time' in value &&
    typeof (value as DateValue).time === 'boolean'
  );
}

/**
 * Extract timestamp from Bases date value
 */
export function extractTimestamp(
  value: unknown
): { timestamp: number; isDateOnly: boolean } | null {
  if (isBasesDateValue(value)) {
    return {
      timestamp: value.date.getTime(),
      isDateOnly: value.time === false,
    };
  }

  return null;
}
