import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeSettings } from '@/schemas';
import type { EngineConnection } from '@/engine/connections';
import { platform } from '@/platform';
import { buildGameSave, type GameSave } from '@/repositories/saveRepo';
import { createDefaultCity, parsePlaceJson } from '@/city/city';
import type { GeneratedPlaceFields } from '@/city/placeGeneration';
import {
  DEFAULT_PACE,
  DEFAULT_TONE,
  buildNewGameSnapshot,
  createSetupDraft,
  pacePrompt,
  tonePrompt,
  type SetupDraft,
} from '@/wizard/setup';
import {
  addGeneratedPlaceToSave,
  buildSceneNewPlaceMessages,
  buildSceneNewPlacePayload,
  requestSceneNewPlace,
  sceneNewPlaceSystemPrompt,
  serializeTemporaryLocation,
} from './newPlace';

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
  return buildGameSave(buildNewGameSnapshot(draft, city, 1), { id: 'save_new_place', now: 5000 });
}

const NEW_PLACE: GeneratedPlaceFields = {
  name: 'The Ember Room',
  backdrop: 'bar',
  icon: 'drink',
  color: '#b76e4a',
  summary: 'A low-lit listening room above a laundromat.',
  description: 'Warm lamps, worn velvet benches and a turntable humming over the street.',
};

const SELECTION = { characterIds: ['cast:maya_chen'] };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('scene new place payload', () => {
  it('includes only the selected cast, existing run locations and the same player context', () => {
    const save = makeSave();
    const payload = buildSceneNewPlacePayload(save, '  Find a quiet place to think.  ', SELECTION);

    expect(payload.timeOfDay).toBe('morning');
    expect(payload.roleplayPrompt).toBe('Find a quiet place to think.');
    expect(payload.style.tone).toBe(tonePrompt(DEFAULT_TONE));
    expect(payload.style.pace).toBe(pacePrompt(DEFAULT_PACE));
    expect(payload.playerContext.protagonist.name).toBe('Wren');
    expect(payload.playerContext.currentHome.name).toBe('The Blue Loft');
    expect(payload.playerContext.calendar).toEqual([]);
    expect(JSON.stringify(payload)).not.toContain('{{city}}');
    expect(payload.selectedCast).toEqual([
      {
        id: 'cast:maya_chen',
        name: 'Maya Chen',
        summary: 'Runs the counter in St. Clair Falls.',
      },
    ]);
    expect(payload.existingLocations).toHaveLength(save.snapshot.city.places.length);
    expect(payload.existingLocations[0]).toMatchObject({
      id: 'place:apartment',
      name: 'The Blue Loft',
      discovered: true,
      home: true,
    });
    expect(payload.existingLocations.filter((entry) => !entry.home)).not.toHaveLength(0);
  });

  it('assembles system and user messages with the new-place prompt and Markdown sections', () => {
    const save = makeSave();
    const system = sceneNewPlaceSystemPrompt();
    expect(system).toContain('You invent one new location');
    expect(system).toContain('## City & Style');
    expect(system).toContain('## Protagonist');
    expect(system).toContain('## Scene Time');
    expect(system).toContain('## Player Action');
    expect(system).toContain('## Selected Cast');
    expect(system).toContain('## Existing Locations');
    expect(system).toContain('{{city}}');
    expect(system).not.toMatch(/<<[a-zA-Z0-9_]+>>/);
    const messages = buildSceneNewPlaceMessages(save, 'Find a quiet place.', SELECTION);
    expect(messages[0]).toEqual({ role: 'system', content: system });
    expect(messages[1]?.role).toBe('user');
    const userPrompt = messages[1]!.content;
    expect(userPrompt).toContain('## City & Style');
    expect(userPrompt).toContain('**Premise:**');
    expect(userPrompt).toContain('**Style guide:**');
    expect(userPrompt).not.toContain('Opening instructions');
    expect(userPrompt).toContain(`**Tone:** ${tonePrompt(DEFAULT_TONE)}`);
    expect(userPrompt).toContain(`**Pace:** ${pacePrompt(DEFAULT_PACE)}`);
    expect(userPrompt).toContain('## Protagonist');
    expect(userPrompt).toContain('### Wren (27, she/her)');
    expect(userPrompt).toContain('## Scene Time\n\nThursday 17 December 2026 · morning');
    expect(userPrompt).toContain('## Player Action\n\nFind a quiet place.');
    expect(userPrompt).toContain(
      '## Selected Cast\n\n- **Maya Chen:** Runs the counter in St. Clair Falls.',
    );
    expect(userPrompt).toContain('## Existing Locations');
    expect(userPrompt).toContain('- **The Blue Loft:** A loft above an old print shop.');
    expect(userPrompt).not.toContain('{{city}}');
    expect(userPrompt).not.toContain('[Map 0');
  });

  it('includes optional New Location Cue and Scene Excerpt sections for mid-scene moves', () => {
    const save = makeSave();
    const system = sceneNewPlaceSystemPrompt();
    expect(system).toContain('## New Location Cue');
    expect(system).toContain('## Scene Excerpt');
    const messages = buildSceneNewPlaceMessages(save, 'Walk into the laundromat.', SELECTION, {
      newLocationCue: 'a quiet 24-hour laundromat down the street',
      sceneExcerpt: '**Narrator:** The neon sign flickers.\n**Maya Chen:** This way.',
    });
    const userPrompt = messages[1]!.content;
    expect(userPrompt).toContain(
      '## New Location Cue\n\na quiet 24-hour laundromat down the street',
    );
    expect(userPrompt).toContain('## Scene Excerpt\n\n**Narrator:** The neon sign flickers.');
    expect(userPrompt).not.toContain('{{city}}');
  });
});

