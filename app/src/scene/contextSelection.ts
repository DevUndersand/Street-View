/**
 * Scene generation step 1: context selection.
 *
 * Sends the player-side context, current time of day, the player's chosen
 * roleplay prompt and a catalogue of cast members/locations to the model.
 * The model returns only the extra contexts it wants for the scene:
 * 0-3 cast ids and either one location id or a request for a new location.
 * Nothing is committed to the scene yet; the raw reply can be inspected while
 * this part is wired up.
 */
import { PROMPTS } from '@/ai/prompts';
import { requestStructured } from '@/ai/modelRequest';
import { stripToJsonObject } from '@/ai/modelJson';
import type { ChatMessage } from '@/ai/provider';
import {
  PROTAGONIST_CALENDAR_OWNER,
  shiftCalendarDate,
  type CharacterCalendarEvent,
} from '@/characters/calendar';
import {
  resolveCharacterLocation,
  type LocationSource,
} from '@/characters/schedule';
import { resolveCityTag } from '@/city/cityTag';
import { TIME_OF_DAY_IDS, type TimeOfDayId } from '@/city/timeOfDay';
import type { EngineConnection } from '@/engine/connections';
import type { GameSave } from '@/repositories/saveRepo';
import type { Settings } from '@/schemas';
import {
  normalizeStartDate,
  parseIsoDate,
  paceLabel,
  toneLabel,
  type RelationshipStatus,
  type Stats,
} from '@/wizard/setup';

export const SCENE_SELECTION_MAX_CAST = 3;

export interface SceneCalendarEntry {
  time: TimeOfDayId;
  title: string;
  detail: string;
  /** Existing place id for the event, or null when flagged as a new location. */
  locationId: string | null;
  newLocation: boolean;
  /** Resolved place name or "New location" for prompt display. */
  locationName: string;
  /** Resolved names of other attendees (cast or protagonist), excluding the calendar owner. */
  attendees: string[];
  /** Present only when a once-off event is done and has a "what happened" summary. */
  summary?: string;
}

export interface ScenePlayerContext {
  protagonist: {
    name: string;
    age?: number;
    pronouns: string;
    bio: string;
    appearance: string;
    stats: Stats;
    skills: { name: string; progress: number }[];
  };
  city: {
    premise: string;
    styleGuide: string;
    tone: string;
    pace: string;
  };
  currentHome: {
    id: string;
    name: string;
    summary: string;
    description: string;
  };
  cash: number;
  rent: { amount: number; dueDay: number; dueDate: string };
  /** Protagonist's own events in the current run day + time slot. */
  calendar: SceneCalendarEntry[];
}

export interface SceneCatalogueCastLocation {
  locationId: string | null;
  locationName: string;
  source: LocationSource;
  activity?: string;
}

export interface SceneCatalogueCastEntry {
  id: string;
  name: string;
  summary: string;
  metProtagonist: boolean;
  knowsName: boolean;
  gaveContactInfo: boolean;
  relationshipWithPlayer: { status: RelationshipStatus; summary: string; details: string };
  /** Deterministic resolved location for this character in the current day + time slot. */
  currentLocation: SceneCatalogueCastLocation;
  /** This character's once-off calendar events in the current run day + time slot. */
  calendar: SceneCalendarEntry[];
}

export interface SceneCatalogueLocationEntry {
  id: string;
  name: string;
  summary: string;
  discovered: boolean;
  home: boolean;
}

export interface SceneContextCatalogue {
  cast: SceneCatalogueCastEntry[];
  locations: SceneCatalogueLocationEntry[];
}

export interface SceneContextRequestPayload {
  playerContext: ScenePlayerContext;
  timeOfDay: TimeOfDayId;
  roleplayPrompt: string;
  catalogue: SceneContextCatalogue;
}

export interface SceneContextSelection {
  /** Prefixed catalogue ids, e.g. `cast:maya_chen`. */
  characterIds: string[];
  /** Prefixed location id, or null when requesting a new location. */
  locationId: string | null;
  requestNewLocation: boolean;
}

function text(value: string, cityName: string): string {
  return resolveCityTag(value.trim(), cityName);
}

