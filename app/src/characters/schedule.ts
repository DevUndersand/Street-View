/**
 * Character Weekly Schedule & Deterministic Presence Resolution.
 *
 * Each character has a 21-slot weekly schedule (7 weekdays × 3 time slots).
 * Every slot holds either a fixed `placeId` or `'floating'` (deterministic
 * roaming across non-home run places, stable for the entire `(char, date, slot)`).
 *
 * Presence resolves in 3 layers:
 *   1. Personal Plan — `once` calendar event on `(date, slot)`.
 *   2. Special-Day Override — Phase 2 hook (`ignore | off | override`); returns
 *      `null` in Phase 1.
 *   3. Default Routine — Weekly schedule slot (fixed `placeId` or `'floating'`).
 *
 * The full 21-slot grid is never shown in the in-game UI; players only see a
 * character's live location once unlocked by relationship affinity or status.
 */
import {
  WEEKDAY_IDS,
  calendarDateWeekday,
  isWeekdayId,
  normalizeCalendarDate,
  shiftCalendarDate,
  type OnceCalendarEvent,
  type WeekdayId,
} from '@/characters/calendar';
import { importantDatesOnDate } from '@/city/calendarDates';
import { resolveCityTag, tagCityName } from '@/city/cityTag';
import { TIME_OF_DAY_IDS, isTimeOfDayId, type TimeOfDayId } from '@/city/timeOfDay';
import type { GameSave } from '@/repositories/saveRepo';
import type { RelationshipStatus, SnapshotCastMember } from '@/wizard/setup';

export const FLOATING_LOCATION = 'floating' as const;
export const SCHEDULE_ACTIVITY_MAX = 80;

/** Default unlock rule (plan Default 1): affinity >= 30 or Friend/Lover/Family. */
export const LIVE_LOCATION_AFFINITY_THRESHOLD = 30;
export const LIVE_LOCATION_UNLOCK_STATUSES: readonly RelationshipStatus[] = [
  'Friend',
  'Lover',
  'Family',
];

export interface ScheduleSlotValue {
  /** Existing run `placeId`, or `'floating'` for deterministic roaming. */
  location: string;
  /** Optional short label describing what the character normally does here. */
  activity?: string;
}

export type WeeklySchedule = Record<WeekdayId, Record<TimeOfDayId, ScheduleSlotValue>>;

/**
 * Layer 2 spec — Special-Day Override (Phase 1 hook → Phase 2 logic).
 * `ignore` passes straight through to Layer 3 without duplicating slot data.
 */
export type SpecialDayOverride =
  | { mode: 'ignore'; note?: string }
  | { mode: 'off'; location: 'home' | 'floating'; activity?: string; note?: string }
  | { mode: 'override'; location: string | 'floating'; activity?: string; note?: string };

export type LocationSource = 'calendar' | 'special_day' | 'schedule' | 'floating';

export interface ResolvedCharacterLocation {
  locationId: string | null;
  placeName: string | null;
  source: LocationSource;
  activity?: string;
  eventTitle?: string;
  isFloating: boolean;
  note?: string;
}

export interface NormalizeScheduleOptions {
  /** Known run place ids; unknown fixed locations fall back to `'floating'`. */
  allowedPlaceIds?: ReadonlySet<string> | readonly string[];
  /** Character's home place id (resolves `'home'` shorthand). */
  homeLocationId?: string | null;
}

