/**
 * Generate step - multi-step background pass for the New Game wizard.
 *
 * Uses the connected engine to add lightweight, run-only constructs before
 * Review, one focused request stage at a time with the shared one-repair retry:
 *
 *   1. Minor characters: each selected location gets 1-2 new place-bound minor
 *      characters (name + short summary). Progress is tracked per location and
 *      place summaries/descriptions are not rewritten here.
 *   2. Character homes: each selected cast member gets a generated home place
 *      (name, summary, description), stored run-only on their cast entry.
 *   3. Calendars: each selected cast member gets a light personal Calendar of
 *      recurring weekly events and/or once-off plans in the opening week. Each
 *      calendar is stored per character on the cast, never on the shared bible
 *      or the library. Once-off events start with an empty summary; summaries
 *      of what happened are added later once the event is done.
 *   4. Cast summaries: each selected cast member gets a short cast-only
 *      summary snapshot, updated later after scenes the character was in.
 *   5. Opening narration: the protagonist's first morning.
 *
 * Results are returned as a batch and applied to the wizard draft only when the
 * whole pass finishes. Nothing is saved to the libraries; the save and first
 * morning are not generated here. Every generated text field uses the {{city}}
 * tag.
 */
import type { ChatMessage } from '@/ai/provider';
import { requestStructured } from '@/ai/modelRequest';
import { stripToJsonObject } from '@/ai/modelJson';
import { PROMPTS, renderPrompt } from '@/ai/prompts';
import {
  MINOR_CHARACTERS_GENERATED_MAX,
  MINOR_CHARACTER_NAME_MAX,
  MINOR_CHARACTER_SUMMARY_MAX,
  createMinorCharacterId,
  normalizeMinorCharacters,
  type MinorCharacter,
} from '@/characters/minor';
import {
  CHARACTER_HOME_LIMITS,
  characterHomeIsEmpty,
  characterHomePlaceId,
  normalizeCharacterHome,
  type CharacterHome,
} from '@/characters/home';
import { CAST_SUMMARY_MAX, normalizeCastSummary } from '@/characters/castSummary';
import {
  CALENDAR_LIMITS,
  PROTAGONIST_CALENDAR_OWNER,
  WEEKDAY_LABELS,
  calendarDateDiff,
  calendarDateWeekday,
  createCalendarEventId,
  normalizeCalendar,
  normalizeCalendarDate,
  reconcileCalendarMap,
  shiftCalendarDate,
  type CharacterCalendarEvent,
  type OnceCalendarEvent,
} from '@/characters/calendar';
import {
  normalizeWeeklySchedule,
  weeklyScheduleFromLegacyEvents,
  type WeeklySchedule,
} from '@/characters/schedule';
import { isTimeOfDayId } from '@/city/timeOfDay';
import type { EngineConnection } from '@/engine/connections';
import type { Settings } from '@/schemas';
import { createEmptyBible, type CharacterBible } from '@/characters/bible';
import { DEFAULT_PLACE_COLOR, type CityPlace, type PlaceIconId } from '@/city/city';
import { tagCityName } from '@/city/cityTag';
import { renderCharacterProfileMarkup } from '@/templates/characterProfile';
import { renderProtagonistProfileMarkup } from '@/templates/protagonistProfile';
import {
  OPENING_NARRATION_MAX,
  characterHomeLocations,
  normalizeStartDate,
  pacePrompt,
  resolveOpeningMessages,
  runPlaceFromLibrary,
  syncCharacterHomePlaces,
  tonePrompt,
  type RunPlaceDraft,
  type SetupDraft,
} from './setup';

export type GenerationStage = 'places' | 'homes' | 'characters' | 'summaries' | 'opening';

export type GenerationProgress = {
  stage: GenerationStage;
  /** Player-facing current step text. */
  label: string;
  index?: number;
  total?: number;
};

/** Everything the Generate pass produces; applied to the draft only after completion. */
export interface GeneratedDetails {
  places: Record<string, RunPlaceDraft>;
  /** Generated home place per selected cast member id. */
  homes: Record<string, CharacterHome>;
  /** Generated 21-slot weekly schedule per cast member id. */
  schedules?: Record<string, WeeklySchedule>;
  /** Generated personal once-off Calendar per cast member id (replaces any existing calendar). */
  calendars: Record<string, CharacterCalendarEvent[]>;
  /** Generated short cast-only summary per cast member id. */
  summaries: Record<string, string>;
  /** Ordered narrator messages for the opening (tagged with {{city}}). */
  openingMessages: string[];
}

export interface GenerationCastMember {
  id: string;
  name: string;
  bible: CharacterBible;
}

