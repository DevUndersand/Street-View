import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeSettings } from '@/schemas';
import type { EngineConnection } from '@/engine/connections';
import { platform } from '@/platform';
import { createDefaultCity } from '@/city/city';
import { buildGameSave, type GameSave } from '@/repositories/saveRepo';
import { buildNewGameSnapshot, createSetupDraft } from '@/wizard/setup';
import {
  beatHasNewLocation,
  beatNewLocationCue,
  formatBeatExcerpt,
  resolveBeatNewLocation,
} from './beatResolution';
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
    ['maya_chen'],
    1,
    {},
    {
      placeIds: city.places.map((place) => place.id),
      characterIds: ['maya_chen'],
    },
  );
  return buildGameSave(buildNewGameSnapshot({ ...base, startDate: '2026-12-17' }, city, 1), {
    id: 'save_beat_resolution',
    now: 5000,
  });
}

const CAST = [{ id: 'cast:maya_chen', name: 'Maya Chen' }];

function beatWithNew(): SceneStartResponse {
  return {
    messages: [
      {
        speaker: 'narrator',
        mood: null,
        visible: ['cast:maya_chen'],
        location: 'place:apartment',
        newLocation: null,
        message: 'Maya opens the door.',
      },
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
        visible: ['cast:maya_chen'],
        location: 'new',
        newLocation: null,
        message: 'This is the place.',
      },
    ],
    choices: ['Look around.', 'Sit down.', 'Leave.'],
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('beat resolution helpers', () => {
  it('detects and extracts the first new-location cue and formats the beat excerpt', () => {
    const beat = beatWithNew();
    expect(beatHasNewLocation(beat)).toBe(true);
    expect(beatNewLocationCue(beat)).toBe('a quiet 24-hour laundromat down the street');
    expect(formatBeatExcerpt(beat, CAST, 'Lantern City')).toBe(
      [
        '**Narrator:** Maya opens the door.',
        '**Narrator:** You step into a bright laundromat.',
        '**Maya Chen:** This is the place.',
      ].join('\n'),
    );
  });

  it('returns a beat without new locations unchanged', async () => {
    const save = makeSave();
    const beat: SceneStartResponse = {
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: [],
          location: 'place:apartment',
          newLocation: null,
          message: 'Quiet at home.',
        },
      ],
      choices: [],
    };
    const requestSpy = vi.spyOn(platform.http, 'request');
    const result = await resolveBeatNewLocation({
      beat,
      save,
      connection: CONNECTION,
      settings: normalizeSettings({}),
      signal: new AbortController().signal,
      roleplayPrompt: 'Rest.',
      characterIds: [],
      cityName: 'Lantern City',
    });
    expect(result.response).toBe(beat);
    expect(result.save).toBe(save);
    expect(result.addedPlace).toBeNull();
    expect(requestSpy).not.toHaveBeenCalled();
  });

  it('creates one new place, passes cue + excerpt to sceneNewPlace and rewrites the beat', async () => {
    const save = makeSave();
    const raw = JSON.stringify({
      place: {
        name: 'The Suds Room',
        backdrop: 'apartment',
        icon: 'pin',
        color: '#8fb7c9',
        summary: 'A bright laundry room down the street.',
        description: 'Warm dryers and humming fluorescent lights.',
      },
    });
    const requestSpy = vi.spyOn(platform.http, 'request').mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: raw } }] }),
    });
    const tempSpy = vi
      .spyOn(platform.places, 'writeTemporaryLocation')
      .mockResolvedValue(undefined);
    const beat = beatWithNew();

    const result = await resolveBeatNewLocation({
      beat,
      save,
      connection: CONNECTION,
      settings: normalizeSettings({}),
      signal: new AbortController().signal,
      roleplayPrompt: 'Follow Maya down the street.',
      characterIds: ['cast:maya_chen'],
      presentCast: CAST,
      cityName: 'Lantern City',
    });

    expect(requestSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse((requestSpy.mock.calls[0]![0] as { body?: string }).body ?? '{}') as {
      messages: { role: string; content: string }[];
    };
    const userPrompt = body.messages[1]!.content;
    expect(userPrompt).toContain(
      '## New Location Cue\n\na quiet 24-hour laundromat down the street',
    );
    expect(userPrompt).toContain('## Scene Excerpt\n\n**Narrator:** Maya opens the door.');
    expect(userPrompt).toContain('**Maya Chen:** This is the place.');
    expect(userPrompt).toContain('## Player Action\n\nFollow Maya down the street.');
    expect(tempSpy).toHaveBeenCalledWith(
      'the_suds_room',
      expect.stringContaining('"name": "The Suds Room"'),
    );

    const newId = 'place:the_suds_room';
    expect(result.addedPlace?.id).toBe('the_suds_room');
    expect(result.save.snapshot.city.places.some((place) => place.id === 'the_suds_room')).toBe(
      true,
    );
    expect(result.response.messages.map((message) => message.location)).toEqual([
      'place:apartment',
      newId,
      newId,
    ]);
    expect(result.response.messages.every((message) => message.newLocation === null)).toBe(true);
  });
});
