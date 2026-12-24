/**
 * End-of-scene summary request.
 *
 * Sends the scene's context and full ordered history to the model and asks for
 * one closing summary JSON object: recap, time progression, stat/skill/money
 * changes, present-cast meter/relationship/memory updates, a story fact,
 * calendar changes, a place update and a home update. Parsing validates every
 * field and re-tags literal city names; applying the summary to the save lives
 * in `applySceneEnd.ts`.
 */
import { PROMPTS, renderPrompt } from '@/ai/prompts';
import { requestStructured } from '@/ai/modelRequest';
import { containsJsonObject, stripToJsonObject } from '@/ai/modelJson';
import type { ChatMessage } from '@/ai/provider';
import {
  PROTAGONIST_CALENDAR_OWNER,
  isWeekdayId,
  normalizeCalendarDate,
  type CalendarEventKind,
  type WeekdayId,
} from '@/characters/calendar';
import { CAST_SUMMARY_MAX } from '@/characters/castSummary';
import { MINOR_CHARACTER_NAME_MAX, MINOR_CHARACTER_SUMMARY_MAX } from '@/characters/minor';
import { DEFAULT_CITY_NAME, tagCityName } from '@/city/cityTag';
import { TIME_OF_DAY_LABELS, isTimeOfDayId, type TimeOfDayId } from '@/city/timeOfDay';
import type { EngineConnection } from '@/engine/connections';
import type { GameSave } from '@/repositories/saveRepo';
import type { Settings } from '@/schemas';
import { isRelationshipStatus, type RelationshipStatus, type Stats } from '@/wizard/setup';
import { renderSceneLocationMarkup } from '@/templates/sceneLocation';
import type { ActiveScene } from './activeScene';
import { buildSceneHistoryMarkup } from './nextBeat';
import { buildKnownLocationsMarkup, sceneLocationContextById } from './sceneLocations';

export const SCENE_END_RECAP_MAX = 600;
export const SCENE_END_TIME_ADVANCE_MIN = 1;
export const SCENE_END_TIME_ADVANCE_MAX = 21;
export const SCENE_END_STAT_GROWTH_MAX = 3;
export const SCENE_END_MONEY_LIMIT = 10000;
const SCENE_END_SKILL_MAX = 80;
const SCENE_END_MEMORY_MAX = 300;
const SCENE_END_STORY_FACT_MAX = 1000;
const SCENE_END_PLACE_DESCRIPTION_MAX = 1200;
const SCENE_END_HOME_DESCRIPTION_MAX = 1200;
const SCENE_END_SKILLS_MAX = 3;

export class SceneEndResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SceneEndResponseError';
  }
}

export interface SceneEndCastChange {
  id: `cast:${string}`;
  affinity: number;
  attraction: number;
  memory: string | null;
  contactExchange: boolean;
  protagonistRelationship: {
    status: RelationshipStatus;
    summary: string;
    details: string;
  } | null;
  summary: string | null;
}

export interface SceneEndRelationshipChange {
  from: `cast:${string}`;
  to: `cast:${string}` | 'protagonist';
  status: RelationshipStatus;
  summary: string;
  details: string;
}

export interface SceneEndCalendarChange {
  op: 'add' | 'update' | 'cancel';
  id: string | null;
  kind: CalendarEventKind | null;
  /** `YYYY-MM-DD` for once-off events, null for recurring/cancel entries. */
  date: string | null;
  weekday: WeekdayId | null;
  time: TimeOfDayId | null;
  title: string;
  detail: string;
  summary: string | null;
  /** Other attendees (excluding the protagonist calendar owner): cast ids or 'protagonist'. */
  attendees: string[];
  /** Exact existing place id from Known Locations, or null for a new location. */
  locationId: string | null;
  /** True when the entry is flagged as taking place at a new location. */
  newLocation: boolean;
}

export interface SceneEndPlaceUpdate {
  /** Prefixed `place:<id>` from Visited Locations. */
  locationId: string;
  description: string | null;
  minorCharacters: { name: string; summary: string }[];
}