/** Apply a completed pass to the wizard draft (run-only; identity fields kept). */
export function applyGeneratedDetails(
  draft: SetupDraft,
  details: Partial<GeneratedDetails>,
): SetupDraft {
  const startDate = normalizeStartDate(draft.startDate);
  const calendarOwners = [
    PROTAGONIST_CALENDAR_OWNER,
    ...[...new Set(draft.characterIds)].filter((id) => id !== PROTAGONIST_CALENDAR_OWNER),
  ];
  const characterSchedules: Record<string, WeeklySchedule> = {
    ...(draft.characterSchedules ?? {}),
  };
  for (const [id, schedule] of Object.entries(details.schedules ?? {})) {
    characterSchedules[id] = normalizeWeeklySchedule(schedule, {
      allowedPlaceIds: calendarAllowedLocationIds(draft),
      homeLocationId: characterHomePlaceId(id),
    });
  }
  const characterCalendars: Record<string, CharacterCalendarEvent[]> = {
    ...(draft.characterCalendars ?? {}),
  };
  for (const [id, calendar] of Object.entries(details.calendars ?? {})) {
    characterCalendars[id] = normalizeCalendar(calendar, {
      ownerId: id,
      startDate,
      allowedAttendees: calendarOwners,
    });
  }
  const rawCalendarMap: Record<string, CharacterCalendarEvent[]> = {
    [PROTAGONIST_CALENDAR_OWNER]: draft.protagonistCalendar ?? [],
    ...characterCalendars,
  };
  const syncedCalendars = reconcileCalendarMap(rawCalendarMap, calendarOwners, startDate);
  for (const id of calendarOwners) {
    if (id === PROTAGONIST_CALENDAR_OWNER) continue;
    characterCalendars[id] = syncedCalendars[id] ?? [];
  }
  const protagonistCalendar = syncedCalendars[PROTAGONIST_CALENDAR_OWNER] ?? [];
  const characterSummaries: Record<string, string> = {
    ...(draft.characterSummaries ?? {}),
  };
  const cityName = draft.city.cityName.trim() || undefined;
  for (const [id, summary] of Object.entries(details.summaries ?? {})) {
    characterSummaries[id] = normalizeCastSummary(summary, cityName);
  }
  const characterHomes = { ...(draft.characterHomes ?? {}) };
  for (const [id, home] of Object.entries(details.homes ?? {})) {
    characterHomes[id] = normalizeCharacterHome(home);
  }
  const legacyDetails = details as Partial<GeneratedDetails> & { openingNarration?: unknown };
  const legacyDraft = draft as SetupDraft & { openingNarration?: unknown };
  const openingChanged =
    typeof legacyDetails.openingNarration === 'string' || Array.isArray(details.openingMessages);
  const openingMessages = openingChanged
    ? resolveOpeningMessages(
        typeof legacyDetails.openingNarration === 'string'
          ? legacyDetails.openingNarration
          : undefined,
        details.openingMessages,
      )
    : resolveOpeningMessages(
        typeof legacyDraft.openingNarration === 'string' ? legacyDraft.openingNarration : undefined,
        draft.openingMessages,
      );
  return syncCharacterHomePlaces({
    ...draft,
    places: { ...draft.places, ...(details.places ?? {}) },
    characterSchedules,
    characterCalendars,
    protagonistCalendar,
    characterSummaries,
    characterHomes,
    openingMessages,
  });
}

/* --------------------------------------------------------------- parsing */

function parseRecord(reply: string): Record<string, unknown> {
  let raw: unknown;
  try {
    raw = JSON.parse(stripToJsonObject(reply));
  } catch {
    throw new Error('The reply was not valid JSON.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('The reply must be a JSON object.');
  }
  return raw as Record<string, unknown>;
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be a JSON object.`);
  }
  return value as Record<string, unknown>;
}

function requireText(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} must be a non-empty string.`);
  }
  return value.trim();
}

function tagAndClamp(value: string, cityName: string, max: number): string {
  return tagCityName(value, cityName).slice(0, max);
}

/* ------------------------------------------------------------ prompt markup */

function appendField(lines: string[], label: string, value: string): void {
  const trimmed = value.trim();
  if (!trimmed) return;
  lines.push(`**${label}:** ${trimmed}`, '');
}

function buildCityStyleMarkup(draft: SetupDraft, options: { styleGuide?: boolean } = {}): string {
  const lines = ['## City & Style', ''];
  appendField(lines, 'City', draft.city.cityName);
  appendField(lines, 'Premise', draft.city.premise);
  if (options.styleGuide) appendField(lines, 'Style guide', draft.city.styleGuide);
  appendField(lines, 'Tone', tonePrompt(draft.tone, draft.customTone));
  appendField(lines, 'Pace', pacePrompt(draft.pace, draft.customPace));
  return lines.join('\n').trim();
}

function buildCharacterMarkup(member: GenerationCastMember): string {
  return [
    `<!-- id: ${member.id} -->`,
    renderCharacterProfileMarkup(member.bible, { name: member.name }),
  ].join('\n');
}

function buildListSection(title: string, items: readonly string[]): string {
  const cleaned = items.map((item) => item.trim()).filter(Boolean);
  const body = cleaned.length > 0 ? cleaned.map((item) => `* ${item}`).join('\n') : 'None';
  return `## ${title}\n\n${body}`;
}

function buildTextSection(title: string, value: string): string {
  const trimmed = value.trim();
  return trimmed ? `## ${title}\n\n${trimmed}` : '';
}

function buildProtagonistHomeMarkup(draft: SetupDraft): string {
  return buildTextSection('Protagonist Home', draft.apartment.name.trim() || 'Apartment');
}

function buildCharacterHomeMarkup(
  rawHome: CharacterHome,
  options: { placeId?: string } = {},
): string {
  const home = normalizeCharacterHome(rawHome);
  if (characterHomeIsEmpty(home) || !home.name.trim()) return '';
  const lines = ['## Character Home', ''];
  if (options.placeId) appendField(lines, 'Location id', options.placeId);
  appendField(lines, 'Name', home.name);
  appendField(lines, 'Summary', home.summary);
  appendField(lines, 'Description', home.description);
  return lines.join('\n').trim();
}

function buildSelectedPlaces(draft: SetupDraft): string[] {
  const selectedPlaces: string[] = [];
  const seenPlaces = new Set<string>();
  for (const id of draft.placeIds) {
    if (seenPlaces.has(id)) continue;
    seenPlaces.add(id);
    const name = draft.places[id]?.name.trim();
    if (name) selectedPlaces.push(name);
  }
  return selectedPlaces;
}

/** Selected places labeled with their stable place id for location-aware prompts. */
function buildSelectedPlacesWithIds(draft: SetupDraft): string[] {
  const selectedPlaces: string[] = [];
  const seenPlaces = new Set<string>();
  for (const id of draft.placeIds) {
    if (seenPlaces.has(id)) continue;
    seenPlaces.add(id);
    const name = draft.places[id]?.name.trim() || id;
    selectedPlaces.push(`${name} (id: ${id})`);
  }
  return selectedPlaces;
}

