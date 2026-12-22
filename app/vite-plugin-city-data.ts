import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/**
 * Street View — city & places files on the local filesystem.
 *
 * Maps the city data API to plain files under <app root>/Data:
 *
 *   Data/city.json                        default setup (city name, premise, style, opening)
 *   Data/Places/<id>/place.json           one folder per place
 *   Data/Places/<id>/images/<file>        one background image per time of day
 *
 * Served at /__sv/city and /__sv/places by the Vite dev server and preview
 * server so the browser app reads/writes real files while running locally.
 * Static hosting falls back to browser-local storage in the web adapter.
 */

export const CITY_API_BASE = '/__sv/city';
export const PLACES_API_BASE = '/__sv/places';
const TEMPORARY_LOCATIONS_FOLDER = 'Temporary locations';
const PLACEHOLDERS_FOLDER = 'Placeholders';
const ID_RE = /^[a-z][a-z0-9_]{0,47}$/;
const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const PLACEHOLDER_FILE_RE = /^[a-z][a-z0-9_-]{0,40}\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i;
const MAX_BODY_BYTES = 40 * 1024 * 1024;

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function sendJsonText(res: ServerResponse, text: string): void {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(text);
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as NodeJS.ErrnoException).code === 'ENOENT'
  );
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer | string) => {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      size += buffer.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(buffer);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseJsonBody(body: Buffer): { ok: true } | { ok: false } {
  try {
    JSON.parse(body.toString('utf8'));
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

async function listImages(imagesDir: string): Promise<string[]> {
  try {
    const entries = await readdir(imagesDir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && FILE_RE.test(entry.name) && !entry.name.includes('..'))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

async function listPlaceholderPaths(placeholdersDir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(placeholdersDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const paths: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !ID_RE.test(entry.name)) continue;
    let files;
    try {
      files = await readdir(path.join(placeholdersDir, entry.name), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.isFile() || !PLACEHOLDER_FILE_RE.test(file.name)) continue;
      paths.push(`${entry.name}/${file.name}`);
    }
  }
  return paths.sort();
}

async function listPlaceIds(placesDir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(placesDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const ids: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !ID_RE.test(entry.name)) continue;
    try {
      const info = await stat(path.join(placesDir, entry.name, 'place.json'));
      if (info.isFile()) ids.push(entry.name);
    } catch {
      /* folder without place.json */
    }
  }
  return ids.sort();
}

export async function handleCityDataRequest(
  req: IncomingMessage,
  res: ServerResponse,
  dataDir: string,
): Promise<void> {
  const method = req.method ?? 'GET';
  const url = new URL(req.url ?? '/', 'http://localhost');
  const pathname = url.pathname;

  /* ---------------------------------------------------------- /__sv/city */
  if (pathname === CITY_API_BASE) {
    const cityFile = path.join(dataDir, 'city.json');
    if (method === 'GET') {
      try {
        sendJsonText(res, await readFile(cityFile, 'utf8'));
      } catch (error) {
        if (isMissing(error)) sendJson(res, 404, { error: 'Not found' });
        else throw error;
      }
      return;
    }
    if (method === 'PUT') {
      const body = await readBody(req);
      if (!parseJsonBody(body).ok) {
        sendJson(res, 400, { error: 'city.json must be valid JSON' });
        return;
      }
      await mkdir(dataDir, { recursive: true });
      await writeFile(cityFile, body);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (method === 'DELETE') {
      await rm(cityFile, { force: true });
      sendJson(res, 200, { ok: true });
      return;
    }
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  /* -------------------------------------------------------- /__sv/places */
  if (pathname === PLACES_API_BASE) {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    sendJson(res, 200, await listPlaceIds(path.join(dataDir, 'Places')));
    return;
  }
  if (!pathname.startsWith(`${PLACES_API_BASE}/`)) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }

  const rest = pathname.slice(PLACES_API_BASE.length).replace(/^\/+/, '');
  let parts: string[];
  try {
    parts = rest
      .split('/')
      .filter((part) => part.length > 0)
      .map((part) => decodeURIComponent(part));
  } catch {
    sendJson(res, 400, { error: 'Malformed path' });
    return;
  }
  const id = parts[0] ?? '';
  const placesDir = path.join(dataDir, 'Places');

  // /__sv/places/Placeholders[/<type>/<time>.<ext>] → per-type/time placeholder backdrops
  if (id === PLACEHOLDERS_FOLDER) {
    const placeholdersDir = path.join(placesDir, PLACEHOLDERS_FOLDER);
    if (parts.length === 1) {
      if (method !== 'GET') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      sendJson(res, 200, await listPlaceholderPaths(placeholdersDir));
      return;
    }
    if (parts.length !== 3) {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }
    const type = parts[1] ?? '';
    if (!ID_RE.test(type)) {
      sendJson(res, 400, { error: 'Invalid placeholder location type' });
      return;
    }
    const name = parts[2] ?? '';
    if (!PLACEHOLDER_FILE_RE.test(name) || name.includes('..')) {
      sendJson(res, 400, { error: 'Invalid placeholder image file name' });
      return;
    }
    const typeDir = path.join(placeholdersDir, type);
    const file = path.join(typeDir, name);
    if (method === 'GET') {
      try {
        const data = await readFile(file);
        res.statusCode = 200;
        res.setHeader(
          'Content-Type',
          MIME_BY_EXT[path.extname(name).toLowerCase()] ?? 'application/octet-stream',
        );
        res.setHeader('Content-Length', String(data.length));
        res.setHeader('Cache-Control', 'no-store');
        res.end(data);
      } catch (error) {
        if (isMissing(error)) sendJson(res, 404, { error: 'Not found' });
        else throw error;
      }
      return;
    }
    if (method === 'PUT') {
      const body = await readBody(req);
      await mkdir(typeDir, { recursive: true });
      await writeFile(file, body);
      // One file per type/time slot: replace a previously uploaded other extension.
      const base = name.replace(/\.[^.]+$/, '').toLowerCase();
      try {
        const entries = await readdir(typeDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isFile() || entry.name === name) continue;
          if (entry.name.replace(/\.[^.]+$/, '').toLowerCase() !== base) continue;
          await rm(path.join(typeDir, entry.name), { force: true });
        }
      } catch {
        /* listing is best-effort; the new file is already written */
      }
      sendJson(res, 200, { ok: true });
      return;
    }
    if (method === 'DELETE') {
      await rm(file, { force: true });
      sendJson(res, 200, { ok: true });
      return;
    }
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  // /__sv/places/Temporary locations/<id>.json
  if (id === TEMPORARY_LOCATIONS_FOLDER) {
    if (parts.length !== 2) {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }
    const fileName = parts[1] ?? '';
    const match = /^([a-z][a-z0-9_]{0,47})\.json$/.exec(fileName);
    if (!match) {
      sendJson(res, 400, { error: 'Invalid temporary location file name' });
      return;
    }
    const tempDir = path.join(placesDir, TEMPORARY_LOCATIONS_FOLDER);
    const file = path.join(tempDir, fileName);
    if (method === 'GET') {
      try {
        sendJsonText(res, await readFile(file, 'utf8'));
      } catch (error) {
        if (isMissing(error)) sendJson(res, 404, { error: 'Not found' });
        else throw error;
      }
      return;
    }
    if (method === 'PUT') {
      const body = await readBody(req);
      if (!parseJsonBody(body).ok) {
        sendJson(res, 400, { error: 'Temporary location file must be valid JSON' });
        return;
      }
      await mkdir(tempDir, { recursive: true });
      await writeFile(file, body);
      sendJson(res, 200, { ok: true });
      return;
    }
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  if (!ID_RE.test(id)) {
    sendJson(res, 400, { error: 'Invalid place id' });
    return;
  }
  const dir = path.join(placesDir, id);

  // DELETE /__sv/places/<id> → remove the whole place folder
  if (parts.length === 1) {
    if (method !== 'DELETE') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    await rm(dir, { recursive: true, force: true });
    sendJson(res, 200, { ok: true });
    return;
  }

  // /__sv/places/<id>/place.json
  if (parts.length === 2 && parts[1] === 'place.json') {
    const file = path.join(dir, 'place.json');
    if (method === 'GET') {
      try {
        sendJsonText(res, await readFile(file, 'utf8'));
      } catch (error) {
        if (isMissing(error)) sendJson(res, 404, { error: 'Not found' });
        else throw error;
      }
      return;
    }
    if (method === 'PUT') {
      const body = await readBody(req);
      if (!parseJsonBody(body).ok) {
        sendJson(res, 400, { error: 'place.json must be valid JSON' });
        return;
      }
      await mkdir(dir, { recursive: true });
      await writeFile(file, body);
      sendJson(res, 200, { ok: true });
      return;
    }
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  // /__sv/places/<id>/images[/<file>]
  if (parts[1] === 'images') {
    const imagesDir = path.join(dir, 'images');
    if (parts.length === 2) {
      if (method !== 'GET') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      sendJson(res, 200, await listImages(imagesDir));
      return;
    }
    if (parts.length === 3) {
      const name = parts[2] ?? '';
      if (!FILE_RE.test(name) || name.includes('..')) {
        sendJson(res, 400, { error: 'Invalid image file name' });
        return;
      }
      const file = path.join(imagesDir, name);
      if (method === 'GET') {
        try {
          const data = await readFile(file);
          res.statusCode = 200;
          res.setHeader(
            'Content-Type',
            MIME_BY_EXT[path.extname(name).toLowerCase()] ?? 'application/octet-stream',
          );
          res.setHeader('Content-Length', String(data.length));
          res.setHeader('Cache-Control', 'no-store');
          res.end(data);
        } catch (error) {
          if (isMissing(error)) sendJson(res, 404, { error: 'Not found' });
          else throw error;
        }
        return;
      }
      if (method === 'PUT') {
        const body = await readBody(req);
        await mkdir(imagesDir, { recursive: true });
        await writeFile(file, body);
        sendJson(res, 200, { ok: true });
        return;
      }
      if (method === 'DELETE') {
        await rm(file, { force: true });
        sendJson(res, 200, { ok: true });
        return;
      }
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
  }

  sendJson(res, 404, { error: 'Not found' });
}

export interface CityDataPluginOptions {
  /** Folder that holds city.json and Places/. Defaults to <app root>/Data. */
  dataDir?: string;
}

export function cityDataPlugin(options: CityDataPluginOptions = {}): Plugin {
  const dataDir =
    options.dataDir ?? path.resolve(fileURLToPath(new URL('.', import.meta.url)), 'Data');

  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    const url = req.url ?? '';
    if (
      url !== CITY_API_BASE &&
      !url.startsWith(`${CITY_API_BASE}?`) &&
      url !== PLACES_API_BASE &&
      !url.startsWith(`${PLACES_API_BASE}/`) &&
      !url.startsWith(`${PLACES_API_BASE}?`)
    ) {
      next();
      return;
    }
    void handleCityDataRequest(req, res, dataDir).catch((error: unknown) => {
      if (!res.headersSent) {
        sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
      } else {
        res.end();
      }
    });
  };

  return {
    name: 'street-view-city-data',
    configureServer(server) {
      server.middlewares.use(middleware);
      server.config.logger.info(`  ➜  City data files (real files): ${dataDir}`);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
