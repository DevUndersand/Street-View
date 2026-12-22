/**
 * Placeholder helpers: one backdrop image per location type and time of day
 * plus one character image placeholder, stored under
 * Data/Places/Placeholders/<type>/<slot>.<ext>.
 */
import { BACKDROP_IDS, type BackdropPreset } from './city';
import { placeImageExtension } from './placeImages';
import { TIME_OF_DAY_IDS, type TimeOfDayId } from './timeOfDay';

/** Subfolder and single slot name for the character image placeholder. */
export const CHARACTER_PLACEHOLDER_TYPE = 'character';
export const CHARACTER_PLACEHOLDER_SLOT = 'image';

/** `cafe/morning.png`, `park/evening.jpg`, etc. — relative to Placeholders/. */
export function placeholderImagePath(
  type: BackdropPreset,
  time: TimeOfDayId,
  name: string,
  mime: string,
): string {
  return `${type}/${time}.${placeImageExtension(mime, name)}`;
}

/** `character/image.png`, `character/image.webp`, etc. — relative to Placeholders/. */
export function characterPlaceholderImagePath(name: string, mime: string): string {
  return `${CHARACTER_PLACEHOLDER_TYPE}/${CHARACTER_PLACEHOLDER_SLOT}.${placeImageExtension(mime, name)}`;
}

/** True when `path` is the character image placeholder (`character/image.<ext>`). */
export function isCharacterPlaceholderPath(path: string): boolean {
  return /^character\/image\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(path);
}

/** Pick the character image placeholder path out of a placeholder listing. */
export function findCharacterPlaceholderPath(paths: readonly string[]): string | null {
  return paths.find((path) => isCharacterPlaceholderPath(path)) ?? null;
}

/** Split `cafe/morning.png` back into its location type and time slot. */
export function placeholderTargetFromPath(
  path: string,
): { type: BackdropPreset; time: TimeOfDayId } | null {
  const match = /^([^/]+)\/([^/]+)\.[^.]+$/.exec(path);
  if (!match) return null;
  const type = match[1]!.toLowerCase();
  const time = match[2]!.toLowerCase();
  if (!(BACKDROP_IDS as readonly string[]).includes(type)) return null;
  if (!(TIME_OF_DAY_IDS as readonly string[]).includes(time)) return null;
  return { type: type as BackdropPreset, time: time as TimeOfDayId };
}