/* ------------------------------------------------------ minor characters */

export function generationPlacesSystemPrompt(): string {
  return renderPrompt(PROMPTS.wizardMinorCharacters.systemPrompt, {
    maxMinors: MINOR_CHARACTERS_GENERATED_MAX,
    nameMax: MINOR_CHARACTER_NAME_MAX,
    summaryMax: MINOR_CHARACTER_SUMMARY_MAX,
  });
}

export function generationPlacesMessages(
  draft: SetupDraft,
  place: {
    id: string;
    name: string;
    icon: PlaceIconId;
    summary: string;
    description: string;
    minorCharacters?: readonly MinorCharacter[];
  },
): ChatMessage[] {
  const locationLines = ['## Location', ''];
  appendField(locationLines, 'Name', place.name);
  appendField(locationLines, 'Summary', place.summary);
  appendField(locationLines, 'Description', place.description);
  const majorCast = [...new Set(draft.characterIds)]
    .map((id) => draft.characters[id]?.name.trim() || id)
    .filter(Boolean);
  const userPrompt = [
    buildCityStyleMarkup(draft),
    locationLines.join('\n').trim(),
    buildListSection('Major Cast', majorCast),
  ]
    .filter(Boolean)
    .join('\n\n');
  return [
    { role: 'system', content: generationPlacesSystemPrompt() },
    { role: 'user', content: userPrompt },
  ];
}

/**
 * Parse one location's reply of new minor characters. Existing minor
 * characters are preserved and the 0-2 generated entries are appended; place
 * fields themselves are not part of the generated reply.
 */
export function parsePlaceMinorCharacters(
  reply: string,
  existing: readonly MinorCharacter[],
  cityName: string,
): MinorCharacter[] {
  const record = parseRecord(reply);
  const rawMinors = record.minorCharacters;
  if (!Array.isArray(rawMinors)) {
    throw new Error('The reply must include a "minorCharacters" array.');
  }
  if (rawMinors.length > MINOR_CHARACTERS_GENERATED_MAX) {
    throw new Error(
      `minorCharacters can include at most ${MINOR_CHARACTERS_GENERATED_MAX} minor characters.`,
    );
  }
  const minorCharacters = normalizeMinorCharacters(existing ?? []);
  const takenMinorIds = new Set(minorCharacters.map((minor) => minor.id));
  const seenMinorNames = new Set(minorCharacters.map((minor) => minor.name.trim().toLowerCase()));
  rawMinors.forEach((item, index) => {
    const label = `minorCharacters[${index}]`;
    const minor = requireRecord(item, label);
    const name = tagAndClamp(
      requireText(minor.name, `${label}.name`),
      cityName,
      MINOR_CHARACTER_NAME_MAX,
    );
    const minorSummary = tagAndClamp(
      requireText(minor.summary, `${label}.summary`),
      cityName,
      MINOR_CHARACTER_SUMMARY_MAX,
    );
    const nameKey = name.trim().toLowerCase();
    if (seenMinorNames.has(nameKey)) {
      throw new Error(`${label}.name duplicates an existing minor character name: ${name}.`);
    }
    seenMinorNames.add(nameKey);
    const minorId = createMinorCharacterId(name, takenMinorIds);
    takenMinorIds.add(minorId);
    minorCharacters.push({ id: minorId, name, summary: minorSummary });
  });
  return minorCharacters;
}

/** Selected library places for this run, deduped, in run order, with run-only copies. */
export function selectedGenerationPlaces(
  draft: SetupDraft,
  city: { places: readonly CityPlace[] },
): (RunPlaceDraft & { id: string })[] {
  const libraryById = new Map(city.places.map((place) => [place.id, place]));
  const selected: (RunPlaceDraft & { id: string })[] = [];
  const seen = new Set<string>();
  for (const id of draft.placeIds) {
    if (seen.has(id)) continue;
    const place = libraryById.get(id);
    if (!place) continue;
    seen.add(id);
    const run = draft.places[id] ?? runPlaceFromLibrary(place);
    selected.push({ ...run, id });
  }
  return selected;
}

/* ------------------------------------------------------- character homes */

export function generationHomeSystemPrompt(): string {
  return renderPrompt(PROMPTS.wizardHome.systemPrompt, {
    nameMax: CHARACTER_HOME_LIMITS.name,
    summaryMax: CHARACTER_HOME_LIMITS.summary,
    descriptionMax: CHARACTER_HOME_LIMITS.description,
  });
}

export function generationHomeMessages(
  draft: SetupDraft,
  member: GenerationCastMember,
): ChatMessage[] {
  const selectedPlaces = buildSelectedPlaces(draft);
  const existingHomes: string[] = [];
  for (const [id, home] of Object.entries(draft.characterHomes ?? {})) {
    if (id === member.id) continue;
    const name = home?.name.trim();
    if (name) existingHomes.push(name);
  }
  const userPrompt = [
    buildCityStyleMarkup(draft),
    buildCharacterMarkup(member),
    buildProtagonistHomeMarkup(draft),
    buildListSection('Selected Places', selectedPlaces),
    buildListSection('Existing Character Homes', existingHomes),
  ]
    .filter(Boolean)
    .join('\n\n');
  return [
    { role: 'system', content: generationHomeSystemPrompt() },
    { role: 'user', content: userPrompt },
  ];
}

