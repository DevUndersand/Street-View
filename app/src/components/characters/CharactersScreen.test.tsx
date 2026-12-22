import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { App } from '@/App';
import { platform } from '@/platform';
import {
  createEmptyBible,
  parseCharacterJson,
  type CharacterBible,
  type CharacterRecord,
  type MoodId,
} from '@/characters/bible';
import { saveCharacterToFolder } from '@/characters/characterRepo';
import { CharactersScreen } from './CharactersScreen';
import { useCharacters } from '@/store/charactersStore';
import { useGame } from '@/store/gameStore';
import { useSettings } from '@/store/settingsStore';
import { useUI } from '@/store/uiStore';
import { normalizeSettings } from '@/schemas';

const fs = platform.characters;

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

function fileOf(name: string, text = 'bytes', type = 'image/png'): File {
  return new File([text], name, { type });
}

function encode(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function jsonBytes(value: unknown): ArrayBuffer {
  const bytes = encode(JSON.stringify(value));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Copy into the current realm so fflate's instanceof checks pass under jsdom. */
function u8(text: string): Uint8Array {
  return new Uint8Array(strToU8(text));
}

function bytesOf(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/** Build a minimal PNG carrying a SillyTavern card in a tEXt `chara` chunk. */
function cardPng(card: object): ArrayBuffer {
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    new DataView(out.buffer).setUint32(0, data.length);
    out.set(
      Uint8Array.from(type, (char) => char.charCodeAt(0)),
      4,
    );
    out.set(data, 8);
    return out;
  };
  let binary = '';
  for (const byte of encode(JSON.stringify(card))) binary += String.fromCharCode(byte);
  const textData = Uint8Array.from(`chara\0${btoa(binary)}`, (char) => char.charCodeAt(0));
  const parts = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', new Uint8Array(13)),
    chunk('tEXt', textData),
    chunk('IEND', new Uint8Array(0)),
  ];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out.buffer;
}

type SeedImage = { slot: MoodId | 'home'; name: string; text: string; type?: string };

async function seed(
  id: string,
  name = id,
  images: SeedImage[] = [],
  overrides: Partial<CharacterBible> = {},
): Promise<CharacterRecord> {
  return saveCharacterToFolder(fs, {
    id,
    bible: bible(name, overrides),
    keptImages: [],
    pendingImages: images.map((image) => {
      const mime = image.type ?? 'image/png';
      const blob = fileOf(image.name, image.text, mime);
      return image.slot === 'home'
        ? { kind: 'home' as const, name: image.name, mime, blob }
        : { kind: 'mood' as const, mood: image.slot, name: image.name, mime, blob };
    }),
  });
}

async function folderJson(id: string): Promise<Record<string, unknown>> {
  const text = await fs.readJson(id);
  expect(text).not.toBeNull();
  return JSON.parse(text!) as Record<string, unknown>;
}

async function openScreen() {
  const view = render(<CharactersScreen />);
  await waitFor(() => {
    expect(useCharacters.getState().loaded).toBe(true);
    expect(screen.queryByText('Loading characters…')).not.toBeInTheDocument();
  });
  return view;
}

function openAddDialog() {
  fireEvent.click(screen.getAllByRole('button', { name: '+ Add character' })[0]!);
  return screen.getByRole('dialog', { name: 'Add character' });
}

/** Open the add dialog and pick "New blank character". */
function addCharacter() {
  openAddDialog();
  fireEvent.click(screen.getByRole('button', { name: 'New blank character' }));
}

/** Open the Add character modal and choose the .zip archive import path. */
function startArchiveImport(): void {
  const dialog = openAddDialog();
  fireEvent.click(within(dialog).getByRole('button', { name: /Import \.zip/ }));
}

function openGroup(name: string) {
  const toggle = screen.getByRole('button', { name });
  if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
}

function slotCard(slot: string): HTMLElement {
  openGroup('Images');
  const card = document.querySelector(`[data-slot="${slot}"]`);
  if (!card) throw new Error(`No image slot ${slot}`);
  return card as HTMLElement;
}

function upload(label: string, files: File[]) {
  openGroup('Images');
  const input = screen.getByLabelText(label);
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  fireEvent.change(input);
}

function fillRequired(name: string, stat = 'Charm') {
  fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: name } });
  fireEvent.change(screen.getByLabelText(/^Appearance/), {
    target: { value: 'Tall, dark bob, paint-stained sleeves.' },
  });
  fireEvent.change(screen.getByLabelText(/^Bio/), {
    target: { value: 'Runs the evening shift and remembers every order.' },
  });
  openGroup('Attraction & stat preference');
  fireEvent.click(screen.getByRole('button', { name: stat }));
}

function selectedOption(): HTMLElement {
  const option = screen
    .getAllByRole('option')
    .find((item) => item.getAttribute('aria-selected') === 'true');
  if (!option) throw new Error('No selected list option');
  return option;
}

function replies(...contents: string[]) {
  return contents.map((content) => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
  }));
}

beforeEach(async () => {
  for (const id of await fs.listIds()) await fs.removeFolder(id);
  delete (fs as { openFolder?: unknown }).openFolder;
  window.localStorage.clear();
  vi.restoreAllMocks();
  useCharacters.setState({ records: [], loaded: false, loading: false, error: null });
  useGame.setState({ library: { places: 0, characters: 0 }, recentSaves: [], activeSaveId: null });
  useSettings.setState({ settings: normalizeSettings({}), hydrated: false });
  useUI.setState({ screen: 'mainMenu', settingsOpen: false, engineConnected: false, busy: false });
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (fs as { openFolder?: unknown }).openFolder;
});

