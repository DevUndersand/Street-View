/**
 * Per-save outfit choices. Each run keeps its own currently-worn outfit per
 * cast member inside the save's snapshot cast; the wardrobe itself lives in
 * the character library folder.
 */
import type { GameSave } from '@/repositories/saveRepo';

/** Currently selected outfit id for a cast member (undefined = default outfit). */
export function castOutfitId(
  save: GameSave | null | undefined,
  characterId: string,
): string | undefined {
  return save?.snapshot.cast[characterId]?.outfitId;
}

/** Return a save with one cast member's worn outfit changed (no-op when already wearing it). */
export function withCastOutfit(save: GameSave, characterId: string, outfitId: string): GameSave {
  const member = save.snapshot.cast[characterId];
  if (!member || member.outfitId === outfitId) return save;
  return {
    ...save,
    snapshot: {
      ...save.snapshot,
      cast: {
        ...save.snapshot.cast,
        [characterId]: { ...member, outfitId },
      },
    },
  };
}
