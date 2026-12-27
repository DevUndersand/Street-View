import type {
  CharacterBible,
  CharacterImage,
  CharacterOutfit,
  CharacterRecord,
  CharacterRenderHeight,
  MoodId,
} from '@/characters/bible';

export interface SpriteGenerationRequest {
  baseUrl: string;
  characterId: string;
  appearanceTags: string;
  outfitId: string;
  outfitName: string;
  outfitTags: string;
  poseId: string;
  seed: number | null;
}

export interface SpriteGenerationJob {
  id: string;
  entryKey: string;
  characterName: string;
  outfitId: string;
  outfitName: string;
  poseId: string;
  status: 'running' | 'done' | 'error';
  seed: number | null;
  error: string | null;
}

/**
 * One image slot: a mood sprite for a specific outfit (one per mood per outfit)
 * or the character's home background.
 */
export type ImageSlot =
  | { kind: 'mood'; mood: MoodId; outfitId: string }
  | { kind: 'home' }
  | { kind: 'icon' };

export interface PendingImageData {
  blob: Blob;
  name: string;
  mime: string;
  /** Object URL for previewing the not-yet-saved blob. */
  previewUrl: string;
}

/** One image in the editor's draft (already in the folder, or pending upload). */
export interface DraftImage {
  key: string;
  kind: 'mood' | 'home' | 'icon';
  /** Which mood this sprite is for (mood images only). */
  mood?: MoodId;
  /** Which outfit this sprite belongs to (mood images only; omitted = default). */
  outfitId?: string;
  name: string;
  existing?: CharacterImage;
  pending?: PendingImageData;
}

/** One character open in the editor: a saved record (or new draft) plus its working copy. */
export interface EditorEntry {
  /** Local selection key: stable while editing the id (`new_<n>` for a draft). */
  key: string;
  /** Folder id (characters/<id>/) once saved; null for a new draft. */
  id: string | null;
  /** Manually editable id (folder name); blank on a new draft auto-generates from name. */
  draftId: string;
  isNew: boolean;
  saved: CharacterRecord | null;
  draft: CharacterBible;
  /** Saved booru-style appearance tags used across sprite generation. */
  appearanceTags: string;
  /** Consistent sprite-generation seed reused across every outfit (null = unset). */
  spriteSeed: number | null;
  /** Pose preset id used for sprite generation (null = unset). */
  spritePoseId: string | null;
  outfits: CharacterOutfit[];
  images: DraftImage[];
  /** Working copy of the scene render-height adjustment (percent, ±20%). */
  renderHeight: CharacterRenderHeight;
  showErrors: boolean;
}
