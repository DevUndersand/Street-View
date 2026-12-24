import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeSettings } from '@/schemas';
import type { EngineConnection } from '@/engine/connections';
import { platform } from '@/platform';
import { createDefaultCity } from '@/city/city';
import { buildGameSave, type GameSave } from '@/repositories/saveRepo';
import { buildNewGameSnapshot, createSetupDraft, type SetupDraft } from '@/wizard/setup';
import { applyNextBeat, createActiveScene, type ActiveScene } from './activeScene';
import { buildNextBeatPrompt, requestNextBeat, sceneNextSystemPrompt } from './nextBeat';
import { buildSceneStartPrompt } from './startScene';
import type { SceneStartResponse } from './startSceneResponse';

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
    ['maya_chen', 'theo_park'],
    1,
    {},
    {
      placeIds: city.places.map((place) => place.id),
      characterIds: ['maya_chen', 'theo_park'],
    },
  );
  const draft: SetupDraft = {
    ...base,
    characters: {
      ...base.characters,
      maya_chen: { ...base.characters.maya_chen!, name: 'Maya Chen', bio: 'New in {{city}}.' },
      theo_park: {
        ...base.characters.theo_park!,
        name: 'Theo Park',
        bio: 'Fixes bikes in {{city}}.',
      },
    },
    characterSummaries: {
      maya_chen: 'Runs the counter in {{city}}.',
      theo_park: 'Fixes bikes in {{city}}.',
    },
    stats: { fitness: 20, appearance: 15, smarts: 15, charm: 15 },
    skills: ['Lockpicking'],
    startDate: '2026-12-17',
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
  return buildGameSave(buildNewGameSnapshot(draft, city, 1), { id: 'save_next_beat', now: 5000 });
}

const SELECTION = {
  characterIds: ['cast:maya_chen'],
  locationId: 'place:apartment',
  requestNewLocation: false,
};

