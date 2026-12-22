import { create } from 'zustand';

/** Library counts shown on the Main Menu rail. */
export interface LibraryStats {
  places: number;
  characters: number;
}

/** One present-cast chip on a save card. */
export interface SaveCardCast {
  name: string;
  mood: string;
  affinity: number;
  attraction: number;
}

/** View-model for a save card on the Main Menu and Load Game screens. */
export interface SaveCardData {
  id: string;
  title: string;
  protagonist: string;
  place: string;
  cash: number;
  excerpt: string;
  cast: SaveCardCast[];
  /** Newest save overall. */
  latest?: boolean;
  /** The run has reached an ending. */
  ended?: boolean;
  /** Save was made while a choice was pending. */
  midChoice?: boolean;
  /** Epoch milliseconds. */
  updatedAt: number;
}

export interface GameState {
  library: LibraryStats;
  recentSaves: SaveCardData[];
  activeSaveId: string | null;
  setLibrary: (library: LibraryStats) => void;
  setRecentSaves: (saves: SaveCardData[]) => void;
  setActiveSaveId: (id: string | null) => void;
}

export const useGame = create<GameState>((set) => ({
  library: { places: 0, characters: 0 },
  recentSaves: [],
  activeSaveId: null,
  setLibrary: (library) => set({ library }),
  setRecentSaves: (recentSaves) => set({ recentSaves }),
  setActiveSaveId: (activeSaveId) => set({ activeSaveId }),
}));
