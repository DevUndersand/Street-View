import { create } from 'zustand';
import { platform } from '@/platform';
import { loadCharacterLibrary, sortCharacters } from '@/characters/characterRepo';
import type { CharacterRecord } from '@/characters/bible';
import { useGame } from './gameStore';

export interface CharactersState {
  /** Saved characters (in-memory drafts live in the Characters screen). */
  records: CharacterRecord[];
  loaded: boolean;
  loading: boolean;
  error: string | null;
  /** Load the library from the character folders once (safe to call repeatedly). */
  load: () => Promise<void>;
  setRecords: (records: CharacterRecord[]) => void;
  upsert: (record: CharacterRecord) => void;
  remove: (id: string) => void;
}

let inflight: Promise<void> | null = null;

function syncLibraryCount(records: CharacterRecord[]): void {
  const game = useGame.getState();
  game.setLibrary({ ...game.library, characters: records.length });
}

export const useCharacters = create<CharactersState>((set, get) => {
  const apply = (records: CharacterRecord[]) => {
    const sorted = sortCharacters(records);
    set({ records: sorted, loaded: true, loading: false, error: null });
    syncLibraryCount(sorted);
  };

  return {
    records: [],
    loaded: false,
    loading: false,
    error: null,

    load: () => {
      if (get().loaded) return Promise.resolve();
      if (inflight) return inflight;
      set({ loading: true, error: null });
      inflight = loadCharacterLibrary(platform.characters)
        .then((records) => apply(records))
        .catch(() => {
          set({ loading: false, loaded: true, error: 'Could not read the character library.' });
        })
        .finally(() => {
          inflight = null;
        });
      return inflight;
    },

    setRecords: (records) => apply(records),
    upsert: (record) => apply([...get().records.filter((item) => item.id !== record.id), record]),
    remove: (id) => apply(get().records.filter((item) => item.id !== id)),
  };
});
