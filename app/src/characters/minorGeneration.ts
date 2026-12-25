/**
 * Generate minor characters for one place. Used by the New Game Generate pass
 * (through generationPass.ts) and available during gameplay whenever a scene
 * needs a small, place-bound face: a server, a regular, a neighbour.
 *
 * A minor character is only a name plus a short summary covering appearance,
 * their relationship to the place, and personality. They are not major cast:
 * no bible, meters, relationships or images.
 */
import { requestStructured } from '@/ai/modelRequest';
import type { ChatMessage } from '@/ai/provider';
import { containsJsonObject, stripToJsonObject } from '@/ai/modelJson';
import { PROMPTS, renderPrompt } from '@/ai/prompts';
import { DEFAULT_CITY_NAME, tagCityName } from '@/city/cityTag';
import type { EngineConnection } from '@/engine/connections';
import type { Settings } from '@/schemas';
import {
  MINOR_CHARACTER_NAME_MAX,
  MINOR_CHARACTER_SUMMARY_MAX,
  createMinorCharacterId,
  type MinorCharacter,
} from './minor';

/** Most minor characters one gameplay request may ask the model to invent. */
export const MINOR_CHARACTERS_REQUEST_MAX = 3;

export interface MinorCharacterPlaceContext {
  name: string;
  summary?: string;
  description?: string;
  /** Minor characters already attached to the place (names and ids are not reused). */
  minorCharacters?: readonly { id?: string; name: string }[];
}

export interface MinorCharacterRequestContext {
  place: MinorCharacterPlaceContext;
  /** Actual city name; generated text still uses the `{{city}}` tag. */
  cityName?: string;
  /** Names of the major cast / protagonist to avoid reusing. */
  majorCastNames?: readonly string[];
  /** Optional scene beat or reason a new face is needed. */
  scene?: string;
  /** Tone or pace guidance from the run. */
  tone?: string;
  /** How many minor characters to create (default 1, max 3). */
  count?: number;
  /** Existing ids to keep new ids unique (usually the place's current ids). */
  takenIds?: Iterable<string>;
}

function clampCount(count: number | undefined): number {
  if (typeof count !== 'number' || !Number.isFinite(count)) return 1;
  return Math.min(MINOR_CHARACTERS_REQUEST_MAX, Math.max(1, Math.trunc(count)));
}

export function minorCharactersSystemPrompt(): string {
  return renderPrompt(PROMPTS.minorCharacters.systemPrompt, {
    nameMax: MINOR_CHARACTER_NAME_MAX,
    summaryMax: MINOR_CHARACTER_SUMMARY_MAX,
  });
}

export function minorCharactersMessages(context: MinorCharacterRequestContext): ChatMessage[] {
  const count = clampCount(context.count);
  const existingMinorNames = (context.place.minorCharacters ?? [])
    .map((minor) => minor.name.trim())
    .filter(Boolean);
  return [
    { role: 'system', content: minorCharactersSystemPrompt() },
    {
      role: 'user',
      content: JSON.stringify(
        {
          count,
          place: {
            name: context.place.name,
            summary: context.place.summary ?? '',
            description: context.place.description ?? '',
            existingMinorCharacters: existingMinorNames,
          },
          majorCastNames: (context.majorCastNames ?? []).map((name) => name.trim()).filter(Boolean),
          scene: context.scene?.trim() || undefined,
          tone: context.tone?.trim() || undefined,
        },
        null,
        2,
      ),
    },
  ];
}

interface ParseOptions {
  /** Actual city name (and default "Lantern City") to convert to the `{{city}}` tag. */
  cityName?: string;
  /** Names that must not be reused (existing minor characters, cast, protagonist). */
  existingNames?: readonly string[];
  /** Existing ids to avoid; new deterministic ids are derived from names. */
  takenIds?: Iterable<string>;
  /** Requested count; the reply must contain 1..count entries. */
  count?: number;
}

