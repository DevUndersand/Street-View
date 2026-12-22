/**
 * Place library `.zip` import/export.
 *
 * Archive layout matches the on-disk place folders, so unzipping into
 * Data/Places/ works directly:
 *
 *   <id>/place.json
 *   <id>/images/<file>
 *
 * Import also accepts a root-level place.json or places wrapped in a parent
 * folder (e.g. `places/<id>/place.json`). Existing places are never
 * overwritten: id collisions are saved under a new suffixed id.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { DEFAULT_CITY } from '@/content/defaultCity';
import type { PlaceFolderStore } from '@/platform';
import {
  PLACE_ID_MAX,
  isValidPlaceId,
  isValidPlaceImageFile,
  parsePlaceJson,
  slugifyPlaceId,
  type CityPlace,
  type PlaceImage,
} from './city';
import { serializePlaceFile } from './cityRepo';

export const PLACE_ARCHIVE_MIME = 'application/zip';
export const PLACE_LIBRARY_ARCHIVE_NAME = 'street-view-places.zip';

export class PlaceArchiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlaceArchiveError';
  }
}

export interface ImportPlacesResult {
  places: CityPlace[];
  /** Entries that looked like places but had no readable place.json or no name. */
  skipped: number;
}

export interface ImportPlacesOptions {
  /** Existing library/draft ids; imported places that collide get `_2`, `_3`, ... */
  takenIds?: Iterable<string>;
  /** City name used to re-tag literal city names to `{{city}}` while parsing. */
  cityName?: string;
  /** First library order number assigned to imported places (defaults to archive order). */
  startOrder?: number;
}

interface ArchiveEntry {
  path: string;
  bytes: Uint8Array;
}

async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read image data.'));
    reader.readAsArrayBuffer(blob);
  });
}

function bytesToBlob(bytes: Uint8Array, type: string): Blob {
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  return new Blob([buffer], { type });
}

/**
 * Strip library-only metadata (`order`, legacy `map`) from a stored place.json
 * before packing it into an archive, so exported files stay portable.
 */
