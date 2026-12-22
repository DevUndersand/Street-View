import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/**
 * Street View — real per-character folders on the local filesystem.
 *
 * Maps the app's character-folder API to plain files under <app root>/Data/Characters:
 *
 *   Data/Characters/<id>/character.json
 *   Data/Characters/<id>/images/<file>
 *
 * Served at /__sv/characters by the Vite dev server and preview server so the
 * browser app can read/write real folders while running locally. On static
 * hosting (or a desktop shell) the app falls back to browser storage / native fs.
 */

export const CHARACTERS_API_BASE = '/__sv/characters';
const ID_RE = /^[a-z][a-z0-9_]{0,47}$/;
const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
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

function sendText(res: ServerResponse, status: number, text: string): void {
  res.statusCode = status;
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

async function listCharacterIds(dataDir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dataDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const ids: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !ID_RE.test(entry.name)) continue;
    try {
      const info = await stat(path.join(dataDir, entry.name, 'character.json'));
      if (info.isFile()) ids.push(entry.name);
    } catch {
      /* folder without character.json */
    }
  }
  return ids.sort();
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

export type FolderOpener = (dir: string) => void;

/** Open a folder in Explorer / Finder / the default Linux file manager. */
export function openFolderInFileManager(dir: string): void {
  const command =
    process.platform === 'win32'
      ? 'explorer.exe'
      : process.platform === 'darwin'
        ? 'open'
        : 'xdg-open';
  try {
    const child = spawn(command, [dir], { detached: true, stdio: 'ignore' });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    /* no file manager available — the folder path is still on disk */
  }
}

export async function handleCharacterRequest(
  req: IncomingMessage,
  res: ServerResponse,
  dataDir: string,
  openFolder: FolderOpener = openFolderInFileManager,
): Promise<void> {
  const method = req.method ?? 'GET';
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname !== CHARACTERS_API_BASE && !url.pathname.startsWith(`${CHARACTERS_API_BASE}/`)) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }
  const rest = url.pathname.slice(CHARACTERS_API_BASE.length).replace(/^\/+/, '');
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

  // GET /__sv/characters → ids of folders that contain character.json
  if (parts.length === 0) {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    sendJson(res, 200, await listCharacterIds(dataDir));
    return;
  }

  const id = parts[0] ?? '';
  if (!ID_RE.test(id)) {
    sendJson(res, 400, { error: 'Invalid character id' });
    return;
  }
  const dir = path.join(dataDir, id);

  // DELETE /__sv/characters/<id> → remove the whole character folder
  if (parts.length === 1) {
    if (method !== 'DELETE') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    await rm(dir, { recursive: true, force: true });
    sendJson(res, 200, { ok: true });
    return;
  }

  // POST /__sv/characters/<id>/open → reveal the character folder in the OS file manager
  if (parts.length === 2 && parts[1] === 'open') {
    if (method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    try {
      const info = await stat(dir);
      if (!info.isDirectory()) {
        sendJson(res, 404, { error: 'Folder not found' });
        return;
      }
    } catch (error) {
      if (isMissing(error)) sendJson(res, 404, { error: 'Folder not found' });
      else throw error;
      return;
    }
    openFolder(dir);
    sendJson(res, 200, { ok: true, dir });
    return;
  }

  // /__sv/characters/<id>/character.json
  if (parts.length === 2 && parts[1] === 'character.json') {
    const file = path.join(dir, 'character.json');
    if (method === 'GET') {
      try {
        sendText(res, 200, await readFile(file, 'utf8'));
      } catch (error) {
        if (isMissing(error)) sendJson(res, 404, { error: 'Not found' });
        else throw error;
      }
      return;
    }
    if (method === 'PUT') {
      const body = await readBody(req);
      await mkdir(dir, { recursive: true });
      await writeFile(file, body);
      sendJson(res, 200, { ok: true });
      return;
    }
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  // /__sv/characters/<id>/images[/<file>]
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

export interface CharacterFoldersPluginOptions {
  /** Folder that holds one directory per character. Defaults to <app root>/Data/Characters. */
  dataDir?: string;
}

export function characterFoldersPlugin(options: CharacterFoldersPluginOptions = {}): Plugin {
  const dataDir =
    options.dataDir ??
    path.resolve(fileURLToPath(new URL('.', import.meta.url)), 'Data', 'Characters');

  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    if (!req.url || !req.url.startsWith(CHARACTERS_API_BASE)) {
      next();
      return;
    }
    void handleCharacterRequest(req, res, dataDir).catch((error: unknown) => {
      if (!res.headersSent) {
        sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
      } else {
        res.end();
      }
    });
  };

  return {
    name: 'street-view-character-folders',
    configureServer(server) {
      server.middlewares.use(middleware);
      server.config.logger.info(`  ➜  Character folders (real files): ${dataDir}`);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