export interface SceneEndResponse {
  recap: string;
  timeAdvance: number;
  statGrowth: Stats;
  moneyChange: number;
  newSkills: string[];
  skillImprovements: string[];
  castChanges: SceneEndCastChange[];
  relationshipChanges: SceneEndRelationshipChange[];
  storyFact: string | null;
  calendarChanges: SceneEndCalendarChange[];
  placeUpdates: SceneEndPlaceUpdate[];
  homeUpdate: string | null;
}

export interface SceneEndPromptOptions {
  cityName?: string;
  nsfw?: boolean;
}

export interface SceneEndPrompt {
  systemPrompt: string;
  userPrompt: string;
  messages: ChatMessage[];
}

export interface ParseSceneEndOptions {
  /** Prefixed `cast:<id>` ids of every present cast member. */
  presentCastIds: readonly string[];
  /** Existing run place ids allowed as calendar entry locations. */
  placeIds?: readonly string[];
  /** Prefixed `place:<id>` values visited during this scene (allowed in placeUpdates). */
  visitedLocationIds?: readonly string[];
  /** Actual city name; literal city names in text fields are re-tagged. */
  cityName?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cityText(value: string, cityName: string): string {
  return tagCityName(value.trim(), cityName);
}

function parseRecap(raw: unknown, cityName: string): string {
  if (typeof raw !== 'string') {
    throw new SceneEndResponseError('recap must be a non-empty string.');
  }
  const recap = cityText(raw, cityName).replace(/\s+/g, ' ');
  if (!recap) throw new SceneEndResponseError('recap must be a non-empty string.');
  if (recap.length > SCENE_END_RECAP_MAX) {
    throw new SceneEndResponseError(`recap must be at most ${SCENE_END_RECAP_MAX} characters.`);
  }
  return recap;
}

function parseTimeAdvance(raw: unknown): number {
  const range = `${SCENE_END_TIME_ADVANCE_MIN} to ${SCENE_END_TIME_ADVANCE_MAX}`;
  if (typeof raw !== 'number' || !Number.isInteger(raw)) {
    throw new SceneEndResponseError(`timeAdvance must be a whole number from ${range}.`);
  }
  if (raw < SCENE_END_TIME_ADVANCE_MIN || raw > SCENE_END_TIME_ADVANCE_MAX) {
    throw new SceneEndResponseError(`timeAdvance must be a whole number from ${range}.`);
  }
  return raw;
}

function parseStatGrowth(raw: unknown): Stats {
  if (raw === undefined || raw === null) {
    return { fitness: 0, appearance: 0, smarts: 0, charm: 0 };
  }
  if (!isRecord(raw)) {
    throw new SceneEndResponseError('statGrowth must be an object.');
  }
  const read = (key: keyof Stats): number => {
    const value = raw[key];
    if (value === undefined || value === null) return 0;
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < 0 ||
      value > SCENE_END_STAT_GROWTH_MAX
    ) {
      throw new SceneEndResponseError(`statGrowth.${key} must be a whole number from 0 to 3.`);
    }
    return value;
  };
  return {
    fitness: read('fitness'),
    appearance: read('appearance'),
    smarts: read('smarts'),
    charm: read('charm'),
  };
}

function parseMoneyChange(raw: unknown): number {
  if (raw === undefined || raw === null) return 0;
  if (typeof raw !== 'number' || !Number.isInteger(raw)) {
    throw new SceneEndResponseError('moneyChange must be a whole number.');
  }
  if (raw < -SCENE_END_MONEY_LIMIT || raw > SCENE_END_MONEY_LIMIT) {
    throw new SceneEndResponseError(
      `moneyChange must be between -${SCENE_END_MONEY_LIMIT} and ${SCENE_END_MONEY_LIMIT}.`,
    );
  }
  return raw;
}

function parseSkillNames(raw: unknown, label: string, cityName: string): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new SceneEndResponseError(`${label} must be an array of skill names.`);
  }
  if (raw.length > SCENE_END_SKILLS_MAX) {
    throw new SceneEndResponseError(`${label} can list at most ${SCENE_END_SKILLS_MAX} skills.`);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') {
      throw new SceneEndResponseError(`${label} must contain non-empty skill names.`);
    }
    const name = cityText(item, cityName).slice(0, SCENE_END_SKILL_MAX);
    if (!name) {
      throw new SceneEndResponseError(`${label} must contain non-empty skill names.`);
    }
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