describe('CharactersScreen', () => {
  it('opens from the Main Menu Characters button and returns with the back button', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Characters' }));

    expect(await screen.findByRole('heading', { name: 'Characters' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Loading characters…')).not.toBeInTheDocument());
    expect(screen.getByText('No characters yet')).toBeInTheDocument();
    expect(useUI.getState().screen).toBe('authoringCharacters');
    expect(screen.queryByText(/one folder each under/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Main Menu' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Street View' }),
    ).toBeInTheDocument();
    expect(useUI.getState().screen).toBe('mainMenu');
  });

  it('opens the Settings modal from the Characters header without leaving the screen or losing edits', async () => {
    await seed('maya', 'Maya');
    useUI.setState({ screen: 'authoringCharacters' });
    render(<App />);
    await waitFor(() => expect(screen.getByRole('option', { name: /Maya/ })).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Maya Draft' } });
    expect(within(selectedOption()).getByText('Unsaved')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Engine' })).toHaveAttribute('aria-selected', 'true');
    expect(useUI.getState().screen).toBe('authoringCharacters');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Characters' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Maya Draft');
    expect(within(selectedOption()).getByText('Unsaved')).toBeInTheDocument();
  });

  it('"+ Add character" opens a modal with four paths; blank creates a draft with only Core expanded', async () => {
    await openScreen();
    const dialog = openAddDialog();
    expect(within(dialog).getByRole('heading', { name: 'Add character' })).toBeInTheDocument();
    const options = within(dialog)
      .getByRole('group', { name: 'Ways to add a character' })
      .querySelectorAll('button');
    expect([...options].map((button) => button.textContent?.trim())).toEqual([
      'New blank character›',
      'Import from character card›',
      'Generate from prompt›',
      'Import .zip›',
    ]);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
    expect(screen.getByText('No characters yet')).toBeInTheDocument();

    openAddDialog();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    addCharacter();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(selectedOption()).toHaveTextContent('Untitled character');
    expect(selectedOption()).toHaveTextContent('New — not saved');
    expect(screen.getByRole('heading', { level: 2, name: 'New character' })).toBeInTheDocument();

    const groups: [string, string][] = [
      ['Core & identity', 'true'],
      ['Images', 'false'],
      ['Background', 'false'],
      ['Personality', 'false'],
      ['Demeanor by company', 'false'],
      ['Romance & boundaries', 'false'],
      ['Attraction & stat preference', 'false'],
    ];
    // Schedules are generated only during the New Game wizard - never pre-defined
    // on a library character.
    expect(screen.queryByRole('button', { name: 'Schedule' })).not.toBeInTheDocument();
    for (const [name, expanded] of groups) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-expanded', expanded);
    }

    const background = screen.getByRole('button', { name: 'Background' });
    const body = document.getElementById('char-group-background-body')!;
    expect(body).toHaveAttribute('hidden');
    fireEvent.click(background);
    expect(background).toHaveAttribute('aria-expanded', 'true');
    expect(body).not.toHaveAttribute('hidden');
    // Background has two multi-line fields with blank-time reminders.
    const backgroundFields = Array.from(body.querySelectorAll('textarea')).map((field) => field.id);
    expect(backgroundFields).toEqual(['char-background-rootsFamily', 'char-background-lifeWork']);
    expect(screen.getByLabelText('Roots & Family')).toHaveAttribute(
      'placeholder',
      'Upbringing, hometown/socioeconomic vibe, family dynamics',
    );
    expect(screen.getByLabelText('Life & Work')).toHaveAttribute(
      'placeholder',
      'Typical vocation, practical skills, education if relevant, major turning points',
    );
    for (const key of ['rootsFamily', 'lifeWork']) {
      const field = document.getElementById(`char-background-${key}`);
      expect(field?.tagName).toBe('TEXTAREA');
      expect(field).toBeVisible();
    }
    fireEvent.click(background);
    expect(background).toHaveAttribute('aria-expanded', 'false');
    expect(body).toHaveAttribute('hidden');

    expect(screen.getByRole('button', { name: 'Open folder' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeEnabled();
    expect(screen.queryByText(/Saved to/)).not.toBeInTheDocument();
  });

  it('adds a character, validates mandatory fields (auto-opening their blocks), and saves its folder', async () => {
    await openScreen();
    expect(screen.getByText('No characters yet')).toBeInTheDocument();

    addCharacter();
    expect(screen.getByRole('button', { name: 'Save character' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Save character' }));
    expect(screen.getAllByText('Fix the highlighted fields before saving.').length).toBeGreaterThan(
      0,
    );
    expect(screen.getByText('Name is required.')).toBeInTheDocument();
    expect(screen.getByText('Appearance is required.')).toBeInTheDocument();
    expect(screen.getByText('Bio is required.')).toBeInTheDocument();
    expect(screen.getByText('Choose one preferred stat.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Attraction & stat preference' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Background' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(await fs.listIds()).toEqual([]);

    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Maya Chen' } });
    expect(screen.queryByText('Name is required.')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Age'), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save character' }));
    expect(screen.getByText('Age must be a whole number from 0 to 999.')).toBeInTheDocument();
    expect(await fs.listIds()).toEqual([]);
    fireEvent.change(screen.getByLabelText('Age'), { target: { value: '28' } });
    expect(screen.queryByText('Age must be a whole number from 0 to 999.')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^Pronouns/), { target: { value: 'she/her' } });
    expect(screen.getByLabelText('Birthday')).toHaveAttribute('placeholder', 'e.g. 14 March');
    fireEvent.change(screen.getByLabelText('Birthday'), { target: { value: '14 March' } });
    fireEvent.change(screen.getByLabelText(/^Appearance/), {
      target: { value: 'Tall, dark bob, paint-stained sleeves.' },
    });
    fireEvent.change(screen.getByLabelText(/^Bio/), {
      target: { value: 'Runs the evening shift and remembers every order.' },
    });

    openGroup('Background');
    fireEvent.change(screen.getByLabelText('Roots & Family'), {
      target: { value: 'Lantern City' },
    });
    openGroup('Personality');
    fireEvent.change(screen.getByLabelText('Secrets'), {
      target: { value: 'Is saving to leave.' },
    });
    openGroup('Demeanor by company');
    fireEvent.change(screen.getByLabelText('Crushing & Early Dating'), {
      target: { value: 'Talks too fast.' },
    });
    openGroup('Romance & boundaries');
    fireEvent.change(screen.getByLabelText('Boundaries'), { target: { value: 'Slow, honest.' } });

    openGroup('Attraction & stat preference');
    const charm = screen.getByRole('button', { name: 'Charm' });
    expect(charm).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(charm);
    expect(charm).toHaveAttribute('aria-pressed', 'true');
    // A character has a single preferred stat: choosing Smarts replaces Charm.
    const smarts = screen.getByRole('button', { name: 'Smarts' });
    fireEvent.click(smarts);
    expect(smarts).toHaveAttribute('aria-pressed', 'true');
    expect(charm).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Fitness' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByRole('button', { name: 'Appearance' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save character' }));

    await waitFor(() => expect(screen.getByText('Maya Chen Saved')).toBeInTheDocument());

    expect(await fs.listIds()).toEqual(['maya_chen']);
    expect(await fs.listImages('maya_chen')).toEqual([]);
    const json = await folderJson('maya_chen');
    expect(json).toMatchObject({
      schemaVersion: 1,
      id: 'maya_chen',
      name: 'Maya Chen',
      age: 28,
      birthday: '14 March',
      pronouns: 'she/her',
      accentColor: '#e0a066',
      appearance: 'Tall, dark bob, paint-stained sleeves.',
      bio: 'Runs the evening shift and remembers every order.',
      statPreference: 'smarts',
      images: [],
    });
    expect(json.background).toMatchObject({ rootsFamily: '{{city}}' });
    expect(json.personality).toMatchObject({ secrets: 'Is saving to leave.' });
    expect(json.demeanorByCompany).toMatchObject({ earlyDating: 'Talks too fast.' });
    expect(json.romance).toMatchObject({ boundaries: 'Slow, honest.' });
    // Library character files never contain a pre-defined Schedule.
    expect(json).not.toHaveProperty('schedule');
    const parsed = parseCharacterJson('maya_chen', (await fs.readJson('maya_chen'))!);
    expect(parsed?.bible.statPreference).toBe('smarts');

    // The list row now previews the bio (not the folder path).
    expect(selectedOption()).toHaveTextContent('Maya Chen');
    expect(selectedOption()).toHaveTextContent('Runs the evening shift and remembers every order.');
    expect(selectedOption()).not.toHaveTextContent('Data/Characters/maya_chen/');
    expect(selectedOption()).not.toHaveTextContent('Unsaved');
    expect(screen.getByRole('button', { name: 'Save character' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Revert' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Open folder' })).toBeEnabled();
    expect(useCharacters.getState().records.map((record) => record.id)).toEqual(['maya_chen']);
    expect(useGame.getState().library.characters).toBe(1);
  });

  it('generates and copies five image prompts in the Image gen workshop modal', async () => {
    await openScreen();
    addCharacter();
    fillRequired('Maya Chen');
    openGroup('Images');

    fireEvent.click(screen.getByRole('button', { name: 'Image gen workshop' }));
    const dialog = screen.getByRole('dialog', { name: 'Image gen workshop' });
    // No provider yet: shows an inline error and does not send a request.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Generate' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/No story engine is connected/);

    useSettings.getState().selectConnection('openai');
    const generated = {
      appearance: 'dark_brown_hair, brown_eyes, medium_hair, bob_cut, sidelocks',
      outfit1: 'white_linen_shirt, blue_jeans, white_sneakers',
      outfit2: 'black_apron, white_t-shirt, black_sneakers',
      outfit3: 'burgundy_dress, black_ankle_boots, gold_earrings',
      outfit4: 'paint_stained_overshirt, denim_shorts, canvas_shoes',
    };
    const requestSpy = vi
      .spyOn(platform.http, 'request')
      .mockResolvedValueOnce(replies(JSON.stringify(generated))[0]!);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Generate' }));
    await waitFor(() =>
      expect(within(dialog).getByLabelText('Appearance')).toHaveValue(generated.appearance),
    );
    expect(within(dialog).getByLabelText('Outfit 1')).toHaveValue(
      `maya_chen-outfit1: ${generated.outfit1}`,
    );
    expect(within(dialog).getByLabelText('Outfit 2')).toHaveValue(
      `maya_chen-outfit2: ${generated.outfit2}`,
    );
    expect(within(dialog).getByLabelText('Outfit 3')).toHaveValue(
      `maya_chen-outfit3: ${generated.outfit3}`,
    );
    expect(within(dialog).getByLabelText('Outfit 4')).toHaveValue(
      `maya_chen-outfit4: ${generated.outfit4}`,
    );
    expect(requestSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse((requestSpy.mock.calls[0]![0] as { body?: string }).body ?? '{}') as {
      messages: { role: string; content: string }[];
    };
    expect(body.messages[0]?.content).toContain('booru-style image-generation tags');
    expect(body.messages[0]?.content).toContain('A list of comma separated appearance tags.');
    expect(body.messages[1]?.content).toContain('## Character: Maya Chen');
    expect(body.messages[1]?.content).toContain('Tall, dark bob, paint-stained sleeves.');

    // Copy buttons copy each box's current text (including manual edits).
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy Outfit 2' }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(`maya_chen-outfit2: ${generated.outfit2}`),
    );
    expect(within(dialog).getByRole('button', { name: 'Copy Outfit 2' })).toHaveTextContent(
      'Copied',
    );
    fireEvent.change(within(dialog).getByLabelText('Appearance'), {
      target: { value: 'edited_appearance_tag' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy Appearance' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('edited_appearance_tag'));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('sets scene render height from the Set height modal beside Image gen workshop and saves it', async () => {
    await openScreen();
    addCharacter();
    fillRequired('Maya Chen');
    openGroup('Images');

    const workshopBtn = screen.getByRole('button', { name: 'Image gen workshop' });
    const heightBtn = screen.getByRole('button', { name: 'Set height' });
    expect(workshopBtn.parentElement).toBe(heightBtn.parentElement);

    await platform.places.writePlaceholderImage(
      'character/image.png',
      fileOf('placeholder.png', 'placeholder-bytes'),
    );
    try {
      upload('Neutral mood image', [fileOf('maya-neutral.png', 'neutral-bytes')]);

      fireEvent.click(heightBtn);
      const dialog = screen.getByRole('dialog', { name: 'Render height' });
      // Placeholder baseline on the left, neutral sprite next to it.
      expect(
        await within(dialog).findByRole('img', { name: 'Character placeholder baseline' }),
      ).toBeInTheDocument();
      expect(within(dialog).getByText(/Chatbox top/)).toBeInTheDocument();
      const neutralPreview = within(dialog).getByRole('img', { name: 'Neutral image preview' });
      expect(neutralPreview.style.transform).toBe('translateX(0%) translateY(0%) scale(1)');

      const scale = within(dialog).getByRole('slider', { name: 'Scale' }) as HTMLInputElement;
      const offset = within(dialog).getByRole('slider', {
        name: 'Height offset',
      }) as HTMLInputElement;
      const xOffset = within(dialog).getByRole('slider', { name: 'X offset' }) as HTMLInputElement;
      expect([scale.min, scale.max]).toEqual(['-20', '20']);
      expect([offset.min, offset.max]).toEqual(['-20', '20']);
      expect([xOffset.min, xOffset.max]).toEqual(['-100', '100']);
      fireEvent.change(scale, { target: { value: '15' } });
      fireEvent.change(offset, { target: { value: '-10' } });
      expect(within(dialog).getByText('+15%')).toBeInTheDocument();
      expect(within(dialog).getByText('-10%')).toBeInTheDocument();
      expect(neutralPreview.style.transform).toBe('translateX(0%) translateY(10%) scale(1.15)');
      fireEvent.change(xOffset, { target: { value: '8' } });
      expect(within(dialog).getByText('+8%')).toBeInTheDocument();
      expect(neutralPreview.style.transform).toBe('translateX(8%) translateY(10%) scale(1.15)');

      fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save character' })).toBeEnabled();
      fireEvent.click(screen.getByRole('button', { name: 'Save character' }));
      await waitFor(() => expect(screen.getByText('Maya Chen Saved')).toBeInTheDocument());
      // X offset is preview-only and never saved with the character.
      expect((await folderJson('maya_chen')).renderHeight).toEqual({ scale: 15, offset: -10 });

      // Reopening the saved character's modal shows the stored values and resets X offset.
      fireEvent.click(screen.getByRole('button', { name: 'Set height' }));
      const reopened = screen.getByRole('dialog', { name: 'Render height' });
      expect(within(reopened).getByRole('slider', { name: 'Scale' })).toHaveValue('15');
      expect(within(reopened).getByRole('slider', { name: 'Height offset' })).toHaveValue('-10');
      expect(within(reopened).getByRole('slider', { name: 'X offset' })).toHaveValue('0');
      fireEvent.click(within(reopened).getByRole('button', { name: 'Reset' }));
      expect(within(reopened).getByRole('slider', { name: 'Scale' })).toHaveValue('0');
      expect(within(reopened).getByRole('slider', { name: 'Height offset' })).toHaveValue('0');
      expect(within(reopened).getByRole('slider', { name: 'X offset' })).toHaveValue('0');
    } finally {
      await platform.places.deletePlaceholderImage('character/image.png');
    }
  });

  it('shows one image slot per mood plus a home background, and prunes removed files on save', async () => {
    await openScreen();
    addCharacter();
    fillRequired('Maya Chen');

    openGroup('Images');
    // Seven mood slots (Thinking and Amused cut, Aroused added) + the home
    // background slot, all empty at first.
    const moodSlots = [
      ['Neutral', 'neutral'],
      ['Happy', 'warm'],
      ['Embarrassed', 'guarded'],
      ['Sad', 'sad'],
      ['Angry', 'angry'],
      ['Surprised', 'surprised'],
      ['Aroused', 'aroused'],
    ] as const;
    for (const [label, mood] of moodSlots) {
      const card = slotCard(`mood:${mood}`);
      expect(within(card).getByText(label)).toBeInTheDocument();
      expect(within(card).getByLabelText(`${label} mood image`)).toBeInTheDocument();
      expect(within(card).getByText('Add')).toBeInTheDocument();
      expect(within(card).queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    }
    expect(screen.getByText('No home background yet.')).toBeInTheDocument();
    expect(screen.getByLabelText('Home background image')).toBeInTheDocument();

    // Add the neutral sprite and the home background (pending until saved).
    upload('Neutral mood image', [fileOf('maya-neutral.png', 'neutral-bytes')]);
    expect(
      within(slotCard('mood:neutral')).getByText('maya-neutral.png · unsaved'),
    ).toBeInTheDocument();
    expect(within(slotCard('mood:neutral')).getByText('Replace')).toBeInTheDocument();
    expect(
      within(slotCard('mood:neutral')).getByRole('button', { name: 'Remove' }),
    ).toBeInTheDocument();
    upload('Home background image', [fileOf('maya-home.jpg', 'home-bytes', 'image/jpeg')]);
    expect(within(slotCard('home')).getByText('maya-home.jpg · unsaved')).toBeInTheDocument();

    // Add Happy (stored mood id `warm`), then replace it - still only one image.
    upload('Happy mood image', [fileOf('maya-warm.png', 'warm-bytes')]);
    upload('Happy mood image', [fileOf('maya-warm-2.png', 'warm2-bytes')]);
    expect(
      within(slotCard('mood:warm')).getByText('maya-warm-2.png · unsaved'),
    ).toBeInTheDocument();
    expect(
      within(slotCard('mood:warm')).queryByText('maya-warm.png · unsaved'),
    ).not.toBeInTheDocument();

    // Remove and re-add the neutral sprite.
    fireEvent.click(within(slotCard('mood:neutral')).getByRole('button', { name: 'Remove' }));
    expect(within(slotCard('mood:neutral')).getByText('Add')).toBeInTheDocument();
    upload('Neutral mood image', [fileOf('maya-neutral.png', 'neutral-bytes')]);

    fireEvent.click(screen.getByRole('button', { name: 'Save character' }));
    await waitFor(() => expect(screen.getByText('Maya Chen Saved')).toBeInTheDocument());

    const files = await fs.listImages('maya_chen');
    expect(files).toEqual(['maya-home.jpg', 'maya-neutral.png', 'maya-warm-2.png']);
    expect(await (await fs.readImage('maya_chen', 'maya-neutral.png'))!.text()).toBe(
      'neutral-bytes',
    );
    expect(await (await fs.readImage('maya_chen', 'maya-home.jpg'))!.text()).toBe('home-bytes');
    expect(await (await fs.readImage('maya_chen', 'maya-warm-2.png'))!.text()).toBe('warm2-bytes');
    const json = await folderJson('maya_chen');
    const images = json.images as { kind: string; mood?: string; file: string; mime: string }[];
    expect(images.map((image) => [image.kind, image.mood ?? null, image.file, image.mime])).toEqual(
      [
        ['home', null, 'maya-home.jpg', 'image/jpeg'],
        ['mood', 'warm', 'maya-warm-2.png', 'image/png'],
        ['mood', 'neutral', 'maya-neutral.png', 'image/png'],
      ],
    );

    // Saved slots show their stored file names and images load from the folder.
    expect(within(slotCard('mood:neutral')).getByText('maya-neutral.png')).toBeInTheDocument();
    expect(within(slotCard('mood:warm')).getByText('maya-warm-2.png')).toBeInTheDocument();
    expect(within(slotCard('home')).getByText('maya-home.jpg')).toBeInTheDocument();
    await waitFor(() => expect(selectedOption().querySelector('img')).not.toBeNull());

    // Removing the home background deletes its file on the next save.
    fireEvent.click(within(slotCard('home')).getByRole('button', { name: 'Remove' }));
    expect(within(selectedOption()).getByText('Unsaved')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save character' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save character' })).toBeDisabled(),
    );
    expect(await fs.listImages('maya_chen')).toEqual(['maya-neutral.png', 'maya-warm-2.png']);
    expect(await fs.readImage('maya_chen', 'maya-home.jpg')).toBeNull();
    expect((await folderJson('maya_chen')).images).toHaveLength(2);
  }, 60000);

  it('rejects non-image uploads with a message and keeps the slot empty', async () => {
    await openScreen();
    addCharacter();
    upload('Neutral mood image', [fileOf('notes.txt', 'text', 'text/plain')]);
    expect(
      screen.getByText('Choose an image file (PNG, JPEG, WebP, GIF, SVG or AVIF).'),
    ).toBeInTheDocument();
    expect(
      within(slotCard('mood:neutral')).queryByRole('button', { name: 'Remove' }),
    ).not.toBeInTheDocument();
  });

  it('duplicates a saved character (with its mood/home images) from the details header into a new draft', async () => {
    await seed('maya_chen', 'Maya Chen', [
      { slot: 'neutral', name: 'face.png', text: 'face-bytes' },
      { slot: 'home', name: 'cafe.png', text: 'cafe-bytes' },
    ]);
    await openScreen();
    expect(selectedOption()).toHaveTextContent('Maya Chen');

    fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));

    await waitFor(() => expect(selectedOption()).toHaveTextContent('Maya Chen (copy)'));
    expect(screen.getAllByRole('option')).toHaveLength(2);
    expect(within(selectedOption()).getByText('New')).toBeInTheDocument();
    expect(within(slotCard('mood:neutral')).getByText('face.png · unsaved')).toBeInTheDocument();
    expect(within(slotCard('home')).getByText('cafe.png · unsaved')).toBeInTheDocument();
    expect(await fs.listIds()).toEqual(['maya_chen']);

    fireEvent.click(screen.getByRole('button', { name: 'Save character' }));
    await waitFor(() => expect(screen.getByText('Maya Chen (copy) Saved')).toBeInTheDocument());

    expect(await fs.listIds()).toEqual(['maya_chen', 'maya_chen_copy']);
    expect(await fs.listImages('maya_chen_copy')).toEqual(['cafe.png', 'face.png']);
    expect(await (await fs.readImage('maya_chen_copy', 'face.png'))!.text()).toBe('face-bytes');
    expect(await (await fs.readImage('maya_chen_copy', 'cafe.png'))!.text()).toBe('cafe-bytes');
    const copyJson = await folderJson('maya_chen_copy');
    expect(copyJson).toMatchObject({ id: 'maya_chen_copy', name: 'Maya Chen (copy)' });
    expect(
      (copyJson.images as { kind: string; mood?: string; file: string }[]).map((image) => [
        image.kind,
        image.mood ?? null,
        image.file,
      ]),
    ).toEqual([
      ['mood', 'neutral', 'face.png'],
      ['home', null, 'cafe.png'],
    ]);
    expect(useCharacters.getState().records.map((record) => record.id)).toEqual([
      'maya_chen',
      'maya_chen_copy',
    ]);
    expect(useGame.getState().library.characters).toBe(2);
  });

  it('keeps .zip import inside the Add character modal and export on the character editor instead of the header', async () => {
    await seed('maya_chen', 'Maya Chen');
    await openScreen();
    expect(screen.queryByRole('button', { name: 'Import .zip' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export .zip' })).not.toBeInTheDocument();
    const dialog = openAddDialog();
    expect(within(dialog).getByRole('button', { name: /Import \.zip/ })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Export character .zip' })).toBeEnabled();
  });

  it('imports characters and images from a .zip archive without overwriting existing ids', async () => {
    await seed('maya_chen', 'Existing Maya');
    await openScreen();

    const importedMaya = {
      schemaVersion: 1,
      id: 'maya_chen',
      ...bible('Maya Imported'),
      images: [
        {
          id: 'img_face',
          kind: 'mood',
          mood: 'neutral',
          file: 'face.png',
          name: 'face.png',
          mime: 'image/png',
          size: 13,
          addedAt: 1,
        },
      ],
    };
    const rin = {
      schemaVersion: 1,
      id: 'rin_sato',
      ...bible('Rin Sato'),
      images: [],
    };
    const archive = zipSync({
      'maya_chen/character.json': u8(JSON.stringify(importedMaya)),
      'maya_chen/images/face.png': u8('imported-face'),
      'rin_sato/character.json': u8(JSON.stringify(rin)),
    });
    const pickSpy = vi.spyOn(platform.files, 'pickFiles').mockResolvedValueOnce([
      {
        name: 'friends.zip',
        mime: 'application/zip',
        bytes: bytesOf(archive),
      },
    ]);

    startArchiveImport();

    await waitFor(() =>
      expect(screen.getByRole('option', { name: /Rin Sato/ })).toBeInTheDocument(),
    );
    expect(pickSpy).toHaveBeenCalledWith(
      expect.objectContaining({ extensions: ['zip'], mimeTypes: ['application/zip'] }),
    );
    expect(await fs.listIds()).toEqual(['maya_chen', 'maya_chen_2', 'rin_sato']);
    expect((await folderJson('maya_chen')).name).toBe('Existing Maya');
    expect((await folderJson('maya_chen_2')).name).toBe('Maya Imported');
    expect((await folderJson('maya_chen_2')).id).toBe('maya_chen_2');
    expect(await (await fs.readImage('maya_chen_2', 'face.png'))!.text()).toBe('imported-face');
    expect(screen.getByRole('option', { name: /Maya Imported/ })).toBeInTheDocument();
    expect(useCharacters.getState().records.map((record) => record.id)).toEqual([
      'maya_chen',
      'maya_chen_2',
      'rin_sato',
    ]);
    expect(useGame.getState().library.characters).toBe(3);
    expect(screen.getByRole('status')).toHaveTextContent('Imported 2 characters from friends.zip.');
  });

  it('exports the selected saved character as a .zip and requires saved edits first', async () => {
    await seed('maya_chen', 'Maya Chen');
    await openScreen();
    const saveSpy = vi.spyOn(platform.files, 'saveFile').mockImplementation(() => undefined);
    const exportButton = screen.getByRole('button', { name: 'Export character .zip' });
    expect(exportButton).toBeEnabled();

    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Maya Edited' } });
    expect(screen.getByRole('button', { name: 'Export character .zip' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Revert' }));

    fireEvent.click(screen.getByRole('button', { name: 'Export character .zip' }));
    await waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(1));
    expect(saveSpy.mock.calls[0]![0]).toBe('maya_chen.zip');
    expect(saveSpy.mock.calls[0]![2]).toBe('application/zip');
    const files = unzipSync(await readBlobBytes(saveSpy.mock.calls[0]![1] as Blob));
    expect(Object.keys(files)).toEqual(['maya_chen/character.json']);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Exported Maya Chen to maya_chen.zip.',
    );
  });

  it('shows an alert for an unreadable .zip archive and imports nothing', async () => {
    await openScreen();
    const notZip = u8('not a zip');
    vi.spyOn(platform.files, 'pickFiles').mockResolvedValueOnce([
      {
        name: 'broken.zip',
        mime: 'application/zip',
        bytes: bytesOf(notZip),
      },
    ]);

    startArchiveImport();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not import broken.zip: That file is not a readable .zip archive.',
    );
    expect(await fs.listIds()).toEqual([]);
  });

  it('imports characters from several .zip archives at once without collisions between them', async () => {
    await openScreen();
    const alexOne = { schemaVersion: 1, id: 'alex', ...bible('Alex One'), images: [] };
    const alexTwo = { schemaVersion: 1, id: 'alex', ...bible('Alex Two'), images: [] };
    const rin = { schemaVersion: 1, id: 'rin_sato', ...bible('Rin Sato'), images: [] };
    const first = zipSync({ 'alex/character.json': u8(JSON.stringify(alexOne)) });
    const second = zipSync({
      'alex/character.json': u8(JSON.stringify(alexTwo)),
      'rin_sato/character.json': u8(JSON.stringify(rin)),
    });
    const pickSpy = vi.spyOn(platform.files, 'pickFiles').mockResolvedValueOnce([
      { name: 'first.zip', mime: 'application/zip', bytes: bytesOf(first) },
      { name: 'second.zip', mime: 'application/zip', bytes: bytesOf(second) },
    ]);

    startArchiveImport();

    await waitFor(() =>
      expect(screen.getByRole('option', { name: /Alex Two/ })).toBeInTheDocument(),
    );
    expect(pickSpy).toHaveBeenCalledWith(
      expect.objectContaining({ extensions: ['zip'], mimeTypes: ['application/zip'] }),
    );
    expect(await fs.listIds()).toEqual(['alex', 'alex_2', 'rin_sato']);
    expect((await folderJson('alex')).name).toBe('Alex One');
    expect((await folderJson('alex_2')).name).toBe('Alex Two');
    expect((await folderJson('alex_2')).id).toBe('alex_2');
    expect(screen.getByRole('option', { name: /Alex One/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Rin Sato/ })).toBeInTheDocument();
    expect(useCharacters.getState().records.map((record) => record.id)).toEqual([
      'alex',
      'alex_2',
      'rin_sato',
    ]);
    expect(useGame.getState().library.characters).toBe(3);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Imported 3 characters from 2 archives.',
    );
  });

  it('keeps importing valid archives and reports failed ones when several are picked', async () => {
    await openScreen();
    const rin = { schemaVersion: 1, id: 'rin_sato', ...bible('Rin Sato'), images: [] };
    const good = zipSync({ 'rin_sato/character.json': u8(JSON.stringify(rin)) });
    vi.spyOn(platform.files, 'pickFiles').mockResolvedValueOnce([
      { name: 'good.zip', mime: 'application/zip', bytes: bytesOf(good) },
      { name: 'broken.zip', mime: 'application/zip', bytes: bytesOf(u8('not a zip')) },
    ]);

    startArchiveImport();

    await waitFor(() =>
      expect(screen.getByRole('option', { name: /Rin Sato/ })).toBeInTheDocument(),
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Imported 1 character from 1 of 2 archives.');
    expect(alert).toHaveTextContent(
      'Could not import broken.zip: That file is not a readable .zip archive.',
    );
    expect(await fs.listIds()).toEqual(['rin_sato']);
    expect(useCharacters.getState().records.map((record) => record.id)).toEqual(['rin_sato']);
  });

  it('reverts edits, saves all valid drafts (flagging invalid ones), and discards new drafts', async () => {
    await seed('alex', 'Alex');
    await openScreen();
    expect(selectedOption()).toHaveTextContent('Alex');

    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Alex Two' } });
    expect(within(selectedOption()).getByText('Unsaved')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Alex');
    expect(screen.getByText('Reverted to the last saved version.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save character' })).toBeDisabled();
    expect(within(selectedOption()).queryByText('Unsaved')).not.toBeInTheDocument();

    addCharacter();
    fillRequired('Jordan Lee');
    addCharacter();
    expect(selectedOption()).toHaveTextContent('Untitled character');
    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
    expect(screen.getAllByText('Fix the highlighted fields before saving.').length).toBeGreaterThan(
      0,
    );
    expect(screen.getByText('Name is required.')).toBeInTheDocument();
    expect(selectedOption()).toHaveTextContent('Untitled character');
    expect(await fs.listIds()).toEqual(['alex']);

    fillRequired('Pat Kim', 'Smarts');
    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Saved 2 characters to Data/Characters/.',
      ),
    );
    expect(await fs.listIds()).toEqual(['alex', 'jordan_lee', 'pat_kim']);
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect((await folderJson('jordan_lee')).name).toBe('Jordan Lee');
    expect((await folderJson('pat_kim')).name).toBe('Pat Kim');
    expect(screen.getByRole('button', { name: 'Save all' })).toBeDisabled();

    addCharacter();
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Temporary' } });
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    const dialog = screen.getByRole('dialog', { name: 'Discard draft?' });
    expect(dialog).toHaveTextContent('No folder has been created yet.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Discard draft' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(screen.queryByRole('option', { name: /Temporary/ })).not.toBeInTheDocument();
    expect(screen.getByText('Draft discarded.')).toBeInTheDocument();
    expect(await fs.listIds()).toEqual(['alex', 'jordan_lee', 'pat_kim']);
  });

  it('deletes the character folder (character.json + images) only after confirmation', async () => {
    await seed('maya', 'Maya', [{ slot: 'neutral', name: 'face.png', text: 'face' }]);
    await openScreen();
    expect(selectedOption()).toHaveTextContent('Maya');

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    let dialog = screen.getByRole('dialog', { name: 'Delete character?' });
    expect(dialog).toHaveTextContent('Data/Characters/maya/');
    expect(dialog).toHaveTextContent('character.json');
    expect(dialog).toHaveTextContent('images/');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await fs.listIds()).toEqual(['maya']);

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    dialog = screen.getByRole('dialog', { name: 'Delete character?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete character' }));

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Deleted Maya.'));
    expect(await fs.listIds()).toEqual([]);
    expect(await fs.listImages('maya')).toEqual([]);
    expect(await fs.readJson('maya')).toBeNull();
    expect(screen.getByText('No characters yet')).toBeInTheDocument();
    expect(useCharacters.getState().records).toEqual([]);
    expect(useGame.getState().library.characters).toBe(0);
  });

  it('opens the selected character’s folder in the file manager (saved characters only)', async () => {
    await seed('maya', 'Maya');
    await openScreen();
    expect(selectedOption()).toHaveTextContent('Maya');

    const opener = vi.fn(async () => undefined);
    (fs as { openFolder?: typeof opener }).openFolder = opener;

    fireEvent.click(screen.getByRole('button', { name: 'Open folder' }));
    await waitFor(() => expect(opener).toHaveBeenCalledWith('maya'));

    opener.mockRejectedValueOnce(new Error('Folder not found'));
    fireEvent.click(screen.getByRole('button', { name: 'Open folder' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Folder not found'));

    addCharacter();
    expect(screen.getByRole('button', { name: 'Open folder' })).toBeDisabled();
  });

  it('asks before leaving the Characters screen with unsaved changes', async () => {
    await seed('maya', 'Maya');
    useUI.setState({ screen: 'authoringCharacters' });
    render(<App />);
    await waitFor(() => expect(screen.getByRole('option', { name: /Maya/ })).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Maya Changed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Main Menu' }));

    let dialog = screen.getByRole('dialog', { name: 'Leave with unsaved changes?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(useUI.getState().screen).toBe('authoringCharacters');
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Maya Changed');

    fireEvent.click(screen.getByRole('button', { name: 'Main Menu' }));
    dialog = screen.getByRole('dialog', { name: 'Leave with unsaved changes?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Discard & leave' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Street View' }),
    ).toBeInTheDocument();
    expect(useUI.getState().screen).toBe('mainMenu');
    expect((await folderJson('maya')).name).toBe('Maya');
  });

  it('loads saved characters sorted by name, showing the bio preview, and keeps drafts separate', async () => {
    await seed('zara', 'Zara', [], { accentColor: '#c4a1ff', bio: 'Zoologist and night owl.' });
    await seed('alex', 'Alex', [], { bio: 'Line cook with a sketchbook.' });
    await seed('maya', 'Maya', [{ slot: 'neutral', name: 'face.png', text: 'face' }]);
    await openScreen();

    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);
    expect(options[0]).toHaveTextContent('Alex');
    expect(options[1]).toHaveTextContent('Maya');
    expect(options[2]).toHaveTextContent('Zara');
    expect(options[0]).toHaveTextContent('Line cook with a sketchbook.');
    expect(options[2]).toHaveTextContent('Zoologist and night owl.');
    expect(selectedOption()).toHaveTextContent('Alex');
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Alex');

    // Start editing Alex, switch to Maya, edit Maya, then switch back.
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Alex Draft' } });
    fireEvent.click(screen.getByRole('option', { name: /Maya/ }));
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Maya');
    expect(selectedOption()).toHaveTextContent('Runs the evening shift and remembers every order.');
    openGroup('Images');
    await waitFor(() => expect(selectedOption().querySelector('img')).not.toBeNull());
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Maya Draft' } });
    fireEvent.click(screen.getByRole('option', { name: /Alex/ }));
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Alex Draft');

    // Zara's accent color (#c4a1ff) is shown on her list dot.
    const zara = screen.getByRole('option', { name: /Zara/ });
    expect(zara.innerHTML).toContain('196, 161, 255');
    expect(screen.getByRole('button', { name: 'Save all' })).toBeEnabled();
  });

  it('interprets an imported character card with the model for a new context', async () => {
    await openScreen();
    const pickSpy = vi.spyOn(platform.files, 'pickFile');

    // Importing needs a connected story engine; the picker is not opened without one.
    openAddDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Import from character card' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/No story engine is connected/);
    expect(pickSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Open Settings' }));
    expect(useUI.getState().settingsOpen).toBe(true);
    useUI.setState({ settingsOpen: false });

    useSettings.getState().selectConnection('openai');

    // PNG card: flattened locally and sent to the model; first reply unusable → repair retry.
    const png = cardPng({
      spec: 'chara_card_v2',
      data: {
        name: 'Rin Sato',
        description:
          'Short choppy hair, {{char}} wears a green jacket. {{user}} will notice her watchful eyes.',
        personality: 'Dry, watchful, funny once she trusts <USER>.',
        scenario: '{{user}} visits the print shop; {{char}} is rivals with Kenji.',
        first_mes: '“We’re closed,” she says.',
        statPreference: 'smarts',
      },
    });
    pickSpy.mockResolvedValueOnce({ name: 'rin-card.png', mime: 'image/png', bytes: png });
    const interpreted = {
      bible: {
        name: 'Rin Sato',
        age: 29,
        pronouns: 'she/her',
        accentColor: '#38bdf8',
        appearance: 'Choppy dark hair, a faded green work jacket, ink under her nails.',
        bio: 'Runs the night desk at a Lantern City print shop and keeps the press running until dawn.',
        background: {
          rootsFamily: 'Lantern City; practical, self-reliant upbringing.',
          lifeWork: 'Night print-shop desk. Took the night shift to be left alone.',
        },
        personality: {
          voiceHumor: 'Dry and watchful, funny once she trusts you.',
          dreamsFears: 'Save for her own press.',
        },
        demeanorByCompany: { strangers: 'Clipped and wary.', friends: 'Teasing, looser.' },
        romance: { boundaries: 'Honesty first, no games.' },
        statPreference: 'smarts',
      },
    };
    const requestSpy = vi
      .spyOn(platform.http, 'request')
      .mockResolvedValueOnce(replies('not json at all')[0]!)
      .mockResolvedValueOnce(replies(JSON.stringify(interpreted))[0]!);

    openAddDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Import from character card' }));

    await waitFor(() => expect(selectedOption()).toHaveTextContent('Rin Sato'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText(/Imported “Rin Sato” from the character card/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Background work')).not.toBeInTheDocument();
    expect(pickSpy).toHaveBeenCalledWith(expect.objectContaining({ extensions: ['png', 'json'] }));

    // The model saw the flattened card (macros resolved) and the import instructions.
    expect(requestSpy).toHaveBeenCalledTimes(2);
    expect(requestSpy.mock.calls[0]![0].url).toBe('https://api.openai.com/v1/chat/completions');
    const firstBody = JSON.parse(requestSpy.mock.calls[0]![0].body ?? '{}');
    expect(firstBody.messages[0].role).toBe('system');
    expect(firstBody.messages[0].content).toContain(
      'REMOVE the card’s scenario, plot, and all relationships',
    );
    expect(firstBody.messages[0].content).toContain('PG-13');
    expect(firstBody.messages[0].content).toContain('set in {{city}}');
    expect(firstBody.messages[0].content).toMatch(/never write "Lantern City"/i);
    expect(firstBody.messages[1].role).toBe('user');
    const cardText: string = firstBody.messages[1].content;
    expect(cardText).toContain('Character name: Rin Sato');
    expect(cardText).toContain('Scenario from the card:');
    expect(cardText).toContain('Rin Sato wears a green jacket');
    expect(cardText).toContain('the protagonist will notice');
    expect(cardText).toContain(
      'the protagonist visits the print shop; Rin Sato is rivals with Kenji.',
    );
    expect(cardText).not.toMatch(/\{\{\s*(user|char)\s*\}\}/i);
    expect(cardText).not.toContain('<USER>');
    const retryBody = JSON.parse(requestSpy.mock.calls[1]![0].body ?? '{}');
    expect(retryBody.messages).toHaveLength(4);
    expect(retryBody.messages[2]).toMatchObject({ role: 'assistant', content: 'not json at all' });
    expect(retryBody.messages[3].role).toBe('user');
    expect(retryBody.messages[3].content).toContain('That reply was not usable');
    expect(retryBody.messages[3].content).toContain('no {{user}} placeholders');

    // Draft fields come from the model's answer, not from mechanical card mapping.
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Rin Sato');
    expect(screen.getByLabelText(/^Appearance/)).toHaveValue(
      'Choppy dark hair, a faded green work jacket, ink under her nails.',
    );
    expect(screen.getByLabelText(/^Bio/)).toHaveValue(
      'Runs the night desk at a {{city}} print shop and keeps the press running until dawn.',
    );
    expect(screen.getByLabelText('Age')).toHaveValue(29);
    openGroup('Background');
    expect(screen.getByLabelText('Roots & Family')).toHaveValue(
      '{{city}}; practical, self-reliant upbringing.',
    );
    expect(screen.getByLabelText('Life & Work')).toHaveValue(
      'Night print-shop desk. Took the night shift to be left alone.',
    );
    openGroup('Personality');
    expect(screen.getByLabelText('Voice & Humor')).toHaveValue(
      'Dry and watchful, funny once she trusts you.',
    );
    openGroup('Attraction & stat preference');
    expect(screen.getByRole('button', { name: 'Smarts' })).toHaveAttribute('aria-pressed', 'true');
    // The card image becomes the pending neutral mood sprite.
    expect(
      within(slotCard('mood:neutral')).getByText('rin-card.png · unsaved'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save character' }));
    await waitFor(() => expect(screen.getByText('Rin Sato Saved')).toBeInTheDocument());
    expect(await fs.listIds()).toEqual(['rin_sato']);
    expect(await fs.listImages('rin_sato')).toEqual(['rin-card.png']);
    const saved = await folderJson('rin_sato');
    expect(saved).toMatchObject({ name: 'Rin Sato', statPreference: 'smarts' });
    expect((saved.images as { file: string; kind: string; mood?: string }[])[0]).toMatchObject({
      file: 'rin-card.png',
      kind: 'mood',
      mood: 'neutral',
    });

    // JSON card: flattened and sent to the model as well; no portrait.
    pickSpy.mockResolvedValueOnce({
      name: 'june.json',
      mime: 'application/json',
      bytes: jsonBytes({
        name: 'June Park',
        description: 'A quiet regular. She likes {{user}}’s laugh.',
        personality: 'Warm, teasing.',
      }),
    });
    requestSpy.mockResolvedValueOnce(
      replies(
        JSON.stringify({
          bible: {
            name: 'June Park',
            appearance: 'Soft sweater, reading glasses.',
            bio: 'Reads at the corner booth every evening.',
            statPreference: 'charm',
          },
        }),
      )[0]!,
    );
    openAddDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Import from character card' }));
    // The request runs in the background: the dialog closes at once and the
    // player's current selection/edits are left alone until they click Review.
    await screen.findByText(/Imported “June Park” from the character card/);
    expect(screen.getByRole('option', { name: /June Park/ })).toBeInTheDocument();
    expect(selectedOption()).toHaveTextContent('Rin Sato');
    expect(screen.queryByLabelText('Background work')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    expect(selectedOption()).toHaveTextContent('June Park');
    const juneBody = JSON.parse(requestSpy.mock.calls[2]![0].body ?? '{}');
    expect(juneBody.messages[1].content).toContain('Character name: June Park');
    expect(juneBody.messages[1].content).toContain('She likes the protagonist’s laugh.');
    expect(juneBody.messages[1].content).not.toMatch(/\{\{\s*user\s*\}\}/i);
    expect(screen.getByLabelText(/^Appearance/)).toHaveValue('Soft sweater, reading glasses.');
    expect(
      within(slotCard('mood:neutral')).queryByRole('button', { name: 'Remove' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('No home background yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open folder' })).toBeDisabled();

    // Cancelling the picker keeps the dialog open without calling the model; a bad file shows an error.
    pickSpy.mockResolvedValueOnce(null);
    openAddDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Import from character card' }));
    await waitFor(() => expect(pickSpy).toHaveBeenCalledTimes(3));
    expect(requestSpy).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('dialog', { name: 'Add character' })).toBeInTheDocument();

    pickSpy.mockResolvedValueOnce({
      name: 'notes.txt',
      mime: 'text/plain',
      bytes: encode('hello').buffer as ArrayBuffer,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Import from character card' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unsupported file. Choose a character card PNG or a JSON card file.',
    );
    expect(pickSpy).toHaveBeenCalledTimes(4);
    expect(screen.getByRole('dialog', { name: 'Add character' })).toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(2);
    expect(requestSpy).toHaveBeenCalledTimes(3);
  });

  it('generates a character from a prompt with the connected engine (and handles no provider)', async () => {
    await openScreen();
    openAddDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Generate from prompt' }));

    expect(screen.getByRole('dialog', { name: 'Generate from prompt' })).toBeInTheDocument();
    const prompt = screen.getByLabelText('Describe the character');
    expect(prompt).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Generate character' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Describe the character first.');
    expect(useSettings.getState().settings.activeConnectionId).toBeNull();

    fireEvent.change(prompt, {
      target: { value: 'A night-shift nurse who bakes when she can’t sleep.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Generate character' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/No story engine is connected/);
    fireEvent.click(screen.getByRole('button', { name: 'Open Settings' }));
    expect(useUI.getState().settingsOpen).toBe(true);
    expect(screen.queryAllByRole('option')).toHaveLength(0);

    useUI.setState({ settingsOpen: false });
    useSettings.getState().selectConnection('openai');
    const generated = {
      name: 'Noor Haddad',
      age: 31,
      pronouns: 'she/her',
      accentColor: '#e0a066',
      appearance: 'Cropped curls, paint-flecked overalls.',
      bio: 'Runs a tiny framing shop above the laundromat.',
      background: { rootsFamily: '{{city}} roots.', lifeWork: 'Frame shop owner' },
      personality: { voiceHumor: 'Low and unhurried', dreamsFears: 'Keep the shop open' },
      demeanorByCompany: { strangers: 'Polite and brief.', earlyDating: 'Flustered.' },
      romance: { boundaries: 'Honesty first' },
      statPreference: 'Smarts',
    };
    const requestSpy = vi
      .spyOn(platform.http, 'request')
      .mockResolvedValueOnce(replies('not a character at all')[0]!)
      .mockResolvedValueOnce(replies(JSON.stringify({ bible: generated }))[0]!);

    fireEvent.click(screen.getByRole('button', { name: 'Generate character' }));

    await waitFor(() => expect(selectedOption()).toHaveTextContent('Noor Haddad'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText(/Generated “Noor Haddad” from your prompt/)).toBeInTheDocument();
    expect(requestSpy).toHaveBeenCalledTimes(2);
    expect(requestSpy.mock.calls[0]![0].url).toBe('https://api.openai.com/v1/chat/completions');
    const firstBody = JSON.parse(requestSpy.mock.calls[0]![0].body ?? '{}');
    expect(firstBody.messages[0].role).toBe('system');
    expect(firstBody.messages[0].content).toContain('PG-13');
    expect(firstBody.messages[0].content).toContain('set in {{city}}');
    expect(firstBody.messages[0].content).toMatch(/never write "Lantern City"/i);
    expect(firstBody.messages[1].content).toContain('night-shift nurse');
    const retryBody = JSON.parse(requestSpy.mock.calls[1]![0].body ?? '{}');
    expect(retryBody.messages).toHaveLength(4);
    expect(retryBody.messages[2]).toMatchObject({
      role: 'assistant',
      content: 'not a character at all',
    });
    expect(retryBody.messages[3].role).toBe('user');
    expect(retryBody.messages[3].content).toContain('That reply was not usable');
    expect(retryBody.messages[3].content).toContain('no {{user}} placeholders');
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Noor Haddad');
    expect(screen.getByLabelText(/^Appearance/)).toHaveValue(
      'Cropped curls, paint-flecked overalls.',
    );
    expect(screen.getByLabelText('Age')).toHaveValue(31);
    openGroup('Attraction & stat preference');
    expect(screen.getByRole('button', { name: 'Smarts' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Charm' })).toHaveAttribute('aria-pressed', 'false');

    openAddDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Generate from prompt' }));
    fireEvent.change(screen.getByLabelText('Describe the character'), {
      target: { value: 'A librarian.' },
    });
    requestSpy.mockResolvedValueOnce({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ error: { message: 'Incorrect API key' } }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Generate character' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Provider error (401): Incorrect API key',
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.queryByLabelText('Background work')).not.toBeInTheDocument();
  });

  it('runs generation in the background so editing continues, and lets the player cancel', async () => {
    await seed('maya', 'Maya Chen', [{ slot: 'neutral', name: 'face.png', text: 'face' }]);
    await openScreen();
    expect(selectedOption()).toHaveTextContent('Maya Chen');
    useSettings.getState().selectConnection('openai');

    let respond: ((value: ReturnType<typeof replies>[number]) => void) | null = null;
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          respond = resolve;
        }),
    );

    openAddDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Generate from prompt' }));
    fireEvent.change(screen.getByLabelText('Describe the character'), {
      target: { value: 'A night-shift nurse who bakes.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Generate character' }));

    // The dialog closes immediately; the job shows in a non-blocking bar.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const jobs = await screen.findByLabelText('Background work');
    expect(jobs).toHaveTextContent('Generating a character from your prompt…');
    // The job note is cut; the bar only shows the job label and Cancel.
    expect(jobs).not.toHaveTextContent('Runs in the background');
    expect(within(jobs).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(requestSpy).toHaveBeenCalledTimes(1);

    // The player keeps editing the selected character while the model works.
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Maya Editing' } });
    expect(selectedOption()).toHaveTextContent('Maya Editing');
    expect(screen.getByLabelText('Background work')).toBeInTheDocument();

    respond!(
      replies(
        JSON.stringify({
          bible: {
            name: 'Noor Haddad',
            appearance: 'Cropped curls, paint-flecked overalls.',
            bio: 'Runs a tiny framing shop above the laundromat.',
            statPreference: 'charm',
          },
        }),
      )[0]!,
    );

    await screen.findByText(/Generated “Noor Haddad” from your prompt/);
    // The arriving draft does not steal the selection or the current edits.
    expect(selectedOption()).toHaveTextContent('Maya Editing');
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Maya Editing');
    expect(screen.queryByLabelText('Background work')).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Noor Haddad/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    expect(selectedOption()).toHaveTextContent('Noor Haddad');
    expect(screen.getByLabelText(/^Appearance/)).toHaveValue(
      'Cropped curls, paint-flecked overalls.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save character' }));
    await waitFor(() => expect(screen.getByText('Noor Haddad Saved')).toBeInTheDocument());

    // A second job can run while the saved entry is clean; leaving asks first.
    const captured: { signal?: AbortSignal } = {};
    requestSpy.mockImplementationOnce(
      (req) =>
        new Promise((_resolve, reject) => {
          captured.signal = req.signal;
          req.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    openAddDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Generate from prompt' }));
    fireEvent.change(screen.getByLabelText('Describe the character'), {
      target: { value: 'A librarian.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Generate character' }));
    const pending = await screen.findByLabelText('Background work');
    fireEvent.click(screen.getByRole('button', { name: 'Main Menu' }));
    const leave = screen.getByRole('dialog', { name: 'Leave with unsaved changes?' });
    expect(leave).toHaveTextContent('1 character draft with unsaved changes');
    expect(leave).toHaveTextContent(
      'A background request is still running and will be cancelled if you leave.',
    );
    fireEvent.click(within(leave).getByRole('button', { name: 'Stay' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Background work')).toBeInTheDocument();

    // Cancel from the background bar aborts the request and adds no draft.
    fireEvent.click(within(pending).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Background work')).not.toBeInTheDocument();
    expect(screen.getByText('Background request cancelled.')).toBeInTheDocument();
    expect(captured.signal?.aborted).toBe(true);
    expect(screen.getAllByRole('option')).toHaveLength(2);
    await waitFor(() =>
      expect(screen.queryByText(/Generated “A librarian”/)).not.toBeInTheDocument(),
    );
  });

  it('asks before leaving with only a background request running, then cancels it', async () => {
    await seed('maya', 'Maya');
    await openScreen();
    useSettings.getState().selectConnection('openai');
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(
      (req) =>
        new Promise((_resolve, reject) => {
          req.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );

    openAddDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Generate from prompt' }));
    fireEvent.change(screen.getByLabelText('Describe the character'), {
      target: { value: 'A librarian.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Generate character' }));
    await screen.findByLabelText('Background work');

    fireEvent.click(screen.getByRole('button', { name: 'Main Menu' }));
    const leave = screen.getByRole('dialog', { name: 'Leave while a request is running?' });
    expect(leave).toHaveTextContent(
      'A background request is still running and will be cancelled if you leave.',
    );
    expect(leave).not.toHaveTextContent('unsaved');
    fireEvent.click(within(leave).getByRole('button', { name: 'Cancel request & leave' }));
    expect(useUI.getState().screen).toBe('mainMenu');
    expect(screen.queryByLabelText('Background work')).not.toBeInTheDocument();
    expect(requestSpy).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('option')).toHaveLength(1);
    // Let the aborted request's rejection settle inside act.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  });
});
