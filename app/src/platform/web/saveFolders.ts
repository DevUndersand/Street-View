import {
  isSafeSaveId,
  type KeyValueStorage,
  type SaveFolderKind,
  type SaveFolderStore,
} from '../types';

/** Endpoint served by the Vite dev/preview plugin (real folders under app/Saves). */
export const SAVES_API_PATH = '/__sv/saves';

/** Legacy/browser-fallback KV keys (same keys saveRepo used before file storage). */
export const SAVE_INDEX_KV_KEY = 'lantern.saves.index.v1';
export const SAVE_RECORD_KV_PREFIX = 'lantern.save.v1:';
export const SAVE_SLOTS_KV_PREFIX = 'lantern.save.slots.v1:';

const SAVE_RECORD_FILE = 'save.json';
const SAVE_SLOTS_FILE = 'slots.json';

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

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  return JSON.parse(text) as unknown;
}

/** app/Saves/<id>/{save,slots}.json over HTTP, served by the local Vite plugin. */
export function createHttpSaveFolders(fetchImpl: typeof fetch = fetch): SaveFolderStore {
  const base = SAVES_API_PATH;
  const fileUrl = (id: string, name: string): string => pathFor(base, id, name);

  return {
    kind: 'filesystem',

    async listIds() {
      const res = await fetchImpl(base, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (res.status === 404) return [];
      await ensureOk(res, 'Listing save folders');
      const json: unknown = await res.json();
      return Array.isArray(json)
        ? json.filter((id): id is string => typeof id === 'string' && isSafeSaveId(id)).sort()
        : [];
    },

    async readRecord(id) {
      if (!isSafeSaveId(id)) return null;
      const res = await fetchImpl(fileUrl(id, SAVE_RECORD_FILE), { cache: 'no-store' });
      if (res.status === 404) return null;
      await ensureOk(res, `Reading Saves/${id}/${SAVE_RECORD_FILE}`);
      return readJson(res);
    },

    async writeRecord(id, value) {
      if (!isSafeSaveId(id)) throw new Error(`Invalid save id: ${id}`);
      const res = await fetchImpl(fileUrl(id, SAVE_RECORD_FILE), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(value, null, 2),
      });
      await ensureOk(res, `Writing Saves/${id}/${SAVE_RECORD_FILE}`);
    },

    async readSlots(id) {
      if (!isSafeSaveId(id)) return null;
      const res = await fetchImpl(fileUrl(id, SAVE_SLOTS_FILE), { cache: 'no-store' });
      if (res.status === 404) return null;
      await ensureOk(res, `Reading Saves/${id}/${SAVE_SLOTS_FILE}`);
      return readJson(res);
    },

    async writeSlots(id, value) {
      if (!isSafeSaveId(id)) throw new Error(`Invalid save id: ${id}`);
      const res = await fetchImpl(fileUrl(id, SAVE_SLOTS_FILE), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(value, null, 2),
      });
      await ensureOk(res, `Writing Saves/${id}/${SAVE_SLOTS_FILE}`);
    },

    async removeSlots(id) {
      if (!isSafeSaveId(id)) return;
      const res = await fetchImpl(fileUrl(id, SAVE_SLOTS_FILE), { method: 'DELETE' });
      if (res.status === 404) return;
      await ensureOk(res, `Removing Saves/${id}/${SAVE_SLOTS_FILE}`);
    },

    async removeFolder(id) {
      if (!isSafeSaveId(id)) return;
      const res = await fetchImpl(pathFor(base, id), { method: 'DELETE' });
      if (res.status === 404) return;
      await ensureOk(res, `Removing Saves/${id}`);
    },
  };
}

