/**
 * Helpers for place background images: safe file names inside
 * Data/Places/<id>/images/, pending-upload previews, and reading existing
 * images back from a PlaceFolderStore.
 */
import type { PlaceFolderStore } from '@/platform';
import { isValidPlaceImageFile, type PendingPlaceImage } from './city';
import type { TimeOfDayId } from './timeOfDay';

export const PLACEHOLDERS_DISPLAY_PATH = 'Data/Places/Placeholders';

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

/** True for image picks (falls back to the extension when the MIME type is missing). */
export function isImageFile(file: { type: string; name: string }): boolean {
  if (file.type) return file.type.toLowerCase().startsWith('image/');
  return /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(file.name);
}

export function placeImageExtension(mime: string, name: string): string {
  const fromMime = EXT_BY_MIME[mime.split(';')[0]?.trim().toLowerCase() ?? ''];
  if (fromMime) return fromMime;
  const fromName = /\.([a-z0-9]{2,5})$/i.exec(name)?.[1]?.toLowerCase();
  if (fromName && KNOWN_EXT.includes(fromName)) return fromName === 'jpeg' ? 'jpg' : fromName;
  return 'png';
}

/** `<time>.<ext>` — the fixed safe file name for a Data/Places/<id>/images/ background. */
export function placeImageFileName(time: TimeOfDayId, name: string, mime: string): string {
  return `${time}.${placeImageExtension(mime, name)}`;
}

let pendingCounter = 0;

/**
 * Prepare a picked image for a time-of-day slot as a pending draft upload.
 * Allocates its target file name and an object URL for the unsaved preview.
 */
export function createPendingPlaceImage(
  file: { name: string; type?: string; blob: Blob },
  time: TimeOfDayId,
  now: number = Date.now(),
): PendingPlaceImage {
  pendingCounter += 1;
  const mime = (file.type || file.blob.type || 'image/png').trim() || 'image/png';
  const name = (file.name.trim() || `background.${placeImageExtension(mime, '')}`).slice(0, 120);
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 8)
      : `${now.toString(36)}${pendingCounter}`;
  return {
    blob: file.blob,
    name,
    mime,
    file: placeImageFileName(time, name, mime),
    id: `img_${random}${pendingCounter.toString(36)}`,
    addedAt: now,
    previewUrl: URL.createObjectURL(file.blob),
  };
}

/** Read an existing background image blob from Data/Places/<id>/images/. */
export async function readPlaceImageBlob(
  fs: PlaceFolderStore,
  placeId: string,
  file: string,
): Promise<Blob | null> {
  if (!isValidPlaceImageFile(file)) return null;
  try {
    return await fs.readImage(placeId, file);
  } catch {
    return null;
  }
}
