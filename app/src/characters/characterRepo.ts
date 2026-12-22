/**
 * Character library persistence — one folder per character:
 *
 *   characters/<id>/character.json     character + image metadata
 *   characters/<id>/images/<file>      mood sprite & home background images
 *
 * All file access goes through `CharacterFolderStore` (platform adapter), so
 * the same code works on OPFS, the IndexedDB fallback, or a desktop filesystem.
 */
import {
  CHARACTERS_ROOT,
  isSafeCharacterId,
  isSafeImageFileName,
  type CharacterFolderStore,
} from '@/platform';
import {
  cloneBible,
  enforceImageSlots,
  imageSlotKey,
  isMoodId,
  normalizeBible,
  normalizeRenderHeight,
  parseCharacterJson,
  renderHeightIsDefault,
  serializeCharacter,
  type CharacterBible,
  type CharacterImage,
  type CharacterImageKind,
  type CharacterRecord,
  type CharacterRenderHeight,
  type MoodId,
} from './bible';

export interface PendingImage {
  kind: CharacterImageKind;
  /** Required for `kind: 'mood'` images. */
  mood?: MoodId;
  name: string;
  mime: string;
  blob: Blob;
}

export interface SaveCharacterPayload {
  id: string;
  bible: CharacterBible;
  /** Existing images that stay in the folder (one per slot). */
  keptImages: CharacterImage[];
  /** New images to write into images/ (one per slot; extra slots are ignored). */
  pendingImages: PendingImage[];
  /** Optional scene render-height adjustment (±20% scale/offset). */
  renderHeight?: CharacterRenderHeight;
}

const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
};
const KNOWN_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'avif', 'bmp'];

/** Where each character's real folder lives, relative to the app root. */
export const CHARACTERS_DISPLAY_BASE = 'Data/Characters';

/** `Data/Characters/<id>/` — the on-disk folder shown in the editor and messages. */
export function displayCharacterFolder(id: string): string {
  return `${CHARACTERS_DISPLAY_BASE}/${id}/`;
}

/** `characters/<id>/` — the folder layout inside a CharacterFolderStore. */
export function characterFolderPath(id: string): string {
  return `${CHARACTERS_ROOT}/${id}/`;
}

export function characterJsonPath(id: string): string {
  return `${characterFolderPath(id)}character.json`;
}

export function characterImagesPath(id: string): string {
  return `${characterFolderPath(id)}images/`;
}

function extensionFor(mime: string, name: string): string {
  const fromMime = EXT_BY_MIME[mime.split(';')[0]?.trim().toLowerCase() ?? ''];
  if (fromMime) return fromMime;
  const fromName = /\.([a-z0-9]{2,5})$/i.exec(name)?.[1]?.toLowerCase();
  if (fromName && KNOWN_EXT.includes(fromName)) return fromName === 'jpeg' ? 'jpg' : fromName;
  return 'png';
}

function fileBaseFor(kind: CharacterImageKind, mood: MoodId | undefined, name: string): string {
  const stem = name
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  if (stem) return stem;
  return kind === 'home' ? 'home-background' : `${mood ?? 'mood'}-sprite`;
}

function uniqueFileName(
  kind: CharacterImageKind,
  mood: MoodId | undefined,
  name: string,
  mime: string,
  taken: Set<string>,
): string {
  const base = fileBaseFor(kind, mood, name);
  const ext = extensionFor(mime, name);
  let candidate = `${base}.${ext}`;
  for (let n = 2; taken.has(candidate); n += 1) candidate = `${base}-${n}.${ext}`;
  taken.add(candidate);
  return candidate;
}

let idCounter = 0;
function makeImageId(taken: Set<string>): string {
  const cryptoObj = globalThis.crypto as Crypto | undefined;
  let id: string;
  do {
    idCounter += 1;
    const seed =
      cryptoObj && typeof cryptoObj.randomUUID === 'function'
        ? cryptoObj.randomUUID().replace(/-/g, '').slice(0, 8)
        : `${Date.now().toString(36)}${idCounter}`.slice(-8);
    id = `img_${seed}${idCounter.toString(36)}`;
  } while (taken.has(id));
  taken.add(id);
  return id;
}

