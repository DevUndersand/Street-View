import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDefaultCity } from '@/city/city';
import { platform } from '@/platform';
import {
  ACTIVE_SAVE_PREF_KEY,
  SAVE_INDEX_KEY,
  SAVE_RECORD_PREFIX,
  SAVE_SLOTS_PREFIX,
  autosaveGameSave,
  createGameSave,
  listGameSaves,
  loadActiveSaveId,
  loadGameSave,
  manualSaveGameSave,
  saveGameSave,
  type GameSave,
} from '@/repositories/saveRepo';
import {
  clearSetupSession,
  loadSetupSession,
  saveSetupSession,
} from '@/repositories/setupSessionRepo';
import { useGame } from '@/store/gameStore';
import { useUI } from '@/store/uiStore';
import { buildNewGameSnapshot, createSetupDraft, type SetupDraft } from '@/wizard/setup';
import { LoadGame } from './LoadGame';

function makeSnapshot(title: string, options: { knownCast?: boolean } = {}) {
  const city = createDefaultCity(1);
  const base = createSetupDraft(
    city,
    ['maya_chen'],
    1,
    {},
    {
      placeIds: city.places.map((place) => place.id),
      characterIds: ['maya_chen'],
    },
  );
  const draft: SetupDraft = {
    ...base,
    characters: {
      ...base.characters,
      maya_chen: { ...base.characters.maya_chen!, name: 'Maya Chen' },
    },
    characterSummaries: {
      maya_chen: 'Runs the counter in {{city}} and keeps late hours.',
    },
    stats: { fitness: 20, appearance: 15, smarts: 15, charm: 15 },
    skills: ['Lockpicking'],
    startDate: '2026-12-17',
    openingMessages: ['You wake in {{city}} as trams ring below.'],
    protagonist: {
      ...base.protagonist,
      name: 'Wren',
      age: 27,
      pronouns: 'she/her',
      bio: 'New in town.',
      appearance: 'Tall, dark coat.',
      accentColor: '#1b3d1a',
    },
    apartment: {
      ...base.apartment,
      name: 'The Blue Loft',
      rent: 950,
      summary: 'A loft above an old print shop.',
      description: 'Two rooms and a tall window onto {{city}}.',
    },
    saveTitle: title,
    saveTitleEdited: true,
  };
  const snapshot = buildNewGameSnapshot(draft, city, 1);
  if (options.knownCast) {
    snapshot.cast.maya_chen!.metProtagonist = true;
    snapshot.cast.maya_chen!.affinity = 4;
    snapshot.cast.maya_chen!.attraction = 1;
  }
  return snapshot;
}

async function addSave(
  title: string,
  updatedAt: number,
  options: { knownCast?: boolean } = {},
): Promise<GameSave> {
  const save = await createGameSave(makeSnapshot(title, options), updatedAt);
  save.title = title;
  save.updatedAt = updatedAt;
  await saveGameSave(save);
  return save;
}

async function clearSaveDb(): Promise<void> {
  const ids = await platform.kv.get<unknown>(SAVE_INDEX_KEY);
  if (Array.isArray(ids)) {
    for (const id of ids) {
      if (typeof id === 'string') {
        await platform.kv.remove(SAVE_RECORD_PREFIX + id);
        await platform.kv.remove(SAVE_SLOTS_PREFIX + id);
      }
    }
  }
  await platform.kv.remove(SAVE_INDEX_KEY);
  platform.prefs.removeItem(ACTIVE_SAVE_PREF_KEY);
}

beforeEach(async () => {
  await clearSaveDb();
  window.localStorage.clear();
  clearSetupSession();
  useGame.setState({ library: { places: 0, characters: 0 }, recentSaves: [], activeSaveId: null });
  useUI.setState({
    screen: 'load',
    settingsOpen: false,
    phoneVisible: true,
    engineConnected: false,
    busy: false,
  });
});