export function parseCharacterHome(reply: string, cityName: string): CharacterHome {
  const record = parseRecord(reply);
  const source = requireRecord(record.home, 'home');
  return normalizeCharacterHome({
    name: tagAndClamp(requireText(source.name, 'home.name'), cityName, CHARACTER_HOME_LIMITS.name),
    summary: tagAndClamp(
      requireText(source.summary, 'home.summary'),
      cityName,
      CHARACTER_HOME_LIMITS.summary,
    ),
    description: tagAndClamp(
      requireText(source.description, 'home.description'),
      cityName,
      CHARACTER_HOME_LIMITS.description,
    ),
  });
}

/* -------------------------------------------------------- calendar stage */

export function generationCalendarSystemPrompt(): string {
  return renderPrompt(PROMPTS.wizardCalendar.systemPrompt, {
    suggestedMin: CALENDAR_LIMITS.suggestedMin,
    suggestedMax: CALENDAR_LIMITS.suggestedMax,
    generatedMax: CALENDAR_LIMITS.generatedMax,
    titleMax: CALENDAR_LIMITS.title,
    detailMax: CALENDAR_LIMITS.detail,
    summaryMax: CALENDAR_LIMITS.summary,
  });
}

export function generationCalendarMessages(
  draft: SetupDraft,
  member: GenerationCastMember,
): ChatMessage[] {
  const home = normalizeCharacterHome(draft.characterHomes?.[member.id]);
  const ownHomeId = characterHomePlaceId(member.id);
  const characterHomeMarkup =
    buildCharacterHomeMarkup(home, { placeId: ownHomeId }) || '## Character Home\n\nNone';
  const places = buildSelectedPlacesWithIds(draft);
  for (const location of characterHomeLocations(draft)) {
    if (location.id === ownHomeId) continue;
    const owner = draft.characters[location.characterId]?.name.trim() || location.characterId;
    places.push(`${location.name} (id: ${location.id}) — home of ${owner}`);
  }
  const startDate = normalizeStartDate(draft.startDate);
  const openingWeek = Array.from({ length: CALENDAR_LIMITS.generatedOnceSpanDays }, (_, offset) => {
    const date = shiftCalendarDate(startDate, offset);
    return `${date} (${WEEKDAY_LABELS[calendarDateWeekday(date)]})`;
  });
  const otherPeople = [
    `- **${PROTAGONIST_CALENDAR_OWNER}:** ${
      draft.protagonist.name.trim() || 'the protagonist'
    } (the protagonist)`,
    ...[...new Set(draft.characterIds)]
      .filter((id) => id !== member.id && id !== PROTAGONIST_CALENDAR_OWNER)
      .map((id) => `- **cast:${id}:** ${draft.characters[id]?.name.trim() || id}`),
  ];
  const userPrompt = [
    buildCityStyleMarkup(draft),
    buildCharacterMarkup(member),
    characterHomeMarkup,
    buildProtagonistHomeMarkup(draft),
    buildListSection('Selected Places', places),
    buildListSection('Opening Week', openingWeek),
    buildListSection('Other Attendees', otherPeople),
  ]
    .filter(Boolean)
    .join('\n\n');
  return [
    { role: 'system', content: generationCalendarSystemPrompt() },
    { role: 'user', content: userPrompt },
  ];
}

/** Place ids a generated calendar may reference: selected places plus generated character homes. */
export function calendarAllowedLocationIds(draft: SetupDraft): string[] {
  return [
    ...new Set([
      ...draft.placeIds,
      ...characterHomeLocations(draft).map((location) => location.id),
    ]),
  ];
}

/**
 * Parse one character schedule + once-off calendar reply:
 * - `schedule`: optional 21-slot weekly default map (weekday × time → placeId | 'floating' | { location, activity? })
 * - `calendar`: optional array of strictly `once`-off plans in the opening week
 *   (empty summary until the event is done). Legacy `recurring` entries in
 *   `calendar` are folded into `schedule` if present.
 */
export interface ParseCharacterCalendarOptions {
  /** Owner cast id; filtered out of attendees. */
  ownerId?: string;
  /** Run Day 1 date used to validate opening-week dates. */
  startDate?: string;
  /** Allowed raw attendee ids (`protagonist` or cast ids). */
  allowedAttendeeIds?: readonly string[];
  /** Character's home location id (resolves `'home'` shorthand in schedule). */
  homeLocationId?: string | null;
}

export interface ParsedCharacterScheduleAndCalendar {
  schedule: WeeklySchedule;
  calendar: CharacterCalendarEvent[];
}

