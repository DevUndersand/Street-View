import { describe, expect, it } from 'vitest';
import {
  FLOATING_LOCATION,
  LIVE_LOCATION_AFFINITY_THRESHOLD,
  canSeeCharacterLiveLocation,
  charactersAtLocation,
  createEmptyWeeklySchedule,
  normalizeWeeklySchedule,
  resolveCharacterLocation,
  resolveFloatingPlaceId,
  weeklyScheduleFromLegacyEvents,
  type SpecialDayOverride,
} from './schedule';
import { TIME_OF_DAY_IDS } from '@/city/timeOfDay';
import { WEEKDAY_IDS, createCalendarEvent } from './calendar';
import type { GameSave } from '@/repositories/saveRepo';
import { createEmptyBible } from './bible';
import { normalizeRelationshipSetting, type SnapshotCastMember } from '@/wizard/setup';

function defaultRelationshipSetting() {
  return normalizeRelationshipSetting(undefined);
}

function makeMember(overrides: Partial<SnapshotCastMember> = {}): SnapshotCastMember {
  return {
    ...createEmptyBible(),
    name: 'Maya Chen',
    affinity: 0,
    attraction: 0,
    relationships: {},
    protagonistRelationship: defaultRelationshipSetting(),
    homeLocationId: 'home_maya',
    schedule: createEmptyWeeklySchedule(FLOATING_LOCATION),
    calendar: [],
    summary: 'Works at the corner cafe.',
    metProtagonist: true,
    knowsName: true,
    gaveContactInfo: true,
    ...overrides,
  };
}

function makeSave(cast: Record<string, SnapshotCastMember>): GameSave {
  return {
    schemaVersion: 7,
    id: 'save_test',
    title: 'Test Run',
    createdAt: 1,
    updatedAt: 1,
    clock: { day: 1, slot: 'morning' },
    cash: 1000,
    snapshot: {
      saveTitle: 'Test Run',
      startDate: '2026-12-14', // Monday
      tone: 'grounded',
      customTone: '',
      pace: 'measured',
      customPace: '',
      rent: 400,
      startingBalance: 1000,
      city: {
        cityName: 'Lantern City',
        premise: 'A quiet harbor town.',
        styleGuide: 'Warm and grounded.',
        places: [
          {
            id: 'apt',
            name: 'Apartment',
            backdrop: 'apartment',
            icon: 'home',
            color: '#666666',
            summary: 'Your home.',
            description: 'A small apartment.',
            minorCharacters: [],
            home: true,
            discovered: true,
          },
          {
            id: 'home_maya',
            name: "Maya's Loft",
            backdrop: 'apartment',
            icon: 'home',
            color: '#888888',
            summary: 'Maya home.',
            description: 'A sunny loft.',
            minorCharacters: [],
            home: false,
            discovered: false,
          },
          {
            id: 'cafe',
            name: 'Corner Cafe',
            backdrop: 'cafe',
            icon: 'coffee',
            color: '#c98a4a',
            summary: 'Espresso and pastries.',
            description: 'Cozy neighborhood cafe.',
            minorCharacters: [],
            home: false,
            discovered: true,
          },
          {
            id: 'park',
            name: 'Harbor Park',
            backdrop: 'park',
            icon: 'park',
            color: '#4a9e6a',
            summary: 'Green benches by the water.',
            description: 'A quiet waterfront park.',
            minorCharacters: [],
            home: false,
            discovered: true,
          },
        ],
      },
      apartment: {
        name: 'Apartment',
        rent: 400,
        summary: 'Your home.',
        description: 'A small apartment.',
      },
      castIds: Object.keys(cast),
      cast,
      protagonist: {
        name: 'Alex',
        age: 26,
        pronouns: 'they/them',
        bio: '',
        appearance: '',
        accentColor: '#6ea8fe',
        stats: { fitness: 15, appearance: 15, smarts: 15, charm: 15 },
        skills: [],
        calendar: [],
      },
      openingMessages: [],
    },
  } as unknown as GameSave;
}

