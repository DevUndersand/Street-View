/**
 * Character Calendar - per-character events that make up a character's life.
 *
 * Every calendar event is either:
 * - `recurring`: part of the character's weekly rhythm (weekday + time slot),
 *   such as work shifts, regular hangouts or hobbies; or
 * - `once`: a specific one-off plan/appointment on a 1-based run day + time.
 *   Once-off events carry a `summary` of what happened; it stays empty until
 *   the event is done and is filled in afterwards.
 *
 * Calendars live on each character in the save cast (and on the protagonist
 * for the player's own calendar). They are not part of the shared character
 * library/bible.
 */
import { tagCityName } from '@/city/cityTag';
import { TIME_OF_DAY_IDS, isTimeOfDayId, type TimeOfDayId } from '@/city/timeOfDay';

export const WEEKDAY_IDS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const;
export type WeekdayId = (typeof WEEKDAY_IDS)[number];

export const WEEKDAY_LABELS: Record<WeekdayId, string> = {
  monday: 'Monday',
  tuesday: 'Tuesday',
  wednesday: 'Wednesday',
  thursday: 'Thursday',
  friday: 'Friday',
  saturday: 'Saturday',
  sunday: 'Sunday',
};

export function isWeekdayId(value: unknown): value is WeekdayId {
  return typeof value === 'string' && (WEEKDAY_IDS as readonly string[]).includes(value);
}

export const CALENDAR_LIMITS = {
  title: 80,
  detail: 160,
  /** Maximum length of the "what happened" summary on a once-off event. */
  summary: 500,
  /** Most events one character's calendar may hold. */
  maxEntries: 24,
  /** Most events the Generate pass asks for / accepts for one character. */
  generatedMax: 6,
  /** Prompt guidance: a light calendar. */
  suggestedMin: 2,
  suggestedMax: 5,
  /** Most other people one event may list as attendees. */
  maxAttendees: 20,
  /** Generated once-off plans are confined to the opening week (start date + 6 days). */
  generatedOnceSpanDays: 7,
} as const;

export type CalendarEventKind = 'once' | 'recurring';

/** Calendar owners and attendees use `'protagonist'` or a raw cast id. */
export const PROTAGONIST_CALENDAR_OWNER = 'protagonist';

export interface CalendarLocationFields {
  /** Existing run place id for this event, or null when flagged as a new location. */
  locationId?: string | null;
  /** True when the event's location is not one of the run's existing places. */
  newLocation?: boolean;
}

export interface CalendarAttendeeFields {
  /** Other people (besides the calendar owner) who will be there. */
  attendees: string[];
}

export interface RecurringCalendarEvent extends CalendarLocationFields, CalendarAttendeeFields {
  id: string;
  kind: 'recurring';
  /** Repeats every week on this weekday. */
  weekday: WeekdayId;
  time: TimeOfDayId;
  title: string;
  detail: string;
}

export interface OnceCalendarEvent extends CalendarLocationFields, CalendarAttendeeFields {
  id: string;
  kind: 'once';
  /** Calendar date in `YYYY-MM-DD` format. */
  date: string;
  time: TimeOfDayId;
  title: string;
  detail: string;
  /** Summary of what happened once the event is done; empty until then. */
  summary: string;
}

export type CharacterCalendarEvent = RecurringCalendarEvent | OnceCalendarEvent;