const OPENING_RESPONSE: SceneStartResponse = {
  messages: [
    {
      speaker: 'narrator',
      mood: null,
      visible: [],
      location: 'place:apartment',
      newLocation: null,
      message: 'The kettle clicks off in {{city}}. Steam curls by the window.',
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
};

function makeScene(): ActiveScene {
  const prompt = buildSceneStartPrompt(makeSave(), 'Make tea at home.', SELECTION, {
    suggestedReplies: true,
    nsfw: false,
  });
  return createActiveScene(prompt, OPENING_RESPONSE, '#1b3d1a');
}

const NEXT_BEAT_RESPONSE: SceneStartResponse = {
  messages: [
    {
      speaker: 'narrator',
      mood: null,
      visible: ['cast:maya_chen'],
      location: 'place:apartment',
      newLocation: null,
      message: 'Maya wipes the counter in {{city}}.',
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
};

function rawResponse(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...NEXT_BEAT_RESPONSE, ...overrides });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('buildNextBeatPrompt', () => {
  it('reuses base context, includes the ordered scene history and current player action', () => {
    const scene = makeScene();
    const prompt = buildNextBeatPrompt(scene, 'Ask about the café.', {
      suggestedReplies: true,
      nsfw: false,
      cityName: 'Lantern City',
    });
    expect(prompt.messages).toEqual([
      { role: 'system', content: prompt.systemPrompt },
      { role: 'user', content: prompt.userPrompt },
    ]);
    expect(prompt.systemPrompt).toContain('You write the next beat');
    expect(prompt.systemPrompt).toContain('Suggested replies are enabled');
    expect(prompt.systemPrompt).toContain('Scene So Far');
    expect(prompt.systemPrompt).toContain('Player Action');
    expect(prompt.systemPrompt).not.toMatch(/<<[a-zA-Z0-9_]+>>/);
    expect(prompt.userPrompt).not.toContain('{{city}}');
    expect(prompt.userPrompt).toContain('## City & Style');
    expect(prompt.userPrompt).toContain('## Protagonist');
    expect(prompt.userPrompt).toContain('## Current Location');
    expect(prompt.userPrompt).toContain('## Known Locations');
    expect(prompt.userPrompt).toContain('## Present Cast');
    expect(prompt.userPrompt).toContain('## Scene Time\n\nThursday 17 December 2026 · morning');
    expect(prompt.userPrompt).toContain('## Scene So Far');
    expect(prompt.userPrompt).toContain('#### Turn 1');
    expect(prompt.userPrompt).toContain('**Player action:** Make tea at home.');
    expect(prompt.userPrompt).toContain(
      '**Narrator:** The kettle clicks off in Lantern City. Steam curls by the window.',
    );
    expect(prompt.userPrompt).toContain('**Maya Chen:** Morning, Wren.');
    expect(prompt.userPrompt).toContain('**You:** Morning.');
    expect(prompt.userPrompt).toContain('## Player Action\n\nAsk about the café.');
    const historyAt = prompt.userPrompt.indexOf('## Scene So Far');
    const actionAt = prompt.userPrompt.indexOf('## Player Action');
    expect(historyAt).toBeGreaterThan(-1);
    expect(actionAt).toBeGreaterThan(historyAt);
  });

  it('omits Present Cast for a solo scene and switches content/choice rules from settings', () => {
    const prompt = buildNextBeatPrompt(
      createActiveScene(
        buildSceneStartPrompt(makeSave(), 'Sit quietly.', {
          characterIds: [],
          locationId: 'place:apartment',
          requestNewLocation: false,
        }),
        {
          messages: [
            {
              speaker: 'narrator',
              mood: null,
              visible: [],
              location: 'place:apartment',
              newLocation: null,
              message: 'Quiet at home.',
            },
            {
              speaker: 'narrator',
              mood: null,
              visible: [],
              location: 'place:apartment',
              newLocation: null,
              message: 'The window rattles.',
            },
            {
              speaker: 'protagonist',
              mood: null,
              visible: [],
              location: 'place:apartment',
              newLocation: null,
              message: 'Time to get up.',
            },
          ],
          choices: [],
        },
        '#1b3d1a',
      ),
      'Stretch.',
      { suggestedReplies: false, nsfw: true, cityName: 'Lantern City' },
    );
    expect(prompt.userPrompt).not.toContain('## Present Cast');
    expect(prompt.systemPrompt).toContain(sceneNextSystemPrompt({ nsfw: true }).slice(0, 40));
    expect(prompt.systemPrompt).toContain('Mature themes');
    expect(prompt.systemPrompt).toContain('Suggested replies are disabled');
    expect(prompt.systemPrompt).not.toContain('Suggested replies are enabled');
  });
});

describe('applyNextBeat', () => {
  it('appends the next beat messages/turn and replaces choices without mutating the old scene', () => {
    const scene = makeScene();
    const next = applyNextBeat(scene, 'Ask about the café.', NEXT_BEAT_RESPONSE);
    expect(scene.turns).toHaveLength(1);
    expect(scene.messages).toHaveLength(3);
    expect(next.turns).toEqual([
      { action: 'Make tea at home.', messages: OPENING_RESPONSE.messages },
      { action: 'Ask about the café.', messages: NEXT_BEAT_RESPONSE.messages },
    ]);
    expect(next.messages).toEqual([...OPENING_RESPONSE.messages, ...NEXT_BEAT_RESPONSE.messages]);
    expect(next.choices).toEqual(NEXT_BEAT_RESPONSE.choices);
    expect(next.playerAction).toBe('Ask about the café.');
    expect(next.context).toBe(scene.context);
  });
});

describe('scene tracking across beats', () => {
  it('tracks location moves and visibility in history and updates current/visited locations', () => {
    const scene = makeScene();
    const moved = applyNextBeat(scene, 'Walk to the cafe.', {
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: [],
          location: 'place:granite_and_pour',
          newLocation: null,
          message: 'You walk into the Corner Cafe.',
        },
        {
          speaker: 'cast:maya_chen',
          mood: 'warm',
          visible: ['cast:maya_chen'],
          location: 'place:granite_and_pour',
          newLocation: null,
          message: 'Welcome in.',
        },
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:granite_and_pour',
          newLocation: null,
          message: 'The espresso machine hisses.',
        },
      ],
      choices: ['Order coffee.', 'Sit by the window.', 'Browse the shelf.'],
    });
    expect(moved.currentLocationId).toBe('place:granite_and_pour');
    expect(moved.visitedLocations).toEqual(['place:apartment', 'place:granite_and_pour']);
    const prompt = buildNextBeatPrompt(moved, 'Order coffee.', {
      cityName: 'Lantern City',
      suggestedReplies: true,
    });
    expect(prompt.userPrompt).toContain('<!-- id: place:granite_and_pour -->');
    expect(prompt.userPrompt).toContain('### Granite & Pour');
    expect(prompt.userPrompt).toContain('## Known Locations');
    expect(prompt.userPrompt).toContain('(id: place:apartment, current home)');
    expect(prompt.userPrompt).toContain('[Location: Granite & Pour');
    expect(prompt.userPrompt).toContain('[Left view: Maya Chen]');
    expect(prompt.userPrompt).toContain('[Entered: Maya Chen]');
    expect(prompt.userPrompt).toContain('| visible: Maya Chen]');
    expect(prompt.userPrompt).toContain('## Player Action\n\nOrder coffee.');
  });

  it('appends a mid-scene created place to known locations for later beats', () => {
    const scene = makeScene();
    const addedPlace = {
      id: 'the_ember_room',
      name: 'The Ember Room',
      icon: 'drink' as const,
      color: '#b76e4a',
      summary: 'A low-lit listening room.',
      description: 'Warm lamps and velvet benches.',
      images: [],
      minorCharacters: [],
      backdrop: 'bar' as const,
      discovered: true,
    };
    const moved = applyNextBeat(
      scene,
      'Head to the listening room.',
      {
        messages: [
          {
            speaker: 'narrator',
            mood: null,
            visible: [],
            location: 'place:the_ember_room',
            newLocation: null,
            message: 'You step into the Ember Room.',
          },
          {
            speaker: 'narrator',
            mood: null,
            visible: [],
            location: 'place:the_ember_room',
            newLocation: null,
            message: 'A record spins in the corner.',
          },
          {
            speaker: 'protagonist',
            mood: null,
            visible: [],
            location: 'place:the_ember_room',
            newLocation: null,
            message: 'Nice place.',
          },
        ],
        choices: ['Take a seat.', 'Talk to the bartender.', 'Leave.'],
      },
      { addedPlace, cityName: 'Lantern City' },
    );
    expect(moved.currentLocationId).toBe('place:the_ember_room');
    expect(moved.visitedLocations).toEqual(['place:apartment', 'place:the_ember_room']);
    expect(
      moved.knownLocations.find((location) => location.id === 'place:the_ember_room'),
    ).toMatchObject({ name: 'The Ember Room', summary: 'A low-lit listening room.' });
    const prompt = buildNextBeatPrompt(moved, 'Sit down.', { cityName: 'Lantern City' });
    expect(prompt.userPrompt).toContain('<!-- id: place:the_ember_room -->');
    expect(prompt.userPrompt).toContain('### The Ember Room');
    expect(prompt.userPrompt).toContain('(id: place:the_ember_room)');
  });
});

