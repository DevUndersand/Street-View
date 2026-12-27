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

async function readCharacterIconBlob(characterId: string): Promise<Blob | null> {
  try {
    const text = await platform.characters.readJson(characterId);
    const record = text ? parseCharacterJson(characterId, text) : null;
    const icon = record?.images.find((image) => image.kind === 'icon');
    if (!icon) return null;
    return await platform.characters.readImage(characterId, icon.file);
  } catch {
    return null;
  }
}

/** Load a character's square avatar icon URL from its library folder (or null). */
export function useCharacterIconUrl(characterId: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setUrl(null);
    if (!characterId) return;
    void readCharacterIconBlob(characterId).then((blob) => {
      if (cancelled || !blob) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [characterId]);

  return url;
}

/** Load square avatar icon URLs for several characters at once, keyed by character id. */
export function useCastIconUrls(characterIds: readonly string[]): Record<string, string> {
  const [urlsById, setUrlsById] = useState<Record<string, string>>({});
  const key = characterIds.join('\u0000');

  useEffect(() => {
    let cancelled = false;
    const created: string[] = [];
    const ids = Array.from(new Set(characterIds.filter(Boolean)));
    if (ids.length === 0) {
      setUrlsById({});
      return;
    }
    void Promise.all(
      ids.map(async (id) => {
        const blob = await readCharacterIconBlob(id);
        if (!blob) return null;
        const url = URL.createObjectURL(blob);
        created.push(url);
        return [id, url] as const;
      }),
    ).then((entries) => {
      if (cancelled) {
        for (const url of created) URL.revokeObjectURL(url);
        return;
      }
      const next: Record<string, string> = {};
      for (const entry of entries) {
        if (entry) next[entry[0]] = entry[1];
      }
      setUrlsById(next);
    });
    return () => {
      cancelled = true;
      for (const url of created) URL.revokeObjectURL(url);
    };
    // `key` tracks identity/order of characterIds without depending on array identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return urlsById;
}
