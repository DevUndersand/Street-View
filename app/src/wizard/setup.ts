/**
 * New Game setup wizard model (GDD §04, TDD §04/§07/§12).
 *
 * The wizard walks eight ordered steps - The City, Characters, Protagonist,
 * Character Sheet, Tone & Pace, Relationships, Generate, Review - and holds a
 * run-only draft. Everything here is pure: defaults, date helpers, per-step
 * validation, meter/relationship accessors and the run snapshot builder
 * (apartment home base + copies of up to 50 selected library destinations;
 * the city library itself is never modified).
 */
import {
  DEFAULT_ACCENT_COLOR,
  STAT_IDS,
  cloneBible,
  createEmptyBible,
  normalizeBible,
  type CharacterBible,
  type StatId,
} from '@/characters/bible';
import {
  normalizeCitySeasonNotes,
  normalizeImportantDates,
  type CitySeasonNotes,
  type ImportantDate,
} from '@/city/calendarDates';
import type { SpecialDayOverride } from '@/characters/schedule';
import {
  BACKDROP_IDS,
  CITY_LIMITS,
  DEFAULT_PLACE_COLOR,
  PLACE_LIMITS,
  TIME_OF_DAY_IDS,
  normalizePlaceColor,
  normalizePlaceIcon,
  type BackdropPreset,
  type CityDistrict,
  type CityPlace,
  type CityRecord,
  type PlaceAccess,
  type PlaceIconId,
  type TimeOfDayId,
} from '@/city/city';
import {
  minorCharactersEqual,
  normalizeMinorCharacters,
  validateMinorCharacters,
  type MinorCharacter,
  type MinorCharacterErrors,
} from '@/characters/minor';
import {
  PROTAGONIST_CALENDAR_OWNER,
  WEEKDAY_IDS,
  reconcileCalendarMap,
  type CalendarOwnerMap,
  type CharacterCalendarEvent,
  type WeekdayId,
} from '@/characters/calendar';
import {
  normalizeWeeklySchedule,
  type WeeklySchedule,
} from '@/characters/schedule';
import { normalizeCastSummary } from '@/characters/castSummary';
import {
  characterHomeIsEmpty,
  characterHomePlaceId,
  createEmptyCharacterHome,
  normalizeCharacterHome,
  type CharacterHome,
} from '@/characters/home';
import { DEFAULT_CITY_NAME, tagCityName } from '@/city/cityTag';
import { normalizeHex } from '@/ui/theme';
import apartmentConfig from '../../config/apartment.json';
import tonePaceConfig from '../../config/tonePace.json';

/* ------------------------------------------------------------------- steps */

export const WIZARD_STEPS = [
  { id: 'city', label: 'The City' },
  { id: 'characters', label: 'Characters' },
  { id: 'protagonist', label: 'Protagonist' },
  { id: 'sheet', label: 'Character Sheet' },
  { id: 'tone', label: 'Tone & Pace' },
  { id: 'relationships', label: 'Relationships' },
  { id: 'generate', label: 'Generate' },
  { id: 'review', label: 'Review' },
] as const;

export type WizardStepId = (typeof WIZARD_STEPS)[number]['id'];

/* ------------------------------------------------------------------ limits */

export const MAX_RUN_PLACES = 50;
export const APARTMENT_DEFAULT_RENT = apartmentConfig.rent;
export const APARTMENT_LIMITS = {
  name: 80,
  rentMin: 1,
  rentMax: 10000,
  summary: PLACE_LIMITS.summary,
  description: PLACE_LIMITS.description,
} as const;

export const STARTING_BALANCE = 5000;
export const STARTING_STAT = 10;
/** Soft starting-stat budget shared across all four stats. */
export const STAT_TOTAL = 65;
/** Per-stat ceiling on the 0-100 stat scale (also the cap when going over the budget). */
export const STAT_MAX = 100;
export const SKILL_NAME_MAX = 60;
export const SKILL_WORD_MAX = 3;

export const PROTAGONIST_LIMITS = {
  name: 80,
  pronouns: 40,
  ageMin: 0,
  ageMax: 999,
  bio: 2400,
  appearance: 800,
} as const;

export const SAVE_TITLE_MAX = 200;
export const OPENING_NARRATION_MAX = 6000;
export const RELATIONSHIP_SUMMARY_MAX = 240;
export const RELATIONSHIP_DETAILS_MAX = 1000;
export const METER_MIN = -100;
export const METER_MAX = 100;

/* -------------------------------------------------------------- apartment */

export interface ApartmentDraft {
  name: string;
  rent: number;
  summary: string;
  description: string;
}

export const DEFAULT_APARTMENT: Readonly<ApartmentDraft> = {
  name: apartmentConfig.name,
  rent: apartmentConfig.rent,
  summary: apartmentConfig.summary,
  description: apartmentConfig.description,
};

/* ------------------------------------------------------------------- tones */

export interface ChoiceOption<T extends string> {
  id: T;
  label: string;
  description: string;
}

export const TONES: readonly ChoiceOption<string>[] = tonePaceConfig.tones;

export type ToneId = (typeof TONES)[number]['id'];
export const TONE_IDS: readonly ToneId[] = TONES.map((tone) => tone.id);
export const DEFAULT_TONE: ToneId = tonePaceConfig.defaultTone;

export const PACES: readonly ChoiceOption<string>[] = tonePaceConfig.paces;

export type PaceId = (typeof PACES)[number]['id'];
export const PACE_IDS: readonly PaceId[] = PACES.map((pace) => pace.id);
export const DEFAULT_PACE: PaceId = tonePaceConfig.defaultPace;

/** Radio value shared by the “Write your own” tone and pace choices. */
export const CUSTOM_OPTION_ID = 'custom' as const;
export const CUSTOM_TONE_MAX = 300;
export const CUSTOM_PACE_MAX = 300;
export type ToneChoiceId = ToneId | typeof CUSTOM_OPTION_ID;
export type PaceChoiceId = PaceId | typeof CUSTOM_OPTION_ID;

export function toneLabel(id: ToneChoiceId, custom = ''): string {
  if (id === CUSTOM_OPTION_ID) return custom.trim() || 'Write your own';
  return TONES.find((tone) => tone.id === id)?.label ?? id;
}

export function paceLabel(id: PaceChoiceId, custom = ''): string {
  if (id === CUSTOM_OPTION_ID) return custom.trim() || 'Write your own';
  return PACES.find((pace) => pace.id === id)?.label ?? id;
}

/** How a tone is described to the model: preset label + description, or custom text. */
export function tonePrompt(id: ToneChoiceId, custom = ''): string {
  if (id === CUSTOM_OPTION_ID) {
    const text = custom.trim();
    return text ? `Custom tone: ${text}` : 'Custom tone';
  }
  const tone = TONES.find((item) => item.id === id);
  return tone ? `${tone.label}: ${tone.description}` : id;
}

/** How a pace is described to the model: preset label + description, or custom text. */
export function pacePrompt(id: PaceChoiceId, custom = ''): string {
  if (id === CUSTOM_OPTION_ID) {
    const text = custom.trim();
    return text ? `Custom pace: ${text}` : 'Custom pace';
  }
  const pace = PACES.find((item) => item.id === id);
  return pace ? `${pace.label}: ${pace.description}` : id;
}

/* ----------------------------------------------------------- relationships */

export const RELATIONSHIP_STATUSES = [
  'Unknown',
  'Acquaintance',
  'Friend',
  'Enemy',
  'Rival',
  'Crushing',
  'Lover',
  'Family',
] as const;

export type RelationshipStatus = (typeof RELATIONSHIP_STATUSES)[number];
export const DEFAULT_RELATIONSHIP_STATUS: RelationshipStatus = 'Unknown';

/** Reserved relationships target id for "how this cast member sees the protagonist". */
export const PROTAGONIST_RELATIONSHIP_ID = '__protagonist__';

