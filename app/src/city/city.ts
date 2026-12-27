/**
 * City library model — the fixed city (read-only) plus its editable place
 * library (destinations only; the apartment is defined per run in the New Game
 * wizard and never lives here). Pure helpers: normalisation, validation, ids,
 * character-countdown math.
 *
 * Storage shape (IndexedDB key `city`, written by cityRepo):
 *   { schemaVersion, cityName, premise, styleGuide, openingInstructions,
 *     places: CityPlace[], updatedAt }
 */
import {
  minorCharactersEqual,
  normalizeMinorCharacters,
  validateMinorCharacters,
  type MinorCharacter,
  type MinorCharacterErrors,
} from '@/characters/minor';
import {
  SEASON_IDS,
  normalizeCitySeasonNotes,
  type CitySeasonNotes,
  type ImportantDate,
} from '@/city/calendarDates';
import { DEFAULT_CITY, type CityDistrict } from '@/content/defaultCity';
export type { CityDistrict };
import { normalizeHex } from '@/ui/theme';
import { tagCityName } from './cityTag';
import { TIME_OF_DAY_IDS, TIME_OF_DAY_LABELS, isTimeOfDayId, type TimeOfDayId } from './timeOfDay';

export { TIME_OF_DAY_IDS, TIME_OF_DAY_LABELS, isTimeOfDayId, type TimeOfDayId };

/* ------------------------------------------------------------------ presets */

export const BACKDROP_IDS = [
  'apartment',
  'cafe',
  'diner',
  'library',
  'bookshop',
  'park',
  'street',
  'bar',
  'gym',
  'office',
  'classroom',
  'market',
] as const;
export type BackdropPreset = (typeof BACKDROP_IDS)[number];

export const BACKDROP_LABELS: Record<BackdropPreset, string> = {
  apartment: 'Apartment',
  cafe: 'Café',
  diner: 'Diner',
  library: 'Library',
  bookshop: 'Bookshop',
  park: 'Park',
  street: 'Street',
  bar: 'Bar',
  gym: 'Gym',
  office: 'Office',
  classroom: 'Classroom',
  market: 'Market',
};

/** Sensible fallback for unknown/legacy backdrop values and new blank places. */
export const DEFAULT_BACKDROP: BackdropPreset = 'cafe';

export function isBackdropPreset(value: unknown): value is BackdropPreset {
  return typeof value === 'string' && (BACKDROP_IDS as readonly string[]).includes(value);
}

/* ------------------------------------------------------------------- icons */

export const PLACE_ICON_IDS = [
  'pin',
  'home',
  'coffee',
  'diner',
  'book',
  'park',
  'street',
  'drink',
  'gym',
  'office',
  'classroom',
  'market',
  'music',
  'star',
  'heart',
  'shop',
] as const;
export type PlaceIconId = (typeof PLACE_ICON_IDS)[number];

export const PLACE_ICON_LABELS: Record<PlaceIconId, string> = {
  pin: 'Pin',
  home: 'Home',
  coffee: 'Coffee',
  diner: 'Diner',
  book: 'Book',
  park: 'Park',
  street: 'Street',
  drink: 'Bar',
  gym: 'Gym',
  office: 'Office',
  classroom: 'Classroom',
  market: 'Market',
  music: 'Music',
  star: 'Star',
  heart: 'Heart',
  shop: 'Shop',
};

export const DEFAULT_PLACE_ICON: PlaceIconId = 'pin';
export const DEFAULT_PLACE_COLOR = '#e0a066';

/** Suggested icon per backdrop preset (used for blank/legacy places). */
export const BACKDROP_ICONS: Record<BackdropPreset, PlaceIconId> = {
  apartment: 'home',
  cafe: 'coffee',
  diner: 'diner',
  library: 'book',
  bookshop: 'book',
  park: 'park',
  street: 'street',
  bar: 'drink',
  gym: 'gym',
  office: 'office',
  classroom: 'classroom',
  market: 'market',
};

export function isPlaceIconId(value: unknown): value is PlaceIconId {
  return typeof value === 'string' && (PLACE_ICON_IDS as readonly string[]).includes(value);
}

export function normalizePlaceIcon(
  raw: unknown,
  backdrop: BackdropPreset = DEFAULT_BACKDROP,
): PlaceIconId {
  return isPlaceIconId(raw) ? raw : (BACKDROP_ICONS[backdrop] ?? DEFAULT_PLACE_ICON);
}

export function isValidPlaceColor(value: unknown): value is string {
  return typeof value === 'string' && normalizeHex(value) !== null;
}

/** Normalised lowercase `#rrggbb`, falling back to the default amber. */
export function normalizePlaceColor(raw: unknown): string {
  return normalizeHex(typeof raw === 'string' ? raw : '') ?? DEFAULT_PLACE_COLOR;
}

