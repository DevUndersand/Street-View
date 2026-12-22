import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeSettings } from '@/schemas';
import type { EngineConnection } from '@/engine/connections';
import { platform } from '@/platform';
import { buildGameSave, type GameSave } from '@/repositories/saveRepo';
import { createDefaultCity } from '@/city/city';
import {
  DEFAULT_PACE,
  DEFAULT_TONE,
  buildNewGameSnapshot,
  createSetupDraft,
  paceLabel,
  toneLabel,
  type SetupDraft,
} from '@/wizard/setup';
import {
  buildSceneContextCatalogue,
  buildSceneContextMessages,
  buildSceneContextPayload,
  buildScenePlayerContext,
  parseSceneContextSelection,
  requestSceneContextSelection,
  sceneContextSystemPrompt,
  type SceneCatalogueCastEntry,
  type SceneContextCatalogue,
} from './contextSelection';

const CONNECTION: EngineConnection = {
  id: 'test',
  name: 'Test provider',
  baseUrl: 'https://api.test/v1',
  model: 'test-model',
  apiKey: 'sk-test',
  updatedAt: 1,
};

function makeSave(): GameSave {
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
      maya_chen: { ...base.characters.maya_chen!, name: 'Maya Chen', bio: 'New in {{city}}.' },
    },
    characterSummaries: {
      maya_chen: '  Runs the counter in Lantern City and keeps late hours.  ',
    },
    characterCalendars: {
      maya_chen: [
        {
          id: 'maya_thursday_morning',
          kind: 'recurring',
          attendees: [],
          weekday: 'thursday',
          time: 'morning',
          title: 'Morning shift in {{city}}',
          detail: 'Opens up.',
          locationId: 'corner_cafe',
        },
        {
          id: 'maya_thursday_afternoon',
          kind: 'recurring',
          attendees: [],
          weekday: 'thursday',
          time: 'afternoon',
          title: 'Afternoon class',
          detail: 'Wrong slot.',
        },
        {
          id: 'maya_friday_morning',
          kind: 'recurring',
          attendees: [],
          weekday: 'friday',
          time: 'morning',
          title: 'Friday market',
          detail: 'Wrong day.',
        },
        {
          id: 'maya_once_today',
          kind: 'once',
          attendees: [],
          date: '2026-12-17',
          time: 'morning',
          title: 'Morning errand',
          detail: 'Errand.',
          summary: 'Errand done in {{city}}.',
        },
        {
          id: 'maya_once_tomorrow',
          kind: 'once',
          attendees: [],
          date: '2026-12-18',
          time: 'morning',
          title: 'Tomorrow plan',
          detail: 'Wrong day.',
          summary: '',
        },
      ],
    },
    protagonistCalendar: [
      {
        id: 'player_thursday_morning',
        kind: 'recurring',
        attendees: [],
        weekday: 'thursday',
        time: 'morning',
        title: 'Tea at home',
        detail: 'Quiet start.',
      },
      {
        id: 'player_today_morning',
        kind: 'once',
        attendees: [],
        date: '2026-12-17',
        time: 'morning',
        title: 'Morning walk in {{city}}',
        detail: 'Down the block.',
        summary: '',
      },
      {
        id: 'player_today_evening',
        kind: 'once',
        attendees: [],
        date: '2026-12-17',
        time: 'evening',
        title: 'Evening walk',
        detail: 'Wrong slot.',
        summary: '',
      },
      {
        id: 'player_friday_morning',
        kind: 'recurring',
        attendees: [],
        weekday: 'friday',
        time: 'morning',
        title: 'Friday plan',
        detail: 'Wrong day.',
      },
    ],
    relationships: {
      maya_chen: {
        __protagonist__: {
          status: 'Friend',
          summary: 'Trusts Wren in {{city}}.',
          details: 'Trusts Wren in {{city}}. Keeps the back door unlocked for her.',
        },
      },
    },
    startDate: '2026-12-17', // Thursday
    stats: { fitness: 20, appearance: 15, smarts: 15, charm: 15 },
    skills: ['Lockpicking'],
    openingMessages: ['You wake in {{city}}.'],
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
    saveTitle: 'A Lamp in the Window',
    saveTitleEdited: true,
  };
  const snapshot = buildNewGameSnapshot(draft, city, 1);
  snapshot.cast.maya_chen!.metProtagonist = true;
  snapshot.cast.maya_chen!.gaveContactInfo = true;
  const firstDestination = snapshot.city.places.find((place) => !place.home)!;
  firstDestination.discovered = true;
  return buildGameSave(snapshot, { id: 'save_scene', now: 5000 });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('scene context selection payload', () => {
  it('builds player context without cast/catalogue structures and only current-slot calendar events', () => {
    const save = makeSave();
    const context = buildScenePlayerContext(save);
    expect(context.protagonist).toMatchObject({
      name: 'Wren',
      age: 27,
      pronouns: 'she/her',
      bio: 'New in town.',
      appearance: 'Tall, dark coat.',
      stats: { fitness: 20, appearance: 15, smarts: 15, charm: 15 },
      skills: [{ name: 'Lockpicking', progress: 1 }],
    });
    expect(context.city.premise).toContain('Lantern City');
    expect(context.city.premise).not.toContain('{{city}}');
    expect(context.city.styleGuide).not.toContain('{{city}}');
    expect(context.city).not.toHaveProperty('openingInstructions');
    expect(context.city.tone).toBe(toneLabel(DEFAULT_TONE));
    expect(context.city.pace).toBe(paceLabel(DEFAULT_PACE));
    expect(context.currentHome).toEqual({
      id: 'apartment',
      name: 'The Blue Loft',
      summary: 'A loft above an old print shop.',
      description: 'Two rooms and a tall window onto Lantern City.',
    });
    expect(context.cash).toBe(5000);
    expect(context.rent).toEqual({ amount: 950, dueDay: 8, dueDate: '24 Dec' });
    expect(context).not.toHaveProperty('relationships');
    expect(context).not.toHaveProperty('castFlags');
    expect(context).not.toHaveProperty('discoveredLocations');
    expect(context.calendar).toEqual([
      {
        time: 'morning',
        title: 'Tea at home',
        detail: 'Quiet start.',
        locationId: null,
        newLocation: true,
        locationName: 'New location',
        attendees: [],
      },
      {
        time: 'morning',
        title: 'Morning walk in Lantern City',
        detail: 'Down the block.',
        locationId: null,
        newLocation: true,
        locationName: 'New location',
        attendees: [],
      },
    ]);
  });

  it('catalogues all cast and locations with flags, relationship, cast summary and current-slot calendar', () => {
    const save = makeSave();
    const catalogue = buildSceneContextCatalogue(save);
    expect(catalogue.cast).toEqual([
      {
        id: 'cast:maya_chen',
        name: 'Maya Chen',
        summary: 'Runs the counter in Lantern City and keeps late hours.',
        metProtagonist: true,
        gaveContactInfo: true,
        relationshipWithPlayer: {
          status: 'Friend',
          summary: 'Trusts Wren in Lantern City.',
          details: 'Trusts Wren in Lantern City. Keeps the back door unlocked for her.',
        },
        calendar: [
          {
            time: 'morning',
            title: 'Morning shift in Lantern City',
            detail: 'Opens up.',
            locationId: 'corner_cafe',
            newLocation: false,
            locationName: 'The Corner Café',
            attendees: [],
          },
          {
            time: 'morning',
            title: 'Morning errand',
            detail: 'Errand.',
            locationId: null,
            newLocation: true,
            locationName: 'New location',
            summary: 'Errand done in Lantern City.',
            attendees: [],
          },
        ],
      },
    ]);
    expect(catalogue.locations).toHaveLength(save.snapshot.city.places.length);
    expect(catalogue.locations[0]).toEqual({
      id: 'place:apartment',
      name: 'The Blue Loft',
      summary: 'A loft above an old print shop.',
      discovered: true,
      home: true,
    });
    const discoveredDestination = catalogue.locations.find(
      (entry) => entry.id === `place:${save.snapshot.city.places.find((p) => !p.home)!.id}`,
    )!;
    expect(discoveredDestination.discovered).toBe(true);
    expect(discoveredDestination.home).toBe(false);
    expect(
      catalogue.locations.filter(
        (entry) => !entry.home && entry.id !== discoveredDestination.id && entry.discovered,
      ),
    ).toEqual([]);
  });

  it('assembles the request messages with the roleplay prompt and time of day', () => {
    const save = makeSave();
    const payload = buildSceneContextPayload(save, '  Make tea at home.  ');
    expect(payload.timeOfDay).toBe('morning');
    expect(payload.roleplayPrompt).toBe('Make tea at home.');
    expect(payload.playerContext.protagonist.name).toBe('Wren');
    expect(JSON.stringify(payload)).not.toContain('{{city}}');

    const messages = buildSceneContextMessages(save, 'Make tea at home.');
    expect(messages[0]).toEqual({ role: 'system', content: sceneContextSystemPrompt() });
    expect(messages[1]?.role).toBe('user');
    expect(JSON.parse(messages[1]!.content)).toEqual(payload);
  });
});

