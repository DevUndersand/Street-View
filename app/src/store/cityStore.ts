import { create } from 'zustand';
import { platform } from '@/platform';
import { normalizeCityRecord, type CityRecord } from '@/city/city';
import { loadCityRecord, saveCityRecord, type PendingPlaceImageWrite } from '@/city/cityRepo';
import { useGame } from './gameStore';

export interface CityState {
  /** Saved authored city (in-memory place drafts live in the City screen). */
  city: CityRecord | null;
  loaded: boolean;
  loading: boolean;
  error: string | null;
  /** Load the city record once and sync the Main Menu's places count. */
  load: () => Promise<void>;
  /** Persist a complete record, update the store + library count, return the saved record. */
  save: (city: CityRecord, pendingImages?: PendingPlaceImageWrite[]) => Promise<CityRecord>;
  setCity: (city: CityRecord) => void;
}

let inflight: Promise<void> | null = null;

function syncLibraryCount(city: CityRecord): void {
  const game = useGame.getState();
  game.setLibrary({ ...game.library, places: city.places.length });
}

export const useCity = create<CityState>((set, get) => {
  const apply = (city: CityRecord) => {
    set({ city, loaded: true, loading: false, error: null });
    syncLibraryCount(city);
  };

  return {
    city: null,
    loaded: false,
    loading: false,
    error: null,

    load: () => {
      if (get().loaded) return Promise.resolve();
      if (inflight) return inflight;
      set({ loading: true, error: null });
      inflight = loadCityRecord(platform.city, platform.places)
        .then((city) => apply(city))
        .catch(() => {
          // Keep the editor usable with the built-in city, but surface the read failure.
          const fallback = normalizeCityRecord(null);
          set({
            city: fallback,
            loaded: true,
            loading: false,
            error: 'Could not read the saved city library; showing the built-in starter city.',
          });
          syncLibraryCount(fallback);
        })
        .finally(() => {
          inflight = null;
        });
      return inflight;
    },

    save: async (city, pendingImages = []) => {
      const normalized = normalizeCityRecord(city);
      await saveCityRecord(platform.city, platform.places, normalized, pendingImages);
      apply(normalized);
      return normalized;
    },

    setCity: (city) => apply(city),
  };
});
