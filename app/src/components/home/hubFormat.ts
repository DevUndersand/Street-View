/**
 * Date, money-adjacent and naming helpers shared by the home hub. All run
 * dates are derived from the save's real start date, so the hub and calendar
 * show real dates (e.g. "17 Dec") rather than "Day N".
 */
import { WEEKDAY_IDS, type WeekdayId } from '@/characters/calendar';
import { TIME_OF_DAY_LABELS, type TimeOfDayId } from '@/city/timeOfDay';
import { normalizeStartDate, parseIsoDate } from '@/wizard/setup';

const DAY_MS = 86_400_000;
const DATE_LOCALE = 'en-GB';
const UTC = 'UTC';

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatDate(date: Date, options: Intl.DateTimeFormatOptions): string {
  return date.toLocaleDateString(DATE_LOCALE, { ...options, timeZone: UTC });
}

/** UTC midnight of the run's Day 1. */
export function startDateAt(startDate: string, now: number = Date.now()): Date {
  const parts = parseIsoDate(normalizeStartDate(startDate, now));
  const date = new Date(Date.UTC(2000, parts ? parts.month - 1 : 0, parts ? parts.day : 1));
  if (parts) date.setUTCFullYear(parts.year);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

/** Timestamp of the given date at UTC midnight. */
export function dayTimestamp(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** UTC date for one 1-based run day (Day 1 = start date). */
export function runDate(startDate: string, day: number, now: number = Date.now()): Date {
  const date = startDateAt(startDate, now);
  const offset = Number.isFinite(day) ? Math.max(0, Math.trunc(day) - 1) : 0;
  date.setUTCDate(date.getUTCDate() + offset);
  return date;
}

/** 1-based run day that falls on a calendar date (0 or negative before Day 1). */
export function dayNumberForDate(startDate: string, date: Date, now: number = Date.now()): number {
  const start = startDateAt(startDate, now);
  return Math.round((dayTimestamp(date) - start.getTime()) / DAY_MS) + 1;
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

/** Stable `YYYY-MM-DD` key for a UTC date. */
export function dateKey(date: Date): string {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** Recurring-calendar weekday id for a UTC date (Monday-first). */
export function weekdayForDate(date: Date): WeekdayId {
  return WEEKDAY_IDS[(date.getUTCDay() + 6) % 7]!;
}

/** "17 Dec" (two-digit day, used for status rows). */
export function formatShortDate(date: Date): string {
  return formatDate(date, { day: '2-digit', month: 'short' });
}

/** Parts for the Kinetic HUD top-left date emblem (e.g. { day: "17", month: "DEC", weekday: "THU" }). */
export function formatEmblemDate(date: Date): { day: string; month: string; weekday: string } {
  return {
    day: pad2(date.getUTCDate()),
    month: formatDate(date, { month: 'short' }).toUpperCase(),
    weekday: formatDate(date, { weekday: 'short' }).toUpperCase(),
  };
}

/** "17 Dec" (used for due dates and notifications). */
export function formatDayDate(date: Date): string {
  return formatDate(date, { day: 'numeric', month: 'short' });
}

/** "Thursday 17 Dec" (phone home widget under the slot title). */
export function formatWeekdayShortDate(date: Date): string {
  return formatDate(date, { weekday: 'long', day: 'numeric', month: 'short' });
}

/** "Thursday 17 December" (calendar agenda label). */
export function formatLongDateNoYear(date: Date): string {
  return formatDate(date, { weekday: 'long', day: 'numeric', month: 'long' });
}

/** "December 2026" (calendar header). */
export function formatMonthYear(date: Date): string {
  return formatDate(date, { month: 'long', year: 'numeric' });
}

/** "December" (calendar day-cell accessible names). */
export function formatMonthName(date: Date): string {
  return formatDate(date, { month: 'long' });
}

export function formatSlot(slot: TimeOfDayId): string {
  return TIME_OF_DAY_LABELS[slot] ?? 'Morning';
}

/** "17 Dec · Morning" for a save clock day and slot. */
export function formatClockShort(startDate: string, day: number, slot: TimeOfDayId): string {
  return `${formatShortDate(runDate(startDate, day))} · ${formatSlot(slot)}`;
}

/** Rent is charged on the Morning of every seventh run day: Day 8, 15, 22... */
export function rentDueDay(clockDay: number): number {
  const day = Number.isFinite(clockDay) ? Math.max(1, Math.trunc(clockDay)) : 1;
  if (day <= 8) return 8;
  return 8 + Math.ceil((day - 8) / 7) * 7;
}

/** Date of the next (or current) rent morning for a save at the given day. */
export function rentDueDate(startDate: string, clockDay: number): Date {
  return runDate(startDate, rentDueDay(clockDay));
}

/** Initials for avatars, e.g. "Mara Voss" -> "MV", "sandy" -> "SA". */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  if (!first) return '?';
  if (parts.length === 1) return first.slice(0, 2).toUpperCase();
  const last = parts[parts.length - 1] ?? first;
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
}
