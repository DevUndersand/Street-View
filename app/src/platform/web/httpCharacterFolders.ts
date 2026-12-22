import {
  isSafeCharacterId,
  isSafeImageFileName,
  type CharacterFolderKind,
  type CharacterFolderStore,
} from '../types';

/** Endpoint served by the Vite dev/preview plugin (real folders in Data/Characters). */
export const CHARACTERS_API_PATH = '/__sv/characters';

function pathFor(base: string, ...segments: string[]): string {
  return `${base}/${segments.map((segment) => encodeURIComponent(segment)).join('/')}`;
}

/**
 * CharacterFolderStore over HTTP, talking to the local folder API that maps
 * characters/<id>/ directly onto real files in Data/Characters on disk.
 */
export function createHttpCharacterFolders(
  baseUrl: string = CHARACTERS_API_PATH,
  fetchImpl: typeof fetch = fetch,
): CharacterFolderStore {
  const base = baseUrl.replace(/\/+$/, '');

  const ensureOk = async (res: Response, action: string): Promise<void> => {
    if (res.ok) return;
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 200);
    } catch {
      /* ignore */
    }
    throw new Error(`${action} failed (${res.status})${detail ? `: ${detail}` : ''}`);
  };

  return {
    kind: 'filesystem',

    async listIds() {
      const res = await fetchImpl(base, { headers: { Accept: 'application/json' } });
      await ensureOk(res, 'Listing character folders');
      const json: unknown = await res.json();
      return Array.isArray(json)
        ? json.filter((id): id is string => typeof id === 'string' && isSafeCharacterId(id)).sort()
        : [];
    },

    async readJson(id) {
      if (!isSafeCharacterId(id)) return null;
      const res = await fetchImpl(pathFor(base, id, 'character.json'), { cache: 'no-store' });
      if (res.status === 404) return null;
      await ensureOk(res, `Reading ${id}/character.json`);
      return res.text();
    },

    async writeJson(id, text) {
      if (!isSafeCharacterId(id)) throw new Error(`Invalid character folder id: ${id}`);
      const res = await fetchImpl(pathFor(base, id, 'character.json'), {
        method: 'PUT',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        body: text,
      });
      await ensureOk(res, `Writing ${id}/character.json`);
    },

    async listImages(id) {
      if (!isSafeCharacterId(id)) return [];
      const res = await fetchImpl(pathFor(base, id, 'images'), {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (res.status === 404) return [];
      await ensureOk(res, `Listing ${id}/images`);
      const json: unknown = await res.json();
      return Array.isArray(json)
        ? json
            .filter((name): name is string => typeof name === 'string' && isSafeImageFileName(name))
            .sort()
        : [];
    },

    async readImage(id, name) {
      if (!isSafeCharacterId(id) || !isSafeImageFileName(name)) return null;
      const res = await fetchImpl(pathFor(base, id, 'images', name), { cache: 'no-store' });
      if (res.status === 404) return null;
      await ensureOk(res, `Reading ${id}/images/${name}`);
      return res.blob();
    },

    async writeImage(id, name, data) {
      if (!isSafeCharacterId(id)) throw new Error(`Invalid character folder id: ${id}`);
      if (!isSafeImageFileName(name)) throw new Error(`Invalid image file name: ${name}`);
      const res = await fetchImpl(pathFor(base, id, 'images', name), {
        method: 'PUT',
        headers: { 'Content-Type': data.type || 'application/octet-stream' },
        body: data,
      });
      await ensureOk(res, `Writing ${id}/images/${name}`);
    },

    async deleteImage(id, name) {
      if (!isSafeCharacterId(id) || !isSafeImageFileName(name)) return;
      const res = await fetchImpl(pathFor(base, id, 'images', name), { method: 'DELETE' });
      if (res.status === 404) return;
      await ensureOk(res, `Deleting ${id}/images/${name}`);
    },

    async removeFolder(id) {
      if (!isSafeCharacterId(id)) throw new Error(`Invalid character folder id: ${id}`);
      const res = await fetchImpl(pathFor(base, id), { method: 'DELETE' });
      if (res.status === 404) return;
      await ensureOk(res, `Deleting ${id}`);
    },

    async openFolder(id) {
      if (!isSafeCharacterId(id)) throw new Error(`Invalid character folder id: ${id}`);
      const res = await fetchImpl(pathFor(base, id, 'open'), { method: 'POST' });
      await ensureOk(res, `Opening ${id}`);
    },
  };
}

/**
 * Probes the local folder API on first use. When the app is served by Vite
 * (dev/preview with the character-folders plugin) the real folders in
 * Data/Characters are used; otherwise (static hosting) it falls back to the
 * browser-local stores (OPFS / IndexedDB / memory).
 */
export function createResolvingCharacterFolders(
  fallbackFactory: () => CharacterFolderStore,
  fetchImpl: typeof fetch = fetch,
): CharacterFolderStore {
  let backendPromise: Promise<CharacterFolderStore> | null = null;
  let resolvedKind: CharacterFolderKind = 'filesystem';

  const resolve = (): Promise<CharacterFolderStore> => {
    backendPromise ??= (async () => {
      try {
        const res = await fetchImpl(CHARACTERS_API_PATH, {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        });
        const type = res.headers.get('content-type') ?? '';
        if (res.ok && type.includes('application/json')) {
          const json: unknown = await res.json();
          if (Array.isArray(json)) {
            resolvedKind = 'filesystem';
            return createHttpCharacterFolders(CHARACTERS_API_PATH, fetchImpl);
          }
        }
      } catch {
        /* endpoint unavailable — use browser storage */
      }
      const fallback = fallbackFactory();
      resolvedKind = fallback.kind;
      return fallback;
    })();
    return backendPromise;
  };

  return {
    get kind() {
      return resolvedKind;
    },
    listIds: async () => (await resolve()).listIds(),
    readJson: async (id) => (await resolve()).readJson(id),
    writeJson: async (id, text) => (await resolve()).writeJson(id, text),
    listImages: async (id) => (await resolve()).listImages(id),
    readImage: async (id, name) => (await resolve()).readImage(id, name),
    writeImage: async (id, name, data) => (await resolve()).writeImage(id, name, data),
    deleteImage: async (id, name) => (await resolve()).deleteImage(id, name),
    removeFolder: async (id) => (await resolve()).removeFolder(id),
    openFolder: async (id) => {
      const backend = await resolve();
      if (!backend.openFolder) {
        throw new Error(
          'Opening the folder is only available while the app runs with the local folder server (npm run dev or preview).',
        );
      }
      return backend.openFolder(id);
    },
  };
}
