/**
 * Minor Characters - small, place-bound NPC constructs.
 *
 * A minor character belongs to one place and has only a name plus a short
 * summary covering appearance, their relationship to that place, and
 * personality. They are lighter than the major cast (no bible, meters, images
 * or relationships) and may be authored with a place, generated during the New
 * Game Generate pass, or generated during gameplay as needed.
 */
import { tagCityName } from '@/city/cityTag';

export const MINOR_CHARACTER_NAME_MAX = 80;
export const MINOR_CHARACTER_SUMMARY_MAX = 200;
/** Most minor characters the Generate pass adds for one place in a single request. */
export const MINOR_CHARACTERS_GENERATED_MAX = 2;
export const MINOR_CHARACTER_SUMMARY_HINT =
  'Appearance, relationship to this place, and personality.';

export interface MinorCharacter {
  id: string;
  name: string;
  /** Short summary: appearance, relationship to their place, and personality. */
  summary: string;
}

export interface MinorCharacterErrors {
  name?: string;
  summary?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanMinorText(value: string, max: number): string {
  return tagCityName(value.replace(/\s+/g, ' ').trim()).slice(0, max);
}

function slugPart(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
}

/** Deterministic unique id for a minor character within one place. */
export function createMinorCharacterId(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = `mc_${slugPart(name) || 'character'}`;
  let id = base;
  let counter = 2;
  while (used.has(id)) {
    id = `${base.slice(0, 58)}_${counter++}`;
  }
  return id;
}

/** Make a new minor-character row (used by editors when adding an entry). */
export function createMinorCharacter(
  name = '',
  summary = '',
  taken: Iterable<string> = [],
): MinorCharacter {
  return { id: createMinorCharacterId(name, taken), name, summary };
}

/**
 * Normalise stored/partial minor-character lists: trims and tags text, clamps
 * lengths, drops non-object and fully empty rows, and keeps ids unique.
 */
export function normalizeMinorCharacters(raw: unknown): MinorCharacter[] {
  if (!Array.isArray(raw)) return [];
  const taken = new Set<string>();
  const out: MinorCharacter[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const name = cleanMinorText(
      typeof item.name === 'string' ? item.name : '',
      MINOR_CHARACTER_NAME_MAX,
    );
    const summary = cleanMinorText(
      typeof item.summary === 'string' ? item.summary : '',
      MINOR_CHARACTER_SUMMARY_MAX,
    );
    if (!name && !summary) continue;
    let id = typeof item.id === 'string' ? item.id.trim().slice(0, 64) : '';
    if (!id || taken.has(id)) id = createMinorCharacterId(name, taken);
    taken.add(id);
    out.push({ id, name, summary });
  }
  return out;
}

/** Per-item validation errors; entries with no errors are empty objects. */
export function validateMinorCharacters(list: readonly MinorCharacter[]): MinorCharacterErrors[] {
  return list.map((minor) => {
    const errors: MinorCharacterErrors = {};
    const name = minor.name.trim();
    if (!name) errors.name = 'Name is required.';
    else if (name.length > MINOR_CHARACTER_NAME_MAX) {
      errors.name = `Name can be at most ${MINOR_CHARACTER_NAME_MAX} characters.`;
    }
    const summary = minor.summary.trim();
    if (!summary) errors.summary = 'Summary is required.';
    else if (summary.length > MINOR_CHARACTER_SUMMARY_MAX) {
      errors.summary = `Summary can be at most ${MINOR_CHARACTER_SUMMARY_MAX} characters.`;
    }
    return errors;
  });
}

export function minorCharactersEqual(
  a: readonly MinorCharacter[],
  b: readonly MinorCharacter[],
): boolean {
  return (
    a.length === b.length &&
    a.every(
      (item, index) =>
        item.id === b[index]!.id &&
        item.name.trim() === b[index]!.name.trim() &&
        item.summary.trim() === b[index]!.summary.trim(),
    )
  );
}
