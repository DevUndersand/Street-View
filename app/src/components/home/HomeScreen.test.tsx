import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PROMPTS } from '@/ai/prompts';
import { createEmptyBible, serializeCharacter } from '@/characters/bible';
import { createDefaultCity } from '@/city/city';
import { resolveCityTag } from '@/city/cityTag';
import { messageHistorySystemPrompt } from '@/messaging/messageHistory';
import { appendPhoneMessage } from '@/messaging/messages';
import { platform } from '@/platform';
import {
  ACTIVE_SAVE_PREF_KEY,
  SAVE_INDEX_KEY,
  SAVE_RECORD_PREFIX,
  SAVE_SLOTS_PREFIX,
  createGameSave,
  listGameSaves,
  loadGameSave,
  loadSaveSlots,
  manualSaveGameSave,
  saveGameSave,
  setActiveSaveId,
} from '@/repositories/saveRepo';
import { useGame } from '@/store/gameStore';
import { useSettings } from '@/store/settingsStore';
import { useUI } from '@/store/uiStore';
import {
  DEFAULT_PACE,
  DEFAULT_TONE,
  buildNewGameSnapshot,
  createSetupDraft,
  pacePrompt,
  tonePrompt,
  type SetupDraft,
} from '@/wizard/setup';
import { HomeScreen } from './HomeScreen';

interface SnapshotOptions {
  title?: string;
  apartmentName?: string;
}

function makeSnapshot(options: SnapshotOptions = {}) {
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
    // Cast member Maya has her own calendar; the player only sees the
    // protagonist's own calendar in the Calendar app and phone notifications.
    characterCalendars: {
      maya_chen: [
        {
          id: 'ce_recurring_friday_afternoon',
          kind: 'recurring',
          attendees: [],
          weekday: 'friday',
          time: 'afternoon',
          title: 'Café shift',
          detail: 'Working the counter in {{city}}.',
          locationId: 'corner_cafe',
          newLocation: false,
        },
        {
          id: 'ce_once_d3_evening',
          kind: 'once',
          attendees: [],
          date: '2026-12-19',
          time: 'evening',
          title: 'Cast-only dinner',
          detail: 'Not shown in the player calendar.',
          summary: '',
          locationId: null,
          newLocation: true,
        },
      ],
    },
    protagonistCalendar: [
      {
        id: 'ce_once_d2_morning',
        kind: 'once',
        attendees: [],
        date: '2026-12-18',
        time: 'morning',
        title: 'Meet the landlord',
        detail: 'Hand over the deposit.',
        summary: 'The landlord was kind in {{city}}.',
        locationId: null,
        newLocation: true,
      },
      {
        id: 'ce_recurring_friday_afternoon',
        kind: 'recurring',
        attendees: [],
        weekday: 'friday',
        time: 'afternoon',
        title: 'Journaling at home',
        detail: 'Writing in {{city}}.',
        locationId: 'apartment',
        newLocation: false,
      },
    ],
    stats: { fitness: 20, appearance: 15, smarts: 15, charm: 15 },
    skills: ['Lockpicking'],
    startDate: '2026-12-17',
    openingMessages: [
      'You wake in a half-unpacked apartment as {{city}} stirs outside.',
      'A tram bell rings below the window, and the day is open.',
    ],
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
      name: options.apartmentName ?? 'The Blue Loft',
      rent: 950,
      summary: 'A loft above an old print shop.',
      description: 'Two rooms and a tall window onto {{city}}.',
    },
    saveTitle: options.title ?? 'A Lamp in the Window',
    saveTitleEdited: true,
  };
  return buildNewGameSnapshot(draft, city, 1);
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

async function renderActiveSave(saveId: string) {
  await setActiveSaveId(saveId);
  useGame.getState().setActiveSaveId(saveId);
  return render(<HomeScreen />);
}

beforeEach(async () => {
  await clearSaveDb();
  for (const path of await platform.places.listPlaceholderImages()) {
    await platform.places.deletePlaceholderImage(path);
  }
  window.localStorage.clear();
  useGame.setState({ recentSaves: [], activeSaveId: null });
  useUI.setState({
    screen: 'game',
    settingsOpen: false,
    phoneVisible: true,
    engineConnected: false,
  });
});