function parseCastId(
  value: unknown,
  label: string,
  present: ReadonlySet<string>,
): `cast:${string}` {
  if (typeof value !== 'string' || !value.trim()) {
    throw new SceneEndResponseError(`${label} must be a cast:<id> string.`);
  }
  const id = value.trim();
  if (!id.startsWith('cast:')) {
    throw new SceneEndResponseError(`${label} must be a cast:<id> string.`);
  }
  if (!present.has(id)) {
    throw new SceneEndResponseError(
      `${label} references "${id}", who was not present in the scene.`,
    );
  }
  return id as `cast:${string}`;
}

function parseRelationshipObject(
  raw: unknown,
  label: string,
  cityName: string,
): { status: RelationshipStatus; summary: string; details: string } {
  if (!isRecord(raw)) {
    throw new SceneEndResponseError(`${label} must be an object.`);
  }
  if (!isRelationshipStatus(raw.status)) {
    throw new SceneEndResponseError(`${label}.status must be a valid relationship status.`);
  }
  if (raw.summary !== undefined && typeof raw.summary !== 'string') {
    throw new SceneEndResponseError(`${label}.summary must be a string.`);
  }
  if (raw.details !== undefined && typeof raw.details !== 'string') {
    throw new SceneEndResponseError(`${label}.details must be a string.`);
  }
  return {
    status: raw.status,
    summary: cityText(typeof raw.summary === 'string' ? raw.summary : '', cityName),
    details: cityText(typeof raw.details === 'string' ? raw.details : '', cityName),
  };
}

function parseCastChanges(
  raw: unknown,
  present: ReadonlySet<string>,
  cityName: string,
): SceneEndCastChange[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new SceneEndResponseError('castChanges must be an array.');
  }
  const seen = new Set<string>();
  const out: SceneEndCastChange[] = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      throw new SceneEndResponseError('Each castChanges entry must be an object.');
    }
    const id = parseCastId(item.id, 'castChanges.id', present);
    if (seen.has(id)) {
      throw new SceneEndResponseError(`castChanges contains duplicate id "${id}".`);
    }
    seen.add(id);
    const wholeNumber = (value: unknown, label: string): number => {
      if (value === undefined || value === null) return 0;
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        throw new SceneEndResponseError(`${label} must be a whole number.`);
      }
      return value;
    };
    const affinity = wholeNumber(item.affinity, `castChanges.${id}.affinity`);
    const attraction = wholeNumber(item.attraction, `castChanges.${id}.attraction`);
    if (item.contactExchange !== undefined && typeof item.contactExchange !== 'boolean') {
      throw new SceneEndResponseError(`castChanges.${id}.contactExchange must be true or false.`);
    }
    let memory: string | null = null;
    if (item.memory !== undefined && item.memory !== null) {
      if (typeof item.memory !== 'string') {
        throw new SceneEndResponseError(`castChanges.${id}.memory must be a string or null.`);
      }
      const cleaned = cityText(item.memory, cityName);
      if (cleaned) {
        if (cleaned.length > SCENE_END_MEMORY_MAX) {
          throw new SceneEndResponseError(
            `castChanges.${id}.memory must be at most ${SCENE_END_MEMORY_MAX} characters.`,
          );
        }
        memory = cleaned;
      }
    }
    let summary: string | null = null;
    if (item.summary !== undefined && item.summary !== null) {
      if (typeof item.summary !== 'string') {
        throw new SceneEndResponseError(`castChanges.${id}.summary must be a string or null.`);
      }
      const cleaned = cityText(item.summary, cityName);
      if (cleaned) {
        if (cleaned.length > CAST_SUMMARY_MAX) {
          throw new SceneEndResponseError(
            `castChanges.${id}.summary must be at most ${CAST_SUMMARY_MAX} characters.`,
          );
        }
        summary = cleaned;
      }
    }
    const protagonistRelationship =
      item.protagonistRelationship === undefined || item.protagonistRelationship === null
        ? null
        : parseRelationshipObject(
            item.protagonistRelationship,
            `castChanges.${id}.protagonistRelationship`,
            cityName,
          );
    out.push({
      id,
      affinity,
      attraction,
      memory,
      contactExchange: item.contactExchange === true,
      protagonistRelationship,
      summary,
    });
  }
  return out;
}