export function isRelationshipStatus(value: unknown): value is RelationshipStatus {
  return typeof value === 'string' && (RELATIONSHIP_STATUSES as readonly string[]).includes(value);
}

export interface RelationshipSetting {
  status: RelationshipStatus;
  summary: string;
  /** Longer summary of the relationship; omitted when status is Unknown unless defaulted. */
  details: string;
}

export interface RelationshipNameDefaults {
  fromName: string;
  toName: string;
}

export interface MeterDraft {
  affinity: number;
  attraction: number;
}

/* --------------------------------------------------------------- the draft */

export interface Stats {
  fitness: number;
  appearance: number;
  smarts: number;
  charm: number;
}

export interface ProtagonistDraft {
  name: string;
  age: number | null;
  pronouns: string;
  bio: string;
  appearance: string;
  accentColor: string;
}

/**
 * One time-of-day background in a run-only place copy. A library image keeps
 * its read-only `file` reference; a run-only upload stores a `dataUrl` in the
 * draft/snapshot and is never written into Data/Places/<id>/images/.
 */
export interface RunPlaceImage {
  time: TimeOfDayId;
  name: string;
  file?: string;
  dataUrl?: string;
}

/** Run-only copy of one library place; edits never touch the city library. */
export interface RunPlaceDraft {
  name: string;
  icon: PlaceIconId;
  color: string;
  summary: string;
  description: string;
  /** Optional district id (references `CityRecord.districts` / `snapshot.city.districts`). */
  districtId?: string;
  images: RunPlaceImage[];
  /** Minor characters tied to this place (copied from the library, editable for this run). */
  minorCharacters: MinorCharacter[];
}

/** Run-only copy of the city defaults; edits never save back to Data/city.json. */
export interface CityFieldsDraft {
  cityName: string;
  premise: string;
  styleGuide: string;
  openingInstructions: string;
  /** Optional per-season atmosphere notes (`spring | summer | autumn | winter`). */
  seasonNotes?: CitySeasonNotes;
}

export interface SetupDraft {
  /** Run-only city text: used for this game only, never saved back to the city default. */
  city: CityFieldsDraft;
  /** Library place ids selected for this run (1–50, library order). */
  placeIds: string[];
  /** Run-only copies of the library places keyed by library place id. */
  places: Record<string, RunPlaceDraft>;
  apartment: ApartmentDraft;
  /** Selected major cast character ids. */
  characterIds: string[];
  /** Run-only character bibles keyed by id; edits never touch the character library. */
  characters: Record<string, CharacterBible>;
  /** Run-only generated home place per character id (blank until generated). */
  characterHomes: Record<string, CharacterHome>;
  /** Per-character weekly default schedule (21 slots: weekday × time). */
  characterSchedules?: Record<string, WeeklySchedule>;
  /** Per-character once-off calendar events keyed by cast id. */
  characterCalendars: Record<string, CharacterCalendarEvent[]>;
  /** Generated short cast-only summary per cast id (blank until generated/updated). */
  characterSummaries: Record<string, string>;
  /** The protagonist's own calendar; starts empty (rent due is added by the game). */
  protagonistCalendar: CharacterCalendarEvent[];
  protagonist: ProtagonistDraft;
  stats: Stats;
  /**
   * When true, the Character Sheet allows the starting stats to total more than
   * STAT_TOTAL (each stat stays on the 0-100 scale). Unchecked by default.
   */
  allowOverStatMax?: boolean;
  /** Freeform starting skills added by the player (any number, no fixed cap). */
  skills: string[];
  /** `YYYY-MM-DD` for Day 1; blank/invalid values fall back to today. */
  startDate: string;
  tone: ToneChoiceId;
  /** Player-written tone, used when tone is CUSTOM_OPTION_ID. */
  customTone: string;
  pace: PaceChoiceId;
  /** Player-written pace, used when pace is CUSTOM_OPTION_ID. */
  customPace: string;
  /** Starting Affinity / Attraction per selected character id (default 0). */
  meters: Record<string, MeterDraft>;
  /** Directional relationships: relationships[fromId][toId]. */
  relationships: Record<string, Record<string, RelationshipSetting>>;
  /** Editable save title; the default is derived until edited. */
  saveTitle: string;
  saveTitleEdited: boolean;
  /** Ordered narrator messages for the first morning (added at the end of the Generate pass). */
  openingMessages: string[];
  /** Generated/seeded annual holidays and opening-season local events. */
  importantDates?: ImportantDate[];
  /** Inclusive end date (`YYYY-MM-DD`) of the latest generated season window. */
  importantDatesGeneratedThrough?: string;
  /** Layer 2 special-day overrides keyed by `importantDateId -> characterId`. */
  specialDayOverrides?: Record<string, Record<string, SpecialDayOverride>>;
}

/** Split one legacy opening-narration string into paragraph-sized narrator messages. */
export function splitOpeningNarrationIntoMessages(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Keep only non-empty trimmed narrator message strings from arbitrary input. */
export function normalizeOpeningMessages(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const messages: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const message = item.trim();
    if (message) messages.push(message);
  }
  return messages;
}

/**
 * Resolve a legacy opening narration string and/or narrator message list into
 * the canonical city-tagged, total-length-clamped message list. Messages win
 * when present; legacy single-string narration is split into paragraphs.
 */
export function resolveOpeningMessages(
  text: string | null | undefined,
  messages: unknown,
  cityName?: string,
): string[] {
  const rawText = typeof text === 'string' ? text.trim() : '';
  const fromMessages = normalizeOpeningMessages(messages);
  const source =
    fromMessages.length > 0 ? fromMessages : splitOpeningNarrationIntoMessages(rawText);
  const openingMessages: string[] = [];
  let totalLength = 0;
  for (const rawMessage of source) {
    const message = cityName ? tagCityName(rawMessage, cityName) : rawMessage;
    if (!message) continue;
    const separator = openingMessages.length > 0 ? 2 : 0;
    const remaining = OPENING_NARRATION_MAX - totalLength - separator;
    if (remaining <= 0) break;
    const clipped = message.slice(0, remaining);
    if (!clipped.trim()) break;
    openingMessages.push(clipped);
    totalLength += separator + clipped.length;
    if (clipped.length < message.length) break;
  }
  return openingMessages;
}

/* ------------------------------------------------------------- date helpers */

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export interface IsoDateParts {
  year: number;
  month: number;
  day: number;
}

/** Parse a real `YYYY-MM-DD` calendar date (rejects rollovers like Feb 30). */
export function parseIsoDate(value: string): IsoDateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(2000, month - 1, day));
  date.setUTCFullYear(year);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function isValidStartDate(value: string): boolean {
  return parseIsoDate(value) !== null;
}

