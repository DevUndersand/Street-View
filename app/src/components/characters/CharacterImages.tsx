import { useEffect, useState } from 'react';
import { platform } from '@/platform';
import { DEFAULT_OUTFIT_ID } from '@/characters/bible';
import { readCharacterImageBlob } from '@/characters/characterRepo';
import { findCharacterPlaceholderPath } from '@/city/placeholders';
import { contrastRatio } from '@/ui/theme';
import type { EditorEntry } from './types';
import styles from './CharactersScreen.module.css';

/** Resolve an image file from a character's images/ folder into an object URL. */
export function useCharacterImageUrl(
  characterId: string | null,
  file: string | null,
): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    setUrl(null);
    if (!characterId || !file) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    readCharacterImageBlob(platform.characters, characterId, file)
      .then((blob) => {
        if (cancelled || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        /* missing image — show the placeholder */
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [characterId, file]);

  return url;
}

/**
 * Resolve the global character image placeholder (Settings → Placeholders)
 * into an object URL, or null when none has been uploaded.
 */
export function useCharacterPlaceholderUrl(): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    void (async () => {
      try {
        const paths = await platform.places.listPlaceholderImages();
        const path = findCharacterPlaceholderPath(paths);
        if (!path) return;
        const blob = await platform.places.readPlaceholderImage(path);
        if (cancelled || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch {
        /* missing placeholder — callers keep their initials fallback */
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, []);

  return url;
}

interface CharacterImageProps {
  characterId: string | null;
  file: string | null;
  alt?: string;
  className?: string;
}

/** An image stored inside a saved character's folder (loaded asynchronously). */
export function CharacterImage({ characterId, file, alt = '', className }: CharacterImageProps) {
  const url = useCharacterImageUrl(characterId, file);
  if (!url) {
    return <span className={`${styles.imagePending} ${className ?? ''}`} aria-hidden="true" />;
  }
  return <img src={url} alt={alt} className={className} />;
}

/** List avatar: the character's square icon if set, else the neutral mood sprite, else a coloured initial. */
export function CharacterAvatar({
  entry,
}: {
  entry: Pick<EditorEntry, 'id' | 'draft' | 'images'>;
}) {
  const icon = entry.images.find((image) => image.kind === 'icon');
  const defaultOutfitImages = entry.images.filter(
    (image) => image.kind === 'mood' && (image.outfitId ?? DEFAULT_OUTFIT_ID) === DEFAULT_OUTFIT_ID,
  );
  const portrait =
    icon ??
    defaultOutfitImages.find((image) => image.mood === 'neutral') ??
    defaultOutfitImages[0] ??
    entry.images.find((image) => image.kind === 'mood' && image.mood === 'neutral') ??
    entry.images.find((image) => image.kind === 'mood');
  if (portrait?.pending) {
    return (
      <span className={styles.avatar}>
        <img src={portrait.pending.previewUrl} alt="" />
      </span>
    );
  }
  if (portrait?.existing && entry.id) {
    return (
      <span className={styles.avatar}>
        <CharacterImage characterId={entry.id} file={portrait.existing.file} />
      </span>
    );
  }
  const initial = (entry.draft.name.trim()[0] ?? '?').toUpperCase();
  const background = entry.draft.accentColor || '#38bdf8';
  const foreground =
    contrastRatio(background, '#07111e') >= contrastRatio(background, '#ffffff')
      ? '#07111e'
      : '#ffffff';
  return (
    <span className={styles.avatar} style={{ background, color: foreground }} aria-hidden="true">
      <span className={styles.avatarInitial}>{initial}</span>
    </span>
  );
}