describe('weekly schedule normalization', () => {
  it('always produces a complete 21-slot schedule defaulting to floating', () => {
    const schedule = normalizeWeeklySchedule({
      monday: {
        morning: { location: 'cafe', activity: 'Shift' },
        evening: 'home',
      },
    }, {
      allowedPlaceIds: ['cafe', 'park', 'home_maya'],
      homeLocationId: 'home_maya',
    });

    let count = 0;
    for (const day of WEEKDAY_IDS) {
      for (const slot of TIME_OF_DAY_IDS) {
        expect(schedule[day][slot]).toBeDefined();
        count += 1;
      }
    }
    expect(count).toBe(21);
    expect(schedule.monday.morning).toEqual({ location: 'cafe', activity: 'Shift' });
    expect(schedule.monday.afternoon).toEqual({ location: 'floating' });
    expect(schedule.monday.evening).toEqual({ location: 'home_maya' });
  });

  it('falls back unknown fixed locations to floating when allowedPlaceIds is supplied', () => {
    const schedule = normalizeWeeklySchedule(
      { tuesday: { afternoon: { location: 'nonexistent' } } },
      { allowedPlaceIds: ['cafe'] },
    );
    expect(schedule.tuesday.afternoon.location).toBe('floating');
  });

  it('converts legacy recurring events into schedule slots', () => {
    const schedule = weeklyScheduleFromLegacyEvents(
      [
        { weekday: 'wednesday', time: 'morning', locationId: 'cafe', title: 'Opening shift' },
        { weekday: 'friday', time: 'evening', locationId: null, title: 'Out somewhere' },
      ],
      { allowedPlaceIds: ['cafe'] },
    );
    expect(schedule.wednesday.morning).toEqual({ location: 'cafe', activity: 'Opening shift' });
    expect(schedule.friday.evening).toEqual({ location: 'floating', activity: 'Out somewhere' });
    expect(schedule.monday.morning.location).toBe('floating');
  });
});

describe('floating resolution', () => {
  it('is deterministic and stable for the same (characterId, date, slot)', () => {
    const candidates = ['cafe', 'park', 'library', 'bar'];
    const first = resolveFloatingPlaceId('maya', '2026-12-14', 'afternoon', candidates);
    const second = resolveFloatingPlaceId('maya', '2026-12-14', 'afternoon', candidates);
    const reversed = resolveFloatingPlaceId('maya', '2026-12-14', 'afternoon', [...candidates].reverse());
    expect(first).toBe(second);
    expect(first).toBe(reversed);
    expect(candidates).toContain(first);
  });

  it('returns null when candidate list is empty', () => {
    expect(resolveFloatingPlaceId('maya', '2026-12-14', 'morning', [])).toBeNull();
  });
});