/** Today's local calendar date as `YYYY-MM-DD`. */
export function todayIsoDate(now: number = Date.now()): string {
  const date = new Date(now);
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Default Day-1 start date: Spring / March 1st of the current year. */
export function defaultStartDate(now: number = Date.now()): string {
  const year = String(new Date(now).getFullYear()).padStart(4, '0');
  return `${year}-03-01`;
}

/** Valid `YYYY-MM-DD` dates pass through; blank/invalid values fall back to Spring (March 1st). */
export function normalizeStartDate(value: string, now: number = Date.now()): string {
  const trimmed = value.trim();
  return isValidStartDate(trimmed) ? trimmed : defaultStartDate(now);
}

/** Full readable Day-1 date, e.g. `Thursday 17 December 2026`. */
export function formatStartDate(value: string, now: number = Date.now()): string {
  const parts = parseIsoDate(normalizeStartDate(value, now));
  if (!parts) return '';
  const date = new Date(Date.UTC(2000, parts.month - 1, parts.day));
  date.setUTCFullYear(parts.year);
  return `${WEEKDAYS[date.getUTCDay()]} ${parts.day} ${MONTHS[parts.month - 1]} ${parts.year}`;
}

/** UTC date for run day `day` (1-based) from a YYYY-MM-DD start date. */
function runDayDate(startDate: string, day: number, now: number = Date.now()): Date {
  const parts = parseIsoDate(normalizeStartDate(startDate, now));
  const date = new Date(Date.UTC(2000, parts ? parts.month - 1 : 0, parts ? parts.day : 1));
  if (parts) date.setUTCFullYear(parts.year);
  date.setUTCDate(date.getUTCDate() + Math.max(0, Math.trunc(day) - 1));
  return date;
}

/** Weekday of Day 1 (Monday-first). */
export function startWeekdayId(startDate: string, now: number = Date.now()): WeekdayId {
  // JS getUTCDay is 0=Sunday..6=Saturday; WEEKDAY_IDS is Monday-first.
  const jsDay = runDayDate(startDate, 1, now).getUTCDay();
  return WEEKDAY_IDS[(jsDay + 6) % 7]!;
}

/** Readable date for one run day, e.g. `Thursday 17 Dec`. */
export function formatRunDayDate(startDate: string, day: number, now: number = Date.now()): string {
  const date = runDayDate(startDate, day, now);
  return `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]!.slice(0, 3)}`;
}

/* ---------------------------------------------------------- draft creation */

/** Optional explicit initial selection; new games default to no places or cast selected. */
export interface SetupDraftSelection {
  placeIds?: readonly string[];
  characterIds?: readonly string[];
}

/**
 * Fresh wizard draft. By default the player starts with no places and no cast
 * selected - they add people and places for the run with the + Add buttons.
 * `selection` lets callers/tests pre-select from the library (places capped at
 * 50, unknown ids dropped, duplicates removed).
 */
export function createSetupDraft(
  city: Pick<
    CityRecord,
    | 'cityName'
    | 'premise'
    | 'styleGuide'
    | 'openingInstructions'
    | 'places'
    | 'districts'
    | 'seasonNotes'
    | 'importantDates'
  >,
  availableCharacterIds: readonly string[],
  now: number = Date.now(),
  characterBibles: Record<string, CharacterBible> = {},
  selection: SetupDraftSelection = {},
): SetupDraft {
  const places: Record<string, RunPlaceDraft> = {};
  for (const place of city.places) {
    places[place.id] = runPlaceFromLibrary(place);
  }
  const availableCharacters = new Set(availableCharacterIds);
  const uniqueCharacters = [
    ...new Set((selection.characterIds ?? []).filter((id) => availableCharacters.has(id))),
  ];
  const wantedPlaces = new Set(selection.placeIds ?? []);
  const placeIds = city.places
    .map((place) => place.id)
    .filter((id) => wantedPlaces.has(id))
    .slice(0, MAX_RUN_PLACES);
  const meters: Record<string, MeterDraft> = {};
  const characters: Record<string, CharacterBible> = {};
  const characterHomes: Record<string, CharacterHome> = {};
  const characterCalendars: Record<string, CharacterCalendarEvent[]> = {};
  const characterSummaries: Record<string, string> = {};
  for (const id of uniqueCharacters) {
    meters[id] = { affinity: 0, attraction: 0 };
    characters[id] = cloneBible(characterBibles[id] ?? createEmptyBible());
    characterHomes[id] = createEmptyCharacterHome();
    characterCalendars[id] = [];
    characterSummaries[id] = '';
  }
  return {
    city: {
      cityName: city.cityName,
      premise: city.premise,
      styleGuide: city.styleGuide,
      openingInstructions: city.openingInstructions,
      ...(city.seasonNotes ? { seasonNotes: { ...city.seasonNotes } } : null),
    },
    placeIds,
    places,
    apartment: { ...DEFAULT_APARTMENT },
    characterIds: uniqueCharacters,
    characters,
    characterHomes,
    characterCalendars,
    characterSummaries,
    protagonistCalendar: [],
    protagonist: {
      name: '',
      age: null,
      pronouns: '',
      bio: '',
      appearance: '',
      accentColor: DEFAULT_ACCENT_COLOR,
    },
    stats: {
      fitness: STARTING_STAT,
      appearance: STARTING_STAT,
      smarts: STARTING_STAT,
      charm: STARTING_STAT,
    },
    allowOverStatMax: false,
    skills: [],
    startDate: defaultStartDate(now),
    tone: DEFAULT_TONE,
    customTone: '',
    pace: DEFAULT_PACE,
    customPace: '',
    meters,
    relationships: {},
    saveTitle: '',
    saveTitleEdited: false,
    openingMessages: [],
    ...(city.importantDates ? { importantDates: city.importantDates.map((d) => ({ ...d })) } : null),
  };
}

/* ------------------------------------------------------- protagonist/title */

export function protagonistDisplayName(draft: SetupDraft): string {
  return draft.protagonist.name.trim() || 'unnamed';
}

export function protagonistDisplayPronouns(draft: SetupDraft): string {
  return draft.protagonist.pronouns.trim() || 'you';
}

/** Name used for the protagonist as a relationship target: entered name, else "Protagonist". */
export function protagonistRelationshipTargetName(draft: SetupDraft): string {
  return draft.protagonist.name.trim() || 'Protagonist';
}

/** Default save title before the player edits it: `<protagonist> — <city name>`. */
export function defaultSaveTitle(draft: SetupDraft, cityName: string): string {
  return `${protagonistDisplayName(draft)} — ${cityName}`.slice(0, SAVE_TITLE_MAX);
}

/** The title shown in Review: the edited value, or the live default when untouched. */
export function effectiveSaveTitle(draft: SetupDraft, cityName: string): string {
  return draft.saveTitleEdited ? draft.saveTitle : defaultSaveTitle(draft, cityName);
}

/* ----------------------------------------------------------- draft accessors */

export function statsTotal(stats: Stats): number {
  return STAT_IDS.reduce((total, id) => total + (Number.isFinite(stats[id]) ? stats[id] : 0), 0);
}

function clampStat(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(STAT_MAX, Math.round(value)));
}

/**
 * Sets one starting stat. By default it keeps the 65-point budget: if the new
 * value would push the total above 65, the other stats are reduced (highest
 * first, so the spread stays as even as possible) just enough to land on 65,
 * and if they have nothing left to give the edited stat stops at the budget.
 *
 * When `allowOverMax` is true (the Character Sheet's "Allow stats over maximum"
 * checkbox), the edited stat is simply set up to the 0-100 scale and the other
 * stats are left untouched, so the total may exceed 65.
 */
export function withStatValue(
  stats: Stats,
  id: StatId,
  rawValue: number,
  allowOverMax: boolean = false,
): Stats {
  const next: Stats = {
    fitness: clampStat(stats.fitness),
    appearance: clampStat(stats.appearance),
    smarts: clampStat(stats.smarts),
    charm: clampStat(stats.charm),
  };
  next[id] = clampStat(rawValue);
  if (allowOverMax) return next;
  const others = STAT_IDS.filter((statId) => statId !== id);
  let excess = statsTotal(next) - STAT_TOTAL;
  while (excess > 0) {
    let largest: StatId | null = null;
    for (const other of others) {
      if (next[other] <= 0) continue;
      if (largest === null || next[other] > next[largest]) largest = other;
    }
    if (largest === null) {
      next[id] = Math.max(0, next[id] - excess);
      break;
    }
    next[largest] -= 1;
    excess -= 1;
  }
  return next;
}

/**
 * Game-design status band for a stat value on the full 0-100 scale:
 * Bad 0-14, Average 15-29, Decent 30-49, Good 50-69, Excellent 70-89, Best 90-100.
 */
export function statQuality(value: number): string {
  if (!Number.isFinite(value)) return 'bad';
  const rounded = Math.round(value);
  if (rounded <= 14) return 'bad';
  if (rounded <= 29) return 'average';
  if (rounded <= 49) return 'decent';
  if (rounded <= 69) return 'good';
  if (rounded <= 89) return 'excellent';
  return 'best';
}

