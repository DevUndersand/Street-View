import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { CharacterFolderStore } from '@/platform';
import { createMemoryCharacterFolders } from '@/platform/web/memoryCharacterFolders';
import {
  createEmptyBible,
  parseCharacterJson,
  type CharacterBible,
  type CharacterRecord,
} from './bible';
import { loadCharacterLibrary, saveCharacterToFolder } from './characterRepo';
import {
  CHARACTER_ARCHIVE_MIME,
  CHARACTER_LIBRARY_ARCHIVE_NAME,
  CharacterArchiveError,
  characterArchiveBlob,
  exportCharactersToZip,
  importCharactersFromArchive,
} from './characterArchive';

/** Copy into the current realm so fflate's instanceof checks pass under jsdom. */
function u8(text: string): Uint8Array {
  return new Uint8Array(strToU8(text));
}

function bible(name: string, overrides: Partial<CharacterBible> = {}): CharacterBible {
  return {
    ...createEmptyBible(),
    name,
    appearance: 'Tall, dark bob, paint-stained sleeves.',
    bio: 'Runs the evening shift and remembers every order.',
    statPreference: 'charm',
    ...overrides,
  };
}

async function seed(
  fs: CharacterFolderStore,
  id: string,
  name = id,
  images: { slot: 'neutral' | 'home'; name: string; text: string }[] = [],
): Promise<CharacterRecord> {
  return saveCharacterToFolder(fs, {
    id,
    bible: bible(name),
    keptImages: [],
    pendingImages: images.map((image) => ({
      kind: image.slot === 'home' ? ('home' as const) : ('mood' as const),
      ...(image.slot === 'home' ? {} : { mood: image.slot }),
      name: image.name,
      mime: 'image/png',
      blob: new File([image.text], image.name, { type: 'image/png' }),
    })),
  });
}