export function parseCharacterScheduleAndCalendar(
  reply: string,
  cityName: string,
  allowedPlaceIds: readonly string[] = [],
  options: ParseCharacterCalendarOptions = {},
): ParsedCharacterScheduleAndCalendar {
  const record = parseRecord(reply);
  const allowedPlaces = new Set(allowedPlaceIds);
  const homeLocationId = options.homeLocationId ?? (options.ownerId ? characterHomePlaceId(options.ownerId) : null);
  const schedule = normalizeWeeklySchedule(record.schedule, {
    allowedPlaceIds: allowedPlaces,
    homeLocationId,
  });

  if (record.calendar !== undefined && !Array.isArray(record.calendar)) {
    throw new Error('"calendar" must be an array.');
  }
  const rawCalendar = Array.isArray(record.calendar) ? record.calendar : [];
  if (rawCalendar.length > CALENDAR_LIMITS.generatedMax) {
    throw new Error(`calendar can include at most ${CALENDAR_LIMITS.generatedMax} events.`);
  }
  const taken = new Set<string>();
  const usedSlots = new Set<string>();
  const parseLocation = (
    entry: Record<string, unknown>,
    label: string,
  ): { locationId: string | null; newLocation: boolean } => {
    let locationId: string | null = null;
    if (entry.locationId !== undefined && entry.locationId !== null) {
      if (typeof entry.locationId !== 'string') {
        throw new Error(`${label}.locationId must be a place id string or null.`);
      }
      const rawLocationId = entry.locationId.trim();
      if (rawLocationId) {
        if (!allowedPlaces.has(rawLocationId)) {
          throw new Error(`${label}.locationId must be one of the allowed location ids or null.`);
        }
        locationId = rawLocationId;
      }
    }
    if (entry.newLocation !== undefined && typeof entry.newLocation !== 'boolean') {
      throw new Error(`${label}.newLocation must be true or false.`);
    }
    const newLocation = entry.newLocation === true;
    if (locationId && newLocation) {
      throw new Error(`${label} cannot set both locationId and newLocation true.`);
    }
    if (!locationId && !newLocation) {
      throw new Error(`${label} needs a locationId from an allowed location or newLocation true.`);
    }
    return { locationId, newLocation };
  };
  const allowedAttendees = options.allowedAttendeeIds ? new Set(options.allowedAttendeeIds) : null;
  const parseAttendees = (entry: Record<string, unknown>, label: string): string[] => {
    if (entry.attendees === undefined || entry.attendees === null) return [];
    if (!Array.isArray(entry.attendees)) {
      throw new Error(`${label}.attendees must be an array of ids.`);
    }
    const seen = new Set<string>();
    const outAttendees: string[] = [];
    for (const rawId of entry.attendees) {
      if (typeof rawId !== 'string' || !rawId.trim()) {
        throw new Error(`${label}.attendees must contain non-empty id strings.`);
      }
      let id = rawId.trim();
      if (id.startsWith('cast:')) id = id.slice('cast:'.length);
      if (id === options.ownerId) continue;
      if (allowedAttendees && !allowedAttendees.has(id)) {
        throw new Error(`${label}.attendees must use ids from Other Attendees.`);
      }
      if (seen.has(id)) continue;
      seen.add(id);
      outAttendees.push(id);
      if (outAttendees.length >= CALENDAR_LIMITS.maxAttendees) break;
    }
    return outAttendees;
  };
  const startDate = normalizeCalendarDate(options.startDate);
  const out: CharacterCalendarEvent[] = [];
  const legacyRecurring: unknown[] = [];
  rawCalendar.forEach((item, index) => {
    const label = `calendar[${index}]`;
    const entry = requireRecord(item, label);
    const kind = typeof entry.kind === 'string' ? entry.kind.trim().toLowerCase() : 'once';
    if (kind === 'recurring') {
      legacyRecurring.push(entry);
      return;
    }
    if (kind !== 'once') {
      throw new Error(`${label}.kind must be "once".`);
    }
    const attendees = parseAttendees(entry, label);
    const time = typeof entry.time === 'string' ? entry.time.trim().toLowerCase() : '';
    if (!isTimeOfDayId(time)) {
      throw new Error(`${label}.time must be a valid time of day.`);
    }
    const title = tagAndClamp(
      requireText(entry.title, `${label}.title`),
      cityName,
      CALENDAR_LIMITS.title,
    );
    let detail = '';
    if (entry.detail !== undefined && entry.detail !== null) {
      if (typeof entry.detail !== 'string') {
        throw new Error(`${label}.detail must be a string.`);
      }
      detail = tagAndClamp(entry.detail.trim(), cityName, CALENDAR_LIMITS.detail);
    }

    const date = normalizeCalendarDate(entry.date);
    if (!date) {
      throw new Error(`${label}.date must be a valid date in YYYY-MM-DD format.`);
    }
    if (startDate) {
      const offset = calendarDateDiff(startDate, date);
      if (offset === null || offset < 0 || offset >= CALENDAR_LIMITS.generatedOnceSpanDays) {
        throw new Error(
          `${label}.date must be within the opening week (${startDate} to ${shiftCalendarDate(
            startDate,
            CALENDAR_LIMITS.generatedOnceSpanDays - 1,
          )}).`,
        );
      }
    }
    if (entry.summary !== undefined && entry.summary !== null) {
      if (typeof entry.summary !== 'string') {
        throw new Error(`${label}.summary must be a string.`);
      }
      if (entry.summary.trim() !== '') {
        throw new Error(
          `${label}.summary must stay empty; a summary of what happened is added only after the event is done.`,
        );
      }
    }
    const slotKey = `once:${date}:${time}`;
    if (usedSlots.has(slotKey)) {
      throw new Error(`${label} duplicates the ${date} ${time} slot.`);
    }
    usedSlots.add(slotKey);
    const locationFields = parseLocation(entry, label);
    const event: OnceCalendarEvent = {
      id: createCalendarEventId('once', { date, time }, taken),
      kind: 'once',
      date,
      time,
      title,
      detail,
      summary: '',
      attendees,
      ...locationFields,
    };
    taken.add(event.id);
    out.push(event);
  });

  if (!record.schedule && legacyRecurring.length > 0) {
    return {
      schedule: weeklyScheduleFromLegacyEvents(legacyRecurring, {
        allowedPlaceIds: allowedPlaces,
        homeLocationId,
      }),
      calendar: out,
    };
  }
  return { schedule, calendar: out };
}

export function parseCharacterCalendar(
  reply: string,
  cityName: string,
  allowedPlaceIds: readonly string[] = [],
  options: ParseCharacterCalendarOptions = {},
): CharacterCalendarEvent[] {
  return parseCharacterScheduleAndCalendar(reply, cityName, allowedPlaceIds, options).calendar;
}

/* ---------------------------------------------------------- cast summary */

export function generationCastSummarySystemPrompt(): string {
  return renderPrompt(PROMPTS.wizardCastSummary.systemPrompt, {
    summaryMax: CAST_SUMMARY_MAX,
  });
}

