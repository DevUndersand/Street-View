import { openDB, type IDBPDatabase } from 'idb';
import {
  CHARACTERS_ROOT,
  CHARACTER_IMAGES_DIR,
  CHARACTER_JSON_FILE,
  isSafeCharacterId,
  isSafeImageFileName,
  type CharacterFolderStore,
} from '../types';

const DB_NAME = 'street-view-files';
const DB_VERSION = 1;
const STORE = 'entries';

function jsonKey(id: string): string {
  return `${CHARACTERS_ROOT}/${id}/${CHARACTER_JSON_FILE}`;
}

function imageKey(id: string, name: string): string {
  return `${CHARACTERS_ROOT}/${id}/${CHARACTER_IMAGES_DIR}/${name}`;
}

function folderPrefix(id: string): string {
  return `${CHARACTERS_ROOT}/${id}/`;
}

function assertId(id: string): void {
  if (!isSafeCharacterId(id)) throw new Error(`Invalid character folder id: ${id}`);
}

function assertImageName(name: string): void {
  if (!isSafeImageFileName(name)) throw new Error(`Invalid image file name: ${name}`);
}

/**
 * IndexedDB-backed fallback for browsers without the Origin Private File System.
 * Keys mirror the folder tree so switching backends keeps the same mental model:
 *   characters/<id>/character.json
 *   characters/<id>/images/<file>
 */
export function createIdbCharacterFolders(): CharacterFolderStore {
  let dbPromise: Promise<IDBPDatabase> | null = null;
  const db = (): Promise<IDBPDatabase> =>
    (dbPromise ??= openDB(DB_NAME, DB_VERSION, {
      upgrade(database) {
        if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE);
      },
    }));

  return {
    kind: 'indexeddb',

    async listIds() {
      const keys = await (await db()).getAllKeys(STORE);
      const ids: string[] = [];
      for (const key of keys) {
        if (typeof key !== 'string') continue;
        const match = /^characters\/([a-z][a-z0-9_]{0,47})\/character\.json$/.exec(key);
        if (match && match[1]) ids.push(match[1]);
      }
      return ids.sort();
    },

    async readJson(id) {
      assertId(id);
      const value = await (await db()).get(STORE, jsonKey(id));
      return typeof value === 'string' ? value : null;
    },

    async writeJson(id, text) {
      assertId(id);
      await (await db()).put(STORE, text, jsonKey(id));
    },

    async listImages(id) {
      assertId(id);
      const keys = await (await db()).getAllKeys(STORE);
      const prefix = `${folderPrefix(id)}${CHARACTER_IMAGES_DIR}/`;
      return keys
        .filter((key): key is string => typeof key === 'string' && key.startsWith(prefix))
        .map((key) => key.slice(prefix.length))
        .filter(isSafeImageFileName)
        .sort();
    },

    async readImage(id, name) {
      assertId(id);
      assertImageName(name);
      const value = await (await db()).get(STORE, imageKey(id, name));
      return value instanceof Blob ? value : null;
    },

    async writeImage(id, name, data) {
      assertId(id);
      assertImageName(name);
      await (await db()).put(STORE, data, imageKey(id, name));
    },

    async deleteImage(id, name) {
      assertId(id);
      assertImageName(name);
      await (await db()).delete(STORE, imageKey(id, name));
    },

    async removeFolder(id) {
      assertId(id);
      const database = await db();
      const prefix = folderPrefix(id);
      const tx = database.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const keys = await store.getAllKeys();
      for (const key of keys) {
        if (typeof key === 'string' && key.startsWith(prefix)) store.delete(key);
      }
      await tx.done;
    },
  };
}
