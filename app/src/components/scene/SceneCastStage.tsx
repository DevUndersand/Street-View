import { useEffect, useState } from 'react';
import type { CharacterImage, CharacterRenderHeight, MoodId } from '@/characters/bible';
import {
  normalizeRenderHeight,
  parseCharacterJson,
  renderHeightTransform,
} from '@/characters/bible';
import { useCharacterPlaceholderUrl } from '@/components/characters/CharacterImages';
import { initialsOf } from '@/components/home/hubFormat';
import { resolveCityTag } from '@/city/cityTag';
import { platform } from '@/platform';
import { useUI } from '@/store/uiStore';
import type { ActiveScene } from '@/scene/activeScene';
import type { SceneStartMessage } from '@/scene/startSceneResponse';
import { mix, normalizeHex, relativeLuminance } from '@/ui/theme';
import styles from './SceneCastStage.module.css';

function rawCastId(id: string): string {
  return id.startsWith('cast:') ? id.slice('cast:'.length) : id;
}

/** Latest mood spoken by this cast member up to the currently shown message. */
export function castMoodAt(
  messages: readonly SceneStartMessage[],
  index: number,
  castId: string,
): MoodId {
  const last = Math.min(index, messages.length - 1);
  for (let i = last; i >= 0; i -= 1) {
    const message = messages[i];
    if (message && message.speaker === castId && message.mood !== null) return message.mood;
  }
  return 'neutral';
}

function pickMoodImage(
  images: readonly CharacterImage[],
  mood: MoodId,
): CharacterImage | undefined {
  const moodImages = images.filter((image) => image.kind === 'mood');
  return (
    moodImages.find((image) => image.mood === mood) ??
    moodImages.find((image) => image.mood === 'neutral') ??
    moodImages[0]
  );
}

function portraitFallbackStyle(accentColor: string): { background: string; color: string } {
  const base = normalizeHex(accentColor) ?? '#e0a066';
  return {
    background: `linear-gradient(155deg, ${mix(base, '#ffffff', 0.18)}, ${mix(base, '#000000', 0.3)})`,
    color: relativeLuminance(base) > 0.46 ? '#0d1217' : '#f7efe4',
  };
}

interface SceneCastActorProps {
  castId: string;
  castName: string;
  accentColor: string;
  imageUrl: string | null;
  placeholderUrl: string | null;
  renderHeight: CharacterRenderHeight;
  mood: MoodId;
  speaking: boolean;
  cityName: string;
}

function SceneCastActor({
  castId,
  castName,
  accentColor,
  imageUrl,
  placeholderUrl,
  renderHeight,
  mood,
  speaking,
  cityName,
}: SceneCastActorProps) {
  const name = resolveCityTag(castName, cityName);
  const moodUrl = imageUrl;
  const url = moodUrl ?? placeholderUrl;
  const usingPlaceholder = moodUrl === null && placeholderUrl !== null;
  return (
    <div
      className={`${styles.actor} ${speaking ? styles.actorSpeaking : ''}`}
      data-speaker={`cast:${castId}`}
      data-mood={mood}
      data-speaking={speaking ? 'true' : 'false'}
    >
      {url ? (
        <img
          className={styles.portrait}
          src={url}
          alt={name}
          draggable={false}
          data-placeholder={usingPlaceholder ? 'true' : undefined}
          style={{ transform: renderHeightTransform(renderHeight) }}
        />
      ) : (
        <span
          className={styles.portraitFallback}
          style={{
            ...portraitFallbackStyle(accentColor),
            transform: renderHeightTransform(renderHeight),
          }}
          role="img"
          aria-label={name}
        >
          {initialsOf(name)}
        </span>
      )}
    </div>
  );
}

interface SceneCastStageProps {
  scene: ActiveScene;
  cityName: string;
  messageIndex: number;
}

/**
 * Present-cast sprite stage over the scene backdrop. Loads each character's
 * mood image metadata from the character library and shows the sprite matching
 * their current mood, highlighting whoever is speaking on the active line.
 */
interface LoadedCastRecord {
  images: CharacterImage[];
  /** Preloaded object URLs keyed by image file, so mood changes never flicker the fallback. */
  imageUrls: Record<string, string>;
  renderHeight: CharacterRenderHeight;
}

export function SceneCastStage({ scene, cityName, messageIndex }: SceneCastStageProps) {
  const [recordsById, setRecordsById] = useState<Record<string, LoadedCastRecord>>({});
  const placeholderUrl = useCharacterPlaceholderUrl();
  const showStageBorder = useUI((state) => state.uiSettings.showSceneStageBorder);
  const presentCast = scene.presentCast;

  useEffect(() => {
    let cancelled = false;
    const ids = presentCast.map((cast) => rawCastId(cast.id));
    if (ids.length === 0) {
      setRecordsById({});
      return;
    }
    const createdUrls: string[] = [];
    void Promise.all(
      ids.map(async (id) => {
        try {
          const text = await platform.characters.readJson(id);
          const record = text ? parseCharacterJson(id, text) : null;
          const images = record?.images ?? [];
          const imageUrls: Record<string, string> = {};
          // Preload every mood sprite for the cast member up front; switching
          // expressions then swaps straight to an already-resolved URL.
          await Promise.all(
            images
              .filter((image) => image.kind === 'mood')
              .map(async (image) => {
                try {
                  const blob = await platform.characters.readImage(id, image.file);
                  if (cancelled || !blob) return;
                  const url = URL.createObjectURL(blob);
                  createdUrls.push(url);
                  imageUrls[image.file] = url;
                } catch {
                  /* missing mood image — fall back to neutral/placeholder */
                }
              }),
          );
          return [
            id,
            {
              images,
              imageUrls,
              renderHeight: normalizeRenderHeight(record?.renderHeight),
            },
          ] as const;
        } catch {
          return [
            id,
            {
              images: [],
              imageUrls: {},
              renderHeight: normalizeRenderHeight(undefined),
            },
          ] as const;
        }
      }),
    ).then((entries) => {
      if (!cancelled) setRecordsById(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
      for (const url of createdUrls) URL.revokeObjectURL(url);
    };
  }, [presentCast]);

  if (presentCast.length === 0) return null;
  const current = scene.messages[Math.min(messageIndex, scene.messages.length - 1)];
  const visibleIds = new Set<string>(current?.visible ?? []);
  const visibleCast = presentCast.filter((cast) => visibleIds.has(cast.id));

  if (visibleCast.length === 0) return null;

  return (
    <div
      className={`${styles.stage} ${visibleCast.length > 1 ? styles.stageMulti : ''} ${
        showStageBorder ? styles.stageBorder : ''
      }`}
      role="group"
      aria-label="Present cast"
      data-stage-border={showStageBorder ? 'true' : undefined}
    >
      {visibleCast.map((cast) => {
        const rawId = rawCastId(cast.id);
        const mood = castMoodAt(scene.messages, messageIndex, cast.id);
        const loaded = recordsById[rawId];
        const image = pickMoodImage(loaded?.images ?? [], mood);
        const imageUrl = image ? (loaded?.imageUrls[image.file] ?? null) : null;
        return (
          <SceneCastActor
            key={cast.id}
            castId={rawId}
            castName={cast.name}
            accentColor={cast.accentColor}
            imageUrl={imageUrl}
            placeholderUrl={placeholderUrl}
            renderHeight={loaded?.renderHeight ?? normalizeRenderHeight(undefined)}
            mood={mood}
            speaking={current?.speaker === cast.id}
            cityName={cityName}
          />
        );
      })}
    </div>
  );
}