/** Browser-local fallback backed by the same KV keys older builds used. */
export function createKvSaveFolders(kv: KeyValueStorage): SaveFolderStore {
  const recordKey = (id: string): string => `${SAVE_RECORD_KV_PREFIX}${id}`;
  const slotsKey = (id: string): string => `${SAVE_SLOTS_KV_PREFIX}${id}`;
  const readIndex = async (): Promise<string[]> => {
    const raw = await kv.get<unknown>(SAVE_INDEX_KV_KEY);
    return Array.isArray(raw)
      ? [...new Set(raw.filter((id): id is string => typeof id === 'string' && isSafeSaveId(id)))]
      : [];
  };
  const writeIndex = (ids: readonly string[]): Promise<void> =>
    kv.set(SAVE_INDEX_KV_KEY, [...new Set(ids)]);

  return {
    kind: 'local',

    async listIds() {
      return (await readIndex()).sort();
    },

    async readRecord(id) {
      if (!isSafeSaveId(id)) return null;
      const raw = await kv.get<unknown>(recordKey(id));
      if (typeof raw === 'string') {
        try {
          return JSON.parse(raw) as unknown;
        } catch {
          return null;
        }
      }
      return raw ?? null;
    },

    async writeRecord(id, value) {
      if (!isSafeSaveId(id)) throw new Error(`Invalid save id: ${id}`);
      await kv.set(recordKey(id), value);
      const index = await readIndex();
      if (!index.includes(id)) await writeIndex([...index, id]);
    },

    async readSlots(id) {
      if (!isSafeSaveId(id)) return null;
      const raw = await kv.get<unknown>(slotsKey(id));
      if (typeof raw === 'string') {
        try {
          return JSON.parse(raw) as unknown;
        } catch {
          return null;
        }
      }
      return raw ?? null;
    },

    async writeSlots(id, value) {
      if (!isSafeSaveId(id)) throw new Error(`Invalid save id: ${id}`);
      await kv.set(slotsKey(id), value);
    },

    async removeSlots(id) {
      if (!isSafeSaveId(id)) return;
      await kv.remove(slotsKey(id));
    },

    async removeFolder(id) {
      if (!isSafeSaveId(id)) return;
      await kv.remove(recordKey(id));
      await kv.remove(slotsKey(id));
      const index = await readIndex();
      if (index.includes(id)) await writeIndex(index.filter((item) => item !== id));
    },
  };
}

/**
 * Copy legacy browser-local saves into app/Saves/<id>/ once the local filesystem
 * endpoint is available, then clear the old KV copies. Returns the resolved
 * backend (filesystem or fallback).
 */
async function migrateKvSavesToFiles(
  fallback: SaveFolderStore,
  target: SaveFolderStore,
): Promise<void> {
  try {
    const legacyIds = await fallback.listIds();
    if (legacyIds.length === 0) return;
    const existing = new Set(await target.listIds());
    for (const id of legacyIds) {
      if (!isSafeSaveId(id)) continue;
      try {
        if (!existing.has(id)) {
          const record = await fallback.readRecord(id);
          if (record === null) continue;
          await target.writeRecord(id, record);
          const slots = await fallback.readSlots(id);
          if (slots !== null) await target.writeSlots(id, slots);
          existing.add(id);
        }
        await fallback.removeFolder(id);
      } catch {
        /* keep the KV copy so a later attempt can migrate it */
      }
    }
  } catch {
    /* migration is best-effort; the filesystem store is still usable */
  }
}

/**
 * Probe the saves endpoint on first use; when the Vite plugin is present use
 * real app/Saves/<id>/ folders (migrating legacy KV saves once), otherwise
 * fall back to browser KV storage.
 */
export function createResolvingSaveFolders(
  fallback: SaveFolderStore,
  fetchImpl: typeof fetch = fetch,
): SaveFolderStore {
  let backendPromise: Promise<SaveFolderStore> | null = null;
  let resolvedKind: SaveFolderKind = fallback.kind;
  const resolve = (): Promise<SaveFolderStore> => {
    backendPromise ??= (async () => {
      try {
        const res = await fetchImpl(SAVES_API_PATH, {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        });
        const type = res.headers.get('content-type') ?? '';
        if (res.ok && type.includes('application/json')) {
          const json: unknown = await res.json();
          if (Array.isArray(json)) {
            resolvedKind = 'filesystem';
            const files = createHttpSaveFolders(fetchImpl);
            await migrateKvSavesToFiles(fallback, files);
            return files;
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
    readRecord: async (id) => (await resolve()).readRecord(id),
    writeRecord: async (id, value) => (await resolve()).writeRecord(id, value),
    readSlots: async (id) => (await resolve()).readSlots(id),
    writeSlots: async (id, value) => (await resolve()).writeSlots(id, value),
    removeSlots: async (id) => (await resolve()).removeSlots(id),
    removeFolder: async (id) => (await resolve()).removeFolder(id),
  };
}