/** Skill level derived from the stored progress count. */
export function skillLevelLabel(progress: number): 'Beginner' | 'Adept' | 'Professional' {
  const count = Number.isFinite(progress) ? Math.max(1, Math.trunc(progress)) : 1;
  if (count >= 10) return 'Professional';
  if (count >= 4) return 'Adept';
  return 'Beginner';
}

export function normalizeSkillName(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/** Non-empty starting skill names, trimmed and space-collapsed, in slot order. */
export function normalizeStartingSkills(skills: readonly string[]): string[] {
  return skills.map(normalizeSkillName).filter((name) => name.length > 0);
}

export function clampMeter(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(METER_MIN, Math.min(METER_MAX, Math.round(value)));
}

export function normalizeMeter(raw: Partial<MeterDraft> | undefined): MeterDraft {
  return {
    affinity: clampMeter(typeof raw?.affinity === 'number' ? raw.affinity : 0),
    attraction: clampMeter(typeof raw?.attraction === 'number' ? raw.attraction : 0),
  };
}

export function meterFor(draft: SetupDraft, characterId: string): MeterDraft {
  return draft.meters[characterId] ?? { affinity: 0, attraction: 0 };
}

export function normalizeRelationshipSummary(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, RELATIONSHIP_SUMMARY_MAX);
}

export function normalizeRelationshipDetails(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, RELATIONSHIP_DETAILS_MAX);
}

/** Default text used for both summary and details while a relationship is Unknown. */
export function defaultUnknownRelationshipText(fromName: string, toName: string): string {
  const from = fromName.trim() || 'This character';
  const to = toName.trim() || 'them';
  return `${from} has not met ${to} yet.`;
}

export function normalizeRelationshipSetting(
  raw: Partial<RelationshipSetting> | undefined,
  names?: RelationshipNameDefaults,
): RelationshipSetting {
  const status = isRelationshipStatus(raw?.status) ? raw.status : DEFAULT_RELATIONSHIP_STATUS;
  const summary = normalizeRelationshipSummary(typeof raw?.summary === 'string' ? raw.summary : '');
  const details = normalizeRelationshipDetails(typeof raw?.details === 'string' ? raw.details : '');
  if (status === 'Unknown' && names) {
    const fallback = defaultUnknownRelationshipText(names.fromName, names.toName);
    return { status, summary: fallback, details: fallback };
  }
  return { status, summary, details };
}

export function relationshipFor(
  draft: SetupDraft,
  fromId: string,
  toId: string,
): RelationshipSetting {
  return normalizeRelationshipSetting(draft.relationships[fromId]?.[toId]);
}

/** True when any directional relationship of the selected cast is non-default. */
export function hasManualRelationships(draft: SetupDraft): boolean {
  const selected = [...new Set(draft.characterIds)];
  const isNonDefault = (setting: RelationshipSetting | undefined): boolean =>
    Boolean(
      setting &&
      (setting.status !== DEFAULT_RELATIONSHIP_STATUS ||
        setting.summary.trim() !== '' ||
        setting.details.trim() !== ''),
    );
  for (const from of selected) {
    const targets = [...selected.filter((to) => to !== from), PROTAGONIST_RELATIONSHIP_ID];
    for (const to of targets) {
      if (isNonDefault(draft.relationships[from]?.[to])) return true;
    }
  }
  return false;
}

function runImagesFromLibrary(place: CityPlace): RunPlaceImage[] {
  const images: RunPlaceImage[] = [];
  for (const time of TIME_OF_DAY_IDS) {
    const image = (place.images ?? []).find((item) => item.time === time);
    if (image) images.push({ time, name: image.name, file: image.file });
  }
  return images;
}

/** Fresh run-only copy of a library place (used on draft creation, add and reset). */
export function runPlaceFromLibrary(place: CityPlace): RunPlaceDraft {
  return {
    name: place.name,
    icon: place.icon,
    color: normalizePlaceColor(place.color),
    summary: place.summary,
    description: place.description,
    images: runImagesFromLibrary(place),
    minorCharacters: normalizeMinorCharacters(place.minorCharacters).map((minor) => ({
      ...minor,
    })),
  };
}

function sameRunImages(left: readonly RunPlaceImage[], right: readonly RunPlaceImage[]): boolean {
  if (left.length !== right.length) return false;
  for (const time of TIME_OF_DAY_IDS) {
    const a = left.find((image) => image.time === time);
    const b = right.find((image) => image.time === time);
    if (!a || !b) {
      if (a || b) return false;
      continue;
    }
    if (
      a.name !== b.name ||
      (a.file ?? '') !== (b.file ?? '') ||
      (a.dataUrl ?? '') !== (b.dataUrl ?? '')
    ) {
      return false;
    }
  }
  return true;
}

export function runPlaceFor(draft: SetupDraft, place: CityPlace): RunPlaceDraft {
  return draft.places[place.id] ?? runPlaceFromLibrary(place);
}

/** One generated character home exposed as a run location. */
export interface CharacterHomeLocation {
  characterId: string;
  /** Stable raw run-place id used by calendar entries. */
  id: string;
  name: string;
  summary: string;
  description: string;
}

/** Run-place copy representing a generated character home. */
export function characterHomePlaceDraft(home: CharacterHome): RunPlaceDraft {
  return {
    name: home.name,
    icon: 'home',
    color: DEFAULT_PLACE_COLOR,
    summary: home.summary,
    description: home.description,
    images: [],
    minorCharacters: [],
  };
}

/** Generated character homes (one non-empty home per selected cast member) as locations. */
export function characterHomeLocations(
  draft: Pick<SetupDraft, 'characterIds' | 'characterHomes'>,
): CharacterHomeLocation[] {
  const out: CharacterHomeLocation[] = [];
  const seen = new Set<string>();
  for (const characterId of draft.characterIds) {
    if (seen.has(characterId)) continue;
    seen.add(characterId);
    const home = normalizeCharacterHome(draft.characterHomes?.[characterId]);
    if (characterHomeIsEmpty(home) || !home.name.trim()) continue;
    out.push({
      characterId,
      id: characterHomePlaceId(characterId),
      name: home.name,
      summary: home.summary,
      description: home.description,
    });
  }
  return out;
}

/** Keep generated character homes saved in the draft's run places map. */
export function syncCharacterHomePlaces(draft: SetupDraft): SetupDraft {
  const places: Record<string, RunPlaceDraft> = { ...draft.places };
  for (const characterId of new Set(draft.characterIds)) {
    const home = normalizeCharacterHome(draft.characterHomes?.[characterId]);
    const placeId = characterHomePlaceId(characterId);
    if (characterHomeIsEmpty(home) || !home.name.trim()) {
      delete places[placeId];
      continue;
    }
    places[placeId] = characterHomePlaceDraft(home);
  }
  return { ...draft, places };
}

/** Snapshot place for a generated character home (regular private location, not the apartment). */
export function characterHomeSnapshotPlace(
  characterId: string,
  rawHome: CharacterHome,
  cityName?: string,
): SnapshotPlace | null {
  const home = normalizeCharacterHome(rawHome);
  if (characterHomeIsEmpty(home) || !home.name.trim()) return null;
  const tag = (value: string): string => (cityName ? tagCityName(value, cityName) : value);
  const description = tag(home.description.trim()).slice(0, PLACE_LIMITS.description);
  const summary = (tag(home.summary.trim()) || description.slice(0, PLACE_LIMITS.summary)).slice(
    0,
    PLACE_LIMITS.summary,
  );
  return {
    id: characterHomePlaceId(characterId),
    name: tag(home.name.trim()).slice(0, PLACE_LIMITS.name),
    icon: 'home',
    color: DEFAULT_PLACE_COLOR,
    summary,
    description,
    images: [],
    minorCharacters: [],
    backdrop: 'apartment',
    access: 'private',
    discovered: false,
  };
}

