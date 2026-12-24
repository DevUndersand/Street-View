import { describe, expect, it } from 'vitest';
import type { CityFileStore, PlaceFolderStore } from '@/platform';
import { DEFAULT_CITY } from '@/content/defaultCity';
import { createDefaultCity, normalizeCityRecord, type CityRecord, type PlaceImage } from './city';
import {
  CITY_FILE_DISPLAY,
  displayPlaceFolder,
  loadCityRecord,
  saveCityRecord,
  serializeCityFile,
  serializePlaceFile,
} from './cityRepo';

function memoryCityStore(initial: string | null = null) {
  let text = initial;
  const store: CityFileStore = {
    kind: 'local',
    async read() {
      return text;
    },
    async write(next) {
      text = next;
    },
    async remove() {
      text = null;
    },
  };
  return {
    store,
    get text() {
      return text;
    },
  };
}

function memoryPlaceStore(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  const images = new Map<string, Blob>();
  const store: PlaceFolderStore = {
    kind: 'memory',
    async listIds() {
      return [...map.keys()].sort();
    },
    async readJson(id) {
      return map.get(id) ?? null;
    },
    async writeJson(id, text) {
      map.set(id, text);
    },
    async writeTemporaryLocation() {
      return undefined;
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
      map.delete(id);
      const prefix = `${id}/`;
      for (const key of [...images.keys()]) {
        if (key.startsWith(prefix)) images.delete(key);
      }
    },
  };
  return { store, map, images };
}