export function generationCastSummaryMessages(
  draft: SetupDraft,
  member: GenerationCastMember,
): ChatMessage[] {
  const places = buildSelectedPlaces(draft);
  const userPrompt = [
    buildCityStyleMarkup(draft, { styleGuide: true }),
    buildCharacterMarkup(member),
    buildProtagonistHomeMarkup(draft),
    buildCharacterHomeMarkup(normalizeCharacterHome(draft.characterHomes?.[member.id])),
    buildListSection('Selected Places', places),
  ]
    .filter(Boolean)
    .join('\n\n');
  return [
    { role: 'system', content: generationCastSummarySystemPrompt() },
    { role: 'user', content: userPrompt },
  ];
}

/** Parse one cast summary reply: non-empty string, city-tagged and clamped. */
export function parseCharacterSummary(reply: string, cityName: string): string {
  const record = parseRecord(reply);
  return tagAndClamp(requireText(record.summary, 'summary'), cityName, CAST_SUMMARY_MAX);
}

/* -------------------------------------------------------- opening narration */

export function generationOpeningSystemPrompt(): string {
  return PROMPTS.wizardOpening.systemPrompt;
}

export function generationOpeningMessages(draft: SetupDraft): ChatMessage[] {
  const homeLines = ['## Home', ''];
  appendField(homeLines, 'Name', draft.apartment.name);
  appendField(homeLines, 'Summary', draft.apartment.summary);
  appendField(homeLines, 'Description', draft.apartment.description);
  const userPrompt = [
    buildCityStyleMarkup(draft, { styleGuide: true }),
    buildTextSection('Opening Instructions', draft.city.openingInstructions),
    renderProtagonistProfileMarkup(draft.protagonist),
    homeLines.join('\n').trim(),
  ]
    .filter(Boolean)
    .join('\n\n');
  return [
    { role: 'system', content: generationOpeningSystemPrompt() },
    { role: 'user', content: userPrompt },
  ];
}

export const OPENING_MESSAGE_MIN_COUNT = 3;
export const OPENING_MESSAGE_MAX_COUNT = 8;

export interface OpeningNarrationResult {
  /** Ordered narrator-only messages, each city-tagged. */
  openingMessages: string[];
}

/**
 * Parse the opening narration reply into a series of narrator-only messages
 * (scene-style `{ messages: [{ speaker, mood, message }] }`) plus the joined
 * narration string. Also accepts the legacy single-string `openingNarration`
 * shape (split into paragraphs) for older prompts/replies.
 */
export function parseOpeningNarration(reply: string, cityName: string): OpeningNarrationResult {
  const record = parseRecord(reply);
  if (record.messages !== undefined) {
    const rawMessages = record.messages;
    if (!Array.isArray(rawMessages)) {
      throw new Error('messages must be an array.');
    }
    if (
      rawMessages.length < OPENING_MESSAGE_MIN_COUNT ||
      rawMessages.length > OPENING_MESSAGE_MAX_COUNT
    ) {
      throw new Error(
        `messages must contain ${OPENING_MESSAGE_MIN_COUNT} to ${OPENING_MESSAGE_MAX_COUNT} entries.`,
      );
    }
    const texts = rawMessages.map((item, index) => {
      const label = `messages[${index}]`;
      const message = requireRecord(item, label);
      const speaker = typeof message.speaker === 'string' ? message.speaker.trim() : '';
      if (speaker !== 'narrator') {
        throw new Error(`${label}.speaker must be "narrator".`);
      }
      if (message.mood !== null) {
        throw new Error(`${label}.mood must be null.`);
      }
      return requireText(message.message, `${label}.message`);
    });
    return { openingMessages: resolveOpeningMessages(texts.join('\n\n'), texts, cityName) };
  }
  const legacy = tagAndClamp(
    requireText(record.openingNarration, 'openingNarration'),
    cityName,
    OPENING_NARRATION_MAX,
  );
  return { openingMessages: resolveOpeningMessages(legacy, undefined, cityName) };
}

/* ------------------------------------------------------------ generation plan */

/** One request-sized item in the ordered Generate pass, shown in the Generate step. */
export interface GenerationTask {
  id: string;
  stage: GenerationStage;
  title: string;
  /** Empty for current tasks (child rows show only their title). */
  description: string;
  /** 1-based position within a stage (place, home or cast member). */
  index?: number;
  total?: number;
}

/**
 * The ordered list of everything the Generate pass will request, mirroring
 * runGenerationPass: each selected location's minor characters (tracked per
 * location), each selected cast member's home place, each cast member's
 * personal Calendar, then each cast member's cast summary, then the opening
 * narration.
 */
export function planGenerationPass(
  draft: SetupDraft,
  city: { places: readonly CityPlace[] },
): GenerationTask[] {
  const tasks: GenerationTask[] = [];

  const places = selectedGenerationPlaces(draft, city);
  places.forEach((place, index) => {
    tasks.push({
      id: `place-${place.id}`,
      stage: 'places',
      title: place.name.trim() || 'Unnamed place',
      description: '',
      index: index + 1,
      total: places.length,
    });
  });

  const castIds = [...new Set(draft.characterIds)];
  const castName = (id: string): string => draft.characters[id]?.name.trim() || id;
  castIds.forEach((id, index) => {
    tasks.push({
      id: `home-${id}`,
      stage: 'homes',
      title: castName(id),
      description: '',
      index: index + 1,
      total: castIds.length,
    });
  });
  castIds.forEach((id, index) => {
    tasks.push({
      id: `character-${id}`,
      stage: 'characters',
      title: castName(id),
      description: '',
      index: index + 1,
      total: castIds.length,
    });
  });
  castIds.forEach((id, index) => {
    tasks.push({
      id: `summary-${id}`,
      stage: 'summaries',
      title: castName(id),
      description: '',
      index: index + 1,
      total: castIds.length,
    });
  });
  tasks.push({
    id: 'opening',
    stage: 'opening',
    title: 'Opening narration',
    description: '',
  });
  return tasks;
}