export function sortCharacters(records: CharacterRecord[]): CharacterRecord[] {
  return [...records].sort(
    (a, b) =>
      a.bible.name.localeCompare(b.bible.name, undefined, { sensitivity: 'base' }) ||
      a.id.localeCompare(b.id),
  );
}

/**
 * Read every character folder. Folders without a readable character.json are
 * skipped; results are sorted by name then id.
 */
export async function loadCharacterLibrary(fs: CharacterFolderStore): Promise<CharacterRecord[]> {
  const ids = (await fs.listIds()).filter(isSafeCharacterId);
  const records: CharacterRecord[] = [];
  for (const id of ids) {
    let text: string | null = null;
    try {
      text = await fs.readJson(id);
    } catch {
      text = null;
    }
    if (!text) continue;
    const record = parseCharacterJson(id, text);
    if (record) records.push(record);
  }
  return sortCharacters(records);
}

export async function readCharacterImageBlob(
  fs: CharacterFolderStore,
  id: string,
  file: string,
): Promise<Blob | null> {
  if (!isSafeCharacterId(id) || !isSafeImageFileName(file)) return null;
  try {
    return await fs.readImage(id, file);
  } catch {
    return null;
  }
}

/**
 * Save one character: keep existing images (one per slot), write new mood /
 * home images into images/, delete any file in images/ that is no longer
 * referenced (removed or replaced), then write character.json. Returns the
 * final record (with real file names and generated image ids).
 */
export async function saveCharacterToFolder(
  fs: CharacterFolderStore,
  payload: SaveCharacterPayload,
): Promise<CharacterRecord> {
  const { id } = payload;
  if (!isSafeCharacterId(id)) throw new Error(`Invalid character id: ${id}`);
  const now = Date.now();

  const existingFiles = await fs.listImages(id);
  const takenNames = new Set(existingFiles);
  const takenIds = new Set(payload.keptImages.map((image) => image.id));

  const images: CharacterImage[] = enforceImageSlots(
    payload.keptImages
      .filter((image) => image.kind === 'home' || (image.kind === 'mood' && isMoodId(image.mood)))
      .map((image) => ({ ...image, name: image.name.slice(0, 120) })),
  );
  const usedSlots = new Set(images.map((image) => imageSlotKey(image)));

  for (const pending of payload.pendingImages) {
    const mood = pending.kind === 'mood' && isMoodId(pending.mood) ? pending.mood : undefined;
    if (pending.kind === 'mood' && !mood) continue;
    const slotKey = pending.kind === 'mood' ? `mood:${mood}` : 'home';
    if (usedSlots.has(slotKey)) continue; // one image per mood / home background
    const mime = (pending.mime || pending.blob.type || 'image/png').trim() || 'image/png';
    if (!mime.toLowerCase().startsWith('image/')) continue;
    const rawName = pending.name.trim().slice(0, 120);
    const file = uniqueFileName(pending.kind, mood, rawName, mime, takenNames);
    await fs.writeImage(id, file, pending.blob);
    usedSlots.add(slotKey);
    images.push({
      id: makeImageId(takenIds),
      kind: pending.kind,
      ...(mood ? { mood } : {}),
      file,
      name: rawName || file,
      mime,
      size: pending.blob.size,
      addedAt: now,
    });
  }

  // Prune files that are no longer referenced (removed/replaced/legacy images).
  const referenced = new Set(images.map((image) => image.file));
  for (const file of existingFiles) {
    if (!referenced.has(file)) await fs.deleteImage(id, file);
  }

  const renderHeight = normalizeRenderHeight(payload.renderHeight);
  const record: CharacterRecord = {
    id,
    bible: normalizeBible(payload.bible),
    images,
    ...(renderHeightIsDefault(renderHeight) ? {} : { renderHeight }),
    updatedAt: now,
  };
  await fs.writeJson(id, serializeCharacter(record));
  return record;
}

/** Delete a character's folder (character.json + every image). */
export async function deleteCharacterFolder(fs: CharacterFolderStore, id: string): Promise<void> {
  if (!isSafeCharacterId(id)) throw new Error(`Invalid character id: ${id}`);
  await fs.removeFolder(id);
}

/** Deep copy of a bible for a new draft (exported here for convenience). */
export function duplicateBible(bible: CharacterBible): CharacterBible {
  return cloneBible(bible);
}