function castEntry(id: string): SceneCatalogueCastEntry {
  return {
    id,
    name: id,
    summary: '',
    metProtagonist: false,
    gaveContactInfo: false,
    relationshipWithPlayer: { status: 'Unknown', summary: '', details: '' },
    calendar: [],
  };
}

const PARSE_CATALOGUE: SceneContextCatalogue = {
  cast: ['cast:a', 'cast:b', 'cast:c', 'cast:d'].map(castEntry),
  locations: [
    {
      id: 'place:home',
      name: 'Home',
      summary: '',
      discovered: true,
      home: true,
    },
    {
      id: 'place:cafe',
      name: 'Cafe',
      summary: '',
      discovered: false,
      home: false,
    },
  ],
};

describe('parseSceneContextSelection', () => {
  it('accepts 0-3 valid cast ids and one location, with prose or fences around the JSON', () => {
    expect(
      parseSceneContextSelection(
        'Here you go:\n```json\n{"characterIds":["cast:a","cast:c"],"locationId":"place:cafe","requestNewLocation":false}\n```',
        PARSE_CATALOGUE,
      ),
    ).toEqual({
      characterIds: ['cast:a', 'cast:c'],
      locationId: 'place:cafe',
      requestNewLocation: false,
    });
    expect(
      parseSceneContextSelection(
        JSON.stringify({ characterIds: [], locationId: 'place:home', requestNewLocation: false }),
        PARSE_CATALOGUE,
      ),
    ).toEqual({ characterIds: [], locationId: 'place:home', requestNewLocation: false });
  });

  it('accepts requesting a new location with null, blank, or omitted locationId', () => {
    for (const override of [
      { locationId: null },
      { locationId: undefined },
      { locationId: '' },
      { locationId: '   ' },
    ]) {
      const input =
        override.locationId === undefined
          ? { characterIds: ['cast:a'], requestNewLocation: true }
          : { characterIds: ['cast:a'], requestNewLocation: true, locationId: override.locationId };
      expect(parseSceneContextSelection(JSON.stringify(input), PARSE_CATALOGUE)).toEqual({
        characterIds: ['cast:a'],
        locationId: null,
        requestNewLocation: true,
      });
    }
  });

  it('ignores requestNewLocation when a real catalogue location is provided', () => {
    expect(
      parseSceneContextSelection(
        JSON.stringify({
          characterIds: [],
          locationId: 'place:home',
          requestNewLocation: true,
        }),
        PARSE_CATALOGUE,
      ),
    ).toEqual({ characterIds: [], locationId: 'place:home', requestNewLocation: false });
  });

  it('rejects malformed JSON or non-object replies', () => {
    expect(() => parseSceneContextSelection('not json', PARSE_CATALOGUE)).toThrow('not valid JSON');
    expect(() => parseSceneContextSelection('[]', PARSE_CATALOGUE)).toThrow('JSON object');
  });

  it('rejects invalid, duplicate, unknown, empty-typed or more than 3 character ids', () => {
    const withChars = (characterIds: unknown) =>
      JSON.stringify({ characterIds, locationId: 'place:home', requestNewLocation: false });
    expect(() => parseSceneContextSelection(withChars('nope'), PARSE_CATALOGUE)).toThrow(
      'characterIds must be an array',
    );
    expect(() =>
      parseSceneContextSelection(
        JSON.stringify({ locationId: 'place:home', requestNewLocation: false }),
        PARSE_CATALOGUE,
      ),
    ).toThrow('characterIds must be an array');
    expect(() =>
      parseSceneContextSelection(withChars(['cast:a', 'cast:a']), PARSE_CATALOGUE),
    ).toThrow('Duplicate cast id "cast:a"');
    expect(() => parseSceneContextSelection(withChars(['cast:ghost']), PARSE_CATALOGUE)).toThrow(
      'Unknown cast id "cast:ghost"',
    );
    expect(() => parseSceneContextSelection(withChars(['']), PARSE_CATALOGUE)).toThrow(
      'characterIds must contain valid cast ids',
    );
    expect(() => parseSceneContextSelection(withChars([42]), PARSE_CATALOGUE)).toThrow(
      'characterIds must contain valid cast ids',
    );
    expect(() =>
      parseSceneContextSelection(
        withChars(['cast:a', 'cast:b', 'cast:c', 'cast:d']),
        PARSE_CATALOGUE,
      ),
    ).toThrow('at most 3 cast ids');
  });

  it('rejects missing/non-boolean flags, bad/unknown locations and null locations without the new-location flag', () => {
    const base = { characterIds: [], locationId: 'place:home' };
    expect(() => parseSceneContextSelection(JSON.stringify(base), PARSE_CATALOGUE)).toThrow(
      'requestNewLocation must be true or false',
    );
    expect(() =>
      parseSceneContextSelection(
        JSON.stringify({ ...base, requestNewLocation: 'yes' }),
        PARSE_CATALOGUE,
      ),
    ).toThrow('requestNewLocation must be true or false');
    expect(() =>
      parseSceneContextSelection(
        JSON.stringify({ ...base, locationId: 'place:ghost', requestNewLocation: false }),
        PARSE_CATALOGUE,
      ),
    ).toThrow('Unknown location id "place:ghost"');
    expect(() =>
      parseSceneContextSelection(
        JSON.stringify({ ...base, locationId: 'place:ghost', requestNewLocation: true }),
        PARSE_CATALOGUE,
      ),
    ).toThrow('Unknown location id "place:ghost"');
    for (const missing of [null, undefined, '', '  ', 42, { id: 'place:home' }]) {
      const input =
        missing === undefined
          ? { characterIds: [], requestNewLocation: false }
          : { characterIds: [], requestNewLocation: false, locationId: missing };
      expect(() => parseSceneContextSelection(JSON.stringify(input), PARSE_CATALOGUE)).toThrow();
    }
  });
});