export type GenerationPlanGroupId = 'places' | 'homes' | 'characters' | 'summaries' | 'opening';

/** One top-level branch of the Generate tree. */
export interface GenerationPlanGroup {
  id: GenerationPlanGroupId;
  stage: GenerationStage;
  title: string;
  tasks: GenerationTask[];
}

/**
 * Group the flat Generate plan into the tree shown in the Generate step:
 * Minor characters (one child per location), Character homes (one child per
 * cast member), Calendars (one child per cast member) and Cast summaries (one
 * child per cast member). Tasks stay in pass order and keep their identity.
 */
export function groupGenerationPlan(tasks: readonly GenerationTask[]): GenerationPlanGroup[] {
  const groups: GenerationPlanGroup[] = [];
  const add = (id: GenerationPlanGroupId, stage: GenerationStage, title: string): void => {
    const matched = tasks.filter((task) => task.stage === stage);
    if (matched.length > 0) groups.push({ id, stage, title, tasks: matched });
  };
  add('places', 'places', 'Minor characters');
  add('homes', 'homes', 'Character homes');
  add('characters', 'characters', 'Calendars');
  add('summaries', 'summaries', 'Cast summaries');
  add('opening', 'opening', 'Opening narration');
  return groups;
}

/** Index of the plan task a progress event refers to, or -1 if none matches. */
export function generationTaskIndex(
  tasks: readonly GenerationTask[],
  progress: GenerationProgress,
): number {
  return tasks.findIndex(
    (task) =>
      task.stage === progress.stage &&
      (progress.index === undefined || task.index === progress.index),
  );
}

/** Progress event for starting a plan task (used for the initial running state). */
export function generationTaskProgress(task: GenerationTask): GenerationProgress {
  const index = task.index ?? 1;
  const total = task.total ?? 1;
  if (task.stage === 'places') {
    return {
      stage: 'places',
      index,
      total,
      label: `Generating minor characters for ${task.title}.`,
    };
  }
  if (task.stage === 'homes') {
    return {
      stage: 'homes',
      index,
      total,
      label: `Generating ${task.title}'s home.`,
    };
  }
  if (task.stage === 'summaries') {
    return {
      stage: 'summaries',
      index,
      total,
      label: `Generating ${task.title}'s summary (${index} of ${total}).`,
    };
  }
  if (task.stage === 'opening') {
    return { stage: 'opening', label: 'Generating the opening narration.' };
  }
  return {
    stage: 'characters',
    index,
    total,
    label: `Generating ${task.title}'s calendar (${index} of ${total}).`,
  };
}

/* --------------------------------------------------------- orchestration */

export interface RunGenerationPassParams {
  connection: EngineConnection;
  settings: Settings;
  draft: SetupDraft;
  city: { places: readonly CityPlace[] };
  signal: AbortSignal;
  onProgress?: (progress: GenerationProgress) => void;
  /** Task ids already completed earlier (e.g. before a cancelled pass) to skip. */
  skipTaskIds?: Iterable<string>;
  /**
   * Called as soon as one task's parsed response is received, before the next
   * request starts — callers can persist/apply partial results incrementally.
   */
  onTaskComplete?: (outcome: GeneratedTaskOutcome, task: GenerationTask) => void;
}

interface GenerationRequestContext {
  connection: EngineConnection;
  settings: Settings;
  draft: SetupDraft;
  city: { places: readonly CityPlace[] };
  signal: AbortSignal;
}

function castMemberFor(draft: SetupDraft, characterId: string): GenerationCastMember {
  const bible = draft.characters[characterId] ?? createEmptyBible();
  return { id: characterId, name: bible.name.trim() || characterId, bible };
}

async function requestPlaceMinorUpdate(
  context: GenerationRequestContext,
  source: RunPlaceDraft & { id: string },
  cityName: string,
): Promise<RunPlaceDraft> {
  const { connection, settings, draft, signal } = context;
  const minorCharacters = await requestStructured<MinorCharacter[]>({
    connection,
    settings,
    signal,
    messages: generationPlacesMessages(draft, source),
    repairNote: renderPrompt(PROMPTS.wizardMinorCharacters.repairNote, {
      maxMinors: MINOR_CHARACTERS_GENERATED_MAX,
    }),
    parse: (reply) => parsePlaceMinorCharacters(reply, source.minorCharacters ?? [], cityName),
  });
  return {
    name: source.name,
    icon: source.icon,
    color: source.color ?? DEFAULT_PLACE_COLOR,
    summary: source.summary,
    description: source.description,
    images: (source.images ?? []).map((image) => ({ ...image })),
    minorCharacters,
  };
}

async function requestCharacterHome(
  context: GenerationRequestContext,
  member: GenerationCastMember,
  cityName: string,
): Promise<CharacterHome> {
  const { connection, settings, draft, signal } = context;
  return requestStructured<CharacterHome>({
    connection,
    settings,
    signal,
    messages: generationHomeMessages(draft, member),
    repairNote: PROMPTS.wizardHome.repairNote,
    parse: (reply) => parseCharacterHome(reply, cityName),
  });
}