/* --------------------------------------------------- place background images */

/**
 * Normalise stored place image metadata: only valid time-of-day slots and safe
 * file names survive, with at most one image per time of day.
 */
export function normalizePlaceImages(raw: unknown): PlaceImage[] {
  if (!Array.isArray(raw)) return [];
  const images: PlaceImage[] = [];
  const seenTimes = new Set<TimeOfDayId>();
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const time = item.time;
    if (!isTimeOfDayId(time) || seenTimes.has(time)) continue;
    const file = typeof item.file === 'string' ? item.file.trim() : '';
    if (!isValidPlaceImageFile(file)) continue;
    const rawId = typeof item.id === 'string' ? item.id.trim() : '';
    let id = rawId && !seenIds.has(rawId) ? rawId : `img_${time}`;
    for (let n = 2; seenIds.has(id); n += 1) id = `img_${time}_${n}`;
    const name =
      typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 120) : file;
    const mime = typeof item.mime === 'string' && item.mime.trim() ? item.mime.trim() : 'image/png';
    const size =
      typeof item.size === 'number' && Number.isFinite(item.size) && item.size >= 0
        ? Math.trunc(item.size)
        : 0;
    const addedAt =
      typeof item.addedAt === 'number' && Number.isFinite(item.addedAt) && item.addedAt >= 0
        ? item.addedAt
        : 0;
    images.push({ id, time, file, name, mime, size, addedAt });
    seenTimes.add(time);
    seenIds.add(id);
  }
  return images;
}

function sameDraftImages(draftImages: PlaceImageDraft[], savedImages: PlaceImage[]): boolean {
  if (draftImages.some((image) => image.pending)) return false;
  if (draftImages.length !== savedImages.length) return false;
  return draftImages.every((image) => {
    const saved = savedImages.find((item) => item.time === image.time);
    return Boolean(
      saved &&
      image.existing &&
      saved.id === image.existing.id &&
      saved.file === image.existing.file,
    );
  });
}

/* ------------------------------------------------------------------- limits */

export const CITY_SCHEMA_VERSION = 1 as const;

export const CITY_LIMITS = {
  cityName: 80,
  premise: 2000,
  styleGuide: 4000,
  openingInstructions: 2000,
} as const;

export const PLACE_LIMITS = {
  name: 80,
  summary: 200,
  description: 1200,
} as const;

/** Countdown turns red when the remaining share drops below this (~8%). */
export const COUNTDOWN_LOW_RATIO = 0.08;

export const PLACE_ID_MAX = 48;
export const PLACE_ID_PATTERN = /^[a-z][a-z0-9_]{0,47}$/;

export function isValidPlaceId(id: string): boolean {
  return PLACE_ID_PATTERN.test(id);
}

/** Safe file name inside Data/Places/<id>/images/ (no path segments). */
export const PLACE_IMAGE_FILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;

export function isValidPlaceImageFile(name: unknown): name is string {
  return typeof name === 'string' && PLACE_IMAGE_FILE_PATTERN.test(name) && !name.includes('..');
}

/* -------------------------------------------------------------------- types */

/** One uploaded place background saved in Data/Places/<id>/images/. */
export interface PlaceImage {
  id: string;
  /** Time-of-day slot this background is for (one image per slot). */
  time: TimeOfDayId;
  /** File name inside Data/Places/<id>/images/. */
  file: string;
  /** Original file name shown in the editor. */
  name: string;
  mime: string;
  size: number;
  addedAt: number;
}

/** A picked background image that has not been written to the place folder yet. */
export interface PendingPlaceImage {
  blob: Blob;
  name: string;
  mime: string;
  /** Target file name inside Data/Places/<id>/images/. */
  file: string;
  id: string;
  addedAt: number;
  /** Object URL for previewing the unsaved image. */
  previewUrl: string;
}

/** One time-of-day background slot in the editor draft (existing file or pending upload). */
export interface PlaceImageDraft {
  /** Local key: saved image id while editing, `pending_<n>` for a new upload. */
  key: string;
  time: TimeOfDayId;
  name: string;
  existing?: PlaceImage;
  pending?: PendingPlaceImage;
}

/** One destination in the city library. Home-only fields are never stored here. */
export type PlaceAccess = 'public' | 'private';

/** All homes are private; other places default to public unless marked private. */
export function resolvePlaceAccess(place: {
  access?: PlaceAccess;
  home?: boolean;
  id?: string;
}): PlaceAccess {
  if (place.home === true) return 'private';
  if (place.id?.startsWith('home_')) return 'private';
  return place.access === 'private' ? 'private' : 'public';
}

