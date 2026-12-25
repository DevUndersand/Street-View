import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { platform } from '@/platform';
import { buildCityRecord, createDefaultCity, draftsFromCity } from '@/city/city';
import { createPendingPlaceImage } from '@/city/placeImages';
import { useCity } from './cityStore';
import { useGame } from './gameStore';

async function resetStores(): Promise<void> {
  await platform.city.remove();
  for (const id of await platform.places.listIds()) await platform.places.removeFolder(id);
}

beforeEach(async () => {
  vi.restoreAllMocks();
  await resetStores();
  useCity.setState({ city: null, loaded: false, loading: false, error: null });
  useGame.setState({
    library: { places: 0, characters: 0 },
    recentSaves: [],
    activeSaveId: null,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useCity', () => {
  it('loads the starter city when nothing is stored, seeds the places count, and loads once', async () => {
    await useCity.getState().load();

    expect(useCity.getState().loaded).toBe(true);
    expect(useCity.getState().loading).toBe(false);
    expect(useCity.getState().error).toBeNull();
    expect(useCity.getState().city?.places).toHaveLength(10);
    expect(useGame.getState().library).toEqual({ places: 10, characters: 0 });
    expect(await platform.city.read()).toBeNull();
    expect(await platform.places.listIds()).toEqual([]);

    const first = useCity.getState().city;
    await useCity.getState().load();
    expect(useCity.getState().city).toBe(first);
  });

  it('saves Data/city.json + Data/Places/<id>/place.json, updates the places count, and reads them back', async () => {
    await useCity.getState().load();
    const base = useCity.getState().city!;
    const record = buildCityRecord(base, draftsFromCity(base).slice(0, 3), 1234);

    const saved = await useCity.getState().save(record);
    expect(saved.places).toHaveLength(3);
    expect(useCity.getState().city).toEqual(saved);
    expect(useGame.getState().library.places).toBe(3);

    const cityFile = JSON.parse((await platform.city.read())!) as Record<string, unknown>;
    expect(cityFile).toMatchObject({ cityName: 'St. Clair Falls', updatedAt: 1234 });
    expect(cityFile).not.toHaveProperty('places');

    const placeIds = await platform.places.listIds();
    expect(placeIds.sort()).toEqual(['falls_view_diner', 'granite_and_pour', 'st_clair_athenaeum']);
    const corner = JSON.parse((await platform.places.readJson('granite_and_pour'))!) as Record<
      string,
      unknown
    >;
    expect(corner).toMatchObject({ id: 'granite_and_pour', name: 'Granite & Pour' });

    // A fresh visit (store reset) reads the saved files back in their saved order.
    useCity.setState({ city: null, loaded: false, loading: false, error: null });
    await useCity.getState().load();
    expect(useCity.getState().city?.places.map((place) => place.id)).toEqual([
      'granite_and_pour',
      'falls_view_diner',
      'st_clair_athenaeum',
    ]);
    expect(useCity.getState().city?.updatedAt).toBe(1234);
    expect(useGame.getState().library.places).toBe(3);
  });

  it('writes pending place background images through save and loads them back', async () => {
    await useCity.getState().load();
    const base = useCity.getState().city!;
    const drafts = draftsFromCity(base);
    const pending = createPendingPlaceImage(
      {
        name: 'window.png',
        type: 'image/png',
        blob: new Blob(['window-bytes'], { type: 'image/png' }),
      },
      'morning',
    );
    drafts[0] = {
      ...drafts[0]!,
      images: [{ key: 'pending_1', time: 'morning', name: pending.name, pending }],
    };
    const record = buildCityRecord(base, drafts, 99);
    const saved = await useCity
      .getState()
      .save(record, [{ placeId: 'granite_and_pour', file: pending.file, blob: pending.blob }]);
    expect(saved.places[0]!.images).toMatchObject([
      { time: 'morning', file: 'morning.png', name: 'window.png' },
    ]);
    expect(await platform.places.listImages('granite_and_pour')).toEqual(['morning.png']);
    expect(await (await platform.places.readImage('granite_and_pour', 'morning.png'))!.text()).toBe(
      'window-bytes',
    );

    // A fresh visit reads the image metadata back from the place folder.
    useCity.setState({ city: null, loaded: false, loading: false, error: null });
    await useCity.getState().load();
    expect(useCity.getState().city?.places[0]?.images).toEqual(saved.places[0]!.images);
    URL.revokeObjectURL(pending.previewUrl);
  });

  it('falls back to the built-in city and surfaces an error when loading fails', async () => {
    vi.spyOn(platform.city, 'read').mockRejectedValueOnce(new Error('storage blocked'));

    await useCity.getState().load();

    expect(useCity.getState().loaded).toBe(true);
    expect(useCity.getState().error).toBe(
      'Could not read the saved city library; showing the built-in starter city.',
    );
    expect(useCity.getState().city?.cityName).toBe('St. Clair Falls');
    expect(useCity.getState().city?.places).toHaveLength(10);
    expect(useGame.getState().library.places).toBe(10);
  });

  it('leaves the store and library count unchanged when saving fails', async () => {
    await useCity.getState().load();
    const before = useCity.getState().city;
    vi.spyOn(platform.city, 'write').mockRejectedValueOnce(new Error('disk full'));

    await expect(
      useCity
        .getState()
        .save(
          buildCityRecord(before ?? createDefaultCity(1), draftsFromCity(before!).slice(0, 2), 9),
        ),
    ).rejects.toThrow('disk full');

    expect(useCity.getState().city).toBe(before);
    expect(useGame.getState().library.places).toBe(10);
    expect(await platform.city.read()).toBeNull();
    expect(await platform.places.listIds()).toEqual([]);
  });
});
