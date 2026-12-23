/**
 * Character library `.zip` import/export.
 *
 * Archive layout matches the on-disk character folders, so unzipping into
 * Data/Characters/ works directly:
 *
 *   <id>/character.json
 *   <id>/images/<file>
 *
 * Import also accepts a root-level character.json or characters wrapped in a
 * parent folder (e.g. `characters/<id>/character.json`). Existing characters
 * are never overwritten: id collisions are saved under a new suffixed id.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { isSafeCharacterId, isSafeImageFileName, type CharacterFolderStore } from '@/platform';
import {
  CHARACTER_ID_MAX,
  parseCharacterJson,
  serializeCharacter,
  slugifyCharacterId,
  type CharacterRecord,
} from './bible';

export const CHARACTER_ARCHIVE_MIME = 'application/zip';
export const CHARACTER_LIBRARY_ARCHIVE_NAME = 'street-view-characters.zip';

export class CharacterArchiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CharacterArchiveError';
  }
}

export interface ImportCharactersResult {
  records: CharacterRecord[];
  /** Entries that looked like characters but had no readable character.json or no name. */
  skipped: number;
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
 * Pack the given saved character folders into one `.zip` archive. Folders whose
 * character.json is missing are ignored; throws when nothing can be exported.
 */
export async function exportCharactersToZip(
  fs: CharacterFolderStore,
  ids: Iterable<string>,
): Promise<Uint8Array> {
  const unique = [...new Set(ids)].filter(isSafeCharacterId).sort();
  const files: Record<string, Uint8Array> = {};
  let exported = 0;

  for (const id of unique) {
    let text: string | null = null;
    try {
      text = await fs.readJson(id);
    } catch {
      text = null;
    }
    if (!text) continue;

    // Copy into this realm's Uint8Array (fflate checks `instanceof Uint8Array`;
    // TextEncoder can return a cross-realm view under some test runtimes).
    files[`${id}/character.json`] = new Uint8Array(strToU8(text));
    let images: string[] = [];
    try {
      images = (await fs.listImages(id)).filter(isSafeImageFileName).sort();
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
    throw new CharacterArchiveError('There are no saved characters to export.');
  }
  return zipSync(files, { level: 6 });
}

/** A Blob ready for `platform.files.saveFile` / browser download. */
export function characterArchiveBlob(bytes: Uint8Array): Blob {
  return bytesToBlob(bytes, CHARACTER_ARCHIVE_MIME);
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

function uniqueCharacterId(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  let counter = 2;
  for (;;) {
    const suffix = `_${counter}`;
    const candidate = `${base.slice(0, CHARACTER_ID_MAX - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
    counter += 1;
  }
}

function archiveBaseId(folderName: string, rawJson: unknown, record: CharacterRecord): string {
  const rawId = isRecord(rawJson) && typeof rawJson.id === 'string' ? rawJson.id.trim() : '';
  for (const candidate of [folderName, rawId]) {
    if (isSafeCharacterId(candidate)) return candidate;
  }
  return slugifyCharacterId(folderName || record.bible.name, []);
}

/**
 * Read characters from a `.zip` archive and write them as real character
 * folders. `takenIds` are existing library/draft ids; imported characters that
 * collide get a unique `_2`, `_3`, ... id (and their character.json is updated).
 */
export async function importCharactersFromArchive(
  fs: CharacterFolderStore,
  archive: ArrayBuffer | Uint8Array,
  takenIds: Iterable<string> = [],
): Promise<ImportCharactersResult> {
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
    throw new CharacterArchiveError('That file is not a readable .zip archive.');
  }

  const entries = new Map<string, ArchiveEntry>();
  for (const [rawPath, data] of Object.entries(unzipped)) {
    const path = normalizeArchivePath(rawPath);
    if (!path) continue;
    entries.set(path.toLowerCase(), { path, bytes: data });
  }

  const candidates = [...entries.values()]
    .filter((entry) => /(^|\/)character\.json$/i.test(entry.path))
    .sort((a, b) => a.path.localeCompare(b.path));

  if (candidates.length === 0) {
    throw new CharacterArchiveError('No character.json files were found in the .zip archive.');
  }

  const taken = new Set(takenIds);
  const records: CharacterRecord[] = [];
  let skipped = 0;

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
    const parsed = parseCharacterJson(folderName, rawText);
    if (!parsed || !parsed.bible.name.trim()) {
      skipped += 1;
      continue;
    }

    const baseId = archiveBaseId(folderName, rawJson, parsed);
    const id = uniqueCharacterId(baseId, taken);
    taken.add(id);

    const availableImages = [];
    const writtenImages: { file: string; bytes: Uint8Array; mime: string }[] = [];
    for (const image of parsed.images) {
      const imagePath = `${folderPath ? `${folderPath}/` : ''}images/${image.file}`.toLowerCase();
      const found = entries.get(imagePath);
      if (!found) continue;
      availableImages.push({
        ...image,
        size: found.bytes.byteLength,
      });
      writtenImages.push({
        file: image.file,
        bytes: found.bytes,
        mime: image.mime || 'application/octet-stream',
      });
    }

    const record: CharacterRecord = {
      id,
      bible: parsed.bible,
      ...(parsed.outfits ? { outfits: parsed.outfits } : {}),
      images: availableImages,
      ...(parsed.renderHeight ? { renderHeight: parsed.renderHeight } : {}),
      updatedAt: parsed.updatedAt || Date.now(),
    };

    try {
      for (const image of writtenImages) {
        await fs.writeImage(id, image.file, bytesToBlob(image.bytes, image.mime));
      }
      await fs.writeJson(id, serializeCharacter(record));
    } catch (caught) {
      await fs.removeFolder(id).catch(() => undefined);
      throw caught;
    }
    records.push(record);
  }

  if (records.length === 0) {
    throw new CharacterArchiveError('The archive did not contain any usable characters.');
  }
  return { records, skipped };
}