export function isPublicPlace(place: {
  access?: PlaceAccess;
  home?: boolean;
  id?: string;
}): boolean {
  return resolvePlaceAccess(place) === 'public';
}

export interface CityPlace {
  id: string;
  name: string;
  backdrop: BackdropPreset;
  /** Per-place icon shown in the list/editor (selectable per place). */
  icon: PlaceIconId;
  /** Per-place accent color, lowercase #rrggbb. */
  color: string;
  /** Short gist (≤ 200): location caption, destination lists, list hints. */
  summary: string;
  /** Longer sense of the place (≤ 1200): scene prompts and the place sheet. */
  description: string;
  /** Optional district id (references `CityRecord.districts` / `snapshot.city.districts`). */
  districtId?: string;
  /** Uploaded backgrounds, at most one per time-of-day slot. */
  images: PlaceImage[];
  /** Minor characters tied to this place (name + short summary). */
  minorCharacters: MinorCharacter[];
  /** Stable library order (folder storage loads one place per folder). */
  order?: number;
}

export interface CityRecord {
  schemaVersion: typeof CITY_SCHEMA_VERSION;
  cityName: string;
  premise: string;
  styleGuide: string;
  openingInstructions: string;
  places: CityPlace[];
  /** Optional neighborhood/district definitions for future map and grouping support. */
  districts?: CityDistrict[];
  /** Optional per-season city atmosphere notes (`spring | summer | autumn | winter`). */
  seasonNotes?: CitySeasonNotes;
  /** Optional annual major holidays and starter important dates. */
  importantDates?: ImportantDate[];
  updatedAt: number;
}

/** The editable default city setup (city name, premise, style guide, opening). */
export interface CitySetup {
  cityName: string;
  premise: string;
  styleGuide: string;
  openingInstructions: string;
  seasonNotes?: CitySeasonNotes;
}

export type CitySetupField = keyof CitySetup;
export type CitySetupErrors = Partial<Record<CitySetupField, string>>;

/** city.json shape: the default setup only (places live one folder each). */
export interface CitySetupRecord extends CitySetup {
  schemaVersion: typeof CITY_SCHEMA_VERSION;
  updatedAt: number;
}

/**
 * One place in the editor's in-memory draft. `savedId` is the persisted folder
 * id this draft came from (null for a new draft); `id` is the manually editable
 * folder id (blank/null on a new draft auto-generates from the name on save).
 */
export interface PlaceDraft {
  /** Local selection key: stays stable while editing the id. */
  key: string;
  /** Editable folder id. */
  id: string | null;
  /** Persisted folder id this draft came from; null for a new draft. */
  savedId: string | null;
  name: string;
  backdrop: BackdropPreset;
  icon: PlaceIconId;
  color: string;
  summary: string;
  description: string;
  /** Time-of-day background images for this place. */
  images: PlaceImageDraft[];
  /** Minor characters tied to this place. */
  minorCharacters: MinorCharacter[];
  /** Stable library order; null for a new draft until saved. */
  order?: number | null;
}

/** Validation errors for one place draft. */
export interface PlaceErrors {
  id?: string;
  name?: string;
  backdrop?: string;
  icon?: string;
  color?: string;
  summary?: string;
  description?: string;
  images?: string;
  minorCharacters?: string;
  /** Per-minor-character field errors keyed by minor-character id. */
  minorCharacterErrors?: Record<string, MinorCharacterErrors>;
}

export interface CityErrors {
  /** Library-level problem, e.g. an empty library. */
  library?: string;
  /** Field errors keyed by draft key; only places with errors are present. */
  places: Record<string, PlaceErrors>;
}

/* ------------------------------------------------------------------ helpers */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** First 200 chars of a description, used for legacy places without a summary. */
export function deriveSummaryFromDescription(description: string): string {
  return description.trim().slice(0, PLACE_LIMITS.summary);
}

/** Turn arbitrary text into a valid, unique place id (same rules as character ids). */
export function slugifyPlaceId(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  let base = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!base) base = 'place';
  if (!/^[a-z]/.test(base)) base = `p_${base}`;
  base = base.replace(/_+/g, '_').replace(/_+$/g, '').slice(0, 40);
  if (!base || base === 'p' || base === 'p_') base = 'place';

  let id = base;
  let counter = 2;
  while (used.has(id)) {
    const suffix = `_${counter++}`;
    id = `${base.slice(0, PLACE_ID_MAX - suffix.length)}${suffix}`;
  }
  return id;
}

/* ------------------------------------------------------------- normalisation */