describe('LoadGame', () => {
  it('lists every save newest first with card details and returns to Main Menu', async () => {
    const now = Date.now();
    await addSave('The Long Way Home', now - 60 * 60_000);
    await addSave('A Lamp in the Window', now - 5 * 60_000, { knownCast: true });

    render(<LoadGame />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Load Game' })).toBeInTheDocument();

    const list = await screen.findByRole('list', { name: 'Saved games' });
    const cards = within(list).getAllByRole('article');
    expect(cards.map((card) => card.getAttribute('aria-label'))).toEqual([
      'Save: A Lamp in the Window',
      'Save: The Long Way Home',
    ]);
    expect(screen.getByText('2 saved stories')).toBeInTheDocument();

    const newest = cards[0]!;
    expect(newest).toHaveTextContent('Latest save');
    expect(newest).toHaveTextContent('Wren');
    expect(newest).toHaveTextContent('The Blue Loft');
    expect(newest).toHaveTextContent('17 Dec');
    expect(newest).toHaveTextContent('Morning');
    expect(newest).not.toHaveTextContent('Turn');
    expect(newest).toHaveTextContent('$5,000');
    expect(newest).toHaveTextContent('Rent $950 due 24 Dec');
    expect(newest).toHaveTextContent('You wake in St. Clair Falls as trams ring below.');
    const cast = within(newest).getByRole('list', { name: 'Known cast' });
    expect(cast).toHaveTextContent('Maya Chen');
    expect(cast).toHaveTextContent('+4');
    expect(within(cast).getByTitle(/Affinity \+4/)).toBeInTheDocument();

    const older = cards[1]!;
    expect(older).not.toHaveTextContent('Latest save');
    expect(within(older).queryByRole('list', { name: 'Known cast' })).not.toBeInTheDocument();

    await waitFor(() =>
      expect(useGame.getState().recentSaves.map((save) => save.title)).toEqual([
        'A Lamp in the Window',
        'The Long Way Home',
      ]),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Main Menu' }));
    expect(useUI.getState().screen).toBe('mainMenu');
  });

  it('loads the chosen save, marks it active and opens the game screen', async () => {
    const save = await addSave('A Lamp in the Window', Date.now());
    render(<LoadGame />);

    const card = await screen.findByRole('article', { name: 'Save: A Lamp in the Window' });
    fireEvent.click(within(card).getByRole('button', { name: 'Load A Lamp in the Window' }));

    await waitFor(() => expect(useUI.getState().screen).toBe('game'));
    expect(useGame.getState().activeSaveId).toBe(save.id);
    expect(await loadActiveSaveId()).toBe(save.id);
  });

  it("shows a save's auto and manual slots and loads a chosen slot snapshot", async () => {
    const base = await addSave('Slot Story', 10_000);
    base.cash = 4200;
    await saveGameSave(base);
    const auto = await autosaveGameSave(base, 'Home hub', 11_000);
    const advanced: GameSave = { ...base, cash: 3100, clock: { day: 3, slot: 'evening' } };
    const manual = await manualSaveGameSave(advanced, 'Manual save', 12_000);

    render(<LoadGame />);
    const card = await screen.findByRole('article', { name: 'Save: Slot Story' });
    const details = within(card).getByText('Save slots (1 auto, 1 manual)');
    expect(details).toBeInTheDocument();
    fireEvent.click(details);
    expect(
      within(card).getByRole('list', { name: 'Auto saves for Slot Story' }),
    ).toBeInTheDocument();
    expect(
      within(card).getByRole('list', { name: 'Manual saves for Slot Story' }),
    ).toBeInTheDocument();
    expect(within(card).getByText(/Home hub ·/)).toBeInTheDocument();
    expect(within(card).getByText(/Manual save ·/)).toBeInTheDocument();

    // The manual slot holds the advanced cash/clock snapshot.
    fireEvent.click(
      within(card).getByRole('button', {
        name: `Load manual save: Manual save`,
      }),
    );
    await waitFor(() => expect(useUI.getState().screen).toBe('game'));
    expect(useGame.getState().activeSaveId).toBe(base.id);
    expect(await loadActiveSaveId()).toBe(base.id);
    expect(await loadGameSave(base.id)).toMatchObject({
      id: base.id,
      cash: 3100,
      clock: { day: 3, slot: 'evening' },
    });
    expect(auto.savedAt).toBe(11_000);
    expect(manual.slot.savedAt).toBe(12_000);
  });

  it('asks for confirmation before deleting, supports Cancel, and updates the active save', async () => {
    const now = Date.now();
    const older = await addSave('Old Save', now - 120_000);
    const newer = await addSave('New Save', now - 60_000);
    useGame.setState({ activeSaveId: newer.id });
    render(<LoadGame />);

    const card = await screen.findByRole('article', { name: 'Save: New Save' });
    fireEvent.click(within(card).getByRole('button', { name: 'Delete New Save' }));
    const confirmGroup = within(card).getByRole('group', { name: 'Confirm delete New Save' });
    expect(confirmGroup).toHaveTextContent('Delete this save permanently?');
    expect((await listGameSaves()).map((save) => save.title)).toEqual(['New Save', 'Old Save']);

    fireEvent.click(within(confirmGroup).getByRole('button', { name: 'Cancel' }));
    expect(
      within(card).queryByRole('group', { name: 'Confirm delete New Save' }),
    ).not.toBeInTheDocument();
    expect((await listGameSaves()).map((save) => save.title)).toEqual(['New Save', 'Old Save']);

    fireEvent.click(within(card).getByRole('button', { name: 'Delete New Save' }));
    fireEvent.click(within(card).getByRole('button', { name: 'Confirm delete New Save' }));

    await waitFor(() =>
      expect(screen.queryByRole('article', { name: 'Save: New Save' })).not.toBeInTheDocument(),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Save deleted.');
    expect((await listGameSaves()).map((save) => save.title)).toEqual(['Old Save']);
    expect(useGame.getState().activeSaveId).toBe(older.id);
    expect(useGame.getState().recentSaves.map((save) => save.title)).toEqual(['Old Save']);
    expect(screen.getByRole('article', { name: 'Save: Old Save' })).toBeInTheDocument();
  });

  it('shows the empty state and a New Game shortcut that clears any saved setup', async () => {
    const city = createDefaultCity(1);
    saveSetupSession({
      draft: createSetupDraft(city, [], 1),
      stepIndex: 1,
      focusedPlaceId: null,
      selectedCastId: null,
      generateDone: false,
      completedTaskIds: [],
    });
    render(<LoadGame />);

    const empty = await screen.findByRole('region', { name: 'No saved games' });
    expect(
      within(empty).getByRole('heading', { name: 'No saved stories yet' }),
    ).toBeInTheDocument();
    expect(screen.getByText('0 saved stories')).toBeInTheDocument();
    expect(loadSetupSession()).not.toBeNull();

    fireEvent.click(within(empty).getByRole('button', { name: 'Start a New Game' }));
    expect(useUI.getState().screen).toBe('setup');
    expect(loadSetupSession()).toBeNull();
  });
});
