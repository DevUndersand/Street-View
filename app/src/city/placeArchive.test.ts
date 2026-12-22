import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { PlaceFolderStore } from '@/platform';
import { createDefaultCity, parsePlaceJson, type CityPlace, type PlaceImage } from './city';
import { serializePlaceFile } from './cityRepo';
import {
  PLACE_ARCHIVE_MIME,
  PLACE_LIBRARY_ARCHIVE_NAME,
  PlaceArchiveError,
  exportPlacesToZip,
  importPlacesFromArchive,
  placeArchiveBlob,
} from './placeArchive';

/** Copy into the current realm so fflate's instanceof checks pass under jsdom. */
function u8(text: string): Uint8Array {
  return new Uint8Array(strToU8(text));
}

function bytesOf(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function memoryPlaceStore() {
  const json = new Map<string, string>();
  const images = new Map<string, Blob>();
  const store: PlaceFolderStore = {
    kind: 'memory',
    async listIds() {
      return [...json.keys()].sort();
    },
    async readJson(id) {
      return json.get(id) ?? null;
    },
    async writeJson(id, text) {
      json.set(id, text);
    },
    async writeTemporaryLocation() {
      return undefined;
    },
    async listImages(id) {
      const prefix = `${id}/`;
      return [...images.keys()]
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(prefix.length))
        .sort();
    },
    async readImage(id, name) {
      return images.get(`${id}/${name}`) ?? null;
    },
    async writeImage(id, name, data) {
      images.set(`${id}/${name}`, data);
    },
    async deleteImage(id, name) {
      images.delete(`${id}/${name}`);
    },
    async removeFolder(id) {
      json.delete(id);
      const prefix = `${id}/`;
      for (const key of [...images.keys()]) {
        if (key.startsWith(prefix)) images.delete(key);
      }
    },
    async listPlaceholderImages() {
      return [];
    },
    async readPlaceholderImage() {
      return null;
    },
    async writePlaceholderImage() {
      return undefined;
    },
    async deletePlaceholderImage() {
      return undefined;
    },
  };
  return { store, json, images };
}

function image(overrides: Partial<PlaceImage> = {}): PlaceImage {
  return {
    id: 'img_morning',
    time: 'morning',
    file: 'morning.png',
    name: 'window.png',
    mime: 'image/png',
    size: 10,
    addedAt: 5,
    ...overrides,
  };
}

function place(id: string, name: string, overrides: Partial<CityPlace> = {}): CityPlace {
  const base = createDefaultCity(1).places[0]!;
  return {
    ...base,
    id,
    name,
    summary: 'A warm corner in {{city}}.',
    description: 'A warm corner in {{city}} where regulars linger.',
    images: [],
    minorCharacters: [],
    order: 0,
    ...overrides,
  };
}

async function seedPlace(
  store: PlaceFolderStore,
  placeRecord: CityPlace,
  files: { name: string; text: string; type?: string }[] = [],
): Promise<void> {
  for (const file of files) {
    await store.writeImage(
      placeRecord.id,
      file.name,
      new Blob([file.text], { type: file.type ?? 'image/png' }),
    );
  }
  await store.writeJson(placeRecord.id, serializePlaceFile(placeRecord));
}