function runDateAt(startDate: string, day: number): Date {
  const parts = parseIsoDate(normalizeStartDate(startDate));
  const date = new Date(Date.UTC(2000, parts ? parts.month - 1 : 0, parts ? parts.day : 1));
  if (parts) date.setUTCFullYear(parts.year);
  date.setUTCHours(0, 0, 0, 0);
  const offset = Number.isFinite(day) ? Math.max(0, Math.trunc(day) - 1) : 0;
  date.setUTCDate(date.getUTCDate() + offset);
  return date;
}

function rentDueDayFor(clockDay: number): number {
  const day = Number.isFinite(clockDay) ? Math.max(1, Math.trunc(clockDay)) : 1;
  if (day <= 8) return 8;
  return 8 + Math.ceil((day - 8) / 7) * 7;
}

function formatRentDueDate(startDate: string, clockDay: number): string {
  return runDateAt(startDate, rentDueDayFor(clockDay)).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

function attendeeDisplayName(snapshot: GameSave['snapshot'], id: string, cityName: string): string {
  if (id === PROTAGONIST_CALENDAR_OWNER) {
    return text(snapshot.protagonist.name.trim() || 'You', cityName);
  }
  const member = snapshot.cast[id];
  return member ? text(member.name.trim() || id, cityName) : id;
}

function calendarEntryItem(
  entry: CharacterCalendarEvent,
  cityName: string,
  places: readonly { id: string; name: string }[],
  resolveAttendee: (id: string) => string,
): SceneCalendarEntry {
  const locationId = entry.locationId ?? null;
  const newLocation = locationId === null;
  const place = locationId ? places.find((candidate) => candidate.id === locationId) : undefined;
  const locationName =
    locationId === null
      ? 'New location'
      : place
        ? text(place.name.trim() || place.id, cityName)
        : locationId;
  const item: SceneCalendarEntry = {
    time: entry.time,
    title: text(entry.title, cityName),
    detail: text(entry.detail, cityName),
    locationId,
    newLocation,
    locationName,
    attendees: entry.attendees.map((id) => resolveAttendee(id)),
  };
  if (entry.kind === 'once' && entry.summary.trim()) {
    item.summary = text(entry.summary, cityName);
  }
  return item;
}

function runDateKey(startDate: string, day: number): string {
  return shiftCalendarDate(startDate, Math.max(0, Math.trunc(day) - 1));
}

/**
 * Once-off calendar entries happening in the current run day and time slot.
 */
export function currentSlotCalendarEntries(
  events: readonly CharacterCalendarEvent[],
  startDate: string,
  clock: GameSave['clock'],
  cityName: string,
  places: readonly { id: string; name: string }[] = [],
  resolveAttendee: (id: string) => string = (id) => id,
): SceneCalendarEntry[] {
  const date = runDateKey(startDate, clock.day);
  const result: SceneCalendarEntry[] = [];
  for (const entry of events) {
    if (entry.time !== clock.slot) continue;
    if (entry.kind !== 'once' || entry.date !== date) continue;
    result.push(calendarEntryItem(entry, cityName, places, resolveAttendee));
  }
  return result;
}

/**
 * Every once-off calendar entry for the current run day regardless of time slot,
 * ordered Morning → Evening.
 */
export function currentDayCalendarEntries(
  events: readonly CharacterCalendarEvent[],
  startDate: string,
  clock: GameSave['clock'],
  cityName: string,
  places: readonly { id: string; name: string }[] = [],
  resolveAttendee: (id: string) => string = (id) => id,
): SceneCalendarEntry[] {
  const date = runDateKey(startDate, clock.day);
  const slotOrder = new Map(TIME_OF_DAY_IDS.map((slot, index) => [slot, index]));
  const happening: { item: SceneCalendarEntry; order: number; index: number }[] = [];
  events.forEach((entry, index) => {
    if (entry.kind !== 'once' || entry.date !== date) return;
    happening.push({
      item: calendarEntryItem(entry, cityName, places, resolveAttendee),
      order: slotOrder.get(entry.time) ?? TIME_OF_DAY_IDS.length,
      index,
    });
  });
  happening.sort((a, b) => a.order - b.order || a.index - b.index);
  return happening.map((entry) => entry.item);
}

/** Build the `playerContext` block for the first scene-generation request. */
export function buildScenePlayerContext(save: GameSave): ScenePlayerContext {
  const snapshot = save.snapshot;
  const cityName = snapshot.city.cityName;
  const protagonist = snapshot.protagonist;
  const homePlace = snapshot.city.places.find((place) => place.home);
  return {
    protagonist: {
      name: text(protagonist.name.trim() || 'unnamed', cityName),
      ...(protagonist.age !== undefined ? { age: protagonist.age } : {}),
      pronouns: text(protagonist.pronouns.trim() || 'you', cityName),
      bio: text(protagonist.bio, cityName),
      appearance: text(protagonist.appearance, cityName),
      stats: { ...protagonist.stats },
      skills: protagonist.skills.map((skill) => ({
        name: text(skill.name, cityName),
        progress: skill.progress,
      })),
    },
    city: {
      premise: text(snapshot.city.premise, cityName),
      styleGuide: text(snapshot.city.styleGuide, cityName),
      tone: toneLabel(snapshot.tone, snapshot.customTone),
      pace: paceLabel(snapshot.pace, snapshot.customPace),
    },
    currentHome: {
      id: homePlace?.id ?? 'apartment',
      name: text(snapshot.apartment.name.trim() || 'Apartment', cityName),
      summary: text(snapshot.apartment.summary, cityName),
      description: text(snapshot.apartment.description, cityName),
    },
    cash: save.cash,
    rent: {
      amount: snapshot.rent,
      dueDay: rentDueDayFor(save.clock.day),
      dueDate: formatRentDueDate(snapshot.startDate, save.clock.day),
    },
    calendar: currentSlotCalendarEntries(
      protagonist.calendar ?? [],
      snapshot.startDate,
      save.clock,
      cityName,
      snapshot.city.places,
      (id) => attendeeDisplayName(snapshot, id, cityName),
    ),
  };
}

/** Build the catalogue of cast and location clues for the first scene request. */
export function buildSceneContextCatalogue(save: GameSave): SceneContextCatalogue {
  const snapshot = save.snapshot;
  const cityName = snapshot.city.cityName;
  const cast: SceneCatalogueCastEntry[] = [];
  const date = runDateKey(snapshot.startDate, save.clock.day);
  for (const id of snapshot.castIds) {
    const member = snapshot.cast[id];
    if (!member) continue;
    const resolved = resolveCharacterLocation(save, id, date, save.clock.slot);
    cast.push({
      id: `cast:${id}`,
      name: text(member.name.trim() || id, cityName),
      summary: text(member.summary, cityName),
      metProtagonist: member.metProtagonist,
      knowsName: member.knowsName,
      gaveContactInfo: member.gaveContactInfo,
      relationshipWithPlayer: {
        status: member.protagonistRelationship.status,
        summary: text(member.protagonistRelationship.summary, cityName),
        details: text(member.protagonistRelationship.details, cityName),
      },
      currentLocation: {
        locationId: resolved.locationId ? `place:${resolved.locationId}` : null,
        locationName: resolved.placeName ?? 'Out in the city',
        source: resolved.source,
        ...(resolved.activity ? { activity: resolved.activity } : null),
      },
      calendar: currentSlotCalendarEntries(
        member.calendar ?? [],
        snapshot.startDate,
        save.clock,
        cityName,
        snapshot.city.places,
        (id) => attendeeDisplayName(snapshot, id, cityName),
      ),
    });
  }
  const locations: SceneCatalogueLocationEntry[] = snapshot.city.places.map((place) => ({
    id: `place:${place.id}`,
    name: text(place.name.trim() || place.id, cityName),
    summary: text(place.summary, cityName),
    discovered: place.discovered === true,
    home: place.home === true,
  }));
  return { cast, locations };
}

export function buildSceneContextPayload(
  save: GameSave,
  roleplayPrompt: string,
): SceneContextRequestPayload {
  return {
    playerContext: buildScenePlayerContext(save),
    timeOfDay: save.clock.slot,
    roleplayPrompt: roleplayPrompt.trim(),
    catalogue: buildSceneContextCatalogue(save),
  };
}

export function sceneContextSystemPrompt(): string {
  return PROMPTS.sceneContext.systemPrompt;
}

export function buildSceneContextMessages(save: GameSave, roleplayPrompt: string): ChatMessage[] {
  const payload = buildSceneContextPayload(save, roleplayPrompt);
  return [
    { role: 'system', content: sceneContextSystemPrompt() },
    { role: 'user', content: JSON.stringify(payload, null, 2) },
  ];
}

/**
 * Parse and validate the scene context selection JSON. Invalid characters,
 * duplicates, too many characters, unknown ids, a missing/non-boolean
 * requestNewLocation flag, or a missing/invalid location without requesting a
 * new one all throw so the shared request helper asks for one repair retry.
 */
export function parseSceneContextSelection(
  reply: string,
  catalogue: SceneContextCatalogue,
): SceneContextSelection {
  let raw: unknown;
  try {
    raw = JSON.parse(stripToJsonObject(reply));
  } catch {
    throw new Error('The reply was not valid JSON.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('The reply must be a JSON object.');
  }
  const record = raw as Record<string, unknown>;

  if (!Array.isArray(record.characterIds)) {
    throw new Error('characterIds must be an array.');
  }
  if (record.characterIds.length > SCENE_SELECTION_MAX_CAST) {
    throw new Error(`characterIds can include at most ${SCENE_SELECTION_MAX_CAST} cast ids.`);
  }
  const catalogueCastIds = new Set(catalogue.cast.map((entry) => entry.id));
  const characterIds: string[] = [];
  for (const item of record.characterIds) {
    if (typeof item !== 'string' || !item.trim()) {
      throw new Error('characterIds must contain valid cast ids.');
    }
    const id = item.trim();
    if (!catalogueCastIds.has(id)) {
      throw new Error(`Unknown cast id "${id}".`);
    }
    if (characterIds.includes(id)) {
      throw new Error(`Duplicate cast id "${id}".`);
    }
    characterIds.push(id);
  }

  if (typeof record.requestNewLocation !== 'boolean') {
    throw new Error('requestNewLocation must be true or false.');
  }
  const requestNewLocation = record.requestNewLocation;
  const rawLocation = record.locationId;
  const catalogueLocationIds = new Set(catalogue.locations.map((entry) => entry.id));

  if (typeof rawLocation === 'string' && rawLocation.trim() !== '') {
    const locationId = rawLocation.trim();
    if (!catalogueLocationIds.has(locationId)) {
      throw new Error(`Unknown location id "${locationId}".`);
    }
    // A real location wins even when requestNewLocation was flagged.
    return { characterIds, locationId, requestNewLocation: false };
  }

  if (requestNewLocation) {
    // A new location request is valid with null/omitted/blank locationId.
    if (rawLocation === null || rawLocation === undefined || typeof rawLocation === 'string') {
      return { characterIds, locationId: null, requestNewLocation: true };
    }
    throw new Error('locationId must be a catalogue id, null, or omitted.');
  }

  throw new Error(
    'locationId must be a valid location id from the catalogue when requestNewLocation is false.',
  );
}

export interface SceneContextRequestParams {
  connection: EngineConnection;
  settings: Settings;
  signal: AbortSignal;
  save: GameSave;
  roleplayPrompt: string;
}

export interface SceneContextRequestResult {
  selection: SceneContextSelection;
  /** Last raw assistant reply received (the accepted reply after any repair retry). */
  rawReply: string;
}

/** Run the first scene-generation request with the usual one repair retry. */
export async function requestSceneContextSelection({
  connection,
  settings,
  signal,
  save,
  roleplayPrompt,
}: SceneContextRequestParams): Promise<SceneContextRequestResult> {
  const payload = buildSceneContextPayload(save, roleplayPrompt);
  let rawReply = '';
  const selection = await requestStructured<SceneContextSelection>({
    connection,
    settings,
    signal,
    messages: [
      { role: 'system', content: sceneContextSystemPrompt() },
      { role: 'user', content: JSON.stringify(payload, null, 2) },
    ],
    repairNote: PROMPTS.sceneContext.repairNote,
    parse: (reply) => parseSceneContextSelection(reply, payload.catalogue),
    onRawReply: (reply) => {
      rawReply = reply;
    },
  });
  return { selection, rawReply };
}
