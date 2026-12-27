/**
 * Scene generation step 3: assemble the start-scene prompt.
 *
 * The context-selection response decides the present cast and the location; a
 * new place may have been generated for the scene. This module expands those
 * ids into the full, selected-only context (cast profiles and live state,
 * full location with its minor characters, city/player state, time of day and
 * the player's role-play prompt) and wraps it in the start-scene system
 * prompt. It only builds the messages for now - nothing is sent to the model.
 */
import { PROMPTS, renderPrompt } from '@/ai/prompts';
import type { ChatMessage } from '@/ai/provider';
import {
  STAT_LABELS,
  type CharacterVoiceByRelationship,
  type StatId,
} from '@/characters/bible';
import type { CharacterHome } from '@/characters/home';
import type { MinorCharacter } from '@/characters/minor';
import type { BackdropPreset, PlaceIconId } from '@/city/city';
import {
  IMPORTANT_DATE_LOOKAHEAD_DAYS,
  SEASON_LABELS,
  activeSeasonNote,
  importantDatesInRange,
  importantDatesOnDate,
  mergeImportantDates,
  seasonForDate,
} from '@/city/calendarDates';
import { shiftCalendarDate } from '@/characters/calendar';
import { resolveCityTag } from '@/city/cityTag';
import { PROTAGONIST_CALENDAR_OWNER } from '@/characters/calendar';
import {
  dateForRunDay,
  resolveCharacterLocation,
  type LocationSource,
} from '@/characters/schedule';
import type { GeneratedPlaceFields } from '@/city/placeGeneration';
import { TIME_OF_DAY_LABELS, type TimeOfDayId } from '@/city/timeOfDay';
import {
  formatThreadTranscript,
  getMessageHistory,
  getRecentThreadMessages,
  getStoredRecentMessages,
} from '@/messaging/messages';
import type { GameSave } from '@/repositories/saveRepo';
import { renderSceneCharacterMarkup } from '@/templates/sceneCharacter';
import { renderSceneLocationMarkup } from '@/templates/sceneLocation';
import { renderSceneProtagonistMarkup } from '@/templates/sceneProtagonist';
import { buildKnownLocationsMarkup, buildSceneKnownLocations } from './sceneLocations';
import {
  buildScenePlayerContext,
  currentDayCalendarEntries,
  type SceneContextSelection,
  type ScenePlayerContext,
} from './contextSelection';
import {
  normalizeStartDate,
  pacePrompt,
  parseIsoDate,
  tonePrompt,
  type RelationshipStatus,
} from '@/wizard/setup';

export class SceneStartPromptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SceneStartPromptError';
  }
}

export interface SceneStartRelationship {
  status: RelationshipStatus;
  summary: string;
  details: string;
}

export interface SceneStartOtherRelationship extends SceneStartRelationship {
  /** Prefixed `cast:<id>` of the related cast member. */
  id: string;
  /** Resolved character name for the relationship target. */
  name: string;
  /** Whether the related cast member is present in this scene. */
  isInScene: boolean;
}

export interface SceneStartCalendarEntry {
  /** Display label for the time slot, e.g. `Morning`. */
  time: string;
  /** Known place name mentioned by the event, or an empty string. */
  locationName: string;
  title: string;
  detail: string;
  /** Resolved names of other attendees, excluding this calendar's owner. */
  attendees: string[];
}

export interface SceneStartLocationContext {
  /** Prefixed `place:<id>`, or null for a place newly invented for this scene. */
  id: string | null;
  name: string;
  backdrop: BackdropPreset;
  icon: PlaceIconId;
  color: string;
  summary: string;
  description: string;
  /** Staff and regulars belonging to the place (not major cast). */
  minorCharacters: MinorCharacter[];
  home: boolean;
  /** True for a newly invented place that has not been committed to the save yet. */
  minor: boolean;
}

