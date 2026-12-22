import {
  isSafeCharacterId,
  isSafeImageFileName,
  isSafePlaceholderImagePath,
  type CityFileStore,
  type KeyValueStorage,
  type PlaceFolderStore,
} from '../types';

/** Endpoints served by the Vite dev/preview plugin (real files under Data/). */
export const CITY_API_PATH = '/__sv/city';
export const PLACES_API_PATH = '/__sv/places';
/** Folder under Data/Places for generated locations kept for future new games. */
export const TEMPORARY_LOCATIONS_FOLDER = 'Temporary locations';
/** Folder under Data/Places for per-location-type placeholder backdrops. */
export const PLACEHOLDERS_FOLDER = 'Placeholders';

/** Legacy single-record fallback keys for static hosting (browser KV storage). */
export const CITY_KV_KEY = 'city';
export const PLACES_KV_KEY = 'places';
export const PLACE_IMAGES_KV_KEY = 'place_images';
export const TEMPORARY_LOCATIONS_KV_KEY = 'temporary_locations';
export const PLACEHOLDER_IMAGES_KV_KEY = 'placeholder_images';

function pathFor(base: string, ...segments: string[]): string {
  return `${base}/${segments.map((segment) => encodeURIComponent(segment)).join('/')}`;
}

async function ensureOk(res: Response, action: string): Promise<void> {
  if (res.ok) return;
  let detail = '';
  try {
    detail = (await res.text()).slice(0, 200);
  } catch {
    /* ignore */
  }
  throw new Error(`${action} failed (${res.status})${detail ? `: ${detail}` : ''}`);
}

/** Data/city.json over HTTP, served by the local Vite plugin. */
export function createHttpCityStore(fetchImpl: typeof fetch = fetch): CityFileStore {
  return {
    kind: 'filesystem',
    async read() {
      const res = await fetchImpl(CITY_API_PATH, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (res.status === 404) return null;
      await ensureOk(res, 'Reading city.json');
      return res.text();
    },
    async write(text) {
      const res = await fetchImpl(CITY_API_PATH, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: text,
      });
      await ensureOk(res, 'Writing city.json');
    },
    async remove() {
      const res = await fetchImpl(CITY_API_PATH, { method: 'DELETE' });
      if (res.status === 404) return;
      await ensureOk(res, 'Removing city.json');
    },
  };
}

