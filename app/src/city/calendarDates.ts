/**
 * Seasons, holidays, local events & character birthdays (Phase 2).
 *
 * Pure date/calendar logic with zero LLM calls:
 * - Meteorological season helpers (`spring | summer | autumn | winter`) and
 *   exact season windows (handling leap-year Februaries cleanly).
 * - 3-tier `ImportantDate` scale (`major | medium | minor`) for annual
 *   holidays, weekend local events, casual midweek happenings, and birthdays.
 * - Per-season `CitySeasonNotes` normalization and active-season lookup.
 * - Birthday parsing from existing `member.birthday` strings.
 * - Seasonal local-event slot picking & LLM-output validation helpers used by
 *   the wizard / season rollover pipeline (Phase 3).
 */
import {
  calendarDateWeekday,
  normalizeCalendarDate,
  shiftCalendarDate,
} from '@/characters/calendar';
import { tagCityName } from '@/city/cityTag';

/* ------------------------------------------------------------------ seasons */

export const SEASON_IDS = ['spring', 'summer', 'autumn', 'winter'] as const;
export type SeasonId = (typeof SEASON_IDS)[number];

export const SEASON_LABELS: Record<SeasonId, string> = {
  spring: 'Spring',
  summer: 'Summer',
  autumn: 'Autumn',
  winter: 'Winter',
};

export const SEASON_NOTE_MAX = 800;

export type CitySeasonNotes = Partial<Record<SeasonId, string>>;

export function isSeasonId(value: unknown): value is SeasonId {
  return typeof value === 'string' && (SEASON_IDS as readonly string[]).includes(value);
}

/** Meteorological season for a 1-based month (1–12). */
export function seasonForMonth(month: number): SeasonId {
  const m = Math.trunc(month);
  if (m >= 3 && m <= 5) return 'spring';
  if (m >= 6 && m <= 8) return 'summer';
  if (m >= 9 && m <= 11) return 'autumn';
  return 'winter';
}

function parseIsoParts(date: string): { year: number; month: number; day: number } | null {
  const normalized = normalizeCalendarDate(date);
  if (!normalized) return null;
  const [y, m, d] = normalized.split('-').map(Number);
  if (!y || !m || !d) return null;
  return { year: y, month: m, day: d };
}

