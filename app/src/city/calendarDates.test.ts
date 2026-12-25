import { describe, expect, it } from 'vitest';
import {
  activeSeasonNote,
  deriveBirthdayDates,
  importantDatesInRange,
  importantDatesOnDate,
  mergeImportantDates,
  nextSeason,
  normalizeCitySeasonNotes,
  normalizeImportantDate,
  normalizeImportantDates,
  parseCharacterBirthday,
  pickSeasonEventSlots,
  seasonForDate,
  seasonForMonth,
  seasonStartDate,
  seasonWindow,
  validateGeneratedLocalEvents,
  type ImportantDate,
} from './calendarDates';

describe('seasons', () => {
  it('maps months and dates to meteorological seasons', () => {
    expect(seasonForMonth(3)).toBe('spring');
    expect(seasonForMonth(5)).toBe('spring');
    expect(seasonForMonth(6)).toBe('summer');
    expect(seasonForMonth(8)).toBe('summer');
    expect(seasonForMonth(9)).toBe('autumn');
    expect(seasonForMonth(11)).toBe('autumn');
    expect(seasonForMonth(12)).toBe('winter');
    expect(seasonForMonth(1)).toBe('winter');
    expect(seasonForMonth(2)).toBe('winter');

    expect(seasonForDate('2026-03-01')).toBe('spring');
    expect(seasonForDate('2026-08-31')).toBe('summer');
    expect(seasonForDate('2026-11-30')).toBe('autumn');
    expect(seasonForDate('2026-12-01')).toBe('winter');
    expect(seasonForDate('2027-02-28')).toBe('winter');
  });

  it('computes season start dates, windows (including leap-year winter), and nextSeason', () => {
    expect(seasonStartDate('spring', 2026)).toBe('2026-03-01');
    expect(seasonStartDate('winter', 2026)).toBe('2026-12-01');

    expect(seasonWindow('spring', 2026)).toEqual({
      season: 'spring',
      year: 2026,
      startDate: '2026-03-01',
      endDate: '2026-05-31',
    });
    expect(seasonWindow('winter', 2026)).toEqual({
      season: 'winter',
      year: 2026,
      startDate: '2026-12-01',
      endDate: '2027-02-28',
    });
    expect(seasonWindow('winter', 2027)).toEqual({
      season: 'winter',
      year: 2027,
      startDate: '2027-12-01',
      endDate: '2028-02-29',
    });

    expect(nextSeason('spring', 2026)).toEqual({ season: 'summer', year: 2026 });
    expect(nextSeason('winter', 2026)).toEqual({ season: 'spring', year: 2027 });
  });

  it('normalizes city season notes and returns only the active season note', () => {
    const notes = normalizeCitySeasonNotes({
      spring: '  Cherry blossoms along the canal. ',
      summer: '   ',
      winter: 'Frost on the harbor stairs.',
      invalid: 'ignored',
    });
    expect(notes).toEqual({
      spring: 'Cherry blossoms along the canal.',
      winter: 'Frost on the harbor stairs.',
    });
    expect(activeSeasonNote(notes, '2026-04-10')).toBe('Cherry blossoms along the canal.');
    expect(activeSeasonNote(notes, '2026-07-10')).toBeUndefined();
    expect(activeSeasonNote(notes, '2027-01-15')).toBe('Frost on the harbor stairs.');
  });
});