export interface SceneStartCastContext {
  /** Prefixed `cast:<id>`. */
  id: string;
  name: string;
  age: number | null;
  birthday: string;
  pronouns: string;
  accentColor: string;
  appearance: string;
  bio: string;
  personality: string;
  voice: string;
  voiceByRelationship: CharacterVoiceByRelationship;
  romance: string;
  sexuality: string;
  statPreference: StatId | null;
  summary: string;
  metProtagonist: boolean;
  knowsName: boolean;
  gaveContactInfo: boolean;
  affinity: number;
  attraction: number;
  relationshipWithPlayer: SceneStartRelationship;
  /** Relationships toward other cast members, keyed `cast:<id>`. */
  relationships: Record<string, SceneStartOtherRelationship>;
  home: CharacterHome | null;
  /** Deterministically resolved location for the current `(date, slot)`. */
  currentLocation?: {
    locationId: string | null;
    locationName: string;
    source: LocationSource;
    activity?: string;
  };
  /** Current-day once-off calendar entries. */
  calendar: SceneStartCalendarEntry[];
  /** Concrete memories this character keeps from ended scenes. */
  memories: string[];
  /** General summary of all messages with this contact, or blank. */
  messageHistory: string;
  /** Latest batch of messages since the last summary update (or stored snapshot). */
  recentMessages: string;
}

export interface SceneStartStyleContext {
  /** Preset/custom tone label plus its guidance. */
  tone: string;
  /** Preset/custom pace label plus its guidance. */
  pace: string;
}

export interface SceneStartPromptPayload {
  playerContext: ScenePlayerContext;
  style: SceneStartStyleContext;
  timeOfDay: TimeOfDayId;
  roleplayPrompt: string;
  location: SceneStartLocationContext;
  knownLocations: SceneStartLocationContext[];
  presentCast: SceneStartCastContext[];
}

export const SCENE_PRESENT_CAST_HEADING = '## Present Cast';

export interface SceneStartPrompt {
  payload: SceneStartPromptPayload;
  systemPrompt: string;
  /** Markdown City & Style section built from the run's city/style settings. */
  cityStyleMarkup: string;
  /** Markdown protagonist block rendered from config/templates.json. */
  protagonistMarkup: string;
  /** Markdown location/background-regulars block rendered from config/templates.json. */
  locationMarkup: string;
  /** Markdown Known Locations section (filtered run locations). */
  knownLocationsMarkup: string;
  /** Markdown character blocks rendered from config/templates.json. */
  presentCastMarkup: string;
  /** Markdown Scene Time section with the run date and time of day. */
  sceneTimeMarkup: string;
  /** Markdown Player Action section with the player's submitted action. */
  playerActionMarkup: string;
  userPrompt: string;
  messages: ChatMessage[];
}

export interface SceneStartPromptOptions {
  /** Generated place from requestSceneNewPlace when the selection asked for one. */
  newPlace?: GeneratedPlaceFields | null;
  suggestedReplies?: boolean;
  nsfw?: boolean;
  /** Soft narrative nudge toward opportunities involving this protagonist stat. */
  statFocus?: StatId;
}

function cityText(value: string, cityName: string): string {
  return resolveCityTag(value.trim(), cityName);
}

function prefixedId(prefix: 'cast:' | 'place:', value: string): string | null {
  return value.startsWith(prefix) ? value.slice(prefix.length) : null;
}

function buildLocationContext(
  save: GameSave,
  selection: SceneContextSelection,
  newPlace: GeneratedPlaceFields | null | undefined,
  cityName: string,
): SceneStartLocationContext {
  if (selection.requestNewLocation) {
    if (!newPlace) {
      throw new SceneStartPromptError(
        'A generated new place is required when requestNewLocation is true.',
      );
    }
    return {
      id: null,
      name: cityText(newPlace.name, cityName),
      backdrop: newPlace.backdrop,
      icon: newPlace.icon,
      color: newPlace.color,
      summary: cityText(newPlace.summary, cityName),
      description: cityText(newPlace.description, cityName),
      minorCharacters: [],
      home: false,
      minor: true,
    };
  }
  const locationId = selection.locationId;
  if (!locationId) {
    throw new SceneStartPromptError(
      'A catalogue locationId is required when requestNewLocation is false.',
    );
  }
  const rawId = prefixedId('place:', locationId);
  const place = rawId
    ? save.snapshot.city.places.find((candidate) => candidate.id === rawId)
    : undefined;
  if (!place) {
    throw new SceneStartPromptError(`Unknown selected location id "${locationId}".`);
  }
  return {
    id: `place:${place.id}`,
    name: cityText(place.name.trim() || place.id, cityName),
    backdrop: place.backdrop,
    icon: place.icon,
    color: place.color,
    summary: cityText(place.summary, cityName),
    description: cityText(place.description, cityName),
    minorCharacters: (place.minorCharacters ?? []).map((minor) => ({
      id: minor.id,
      name: cityText(minor.name, cityName),
      summary: cityText(minor.summary, cityName),
    })),
    home: place.home === true,
    minor: false,
  };
}