describe('addGeneratedPlaceToSave', () => {
  it('adds the generated place to the run places list as a discovered destination', () => {
    const save = makeSave();
    save.snapshot.city.cityName = 'Harbor City';
    const count = save.snapshot.city.places.length;
    const added = addGeneratedPlaceToSave(save, {
      ...NEW_PLACE,
      name: '{{city}} Ember Room',
      summary: 'A room above {{city}}.',
    });
    expect(save.snapshot.city.places).toHaveLength(count);
    expect(added.place).toEqual({
      id: 'harbor_city_ember_room',
      name: '{{city}} Ember Room',
      backdrop: 'bar',
      icon: 'drink',
      color: '#b76e4a',
      summary: 'A room above {{city}}.',
      description: NEW_PLACE.description,
      images: [],
      minorCharacters: [],
      discovered: true,
    });
    expect(added.save.snapshot.city.places).toHaveLength(count + 1);
    expect(added.save.snapshot.city.places[count]).toEqual(added.place);
    expect(added.save.snapshot.city.places.slice(0, count)).toEqual(save.snapshot.city.places);
  });

  it('avoids id collisions with existing places', () => {
    const save = makeSave();
    const first = addGeneratedPlaceToSave(save, NEW_PLACE);
    const second = addGeneratedPlaceToSave(first.save, NEW_PLACE);
    expect(first.place.id).toBe('the_ember_room');
    expect(second.place.id).toBe('the_ember_room_2');
  });

  it('serializes temporary locations in the place.json schema ready for a new game', () => {
    const added = addGeneratedPlaceToSave(makeSave(), NEW_PLACE);
    const text = serializeTemporaryLocation(added.place);
    expect(text.endsWith('\n')).toBe(true);
    expect(JSON.parse(text)).toEqual({
      schemaVersion: 1,
      id: 'the_ember_room',
      name: 'The Ember Room',
      backdrop: 'bar',
      icon: 'drink',
      color: '#b76e4a',
      summary: NEW_PLACE.summary,
      description: NEW_PLACE.description,
      images: [],
      minorCharacters: [],
    });
    expect(parsePlaceJson(added.place.id, text, 'St. Clair Falls')).toMatchObject({
      id: 'the_ember_room',
      name: 'The Ember Room',
      backdrop: 'bar',
      icon: 'drink',
      color: '#b76e4a',
      summary: NEW_PLACE.summary,
      description: NEW_PLACE.description,
      images: [],
      minorCharacters: [],
    });
  });
});

