import { describe, expect, it } from 'vitest';
import { createMemoryCharacterFolders } from '@/platform/web/memoryCharacterFolders';
import type { CharacterFolderStore } from '@/platform';
import {
  createEmptyBible,
  parseCharacterJson,
  type CharacterBible,
  type CharacterRecord,
} from './bible';
import {
  characterFolderPath,
  characterImagesPath,
  characterJsonPath,
  deleteCharacterFolder,
  loadCharacterLibrary,
  readCharacterImageBlob,
  saveCharacterToFolder,
  sortCharacters,
  type PendingImage,
} from './characterRepo';

function bible(name: string, overrides: Partial<CharacterBible> = {}): CharacterBible {
  return {
    ...createEmptyBible(),
    name,
    appearance: 'Distinct look.',
    bio: 'Short bio.',
    statPreference: 'charm',
    ...overrides,
  };
}

function png(text: string, name = 'image.png'): File {
  return new File([text], name, { type: 'image/png' });
}

function mood(
  m: 'neutral' | 'warm' | 'guarded' | 'sad' | 'angry' | 'surprised' | 'aroused',
  name: string,
  text = name,
  mime = 'image/png',
): PendingImage {
  return { kind: 'mood', mood: m, name, mime, blob: new File([text], name, { type: mime }) };
}

function home(name: string, text = name, mime = 'image/jpeg'): PendingImage {
  return { kind: 'home', name, mime, blob: new File([text], name, { type: mime }) };
}

function save(
  fs: CharacterFolderStore,
  id: string,
  options: {
    name?: string;
    keptImages?: CharacterRecord['images'];
    pendingImages?: PendingImage[];
  } = {},
) {
  return saveCharacterToFolder(fs, {
    id,
    bible: options.name ? bible(options.name) : bible('Maya Chen'),
    keptImages: options.keptImages ?? [],
    pendingImages: options.pendingImages ?? [],
  });
}

/** jsdom's Blob has no .text(); FileReader works in both jsdom and browsers. */
function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

async function storedJson(fs: CharacterFolderStore, id: string): Promise<CharacterRecord> {
  const text = await fs.readJson(id);
  expect(text).not.toBeNull();
  const record = parseCharacterJson(id, text!);
  expect(record).not.toBeNull();
  return record!;
}

describe('character folder paths', () => {
  it('exposes the per-character folder layout', () => {
    expect(characterFolderPath('maya_chen')).toBe('characters/maya_chen/');
    expect(characterJsonPath('maya_chen')).toBe('characters/maya_chen/character.json');
    expect(characterImagesPath('maya_chen')).toBe('characters/maya_chen/images/');
  });
});

