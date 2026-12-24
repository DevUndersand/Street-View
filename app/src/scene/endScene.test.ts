import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROMPTS } from '@/ai/prompts';
import { createDefaultCity } from '@/city/city';
import type { EngineConnection } from '@/engine/connections';
import { platform } from '@/platform';
import { buildGameSave, type GameSave } from '@/repositories/saveRepo';
import { normalizeSettings } from '@/schemas';
import { buildNewGameSnapshot, createSetupDraft, type SetupDraft } from '@/wizard/setup';
import { applyNextBeat, createActiveScene } from './activeScene';
import {
  buildSceneEndPrompt,
  parseSceneEndResponse,
  requestSceneEnd,
  sceneEndSystemPrompt,
  type SceneEndResponse,
} from './endScene';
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
      theo_park: { ...base.characters.theo_park!, name: 'Theo Park' },
    },
    characterSummaries: { maya_chen: 'Runs the counter in {{city}}.' },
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
  const snapshot = buildNewGameSnapshot(draft, city, 1);
  snapshot.cast.maya_chen!.memories = ['She remembered Wren from the counter.'];
  snapshot.protagonist.calendar = [
    {
      id: 'ce_once_d2_morning',
      kind: 'once',
      attendees: [],
      date: '2026-12-18',
      time: 'morning',
      title: 'Meet the landlord',
      detail: 'Hand over the deposit.',
      summary: '',
      locationId: 'granite_and_pour',
      newLocation: false,
    },
  ];
  const save = buildGameSave(snapshot, { id: 'save_end', now: 5000 });
  save.storyFacts = ['The café closes early on Sundays.'];
  return save;
}

function makeScene(save: GameSave) {
  const prompt = buildSceneStartPrompt(
    save,
    'Make tea at home.',
    {
      characterIds: ['cast:maya_chen'],
      locationId: 'place:apartment',
      requestNewLocation: false,
    },
    { suggestedReplies: true, nsfw: false },
  );
  const opening: SceneStartResponse = {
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
  };
  const scene = createActiveScene(prompt, opening, '#1b3d1a');
  return applyNextBeat(scene, 'Ask about the cafe.', {
    messages: [
      {
        speaker: 'narrator',
        mood: null,
        visible: ['cast:maya_chen'],
        location: 'place:apartment',
        newLocation: null,
        message: 'Maya smiles over her cup.',
      },
      {
        speaker: 'cast:maya_chen',
        mood: 'warm',
        visible: ['cast:maya_chen'],
        location: 'place:apartment',
        newLocation: null,
        message: 'We open at seven.',
      },
      {
        speaker: 'narrator',
        mood: null,
        visible: ['cast:maya_chen'],
        location: 'place:apartment',
        newLocation: null,
        message: 'The morning settles.',
      },
    ],
    choices: ['Finish the tea.', 'Wash the cups.', 'Head out.'],
  });
}