function buildCastContext(
  save: GameSave,
  rawId: string,
  selectedRawIds: ReadonlySet<string>,
  cityName: string,
): SceneStartCastContext {
  const member = save.snapshot.cast[rawId];
  if (!member) {
    throw new SceneStartPromptError(`Unknown selected cast id "cast:${rawId}".`);
  }
  const relationships: Record<string, SceneStartOtherRelationship> = {};
  for (const [rawOtherId, relationship] of Object.entries(member.relationships ?? {})) {
    if (rawOtherId === '__protagonist__') continue;
    const otherRawId = rawOtherId.startsWith('cast:')
      ? rawOtherId.slice('cast:'.length)
      : rawOtherId;
    const other = save.snapshot.cast[otherRawId];
    const id = `cast:${otherRawId}`;
    relationships[id] = {
      id,
      name: other ? cityText(other.name.trim() || otherRawId, cityName) : otherRawId,
      status: relationship.status,
      summary: cityText(relationship.summary, cityName),
      details: cityText(relationship.details ?? '', cityName),
      isInScene: selectedRawIds.has(otherRawId),
    };
  }
  const calendar: SceneStartCalendarEntry[] = currentDayCalendarEntries(
    member.calendar ?? [],
    save.snapshot.startDate,
    save.clock,
    cityName,
    save.snapshot.city.places,
    (attendeeId) => {
      if (attendeeId === PROTAGONIST_CALENDAR_OWNER) {
        return cityText(save.snapshot.protagonist.name.trim() || 'You', cityName);
      }
      const attendee = save.snapshot.cast[attendeeId];
      return attendee ? cityText(attendee.name.trim() || attendeeId, cityName) : attendeeId;
    },
  ).map((entry) => ({
    time: TIME_OF_DAY_LABELS[entry.time],
    locationName: entry.locationName,
    title: entry.title,
    detail: entry.detail,
    attendees: entry.attendees,
  }));
  const name = cityText(member.name.trim() || rawId, cityName);
  const homePlace = member.homeLocationId
    ? save.snapshot.city.places.find((place) => place.id === member.homeLocationId)
    : undefined;
  const recentBatch = getRecentThreadMessages(save, rawId);
  const recentRaw =
    recentBatch.length > 0
      ? formatThreadTranscript(recentBatch, name)
      : getStoredRecentMessages(save, rawId);
  const date = dateForRunDay(save.snapshot.startDate, save.clock.day);
  const resolvedLocation = resolveCharacterLocation(save, rawId, date, save.clock.slot);
  return {
    id: `cast:${rawId}`,
    name,
    age: member.age,
    birthday: cityText(member.birthday, cityName),
    pronouns: cityText(member.pronouns, cityName),
    accentColor: member.accentColor,
    appearance: cityText(member.appearance, cityName),
    bio: cityText(member.bio, cityName),
    personality: cityText(member.personality, cityName),
    voice: cityText(member.voice, cityName),
    voiceByRelationship: {
      unknown: cityText(member.voiceByRelationship.unknown, cityName),
      acquaintance: cityText(member.voiceByRelationship.acquaintance, cityName),
      friend: cityText(member.voiceByRelationship.friend, cityName),
      enemy: cityText(member.voiceByRelationship.enemy, cityName),
      rival: cityText(member.voiceByRelationship.rival, cityName),
      crushing: cityText(member.voiceByRelationship.crushing, cityName),
      lover: cityText(member.voiceByRelationship.lover, cityName),
      family: cityText(member.voiceByRelationship.family, cityName),
    },
    romance: cityText(member.romance, cityName),
    sexuality: cityText(member.sexuality, cityName),
    statPreference: member.statPreference,
    summary: cityText(member.summary, cityName),
    metProtagonist: member.metProtagonist,
    knowsName: member.knowsName,
    gaveContactInfo: member.gaveContactInfo,
    affinity: member.affinity,
    attraction: member.attraction,
    relationshipWithPlayer: {
      status: member.protagonistRelationship.status,
      summary: cityText(member.protagonistRelationship.summary, cityName),
      details: cityText(member.protagonistRelationship.details, cityName),
    },
    relationships,
    home: homePlace
      ? {
          name: cityText(homePlace.name, cityName),
          summary: cityText(homePlace.summary, cityName),
          description: cityText(homePlace.description, cityName),
        }
      : null,
    currentLocation: {
      locationId: resolvedLocation.locationId ? `place:${resolvedLocation.locationId}` : null,
      locationName: resolvedLocation.placeName ?? 'Out in the city',
      source: resolvedLocation.source,
      ...(resolvedLocation.activity ? { activity: resolvedLocation.activity } : null),
    },
    calendar,
    memories: (member.memories ?? []).map((memory) => cityText(memory, cityName)).filter(Boolean),
    messageHistory: cityText(getMessageHistory(save, rawId), cityName),
    recentMessages: cityText(recentRaw, cityName),
  };
}

