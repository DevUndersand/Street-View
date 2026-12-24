/** Shared ComfyUI setup / connection types (used by the Vite plugin and the web app). */
import type { MoodId } from '@/characters/bible';
import type { TimeOfDayId } from '@/city/timeOfDay';

export type ComfyTaskPhase = 'idle' | 'queued' | 'downloading' | 'extracting' | 'done' | 'error';

export interface ComfyTaskState {
  phase: ComfyTaskPhase;
  message: string;
  bytesDone: number;
  /** Total bytes when the server reports Content-Length; null when unknown. */
  bytesTotal: number | null;
  error: string | null;
  updatedAt: number;
}

export interface ComfyModelConfig {
  id: string;
  label: string;
  /** Subfolder under ComfyUI/models (e.g. checkpoints, ultralytics/bbox). */
  directory: string;
  filename: string;
  /** Direct file URL for automatic download. Omit for manual resources. */
  url?: string;
  /** Download page link for resources that cannot be fetched automatically. */
  sourceUrl?: string;
  /** Short instruction shown for manual resources. */
  note?: string;
}

export interface ComfyModelStatus {
  id: string;
  label: string;
  directory: string;
  filename: string;
  url?: string;
  downloadable: boolean;
  sourceUrl: string | null;
  note: string | null;
  installed: boolean;
  sizeBytes: number | null;
  task: ComfyTaskState | null;
}

export interface ComfyCustomNodeConfig {
  id: string;
  label: string;
  /** Folder name under ComfyUI/custom_nodes. */
  folder: string;
  /** Git repository URL used for automatic installation. */
  repo?: string;
  /** Project page link shown in the UI. */
  sourceUrl?: string;
  note?: string;
}

export interface ComfyCustomNodeStatus {
  id: string;
  label: string;
  folder: string;
  repo: string | null;
  sourceUrl: string | null;
  note: string | null;
  installed: boolean;
  task: ComfyTaskState | null;
}

export interface ComfyPosePreset {
  id: string;
  name: string;
  /** Pose tags matching the skeleton image (e.g. own_hands_together). */
  tag: string;
  imageFile: string;
  imageMime: string;
  addedAt: number;
}

export interface ComfyPoseImageInput {
  name: string;
  mime: string;
  /** data:image/...;base64,... payload. */
  dataUrl: string;
}

export interface ComfyPoseSaveInput {
  id?: string;
  name: string;
  tag: string;
  image?: ComfyPoseImageInput;
}

export type ComfyFolderTarget =
  | { kind: 'model'; id: string }
  | { kind: 'customNode'; id: string }
  | { kind: 'models' }
  | { kind: 'customNodes' }
  | { kind: 'poses' };

export interface ComfySpriteGenerationInput {
  /** ComfyUI base URL to use (defaults to the server config when omitted). */
  baseUrl?: string;
  characterId: string;
  appearanceTags: string;
  outfitId: string;
  outfitName: string;
  outfitTags: string;
  poseId: string;
  /** Optional fixed seed; a random seed is chosen when omitted. */
  seed?: number;
}

export interface ComfyGenerationJobSummary {
  id: string;
  phase: 'running' | 'done' | 'error';
  message: string;
  error: string | null;
  outputs: string[];
  seed: number;
}

export interface ComfySpriteGenerationResult {
  seed: number;
  sprites: Record<MoodId, Blob>;
}

export interface ComfyPlaceBackgroundGenerationInput {
  /** ComfyUI base URL to use (defaults to the server config when omitted). */
  baseUrl?: string;
  /** Place id used for output folder naming. */
  placeId: string;
  /** Shared scenery/architecture/props tags for all three time slots. */
  environmentTags: string;
  /** Optional style LoRA strength (0.0 to 1.0; defaults to 0.2). */
  loraStrength?: number;
  /** Optional fixed seed; a random seed is chosen when omitted. */
  seed?: number;
}

export interface ComfyPlaceBackgroundGenerationResult {
  seed: number;
  backgrounds: Record<TimeOfDayId, Blob>;
}

export interface ComfyUiStatus {
  baseUrl: string;
  connected: boolean;
  connectionError: string | null;
  serverVersion: string | null;
  installed: boolean;
  /** Install folder relative to the app root (e.g. Data/ComfyUI). */
  installDir: string;
  /** Launcher path relative to the app root, or null when not installed. */
  launcher: string | null;
  installTask: ComfyTaskState | null;
  models: ComfyModelStatus[];
  modelsTask: ComfyTaskState | null;
  customNodes: ComfyCustomNodeStatus[];
  customNodesTask: ComfyTaskState | null;
  updatedAt: number;
}

export interface ComfyUiAdapter {
  /** Get setup status, probing ComfyUI connectivity at the given (or saved) URL. */
  status(baseUrl?: string): Promise<ComfyUiStatus>;
  /** Start downloading/extracting the portable ComfyUI install. */
  install(): Promise<ComfyUiStatus>;
  /** Launch the installed portable ComfyUI. */
  launch(): Promise<ComfyUiStatus>;
  /** Start downloading the downloadable required models (all or selected ids). */
  downloadModels(ids?: string[]): Promise<ComfyUiStatus>;
  /** Start git-cloning/installing the configured custom node packs. */
  installCustomNodes(ids?: string[]): Promise<ComfyUiStatus>;
  /** Open/ensure the destination folder for a model or custom node. */
  openFolder(target: ComfyFolderTarget): Promise<{ ok: true; path: string }>;
  /** Configured pose presets (skeleton image + pose tags). */
  listPoses(): Promise<ComfyPosePreset[]>;
  /** Create or update a pose preset, optionally replacing its skeleton image. */
  savePose(input: ComfyPoseSaveInput): Promise<ComfyPosePreset[]>;
  deletePose(id: string): Promise<ComfyPosePreset[]>;
  /** Read a pose's skeleton image as a Blob for previews. */
  readPoseImage(id: string): Promise<Blob>;
  /** Run the sprite workflow and return all seven generated mood sprites. */
  generateSprites(input: ComfySpriteGenerationInput): Promise<ComfySpriteGenerationResult>;
  /** Run the place background workflow and return Morning, Afternoon, and Evening images. */
  generatePlaceBackgrounds(
    input: ComfyPlaceBackgroundGenerationInput,
  ): Promise<ComfyPlaceBackgroundGenerationResult>;
}