function parseRelationshipChanges(
  raw: unknown,
  present: ReadonlySet<string>,
  cityName: string,
): SceneEndRelationshipChange[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new SceneEndResponseError('relationshipChanges must be an array.');
  }
  const seen = new Set<string>();
  const out: SceneEndRelationshipChange[] = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      throw new SceneEndResponseError('Each relationshipChanges entry must be an object.');
    }
    const from = parseCastId(item.from, 'relationshipChanges.from', present);
    if (typeof item.to !== 'string' || !item.to.trim()) {
      throw new SceneEndResponseError('relationshipChanges.to must be a cast:<id> string.');
    }
    const toRaw = item.to.trim();
    if (toRaw === PROTAGONIST_CALENDAR_OWNER) {
      throw new SceneEndResponseError(
        'relationshipChanges.to must be a present cast:<id>; changes toward the protagonist belong in castChanges.protagonistRelationship.',
      );
    }
    const to = parseCastId(toRaw, 'relationshipChanges.to', present);
    if (to === from) {
      throw new SceneEndResponseError('relationshipChanges cannot target the same character.');
    }
    const key = `${from}->${to}`;
    if (seen.has(key)) {
      throw new SceneEndResponseError(`relationshipChanges contains duplicate target "${key}".`);
    }
    seen.add(key);
    const parsed = parseRelationshipObject(item, `relationshipChanges.${key}`, cityName);
    out.push({ from, to, ...parsed });
  }
  return out;
}

function parseNullableText(
  raw: unknown,
  label: string,
  max: number,
  cityName: string,
): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') {
    throw new SceneEndResponseError(`${label} must be a string or null.`);
  }
  const value = cityText(raw, cityName);
  if (!value) return null;
  if (value.length > max) {
    throw new SceneEndResponseError(`${label} must be at most ${max} characters.`);
  }
  return value;
}

const SCENE_END_MONTHS: Record<string, string> = {
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sept: '09',
  sep: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
};

/**
 * Parse a scene-end calendar date. Prefer ISO YYYY-MM-DD, but also accept the
 * human-readable Scene Time date style (e.g. "Thursday 17 December 2026").
 */
function parseSceneEndCalendarDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const iso = normalizeCalendarDate(trimmed);
  if (iso) return iso;
  const datePart = trimmed
    .split(/[\u00b7\u2022]/)[0]!
    .trim()
    .replace(/\.$/, '');
  const weekday =
    '(?:(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)\\s*,?\\s+)?';
  const months =
    '(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)';
  const dayFirst = new RegExp(`^${weekday}(\\d{1,2})\\s+${months},?\\s+(\\d{4})$`, 'i');
  const monthFirst = new RegExp(`^${weekday}${months}\\s+(\\d{1,2}),?\\s+(\\d{4})$`, 'i');
  const dayMatch = dayFirst.exec(datePart);
  if (dayMatch) {
    const day = dayMatch[1]!.padStart(2, '0');
    const month = SCENE_END_MONTHS[dayMatch[2]!.toLowerCase()];
    const year = dayMatch[3]!.padStart(4, '0');
    return month ? normalizeCalendarDate(`${year}-${month}-${day}`) : null;
  }
  const monthMatch = monthFirst.exec(datePart);
  if (monthMatch) {
    const month = SCENE_END_MONTHS[monthMatch[1]!.toLowerCase()];
    const day = monthMatch[2]!.padStart(2, '0');
    const year = monthMatch[3]!.padStart(4, '0');
    return month ? normalizeCalendarDate(`${year}-${month}-${day}`) : null;
  }
  return null;
}