/** True when a run copy differs from its city library place (content-wise). */
export function isPlaceEdited(draft: SetupDraft, place: CityPlace): boolean {
  const run = draft.places[place.id];
  if (!run) return false;
  return (
    run.name.trim() !== place.name.trim() ||
    run.icon !== place.icon ||
    normalizePlaceColor(run.color) !== normalizePlaceColor(place.color) ||
    !sameRunImages(run.images ?? [], runImagesFromLibrary(place)) ||
    !minorCharactersEqual(run.minorCharacters ?? [], place.minorCharacters ?? []) ||
    run.summary.trim() !== place.summary.trim() ||
    run.description.trim() !== place.description.trim()
  );
}

/** Ids of selected places whose run copy was edited. */
export function editedPlaceIds(draft: SetupDraft, city: Pick<CityRecord, 'places'>): string[] {
  const byId = new Map(city.places.map((place) => [place.id, place]));
  return draft.placeIds.filter((id) => {
    const place = byId.get(id);
    return place ? isPlaceEdited(draft, place) : false;
  });
}

/* -------------------------------------------------------------- validation */

export interface PlaceFieldErrors {
  name?: string;
  summary?: string;
  description?: string;
  minorCharacters?: string;
  /** Per-minor-character field errors keyed by minor-character id. */
  minorCharacterErrors?: Record<string, MinorCharacterErrors>;
}

export interface SetupErrors {
  cityName?: string;
  cityPremise?: string;
  cityStyleGuide?: string;
  cityOpening?: string;
  places?: string;
  placeErrors?: Record<string, PlaceFieldErrors>;
  apartmentName?: string;
  apartmentRent?: string;
  apartmentSummary?: string;
  apartmentDescription?: string;
  cast?: string;
  protagonistName?: string;
  protagonistAge?: string;
  protagonistPronouns?: string;
  protagonistBio?: string;
  protagonistAppearance?: string;
  protagonistColor?: string;
  stats?: string;
  skills?: string;
  tone?: string;
  pace?: string;
  meters?: string;
  relationshipErrors?: Record<string, string>;
  saveTitle?: string;
}

function tooLong(value: string, max: number, label: string): string | undefined {
  return value.trim().length > max ? `${label} can be at most ${max} characters.` : undefined;
}

/**
 * Pure validation of the whole wizard draft. Errors are field-keyed; Review
 * uses the same validation before Start. Blank/invalid start dates never
 * error — they fall back to today (see normalizeStartDate).
 */
export function validateSetup(draft: SetupDraft, city: Pick<CityRecord, 'places'>): SetupErrors {
  const errors: SetupErrors = {};

  /* ------------------------------------------------------------- the city */
  const cityName = draft.city.cityName.trim();
  if (!cityName) errors.cityName = 'City name is required.';
  else {
    const issue = tooLong(cityName, CITY_LIMITS.cityName, 'City name');
    if (issue) errors.cityName = issue;
  }
  const cityText = (
    key: 'premise' | 'styleGuide' | 'openingInstructions',
    messageKey: 'cityPremise' | 'cityStyleGuide' | 'cityOpening',
    label: string,
    max: number,
  ): void => {
    const value = draft.city[key].trim();
    if (!value) errors[messageKey] = `${label} is required.`;
    else {
      const issue = tooLong(value, max, label);
      if (issue) errors[messageKey] = issue;
    }
  };
  cityText('premise', 'cityPremise', 'Premise', CITY_LIMITS.premise);
  cityText('styleGuide', 'cityStyleGuide', 'Style guide', CITY_LIMITS.styleGuide);
  cityText('openingInstructions', 'cityOpening', 'Opening', CITY_LIMITS.openingInstructions);

  /* ------------------------------------------- places & apartment (run) */
  if (draft.placeIds.length === 0) {
    errors.places = 'Select at least one place for this run.';
  } else if (draft.placeIds.length > MAX_RUN_PLACES) {
    errors.places = `Choose at most ${MAX_RUN_PLACES} places for this run.`;
  }

  const libraryById = new Map(city.places.map((place) => [place.id, place]));
  const seenPlaceIds = new Set<string>();
  const placeErrors: Record<string, PlaceFieldErrors> = {};
  for (const id of draft.placeIds) {
    if (seenPlaceIds.has(id)) continue;
    seenPlaceIds.add(id);
    const place = libraryById.get(id);
    if (!place) {
      errors.places ??= 'A selected place is no longer in the city library.';
      continue;
    }
    const run = draft.places[id];
    if (!run) {
      placeErrors[id] = { name: 'This place has no run copy. Reset it from the city library.' };
      continue;
    }
    const field: PlaceFieldErrors = {};
    const name = run.name.trim();
    if (!name) field.name = 'Place name is required.';
    else {
      const issue = tooLong(name, PLACE_LIMITS.name, 'Place name');
      if (issue) field.name = issue;
    }
    const summary = run.summary.trim();
    if (!summary) field.summary = 'Place summary is required.';
    else {
      const issue = tooLong(summary, PLACE_LIMITS.summary, 'Place summary');
      if (issue) field.summary = issue;
    }
    const description = run.description.trim();
    if (!description) field.description = 'Place description is required.';
    else {
      const issue = tooLong(description, PLACE_LIMITS.description, 'Place description');
      if (issue) field.description = issue;
    }
    const minorList = run.minorCharacters ?? [];
    const minorErrors = validateMinorCharacters(minorList);
    const minorErrorMap: Record<string, MinorCharacterErrors> = {};
    minorList.forEach((minor, index) => {
      const entryErrors = minorErrors[index];
      if (entryErrors && (entryErrors.name || entryErrors.summary)) {
        minorErrorMap[minor.id] = entryErrors;
      }
    });
    if (Object.keys(minorErrorMap).length > 0) {
      field.minorCharacters = 'Fix the highlighted minor characters before continuing.';
      field.minorCharacterErrors = minorErrorMap;
    }
    if (Object.keys(field).length > 0) placeErrors[id] = field;
  }
  if (Object.keys(placeErrors).length > 0) errors.placeErrors = placeErrors;

  const apartment = draft.apartment;
  if (!apartment.name.trim()) errors.apartmentName = 'Apartment name is required.';
  else {
    const issue = tooLong(apartment.name, APARTMENT_LIMITS.name, 'Apartment name');
    if (issue) errors.apartmentName = issue;
  }
  if (
    !Number.isInteger(apartment.rent) ||
    apartment.rent < APARTMENT_LIMITS.rentMin ||
    apartment.rent > APARTMENT_LIMITS.rentMax
  ) {
    errors.apartmentRent = 'Rent must be a whole number from $1 to $10,000.';
  }
  if (!apartment.summary.trim()) errors.apartmentSummary = 'Apartment summary is required.';
  else {
    const issue = tooLong(apartment.summary, APARTMENT_LIMITS.summary, 'Apartment summary');
    if (issue) errors.apartmentSummary = issue;
  }
  if (!apartment.description.trim()) {
    errors.apartmentDescription = 'Apartment description is required.';
  } else {
    const issue = tooLong(
      apartment.description,
      APARTMENT_LIMITS.description,
      'Apartment description',
    );
    if (issue) errors.apartmentDescription = issue;
  }

  /* ----------------------------------------------------------- characters */
  if (draft.characterIds.length === 0) {
    errors.cast = 'Select at least one character for the run’s major cast.';
  }

  /* ----------------------------------------------------------- protagonist */
  const protagonist = draft.protagonist;
  {
    const issue = tooLong(protagonist.name, PROTAGONIST_LIMITS.name, 'Name');
    if (issue) errors.protagonistName = issue;
  }
  if (
    protagonist.age !== null &&
    (!Number.isInteger(protagonist.age) ||
      protagonist.age < PROTAGONIST_LIMITS.ageMin ||
      protagonist.age > PROTAGONIST_LIMITS.ageMax)
  ) {
    errors.protagonistAge = `Age must be a whole number from ${PROTAGONIST_LIMITS.ageMin} to ${PROTAGONIST_LIMITS.ageMax}.`;
  }
  {
    const issue = tooLong(protagonist.pronouns, PROTAGONIST_LIMITS.pronouns, 'Pronouns');
    if (issue) errors.protagonistPronouns = issue;
  }
  {
    const issue = tooLong(protagonist.appearance, PROTAGONIST_LIMITS.appearance, 'Appearance');
    if (issue) errors.protagonistAppearance = issue;
  }
  {
    const issue = tooLong(protagonist.bio, PROTAGONIST_LIMITS.bio, 'Bio');
    if (issue) errors.protagonistBio = issue;
  }
  if (normalizeHex(protagonist.accentColor) === null) {
    errors.protagonistColor = 'Choose a valid accent color (like #e0a066).';
  }

  /* -------------------------------------------------------- character sheet */
  {
    let statsValid = true;
    for (const id of STAT_IDS) {
      const value = draft.stats[id];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        statsValid = false;
        break;
      }
    }
    if (!statsValid) {
      errors.stats = 'Each stat must be a whole number of 0 or more.';
    } else if (draft.allowOverStatMax !== true) {
      const total = statsTotal(draft.stats);
      if (total > STAT_TOTAL) {
        errors.stats = `Stats must total at most ${STAT_TOTAL} (currently ${total}).`;
      }
    }
  }
  {
    const names = normalizeStartingSkills(draft.skills);
    const seen = new Set<string>();
    for (const name of names) {
      if (name.length > SKILL_NAME_MAX) {
        errors.skills = `Skill names can be at most ${SKILL_NAME_MAX} characters.`;
        break;
      }
      if (name.split(' ').length > SKILL_WORD_MAX) {
        errors.skills = `Use ${SKILL_WORD_MAX} words or fewer for each starting skill.`;
        break;
      }
      const key = name.toLowerCase();
      if (seen.has(key)) {
        errors.skills = 'Starting skills must be unique.';
        break;
      }
      seen.add(key);
    }
  }

  /* ------------------------------------------------------------ tone & pace */
  if (draft.tone === CUSTOM_OPTION_ID) {
    if (!draft.customTone.trim()) {
      errors.tone = 'Describe your custom tone.';
    } else {
      const issue = tooLong(draft.customTone, CUSTOM_TONE_MAX, 'Custom tone');
      if (issue) errors.tone = issue;
    }
  } else if (!(TONE_IDS as readonly string[]).includes(draft.tone)) {
    errors.tone = 'Choose a tone.';
  }
  if (draft.pace === CUSTOM_OPTION_ID) {
    if (!draft.customPace.trim()) {
      errors.pace = 'Describe your custom pace.';
    } else {
      const issue = tooLong(draft.customPace, CUSTOM_PACE_MAX, 'Custom pace');
      if (issue) errors.pace = issue;
    }
  } else if (!(PACE_IDS as readonly string[]).includes(draft.pace)) {
    errors.pace = 'Choose a pace.';
  }

  /* ---------------------------------------------------------- relationships */
  const selectedIds = [...new Set(draft.characterIds)];
  const selectedSet = new Set(selectedIds);
  for (const id of selectedIds) {
    const meter = draft.meters[id];
    if (!meter) continue;
    const valid = (value: number): boolean =>
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= METER_MIN &&
      value <= METER_MAX;
    if (!valid(meter.affinity) || !valid(meter.attraction)) {
      errors.meters = `Affinity and Attraction must be whole numbers from ${METER_MIN} to ${METER_MAX}.`;
      break;
    }
  }
  const relationshipErrors: Record<string, string> = {};
  const checkRelationshipSetting = (
    from: string,
    to: string,
    setting: RelationshipSetting | undefined,
  ): void => {
    if (!setting) return;
    const key = `${from}>${to}`;
    if (!isRelationshipStatus(setting.status)) {
      relationshipErrors[key] = 'Choose a valid relationship status.';
    } else if (setting.summary.trim().length > RELATIONSHIP_SUMMARY_MAX) {
      relationshipErrors[key] =
        `Relationship summaries can be at most ${RELATIONSHIP_SUMMARY_MAX} characters.`;
    } else if (setting.details.trim().length > RELATIONSHIP_DETAILS_MAX) {
      relationshipErrors[key] =
        `Relationship details can be at most ${RELATIONSHIP_DETAILS_MAX} characters.`;
    }
  };
  for (const from of selectedIds) {
    const row = draft.relationships[from];
    if (!row) continue;
    for (const to of Object.keys(row)) {
      if (to === from) continue;
      if (!selectedSet.has(to) && to !== PROTAGONIST_RELATIONSHIP_ID) continue;
      checkRelationshipSetting(from, to, row[to]);
    }
  }
  if (Object.keys(relationshipErrors).length > 0) errors.relationshipErrors = relationshipErrors;

  /* ----------------------------------------------------------------- review */
  if (draft.saveTitleEdited) {
    const title = draft.saveTitle.trim();
    if (!title) errors.saveTitle = 'Save title is required.';
    else {
      const issue = tooLong(title, SAVE_TITLE_MAX, 'Save title');
      if (issue) errors.saveTitle = issue;
    }
  }

  return errors;
}

