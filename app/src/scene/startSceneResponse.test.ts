import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeSettings } from '@/schemas';
import type { EngineConnection } from '@/engine/connections';
import { platform } from '@/platform';
import { createDefaultCity } from '@/city/city';
import { buildGameSave, type GameSave } from '@/repositories/saveRepo';
import { buildNewGameSnapshot, createSetupDraft, type SetupDraft } from '@/wizard/setup';
import { buildSceneStartPrompt } from './startScene';
import {
  parseSceneStartResponse,
  requestSceneStart,
  type ParseSceneStartOptions,
  type SceneStartResponse,
} from './startSceneResponse';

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
  return buildGameSave(buildNewGameSnapshot(draft, city, 1), {
    id: 'save_start_response',
    now: 5000,
  });
}

const SELECTION = {
  characterIds: ['cast:maya_chen'],
  locationId: 'place:apartment',
  requestNewLocation: false,
};

const PARSE_OPTIONS: ParseSceneStartOptions = {
  presentCastIds: ['cast:maya_chen'],
  knownLocationIds: ['place:apartment', 'place:corner_cafe'],
  suggestedReplies: true,
  cityName: 'Lantern City',
};

const VALID_RESPONSE: SceneStartResponse = {
  messages: [
    {
      speaker: 'narrator',
      mood: null,
      visible: [],
      location: 'place:apartment',
      newLocation: null,
      message: 'The kettle clicks off in Lantern City. Steam curls by the window.',
    },
    {
      speaker: 'cast:maya_chen',
      mood: 'warm',
      visible: ['cast:maya_chen'],
      location: 'place:apartment',
      newLocation: null,
      message: 'Morning, Wren. Sleep well?',
    },
    {
      speaker: 'protagonist',
      mood: null,
      visible: ['cast:maya_chen'],
      location: 'place:apartment',
      newLocation: null,
      message: 'Morning, Maya.',
    },
  ],
  choices: ['Pour two cups.', 'Ask about the café.', 'Look outside.'],
};

function rawResponse(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...VALID_RESPONSE, ...overrides });
}