function parseCalendarAttendees(raw: unknown, presentCastIds: ReadonlySet<string>): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new SceneEndResponseError('calendarChanges.attendees must be an array.');
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim()) {
      throw new SceneEndResponseError(
        'calendarChanges.attendees must contain cast:<id> strings or "protagonist".',
      );
    }
    let id = item.trim();
    if (id === PROTAGONIST_CALENDAR_OWNER) {
      // Kept for symmetry; applying drops the calendar owner from their own attendees list.
    } else if (id.startsWith('cast:')) {
      id = id.slice('cast:'.length);
      if (!presentCastIds.has(`cast:${id}`)) {
        throw new SceneEndResponseError(
          `calendarChanges.attendees contains "${item}" which is not a present cast member.`,
        );
      }
    } else {
      throw new SceneEndResponseError(
        `calendarChanges.attendees entry "${item}" must be "protagonist" or cast:<id>.`,
      );
    }
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function parseCalendarChanges(
  raw: unknown,
  cityName: string,
  placeIds?: readonly string[],
  presentCastIds: ReadonlySet<string> = new Set(),
): SceneEndCalendarChange[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new SceneEndResponseError('calendarChanges must be an array.');
  }
  const out: SceneEndCalendarChange[] = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      throw new SceneEndResponseError('Each calendarChanges entry must be an object.');
    }
    const op = item.op;
    if (op !== 'add' && op !== 'update' && op !== 'cancel') {
      throw new SceneEndResponseError('calendarChanges.op must be "add", "update" or "cancel".');
    }
    const rawId =
      item.id === undefined || item.id === null ? '' : String(item.id).trim().slice(0, 64);
    if (op === 'cancel') {
      if (!rawId) {
        throw new SceneEndResponseError('calendarChanges cancel entries need an existing id.');
      }
      out.push({
        op,
        id: rawId,
        kind: null,
        date: null,
        weekday: null,
        time: null,
        title: '',
        detail: '',
        summary: null,
        attendees: [],
        locationId: null,
        newLocation: false,
      });
      continue;
    }
    if (op === 'update' && !rawId) {
      throw new SceneEndResponseError('calendarChanges update entries need an existing id.');
    }
    if (item.kind !== 'once' && item.kind !== 'recurring') {
      throw new SceneEndResponseError('calendarChanges kind must be "once" or "recurring".');
    }
    if (!isTimeOfDayId(item.time)) {
      throw new SceneEndResponseError('calendarChanges time must be a valid time of day.');
    }
    if (typeof item.title !== 'string' || !item.title.trim()) {
      throw new SceneEndResponseError('calendarChanges title must be a non-empty string.');
    }
    const title = cityText(item.title, cityName).slice(0, 80);
    if (typeof item.detail !== 'string') {
      throw new SceneEndResponseError('calendarChanges detail must be a string.');
    }
    const detail = cityText(item.detail, cityName).slice(0, 160);
    let locationId: string | null = null;
    if (item.locationId !== undefined && item.locationId !== null) {
      if (typeof item.locationId !== 'string') {
        throw new SceneEndResponseError(
          'calendarChanges.locationId must be an existing place id string or null.',
        );
      }
      const trimmedLocationId = item.locationId.trim().replace(/^place:/, '');
      if (trimmedLocationId) {
        if (placeIds && !placeIds.includes(trimmedLocationId)) {
          throw new SceneEndResponseError(
            `calendarChanges.locationId "${item.locationId.trim()}" is not a known location id.`,
          );
        }
        locationId = trimmedLocationId;
      }
    }
    if (item.newLocation !== undefined && typeof item.newLocation !== 'boolean') {
      throw new SceneEndResponseError('calendarChanges.newLocation must be true or false.');
    }
    const newLocation = item.newLocation === true;
    if (locationId && newLocation) {
      throw new SceneEndResponseError(
        'calendarChanges entries cannot set both locationId and newLocation true.',
      );
    }
    if (!locationId && !newLocation) {
      throw new SceneEndResponseError(
        'calendarChanges entries need a locationId from Known Locations or newLocation true.',
      );
    }
    const attendees = parseCalendarAttendees(item.attendees, presentCastIds);
    if (item.kind === 'once') {
      const date = parseSceneEndCalendarDate(item.date);
      if (!date) {
        throw new SceneEndResponseError(
          'calendarChanges once entries need a valid date in YYYY-MM-DD format.',
        );
      }
      if (item.weekday !== null && item.weekday !== undefined) {
        throw new SceneEndResponseError('calendarChanges once entries must have weekday null.');
      }
      const summary = parseNullableText(item.summary, 'calendarChanges.summary', 500, cityName);
      out.push({
        op,
        id: rawId || null,
        kind: 'once',
        date,
        weekday: null,
        time: item.time,
        title,
        detail,
        summary,
        attendees,
        locationId,
        newLocation,
      });
    } else {
      if (!isWeekdayId(item.weekday)) {
        throw new SceneEndResponseError('calendarChanges recurring entries need a valid weekday.');
      }
      if (item.date !== null && item.date !== undefined) {
        throw new SceneEndResponseError('calendarChanges recurring entries must have date null.');
      }
      out.push({
        op,
        id: rawId || null,
        kind: 'recurring',
        date: null,
        weekday: item.weekday,
        time: item.time,
        title,
        detail,
        summary: null,
        attendees,
        locationId,
        newLocation,
      });
    }
  }
  return out;
}