export interface CalendarEntryErrors {
  kind?: string;
  weekday?: string;
  date?: string;
  time?: string;
  title?: string;
  detail?: string;
  summary?: string;
  location?: string;
  /** Another event already occupies the same slot. */
  slot?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clean(value: string, max: number): string {
  return tagCityName(value.replace(/\s+/g, ' ').trim()).slice(0, max);
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Validate and normalize a `YYYY-MM-DD` calendar date, or return null. */
export function normalizeCalendarDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = ISO_DATE_RE.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return trimmed;
}

/** Add whole days to a `YYYY-MM-DD` calendar date. */
export function shiftCalendarDate(date: string, days: number): string {
  const normalized = normalizeCalendarDate(date) ?? '1970-01-01';
  const match = ISO_DATE_RE.exec(normalized)!;
  const value = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + Math.trunc(days)),
  );
  const y = value.getUTCFullYear();
  const m = String(value.getUTCMonth() + 1).padStart(2, '0');
  const d = String(value.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Monday-first weekday id for a `YYYY-MM-DD` calendar date. */
export function calendarDateWeekday(date: string): WeekdayId {
  const normalized = normalizeCalendarDate(date) ?? '1970-01-01';
  const match = ISO_DATE_RE.exec(normalized)!;
  const value = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return WEEKDAY_IDS[(value.getUTCDay() + 6) % 7]!;
}

/** Number of days from one `YYYY-MM-DD` date to another (end - start). */
export function calendarDateDiff(startDate: string, endDate: string): number | null {
  const start = normalizeCalendarDate(startDate);
  const end = normalizeCalendarDate(endDate);
  if (!start || !end) return null;
  const s = ISO_DATE_RE.exec(start)!;
  const e = ISO_DATE_RE.exec(end)!;
  const startMs = Date.UTC(Number(s[1]), Number(s[2]) - 1, Number(s[3]));
  const endMs = Date.UTC(Number(e[1]), Number(e[2]) - 1, Number(e[3]));
  return Math.round((endMs - startMs) / 86_400_000);
}

function normalizeAttendees(
  raw: unknown,
  ownerId?: string,
  allowedAttendees?: readonly string[],
): string[] {
  if (!Array.isArray(raw)) return [];
  const allowed = allowedAttendees ? new Set(allowedAttendees) : null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    let id = item.trim();
    if (!id) continue;
    if (id.startsWith('cast:')) id = id.slice('cast:'.length);
    if (!id || id === ownerId) continue;
    if (allowed && !allowed.has(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= CALENDAR_LIMITS.maxAttendees) break;
  }
  return out.sort();
}

function isValidOnceDate(value: unknown): value is string {
  return normalizeCalendarDate(value) !== null;
}

/** Stable id for one calendar event, unique within one character's calendar. */
export function createCalendarEventId(
  kind: CalendarEventKind,
  slot: { weekday?: WeekdayId; date?: string; time: TimeOfDayId },
  taken: Iterable<string> = [],
): string {
  const used = new Set(taken);
  const base =
    kind === 'recurring'
      ? `ce_recurring_${slot.weekday ?? 'monday'}_${slot.time}`
      : `ce_once_${normalizeCalendarDate(slot.date) ?? '1970-01-01'}_${slot.time}`;
  let id = base;
  let counter = 2;
  while (used.has(id)) id = `${base}_${counter++}`;
  return id;
}

/**
 * First recurring weekday/time slot not already occupied (for new rows).
 * With a preferred time, keeps that time and finds a free weekday first.
 */
export function nextFreeRecurringSlot(
  entries: readonly CharacterCalendarEvent[],
  preferredTime?: TimeOfDayId,
): {
  weekday: WeekdayId;
  time: TimeOfDayId;
} {
  const taken = new Set(
    entries
      .filter((entry): entry is RecurringCalendarEvent => entry.kind === 'recurring')
      .map((entry) => `${entry.weekday}:${entry.time}`),
  );
  if (preferredTime && isTimeOfDayId(preferredTime)) {
    for (const weekday of WEEKDAY_IDS) {
      if (!taken.has(`${weekday}:${preferredTime}`)) {
        return { weekday, time: preferredTime };
      }
    }
  }
  for (const weekday of WEEKDAY_IDS) {
    for (const time of TIME_OF_DAY_IDS) {
      if (!taken.has(`${weekday}:${time}`)) return { weekday, time };
    }
  }
  return { weekday: 'monday', time: 'morning' };
}

/**
 * First once-off date/time slot not already occupied (for new rows), searching
 * from the given start date across the next seven days. With a preferred time,
 * keeps that time and finds a free date first.
 */
export function nextFreeOnceSlot(
  entries: readonly CharacterCalendarEvent[],
  preferredTime?: TimeOfDayId,
  startDate: string = '1970-01-01',
): {
  date: string;
  time: TimeOfDayId;
} {
  const start = normalizeCalendarDate(startDate) ?? '1970-01-01';
  const taken = new Set(
    entries
      .filter((entry): entry is OnceCalendarEvent => entry.kind === 'once')
      .map((entry) => `${entry.date}:${entry.time}`),
  );
  const dates = Array.from({ length: CALENDAR_LIMITS.generatedOnceSpanDays }, (_, offset) =>
    shiftCalendarDate(start, offset),
  );
  if (preferredTime && isTimeOfDayId(preferredTime)) {
    for (const date of dates) {
      if (!taken.has(`${date}:${preferredTime}`)) {
        return { date, time: preferredTime };
      }
    }
  }
  for (const date of dates) {
    for (const time of TIME_OF_DAY_IDS) {
      if (!taken.has(`${date}:${time}`)) return { date, time };
    }
  }
  return { date: start, time: 'morning' };
}

export interface CreateCalendarEventOptions {
  weekday?: WeekdayId;
  date?: string;
  time?: TimeOfDayId;
  title?: string;
  detail?: string;
  summary?: string;
  locationId?: string | null;
  newLocation?: boolean;
  attendees?: readonly string[];
  taken?: Iterable<string>;
}

function normalizeLocationId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 64);
  return trimmed || null;
}