async function requestCharacterCalendar(
  context: GenerationRequestContext,
  member: GenerationCastMember,
  cityName: string,
): Promise<ParsedCharacterScheduleAndCalendar> {
  const { connection, settings, draft, signal } = context;
  const startDate = normalizeStartDate(draft.startDate);
  const allowedAttendeeIds = [
    PROTAGONIST_CALENDAR_OWNER,
    ...[...new Set(draft.characterIds)].filter((id) => id !== PROTAGONIST_CALENDAR_OWNER),
  ];
  return requestStructured<ParsedCharacterScheduleAndCalendar>({
    connection,
    settings,
    signal,
    messages: generationCalendarMessages(draft, member),
    repairNote: renderPrompt(PROMPTS.wizardCalendar.repairNote, {
      generatedMax: CALENDAR_LIMITS.generatedMax,
    }),
    parse: (reply) =>
      parseCharacterScheduleAndCalendar(reply, cityName, calendarAllowedLocationIds(draft), {
        ownerId: member.id,
        startDate,
        allowedAttendeeIds,
        homeLocationId: characterHomePlaceId(member.id),
      }),
  });
}

async function requestCastSummary(
  context: GenerationRequestContext,
  member: GenerationCastMember,
  cityName: string,
): Promise<string> {
  const { connection, settings, draft, signal } = context;
  return requestStructured<string>({
    connection,
    settings,
    signal,
    messages: generationCastSummaryMessages(draft, member),
    repairNote: renderPrompt(PROMPTS.wizardCastSummary.repairNote, {
      summaryMax: CAST_SUMMARY_MAX,
    }),
    parse: (reply) => parseCharacterSummary(reply, cityName),
  });
}

async function requestOpeningNarration(
  context: GenerationRequestContext,
  cityName: string,
): Promise<OpeningNarrationResult> {
  const { connection, settings, draft, signal } = context;
  return requestStructured<OpeningNarrationResult>({
    connection,
    settings,
    signal,
    messages: generationOpeningMessages(draft),
    repairNote: PROMPTS.wizardOpening.repairNote,
    parse: (reply) => parseOpeningNarration(reply, cityName),
  });
}

/** One task's generated result; applied to the draft on its own. */
export interface GeneratedTaskOutcome {
  taskId: string;
  details: Partial<GeneratedDetails>;
}

export interface RunGenerationTaskParams extends RunGenerationPassParams {
  task: GenerationTask;
}

/**
 * Run one Generate request on its own (individual Generate / Regenerate button).
 * Emits the same progress event as the full pass and returns only that task's
 * partial result.
 */
export async function runGenerationTask({
  connection,
  settings,
  draft,
  city,
  signal,
  onProgress,
  task,
}: RunGenerationTaskParams): Promise<GeneratedTaskOutcome> {
  const context: GenerationRequestContext = { connection, settings, draft, city, signal };
  const cityName = draft.city.cityName.trim() || 'Lantern City';
  onProgress?.(generationTaskProgress(task));

  if (task.stage === 'places') {
    const placeId = task.id.startsWith('place-') ? task.id.slice('place-'.length) : '';
    const source = selectedGenerationPlaces(draft, city).find((place) => place.id === placeId);
    if (!source) throw new Error('This location is no longer selected for the run.');
    const place = await requestPlaceMinorUpdate(context, source, cityName);
    return { taskId: task.id, details: { places: { [source.id]: place } } };
  }

  if (task.stage === 'homes') {
    const characterId = task.id.startsWith('home-') ? task.id.slice('home-'.length) : '';
    const member = castMemberFor(draft, characterId);
    const home = await requestCharacterHome(context, member, cityName);
    return { taskId: task.id, details: { homes: { [characterId]: home } } };
  }

  if (task.stage === 'characters') {
    const characterId = task.id.startsWith('character-') ? task.id.slice('character-'.length) : '';
    const member = castMemberFor(draft, characterId);
    const home = normalizeCharacterHome(draft.characterHomes?.[characterId]);
    if (characterHomeIsEmpty(home) || !home.name.trim()) {
      throw new Error(`Generate ${member.name}'s home before their calendar.`);
    }
    const generated = await requestCharacterCalendar(context, member, cityName);
    return {
      taskId: task.id,
      details: {
        schedules: { [characterId]: generated.schedule },
        calendars: { [characterId]: generated.calendar },
      },
    };
  }

  if (task.stage === 'summaries') {
    const characterId = task.id.startsWith('summary-') ? task.id.slice('summary-'.length) : '';
    const member = castMemberFor(draft, characterId);
    const summary = await requestCastSummary(context, member, cityName);
    return { taskId: task.id, details: { summaries: { [characterId]: summary } } };
  }

  const opening = await requestOpeningNarration(context, cityName);
  return {
    taskId: task.id,
    details: { openingMessages: opening.openingMessages },
  };
}

/** Run every task in plan order (Generate All), combining their results. */
export async function runGenerationPass(
  params: RunGenerationPassParams,
): Promise<GeneratedDetails> {
  const plan = planGenerationPass(params.draft, params.city);
  const skipTaskIds = new Set(params.skipTaskIds ?? []);
  const combined: GeneratedDetails = {
    places: {},
    homes: {},
    schedules: {},
    calendars: {},
    summaries: {},
    openingMessages: [],
  };
  let workingDraft = params.draft;
  for (const task of plan) {
    if (skipTaskIds.has(task.id)) continue;
    const outcome = await runGenerationTask({ ...params, draft: workingDraft, task });
    if (outcome.details.places) Object.assign(combined.places, outcome.details.places);
    if (outcome.details.homes) Object.assign(combined.homes, outcome.details.homes);
    if (outcome.details.schedules) {
      combined.schedules = { ...combined.schedules, ...outcome.details.schedules };
    }
    if (outcome.details.calendars) Object.assign(combined.calendars, outcome.details.calendars);
    if (outcome.details.summaries) Object.assign(combined.summaries, outcome.details.summaries);
    if (Array.isArray(outcome.details.openingMessages)) {
      combined.openingMessages = outcome.details.openingMessages;
    }
    workingDraft = applyGeneratedDetails(workingDraft, outcome.details);
    params.onTaskComplete?.(outcome, task);
  }
  return combined;
}
