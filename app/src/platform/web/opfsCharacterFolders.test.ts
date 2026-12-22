import { describe, expect, it } from 'vitest';
import {
  createOpfsCharacterFolders,
  type OpfsDirectoryHandle,
  type OpfsFileHandle,
  type OpfsStorageLike,
  type OpfsWritable,
} from './opfsCharacterFolders';

/* ----------------------------------------------------- in-memory fake OPFS */

class FakeFile implements OpfsFileHandle {
  readonly kind = 'file' as const;
  constructor(
    readonly name: string,
    private readonly parent: FakeDir,
  ) {}

  async getFile(): Promise<File> {
    const value = this.parent.files.get(this.name);
    if (value === undefined) throw new Error('NotFoundError');
    return value instanceof Blob
      ? new File([value], this.name, { type: value.type })
      : new File([value], this.name);
  }

  async createWritable(): Promise<OpfsWritable> {
    const chunks: Blob[] = [];
    const parent = this.parent;
    const name = this.name;
    return {
      async write(data: string | Blob) {
        chunks.push(typeof data === 'string' ? new Blob([data]) : data);
      },
      async close() {
        parent.files.set(name, new Blob(chunks, { type: chunks[0]?.type ?? '' }));
      },
    };
  }
}

class FakeDir implements OpfsDirectoryHandle {
  readonly kind = 'directory' as const;
  readonly dirs = new Map<string, FakeDir>();
  readonly files = new Map<string, string | Blob>();
  constructor(readonly name: string) {}

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FakeDir> {
    let dir = this.dirs.get(name);
    if (!dir) {
      if (!options?.create) throw new Error('NotFoundError');
      dir = new FakeDir(name);
      this.dirs.set(name, dir);
    }
    return dir;
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FakeFile> {
    if (!this.files.has(name)) {
      if (!options?.create) throw new Error('NotFoundError');
      this.files.set(name, '');
    }
    return new FakeFile(name, this);
  }

  async removeEntry(name: string, options?: { recursive?: boolean }): Promise<void> {
    if (this.files.delete(name)) return;
    const dir = this.dirs.get(name);
    if (dir) {
      if (!options?.recursive && (dir.files.size > 0 || dir.dirs.size > 0)) {
        throw new Error('InvalidModificationError');
      }
      this.dirs.delete(name);
      return;
    }
    throw new Error('NotFoundError');
  }

  async *values(): AsyncIterable<OpfsDirectoryHandle | OpfsFileHandle> {
    for (const dir of this.dirs.values()) yield dir;
    for (const name of this.files.keys()) yield new FakeFile(name, this);
  }
}

function fakeStorage(): { storage: OpfsStorageLike; base: FakeDir } {
  const base = new FakeDir('');
  return { storage: { getDirectory: async () => base }, base };
}

describe('OPFS character folders', () => {
  it('creates the characters/<id>/character.json + images/ tree', async () => {
    const { storage, base } = fakeStorage();
    const fs = createOpfsCharacterFolders(storage);
    expect(fs.kind).toBe('opfs');

    await fs.writeJson('maya', '{"name":"Maya"}');
    const root = base.dirs.get('characters');
    expect(root).toBeDefined();
    const folder = root!.dirs.get('maya');
    const jsonFile = folder?.files.get('character.json');
    expect(jsonFile).toBeInstanceOf(Blob);
    expect(await (jsonFile as Blob).text()).toBe('{"name":"Maya"}');
    expect(await fs.readJson('maya')).toBe('{"name":"Maya"}');
    expect(await fs.listIds()).toEqual(['maya']);

    const bytes = new Blob(['portrait-bytes'], { type: 'image/png' });
    await fs.writeImage('maya', 'portrait.png', bytes);
    expect(root!.dirs.get('maya')!.dirs.get('images')!.files.has('portrait.png')).toBe(true);
    expect(await fs.listImages('maya')).toEqual(['portrait.png']);
    const read = await fs.readImage('maya', 'portrait.png');
    expect(read).not.toBeNull();
    expect(await read!.text()).toBe('portrait-bytes');
  });

  it('lists only folders that contain character.json and a valid id', async () => {
    const { storage, base } = fakeStorage();
    const fs = createOpfsCharacterFolders(storage);
    await fs.writeJson('maya', '{}');
    await fs.writeJson('alex', '{}');
    await fs.writeJson('zara', '{}');
    const root = base.dirs.get('characters')!;
    // A stray folder without character.json and an invalid-named folder.
    root.dirs.set('empty', new FakeDir('empty'));
    await fs.writeJson('Not Valid', '{}').catch(() => undefined);
    root.dirs.set('BadName', new FakeDir('BadName'));
    expect(await fs.listIds()).toEqual(['alex', 'maya', 'zara']);
  });

  it('returns null/empty results for missing folders, files and entries', async () => {
    const { storage } = fakeStorage();
    const fs = createOpfsCharacterFolders(storage);
    expect(await fs.readJson('maya')).toBeNull();
    expect(await fs.listImages('maya')).toEqual([]);
    expect(await fs.readImage('maya', 'portrait.png')).toBeNull();
    await fs.deleteImage('maya', 'portrait.png');
    await fs.removeFolder('maya');

    await fs.writeJson('maya', '{}');
    expect(await fs.listImages('maya')).toEqual([]);
    await fs.removeFolder('maya');
    expect(await fs.readJson('maya')).toBeNull();
    expect(await fs.listIds()).toEqual([]);
  });

  it('deletes single images and whole folders (recursive)', async () => {
    const { storage, base } = fakeStorage();
    const fs = createOpfsCharacterFolders(storage);
    await fs.writeJson('maya', '{}');
    await fs.writeImage('maya', 'one.png', new Blob(['1']));
    await fs.writeImage('maya', 'two.png', new Blob(['2']));
    await fs.deleteImage('maya', 'one.png');
    expect(await fs.listImages('maya')).toEqual(['two.png']);
    expect(await fs.readImage('maya', 'one.png')).toBeNull();

    await fs.removeFolder('maya');
    expect(base.dirs.get('characters')!.dirs.has('maya')).toBe(false);
    expect(await fs.listIds()).toEqual([]);
    expect(await fs.readImage('maya', 'two.png')).toBeNull();
  });

  it('rejects unsafe ids and image names before touching the filesystem', async () => {
    const { storage } = fakeStorage();
    const fs = createOpfsCharacterFolders(storage);
    await expect(fs.readJson('../evil')).rejects.toThrow(/Invalid character folder id/);
    await expect(fs.writeJson('Maya', '{}')).rejects.toThrow(/Invalid character folder id/);
    await expect(fs.writeImage('maya', '../evil.png', new Blob(['x']))).rejects.toThrow(
      /Invalid image file name/,
    );
    await expect(fs.readImage('maya', 'sub/dir.png')).rejects.toThrow(/Invalid image file name/);
    await expect(fs.writeJson('maya', '{}')).resolves.toBeUndefined();
  });
});