function rawSummary(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    recap: 'You shared tea with Maya in St. Clair Falls and learned about her morning routine.',
    timeAdvance: 2,
    statGrowth: { fitness: 0, appearance: 0, smarts: 1, charm: 1 },
    moneyChange: -5,
    newSkills: ['Tea brewing'],
    skillImprovements: ['Lockpicking'],
    castChanges: [
      {
        id: 'cast:maya_chen',
        affinity: 3,
        attraction: 1,
        memory: 'Wren asked about the café in St. Clair Falls.',
        contactExchange: true,
        protagonistRelationship: {
          status: 'Friend',
          summary: 'She enjoyed the morning.',
          details: 'They talked over tea in St. Clair Falls.',
        },
        summary: 'Runs the counter and made tea with Wren.',
      },
    ],
    relationshipChanges: [],
    storyFact: 'Maya opens the café at seven.',
    calendarChanges: [
      {
        op: 'add',
        id: null,
        kind: 'once',
        attendees: [],
        date: '2026-12-19',
        time: 'afternoon',
        title: 'Coffee with Maya',
        detail: 'Meet at the café in St. Clair Falls.',
        locationId: 'granite_and_pour',
        newLocation: false,
      },
      {
        op: 'cancel',
        id: 'ce_once_d2_morning',
      },
    ],
    placeUpdates: [
      {
        locationId: 'place:apartment',
        description: 'A warm loft above an old print shop in St. Clair Falls.',
        minorCharacters: [{ name: 'Nora', summary: 'A neighbour who borrows sugar.' }],
      },
    ],
    homeUpdate: 'A tidier loft with two clean cups by the window in St. Clair Falls.',
    ...overrides,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('end-of-scene prompt', () => {
  it('renders the system prompt with the configured content rule', () => {
    expect(sceneEndSystemPrompt()).toContain(PROMPTS.sceneStart.contentRules.pg13);
    expect(sceneEndSystemPrompt()).not.toContain(PROMPTS.sceneStart.contentRules.mature);
    expect(sceneEndSystemPrompt({ nsfw: true })).toContain(PROMPTS.sceneStart.contentRules.mature);
    expect(sceneEndSystemPrompt()).toContain('"timeAdvance"');
  });

  it('builds the full scene context, ordered history and current state sections', () => {
    const save = makeSave();
    const scene = makeScene(save);
    const prompt = buildSceneEndPrompt(save, scene);
    expect(prompt.systemPrompt).toContain('closing summary');
    const user = prompt.userPrompt;
    for (const section of [
      '## City & Style',
      '## Protagonist',
      '## Visited Locations',
      '## Present Cast',
      '## Scene Time',
      '## Scene So Far',
      '## Known Locations',
      '## Protagonist Calendar',
      '## Story Facts',
      '## Present Cast Memories',
      '## Current Home',
    ]) {
      expect(user).toContain(section);
    }
    expect(user).toContain('<!-- id: cast:maya_chen -->');
    expect(user).toContain('### Memories');
    expect(user).toContain('- She remembered Wren from the counter.');
    expect(user).toContain('**Player action:** Make tea at home.');
    expect(user).toContain('**Player action:** Ask about the cafe.');
    expect(user).toContain('Maya smiles over her cup.');
    expect(user).toContain('id: ce_once_d2_morning');
    expect(user).toContain('location: Granite & Pour (id: place:granite_and_pour)');
    expect(user).toContain('**Granite & Pour** (id: place:granite_and_pour');
    expect(user).toContain('The café closes early on Sundays.');
    expect(user).toContain('She remembered Wren from the counter.');
    expect(user).toContain('Two rooms and a tall window onto St. Clair Falls.');
    expect(prompt.messages).toHaveLength(2);
  });
});

describe('scene-end visited locations', () => {
  it('includes full blocks for every visited location and filtered Known Locations', () => {
    const save = makeSave();
    save.snapshot.city.places.push({
      id: 'home_theo_park',
      name: "Theo's Garage Loft in {{city}}",
      icon: 'home',
      color: '#8a6fa6',
      summary: 'A flat above a bike shop.',
      description: 'Tools and spare parts.',
      images: [],
      minorCharacters: [],
      backdrop: 'apartment',
      discovered: false,
    });
    save.snapshot.cast.theo_park!.homeLocationId = 'home_theo_park';
    const opening = makeScene(save);
    const moved = applyNextBeat(opening, 'Walk to the cafe.', {
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: [],
          location: 'place:granite_and_pour',
          newLocation: null,
          message: 'You step into the cafe.',
        },
        {
          speaker: 'narrator',
          mood: null,
          visible: [],
          location: 'place:granite_and_pour',
          newLocation: null,
          message: 'The espresso machine hisses.',
        },
        {
          speaker: 'protagonist',
          mood: null,
          visible: [],
          location: 'place:granite_and_pour',
          newLocation: null,
          message: 'One coffee, please.',
        },
      ],
      choices: ['Sit down.', 'Look around.', 'Leave.'],
    });
    const prompt = buildSceneEndPrompt(save, moved);
    const user = prompt.userPrompt;
    expect(user).toContain('## Visited Locations');
    expect(user).not.toContain('## Current Location');
    expect(user).toContain('<!-- id: place:apartment -->');
    expect(user).toContain('### The Blue Loft');
    expect(user).toContain('<!-- id: place:granite_and_pour -->');
    expect(user).toContain('### Granite & Pour');
    expect(user).toContain('## Known Locations');
    expect(user).toContain('(id: place:apartment, current home)');
    expect(user).toContain('(id: place:granite_and_pour)');
    expect(user).not.toContain('home_theo_park');
    expect(user).toContain('[Location: Granite & Pour');
    expect(user).toContain('[Stage: Granite & Pour');
  });
});