describe('requestSceneContextSelection', () => {
  it('asks the model once, validates the JSON, and returns the raw accepted reply', async () => {
    const save = makeSave();
    const raw =
      'Sure — here is the selection:\n{"characterIds":["cast:maya_chen"],"locationId":"place:apartment","requestNewLocation":false}';
    const requestSpy = vi.spyOn(platform.http, 'request').mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: raw } }] }),
    });
    const result = await requestSceneContextSelection({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      signal: new AbortController().signal,
      save,
      roleplayPrompt: 'Make tea at home.',
    });
    expect(result).toEqual({
      selection: {
        characterIds: ['cast:maya_chen'],
        locationId: 'place:apartment',
        requestNewLocation: false,
      },
      rawReply: raw,
    });
    expect(requestSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse((requestSpy.mock.calls[0]![0] as { body?: string }).body ?? '{}') as {
      messages: { role: string; content: string }[];
    };
    expect(body.messages[0]?.content).toContain('"requestNewLocation"');
    const payload = JSON.parse(body.messages[1]!.content) as {
      roleplayPrompt: string;
      timeOfDay: string;
    };
    expect(payload.roleplayPrompt).toBe('Make tea at home.');
    expect(payload.timeOfDay).toBe('morning');
  });

  it('makes one repair retry for a malformed selection and returns the repaired raw reply', async () => {
    const save = makeSave();
    const bad =
      '{"characterIds":["cast:ghost"],"locationId":"place:apartment","requestNewLocation":false}';
    const good =
      '{"characterIds":["cast:maya_chen"],"locationId":"place:apartment","requestNewLocation":false}';
    const replies = [bad, good];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ choices: [{ message: { content: replies.shift() ?? '' } }] }),
    }));
    const result = await requestSceneContextSelection({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      signal: new AbortController().signal,
      save,
      roleplayPrompt: 'Make tea at home.',
    });
    expect(requestSpy).toHaveBeenCalledTimes(2);
    expect(result.rawReply).toBe(good);
    expect(result.selection).toEqual({
      characterIds: ['cast:maya_chen'],
      locationId: 'place:apartment',
      requestNewLocation: false,
    });
    const secondBody = JSON.parse(
      (requestSpy.mock.calls[1]![0] as { body?: string }).body ?? '{}',
    ) as { messages: { role: string; content: string }[] };
    expect(secondBody.messages.length).toBe(4);
    expect(secondBody.messages[2]).toEqual({ role: 'assistant', content: bad });
    expect(secondBody.messages[3]?.content).toContain('Unknown cast id "cast:ghost".');
    expect(secondBody.messages[3]?.content).toContain('characterIds');
  });

  it('fails after the single repair retry is also malformed', async () => {
    const save = makeSave();
    const bad = '{"characterIds":[],"locationId":null,"requestNewLocation":false}';
    const requestSpy = vi.spyOn(platform.http, 'request').mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: bad } }] }),
    });
    await expect(
      requestSceneContextSelection({
        connection: CONNECTION,
        settings: normalizeSettings({}),
        signal: new AbortController().signal,
        save,
        roleplayPrompt: 'Make tea at home.',
      }),
    ).rejects.toThrow('locationId must be a valid location id');
    expect(requestSpy).toHaveBeenCalledTimes(2);
  });
});
