import { afterEach, describe, expect, it, vi } from 'vitest';
import { platform } from '@/platform';
import { createEmptyBible } from '@/characters/bible';
import { createDefaultCity } from '@/city/city';
import type { EngineConnection } from '@/engine/connections';
import { getThreadMessages } from '@/messaging/messages';
import { buildGameSave, type GameSave } from '@/repositories/saveRepo';
import { normalizeSettings } from '@/schemas';
import { buildNewGameSnapshot, createSetupDraft, type SetupDraft } from '@/wizard/setup';
import {
  applyHomeCheckInToSave,
  buildHomeCheckInPrompt,
  currentHomeSuggestions,
  homeCheckInSystemPrompt,
  parseHomeCheckInResponse,
  requestHomeCheckIn,
  HOME_SUGGESTION_COUNT,
  HOME_SUGGESTION_MAX,
} from './homeCheckIn';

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
  const draft: SetupDraft = {
    ...createSetupDraft(
      city,
      ['maya_chen', 'theo_park'],
      1,
      {},
      {
        placeIds: city.places.map((place) => place.id),
        characterIds: ['maya_chen', 'theo_park'],
      },
    ),
    characters: {
      maya_chen: {
        ...createEmptyBible(),
        name: 'Maya Chen',
        age: 27,
        pronouns: 'she/her',
        bio: 'Runs the evening shift at a café in {{city}}.',
        statPreference: 'charm',
      },
      theo_park: {
        ...createEmptyBible(),
        name: 'Theo Park',
        age: 29,
        pronouns: 'he/him',
        bio: 'Fixes bikes in {{city}}.',
      },
    },
    protagonist: {
      ...createSetupDraft(city, [], 1).protagonist,
      name: 'Wren',
      pronouns: 'she/her',
    },
  };
  const snapshot = buildNewGameSnapshot(draft, city, 1);
  const maya = snapshot.cast.maya_chen!;
  maya.metProtagonist = true;
  maya.gaveContactInfo = true;
  maya.protagonistRelationship = {
    status: 'Friend',
    summary: 'Trusts Wren with the café keys.',
    details: 'They share shifts.',
  };
  const theo = snapshot.cast.theo_park!;
  theo.metProtagonist = true;
  // Theo has not given contact info, so he is not eligible for incoming texts.
  theo.gaveContactInfo = false;
  return buildGameSave(snapshot, { id: 'save_home_checkin_test', now: 1 });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('home check-in prompt and parser', () => {
  it('builds a Markdown prompt with only eligible contacts and parses suggestions + incoming texts', () => {
    const save = makeSave();
    const prompt = buildHomeCheckInPrompt(save, { cityName: 'Lantern City' });
    expect(prompt.eligibleContactIds).toEqual(['maya_chen']);
    expect(prompt.systemPrompt).toContain('home-hub check-in');
    expect(prompt.systemPrompt).toContain('{{city}}');
    expect(prompt.systemPrompt).not.toMatch(/<<[a-zA-Z0-9_]+>>/);
    expect(prompt.userPrompt).toContain('## City & Style');
    expect(prompt.userPrompt).toContain('## Protagonist');
    expect(prompt.userPrompt).toContain('## Current Home');
    expect(prompt.userPrompt).toContain('## Clock');
    expect(prompt.userPrompt).toContain('## Upcoming Calendar');
    expect(prompt.userPrompt).toContain('## Places');
    expect(prompt.userPrompt).toContain('## Contacts');
    expect(prompt.userPrompt).toContain('### Contact (id: maya_chen)');
    expect(prompt.userPrompt).not.toContain('### Contact (id: theo_park)');
    expect(prompt.userPrompt).toContain('Granite & Pour (id: granite_and_pour)');

    const parsed = parseHomeCheckInResponse(
      JSON.stringify({
        suggestions: [
          'Head to the library on Fifth for a quiet table.',
          'Grab coffee at Granite & Pour in Lantern City.',
          'Tidy the apartment and unpack one box.',
          'Take a walk around the block before lunch.',
        ],
        incomingMessages: [
          { contactId: 'maya_chen', text: '  Hey, are you free later in Lantern City?  ' },
        ],
      }),
      'Lantern City',
      ['maya_chen'],
    );
    expect(parsed.suggestions).toHaveLength(HOME_SUGGESTION_COUNT);
    expect(parsed.suggestions[1]).toContain('{{city}}');
    expect(parsed.suggestions[1]).not.toContain('Lantern City');
    expect(parsed.incomingMessages).toEqual([
      { contactId: 'maya_chen', text: 'Hey, are you free later in {{city}}?' },
    ]);
    expect(
      parseHomeCheckInResponse(
        JSON.stringify({
          suggestions: ['One.', 'Two.', 'Three.', 'Four.'],
          incomingMessages: [],
        }),
        'Lantern City',
        [],
      ).incomingMessages,
    ).toEqual([]);
  });

  it('rejects bad suggestion/incoming shapes and clamps lengths', () => {
    const base = {
      suggestions: ['One.', 'Two.', 'Three.', 'Four.'],
      incomingMessages: [],
    };
    expect(() => parseHomeCheckInResponse('nope', 'Lantern City')).toThrow('valid JSON');
    expect(() =>
      parseHomeCheckInResponse(JSON.stringify({ ...base, suggestions: ['One.'] }), 'Lantern City'),
    ).toThrow(`exactly ${HOME_SUGGESTION_COUNT}`);
    expect(() =>
      parseHomeCheckInResponse(
        JSON.stringify({ ...base, suggestions: ['Same.', 'same.', 'Three.', 'Four.'] }),
        'Lantern City',
      ),
    ).toThrow('distinct');
    expect(() =>
      parseHomeCheckInResponse(
        JSON.stringify({
          ...base,
          incomingMessages: [{ contactId: 'theo_park', text: 'Hi.' }],
        }),
        'Lantern City',
        ['maya_chen'],
      ),
    ).toThrow('not a known contact');
    expect(() =>
      parseHomeCheckInResponse(
        JSON.stringify({
          ...base,
          incomingMessages: [
            { contactId: 'maya_chen', text: 'One.' },
            { contactId: 'maya_chen', text: 'Two.' },
          ],
        }),
        'Lantern City',
        ['maya_chen'],
      ),
    ).toThrow('at most one message per contact');
    const long = parseHomeCheckInResponse(
      JSON.stringify({
        suggestions: ['S'.repeat(HOME_SUGGESTION_MAX + 20), 'Two.', 'Three.', 'Four.'],
        incomingMessages: [{ contactId: 'maya_chen', text: 'T'.repeat(300) }],
      }),
      'Lantern City',
      ['maya_chen'],
    );
    expect(long.suggestions[0]).toHaveLength(HOME_SUGGESTION_MAX);
    expect(long.incomingMessages[0]!.text).toHaveLength(220);
  });

  it('requests the check-in and applies suggestions + incoming messages to the save', async () => {
    const save = makeSave();
    const raw = JSON.stringify({
      suggestions: ['Go to the café.', 'Read at home.', 'Walk the park.', 'Visit the market.'],
      incomingMessages: [{ contactId: 'maya_chen', text: 'Come by the café if you can.' }],
    });
    const requestSpy = vi.spyOn(platform.http, 'request').mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: raw } }] }),
    });
    const systemPrompt = homeCheckInSystemPrompt({ nsfw: false });
    expect(systemPrompt).toContain('home-hub check-in');
    expect(systemPrompt).not.toMatch(/<<[a-zA-Z0-9_]+>>/);
    const result = await requestHomeCheckIn({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      signal: new AbortController().signal,
      save,
      cityName: 'Lantern City',
    });
    expect(result.rawReply).toBe(raw);
    expect(result.response.suggestions).toHaveLength(4);
    expect(requestSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse((requestSpy.mock.calls[0]![0] as { body?: string }).body ?? '{}') as {
      messages: { role: string; content: string }[];
    };
    expect(body.messages[0]?.role).toBe('system');
    expect(body.messages[1]?.content).toContain('## Contacts');

    const updated = applyHomeCheckInToSave(save, result.response);
    expect(currentHomeSuggestions(updated)).toEqual(result.response.suggestions);
    expect(currentHomeSuggestions(save)).toEqual([]);
    const messages = getThreadMessages(updated, 'maya_chen');
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      from: 'contact',
      text: 'Come by the café if you can.',
      day: 1,
      slot: 'morning',
    });
    // Stored suggestions expire when the clock moves.
    expect(
      currentHomeSuggestions({
        ...updated,
        clock: { day: 1, slot: 'afternoon' },
      }),
    ).toEqual([]);
  });
});
