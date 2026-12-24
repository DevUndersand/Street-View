import { PROMPTS } from '@/ai/prompts';
/**
 * City name tag.
 *
 * Authored and generated text (place summaries/descriptions, character fields,
 * default city setup) refers to the city as `{{city}}` instead of hard-coding
 * its name, so the same content can follow the city name configured later.
 * Prompts ask the model to emit the tag; normalisation converts literal default
 * city names; `resolveCityTag` swaps the tag for the actual name when content
 * is shown or assembled into a prompt.
 */
export const CITY_TAG = '{{city}}';
export const DEFAULT_CITY_NAME = 'St. Clair Falls';
const LEGACY_CITY_NAMES = ['Lantern City'] as const;

export const CITY_TAG_RULE = PROMPTS.shared.cityTagRule;

const CITY_TAG_PATTERN = /\{\{\s*city\s*\}\}/gi;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Normalise tag spacing/casing and replace literal city names with `{{city}}`. */
export function tagCityName(value: string, cityName: string = DEFAULT_CITY_NAME): string {
  if (!value) return value;
  const names = [
    ...new Set([DEFAULT_CITY_NAME, ...LEGACY_CITY_NAMES, cityName.trim()].filter(Boolean)),
  ]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp);
  if (names.length === 0) return value.replace(CITY_TAG_PATTERN, CITY_TAG);
  const pattern = new RegExp(`\\{\\{\\s*city\\s*\\}\\}|${names.join('|')}`, 'gi');
  return value.replace(pattern, CITY_TAG);
}

/** Replace every `{{city}}` tag (any spacing/casing) with the actual city name. */
export function resolveCityTag(value: string, cityName: string = DEFAULT_CITY_NAME): string {
  return value.replace(CITY_TAG_PATTERN, cityName);
}