/** Human-readable error messages for one step, in field order, deduplicated. */
export function stepErrorMessages(step: WizardStepId, errors: SetupErrors): string[] {
  const out: string[] = [];
  const push = (message: string | undefined): void => {
    if (message && !out.includes(message)) out.push(message);
  };
  const pushRecord = (record: Record<string, string | undefined> | undefined): void => {
    if (!record) return;
    for (const value of Object.values(record)) push(value);
  };

  switch (step) {
    case 'city':
      push(errors.cityName);
      push(errors.cityPremise);
      push(errors.cityStyleGuide);
      push(errors.cityOpening);
      push(errors.places);
      for (const field of Object.values(errors.placeErrors ?? {})) {
        push(field.name);
        push(field.summary);
        push(field.description);
        push(field.minorCharacters);
      }
      break;
    case 'characters':
      push(errors.cast);
      break;
    case 'protagonist':
      push(errors.protagonistName);
      push(errors.protagonistAge);
      push(errors.protagonistPronouns);
      push(errors.protagonistColor);
      push(errors.protagonistAppearance);
      push(errors.protagonistBio);
      push(errors.apartmentName);
      push(errors.apartmentRent);
      push(errors.apartmentSummary);
      push(errors.apartmentDescription);
      break;
    case 'sheet':
      push(errors.stats);
      push(errors.skills);
      break;
    case 'tone':
      push(errors.tone);
      push(errors.pace);
      break;
    case 'relationships':
      push(errors.meters);
      pushRecord(errors.relationshipErrors);
      break;
    case 'generate':
      break;
    case 'review':
      push(errors.saveTitle);
      break;
  }
  return out;
}

/** Every error message across the eight steps, in step order, deduplicated. */
export function allErrorMessages(errors: SetupErrors): string[] {
  const out: string[] = [];
  for (const step of WIZARD_STEPS) {
    for (const message of stepErrorMessages(step.id, errors)) {
      if (!out.includes(message)) out.push(message);
    }
  }
  return out;
}

/* -------------------------------------------------------- run snapshot builder */

export interface SnapshotPlace {
  id: string;
  name: string;
  icon: PlaceIconId;
  color: string;
  summary: string;
  description: string;
  /** Optional district id (references `snapshot.city.districts`). */
  districtId?: string;
  images: RunPlaceImage[];
  minorCharacters: MinorCharacter[];
  backdrop: BackdropPreset;
  /** Run-snapshot home fields (apartment only). */
  home?: boolean;
  locked?: boolean;
  rent?: number;
  /** Access visibility: homes are private, other places default to public. */
  access?: PlaceAccess;
  /** Flag: has the protagonist discovered this location yet? */
  discovered: boolean;
}