function buildSeedPlaces(): CityPlace[] {
  const taken = new Set<string>();
  const places: CityPlace[] = DEFAULT_CITY.places.map((seed, index) => {
    const name = text(seed.name, PLACE_LIMITS.name);
    const description = text(seed.description, PLACE_LIMITS.description);
    const summary =
      text(seed.summary, PLACE_LIMITS.summary) || deriveSummaryFromDescription(description);
    const id =
      isValidPlaceId(seed.id) && !taken.has(seed.id)
        ? seed.id
        : slugifyPlaceId(name || 'place', taken);
    taken.add(id);
    const backdrop = isBackdropPreset(seed.backdrop) ? seed.backdrop : DEFAULT_BACKDROP;
    const icon = normalizePlaceIcon(seed.icon, backdrop);
    const color = normalizePlaceColor(seed.color);
    return {
      id,
      name,
      backdrop,
      icon,
      color,
      summary,
      description,
      ...(seed.districtId ? { districtId: seed.districtId } : null),
      images: [],
      minorCharacters: [],
      order: index,
    };
  });
  return places;
}

function buildDefaultCity(updatedAt: number): CityRecord {
  return {
    schemaVersion: CITY_SCHEMA_VERSION,
    cityName: DEFAULT_CITY.cityName,
    premise: DEFAULT_CITY.premise,
    styleGuide: DEFAULT_CITY.styleGuide,
    openingInstructions: DEFAULT_CITY.openingInstructions,
    places: buildSeedPlaces(),
    districts: DEFAULT_CITY.districts.map((district) => ({ ...district })),
    seasonNotes: { ...DEFAULT_CITY.seasonNotes },
    importantDates: DEFAULT_CITY.importantDates.map((date) => ({ ...date })),
    updatedAt,
  };
}

/** The built-in starter city, freshly seeded. */
export function createDefaultCity(now: number = Date.now()): CityRecord {
  return buildDefaultCity(now);
}

/**
 * Normalise arbitrary stored place data into the library shape:
 * - legacy apartment entries (`home: true` / `id: 'apartment'`) and run-only
 *   minor locations are removed; home-only fields (`home`, `locked`, `rent`,
 *   `minor`) are stripped.
 * - a place without `summary` derives it from the first 200 chars of `description`.
 * - unknown backdrops fall back to the default preset; bad/duplicate ids are
 *   regenerated from the name.
 * - an empty result falls back to the built-in starter destinations so the
 *   library always holds at least one place.
 */
export function normalizeCityPlaces(
  raw: unknown,
  cityName: string = DEFAULT_CITY.cityName,
): CityPlace[] {
  const source = Array.isArray(raw) ? raw : [];
  const taken = new Set<string>();
  const places: CityPlace[] = [];
  let index = 0;

  for (const item of source) {
    if (!isRecord(item)) continue;
    if (item.home === true || item.id === 'apartment' || item.minor === true) continue;

    const name = tagCityName(text(item.name, PLACE_LIMITS.name), cityName);
    const description = tagCityName(text(item.description, PLACE_LIMITS.description), cityName);
    const rawSummary = typeof item.summary === 'string' ? item.summary.trim() : '';
    const summary = rawSummary
      ? tagCityName(rawSummary, cityName).slice(0, PLACE_LIMITS.summary)
      : deriveSummaryFromDescription(description);
    const backdrop = isBackdropPreset(item.backdrop) ? item.backdrop : DEFAULT_BACKDROP;
    const icon = normalizePlaceIcon(item.icon, backdrop);
    const color = normalizePlaceColor(item.color);

    const rawId = typeof item.id === 'string' ? item.id.trim() : '';
    const id =
      isValidPlaceId(rawId) && !taken.has(rawId) ? rawId : slugifyPlaceId(name || 'place', taken);
    taken.add(id);

    const rawOrder =
      typeof item.order === 'number' && Number.isFinite(item.order)
        ? Math.max(0, Math.trunc(item.order))
        : index;
    places.push({
      id,
      name,
      backdrop,
      icon,
      color,
      summary,
      description,
      images: normalizePlaceImages(item.images),
      minorCharacters: normalizeMinorCharacters(item.minorCharacters),
      order: rawOrder,
    });
    index += 1;
  }

  if (places.length === 0) return buildSeedPlaces();
  return places;
}

/** Sort places by their stored library order, then name, then id. */
export function sortPlaces(places: CityPlace[]): CityPlace[] {
  return [...places].sort(
    (a, b) =>
      (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) ||
      a.id.localeCompare(b.id),
  );
}

