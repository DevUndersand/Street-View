import {
  CHARACTERS_ROOT,
  CHARACTER_IMAGES_DIR,
  CHARACTER_JSON_FILE,
  isSafeCharacterId,
  isSafeImageFileName,
  type CharacterFolderStore,
} from '../types';

/* Minimal structural types for the Origin Private File System so the store can
   be typed and unit-tested against an in-memory fake directory handle. */
export interface OpfsWritable {
  write(data: string | Blob): Promise<void>;
  close(): Promise<void>;
}

export interface OpfsFileHandle {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<OpfsWritable>;
}

export interface OpfsDirectoryHandle {
  readonly kind: 'directory';
  readonly name: string;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<OpfsDirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<OpfsFileHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  values(): AsyncIterable<OpfsDirectoryHandle | OpfsFileHandle>;
}

export interface OpfsStorageLike {
  getDirectory(): Promise<OpfsDirectoryHandle>;
}

function assertId(id: string): void {
  if (!isSafeCharacterId(id)) throw new Error(`Invalid character folder id: ${id}`);
}

function assertImageName(name: string): void {
  if (!isSafeImageFileName(name)) throw new Error(`Invalid image file name: ${name}`);
}

/**
 * Real per-character folders in the Origin Private File System:
 *   characters/<id>/character.json
 *   characters/<id>/images/<file>
 */
export function createOpfsCharacterFolders(storage: OpfsStorageLike): CharacterFolderStore {
  let rootPromise: Promise<OpfsDirectoryHandle> | null = null;

  const root = (): Promise<OpfsDirectoryHandle> =>
    (rootPromise ??= (async () => {
      const base = await storage.getDirectory();
      return base.getDirectoryHandle(CHARACTERS_ROOT, { create: true });
    })());

  const folder = async (id: string, create: boolean): Promise<OpfsDirectoryHandle> => {
    assertId(id);
    return (await root()).getDirectoryHandle(id, { create });
  };

  const imagesDir = async (id: string, create: boolean): Promise<OpfsDirectoryHandle> => {
    const dir = await folder(id, create);
    return dir.getDirectoryHandle(CHARACTER_IMAGES_DIR, { create });
  };

  return {
    kind: 'opfs',

    async listIds() {
      const ids: string[] = [];
      const base = await root();
      for await (const entry of base.values()) {
        if (entry.kind !== 'directory' || !isSafeCharacterId(entry.name)) continue;
        try {
          await entry.getFileHandle(CHARACTER_JSON_FILE);
          ids.push(entry.name);
        } catch {
          /* folder without character.json — not a character */
        }
      }
      return ids.sort();
    },

    async readJson(id) {
      assertId(id);
      try {
        const dir = await folder(id, false);
        const file = await dir.getFileHandle(CHARACTER_JSON_FILE);
        return await (await file.getFile()).text();
      } catch {
        return null;
      }
    },

    async writeJson(id, text) {
      const dir = await folder(id, true);
      const file = await dir.getFileHandle(CHARACTER_JSON_FILE, { create: true });
      const writable = await file.createWritable();
      await writable.write(text);
      await writable.close();
    },

    async listImages(id) {
      assertId(id);
      try {
        const dir = await imagesDir(id, false);
        const names: string[] = [];
        for await (const entry of dir.values()) {
          if (entry.kind === 'file' && isSafeImageFileName(entry.name)) names.push(entry.name);
        }
        return names.sort();
      } catch {
        return [];
      }
    },

    async readImage(id, name) {
      assertId(id);
      assertImageName(name);
      try {
        const dir = await imagesDir(id, false);
        const file = await dir.getFileHandle(name);
        return await file.getFile();
      } catch {
        return null;
      }
    },

    async writeImage(id, name, data) {
      assertId(id);
      assertImageName(name);
      const dir = await imagesDir(id, true);
      const file = await dir.getFileHandle(name, { create: true });
      const writable = await file.createWritable();
      await writable.write(data);
      await writable.close();
    },

    async deleteImage(id, name) {
      assertId(id);
      assertImageName(name);
      try {
        const dir = await imagesDir(id, false);
        await dir.removeEntry(name);
      } catch {
        /* already gone */
      }
    },

    async removeFolder(id) {
      assertId(id);
      try {
        const base = await root();
        await base.removeEntry(id, { recursive: true });
      } catch {
        /* already gone */
      }
    },
  };
}
