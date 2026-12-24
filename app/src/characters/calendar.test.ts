import { describe, expect, it } from 'vitest';
import {
  CALENDAR_LIMITS,
  PROTAGONIST_CALENDAR_OWNER,
  WEEKDAY_IDS,
  WEEKDAY_LABELS,
  calendarDateDiff,
  calendarDateWeekday,
  calendarEqual,
  calendarFromLegacySchedule,
  createCalendarEvent,
  createCalendarEventId,
  isOnceEventDone,
  nextFreeOnceSlot,
  nextFreeRecurringSlot,
  normalizeCalendar,
  normalizeCalendarDate,
  reconcileCalendarMap,
  replaceCalendarForOwner,
  shiftCalendarDate,
  validateCalendar,
  type CharacterCalendarEvent,
  type OnceCalendarEvent,
} from './calendar';

describe('character calendar model', () => {
  it('defines weekdays in Monday-first order with labels', () => {
    expect(WEEKDAY_IDS).toEqual([
      'monday',
      'tuesday',
      'wednesday',
      'thursday',
      'friday',
      'saturday',
      'sunday',
    ]);
    expect(WEEKDAY_IDS.map((day) => WEEKDAY_LABELS[day])).toEqual([
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
      'Sunday',
    ]);
  });

  it('normalizes, shifts and derives weekdays for YYYY-MM-DD calendar dates', () => {
    expect(normalizeCalendarDate('2026-12-17')).toBe('2026-12-17');
    expect(normalizeCalendarDate('2026-02-30')).toBeNull();
    expect(normalizeCalendarDate('17 Dec 2026')).toBeNull();
    expect(shiftCalendarDate('2026-12-17', 2)).toBe('2026-12-19');
    expect(shiftCalendarDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(calendarDateWeekday('2026-12-17')).toBe('thursday');
    expect(calendarDateDiff('2026-12-17', '2026-12-20')).toBe(3);
  });

  it('creates unique recurring and once-off ids', () => {
    expect(createCalendarEventId('recurring', { weekday: 'monday', time: 'morning' })).toBe(
      'ce_recurring_monday_morning',
    );
    expect(
      createCalendarEventId('recurring', { weekday: 'monday', time: 'morning' }, [
        'ce_recurring_monday_morning',
      ]),
    ).toBe('ce_recurring_monday_morning_2');
    expect(createCalendarEventId('once', { date: '2026-12-19', time: 'evening' })).toBe(
      'ce_once_2026-12-19_evening',
    );
  });

  it('finds the first free recurring and once-off date/time slots', () => {
    expect(nextFreeRecurringSlot([])).toEqual({ weekday: 'monday', time: 'morning' });
    expect(
      nextFreeRecurringSlot([
        createCalendarEvent('recurring', { weekday: 'monday', time: 'morning' }),
      ]),
    ).toEqual({ weekday: 'monday', time: 'afternoon' });
    expect(
      nextFreeOnceSlot(
        [createCalendarEvent('once', { date: '2026-12-17', time: 'morning' })],
        undefined,
        '2026-12-17',
      ),
    ).toEqual({ date: '2026-12-17', time: 'afternoon' });
  });

  it('creates blank recurring and once-off events with kind-specific fields', () => {
    const recurring = createCalendarEvent('recurring', {
      weekday: 'friday',
      time: 'evening',
      taken: ['ce_recurring_friday_evening'],
    });
    expect(recurring).toEqual({
      id: 'ce_recurring_friday_evening_2',
      kind: 'recurring',
      weekday: 'friday',
      time: 'evening',
      title: '',
      detail: '',
      attendees: [],
      locationId: null,
      newLocation: true,
    });

    const once = createCalendarEvent('once', {
      date: '2026-12-20',
      time: 'afternoon',
      title: 'Dentist',
      detail: 'Check-up',
      summary: '',
      attendees: ['maya_chen'],
      locationId: 'corner_cafe',
      taken: [],
    });
    expect(once).toEqual({
      id: 'ce_once_2026-12-20_afternoon',
      kind: 'once',
      date: '2026-12-20',
      time: 'afternoon',
      title: 'Dentist',
      detail: 'Check-up',
      summary: '',
      attendees: ['maya_chen'],
      locationId: 'corner_cafe',
      newLocation: false,
    });
    expect('summary' in recurring).toBe(false);
  });

  it('normalises both kinds: tags city names, clamps text, keeps summaries, caps and dedupes ids', () => {
    const normalized = normalizeCalendar([
      {
        kind: 'recurring',
        weekday: 'MONDAY',
        time: 'morning',
        title: '  Shift at the Lantern City diner  ',
        detail: '  Regulars from Lantern City stop by.  ',
        attendees: ['cast:maya_chen', 'maya_chen', ''],
        locationId: 'corner_cafe',
      },
      {
        kind: 'once',
        date: '2026-12-19',
        time: 'evening',
        title: 'Dinner in Lantern City',
        detail: '  Meet at the Lantern City harbor.  ',
        summary: '  A quiet dinner in Lantern City; talked until late.  ',
        attendees: ['protagonist'],
        extra: 'ignored',
      },
      { kind: 'sometimes', time: 'morning', title: 'Nope' },
      { kind: 'once', date: '2026-12-18', time: 'morning', title: '', detail: '' },
      { kind: 'recurring', weekday: 'monday', time: 'morning', title: 'Two', detail: '' },
    ]);
    expect(normalized).toEqual([
      {
        id: 'ce_recurring_monday_morning',
        kind: 'recurring',
        weekday: 'monday',
        time: 'morning',
        title: 'Shift at the {{city}} diner',
        detail: 'Regulars from {{city}} stop by.',
        attendees: ['maya_chen'],
        locationId: 'corner_cafe',
        newLocation: false,
      },
      {
        id: 'ce_once_2026-12-19_evening',
        kind: 'once',
        date: '2026-12-19',
        time: 'evening',
        title: 'Dinner in {{city}}',
        detail: 'Meet at the {{city}} harbor.',
        summary: 'A quiet dinner in {{city}}; talked until late.',
        attendees: ['protagonist'],
        locationId: null,
        newLocation: true,
      },
      {
        id: 'ce_recurring_monday_morning_2',
        kind: 'recurring',
        weekday: 'monday',
        time: 'morning',
        title: 'Two',
        detail: '',
        attendees: [],
        locationId: null,
        newLocation: true,
      },
    ]);

    const long = normalizeCalendar([
      {
        kind: 'once',
        date: '2026-12-17',
        time: 'evening',
        title: `${'T'.repeat(CALENDAR_LIMITS.title + 20)} in Harbor City`,
        detail: `${'D'.repeat(CALENDAR_LIMITS.detail + 20)} in Harbor City`,
        summary: `${'S'.repeat(CALENDAR_LIMITS.summary + 20)} in Harbor City`,
      },
    ]);
    expect(long[0]!.title).toHaveLength(CALENDAR_LIMITS.title);
    expect(long[0]!.detail).toHaveLength(CALENDAR_LIMITS.detail);
    expect(long[0]!.kind === 'once' && long[0]!.summary).toHaveLength(CALENDAR_LIMITS.summary);
    expect(long[0]!.title).not.toContain('Harbor City');

    const many = Array.from({ length: CALENDAR_LIMITS.maxEntries + 5 }, (_, index) => ({
      kind: 'recurring',
      weekday: 'monday',
      time: 'morning',
      title: `Event ${index}`,
    }));
    expect(normalizeCalendar(many)).toHaveLength(CALENDAR_LIMITS.maxEntries);
    expect(normalizeCalendar('nope')).toEqual([]);
    expect(normalizeCalendar(undefined)).toEqual([]);
  });

  it('migrates legacy numeric-day once events to dates and filters self attendees', () => {
    const migrated = normalizeCalendar(
      [
        {
          id: 'legacy_once',
          kind: 'once',
          day: 3,
          time: 'evening',
          title: 'Dinner',
          attendees: ['maya_chen', 'protagonist'],
        },
        {
          id: 'legacy_recurring',
          kind: 'recurring',
          weekday: 'monday',
          time: 'morning',
          title: 'Shift',
        },
      ],
      { ownerId: 'protagonist', startDate: '2026-12-17' },
    );
    expect(migrated[0]).toMatchObject({
      id: 'legacy_once',
      kind: 'once',
      date: '2026-12-19',
      attendees: ['maya_chen'],
    });
    expect(migrated[1]).toMatchObject({ attendees: [] });
  });

  it('migrates legacy schedules into recurring calendar events', () => {
    expect(
      calendarFromLegacySchedule([
        { id: 'se_monday_morning', day: 'monday', time: 'morning', title: 'Shift', detail: 'A' },
        { id: 'se_friday_evening', day: 'friday', time: 'evening', title: 'Gig', detail: '' },
      ]),
    ).toEqual([
      {
        id: 'se_monday_morning',
        kind: 'recurring',
        weekday: 'monday',
        time: 'morning',
        title: 'Shift',
        detail: 'A',
        attendees: [],
        locationId: null,
        newLocation: true,
      },
      {
        id: 'se_friday_evening',
        kind: 'recurring',
        weekday: 'friday',
        time: 'evening',
        title: 'Gig',
        detail: '',
        attendees: [],
        locationId: null,
        newLocation: true,
      },
    ]);
    expect(calendarFromLegacySchedule('nope')).toEqual([]);
  });

  it('validates titles, limits, slots and once-off dates/summaries', () => {
    const blank = createCalendarEvent('recurring');
    expect(validateCalendar([blank])).toEqual([{ title: 'Title is required.' }]);

    expect(
      validateCalendar([
        createCalendarEvent('recurring', {
          title: 'X'.repeat(CALENDAR_LIMITS.title + 1),
          detail: 'Y'.repeat(CALENDAR_LIMITS.detail + 1),
        }),
      ]),
    ).toEqual([
      {
        title: `Title can be at most ${CALENDAR_LIMITS.title} characters.`,
        detail: `Detail can be at most ${CALENDAR_LIMITS.detail} characters.`,
      },
    ]);

    const duplicateRecurring = validateCalendar([
      createCalendarEvent('recurring', { weekday: 'monday', time: 'morning', title: 'One' }),
      createCalendarEvent('recurring', { weekday: 'monday', time: 'morning', title: 'Two' }),
    ]);
    expect(duplicateRecurring[0]).toEqual({
      slot: 'Another event is already scheduled at this day and time.',
    });
    expect(duplicateRecurring[1]).toEqual({
      slot: 'Another event is already scheduled at this day and time.',
    });

    const duplicateOnce = validateCalendar([
      createCalendarEvent('once', { date: '2026-12-18', time: 'evening', title: 'One' }),
      createCalendarEvent('once', { date: '2026-12-18', time: 'evening', title: 'Two' }),
    ]);
    expect(duplicateOnce[0]).toEqual({
      slot: 'Another event is already scheduled at this day and time.',
    });
    expect(duplicateOnce[1]).toEqual({
      slot: 'Another event is already scheduled at this day and time.',
    });

    const invalid = validateCalendar([
      {
        id: 'x',
        kind: 'once',
        date: 'not-a-date',
        time: 'brunch' as never,
        title: 'Odd',
        detail: '',
        summary: 's'.repeat(CALENDAR_LIMITS.summary + 1),
        attendees: [],
      },
      {
        id: 'y',
        kind: 'recurring',
        weekday: 'funday' as never,
        time: 'morning',
        title: 'Odd',
        detail: '',
        attendees: [],
      },
    ]);
    expect(invalid[0]).toMatchObject({
      date: 'Choose a valid date.',
      time: 'Choose a valid time.',
      summary: `Summary can be at most ${CALENDAR_LIMITS.summary} characters.`,
    });
    expect(invalid[1]!.weekday).toBe('Choose a valid weekday.');
  });

  it('treats a once-off event as done when it has a summary', () => {
    const once = createCalendarEvent('once', { title: 'Dentist' }) as OnceCalendarEvent;
    expect(isOnceEventDone(once)).toBe(false);
    expect(isOnceEventDone({ ...once, summary: 'All clear.' })).toBe(true);
    expect(isOnceEventDone(createCalendarEvent('recurring', { title: 'Shift' }))).toBe(false);
  });

  it('compares calendars by kind, slot, text, attendees and once-off summary', () => {
    const base: CharacterCalendarEvent[] = [
      createCalendarEvent('recurring', {
        weekday: 'monday',
        time: 'morning',
        title: ' Shift ',
        detail: 'A.',
        attendees: ['maya_chen'],
      }),
      createCalendarEvent('once', {
        date: '2026-12-18',
        time: 'evening',
        title: 'Dinner',
        detail: 'B.',
        summary: 'Good.',
      }),
    ];
    expect(calendarEqual(base, base)).toBe(true);
    expect(calendarEqual(base, [{ ...base[0]!, title: 'Shift', detail: 'A.' }, base[1]!])).toBe(
      true,
    );
    expect(
      calendarEqual(base, [
        {
          ...(base[0] as Extract<CharacterCalendarEvent, { kind: 'recurring' }>),
          weekday: 'tuesday',
        },
        base[1]!,
      ]),
    ).toBe(false);
    expect(
      calendarEqual(base, [
        {
          ...(base[0] as Extract<CharacterCalendarEvent, { kind: 'recurring' }>),
          attendees: [],
        },
        base[1]!,
      ]),
    ).toBe(false);
    expect(
      calendarEqual(base, [
        base[0]!,
        { ...(base[1] as Extract<CharacterCalendarEvent, { kind: 'once' }>), summary: 'Better.' },
      ]),
    ).toBe(false);
    expect(calendarEqual(base, [])).toBe(false);
  });

  it('mirrors events to all attendee calendars and updates/removes copies with the owner edit', () => {
    const owners = [PROTAGONIST_CALENDAR_OWNER, 'maya_chen', 'theo_park'];
    const synced = reconcileCalendarMap(
      {
        [PROTAGONIST_CALENDAR_OWNER]: [
          {
            id: 'ce_once_2026-12-19_evening',
            kind: 'once',
            date: '2026-12-19',
            time: 'evening',
            title: 'Dinner',
            detail: 'At the cafe.',
            summary: '',
            attendees: ['maya_chen', 'theo_park'],
            locationId: 'corner_cafe',
            newLocation: false,
          },
        ],
        maya_chen: [],
        theo_park: [],
      },
      owners,
      '2026-12-17',
    );
    expect(synced.maya_chen).toHaveLength(1);
    expect(synced.maya_chen![0]).toMatchObject({
      id: 'ce_once_2026-12-19_evening',
      title: 'Dinner',
      attendees: ['protagonist', 'theo_park'],
    });
    expect(synced.theo_park![0]).toMatchObject({
      id: 'ce_once_2026-12-19_evening',
      attendees: ['maya_chen', 'protagonist'],
    });

    // Removing Theo from the event removes his copy; changing the title updates both remaining copies.
    const edited = replaceCalendarForOwner(
      synced,
      PROTAGONIST_CALENDAR_OWNER,
      [
        {
          ...synced[PROTAGONIST_CALENDAR_OWNER]![0]!,
          title: 'Late dinner',
          attendees: ['maya_chen'],
        },
      ],
      owners,
      '2026-12-17',
    );
    expect(edited.theo_park).toEqual([]);
    expect(edited.maya_chen![0]).toMatchObject({
      title: 'Late dinner',
      attendees: ['protagonist'],
    });

    // Editing from an attendee's calendar updates the other participants too.
    const fromMaya = replaceCalendarForOwner(
      edited,
      'maya_chen',
      [{ ...edited.maya_chen![0]!, title: 'Dinner with Wren', attendees: ['protagonist'] }],
      owners,
      '2026-12-17',
    );
    expect(fromMaya[PROTAGONIST_CALENDAR_OWNER]![0]).toMatchObject({
      title: 'Dinner with Wren',
      attendees: ['maya_chen'],
    });
  });
});