function parsePlaceUpdates(
  raw: unknown,
  visitedLocationIds: readonly string[] | undefined,
  cityName: string,
): SceneEndPlaceUpdate[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new SceneEndResponseError('placeUpdates must be an array.');
  }
  const visitedSet = visitedLocationIds
    ? new Set(visitedLocationIds.map((id) => id.replace(/^place:/, '')))
    : null;
  const seenLocations = new Set<string>();
  const out: SceneEndPlaceUpdate[] = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      throw new SceneEndResponseError('Each placeUpdates entry must be an object.');
    }
    if (typeof item.locationId !== 'string' || !item.locationId.trim()) {
      throw new SceneEndResponseError('placeUpdates entries need a locationId.');
    }
    const rawId = item.locationId.trim().replace(/^place:/, '');
    if (!rawId) {
      throw new SceneEndResponseError('placeUpdates entries need a locationId.');
    }
    if (visitedSet && !visitedSet.has(rawId)) {
      throw new SceneEndResponseError(
        `placeUpdates.locationId "${item.locationId.trim()}" is not a visited location id.`,
      );
    }
    if (seenLocations.has(rawId)) {
      throw new SceneEndResponseError(`placeUpdates contains duplicate locationId "${rawId}".`);
    }
    seenLocations.add(rawId);
    const label = `placeUpdates.${rawId}`;
    const description = parseNullableText(
      item.description,
      `${label}.description`,
      SCENE_END_PLACE_DESCRIPTION_MAX,
      cityName,
    );
    const minorCharacters: { name: string; summary: string }[] = [];
    if (item.minorCharacters !== undefined && item.minorCharacters !== null) {
      if (!Array.isArray(item.minorCharacters)) {
        throw new SceneEndResponseError(`${label}.minorCharacters must be an array.`);
      }
      for (const minor of item.minorCharacters) {
        if (!isRecord(minor)) {
          throw new SceneEndResponseError(`Each ${label}.minorCharacters entry must be an object.`);
        }
        if (typeof minor.name !== 'string' || !cityText(minor.name, cityName)) {
          throw new SceneEndResponseError(`${label} minor characters need a non-empty name.`);
        }
        if (typeof minor.summary !== 'string' || !cityText(minor.summary, cityName)) {
          throw new SceneEndResponseError(`${label} minor characters need a non-empty summary.`);
        }
        const name = cityText(minor.name, cityName);
        const summary = cityText(minor.summary, cityName);
        if (
          name.length > MINOR_CHARACTER_NAME_MAX ||
          summary.length > MINOR_CHARACTER_SUMMARY_MAX
        ) {
          throw new SceneEndResponseError(`${label} minor character name or summary is too long.`);
        }
        minorCharacters.push({ name, summary });
      }
    }
    if (description === null && minorCharacters.length === 0) continue;
    out.push({ locationId: `place:${rawId}`, description, minorCharacters });
  }
  return out;
}

/**
 * Parse and validate the end-of-scene summary JSON. Unusable structural or
 * value problems throw so `requestStructured` asks for one repair retry.
 */