function parseRecord(reply: string): Record<string, unknown> {
  const trimmed = reply.trim();
  // A braced object is sliced from first `{` to last `}`; an explicit JSON
  // array is still parsed so it can report the clearer object-shape error.
  if (!containsJsonObject(trimmed) && !trimmed.startsWith('[')) {
    throw new Error('The reply did not contain a JSON object.');
  }
  const text = containsJsonObject(trimmed) ? stripToJsonObject(trimmed) : trimmed;
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    throw new Error('The reply was not valid JSON.');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('The reply must be a JSON object.');
  }
  return raw as Record<string, unknown>;
}

/**
 * Parse a minor-character reply into ready-to-append entries with unique ids.
 * Reply shape: `{ "minorCharacters": [{ "name": "...", "summary": "..." }] }`.
 */
export function parseGeneratedMinorCharacters(
  reply: string,
  options: ParseOptions = {},
): MinorCharacter[] {
  const cityName = options.cityName ?? DEFAULT_CITY_NAME;
  const count = clampCount(options.count);
  const raw = parseRecord(reply);
  if (!Array.isArray(raw.minorCharacters)) {
    throw new Error('The reply must include a "minorCharacters" array.');
  }
  if (raw.minorCharacters.length < 1) {
    throw new Error('The reply must include at least one minor character.');
  }
  if (raw.minorCharacters.length > count) {
    throw new Error(`The reply can include at most ${count} minor character(s).`);
  }

  const takenIds = new Set(options.takenIds ?? []);
  const seenNames = new Set(
    (options.existingNames ?? []).map((name) => name.trim().toLowerCase()).filter(Boolean),
  );
  const out: MinorCharacter[] = [];
  raw.minorCharacters.forEach((item, index) => {
    const label = `minorCharacters[${index}]`;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error(`${label} must be a JSON object.`);
    }
    const entry = item as Record<string, unknown>;
    if (typeof entry.name !== 'string' || !entry.name.trim()) {
      throw new Error(`${label}.name must be a non-empty string.`);
    }
    if (typeof entry.summary !== 'string' || !entry.summary.trim()) {
      throw new Error(`${label}.summary must be a non-empty string.`);
    }
    const name = tagCityName(entry.name.trim(), cityName)
      .replace(/\s+/g, ' ')
      .slice(0, MINOR_CHARACTER_NAME_MAX);
    const summary = tagCityName(entry.summary.trim(), cityName)
      .replace(/\s+/g, ' ')
      .slice(0, MINOR_CHARACTER_SUMMARY_MAX);
    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey)) {
      throw new Error(`${label}.name reuses an existing name: ${name}.`);
    }
    seenNames.add(nameKey);
    const id = createMinorCharacterId(name, takenIds);
    takenIds.add(id);
    out.push({ id, name, summary });
  });
  return out;
}

function repairNote(): string {
  return renderPrompt(PROMPTS.minorCharacters.repairNote, {
    requestMax: MINOR_CHARACTERS_REQUEST_MAX,
    nameMax: MINOR_CHARACTER_NAME_MAX,
    summaryMax: MINOR_CHARACTER_SUMMARY_MAX,
  });
}

/**
 * Request and validate new minor characters for a place. Returns entries with
 * unique ids that can be appended to the place's `minorCharacters` list.
 */
export async function generateMinorCharactersForPlace(
  connection: EngineConnection,
  settings: Settings,
  context: MinorCharacterRequestContext,
  signal: AbortSignal,
): Promise<MinorCharacter[]> {
  const count = clampCount(context.count);
  const takenIds = new Set(context.takenIds ?? []);
  for (const minor of context.place.minorCharacters ?? []) {
    if (minor.id) takenIds.add(minor.id);
  }
  const existingNames = [
    ...(context.place.minorCharacters ?? []).map((minor) => minor.name),
    ...(context.majorCastNames ?? []),
  ];
  return requestStructured({
    connection,
    settings,
    messages: minorCharactersMessages(context),
    signal,
    repairNote: repairNote(),
    parse: (reply) =>
      parseGeneratedMinorCharacters(reply, {
        cityName: context.cityName,
        existingNames,
        takenIds,
        count,
      }),
  });
}
