import { describe, expect, it, vi } from 'vitest';
import {
  CHARACTERS_API_PATH,
  createHttpCharacterFolders,
  createResolvingCharacterFolders,
} from './httpCharacterFolders';
import { createMemoryCharacterFolders } from './memoryCharacterFolders';
import type { CharacterFolderStore } from '../types';

interface FakeResponseInit {
  status?: number;
  body?: unknown;
  text?: string;
  blobBody?: Blob;
  contentType?: string;
}

function fakeResponse(init: FakeResponseInit = {}): Response {
  const status = init.status ?? 200;
  const headers = new Map<string, string>();
  if (init.contentType) headers.set('content-type', init.contentType);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
    json: async () => {
      if (typeof init.text === 'string') return JSON.parse(init.text);
      return init.body;
    },
    text: async () =>
      typeof init.text === 'string'
        ? init.text
        : init.body === undefined
          ? ''
          : JSON.stringify(init.body),
    blob: async () => init.blobBody ?? new Blob([]),
  } as unknown as Response;
}

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    handler(String(input), init),
  );
  return { fetchImpl: fn as unknown as typeof fetch, calls: fn.mock.calls };
}

describe('createHttpCharacterFolders', () => {
  it('lists ids from the folder API, filtering and sorting the result', async () => {
    const { fetchImpl, calls } = mockFetch(() =>
      fakeResponse({ body: ['zara', 'maya', 'bad id', 7, 'alex'] }),
    );
    const fs = createHttpCharacterFolders(CHARACTERS_API_PATH, fetchImpl);
    expect(fs.kind).toBe('filesystem');
    expect(await fs.listIds()).toEqual(['alex', 'maya', 'zara']);
    expect(String(calls[0]![0])).toBe(CHARACTERS_API_PATH);
  });

  it('reads and writes characters/<id>/character.json', async () => {
    const { fetchImpl, calls } = mockFetch((url, init) => {
      if (init?.method === 'PUT') return fakeResponse({ body: { ok: true } });
      if (url.endsWith('/missing/character.json')) return fakeResponse({ status: 404 });
      return fakeResponse({ text: '{"name":"Maya"}' });
    });
    const fs = createHttpCharacterFolders('http://x/__sv/characters/', fetchImpl);

    expect(await fs.readJson('maya')).toBe('{"name":"Maya"}');
    expect(await fs.readJson('missing')).toBeNull();
    expect(await fs.readJson('../evil')).toBeNull();
    expect(calls[0]![0]).toBe('http://x/__sv/characters/maya/character.json');

    await fs.writeJson('maya', '{"name":"Maya Chen"}');
    const put = calls.find((call) => call[1]?.method === 'PUT');
    expect(put?.[0]).toBe('http://x/__sv/characters/maya/character.json');
    expect(put?.[1]?.body).toBe('{"name":"Maya Chen"}');
    await expect(fs.writeJson('Bad Id', '{}')).rejects.toThrow(/Invalid character folder id/);
  });

  it('lists, reads, writes and deletes images inside characters/<id>/images/', async () => {
    const png = new Blob(['png-bytes'], { type: 'image/png' });
    const { fetchImpl, calls } = mockFetch((url, init) => {
      if (init?.method) return fakeResponse({ body: { ok: true } });
      if (url.endsWith('/images'))
        return fakeResponse({ body: ['scene.jpg', 'portrait.png', '../bad'] });
      if (url.endsWith('missing.png')) return fakeResponse({ status: 404 });
      return fakeResponse({ blobBody: png });
    });
    const fs = createHttpCharacterFolders('/__sv/characters', fetchImpl);

    expect(await fs.listImages('maya')).toEqual(['portrait.png', 'scene.jpg']);
    expect(calls[0]![0]).toBe('/__sv/characters/maya/images');

    const blob = await fs.readImage('maya', 'portrait.png');
    expect(blob).toBe(png);
    expect(await fs.readImage('maya', 'missing.png')).toBeNull();
    expect(await fs.readImage('maya', '../x.png')).toBeNull();
    expect(await fs.readImage('maya', 'a b.png')).toBeNull();

    await fs.writeImage('maya', 'portrait.png', png);
    const put = calls.find((call) => call[1]?.method === 'PUT');
    expect(put?.[0]).toBe('/__sv/characters/maya/images/portrait.png');
    expect(put?.[1]?.body).toBe(png);
    expect((put?.[1]?.headers as Record<string, string>)['Content-Type']).toBe('image/png');

    await fs.deleteImage('maya', 'portrait.png');
    expect(
      calls.some(
        (call) =>
          call[1]?.method === 'DELETE' && call[0] === '/__sv/characters/maya/images/portrait.png',
      ),
    ).toBe(true);
    // Deleting a missing image is not an error.
    const missingDelete = createHttpCharacterFolders(
      '/__sv/characters',
      mockFetch(() => fakeResponse({ status: 404 })).fetchImpl,
    );
    await expect(missingDelete.deleteImage('maya', 'gone.png')).resolves.toBeUndefined();
  });

  it('opens a character folder in the OS file manager (POST .../open)', async () => {
    const { fetchImpl, calls } = mockFetch(() => fakeResponse({ body: { ok: true } }));
    const fs = createHttpCharacterFolders('/__sv/characters', fetchImpl);
    await fs.openFolder!('maya');
    expect(calls[0]![0]).toBe('/__sv/characters/maya/open');
    expect(calls[0]![1]?.method).toBe('POST');
    await expect(fs.openFolder!('../evil')).rejects.toThrow(/Invalid character folder id/);
    const failing = createHttpCharacterFolders(
      '/__sv/characters',
      mockFetch(() => fakeResponse({ status: 404, text: 'Folder not found' })).fetchImpl,
    );
    await expect(failing.openFolder!('gone')).rejects.toThrow(/Opening gone failed \(404\)/);
  });

  it('removes the whole character folder and tolerates a missing one', async () => {
    const { fetchImpl, calls } = mockFetch((url, init) =>
      init?.method === 'DELETE' && url.endsWith('/gone')
        ? fakeResponse({ status: 404 })
        : fakeResponse({ body: { ok: true } }),
    );
    const fs = createHttpCharacterFolders('/__sv/characters', fetchImpl);
    await fs.removeFolder('maya');
    expect(calls[0]![1]?.method).toBe('DELETE');
    expect(calls[0]![0]).toBe('/__sv/characters/maya');
    await expect(fs.removeFolder('gone')).resolves.toBeUndefined();
    await expect(fs.removeFolder('../evil')).rejects.toThrow(/Invalid character folder id/);
  });

  it('surfaces server errors with status and detail', async () => {
    const { fetchImpl } = mockFetch(() => fakeResponse({ status: 500, text: 'disk full' }));
    const fs = createHttpCharacterFolders('/__sv/characters', fetchImpl);
    await expect(fs.writeJson('maya', '{}')).rejects.toThrow(
      /Writing maya\/character\.json failed \(500\): disk full/,
    );
    await expect(fs.listIds()).rejects.toThrow(/failed \(500\)/);
  });
});