describe('resolveCharacterLocation 3-layer priority', () => {
  it('resolves fixed schedule slot when no overrides match', () => {
    const schedule = createEmptyWeeklySchedule('floating');
    schedule.monday.morning = { location: 'cafe', activity: 'Work' };
    const save = makeSave({ maya: makeMember({ schedule }) });

    const resolved = resolveCharacterLocation(save, 'maya', '2026-12-14', 'morning');
    expect(resolved.locationId).toBe('cafe');
    expect(resolved.placeName).toBe('Corner Cafe');
    expect(resolved.source).toBe('schedule');
    expect(resolved.activity).toBe('Work');
    expect(resolved.isFloating).toBe(false);
  });

  it('lets a once-off calendar event override both special-day and weekly schedule', () => {
    const schedule = createEmptyWeeklySchedule('floating');
    schedule.monday.morning = { location: 'cafe', activity: 'Work' };
    const event = createCalendarEvent('once', {
      date: '2026-12-14',
      time: 'morning',
      title: 'Coffee walk',
      locationId: 'park',
    });
    const save = makeSave({ maya: makeMember({ schedule, calendar: [event] }) });

    const resolved = resolveCharacterLocation(save, 'maya', '2026-12-14', 'morning', {
      getSpecialDayOverride: () => ({ mode: 'off', location: 'home' }),
    });
    expect(resolved.locationId).toBe('park');
    expect(resolved.source).toBe('calendar');
    expect(resolved.eventTitle).toBe('Coffee walk');
  });

  it('supports Layer 2 special-day override ignore pass-through and off/override modes', () => {
    const schedule = createEmptyWeeklySchedule('floating');
    schedule.monday.morning = { location: 'cafe', activity: 'Work' };
    const save = makeSave({ maya: makeMember({ schedule }) });

    const ignore: SpecialDayOverride = { mode: 'ignore', note: "Doesn't celebrate" };
    const passed = resolveCharacterLocation(save, 'maya', '2026-12-14', 'morning', {
      getSpecialDayOverride: () => ignore,
    });
    expect(passed.locationId).toBe('cafe');
    expect(passed.source).toBe('schedule');
    expect(passed.note).toBe("Doesn't celebrate");

    const dayOff = resolveCharacterLocation(save, 'maya', '2026-12-14', 'morning', {
      getSpecialDayOverride: () => ({ mode: 'off', location: 'home', activity: 'Sleeping in' }),
    });
    expect(dayOff.locationId).toBe('home_maya');
    expect(dayOff.source).toBe('special_day');
    expect(dayOff.activity).toBe('Sleeping in');
  });

  it('resolves Layer 2 overrides automatically from snapshot.city.importantDates and specialDayOverrides', () => {
    const schedule = createEmptyWeeklySchedule('floating');
    schedule.monday.morning = { location: 'cafe', activity: 'Shift' };
    const save = makeSave({ maya: makeMember({ schedule }) });
    save.snapshot.city.importantDates = [
      {
        id: 'lantern_eve',
        kind: 'holiday',
        scale: 'major',
        title: 'Lantern Eve',
        detail: 'Big holiday.',
        month: 12,
        day: 14,
      },
    ];
    save.snapshot.city.specialDayOverrides = {
      lantern_eve: {
        maya: { mode: 'override', location: 'park', activity: 'Hanging lanterns' },
      },
    };
    const resolved = resolveCharacterLocation(save, 'maya', '2026-12-14', 'morning');
    expect(resolved.locationId).toBe('park');
    expect(resolved.source).toBe('special_day');
    expect(resolved.activity).toBe('Hanging lanterns');
  });

  it('excludes private homes from floating candidates', () => {
    const save = makeSave({ maya: makeMember() });
    const resolved = resolveCharacterLocation(save, 'maya', '2026-12-14', 'evening');
    expect(resolved.isFloating).toBe(true);
    expect(['cafe', 'park']).toContain(resolved.locationId);
  });

  it('finds characters at a given location', () => {
    const s1 = createEmptyWeeklySchedule('floating');
    s1.monday.morning = { location: 'cafe' };
    const s2 = createEmptyWeeklySchedule('floating');
    s2.monday.morning = { location: 'park' };
    const save = makeSave({
      maya: makeMember({ schedule: s1 }),
      eli: makeMember({ name: 'Eli', schedule: s2, homeLocationId: null }),
    });
    const atCafe = charactersAtLocation(save, 'cafe', '2026-12-14', 'morning');
    expect(atCafe.map((entry) => entry.characterId)).toEqual(['maya']);
  });
});

describe('canSeeCharacterLiveLocation', () => {
  it('unlocks at affinity >= 30 or Friend/Lover/Family status', () => {
    expect(
      canSeeCharacterLiveLocation({
        affinity: LIVE_LOCATION_AFFINITY_THRESHOLD - 1,
        protagonistRelationship: { ...defaultRelationshipSetting(), status: 'Acquaintance' },
      }),
    ).toBe(false);
    expect(
      canSeeCharacterLiveLocation({
        affinity: LIVE_LOCATION_AFFINITY_THRESHOLD,
        protagonistRelationship: { ...defaultRelationshipSetting(), status: 'Unknown' },
      }),
    ).toBe(true);
    for (const status of ['Friend', 'Lover', 'Family'] as const) {
      expect(
        canSeeCharacterLiveLocation({
          affinity: -10,
          protagonistRelationship: { ...defaultRelationshipSetting(), status },
        }),
      ).toBe(true);
    }
  });
});