describe('character folders via the memory store', () => {
  it('saves a character as characters/<id>/character.json with an empty images folder', async () => {
    const fs = createMemoryCharacterFolders();
    const saved = await save(fs, 'maya_chen');
    expect(saved.id).toBe('maya_chen');
    expect(saved.images).toEqual([]);
    expect(saved.updatedAt).toBeGreaterThan(0);
    expect(await fs.listIds()).toEqual(['maya_chen']);
    expect(await fs.listImages('maya_chen')).toEqual([]);
    expect(await fs.readImage('maya_chen', 'portrait.png')).toBeNull();

    const json = JSON.parse((await fs.readJson('maya_chen'))!);
    expect(json).toMatchObject({
      schemaVersion: 2,
      id: 'maya_chen',
      name: 'Maya Chen',
      appearance: 'Distinct look.',
      bio: 'Short bio.',
      statPreference: 'charm',
    });
    const library = await loadCharacterLibrary(fs);
    expect(library).toHaveLength(1);
    expect(library[0]).toMatchObject({ id: 'maya_chen', images: [] });
    expect(library[0]!.bible.name).toBe('Maya Chen');
  });

  it('writes one image per mood slot plus the home background into images/ with unique names', async () => {
    const fs = createMemoryCharacterFolders();
    const saved = await save(fs, 'maya_chen', {
      pendingImages: [
        mood('neutral', 'Maya Face.PNG', 'neutral-bytes'),
        mood('warm', 'Maya Face.PNG', 'warm-bytes'),
        mood('neutral', 'ignored-same-slot.png', 'ignored'),
        home('scene shot.jpeg', 'home-bytes', 'image/jpeg'),
        home('ignored-second-home.jpg', 'ignored', 'image/jpeg'),
        mood('sad', 'notes.txt', 'nope', 'text/plain'),
      ],
    });

    // Same-slot extras and non-image files are skipped; duplicate stems get -2 suffixes.
    expect(
      saved.images.map((image) => [image.kind, image.mood ?? null, image.file, image.mime]),
    ).toEqual([
      ['mood', 'neutral', 'maya-face.png', 'image/png'],
      ['mood', 'warm', 'maya-face-2.png', 'image/png'],
      ['home', null, 'scene-shot.jpg', 'image/jpeg'],
    ]);
    expect(new Set(saved.images.map((image) => image.id)).size).toBe(3);
    expect(await fs.listImages('maya_chen')).toEqual([
      'maya-face-2.png',
      'maya-face.png',
      'scene-shot.jpg',
    ]);

    expect(await readBlobText((await fs.readImage('maya_chen', 'maya-face-2.png'))!)).toBe(
      'warm-bytes',
    );
    expect(await readBlobText((await fs.readImage('maya_chen', 'scene-shot.jpg'))!)).toBe(
      'home-bytes',
    );
    // JSON references exactly the files that exist in images/.
    const json = await storedJson(fs, 'maya_chen');
    expect(json.images).toEqual(saved.images);
    expect(json.images.map((image) => image.file).sort()).toEqual(await fs.listImages('maya_chen'));
    expect(await readCharacterImageBlob(fs, 'maya_chen', 'maya-face.png')).not.toBeNull();
    expect(await readCharacterImageBlob(fs, 'maya_chen', 'missing.png')).toBeNull();
    expect(await readCharacterImageBlob(fs, '../escape', 'x.png')).toBeNull();
    expect(await readCharacterImageBlob(fs, 'maya_chen', '../x.png')).toBeNull();
  });

  it('uses slot-based default file names when the upload has no usable name', async () => {
    const fs = createMemoryCharacterFolders();
    const saved = await save(fs, 'maya', {
      pendingImages: [
        { kind: 'mood', mood: 'aroused', name: '  ', mime: 'image/png', blob: png('a') },
        { kind: 'home', name: '', mime: 'image/png', blob: png('b') },
      ],
    });
    expect(saved.images.map((image) => image.file)).toEqual([
      'aroused-sprite.png',
      'home-background.png',
    ]);
  });

  it('deduplicates new file names against files already in the folder and ignores kept slots', async () => {
    const fs = createMemoryCharacterFolders();
    const first = await save(fs, 'maya', { pendingImages: [mood('neutral', 'sprite.png', 'a')] });
    expect(first.images[0]!.file).toBe('sprite.png');
    const second = await save(fs, 'maya', {
      keptImages: first.images,
      pendingImages: [
        mood('warm', 'sprite.png', 'b'),
        mood('neutral', 'duplicate-neutral.png', 'ignored'),
      ],
    });
    expect(second.images.map((image) => [image.mood, image.file])).toEqual([
      ['neutral', 'sprite.png'],
      ['warm', 'sprite-2.png'],
    ]);
    expect(await readBlobText((await fs.readImage('maya', 'sprite-2.png'))!)).toBe('b');
    expect(await fs.readImage('maya', 'duplicate-neutral.png')).toBeNull();
  });

  it('keeps existing images, writes new slots, and prunes removed/replaced/orphan files', async () => {
    const fs = createMemoryCharacterFolders();
    const first = await save(fs, 'maya', {
      pendingImages: [
        mood('neutral', 'one.png', 'one'),
        mood('warm', 'two.png', 'two'),
        home('three.jpg'),
      ],
    });
    const [neutral, , homeImage] = first.images;

    // A stray file left in images/ (e.g. a dropped legacy gallery image).
    await fs.writeImage('maya', 'orphan.png', new Blob(['orphan']));

    // Remove "warm", replace the home background with a new pending image, add "guarded".
    const second = await save(fs, 'maya', {
      name: 'Maya Chen',
      keptImages: [neutral!, homeImage!],
      pendingImages: [
        mood('guarded', 'guard.png', 'guard'),
        home('new-home.png', 'new-home', 'image/png'),
      ],
    });
    // The kept home slot wins over the new pending home image (first wins per slot).
    expect(second.images.map((image) => [image.kind, image.mood ?? null, image.file])).toEqual([
      ['mood', 'neutral', 'one.png'],
      ['home', null, 'three.jpg'],
      ['mood', 'guarded', 'guard.png'],
    ]);
    expect(second.bible.name).toBe('Maya Chen');
    expect(await fs.listImages('maya')).toEqual(['guard.png', 'one.png', 'three.jpg']);
    expect(await fs.readImage('maya', 'two.png')).toBeNull();
    expect(await fs.readImage('maya', 'orphan.png')).toBeNull();
    expect(await fs.readImage('maya', 'new-home.png')).toBeNull();
    expect(await readBlobText((await fs.readImage('maya', 'guard.png'))!)).toBe('guard');

    // Replacing a kept home image with a fresh pending one (removed from kept) prunes the old file.
    const guarded = second.images.find((image) => image.mood === 'guarded')!;
    const third = await save(fs, 'maya', {
      keptImages: [neutral!, guarded],
      pendingImages: [home('maya-home.png', 'fresh-home', 'image/png')],
    });
    expect(third.images.map((image) => image.file)).toEqual([
      'one.png',
      'guard.png',
      'maya-home.png',
    ]);
    expect(await fs.listImages('maya')).toEqual(['guard.png', 'maya-home.png', 'one.png']);
    expect(await readBlobText((await fs.readImage('maya', 'maya-home.png'))!)).toBe('fresh-home');

    // Two kept images for the same slot collapse to the first one.
    const fourth = await save(fs, 'maya', {
      keptImages: [neutral!, { ...neutral!, id: 'img_dup', file: 'ignored.png' }],
      pendingImages: [],
    });
    expect(fourth.images.map((image) => image.file)).toEqual(['one.png']);
    expect(await fs.listImages('maya')).toEqual(['one.png']);
  });

  it('refuses invalid folder ids and invalid pending moods', async () => {
    const fs = createMemoryCharacterFolders();
    for (const bad of ['', 'Maya', '../maya', '1maya', 'maya-chen', 'a'.repeat(49)]) {
      await expect(save(fs, bad)).rejects.toThrow(/Invalid character id/);
      await expect(deleteCharacterFolder(fs, bad)).rejects.toThrow(/Invalid character id/);
    }
    const saved = await save(fs, 'maya', {
      pendingImages: [
        { kind: 'mood', name: 'no-mood.png', mime: 'image/png', blob: png('x') },
        {
          kind: 'mood',
          mood: 'bogus' as never,
          name: 'bad-mood.png',
          mime: 'image/png',
          blob: png('y'),
        },
      ],
    });
    expect(saved.images).toEqual([]);
    expect(await fs.listImages('maya')).toEqual([]);
  });

  it('loads the library sorted by name (case-insensitive) and skips broken folders', async () => {
    const fs = createMemoryCharacterFolders();
    await save(fs, 'zara', { name: 'zara' });
    await save(fs, 'alex', { name: 'Alex' });
    await save(fs, 'maya', { name: 'maya' });
    await fs.writeJson('broken', '{not json');
    await fs.writeJson('nameless', JSON.stringify({ bio: 'no folder id mismatch' }));

    const library = await loadCharacterLibrary(fs);
    // The nameless JSON folds to an empty name (sorts first); broken JSON is skipped.
    expect(library.map((record) => record.id)).toEqual(['nameless', 'alex', 'maya', 'zara']);
    expect(library.map((record) => record.bible.name)).toEqual(['', 'Alex', 'maya', 'zara']);
    expect(library.some((record) => record.id === 'broken')).toBe(false);
  });

  it('deletes the whole character folder: character.json and every image', async () => {
    const fs = createMemoryCharacterFolders();
    await save(fs, 'maya', {
      pendingImages: [mood('neutral', 'one.png', 'one'), home('two.jpg', 'two', 'image/jpeg')],
    });
    await save(fs, 'alex', { name: 'Alex' });
    await deleteCharacterFolder(fs, 'maya');
    expect(await fs.listIds()).toEqual(['alex']);
    expect(await fs.readJson('maya')).toBeNull();
    expect(await fs.listImages('maya')).toEqual([]);
    expect(await fs.readImage('maya', 'one.png')).toBeNull();
    await expect(deleteCharacterFolder(fs, 'nobody')).resolves.toBeUndefined();
  });

  it('saves named outfits with a mood image per outfit and prunes removed outfit files', async () => {
    const fs = createMemoryCharacterFolders();
    const outfits = [
      { id: 'default', name: 'Everyday' },
      { id: 'formal', name: 'Formal' },
    ];
    const first = await saveCharacterToFolder(fs, {
      id: 'maya',
      bible: bible('Maya Chen'),
      outfits,
      keptImages: [],
      pendingImages: [
        { ...mood('neutral', 'everyday-neutral.png', 'a'), outfitId: 'default' },
        { ...mood('warm', 'formal-warm.png', 'b'), outfitId: 'formal' },
        { ...mood('warm', 'formal-warm-2.png', 'duplicate-slot'), outfitId: 'formal' },
        {
          kind: 'mood',
          mood: 'neutral',
          outfitId: 'formal',
          name: '',
          mime: 'image/png',
          blob: png('c'),
        },
        { ...mood('sad', 'unknown-outfit.png', 'fallback'), outfitId: 'missing' },
      ],
    });
    expect(first.outfits).toEqual(outfits);
    expect(
      first.images.map((image) => [image.kind, image.mood, image.outfitId ?? null, image.file]),
    ).toEqual([
      ['mood', 'neutral', null, 'everyday-neutral.png'],
      ['mood', 'warm', 'formal', 'formal-warm.png'],
      ['mood', 'neutral', 'formal', 'formal-neutral-sprite.png'],
      ['mood', 'sad', null, 'unknown-outfit.png'],
    ]);
    expect(await fs.listImages('maya')).toEqual([
      'everyday-neutral.png',
      'formal-neutral-sprite.png',
      'formal-warm.png',
      'unknown-outfit.png',
    ]);

    const reloaded = parseCharacterJson('maya', (await fs.readJson('maya'))!);
    expect(reloaded?.outfits).toEqual(outfits);
    expect(reloaded?.images).toEqual(first.images);

    // Removing the formal outfit and its images prunes their files.
    const second = await saveCharacterToFolder(fs, {
      id: 'maya',
      bible: bible('Maya Chen'),
      outfits: [{ id: 'default', name: 'Everyday' }],
      keptImages: first.images.filter((image) => image.outfitId !== 'formal'),
      pendingImages: [],
    });
    expect(second.outfits).toEqual([{ id: 'default', name: 'Everyday' }]);
    expect(second.images.map((image) => image.file)).toEqual([
      'everyday-neutral.png',
      'unknown-outfit.png',
    ]);
    expect(await fs.listImages('maya')).toEqual(['everyday-neutral.png', 'unknown-outfit.png']);
  });

  it('sorts records with a stable helper', () => {
    const records: CharacterRecord[] = [
      { id: 'b', bible: bible('bea'), images: [], updatedAt: 0 },
      { id: 'a', bible: bible('Alex'), images: [], updatedAt: 0 },
      { id: 'c', bible: bible('alex'), images: [], updatedAt: 0 },
    ];
    expect(sortCharacters(records).map((record) => record.id)).toEqual(['a', 'c', 'b']);
    expect(sortCharacters(records).map((record) => record.id)).toEqual(['a', 'c', 'b']);
  });
});