export interface SnapshotProtagonist {
  name: string;
  age?: number;
  pronouns: string;
  bio: string;
  appearance: string;
  accentColor: string;
  stats: Stats;
  /** Starting skills, each at Beginner (progress 1). */
  skills: { id: string; name: string; progress: number }[];
  /** The player's own calendar (the only calendar shown in the Calendar app). */
  calendar: CharacterCalendarEvent[];
}

/**
 * One selected major character in the save cast. After the game starts this is
 * the live character structure: their profile (formerly the bible) can update
 * during play, alongside their meters, relationships, home and own calendar.
 */
export const UNKNOWN_CAST_NAME = '???';

/** Display name for a cast member: `'???'` until the protagonist knows their name. */
export function displayCastName(
  member: { name: string; knowsName?: boolean },
  fallback = '',
): string {
  if (member.knowsName === false) return UNKNOWN_CAST_NAME;
  return member.name.trim() || fallback;
}

export interface SnapshotCastMember extends CharacterBible {
  affinity: number;
  attraction: number;
  /** Directional views of every other selected major character. */
  relationships: Record<string, RelationshipSetting>;
  /** How this cast member sees and what they think of the protagonist. */
  protagonistRelationship: RelationshipSetting;
  /** Generated private home location id in `snapshot.city.places` (`home_<castId>`), or null. */
  homeLocationId: string | null;
  /** Default 21-slot weekly schedule (weekday × time → placeId | 'floating'). */
  schedule: WeeklySchedule;
  /** This character's own once-off calendar overrides. */
  calendar: CharacterCalendarEvent[];
  /** Cast-only short summary, generated in Generate and updated after scenes. */
  summary: string;
  /** Concrete memories this character keeps from ended scenes (optional for older saves). */
  memories?: string[];
  /** Flag: has this cast member met the protagonist in play yet? */
  metProtagonist: boolean;
  /** Flag: does the protagonist know this cast member's name yet? */
  knowsName: boolean;
  /** Flag: has this cast member given their contact info to the protagonist yet? */
  gaveContactInfo: boolean;
  /** Currently worn outfit id (from the character library); omitted = default outfit. */
  outfitId?: string;
}

export interface NewGameSnapshot {
  saveTitle: string;
  startDate: string;
  tone: ToneChoiceId;
  customTone: string;
  pace: PaceChoiceId;
  customPace: string;
  /** Ordered narrator messages for the first morning (with the {{city}} tag). */
  openingMessages: string[];
  city: {
    cityName: string;
    premise: string;
    styleGuide: string;
    openingInstructions: string;
    places: SnapshotPlace[];
    startingHomePlaceId: 'apartment';
    /** Optional neighborhood/district definitions for future map and grouping support. */
    districts?: CityDistrict[];
    /** Optional annual holidays, local events, and seasonal happenings (Phase 2). */
    importantDates?: ImportantDate[];
    /** Optional per-season city atmosphere notes (Phase 2). */
    seasonNotes?: CitySeasonNotes;
    /** Inclusive end date (`YYYY-MM-DD`) of the latest generated season window. */
    importantDatesGeneratedThrough?: string;
    /** Layer 2 special-day overrides keyed by `importantDateId -> characterId`. */
    specialDayOverrides?: Record<string, Record<string, SpecialDayOverride>>;
  };
  castIds: string[];
  /** Selected major characters, each holding their live profile and own calendar. */
  cast: Record<string, SnapshotCastMember>;
  protagonist: SnapshotProtagonist;
  startingBalance: number;
  rent: number;
  apartment: ApartmentDraft;
}

const BACKDROP_PRESETS = new Set<string>(BACKDROP_IDS);

function safeBackdrop(value: unknown): BackdropPreset {
  return typeof value === 'string' && BACKDROP_PRESETS.has(value)
    ? (value as BackdropPreset)
    : 'cafe';
}

function safeStat(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : STARTING_STAT;
}

/**
 * Build the run-only snapshot from a valid wizard draft:
 * - the apartment becomes the home place `{ id: 'apartment', home: true,
 *   locked: true, rent, backdrop: 'apartment', name, summary, description }`;
 * - up to 50 selected library destinations follow as deep copies (including
 *   their run-only edits);
 * - generated character homes follow as private snapshot locations (`home_<castId>`);
 * - relationships include every other selected cast member and the protagonist
 *   (Unknown relationships default summary/details to "<from> has not met <to> yet.");
 *   meters default 0 and are clamped to −100…+100;
 * - every cast member holds their live profile (formerly the bible), home and
 *   own calendar inside the cast structure; the protagonist holds their own
 *   calendar too;
 * - skills keep every normalized unique name at progress 1 (Beginner);
 * - blank/invalid start dates fall back to today.
 */