/** Expand the selected ids into the full selected-only start-scene payload. */
export function buildSceneStartPromptPayload(
  save: GameSave,
  roleplayPrompt: string,
  selection: SceneContextSelection,
  options: Pick<SceneStartPromptOptions, 'newPlace'> = {},
): SceneStartPromptPayload {
  const snapshot = save.snapshot;
  const cityName = snapshot.city.cityName;
  const selectedRawIds = new Set<string>();
  for (const id of selection.characterIds) {
    const rawId = prefixedId('cast:', id);
    if (!rawId) {
      throw new SceneStartPromptError(`Invalid selected cast id "${id}".`);
    }
    selectedRawIds.add(rawId);
  }
  const presentCast = selection.characterIds.map((id) =>
    buildCastContext(save, prefixedId('cast:', id)!, selectedRawIds, cityName),
  );
  const location = buildLocationContext(save, selection, options.newPlace, cityName);
  const knownLocations = buildSceneKnownLocations(save, [...selectedRawIds]);
  if (location.id && !knownLocations.some((entry) => entry.id === location.id)) {
    knownLocations.unshift(location);
  }
  return {
    playerContext: buildScenePlayerContext(save),
    style: {
      tone: resolveCityTag(tonePrompt(snapshot.tone, snapshot.customTone), cityName),
      pace: resolveCityTag(pacePrompt(snapshot.pace, snapshot.customPace), cityName),
    },
    timeOfDay: save.clock.slot,
    roleplayPrompt: roleplayPrompt.trim(),
    location,
    knownLocations,
    presentCast,
  };
}

/** System prompt for writing the scene's opening beat. */
export function sceneStartSystemPrompt(
  options: Pick<SceneStartPromptOptions, 'suggestedReplies' | 'nsfw'> = {},
): string {
  const suggestedReplies = options.suggestedReplies ?? true;
  const nsfw = options.nsfw ?? false;
  return renderPrompt(PROMPTS.sceneStart.systemPrompt, {
    contentRule: nsfw
      ? PROMPTS.shared.contentRules.mature
      : PROMPTS.shared.contentRules.pg13,
    choicesRule: suggestedReplies ? PROMPTS.sceneStart.choicesOn : PROMPTS.sceneStart.choicesOff,
  });
}