describe('character .zip archives', () => {
  it('exports saved character folders as <id>/character.json plus images/', async () => {
    const fs = createMemoryCharacterFolders();
    await seed(fs, 'maya_chen', 'Maya Chen', [
      { slot: 'neutral', name: 'face.png', text: 'face-bytes' },
      { slot: 'home', name: 'cafe.png', text: 'cafe-bytes' },
    ]);
    await seed(fs, 'alex', 'Alex');

    const bytes = await exportCharactersToZip(fs, ['maya_chen', 'alex', '../evil']);
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual([
      'alex/character.json',
      'maya_chen/character.json',
      'maya_chen/images/cafe.png',
      'maya_chen/images/face.png',
    ]);
    expect(JSON.parse(strFromU8(files['maya_chen/character.json']!))).toMatchObject({
      id: 'maya_chen',
      name: 'Maya Chen',
      statPreference: 'charm',
    });
    expect(strFromU8(files['maya_chen/images/face.png']!)).toBe('face-bytes');
    expect(strFromU8(files['maya_chen/images/cafe.png']!)).toBe('cafe-bytes');

    const blob = characterArchiveBlob(bytes);
    expect(blob.type).toBe(CHARACTER_ARCHIVE_MIME);
    expect(CHARACTER_LIBRARY_ARCHIVE_NAME).toBe('street-view-characters.zip');
  });

  it('round-trips exported characters and images into a fresh library', async () => {
    const source = createMemoryCharacterFolders();
    await seed(source, 'maya_chen', 'Maya Chen', [
      { slot: 'neutral', name: 'face.png', text: 'face-bytes' },
      { slot: 'home', name: 'cafe.png', text: 'cafe-bytes' },
    ]);
    const bytes = await exportCharactersToZip(source, ['maya_chen']);

    const target = createMemoryCharacterFolders();
    const result = await importCharactersFromArchive(target, bytes);
    expect(result.skipped).toBe(0);
    expect(result.records.map((record) => record.id)).toEqual(['maya_chen']);

    const library = await loadCharacterLibrary(target);
    expect(library).toHaveLength(1);
    expect(library[0]).toMatchObject({ id: 'maya_chen', updatedAt: result.records[0]!.updatedAt });
    expect(library[0]!.bible).toEqual(result.records[0]!.bible);
    expect(library[0]!.images.map((image) => image.file).sort()).toEqual(['cafe.png', 'face.png']);
    expect(await target.listImages('maya_chen')).toEqual(['cafe.png', 'face.png']);
    expect(await (await target.readImage('maya_chen', 'face.png'))!.text()).toBe('face-bytes');
    expect(await (await target.readImage('maya_chen', 'cafe.png'))!.text()).toBe('cafe-bytes');
  });

  it('never overwrites existing characters: collisions get a new id and updated character.json', async () => {
    const source = createMemoryCharacterFolders();
    const original = await seed(source, 'maya_chen', 'Maya Chen', [
      { slot: 'neutral', name: 'face.png', text: 'incoming-face' },
    ]);
    const bytes = await exportCharactersToZip(source, ['maya_chen']);

    const target = createMemoryCharacterFolders();
    await seed(target, 'maya_chen', 'Existing Maya', [
      { slot: 'neutral', name: 'other.png', text: 'existing-face' },
    ]);
    const result = await importCharactersFromArchive(target, bytes, ['maya_chen']);

    expect(result.records.map((record) => record.id)).toEqual(['maya_chen_2']);
    expect(await target.listIds()).toEqual(['maya_chen', 'maya_chen_2']);
    expect(await (await target.readImage('maya_chen', 'other.png'))!.text()).toBe('existing-face');
    expect(await (await target.readImage('maya_chen_2', 'face.png'))!.text()).toBe('incoming-face');
    const existing = parseCharacterJson('maya_chen', (await target.readJson('maya_chen'))!);
    const imported = parseCharacterJson('maya_chen_2', (await target.readJson('maya_chen_2'))!);
    expect(existing?.bible.name).toBe('Existing Maya');
    expect(imported?.bible.name).toBe('Maya Chen');
    expect(JSON.parse((await target.readJson('maya_chen_2'))!).id).toBe('maya_chen_2');
    expect(original.images.map((image) => image.file)).toEqual(['face.png']);
  });

  it('accepts wrapped folders, root-level character.json and skips invalid entries', async () => {
    const wrapped = {
      schemaVersion: 1,
      id: 'rin_sato',
      name: 'Rin Sato',
      appearance: 'Short choppy hair.',
      bio: 'Night desk at a print shop.',
      statPreference: 'smarts',
      images: [
        {
          id: 'img_face',
          kind: 'mood',
          mood: 'neutral',
          file: 'face.png',
          name: 'face.png',
          mime: 'image/png',
          size: 9,
          addedAt: 1,
        },
      ],
    };
    const root = {
      schemaVersion: 1,
      id: 'root_character',
      name: 'Root Character',
      appearance: 'Tall.',
      bio: 'Lives at the zip root.',
      statPreference: 'fitness',
      images: [],
    };
    const bytes = zipSync({
      'characters/rin_sato/character.json': u8(JSON.stringify(wrapped)),
      'characters/rin_sato/images/face.png': u8('face-data'),
      '__MACOSX/characters/rin_sato/character.json': u8(JSON.stringify(wrapped)),
      'character.json': u8(JSON.stringify(root)),
      'broken/character.json': u8('{not json'),
      'nameless/character.json': u8('{}'),
      'notes/readme.txt': u8('ignore me'),
    });

    const target = createMemoryCharacterFolders();
    const result = await importCharactersFromArchive(target, bytes);
    expect(result.skipped).toBe(2);
    expect(result.records.map((record) => record.id).sort()).toEqual([
      'rin_sato',
      'root_character',
    ]);
    expect(await target.listIds()).toEqual(['rin_sato', 'root_character']);
    expect(await (await target.readImage('rin_sato', 'face.png'))!.text()).toBe('face-data');
    expect(parseCharacterJson('rin_sato', (await target.readJson('rin_sato'))!)?.bible.name).toBe(
      'Rin Sato',
    );
    expect(
      parseCharacterJson('root_character', (await target.readJson('root_character'))!)?.bible.name,
    ).toBe('Root Character');
  });

  it('reports clear errors for non-zips, missing characters and empty exports', async () => {
    const fs = createMemoryCharacterFolders();
    await expect(exportCharactersToZip(fs, [])).rejects.toThrow(/no saved characters/i);
    await expect(exportCharactersToZip(fs, ['missing'])).rejects.toThrow(CharacterArchiveError);

    const notZip = u8('not a zip');
    await expect(importCharactersFromArchive(fs, notZip)).rejects.toThrow(/not a readable \.zip/i);
    const noCharacters = zipSync({ 'readme.txt': u8('hello') });
    await expect(importCharactersFromArchive(fs, noCharacters)).rejects.toThrow(
      /No character\.json files/i,
    );
    const unusable = zipSync({ 'bad/character.json': u8('{nope') });
    await expect(importCharactersFromArchive(fs, unusable)).rejects.toThrow(
      /did not contain any usable characters/i,
    );
  });
});
