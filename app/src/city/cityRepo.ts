/**
 * City & places persistence — real files under the app's Data/ folder when the
 * local Vite middleware is available (and browser-local fallback stores
 * otherwise):
 *
 *   Data/city.json                        editable default setup
 *   Data/Places/<id>/place.json           one folder per place
 *   Data/Places/<id>/images/<file>        one background image per time of day
 *
 * The in-memory `CityRecord` combines both sources for the editor and library.
 */
import type { CityFileStore, PlaceFolderStore } from '@/platform';
import {
  CITY_SCHEMA_VERSION,
  isValidPlaceImageFile,
  normalizeCityPlaces,
  normalizeCitySetup,
  parsePlaceJson,
  sortPlaces,
  type CityPlace,
  type CityRecord,
} from './city';

export const CITY_FILE_DISPLAY = 'Data/city.json';
export const PLACES_DISPLAY_BASE = 'Data/Places';

/** `Data/Places/<id>/` — where one place's JSON folder lives. */
export function displayPlaceFolder(id: string): string {
  return `${PLACES_DISPLAY_BASE}/${id}/`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** city.json text: the editable default setup only (no places). */
export function serializeCityFile(city: CityRecord): string {
  const payload = {
    schemaVersion: CITY_SCHEMA_VERSION,
    cityName: city.cityName,
    premise: city.premise,
    styleGuide: city.styleGuide,
    openingInstructions: city.openingInstructions,
    ...(city.seasonNotes && Object.keys(city.seasonNotes).length > 0
      ? { seasonNotes: city.seasonNotes }
      : null),
    updatedAt: city.updatedAt,
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/** Options for serialising one place.json file. */
export interface SerializePlaceOptions {
  /** Include the internal library `order` field (false for exported archives). */
  includeOrder?: boolean;
}

/** place.json text for one folder under Data/Places/<id>/. */
export function serializePlaceFile(place: CityPlace, options: SerializePlaceOptions = {}): string {
  const includeOrder = options.includeOrder !== false;
  const payload = {
    schemaVersion: CITY_SCHEMA_VERSION,
    id: place.id,
    name: place.name,
    backdrop: place.backdrop,
    icon: place.icon,
    color: place.color,
    summary: place.summary,
    description: place.description,
    images: (place.images ?? []).map((image) => ({
      id: image.id,
      time: image.time,
      file: image.file,
      name: image.name,
      mime: image.mime,
      size: image.size,
      addedAt: image.addedAt,
    })),
    minorCharacters: (place.minorCharacters ?? []).map((minor) => ({
      id: minor.id,
      name: minor.name,
      summary: minor.summary,
    })),
    ...(includeOrder && typeof place.order === 'number' ? { order: place.order } : {}),
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/**
 * Read Data/city.json for the default setup and Data/Places/<id>/place.json
 * for every place folder. Missing files fall back to built-in defaults; legacy
 * `places` embedded in city.json are read when no place folders exist yet.
 */
export async function loadCityRecord(
  cityStore: CityFileStore,
  placeStore: PlaceFolderStore,
): Promise<CityRecord> {
  const rawText = await cityStore.read();
  let rawCity: unknown = null;
  if (rawText !== null && rawText.trim() !== '') {
    try {
      rawCity = JSON.parse(rawText) as unknown;
    } catch {
      rawCity = null;
    }
  }
  const setup = normalizeCitySetup(rawCity);

  const storedPlaces: CityPlace[] = [];
  for (const id of await placeStore.listIds()) {
    const text = await placeStore.readJson(id);
    if (text === null || text.trim() === '') continue;
    const place = parsePlaceJson(id, text, setup.cityName);
    if (place) storedPlaces.push(place);
  }

  let places: CityPlace[];
  if (storedPlaces.length > 0) {
    places = sortPlaces(storedPlaces);
  } else {
    const legacyPlaces = isRecord(rawCity) && Array.isArray(rawCity.places) ? rawCity.places : [];
    places = sortPlaces(normalizeCityPlaces(legacyPlaces, setup.cityName));
  }

  return {
    schemaVersion: CITY_SCHEMA_VERSION,
    cityName: setup.cityName,
    premise: setup.premise,
    styleGuide: setup.styleGuide,
    openingInstructions: setup.openingInstructions,
    ...(setup.seasonNotes ? { seasonNotes: setup.seasonNotes } : null),
    places,
    updatedAt: setup.updatedAt,
  };
}

/** One pending image blob to write into Data/Places/<placeId>/images/ on save. */
export interface PendingPlaceImageWrite {
  placeId: string;
  file: string;
  blob: Blob;
}

/**
 * Persist the full city record: rewrite Data/city.json with the default setup,
 * write pending image files and Data/Places/<id>/place.json for every place,
 * delete image files that are no longer referenced, and remove place folders
 * that are no longer in the library (including renamed folders).
 */
export async function saveCityRecord(
  cityStore: CityFileStore,
  placeStore: PlaceFolderStore,
  city: CityRecord,
  pendingImages: PendingPlaceImageWrite[] = [],
): Promise<void> {
  await cityStore.write(serializeCityFile(city));
  const existing = await placeStore.listIds();
  const wanted = new Set<string>();
  for (const place of city.places) {
    wanted.add(place.id);
    for (const pending of pendingImages) {
      if (pending.placeId !== place.id) continue;
      if (!isValidPlaceImageFile(pending.file)) continue;
      await placeStore.writeImage(place.id, pending.file, pending.blob);
    }
    const referenced = new Set((place.images ?? []).map((image) => image.file));
    for (const file of await placeStore.listImages(place.id)) {
      if (!referenced.has(file)) await placeStore.deleteImage(place.id, file);
    }
    await placeStore.writeJson(place.id, serializePlaceFile(place));
  }
  for (const id of existing) {
    if (!wanted.has(id)) await placeStore.removeFolder(id);
  }
}
