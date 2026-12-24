import { describe, expect, it } from 'vitest';
import type { PlaceFolderStore } from '@/platform';
import {
  createPendingPlaceImage,
  isImageFile,
  placeImageExtension,
  placeImageFileName,
  readPlaceImageBlob,
} from './placeImages';

describe('place image helpers', () => {
  it('picks file extensions from the MIME type or name, defaulting to png', () => {
    expect(placeImageExtension('image/png', 'photo.bin')).toBe('png');
    expect(placeImageExtension('image/jpeg', 'photo.jpeg')).toBe('jpg');
    expect(placeImageExtension('image/webp; charset=binary', 'photo')).toBe('webp');
    expect(placeImageExtension('', 'terrace.jpg')).toBe('jpg');
    expect(placeImageExtension('', 'terrace.jpeg')).toBe('jpg');
    expect(placeImageExtension('application/octet-stream', 'terrace.unknown')).toBe('png');
    expect(placeImageExtension('', '')).toBe('png');
  });

  it('names background files just <time>.<ext> using the uploaded extension', () => {
    expect(placeImageFileName('morning', 'Café Window (1).PNG', 'image/png')).toBe('morning.png');
    expect(placeImageFileName('evening', '  ', 'image/jpeg')).toBe('evening.jpg');
    expect(placeImageFileName('afternoon', 'terrace.webp', 'image/webp')).toBe('afternoon.webp');
    expect(placeImageFileName('evening', 'lights.jpeg', '')).toBe('evening.jpg');
    expect(placeImageFileName('afternoon', 'photo.bin', 'application/octet-stream')).toBe(
      'afternoon.png',
    );
  });

  it('recognises image files by MIME type, falling back to the extension', () => {
    expect(isImageFile({ type: 'image/png', name: 'anything' })).toBe(true);
    expect(isImageFile({ type: 'IMAGE/JPEG', name: 'anything' })).toBe(true);
    expect(isImageFile({ type: '', name: 'Terrace.WEBP' })).toBe(true);
    expect(isImageFile({ type: '', name: 'notes.txt' })).toBe(false);
    expect(isImageFile({ type: 'text/plain', name: 'notes.png' })).toBe(false);
  });

  it('creates pending uploads with a preview URL, id and target file name', () => {
    const blob = new Blob(['window-bytes'], { type: 'image/png' });
    const pending = createPendingPlaceImage(
      { name: 'Window.png', type: 'image/png', blob },
      'evening',
    );
    expect(pending).toMatchObject({
      name: 'Window.png',
      mime: 'image/png',
      file: 'evening.png',
      addedAt: expect.any(Number),
    });
    expect(pending.id).toMatch(/^img_/);
    expect(pending.previewUrl).toMatch(/^blob:/);

    const second = createPendingPlaceImage({ name: '', blob }, 'afternoon');
    expect(second.mime).toBe('image/png');
    expect(second.name).toBe('background.png');
    expect(second.file).toBe('afternoon.png');
    expect(second.id).not.toBe(pending.id);
    expect(second.previewUrl).toMatch(/^blob:/);
  });

  it('reads existing blobs from a place folder store and rejects unsafe names', async () => {
    const blob = new Blob(['stored'], { type: 'image/png' });
    const store: PlaceFolderStore = {
      kind: 'memory',
      listIds: async () => [],
      readJson: async () => null,
      writeJson: async () => undefined,
      writeTemporaryLocation: async () => undefined,
      listPlaceholderImages: async () => [],
      readPlaceholderImage: async () => null,
      writePlaceholderImage: async () => undefined,
      deletePlaceholderImage: async () => undefined,
      listImages: async () => [],
      readImage: async (id, name) =>
        id === 'corner_cafe' && name === 'morning-a.png' ? blob : null,
      writeImage: async () => undefined,
      deleteImage: async () => undefined,
      removeFolder: async () => undefined,
    };
    expect(await readPlaceImageBlob(store, 'corner_cafe', 'morning-a.png')).toBe(blob);
    expect(await readPlaceImageBlob(store, 'corner_cafe', 'missing.png')).toBeNull();
    expect(await readPlaceImageBlob(store, 'corner_cafe', '../place.json')).toBeNull();
  });
});
