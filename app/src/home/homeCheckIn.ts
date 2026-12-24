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
  PROTAGONIST_CALENDAR_OWNER,
  calendarDateDiff,
  shiftCalendarDate,
  type CharacterCalendarEvent,
} from '@/characters/calendar';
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
  suggestions: string[];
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
  directorBrief: DirectorBrief;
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
      ? PROMPTS.sceneStart.contentRules.mature
      : PROMPTS.sceneStart.contentRules.pg13,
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
  const places = snapshot.city.places.filter((place) => !place.home);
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
    lines.push(`### Contact (id: ${id})`, '');
    lines.push(
      `<!-- id: ${id} -->`,
      renderCharacterProfileMarkup(member, { name: contactName }),
      '',
      `**Current state:** ${state}`,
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
  const systemPrompt = homeCheckInSystemPrompt({ nsfw: options.nsfw });
  const userPrompt = [
    buildCityStyleMarkup(save, cityName),
    buildProtagonistMarkup(save, cityName),
    homeLines.join('\n').trim(),
    clockLines.join('\n').trim(),
    directorBrief.promptNotes,
    buildCalendarMarkup(save, cityName),
    storyFactsMarkup,
    buildRecentEventsMarkup(save, cityName),
    buildPlacesMarkup(save, cityName),
    buildContactsMarkup(save, cityName),
  ]
    .filter(Boolean)
    .join('\n\n');
  const allowedPlaceIds = save.snapshot.city.places
    .filter((place) => !place.home)
    .map((place) => place.id);
  return {
    systemPrompt,
    userPrompt,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    cityName,
    eligibleContactIds: eligibleContactIds(save),
    allowedPlaceIds,
    directorBrief,
  };
}

/** Validate the home check-in JSON reply: 4 suggestions + 0–2 incoming texts. */
export function parseHomeCheckInResponse(
  reply: string,
  cityName: string,
  allowedContactIds: readonly string[] = [],
  allowedPlaceIds: readonly string[] = [],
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
  if (record.suggestions.length !== HOME_SUGGESTION_COUNT) {
    throw new HomeCheckInError(
      `suggestions must contain exactly ${HOME_SUGGESTION_COUNT} entries.`,
    );
  }
  const seenSuggestions = new Set<string>();
  const suggestions: string[] = [];
  record.suggestions.forEach((item, index) => {
    if (typeof item !== 'string' || !item.trim()) {
      throw new HomeCheckInError(`suggestions[${index}] must be a non-empty string.`);
    }
    const suggestion = tagCityName(item.trim(), cityName).slice(0, HOME_SUGGESTION_MAX);
    const key = suggestion.toLowerCase();
    if (seenSuggestions.has(key)) {
      throw new HomeCheckInError('suggestions must be distinct.');
    }
    seenSuggestions.add(key);
    suggestions.push(suggestion);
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
      try {
        invite = parseIncomingMessageInvite(
          entry.invite,
          allowedPlaceIds,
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
      ),
    onRawReply: (reply) => {
      rawReply = reply;
    },
  });
  return { response, rawReply };
}

/** Suggestions stored for the current clock, or [] when stale/missing. */
export function currentHomeSuggestions(save: GameSave): string[] {
  if (!Array.isArray(save.homeSuggestions)) return [];
  const clock = save.homeSuggestionsClock;
  if (!clock || clock.day !== save.clock.day || clock.slot !== save.clock.slot) return [];
  return save.homeSuggestions.filter(
    (suggestion): suggestion is string => typeof suggestion === 'string',
  );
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