export function parseSceneEndResponse(
  reply: string,
  options: ParseSceneEndOptions,
): SceneEndResponse {
  if (!containsJsonObject(reply)) {
    throw new SceneEndResponseError('The model did not return JSON.');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(stripToJsonObject(reply)) as unknown;
  } catch {
    throw new SceneEndResponseError('The model returned invalid JSON.');
  }
  if (!isRecord(raw)) {
    throw new SceneEndResponseError('The reply must be a JSON object.');
  }
  const cityName = options.cityName ?? DEFAULT_CITY_NAME;
  const present = new Set(options.presentCastIds);
  const recap = parseRecap(raw.recap, cityName);
  const timeAdvance = parseTimeAdvance(raw.timeAdvance);
  const statGrowth = parseStatGrowth(raw.statGrowth);
  const moneyChange = parseMoneyChange(raw.moneyChange);
  const newSkills = parseSkillNames(raw.newSkills, 'newSkills', cityName);
  const skillImprovements = parseSkillNames(raw.skillImprovements, 'skillImprovements', cityName);
  const castChanges = parseCastChanges(raw.castChanges, present, cityName);
  const relationshipChanges = parseRelationshipChanges(raw.relationshipChanges, present, cityName);
  const storyFact = parseNullableText(
    raw.storyFact,
    'storyFact',
    SCENE_END_STORY_FACT_MAX,
    cityName,
  );
  const calendarChanges = parseCalendarChanges(
    raw.calendarChanges,
    cityName,
    options.placeIds,
    present,
  );
  const placeUpdates = parsePlaceUpdates(raw.placeUpdates, options.visitedLocationIds, cityName);
  const homeUpdate = parseNullableText(
    raw.homeUpdate,
    'homeUpdate',
    SCENE_END_HOME_DESCRIPTION_MAX,
    cityName,
  );
  return {
    recap,
    timeAdvance,
    statGrowth,
    moneyChange,
    newSkills,
    skillImprovements,
    castChanges,
    relationshipChanges,
    storyFact,
    calendarChanges,
    placeUpdates,
    homeUpdate,
  };
}

/** System prompt for writing the end-of-scene summary. */
export function sceneEndSystemPrompt(options: Pick<SceneEndPromptOptions, 'nsfw'> = {}): string {
  return renderPrompt(PROMPTS.sceneEnd.systemPrompt, {
    contentRule: options.nsfw
      ? PROMPTS.sceneStart.contentRules.mature
      : PROMPTS.sceneStart.contentRules.pg13,
  });
}

function calendarEntryLocationMarkup(
  save: GameSave,
  entry: { locationId?: string | null; newLocation?: boolean },
  cityName: string,
): string {
  if (!entry.locationId || entry.newLocation) return 'new location';
  const place = save.snapshot.city.places.find((candidate) => candidate.id === entry.locationId);
  const name = place ? tagCityName(place.name.trim() || place.id, cityName) : entry.locationId;
  return `${name} (id: place:${entry.locationId})`;
}

