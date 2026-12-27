/**
 * Home-hub check-in (HSN): one structured AI request run when the protagonist
 * is at home. It produces four concrete outing / at-home suggestions and
 * decides whether any known contact has just sent the protagonist a text.
 * Nothing is committed here; callers apply the parsed result to the save.
 */
import { recordLlmDebugRequest } from '@/ai/debugLog';
import { PROMPTS, renderPrompt } from '@/ai/prompts';
import { requestStructured } from '@/ai/modelRequest';
import { stripToJsonObject } from '@/ai/modelJson';
import type { ChatMessage } from '@/ai/provider';
import {
  STAT_IDS,
  STAT_LABELS,
  type StatId,
} from '@/characters/bible';
import {
  PROTAGONIST_CALENDAR_OWNER,
  calendarDateDiff,
  shiftCalendarDate,
  type CharacterCalendarEvent,
} from '@/characters/calendar';
import { charactersAtLocation, dateForRunDay } from '@/characters/schedule';
import { isPublicPlace } from '@/city/city';
import { DEFAULT_CITY_NAME, resolveCityTag, tagCityName } from '@/city/cityTag';
import { TIME_OF_DAY_LABELS } from '@/city/timeOfDay';
import {
  evaluateDirectorV1,
  isIncomingMessageReason,
  parseIncomingMessageInvite,
  recordDirectorPush,
  type DirectorBrief,
  type EmittedDirectorMessage,
  type IncomingMessageInvite,
  type IncomingMessageReason,
} from '@/director/directorV1';
import type { EngineConnection } from '@/engine/connections';
import {
  appendPhoneMessage,
  createPhoneMessageId,
  formatThreadTranscript,
  getThreadMessages,
  MESSAGE_REPLY_TEXT_MAX,
  type PhoneMessage,
} from '@/messaging/messages';
import type { GameSave } from '@/repositories/saveRepo';
import type { Settings } from '@/schemas';
import { renderCharacterProfileMarkup } from '@/templates/characterProfile';
import { renderProtagonistProfileMarkup } from '@/templates/protagonistProfile';
import {
  formatRunDayDate,
  normalizeRelationshipSetting,
  pacePrompt,
  tonePrompt,
} from '@/wizard/setup';

export const HOME_SUGGESTION_COUNT = 4;
export const HOME_SUGGESTION_MAX = 140;
export const HOME_INCOMING_MAX = 2;
export const HOME_INCOMING_TEXT_MAX = MESSAGE_REPLY_TEXT_MAX;
export const HOME_RECOMMENDATION_CAST_CAP = 3;
export const HOME_EXPLORE_FALLBACK_ID = 'explore_fallback';
export const HOME_EXPLORE_FALLBACK_LABEL = 'Explore somewhere new in {{city}}';

export type HomeSuggestionKind = 'stat' | 'calendar' | 'explore';

export interface HomeSuggestion {
  id: string;
  kind: HomeSuggestionKind;
  label: string;
  stat?: StatId;
  placeId: string | null;
  placeName?: string;
  /** Resolved cast ids at this place (random up to 3 if >3). Never shown on the card. */
  presentCastIds?: string[];
  calendarEventId?: string;
  newLocation?: boolean;
}

export interface HomeSuggestionSlot {
  id: string;
  kind: HomeSuggestionKind;
  stat?: StatId;
  placeId: string | null;
  placeName?: string;
  presentCastIds?: string[];
  calendarEventId?: string;
  calendarTitle?: string;
  calendarDetail?: string;
  newLocation?: boolean;
}

export class HomeCheckInError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HomeCheckInError';
  }
}

export interface HomeIncomingMessage {
  contactId: string;
  text: string;
  reason?: IncomingMessageReason;
  invite?: IncomingMessageInvite;
}

export interface HomeCheckInResponse {
  suggestions: HomeSuggestion[];
  incomingMessages: HomeIncomingMessage[];
}

export interface HomeCheckInPromptOptions {
  cityName?: string;
  nsfw?: boolean;
}