/** Season for a `YYYY-MM-DD` date string. Invalid dates fall back to `'spring'`. */
export function seasonForDate(date: string): SeasonId {
  const parts = parseIsoParts(date);
  return parts ? seasonForMonth(parts.month) : 'spring';
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function daysInMonthUtc(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Day 1 of the given `(season, year)` in `YYYY-MM-DD` format. */
export function seasonStartDate(season: SeasonId, year: number): string {
  const y = Math.trunc(year);
  switch (season) {
    case 'spring':
      return `${y}-03-01`;
    case 'summer':
      return `${y}-06-01`;
    case 'autumn':
      return `${y}-09-01`;
    case 'winter':
      return `${y}-12-01`;
  }
}

export interface SeasonWindow {
  season: SeasonId;
  /** The year in which the season begins (e.g. Dec 2026 for Winter 2026–2027). */
  year: number;
  startDate: string;
  endDate: string;
}

/**
 * Exact inclusive `{ startDate, endDate }` window for a season starting in `year`.
 * Winter spans Dec 1 of `year` through the last day of February of `year + 1`.
 */
export function seasonWindow(season: SeasonId, year: number): SeasonWindow {
  const y = Math.trunc(year);
  const startDate = seasonStartDate(season, y);
  let endDate: string;
  switch (season) {
    case 'spring':
      endDate = `${y}-05-31`;
      break;
    case 'summer':
      endDate = `${y}-08-31`;
      break;
    case 'autumn':
      endDate = `${y}-11-30`;
      break;
    case 'winter': {
      const nextYear = y + 1;
      endDate = `${nextYear}-02-${pad2(daysInMonthUtc(nextYear, 2))}`;
      break;
    }
  }
  return { season, year: y, startDate, endDate };
}

/** Return the next season and starting year following `(season, year)`. */
export function nextSeason(season: SeasonId, year: number): { season: SeasonId; year: number } {
  const y = Math.trunc(year);
  switch (season) {
    case 'spring':
      return { season: 'summer', year: y };
    case 'summer':
      return { season: 'autumn', year: y };
    case 'autumn':
      return { season: 'winter', year: y };
    case 'winter':
      return { season: 'spring', year: y + 1 };
  }
}

/** Normalize optional per-season city notes. Blank entries are omitted. */
export function normalizeCitySeasonNotes(raw: unknown): CitySeasonNotes {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const record = raw as Record<string, unknown>;
  const out: CitySeasonNotes = {};
  for (const season of SEASON_IDS) {
    const value = record[season];
    if (typeof value !== 'string') continue;
    const trimmed = value.trim().slice(0, SEASON_NOTE_MAX);
    if (trimmed) out[season] = trimmed;
  }
  return out;
}

/** Return only the active season's note string for `date`, or `undefined`. */
export function activeSeasonNote(
  seasonNotes: CitySeasonNotes | undefined,
  date: string,
): string | undefined {
  if (!seasonNotes) return undefined;
  const note = seasonNotes[seasonForDate(date)];
  const trimmed = typeof note === 'string' ? note.trim() : '';
  return trimmed || undefined;
}

/* ---------------------------------------------------------- important dates */

export const IMPORTANT_DATE_SCALES = ['major', 'medium', 'minor'] as const;
export type ImportantDateScale = (typeof IMPORTANT_DATE_SCALES)[number];

export const IMPORTANT_DATE_KINDS = [
  'holiday',
  'festival',
  'local_event',
  'birthday',
  'anniversary',
  'milestone',
] as const;
export type ImportantDateKind = (typeof IMPORTANT_DATE_KINDS)[number];

export const IMPORTANT_DATE_LIMITS = {
  id: 80,
  title: 80,
  detail: 240,
  maxDates: 200,
} as const;

/** Default lookahead window for upcoming important dates (today + 3 days). */
export const IMPORTANT_DATE_LOOKAHEAD_DAYS = 3;

export interface ImportantDate {
  id: string;
  kind: ImportantDateKind;
  scale: ImportantDateScale;
  title: string;
  detail: string;
  /** 1-based month (1–12). */
  month: number;
  /** 1-based day of month (1–31). */
  day: number;
  /** Omit for annually recurring dates; set for year-specific events. */
  year?: number;
  /** Optional venue `placeId` from `snapshot.city.places`. */
  locationId?: string;
  /** True when the event takes place at a new/unlisted venue (with no `locationId`). */
  newLocation?: boolean;
  /** Set for character birthdays (raw cast id). */
  characterId?: string;
}

export interface ImportantDateOccurrence {
  date: string;
  entry: ImportantDate;
}

export interface SeasonSummary {
  season: SeasonId;
  year: number;
  summary: string;
}

export function isImportantDateScale(value: unknown): value is ImportantDateScale {
  return (
    typeof value === 'string' && (IMPORTANT_DATE_SCALES as readonly string[]).includes(value)
  );
}

export function isImportantDateKind(value: unknown): value is ImportantDateKind {
  return typeof value === 'string' && (IMPORTANT_DATE_KINDS as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanText(raw: unknown, max: number, cityName?: string): string {
  if (typeof raw !== 'string') return '';
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  const tagged = cityName ? tagCityName(collapsed, cityName) : collapsed;
  return tagged.slice(0, max);
}

function slugifyDateId(title: string, month: number, day: number, year?: number): string {
  const base = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  const datePart = year ? `${year}_${pad2(month)}_${pad2(day)}` : `${pad2(month)}_${pad2(day)}`;
  return `id_${datePart}_${base || 'date'}`.slice(0, IMPORTANT_DATE_LIMITS.id);
}

function isValidMonthDay(month: number, day: number, year?: number): boolean {
  if (!Number.isInteger(month) || month < 1 || month > 12) return false;
  if (!Number.isInteger(day) || day < 1 || day > 31) return false;
  // Use leap year 2024 when year is omitted so Feb 29 annual birthdays stay valid.
  const checkYear = year !== undefined ? year : 2024;
  return day <= daysInMonthUtc(checkYear, month);
}

/** Normalize a single raw `ImportantDate` entry, returning `null` if unusable. */
export function normalizeImportantDate(
  raw: unknown,
  cityName?: string,
): ImportantDate | null {
  if (!isRecord(raw)) return null;
  const kind: ImportantDateKind = isImportantDateKind(raw.kind) ? raw.kind : 'local_event';
  const scale: ImportantDateScale = isImportantDateScale(raw.scale)
    ? raw.scale
    : kind === 'holiday' || kind === 'festival'
      ? 'major'
      : 'medium';
  const title = cleanText(raw.title, IMPORTANT_DATE_LIMITS.title, cityName);
  if (!title) return null;
  const detail = cleanText(raw.detail, IMPORTANT_DATE_LIMITS.detail, cityName);

  const month = typeof raw.month === 'number' ? Math.trunc(raw.month) : NaN;
  const day = typeof raw.day === 'number' ? Math.trunc(raw.day) : NaN;
  const year =
    typeof raw.year === 'number' && Number.isInteger(raw.year) && raw.year >= 1 && raw.year <= 9999
      ? raw.year
      : undefined;

  if (!isValidMonthDay(month, day, year)) return null;

  const id =
    typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim().slice(0, IMPORTANT_DATE_LIMITS.id)
      : slugifyDateId(title, month, day, year);

  const locationId =
    typeof raw.locationId === 'string' && raw.locationId.trim()
      ? raw.locationId.trim().replace(/^place:/, '').slice(0, 64)
      : undefined;
  const characterId =
    typeof raw.characterId === 'string' && raw.characterId.trim()
      ? raw.characterId.trim().replace(/^cast:/, '').slice(0, 64)
      : undefined;

  const newLocation = !locationId && raw.newLocation === true;

  return {
    id,
    kind,
    scale,
    title,
    detail,
    month,
    day,
    ...(year !== undefined ? { year } : null),
    ...(locationId ? { locationId } : null),
    ...(newLocation ? { newLocation: true } : null),
    ...(characterId ? { characterId } : null),
  };
}

/** Normalize a list of raw `ImportantDate` records, deduplicating ids. */
export function normalizeImportantDates(raw: unknown, cityName?: string): ImportantDate[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const out: ImportantDate[] = [];
  for (const item of raw) {
    const normalized = normalizeImportantDate(item, cityName);
    if (!normalized) continue;
    let id = normalized.id;
    let counter = 2;
    while (seenIds.has(id)) {
      const suffix = `_${counter++}`;
      id = `${normalized.id.slice(0, IMPORTANT_DATE_LIMITS.id - suffix.length)}${suffix}`;
    }
    seenIds.add(id);
    out.push({ ...normalized, id });
    if (out.length >= IMPORTANT_DATE_LIMITS.maxDates) break;
  }
  return out;
}

/* --------------------------------------------------------- birthday parsing */

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/**
 * Parse a free-form character birthday string into `{ month, day }` or `null`.
 * Supports `"April 14"`, `"14 April"`, `"Apr 14"`, `"1998-04-14"`, `"04-14"`,
 * `"14/04"` (day/month when first > 12, otherwise month/day).
 */
export function parseCharacterBirthday(raw: string): { month: number; day: number } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // YYYY-MM-DD
  const isoFull = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (isoFull) {
    const month = Number(isoFull[2]);
    const day = Number(isoFull[3]);
    return isValidMonthDay(month, day) ? { month, day } : null;
  }

  // MM-DD or MM/DD or DD/MM
  const numeric = /^(\d{1,2})[-/.](\d{1,2})$/.exec(trimmed);
  if (numeric) {
    const a = Number(numeric[1]);
    const b = Number(numeric[2]);
    if (a > 12 && b >= 1 && b <= 12) {
      return isValidMonthDay(b, a) ? { month: b, day: a } : null;
    }
    return isValidMonthDay(a, b) ? { month: a, day: b } : null;
  }

  // "April 14", "Apr 14th", "April 14, 1998"
  const monthFirst = /^([A-Za-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,?\s*\d{4})?$/i.exec(
    trimmed,
  );
  if (monthFirst) {
    const month = MONTH_NAME_MAP[monthFirst[1]!.toLowerCase()];
    const day = Number(monthFirst[2]);
    if (month && isValidMonthDay(month, day)) return { month, day };
    return null;
  }

  // "14 April", "14th of April", "14 Apr 1998"
  const dayFirst = /^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([A-Za-z]+)\.?(?:\s*,?\s*\d{4})?$/i.exec(
    trimmed,
  );
  if (dayFirst) {
    const day = Number(dayFirst[1]);
    const month = MONTH_NAME_MAP[dayFirst[2]!.toLowerCase()];
    if (month && isValidMonthDay(month, day)) return { month, day };
    return null;
  }

  return null;
}

export interface BirthdayCastLike {
  name: string;
  birthday: string;
}

/**
 * Derive annual birthday `ImportantDate` entries from a cast map.
 * Unparseable or blank birthdays are silently skipped.
 */
export function deriveBirthdayDates(
  cast: Record<string, BirthdayCastLike>,
  cityName?: string,
): ImportantDate[] {
  const out: ImportantDate[] = [];
  for (const [characterId, member] of Object.entries(cast)) {
    const parsed = parseCharacterBirthday(member.birthday ?? '');
    if (!parsed) continue;
    const rawName = (member.name ?? '').trim() || characterId;
    const name = cityName ? tagCityName(rawName, cityName) : rawName;
    out.push({
      id: `bday_${characterId}`,
      kind: 'birthday',
      scale: 'medium',
      title: `${name}'s Birthday`,
      detail: `${name}'s birthday.`,
      month: parsed.month,
      day: parsed.day,
      characterId,
    });
  }
  return out;
}

/** Merge persisted city `importantDates` with derived character birthdays. */
export function mergeImportantDates(
  cityDates: readonly ImportantDate[] | undefined,
  cast: Record<string, BirthdayCastLike> | undefined,
  cityName?: string,
): ImportantDate[] {
  const base = cityDates ? [...cityDates] : [];
  const birthdays = cast ? deriveBirthdayDates(cast, cityName) : [];
  if (birthdays.length === 0) return base;
  const seenBirthdayChars = new Set(
    base.filter((d) => d.kind === 'birthday' && d.characterId).map((d) => d.characterId!),
  );
  for (const bday of birthdays) {
    if (bday.characterId && seenBirthdayChars.has(bday.characterId)) continue;
    base.push(bday);
  }
  return base;
}

/* ----------------------------------------------------------- date queries */

const SCALE_ORDER: Record<ImportantDateScale, number> = {
  major: 0,
  medium: 1,
  minor: 2,
};

/** True when `entry` occurs on the given `YYYY-MM-DD` date. */
export function importantDateMatchesDate(entry: ImportantDate, date: string): boolean {
  const parts = parseIsoParts(date);
  if (!parts) return false;
  if (entry.year !== undefined && entry.year !== parts.year) return false;
  return entry.month === parts.month && entry.day === parts.day;
}

/** Return all important dates occurring on `date`, sorted by scale then title. */
export function importantDatesOnDate(
  dates: readonly ImportantDate[],
  date: string,
): ImportantDate[] {
  const normalized = normalizeCalendarDate(date);
  if (!normalized) return [];
  return dates
    .filter((entry) => importantDateMatchesDate(entry, normalized))
    .sort(
      (a, b) =>
        SCALE_ORDER[a.scale] - SCALE_ORDER[b.scale] ||
        a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }),
    );
}

/**
 * Return all important-date occurrences in the inclusive range `[startDate, endDate]`,
 * sorted chronologically then by scale then title.
 */
export function importantDatesInRange(
  dates: readonly ImportantDate[],
  startDate: string,
  endDate: string,
): ImportantDateOccurrence[] {
  const start = normalizeCalendarDate(startDate);
  const end = normalizeCalendarDate(endDate);
  if (!start || !end || start > end) return [];
  const out: ImportantDateOccurrence[] = [];
  let cursor = start;
  // Safety guard against accidentally huge ranges.
  for (let i = 0; i < 400 && cursor <= end; i += 1) {
    for (const entry of importantDatesOnDate(dates, cursor)) {
      out.push({ date: cursor, entry });
    }
    cursor = shiftCalendarDate(cursor, 1);
  }
  return out;
}

/* --------------------------------- seasonal local event generation helpers */

export interface AssignedEventSlot {
  date: string;
  scale: 'medium' | 'minor';
  weekday: string;
  isWeekend: boolean;
}

export interface PickSeasonEventSlotsOptions {
  /** Desired number of weekend `medium` events / minor holidays per season (default: 4). */
  mediumCount?: number;
  /** Desired number of optional midweek `minor` happenings per season (default: 4). */
  minorCount?: number;
  /** Deterministic seed string (e.g. `cityName|season|year`). */
  seed?: string;
}

function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Collect all `YYYY-MM-DD` dates in `[startDate, endDate]` that hold an important date. */
export function occupiedDatesInWindow(
  dates: readonly ImportantDate[],
  startDate: string,
  endDate: string,
): Set<string> {
  const set = new Set<string>();
  for (const occ of importantDatesInRange(dates, startDate, endDate)) {
    set.add(occ.date);
  }
  return set;
}

/**
 * Assign exact target dates inside a season window (defaults to 8 events total):
 * - Spreads `mediumCount` (default 4) `medium` weekend slots evenly across
 *   free weekends (skipping weekends holding a `major` holiday).
 * - Spreads `minorCount` (default 4) `minor` midweek (Tue–Thu) slots evenly
 *   across the season.
 */
export function pickSeasonEventSlots(
  startDate: string,
  endDate: string,
  existingDates: readonly ImportantDate[] = [],
  options: PickSeasonEventSlotsOptions = {},
): AssignedEventSlot[] {
  const start = normalizeCalendarDate(startDate);
  const end = normalizeCalendarDate(endDate);
  if (!start || !end || start > end) return [];

  const mediumCount = Math.max(0, Math.trunc(options.mediumCount ?? 4));
  const minorCount = Math.max(0, Math.trunc(options.minorCount ?? 4));
  const seed = options.seed ?? `${start}:${end}`;

  const majorDates = new Set(
    importantDatesInRange(existingDates, start, end)
      .filter((occ) => occ.entry.scale === 'major')
      .map((occ) => occ.date),
  );
  const allOccupied = occupiedDatesInWindow(existingDates, start, end);

  // Walk the window collecting weekends (grouped by Friday date) and midweek days.
  const weekends: string[][] = [];
  let currentWeekend: string[] = [];
  const midweekCandidates: string[] = [];

  let cursor = start;
  for (let i = 0; i < 400 && cursor <= end; i += 1) {
    const wd = calendarDateWeekday(cursor);
    if (wd === 'friday' || wd === 'saturday' || wd === 'sunday') {
      if (wd === 'friday' && currentWeekend.length > 0) {
        weekends.push(currentWeekend);
        currentWeekend = [];
      }
      currentWeekend.push(cursor);
      if (wd === 'sunday') {
        weekends.push(currentWeekend);
        currentWeekend = [];
      }
    } else if (wd === 'tuesday' || wd === 'wednesday' || wd === 'thursday') {
      if (!allOccupied.has(cursor)) midweekCandidates.push(cursor);
    }
    cursor = shiftCalendarDate(cursor, 1);
  }
  if (currentWeekend.length > 0) weekends.push(currentWeekend);

  const slots: AssignedEventSlot[] = [];

  const freeWeekends = weekends.filter((weekend) => !weekend.some((d) => majorDates.has(d)));
  if (mediumCount > 0 && freeWeekends.length > 0) {
    const target = Math.min(mediumCount, freeWeekends.length);
    const step = freeWeekends.length / target;
    const pickedWeekends = new Set<number>();
    for (let i = 0; i < target; i += 1) {
      const idx = Math.min(freeWeekends.length - 1, Math.floor(i * step));
      if (pickedWeekends.has(idx)) continue;
      pickedWeekends.add(idx);
      const weekend = freeWeekends[idx]!;
      const free = weekend.filter((d) => !allOccupied.has(d));
      const pool = free.length > 0 ? free : weekend;
      const picked = pool[hashString(`${seed}|wknd|${weekend[0]}`) % pool.length]!;
      slots.push({
        date: picked,
        scale: 'medium',
        weekday: calendarDateWeekday(picked),
        isWeekend: true,
      });
    }
  }

  if (minorCount > 0 && midweekCandidates.length > 0) {
    const step = midweekCandidates.length / minorCount;
    const pickedMidweek = new Set<string>();
    for (let i = 0; i < minorCount; i += 1) {
      const idx = Math.min(midweekCandidates.length - 1, Math.floor(i * step));
      const candidate = midweekCandidates[idx]!;
      if (pickedMidweek.has(candidate)) continue;
      pickedMidweek.add(candidate);
      slots.push({
        date: candidate,
        scale: 'minor',
        weekday: calendarDateWeekday(candidate),
        isWeekend: false,
      });
    }
  }

  return slots.sort((a, b) => a.date.localeCompare(b.date));
}

export interface ValidateLocalEventsResult {
  events: ImportantDate[];
  missingDates: string[];
  errors: string[];
}

/**
 * Validate & normalize LLM-generated local events against the exact assigned slots.
 */
export function validateGeneratedLocalEvents(
  rawItems: unknown,
  assignedSlots: readonly AssignedEventSlot[],
  allowedPlaceIds: ReadonlySet<string> | readonly string[],
  cityName: string,
  priorTitles: readonly string[] = [],
): ValidateLocalEventsResult {
  const allowedPlaces =
    allowedPlaceIds instanceof Set ? allowedPlaceIds : new Set(allowedPlaceIds);
  const slotByDate = new Map(assignedSlots.map((slot) => [slot.date, slot]));
  const seenDates = new Set<string>();
  const seenTitles = new Set(priorTitles.map((t) => t.trim().toLowerCase()).filter(Boolean));
  const events: ImportantDate[] = [];
  const errors: string[] = [];

  if (!Array.isArray(rawItems)) {
    return {
      events: [],
      missingDates: assignedSlots.map((s) => s.date),
      errors: ['Expected an array of local event objects.'],
    };
  }

  for (const raw of rawItems) {
    if (!isRecord(raw)) continue;
    const date = normalizeCalendarDate(raw.date);
    if (!date || !slotByDate.has(date)) continue;
    if (seenDates.has(date)) continue;

    const slot = slotByDate.get(date)!;
    const parts = parseIsoParts(date)!;
    const title = cleanText(raw.title, IMPORTANT_DATE_LIMITS.title, cityName);
    const detail = cleanText(raw.detail, IMPORTANT_DATE_LIMITS.detail, cityName);

    if (!title) {
      errors.push(`Missing title for ${date}.`);
      continue;
    }
    if (!detail) {
      errors.push(`Missing detail for ${date}.`);
      continue;
    }
    const titleKey = title.toLowerCase();
    if (seenTitles.has(titleKey)) {
      errors.push(`Duplicate title "${title}" for ${date}.`);
      continue;
    }

    const rawLoc =
      typeof raw.locationId === 'string' ? raw.locationId.trim().replace(/^place:/, '') : '';
    const locationId = rawLoc && allowedPlaces.has(rawLoc) ? rawLoc : undefined;
    const newLocation = !locationId && raw.newLocation === true;

    seenDates.add(date);
    seenTitles.add(titleKey);
    events.push({
      id: slugifyDateId(title, parts.month, parts.day, parts.year),
      kind: 'local_event',
      scale: slot.scale,
      title,
      detail,
      month: parts.month,
      day: parts.day,
      year: parts.year,
      ...(locationId ? { locationId } : null),
      ...(newLocation ? { newLocation: true } : null),
    });
  }

  const missingDates = assignedSlots
    .map((s) => s.date)
    .filter((date) => !seenDates.has(date));
  if (missingDates.length > 0) {
    errors.push(`Missing events for assigned dates: ${missingDates.join(', ')}.`);
  }

  events.sort(
    (a, b) =>
      (a.year ?? 0) - (b.year ?? 0) ||
      a.month - b.month ||
      a.day - b.day,
  );

  return { events, missingDates, errors };
}
