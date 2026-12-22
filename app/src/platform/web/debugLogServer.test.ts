import { createServer, request as httpRequest, type Server } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LlmDebugRequestEntry } from '@/ai/debugLogEntry';
import { formatDebugLogJson, handleDebugLogRequest } from '../../../vite-plugin-debug-log';
import { createHttpDebugLog, createMemoryDebugLog } from './debugLogStore';

function nodeFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(String(input), 'http://127.0.0.1');
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method: init.method ?? 'GET',
        headers: init.headers as Record<string, string> | undefined,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          const status = res.statusCode ?? 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            text: async () => buffer.toString('utf8'),
            json: async () => JSON.parse(buffer.toString('utf8')),
          } as unknown as Response);
        });
      },
    );
    req.on('error', reject);
    if (typeof init.body === 'string') req.write(init.body);
    req.end();
  });
}

function entry(n: number): LlmDebugRequestEntry {
  return {
    timestamp: `2026-12-19T10:00:${String(n).padStart(2, '0')}.000Z`,
    durationMs: n,
    providerUrl: 'https://api.example.com/v1',
    request: {
      model: 'test-model',
      messages: [{ role: 'user', content: `Hello ${n}` }],
      temperature: 0.9,
      max_tokens: 8000,
      stream: false,
    },
    ok: true,
    status: 200,
    response: { choices: [{ message: { content: `Reply ${n}` } }] },
  };
}

let server: Server;
let baseUrl = '';
let tempDir = '';
let logFile = '';

beforeEach(async () => {
  tempDir = await mkdtemp(path.join(tmpdir(), 'sv-debug-log-'));
  logFile = path.join(tempDir, 'debug.json');
  server = createServer((req, res) => {
    void handleDebugLogRequest(req, res, logFile);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(tempDir, { recursive: true, force: true });
});

describe('debug.json API + real filesystem', () => {
  it('appends LLM request entries and keeps only the newest 20 in debug.json', async () => {
    const absoluteFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      nodeFetch(new URL(String(input), baseUrl), init)) as typeof fetch;
    const debugLog = createHttpDebugLog(absoluteFetch);

    for (let i = 1; i <= 25; i += 1) await debugLog.record(entry(i));

    const raw = await readFile(logFile, 'utf8');
    expect(raw).toContain('\n  "requests": [');
    const file = JSON.parse(raw) as { requests: LlmDebugRequestEntry[] };
    expect(file.requests).toHaveLength(20);
    expect(file.requests.map((item) => item.durationMs)).toEqual(
      Array.from({ length: 20 }, (_, index) => index + 6),
    );
    expect(file.requests[0]?.request.messages[0]?.content).toBe('Hello 6');
    expect(file.requests[19]).toEqual(entry(25));
  });

  it('merges with existing entries, serves the file on GET and rejects invalid posts', async () => {
    await writeFile(logFile, formatDebugLogJson([entry(1), entry(2)]), 'utf8');
    const absoluteFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      nodeFetch(new URL(String(input), baseUrl), init)) as typeof fetch;
    const debugLog = createHttpDebugLog(absoluteFetch);
    await debugLog.record(entry(3));

    const raw = await readFile(logFile, 'utf8');
    const file = JSON.parse(raw) as { requests: LlmDebugRequestEntry[] };
    expect(file.requests.map((item) => item.durationMs)).toEqual([1, 2, 3]);
    const getRes = await absoluteFetch('/__sv/debug-log');
    expect(getRes.status).toBe(200);
    expect(await getRes.text()).toBe(raw);

    const malformed = await absoluteFetch('/__sv/debug-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    expect(malformed.status).toBe(400);
    const invalid = await absoluteFetch('/__sv/debug-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry: { ...entry(4), request: { model: 'missing fields' } } }),
    });
    expect(invalid.status).toBe(400);
    expect(await readFile(logFile, 'utf8')).toBe(raw);
    const wrongMethod = await absoluteFetch('/__sv/debug-log', { method: 'DELETE' });
    expect(wrongMethod.status).toBe(405);
  });

  it('starts a fresh log when debug.json is corrupt', async () => {
    await writeFile(logFile, '{"requests": [ broken', 'utf8');
    const absoluteFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      nodeFetch(new URL(String(input), baseUrl), init)) as typeof fetch;
    await createHttpDebugLog(absoluteFetch).record(entry(7));
    const file = JSON.parse(await readFile(logFile, 'utf8')) as {
      requests: LlmDebugRequestEntry[];
    };
    expect(file.requests).toEqual([entry(7)]);
  });
});

describe('browser debug-log stores', () => {
  it('caps the memory fallback at 20 entries and surfaces write failures', async () => {
    const memory = createMemoryDebugLog();
    for (let i = 1; i <= 23; i += 1) await memory.record(entry(i));
    expect((await memory.read()).map((item) => item.durationMs)).toEqual(
      Array.from({ length: 20 }, (_, index) => index + 4),
    );

    const failingFetch = (async () => ({
      ok: false,
      status: 500,
      text: async () => 'disk full',
    })) as unknown as typeof fetch;
    await expect(createHttpDebugLog(failingFetch).record(entry(1))).rejects.toThrow(
      /Writing debug\.json failed \(500\): disk full/,
    );
  });
});