function buildVisitedLocationsMarkup(scene: ActiveScene): string {
  const blocks: string[] = [];
  for (const id of scene.visitedLocations) {
    const location =
      sceneLocationContextById(scene.knownLocations, id) ??
      (scene.location.id === id ? scene.location : null);
    if (!location) continue;
    const markup = renderSceneLocationMarkup(location).replace(/^## Current Location\s*\n+/, '');
    if (markup.trim()) blocks.push(markup.trim());
  }
  if (blocks.length === 0) return '';
  return ['## Visited Locations', '', blocks.join('\n\n')].join('\n');
}

function buildProtagonistCalendarMarkup(save: GameSave, cityName: string): string {
  const entries = save.snapshot.protagonist.calendar ?? [];
  if (entries.length === 0) return '';
  const lines = ['## Protagonist Calendar', ''];
  for (const entry of entries) {
    const title = tagCityName(entry.title, cityName);
    const detail = tagCityName(entry.detail, cityName);
    const when =
      entry.kind === 'once'
        ? `once, date ${entry.date}, ${TIME_OF_DAY_LABELS[entry.time]}`
        : `recurring, ${entry.weekday}, ${TIME_OF_DAY_LABELS[entry.time]}`;
    const location = calendarEntryLocationMarkup(save, entry, cityName);
    const attendees =
      entry.attendees.length > 0
        ? `; with: ${entry.attendees
            .map((id) =>
              id === PROTAGONIST_CALENDAR_OWNER ? PROTAGONIST_CALENDAR_OWNER : `cast:${id}`,
            )
            .join(', ')}`
        : '';
    lines.push(
      `- **id: ${entry.id}** (${when}; location: ${location}${attendees}): ${title}${
        detail ? ` — ${detail}` : ''
      }`,
    );
  }
  return lines.join('\n');
}

function buildStoryFactsMarkup(save: GameSave, cityName: string): string {
  const facts = (save.storyFacts ?? []).map((fact) => tagCityName(fact, cityName)).filter(Boolean);
  if (facts.length === 0) return '';
  return ['## Story Facts', '', ...facts.map((fact) => `- ${fact}`)].join('\n');
}

function buildCastMemoriesMarkup(save: GameSave, scene: ActiveScene, cityName: string): string {
  const lines: string[] = [];
  for (const cast of scene.presentCast) {
    const rawId = cast.id.startsWith('cast:') ? cast.id.slice('cast:'.length) : cast.id;
    const member = save.snapshot.cast[rawId];
    const memories = (member?.memories ?? [])
      .map((memory) => tagCityName(memory, cityName))
      .filter(Boolean);
    if (memories.length === 0) continue;
    if (lines.length === 0) lines.push('## Present Cast Memories', '');
    lines.push(`**${tagCityName(cast.name, cityName)} (${cast.id}):**`);
    for (const memory of memories) lines.push(`- ${memory}`);
    lines.push('');
  }
  return lines.join('\n').trim();
}

function buildCurrentHomeMarkup(save: GameSave, cityName: string): string {
  const home = save.snapshot.apartment;
  const name = tagCityName(home.name.trim() || 'Apartment', cityName);
  const description = tagCityName(home.description.trim(), cityName);
  return [
    '## Current Home',
    '',
    `**Name:** ${name}`,
    description ? `**Description:** ${description}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Assemble the system + user messages for the end-of-scene summary request. */
export function buildSceneEndPrompt(
  save: GameSave,
  scene: ActiveScene,
  options: SceneEndPromptOptions = {},
): SceneEndPrompt {
  const cityName = options.cityName ?? save.snapshot.city.cityName ?? DEFAULT_CITY_NAME;
  const systemPrompt = sceneEndSystemPrompt(options);
  const historyMarkup = buildSceneHistoryMarkup(scene, cityName);
  const sections = [
    scene.context.cityStyleMarkup,
    scene.context.protagonistMarkup,
    buildVisitedLocationsMarkup(scene),
    scene.context.presentCastMarkup ? `## Present Cast\n\n${scene.context.presentCastMarkup}` : '',
    scene.context.sceneTimeMarkup,
    `## Scene So Far\n\n${historyMarkup}`,
    buildKnownLocationsMarkup(scene.knownLocations, cityName, { includeSummary: false }),
    buildProtagonistCalendarMarkup(save, cityName),
    buildStoryFactsMarkup(save, cityName),
    buildCastMemoriesMarkup(save, scene, cityName),
    buildCurrentHomeMarkup(save, cityName),
  ].filter(Boolean);
  const userPrompt = sections.join('\n\n');
  return {
    systemPrompt,
    userPrompt,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  };
}

export interface RequestSceneEndParams {
  connection: EngineConnection;
  settings: Settings;
  signal: AbortSignal;
  save: GameSave;
  scene: ActiveScene;
  cityName?: string;
  nsfw?: boolean;
}

export interface SceneEndRequestResult {
  response: SceneEndResponse;
  /** Last raw assistant reply received (the accepted reply after any repair retry). */
  rawReply: string;
}

/** Send the end-of-scene prompt and validate its summary JSON. */
export async function requestSceneEnd({
  connection,
  settings,
  signal,
  save,
  scene,
  cityName = save.snapshot.city.cityName ?? DEFAULT_CITY_NAME,
  nsfw = false,
}: RequestSceneEndParams): Promise<SceneEndRequestResult> {
  const prompt = buildSceneEndPrompt(save, scene, { cityName, nsfw });
  const presentCastIds = scene.presentCast.map((cast) => cast.id);
  const placeIds = save.snapshot.city.places.map((place) => place.id);
  let rawReply = '';
  const response = await requestStructured<SceneEndResponse>({
    connection,
    settings,
    signal,
    messages: prompt.messages,
    repairNote: PROMPTS.sceneEnd.repairNote,
    parse: (reply) =>
      parseSceneEndResponse(reply, {
        presentCastIds,
        cityName,
        placeIds,
        visitedLocationIds: scene.visitedLocations,
      }),
    onRawReply: (reply) => {
      rawReply = reply;
    },
  });
  return { response, rawReply };
}