function buildCityStyleMarkup(payload: SceneStartPromptPayload): string {
  const { city } = payload.playerContext;
  const lines = ['## City & Style', ''];
  const add = (label: string, value: string): void => {
    const trimmed = value.trim();
    if (trimmed) lines.push(`**${label}:** ${trimmed}`, '');
  };
  add('Premise', city.premise);
  add('Style guide', city.styleGuide);
  add('Tone', payload.style.tone);
  add('Pace', payload.style.pace);
  return lines.join('\n').trim();
}

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;
const MONTH_NAMES = [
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

function sceneDateLabel(startDate: string, day: number): string {
  const parts = parseIsoDate(normalizeStartDate(startDate));
  if (!parts) return startDate;
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  date.setUTCDate(date.getUTCDate() + Math.max(0, Math.trunc(day) - 1));
  return `${WEEKDAY_NAMES[date.getUTCDay()]} ${date.getUTCDate()} ${MONTH_NAMES[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

export function buildSceneTimeMarkup(save: GameSave, timeOfDay: TimeOfDayId): string {
  const cityName = save.snapshot.city.cityName;
  const dateStr = dateForRunDay(save.snapshot.startDate, save.clock.day);
  const season = seasonForDate(dateStr);
  const seasonLabel = SEASON_LABELS[season];
  const lines = [
    '## Scene Time',
    '',
    `${sceneDateLabel(save.snapshot.startDate, save.clock.day)} · ${timeOfDay} (${seasonLabel})`,
  ];

  const seasonNote = activeSeasonNote(save.snapshot.city.seasonNotes, dateStr);
  if (seasonNote) {
    lines.push('', `**${seasonLabel} in ${cityName}:** ${cityText(seasonNote, cityName)}`);
  }

  const allDates = mergeImportantDates(
    save.snapshot.city.importantDates,
    save.snapshot.cast,
    cityName,
  );
  if (allDates.length > 0) {
    const todayDates = importantDatesOnDate(allDates, dateStr);
    if (todayDates.length > 0) {
      lines.push('', '**Today:**');
      for (const entry of todayDates) {
        const title = cityText(entry.title, cityName);
        const detail = cityText(entry.detail, cityName);
        const label = entry.kind === 'birthday' ? 'birthday' : entry.scale;
        lines.push(`- [${label}] ${title}${detail ? ` — ${detail}` : ''}`);
      }
    }
    const lookaheadStart = shiftCalendarDate(dateStr, 1);
    const lookaheadEnd = shiftCalendarDate(dateStr, IMPORTANT_DATE_LOOKAHEAD_DAYS);
    const upcoming = importantDatesInRange(allDates, lookaheadStart, lookaheadEnd);
    if (upcoming.length > 0) {
      lines.push('', `**Upcoming (next ${IMPORTANT_DATE_LOOKAHEAD_DAYS} days):**`);
      for (const occ of upcoming) {
        const title = cityText(occ.entry.title, cityName);
        const label = occ.entry.kind === 'birthday' ? 'birthday' : occ.entry.scale;
        lines.push(`- ${occ.date} [${label}] ${title}`);
      }
    }
  }

  return lines.join('\n');
}

/** Assemble the system + user messages for the start-scene request. */
export function buildSceneStartPrompt(
  save: GameSave,
  roleplayPrompt: string,
  selection: SceneContextSelection,
  options: SceneStartPromptOptions = {},
): SceneStartPrompt {
  const payload = buildSceneStartPromptPayload(save, roleplayPrompt, selection, options);
  const systemPrompt = sceneStartSystemPrompt(options);
  const cityName = save.snapshot.city.cityName;
  const cityStyleMarkup = buildCityStyleMarkup(payload);
  const homeIsCurrentLocation =
    payload.location.id !== null &&
    payload.location.id === `place:${payload.playerContext.currentHome.id}`;
  const protagonistMarkup = renderSceneProtagonistMarkup(payload.playerContext, {
    homeIsCurrentLocation,
  });
  const locationMarkup = renderSceneLocationMarkup(payload.location);
  const knownLocationsMarkup = buildKnownLocationsMarkup(payload.knownLocations, cityName);
  const presentCastMarkup = payload.presentCast
    .map(
      (cast) =>
        `<!-- id: ${cast.id} -->\n${renderSceneCharacterMarkup(cast, {
          sceneLocationName: payload.location.name,
        })}`,
    )
    .join('\n\n');
  const sceneTimeMarkup = buildSceneTimeMarkup(save, payload.timeOfDay);
  const statNudge = options.statFocus
    ? `\n\n(Soft focus: look for natural moments involving the protagonist's ${STAT_LABELS[options.statFocus]}.)`
    : '';
  const playerActionMarkup = `## Player Action\n\n${payload.roleplayPrompt}${statNudge}`;
  const sections = [
    cityStyleMarkup,
    protagonistMarkup,
    locationMarkup,
    knownLocationsMarkup,
    presentCastMarkup ? `${SCENE_PRESENT_CAST_HEADING}\n\n${presentCastMarkup}` : '',
    sceneTimeMarkup,
    playerActionMarkup,
  ].filter(Boolean);
  const userPrompt = sections.join('\n\n');
  return {
    payload,
    systemPrompt,
    cityStyleMarkup,
    protagonistMarkup,
    locationMarkup,
    knownLocationsMarkup,
    presentCastMarkup,
    sceneTimeMarkup,
    playerActionMarkup,
    userPrompt,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  };
}