describe('important dates & birthdays', () => {
  it('normalizes valid dates and rejects invalid month/day combos', () => {
    const normalized = normalizeImportantDate({
      kind: 'holiday',
      scale: 'major',
      title: 'Lantern Eve',
      detail: 'Glowing lanterns over Lantern City.',
      month: 12,
      day: 24,
    }, 'Lantern City');
    expect(normalized).not.toBeNull();
    expect(normalized?.title).toBe('Lantern Eve');
    expect(normalized?.year).toBeUndefined();
    expect(normalized?.detail).toContain('{{city}}');

    expect(normalizeImportantDate({ title: 'Bad', month: 2, day: 30 })).toBeNull();
    expect(normalizeImportantDate({ title: 'Bad', month: 2, day: 29, year: 2026 })).toBeNull();
    expect(normalizeImportantDate({ title: 'Leap', month: 2, day: 29, year: 2028 })).not.toBeNull();

    const deduped = normalizeImportantDates([
      { id: 'dup', title: 'One', month: 5, day: 1 },
      { id: 'dup', title: 'Two', month: 5, day: 2 },
    ]);
    expect(deduped.map((d) => d.id)).toEqual(['dup', 'dup_2']);
  });

  it('parses common birthday formats and derives birthday entries', () => {
    expect(parseCharacterBirthday('April 14')).toEqual({ month: 4, day: 14 });
    expect(parseCharacterBirthday('14 April')).toEqual({ month: 4, day: 14 });
    expect(parseCharacterBirthday('Apr 14th, 1998')).toEqual({ month: 4, day: 14 });
    expect(parseCharacterBirthday('1998-04-14')).toEqual({ month: 4, day: 14 });
    expect(parseCharacterBirthday('04-14')).toEqual({ month: 4, day: 14 });
    expect(parseCharacterBirthday('14/04')).toEqual({ month: 4, day: 14 });
    expect(parseCharacterBirthday('Feb 29')).toEqual({ month: 2, day: 29 });
    expect(parseCharacterBirthday('Unknown')).toBeNull();

    const derived = deriveBirthdayDates({
      mara: { name: 'Mara Voss', birthday: 'April 14' },
      jin: { name: 'Jin', birthday: '' },
    });
    expect(derived).toHaveLength(1);
    expect(derived[0]).toMatchObject({
      id: 'bday_mara',
      kind: 'birthday',
      characterId: 'mara',
      month: 4,
      day: 14,
    });
  });

  it('matches annual and year-specific dates across a lookahead range', () => {
    const dates: ImportantDate[] = [
      {
        id: 'annual_hol',
        kind: 'holiday',
        scale: 'major',
        title: 'Founders Day',
        detail: 'Big parade.',
        month: 4,
        day: 15,
      },
      {
        id: 'yr_2026_only',
        kind: 'local_event',
        scale: 'medium',
        title: 'One-time Market',
        detail: 'Spring pop-up.',
        month: 4,
        day: 16,
        year: 2026,
      },
      {
        id: 'minor_same_day',
        kind: 'local_event',
        scale: 'minor',
        title: 'Jazz Night',
        detail: 'Small gig.',
        month: 4,
        day: 15,
      },
    ];

    expect(importantDatesOnDate(dates, '2026-04-15').map((d) => d.id)).toEqual([
      'annual_hol',
      'minor_same_day',
    ]);
    expect(importantDatesOnDate(dates, '2026-04-16').map((d) => d.id)).toEqual(['yr_2026_only']);
    expect(importantDatesOnDate(dates, '2027-04-16')).toEqual([]);

    const range = importantDatesInRange(dates, '2026-04-14', '2026-04-17');
    expect(range.map((o) => `${o.date}:${o.entry.id}`)).toEqual([
      '2026-04-15:annual_hol',
      '2026-04-15:minor_same_day',
      '2026-04-16:yr_2026_only',
    ]);

    const merged = mergeImportantDates(dates, {
      mara: { name: 'Mara', birthday: 'April 14' },
    });
    expect(merged.some((d) => d.kind === 'birthday' && d.characterId === 'mara')).toBe(true);
  });
});

describe('seasonal local event generation helpers', () => {
  it('assigns one medium slot per weekend (skipping major holiday weekends) plus minor midweek slots', () => {
    const window = seasonWindow('spring', 2026);
    const existing: ImportantDate[] = [
      {
        id: 'major_1',
        kind: 'holiday',
        scale: 'major',
        title: 'Spring Solstice',
        detail: 'City holiday.',
        month: 3,
        day: 21, // Saturday
      },
    ];

    const slots = pickSeasonEventSlots(window.startDate, window.endDate, existing, {
      minorCount: 4,
      seed: 'test-seed',
    });

    const medium = slots.filter((s) => s.scale === 'medium');
    const minor = slots.filter((s) => s.scale === 'minor');
    expect(medium.length).toBe(4);
    expect(minor.length).toBe(4);
    expect(slots.length).toBe(8);
    expect(medium.every((s) => s.isWeekend)).toBe(true);
    // Weekend containing 2026-03-21 (Fri 20, Sat 21, Sun 22) should be skipped.
    expect(medium.some((s) => s.date >= '2026-03-20' && s.date <= '2026-03-22')).toBe(false);
    expect(minor).toHaveLength(4);
    expect(minor.every((s) => !s.isWeekend)).toBe(true);
  });

  it('validates generated local events against assigned slots and rejects duplicates', () => {
    const slots = [
      { date: '2026-03-07', scale: 'medium' as const, weekday: 'saturday', isWeekend: true },
      { date: '2026-03-11', scale: 'minor' as const, weekday: 'wednesday', isWeekend: false },
    ];
    const ok = validateGeneratedLocalEvents(
      [
        {
          date: '2026-03-07',
          title: 'Canal Book Fair',
          detail: 'Independent stalls in Lantern City.',
          locationId: 'park',
        },
        {
          date: '2026-03-11',
          title: 'Late Vinyl Swap',
          detail: 'Bring a sleeve.',
          locationId: 'unknown_place',
        },
      ],
      slots,
      ['park'],
      'Lantern City',
      ['Old Event'],
    );
    expect(ok.errors).toEqual([]);
    expect(ok.missingDates).toEqual([]);
    expect(ok.events).toHaveLength(2);
    expect(ok.events[0]?.locationId).toBe('park');
    expect(ok.events[0]?.detail).toContain('{{city}}');
    expect(ok.events[1]?.locationId).toBeUndefined();

    const bad = validateGeneratedLocalEvents(
      [{ date: '2026-03-07', title: 'Old Event', detail: 'Dup title.' }],
      slots,
      ['park'],
      'Lantern City',
      ['Old Event'],
    );
    expect(bad.missingDates).toEqual(['2026-03-07', '2026-03-11']);
    expect(bad.errors.length).toBeGreaterThan(0);
  });
});