function locationFields(locationId: string | null): CalendarLocationFields {
  return { locationId, newLocation: locationId === null };
}

/** Make one blank calendar event (used by editors when adding a row/switching kind). */
export function createCalendarEvent(
  kind: CalendarEventKind,
  options: CreateCalendarEventOptions = {},
): CharacterCalendarEvent {
  const taken = options.taken ?? [];
  const time = isTimeOfDayId(options.time) ? options.time : 'morning';
  const locationId = normalizeLocationId(options.locationId);
  const attendees = normalizeAttendees(options.attendees);
  if (kind === 'once') {
    const date = isValidOnceDate(options.date) ? options.date : '1970-01-01';
    return {
      id: createCalendarEventId('once', { date, time }, taken),
      kind: 'once',
      date,
      time,
      title: options.title ?? '',
      detail: options.detail ?? '',
      summary: options.summary ?? '',
      attendees,
      ...locationFields(locationId),
    };
  }
  const weekday = isWeekdayId(options.weekday) ? options.weekday : 'monday';
  return {
    id: createCalendarEventId('recurring', { weekday, time }, taken),
    kind: 'recurring',
    weekday,
    time,
    title: options.title ?? '',
    detail: options.detail ?? '',
    attendees,
    ...locationFields(locationId),
  };
}

export interface NormalizeCalendarOptions {
  /** Calendar owner id (`protagonist` or raw cast id); filters self attendees. */
  ownerId?: string;
  /** Run Day 1 date used to migrate legacy numeric `day` once-off events. */
  startDate?: string;
  /** Allowed attendee ids; others are dropped when provided. */
  allowedAttendees?: readonly string[];
}

/**
 * Normalise stored/partial calendar lists: clean and tag text, clamp lengths,
 * keep valid events, drop empty rows, cap the list and keep ids unique.
 * Legacy once-off events with a numeric `day` migrate to a `date` when a run
 * start date is provided.
 */