/** Parse one Data/Places/<id>/place.json file; returns null when unusable. */
export function parsePlaceJson(
  id: string,
  rawText: string,
  cityName: string = DEFAULT_CITY.cityName,
): CityPlace | null {
  if (!isValidPlaceId(id)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;
  const source = isRecord(raw.place) ? raw.place : raw;
  if (source.home === true || source.id === 'apartment' || source.minor === true) return null;

  const name = tagCityName(text(source.name, PLACE_LIMITS.name), cityName);
  const description = tagCityName(text(source.description, PLACE_LIMITS.description), cityName);
  const rawSummary = typeof source.summary === 'string' ? source.summary.trim() : '';
  const summary = rawSummary
    ? tagCityName(rawSummary, cityName).slice(0, PLACE_LIMITS.summary)
    : deriveSummaryFromDescription(description);
  const backdrop = isBackdropPreset(source.backdrop) ? source.backdrop : DEFAULT_BACKDROP;
  const icon = normalizePlaceIcon(source.icon, backdrop);
  const color = normalizePlaceColor(source.color);
  const rawOrder =
    typeof source.order === 'number' && Number.isFinite(source.order)
      ? Math.max(0, Math.trunc(source.order))
      : 0;
  return {
    id,
    name,
    backdrop,
    icon,
    color,
    summary,
    description,
    images: normalizePlaceImages(source.images),
    minorCharacters: normalizeMinorCharacters(source.minorCharacters),
    order: rawOrder,
  };
}

/** Normalise the default city setup (city.json) with default fallbacks/tags. */
export function normalizeCitySetup(raw: unknown, now: number = Date.now()): CitySetupRecord {
  if (!isRecord(raw)) {
    return {
      schemaVersion: CITY_SCHEMA_VERSION,
      cityName: DEFAULT_CITY.cityName,
      premise: DEFAULT_CITY.premise,
      styleGuide: DEFAULT_CITY.styleGuide,
      openingInstructions: DEFAULT_CITY.openingInstructions,
      seasonNotes: { ...DEFAULT_CITY.seasonNotes },
      updatedAt: now,
    };
  }
  const cityName = text(raw.cityName, CITY_LIMITS.cityName) || DEFAULT_CITY.cityName;
  const fixed = (value: unknown, max: number, fallback: string): string =>
    tagCityName(text(value, max) || fallback, cityName);
  const rawSeasons = isRecord(raw.seasonNotes) ? raw.seasonNotes : null;
  const seasonNotes = normalizeCitySeasonNotes({
    ...(DEFAULT_CITY.seasonNotes ?? {}),
    ...(rawSeasons ?? {}),
  });
  return {
    schemaVersion: CITY_SCHEMA_VERSION,
    cityName,
    premise: fixed(raw.premise, CITY_LIMITS.premise, DEFAULT_CITY.premise),
    styleGuide: fixed(raw.styleGuide, CITY_LIMITS.styleGuide, DEFAULT_CITY.styleGuide),
    openingInstructions: fixed(
      raw.openingInstructions,
      CITY_LIMITS.openingInstructions,
      DEFAULT_CITY.openingInstructions,
    ),
    ...(Object.keys(seasonNotes).length > 0 ? { seasonNotes } : null),
    updatedAt:
      typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) && raw.updatedAt >= 0
        ? raw.updatedAt
        : 0,
  };
}

/** Normalise any stored/partial city record; missing fixed fields use the built-in city. */
export function normalizeCityRecord(raw: unknown, now: number = Date.now()): CityRecord {
  if (!isRecord(raw)) return buildDefaultCity(now);
  const setup = normalizeCitySetup(raw, now);
  return {
    schemaVersion: CITY_SCHEMA_VERSION,
    cityName: setup.cityName,
    premise: setup.premise,
    styleGuide: setup.styleGuide,
    openingInstructions: setup.openingInstructions,
    ...(setup.seasonNotes ? { seasonNotes: setup.seasonNotes } : null),
    places: normalizeCityPlaces(raw.places, setup.cityName),
    updatedAt: setup.updatedAt,
  };
}

/** The setup fields of a city record as an editable draft. */
export function citySetupOf(city: CityRecord): CitySetup {
  return {
    cityName: city.cityName,
    premise: city.premise,
    styleGuide: city.styleGuide,
    openingInstructions: city.openingInstructions,
    seasonNotes: city.seasonNotes ? { ...city.seasonNotes } : {},
  };
}

export function cloneCitySetup(setup: CitySetup): CitySetup {
  return {
    ...setup,
    ...(setup.seasonNotes ? { seasonNotes: { ...setup.seasonNotes } } : null),
  };
}

/** True when the default setup draft differs from the saved city record. */
export function isCitySetupDirty(city: CityRecord, setup: CitySetup): boolean {
  const seasonsChanged = SEASON_IDS.some(
    (season) => (setup.seasonNotes?.[season] ?? '') !== (city.seasonNotes?.[season] ?? ''),
  );
  return (
    setup.cityName !== city.cityName ||
    setup.premise !== city.premise ||
    setup.styleGuide !== city.styleGuide ||
    setup.openingInstructions !== city.openingInstructions ||
    seasonsChanged
  );
}

