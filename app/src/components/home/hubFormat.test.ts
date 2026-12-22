import { describe, expect, it } from 'vitest';
import {
  dayNumberForDate,
  formatClockShort,
  formatDayDate,
  formatLongDateNoYear,
  formatMonthYear,
  formatShortDate,
  formatSlot,
  formatWeekdayShortDate,
  initialsOf,
  rentDueDate,
  rentDueDay,
  runDate,
} from './hubFormat';

describe('hubFormat', () => {
  it('derives real dates from the run start date', () => {
    expect(formatShortDate(runDate('2026-12-17', 1))).toBe('17 Dec');
    expect(formatShortDate(runDate('2026-12-17', 8))).toBe('24 Dec');
    expect(formatDayDate(runDate('2026-12-30', 3))).toBe('1 Jan');
    expect(formatWeekdayShortDate(runDate('2026-12-17', 1))).toBe('Thursday 17 Dec');
    expect(formatLongDateNoYear(runDate('2026-12-17', 2))).toBe('Friday 18 December');
    expect(formatMonthYear(runDate('2026-12-17', 1))).toBe('December 2026');
    expect(formatClockShort('2026-12-17', 1, 'morning')).toBe('17 Dec · Morning');
    expect(formatSlot('evening')).toBe('Evening');
    expect(dayNumberForDate('2026-12-17', runDate('2026-12-17', 8))).toBe(8);
    expect(dayNumberForDate('2026-12-17', runDate('2026-12-17', 1))).toBe(1);
  });

  it('computes rent mornings on every seventh run day starting at Day 8', () => {
    expect(rentDueDay(1)).toBe(8);
    expect(rentDueDay(8)).toBe(8);
    expect(rentDueDay(9)).toBe(15);
    expect(rentDueDay(15)).toBe(15);
    expect(rentDueDay(16)).toBe(22);
    expect(formatDayDate(rentDueDate('2026-12-17', 1))).toBe('24 Dec');
    expect(formatDayDate(rentDueDate('2026-12-17', 16))).toBe('7 Jan');
  });

  it('builds short avatar initials', () => {
    expect(initialsOf('Mara Voss')).toBe('MV');
    expect(initialsOf('sandy')).toBe('SA');
    expect(initialsOf('  ')).toBe('?');
  });
});