export function normalizeCalendar(
  raw: unknown,
  options: NormalizeCalendarOptions = {},
): CharacterCalendarEvent[] {
  if (!Array.isArray(raw)) return [];
  const taken = new Set<string>();
  const out: CharacterCalendarEvent[] = [];
  const fallbackDate = normalizeCalendarDate(options.startDate) ?? '1970-01-01';
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const kind: CalendarEventKind | null =
      item.kind === 'once' ? 'once' : item.kind === 'recurring' ? 'recurring' : null;
    if (!kind) continue;
    const time = isTimeOfDayId(item.time) ? item.time : 'morning';
    const title = clean(typeof item.title === 'string' ? item.title : '', CALENDAR_LIMITS.title);
    const detail = clean(
      typeof item.detail === 'string' ? item.detail : '',
      CALENDAR_LIMITS.detail,
    );
    if (!title && !detail) continue;
    const location = locationFields(normalizeLocationId(item.locationId));
    const attendees = normalizeAttendees(item.attendees, options.ownerId, options.allowedAttendees);
    if (kind === 'recurring') {
      const weekday = isWeekdayId(item.weekday) ? item.weekday : 'monday';
      let id = typeof item.id === 'string' ? item.id.trim().slice(0, 64) : '';
      if (!id || taken.has(id)) id = createCalendarEventId('recurring', { weekday, time }, taken);
      taken.add(id);
      out.push({ id, kind: 'recurring', weekday, time, title, detail, attendees, ...location });
    } else {
      let date = normalizeCalendarDate(item.date);
      if (!date && typeof item.day === 'number' && Number.isFinite(item.day)) {
        date = shiftCalendarDate(fallbackDate, Math.max(0, Math.trunc(item.day) - 1));
      }
      const resolvedDate = date ?? fallbackDate;
      const summary = clean(
        typeof item.summary === 'string' ? item.summary : '',
        CALENDAR_LIMITS.summary,
      );
      let id = typeof item.id === 'string' ? item.id.trim().slice(0, 64) : '';
      if (!id || taken.has(id))
        id = createCalendarEventId('once', { date: resolvedDate, time }, taken);
      taken.add(id);
      out.push({
        id,
        kind: 'once',
        date: resolvedDate,
        time,
        title,
        detail,
        summary,
        attendees,
        ...location,
      });
    }
    if (out.length >= CALENDAR_LIMITS.maxEntries) break;
  }
  return out;
}

/**
 * Convert a legacy weekly Schedule (weekday entries without a kind) to calendar
 * events as recurring weekly events. Used only when migrating older saves and
 * saved wizard sessions.
 */
export function calendarFromLegacySchedule(
  raw: unknown,
  options: NormalizeCalendarOptions = {},
): CharacterCalendarEvent[] {
  if (!Array.isArray(raw)) return [];
  return normalizeCalendar(
    raw.map((item) =>
      isRecord(item)
        ? {
            ...item,
            kind: 'recurring',
            weekday: item.weekday ?? item.day,
          }
        : item,
    ),
    options,
  );
}