describe('HomeScreen home hub', () => {
  it('matches the home hub: caption, phone widget, calendar and First-morning dock', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    const { container } = await renderActiveSave(save.id);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('main', { name: 'Home hub' })).toBeInTheDocument();
    expect(screen.getByText('A loft above an old print shop.')).toBeInTheDocument();
    // No uploaded home background yet: the desk backdrop stays blank.
    expect(container.querySelector('img')).toBeNull();

    // Phone device: status header with date/time and cash/rent on the right,
    // plus grounded notifications (no separate home widget bubble).
    const phone = screen.getByRole('region', { name: 'Phone home screen' });
    expect(within(phone).getByText('17 Dec · Morning')).toBeInTheDocument();
    expect(phone).not.toHaveTextContent('Turn');
    expect(phone).toHaveTextContent('$5000');
    expect(phone).not.toHaveTextContent('Rent 24 Dec');
    expect(phone.querySelector('[class*="hpWidget"]')).toBeNull();
    const phoneHeader = phone.querySelector('[class*="pmStatus"]');
    expect(phoneHeader).toHaveTextContent('17 Dec · Morning');
    expect(phoneHeader).toHaveTextContent('$5000');
    expect(phoneHeader).not.toHaveTextContent('Rent');
    expect(phone).not.toHaveTextContent('$5,000 cash');
    expect(phone).not.toHaveTextContent('Lantern City · Phone');
    expect(phone).not.toHaveTextContent('Thursday 17 Dec');
    expect(phone).not.toHaveTextContent('The Blue Loft · Home');

    const notifications = within(phone).getByLabelText('Notifications');
    expect(notifications).toHaveTextContent('Journaling at home, 18 Dec · Afternoon');
    expect(notifications).toHaveTextContent('Writing in Lantern City.');
    expect(notifications).toHaveTextContent('Rent due, 24 Dec · Morning');
    expect(notifications).toHaveTextContent('$950 · The Blue Loft');
    expect(notifications).not.toHaveTextContent('Café shift');
    expect(notifications).not.toHaveTextContent('Cast-only dinner');

    expect(
      within(phone)
        .getAllByRole('button')
        .map((button) => button.textContent?.trim()),
    ).toEqual([
      'Calendar',
      'Inspector',
      'Settings',
      'Save / Load',
      'Player Profile',
      'Contacts',
      'Locations',
      'Messaging',
      'Main Menu',
    ]);

    // Calendar window is open by default on the current in-game month and day.
    const calendar = screen.getByRole('region', { name: 'Calendar window' });
    expect(within(calendar).getByText('December 2026')).toBeInTheDocument();
    const grid = within(calendar).getByRole('grid', { name: 'December 2026' });
    const today17 = within(grid).getByRole('button', { name: '17 December, free' });
    expect(today17).toHaveAttribute('aria-pressed', 'true');
    expect(within(calendar).getByText('Thursday 17 December')).toBeInTheDocument();
    expect(within(calendar).getByText('Nothing scheduled — free time.')).toBeInTheDocument();
    expect(calendar).not.toHaveTextContent('17 Dec · Morning');

    // The player's own calendar shows their own once-off and recurring events;
    // other characters' calendars are never shown in the Calendar app.
    expect(within(grid).getByRole('button', { name: '19 December, free' })).toBeInTheDocument();
    fireEvent.click(within(grid).getByRole('button', { name: '18 December, has events' }));
    expect(within(calendar).getByText('Friday 18 December')).toBeInTheDocument();
    expect(within(calendar).getByText('Meet the landlord')).toBeInTheDocument();
    expect(within(calendar).getByText('Location: New location')).toBeInTheDocument();
    expect(within(calendar).getByText('Hand over the deposit.')).toBeInTheDocument();
    expect(within(calendar).getByText('What happened')).toBeInTheDocument();
    expect(
      within(calendar).getByText('The landlord was kind in Lantern City.'),
    ).toBeInTheDocument();
    expect(within(calendar).getByText('Once-off')).toBeInTheDocument();
    expect(within(calendar).getByText('Journaling at home')).toBeInTheDocument();
    expect(within(calendar).getByText('Location: The Blue Loft')).toBeInTheDocument();
    expect(within(calendar).getByText('Writing in Lantern City.')).toBeInTheDocument();
    expect(within(calendar).getByText('Recurring')).toBeInTheDocument();
    expect(within(calendar).getByText('Afternoon')).toBeInTheDocument();
    expect(calendar).not.toHaveTextContent('Café shift');
    expect(calendar).not.toHaveTextContent('Cast-only dinner');
    expect(calendar).not.toHaveTextContent('{{city}}');

    // Day 3 only has a cast-member event, so the player's calendar stays free.
    fireEvent.click(within(grid).getByRole('button', { name: '19 December, free' }));
    expect(within(calendar).getByText('Saturday 19 December')).toBeInTheDocument();
    expect(within(calendar).getByText('Nothing scheduled — free time.')).toBeInTheDocument();
    expect(calendar).not.toHaveTextContent('Cast-only dinner');

    fireEvent.click(within(grid).getByRole('button', { name: '24 December, has events' }));
    expect(within(calendar).getByText('Thursday 24 December')).toBeInTheDocument();
    expect(within(calendar).getByText('Rent due · $950')).toBeInTheDocument();
    expect(within(calendar).getByText('Rent · fixed game rule')).toBeInTheDocument();

    fireEvent.click(within(calendar).getByRole('button', { name: 'Next month' }));
    expect(within(calendar).getByText('January 2027')).toBeInTheDocument();
    fireEvent.click(within(calendar).getByRole('button', { name: 'Today' }));
    expect(within(calendar).getByText('December 2026')).toBeInTheDocument();
    const gridAgain = within(calendar).getByRole('grid', { name: 'December 2026' });
    expect(within(gridAgain).getByRole('button', { name: '17 December, free' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // First-morning arrival card shows narrator messages one at a time, like a scene.
    const firstMorning = screen.getByRole('region', { name: 'First morning' });
    expect(firstMorning).toHaveTextContent('First morning · 17 Dec · Morning · The Blue Loft');
    const firstLine = within(firstMorning).getByRole('button', {
      name: /First morning narration \(1 of 2\)/,
    });
    expect(firstMorning.querySelectorAll('p')).toHaveLength(1);
    expect(firstLine).toHaveTextContent(
      'You wake in a half-unpacked apartment as Lantern City stirs outside.',
    );
    expect(firstMorning).not.toHaveTextContent('A tram bell rings below the window');
    expect(firstMorning).toHaveTextContent('1 of 2');
    expect(
      within(firstMorning).getByText('Click or press Enter / Space to continue'),
    ).toBeInTheDocument();

    // Clicking the apartment backdrop also advances the narration card.
    const homeDesk = screen.getByRole('main', { name: 'Home hub' })
      .firstElementChild as HTMLElement;
    fireEvent.click(homeDesk);
    const secondLine = within(firstMorning).getByRole('button', {
      name: /First morning narration \(2 of 2\)/,
    });
    expect(secondLine).toHaveTextContent(
      'A tram bell rings below the window, and the day is open.',
    );
    expect(firstMorning).not.toHaveTextContent('You wake in a half-unpacked apartment');
    expect(firstMorning).toHaveTextContent('2 of 2');
    expect(within(firstMorning).getByText('The day is yours.')).toBeInTheDocument();

    const dock = screen.getByRole('region', { name: 'Dialogue panel' });
    expect(within(dock).getByText('What are you doing?')).toBeInTheDocument();
    expect(within(dock).getByText('autosaved')).toBeInTheDocument();
    expect(
      within(dock).getByText('Press 1–4 to choose · Enter to set out or act'),
    ).toBeInTheDocument();

    // Wait until... opens a menu of later slots on the same day and advances
    // the clock to the chosen time.
    fireEvent.click(within(dock).getByRole('button', { name: 'Wait until...' }));
    const waitMenu = within(dock).getByRole('menu', { name: 'Wait until later today' });
    expect(
      within(waitMenu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Midday', 'Afternoon', 'Evening', 'Night']);
    fireEvent.click(within(waitMenu).getByRole('menuitem', { name: 'Afternoon' }));
    expect(within(dock).queryByRole('menu')).not.toBeInTheDocument();
    expect(within(phone).getByText('17 Dec · Afternoon')).toBeInTheDocument();
    await waitFor(async () => {
      expect((await loadGameSave(save.id))?.clock).toEqual({ day: 1, slot: 'afternoon' });
    });
    // Only later slots of the same day remain selectable.
    fireEvent.click(within(dock).getByRole('button', { name: 'Wait until...' }));
    const laterMenu = within(dock).getByRole('menu', { name: 'Wait until later today' });
    expect(
      within(laterMenu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Evening', 'Night']);

    // Sleep advances directly to the next morning (next run day, Morning).
    fireEvent.click(within(dock).getByRole('button', { name: 'Sleep' }));
    expect(within(dock).queryByRole('menu')).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Phone home screen' })).getByText(
        '18 Dec · Morning',
      ),
    ).toBeInTheDocument();
    await waitFor(async () => {
      expect((await loadGameSave(save.id))?.clock).toEqual({ day: 2, slot: 'morning' });
    });

    expect(screen.getByRole('main', { name: 'Home hub' })).not.toHaveTextContent('{{city}}');
  });

  it('runs the home check-in on arrival, shows suggestions and applies incoming texts', async () => {
    const previousSettings = useSettings.getState().settings;
    const save = await createGameSave(makeSnapshot(), 5000);
    save.snapshot.cast.maya_chen!.metProtagonist = true;
    save.snapshot.cast.maya_chen!.gaveContactInfo = true;
    await saveGameSave(save);
    const checkInRaw = JSON.stringify({
      suggestions: [
        'Head to the library in {{city}} for a quiet table.',
        'Grab coffee at The Corner Café before the rush.',
        'Tidy the apartment and unpack one box.',
        'Take a walk around the block.',
      ],
      incomingMessages: [{ contactId: 'maya_chen', text: 'Hey, are you free today?' }],
    });
    const pendingCheckIn: ((content: string) => void)[] = [];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(
      () =>
        new Promise((resolve) => {
          pendingCheckIn.push((content) =>
            resolve({
              ok: true,
              status: 200,
              text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
            }),
          );
        }),
    );
    try {
      act(() => useSettings.getState().selectConnection('openai'));
      await renderActiveSave(save.id);
      // The full-screen loading screen holds until the check-in finishes; the
      // hub is not rendered yet.
      expect(await screen.findByRole('status')).toHaveTextContent(
        'Thinking of places to go and things to do…',
      );
      expect(
        screen.queryByRole('heading', { level: 1, name: 'The Blue Loft' }),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Dialogue panel' })).not.toBeInTheDocument();
      await waitFor(() => expect(pendingCheckIn).toHaveLength(1));
      await act(async () => {
        pendingCheckIn.shift()!(checkInRaw);
      });
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      const checkInPhone = screen.getByRole('region', { name: 'Phone home screen' });
      expect(
        within(checkInPhone)
          .getByRole('button', { name: 'Messaging' })
          .querySelector('[data-unread-dot]'),
      ).not.toBeNull();
      const dock = await screen.findByRole('region', { name: 'Dialogue panel' });
      const suggestionsGroup = await within(dock).findByRole('group', {
        name: 'Suggested next actions',
      });
      expect(within(suggestionsGroup).getAllByRole('button')).toHaveLength(4);
      // Suggestions are stored with {{city}} tags but displayed with the real city name.
      expect(
        within(suggestionsGroup).getByText(
          'Head to the library in Lantern City for a quiet table.',
        ),
      ).toBeInTheDocument();
      expect(suggestionsGroup).not.toHaveTextContent('{{city}}');
      expect(requestSpy).toHaveBeenCalledTimes(1);
      const body = JSON.parse((requestSpy.mock.calls[0]![0] as { body?: string }).body ?? '{}') as {
        messages: { role: string; content: string }[];
      };
      expect(body.messages[0]?.content).toContain('home-hub check-in');
      await waitFor(async () => {
        const saved = await loadGameSave(save.id);
        expect(saved?.homeSuggestions).toHaveLength(4);
        expect(saved?.homeSuggestionsClock).toEqual({ day: 1, slot: 'morning' });
        expect(saved?.threads?.maya_chen?.messages).toMatchObject([
          { from: 'contact', text: 'Hey, are you free today?', day: 1, slot: 'morning' },
        ]);
      });
    } finally {
      requestSpy.mockRestore();
      useSettings.setState({ settings: previousSettings });
      window.localStorage.clear();
    }
  });

  it('shows an unread dot on the Messaging app icon and clears it once the thread is read', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    const maya = save.snapshot.cast.maya_chen!;
    maya.metProtagonist = true;
    maya.gaveContactInfo = true;
    const withMessage = appendPhoneMessage(save, 'maya_chen', {
      id: 'msg_incoming',
      from: 'contact',
      text: 'Are you free today?',
      day: 1,
      slot: 'morning',
      read: false,
    });
    await saveGameSave(withMessage);

    await renderActiveSave(save.id);
    await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
    const phone = screen.getByRole('region', { name: 'Phone home screen' });
    const messagingButton = (): HTMLElement =>
      within(phone).getByRole('button', { name: 'Messaging' });
    expect(messagingButton().querySelector('[data-unread-dot]')).not.toBeNull();
    expect(messagingButton()).toHaveAttribute('data-unread-app', 'true');

    fireEvent.click(messagingButton());
    const messaging = screen.getByRole('region', { name: 'Messaging window' });
    // The redundant contact card was cut from the thread view.
    fireEvent.click(
      within(messaging).getByRole('button', { name: 'Open message thread with Maya Chen' }),
    );
    expect(messaging).not.toHaveTextContent('Contact info shared');
    await waitFor(() => expect(messagingButton().querySelector('[data-unread-dot]')).toBeNull());
    expect(messagingButton()).not.toHaveAttribute('data-unread-app');
    const saved = await loadGameSave(save.id);
    expect(saved?.threads?.maya_chen?.messages[0]).toMatchObject({
      id: 'msg_incoming',
      read: true,
    });
  });

  it('runs the scene request pipeline from the composer and opens the scene page', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    // Current-slot events for player and a cast member (and events for other
    // slots/days that must be filtered out of the request).
    save.snapshot.protagonist.calendar.push(
      {
        id: 'player_now',
        kind: 'once',
        attendees: [],
        date: '2026-12-17',
        time: 'morning',
        title: 'Morning tea in {{city}}',
        detail: 'Kettle on.',
        summary: '',
        locationId: 'apartment',
        newLocation: false,
      },
      {
        id: 'player_later',
        kind: 'once',
        attendees: [],
        date: '2026-12-17',
        time: 'evening',
        title: 'Evening plans',
        detail: 'Later.',
        summary: '',
        locationId: null,
        newLocation: true,
      },
    );
    save.snapshot.cast.maya_chen!.calendar.push({
      id: 'maya_now',
      kind: 'once',
      attendees: [],
      date: '2026-12-17',
      time: 'morning',
      title: 'Opening the café in {{city}}',
      detail: 'Unlocking the door.',
      summary: 'Quiet start in {{city}}.',
      locationId: 'corner_cafe',
      newLocation: false,
    });
    await saveGameSave(save);

    const rawReply = [
      '{',
      '  "characterIds": ["cast:maya_chen"],',
      '  "locationId": "place:apartment",',
      '  "requestNewLocation": false',
      '}',
    ].join('\n');
    const startRaw = [
      '{',
      '  "messages": [',
      '    { "speaker": "narrator", "mood": null, "visible": [], "location": "place:apartment", "newLocation": null, "message": "The kettle clicks off in Lantern City as steam curls by the window." },',
      '    { "speaker": "cast:maya_chen", "mood": "warm", "visible": ["cast:maya_chen"], "location": "place:apartment", "newLocation": null, "message": "Morning, Wren." },',
      '    { "speaker": "protagonist", "mood": null, "visible": ["cast:maya_chen"], "location": "place:apartment", "newLocation": null, "message": "Morning." }',
      '  ],',
      '  "choices": ["Pour two cups.", "Ask about the café.", "Look outside."]',
      '}',
    ].join('\n');
    const previousSettings = useSettings.getState().settings;
    const replies = [rawReply, startRaw];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ choices: [{ message: { content: replies.shift() ?? '' } }] }),
    }));
    try {
      await renderActiveSave(save.id);
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      act(() => useSettings.getState().selectConnection('openai'));
      const dock = screen.getByRole('region', { name: 'Dialogue panel' });
      fireEvent.change(within(dock).getByLabelText('Go somewhere or do something at home'), {
        target: { value: '  Make tea at home.  ' },
      });
      fireEvent.click(within(dock).getByRole('button', { name: 'Send' }));

      const scenePanel = await screen.findByRole('region', { name: 'Scene panel' });
      expect(screen.getByRole('main', { name: 'Scene' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1, name: 'The Blue Loft' })).toBeInTheDocument();
      expect(scenePanel).toHaveTextContent('Thursday 17 December · Morning');
      expect(scenePanel).toHaveTextContent(
        'The kettle clicks off in Lantern City as steam curls by the window.',
      );
      expect(scenePanel).not.toHaveTextContent('Morning, Wren.');
      const choices = within(scenePanel).getByRole('group', { name: 'Suggested choices' });
      for (const choice of ['Pour two cups.', 'Ask about the café.', 'Look outside.']) {
        expect(within(choices).getByText(choice)).toBeInTheDocument();
      }
      expect(within(scenePanel).getByLabelText('Your action')).toBeInTheDocument();

      const scriptButton = within(scenePanel).getByRole('button', { name: /Scene script/ });
      // Clicking the scene backdrop advances the script just like the script box.
      const sceneDesk = screen.getByRole('main', { name: 'Scene' })
        .firstElementChild as HTMLElement;
      fireEvent.click(sceneDesk);
      expect(scenePanel).toHaveTextContent('Maya Chen');
      expect(scenePanel).toHaveTextContent('Morning, Wren.');
      expect(scenePanel).not.toHaveTextContent('Happy');
      expect(scenePanel).not.toHaveTextContent(
        'The kettle clicks off in Lantern City as steam curls by the window.',
      );
      fireEvent.click(scriptButton);
      expect(within(scenePanel).getByText('You')).toBeInTheDocument();
      expect(scenePanel).toHaveTextContent('Morning.');
      expect(scenePanel).not.toHaveTextContent('Morning, Wren.');
      expect(screen.queryByRole('region', { name: 'Start scene prompt' })).not.toBeInTheDocument();
      expect(
        screen.queryByRole('region', { name: 'Start scene response' }),
      ).not.toBeInTheDocument();

      // Two model requests: context selection, then the assembled start-scene prompt.
      expect(requestSpy).toHaveBeenCalledTimes(2);
      const startRequest = requestSpy.mock.calls[1]![0] as { body?: string };
      const startBody = JSON.parse(startRequest.body ?? '{}') as {
        messages: { role: string; content: string }[];
      };
      expect(startBody.messages).toHaveLength(2);
      expect(startBody.messages[0]?.role).toBe('system');
      const systemPrompt = startBody.messages[0]?.content ?? '';
      const userPrompt = startBody.messages[1]?.content ?? '';
      expect(systemPrompt).toContain(PROMPTS.sceneStart.choicesOn);
      expect(systemPrompt).not.toMatch(/<<[a-zA-Z0-9_]+>>/);
      expect(systemPrompt).toContain('City & Style');
      expect(systemPrompt).toContain('Protagonist');
      expect(systemPrompt).toContain('Current Location');
      expect(systemPrompt).toContain('Present Cast');
      expect(systemPrompt).toContain('Scene Time');
      expect(systemPrompt).toContain('Player Action');
      expect(userPrompt).not.toContain('{{city}}');
      const protagonistMarker = '\n\n## Protagonist\n\n';
      const locationMarker = '\n\n## Current Location\n\n';
      const knownLocationsMarker = '\n\n## Known Locations\n\n';
      const castMarker = '\n\n## Present Cast\n\n';
      const sceneTimeMarker = '\n\n## Scene Time\n\n';
      const playerActionMarker = '\n\n## Player Action\n\n';
      const protagonistAt = userPrompt.indexOf(protagonistMarker);
      const locationAt = userPrompt.indexOf(locationMarker);
      const knownLocationsAt = userPrompt.indexOf(knownLocationsMarker);
      const castAt = userPrompt.indexOf(castMarker);
      const sceneTimeAt = userPrompt.indexOf(sceneTimeMarker);
      const playerActionAt = userPrompt.indexOf(playerActionMarker);
      expect(protagonistAt).toBeGreaterThan(-1);
      expect(locationAt).toBeGreaterThan(protagonistAt);
      expect(knownLocationsAt).toBeGreaterThan(locationAt);
      expect(castAt).toBeGreaterThan(knownLocationsAt);
      expect(sceneTimeAt).toBeGreaterThan(castAt);
      expect(playerActionAt).toBeGreaterThan(sceneTimeAt);
      const cityStyleMarkup = userPrompt.slice(0, protagonistAt);
      const protagonistMarkup = userPrompt.slice(protagonistAt + 2, locationAt);
      const locationMarkup = userPrompt.slice(locationAt + 2, knownLocationsAt);
      const knownLocationsMarkup = userPrompt.slice(knownLocationsAt + 2, castAt);
      const castMarkup = userPrompt.slice(castAt + castMarker.length, sceneTimeAt);
      const sceneTimeMarkup = userPrompt.slice(sceneTimeAt + 2, playerActionAt);
      const playerActionMarkup = userPrompt.slice(playerActionAt + 2);

      expect(cityStyleMarkup).toContain('## City & Style');
      expect(cityStyleMarkup).toContain('**Premise:**');
      expect(cityStyleMarkup).toContain('**Style guide:**');
      expect(cityStyleMarkup).not.toContain('Opening instructions');
      expect(cityStyleMarkup).toContain(`**Tone:** ${tonePrompt(DEFAULT_TONE)}`);
      expect(cityStyleMarkup).toContain(`**Pace:** ${pacePrompt(DEFAULT_PACE)}`);
      expect(sceneTimeMarkup).toBe('## Scene Time\n\nThursday 17 December 2026 · morning');
      expect(playerActionMarkup).toBe('## Player Action\n\nMake tea at home.');

      expect(protagonistMarkup).toContain('## Protagonist');
      expect(protagonistMarkup).toContain('### Wren (27, she/her)');
      expect(protagonistMarkup).toContain('* **Appearance:** Tall, dark coat.');
      expect(protagonistMarkup).toContain('* **Bio:** New in town.');
      expect(protagonistMarkup).toContain('* **Fitness:** Average');
      expect(protagonistMarkup).toContain('* **Lockpicking:** Beginner');
      expect(protagonistMarkup).toContain('* **Cash on hand:** $5000');
      expect(protagonistMarkup).not.toContain('**Home:**');
      expect(protagonistMarkup).toContain("* **Today's Schedule:**");
      expect(protagonistMarkup).toContain(
        '  * **Morning – The Blue Loft:** Morning tea in Lantern City — Kettle on.',
      );
      expect(protagonistMarkup).not.toContain('No notable skills yet.');
      expect(protagonistMarkup).not.toContain('[Map 0');
      expect(protagonistMarkup).not.toContain('*(silent');

      expect(locationMarkup).toContain('## Current Location');
      expect(locationMarkup).toContain('<!-- id: place:apartment -->');
      expect(locationMarkup).toContain('### The Blue Loft');
      expect(locationMarkup).toContain('Two rooms and a tall window onto Lantern City.');
      expect(locationMarkup).not.toContain('Recurring Background Regulars');
      expect(locationMarkup).not.toContain('[Omit');
      expect(locationMarkup).not.toContain('Ambient scenery');
      expect(knownLocationsMarkup).toContain('## Known Locations');
      expect(knownLocationsMarkup).toContain('(id: place:apartment, current home)');

      expect(castMarkup).toContain('<!-- id: cast:maya_chen -->');
      expect(castMarkup).toContain('## Character: Maya Chen');
      expect(castMarkup).toContain('* **Status:** Unknown — Maya Chen has not met Wren yet.');
      expect(castMarkup).toContain('* **Met before:** No | **Exchanged contact info:** No');
      expect(castMarkup).toContain(
        '* **Affinity:** 0 (-100 to 100) | **Attraction:** 0 (-100 to 100)',
      );
      expect(castMarkup).toContain("* **Today's Schedule:**");
      expect(castMarkup).toContain('Opening the café in Lantern City');
      expect(castMarkup).toContain('Unlocking the door.');
      expect(userPrompt).not.toMatch(/\{\{[^}]+\}\}/);
      expect(userPrompt).not.toContain('[include for each');
      expect(userPrompt).not.toContain('add home.description');
      expect(userPrompt).not.toContain('omit if calendar');
      const request = requestSpy.mock.calls[0]![0] as { body?: string };
      const body = JSON.parse(request.body ?? '{}') as {
        messages: { role: string; content: string }[];
      };
      expect(body.messages[0]?.role).toBe('system');
      expect(body.messages[0]?.content).toContain('roleplayPrompt');
      const payload = JSON.parse(body.messages[1]!.content) as {
        playerContext: Record<string, unknown> & {
          protagonist: { name: string };
          city: { premise: string };
          currentHome: { name: string };
          cash: number;
          rent: { amount: number; dueDay: number; dueDate: string };
          calendar: unknown[];
        };
        timeOfDay: string;
        roleplayPrompt: string;
        catalogue: {
          cast: {
            id: string;
            name: string;
            summary: string;
            metProtagonist: boolean;
            gaveContactInfo: boolean;
            relationshipWithPlayer: { status: string; summary: string; details: string };
            calendar: { time: string; title: string; detail: string; summary?: string }[];
          }[];
          locations: {
            id: string;
            name: string;
            summary: string;
            discovered: boolean;
            home: boolean;
          }[];
        };
      };
      expect(payload.timeOfDay).toBe('morning');
      expect(payload.roleplayPrompt).toBe('Make tea at home.');
      expect(payload.playerContext.protagonist.name).toBe('Wren');
      expect(payload.playerContext.city.premise).toContain('Lantern City');
      expect(payload.playerContext.city.premise).not.toContain('{{city}}');
      expect(payload.playerContext.currentHome.name).toBe('The Blue Loft');
      expect(payload.playerContext.cash).toBe(5000);
      expect(payload.playerContext.rent).toEqual({
        amount: 950,
        dueDay: 8,
        dueDate: '24 Dec',
      });
      expect(payload.playerContext).not.toHaveProperty('relationships');
      expect(payload.playerContext).not.toHaveProperty('castFlags');
      expect(payload.playerContext).not.toHaveProperty('discoveredLocations');
      expect(payload.playerContext.calendar).toEqual([
        {
          time: 'morning',
          title: 'Morning tea in Lantern City',
          detail: 'Kettle on.',
          locationId: 'apartment',
          newLocation: false,
          locationName: 'The Blue Loft',
          attendees: [],
        },
      ]);

      const maya = payload.catalogue.cast.find((entry) => entry.id === 'cast:maya_chen')!;
      expect(maya).toMatchObject({
        name: 'Maya Chen',
        summary: 'Runs the counter in Lantern City and keeps late hours.',
        metProtagonist: false,
        gaveContactInfo: false,
        relationshipWithPlayer: {
          status: 'Unknown',
          summary: 'Maya Chen has not met Wren yet.',
          details: 'Maya Chen has not met Wren yet.',
        },
      });
      expect(maya.calendar).toEqual([
        {
          time: 'morning',
          title: 'Opening the café in Lantern City',
          detail: 'Unlocking the door.',
          summary: 'Quiet start in Lantern City.',
          locationId: 'corner_cafe',
          newLocation: false,
          locationName: 'The Corner Café',
          attendees: [],
        },
      ]);
      const home = payload.catalogue.locations.find((entry) => entry.id === 'place:apartment')!;
      expect(home).toMatchObject({ name: 'The Blue Loft', discovered: true, home: true });
      const destination = payload.catalogue.locations.find((entry) => !entry.home)!;
      expect(destination).toMatchObject({ discovered: false, home: false });
      expect(within(scenePanel).getByRole('button', { name: 'Send' })).toBeEnabled();
    } finally {
      requestSpy.mockRestore();
      useSettings.setState({ settings: previousSettings });
      window.localStorage.clear();
    }
  });

  it('saves a mid-scene checkpoint and reopens that scene at the exact message when loaded', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    await saveGameSave(save);
    const selectionRaw = JSON.stringify({
      characterIds: ['cast:maya_chen'],
      locationId: 'place:apartment',
      requestNewLocation: false,
    });
    const startRaw = JSON.stringify({
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: [],
          location: 'place:apartment',
          newLocation: null,
          message: 'The kettle clicks off.',
        },
        {
          speaker: 'cast:maya_chen',
          mood: 'warm',
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'Morning, Wren.',
        },
        {
          speaker: 'protagonist',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'Morning.',
        },
      ],
      choices: ['Pour two cups.', 'Ask about the café.', 'Look outside.'],
    });
    const previousSettings = useSettings.getState().settings;
    const replies = [selectionRaw, startRaw];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ choices: [{ message: { content: replies.shift() ?? '' } }] }),
    }));
    try {
      const firstView = await renderActiveSave(save.id);
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      act(() => useSettings.getState().selectConnection('openai'));
      const dock = screen.getByRole('region', { name: 'Dialogue panel' });
      fireEvent.change(within(dock).getByLabelText('Go somewhere or do something at home'), {
        target: { value: 'Make tea at home.' },
      });
      fireEvent.click(within(dock).getByRole('button', { name: 'Send' }));
      const scenePanel = await screen.findByRole('region', { name: 'Scene panel' });
      await waitFor(() =>
        expect(screen.queryByRole('status', { name: 'Loading scene' })).not.toBeInTheDocument(),
      );

      // Entering a scene minimizes the phone and collapses open app windows.
      expect(screen.queryByRole('region', { name: 'Phone home screen' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Show phone' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
      const calendarWindow = screen.getByRole('region', { name: 'Calendar window' });
      expect(
        within(calendarWindow).getByRole('button', { name: 'Expand window' }),
      ).toBeInTheDocument();
      expect(within(calendarWindow).queryByRole('grid')).not.toBeInTheDocument();

      // Advance to the middle message, then make a manual save from the phone app.
      fireEvent.click(within(scenePanel).getByRole('button', { name: /Scene script/ }));
      expect(scenePanel).toHaveTextContent('Morning, Wren.');
      fireEvent.click(screen.getByRole('button', { name: 'Show phone' }));
      const phone = screen.getByRole('region', { name: 'Phone home screen' });
      fireEvent.click(within(phone).getByRole('button', { name: 'Save / Load' }));
      const savesWindow = screen.getByRole('region', { name: 'Save / Load window' });
      fireEvent.click(within(savesWindow).getByRole('button', { name: 'Save' }));
      expect(await within(savesWindow).findByText('Checkpoint saved.')).toBeInTheDocument();

      const slots = await loadSaveSlots(save.id);
      expect(slots.manual).toHaveLength(1);
      expect(slots.manual[0]!.save.activeScene?.messageIndex).toBe(1);
      expect(slots.manual[0]!.save.activeScene?.scene.messages).toHaveLength(3);
      const sceneStart = slots.auto.find((slot) => slot.label === 'Scene start');
      expect(sceneStart?.save.activeScene?.messageIndex).toBe(0);

      // Move past the saved message, then load the manual slot via the Saves app.
      fireEvent.click(within(scenePanel).getByRole('button', { name: /Scene script/ }));
      expect(scenePanel).toHaveTextContent('Morning.');
      expect(scenePanel).not.toHaveTextContent('Morning, Wren.');
      const manualRow = await within(savesWindow).findByRole('button', {
        name: /Load manual save: Manual save/,
      });
      fireEvent.click(manualRow);
      expect(await within(savesWindow).findByText('Save slot loaded.')).toBeInTheDocument();
      expect(screen.getByRole('main', { name: 'Scene' })).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Dialogue panel' })).not.toBeInTheDocument();
      expect(scenePanel).toHaveTextContent('Morning, Wren.');
      expect(scenePanel).not.toHaveTextContent('Morning.');
      expect(requestSpy).toHaveBeenCalledTimes(2);

      // A fresh mount (Main Menu Continue / Load Game) also reopens the scene,
      // skips the home check-in and does not write a hub auto save.
      firstView.unmount();
      await renderActiveSave(save.id);
      expect(await screen.findByRole('region', { name: 'Scene panel' })).toHaveTextContent(
        'Morning, Wren.',
      );
      expect(screen.getByRole('main', { name: 'Scene' })).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Dialogue panel' })).not.toBeInTheDocument();
      expect(requestSpy).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('region', { name: 'Phone home screen' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Show phone' })).toBeInTheDocument();
      expect((await loadSaveSlots(save.id)).auto.map((slot) => slot.label)).toEqual([
        'Scene start',
        'Home hub',
      ]);
    } finally {
      requestSpy.mockRestore();
      useSettings.setState({ settings: previousSettings });
      window.localStorage.clear();
    }
  });

  it('requests a new place when the selection flag is set and opens the scene page there', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    await saveGameSave(save);
    const selectionRaw = [
      '{',
      '  "characterIds": ["cast:maya_chen"],',
      '  "locationId": null,',
      '  "requestNewLocation": true',
      '}',
    ].join('\n');
    const placeRaw = [
      '{',
      '  "place": {',
      '    "name": "The Ember Room",',
      '    "backdrop": "bar",',
      '    "icon": "drink",',
      '    "color": "#b76e4a",',
      '    "summary": "A low-lit listening room above a laundromat.",',
      '    "description": "Warm lamps, worn velvet and a turntable humming over the street."',
      '  }',
      '}',
    ].join('\n');
    const startRaw = JSON.stringify({
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:the_ember_room',
          newLocation: null,
          message: 'Warm lamps glow over the Ember Room in Lantern City.',
        },
        {
          speaker: 'cast:maya_chen',
          mood: 'neutral',
          visible: ['cast:maya_chen'],
          location: 'place:the_ember_room',
          newLocation: null,
          message: 'You made it.',
        },
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:the_ember_room',
          newLocation: null,
          message: 'A turntable hums softly.',
        },
      ],
      choices: ['Take a seat.', 'Ask about the music.', 'Order a drink.'],
    });
    const previousSettings = useSettings.getState().settings;
    const replies = [selectionRaw, placeRaw, startRaw];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ choices: [{ message: { content: replies.shift() ?? '' } }] }),
    }));
    const temporarySpy = vi.spyOn(platform.places, 'writeTemporaryLocation');
    try {
      await renderActiveSave(save.id);
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      act(() => useSettings.getState().selectConnection('openai'));
      const dock = screen.getByRole('region', { name: 'Dialogue panel' });
      fireEvent.change(within(dock).getByLabelText('Go somewhere or do something at home'), {
        target: { value: 'Find a late-night listening bar.' },
      });
      fireEvent.click(within(dock).getByRole('button', { name: 'Send' }));

      const scenePanel = await screen.findByRole('region', { name: 'Scene panel' });
      expect(screen.getByRole('main', { name: 'Scene' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1, name: 'The Ember Room' })).toBeInTheDocument();
      expect(temporarySpy).toHaveBeenCalledTimes(1);
      const [temporaryId, temporaryText] = temporarySpy.mock.calls[0]!;
      expect(temporaryId).toBe('the_ember_room');
      expect(JSON.parse(temporaryText)).toEqual({
        schemaVersion: 1,
        id: 'the_ember_room',
        name: 'The Ember Room',
        backdrop: 'bar',
        icon: 'drink',
        color: '#b76e4a',
        summary: 'A low-lit listening room above a laundromat.',
        description: 'Warm lamps, worn velvet and a turntable humming over the street.',
        images: [],
        minorCharacters: [],
      });
      expect(screen.getByText('A low-lit listening room above a laundromat.')).toBeInTheDocument();
      expect(
        screen.queryByText('Warm lamps, worn velvet and a turntable humming over the street.'),
      ).not.toBeInTheDocument();
      expect(scenePanel).toHaveTextContent('Thursday 17 December · Morning');
      expect(scenePanel).toHaveTextContent('Warm lamps glow over the Ember Room in Lantern City.');
      const scriptButton = within(scenePanel).getByRole('button', { name: /Scene script/ });
      fireEvent.click(scriptButton);
      expect(scenePanel).toHaveTextContent('Maya Chen');
      expect(scenePanel).toHaveTextContent('You made it.');
      expect(scenePanel).not.toHaveTextContent('Neutral');
      fireEvent.click(scriptButton);
      expect(scenePanel).toHaveTextContent('A turntable hums softly.');
      expect(scenePanel).not.toHaveTextContent('{{city}}');
      const choices = within(scenePanel).getByRole('group', { name: 'Suggested choices' });
      for (const choice of ['Take a seat.', 'Ask about the music.', 'Order a drink.']) {
        expect(within(choices).getByText(choice)).toBeInTheDocument();
      }
      expect(screen.queryByRole('region', { name: 'Start scene prompt' })).not.toBeInTheDocument();

      expect(requestSpy).toHaveBeenCalledTimes(3);
      const startRequest = requestSpy.mock.calls[2]![0] as { body?: string };
      const startBody = JSON.parse(startRequest.body ?? '{}') as {
        messages: { role: string; content: string }[];
      };
      expect(startBody.messages[0]?.role).toBe('system');
      const systemPrompt = startBody.messages[0]?.content ?? '';
      const userPrompt = startBody.messages[1]?.content ?? '';
      expect(systemPrompt).toContain('"messages"');
      expect(userPrompt).toContain('### The Ember Room');
      expect(userPrompt).toContain('Find a late-night listening bar.');
      const protagonistMarker = '\n\n## Protagonist\n\n';
      const locationMarker = '\n\n## Current Location\n\n';
      const knownLocationsMarker = '\n\n## Known Locations\n\n';
      const castMarker = '\n\n## Present Cast\n\n';
      const sceneTimeMarker = '\n\n## Scene Time\n\n';
      const playerActionMarker = '\n\n## Player Action\n\n';
      const protagonistAt = userPrompt.indexOf(protagonistMarker);
      const locationAt = userPrompt.indexOf(locationMarker);
      const knownLocationsAt = userPrompt.indexOf(knownLocationsMarker);
      const castAt = userPrompt.indexOf(castMarker);
      const sceneTimeAt = userPrompt.indexOf(sceneTimeMarker);
      const playerActionAt = userPrompt.indexOf(playerActionMarker);
      expect(protagonistAt).toBeGreaterThan(-1);
      expect(locationAt).toBeGreaterThan(protagonistAt);
      expect(knownLocationsAt).toBeGreaterThan(locationAt);
      expect(castAt).toBeGreaterThan(knownLocationsAt);
      expect(sceneTimeAt).toBeGreaterThan(castAt);
      expect(playerActionAt).toBeGreaterThan(sceneTimeAt);
      const cityStyleMarkup = userPrompt.slice(0, protagonistAt);
      const protagonistMarkup = userPrompt.slice(protagonistAt + 2, locationAt);
      const locationMarkup = userPrompt.slice(locationAt + 2, knownLocationsAt);
      const knownLocationsMarkup = userPrompt.slice(knownLocationsAt + 2, castAt);
      const castMarkup = userPrompt.slice(castAt + castMarker.length, sceneTimeAt);
      const sceneTimeMarkup = userPrompt.slice(sceneTimeAt + 2, playerActionAt);
      const playerActionMarkup = userPrompt.slice(playerActionAt + 2);
      expect(cityStyleMarkup).toContain('## City & Style');
      expect(sceneTimeMarkup).toBe('## Scene Time\n\nThursday 17 December 2026 · morning');
      expect(playerActionMarkup).toBe('## Player Action\n\nFind a late-night listening bar.');
      expect(protagonistMarkup).toContain('## Protagonist');
      expect(protagonistMarkup).toContain('* **Home:** The Blue Loft');
      expect(protagonistMarkup).not.toContain("Today's Schedule");
      expect(locationMarkup).toBe(
        [
          '## Current Location',
          '',
          '<!-- id: place:the_ember_room -->',
          '### The Ember Room',
          'Warm lamps, worn velvet and a turntable humming over the street.',
        ].join('\n'),
      );
      expect(locationMarkup).not.toContain('Recurring Background Regulars');
      expect(knownLocationsMarkup).toContain('(id: place:the_ember_room)');
      expect(castMarkup).toContain('<!-- id: cast:maya_chen -->');
      expect(castMarkup).toContain('## Character: Maya Chen');
      const secondRequest = requestSpy.mock.calls[1]![0] as { body?: string };
      const body = JSON.parse(secondRequest.body ?? '{}') as {
        messages: { role: string; content: string }[];
      };
      expect(body.messages[0]?.role).toBe('system');
      expect(body.messages[0]?.content).toContain('## Existing Locations');
      expect(body.messages[0]?.content).toContain('Never write a literal city name');
      expect(body.messages[0]?.content).not.toMatch(/<<[a-zA-Z0-9_]+>>/);
      const newPlacePrompt = body.messages[1]?.content ?? '';
      expect(newPlacePrompt).toContain('## City & Style');
      expect(newPlacePrompt).toContain('## Protagonist');
      expect(newPlacePrompt).toContain('### Wren (27, she/her)');
      expect(newPlacePrompt).toContain('## Scene Time\n\nThursday 17 December 2026 · morning');
      expect(newPlacePrompt).toContain('## Player Action\n\nFind a late-night listening bar.');
      expect(newPlacePrompt).toContain('## Selected Cast');
      expect(newPlacePrompt).toContain(
        '- **Maya Chen:** Runs the counter in Lantern City and keeps late hours.',
      );
      expect(newPlacePrompt).toContain('## Existing Locations');
      expect(newPlacePrompt).toContain('- **The Blue Loft:** A loft above an old print shop.');
      expect(newPlacePrompt).not.toContain('{{city}}');
      const saved = await loadGameSave(save.id);
      expect(saved!.snapshot.city.places).toHaveLength(save.snapshot.city.places.length + 1);
      expect(
        saved!.snapshot.city.places.find((place) => place.id === 'the_ember_room'),
      ).toMatchObject({
        id: 'the_ember_room',
        name: 'The Ember Room',
        backdrop: 'bar',
        icon: 'drink',
        color: '#b76e4a',
        summary: 'A low-lit listening room above a laundromat.',
        description: 'Warm lamps, worn velvet and a turntable humming over the street.',
        discovered: true,
        images: [],
        minorCharacters: [],
      });
      expect(within(scenePanel).getByRole('button', { name: 'Send' })).toBeEnabled();
    } finally {
      requestSpy.mockRestore();
      temporarySpy.mockRestore();
      useSettings.setState({ settings: previousSettings });
      window.localStorage.clear();
    }
  });

  it('moves mid-scene to a newly generated location and shows off-screen voices without sprites', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    await saveGameSave(save);
    const selectionRaw = JSON.stringify({
      characterIds: ['cast:maya_chen'],
      locationId: 'place:apartment',
      requestNewLocation: false,
    });
    const startRaw = JSON.stringify({
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'The kettle clicks off in Lantern City.',
        },
        {
          speaker: 'cast:maya_chen',
          mood: 'warm',
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'Morning, Wren.',
        },
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'She slides a cup across the counter.',
        },
      ],
      choices: ['Follow Maya down the street.', 'Stay in.', 'Look outside.'],
    });
    const nextBeatRaw = JSON.stringify({
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'new',
          newLocation: 'a quiet 24-hour laundromat down the street',
          message: 'You step into a bright laundromat.',
        },
        {
          speaker: 'cast:maya_chen',
          mood: 'warm',
          visible: [],
          location: 'new',
          newLocation: null,
          message: 'Over here by the dryers.',
        },
        {
          speaker: 'narrator',
          mood: null,
          visible: [],
          location: 'new',
          newLocation: null,
          message: 'The machines hum softly.',
        },
      ],
      choices: ['Look around.', 'Sit down.', 'Leave.'],
    });
    const placeRaw = JSON.stringify({
      place: {
        name: 'The Suds Room',
        backdrop: 'apartment',
        icon: 'pin',
        color: '#8fb7c9',
        summary: 'A bright laundry room down the street.',
        description: 'Warm dryers and humming fluorescent lights.',
      },
    });
    const previousSettings = useSettings.getState().settings;
    const replies = [selectionRaw, startRaw, nextBeatRaw, placeRaw];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ choices: [{ message: { content: replies.shift() ?? '' } }] }),
    }));
    const tempSpy = vi
      .spyOn(platform.places, 'writeTemporaryLocation')
      .mockResolvedValue(undefined);
    try {
      await renderActiveSave(save.id);
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      act(() => useSettings.getState().selectConnection('openai'));
      const dock = screen.getByRole('region', { name: 'Dialogue panel' });
      fireEvent.change(within(dock).getByLabelText('Go somewhere or do something at home'), {
        target: { value: 'Make tea at home.' },
      });
      fireEvent.click(within(dock).getByRole('button', { name: 'Send' }));
      const scenePanel = await screen.findByRole('region', { name: 'Scene panel' });
      expect(await screen.findByRole('group', { name: 'Present cast' })).toBeInTheDocument();

      fireEvent.click(
        within(scenePanel).getByRole('button', { name: /Follow Maya down the street\./ }),
      );
      await waitFor(() =>
        expect(scenePanel).toHaveTextContent('You step into a bright laundromat.'),
      );
      expect(requestSpy).toHaveBeenCalledTimes(4);
      expect(tempSpy).toHaveBeenCalledWith(
        'the_suds_room',
        expect.stringContaining('"name": "The Suds Room"'),
      );
      expect(screen.getByRole('heading', { level: 1, name: 'The Suds Room' })).toBeInTheDocument();
      expect(screen.getByText('A bright laundry room down the street.')).toBeInTheDocument();
      // The generated place is committed to the live save.
      const saved = await loadGameSave(save.id);
      expect(saved?.snapshot.city.places.some((place) => place.id === 'the_suds_room')).toBe(true);
      expect(screen.getByRole('group', { name: 'Present cast' })).toBeInTheDocument();

      // Next message: Maya is visible no longer and speaks off-screen without a sprite.
      fireEvent.click(within(scenePanel).getByRole('button', { name: /Scene script/ }));
      expect(scenePanel).toHaveTextContent('Over here by the dryers.');
      expect(within(scenePanel).getByText('off-screen')).toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Present cast' })).not.toBeInTheDocument();

      const nextRequestBody = JSON.parse(
        (requestSpy.mock.calls[2]![0] as { body?: string }).body ?? '{}',
      ) as { messages: { role: string; content: string }[] };
      expect(nextRequestBody.messages[1]?.content).toContain('## Current Location');
      expect(nextRequestBody.messages[1]?.content).toContain('<!-- id: place:apartment -->');
      expect(nextRequestBody.messages[1]?.content).toContain('## Known Locations');

      const newPlaceBody = JSON.parse(
        (requestSpy.mock.calls[3]![0] as { body?: string }).body ?? '{}',
      ) as { messages: { role: string; content: string }[] };
      expect(newPlaceBody.messages[1]?.content).toContain(
        '## New Location Cue\n\na quiet 24-hour laundromat down the street',
      );
      expect(newPlaceBody.messages[1]?.content).toContain(
        '## Scene Excerpt\n\n**Narrator:** You step into a bright laundromat.',
      );
    } finally {
      requestSpy.mockRestore();
      tempSpy.mockRestore();
      useSettings.setState({ settings: previousSettings });
      window.localStorage.clear();
    }
  });

  it('sends next-beat requests from choices and free text, appends beats, and ends the scene', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    await saveGameSave(save);
    const selectionRaw = JSON.stringify({
      characterIds: ['cast:maya_chen'],
      locationId: 'place:apartment',
      requestNewLocation: false,
    });
    const startRaw = JSON.stringify({
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'The kettle clicks off in Lantern City.',
        },
        {
          speaker: 'cast:maya_chen',
          mood: 'warm',
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'Morning, Wren.',
        },
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'She slides a cup across the counter.',
        },
      ],
      choices: ['Pour two cups.', 'Ask about the café.', 'Look outside.'],
    });
    const nextBeat1 = JSON.stringify({
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'Maya wipes the counter and pours a cup.',
        },
        {
          speaker: 'cast:maya_chen',
          mood: 'warm',
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'The usual?',
        },
        {
          speaker: 'protagonist',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'Please.',
        },
      ],
      choices: ['Take a sip.', 'Ask about the beans.', 'Look around.'],
    });
    const nextBeat2 = JSON.stringify({
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'You rinse the cups while Maya watches.',
        },
        {
          speaker: 'cast:maya_chen',
          mood: 'warm',
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'You are getting the hang of it.',
        },
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'The morning settles into a rhythm.',
        },
      ],
      choices: ['Dry the cups.', 'Ask about lunch.', 'Step outside.'],
    });
    const endRaw = JSON.stringify({
      recap: 'You spent the morning with Maya in Lantern City and left with a warm cup.',
      timeAdvance: 1,
      statGrowth: { fitness: 0, appearance: 0, smarts: 1, charm: 0 },
      moneyChange: -5,
      newSkills: [],
      skillImprovements: [],
      castChanges: [
        {
          id: 'cast:maya_chen',
          affinity: 2,
          attraction: 0,
          memory: 'Wren asked about the café.',
          contactExchange: true,
          protagonistRelationship: null,
          summary: null,
        },
      ],
      relationshipChanges: [],
      storyFact: 'Maya shared her number.',
      calendarChanges: [],
      placeUpdates: [],
      homeUpdate: null,
    });
    const checkInRaw = JSON.stringify({
      suggestions: ['Dry the cups.', 'Take a walk.', 'Read a book.', 'Plan dinner.'],
      incomingMessages: [],
    });
    const previousSettings = useSettings.getState().settings;
    const replies = [selectionRaw, startRaw, nextBeat2, endRaw, checkInRaw];
    const pendingNext: ((content: string) => void)[] = [];
    let callCount = 0;
    const makeResponse = (content: string) => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
    });
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async () => {
      const call = callCount++;
      if (call === 2) {
        return new Promise((resolve) => {
          pendingNext.push((content) => resolve(makeResponse(content)));
        });
      }
      return makeResponse(replies.shift() ?? '');
    });
    try {
      await renderActiveSave(save.id);
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      act(() => useSettings.getState().selectConnection('openai'));
      const dock = screen.getByRole('region', { name: 'Dialogue panel' });
      fireEvent.change(within(dock).getByLabelText('Go somewhere or do something at home'), {
        target: { value: 'Make tea at home.' },
      });
      fireEvent.click(within(dock).getByRole('button', { name: 'Send' }));

      const scenePanel = await screen.findByRole('region', { name: 'Scene panel' });
      await waitFor(
        () =>
          expect(screen.queryByRole('status', { name: 'Loading scene' })).not.toBeInTheDocument(),
        { timeout: 1500 },
      );
      // Starting a scene writes an auto save on top of the hub-start auto save.
      await waitFor(async () => {
        const slots = await loadSaveSlots(save.id);
        expect(slots.auto.map((slot) => slot.label)).toEqual(['Scene start', 'Home hub']);
        expect(slots.manual).toEqual([]);
      });
      const scriptButton = within(scenePanel).getByRole('button', { name: /Scene script/ });
      fireEvent.click(scriptButton);
      fireEvent.click(scriptButton);
      expect(scenePanel).toHaveTextContent('She slides a cup across the counter.');
      const input = within(scenePanel).getByLabelText('Your action');
      expect(input).toHaveValue('');

      // Scroll wheel: up goes back one message, down goes forward one message.
      fireEvent.wheel(scenePanel, { deltaY: -120 });
      expect(scenePanel).toHaveTextContent('Morning, Wren.');
      expect(scenePanel).not.toHaveTextContent('She slides a cup across the counter.');
      fireEvent.wheel(scenePanel, { deltaY: -120 });
      expect(scenePanel).toHaveTextContent('The kettle clicks off in Lantern City.');
      // Already at the first message: scrolling up does nothing.
      fireEvent.wheel(scenePanel, { deltaY: -120 });
      expect(scenePanel).toHaveTextContent('The kettle clicks off in Lantern City.');
      fireEvent.wheel(scenePanel, { deltaY: 120 });
      expect(scenePanel).toHaveTextContent('Morning, Wren.');
      fireEvent.wheel(scenePanel, { deltaY: 120 });
      expect(scenePanel).toHaveTextContent('She slides a cup across the counter.');

      fireEvent.click(within(scenePanel).getByRole('button', { name: /Ask about the café\./ }));
      await waitFor(() =>
        expect(within(scenePanel).getByRole('status')).toHaveTextContent('Writing the next beat…'),
      );
      // Wheel navigation is disabled while the next beat is being written.
      fireEvent.wheel(scenePanel, { deltaY: -120 });
      expect(scenePanel).toHaveTextContent('She slides a cup across the counter.');
      expect(screen.queryByRole('status', { name: 'Loading scene' })).not.toBeInTheDocument();
      expect(input).toBeDisabled();
      expect(
        within(within(scenePanel).getByRole('group', { name: 'Suggested choices' }))
          .getAllByRole('button')
          .every((button) => (button as HTMLButtonElement).disabled),
      ).toBe(true);
      await waitFor(() => expect(pendingNext).toHaveLength(1));
      await act(async () => {
        pendingNext.shift()!(nextBeat1);
      });

      await waitFor(() =>
        expect(scenePanel).toHaveTextContent('Maya wipes the counter and pours a cup.'),
      );
      expect(scenePanel).not.toHaveTextContent('She slides a cup across the counter.');
      await waitFor(() => expect(input).toBeEnabled());
      expect(within(scenePanel).getByRole('status').textContent).toBe('');
      expect(input).toHaveValue('');
      expect(
        within(scenePanel).queryByRole('button', { name: /Pour two cups\./ }),
      ).not.toBeInTheDocument();
      expect(within(scenePanel).getByRole('button', { name: /Take a sip\./ })).toBeInTheDocument();
      expect(requestSpy).toHaveBeenCalledTimes(3);
      const beat1Request = requestSpy.mock.calls[2]![0] as { body?: string };
      const beat1Body = JSON.parse(beat1Request.body ?? '{}') as {
        messages: { role: string; content: string }[];
      };
      expect(beat1Body.messages[0]?.content).toContain('You write the next beat');
      expect(beat1Body.messages[0]?.content).toContain(PROMPTS.sceneNext.choicesOn);
      expect(beat1Body.messages[1]?.content).toContain('## Scene So Far');
      expect(beat1Body.messages[1]?.content).toContain('#### Turn 1');
      expect(beat1Body.messages[1]?.content).toContain('**Player action:** Make tea at home.');
      expect(beat1Body.messages[1]?.content).toContain('**Maya Chen:** Morning, Wren.');
      expect(beat1Body.messages[1]?.content).toContain('## Player Action\n\nAsk about the café.');
      expect(beat1Body.messages[1]?.content).not.toContain('{{city}}');

      fireEvent.change(input, { target: { value: 'Wash the cups.' } });
      fireEvent.click(within(scenePanel).getByRole('button', { name: 'Send' }));
      await waitFor(() =>
        expect(scenePanel).toHaveTextContent('You rinse the cups while Maya watches.'),
      );
      expect(scenePanel).not.toHaveTextContent('Maya wipes the counter and pours a cup.');
      expect(input).toHaveValue('');
      expect(
        within(scenePanel).getByRole('button', { name: /Dry the cups\./ }),
      ).toBeInTheDocument();
      expect(requestSpy).toHaveBeenCalledTimes(4);
      const beat2Request = requestSpy.mock.calls[3]![0] as { body?: string };
      const beat2Body = JSON.parse(beat2Request.body ?? '{}') as {
        messages: { role: string; content: string }[];
      };
      expect(beat2Body.messages[1]?.content).toContain('#### Turn 2');
      expect(beat2Body.messages[1]?.content).toContain('**Player action:** Ask about the café.');
      expect(beat2Body.messages[1]?.content).toContain(
        '**Narrator:** Maya wipes the counter and pours a cup.',
      );
      expect(beat2Body.messages[1]?.content).toContain('## Player Action\n\nWash the cups.');

      fireEvent.click(within(scenePanel).getByRole('button', { name: 'End scene' }));
      const review = await screen.findByRole('dialog', { name: 'Scene summary review' });
      expect(review).toHaveTextContent(
        'You spent the morning with Maya in Lantern City and left with a warm cup.',
      );
      expect(review).toHaveTextContent('Maya Chen');
      expect(review).toHaveTextContent('Exchanged contact info');
      // The report is shown before any changes are applied to the save.
      expect(await loadGameSave(save.id)).toMatchObject({
        clock: { day: 1, slot: 'morning' },
        cash: 5000,
      });
      expect(within(scenePanel).getByRole('button', { name: 'End scene' })).toBeEnabled();
      fireEvent.click(within(review).getByRole('button', { name: 'Apply changes' }));
      expect(await screen.findByRole('region', { name: 'Dialogue panel' })).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Scene panel' })).not.toBeInTheDocument();
      expect(screen.getByRole('main', { name: 'Home hub' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1, name: 'The Blue Loft' })).toBeInTheDocument();
      const lastScene = screen.getByRole('region', { name: 'Last scene' });
      expect(lastScene).toHaveTextContent(
        'You spent the morning with Maya in Lantern City and left with a warm cup.',
      );
      expect(screen.getByRole('region', { name: 'Phone home screen' })).toHaveTextContent('$4995');
      const afterEnd = await loadGameSave(save.id);
      expect(afterEnd).toMatchObject({
        clock: { day: 1, slot: 'midday' },
        cash: 4995,
        lastSceneRecap: 'You spent the morning with Maya in {{city}} and left with a warm cup.',
      });
      expect(afterEnd!.snapshot.cast.maya_chen).toMatchObject({
        metProtagonist: true,
        gaveContactInfo: true,
        affinity: 2,
      });
      // Returning to the home hub autosaves again.
      await waitFor(async () => {
        const slots = await loadSaveSlots(save.id);
        expect(slots.auto.map((slot) => slot.label)).toEqual([
          'Home hub',
          'Scene start',
          'Home hub',
        ]);
      });
      expect(requestSpy).toHaveBeenCalledTimes(6);
      const endRequest = requestSpy.mock.calls[4]![0] as { body?: string };
      const endBody = JSON.parse(endRequest.body ?? '{}') as {
        messages: { role: string; content: string }[];
      };
      expect(endBody.messages[0]?.content).toContain('closing summary');
      expect(endBody.messages[0]?.content).toContain(PROMPTS.sceneStart.contentRules.pg13);
      expect(endBody.messages[1]?.content).toContain('## Scene So Far');
      expect(endBody.messages[1]?.content).toContain('**Player action:** Wash the cups.');
      expect(endBody.messages[1]?.content).toContain('## Visited Locations');
      // Returning home runs the home check-in for the new clock time.
      const checkInRequest = requestSpy.mock.calls[5]![0] as { body?: string };
      const checkInBody = JSON.parse(checkInRequest.body ?? '{}') as {
        messages: { role: string; content: string }[];
      };
      expect(checkInBody.messages[0]?.content).toContain('home-hub check-in');
      expect(
        await screen.findByRole('group', { name: 'Suggested next actions' }),
      ).toBeInTheDocument();
    } finally {
      requestSpy.mockRestore();
      useSettings.setState({ settings: previousSettings });
      window.localStorage.clear();
    }
  });

  it('shows the end-scene error with Retry, Settings and Back to scene, then retries under the loading screen', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    await saveGameSave(save);
    const selectionRaw = JSON.stringify({
      characterIds: ['cast:maya_chen'],
      locationId: 'place:apartment',
      requestNewLocation: false,
    });
    const startRaw = JSON.stringify({
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'The kettle clicks off in Lantern City.',
        },
        {
          speaker: 'cast:maya_chen',
          mood: 'warm',
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'Morning, Wren.',
        },
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'She slides a cup across the counter.',
        },
      ],
      choices: ['Pour two cups.', 'Ask about the café.', 'Look outside.'],
    });
    const endRaw = JSON.stringify({
      recap: 'You shared tea with Maya in Lantern City.',
      timeAdvance: 20,
      statGrowth: { fitness: 0, appearance: 0, smarts: 0, charm: 0 },
      moneyChange: 0,
      newSkills: [],
      skillImprovements: [],
      castChanges: [],
      relationshipChanges: [],
      storyFact: null,
      calendarChanges: [],
      placeUpdates: [],
      homeUpdate: null,
    });
    const makeResponse = (content: string) => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
    });
    const checkInRaw = JSON.stringify({
      suggestions: ['Make lunch.', 'Call a friend.', 'Tidy up.', 'Rest.'],
      incomingMessages: [],
    });
    const pendingEnd: ((content: string) => void)[] = [];
    const previousSettings = useSettings.getState().settings;
    let call = 0;
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async () => {
      const current = call++;
      if (current === 0) return makeResponse(selectionRaw);
      if (current === 1) return makeResponse(startRaw);
      if (current === 2) throw new Error('Summary service down.');
      if (current === 4) return makeResponse(checkInRaw);
      return new Promise((resolve) => {
        pendingEnd.push((content) => resolve(makeResponse(content)));
      });
    });
    try {
      await renderActiveSave(save.id);
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      act(() => useSettings.getState().selectConnection('openai'));
      const dock = screen.getByRole('region', { name: 'Dialogue panel' });
      fireEvent.change(within(dock).getByLabelText('Go somewhere or do something at home'), {
        target: { value: 'Make tea at home.' },
      });
      fireEvent.click(within(dock).getByRole('button', { name: 'Send' }));
      const scenePanel = await screen.findByRole('region', { name: 'Scene panel' });
      await waitFor(
        () =>
          expect(screen.queryByRole('status', { name: 'Loading scene' })).not.toBeInTheDocument(),
        { timeout: 1500 },
      );

      fireEvent.click(within(scenePanel).getByRole('button', { name: 'End scene' }));
      const errorDialog = await screen.findByRole('alertdialog', {
        name: 'Scene summary error',
      });
      expect(errorDialog).toHaveTextContent('The scene summary could not be written.');
      expect(errorDialog).toHaveTextContent('Summary service down.');
      expect(within(errorDialog).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
      expect(within(errorDialog).getByRole('button', { name: 'Settings' })).toBeInTheDocument();
      expect(
        within(errorDialog).getByRole('button', { name: 'Back to scene' }),
      ).toBeInTheDocument();
      // The scene is untouched while the error overlay is open.
      expect(scenePanel).toHaveTextContent('The kettle clicks off in Lantern City.');
      expect(await loadGameSave(save.id)).toMatchObject({
        clock: { day: 1, slot: 'morning' },
        cash: 5000,
      });

      fireEvent.click(within(errorDialog).getByRole('button', { name: 'Back to scene' }));
      expect(
        screen.queryByRole('alertdialog', { name: 'Scene summary error' }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Scene panel' })).toBeInTheDocument();

      // Retry runs under the full loading screen and applies the summary on success.
      fireEvent.click(within(scenePanel).getByRole('button', { name: 'End scene' }));
      const loading = await screen.findByRole('status', { name: 'Loading scene' });
      expect(loading).toHaveTextContent('Ending the scene — summarizing and moving time on…');
      expect(within(scenePanel).getByRole('button', { name: 'End scene' })).toBeDisabled();
      await waitFor(() => expect(pendingEnd).toHaveLength(1));
      await act(async () => {
        pendingEnd.shift()!(endRaw);
      });
      const reviewDialog = await screen.findByRole('dialog', { name: 'Scene summary review' });
      expect(reviewDialog).toHaveTextContent('You shared tea with Maya in Lantern City.');
      expect(await loadGameSave(save.id)).toMatchObject({
        clock: { day: 1, slot: 'morning' },
        cash: 5000,
      });
      fireEvent.click(within(reviewDialog).getByRole('button', { name: 'Apply changes' }));
      expect(await screen.findByRole('region', { name: 'Dialogue panel' })).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Last scene' })).toHaveTextContent(
        'You shared tea with Maya in Lantern City.',
      );
      const ended = await loadGameSave(save.id);
      expect(ended).toMatchObject({
        clock: { day: 5, slot: 'morning' },
        cash: 5000,
      });
      expect(requestSpy).toHaveBeenCalledTimes(5);
      expect(
        await screen.findByRole('group', { name: 'Suggested next actions' }),
      ).toBeInTheDocument();
    } finally {
      requestSpy.mockRestore();
      useSettings.setState({ settings: previousSettings });
      window.localStorage.clear();
    }
  });

  it('shows present cast mood images on the stage and updates them as lines progress', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    await saveGameSave(save);
    const selectionRaw = JSON.stringify({
      characterIds: ['cast:maya_chen'],
      locationId: 'place:apartment',
      requestNewLocation: false,
    });
    const startRaw = JSON.stringify({
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'The café hums around you.',
        },
        {
          speaker: 'cast:maya_chen',
          mood: 'warm',
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'Morning, Wren.',
        },
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'She sets down two cups.',
        },
      ],
      choices: ['Pour two cups.', 'Ask about the café.', 'Look outside.'],
    });
    const characterJson = serializeCharacter({
      id: 'maya_chen',
      bible: { ...createEmptyBible(), name: 'Maya Chen', accentColor: '#e0a066' },
      images: [
        {
          id: 'img_neutral',
          kind: 'mood',
          mood: 'neutral',
          file: 'neutral.png',
          name: 'neutral.png',
          mime: 'image/png',
          size: 1,
          addedAt: 1,
        },
        {
          id: 'img_warm',
          kind: 'mood',
          mood: 'warm',
          file: 'warm.png',
          name: 'warm.png',
          mime: 'image/png',
          size: 1,
          addedAt: 2,
        },
      ],
      updatedAt: 1,
    });
    const previousSettings = useSettings.getState().settings;
    const replies = [selectionRaw, startRaw];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ choices: [{ message: { content: replies.shift() ?? '' } }] }),
    }));
    const readJsonSpy = vi
      .spyOn(platform.characters, 'readJson')
      .mockImplementation(async (id) => (id === 'maya_chen' ? characterJson : null));
    const readImageSpy = vi
      .spyOn(platform.characters, 'readImage')
      .mockImplementation(async (_id, name) => new Blob([name], { type: 'image/png' }));
    try {
      await renderActiveSave(save.id);
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      act(() => useSettings.getState().selectConnection('openai'));
      const dock = screen.getByRole('region', { name: 'Dialogue panel' });
      fireEvent.change(within(dock).getByLabelText('Go somewhere or do something at home'), {
        target: { value: 'Make tea at home.' },
      });
      fireEvent.click(within(dock).getByRole('button', { name: 'Send' }));

      const scenePanel = await screen.findByRole('region', { name: 'Scene panel' });
      const stage = screen.getByRole('group', { name: 'Present cast' });
      const actor = (): HTMLElement =>
        stage.querySelector('[data-speaker="cast:maya_chen"]') as HTMLElement;
      await waitFor(() => expect(readJsonSpy).toHaveBeenCalledWith('maya_chen'));
      await waitFor(() => expect(readImageSpy).toHaveBeenCalledWith('maya_chen', 'neutral.png'));
      await waitFor(() => expect(actor().querySelector('img')).not.toBeNull());
      expect(actor()).toHaveAttribute('data-mood', 'neutral');
      expect(actor()).toHaveAttribute('data-speaking', 'false');
      const neutralSrc = actor().querySelector('img')?.getAttribute('src');
      expect(neutralSrc).toMatch(/^blob:/);

      fireEvent.click(within(scenePanel).getByRole('button', { name: /Scene script/ }));
      await waitFor(() => expect(actor()).toHaveAttribute('data-mood', 'warm'));
      expect(actor()).toHaveAttribute('data-speaking', 'true');
      await waitFor(() => expect(readImageSpy).toHaveBeenCalledWith('maya_chen', 'warm.png'));
      await waitFor(() =>
        expect(actor().querySelector('img')?.getAttribute('src')).not.toBe(neutralSrc),
      );
      expect(within(stage).getByRole('img', { name: 'Maya Chen' })).toBeInTheDocument();
    } finally {
      requestSpy.mockRestore();
      readJsonSpy.mockRestore();
      readImageSpy.mockRestore();
      useSettings.setState({ settings: previousSettings });
      window.localStorage.clear();
    }
  });

  it('shows an inline error and no debug sections when place generation fails', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    await saveGameSave(save);
    const selectionRaw = JSON.stringify({
      characterIds: ['cast:maya_chen'],
      locationId: null,
      requestNewLocation: true,
    });
    const badPlace = JSON.stringify({ place: { name: 'Still Not A Place' } });
    const previousSettings = useSettings.getState().settings;
    const replies = [selectionRaw, badPlace, badPlace];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ choices: [{ message: { content: replies.shift() ?? '' } }] }),
    }));
    try {
      await renderActiveSave(save.id);
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      act(() => useSettings.getState().selectConnection('openai'));
      const dock = screen.getByRole('region', { name: 'Dialogue panel' });
      fireEvent.change(within(dock).getByLabelText('Go somewhere or do something at home'), {
        target: { value: 'Find a late-night listening bar.' },
      });
      fireEvent.click(within(dock).getByRole('button', { name: 'Send' }));

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(
        'The place is missing required fields: Summary is required. Description is required.',
      );
      for (const name of [
        'Scene context response',
        'New place response',
        'Start scene prompt',
        'Start scene response',
      ]) {
        expect(screen.queryByRole('region', { name })).not.toBeInTheDocument();
      }
      expect(screen.queryByRole('main', { name: 'Scene' })).not.toBeInTheDocument();
      expect(requestSpy).toHaveBeenCalledTimes(3);
      await waitFor(() => expect(within(dock).getByRole('button', { name: 'Send' })).toBeEnabled());
    } finally {
      requestSpy.mockRestore();
      useSettings.setState({ settings: previousSettings });
      window.localStorage.clear();
    }
  });

  it('shows an inline error and no debug sections when the opening request fails', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    await saveGameSave(save);
    const selectionRaw = JSON.stringify({
      characterIds: ['cast:maya_chen'],
      locationId: 'place:apartment',
      requestNewLocation: false,
    });
    const badStart = JSON.stringify({
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'The kettle clicks off in Lantern City.',
        },
        {
          speaker: 'protagonist',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'Tea.',
        },
      ],
      choices: ['Only one.', 'Only two.'],
    });
    const previousSettings = useSettings.getState().settings;
    const replies = [selectionRaw, badStart, badStart];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ choices: [{ message: { content: replies.shift() ?? '' } }] }),
    }));
    try {
      await renderActiveSave(save.id);
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      act(() => useSettings.getState().selectConnection('openai'));
      const dock = screen.getByRole('region', { name: 'Dialogue panel' });
      fireEvent.change(within(dock).getByLabelText('Go somewhere or do something at home'), {
        target: { value: 'Make tea at home.' },
      });
      fireEvent.click(within(dock).getByRole('button', { name: 'Send' }));

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('messages must contain 3 to 8 entries.');
      for (const name of [
        'Scene context response',
        'New place response',
        'Start scene prompt',
        'Start scene response',
      ]) {
        expect(screen.queryByRole('region', { name })).not.toBeInTheDocument();
      }
      expect(screen.queryByRole('main', { name: 'Scene' })).not.toBeInTheDocument();
      expect(requestSpy).toHaveBeenCalledTimes(3);
      await waitFor(() => expect(within(dock).getByRole('button', { name: 'Send' })).toBeEnabled());
    } finally {
      requestSpy.mockRestore();
      useSettings.setState({ settings: previousSettings });
      window.localStorage.clear();
    }
  });

  it('shows a full loading screen with step text while the scene request pipeline runs', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    await saveGameSave(save);
    const selectionRaw = JSON.stringify({
      characterIds: ['cast:maya_chen'],
      locationId: null,
      requestNewLocation: true,
    });
    const placeRaw = JSON.stringify({
      place: {
        name: 'The Ember Room',
        backdrop: 'bar',
        icon: 'drink',
        color: '#b76e4a',
        summary: 'A low-lit listening room above a laundromat.',
        description: 'Warm lamps, worn velvet and a turntable humming over the street.',
      },
    });
    const startRaw = JSON.stringify({
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:the_ember_room',
          newLocation: null,
          message: 'Warm lamps glow.',
        },
        {
          speaker: 'cast:maya_chen',
          mood: 'neutral',
          visible: ['cast:maya_chen'],
          location: 'place:the_ember_room',
          newLocation: null,
          message: 'You made it.',
        },
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:the_ember_room',
          newLocation: null,
          message: 'A turntable hums.',
        },
      ],
      choices: ['Take a seat.', 'Ask about the music.', 'Order a drink.'],
    });
    const previousSettings = useSettings.getState().settings;
    const pending: ((content: string) => void)[] = [];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(
      () =>
        new Promise((resolve) => {
          pending.push((content) =>
            resolve({
              ok: true,
              status: 200,
              text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
            }),
          );
        }),
    );
    try {
      await renderActiveSave(save.id);
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      act(() => useSettings.getState().selectConnection('openai'));
      const dock = screen.getByRole('region', { name: 'Dialogue panel' });
      fireEvent.change(within(dock).getByLabelText('Go somewhere or do something at home'), {
        target: { value: 'Find a late-night listening bar.' },
      });
      fireEvent.click(within(dock).getByRole('button', { name: 'Send' }));

      const loading = await screen.findByRole('status', { name: 'Loading scene' });
      expect(loading).toHaveTextContent('Setting the scene…');
      await waitFor(() => expect(pending).toHaveLength(1));
      await act(async () => {
        pending.shift()!(selectionRaw);
      });
      await waitFor(() =>
        expect(screen.getByRole('status', { name: 'Loading scene' })).toHaveTextContent(
          'Finding a new place…',
        ),
      );
      await waitFor(() => expect(pending.length).toBeGreaterThan(0));
      await act(async () => {
        pending.shift()!(placeRaw);
      });
      await waitFor(() =>
        expect(screen.getByRole('status', { name: 'Loading scene' })).toHaveTextContent(
          'Writing the opening…',
        ),
      );
      await waitFor(() => expect(pending.length).toBeGreaterThan(0));
      await act(async () => {
        pending.shift()!(startRaw);
      });

      expect(await screen.findByRole('region', { name: 'Scene panel' })).toHaveTextContent(
        'Warm lamps glow.',
      );
      await waitFor(
        () =>
          expect(screen.queryByRole('status', { name: 'Loading scene' })).not.toBeInTheDocument(),
        { timeout: 1500 },
      );
      expect(requestSpy).toHaveBeenCalledTimes(3);
    } finally {
      requestSpy.mockRestore();
      useSettings.setState({ settings: previousSettings });
      window.localStorage.clear();
    }
  });

  it('opens the profile editor from the clickable profile card and persists edits', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    await renderActiveSave(save.id);
    await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
    const phone = screen.getByRole('region', { name: 'Phone home screen' });
    fireEvent.click(within(phone).getByRole('button', { name: 'Player Profile' }));
    const profile = screen.getByRole('region', { name: 'Profile window' });

    fireEvent.click(within(profile).getByRole('button', { name: 'Edit profile' }));
    expect(
      within(profile).getByRole('heading', { level: 4, name: 'Edit Profile' }),
    ).toBeInTheDocument();
    expect(within(profile).getByRole('button', { name: 'Back' })).toBeInTheDocument();
    expect(within(profile).queryByText('Money')).not.toBeInTheDocument();
    const form = within(profile).getByRole('form', { name: 'Edit profile' });
    expect(within(form).getByLabelText('Name')).toHaveValue('Wren');
    expect(within(form).getByLabelText('Age')).toHaveValue(27);
    expect(within(form).getByLabelText('Pronouns')).toHaveValue('she/her');
    expect(within(form).getByLabelText('Color')).toHaveValue('#1b3d1a');
    expect(within(form).getByLabelText('Appearance')).toHaveValue('Tall, dark coat.');
    expect(within(form).getByLabelText('Bio')).toHaveValue('New in town.');

    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Wren Ash' } });
    fireEvent.change(within(form).getByLabelText('Age'), { target: { value: '' } });
    fireEvent.change(within(form).getByLabelText('Pronouns'), { target: { value: 'they/them' } });
    fireEvent.change(within(form).getByLabelText('Color'), { target: { value: '#38bdf8' } });
    fireEvent.change(within(form).getByLabelText('Appearance'), {
      target: { value: 'Short silver hair, green coat.' },
    });
    fireEvent.change(within(form).getByLabelText('Bio'), {
      target: { value: 'New in Lantern City and fixing clocks.' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    expect(await within(profile).findByText('Wren Ash')).toBeInTheDocument();
    expect(within(profile).queryByRole('form', { name: 'Edit profile' })).not.toBeInTheDocument();
    expect(within(profile).getByText('they/them')).toBeInTheDocument();
    expect(profile).not.toHaveTextContent('New in Lantern City and fixing clocks.');
    expect(profile).not.toHaveTextContent('Short silver hair, green coat.');
    expect(profile).not.toHaveTextContent('{{city}}');
    expect(within(profile).getByRole('status')).toHaveTextContent('Profile saved.');

    const saved = await loadGameSave(save.id);
    expect(saved!.snapshot.protagonist).toMatchObject({
      name: 'Wren Ash',
      pronouns: 'they/them',
      accentColor: '#38bdf8',
      appearance: 'Short silver hair, green coat.',
      bio: 'New in {{city}} and fixing clocks.',
    });
    expect(saved!.snapshot.protagonist).not.toHaveProperty('age');
    expect(saved!.snapshot.protagonist).not.toHaveProperty('background');
  });

  it('validates profile edits and goes back without changing the protagonist', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    await renderActiveSave(save.id);
    await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
    const phone = screen.getByRole('region', { name: 'Phone home screen' });
    fireEvent.click(within(phone).getByRole('button', { name: 'Player Profile' }));
    const profile = screen.getByRole('region', { name: 'Profile window' });

    fireEvent.click(within(profile).getByRole('button', { name: 'Edit profile' }));
    const form = within(profile).getByRole('form', { name: 'Edit profile' });
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Changed' } });
    fireEvent.change(within(form).getByLabelText('Age'), { target: { value: '17.5' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(within(form).getByRole('alert')).toHaveTextContent(
      'Age must be a whole number from 0 to 999.',
    );
    expect(within(profile).getByRole('form', { name: 'Edit profile' })).toBeInTheDocument();

    fireEvent.click(within(profile).getByRole('button', { name: 'Back' }));
    expect(within(profile).queryByRole('form', { name: 'Edit profile' })).not.toBeInTheDocument();
    expect(within(profile).getByText('Wren')).toBeInTheDocument();
    expect(within(profile).getByText('27 · she/her')).toBeInTheDocument();
    expect(within(profile).getByText('Money')).toBeInTheDocument();
    expect((await loadGameSave(save.id))!.snapshot.protagonist.name).toBe('Wren');
  });

  it('opens data-driven app windows from the phone and toggles the phone with the corner icon', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    // Discover one destination so it appears in the Locations list; the
    // remaining destinations stay undiscovered and hidden from the list.
    const discoveredDestination = save.snapshot.city.places.find((place) => !place.home)!;
    discoveredDestination.discovered = true;
    await saveGameSave(save);
    await renderActiveSave(save.id);
    await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });

    // The phone icon hides and restores the phone without closing windows.
    fireEvent.click(screen.getByRole('button', { name: 'Hide phone' }));
    expect(screen.queryByRole('region', { name: 'Phone home screen' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Calendar window' })).toBeInTheDocument();
    const showPhone = screen.getByRole('button', { name: 'Show phone' });
    expect(showPhone).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(showPhone);
    expect(screen.getByRole('button', { name: 'Hide phone' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    const phone = screen.getByRole('region', { name: 'Phone home screen' });

    fireEvent.click(within(phone).getByRole('button', { name: 'Locations' }));
    const locations = screen.getByRole('region', { name: 'Locations window' });
    expect(
      within(locations).queryByRole('heading', { level: 4, name: 'Locations' }),
    ).not.toBeInTheDocument();
    expect(locations).not.toHaveTextContent('Lantern City');
    expect(within(locations).queryByText('Search places or address')).not.toBeInTheDocument();
    expect(locations.querySelector('[class*="mapCanvas"]')).toBeNull();
    expect(
      within(locations).getByRole('list', { name: 'Discovered locations' }),
    ).toBeInTheDocument();
    const homeRow = within(locations).getByRole('button', {
      name: 'Open location details for The Blue Loft',
    });
    expect(within(homeRow).getByRole('img', { name: 'Home' })).toBeInTheDocument();
    expect(homeRow).not.toHaveTextContent('Home');
    fireEvent.click(homeRow);
    expect(
      within(locations).getByRole('heading', { level: 4, name: 'The Blue Loft' }),
    ).toBeInTheDocument();
    expect(locations).not.toHaveTextContent('Home base');
    expect(locations).not.toHaveTextContent('A loft above an old print shop.');
    expect(locations).toHaveTextContent('Rent $950 due 24 Dec.');
    expect(locations).toHaveTextContent('Two rooms and a tall window onto Lantern City.');
    expect(locations).not.toHaveTextContent('{{city}}');
    fireEvent.click(within(locations).getByRole('button', { name: 'Back' }));
    expect(
      within(locations).getByRole('list', { name: 'Discovered locations' }),
    ).toBeInTheDocument();

    const destination = save.snapshot.city.places.find((place) => !place.home);
    expect(destination).toBeDefined();
    const destinationName = resolveCityTag(destination!.name, 'Lantern City');
    const destinationRow = within(locations).getByRole('button', {
      name: `Open location details for ${destinationName}`,
    });
    expect(within(destinationRow).getByRole('img', { name: 'Destination' })).toBeInTheDocument();
    fireEvent.click(destinationRow);
    expect(
      within(locations).getByRole('heading', { level: 4, name: destinationName }),
    ).toBeInTheDocument();
    expect(within(locations).queryByText('Destination')).not.toBeInTheDocument();
    const destinationSummary = resolveCityTag(destination!.summary, 'Lantern City');
    const destinationDescription = resolveCityTag(destination!.description, 'Lantern City');
    if (destinationSummary) expect(locations).not.toHaveTextContent(destinationSummary);
    if (destinationDescription) expect(locations).toHaveTextContent(destinationDescription);
    expect(locations).not.toHaveTextContent('{{city}}');
    fireEvent.click(within(locations).getByRole('button', { name: 'Back' }));
    // Undiscovered locations are not shown in the list at all.
    const undiscovered = save.snapshot.city.places.find(
      (place) => !place.home && !place.discovered,
    );
    expect(undiscovered).toBeDefined();
    const undiscoveredName = resolveCityTag(undiscovered!.name, 'Lantern City');
    expect(
      within(locations).queryByRole('button', {
        name: `Open location details for ${undiscoveredName}`,
      }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(phone).getByRole('button', { name: 'Player Profile' }));
    const profile = screen.getByRole('region', { name: 'Profile window' });
    expect(
      within(profile).queryByRole('heading', { level: 4, name: 'Profile' }),
    ).not.toBeInTheDocument();
    expect(within(profile).getByText('Wren')).toBeInTheDocument();
    expect(profile).toHaveTextContent('27 · she/her');
    expect(profile).not.toHaveTextContent('Used to fix clocks.');
    expect(profile).not.toHaveTextContent('Tall, dark coat.');
    expect(within(profile).getByText('Average · 20')).toBeInTheDocument();
    expect(profile).toHaveTextContent('Lockpicking');
    expect(profile).toHaveTextContent('Beginner · 1');
    expect(profile).toHaveTextContent('$5,000');
    expect(profile).toHaveTextContent('$950 rent');
    expect(profile).toHaveTextContent('due 24 Dec · no missed rents');
    expect(profile).toHaveTextContent('No job yet');

    fireEvent.click(within(phone).getByRole('button', { name: 'Inspector' }));
    const inspector = screen.getByRole('region', { name: 'Inspector window' });
    expect(inspector.style.getPropertyValue('--hub-window-width')).toBe('672px');
    expect(inspector.querySelector('[class*="inspectorScreen"]')).not.toBeNull();
    expect(
      within(inspector).queryByRole('heading', { level: 4, name: 'Inspector' }),
    ).not.toBeInTheDocument();
    const tree = within(inspector).getByRole('tree', { name: 'Save state' });
    expect(within(tree).getByRole('button', { name: /^state/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(within(tree).getByRole('button', { name: /^live/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(tree).toHaveTextContent('Thursday 17 December');
    expect(tree).toHaveTextContent('"Morning"');
    expect(tree).toHaveTextContent('"24 Dec"');
    expect(within(tree).getByText('"Wren"')).toBeInTheDocument();
    expect(within(tree).getByText('"she/her"')).toBeInTheDocument();
    expect(within(tree).getAllByText('"The Blue Loft"').length).toBeGreaterThan(0);
    expect(tree).toHaveTextContent('fitness');
    // Opening narration is stored as separate messages, not one blob; story
    // facts are always present as a (possibly empty) list in the save.
    expect(tree).not.toHaveTextContent('openingNarration');
    expect(within(tree).getByRole('button', { name: /^openingMessages/ })).toBeInTheDocument();
    expect(within(tree).getByRole('button', { name: /^storyFacts/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(within(tree).getByRole('button', { name: /^skills/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    fireEvent.click(within(tree).getByRole('button', { name: /^skills/ }));
    fireEvent.click(within(tree).getByRole('button', { name: /^\[0\]/ }));
    expect(within(tree).getByText('"Lockpicking"')).toBeInTheDocument();
    expect(within(tree).getByText('"skill_1"')).toBeInTheDocument();
    fireEvent.click(within(tree).getByRole('button', { name: /^city/ }));
    expect(within(tree).getByText('"Lantern City"')).toBeInTheDocument();
    // Long strings start as compact previews and expand to show the full text.
    const premiseToggle = within(tree).getByRole('button', { name: /^premise/ });
    expect(premiseToggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(premiseToggle);
    expect(within(tree).getByRole('button', { name: /^premise/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    // Collapsing the snapshot branch hides its nested save state.
    fireEvent.click(within(tree).getByRole('button', { name: /^snapshot/ }));
    expect(within(tree).queryByText('"Wren"')).not.toBeInTheDocument();
    expect(within(tree).getByRole('button', { name: /^snapshot/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    fireEvent.click(within(phone).getByRole('button', { name: 'Contacts' }));
    const contacts = screen.getByRole('region', { name: 'Contacts window' });
    expect(within(contacts).getByText('No contacts yet')).toBeInTheDocument();
    expect(contacts).not.toHaveTextContent('0 met');
    expect(within(contacts).getByRole('list', { name: 'Contacts' })).toBeInTheDocument();
    expect(contacts).not.toHaveTextContent('Search contacts');
    expect(contacts).not.toHaveTextContent('Only major characters');

    fireEvent.click(within(phone).getByRole('button', { name: 'Messaging' }));
    const messaging = screen.getByRole('region', { name: 'Messaging window' });
    expect(within(messaging).getByText('No messages yet')).toBeInTheDocument();
    expect(messaging).not.toHaveTextContent('No threads');
    expect(within(messaging).getByRole('list', { name: 'Message threads' })).toBeInTheDocument();
    expect(messaging).not.toHaveTextContent('Texting never advances the clock.');

    fireEvent.click(within(phone).getByRole('button', { name: 'Settings' }));
    expect(useUI.getState().settingsOpen).toBe(true);
    expect(screen.queryByRole('region', { name: 'Settings window' })).not.toBeInTheDocument();
    useUI.setState({ settingsOpen: false });

    fireEvent.click(within(phone).getByRole('button', { name: 'Main Menu' }));
    expect(useUI.getState().screen).toBe('mainMenu');
  });

  it('lists only met cast in Contacts, reflects whether they gave contact info, and opens their profile page in-app', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    const maya = save.snapshot.cast.maya_chen!;
    maya.metProtagonist = true;
    maya.gaveContactInfo = false;
    maya.age = 27;
    maya.pronouns = 'she/her';
    maya.birthday = '14 March';
    maya.bio = 'Runs the counter at a café in {{city}}.';
    maya.summary = 'Keeps the counter running in {{city}} and knows the regulars.';
    maya.appearance = 'Flour on her apron in {{city}}.';
    maya.personality = 'Grounded and observant.';
    maya.voice = 'Dry and warm.';
    maya.voiceByRelationship.friend = 'Teases the regulars.';
    maya.romance = 'Never rushed.';
    maya.sexuality = 'Keeps things private.';
    maya.statPreference = 'charm';
    await saveGameSave(save);

    const firstView = await renderActiveSave(save.id);
    await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
    let phone = screen.getByRole('region', { name: 'Phone home screen' });
    expect(within(phone).getByLabelText('1 met contact')).toHaveTextContent('1');
    fireEvent.click(within(phone).getByRole('button', { name: /Contacts/ }));
    let contacts = screen.getByRole('region', { name: 'Contacts window' });
    expect(contacts).not.toHaveTextContent('1 met');
    expect(within(contacts).getByText('Maya Chen')).toBeInTheDocument();
    expect(contacts).toHaveTextContent(
      'No contact info yet · Runs the counter at a café in Lantern City.',
    );
    expect(contacts).not.toHaveTextContent('Contact info shared');
    expect(contacts).not.toHaveTextContent('{{city}}');

    // Clicking a contact opens their profile page inside the same Contacts app,
    // showing just the character summary; no message link without contact info.
    fireEvent.click(within(contacts).getByRole('button', { name: "Open Maya Chen's profile" }));
    expect(contacts).not.toHaveTextContent('Search contacts');
    expect(contacts).toHaveTextContent('Maya Chen');
    expect(contacts).toHaveTextContent('27 · she/her · Birthday 14 March');
    expect(contacts).toHaveTextContent('No contact info yet');
    expect(contacts).toHaveTextContent('Summary');
    expect(contacts).toHaveTextContent(
      'Keeps the counter running in Lantern City and knows the regulars.',
    );
    expect(contacts).not.toHaveTextContent('Flour on her apron');
    expect(contacts).not.toHaveTextContent('Grew up outside');
    expect(contacts).not.toHaveTextContent('Background');
    expect(contacts).not.toHaveTextContent('{{city}}');
    expect(
      within(contacts).queryByRole('button', { name: 'Send message' }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(contacts).getByRole('button', { name: 'Back' }));
    expect(within(contacts).queryByText('Search contacts')).not.toBeInTheDocument();
    expect(within(contacts).getByRole('list', { name: 'Contacts' })).toBeInTheDocument();
    expect(within(contacts).getByText('Maya Chen')).toBeInTheDocument();
    firstView.unmount();

    // Once contact info is shared the same met contact shows it (and a badge).
    const updated = await loadGameSave(save.id);
    updated!.snapshot.cast.maya_chen!.gaveContactInfo = true;
    await saveGameSave(updated!);
    const secondView = await renderActiveSave(save.id);
    await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
    phone = screen.getByRole('region', { name: 'Phone home screen' });
    fireEvent.click(within(phone).getByRole('button', { name: /Contacts/ }));
    contacts = screen.getByRole('region', { name: 'Contacts window' });
    expect(contacts).toHaveTextContent('Contact info shared');
    expect(within(contacts).getByText('Contact info')).toBeInTheDocument();
    fireEvent.click(within(contacts).getByRole('button', { name: "Open Maya Chen's profile" }));
    expect(contacts).toHaveTextContent('Contact info shared');
    expect(within(contacts).getByText('Contact info')).toBeInTheDocument();
    // Shared contact info adds a Send message link that opens the messaging thread.
    const sendMessage = within(contacts).getByRole('button', { name: 'Send message' });
    fireEvent.click(sendMessage);
    const messaging = screen.getByRole('region', { name: 'Messaging window' });
    expect(messaging).toHaveTextContent('Maya Chen');
    expect(messaging).not.toHaveTextContent('Contact info shared');
    expect(messaging).toHaveTextContent('No messages yet — say hi to Maya Chen.');
    fireEvent.click(within(messaging).getByRole('button', { name: 'Back' }));
    expect(messaging).not.toHaveTextContent('1 thread');
    expect(
      within(messaging).getByRole('button', { name: 'Open message thread with Maya Chen' }),
    ).toBeInTheDocument();
    secondView.unmount();
  });

  it('sends a text from a contact thread, shows the AI reply, and retries a failed reply', async () => {
    const previousSettings = useSettings.getState().settings;
    const save = await createGameSave(makeSnapshot(), 5000);
    const maya = save.snapshot.cast.maya_chen!;
    maya.metProtagonist = true;
    maya.gaveContactInfo = true;
    maya.summary = 'Keeps the counter running in {{city}}.';
    await saveGameSave(save);

    const modelReply = (content: string) => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
    });
    const pending: {
      resolve: (value: ReturnType<typeof modelReply>) => void;
      reject: (error: Error) => void;
      signal?: AbortSignal;
    }[] = [];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation((req) => {
      return new Promise((resolve, reject) => {
        pending.push({ resolve, reject, signal: req.signal });
        req.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    });

    try {
      await setActiveSaveId(save.id);
      useGame.getState().setActiveSaveId(save.id);
      const view = render(
        <StrictMode>
          <HomeScreen />
        </StrictMode>,
      );
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      act(() => useSettings.getState().selectConnection('openai'));
      const phone = screen.getByRole('region', { name: 'Phone home screen' });
      fireEvent.click(within(phone).getByRole('button', { name: 'Messaging' }));
      const messaging = screen.getByRole('region', { name: 'Messaging window' });
      fireEvent.click(
        within(messaging).getByRole('button', { name: 'Open message thread with Maya Chen' }),
      );
      expect(messaging).toHaveTextContent('No messages yet — say hi to Maya Chen.');

      fireEvent.change(within(messaging).getByLabelText('Message Maya Chen'), {
        target: { value: 'Hey Maya, how is the café?' },
      });
      fireEvent.click(within(messaging).getByRole('button', { name: 'Send' }));
      expect(await within(messaging).findByText('Hey Maya, how is the café?')).toBeInTheDocument();
      expect(within(messaging).getByText('Maya Chen is typing…')).toBeInTheDocument();
      expect(within(messaging).getByLabelText('Message Maya Chen')).toBeDisabled();
      await waitFor(() => expect(pending).toHaveLength(1));

      const requestBody = JSON.parse(requestSpy.mock.calls[0]![0].body ?? '{}') as {
        messages: { role: string; content: string }[];
      };
      expect(requestBody.messages[0]?.content).toContain('text-message reply');
      expect(requestBody.messages[1]?.content).toContain('## Character: Maya Chen');
      expect(requestBody.messages[1]?.content).toContain('## Contact State');
      expect(requestBody.messages[1]?.content).toContain('## Message History');
      expect(requestBody.messages[1]?.content).toContain('## Recent Messages');
      expect(requestBody.messages[1]?.content).toContain('**You:** Hey Maya, how is the café?');
      expect(requestBody.messages[1]?.content).not.toContain('"bible"');

      await act(async () => {
        pending[0]!.resolve(
          modelReply(
            JSON.stringify({
              messages: [{ text: 'Busy but good in Lantern City.' }, { text: 'Stop by later.' }],
            }),
          ),
        );
      });
      expect(
        await within(messaging).findByText('Busy but good in Lantern City.'),
      ).toBeInTheDocument();
      expect(within(messaging).getByText('Stop by later.')).toBeInTheDocument();
      expect(within(messaging).queryByText('Maya Chen is typing…')).not.toBeInTheDocument();
      expect(within(messaging).getByLabelText('Message Maya Chen')).toBeEnabled();
      const savedAfterReply = await loadGameSave(save.id);
      expect(savedAfterReply!.threads?.maya_chen?.messages).toMatchObject([
        { from: 'player', text: 'Hey Maya, how is the café?', replyState: 'replied' },
        { from: 'contact', text: 'Busy but good in {{city}}.' },
        { from: 'contact', text: 'Stop by later.' },
      ]);

      // A failed reply keeps the sent message and offers Retry.
      fireEvent.change(within(messaging).getByLabelText('Message Maya Chen'), {
        target: { value: 'One more thing.' },
      });
      fireEvent.click(within(messaging).getByRole('button', { name: 'Send' }));
      expect(await within(messaging).findByText('One more thing.')).toBeInTheDocument();
      await waitFor(() => expect(pending).toHaveLength(2));
      await act(async () => {
        pending[1]!.reject(new Error('Network down.'));
      });
      expect(await within(messaging).findByText(/Network down\./)).toBeInTheDocument();
      const retry = within(messaging).getByRole('button', { name: 'Retry' });
      fireEvent.click(retry);
      await waitFor(() => expect(pending).toHaveLength(3));
      await act(async () => {
        pending[2]!.resolve(modelReply(JSON.stringify({ messages: [{ text: 'Sure.' }] })));
      });
      expect(await within(messaging).findByText('Sure.')).toBeInTheDocument();
      const savedAfterRetry = await loadGameSave(save.id);
      expect(savedAfterRetry!.threads?.maya_chen?.messages).toMatchObject([
        { from: 'player', text: 'Hey Maya, how is the café?', replyState: 'replied' },
        { from: 'contact', text: 'Busy but good in {{city}}.' },
        { from: 'contact', text: 'Stop by later.' },
        { from: 'player', text: 'One more thing.', replyState: 'replied' },
        { from: 'contact', text: 'Sure.' },
      ]);
      view.unmount();
    } finally {
      requestSpy.mockRestore();
      useSettings.setState({ settings: previousSettings });
      window.localStorage.clear();
    }
  });

  it('updates message history summaries when leaving the home hub for a scene', async () => {
    const previousSettings = useSettings.getState().settings;
    let save = await createGameSave(makeSnapshot(), 5000);
    const maya = save.snapshot.cast.maya_chen!;
    maya.metProtagonist = true;
    maya.gaveContactInfo = true;
    save = appendPhoneMessage(save, 'maya_chen', {
      id: 'msg_d1_morning',
      from: 'player',
      text: 'Hey Maya, how is the café?',
      day: 1,
      slot: 'morning',
      replyState: 'replied',
    });
    save = appendPhoneMessage(save, 'maya_chen', {
      id: 'msg_d1_morning_2',
      from: 'contact',
      text: 'Busy but good in Lantern City.',
      day: 1,
      slot: 'morning',
    });
    await saveGameSave(save);

    const sceneReplies = [
      JSON.stringify({
        characterIds: ['cast:maya_chen'],
        locationId: 'place:apartment',
        requestNewLocation: false,
      }),
      JSON.stringify({
        messages: [
          {
            speaker: 'narrator',
            mood: null,
            visible: ['cast:maya_chen'],
            location: 'place:apartment',
            newLocation: null,
            message: 'Steam curls by the window.',
          },
          {
            speaker: 'cast:maya_chen',
            mood: 'warm',
            visible: ['cast:maya_chen'],
            location: 'place:apartment',
            newLocation: null,
            message: 'Morning, Wren.',
          },
          {
            speaker: 'protagonist',
            mood: null,
            visible: ['cast:maya_chen'],
            location: 'place:apartment',
            newLocation: null,
            message: 'Morning.',
          },
        ],
        choices: ['Pour two cups.', 'Look outside.', 'Smile.'],
      }),
    ];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async (req) => {
      const body = JSON.parse(req.body ?? '{}') as {
        messages?: { role: string; content: string }[];
      };
      const system = body.messages?.[0]?.content ?? '';
      const content =
        system === messageHistorySystemPrompt()
          ? JSON.stringify({
              messageHistory: 'Maya chatted with Wren about her café shift.',
            })
          : (sceneReplies.shift() ?? '{}');
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
      };
    });
    try {
      await renderActiveSave(save.id);
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      act(() => useSettings.getState().selectConnection('openai'));
      const dock = screen.getByRole('region', { name: 'Dialogue panel' });
      fireEvent.change(within(dock).getByLabelText('Go somewhere or do something at home'), {
        target: { value: 'Make tea at home.' },
      });
      fireEvent.click(within(dock).getByRole('button', { name: 'Send' }));
      await screen.findByRole('region', { name: 'Scene panel' });
      await waitFor(() => expect(requestSpy).toHaveBeenCalledTimes(3));

      const summaryRequest = requestSpy.mock.calls.find((call) => {
        const body = JSON.parse(call[0].body ?? '{}') as {
          messages?: { role: string; content: string }[];
        };
        return body.messages?.[0]?.content === messageHistorySystemPrompt();
      })!;
      const summaryBody = JSON.parse(summaryRequest[0].body ?? '{}') as {
        messages: { role: string; content: string }[];
      };
      expect(summaryBody.messages[1]?.content).toContain('## Previous Message History');
      expect(summaryBody.messages[1]?.content).toContain('None yet.');
      expect(summaryBody.messages[1]?.content).toContain('## Recent Messages');
      expect(summaryBody.messages[1]?.content).toContain(
        '**Maya Chen:** Busy but good in Lantern City.',
      );

      await waitFor(async () => {
        const saved = await loadGameSave(save.id);
        expect(saved!.threads?.maya_chen?.messageHistory).toBe(
          'Maya chatted with Wren about her café shift.',
        );
      });
      const saved = await loadGameSave(save.id);
      expect(saved!.threads?.maya_chen?.historyThroughMessageCount).toBe(2);
      expect(saved!.threads?.maya_chen?.recentMessages).toContain(
        '**You:** Hey Maya, how is the café?',
      );
    } finally {
      requestSpy.mockRestore();
      useSettings.setState({ settings: previousSettings });
      window.localStorage.clear();
    }
  });

  it('collapses, closes and reopens floating app windows from the phone', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    await renderActiveSave(save.id);
    await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });

    const calendar = screen.getByRole('region', { name: 'Calendar window' });
    expect(within(calendar).getByRole('grid', { name: 'December 2026' })).toBeInTheDocument();
    fireEvent.click(within(calendar).getByRole('button', { name: 'Collapse window' }));
    expect(within(calendar).queryByRole('grid')).not.toBeInTheDocument();
    fireEvent.click(within(calendar).getByRole('button', { name: 'Expand window' }));
    expect(within(calendar).getByRole('grid', { name: 'December 2026' })).toBeInTheDocument();

    fireEvent.click(within(calendar).getByRole('button', { name: 'Close window' }));
    expect(screen.queryByRole('region', { name: 'Calendar window' })).not.toBeInTheDocument();

    const phone = screen.getByRole('region', { name: 'Phone home screen' });
    fireEvent.click(within(phone).getByRole('button', { name: 'Calendar' }));
    const reopened = screen.getByRole('region', { name: 'Calendar window' });
    expect(within(reopened).getByRole('grid', { name: 'December 2026' })).toBeInTheDocument();
  });

  it('shows auto/manual save tabs in a fixed scrolling list and writes manual saves', async () => {
    const first = await createGameSave(makeSnapshot({ title: 'First Story' }), 5000);
    await renderActiveSave(first.id);
    await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });

    const openSaves = (): HTMLElement => {
      const existing = screen.queryByRole('region', { name: 'Save / Load window' });
      if (existing) return existing;
      const phone = screen.getByRole('region', { name: 'Phone home screen' });
      fireEvent.click(within(phone).getByRole('button', { name: 'Save / Load' }));
      return screen.getByRole('region', { name: 'Save / Load window' });
    };

    const savesWindow = openSaves();
    expect(
      within(savesWindow).queryByRole('heading', { level: 4, name: 'Saved Games' }),
    ).not.toBeInTheDocument();
    expect(savesWindow).not.toHaveTextContent('Local storage');
    expect(savesWindow.querySelector('[class*="savesScreen"]')).not.toBeNull();
    expect(savesWindow).not.toHaveTextContent('Autosaves on hub/scene start');
    const autoTab = within(savesWindow).getByRole('tab', { name: /Auto saves/ });
    const manualTab = within(savesWindow).getByRole('tab', { name: /Manual saves/ });
    expect(autoTab).toHaveAttribute('aria-selected', 'true');
    expect(manualTab).toHaveAttribute('aria-selected', 'false');
    expect(within(savesWindow).getByRole('tabpanel', { name: /Auto saves/ })).toBeInTheDocument();
    // Starting the home hub wrote one auto save, and no manual save exists yet.
    expect((await loadSaveSlots(first.id)).auto.map((slot) => slot.label)).toEqual(['Home hub']);
    expect(
      await within(savesWindow).findByRole('button', {
        name: /Load auto save: Home hub/,
      }),
    ).toBeInTheDocument();

    fireEvent.click(manualTab);
    expect(manualTab).toHaveAttribute('aria-selected', 'true');
    expect(autoTab).toHaveAttribute('aria-selected', 'false');
    expect(
      await within(savesWindow).findByText('No manual saves yet. Use Save to make one.'),
    ).toBeInTheDocument();
    expect(savesWindow).not.toHaveTextContent('Write a manual save slot without leaving');

    // Save writes a manual save slot, refreshes the list/Main Menu cards and switches to it.
    fireEvent.click(within(savesWindow).getByRole('button', { name: 'Save' }));
    expect(await within(savesWindow).findByText('Checkpoint saved.')).toBeInTheDocument();
    expect(useGame.getState().recentSaves[0]?.title).toBe('First Story');
    const afterCheckpoint = await listGameSaves();
    expect(afterCheckpoint.find((save) => save.id === first.id)!.updatedAt).toBeGreaterThan(5000);
    const slotsAfterManual = await loadSaveSlots(first.id);
    expect(slotsAfterManual.manual.map((slot) => slot.label)).toEqual(['Manual save']);
    expect(slotsAfterManual.auto.map((slot) => slot.label)).toEqual(['Home hub']);
    expect(manualTab).toHaveAttribute('aria-selected', 'true');
    expect(
      await within(savesWindow).findByRole('button', {
        name: /Load manual save: Manual save/,
      }),
    ).toBeInTheDocument();
    fireEvent.click(autoTab);
    expect(
      await within(savesWindow).findByRole('button', {
        name: /Load auto save: Home hub/,
      }),
    ).toBeInTheDocument();
  });

  it('loads a manual save slot from the in-game Save / Load window', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    // Manual slot holds $5,000.
    const manual = await manualSaveGameSave(save, 'Manual save', 6000);

    // Live state moves on to $100 before opening the hub.
    const advanced = {
      ...save,
      cash: 100,
      clock: { day: 2, slot: 'evening' as const },
    };
    await saveGameSave(advanced);
    await renderActiveSave(save.id);
    await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
    let phone = screen.getByRole('region', { name: 'Phone home screen' });
    expect(phone).toHaveTextContent('$100');
    expect(phone).not.toHaveTextContent('Turn');

    const openSaves = (): HTMLElement => {
      const existing = screen.queryByRole('region', { name: 'Save / Load window' });
      if (existing) return existing;
      fireEvent.click(within(phone).getByRole('button', { name: 'Save / Load' }));
      return screen.getByRole('region', { name: 'Save / Load window' });
    };
    const savesWindow = openSaves();
    fireEvent.click(within(savesWindow).getByRole('tab', { name: /Manual saves/ }));
    const manualRow = await within(savesWindow).findByRole('button', {
      name: /Load manual save: Manual save/,
    });
    fireEvent.click(manualRow);

    expect(await within(savesWindow).findByText('Save slot loaded.')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'Phone home screen' })).toHaveTextContent('$5000'),
    );
    phone = screen.getByRole('region', { name: 'Phone home screen' });
    expect(phone).not.toHaveTextContent('Turn');
    expect(await loadGameSave(save.id)).toMatchObject({
      cash: 5000,
      clock: { day: 1, slot: 'morning' },
    });
    // Slot history is kept after loading a slot (hub-start auto + the manual slot).
    const slots = await loadSaveSlots(save.id);
    expect(slots.auto.map((slot) => slot.label)).toEqual(['Home hub']);
    expect(slots.manual.map((slot) => slot.id)).toEqual([manual.slot.id]);
  });

  it('uses the home location background when one exists, preferring the current slot and loading library files', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);

    // No background images: blank desk backdrop.
    const blankView = await renderActiveSave(save.id);
    await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
    expect(blankView.container.querySelector('img')).toBeNull();
    blankView.unmount();

    // Run-only uploads (data URLs): the current slot (morning) wins over afternoon.
    const uploaded = await loadGameSave(save.id);
    expect(uploaded).not.toBeNull();
    const uploadedHome = uploaded!.snapshot.city.places.find((place) => place.home)!;
    uploadedHome.images = [
      { time: 'afternoon', name: 'Loft afternoon', dataUrl: 'data:image/png;base64,AFTER' },
      { time: 'morning', name: 'Loft morning', dataUrl: 'data:image/png;base64,MORN' },
    ];
    await saveGameSave(uploaded!);
    const uploadView = await renderActiveSave(save.id);
    await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
    const uploadImage = uploadView.container.querySelector('img');
    expect(uploadImage).not.toBeNull();
    expect(uploadImage).toHaveAttribute('src', 'data:image/png;base64,MORN');
    expect(uploadImage).toHaveAttribute('alt', '');
    uploadView.unmount();

    // Library background files are read from the place folder and shown as an object URL.
    const readSpy = vi
      .spyOn(platform.places, 'readImage')
      .mockResolvedValue(new Blob(['image'], { type: 'image/png' }));
    try {
      const librarySave = await loadGameSave(save.id);
      const libraryHome = librarySave!.snapshot.city.places.find((place) => place.home)!;
      libraryHome.images = [{ time: 'morning', name: 'Morning loft', file: 'morning-loft.png' }];
      await saveGameSave(librarySave!);
      const libraryView = await renderActiveSave(save.id);
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      await waitFor(() => expect(libraryView.container.querySelector('img')).not.toBeNull());
      expect(readSpy).toHaveBeenCalledWith('apartment', 'morning-loft.png');
      expect(libraryView.container.querySelector('img')?.getAttribute('src')).toMatch(/^blob:/);
      libraryView.unmount();
    } finally {
      readSpy.mockRestore();
    }
  });

  it('falls back to the location-type placeholder for the current time when that slot has no background', async () => {
    await platform.places.writePlaceholderImage(
      'apartment/morning.png',
      new Blob(['morning-placeholder'], { type: 'image/png' }),
    );
    await platform.places.writePlaceholderImage(
      'apartment/evening.png',
      new Blob(['evening-placeholder'], { type: 'image/png' }),
    );
    const readPlaceholderSpy = vi.spyOn(platform.places, 'readPlaceholderImage');
    try {
      const save = await createGameSave(makeSnapshot(), 5000);

      // No location background for morning: use apartment/morning placeholder (not evening).
      const placeholderView = await renderActiveSave(save.id);
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      await waitFor(() =>
        expect(placeholderView.container.querySelector('img')?.getAttribute('src')).toMatch(
          /^blob:/,
        ),
      );
      expect(readPlaceholderSpy).toHaveBeenCalledWith('apartment/morning.png');
      expect(readPlaceholderSpy).not.toHaveBeenCalledWith('apartment/evening.png');
      placeholderView.unmount();

      // An uploaded background for another time does not replace the current-slot placeholder.
      const afternoonOnly = await loadGameSave(save.id);
      const afternoonHome = afternoonOnly!.snapshot.city.places.find((place) => place.home)!;
      afternoonHome.images = [
        { time: 'afternoon', name: 'Loft afternoon', dataUrl: 'data:image/png;base64,AFTER' },
      ];
      await saveGameSave(afternoonOnly!);
      readPlaceholderSpy.mockClear();
      const fallbackView = await renderActiveSave(save.id);
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      await waitFor(() => expect(readPlaceholderSpy).toHaveBeenCalledWith('apartment/morning.png'));
      await waitFor(() => expect(fallbackView.container.querySelector('img')).not.toBeNull());
      const fallbackImage = fallbackView.container.querySelector('img')!;
      expect(fallbackImage).not.toHaveAttribute('src', 'data:image/png;base64,AFTER');
      expect(fallbackImage.getAttribute('src')).toMatch(/^blob:/);
      fallbackView.unmount();

      // A location background for the current slot takes precedence over the placeholder.
      const morningUpload = await loadGameSave(save.id);
      const morningHome = morningUpload!.snapshot.city.places.find((place) => place.home)!;
      morningHome.images = [
        ...morningHome.images,
        { time: 'morning', name: 'Loft morning', dataUrl: 'data:image/png;base64,MORN' },
      ];
      await saveGameSave(morningUpload!);
      readPlaceholderSpy.mockClear();
      const ownView = await renderActiveSave(save.id);
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' });
      await waitFor(() =>
        expect(ownView.container.querySelector('img')).toHaveAttribute(
          'src',
          'data:image/png;base64,MORN',
        ),
      );
      expect(readPlaceholderSpy).not.toHaveBeenCalled();
      ownView.unmount();
    } finally {
      readPlaceholderSpy.mockRestore();
    }
  });

  it('falls back to the most recent save when no active id is stored', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    render(<HomeScreen />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'The Blue Loft' }),
    ).toBeInTheDocument();
    expect(useGame.getState().activeSaveId).toBe(save.id);
  });

  it('shows an empty state and returns to the menu when there is no save', async () => {
    render(<HomeScreen />);
    expect(await screen.findByText('No saved story yet')).toBeInTheDocument();
    expect(screen.getByText('Start a new game from the Main Menu to move in.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Main Menu' }));
    expect(useUI.getState().screen).toBe('mainMenu');
  });
});
