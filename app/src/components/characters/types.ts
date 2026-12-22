import type {
  CharacterBible,
  CharacterImage,
  CharacterRecord,
  CharacterRenderHeight,
  MoodId,
} from '@/characters/bible';

/** One image slot: a mood sprite (one per mood) or the character's home background. */
export type ImageSlot = { kind: 'mood'; mood: MoodId } | { kind: 'home' };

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
  kind: 'mood' | 'home';
  /** Which mood this sprite is for (mood images only). */
  mood?: MoodId;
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
  images: DraftImage[];
  /** Working copy of the scene render-height adjustment (percent, ±20%). */
  renderHeight: CharacterRenderHeight;
  showErrors: boolean;
}
