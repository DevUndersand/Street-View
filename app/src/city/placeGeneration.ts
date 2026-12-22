/**
 * Prompt + parsing for "Generate a place from prompt" in the City & Places
 * library. The model returns `{ "place": { ... } }` with a name, backdrop
 * preset, icon, accent color, one-line summary and a richer description.
 */
import {
  BACKDROP_IDS,
  DEFAULT_BACKDROP,
  PLACE_ICON_IDS,
  PLACE_ICON_LABELS,
  PLACE_LIMITS,
  isBackdropPreset,
  normalizePlaceColor,
  normalizePlaceIcon,
  type BackdropPreset,
  type PlaceIconId,
} from './city';
import { containsJsonObject, stripToJsonObject } from '@/ai/modelJson';
import { PROMPTS, renderPrompt } from '@/ai/prompts';
import { DEFAULT_CITY_NAME, tagCityName } from './cityTag';

export class PlaceGenerationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlaceGenerationError';
  }
}

export interface GeneratedPlaceFields {
  name: string;
  backdrop: BackdropPreset;
  icon: PlaceIconId;
  color: string;
  summary: string;
  description: string;
}

/** System prompt for inventing one destination place for the city library. */
export function placeGenerationSystemPrompt(): string {
  const icons = PLACE_ICON_IDS.map((id) => `${id} (${PLACE_ICON_LABELS[id]})`).join(', ');
  const backdrops = BACKDROP_IDS.join(', ');
  return renderPrompt(PROMPTS.place.systemPrompt, {
    icons,
    backdrops,
    cityTagRule: PROMPTS.shared.cityTagRule,
  });
}

/** User message: the player's idea plus the existing names to avoid duplicating. */
export function placeGenerationUserMessage(prompt: string, existingNames: string[]): string {
  const names = existingNames.map((name) => name.trim()).filter((name) => name.length > 0);
  return [
    PROMPTS.place.userIntro,
    prompt.trim(),
    names.length > 0
      ? renderPrompt(PROMPTS.place.existingNamesLine, { names: names.join(', ') })
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, max: number, cityName: string): string {
  return typeof value === 'string' ? tagCityName(value.trim(), cityName).slice(0, max) : '';
}

/** Parse a model reply ({ place: {...} } or flat fields) into place draft fields. */
export function parseGeneratedPlace(
  reply: string,
  cityName: string = DEFAULT_CITY_NAME,
): GeneratedPlaceFields {
  if (!containsJsonObject(reply)) throw new PlaceGenerationError('The model did not return JSON.');
  let raw: unknown;
  try {
    raw = JSON.parse(stripToJsonObject(reply)) as unknown;
  } catch {
    throw new PlaceGenerationError('The model returned invalid JSON.');
  }
  if (!isRecord(raw)) {
    throw new PlaceGenerationError('The model did not return a place object.');
  }
  const source = isRecord(raw.place) ? raw.place : raw;

  const name = text(source.name, PLACE_LIMITS.name, cityName);
  const summary = text(source.summary, PLACE_LIMITS.summary, cityName);
  const description = text(source.description, PLACE_LIMITS.description, cityName);
  const backdrop = isBackdropPreset(source.backdrop) ? source.backdrop : DEFAULT_BACKDROP;
  const icon = normalizePlaceIcon(source.icon, backdrop);
  const color = normalizePlaceColor(source.color);

  const missing: string[] = [];
  if (!name) missing.push('Name is required.');
  if (!summary) missing.push('Summary is required.');
  if (!description) missing.push('Description is required.');
  if (missing.length > 0) {
    throw new PlaceGenerationError(`The place is missing required fields: ${missing.join(' ')}`);
  }
  return { name, backdrop, icon, color, summary, description };
}