/** Validate the editable default setup fields. */
export function validateCitySetup(setup: CitySetup): CitySetupErrors {
  const errors: CitySetupErrors = {};
  const cityName = setup.cityName.trim();
  if (!cityName) errors.cityName = 'City name is required.';
  else if (cityName.length > CITY_LIMITS.cityName) {
    errors.cityName = `City name can be at most ${CITY_LIMITS.cityName} characters.`;
  }
  const check = (
    field: Exclude<CitySetupField, 'cityName' | 'seasonNotes'>,
    label: string,
    max: number,
  ): void => {
    const value = setup[field].trim();
    if (!value) errors[field] = `${label} is required.`;
    else if (value.length > max) errors[field] = `${label} can be at most ${max} characters.`;
  };
  check('premise', 'City Premise', CITY_LIMITS.premise);
  check('styleGuide', 'Style guide', CITY_LIMITS.styleGuide);
  check('openingInstructions', 'Opening narration prompt', CITY_LIMITS.openingInstructions);
  return errors;
}

export function hasCitySetupErrors(errors: CitySetupErrors): boolean {
  return Object.keys(errors).length > 0;
}

/* ------------------------------------------------------------- draft helpers */

export function placeToDraft(place: CityPlace): PlaceDraft {
  return {
    key: place.id,
    id: place.id,
    savedId: place.id,
    name: place.name,
    backdrop: place.backdrop,
    icon: place.icon,
    color: place.color,
    summary: place.summary,
    description: place.description,
    images: (place.images ?? []).map((image) => ({
      key: image.id,
      time: image.time,
      name: image.name,
      existing: image,
    })),
    minorCharacters: normalizeMinorCharacters(place.minorCharacters).map((minor) => ({
      ...minor,
    })),
    order: place.order ?? null,
  };
}

export function draftsFromCity(city: CityRecord): PlaceDraft[] {
  return city.places.map(placeToDraft);
}

/** A blank new place draft (selected by its local key until first save). */
export function createPlaceDraft(key: string): PlaceDraft {
  return {
    key,
    id: null,
    savedId: null,
    name: '',
    backdrop: DEFAULT_BACKDROP,
    icon: DEFAULT_PLACE_ICON,
    color: DEFAULT_PLACE_COLOR,
    summary: '',
    description: '',
    images: [],
    minorCharacters: [],
    order: null,
  };
}

/* ----------------------------------------------------------------- validation */

export function hasPlaceErrors(errors: PlaceErrors): boolean {
  return Object.keys(errors).length > 0;
}

export function hasCityErrors(errors: CityErrors): boolean {
  return Boolean(errors.library) || Object.keys(errors.places).length > 0;
}

/**
 * Pure validation of the whole place-library draft. Reports:
 * - an empty library (at least one place must remain),
 * - per-place required/oversize fields, unknown backdrop,
 * - duplicate names (case-insensitive, trimmed) and duplicate ids.
 * Inline errors are keyed by draft key so the screen can select the offending place.
 */
