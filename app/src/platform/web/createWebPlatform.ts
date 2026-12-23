import { openDB, type IDBPDatabase } from 'idb';
import { APP_INFO } from '@/app-info';
import type {
  CharacterFolderStore,
  FilePickerAccept,
  HttpClient,
  HttpRequest,
  HttpResponse,
  KeyValueStorage,
  PickedFile,
  PlatformAdapter,
  PlatformFiles,
  SyncKeyValueStore,
} from '../types';
import { createResolvingCharacterFolders } from './httpCharacterFolders';
import {
  createKvCityStore,
  createKvPlaceFolders,
  createResolvingCityStore,
  createResolvingPlaceFolders,
} from './cityFileStores';
import { createHttpDebugLog, createMemoryDebugLog } from './debugLogStore';
import { createHttpComfyUi } from './httpComfyUi';
import { createKvSaveFolders, createResolvingSaveFolders } from './saveFolders';
import { createIdbCharacterFolders } from './idbCharacterFolders';
import { createMemoryCharacterFolders } from './memoryCharacterFolders';
import { createOpfsCharacterFolders, type OpfsStorageLike } from './opfsCharacterFolders';

const DB_NAME = 'street-view';
const DB_VERSION = 1;
const KV_STORE = 'kv';

function createMemoryKv(): KeyValueStorage {
  const map = new Map<string, unknown>();
  return {
    async get<T>(key: string): Promise<T | null> {
      return map.has(key) ? (map.get(key) as T) : null;
    },
    async set<T>(key: string, value: T): Promise<void> {
      map.set(key, value);
    },
    async remove(key: string): Promise<void> {
      map.delete(key);
    },
  };
}

/** IndexedDB-backed structured storage (idb), falling back to memory when unavailable. */
function createWebKv(): KeyValueStorage {
  if (typeof indexedDB === 'undefined') return createMemoryKv();
  const fallback = new Map<string, unknown>();
  let dbPromise: Promise<IDBPDatabase> | null = null;
  const getDb = (): Promise<IDBPDatabase> => {
    dbPromise ??= openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(KV_STORE)) db.createObjectStore(KV_STORE);
      },
    });
    return dbPromise;
  };
  return {
    async get<T>(key: string): Promise<T | null> {
      try {
        const db = await getDb();
        const value = (await db.get(KV_STORE, key)) as T | undefined;
        return value ?? null;
      } catch {
        return fallback.has(key) ? (fallback.get(key) as T) : null;
      }
    },
    async set<T>(key: string, value: T): Promise<void> {
      try {
        const db = await getDb();
        await db.put(KV_STORE, value, key);
      } catch {
        fallback.set(key, value);
      }
    },
    async remove(key: string): Promise<void> {
      try {
        const db = await getDb();
        await db.delete(KV_STORE, key);
      } catch {
        fallback.delete(key);
      }
    },
  };
}

/** localStorage-backed synchronous preferences with an in-memory fallback. */
function createWebPrefs(): SyncKeyValueStore {
  const memory = new Map<string, string>();
  let available = false;
  try {
    const probe = '__street_view_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    available = true;
  } catch {
    available = false;
  }
  return {
    getItem(key: string): string | null {
      if (available) {
        try {
          return window.localStorage.getItem(key);
        } catch {
          /* fall through to memory */
        }
      }
      return memory.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      memory.set(key, value);
      if (available) {
        try {
          window.localStorage.setItem(key, value);
        } catch {
          /* quota or privacy mode — keep in memory */
        }
      }
    },
    removeItem(key: string): void {
      memory.delete(key);
      if (available) {
        try {
          window.localStorage.removeItem(key);
        } catch {
          /* ignore */
        }
      }
    },
  };
}

const webHttp: HttpClient = {
  async request(req: HttpRequest): Promise<HttpResponse> {
    const res = await fetch(req.url, {
      method: req.method ?? 'GET',
      headers: req.headers,
      body: req.body,
      signal: req.signal,
    });
    return { ok: res.ok, status: res.status, text: () => res.text() };
  },
};

