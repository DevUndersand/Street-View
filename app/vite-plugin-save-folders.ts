import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/**
 * Street View — save files on the local filesystem.
 *
 * Maps the saves API to one folder per save under <app root>/Saves:
 *
 *   Saves/<id>/save.json    the live GameSave record (JSON)
 *   Saves/<id>/slots.json   rolling auto/manual save slots (JSON)
 *
 * Served at /__sv/saves by the Vite dev server and preview server. Static
 * hosting without the plugin falls back to browser-local storage in the web
 * adapter.
 */

export const SAVES_API_BASE = '/__sv/saves';
const SAVE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/;
const SAVE_FILES = new Set(['save.json', 'slots.json']);
const MAX_BODY_BYTES = 40 * 1024 * 1024;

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

async function listSaveIds(savesDir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(savesDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const ids: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !SAVE_ID_RE.test(entry.name)) continue;
    try {
      const info = await stat(path.join(savesDir, entry.name, 'save.json'));
      if (info.isFile()) ids.push(entry.name);
    } catch {
      /* folder without save.json — not a save */
    }
  }
  return ids.sort();
}

export async function handleSaveDataRequest(
  req: IncomingMessage,
  res: ServerResponse,
  savesDir: string,
): Promise<void> {
  const method = req.method ?? 'GET';
  const url = new URL(req.url ?? '/', 'http://localhost');
  const pathname = url.pathname;

  if (pathname === SAVES_API_BASE) {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    sendJson(res, 200, await listSaveIds(savesDir));
    return;
  }
  if (!pathname.startsWith(`${SAVES_API_BASE}/`)) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }

  const rest = pathname.slice(SAVES_API_BASE.length).replace(/^\/+/, '');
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
  if (!SAVE_ID_RE.test(id)) {
    sendJson(res, 400, { error: 'Invalid save id' });
    return;
  }
  const dir = path.join(savesDir, id);

  // DELETE /__sv/saves/<id> — remove the whole save folder.
  if (parts.length === 1) {
    if (method !== 'DELETE') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    await rm(dir, { recursive: true, force: true });
    sendJson(res, 200, { ok: true });
    return;
  }

  if (parts.length === 2 && SAVE_FILES.has(parts[1] ?? '')) {
    const fileName = parts[1] as string;
    const file = path.join(dir, fileName);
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
        sendJson(res, 400, { error: `${fileName} must be valid JSON` });
        return;
      }
      await mkdir(dir, { recursive: true });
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

  sendJson(res, 404, { error: 'Not found' });
}

export interface SaveFoldersPluginOptions {
  /** Folder that holds one subfolder per save. Defaults to <app root>/Saves. */
  savesDir?: string;
}

export function saveFoldersPlugin(options: SaveFoldersPluginOptions = {}): Plugin {
  const savesDir =
    options.savesDir ?? path.resolve(fileURLToPath(new URL('.', import.meta.url)), 'Saves');

  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    const url = req.url ?? '';
    if (
      url !== SAVES_API_BASE &&
      !url.startsWith(`${SAVES_API_BASE}?`) &&
      !url.startsWith(`${SAVES_API_BASE}/`)
    ) {
      next();
      return;
    }
    void handleSaveDataRequest(req, res, savesDir).catch((error: unknown) => {
      if (!res.headersSent) {
        sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
      } else {
        res.end();
      }
    });
  };

  return {
    name: 'street-view-save-folders',
    configureServer(server) {
      server.middlewares.use(middleware);
      server.config.logger.info(`  ➜  Save files (real files): ${savesDir}`);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