describe('place .zip archives', () => {
  it('exports saved place folders as <id>/place.json plus images/', async () => {
    const { store } = memoryPlaceStore();
    await seedPlace(store, place('corner_cafe', 'The Corner Café', { images: [image()] }), [
      { name: 'morning.png', text: 'morning-bytes' },
    ]);
    await seedPlace(store, place('marlowe_park', 'Marlowe Park'));

    const bytes = await exportPlacesToZip(store, ['corner_cafe', 'marlowe_park', '../evil']);
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual([
      'corner_cafe/images/morning.png',
      'corner_cafe/place.json',
      'marlowe_park/place.json',
    ]);
    const exportedCorner = JSON.parse(strFromU8(files['corner_cafe/place.json']!)) as Record<
      string,
      unknown
    >;
    expect(exportedCorner).toMatchObject({
      id: 'corner_cafe',
      name: 'The Corner Café',
      summary: 'A warm corner in {{city}}.',
    });
    expect(exportedCorner).not.toHaveProperty('order');
    expect(exportedCorner).not.toHaveProperty('map');
    expect(strFromU8(files['corner_cafe/images/morning.png']!)).toBe('morning-bytes');

    const blob = placeArchiveBlob(bytes);
    expect(blob.type).toBe(PLACE_ARCHIVE_MIME);
    expect(PLACE_LIBRARY_ARCHIVE_NAME).toBe('street-view-places.zip');
  });

  it('exports fallback in-memory places when their folders are not written yet', async () => {
    const { store } = memoryPlaceStore();
    const starter = place('starter_cafe', 'Starter Café');
    const bytes = await exportPlacesToZip(store, ['starter_cafe'], [starter]);
    const files = unzipSync(bytes);
    expect(Object.keys(files)).toEqual(['starter_cafe/place.json']);
    const exported = JSON.parse(strFromU8(files['starter_cafe/place.json']!)) as Record<
      string,
      unknown
    >;
    expect(exported).toMatchObject({
      id: 'starter_cafe',
      name: 'Starter Café',
    });
    expect(exported).not.toHaveProperty('order');
    expect(exported).not.toHaveProperty('map');
  });

  it('round-trips exported places and images into a fresh library and re-tags city names', async () => {
    const source = memoryPlaceStore();
    await seedPlace(
      source.store,
      place('corner_cafe', 'The Corner Café', {
        summary: 'Coffee in Lantern City.',
        description: 'A café in Lantern City.',
        images: [image()],
        minorCharacters: [{ id: 'mc_eli', name: 'Eli', summary: 'Reads by the window.' }],
      }),
      [{ name: 'morning.png', text: 'morning-bytes' }],
    );
    const bytes = await exportPlacesToZip(source.store, ['corner_cafe']);

    const target = memoryPlaceStore();
    const result = await importPlacesFromArchive(target.store, bytes, {
      cityName: 'Lantern City',
      startOrder: 4,
    });
    expect(result.skipped).toBe(0);
    expect(result.places).toHaveLength(1);
    const imported = result.places[0]!;
    expect(imported).toMatchObject({
      id: 'corner_cafe',
      order: 4,
      summary: 'Coffee in {{city}}.',
      description: 'A café in {{city}}.',
      minorCharacters: [{ id: 'mc_eli', name: 'Eli', summary: 'Reads by the window.' }],
    });
    expect(imported.images.map((item) => item.file)).toEqual(['morning.png']);
    expect(await target.store.listIds()).toEqual(['corner_cafe']);
    expect(await target.store.listImages('corner_cafe')).toEqual(['morning.png']);
    expect(await (await target.store.readImage('corner_cafe', 'morning.png'))!.text()).toBe(
      'morning-bytes',
    );
    const stored = parsePlaceJson(
      'corner_cafe',
      (await target.store.readJson('corner_cafe'))!,
      'Lantern City',
    );
    expect(stored).toMatchObject({
      id: 'corner_cafe',
      name: 'The Corner Café',
      order: 4,
      summary: 'Coffee in {{city}}.',
    });
    expect(stored!.images).toHaveLength(1);
  });

  it('never overwrites existing places: collisions get a new id and updated place.json', async () => {
    const source = memoryPlaceStore();
    await seedPlace(source.store, place('maya_cafe', 'Maya Café', { images: [image()] }), [
      { name: 'morning.png', text: 'incoming-bytes' },
    ]);
    const bytes = await exportPlacesToZip(source.store, ['maya_cafe']);

    const target = memoryPlaceStore();
    await seedPlace(
      target.store,
      place('maya_cafe', 'Existing Maya Café', {
        images: [image({ file: 'other.png' })],
      }),
      [{ name: 'other.png', text: 'existing-bytes' }],
    );
    const result = await importPlacesFromArchive(target.store, bytes, {
      takenIds: ['maya_cafe'],
    });

    expect(result.places.map((item) => item.id)).toEqual(['maya_cafe_2']);
    expect(await target.store.listIds()).toEqual(['maya_cafe', 'maya_cafe_2']);
    expect(await (await target.store.readImage('maya_cafe', 'other.png'))!.text()).toBe(
      'existing-bytes',
    );
    expect(await (await target.store.readImage('maya_cafe_2', 'morning.png'))!.text()).toBe(
      'incoming-bytes',
    );
    const existing = parsePlaceJson('maya_cafe', (await target.store.readJson('maya_cafe'))!);
    const imported = parsePlaceJson('maya_cafe_2', (await target.store.readJson('maya_cafe_2'))!);
    expect(existing?.name).toBe('Existing Maya Café');
    expect(imported?.name).toBe('Maya Café');
    expect(JSON.parse((await target.store.readJson('maya_cafe_2'))!).id).toBe('maya_cafe_2');
  });

  it('accepts wrapped folders, root-level place.json/images and skips invalid entries', async () => {
    const wrapped = JSON.parse(
      serializePlaceFile(
        place('maya_cafe', 'Imported Maya Café', { images: [image({ file: 'exterior.png' })] }),
      ),
    ) as Record<string, unknown>;
    const root = JSON.parse(
      serializePlaceFile(
        place('root_place', 'Root Place', {
          images: [image({ file: 'root.png', id: 'img_root' })],
        }),
      ),
    ) as Record<string, unknown>;
    const bytes = zipSync({
      'places/maya_cafe/place.json': u8(JSON.stringify(wrapped)),
      'places/maya_cafe/images/exterior.png': u8('exterior-data'),
      'place.json': u8(JSON.stringify(root)),
      'images/root.png': u8('root-data'),
      '__MACOSX/places/maya_cafe/place.json': u8(JSON.stringify(wrapped)),
      'broken/place.json': u8('{not json'),
      'nameless/place.json': u8('{}'),
      'apartment/place.json': u8(
        JSON.stringify({ id: 'apartment', home: true, name: 'Apartment' }),
      ),
      'notes/readme.txt': u8('ignore me'),
    });

    const target = memoryPlaceStore();
    const result = await importPlacesFromArchive(target.store, bytesOf(bytes), {
      takenIds: ['maya_cafe'],
      startOrder: 10,
    });
    expect(result.skipped).toBe(3);
    expect(result.places.map((item) => item.id)).toEqual(['root_place', 'maya_cafe_2']);
    expect(result.places.map((item) => item.order)).toEqual([10, 11]);
    expect(await target.store.listIds()).toEqual(['maya_cafe_2', 'root_place']);
    expect(await (await target.store.readImage('maya_cafe_2', 'exterior.png'))!.text()).toBe(
      'exterior-data',
    );
    expect(await (await target.store.readImage('root_place', 'root.png'))!.text()).toBe(
      'root-data',
    );
  });

  it('reports clear errors for non-zips, missing places and empty exports', async () => {
    const { store } = memoryPlaceStore();
    await expect(exportPlacesToZip(store, [])).rejects.toThrow(/no saved places/i);
    await expect(exportPlacesToZip(store, ['missing'])).rejects.toThrow(PlaceArchiveError);

    const notZip = u8('not a zip');
    await expect(importPlacesFromArchive(store, notZip)).rejects.toThrow(/not a readable \.zip/i);
    const noPlaces = zipSync({ 'readme.txt': u8('hello') });
    await expect(importPlacesFromArchive(store, noPlaces)).rejects.toThrow(/No place\.json files/i);
    const unusable = zipSync({ 'bad/place.json': u8('{nope') });
    await expect(importPlacesFromArchive(store, unusable)).rejects.toThrow(
      /did not contain any usable places/i,
    );
  });
});