function msg(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    speaker: 'narrator',
    mood: null,
    visible: [],
    location: 'place:apartment',
    newLocation: null,
    message: 'Hi.',
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('parseSceneStartResponse', () => {
  it('accepts prose/fence-wrapped JSON and re-tags literal city names in messages and choices', () => {
    const parsed = parseSceneStartResponse(
      [
        'Here is the opening beat:',
        '```json',
        rawResponse({
          messages: [
            {
              speaker: 'narrator',
              mood: null,
              visible: [],
              location: 'place:apartment',
              newLocation: null,
              message: 'The kettle clicks off in Lantern City. Steam curls by the window.',
            },
            {
              speaker: 'cast:maya_chen',
              mood: 'warm',
              visible: ['cast:maya_chen'],
              location: 'place:apartment',
              newLocation: null,
              message: 'Welcome to Lantern City.',
            },
            {
              speaker: 'protagonist',
              mood: null,
              visible: ['cast:maya_chen'],
              location: 'place:apartment',
              newLocation: null,
              message: 'Thanks.',
            },
          ],
          choices: ['Walk through Lantern City.', 'Ask about the café.', 'Look outside.'],
        }),
        '```',
      ].join('\n'),
      PARSE_OPTIONS,
    );
    expect(parsed).toEqual({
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
          message: 'Welcome to {{city}}.',
        },
        {
          speaker: 'protagonist',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:apartment',
          newLocation: null,
          message: 'Thanks.',
        },
      ],
      choices: ['Walk through {{city}}.', 'Ask about the café.', 'Look outside.'],
    });
  });

  it('accepts a solo scene with narrator/protagonist messages and empty choices', () => {
    const parsed = parseSceneStartResponse(
      JSON.stringify({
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
            message: 'The window rattles softly.',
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
      }),
      {
        presentCastIds: [],
        knownLocationIds: ['place:apartment'],
        suggestedReplies: false,
        cityName: 'Lantern City',
      },
    );
    expect(parsed).toEqual({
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
          message: 'The window rattles softly.',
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
    });
  });

  it('rejects malformed JSON and wrong message counts', () => {
    expect(() => parseSceneStartResponse('no json here', PARSE_OPTIONS)).toThrow(
      'The model did not return JSON.',
    );
    expect(() => parseSceneStartResponse('{"messages": }', PARSE_OPTIONS)).toThrow(
      'The model returned invalid JSON.',
    );
    expect(() => parseSceneStartResponse(rawResponse({ messages: 'nope' }), PARSE_OPTIONS)).toThrow(
      'messages must be an array.',
    );
    expect(() =>
      parseSceneStartResponse(
        rawResponse({ messages: VALID_RESPONSE.messages.slice(0, 2) }),
        PARSE_OPTIONS,
      ),
    ).toThrow('messages must contain 3 to 8 entries.');
    const nineMessages = Array.from({ length: 9 }, () => msg({ message: 'A line.' }));
    expect(() =>
      parseSceneStartResponse(rawResponse({ messages: nineMessages }), PARSE_OPTIONS),
    ).toThrow('messages must contain 3 to 8 entries.');
  });

  it('validates speakers, present-cast ids, mood rules and message text', () => {
    expect(() =>
      parseSceneStartResponse(
        rawResponse({ messages: ['not an object', ...VALID_RESPONSE.messages.slice(1)] }),
        PARSE_OPTIONS,
      ),
    ).toThrow(
      'Each message must be an object with speaker, mood, visible, location, newLocation and message.',
    );
    expect(() =>
      parseSceneStartResponse(
        rawResponse({
          messages: [
            msg({ speaker: ' ', mood: null, message: 'Hi.' }),
            ...VALID_RESPONSE.messages.slice(1),
          ],
        }),
        PARSE_OPTIONS,
      ),
    ).toThrow('Each message needs a valid speaker.');
    expect(() =>
      parseSceneStartResponse(
        rawResponse({
          messages: [
            msg({ speaker: 'sam', mood: null, message: 'Hi.' }),
            ...VALID_RESPONSE.messages.slice(1),
          ],
        }),
        PARSE_OPTIONS,
      ),
    ).toThrow('"speaker" must be "narrator", "protagonist", or "cast:<id>".');
    expect(() =>
      parseSceneStartResponse(
        rawResponse({
          messages: [
            msg({ speaker: 'narrator', mood: 'warm', message: 'Hi.' }),
            ...VALID_RESPONSE.messages.slice(1),
          ],
        }),
        PARSE_OPTIONS,
      ),
    ).toThrow('"narrator" and "protagonist" messages must have mood null.');
    expect(() =>
      parseSceneStartResponse(
        rawResponse({
          messages: [
            VALID_RESPONSE.messages[0],
            msg({ speaker: 'protagonist', mood: null, message: 'Hey.' }),
            msg({ speaker: 'protagonist', mood: undefined, message: 'Hey again.' }),
          ],
        }),
        PARSE_OPTIONS,
      ),
    ).toThrow('"narrator" and "protagonist" messages must have mood null.');
    expect(() =>
      parseSceneStartResponse(
        rawResponse({
          messages: [
            VALID_RESPONSE.messages[0],
            msg({ speaker: 'cast:theo_park', mood: 'warm', message: 'Hi.' }),
            VALID_RESPONSE.messages[2],
          ],
        }),
        PARSE_OPTIONS,
      ),
    ).toThrow('Unknown cast speaker "cast:theo_park".');
    expect(() =>
      parseSceneStartResponse(
        rawResponse({
          messages: [
            VALID_RESPONSE.messages[0],
            msg({ speaker: 'cast:maya_chen', mood: null, message: 'Hi.' }),
            VALID_RESPONSE.messages[2],
          ],
        }),
        PARSE_OPTIONS,
      ),
    ).toThrow('Cast messages require a valid mood.');
    expect(() =>
      parseSceneStartResponse(
        rawResponse({
          messages: [
            VALID_RESPONSE.messages[0],
            msg({ speaker: 'cast:maya_chen', mood: 'smug', message: 'Hi.' }),
            VALID_RESPONSE.messages[2],
          ],
        }),
        PARSE_OPTIONS,
      ),
    ).toThrow('Cast messages require a valid mood.');
    expect(() =>
      parseSceneStartResponse(
        rawResponse({
          messages: [
            VALID_RESPONSE.messages[0],
            msg({ speaker: 'cast:maya_chen', mood: 'warm', message: 'Hi.' }),
            VALID_RESPONSE.messages[2],
          ],
        }),
        { presentCastIds: [], suggestedReplies: true },
      ),
    ).toThrow('Unknown cast speaker "cast:maya_chen".');
    expect(() =>
      parseSceneStartResponse(
        rawResponse({
          messages: [
            msg({ speaker: 'narrator', mood: null, message: '  ' }),
            ...VALID_RESPONSE.messages.slice(1),
          ],
        }),
        PARSE_OPTIONS,
      ),
    ).toThrow('Each message must have non-empty text.');
  });

  it('validates visible, location and newLocation fields and allows one new place per beat', () => {
    expect(() =>
      parseSceneStartResponse(
        rawResponse({ messages: [msg({ visible: 'nope' }), ...VALID_RESPONSE.messages.slice(1)] }),
        PARSE_OPTIONS,
      ),
    ).toThrow('Each message needs a "visible" array.');
    expect(() =>
      parseSceneStartResponse(
        rawResponse({
          messages: [msg({ visible: ['cast:theo_park'] }), ...VALID_RESPONSE.messages.slice(1)],
        }),
        PARSE_OPTIONS,
      ),
    ).toThrow('Unknown visible cast "cast:theo_park".');
    expect(() =>
      parseSceneStartResponse(
        rawResponse({ messages: [msg({ location: '' }), ...VALID_RESPONSE.messages.slice(1)] }),
        PARSE_OPTIONS,
      ),
    ).toThrow('Each message needs a valid "location".');
    expect(() =>
      parseSceneStartResponse(
        rawResponse({
          messages: [msg({ location: 'place:elsewhere' }), ...VALID_RESPONSE.messages.slice(1)],
        }),
        PARSE_OPTIONS,
      ),
    ).toThrow('Unknown location "place:elsewhere".');
    expect(() =>
      parseSceneStartResponse(
        rawResponse({
          messages: [
            msg({ location: 'place:apartment', newLocation: 'somewhere else' }),
            ...VALID_RESPONSE.messages.slice(1),
          ],
        }),
        PARSE_OPTIONS,
      ),
    ).toThrow('"newLocation" must be null when location is an existing place.');
    expect(() =>
      parseSceneStartResponse(
        rawResponse({
          messages: [msg({ location: 'new' }), ...VALID_RESPONSE.messages.slice(1)],
        }),
        PARSE_OPTIONS,
      ),
    ).toThrow('The first message with location "new" needs a non-empty newLocation cue.');
    expect(() =>
      parseSceneStartResponse(
        rawResponse({
          messages: [
            msg({ location: 'new', newLocation: 'a laundromat' }),
            msg({ speaker: 'narrator', location: 'new', newLocation: 'a rooftop bar' }),
            VALID_RESPONSE.messages[2],
          ],
        }),
        PARSE_OPTIONS,
      ),
    ).toThrow('Only one new location can be introduced per beat.');

    const newPlaceBeat = parseSceneStartResponse(
      rawResponse({
        messages: [
          msg({ location: 'new', newLocation: 'a quiet laundromat' }),
          msg({ speaker: 'narrator', location: 'new', newLocation: null }),
          msg({ speaker: 'narrator', location: 'new', newLocation: 'a quiet laundromat' }),
        ],
      }),
      PARSE_OPTIONS,
    );
    expect(newPlaceBeat.messages.map((message) => message.location)).toEqual(['new', 'new', 'new']);
    expect(newPlaceBeat.messages[0]?.newLocation).toBe('a quiet laundromat');
    expect(newPlaceBeat.messages[1]?.newLocation).toBeNull();
    expect(
      parseSceneStartResponse(
        rawResponse({
          messages: [
            msg({ location: 'place:corner_cafe', visible: ['cast:maya_chen', 'cast:maya_chen'] }),
            ...VALID_RESPONSE.messages.slice(1),
          ],
        }),
        PARSE_OPTIONS,
      ).messages[0]?.visible,
    ).toEqual(['cast:maya_chen']);
  });

  it('enforces suggested-reply choice rules for both settings', () => {
    expect(() =>
      parseSceneStartResponse(rawResponse({ choices: ['One.', 'Two.'] }), PARSE_OPTIONS),
    ).toThrow('choices must contain exactly 3 entries');
    expect(() =>
      parseSceneStartResponse(
        rawResponse({ choices: ['Same.', 'same.', 'Different.'] }),
        PARSE_OPTIONS,
      ),
    ).toThrow('choices must be distinct.');
    expect(() =>
      parseSceneStartResponse(
        rawResponse({ choices: ['a'.repeat(140), 'Two.', 'Three.'] }),
        PARSE_OPTIONS,
      ),
    ).toThrow('Each choice must be under 140 characters.');
    expect(() =>
      parseSceneStartResponse(rawResponse({ choices: ['   ', 'Two.', 'Three.'] }), PARSE_OPTIONS),
    ).toThrow('choices must contain non-empty strings.');
    expect(() =>
      parseSceneStartResponse(rawResponse({ choices: 'not an array' }), PARSE_OPTIONS),
    ).toThrow('choices must be an array.');
    expect(() =>
      parseSceneStartResponse(rawResponse({ choices: VALID_RESPONSE.choices }), {
        presentCastIds: ['cast:maya_chen'],
        suggestedReplies: false,
      }),
    ).toThrow('choices must be an empty array when suggested replies are disabled.');
    expect(
      parseSceneStartResponse(
        rawResponse({ choices: ['a'.repeat(139), 'Two.', 'Three.'] }),
        PARSE_OPTIONS,
      ).choices[0],
    ).toHaveLength(139);
  });
});

