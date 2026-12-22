/**
 * Scene generation step 3 (response): send the assembled start-scene prompt
 * and parse the opening-beat JSON.
 *
 * The parser enforces the output contract from the sceneStart system prompt:
 * an ordered `messages` array of 3-8 narrator/protagonist/present-cast lines
 * with the right mood rules, plus the suggested-reply choices for the current
 * setting. Nothing is committed to the save yet; the parsed response and raw
 * accepted reply are returned for inspection.
 */
import { PROMPTS } from '@/ai/prompts';
import { requestStructured } from '@/ai/modelRequest';
import { containsJsonObject, stripToJsonObject } from '@/ai/modelJson';
import { isMoodId, type MoodId } from '@/characters/bible';
import { DEFAULT_CITY_NAME, tagCityName } from '@/city/cityTag';
import type { EngineConnection } from '@/engine/connections';
import type { Settings } from '@/schemas';
import type { SceneStartPrompt } from './startScene';

export class SceneStartResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SceneStartResponseError';
  }
}

export type SceneStartSpeaker = 'narrator' | 'protagonist' | `cast:${string}`;

export interface SceneStartMessage {
  speaker: SceneStartSpeaker;
  /** Required valid mood on cast lines; null on narrator/protagonist lines. */
  mood: MoodId | null;
  /** Present cast physically visible during this message. */
  visible: `cast:${string}`[];
  /** `place:<id>` for existing/known places, or `new` before resolution. */
  location: string;
  /** Cue for the new place on the first `new` message of a beat; else null. */
  newLocation: string | null;
  message: string;
}

export interface SceneStartResponse {
  messages: SceneStartMessage[];
  choices: string[];
}

export interface ParseSceneStartOptions {
  /** Prefixed `cast:<id>` ids of every present cast member. */
  presentCastIds: readonly string[];
  /** Prefixed `place:<id>` ids allowed on messages (Current + Known Locations). */
  knownLocationIds?: readonly string[];
  /** True when Suggested replies are enabled (choices must be exactly 3). */
  suggestedReplies: boolean;
  /** Actual city name; literal city names in text fields are re-tagged. */
  cityName?: string;
}

interface BeatLocationState {
  newCue: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseMessage(
  value: unknown,
  presentCastIds: ReadonlySet<string>,
  knownLocationIds: ReadonlySet<string> | null,
  cityName: string,
  locationState: BeatLocationState,
): SceneStartMessage {
  if (!isRecord(value)) {
    throw new SceneStartResponseError(
      'Each message must be an object with speaker, mood, visible, location, newLocation and message.',
    );
  }
  const speaker = typeof value.speaker === 'string' ? value.speaker.trim() : '';
  if (!speaker) {
    throw new SceneStartResponseError('Each message needs a valid speaker.');
  }
  const message =
    typeof value.message === 'string' ? tagCityName(value.message.trim(), cityName) : '';
  if (!message) {
    throw new SceneStartResponseError('Each message must have non-empty text.');
  }
  let resolvedSpeaker: SceneStartSpeaker;
  let resolvedMood: MoodId | null;
  if (speaker === 'narrator' || speaker === 'protagonist') {
    if (value.mood !== null) {
      throw new SceneStartResponseError(
        '"narrator" and "protagonist" messages must have mood null.',
      );
    }
    resolvedSpeaker = speaker;
    resolvedMood = null;
  } else if (!speaker.startsWith('cast:')) {
    throw new SceneStartResponseError(
      '"speaker" must be "narrator", "protagonist", or "cast:<id>".',
    );
  } else if (!presentCastIds.has(speaker)) {
    throw new SceneStartResponseError(`Unknown cast speaker "${speaker}".`);
  } else if (!isMoodId(value.mood)) {
    throw new SceneStartResponseError('Cast messages require a valid mood.');
  } else {
    resolvedSpeaker = speaker as `cast:${string}`;
    resolvedMood = value.mood;
  }

  if (!Array.isArray(value.visible)) {
    throw new SceneStartResponseError('Each message needs a "visible" array.');
  }
  const visible: `cast:${string}`[] = [];
  for (const item of value.visible) {
    if (typeof item !== 'string' || !item.trim()) {
      throw new SceneStartResponseError('"visible" must contain cast:<id> strings.');
    }
    const id = item.trim();
    if (!id.startsWith('cast:') || !presentCastIds.has(id)) {
      throw new SceneStartResponseError(`Unknown visible cast "${id}".`);
    }
    if (!visible.includes(id as `cast:${string}`)) visible.push(id as `cast:${string}`);
  }

  const rawLocation = typeof value.location === 'string' ? value.location.trim() : '';
  if (!rawLocation) {
    throw new SceneStartResponseError('Each message needs a valid "location".');
  }
  let cue: string | null = null;
  if (value.newLocation !== undefined && value.newLocation !== null) {
    if (typeof value.newLocation !== 'string') {
      throw new SceneStartResponseError('"newLocation" must be a string or null.');
    }
    const trimmed = value.newLocation.trim();
    cue = trimmed || null;
  }
  let location: string;
  if (rawLocation === 'new') {
    if (locationState.newCue === null) {
      if (!cue) {
        throw new SceneStartResponseError(
          'The first message with location "new" needs a non-empty newLocation cue.',
        );
      }
      locationState.newCue = cue;
    } else if (cue && cue !== locationState.newCue) {
      throw new SceneStartResponseError('Only one new location can be introduced per beat.');
    }
    location = 'new';
  } else {
    if (!rawLocation.startsWith('place:')) {
      throw new SceneStartResponseError('Each message "location" must be "new" or a "place:<id>".');
    }
    if (knownLocationIds && !knownLocationIds.has(rawLocation)) {
      throw new SceneStartResponseError(`Unknown location "${rawLocation}".`);
    }
    if (cue) {
      throw new SceneStartResponseError(
        '"newLocation" must be null when location is an existing place.',
      );
    }
    location = rawLocation;
  }

  return {
    speaker: resolvedSpeaker,
    mood: resolvedMood,
    visible,
    location,
    newLocation: cue,
    message,
  };
}

function parseMessages(
  value: unknown,
  presentCastIds: ReadonlySet<string>,
  knownLocationIds: ReadonlySet<string> | null,
  cityName: string,
): SceneStartMessage[] {
  if (!Array.isArray(value)) {
    throw new SceneStartResponseError('messages must be an array.');
  }
  if (value.length < 3 || value.length > 8) {
    throw new SceneStartResponseError('messages must contain 3 to 8 entries.');
  }
  const state: BeatLocationState = { newCue: null };
  return value.map((entry) =>
    parseMessage(entry, presentCastIds, knownLocationIds, cityName, state),
  );
}

function parseChoices(value: unknown, suggestedReplies: boolean, cityName: string): string[] {
  if (!Array.isArray(value)) {
    throw new SceneStartResponseError('choices must be an array.');
  }
  if (!suggestedReplies) {
    if (value.length > 0) {
      throw new SceneStartResponseError(
        'choices must be an empty array when suggested replies are disabled.',
      );
    }
    return [];
  }
  if (value.length !== 3) {
    throw new SceneStartResponseError(
      'choices must contain exactly 3 entries when suggested replies are enabled.',
    );
  }
  const seen = new Set<string>();
  const choices: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      throw new SceneStartResponseError('choices must contain non-empty strings.');
    }
    const text = tagCityName(item.trim(), cityName);
    if (!text) {
      throw new SceneStartResponseError('choices must contain non-empty strings.');
    }
    if (text.length >= 140) {
      throw new SceneStartResponseError('Each choice must be under 140 characters.');
    }
    const key = text.toLowerCase();
    if (seen.has(key)) {
      throw new SceneStartResponseError('choices must be distinct.');
    }
    seen.add(key);
    choices.push(text);
  }
  return choices;
}