export function validatePlaces(places: PlaceDraft[]): CityErrors {
  const result: CityErrors = { places: {} };
  if (places.length === 0) {
    result.library = 'Add at least one place before saving.';
    return result;
  }

  const seenNames = new Set<string>();
  const seenIds = new Set<string>();

  for (const place of places) {
    const errors: PlaceErrors = {};

    const name = place.name.trim();
    if (!name) errors.name = 'Name is required.';
    else if (name.length > PLACE_LIMITS.name) {
      errors.name = `Name can be at most ${PLACE_LIMITS.name} characters.`;
    } else if (seenNames.has(name.toLowerCase())) {
      errors.name = 'Another place already uses this name.';
    }
    if (name) seenNames.add(name.toLowerCase());

    const backdrop: unknown = place.backdrop;
    if (!isBackdropPreset(backdrop)) errors.backdrop = 'Choose a valid backdrop preset.';

    const icon: unknown = place.icon;
    if (!isPlaceIconId(icon)) errors.icon = 'Choose a valid icon.';

    if (!isValidPlaceColor(place.color)) {
      errors.color = 'Choose a valid color (like #e0a066).';
    }

    const summary = place.summary.trim();
    if (!summary) errors.summary = 'Summary is required.';
    else if (summary.length > PLACE_LIMITS.summary) {
      errors.summary = `Summary can be at most ${PLACE_LIMITS.summary} characters.`;
    }

    const description = place.description.trim();
    if (!description) errors.description = 'Description is required.';
    else if (description.length > PLACE_LIMITS.description) {
      errors.description = `Description can be at most ${PLACE_LIMITS.description} characters.`;
    }

    const seenTimes = new Set<string>();
    for (const image of place.images) {
      if (!isTimeOfDayId(image.time)) {
        errors.images = 'Choose a valid time of day for each background.';
        break;
      }
      if (seenTimes.has(image.time)) {
        errors.images = 'Only one background image is allowed per time of day.';
        break;
      }
      seenTimes.add(image.time);
      const file = image.pending ? image.pending.file : image.existing?.file;
      const mime = (image.pending ? image.pending.mime : image.existing?.mime) ?? '';
      if (!file || !isValidPlaceImageFile(file)) {
        errors.images = 'Background image file name is invalid.';
        break;
      }
      if (!mime.toLowerCase().startsWith('image/')) {
        errors.images = 'Backgrounds must be image files.';
        break;
      }
    }

    const rawId = typeof place.id === 'string' ? place.id.trim() : '';
    if (!rawId) {
      if (place.savedId) errors.id = 'ID is required.';
    } else if (!isValidPlaceId(rawId)) {
      errors.id =
        'Use lowercase letters, digits and underscores, starting with a letter (max 48 characters).';
    } else if (seenIds.has(rawId)) {
      errors.id = 'This place id is already used by another place.';
    }
    if (rawId) seenIds.add(rawId);

    // Minor characters: each entry needs a short name and summary.
    const minorList = place.minorCharacters ?? [];
    const minorErrors = validateMinorCharacters(minorList);
    const minorErrorMap: Record<string, MinorCharacterErrors> = {};
    minorList.forEach((minor, index) => {
      const entryErrors = minorErrors[index];
      if (entryErrors && (entryErrors.name || entryErrors.summary)) {
        minorErrorMap[minor.id] = entryErrors;
      }
    });
    if (Object.keys(minorErrorMap).length > 0) {
      errors.minorCharacters = 'Fix the highlighted minor characters before saving.';
      errors.minorCharacterErrors = minorErrorMap;
    }

    if (hasPlaceErrors(errors)) result.places[place.key] = errors;
  }

  return result;
}

/** True when the draft differs from the saved city record (any edit, add, remove or reorder). */
export function isCityDirty(city: CityRecord, drafts: PlaceDraft[]): boolean {
  if (city.places.length !== drafts.length) return true;
  return drafts.some((draft, index) => {
    const saved = city.places[index];
    if (!saved) return true;
    if ((draft.id ?? '').trim() !== saved.id) return true;
    if (draft.name !== saved.name) return true;
    if (draft.backdrop !== saved.backdrop) return true;
    if (draft.icon !== saved.icon) return true;
    if (draft.color !== saved.color) return true;
    if (draft.summary !== saved.summary) return true;
    if (draft.description !== saved.description) return true;
    if (!sameDraftImages(draft.images, saved.images ?? [])) return true;
    if (!minorCharactersEqual(draft.minorCharacters ?? [], saved.minorCharacters ?? [])) {
      return true;
    }
    return false;
  });
}

/** True when one draft place is new or differs from its saved version. */
export function isDraftPlaceUnsaved(saved: CityPlace | undefined, draft: PlaceDraft): boolean {
  if (!draft.savedId || !saved) return true;
  return (
    (draft.id ?? '').trim() !== saved.id ||
    draft.name !== saved.name ||
    draft.backdrop !== saved.backdrop ||
    draft.icon !== saved.icon ||
    draft.color !== saved.color ||
    draft.summary !== saved.summary ||
    draft.description !== saved.description ||
    !sameDraftImages(draft.images, saved.images ?? []) ||
    !minorCharactersEqual(draft.minorCharacters ?? [], saved.minorCharacters ?? [])
  );
}

/* -------------------------------------------------------------- save builder */

/**
 * Build the next city record from the editor draft:
 * - saved places keep their manually editable ids; a valid requested id wins,
 *   otherwise the saved id or a unique slug from the name fills in;
 * - text is trimmed and clamped to the field limits, the default backdrop fills
 *   in unknown values, and placeholder city names are tagged;
 * - the default setup comes from `setup` when given, else the base record.
 */