export interface HomeCheckInPrompt {
  systemPrompt: string;
  userPrompt: string;
  messages: ChatMessage[];
  cityName: string;
  eligibleContactIds: string[];
  allowedPlaceIds: string[];
  senderHomePlaceIds: Record<string, string>;
  directorBrief: DirectorBrief;
  suggestionSlots: HomeSuggestionSlot[];
}

function hashSeed(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function createSeededRng(seed: string): () => number {
  let state = hashSeed(seed) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffledCopy<T>(items: readonly T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

function pickRandomCastIds(ids: readonly string[], rng: () => number): string[] {
  const unique = Array.from(new Set(ids));
  if (unique.length <= HOME_RECOMMENDATION_CAST_CAP) return unique;
  return shuffledCopy(unique, rng).slice(0, HOME_RECOMMENDATION_CAST_CAP);
}

/**
 * Deterministically build up to 4 home recommendation slots for `(today, currentSlot)`:
 * - Default: 1 slot per protagonist stat (`fitness`, `appearance`, `smarts`, `charm`).
 * - Calendar overrides: each `once` event at `(today, currentSlot)` replaces one
 *   randomly chosen stat slot (capped at 4).
 * - Stat slots: pure-random distinct populated non-home places (with random up to 3
 *   present cast ids stored for scene start, never shown on the card).
 * - Fallback: at most one `"Explore somewhere new"` slot if fewer distinct populated
 *   places exist; if still short after that, return fewer total slots.
 */
export function buildHomeSuggestionSlots(
  save: GameSave,
  cityName?: string,
): HomeSuggestionSlot[] {
  const snapshot = save.snapshot;
  const resolvedCity = cityName?.trim() || snapshot.city.cityName.trim() || DEFAULT_CITY_NAME;
  const today = dateForRunDay(snapshot.startDate, save.clock.day);
  const slot = save.clock.slot;
  const rng = createSeededRng(`${save.id}:${save.clock.day}:${slot}:home_recs`);

  const nonHomePlaces = snapshot.city.places.filter((place) => !place.home);
  const publicPlaces = nonHomePlaces.filter((place) => isPublicPlace(place));
  const placeById = new Map(nonHomePlaces.map((place) => [place.id, place]));

  const activeCalendar = (snapshot.protagonist.calendar ?? [])
    .filter(
      (entry) =>
        entry.kind === 'once' &&
        entry.summary.trim() === '' &&
        entry.date === today &&
        entry.time === slot,
    )
    .slice(0, HOME_SUGGESTION_COUNT);

  // Choose which stats to replace with calendar events at random.
  const replaceCount = Math.min(activeCalendar.length, STAT_IDS.length);
  const droppedStats = new Set(shuffledCopy(STAT_IDS, rng).slice(0, replaceCount));
  const remainingStats = STAT_IDS.filter((stat) => !droppedStats.has(stat));

  const out: HomeSuggestionSlot[] = [];

  for (const entry of activeCalendar) {
    const validPlace =
      entry.locationId && !entry.newLocation ? placeById.get(entry.locationId) : undefined;
    let presentCastIds: string[] | undefined;
    if (validPlace) {
      const attendees = entry.attendees.filter(
        (id) => id !== PROTAGONIST_CALENDAR_OWNER && Boolean(snapshot.cast[id]),
      );
      const here = charactersAtLocation(save, validPlace.id, today, slot).map(
        (item) => item.characterId,
      );
      const combined = pickRandomCastIds([...attendees, ...here], rng);
      if (combined.length > 0) presentCastIds = combined;
    }
    out.push({
      id: `cal_${entry.id}`,
      kind: 'calendar',
      placeId: validPlace?.id ?? null,
      ...(validPlace
        ? { placeName: resolveCityTag(validPlace.name.trim() || validPlace.id, resolvedCity) }
        : null),
      ...(presentCastIds ? { presentCastIds } : null),
      calendarEventId: entry.id,
      calendarTitle: resolveCityTag(entry.title, resolvedCity),
      ...(entry.detail.trim()
        ? { calendarDetail: resolveCityTag(entry.detail.trim(), resolvedCity) }
        : null),
      ...(entry.newLocation || !validPlace ? { newLocation: Boolean(entry.newLocation) } : null),
    });
  }

  // Public populated places in pure random order (homes/private places excluded).
  const populated = shuffledCopy(
    publicPlaces
      .map((place) => {
        const present = charactersAtLocation(save, place.id, today, slot).map(
          (item) => item.characterId,
        );
        return { place, present };
      })
      .filter((item) => item.present.length > 0),
    rng,
  );

  let usedFallback = false;
  let populatedIndex = 0;
  for (const stat of remainingStats) {
    if (out.length >= HOME_SUGGESTION_COUNT) break;
    const next = populated[populatedIndex];
    if (next) {
      populatedIndex += 1;
      out.push({
        id: `slot_${stat}`,
        kind: 'stat',
        stat,
        placeId: next.place.id,
        placeName: resolveCityTag(next.place.name.trim() || next.place.id, resolvedCity),
        presentCastIds: pickRandomCastIds(next.present, rng),
      });
    } else if (!usedFallback) {
      usedFallback = true;
      out.push({
        id: HOME_EXPLORE_FALLBACK_ID,
        kind: 'explore',
        placeId: null,
        newLocation: true,
      });
    }
  }

  return out;
}

function buildRecommendationSlotsMarkup(slots: readonly HomeSuggestionSlot[]): string {
  const llmSlots = slots.filter((slot) => slot.kind !== 'explore');
  const lines = ['## Recommendation Slots', ''];
  if (llmSlots.length === 0) {
    lines.push('None.');
    return lines.join('\n');
  }
  for (const slot of llmSlots) {
    if (slot.kind === 'calendar') {
      const place = slot.placeName
        ? `${slot.placeName} (id: ${slot.placeId})`
        : slot.newLocation
          ? 'New location'
          : 'TBD location';
      const detail = slot.calendarDetail ? ` — ${slot.calendarDetail}` : '';
      lines.push(
        `* id: \`${slot.id}\` · kind: calendar · title: "${slot.calendarTitle ?? 'Scheduled plan'}"${detail} · place: ${place}`,
      );
    } else if (slot.kind === 'stat' && slot.stat) {
      lines.push(
        `* id: \`${slot.id}\` · kind: stat · stat: ${STAT_LABELS[slot.stat]} · place: ${slot.placeName ?? slot.placeId ?? 'city'} (id: ${slot.placeId})`,
      );
    }
  }
  return lines.join('\n');
}

function defaultLabelForSlot(slot: HomeSuggestionSlot): string {
  if (slot.kind === 'explore') return HOME_EXPLORE_FALLBACK_LABEL;
  if (slot.kind === 'calendar') {
    const title = slot.calendarTitle?.trim() || 'Keep your scheduled plan';
    return slot.placeName ? `${title} at ${slot.placeName}` : title;
  }
  const statLabel = slot.stat ? STAT_LABELS[slot.stat] : 'something new';
  return slot.placeName
    ? `Head to ${slot.placeName} for something involving ${statLabel}`
    : `Do something involving ${statLabel}`;
}

export function isHomeSuggestion(value: unknown): value is HomeSuggestion {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  if (typeof entry.id !== 'string' || !entry.id.trim()) return false;
  if (entry.kind !== 'stat' && entry.kind !== 'calendar' && entry.kind !== 'explore') {
    return false;
  }
  if (typeof entry.label !== 'string' || !entry.label.trim()) return false;
  if (entry.placeId !== null && typeof entry.placeId !== 'string') return false;
  return true;
}

function addField(lines: string[], label: string, value: string): void {
  const trimmed = value.trim();
  if (!trimmed) return;
  lines.push(`**${label}:** ${trimmed}`, '');
}

export function homeCheckInSystemPrompt(
  options: Pick<HomeCheckInPromptOptions, 'nsfw'> = {},
): string {
  const nsfw = options.nsfw ?? false;
  return renderPrompt(PROMPTS.homeCheckIn.systemPrompt, {
    contentRule: nsfw
      ? PROMPTS.shared.contentRules.mature
      : PROMPTS.shared.contentRules.pg13,
    suggestionCount: HOME_SUGGESTION_COUNT,
    suggestionMax: HOME_SUGGESTION_MAX,
    incomingMax: HOME_INCOMING_MAX,
    incomingTextMax: HOME_INCOMING_TEXT_MAX,
  });
}

export function homeCheckInRepairNote(): string {
  return renderPrompt(PROMPTS.homeCheckIn.repairNote, {
    suggestionCount: HOME_SUGGESTION_COUNT,
    suggestionMax: HOME_SUGGESTION_MAX,
    incomingMax: HOME_INCOMING_MAX,
    incomingTextMax: HOME_INCOMING_TEXT_MAX,
  });
}

function eligibleContactIds(save: GameSave): string[] {
  const snapshot = save.snapshot;
  return snapshot.castIds.filter((id) => {
    const member = snapshot.cast[id];
    return Boolean(member?.metProtagonist && member.gaveContactInfo);
  });
}

function buildCityStyleMarkup(save: GameSave, cityName: string): string {
  const snapshot = save.snapshot;
  const lines = ['## City & Style', ''];
  addField(lines, 'Premise', resolveCityTag(snapshot.city.premise, cityName));
  addField(lines, 'Style guide', resolveCityTag(snapshot.city.styleGuide, cityName));
  addField(lines, 'Tone', tonePrompt(snapshot.tone, snapshot.customTone));
  addField(lines, 'Pace', pacePrompt(snapshot.pace, snapshot.customPace));
  return lines.join('\n').trim();
}

function buildProtagonistMarkup(save: GameSave, cityName: string): string {
  const snapshot = save.snapshot;
  const protagonist = snapshot.protagonist;
  const profile = renderProtagonistProfileMarkup({
    name: resolveCityTag(protagonist.name.trim() || 'the protagonist', cityName),
    age: protagonist.age ?? null,
    pronouns: resolveCityTag(protagonist.pronouns || 'they/them', cityName),
    appearance: resolveCityTag(protagonist.appearance, cityName),
    bio: resolveCityTag(protagonist.bio, cityName),
  });
  const stats = [
    `Fitness ${protagonist.stats.fitness}`,
    `Appearance ${protagonist.stats.appearance}`,
    `Smarts ${protagonist.stats.smarts}`,
    `Charm ${protagonist.stats.charm}`,
  ].join(' · ');
  const skills =
    protagonist.skills.length > 0
      ? protagonist.skills
          .map((skill) => `${resolveCityTag(skill.name, cityName)} (${skill.progress})`)
          .join(', ')
      : 'None yet';
  const lines = ['## Protagonist', '', profile, ''];
  addField(lines, 'Stats', stats);
  addField(lines, 'Skills', skills);
  addField(
    lines,
    'Money & rent',
    `Cash ${save.cash} · Rent ${snapshot.apartment.rent} due on the morning of every seventh day`,
  );
  return lines.join('\n').trim();
}

function locationName(
  save: GameSave,
  entry: { locationId?: string | null; newLocation?: boolean },
  cityName: string,
): string {
  if (!entry.locationId || entry.newLocation) return 'New location';
  const place = save.snapshot.city.places.find((candidate) => candidate.id === entry.locationId);
  return place ? resolveCityTag(place.name.trim() || place.id, cityName) : entry.locationId;
}

function attendeeNames(save: GameSave, entry: CharacterCalendarEvent, cityName: string): string {
  return entry.attendees
    .map((id) => {
      if (id === PROTAGONIST_CALENDAR_OWNER) {
        return resolveCityTag(save.snapshot.protagonist.name.trim() || 'You', cityName);
      }
      const member = save.snapshot.cast[id];
      return resolveCityTag(member?.name.trim() || id, cityName);
    })
    .join(', ');
}

function buildCalendarMarkup(save: GameSave, cityName: string): string {
  const snapshot = save.snapshot;
  const entries = snapshot.protagonist.calendar ?? [];
  const lines = ['## Upcoming Calendar', ''];
  const startDay = Math.max(1, save.clock.day);
  const today = shiftCalendarDate(snapshot.startDate, startDay - 1);
  const windowEnd = shiftCalendarDate(today, 7);
  const upcoming = entries.filter((entry) => {
    if (entry.kind === 'once') {
      return entry.summary.trim() === '' && entry.date >= today && entry.date <= windowEnd;
    }
    return true;
  });
  if (upcoming.length === 0) {
    lines.push('None.');
  } else {
    for (const entry of upcoming) {
      const when = `${formatRunDayDate(
        snapshot.startDate,
        (calendarDateDiff(snapshot.startDate, entry.date) ?? 0) + 1,
      )} ${TIME_OF_DAY_LABELS[entry.time]}`;
      const title = resolveCityTag(entry.title, cityName);
      const detail = resolveCityTag(entry.detail, cityName).trim();
      const place = locationName(save, entry, cityName);
      const withNames = attendeeNames(save, entry, cityName);
      lines.push(
        `* ${when} — ${title}${detail ? ` (${detail})` : ''} · location: ${place}${
          withNames ? ` · with: ${withNames}` : ''
        }`,
      );
    }
  }
  return lines.join('\n').trim();
}

function buildPlacesMarkup(save: GameSave, cityName: string): string {
  const snapshot = save.snapshot;
  const lines = ['## Places', ''];
  const places = snapshot.city.places.filter((place) => isPublicPlace(place));
  if (places.length === 0) {
    lines.push('None.');
  } else {
    for (const place of places) {
      const name = resolveCityTag(place.name.trim() || place.id, cityName);
      const summary = resolveCityTag(place.summary, cityName).trim();
      lines.push(`* ${name} (id: ${place.id})${summary ? ` — ${summary}` : ''}`);
    }
  }
  return lines.join('\n').trim();
}

function buildContactsMarkup(save: GameSave, cityName: string): string {
  const snapshot = save.snapshot;
  const ids = eligibleContactIds(save);
  const lines = ['## Contacts', ''];
  if (ids.length === 0) {
    lines.push('None.');
    return lines.join('\n').trim();
  }
  for (const id of ids) {
    const member = snapshot.cast[id]!;
    const contactName = resolveCityTag(member.name.trim() || id, cityName);
    const relationship = normalizeRelationshipSetting(member.protagonistRelationship, {
      fromName: contactName,
      toName: resolveCityTag(snapshot.protagonist.name.trim() || 'the protagonist', cityName),
    });
    const state = [
      `${relationship.status}${relationship.summary ? ` — ${resolveCityTag(relationship.summary, cityName)}` : ''}`,
      `Affinity ${member.affinity} · Attraction ${member.attraction}`,
    ].join(' · ');
    const homePlace = member.homeLocationId
      ? snapshot.city.places.find((place) => place.id === member.homeLocationId)
      : undefined;
    lines.push(`### Contact (id: ${id})`, '');
    lines.push(
      `<!-- id: ${id} -->`,
      renderCharacterProfileMarkup(member, { name: contactName }),
      '',
      `**Current state:** ${state}`,
      ...(homePlace
        ? [`**Home:** ${resolveCityTag(homePlace.name.trim() || homePlace.id, cityName)} (id: ${homePlace.id})`]
        : []),
      '',
    );
    const messages = getThreadMessages(save, id).slice(-6);
    if (messages.length > 0) {
      lines.push(
        '**Recent Messages:**',
        '',
        formatThreadTranscript(messages, contactName)
          .split('\n')
          .map((line) => resolveCityTag(line, cityName))
          .join('\n'),
        '',
      );
    } else {
      lines.push('**Recent Messages:** None yet.', '');
    }
  }
  return lines.join('\n').trim();
}

function buildRecentEventsMarkup(save: GameSave, cityName: string): string {
  const snapshot = save.snapshot;
  const recap = resolveCityTag(save.lastSceneRecap?.trim() ?? '', cityName).trim();
  const opening = (snapshot.openingMessages ?? [])
    .map((message) => resolveCityTag(message, cityName).trim())
    .filter(Boolean)
    .join('\n\n');
  const text = recap || opening;
  return `## Recent Events\n\n${text || 'None yet.'}`;
}

/** Build the Markdown prompt for the home-hub check-in. */
export function buildHomeCheckInPrompt(
  save: GameSave,
  options: HomeCheckInPromptOptions = {},
): HomeCheckInPrompt {
  const snapshot = save.snapshot;
  const cityName = options.cityName?.trim() || snapshot.city.cityName.trim() || DEFAULT_CITY_NAME;
  const homeName = resolveCityTag(snapshot.apartment.name.trim() || 'Apartment', cityName);
  const homeLines = ['## Current Home', ''];
  addField(homeLines, 'Name', homeName);
  addField(homeLines, 'Summary', resolveCityTag(snapshot.apartment.summary, cityName));
  addField(homeLines, 'Description', resolveCityTag(snapshot.apartment.description, cityName));
  const clockLines = [
    '## Clock',
    '',
    `Day ${save.clock.day} — ${formatRunDayDate(snapshot.startDate, save.clock.day)} — ${TIME_OF_DAY_LABELS[save.clock.slot]}`,
  ];
  const facts = (save.storyFacts ?? [])
    .map((fact) => resolveCityTag(fact.trim(), cityName))
    .filter(Boolean);
  const storyFactsMarkup = [
    '## Story Facts',
    '',
    facts.length > 0 ? facts.map((fact) => `* ${fact}`).join('\n') : 'None yet.',
  ].join('\n');
  const directorBrief = evaluateDirectorV1(save);
  const suggestionSlots = buildHomeSuggestionSlots(save, cityName);
  const systemPrompt = homeCheckInSystemPrompt({ nsfw: options.nsfw });
  const userPrompt = [
    buildCityStyleMarkup(save, cityName),
    buildProtagonistMarkup(save, cityName),
    homeLines.join('\n').trim(),
    clockLines.join('\n').trim(),
    directorBrief.promptNotes,
    buildRecommendationSlotsMarkup(suggestionSlots),
    buildCalendarMarkup(save, cityName),
    storyFactsMarkup,
    buildRecentEventsMarkup(save, cityName),
    buildPlacesMarkup(save, cityName),
    buildContactsMarkup(save, cityName),
  ]
    .filter(Boolean)
    .join('\n\n');
  const allowedPlaceIds = save.snapshot.city.places
    .filter((place) => isPublicPlace(place))
    .map((place) => place.id);
  const contacts = eligibleContactIds(save);
  const senderHomePlaceIds: Record<string, string> = {};
  for (const id of contacts) {
    const homeId = save.snapshot.cast[id]?.homeLocationId;
    if (homeId && save.snapshot.city.places.some((place) => place.id === homeId)) {
      senderHomePlaceIds[id] = homeId;
    }
  }
  return {
    systemPrompt,
    userPrompt,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    cityName,
    eligibleContactIds: contacts,
    allowedPlaceIds,
    senderHomePlaceIds,
    directorBrief,
    suggestionSlots,
  };
}

/** Validate the home check-in JSON reply: slot-matched suggestions + 0–2 incoming texts. */
export function parseHomeCheckInResponse(
  reply: string,
  cityName: string,
  allowedContactIds: readonly string[] = [],
  allowedPlaceIds: readonly string[] = [],
  slots: readonly HomeSuggestionSlot[] = [],
  senderHomePlaceIds: Readonly<Record<string, string>> = {},
): HomeCheckInResponse {
  let raw: unknown;
  try {
    raw = JSON.parse(stripToJsonObject(reply));
  } catch {
    throw new HomeCheckInError('The reply was not valid JSON.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HomeCheckInError('The reply must be a JSON object.');
  }
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.suggestions)) {
    throw new HomeCheckInError('The reply must include a "suggestions" array.');
  }

  const llmSlots = slots.filter((slot) => slot.kind !== 'explore');
  const expectedIds = new Set(llmSlots.map((slot) => slot.id));
  const textById = new Map<string, string>();
  const seenTexts = new Set<string>();

  if (record.suggestions.length !== llmSlots.length) {
    throw new HomeCheckInError(
      `suggestions must contain exactly ${llmSlots.length} entries matching ## Recommendation Slots.`,
    );
  }
  record.suggestions.forEach((item, index) => {
    const label = `suggestions[${index}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new HomeCheckInError(`${label} must be a { id, text } object.`);
    }
    const entry = item as Record<string, unknown>;
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!id || !expectedIds.has(id)) {
      throw new HomeCheckInError(`${label}.id does not match an assigned recommendation slot.`);
    }
    if (textById.has(id)) {
      throw new HomeCheckInError(`suggestions includes duplicate slot id "${id}".`);
    }
    if (typeof entry.text !== 'string' || !entry.text.trim()) {
      throw new HomeCheckInError(`${label}.text must be a non-empty string.`);
    }
    const text = tagCityName(entry.text.trim(), cityName).slice(0, HOME_SUGGESTION_MAX);
    const key = text.toLowerCase();
    if (seenTexts.has(key)) {
      throw new HomeCheckInError('suggestions must be distinct.');
    }
    seenTexts.add(key);
    textById.set(id, text);
  });

  const suggestions: HomeSuggestion[] = slots.map((slot) => {
    const label =
      slot.kind === 'explore'
        ? HOME_EXPLORE_FALLBACK_LABEL
        : (textById.get(slot.id) ?? defaultLabelForSlot(slot));
    return {
      id: slot.id,
      kind: slot.kind,
      label,
      ...(slot.stat ? { stat: slot.stat } : null),
      placeId: slot.placeId,
      ...(slot.placeName ? { placeName: slot.placeName } : null),
      ...(slot.presentCastIds ? { presentCastIds: [...slot.presentCastIds] } : null),
      ...(slot.calendarEventId ? { calendarEventId: slot.calendarEventId } : null),
      ...(slot.newLocation ? { newLocation: true } : null),
    };
  });
  if (record.incomingMessages === undefined || !Array.isArray(record.incomingMessages)) {
    throw new HomeCheckInError('The reply must include an "incomingMessages" array.');
  }
  if (record.incomingMessages.length > HOME_INCOMING_MAX) {
    throw new HomeCheckInError(
      `incomingMessages can include at most ${HOME_INCOMING_MAX} entries.`,
    );
  }
  const allowedContacts = new Set(allowedContactIds);
  const seenContacts = new Set<string>();
  const incomingMessages: HomeIncomingMessage[] = [];
  record.incomingMessages.forEach((item, index) => {
    const label = `incomingMessages[${index}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new HomeCheckInError(`${label} must be a JSON object.`);
    }
    const entry = item as Record<string, unknown>;
    const contactId = typeof entry.contactId === 'string' ? entry.contactId.trim() : '';
    if (!contactId) {
      throw new HomeCheckInError(`${label}.contactId must be a non-empty string.`);
    }
    if (!allowedContacts.has(contactId)) {
      throw new HomeCheckInError(`${label}.contactId is not a known contact with a thread.`);
    }
    if (seenContacts.has(contactId)) {
      throw new HomeCheckInError('incomingMessages can include at most one message per contact.');
    }
    seenContacts.add(contactId);
    if (typeof entry.text !== 'string' || !entry.text.trim()) {
      throw new HomeCheckInError(`${label}.text must be a non-empty string.`);
    }
    const reason = isIncomingMessageReason(entry.reason) ? entry.reason : undefined;
    let invite: IncomingMessageInvite | undefined;
    if (entry.invite !== undefined && entry.invite !== null) {
      const senderHome = senderHomePlaceIds[contactId];
      const contactAllowedPlaces =
        senderHome && !allowedPlaceIds.includes(senderHome)
          ? [...allowedPlaceIds, senderHome]
          : allowedPlaceIds;
      try {
        invite = parseIncomingMessageInvite(
          entry.invite,
          contactAllowedPlaces,
          cityName,
          `${label}.invite`,
        );
      } catch (err) {
        throw new HomeCheckInError(err instanceof Error ? err.message : `${label}.invite is invalid.`);
      }
    }
    incomingMessages.push({
      contactId,
      text: tagCityName(entry.text.trim(), cityName).slice(0, HOME_INCOMING_TEXT_MAX),
      ...(reason ? { reason } : null),
      ...(invite ? { invite } : null),
    });
  });
  return { suggestions, incomingMessages };
}

export interface RequestHomeCheckInParams {
  connection: EngineConnection;
  settings: Settings;
  signal: AbortSignal;
  save: GameSave;
  cityName?: string;
  nsfw?: boolean;
}

export interface RequestHomeCheckInResult {
  response: HomeCheckInResponse;
  rawReply: string;
}

/** Send the home-hub check-in prompt and validate the reply (one repair retry). */
export async function requestHomeCheckIn({
  connection,
  settings,
  signal,
  save,
  cityName,
  nsfw,
}: RequestHomeCheckInParams): Promise<RequestHomeCheckInResult> {
  const prompt = buildHomeCheckInPrompt(save, {
    cityName,
    nsfw: nsfw ?? settings.nsfw,
  });
  recordLlmDebugRequest({
    timestamp: new Date().toISOString(),
    durationMs: 0,
    providerUrl: 'director://v1',
    request: {
      model: 'director-v1',
      messages: [
        { role: 'system', content: 'Director V1 evaluation trace' },
        { role: 'user', content: prompt.directorBrief.promptNotes },
      ],
      temperature: 0,
      max_tokens: 0,
      stream: false,
    },
    ok: true,
    response: prompt.directorBrief.debug,
  });
  let rawReply = '';
  const response = await requestStructured<HomeCheckInResponse>({
    connection,
    settings,
    signal,
    messages: prompt.messages,
    repairNote: homeCheckInRepairNote(),
    parse: (reply) =>
      parseHomeCheckInResponse(
        reply,
        prompt.cityName,
        prompt.eligibleContactIds,
        prompt.allowedPlaceIds,
        prompt.suggestionSlots,
        prompt.senderHomePlaceIds,
      ),
    onRawReply: (reply) => {
      rawReply = reply;
    },
  });
  return { response, rawReply };
}

/**
 * Structured suggestions stored for the current clock, or [] when stale/missing.
 * Legacy `string[]` suggestions are intentionally ignored to trigger a fresh check-in.
 */
export function currentHomeSuggestions(save: GameSave): HomeSuggestion[] {
  if (!Array.isArray(save.homeSuggestions)) return [];
  const clock = save.homeSuggestionsClock;
  if (!clock || clock.day !== save.clock.day || clock.slot !== save.clock.slot) return [];
  const valid = save.homeSuggestions.filter(isHomeSuggestion);
  if (valid.length === 0 || valid.length !== save.homeSuggestions.length) return [];
  return valid;
}

/** Apply parsed suggestions and append incoming contact messages to save threads. */
export function applyHomeCheckInToSave(save: GameSave, response: HomeCheckInResponse): GameSave {
  let next: GameSave = save;
  const emitted: EmittedDirectorMessage[] = [];
  for (const incoming of response.incomingMessages) {
    const existing = getThreadMessages(next, incoming.contactId);
    const id = createPhoneMessageId(
      existing.map((entry) => entry.id),
      next.clock.day,
      next.clock.slot,
    );
    const reason: IncomingMessageReason = incoming.reason ?? (incoming.invite ? 'invite' : 'friendly_chat');
    const message: PhoneMessage = {
      id,
      from: 'contact',
      text: incoming.text,
      day: next.clock.day,
      slot: next.clock.slot,
      read: false,
      reason,
      ...(incoming.invite ? { invite: incoming.invite } : null),
    };
    next = appendPhoneMessage(next, incoming.contactId, message);
    emitted.push({
      contactId: incoming.contactId,
      messageId: id,
      reason,
      ...(incoming.invite ? { invite: incoming.invite } : null),
    });
  }
  next = recordDirectorPush(next, emitted);
  return {
    ...next,
    homeSuggestions: [...response.suggestions],
    homeSuggestionsClock: { day: save.clock.day, slot: save.clock.slot },
  };
}
