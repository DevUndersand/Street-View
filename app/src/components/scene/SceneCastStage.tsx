import { useEffect, useState } from 'react';
import type {
  CharacterImage,
  CharacterOutfit,
  CharacterRenderHeight,
  MoodId,
} from '@/characters/bible';
import {
  characterOutfits,
  defaultOutfitId,
  imageOutfitId,
  normalizeRenderHeight,
  parseCharacterJson,
  renderHeightTransform,
  resolveOutfitId,
} from '@/characters/bible';
import { castOutfitId } from '@/characters/outfitState';
import { useCharacterPlaceholderUrl } from '@/components/characters/CharacterImages';
import { initialsOf } from '@/components/home/hubFormat';
import { resolveCityTag } from '@/city/cityTag';
import { platform } from '@/platform';
import { displayCastName, UNKNOWN_CAST_NAME } from '@/wizard/setup';
import type { GameSave } from '@/repositories/saveRepo';
import { useUI } from '@/store/uiStore';
import type { ActiveScene } from '@/scene/activeScene';
import type { SceneStartMessage } from '@/scene/startSceneResponse';
import { avatarStyle } from '@/ui/avatarStyle';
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

/**
 * Most recent NPC (`cast:...`) who spoke up to the currently shown message.
 * Narrator and protagonist lines keep the previous NPC highlighted until
 * another NPC speaks.
 */
export function activeNpcSpeakerAt(
  messages: readonly SceneStartMessage[],
  index: number,
): string | null {
  const last = Math.min(index, messages.length - 1);
  for (let i = last; i >= 0; i -= 1) {
    const speaker = messages[i]?.speaker;
    if (speaker && speaker.startsWith('cast:')) return speaker;
  }
  return null;
}

function pickFromMoodImages(
  moodImages: readonly CharacterImage[],
  mood: MoodId,
): CharacterImage | undefined {
  return (
    moodImages.find((image) => image.mood === mood) ??
    moodImages.find((image) => image.mood === 'neutral') ??
    moodImages[0]
  );
}

/** Pick the worn outfit's sprite for a mood, falling back to it/neutral then the default outfit. */
function pickMoodImage(
  images: readonly CharacterImage[],
  outfits: readonly CharacterOutfit[],
  selectedOutfitId: string | null | undefined,
  mood: MoodId,
): CharacterImage | undefined {
  const moodImages = images.filter((image) => image.kind === 'mood');
  if (moodImages.length === 0) return undefined;
  const outfitId = resolveOutfitId(outfits, selectedOutfitId);
  const defaultId = defaultOutfitId(outfits);
  const inOutfit = moodImages.filter((image) => imageOutfitId(image, outfits) === outfitId);
  const inDefault =
    outfitId === defaultId
      ? inOutfit
      : moodImages.filter((image) => imageOutfitId(image, outfits) === defaultId);
  return (
    pickFromMoodImages(inOutfit, mood) ??
    pickFromMoodImages(inDefault, mood) ??
    pickFromMoodImages(moodImages, mood)
  );
}

function portraitFallbackStyle(accentColor: string): { background: string; color: string } {
  const style = avatarStyle(accentColor);
  return { background: String(style.background ?? ''), color: String(style.color ?? '') };
}

interface SceneCastActorProps {
  castId: string;
  castName: string;
  accentColor: string;
  imageUrl: string | null;
  placeholderUrl: string | null;
  renderHeight: CharacterRenderHeight;
  mood: MoodId;
  outfitId: string;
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
  outfitId,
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
      data-outfit={outfitId}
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
          {name === UNKNOWN_CAST_NAME ? '?' : initialsOf(name)}
        </span>
      )}
    </div>
  );
}

interface SceneCastStageProps {
  scene: ActiveScene;
  cityName: string;
  messageIndex: number;
  /** Active run save; its snapshot cast holds each character's worn outfit. */
  save?: GameSave | null;
}

/**
 * Present-cast sprite stage over the scene backdrop. Loads each character's
 * mood image metadata from the character library and shows the sprite matching
 * their current mood, highlighting whoever is speaking on the active line.
 */
interface LoadedCastRecord {
  outfits: CharacterOutfit[];
  images: CharacterImage[];
  /** Preloaded object URLs keyed by image file, so mood changes never flicker the fallback. */
  imageUrls: Record<string, string>;
  renderHeight: CharacterRenderHeight;
}

export function SceneCastStage({ scene, cityName, messageIndex, save }: SceneCastStageProps) {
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
          const outfits = record ? characterOutfits(record) : [];
          const images = record?.images ?? [];
          const imageUrls: Record<string, string> = {};
          // Preload every mood sprite for the cast member up front; switching
          // expressions (or outfits) then swaps straight to an already-resolved URL.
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
              outfits,
              images,
              imageUrls,
              renderHeight: normalizeRenderHeight(record?.renderHeight),
            },
          ] as const;
        } catch {
          return [
            id,
            {
              outfits: [],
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
  const activeNpcSpeaker = activeNpcSpeakerAt(scene.messages, messageIndex);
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
        const outfits = loaded?.outfits ?? [];
        const outfitId = resolveOutfitId(outfits, castOutfitId(save, rawId));
        const image = pickMoodImage(loaded?.images ?? [], outfits, outfitId, mood);
        const imageUrl = image ? (loaded?.imageUrls[image.file] ?? null) : null;
        return (
          <SceneCastActor
            key={cast.id}
            castId={rawId}
            castName={displayCastName(cast)}
            accentColor={cast.accentColor}
            imageUrl={imageUrl}
            placeholderUrl={placeholderUrl}
            renderHeight={loaded?.renderHeight ?? normalizeRenderHeight(undefined)}
            mood={mood}
            outfitId={outfitId}
            speaking={activeNpcSpeaker === cast.id}
            cityName={cityName}
          />
        );
      })}
    </div>
  );
}
