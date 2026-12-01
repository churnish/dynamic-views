/**
 * Shared rendering utilities
 * Pure functions used by Bases (DOM) views
 */

import { moment } from 'obsidian';
import type { PluginSettings, ResolvedSettings } from '../types';
import {
  isCreatedTimeProperty,
  isModifiedTimeProperty,
  resolveCreatedTimeProperty,
  resolveModifiedTimeProperty,
} from './property-helpers';

/** The settings a formatted timestamp reads. */
export type TimestampFormatSettings = Pick<
  PluginSettings,
  | 'dateFormat'
  | 'timeFormat'
  | 'dateTimeFormat'
  | 'shortenRecentTimestamps'
  | 'shortenPastTimestamps'
>;

// What an empty format setting reads as: the locale's own date, time, and date + time patterns — the date and date + time ones are what Obsidian's own Bases views print (as of 1.14.3)
const LOCALE_DATE_FORMAT = 'L';
const LOCALE_TIME_FORMAT = 'LT';
const LOCALE_DATETIME_FORMAT = 'L LT';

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
function isTimestampToday(timestamp: number): boolean {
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
  const dateTimeFormat = format.dateTimeFormat || LOCALE_DATETIME_FORMAT;

  // For date-only properties, use date format
  if (isDateOnly) {
    return formatWithMoment(timestamp, dateFormat);
  }

  // For non-styled properties, use full datetime format
  if (!styled) {
    return formatWithMoment(timestamp, dateTimeFormat);
  }

  // Determine whether to show time-only or date-only format
  // Each timestamp evaluated independently based on its own date
  const isToday = isTimestampToday(timestamp);
  const isFuture = timestamp > Date.now();
  const showTimeOnly = isToday && format.shortenRecentTimestamps;
  const showDateOnly = !isToday && !isFuture && format.shortenPastTimestamps;

  if (showTimeOnly) {
    return formatWithMoment(timestamp, format.timeFormat || LOCALE_TIME_FORMAT);
  }
  if (showDateOnly) {
    return formatWithMoment(timestamp, dateFormat);
  }

  // Full datetime for styled
  return formatWithMoment(timestamp, dateTimeFormat);
}

/** The List separator a render prints between list items — in property rows and the subtitle, and in the title and text preview, which join a list into one line of text. An empty field separates items with a single space, so list items never run together. */
export function resolveListSeparator(
  settings: Pick<PluginSettings, 'listSeparator'>
): string {
  return settings.listSeparator || ' ';
}

/**
 * Get timestamp icon name based on property being displayed
 */
export function getTimestampIcon(
  propertyName: string,
  settings: ResolvedSettings
): 'calendar' | 'clock' {
  return isCreatedTimeProperty(
    propertyName,
    resolveCreatedTimeProperty(settings.createdTimeProperty)
  )
    ? 'calendar'
    : 'clock';
}

/**
 * Check if a property is a known or configured timestamp property
 *
 * True for the hardcoded file timestamps, and for the Created and Modified time properties whenever they are set — independent of Match timestamp to sort order, which governs only the switch to whichever timestamp the view sorts by (see resolveSmartTimestampSwap in data-transform.ts).
 */
export function isTimestampProperty(
  propertyName: string,
  settings: ResolvedSettings
): boolean {
  return (
    isCreatedTimeProperty(
      propertyName,
      resolveCreatedTimeProperty(settings.createdTimeProperty)
    ) ||
    isModifiedTimeProperty(
      propertyName,
      resolveModifiedTimeProperty(settings.modifiedTimeProperty)
    )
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