describe('requestSceneStart', () => {
  it('sends the assembled prompt, parses the opening, and returns the raw reply', async () => {
    const save = makeSave();
    save.snapshot.city.cityName = 'Harbor City';
    const prompt = buildSceneStartPrompt(save, 'Make tea at home.', SELECTION, {
      suggestedReplies: true,
      nsfw: false,
    });
    const raw = rawResponse({
      messages: [
        msg({
          speaker: 'narrator',
          mood: null,
          message: 'The kettle clicks off in Harbor City.',
        }),
        VALID_RESPONSE.messages[1],
        VALID_RESPONSE.messages[2],
      ],
      choices: ['Walk through Harbor City.', 'Ask about the café.', 'Look outside.'],
    });
    const requestSpy = vi.spyOn(platform.http, 'request').mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: raw } }] }),
    });

    const result = await requestSceneStart({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      signal: new AbortController().signal,
      prompt,
      cityName: 'Harbor City',
      suggestedReplies: true,
    });

    expect(result.rawReply).toBe(raw);
    expect(result.response).toEqual({
      ...VALID_RESPONSE,
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: [],
          location: 'place:apartment',
          newLocation: null,
          message: 'The kettle clicks off in {{city}}.',
        },
        VALID_RESPONSE.messages[1],
        VALID_RESPONSE.messages[2],
      ],
      choices: ['Walk through {{city}}.', 'Ask about the café.', 'Look outside.'],
    });
    expect(requestSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse((requestSpy.mock.calls[0]![0] as { body?: string }).body ?? '{}') as {
      messages: { role: string; content: string }[];
    };
    expect(body.messages).toEqual(prompt.messages);
  });

  it('makes one repair retry for an invalid opening and returns the repaired raw reply', async () => {
    const save = makeSave();
    const prompt = buildSceneStartPrompt(save, 'Make tea at home.', SELECTION, {
      suggestedReplies: true,
      nsfw: false,
    });
    const bad = rawResponse({
      messages: [
        msg({ speaker: 'narrator', mood: null, message: 'Only one line.' }),
        msg({ speaker: 'protagonist', mood: null, message: 'Second.' }),
      ],
    });
    const good = rawResponse();
    const replies = [bad, good];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ choices: [{ message: { content: replies.shift() ?? '' } }] }),
    }));

    const result = await requestSceneStart({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      signal: new AbortController().signal,
      prompt,
      cityName: 'Lantern City',
      suggestedReplies: true,
    });

    expect(requestSpy).toHaveBeenCalledTimes(2);
    expect(result.rawReply).toBe(good);
    expect(result.response.messages).toEqual([
      {
        ...VALID_RESPONSE.messages[0],
        message: 'The kettle clicks off in {{city}}. Steam curls by the window.',
      },
      VALID_RESPONSE.messages[1],
      VALID_RESPONSE.messages[2],
    ]);
    const secondBody = JSON.parse(
      (requestSpy.mock.calls[1]![0] as { body?: string }).body ?? '{}',
    ) as { messages: { role: string; content: string }[] };
    expect(secondBody.messages).toHaveLength(4);
    expect(secondBody.messages[0]).toEqual({ role: 'system', content: prompt.systemPrompt });
    expect(secondBody.messages[2]).toEqual({ role: 'assistant', content: bad });
    expect(secondBody.messages[3]?.content).toContain('messages must contain 3 to 8 entries.');
    expect(secondBody.messages[3]?.content).toContain('Reply again with ONLY the corrected JSON');
  });

  it('fails after the single repair retry is also invalid', async () => {
    const save = makeSave();
    const prompt = buildSceneStartPrompt(save, 'Make tea at home.', SELECTION, {
      suggestedReplies: true,
      nsfw: false,
    });
    const bad = rawResponse({
      messages: [
        VALID_RESPONSE.messages[0],
        msg({ speaker: 'cast:maya_chen', mood: 'smug', message: 'Hi.' }),
        VALID_RESPONSE.messages[2],
      ],
    });
    const requestSpy = vi.spyOn(platform.http, 'request').mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: bad } }] }),
    });

    await expect(
      requestSceneStart({
        connection: CONNECTION,
        settings: normalizeSettings({}),
        signal: new AbortController().signal,
        prompt,
        cityName: 'Lantern City',
        suggestedReplies: true,
      }),
    ).rejects.toThrow('Cast messages require a valid mood.');
    expect(requestSpy).toHaveBeenCalledTimes(2);
  });
});