/** Per-entry validation; entries with no errors are empty objects. */
export function validateCalendar(
  entries: readonly CharacterCalendarEvent[],
): CalendarEntryErrors[] {
  const keyOf = (entry: CharacterCalendarEvent): string =>
    entry.kind === 'recurring'
      ? `recurring:${entry.weekday}:${entry.time}`
      : `once:${entry.date}:${entry.time}`;
  const counts = new Map<string, number>();
  for (const entry of entries) {
    if (!isTimeOfDayId(entry.time)) continue;
    if (entry.kind === 'recurring' && !isWeekdayId(entry.weekday)) continue;
    if (entry.kind === 'once' && !isValidOnceDate(entry.date)) continue;
    const key = keyOf(entry);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return entries.map((entry) => {
    const errors: CalendarEntryErrors = {};
    if (!isTimeOfDayId(entry.time)) errors.time = 'Choose a valid time.';
    const title = entry.title.trim();
    if (!title) errors.title = 'Title is required.';
    else if (title.length > CALENDAR_LIMITS.title) {
      errors.title = `Title can be at most ${CALENDAR_LIMITS.title} characters.`;
    }
    if (entry.detail.trim().length > CALENDAR_LIMITS.detail) {
      errors.detail = `Detail can be at most ${CALENDAR_LIMITS.detail} characters.`;
    }
    if ((entry.locationId ?? null) === null && !entry.newLocation) {
      errors.location = 'Choose a location or flag this event as a new location.';
    }
    if (entry.kind === 'recurring') {
      if (!isWeekdayId(entry.weekday)) errors.weekday = 'Choose a valid weekday.';
    } else {
      if (!isValidOnceDate(entry.date)) {
        errors.date = 'Choose a valid date.';
      }
      if (entry.summary.trim().length > CALENDAR_LIMITS.summary) {
        errors.summary = `Summary can be at most ${CALENDAR_LIMITS.summary} characters.`;
      }
    }
    const slotValid =
      isTimeOfDayId(entry.time) &&
      ((entry.kind === 'recurring' && isWeekdayId(entry.weekday)) ||
        (entry.kind === 'once' && isValidOnceDate(entry.date)));
    if (slotValid && (counts.get(keyOf(entry)) ?? 0) > 1) {
      errors.slot = 'Another event is already scheduled at this day and time.';
    }
    return errors;
  });
}

/** True when a once-off event has a "what happened" summary (i.e. it is done). */
export function isOnceEventDone(entry: CharacterCalendarEvent): boolean {
  return entry.kind === 'once' && entry.summary.trim().length > 0;
}

function sameAttendeeList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

export function calendarEqual(
  a: readonly CharacterCalendarEvent[],
  b: readonly CharacterCalendarEvent[],
): boolean {
  return (
    a.length === b.length &&
    a.every((entry, index) => {
      const other = b[index]!;
      if (
        entry.id !== other.id ||
        entry.kind !== other.kind ||
        entry.time !== other.time ||
        entry.title.trim() !== other.title.trim() ||
        entry.detail.trim() !== other.detail.trim() ||
        !sameAttendeeList(entry.attendees ?? [], other.attendees ?? []) ||
        (entry.locationId ?? null) !== (other.locationId ?? null) ||
        (entry.newLocation ?? entry.locationId == null) !==
          (other.newLocation ?? other.locationId == null)
      ) {
        return false;
      }
      if (entry.kind === 'once' && other.kind === 'once') {
        return entry.date === other.date && entry.summary.trim() === other.summary.trim();
      }
      if (entry.kind === 'recurring' && other.kind === 'recurring') {
        return entry.weekday === other.weekday;
      }
      return false;
    })
  );
}

export type CalendarOwnerMap = Record<string, CharacterCalendarEvent[]>;

function cloneEvent(entry: CharacterCalendarEvent): CharacterCalendarEvent {
  return { ...entry, attendees: [...entry.attendees] };
}

function uniqueParticipants(
  ownerId: string,
  attendees: readonly string[],
  allowed?: ReadonlySet<string>,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of [ownerId, ...attendees]) {
    if (!id || seen.has(id)) continue;
    if (allowed && !allowed.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function sameParticipantSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}

function eventForOwner(
  entry: CharacterCalendarEvent,
  ownerId: string,
  participants: readonly string[],
): CharacterCalendarEvent {
  return {
    ...cloneEvent(entry),
    attendees: participants.filter((id) => id !== ownerId).sort(),
  };
}

function freshEventId(entry: CharacterCalendarEvent, taken: ReadonlySet<string>): string {
  return createCalendarEventId(
    entry.kind,
    entry.kind === 'once'
      ? { date: entry.date, time: entry.time }
      : { weekday: entry.weekday, time: entry.time },
    taken,
  );
}

function allCalendarIds(map: CalendarOwnerMap, owners: readonly string[]): Set<string> {
  const taken = new Set<string>();
  for (const owner of owners) {
    for (const entry of map[owner] ?? []) taken.add(entry.id);
  }
  return taken;
}

/**
 * Normalise a set of calendars and reconcile mirrored event copies: every
 * attendee on an event gets a copy on their own calendar with the same id and
 * core fields, and an `attendees` list adjusted to exclude that calendar's
 * owner.
 */
export function reconcileCalendarMap(
  rawMap: CalendarOwnerMap,
  owners: readonly string[],
  startDate?: string,
): CalendarOwnerMap {
  const ownerList = [...new Set(owners)];
  const allowed = new Set(ownerList);
  const result: CalendarOwnerMap = {};
  for (const owner of ownerList) {
    result[owner] = normalizeCalendar(rawMap[owner] ?? [], {
      ownerId: owner,
      startDate,
      allowedAttendees: ownerList,
    }).map(cloneEvent);
  }
  for (const owner of ownerList) {
    const entries = result[owner]!;
    for (let index = 0; index < entries.length; index += 1) {
      let entry = entries[index]!;
      const participants = uniqueParticipants(owner, entry.attendees, allowed);
      const ownAttendees = participants.filter((id) => id !== owner);
      if (!sameAttendeeList(entry.attendees, ownAttendees)) {
        entry = { ...entry, attendees: ownAttendees };
        entries[index] = entry;
      }
      if (ownAttendees.length === 0) continue;
      let needsFreshId = false;
      for (const target of ownAttendees) {
        const existing = result[target]?.find((candidate) => candidate.id === entry.id);
        if (!existing) continue;
        const existingParticipants = uniqueParticipants(target, existing.attendees, allowed);
        if (!sameParticipantSet(existingParticipants, participants)) {
          needsFreshId = true;
          break;
        }
      }
      if (needsFreshId) {
        entry = { ...entry, id: freshEventId(entry, allCalendarIds(result, ownerList)) };
        entries[index] = entry;
      }
      for (const target of ownAttendees) {
        const targetEntries = result[target];
        if (!targetEntries) continue;
        const copy = eventForOwner(entry, target, participants);
        const existingIndex = targetEntries.findIndex((candidate) => candidate.id === entry.id);
        if (existingIndex >= 0) targetEntries[existingIndex] = copy;
        else targetEntries.push(copy);
      }
    }
  }
  return result;
}

/**
 * Replace one calendar owner's entries and mirror every add/update/remove to
 * all applicable attendees' calendars. Other owners' unrelated entries stay
 * untouched.
 */
export function replaceCalendarForOwner(
  rawMap: CalendarOwnerMap,
  ownerId: string,
  nextEntries: readonly CharacterCalendarEvent[],
  owners: readonly string[],
  startDate?: string,
): CalendarOwnerMap {
  const ownerList = [...new Set(owners)];
  const allowed = new Set(ownerList);
  const base = reconcileCalendarMap(rawMap, ownerList, startDate);
  const result: CalendarOwnerMap = {};
  for (const owner of ownerList) {
    result[owner] = (base[owner] ?? []).map(cloneEvent);
  }
  const oldOwnerEntries = (base[ownerId] ?? []).map(cloneEvent);
  const nextOwnerEntries = normalizeCalendar(nextEntries, {
    ownerId,
    startDate,
    allowedAttendees: ownerList,
  }).map(cloneEvent);
  result[ownerId] = nextOwnerEntries.map(cloneEvent);

  const nextById = new Map(nextOwnerEntries.map((entry) => [entry.id, entry]));
  for (const oldEntry of oldOwnerEntries) {
    const oldParticipants = uniqueParticipants(ownerId, oldEntry.attendees, allowed);
    const nextEntry = nextById.get(oldEntry.id);
    const nextParticipants = nextEntry
      ? uniqueParticipants(ownerId, nextEntry.attendees, allowed)
      : [];
    for (const other of oldParticipants) {
      if (other === ownerId || nextParticipants.includes(other)) continue;
      result[other] = (result[other] ?? []).filter((entry) => entry.id !== oldEntry.id);
    }
  }

  for (let index = 0; index < nextOwnerEntries.length; index += 1) {
    let entry = nextOwnerEntries[index]!;
    const oldEntry = oldOwnerEntries.find((candidate) => candidate.id === entry.id);
    const oldParticipants = oldEntry
      ? uniqueParticipants(ownerId, oldEntry.attendees, allowed)
      : [];
    const participants = uniqueParticipants(ownerId, entry.attendees, allowed);
    entry = { ...entry, attendees: participants.filter((id) => id !== ownerId).sort() };

    let needsFreshId = false;
    for (const target of participants) {
      if (target === ownerId) continue;
      const existing = result[target]?.find((candidate) => candidate.id === entry.id);
      if (!existing) continue;
      const existingParticipants = uniqueParticipants(target, existing.attendees, allowed);
      if (
        !oldParticipants.includes(target) &&
        !sameParticipantSet(existingParticipants, participants)
      ) {
        needsFreshId = true;
        break;
      }
    }
    if (needsFreshId) {
      entry = { ...entry, id: freshEventId(entry, allCalendarIds(result, ownerList)) };
    }
    nextOwnerEntries[index] = entry;
    result[ownerId]![index] = entry;

    for (const target of participants) {
      if (target === ownerId) continue;
      const targetEntries = result[target];
      if (!targetEntries) continue;
      const copy = eventForOwner(entry, target, participants);
      const existingIndex = targetEntries.findIndex((candidate) => candidate.id === entry.id);
      if (existingIndex >= 0) targetEntries[existingIndex] = copy;
      else targetEntries.push(copy);
    }
  }
  return result;
}