export function buildNewGameSnapshot(
  draft: SetupDraft,
  city: Pick<
    CityRecord,
    'cityName' | 'premise' | 'styleGuide' | 'openingInstructions' | 'places' | 'districts'
  >,
  now: number = Date.now(),
): NewGameSnapshot {
  const cityName = draft.city.cityName.trim() || city.cityName.trim() || DEFAULT_CITY_NAME;
  const premise = tagCityName(draft.city.premise.trim() || city.premise, cityName).slice(
    0,
    CITY_LIMITS.premise,
  );
  const styleGuide = tagCityName(draft.city.styleGuide.trim() || city.styleGuide, cityName).slice(
    0,
    CITY_LIMITS.styleGuide,
  );
  const openingInstructions = tagCityName(
    draft.city.openingInstructions.trim() || city.openingInstructions,
    cityName,
  ).slice(0, CITY_LIMITS.openingInstructions);
  const apartment = draft.apartment;
  const rent =
    Number.isInteger(apartment.rent) &&
    apartment.rent >= APARTMENT_LIMITS.rentMin &&
    apartment.rent <= APARTMENT_LIMITS.rentMax
      ? apartment.rent
      : APARTMENT_DEFAULT_RENT;
  const apartmentName =
    tagCityName(apartment.name.trim(), cityName).slice(0, APARTMENT_LIMITS.name) ||
    DEFAULT_APARTMENT.name;
  const apartmentSummary =
    tagCityName(apartment.summary.trim(), cityName).slice(0, APARTMENT_LIMITS.summary) ||
    DEFAULT_APARTMENT.summary;
  const apartmentDescription =
    tagCityName(apartment.description.trim(), cityName).slice(0, APARTMENT_LIMITS.description) ||
    DEFAULT_APARTMENT.description;

  const places: SnapshotPlace[] = [
    {
      id: 'apartment',
      name: apartmentName,
      summary: apartmentSummary,
      description: apartmentDescription,
      icon: 'home',
      color: DEFAULT_PLACE_COLOR,
      images: [],
      minorCharacters: [],
      backdrop: 'apartment',
      home: true,
      locked: true,
      rent,
      access: 'private',
      // The protagonist starts inside their own apartment, so it is discovered;
      // selected destinations begin undiscovered until play reveals them.
      discovered: true,
    },
  ];

  const libraryById = new Map(city.places.map((place) => [place.id, place]));
  const seenPlaces = new Set<string>();
  let destinationCount = 0;
  for (const id of draft.placeIds) {
    if (destinationCount >= MAX_RUN_PLACES) break;
    if (seenPlaces.has(id)) continue;
    const place = libraryById.get(id);
    if (!place) continue;
    seenPlaces.add(id);
    const run = runPlaceFor(draft, place);
    const name = tagCityName(run.name.trim(), cityName).slice(0, PLACE_LIMITS.name);
    const description = tagCityName(run.description.trim(), cityName).slice(
      0,
      PLACE_LIMITS.description,
    );
    const summary = (
      tagCityName(run.summary.trim(), cityName) || description.slice(0, PLACE_LIMITS.summary)
    ).slice(0, PLACE_LIMITS.summary);
    const backdrop = safeBackdrop(place.backdrop);
    places.push({
      id: place.id,
      name,
      icon: normalizePlaceIcon(run.icon, backdrop),
      color: normalizePlaceColor(run.color),
      summary,
      description,
      ...(place.districtId ? { districtId: place.districtId } : null),
      images: (run.images ?? []).map((image) => ({ ...image })),
      minorCharacters: (run.minorCharacters ?? []).map((minor) => ({ ...minor })),
      backdrop,
      access: 'public',
      discovered: false,
    });
    destinationCount += 1;
  }

  // Generated character homes are valid run locations too (calendar entries may
  // reference them by their stable home_<castId> id). They are private places,
  // so they start undiscovered and do not count against the destination cap.
  for (const home of characterHomeLocations(draft)) {
    if (seenPlaces.has(home.id)) continue;
    seenPlaces.add(home.id);
    const homePlace = characterHomeSnapshotPlace(home.characterId, home, cityName);
    if (homePlace) places.push(homePlace);
  }

  const protagonist = draft.protagonist;
  const accentColor = normalizeHex(protagonist.accentColor) ?? DEFAULT_ACCENT_COLOR;
  const age =
    protagonist.age !== null &&
    Number.isInteger(protagonist.age) &&
    protagonist.age >= PROTAGONIST_LIMITS.ageMin &&
    protagonist.age <= PROTAGONIST_LIMITS.ageMax
      ? protagonist.age
      : null;
  const skillNames = normalizeStartingSkills(draft.skills);
  const seenSkills = new Set<string>();
  const skills: SnapshotProtagonist['skills'] = [];
  for (const name of skillNames) {
    const key = name.toLowerCase();
    if (seenSkills.has(key)) continue;
    seenSkills.add(key);
    skills.push({ id: `skill_${skills.length + 1}`, name, progress: 1 });
  }

  const castIds = [...new Set(draft.characterIds)];
  const normalizedStartDate = normalizeStartDate(draft.startDate, now);
  const calendarOwners = [
    PROTAGONIST_CALENDAR_OWNER,
    ...castIds.filter((id) => id !== PROTAGONIST_CALENDAR_OWNER),
  ];
  const rawCalendarMap: CalendarOwnerMap = {
    [PROTAGONIST_CALENDAR_OWNER]: draft.protagonistCalendar ?? [],
  };
  for (const id of castIds) {
    if (id === PROTAGONIST_CALENDAR_OWNER) continue;
    rawCalendarMap[id] = draft.characterCalendars?.[id] ?? [];
  }
  const syncedCalendars = reconcileCalendarMap(rawCalendarMap, calendarOwners, normalizedStartDate);
  const castProfiles: Record<string, CharacterBible> = {};
  for (const id of castIds) {
    castProfiles[id] = normalizeBible(draft.characters[id] ?? createEmptyBible());
  }
  const allowedPlaceIds = new Set(places.map((place) => place.id));
  const cast: Record<string, SnapshotCastMember> = {};
  for (const id of castIds) {
    const meter = normalizeMeter(draft.meters[id]);
    const profile = castProfiles[id]!;
    const fromName = profile.name.trim() || id;
    const relationships: Record<string, RelationshipSetting> = {};
    for (const other of castIds) {
      if (other === id) continue;
      const toName = castProfiles[other]?.name.trim() || other;
      relationships[other] = normalizeRelationshipSetting(draft.relationships[id]?.[other], {
        fromName,
        toName,
      });
    }
    const generatedHome = normalizeCharacterHome(draft.characterHomes?.[id]);
    const homeLocationId =
      characterHomeIsEmpty(generatedHome) || !generatedHome.name.trim()
        ? null
        : characterHomePlaceId(id);
    const protagonistName = protagonistRelationshipTargetName(draft);
    cast[id] = {
      ...profile,
      affinity: meter.affinity,
      attraction: meter.attraction,
      relationships,
      protagonistRelationship: normalizeRelationshipSetting(
        draft.relationships[id]?.[PROTAGONIST_RELATIONSHIP_ID],
        { fromName, toName: protagonistName },
      ),
      homeLocationId,
      schedule: normalizeWeeklySchedule(draft.characterSchedules?.[id], {
        allowedPlaceIds,
        homeLocationId,
      }),
      calendar: syncedCalendars[id] ?? [],
      summary: normalizeCastSummary(draft.characterSummaries?.[id] ?? '', cityName),
      // A new run starts with nobody met, no names known and no contact details exchanged.
      metProtagonist: false,
      knowsName: false,
      gaveContactInfo: false,
    };
  }

  const title = effectiveSaveTitle(draft, cityName).trim() || defaultSaveTitle(draft, cityName);
  const tone: ToneChoiceId =
    draft.tone === CUSTOM_OPTION_ID
      ? draft.customTone.trim()
        ? CUSTOM_OPTION_ID
        : DEFAULT_TONE
      : (TONE_IDS as readonly string[]).includes(draft.tone)
        ? draft.tone
        : DEFAULT_TONE;
  const pace: PaceChoiceId =
    draft.pace === CUSTOM_OPTION_ID
      ? draft.customPace.trim()
        ? CUSTOM_OPTION_ID
        : DEFAULT_PACE
      : (PACE_IDS as readonly string[]).includes(draft.pace)
        ? draft.pace
        : DEFAULT_PACE;
  const customTone =
    tone === CUSTOM_OPTION_ID ? draft.customTone.trim().slice(0, CUSTOM_TONE_MAX) : '';
  const customPace =
    pace === CUSTOM_OPTION_ID ? draft.customPace.trim().slice(0, CUSTOM_PACE_MAX) : '';
  const legacyOpening = (draft as SetupDraft & { openingNarration?: unknown }).openingNarration;
  const openingMessages = resolveOpeningMessages(
    typeof legacyOpening === 'string' ? legacyOpening : undefined,
    draft.openingMessages,
    cityName,
  );

  const seasonNotes = normalizeCitySeasonNotes(draft.city.seasonNotes);
  const importantDates = normalizeImportantDates(draft.importantDates, cityName);
  const importantDatesGeneratedThrough = draft.importantDatesGeneratedThrough?.trim() || undefined;
  const specialDayOverrides = draft.specialDayOverrides;

  return {
    saveTitle: title.slice(0, SAVE_TITLE_MAX),
    startDate: normalizedStartDate,
    tone,
    customTone,
    pace,
    customPace,
    openingMessages,
    city: {
      cityName,
      premise,
      styleGuide,
      openingInstructions,
      places,
      startingHomePlaceId: 'apartment',
      ...(city.districts && city.districts.length > 0
        ? { districts: city.districts.map((district) => ({ ...district })) }
        : null),
      ...(Object.keys(seasonNotes).length > 0 ? { seasonNotes } : null),
      ...(importantDates.length > 0 ? { importantDates } : null),
      ...(importantDatesGeneratedThrough ? { importantDatesGeneratedThrough } : null),
      ...(specialDayOverrides && Object.keys(specialDayOverrides).length > 0
        ? { specialDayOverrides }
        : null),
    },
    castIds,
    cast,
    protagonist: {
      name: protagonist.name.trim() || 'unnamed',
      ...(age !== null ? { age } : {}),
      pronouns: protagonist.pronouns.trim() || 'you',
      bio: tagCityName(protagonist.bio.trim(), cityName).slice(0, PROTAGONIST_LIMITS.bio),
      appearance: tagCityName(protagonist.appearance.trim(), cityName).slice(
        0,
        PROTAGONIST_LIMITS.appearance,
      ),
      accentColor,
      stats: {
        fitness: safeStat(draft.stats.fitness),
        appearance: safeStat(draft.stats.appearance),
        smarts: safeStat(draft.stats.smarts),
        charm: safeStat(draft.stats.charm),
      },
      skills,
      calendar: syncedCalendars[PROTAGONIST_CALENDAR_OWNER] ?? [],
    },
    startingBalance: STARTING_BALANCE,
    rent,
    apartment: {
      name: apartmentName,
      rent,
      summary: apartmentSummary,
      description: apartmentDescription,
    },
  };
}
