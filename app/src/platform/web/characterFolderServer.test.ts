import { createServer, request as httpRequest, type Server } from 'node:http';
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleCharacterRequest } from '../../../vite-plugin-character-folders';
import { createHttpCharacterFolders } from './httpCharacterFolders';
import type { CharacterFolderStore } from '../types';

/** Tiny Node-http fetch shim so jsdom Blobs never cross into undici. */
function blobToBuffer(blob: Blob): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(Buffer.from(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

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
            blob: async () =>
              new Blob([buffer], {
                type: String(headers['content-type'] ?? 'application/octet-stream'),
              }),
          } as unknown as Response);
        });
      },
    );
    req.on('error', reject);
    void (async () => {
      const body = init.body;
      if (typeof body === 'string') {
        req.write(body);
      } else if (body instanceof Blob) {
        req.write(await blobToBuffer(body));
      }
      req.end();
    })().catch(reject);
  });
}

let server: Server;
let baseUrl = '';
let dataDir = '';
let openedFolders: string[] = [];

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'sv-characters-'));
  openedFolders = [];
  server = createServer((req, res) => {
    void handleCharacterRequest(req, res, dataDir, (dir) => openedFolders.push(dir));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  baseUrl = `http://127.0.0.1:${address.port}/__sv/characters`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(dataDir, { recursive: true, force: true });
});

describe('character folder API + real filesystem', () => {
  it('stores characters as real folders: <dataDir>/<id>/character.json and images/', async () => {
    const fs: CharacterFolderStore = createHttpCharacterFolders(baseUrl, nodeFetch as typeof fetch);
    expect(fs.kind).toBe('filesystem');
    expect(await fs.listIds()).toEqual([]);

    // A stray folder without character.json is not a character.
    await mkdir(path.join(dataDir, 'stray'), { recursive: true });
    expect(await fs.listIds()).toEqual([]);

    const json = '{"schemaVersion":1,"id":"maya_chen","name":"Maya Chen"}';
    await fs.writeJson('maya_chen', json);

    // Real file on disk.
    expect(await readFile(path.join(dataDir, 'maya_chen', 'character.json'), 'utf8')).toBe(json);
    expect(await fs.listIds()).toEqual(['maya_chen']);
    expect(await fs.readJson('maya_chen')).toBe(json);
    expect(await fs.readJson('missing')).toBeNull();

    // Images are written to <dataDir>/<id>/images/.
    const portrait = new Blob(['portrait-bytes'], { type: 'image/png' });
    const scene = new Blob(['scene-bytes'], { type: 'image/jpeg' });
    await fs.writeImage('maya_chen', 'portrait.png', portrait);
    await fs.writeImage('maya_chen', 'scene.jpg', scene);

    expect(await readdir(path.join(dataDir, 'maya_chen', 'images'))).toEqual([
      'portrait.png',
      'scene.jpg',
    ]);
    expect(
      (await readFile(path.join(dataDir, 'maya_chen', 'images', 'portrait.png'))).toString('utf8'),
    ).toBe('portrait-bytes');
    expect(await fs.listImages('maya_chen')).toEqual(['portrait.png', 'scene.jpg']);
    const readBack = await fs.readImage('maya_chen', 'portrait.png');
    expect(readBack).not.toBeNull();
    expect(Buffer.from(await blobToBuffer(readBack!)).toString('utf8')).toBe('portrait-bytes');
    expect(await fs.readImage('maya_chen', 'missing.png')).toBeNull();
    expect(await fs.listImages('missing')).toEqual([]);

    // Deleting an image removes the real file.
    await fs.deleteImage('maya_chen', 'scene.jpg');
    expect(await fs.listImages('maya_chen')).toEqual(['portrait.png']);
    expect(await readdir(path.join(dataDir, 'maya_chen', 'images'))).toEqual(['portrait.png']);

    // Removing the character deletes the whole folder on disk.
    await fs.removeFolder('maya_chen');
    await expect(stat(path.join(dataDir, 'maya_chen'))).rejects.toThrow();
    expect(await fs.listIds()).toEqual([]);
    expect(await fs.readJson('maya_chen')).toBeNull();
    // Removing a missing folder is harmless.
    await expect(fs.removeFolder('maya_chen')).resolves.toBeUndefined();
  });

  it('opens an existing character folder in the OS file manager via POST .../open', async () => {
    await nodeFetch(`${baseUrl}/maya/character.json`, { method: 'PUT', body: '{}' });

    const openRes = await nodeFetch(`${baseUrl}/maya/open`, { method: 'POST' });
    expect(openRes.status).toBe(200);
    expect(JSON.parse(await openRes.text())).toEqual({ ok: true, dir: path.join(dataDir, 'maya') });
    expect(openedFolders).toEqual([path.join(dataDir, 'maya')]);

    const missing = await nodeFetch(`${baseUrl}/nobody/open`, { method: 'POST' });
    expect(missing.status).toBe(404);
    expect(openedFolders).toHaveLength(1);

    const wrongMethod = await nodeFetch(`${baseUrl}/maya/open`);
    expect(wrongMethod.status).toBe(405);
  });

  it('rejects invalid ids, file names, methods and unknown routes', async () => {
    const jsonOf = async (url: string) => {
      const res = await nodeFetch(url);
      return { status: res.status, body: JSON.parse(await res.text()) as { error?: string } };
    };

    expect((await jsonOf(`${baseUrl}/Bad-Id/character.json`)).status).toBe(400);
    expect((await jsonOf(`${baseUrl}/maya/other/file`)).status).toBe(404);
    expect((await jsonOf(`${baseUrl}/maya/images/bad%20name.png`)).status).toBe(400);
    expect((await jsonOf(`${baseUrl}/maya/images/..png`)).status).toBe(400);
    expect(
      (await jsonOf('http://127.0.0.1:' + new URL(baseUrl).port + '/__sv/characters-extra')).status,
    ).toBe(404);

    const post = await nodeFetch(`${baseUrl}/maya/character.json`, { method: 'POST', body: '{}' });
    expect(post.status).toBe(405);
    const postRoot = await nodeFetch(baseUrl, { method: 'POST', body: '[]' });
    expect(postRoot.status).toBe(405);
    const deleteJson = await nodeFetch(`${baseUrl}/maya/character.json`, { method: 'DELETE' });
    expect(deleteJson.status).toBe(405);
    expect(await readdir(dataDir)).toEqual([]);
  });
});