function createWebFiles(): PlatformFiles {
  const saveFile: PlatformFiles['saveFile'] = (name, data, mime = 'application/octet-stream') => {
    const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data;
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const openFileDialog = (
    accept: FilePickerAccept | undefined,
    multiple: boolean,
  ): Promise<File[]> =>
    new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = multiple;
      if (accept) {
        const extensions = accept.extensions.map((ext) => `.${ext.replace(/^\./, '')}`);
        input.accept = [...extensions, ...(accept.mimeTypes ?? [])].join(',');
      }
      input.style.display = 'none';
      document.body.appendChild(input);
      let settled = false;
      const finish = (value: File[]) => {
        if (settled) return;
        settled = true;
        input.remove();
        resolve(value);
      };
      input.addEventListener('change', () => finish(Array.from(input.files ?? [])));
      input.addEventListener('cancel', () => finish([]));
      input.click();
    });

  const toPickedFile = (file: File): Promise<PickedFile | null> =>
    file
      .arrayBuffer()
      .then((bytes) => ({
        name: file.name,
        mime: file.type || 'application/octet-stream',
        bytes,
      }))
      .catch(() => null);

  const pickFile = async (accept?: FilePickerAccept): Promise<PickedFile | null> => {
    const [file] = await openFileDialog(accept, false);
    if (!file) return null;
    return toPickedFile(file);
  };

  const pickFiles = async (accept?: FilePickerAccept): Promise<PickedFile[]> => {
    const files = await openFileDialog(accept, true);
    const picked = await Promise.all(files.map((file) => toPickedFile(file)));
    return picked.filter((item): item is PickedFile => item !== null);
  };

  return { saveFile, pickFile, pickFiles };
}

/**
 * Browser-local fallbacks when the real-folder API is not available:
 * OPFS (real folders in the browser's private file system), then an
 * IndexedDB-backed virtual folder tree, then memory.
 */
function createLocalCharacterFolders(): CharacterFolderStore {
  const storage =
    typeof navigator !== 'undefined'
      ? (navigator.storage as unknown as Partial<OpfsStorageLike> | undefined)
      : undefined;
  if (storage && typeof storage.getDirectory === 'function') {
    try {
      return createOpfsCharacterFolders(storage as OpfsStorageLike);
    } catch {
      /* fall through to the IndexedDB/memory store */
    }
  }
  if (typeof indexedDB !== 'undefined') {
    try {
      return createIdbCharacterFolders();
    } catch {
      /* fall through to memory */
    }
  }
  return createMemoryCharacterFolders();
}

/**
 * Character folders: when the app is served over http(s) it first probes the
 * local folder API (Vite dev/preview plugin) which stores each character in
 * <app root>/Data/Characters/<id>/ on the real filesystem. Without that API
 * (static hosting) it falls back to the browser-local stores.
 */
function createWebCharacterFolders(): CharacterFolderStore {
  if (
    import.meta.env.MODE !== 'test' &&
    typeof window !== 'undefined' &&
    typeof fetch === 'function' &&
    /^https?:$/.test(window.location.protocol)
  ) {
    return createResolvingCharacterFolders(createLocalCharacterFolders);
  }
  return createLocalCharacterFolders();
}

export function createWebPlatform(): PlatformAdapter {
  const kv = createWebKv();
  const localCity = createKvCityStore(kv);
  const localPlaces = createKvPlaceFolders(kv);
  const localSaves = createKvSaveFolders(kv);
  const canProbeFiles =
    import.meta.env.MODE !== 'test' &&
    typeof window !== 'undefined' &&
    typeof fetch === 'function' &&
    /^https?:$/.test(window.location.protocol);
  return {
    env: {
      kind: 'web',
      appName: APP_INFO.name,
      appVersion: APP_INFO.version,
      supportsNativeDialogs: false,
    },
    kv,
    prefs: createWebPrefs(),
    http: webHttp,
    files: createWebFiles(),
    debugLog: canProbeFiles ? createHttpDebugLog() : createMemoryDebugLog(),
    characters: createWebCharacterFolders(),
    city: canProbeFiles ? createResolvingCityStore(localCity) : localCity,
    places: canProbeFiles ? createResolvingPlaceFolders(localPlaces) : localPlaces,
    saves: canProbeFiles ? createResolvingSaveFolders(localSaves) : localSaves,
    comfyui: createHttpComfyUi(),
    resolveAsset(path: string): string {
      const base = new URL(import.meta.env.BASE_URL || './', document.baseURI);
      return new URL(path.replace(/^\/+/, ''), base).toString();
    },
  };
}
