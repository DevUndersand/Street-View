import { useEffect, useState } from 'react';
import { characterOutfits, parseCharacterJson, type CharacterOutfit } from '@/characters/bible';
import { platform } from '@/platform';

async function readCharacterOutfits(characterId: string): Promise<CharacterOutfit[]> {
  try {
    const text = await platform.characters.readJson(characterId);
    const record = text ? parseCharacterJson(characterId, text) : null;
    return record ? characterOutfits(record) : [];
  } catch {
    return [];
  }
}

/** Load the outfit list of one character from its library folder. */
export function useCharacterOutfits(
  characterId: string | null | undefined,
): CharacterOutfit[] | null {
  const [outfits, setOutfits] = useState<CharacterOutfit[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setOutfits(null);
    if (!characterId) return;
    void readCharacterOutfits(characterId).then((loaded) => {
      if (!cancelled) setOutfits(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [characterId]);

  return outfits;
}

/** Load outfit lists for several characters at once, keyed by character id. */
export function useCastOutfits(characterIds: readonly string[]): Record<string, CharacterOutfit[]> {
  const [outfitsById, setOutfitsById] = useState<Record<string, CharacterOutfit[]>>({});
  const key = characterIds.join('\u0000');

  useEffect(() => {
    let cancelled = false;
    const ids = characterIds.filter(Boolean);
    if (ids.length === 0) {
      setOutfitsById({});
      return;
    }
    void Promise.all(ids.map(async (id) => [id, await readCharacterOutfits(id)] as const)).then(
      (entries) => {
        if (!cancelled) setOutfitsById(Object.fromEntries(entries));
      },
    );
    return () => {
      cancelled = true;
    };
    // `key` tracks identity/order of characterIds without depending on array identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return outfitsById;
}
