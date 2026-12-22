import { createServer, request as httpRequest, type Server } from 'node:http';
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleCityDataRequest } from '../../../vite-plugin-city-data';
import { createHttpCityStore, createHttpPlaceFolders } from './cityFileStores';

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

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'sv-city-'));
  server = createServer((req, res) => {
    void handleCityDataRequest(req, res, dataDir);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(dataDir, { recursive: true, force: true });
});

describe('city data API + real filesystem', () => {
  it('stores Data/city.json and rejects corrupt JSON', async () => {
    const absoluteFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      nodeFetch(new URL(String(input), baseUrl), init)) as typeof fetch;
    const cityStore = createHttpCityStore(absoluteFetch);
    expect(cityStore.kind).toBe('filesystem');
    expect(await cityStore.read()).toBeNull();

    const text = '{"schemaVersion":1,"cityName":"Harbor City","premise":"{{city}} premise"}';
    await cityStore.write(text);
    expect(await readFile(path.join(dataDir, 'city.json'), 'utf8')).toBe(text);
    expect(await cityStore.read()).toBe(text);

    await expect(cityStore.write('{not json')).rejects.toThrow(/city\.json must be valid JSON/);
    expect(await readFile(path.join(dataDir, 'city.json'), 'utf8')).toBe(text);

    await cityStore.remove();
    expect(await cityStore.read()).toBeNull();
    await expect(stat(path.join(dataDir, 'city.json'))).rejects.toThrow();
  });

  it('stores one folder per place with place.json and images/ on disk', async () => {
    const absoluteFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      nodeFetch(new URL(String(input), baseUrl), init)) as typeof fetch;
    const places = createHttpPlaceFolders(absoluteFetch);
    expect(places.kind).toBe('filesystem');
    expect(await places.listIds()).toEqual([]);

    const placesDir = path.join(dataDir, 'Places');
    // A stray folder without place.json is not a place.
    await mkdir(path.join(placesDir, 'stray'), { recursive: true });
    expect(await places.listIds()).toEqual([]);

    const json = '{"schemaVersion":1,"id":"corner_cafe","name":"The Corner Café"}';
    await places.writeJson('corner_cafe', json);
    expect(await readFile(path.join(placesDir, 'corner_cafe', 'place.json'), 'utf8')).toBe(json);
    expect(await places.listIds()).toEqual(['corner_cafe']);
    expect(await places.readJson('corner_cafe')).toBe(json);
    expect(await places.readJson('missing')).toBeNull();

    // Background images live in one images/ folder per place.
    const morning = new Blob(['morning-bytes'], { type: 'image/png' });
    const night = new Blob(['night-bytes'], { type: 'image/jpeg' });
    await places.writeImage('corner_cafe', 'morning-window.png', morning);
    await places.writeImage('corner_cafe', 'night-window.jpg', night);
    expect(await readdir(path.join(placesDir, 'corner_cafe', 'images'))).toEqual([
      'morning-window.png',
      'night-window.jpg',
    ]);
    expect(await places.listImages('corner_cafe')).toEqual([
      'morning-window.png',
      'night-window.jpg',
    ]);
    expect(await (await places.readImage('corner_cafe', 'morning-window.png'))!.text()).toBe(
      'morning-bytes',
    );
    expect(await places.readImage('corner_cafe', 'missing.png')).toBeNull();
    expect(await places.readImage('corner_cafe', '../place.json')).toBeNull();
    await expect(places.writeImage('corner_cafe', '../escape.png', morning)).rejects.toThrow(
      'Invalid image file name',
    );

    await places.deleteImage('corner_cafe', 'night-window.jpg');
    expect(await places.listImages('corner_cafe')).toEqual(['morning-window.png']);
    expect(await readdir(path.join(placesDir, 'corner_cafe', 'images'))).toEqual([
      'morning-window.png',
    ]);

    // Removing the folder removes place.json and every image, leaving other places.
    await places.writeJson('old_town_diner', '{"id":"old_town_diner","name":"Diner"}');
    await places.removeFolder('corner_cafe');
    expect(await places.listIds()).toEqual(['old_town_diner']);
    await expect(stat(path.join(placesDir, 'corner_cafe'))).rejects.toThrow();
  });

  it('stores generated temporary locations under Places/Temporary locations as JSON files', async () => {
    const absoluteFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      nodeFetch(new URL(String(input), baseUrl), init)) as typeof fetch;
    const places = createHttpPlaceFolders(absoluteFetch);
    const json = JSON.stringify({
      schemaVersion: 1,
      id: 'the_ember_room',
      name: 'The Ember Room',
      backdrop: 'bar',
      icon: 'drink',
      color: '#b76e4a',
      summary: 'A low-lit listening room above a laundromat.',
      description: 'Warm lamps and worn velvet benches.',
      images: [],
      minorCharacters: [],
    });
    await places.writeTemporaryLocation('the_ember_room', json);
    const file = path.join(dataDir, 'Places', 'Temporary locations', 'the_ember_room.json');
    expect(await readFile(file, 'utf8')).toBe(json);
    expect(await places.listIds()).toEqual([]);
    await expect(places.writeTemporaryLocation('Bad-Id', '{}')).rejects.toThrow(
      'Invalid temporary location id',
    );
    const bad = await absoluteFetch(
      `${baseUrl}/__sv/places/Temporary%20locations/the_ember_room.json`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: '{not json',
      },
    );
    expect(bad.status).toBe(400);
    expect(await readFile(file, 'utf8')).toBe(json);
  });

  it('stores one placeholder per type/time in per-type subfolders', async () => {
    const absoluteFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      nodeFetch(new URL(String(input), baseUrl), init)) as typeof fetch;
    const places = createHttpPlaceFolders(absoluteFetch);
    const folder = path.join(dataDir, 'Places', 'Placeholders');
    expect(await places.listPlaceholderImages()).toEqual([]);

    const png = new Blob(['cafe-morning-png'], { type: 'image/png' });
    await places.writePlaceholderImage('cafe/morning.png', png);
    expect(await readFile(path.join(folder, 'cafe', 'morning.png'), 'utf8')).toBe(
      'cafe-morning-png',
    );
    expect(await places.listPlaceholderImages()).toEqual(['cafe/morning.png']);
    expect(await (await places.readPlaceholderImage('cafe/morning.png'))!.text()).toBe(
      'cafe-morning-png',
    );
    expect(await places.readPlaceholderImage('cafe/missing.png')).toBeNull();
    expect(await places.readPlaceholderImage('../evil.png')).toBeNull();
    expect(await places.readPlaceholderImage('cafe/../evil.png')).toBeNull();

    // Another time in the same type gets its own file in that type's subfolder.
    await places.writePlaceholderImage(
      'cafe/evening.png',
      new Blob(['cafe-evening'], { type: 'image/png' }),
    );
    expect(await readdir(path.join(folder, 'cafe'))).toEqual(['evening.png', 'morning.png']);
    expect(await places.listPlaceholderImages()).toEqual(['cafe/evening.png', 'cafe/morning.png']);

    // Replacing one slot with another extension keeps just one file for that slot.
    const jpg = new Blob(['cafe-morning-jpg'], { type: 'image/jpeg' });
    await places.writePlaceholderImage('cafe/morning.jpg', jpg);
    expect(await readdir(path.join(folder, 'cafe'))).toEqual(['evening.png', 'morning.jpg']);
    expect(await places.listPlaceholderImages()).toEqual(['cafe/evening.png', 'cafe/morning.jpg']);
    expect(await (await places.readPlaceholderImage('cafe/morning.jpg'))!.text()).toBe(
      'cafe-morning-jpg',
    );

    // Another type lives in its own subfolder; deleting removes just that file.
    await places.writePlaceholderImage(
      'park/morning.webp',
      new Blob(['park-morning'], { type: 'image/webp' }),
    );
    expect(await readdir(folder)).toEqual(['cafe', 'park']);
    expect(await places.listPlaceholderImages()).toEqual([
      'cafe/evening.png',
      'cafe/morning.jpg',
      'park/morning.webp',
    ]);
    await places.deletePlaceholderImage('cafe/evening.png');
    expect(await places.listPlaceholderImages()).toEqual(['cafe/morning.jpg', 'park/morning.webp']);
    expect(await places.readPlaceholderImage('cafe/evening.png')).toBeNull();
    expect(await places.listIds()).toEqual([]);

    await expect(places.writePlaceholderImage('../evil.png', png)).rejects.toThrow(
      'Invalid placeholder image path',
    );
    await expect(places.writePlaceholderImage('cafe/../evil.png', png)).rejects.toThrow(
      'Invalid placeholder image path',
    );
    const badFile = await absoluteFetch(`${baseUrl}/__sv/places/Placeholders/cafe/..%2Fevil.png`, {
      method: 'PUT',
      body: new Blob(['nope']),
    });
    expect(badFile.status).toBe(400);
    const badType = await absoluteFetch(
      `${baseUrl}/__sv/places/Placeholders/Bad-Type/morning.png`,
      { method: 'PUT', body: new Blob(['nope']) },
    );
    expect(badType.status).toBe(400);
    const badList = await absoluteFetch(`${baseUrl}/__sv/places/Placeholders`, {
      method: 'POST',
      body: 'x',
    });
    expect(badList.status).toBe(405);
  });

  it('rejects invalid ids, missing files and bad place.json payloads', async () => {
    const absoluteFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      nodeFetch(new URL(String(input), baseUrl), init)) as typeof fetch;
    const places = createHttpPlaceFolders(absoluteFetch);
    await expect(places.writeJson('Bad-Id', '{}')).rejects.toThrow('Invalid place id');
    expect(await places.readJson('missing')).toBeNull();
    expect(await places.listImages('missing')).toEqual([]);

    // Writing place.json over HTTP validates JSON and requires a known id.
    const bad = await absoluteFetch(`${baseUrl}/__sv/places/new_place/place.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    expect(bad.status).toBe(400);
    const invalidId = await absoluteFetch(`${baseUrl}/__sv/places/Bad-Id`, { method: 'DELETE' });
    expect(invalidId.status).toBe(400);
  });
});