describe('cityRepo file layout', () => {
  it('exposes the Data/city.json and Data/Places/<id>/ paths', () => {
    expect(CITY_FILE_DISPLAY).toBe('Data/city.json');
    expect(displayPlaceFolder('granite_and_pour')).toBe('Data/Places/granite_and_pour/');
  });

  it('returns the built-in starter city when city.json and place folders are missing (without writing)', async () => {
    const cityStore = memoryCityStore();
    const placeStore = memoryPlaceStore();
    const city = await loadCityRecord(cityStore.store, placeStore.store);

    expect(city.cityName).toBe('St. Clair Falls');
    expect(city.premise).toContain('{{city}}');
    expect(city.premise).not.toContain('St. Clair Falls');
    expect(city.places).toHaveLength(DEFAULT_CITY.places.length);
    expect(city.places.map((place) => place.id)).toEqual(
      DEFAULT_CITY.places.map((place) => place.id),
    );
    expect(cityStore.text).toBeNull();
    expect(placeStore.map.size).toBe(0);
  });

  it('saves Data/city.json with the default setup only and one Data/Places/<id>/place.json per place', async () => {
    const cityStore = memoryCityStore();
    const placeStore = memoryPlaceStore({ stale_place: '{"name":"Stale"}' });
    const original: CityRecord = {
      ...createDefaultCity(5),
      places: createDefaultCity(5).places.slice(0, 3),
      updatedAt: 1234,
    };

    await saveCityRecord(cityStore.store, placeStore.store, original);

    // city.json holds the default setup and no places.
    const cityJson = JSON.parse(cityStore.text!) as Record<string, unknown>;
    expect(cityJson).toMatchObject({
      schemaVersion: 1,
      cityName: 'St. Clair Falls',
      updatedAt: 1234,
    });
    expect(typeof cityJson.premise).toBe('string');
    expect(cityJson).not.toHaveProperty('places');

    // One place.json per place; stale folders are removed.
    expect(await placeStore.store.listIds()).toEqual([
      'falls_view_diner',
      'granite_and_pour',
      'st_clair_athenaeum',
    ]);
    expect(placeStore.map.has('stale_place')).toBe(false);
    const corner = JSON.parse(placeStore.map.get('granite_and_pour')!) as Record<string, unknown>;
    expect(corner).toMatchObject({
      schemaVersion: 1,
      id: 'granite_and_pour',
      name: 'Granite & Pour',
      backdrop: 'cafe',
      icon: 'coffee',
      color: '#e0a066',
      order: 0,
    });
    expect(corner).not.toHaveProperty('home');
    expect(corner).not.toHaveProperty('rent');
    expect(corner.summary).toEqual(original.places[0]!.summary);
    expect(corner).not.toHaveProperty('map');
    expect(corner.order).toBe(0);

    const loaded = await loadCityRecord(cityStore.store, placeStore.store);
    expect(loaded).toEqual(normalizeCityRecord(original));
    expect(loaded.places).toHaveLength(3);
    expect(loaded.updatedAt).toBe(1234);
    expect(serializeCityFile(original)).toBe(cityStore.text);
    expect(serializePlaceFile(original.places[0]!)).toBe(placeStore.map.get('granite_and_pour'));
  });

  it('keeps the saved order when places load from separate folders', async () => {
    const cityStore = memoryCityStore();
    const placeStore = memoryPlaceStore();
    const original = createDefaultCity(5);
    await saveCityRecord(cityStore.store, placeStore.store, original);
    const loaded = await loadCityRecord(cityStore.store, placeStore.store);
    expect(loaded.places.map((place) => place.id)).toEqual(
      original.places.map((place) => place.id),
    );
    expect(loaded.places.map((place) => place.order)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('reads legacy places embedded in city.json when no place folders exist yet', async () => {
    const cityStore = memoryCityStore(
      JSON.stringify({
        schemaVersion: 1,
        cityName: 'St. Clair Falls',
        updatedAt: 7,
        places: [
          { id: 'apartment', home: true, locked: true, rent: 800, name: 'Apartment' },
          {
            id: 'old_cafe',
            name: 'Old Café',
            backdrop: 'cafe',
            description: 'A legacy café with no summary.',
          },
        ],
      }),
    );
    const placeStore = memoryPlaceStore();
    const city = await loadCityRecord(cityStore.store, placeStore.store);
    expect(city.cityName).toBe('St. Clair Falls');
    expect(city.premise).toBe(DEFAULT_CITY.premise);
    expect(city.places).toHaveLength(1);
    expect(city.places[0]).toMatchObject({
      id: 'old_cafe',
      name: 'Old Café',
      backdrop: 'cafe',
      summary: 'A legacy café with no summary.',
    });
  });

  it('saves pending place background images in the place folder, prunes removed files, and removes them with the folder', async () => {
    const cityStore = memoryCityStore();
    const placeStore = memoryPlaceStore();
    const base = createDefaultCity(1);
    const morning: PlaceImage = {
      id: 'img_morning',
      time: 'morning',
      file: 'morning-window.png',
      name: 'window.png',
      mime: 'image/png',
      size: 12,
      addedAt: 5,
    };
    const nightBlob = new Blob(['night-bytes'], { type: 'image/jpeg' });
    const withMorning: CityRecord = {
      ...base,
      places: base.places.map((place, index) =>
        index === 0 ? { ...place, images: [morning] } : place,
      ),
    };

    await saveCityRecord(cityStore.store, placeStore.store, withMorning, [
      {
        placeId: 'granite_and_pour',
        file: morning.file,
        blob: new Blob(['morning'], { type: 'image/png' }),
      },
    ]);

    expect(await placeStore.store.listImages('granite_and_pour')).toEqual(['morning-window.png']);
    expect(
      await (await placeStore.store.readImage('granite_and_pour', 'morning-window.png'))!.text(),
    ).toBe('morning');
    const corner = JSON.parse(placeStore.map.get('granite_and_pour')!) as { images: PlaceImage[] };
    expect(corner.images).toEqual([morning]);

    // Reloading keeps the image metadata for the place.
    const loaded = await loadCityRecord(cityStore.store, placeStore.store);
    expect(loaded.places[0]!.images).toEqual([morning]);

    // Replacing the morning image and adding an evening one prunes the replaced file.
    const evening: PlaceImage = {
      id: 'img_evening',
      time: 'evening',
      file: 'evening-window.jpg',
      name: 'window.jpg',
      mime: 'image/jpeg',
      size: nightBlob.size,
      addedAt: 6,
    };
    const nextMorning: PlaceImage = {
      ...morning,
      id: 'img_morning_2',
      file: 'morning-new.png',
      name: 'new.png',
    };
    const changed: CityRecord = {
      ...withMorning,
      places: withMorning.places.map((place, index) =>
        index === 0 ? { ...place, images: [nextMorning, evening] } : place,
      ),
    };
    await saveCityRecord(cityStore.store, placeStore.store, changed, [
      {
        placeId: 'granite_and_pour',
        file: nextMorning.file,
        blob: new Blob(['new-morning'], { type: 'image/png' }),
      },
      { placeId: 'granite_and_pour', file: evening.file, blob: nightBlob },
    ]);
    expect(await placeStore.store.listImages('granite_and_pour')).toEqual([
      'evening-window.jpg',
      'morning-new.png',
    ]);
    expect(placeStore.images.has('granite_and_pour/morning-window.png')).toBe(false);

    // Removing the place removes its folder and every image file.
    const removed: CityRecord = {
      ...changed,
      places: changed.places.filter((place) => place.id !== 'granite_and_pour'),
    };
    await saveCityRecord(cityStore.store, placeStore.store, removed);
    expect(await placeStore.store.listIds()).not.toContain('granite_and_pour');
    expect(placeStore.images.size).toBe(0);
  });

  it('falls back to defaults for corrupt city.json and skips broken place files', async () => {
    const cityStore = memoryCityStore('{not json');
    const placeStore = memoryPlaceStore({
      broken: '{not json',
      valid_place: JSON.stringify({
        id: 'ignored_inner_id',
        name: 'Valid Place',
        backdrop: 'park',
        icon: 'park',
        color: '#8fe0b4',
        summary: 'A small park.',
        description: 'A small park with a bench.',
      }),
    });
    const city = await loadCityRecord(cityStore.store, placeStore.store);
    expect(city.cityName).toBe('St. Clair Falls');
    expect(city.premise).toBe(DEFAULT_CITY.premise);
    expect(city.places.map((place) => place.id)).toEqual(['valid_place']);
    expect(city.places[0]).toMatchObject({
      id: 'valid_place',
      name: 'Valid Place',
      backdrop: 'park',
    });
  });
});
