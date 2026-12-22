import { isSafeCharacterId, isSafeImageFileName, type CharacterFolderStore } from '../types';

function assertId(id: string): void {
  if (!isSafeCharacterId(id)) throw new Error(`Invalid character folder id: ${id}`);
}

function assertImageName(name: string): void {
  if (!isSafeImageFileName(name)) throw new Error(`Invalid image file name: ${name}`);
}

/**
 * In-memory virtual character folders with the same layout as the OPFS store:
 * characters/<id>/character.json + characters/<id>/images/<file>.
 * Used as the last-resort fallback and by tests.
 */
export function createMemoryCharacterFolders(): CharacterFolderStore {
  const json = new Map<string, string>();
  const images = new Map<string, Blob>();

  return {
    kind: 'memory',
    async listIds() {
      return [...json.keys()].sort();
    },
    async readJson(id) {
      assertId(id);
      return json.get(id) ?? null;
    },
    async writeJson(id, text) {
      assertId(id);
      json.set(id, text);
    },
    async listImages(id) {
      assertId(id);
      const prefix = `${id}/`;
      return [...images.keys()]
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(prefix.length))
        .filter(isSafeImageFileName)
        .sort();
    },
    async readImage(id, name) {
      assertId(id);
      assertImageName(name);
      return images.get(`${id}/${name}`) ?? null;
    },
    async writeImage(id, name, data) {
      assertId(id);
      assertImageName(name);
      images.set(`${id}/${name}`, data);
    },
    async deleteImage(id, name) {
      assertId(id);
      assertImageName(name);
      images.delete(`${id}/${name}`);
    },
    async removeFolder(id) {
      assertId(id);
      json.delete(id);
      const prefix = `${id}/`;
      for (const key of [...images.keys()]) {
        if (key.startsWith(prefix)) images.delete(key);
      }
    },
  };
}