export interface ResolveLocationOptions {
  /** Optional Layer 2 override provider (Phase 2 plugs in holidays/local events). */
  getSpecialDayOverride?: (
    save: GameSave,
    characterId: string,
    date: string,
    slot: TimeOfDayId,
  ) => SpecialDayOverride | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanActivity(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = tagCityName(raw.replace(/\s+/g, ' ').trim()).slice(0, SCHEDULE_ACTIVITY_MAX);
  return cleaned || undefined;
}

function toPlaceIdSet(
  allowed: ReadonlySet<string> | readonly string[] | undefined,
): ReadonlySet<string> | null {
  if (!allowed) return null;
  return allowed instanceof Set ? allowed : new Set(allowed);
}

/** Build a complete 21-slot weekly schedule defaulting every slot to `defaultLocation`. */
export function createEmptyWeeklySchedule(
  defaultLocation: string = FLOATING_LOCATION,
): WeeklySchedule {
  const loc = defaultLocation.trim() || FLOATING_LOCATION;
  const out = {} as WeeklySchedule;
  for (const weekday of WEEKDAY_IDS) {
    const daySlots = {} as Record<TimeOfDayId, ScheduleSlotValue>;
    for (const time of TIME_OF_DAY_IDS) {
      daySlots[time] = { location: loc };
    }
    out[weekday] = daySlots;
  }
  return out;
}

/** Normalize a single schedule slot (accepts string shorthand or `{ location, activity? }`). */
export function normalizeScheduleSlot(
  raw: unknown,
  options: NormalizeScheduleOptions = {},
): ScheduleSlotValue {
  const allowed = toPlaceIdSet(options.allowedPlaceIds);
  const homeId =
    typeof options.homeLocationId === 'string' && options.homeLocationId.trim()
      ? options.homeLocationId.trim()
      : null;

  let rawLocation: unknown = FLOATING_LOCATION;
  let activity: string | undefined;

  if (typeof raw === 'string') {
    rawLocation = raw;
  } else if (isRecord(raw)) {
    rawLocation = raw.location ?? raw.locationId ?? FLOATING_LOCATION;
    activity = cleanActivity(raw.activity);
  }

  let location =
    typeof rawLocation === 'string' ? rawLocation.trim().replace(/^place:/, '') : FLOATING_LOCATION;
  if (!location || location === FLOATING_LOCATION) {
    location = FLOATING_LOCATION;
  } else if (location === 'home') {
    location = homeId ?? FLOATING_LOCATION;
  } else if (allowed && !allowed.has(location)) {
    location = FLOATING_LOCATION;
  }

  return activity ? { location, activity } : { location };
}

/**
 * Normalize a raw weekly schedule into a complete 21-slot `WeeklySchedule`.
 * Missing weekdays/slots default to `'floating'`.
 */
export function normalizeWeeklySchedule(
  raw: unknown,
  options: NormalizeScheduleOptions = {},
): WeeklySchedule {
  const schedule = createEmptyWeeklySchedule(FLOATING_LOCATION);
  if (!isRecord(raw)) return schedule;
  for (const weekday of WEEKDAY_IDS) {
    const rawDay = raw[weekday];
    if (!isRecord(rawDay)) continue;
    for (const time of TIME_OF_DAY_IDS) {
      if (rawDay[time] === undefined) continue;
      schedule[weekday][time] = normalizeScheduleSlot(rawDay[time], options);
    }
  }
  return schedule;
}

/**
 * Convert legacy recurring calendar events (or v1 weekly schedule arrays) into
 * a complete 21-slot `WeeklySchedule`. Slots not covered stay `'floating'`.
 */
export function weeklyScheduleFromLegacyEvents(
  rawEvents: unknown,
  options: NormalizeScheduleOptions = {},
): WeeklySchedule {
  const schedule = createEmptyWeeklySchedule(FLOATING_LOCATION);
  if (!Array.isArray(rawEvents)) return schedule;
  for (const item of rawEvents) {
    if (!isRecord(item)) continue;
    const weekday = item.weekday ?? item.day;
    const time = item.time;
    if (!isWeekdayId(weekday) || !isTimeOfDayId(time)) continue;
    const location = item.locationId ?? item.location ?? FLOATING_LOCATION;
    const activity = cleanActivity(item.title ?? item.activity);
    schedule[weekday][time] = normalizeScheduleSlot({ location, activity }, options);
  }
  return schedule;
}

/** Clone a `WeeklySchedule` deeply. */
export function cloneWeeklySchedule(schedule: WeeklySchedule): WeeklySchedule {
  return normalizeWeeklySchedule(schedule);
}

/** FNV-1a 32-bit hash for deterministic, slot-stable floating placement. */
function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Deterministically pick one valid run place id for `(characterId, date, slot)`.
 * Returns `null` when `candidatePlaceIds` is empty.
 */
export function resolveFloatingPlaceId(
  characterId: string,
  date: string,
  slot: TimeOfDayId,
  candidatePlaceIds: readonly string[],
): string | null {
  if (candidatePlaceIds.length === 0) return null;
  const sorted = [...new Set(candidatePlaceIds)].sort();
  const normalizedDate = normalizeCalendarDate(date) ?? date;
  const hash = hashString(`${characterId}|${normalizedDate}|${slot}`);
  return sorted[hash % sorted.length] ?? null;
}

/** Collect public/roamable place ids for floating resolution (excludes private homes). */
export function floatingCandidatePlaceIds(save: GameSave): string[] {
  const places = save.snapshot.city.places ?? [];
  const privateHomeIds = new Set<string>();
  for (const member of Object.values(save.snapshot.cast ?? {})) {
    if (member.homeLocationId) privateHomeIds.add(member.homeLocationId);
  }
  const publicPlaces = places
    .filter((place) => !place.home && !privateHomeIds.has(place.id))
    .map((place) => place.id);
  if (publicPlaces.length > 0) return publicPlaces;
  return places.map((place) => place.id);
}

/**
 * Layer 2 resolver for Special-Day Overrides (Phase 2).
 * Looks up `save.snapshot.city.specialDayOverrides[importantDateId][characterId]`
 * for any important date occurring on `date`, prioritizing higher-scale dates
 * (since `importantDatesOnDate` sorts major -> medium -> minor).
 */
export function resolveSpecialDayOverride(
  save: GameSave,
  characterId: string,
  date: string,
  _slot: TimeOfDayId,
): SpecialDayOverride | null {
  const overridesByDate = save.snapshot.city.specialDayOverrides;
  const cityDates = save.snapshot.city.importantDates;
  if (!overridesByDate || !cityDates || cityDates.length === 0) return null;
  const matches = importantDatesOnDate(cityDates, date);
  for (const entry of matches) {
    const byChar = overridesByDate[entry.id];
    if (!byChar) continue;
    const override = byChar[characterId];
    if (override) return override;
  }
  return null;
}

function placeNameOf(save: GameSave, locationId: string | null): string | null {
  if (!locationId) return null;
  const place = save.snapshot.city.places.find((candidate) => candidate.id === locationId);
  if (!place) return locationId;
  return resolveCityTag(place.name.trim() || place.id, save.snapshot.city.cityName);
}

/** Compute the `YYYY-MM-DD` date string for a 1-based run day. */
export function dateForRunDay(startDate: string, day: number): string {
  return shiftCalendarDate(startDate, Math.max(0, Math.trunc(day) - 1));
}

function resolveFloatingResult(
  save: GameSave,
  characterId: string,
  date: string,
  slot: TimeOfDayId,
  activity?: string,
  note?: string,
  source: LocationSource = 'floating',
): ResolvedCharacterLocation {
  const locationId = resolveFloatingPlaceId(
    characterId,
    date,
    slot,
    floatingCandidatePlaceIds(save),
  );
  return {
    locationId,
    placeName: placeNameOf(save, locationId),
    source,
    ...(activity ? { activity } : null),
    isFloating: true,
    ...(note ? { note } : null),
  };
}

/**
 * 3-layer deterministic presence resolver:
 *   1. `once` calendar event on `(date, slot)`
 *   2. Special-day override (`ignore` passes through to Layer 3)
 *   3. Weekly schedule slot (fixed `placeId` or deterministic `'floating'`)
 */
export function resolveCharacterLocation(
  save: GameSave,
  characterId: string,
  date: string,
  slot: TimeOfDayId,
  options: ResolveLocationOptions = {},
): ResolvedCharacterLocation {
  const member = save.snapshot.cast[characterId];
  const normalizedDate = normalizeCalendarDate(date) ?? dateForRunDay(save.snapshot.startDate, save.clock.day);
  if (!member) {
    return {
      locationId: null,
      placeName: null,
      source: 'floating',
      isFloating: true,
    };
  }

  // Layer 1: Personal plan (`once` calendar event).
  const calendarEvent = (member.calendar ?? []).find(
    (entry: OnceCalendarEvent) =>
      entry.kind === 'once' && entry.date === normalizedDate && entry.time === slot,
  );
  if (calendarEvent) {
    const locationId = calendarEvent.locationId ?? null;
    const cityName = save.snapshot.city.cityName;
    return {
      locationId,
      placeName:
        locationId === null
          ? 'New location'
          : placeNameOf(save, locationId),
      source: 'calendar',
      eventTitle: resolveCityTag(calendarEvent.title, cityName),
      isFloating: false,
    };
  }

  // Layer 2: Special-day override (Phase 1 hook returns null).
  const override =
    options.getSpecialDayOverride?.(save, characterId, normalizedDate, slot) ??
    resolveSpecialDayOverride(save, characterId, normalizedDate, slot);
  let passThroughNote: string | undefined;
  if (override) {
    if (override.mode === 'ignore') {
      passThroughNote = override.note;
    } else if (override.mode === 'off') {
      if (override.location === 'home' && member.homeLocationId) {
        return {
          locationId: member.homeLocationId,
          placeName: placeNameOf(save, member.homeLocationId),
          source: 'special_day',
          ...(override.activity ? { activity: override.activity } : null),
          isFloating: false,
          ...(override.note ? { note: override.note } : null),
        };
      }
      return resolveFloatingResult(
        save,
        characterId,
        normalizedDate,
        slot,
        override.activity,
        override.note,
        'special_day',
      );
    } else {
      if (override.location === FLOATING_LOCATION) {
        return resolveFloatingResult(
          save,
          characterId,
          normalizedDate,
          slot,
          override.activity,
          override.note,
          'special_day',
        );
      }
      return {
        locationId: override.location,
        placeName: placeNameOf(save, override.location),
        source: 'special_day',
        ...(override.activity ? { activity: override.activity } : null),
        isFloating: false,
        ...(override.note ? { note: override.note } : null),
      };
    }
  }

  // Layer 3: Default weekly schedule slot.
  const weekday = calendarDateWeekday(normalizedDate);
  const scheduleSlot = member.schedule?.[weekday]?.[slot] ?? { location: FLOATING_LOCATION };
  if (!scheduleSlot.location || scheduleSlot.location === FLOATING_LOCATION) {
    return resolveFloatingResult(
      save,
      characterId,
      normalizedDate,
      slot,
      scheduleSlot.activity,
      passThroughNote,
      'floating',
    );
  }
  const fixedPlace = save.snapshot.city.places.find(
    (candidate) => candidate.id === scheduleSlot.location,
  );
  if (!fixedPlace) {
    return resolveFloatingResult(
      save,
      characterId,
      normalizedDate,
      slot,
      scheduleSlot.activity,
      passThroughNote,
      'floating',
    );
  }
  return {
    locationId: fixedPlace.id,
    placeName: resolveCityTag(fixedPlace.name.trim() || fixedPlace.id, save.snapshot.city.cityName),
    source: 'schedule',
    ...(scheduleSlot.activity ? { activity: scheduleSlot.activity } : null),
    isFloating: false,
    ...(passThroughNote ? { note: passThroughNote } : null),
  };
}

/**
 * List all cast members whose resolved location matches `locationId` for the
 * given `(date, slot)`.
 */
export function charactersAtLocation(
  save: GameSave,
  locationId: string,
  date: string,
  slot: TimeOfDayId,
  options: ResolveLocationOptions = {},
): { characterId: string; member: SnapshotCastMember; resolved: ResolvedCharacterLocation }[] {
  const out: {
    characterId: string;
    member: SnapshotCastMember;
    resolved: ResolvedCharacterLocation;
  }[] = [];
  for (const id of save.snapshot.castIds) {
    const member = save.snapshot.cast[id];
    if (!member) continue;
    const resolved = resolveCharacterLocation(save, id, date, slot, options);
    if (resolved.locationId === locationId) {
      out.push({ characterId: id, member, resolved });
    }
  }
  return out;
}

/**
 * Relationship gate for live location visibility (plan Default 1):
 * unlocked when `affinity >= 30` or relationship status is Friend / Lover / Family.
 */
export function canSeeCharacterLiveLocation(
  member: Pick<SnapshotCastMember, 'affinity' | 'protagonistRelationship'>,
): boolean {
  if (member.affinity >= LIVE_LOCATION_AFFINITY_THRESHOLD) return true;
  return LIVE_LOCATION_UNLOCK_STATUSES.includes(member.protagonistRelationship.status);
}

/** Human-readable place name for a resolved live location. */
export function formatCharacterLocationLabel(
  save: GameSave,
  resolved: ResolvedCharacterLocation,
): string {
  if (resolved.placeName) return resolved.placeName;
  if (resolved.locationId) return placeNameOf(save, resolved.locationId) ?? 'Out in the city';
  return 'Out in the city';
}