function archivePlaceJsonText(rawText: string): string | null {
  let raw: unknown;
  try {
    raw = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;
  let source: Record<string, unknown> = raw;
  if (isRecord(raw.place)) source = raw.place;
  const wrapped = source !== raw;
  const cleaned: Record<string, unknown> = { ...source };
  delete cleaned.map;
  delete cleaned.order;
  const payload: Record<string, unknown> = wrapped ? { ...raw, place: cleaned } : cleaned;
  delete payload.map;
  delete payload.order;
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/**
 * Pack the given saved place folders into one `.zip` archive. Folders whose
 * place.json is missing are ignored unless a fallback in-memory place is
 * supplied (used for the built-in starter library before its first save).
 * Exported place.json files omit the internal `order` and legacy `map` fields.
 * Throws when nothing can be exported.
 */
export async function exportPlacesToZip(
  fs: PlaceFolderStore,
  ids: Iterable<string>,
  fallbackPlaces: Iterable<CityPlace> = [],
): Promise<Uint8Array> {
  const unique = [...new Set(ids)].filter(isValidPlaceId).sort();
  const fallback = new Map<string, CityPlace>();
  for (const place of fallbackPlaces) {
    if (isValidPlaceId(place.id)) fallback.set(place.id, place);
  }
  const files: Record<string, Uint8Array> = {};
  let exported = 0;

  for (const id of unique) {
    let text: string | null = null;
    try {
      const raw = await fs.readJson(id);
      text = raw ? archivePlaceJsonText(raw) : null;
    } catch {
      text = null;
    }
    if (!text) {
      const place = fallback.get(id);
      if (place) text = serializePlaceFile(place, { includeOrder: false });
    }
    if (!text) continue;

    // Copy into this realm's Uint8Array (fflate checks `instanceof Uint8Array`;
    // TextEncoder can return a cross-realm view under some test runtimes).
    files[`${id}/place.json`] = new Uint8Array(strToU8(text));
    let images: string[] = [];
    try {
      images = (await fs.listImages(id)).filter(isValidPlaceImageFile).sort();
    } catch {
      images = [];
    }
    for (const name of images) {
      const blob = await fs.readImage(id, name);
      if (!blob) continue;
      files[`${id}/images/${name}`] = new Uint8Array(await blobToBytes(blob));
    }
    exported += 1;
  }

  if (exported === 0) {
    throw new PlaceArchiveError('There are no saved places to export.');
  }
  return zipSync(files, { level: 5 });
}

/** A Blob ready for `platform.files.saveFile` / browser download. */
export function placeArchiveBlob(bytes: Uint8Array): Blob {
  return bytesToBlob(bytes, PLACE_ARCHIVE_MIME);
}

function normalizeArchivePath(rawPath: string): string | null {
  const cleaned = rawPath
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '');
  if (!cleaned || cleaned.endsWith('/')) return null;
  const segments = cleaned.split('/').filter((segment) => segment && segment !== '.');
  if (segments.length === 0) return null;
  if (segments[0] === '__MACOSX') return null;
  if (segments.some((segment) => segment === '..')) return null;
  const last = segments[segments.length - 1]!;
  if (last === '.DS_Store' || last === 'Thumbs.db') return null;
  return segments.join('/');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function uniquePlaceId(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  let counter = 2;
  for (;;) {
    const suffix = `_${counter}`;
    const candidate = `${base.slice(0, PLACE_ID_MAX - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
    counter += 1;
  }
}

function archiveBaseId(folderName: string, rawJson: unknown, place: CityPlace): string {
  const source =
    isRecord(rawJson) && isRecord(rawJson.place)
      ? rawJson.place
      : isRecord(rawJson)
        ? rawJson
        : null;
  const rawId = source && typeof source.id === 'string' ? source.id.trim() : '';
  for (const candidate of [folderName, rawId]) {
    if (isValidPlaceId(candidate)) return candidate;
  }
  return slugifyPlaceId(folderName || place.name, []);
}

/**
 * Read places from a `.zip` archive and write them as real place folders.
 * `takenIds` are existing library/draft ids; imported places that collide get a
 * unique `_2`, `_3`, ... id (and their place.json is updated).
 */
export async function importPlacesFromArchive(
  fs: PlaceFolderStore,
  archive: ArrayBuffer | Uint8Array,
  options: ImportPlacesOptions = {},
): Promise<ImportPlacesResult> {
  const { takenIds = [], cityName = DEFAULT_CITY.cityName, startOrder } = options;
  const bytes =
    archive instanceof Uint8Array
      ? new Uint8Array(archive)
      : ArrayBuffer.isView(archive)
        ? new Uint8Array(archive.buffer, archive.byteOffset, archive.byteLength)
        : new Uint8Array(archive as ArrayBuffer);
  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(bytes);
  } catch {
    throw new PlaceArchiveError('That file is not a readable .zip archive.');
  }

  const entries = new Map<string, ArchiveEntry>();
  for (const [rawPath, data] of Object.entries(unzipped)) {
    const path = normalizeArchivePath(rawPath);
    if (!path) continue;
    entries.set(path.toLowerCase(), { path, bytes: data });
  }

  const candidates = [...entries.values()]
    .filter((entry) => /(^|\/)place\.json$/i.test(entry.path))
    .sort((a, b) => a.path.localeCompare(b.path));

  if (candidates.length === 0) {
    throw new PlaceArchiveError('No place.json files were found in the .zip archive.');
  }

  const taken = new Set(takenIds);
  const places: CityPlace[] = [];
  let skipped = 0;
  const firstOrder =
    typeof startOrder === 'number' && Number.isFinite(startOrder)
      ? Math.max(0, Math.trunc(startOrder))
      : null;

  for (const candidate of candidates) {
    const segments = candidate.path.split('/');
    const folderSegments = segments.slice(0, -1);
    const folderPath = folderSegments.join('/');
    const folderName = folderSegments[folderSegments.length - 1] ?? '';
    const rawText = strFromU8(candidate.bytes);

    let rawJson: unknown = null;
    try {
      rawJson = JSON.parse(rawText);
    } catch {
      rawJson = null;
    }
    const parsed = parsePlaceJson(
      isValidPlaceId(folderName) ? folderName : 'place_import',
      rawText,
      cityName,
    );
    if (!parsed || !parsed.name.trim()) {
      skipped += 1;
      continue;
    }

    const baseId = archiveBaseId(folderName, rawJson, parsed);
    const id = uniquePlaceId(baseId, taken);
    taken.add(id);

    const availableImages: PlaceImage[] = [];
    const writtenImages: { file: string; bytes: Uint8Array; mime: string }[] = [];
    for (const image of parsed.images) {
      const prefix = folderPath ? `${folderPath}/` : '';
      const found = entries.get(`${prefix}images/${image.file}`.toLowerCase());
      if (!found) continue;
      availableImages.push({ ...image, size: found.bytes.byteLength });
      writtenImages.push({
        file: image.file,
        bytes: found.bytes,
        mime: image.mime || 'application/octet-stream',
      });
    }

    const record: CityPlace = {
      ...parsed,
      id,
      images: availableImages,
      ...(firstOrder !== null ? { order: firstOrder + places.length } : {}),
    };

    try {
      for (const image of writtenImages) {
        await fs.writeImage(id, image.file, bytesToBlob(image.bytes, image.mime));
      }
      await fs.writeJson(id, serializePlaceFile(record));
    } catch (caught) {
      await fs.removeFolder(id).catch(() => undefined);
      throw caught;
    }
    places.push(record);
  }

  if (places.length === 0) {
    throw new PlaceArchiveError('The archive did not contain any usable places.');
  }
  return { places, skipped };
}
