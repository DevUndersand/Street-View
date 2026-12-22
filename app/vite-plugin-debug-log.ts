import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import {
  LLM_DEBUG_LOG_MAX_REQUESTS,
  isLlmDebugRequestEntry,
  type LlmDebugLogFile,
  type LlmDebugRequestEntry,
} from './src/ai/debugLogEntry';

/**
 * Street View - rolling LLM request debug log on the local filesystem.
 *
 * Keeps the newest 20 chat requests in <app root>/debug.json:
 *
 *   {
 *     "requests": [
 *       { "timestamp": "...", "providerUrl": "...", "request": { ... }, "response": { ... } }
 *     ]
 *   }
 *
 * Served at /__sv/debug-log by the Vite dev and preview servers. The browser
 * posts one structured entry per LLM call (including failed calls and repair
 * retries); the plugin appends it, trims to 20 and rewrites the file. Static
 * hosting falls back to an in-memory store in the browser.
 */

export const DEBUG_LOG_API_BASE = '/__sv/debug-log';
const MAX_BODY_BYTES = 5 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as NodeJS.ErrnoException).code === 'ENOENT'
  );
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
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

/** Pretty JSON file content for the newest 20 entries (or fewer). */
export function formatDebugLogJson(entries: readonly LlmDebugRequestEntry[]): string {
  const file: LlmDebugLogFile = {
    requests: entries.slice(-LLM_DEBUG_LOG_MAX_REQUESTS),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** Read existing entries; a missing, empty or corrupt file starts fresh. */
export async function readDebugLogEntries(logFile: string): Promise<LlmDebugRequestEntry[]> {
  let text: string;
  try {
    text = await readFile(logFile, 'utf8');
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (Array.isArray(parsed)) return parsed.filter(isLlmDebugRequestEntry);
  if (isRecord(parsed) && Array.isArray(parsed.requests)) {
    return parsed.requests.filter(isLlmDebugRequestEntry);
  }
  return [];
}

/** Append one entry, keep only the newest 20 and rewrite debug.json. */
export async function appendDebugLogEntry(
  logFile: string,
  entry: LlmDebugRequestEntry,
): Promise<number> {
  const existing = await readDebugLogEntries(logFile);
  const next = [...existing, entry].slice(-LLM_DEBUG_LOG_MAX_REQUESTS);
  await mkdir(path.dirname(logFile), { recursive: true });
  await writeFile(logFile, formatDebugLogJson(next), 'utf8');
  return next.length;
}

export async function handleDebugLogRequest(
  req: IncomingMessage,
  res: ServerResponse,
  logFile: string,
): Promise<void> {
  const method = req.method ?? 'GET';
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname !== DEBUG_LOG_API_BASE) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }

  if (method === 'GET') {
    try {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(await readFile(logFile, 'utf8'));
    } catch (error) {
      if (isMissing(error)) sendJson(res, 404, { error: 'Not found' });
      else throw error;
    }
    return;
  }

  if (method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  let body: Buffer;
  try {
    body = await readBody(req);
  } catch (error) {
    if (error instanceof Error && error.message === 'Payload too large') {
      sendJson(res, 413, { error: 'Payload too large' });
      return;
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString('utf8'));
  } catch {
    sendJson(res, 400, { error: 'Expected JSON' });
    return;
  }
  const entry = isRecord(parsed) ? parsed.entry : undefined;
  if (!isLlmDebugRequestEntry(entry)) {
    sendJson(res, 400, { error: 'Expected JSON with a valid LLM request entry' });
    return;
  }

  const count = await appendDebugLogEntry(logFile, entry);
  sendJson(res, 200, { ok: true, count });
}

export interface DebugLogPluginOptions {
  /** File that keeps the newest 20 entries. Defaults to <app root>/debug.json. */
  logFile?: string;
}

export function debugLogPlugin(options: DebugLogPluginOptions = {}): Plugin {
  const logFile =
    options.logFile ?? path.resolve(fileURLToPath(new URL('.', import.meta.url)), 'debug.json');

  let queue: Promise<void> = Promise.resolve();
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    const url = req.url ?? '';
    if (
      url !== DEBUG_LOG_API_BASE &&
      !url.startsWith(`${DEBUG_LOG_API_BASE}?`) &&
      !url.startsWith(`${DEBUG_LOG_API_BASE}/`)
    ) {
      next();
      return;
    }
    const task = queue.then(() => handleDebugLogRequest(req, res, logFile));
    queue = task.then(
      () => undefined,
      (error: unknown) => {
        if (!res.headersSent) {
          sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
        } else {
          res.end();
        }
      },
    );
  };

  return {
    name: 'street-view-debug-log',
    configureServer(server) {
      server.middlewares.use(middleware);
      server.config.logger.info(`  LLM debug log (last 20 requests): ${logFile}`);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