describe('parseSceneEndResponse', () => {
  const options = {
    presentCastIds: ['cast:maya_chen'],
    cityName: 'St. Clair Falls',
    visitedLocationIds: ['place:apartment'],
  };

  it('parses the full summary shape and re-tags literal city names', () => {
    const parsed: SceneEndResponse = parseSceneEndResponse(
      ['Here is the summary:', '```json', rawSummary(), '```'].join('\n'),
      options,
    );
    expect(parsed.recap).toBe(
      'You shared tea with Maya in {{city}} and learned about her morning routine.',
    );
    expect(parsed.timeAdvance).toBe(2);
    expect(parsed.statGrowth).toEqual({ fitness: 0, appearance: 0, smarts: 1, charm: 1 });
    expect(parsed.moneyChange).toBe(-5);
    expect(parsed.newSkills).toEqual(['Tea brewing']);
    expect(parsed.skillImprovements).toEqual(['Lockpicking']);
    expect(parsed.castChanges[0]).toMatchObject({
      id: 'cast:maya_chen',
      affinity: 3,
      attraction: 1,
      contactExchange: true,
      memory: 'Wren asked about the café in {{city}}.',
      summary: 'Runs the counter and made tea with Wren.',
      protagonistRelationship: {
        status: 'Friend',
        summary: 'She enjoyed the morning.',
        details: 'They talked over tea in {{city}}.',
      },
    });
    expect(parsed.storyFact).toBe('Maya opens the café at seven.');
    expect(parsed.calendarChanges).toHaveLength(2);
    expect(parsed.calendarChanges[0]).toMatchObject({
      op: 'add',
      kind: 'once',
      attendees: [],
      date: '2026-12-19',
      time: 'afternoon',
      title: 'Coffee with Maya',
      detail: 'Meet at the café in {{city}}.',
      locationId: 'granite_and_pour',
      newLocation: false,
    });
    expect(parsed.calendarChanges[1]).toMatchObject({
      op: 'cancel',
      id: 'ce_once_d2_morning',
    });
    // Summary on once-off calendar additions is preserved.
    const withSummary = parseSceneEndResponse(
      rawSummary({
        calendarChanges: [
          {
            op: 'add',
            id: null,
            kind: 'once',
            attendees: [],
            date: '2026-12-19',
            time: 'afternoon',
            title: 'Coffee with Maya',
            detail: 'Meet at the cafAc.',
            summary: 'They talked for an hour.',
            locationId: 'granite_and_pour',
            newLocation: false,
          },
        ],
      }),
      { ...options, placeIds: ['granite_and_pour'] },
    );
    expect(withSummary.calendarChanges[0]).toMatchObject({
      date: '2026-12-19',
      summary: 'They talked for an hour.',
    });
    // Human-readable Scene Time dates are accepted and normalized to ISO.
    const readableDate = parseSceneEndResponse(
      rawSummary({
        calendarChanges: [
          {
            op: 'add',
            id: null,
            kind: 'once',
            attendees: [],
            date: 'Saturday 19 December 2026',
            time: 'afternoon',
            title: 'Coffee with Maya',
            detail: 'Meet at the cafAc.',
            locationId: 'granite_and_pour',
            newLocation: false,
          },
        ],
      }),
      { ...options, placeIds: ['granite_and_pour'] },
    );
    expect(readableDate.calendarChanges[0]).toMatchObject({ date: '2026-12-19' });
    const readableDateWithTime = parseSceneEndResponse(
      rawSummary({
        calendarChanges: [
          {
            op: 'add',
            id: null,
            kind: 'once',
            attendees: [],
            date: 'Saturday, 19 December 2026 · Afternoon',
            time: 'afternoon',
            title: 'Coffee with Maya',
            detail: 'Meet at the cafAc.',
            locationId: 'granite_and_pour',
            newLocation: false,
          },
        ],
      }),
      { ...options, placeIds: ['granite_and_pour'] },
    );
    expect(readableDateWithTime.calendarChanges[0]).toMatchObject({ date: '2026-12-19' });
    // Story facts allow up to 1000 characters.
    const longFact = parseSceneEndResponse(rawSummary({ storyFact: 'F'.repeat(1000) }), options);
    expect(longFact.storyFact).toHaveLength(1000);
    expect(() =>
      parseSceneEndResponse(rawSummary({ storyFact: 'F'.repeat(1001) }), options),
    ).toThrow('storyFact must be at most 1000 characters.');
    expect(parsed.placeUpdates[0]?.locationId).toBe('place:apartment');
    expect(parsed.placeUpdates[0]?.description).toBe(
      'A warm loft above an old print shop in {{city}}.',
    );
    expect(parsed.placeUpdates[0]?.minorCharacters).toEqual([
      { name: 'Nora', summary: 'A neighbour who borrows sugar.' },
    ]);
    expect(parsed.homeUpdate).toBe('A tidier loft with two clean cups by the window in {{city}}.');
  });

  it('parses multiple visited-location placeUpdates and rejects invalid/duplicate ids', () => {
    const parsed = parseSceneEndResponse(
      rawSummary({
        placeUpdates: [
          {
            locationId: 'place:apartment',
            description: 'A cozier loft.',
            minorCharacters: [],
          },
          {
            locationId: 'place:granite_and_pour',
            description: null,
            minorCharacters: [{ name: 'Nora', summary: 'Draws at the counter.' }],
          },
        ],
      }),
      { ...options, visitedLocationIds: ['place:apartment', 'place:granite_and_pour'] },
    );
    expect(parsed.placeUpdates).toEqual([
      {
        locationId: 'place:apartment',
        description: 'A cozier loft.',
        minorCharacters: [],
      },
      {
        locationId: 'place:granite_and_pour',
        description: null,
        minorCharacters: [{ name: 'Nora', summary: 'Draws at the counter.' }],
      },
    ]);
    expect(() =>
      parseSceneEndResponse(
        rawSummary({
          placeUpdates: [
            {
              locationId: 'place:old_town_diner',
              description: 'Not visited.',
              minorCharacters: [],
            },
          ],
        }),
        options,
      ),
    ).toThrow('placeUpdates.locationId "place:old_town_diner" is not a visited location id.');
    expect(() =>
      parseSceneEndResponse(
        rawSummary({
          placeUpdates: [
            { locationId: 'place:apartment', description: 'One.', minorCharacters: [] },
            { locationId: 'place:apartment', description: 'Two.', minorCharacters: [] },
          ],
        }),
        options,
      ),
    ).toThrow('placeUpdates contains duplicate locationId "apartment".');
  });

  it('accepts a minimal solo/cast-free summary with optional sections omitted', () => {
    const parsed = parseSceneEndResponse(
      JSON.stringify({ recap: 'You rested at home.', timeAdvance: 1 }),
      { presentCastIds: [], cityName: 'St. Clair Falls' },
    );
    expect(parsed).toEqual({
      recap: 'You rested at home.',
      timeAdvance: 1,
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
  });

  it('rejects malformed JSON and invalid values', () => {
    expect(() => parseSceneEndResponse('no json', options)).toThrow(
      'The model did not return JSON.',
    );
    expect(() => parseSceneEndResponse('{"recap": }', options)).toThrow(
      'The model returned invalid JSON.',
    );
    expect(() => parseSceneEndResponse(rawSummary({ recap: ' ' }), options)).toThrow(
      'recap must be a non-empty string.',
    );
    expect(() => parseSceneEndResponse(rawSummary({ timeAdvance: 0 }), options)).toThrow(
      'timeAdvance must be a whole number from 1 to 21.',
    );
    expect(() => parseSceneEndResponse(rawSummary({ timeAdvance: 22 }), options)).toThrow(
      'timeAdvance must be a whole number from 1 to 21.',
    );
    expect(() => parseSceneEndResponse(rawSummary({ timeAdvance: 1.5 }), options)).toThrow(
      'timeAdvance must be a whole number from 1 to 21.',
    );
    expect(() => parseSceneEndResponse(rawSummary({ statGrowth: { smarts: 4 } }), options)).toThrow(
      'statGrowth.smarts must be a whole number from 0 to 3.',
    );
    expect(() => parseSceneEndResponse(rawSummary({ moneyChange: '5' }), options)).toThrow(
      'moneyChange must be a whole number.',
    );
    expect(() =>
      parseSceneEndResponse(
        rawSummary({
          castChanges: [{ id: 'cast:theo_park', affinity: 1 }],
        }),
        options,
      ),
    ).toThrow('who was not present in the scene');
    expect(() =>
      parseSceneEndResponse(
        rawSummary({
          castChanges: [{ id: 'cast:maya_chen', affinity: 1.5 }],
        }),
        options,
      ),
    ).toThrow('castChanges.cast:maya_chen.affinity must be a whole number.');
    // No hard cap on affinity/attraction shifts; applySceneEnd clamps final meters.
    const largeShift = parseSceneEndResponse(
      rawSummary({
        castChanges: [{ id: 'cast:maya_chen', affinity: 25, attraction: -30 }],
      }),
      options,
    );
    expect(largeShift.castChanges[0]).toMatchObject({ affinity: 25, attraction: -30 });
    expect(() =>
      parseSceneEndResponse(
        rawSummary({
          relationshipChanges: [
            {
              from: 'cast:maya_chen',
              to: 'protagonist',
              status: 'Friend',
              summary: '',
              details: '',
            },
          ],
        }),
        options,
      ),
    ).toThrow(
      'relationshipChanges.to must be a present cast:<id>; changes toward the protagonist belong in castChanges.protagonistRelationship.',
    );
    expect(() =>
      parseSceneEndResponse(
        rawSummary({
          relationshipChanges: [
            {
              from: 'cast:maya_chen',
              to: 'cast:theo_park',
              status: 'Bestie',
              summary: '',
              details: '',
            },
          ],
        }),
        { ...options, presentCastIds: ['cast:maya_chen', 'cast:theo_park'] },
      ),
    ).toThrow('relationshipChanges.cast:maya_chen->cast:theo_park.status');
    expect(() =>
      parseSceneEndResponse(
        rawSummary({
          calendarChanges: [
            {
              op: 'add',
              kind: 'once',
              attendees: [],
              date: '2026-13-01',
              time: 'morning',
              title: 'Bad',
              detail: '',
              locationId: null,
              newLocation: true,
            },
          ],
        }),
        options,
      ),
    ).toThrow('calendarChanges once entries need a valid date in YYYY-MM-DD format.');
    expect(() =>
      parseSceneEndResponse(
        rawSummary({
          calendarChanges: [{ op: 'cancel' }],
        }),
        options,
      ),
    ).toThrow('calendarChanges cancel entries need an existing id.');
    expect(() =>
      parseSceneEndResponse(
        rawSummary({
          calendarChanges: [
            {
              op: 'add',
              kind: 'once',
              attendees: [],
              date: '2026-12-18',
              time: 'morning',
              title: 'No place',
              detail: '',
            },
          ],
        }),
        options,
      ),
    ).toThrow(
      'calendarChanges entries need a locationId from Known Locations or newLocation true.',
    );
    expect(() =>
      parseSceneEndResponse(
        rawSummary({
          calendarChanges: [
            {
              op: 'add',
              kind: 'once',
              attendees: [],
              date: '2026-12-18',
              time: 'morning',
              title: 'Both',
              detail: '',
              locationId: 'granite_and_pour',
              newLocation: true,
            },
          ],
        }),
        { ...options, placeIds: ['granite_and_pour'] },
      ),
    ).toThrow('calendarChanges entries cannot set both locationId and newLocation true.');
    expect(() =>
      parseSceneEndResponse(
        rawSummary({
          calendarChanges: [
            {
              op: 'add',
              kind: 'once',
              attendees: [],
              date: '2026-12-18',
              time: 'morning',
              title: 'Ghost',
              detail: '',
              locationId: 'nowhere',
              newLocation: false,
            },
          ],
        }),
        { ...options, placeIds: ['granite_and_pour'] },
      ),
    ).toThrow('calendarChanges.locationId "nowhere" is not a known location id.');
  });
});

describe('requestSceneEnd', () => {
  it('sends the prompt through requestStructured and returns the parsed summary', async () => {
    const save = makeSave();
    const scene = makeScene(save);
    const raw = rawSummary();
    const requestSpy = vi.spyOn(platform.http, 'request').mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: raw } }] }),
    });
    const result = await requestSceneEnd({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      signal: new AbortController().signal,
      save,
      scene,
      cityName: 'St. Clair Falls',
    });
    expect(result.rawReply).toBe(raw);
    expect(result.response.recap).toContain('{{city}}');
    expect(requestSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse((requestSpy.mock.calls[0]![0] as { body?: string }).body ?? '{}') as {
      messages: { role: string; content: string }[];
    };
    expect(body.messages[0]?.role).toBe('system');
    expect(body.messages[0]?.content).toContain('closing summary');
    expect(body.messages[1]?.content).toContain('## Scene So Far');
  });
});