describe('requestSceneNewPlace', () => {
  it('asks the model once, parses the place with run-city tags, and returns the raw reply', async () => {
    const save = makeSave();
    save.snapshot.city.cityName = 'Harbor City';
    const raw = [
      'Here is a new place for the scene:',
      '```json',
      JSON.stringify({
        place: {
          ...NEW_PLACE,
          name: 'Harbor City Ember Room',
          summary: 'A listening room above Harbor City.',
        },
      }),
      '```',
    ].join('\n');
    const requestSpy = vi.spyOn(platform.http, 'request').mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: raw } }] }),
    });

    const result = await requestSceneNewPlace({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      signal: new AbortController().signal,
      save,
      roleplayPrompt: 'Find a quiet place.',
      selection: SELECTION,
    });

    expect(result).toEqual({
      place: {
        ...NEW_PLACE,
        name: '{{city}} Ember Room',
        summary: 'A listening room above {{city}}.',
        description: NEW_PLACE.description,
      },
      rawReply: raw,
    });
    expect(requestSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse((requestSpy.mock.calls[0]![0] as { body?: string }).body ?? '{}') as {
      messages: { role: string; content: string }[];
    };
    expect(body.messages[0]).toEqual({ role: 'system', content: sceneNewPlaceSystemPrompt() });
    const userPrompt = body.messages[1]?.content ?? '';
    expect(userPrompt).toContain('## City & Style');
    expect(userPrompt).toContain('Harbor City');
    expect(userPrompt).not.toContain('{{city}}');
    expect(userPrompt).toContain('## Protagonist');
    expect(userPrompt).toContain('### Wren (27, she/her)');
    expect(userPrompt).toContain('## Scene Time\n\nThursday 17 December 2026 · morning');
    expect(userPrompt).toContain('## Player Action\n\nFind a quiet place.');
    expect(userPrompt).toContain('## Selected Cast');
    expect(userPrompt).toContain('- **Maya Chen:** Runs the counter in Harbor City.');
    expect(userPrompt).toContain('## Existing Locations');
    expect(userPrompt).toContain('- **The Blue Loft:** A loft above an old print shop.');
  });

  it('makes one repair retry for an unusable place reply and returns the repaired raw reply', async () => {
    const save = makeSave();
    const bad = '{"place": {"name": "Only A Name"}}';
    const good = JSON.stringify({ place: NEW_PLACE });
    const replies = [bad, good];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ choices: [{ message: { content: replies.shift() ?? '' } }] }),
    }));

    const result = await requestSceneNewPlace({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      signal: new AbortController().signal,
      save,
      roleplayPrompt: 'Find a quiet place.',
      selection: SELECTION,
    });

    expect(requestSpy).toHaveBeenCalledTimes(2);
    expect(result.place).toEqual(NEW_PLACE);
    expect(result.rawReply).toBe(good);
    const secondBody = JSON.parse(
      (requestSpy.mock.calls[1]![0] as { body?: string }).body ?? '{}',
    ) as { messages: { role: string; content: string }[] };
    expect(secondBody.messages).toHaveLength(4);
    expect(secondBody.messages[2]).toEqual({ role: 'assistant', content: bad });
    expect(secondBody.messages[3]?.content).toContain('Summary is required.');
    expect(secondBody.messages[3]?.content).toContain('Description is required.');
    expect(secondBody.messages[3]?.content).toContain('corrected JSON object');
  });

  it('fails after the single repair retry is also unusable', async () => {
    const save = makeSave();
    const bad = JSON.stringify({ place: { ...NEW_PLACE, summary: '   ' } });
    const requestSpy = vi.spyOn(platform.http, 'request').mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: bad } }] }),
    });

    await expect(
      requestSceneNewPlace({
        connection: CONNECTION,
        settings: normalizeSettings({}),
        signal: new AbortController().signal,
        save,
        roleplayPrompt: 'Find a quiet place.',
        selection: SELECTION,
      }),
    ).rejects.toThrow('Summary is required.');
    expect(requestSpy).toHaveBeenCalledTimes(2);
  });
});