describe('requestNextBeat', () => {
  it('sends the next-beat prompt, parses the response and returns the raw reply', async () => {
    const scene = makeScene();
    const raw = rawResponse();
    const requestSpy = vi.spyOn(platform.http, 'request').mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: raw } }] }),
    });
    const result = await requestNextBeat({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      signal: new AbortController().signal,
      scene,
      action: 'Ask about the café.',
      cityName: 'Lantern City',
      suggestedReplies: true,
      nsfw: false,
    });
    expect(requestSpy).toHaveBeenCalledTimes(1);
    expect(result.rawReply).toBe(raw);
    expect(result.response.messages).toEqual([
      { ...NEXT_BEAT_RESPONSE.messages[0], message: 'Maya wipes the counter in {{city}}.' },
      NEXT_BEAT_RESPONSE.messages[1],
      NEXT_BEAT_RESPONSE.messages[2],
    ]);
    const body = JSON.parse((requestSpy.mock.calls[0]![0] as { body?: string }).body ?? '{}') as {
      messages: { role: string; content: string }[];
    };
    expect(body.messages[0]?.content).toContain('You write the next beat');
    expect(body.messages[1]?.content).toContain('## Scene So Far');
    expect(body.messages[1]?.content).toContain('## Player Action\n\nAsk about the café.');
  });

  it('makes one repair retry for an invalid beat and returns the repaired raw reply', async () => {
    const scene = makeScene();
    const bad = rawResponse({ messages: NEXT_BEAT_RESPONSE.messages.slice(0, 2) });
    const good = rawResponse();
    const replies = [bad, good];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ choices: [{ message: { content: replies.shift() ?? '' } }] }),
    }));
    const result = await requestNextBeat({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      signal: new AbortController().signal,
      scene,
      action: 'Ask about the café.',
      cityName: 'Lantern City',
      suggestedReplies: true,
    });
    expect(requestSpy).toHaveBeenCalledTimes(2);
    expect(result.rawReply).toBe(good);
    expect(result.response.choices).toEqual(NEXT_BEAT_RESPONSE.choices);
    expect(result.response.messages[2]).toMatchObject({ location: 'place:apartment' });
    const secondBody = JSON.parse(
      (requestSpy.mock.calls[1]![0] as { body?: string }).body ?? '{}',
    ) as { messages: { role: string; content: string }[] };
    expect(secondBody.messages).toHaveLength(4);
    expect(secondBody.messages[2]).toEqual({ role: 'assistant', content: bad });
    expect(secondBody.messages[3]?.content).toContain('messages must contain 3 to 8 entries.');
  });

  it('fails after the single repair retry is also invalid', async () => {
    const scene = makeScene();
    const bad = rawResponse({
      messages: [
        NEXT_BEAT_RESPONSE.messages[0],
        { speaker: 'cast:maya_chen', mood: 'smug', message: 'Hi.' },
        NEXT_BEAT_RESPONSE.messages[2],
      ],
    });
    const requestSpy = vi.spyOn(platform.http, 'request').mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: bad } }] }),
    });
    await expect(
      requestNextBeat({
        connection: CONNECTION,
        settings: normalizeSettings({}),
        signal: new AbortController().signal,
        scene,
        action: 'Ask about the café.',
        cityName: 'Lantern City',
        suggestedReplies: true,
      }),
    ).rejects.toThrow('Cast messages require a valid mood.');
    expect(requestSpy).toHaveBeenCalledTimes(2);
  });
});
