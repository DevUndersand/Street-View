import { createServer, request as httpRequest, type Server } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleSaveDataRequest } from '../../../vite-plugin-save-folders';
import type { KeyValueStorage } from '../types';
import {
  SAVES_API_PATH,
  createHttpSaveFolders,
  createKvSaveFolders,
  createResolvingSaveFolders,
} from './saveFolders';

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
          const headers = res.headers;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            headers: {
              get: (name: string) => {
                const value = headers[name.toLowerCase()];
                return Array.isArray(value) ? value.join(', ') : (value ?? null);
              },
            },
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

function memoryKv(): KeyValueStorage {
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

let server: Server;
let baseUrl = '';
let savesDir = '';

beforeEach(async () => {
  savesDir = await mkdtemp(path.join(tmpdir(), 'sv-saves-'));
  server = createServer((req, res) => {
    void handleSaveDataRequest(req, res, savesDir);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(savesDir, { recursive: true, force: true });
});

describe('save folders API + real filesystem', () => {
  it('stores one folder per save with save.json and slots.json', async () => {
    const absoluteFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      nodeFetch(new URL(String(input), baseUrl), init)) as typeof fetch;
    const saves = createHttpSaveFolders(absoluteFetch);
    expect(saves.kind).toBe('filesystem');
    expect(await saves.listIds()).toEqual([]);

    // Stray folders without save.json are not saves.
    await mkdir(path.join(savesDir, 'stray'), { recursive: true });
    expect(await saves.listIds()).toEqual([]);

    const record = { schemaVersion: 6, id: 'save_maya', title: 'Maya Story' };
    await saves.writeRecord('save_maya', record);
    expect(await readFile(path.join(savesDir, 'save_maya', 'save.json'), 'utf8')).toContain(
      '"title": "Maya Story"',
    );
    expect(await saves.listIds()).toEqual(['save_maya']);
    expect(await saves.readRecord('save_maya')).toEqual(record);
    expect(await saves.readRecord('missing')).toBeNull();

    const slots = { schemaVersion: 1, auto: [{ id: 'auto_1' }], manual: [] };
    await saves.writeSlots('save_maya', slots);
    expect(await saves.readSlots('save_maya')).toEqual(slots);
    expect(await saves.readSlots('missing')).toBeNull();

    await saves.removeSlots('save_maya');
    expect(await saves.readSlots('save_maya')).toBeNull();
    expect(await saves.readRecord('save_maya')).toEqual(record);

    // Invalid ids and invalid JSON are rejected.
    await expect(saves.writeRecord('../escape', record)).rejects.toThrow('Invalid save id');
    const bad = await absoluteFetch(`${baseUrl}${SAVES_API_PATH}/save_bad/save.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    expect(bad.status).toBe(400);
    const badPath = await absoluteFetch(`${baseUrl}${SAVES_API_PATH}/..%2Fsave.json`);
    expect(badPath.status).toBe(400);

    await saves.writeRecord('save_second', { id: 'save_second' });
    expect(await saves.listIds()).toEqual(['save_maya', 'save_second']);
    await saves.removeFolder('save_maya');
    expect(await saves.listIds()).toEqual(['save_second']);
    await expect(stat(path.join(savesDir, 'save_maya'))).rejects.toThrow();
  });

  it('migrates legacy browser-local saves into app/Saves folders once filesystem storage is available', async () => {
    const kv = memoryKv();
    const fallback = createKvSaveFolders(kv);
    const legacyRecord = { schemaVersion: 6, id: 'save_old', cash: 4200 };
    const legacySlots = { schemaVersion: 1, auto: [], manual: [] };
    await fallback.writeRecord('save_old', legacyRecord);
    await fallback.writeSlots('save_old', legacySlots);
    expect(await fallback.listIds()).toEqual(['save_old']);

    const absoluteFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      nodeFetch(new URL(String(input), baseUrl), init)) as typeof fetch;
    const resolved = createResolvingSaveFolders(fallback, absoluteFetch);
    expect(await resolved.listIds()).toEqual(['save_old']);
    expect(resolved.kind).toBe('filesystem');

    // Save now lives under app/Saves/<id>/ and the legacy KV copies were cleared.
    expect(
      JSON.parse(await readFile(path.join(savesDir, 'save_old', 'save.json'), 'utf8')),
    ).toEqual(legacyRecord);
    expect(
      JSON.parse(await readFile(path.join(savesDir, 'save_old', 'slots.json'), 'utf8')),
    ).toEqual(legacySlots);
    expect(await fallback.listIds()).toEqual([]);
    expect(await kv.get('lantern.save.v1:save_old')).toBeNull();

    await resolved.writeRecord('save_new', { id: 'save_new' });
    expect(await resolved.listIds()).toEqual(['save_new', 'save_old']);
    expect(await kv.get('lantern.save.v1:save_new')).toBeNull();
  });
});