export function buildCityRecord(
  base: CityRecord,
  drafts: PlaceDraft[],
  updatedAt: number = Date.now(),
  setup?: CitySetup,
): CityRecord {
  const setupSource = setup ?? citySetupOf(base);
  const cityName =
    text(setupSource.cityName, CITY_LIMITS.cityName) || base.cityName || DEFAULT_CITY.cityName;
  const taken = new Set<string>();
  const baseOrderById = new Map<string, number>();
  let maxOrder = -1;
  for (const place of base.places) {
    if (typeof place.order === 'number' && Number.isFinite(place.order)) {
      baseOrderById.set(place.id, place.order);
      maxOrder = Math.max(maxOrder, place.order);
    }
  }
  let nextOrder = maxOrder + 1;
  const usedOrders = new Set<number>();
  const places: CityPlace[] = drafts.map((draft) => {
    const requestedId = typeof draft.id === 'string' ? draft.id.trim() : '';
    let id: string;
    if (requestedId && isValidPlaceId(requestedId) && !taken.has(requestedId)) {
      id = requestedId;
    } else if (draft.savedId && isValidPlaceId(draft.savedId) && !taken.has(draft.savedId)) {
      id = draft.savedId;
    } else {
      id = slugifyPlaceId(draft.name.trim() || 'place', taken);
    }
    taken.add(id);

    let order: number | null =
      typeof draft.order === 'number' && Number.isFinite(draft.order)
        ? Math.trunc(draft.order)
        : draft.savedId
          ? (baseOrderById.get(draft.savedId) ?? null)
          : null;
    if (order === null || usedOrders.has(order)) {
      while (usedOrders.has(nextOrder)) nextOrder += 1;
      order = nextOrder++;
    }
    usedOrders.add(order);

    const name = tagCityName(draft.name.trim(), cityName).slice(0, PLACE_LIMITS.name);
    const description = tagCityName(draft.description.trim(), cityName).slice(
      0,
      PLACE_LIMITS.description,
    );
    const trimmedSummary = tagCityName(draft.summary.trim(), cityName);
    const summary = trimmedSummary
      ? trimmedSummary.slice(0, PLACE_LIMITS.summary)
      : deriveSummaryFromDescription(description);
    const backdrop: unknown = draft.backdrop;
    const normalizedBackdrop = isBackdropPreset(backdrop) ? backdrop : DEFAULT_BACKDROP;
    const icon = normalizePlaceIcon(draft.icon, normalizedBackdrop);
    const color = normalizePlaceColor(draft.color);
    const images: PlaceImage[] = [];
    const seenTimes = new Set<TimeOfDayId>();
    for (const image of draft.images) {
      if (!isTimeOfDayId(image.time) || seenTimes.has(image.time)) continue;
      if (image.pending) {
        const pending = image.pending;
        if (!isValidPlaceImageFile(pending.file)) continue;
        images.push({
          id: pending.id,
          time: image.time,
          file: pending.file,
          name: pending.name.slice(0, 120) || pending.file,
          mime: pending.mime || 'image/png',
          size: pending.blob.size,
          addedAt: pending.addedAt,
        });
        seenTimes.add(image.time);
      } else if (image.existing && isValidPlaceImageFile(image.existing.file)) {
        images.push({ ...image.existing, time: image.time });
        seenTimes.add(image.time);
      }
    }
    images.sort((a, b) => TIME_OF_DAY_IDS.indexOf(a.time) - TIME_OF_DAY_IDS.indexOf(b.time));

    return {
      id,
      name,
      backdrop: normalizedBackdrop,
      icon,
      color,
      summary,
      description,
      images,
      minorCharacters: normalizeMinorCharacters(draft.minorCharacters ?? []),
      order,
    };
  });

  const fixed = (value: string | undefined, max: number, fallback: string): string =>
    tagCityName(text(value, max) || fallback, cityName);
  const seasonNotes = normalizeCitySeasonNotes(setupSource.seasonNotes ?? base.seasonNotes);

  return {
    schemaVersion: CITY_SCHEMA_VERSION,
    cityName,
    premise: fixed(setupSource.premise, CITY_LIMITS.premise, base.premise || DEFAULT_CITY.premise),
    styleGuide: fixed(
      setupSource.styleGuide,
      CITY_LIMITS.styleGuide,
      base.styleGuide || DEFAULT_CITY.styleGuide,
    ),
    openingInstructions: fixed(
      setupSource.openingInstructions,
      CITY_LIMITS.openingInstructions,
      base.openingInstructions || DEFAULT_CITY.openingInstructions,
    ),
    ...(Object.keys(seasonNotes).length > 0 ? { seasonNotes } : null),
    places,
    updatedAt,
  };
}

/* --------------------------------------------------------------- countdowns */

/** Characters remaining before the hard cap (never negative). */
export function remainingChars(value: string, max: number): number {
  return Math.max(0, max - value.length);
}

/** True when the live countdown is nearly exhausted (under ~8% remaining). */
export function isCountdownLow(value: string, max: number): boolean {
  if (max <= 0) return false;
  return (max - value.length) / max < COUNTDOWN_LOW_RATIO;
}
