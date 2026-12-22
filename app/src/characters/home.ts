/**
 * Character home - the private residence each major character has in the run
 * (generated in the New Game Generate pass, run-only). Stored as a simple place
 * sketch: a name, a one-line summary and a richer description.
 */
import { PLACE_LIMITS } from '@/city/city';
import { tagCityName } from '@/city/cityTag';

export const CHARACTER_HOME_LIMITS = {
  name: PLACE_LIMITS.name,
  summary: PLACE_LIMITS.summary,
  description: PLACE_LIMITS.description,
} as const;

export interface CharacterHome {
  name: string;
  summary: string;
  description: string;
}

/** Stable run-place id prefix for a generated character home. */
export const CHARACTER_HOME_PLACE_PREFIX = 'home_';

/** Stable run-place id for a character's generated home. */
export function characterHomePlaceId(characterId: string): string {
  return `${CHARACTER_HOME_PLACE_PREFIX}${characterId}`.slice(0, 64);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function homeText(value: unknown, max: number): string {
  return typeof value === 'string' ? tagCityName(value.trim()).slice(0, max) : '';
}

/** Fresh blank home (used before the Generate pass creates one). */
export function createEmptyCharacterHome(): CharacterHome {
  return { name: '', summary: '', description: '' };
}

export function normalizeCharacterHome(raw: unknown): CharacterHome {
  const source = isRecord(raw) ? raw : {};
  return {
    name: homeText(source.name, CHARACTER_HOME_LIMITS.name),
    summary: homeText(source.summary, CHARACTER_HOME_LIMITS.summary),
    description: homeText(source.description, CHARACTER_HOME_LIMITS.description),
  };
}

export function characterHomeIsEmpty(home: CharacterHome | null | undefined): boolean {
  return !home || (!home.name.trim() && !home.summary.trim() && !home.description.trim());
}

export function cloneCharacterHome(home: CharacterHome): CharacterHome {
  return { name: home.name, summary: home.summary, description: home.description };
}