describe('createResolvingCharacterFolders', () => {
  it('uses the real-folder API when the probe returns a JSON id list', async () => {
    const fallbackFactory = vi.fn(() => createMemoryCharacterFolders());
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url === CHARACTERS_API_PATH)
        return fakeResponse({ body: ['maya'], contentType: 'application/json; charset=utf-8' });
      if (url.endsWith('/images')) return fakeResponse({ body: [] });
      return fakeResponse({ text: '{}' });
    });
    const fs = createResolvingCharacterFolders(fallbackFactory, fetchImpl);

    // Probe + list.
    expect(await fs.listIds()).toEqual(['maya']);
    expect(fs.kind).toBe('filesystem');
    expect(fallbackFactory).not.toHaveBeenCalled();
    // Real API used for the next operation (probe + list + read = 3 calls; the probe is not repeated).
    await fs.readJson('maya');
    expect(calls).toHaveLength(3);
    expect(calls[0]![0]).toBe(CHARACTERS_API_PATH);
    expect(calls[1]![0]).toBe(CHARACTERS_API_PATH);
    expect(calls[2]![0]).toBe(`${CHARACTERS_API_PATH}/maya/character.json`);
  });

  it('falls back to the local store when no folder API is served (e.g. static hosting HTML)', async () => {
    const memory: CharacterFolderStore = createMemoryCharacterFolders();
    const fallbackFactory = vi.fn(() => memory);
    const { fetchImpl, calls } = mockFetch(() =>
      fakeResponse({ status: 200, text: '<!doctype html>', contentType: 'text/html' }),
    );
    const fs = createResolvingCharacterFolders(fallbackFactory, fetchImpl);

    // Only the probe hits the network; everything else goes to the fallback store.
    await fs.writeJson('maya', '{"name":"Maya"}');
    expect(fs.kind).toBe('memory');
    expect(fallbackFactory).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
    expect(await fs.listIds()).toEqual(['maya']);
    expect(await fs.readJson('maya')).toBe('{"name":"Maya"}');
    expect(memory.kind).toBe('memory');
    // Browser-only fallbacks cannot reveal a folder in the OS file manager.
    await expect(fs.openFolder!('maya')).rejects.toThrow(/local folder server/);
  });

  it('falls back when the probe network call rejects', async () => {
    const fallbackFactory = vi.fn(() => createMemoryCharacterFolders());
    const { fetchImpl } = mockFetch(() => {
      throw new Error('offline');
    });
    const fs = createResolvingCharacterFolders(fallbackFactory, fetchImpl);
    expect(await fs.listIds()).toEqual([]);
    expect(fs.kind).toBe('memory');
    expect(fallbackFactory).toHaveBeenCalledTimes(1);
  });
});