/** Data/Places/<id>/place.json over HTTP, one real folder per place. */
export function createHttpPlaceFolders(fetchImpl: typeof fetch = fetch): PlaceFolderStore {
  const placeholderUrl = (relativePath: string): string => {
    const slash = relativePath.indexOf('/');
    return pathFor(
      PLACES_API_PATH,
      PLACEHOLDERS_FOLDER,
      relativePath.slice(0, slash),
      relativePath.slice(slash + 1),
    );
  };
  return {
    kind: 'filesystem',
    async listIds() {
      const res = await fetchImpl(PLACES_API_PATH, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      await ensureOk(res, 'Listing place folders');
      const json: unknown = await res.json();
      return Array.isArray(json)
        ? json.filter((id): id is string => typeof id === 'string' && isSafeCharacterId(id)).sort()
        : [];
    },
    async readJson(id) {
      if (!isSafeCharacterId(id)) return null;
      const res = await fetchImpl(pathFor(PLACES_API_PATH, id, 'place.json'), {
        cache: 'no-store',
      });
      if (res.status === 404) return null;
      await ensureOk(res, `Reading places/${id}/place.json`);
      return res.text();
    },
    async writeJson(id, text) {
      if (!isSafeCharacterId(id)) throw new Error(`Invalid place id: ${id}`);
      const res = await fetchImpl(pathFor(PLACES_API_PATH, id, 'place.json'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: text,
      });
      await ensureOk(res, `Writing places/${id}/place.json`);
    },
    async writeTemporaryLocation(id, text) {
      if (!isSafeCharacterId(id)) throw new Error(`Invalid temporary location id: ${id}`);
      const res = await fetchImpl(
        pathFor(PLACES_API_PATH, TEMPORARY_LOCATIONS_FOLDER, `${id}.json`),
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: text,
        },
      );
      await ensureOk(res, `Writing places/${TEMPORARY_LOCATIONS_FOLDER}/${id}.json`);
    },
    async listImages(id) {
      if (!isSafeCharacterId(id)) return [];
      const res = await fetchImpl(pathFor(PLACES_API_PATH, id, 'images'), {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (res.status === 404) return [];
      await ensureOk(res, `Listing places/${id}/images`);
      const json: unknown = await res.json();
      return Array.isArray(json)
        ? json
            .filter((name): name is string => typeof name === 'string' && isSafeImageFileName(name))
            .sort()
        : [];
    },
    async readImage(id, name) {
      if (!isSafeCharacterId(id) || !isSafeImageFileName(name)) return null;
      const res = await fetchImpl(pathFor(PLACES_API_PATH, id, 'images', name), {
        cache: 'no-store',
      });
      if (res.status === 404) return null;
      await ensureOk(res, `Reading places/${id}/images/${name}`);
      return res.blob();
    },
    async writeImage(id, name, data) {
      if (!isSafeCharacterId(id)) throw new Error(`Invalid place id: ${id}`);
      if (!isSafeImageFileName(name)) throw new Error(`Invalid image file name: ${name}`);
      const res = await fetchImpl(pathFor(PLACES_API_PATH, id, 'images', name), {
        method: 'PUT',
        headers: { 'Content-Type': data.type || 'application/octet-stream' },
        body: data,
      });
      await ensureOk(res, `Writing places/${id}/images/${name}`);
    },
    async deleteImage(id, name) {
      if (!isSafeCharacterId(id) || !isSafeImageFileName(name)) return;
      const res = await fetchImpl(pathFor(PLACES_API_PATH, id, 'images', name), {
        method: 'DELETE',
      });
      if (res.status === 404) return;
      await ensureOk(res, `Deleting places/${id}/images/${name}`);
    },
    async removeFolder(id) {
      if (!isSafeCharacterId(id)) throw new Error(`Invalid place id: ${id}`);
      const res = await fetchImpl(pathFor(PLACES_API_PATH, id), { method: 'DELETE' });
      if (res.status === 404) return;
      await ensureOk(res, `Deleting places/${id}`);
    },
    async listPlaceholderImages() {
      const res = await fetchImpl(pathFor(PLACES_API_PATH, PLACEHOLDERS_FOLDER), {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (res.status === 404) return [];
      await ensureOk(res, `Listing places/${PLACEHOLDERS_FOLDER}`);
      const json: unknown = await res.json();
      return Array.isArray(json)
        ? json
            .filter(
              (path): path is string =>
                typeof path === 'string' && isSafePlaceholderImagePath(path),
            )
            .sort()
        : [];
    },
    async readPlaceholderImage(path) {
      if (!isSafePlaceholderImagePath(path)) return null;
      const res = await fetchImpl(placeholderUrl(path), { cache: 'no-store' });
      if (res.status === 404) return null;
      await ensureOk(res, `Reading places/${PLACEHOLDERS_FOLDER}/${path}`);
      return res.blob();
    },
    async writePlaceholderImage(path, data) {
      if (!isSafePlaceholderImagePath(path)) {
        throw new Error(`Invalid placeholder image path: ${path}`);
      }
      const res = await fetchImpl(placeholderUrl(path), {
        method: 'PUT',
        headers: { 'Content-Type': data.type || 'application/octet-stream' },
        body: data,
      });
      await ensureOk(res, `Writing places/${PLACEHOLDERS_FOLDER}/${path}`);
    },
    async deletePlaceholderImage(path) {
      if (!isSafePlaceholderImagePath(path)) return;
      const res = await fetchImpl(placeholderUrl(path), { method: 'DELETE' });
      if (res.status === 404) return;
      await ensureOk(res, `Deleting places/${PLACEHOLDERS_FOLDER}/${path}`);
    },
  };
}

/** Browser KV fallback for city.json when no local folder API is available. */
export function createKvCityStore(kv: KeyValueStorage): CityFileStore {
  return {
    kind: 'local',
    async read() {
      const raw = await kv.get<unknown>(CITY_KV_KEY);
      if (raw === null || raw === undefined) return null;
      if (typeof raw === 'string') return raw;
      try {
        return JSON.stringify(raw);
      } catch {
        return null;
      }
    },
    async write(text) {
      await kv.set(CITY_KV_KEY, text);
    },
    async remove() {
      await kv.remove(CITY_KV_KEY);
    },
  };
}

/** Browser KV fallback for places (browser-local only; no real folders). */
export function createKvPlaceFolders(kv: KeyValueStorage): PlaceFolderStore {
  const readAll = async (): Promise<Record<string, string>> => {
    const raw = await kv.get<unknown>(PLACES_KV_KEY);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, string> = {};
    for (const [id, text] of Object.entries(raw as Record<string, unknown>)) {
      if (isSafeCharacterId(id) && typeof text === 'string') out[id] = text;
    }
    return out;
  };
  const readImages = async (): Promise<Record<string, Blob>> => {
    const raw = await kv.get<unknown>(PLACE_IMAGES_KV_KEY);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, Blob> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (key.includes('/') && value && typeof value === 'object') out[key] = value as Blob;
    }
    return out;
  };
  const imageKey = (id: string, name: string): string => `${id}/${name}`;
  const readPlaceholders = async (): Promise<Record<string, Blob>> => {
    const raw = await kv.get<unknown>(PLACEHOLDER_IMAGES_KV_KEY);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, Blob> = {};
    for (const [path, value] of Object.entries(raw as Record<string, unknown>)) {
      if (isSafePlaceholderImagePath(path) && value && typeof value === 'object') {
        out[path] = value as Blob;
      }
    }
    return out;
  };
  const slotKey = (path: string): string => {
    const slash = path.lastIndexOf('/');
    return `${path.slice(0, slash)}/${path.slice(slash + 1).replace(/\.[^.]+$/, '')}`.toLowerCase();
  };
  return {
    kind: typeof indexedDB === 'undefined' ? 'memory' : 'indexeddb',
    async listIds() {
      return Object.keys(await readAll()).sort();
    },
    async readJson(id) {
      if (!isSafeCharacterId(id)) return null;
      const all = await readAll();
      return all[id] ?? null;
    },
    async writeJson(id, text) {
      if (!isSafeCharacterId(id)) throw new Error(`Invalid place id: ${id}`);
      const all = await readAll();
      all[id] = text;
      await kv.set(PLACES_KV_KEY, all);
    },
    async writeTemporaryLocation(id, text) {
      if (!isSafeCharacterId(id)) throw new Error(`Invalid temporary location id: ${id}`);
      const raw = await kv.get<unknown>(TEMPORARY_LOCATIONS_KV_KEY);
      const all =
        raw && typeof raw === 'object' && !Array.isArray(raw)
          ? { ...(raw as Record<string, unknown>) }
          : {};
      all[id] = text;
      await kv.set(TEMPORARY_LOCATIONS_KV_KEY, all);
    },
    async listImages(id) {
      if (!isSafeCharacterId(id)) return [];
      const all = await readImages();
      const prefix = `${id}/`;
      return Object.keys(all)
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(prefix.length))
        .filter(isSafeImageFileName)
        .sort();
    },
    async readImage(id, name) {
      if (!isSafeCharacterId(id) || !isSafeImageFileName(name)) return null;
      const all = await readImages();
      return all[imageKey(id, name)] ?? null;
    },
    async writeImage(id, name, data) {
      if (!isSafeCharacterId(id)) throw new Error(`Invalid place id: ${id}`);
      if (!isSafeImageFileName(name)) throw new Error(`Invalid image file name: ${name}`);
      const all = await readImages();
      all[imageKey(id, name)] = data;
      await kv.set(PLACE_IMAGES_KV_KEY, all);
    },
    async deleteImage(id, name) {
      if (!isSafeCharacterId(id) || !isSafeImageFileName(name)) return;
      const all = await readImages();
      const key = imageKey(id, name);
      if (!(key in all)) return;
      delete all[key];
      await kv.set(PLACE_IMAGES_KV_KEY, all);
    },
    async removeFolder(id) {
      if (!isSafeCharacterId(id)) return;
      const all = await readAll();
      if (id in all) {
        delete all[id];
        await kv.set(PLACES_KV_KEY, all);
      }
      const images = await readImages();
      const prefix = `${id}/`;
      const stale = Object.keys(images).filter((key) => key.startsWith(prefix));
      if (stale.length > 0) {
        for (const key of stale) delete images[key];
        await kv.set(PLACE_IMAGES_KV_KEY, images);
      }
    },
    async listPlaceholderImages() {
      return Object.keys(await readPlaceholders()).sort();
    },
    async readPlaceholderImage(path) {
      if (!isSafePlaceholderImagePath(path)) return null;
      return (await readPlaceholders())[path] ?? null;
    },
    async writePlaceholderImage(path, data) {
      if (!isSafePlaceholderImagePath(path)) {
        throw new Error(`Invalid placeholder image path: ${path}`);
      }
      const all = await readPlaceholders();
      const slot = slotKey(path);
      for (const key of Object.keys(all)) {
        if (key !== path && slotKey(key) === slot) delete all[key];
      }
      all[path] = data;
      await kv.set(PLACEHOLDER_IMAGES_KV_KEY, all);
    },
    async deletePlaceholderImage(path) {
      if (!isSafePlaceholderImagePath(path)) return;
      const all = await readPlaceholders();
      if (!(path in all)) return;
      delete all[path];
      await kv.set(PLACEHOLDER_IMAGES_KV_KEY, all);
    },
  };
}

/**
 * Probe the local city-file endpoint on first use; when the Vite plugin is
 * present use real Data/city.json, otherwise fall back to browser storage.
 */
export function createResolvingCityStore(
  fallback: CityFileStore,
  fetchImpl: typeof fetch = fetch,
): CityFileStore {
  let backendPromise: Promise<CityFileStore> | null = null;
  let resolvedKind = fallback.kind;
  const resolve = (): Promise<CityFileStore> => {
    backendPromise ??= (async () => {
      try {
        const res = await fetchImpl(CITY_API_PATH, {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        });
        const type = res.headers.get('content-type') ?? '';
        if ((res.ok || res.status === 404) && type.includes('application/json')) {
          resolvedKind = 'filesystem';
          return createHttpCityStore(fetchImpl);
        }
      } catch {
        /* endpoint unavailable — use browser storage */
      }
      return fallback;
    })();
    return backendPromise;
  };
  return {
    get kind() {
      return resolvedKind;
    },
    read: async () => (await resolve()).read(),
    write: async (text) => (await resolve()).write(text),
    remove: async () => (await resolve()).remove(),
  };
}

/**
 * Probe the places-folder endpoint on first use; when the Vite plugin is
 * present use real Data/Places/<id>/ folders, otherwise browser storage.
 */
export function createResolvingPlaceFolders(
  fallback: PlaceFolderStore,
  fetchImpl: typeof fetch = fetch,
): PlaceFolderStore {
  let backendPromise: Promise<PlaceFolderStore> | null = null;
  let resolvedKind = fallback.kind;
  const resolve = (): Promise<PlaceFolderStore> => {
    backendPromise ??= (async () => {
      try {
        const res = await fetchImpl(PLACES_API_PATH, {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        });
        const type = res.headers.get('content-type') ?? '';
        if (res.ok && type.includes('application/json')) {
          const json: unknown = await res.json();
          if (Array.isArray(json)) {
            resolvedKind = 'filesystem';
            return createHttpPlaceFolders(fetchImpl);
          }
        }
      } catch {
        /* endpoint unavailable — use browser storage */
      }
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
    writeTemporaryLocation: async (id, text) => (await resolve()).writeTemporaryLocation(id, text),
    listImages: async (id) => (await resolve()).listImages(id),
    readImage: async (id, name) => (await resolve()).readImage(id, name),
    writeImage: async (id, name, data) => (await resolve()).writeImage(id, name, data),
    deleteImage: async (id, name) => (await resolve()).deleteImage(id, name),
    removeFolder: async (id) => (await resolve()).removeFolder(id),
    listPlaceholderImages: async () => (await resolve()).listPlaceholderImages(),
    readPlaceholderImage: async (name) => (await resolve()).readPlaceholderImage(name),
    writePlaceholderImage: async (name, data) =>
      (await resolve()).writePlaceholderImage(name, data),
    deletePlaceholderImage: async (name) => (await resolve()).deletePlaceholderImage(name),
  };
}
