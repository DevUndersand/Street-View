/**
 * PlatformAdapter — the single seam between Street View and its host environment.
 *
 * Everything browser-specific (IndexedDB, localStorage, fetch, file download/picker)
 * lives behind this interface so the same game code can later run inside a desktop
 * shell (Electron / Tauri) with different implementations:
 *   - kv       → file-backed or SQLite store instead of IndexedDB
 *   - prefs    → same, or shell-provided synchronous preference store
 *   - http     → main-process proxy (no browser CORS restrictions)
 *   - files    → native open/save dialogs
 *   - env      → desktop runtime metadata
 */

import type { LlmDebugRequestEntry } from '../ai/debugLogEntry';
import type { ComfyUiAdapter } from '@/imagegen/comfyuiTypes';

export type { ComfyUiAdapter } from '@/imagegen/comfyuiTypes';

export type Unsubscribe = () => void;

/** Async structured storage for saves, city libraries and characters. */
export interface KeyValueStorage {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Small synchronous key/value preferences (settings, layout, UI profiles). */
export interface SyncKeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Rolling debug log of the newest 20 LLM requests (debug.json on local disk). */
export interface DebugLogStore {
  record(entry: LlmDebugRequestEntry): Promise<void>;
}

export interface HttpRequest {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

export interface HttpResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export interface HttpClient {
  request(req: HttpRequest): Promise<HttpResponse>;
}

export interface PickedFile {
  name: string;
  mime: string;
  bytes: ArrayBuffer;
}

export interface FilePickerAccept {
  description: string;
  extensions: string[];
  mimeTypes?: string[];
}

export interface PlatformFiles {
  /** Offer a file to the player (browser download / native save dialog). */
  saveFile(name: string, data: string | Blob, mime?: string): void;
  /** Ask the player for a file. Resolves null if they cancel. */
  pickFile(accept?: FilePickerAccept): Promise<PickedFile | null>;
  /** Ask the player for one or more files at once. Resolves [] if they cancel. */
  pickFiles(accept?: FilePickerAccept): Promise<PickedFile[]>;
}

export interface PlatformEnv {
  readonly kind: 'web' | 'desktop';
  readonly appName: string;
  readonly appVersion: string;
  readonly supportsNativeDialogs: boolean;
}

/* ----------------------------------------------------- character folders
   Every character lives in its own folder:

     characters/<id>/character.json      the character bible (JSON)
     characters/<id>/images/<file>       portrait + gallery images

   The web adapter uses the Origin Private File System (real folders/files)
   when available and falls back to an IndexedDB-backed virtual folder tree
   (or memory). A desktop shell maps the same calls to native directories so
   each character is a plain folder on disk. */

export const CHARACTERS_ROOT = 'characters';
export const CHARACTER_JSON_FILE = 'character.json';
export const CHARACTER_IMAGES_DIR = 'images';
export const CHARACTER_ID_RE = /^[a-z][a-z0-9_]{0,47}$/;
export const CHARACTER_IMAGE_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;

export function isSafeCharacterId(id: string): boolean {
  return CHARACTER_ID_RE.test(id);
}

export function isSafeImageFileName(name: string): boolean {
  return CHARACTER_IMAGE_FILE_RE.test(name) && !name.includes('..');
}

/** `<location-type>/<time-of-day>.<ext>` inside Data/Places/Placeholders/. */
export const PLACEHOLDER_IMAGE_PATH_RE =
  /^[a-z][a-z0-9_]{0,47}\/[a-z][a-z0-9_-]{0,40}\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i;

export function isSafePlaceholderImagePath(path: string): boolean {
  return PLACEHOLDER_IMAGE_PATH_RE.test(path) && !path.includes('..');
}

export type CharacterFolderKind = 'filesystem' | 'opfs' | 'indexeddb' | 'memory';

export interface CharacterFolderStore {
  readonly kind: CharacterFolderKind;
  /** Character ids that have a folder with a character.json. */
  listIds(): Promise<string[]>;
  /** Raw character.json text, or null when the folder/file does not exist. */
  readJson(id: string): Promise<string | null>;
  writeJson(id: string, text: string): Promise<void>;
  /** Image file names inside characters/<id>/images/. */
  listImages(id: string): Promise<string[]>;
  readImage(id: string, name: string): Promise<Blob | null>;
  writeImage(id: string, name: string, data: Blob): Promise<void>;
  deleteImage(id: string, name: string): Promise<void>;
  /** Remove the whole characters/<id>/ folder (JSON + images). */
  removeFolder(id: string): Promise<void>;
  /** Open the character's real folder in the OS file manager (when backed by real files). */
  openFolder?(id: string): Promise<void>;
}

/* ----------------------------------------------------------- place folders
   Every place lives in its own folder:

     places/<id>/place.json           the place (JSON)
     places/<id>/images/<file>        one background image per time of day

   The web adapter talks to the local Vite middleware for real files under
   Data/Places/ and falls back to browser storage otherwise. */

export type PlaceFolderKind = 'filesystem' | 'indexeddb' | 'memory';

export interface PlaceFolderStore {
  readonly kind: PlaceFolderKind;
  /** Place ids that have a folder with place.json. */
  listIds(): Promise<string[]>;
  /** Raw place.json text, or null when the folder/file does not exist. */
  readJson(id: string): Promise<string | null>;
  writeJson(id: string, text: string): Promise<void>;
  /**
   * Store one generated/temporary location JSON file in
   * `Data/Places/Temporary locations/<id>.json` (or browser-local equivalent),
   * ready to be added to a future new game.
   */
  writeTemporaryLocation(id: string, text: string): Promise<void>;
  /** Background image file names inside places/<id>/images/. */
  listImages(id: string): Promise<string[]>;
  readImage(id: string, name: string): Promise<Blob | null>;
  writeImage(id: string, name: string, data: Blob): Promise<void>;
  deleteImage(id: string, name: string): Promise<void>;
  /** Remove the whole places/<id>/ folder (JSON + images). */
  removeFolder(id: string): Promise<void>;
  /**
   * Placeholder backdrop images: one per location type and time of day, stored
   * in per-type subfolders as `Data/Places/Placeholders/<type>/<time>.<ext>`
   * (or browser-local equivalent). Paths are relative to Placeholders/.
   */
  listPlaceholderImages(): Promise<string[]>;
  readPlaceholderImage(path: string): Promise<Blob | null>;
  writePlaceholderImage(path: string, data: Blob): Promise<void>;
  deletePlaceholderImage(path: string): Promise<void>;
}

/** Safe save id / folder name under app/Saves/<id>/. */
export const SAVE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/;

export function isSafeSaveId(id: string): boolean {
  return SAVE_ID_RE.test(id);
}

export type SaveFolderKind = 'filesystem' | 'local';

/**
 * Save folder storage: one folder per save under app/Saves/<id>/ containing
 * save.json (GameSave) and slots.json (auto/manual slots). Browser-local
 * fallback keeps the same records under the legacy KV keys.
 */
export interface SaveFolderStore {
  readonly kind: SaveFolderKind;
  /** Save ids that have a save folder (or a stored record in the fallback). */
  listIds(): Promise<string[]>;
  readRecord(id: string): Promise<unknown | null>;
  writeRecord(id: string, value: unknown): Promise<void>;
  readSlots(id: string): Promise<unknown | null>;
  writeSlots(id: string, value: unknown): Promise<void>;
  removeSlots(id: string): Promise<void>;
  /** Remove the save's whole folder (record + slots). */
  removeFolder(id: string): Promise<void>;
}

export type CityFileStoreKind = 'filesystem' | 'local';

/** The authored default city setup, stored as one city.json file. */
export interface CityFileStore {
  readonly kind: CityFileStoreKind;
  /** Raw city.json text, or null when the file does not exist. */
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  /** Remove city.json (used when clearing/backing out in tests and reset paths). */
  remove(): Promise<void>;
}

export interface PlatformAdapter {
  readonly env: PlatformEnv;
  readonly kv: KeyValueStorage;
  readonly prefs: SyncKeyValueStore;
  readonly http: HttpClient;
  readonly files: PlatformFiles;
  /** Rolling debug.json written by the local Vite server plugin. */
  readonly debugLog: DebugLogStore;
  readonly characters: CharacterFolderStore;
  /** Data/city.json — the editable default setup. */
  readonly city: CityFileStore;
  /** Data/Places/<id>/place.json — one folder per place. */
  readonly places: PlaceFolderStore;
  /** app/Saves/<id>/save.json + slots.json — one folder per save. */
  readonly saves: SaveFolderStore;
  /** Local ComfyUI setup, connection status and model downloads. */
  readonly comfyui: ComfyUiAdapter;
  resolveAsset(path: string): string;
}