/**
 * Parse and validate the start-scene opening JSON. Structural problems, wrong
 * message counts, invalid speakers/moods, unknown or absent cast speakers, and
 * choice-count/length violations throw so the shared request helper asks for
 * one repair retry.
 */
export function parseSceneStartResponse(
  reply: string,
  options: ParseSceneStartOptions,
): SceneStartResponse {
  if (!containsJsonObject(reply)) {
    throw new SceneStartResponseError('The model did not return JSON.');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(stripToJsonObject(reply)) as unknown;
  } catch {
    throw new SceneStartResponseError('The model returned invalid JSON.');
  }
  if (!isRecord(raw)) {
    throw new SceneStartResponseError('The reply must be a JSON object.');
  }
  const cityName = options.cityName ?? DEFAULT_CITY_NAME;
  const presentCastIds = new Set(options.presentCastIds);
  const knownLocationIds = options.knownLocationIds ? new Set(options.knownLocationIds) : null;
  const messages = parseMessages(raw.messages, presentCastIds, knownLocationIds, cityName);
  const choices = parseChoices(raw.choices, Boolean(options.suggestedReplies), cityName);
  return { messages, choices };
}

export interface RequestSceneStartParams {
  connection: EngineConnection;
  settings: Settings;
  signal: AbortSignal;
  /** Assembled start-scene prompt (system + user messages) from buildSceneStartPrompt. */
  prompt: SceneStartPrompt;
  /** Actual run city name for re-tagging literal city names. */
  cityName?: string;
  /** Whether suggested replies are enabled for this request. */
  suggestedReplies?: boolean;
}

export interface SceneStartRequestResult {
  response: SceneStartResponse;
  /** Last raw assistant reply received (the accepted reply after any repair retry). */
  rawReply: string;
}

/**
 * Send the assembled start-scene prompt to the model, validate the opening
 * JSON and return the parsed response plus the accepted raw reply. Nothing is
 * committed to the save yet.
 */
export async function requestSceneStart({
  connection,
  settings,
  signal,
  prompt,
  cityName,
  suggestedReplies = true,
}: RequestSceneStartParams): Promise<SceneStartRequestResult> {
  const presentCastIds = prompt.payload.presentCast.map((cast) => cast.id);
  const knownLocationIds = [
    ...(prompt.payload.location.id ? [prompt.payload.location.id] : []),
    ...prompt.payload.knownLocations
      .map((location) => location.id)
      .filter((id): id is string => Boolean(id)),
  ];
  let rawReply = '';
  const response = await requestStructured<SceneStartResponse>({
    connection,
    settings,
    signal,
    messages: prompt.messages,
    repairNote: PROMPTS.sceneStart.repairNote,
    parse: (reply) =>
      parseSceneStartResponse(reply, {
        presentCastIds,
        knownLocationIds,
        suggestedReplies,
        cityName,
      }),
    onRawReply: (reply) => {
      rawReply = reply;
    },
  });
  return { response, rawReply };
}
