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
  buildHomeSuggestionSlots,
  currentHomeSuggestions,
  homeCheckInSystemPrompt,
  parseHomeCheckInResponse,
  requestHomeCheckIn,
  HOME_EXPLORE_FALLBACK_ID,
  HOME_EXPLORE_FALLBACK_LABEL,
  HOME_RECOMMENDATION_CAST_CAP,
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
  it('builds a Markdown prompt with only eligible contacts and parses slot-matched suggestions + incoming texts', () => {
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
    expect(prompt.userPrompt).toContain('## Recommendation Slots');
    expect(prompt.userPrompt).toContain('## Upcoming Calendar');
    expect(prompt.userPrompt).toContain('## Places');
    expect(prompt.userPrompt).toContain('## Contacts');
    expect(prompt.userPrompt).toContain('### Contact (id: maya_chen)');
    expect(prompt.userPrompt).not.toContain('### Contact (id: theo_park)');
    expect(prompt.userPrompt).toContain('Granite & Pour (id: granite_and_pour)');

    const llmSlots = prompt.suggestionSlots.filter((slot) => slot.kind !== 'explore');
    const parsed = parseHomeCheckInResponse(
      JSON.stringify({
        suggestions: llmSlots.map((slot, index) => ({
          id: slot.id,
          text:
            index === 0
              ? 'Try something bold in Lantern City.'
              : `Option ${index + 1} at ${slot.placeName ?? 'town'}.`,
        })),
        incomingMessages: [
          { contactId: 'maya_chen', text: '  Hey, are you free later in Lantern City?  ' },
        ],
      }),
      'Lantern City',
      ['maya_chen'],
      prompt.allowedPlaceIds,
      prompt.suggestionSlots,
    );
    expect(parsed.suggestions).toHaveLength(prompt.suggestionSlots.length);
    expect(parsed.suggestions[0]!.label).toContain('{{city}}');
    expect(parsed.suggestions[0]!.label).not.toContain('Lantern City');
    expect(parsed.incomingMessages).toEqual([
      { contactId: 'maya_chen', text: 'Hey, are you free later in {{city}}?' },
    ]);
    expect(
      parseHomeCheckInResponse(
        JSON.stringify({
          suggestions: llmSlots.map((slot, i) => ({ id: slot.id, text: `Choice ${i + 1}.` })),
          incomingMessages: [],
        }),
        'Lantern City',
        [],
        prompt.allowedPlaceIds,
        prompt.suggestionSlots,
      ).incomingMessages,
    ).toEqual([]);
  });

  it('rejects bad suggestion/incoming shapes and clamps lengths', () => {
    const slots = [
      { id: 'slot_fitness', kind: 'stat' as const, stat: 'fitness' as const, placeId: 'granite_and_pour', placeName: 'Granite & Pour' },
      { id: 'slot_smarts', kind: 'stat' as const, stat: 'smarts' as const, placeId: 'granite_and_pour', placeName: 'Granite & Pour' },
    ];
    const base = {
      suggestions: [
        { id: 'slot_fitness', text: 'One.' },
        { id: 'slot_smarts', text: 'Two.' },
      ],
      incomingMessages: [],
    };
    expect(() => parseHomeCheckInResponse('nope', 'Lantern City', [], [], slots)).toThrow('valid JSON');
    expect(() =>
      parseHomeCheckInResponse(
        JSON.stringify({ ...base, suggestions: [{ id: 'slot_fitness', text: 'One.' }] }),
        'Lantern City',
        [],
        [],
        slots,
      ),
    ).toThrow('exactly 2');
    expect(() =>
      parseHomeCheckInResponse(
        JSON.stringify({
          ...base,
          suggestions: [
            { id: 'slot_fitness', text: 'Same.' },
            { id: 'slot_smarts', text: 'same.' },
          ],
        }),
        'Lantern City',
        [],
        [],
        slots,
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
        [],
        slots,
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
        [],
        slots,
      ),
    ).toThrow('at most one message per contact');
    const long = parseHomeCheckInResponse(
      JSON.stringify({
        suggestions: [
          { id: 'slot_fitness', text: 'S'.repeat(HOME_SUGGESTION_MAX + 20) },
          { id: 'slot_smarts', text: 'Two.' },
        ],
        incomingMessages: [{ contactId: 'maya_chen', text: 'T'.repeat(300) }],
      }),
      'Lantern City',
      ['maya_chen'],
      [],
      slots,
    );
    expect(long.suggestions[0]!.label).toHaveLength(HOME_SUGGESTION_MAX);
    expect(long.incomingMessages[0]!.text).toHaveLength(220);
  });

  it('builds stat slots, overrides with calendar events, caps cast at 3, and limits fallback to 1', () => {
    const save = makeSave();
    // With only 2 cast members (floating), at most 2 distinct populated places exist,
    // plus at most 1 explore fallback -> fewer than 4 total cards.
    const slots = buildHomeSuggestionSlots(save, 'Lantern City');
    const exploreSlots = slots.filter((slot) => slot.kind === 'explore');
    expect(exploreSlots.length).toBeLessThanOrEqual(1);
    if (exploreSlots.length === 1) {
      expect(exploreSlots[0]!.id).toBe(HOME_EXPLORE_FALLBACK_ID);
    }
    const statPlaces = slots.filter((slot) => slot.kind === 'stat').map((slot) => slot.placeId);
    expect(new Set(statPlaces).size).toBe(statPlaces.length);
    for (const slot of slots) {
      if (slot.kind === 'stat') {
        expect(slot.presentCastIds?.length ?? 0).toBeGreaterThanOrEqual(1);
        expect(slot.presentCastIds?.length ?? 0).toBeLessThanOrEqual(HOME_RECOMMENDATION_CAST_CAP);
      }
    }

    // Calendar override replaces random stat slots.
    const withCal: GameSave = {
      ...save,
      snapshot: {
        ...save.snapshot,
        protagonist: {
          ...save.snapshot.protagonist,
          calendar: [
            {
              id: 'ev1',
              kind: 'once',
              date: save.snapshot.startDate,
              time: 'morning',
              title: 'Dentist',
              detail: 'Checkup',
              locationId: null,
              newLocation: false,
              attendees: ['protagonist'],
              summary: '',
            },
            {
              id: 'ev2',
              kind: 'once',
              date: save.snapshot.startDate,
              time: 'morning',
              title: 'Coffee chat',
              detail: '',
              locationId: 'granite_and_pour',
              newLocation: false,
              attendees: ['protagonist', 'maya_chen'],
              summary: '',
            },
          ],
        },
      },
    };
    const calSlots = buildHomeSuggestionSlots(withCal, 'Lantern City');
    expect(calSlots.filter((slot) => slot.kind === 'calendar')).toHaveLength(2);
    expect(calSlots.filter((slot) => slot.kind === 'stat').length).toBeLessThanOrEqual(2);
  });

  it('excludes private places (including character homes) from stat recommendations', () => {
    const save = makeSave();
    save.snapshot.city.places.push({
      id: 'home_maya_chen',
      name: "Maya's Flat",
      icon: 'home',
      color: '#e0a066',
      summary: 'A small upstairs flat.',
      description: 'Warm and cluttered.',
      images: [],
      minorCharacters: [],
      backdrop: 'apartment',
      access: 'private',
      discovered: false,
    });
    // Pin Maya to her private home on morning day 1.
    const slot = save.snapshot.cast.maya_chen!.schedule!;
    for (const day of Object.values(slot)) {
      day.morning = { location: 'home_maya_chen' };
    }
    const recs = buildHomeSuggestionSlots(save, 'Lantern City');
    expect(recs.some((item) => item.placeId === 'home_maya_chen')).toBe(false);
  });

  it('ignores legacy string[] homeSuggestions so a fresh check-in triggers', () => {
    const save = makeSave();
    const legacy: GameSave = {
      ...save,
      homeSuggestions: ['Old string 1', 'Old string 2', 'Old string 3', 'Old string 4'],
      homeSuggestionsClock: { day: save.clock.day, slot: save.clock.slot },
    };
    expect(currentHomeSuggestions(legacy)).toEqual([]);
  });

  it('requests the check-in and applies suggestions + incoming messages to the save', async () => {
    const save = makeSave();
    const prompt = buildHomeCheckInPrompt(save, { cityName: 'Lantern City' });
    const llmSlots = prompt.suggestionSlots.filter((slot) => slot.kind !== 'explore');
    const raw = JSON.stringify({
      suggestions: llmSlots.map((slot, index) => ({
        id: slot.id,
        text: `Activity ${index + 1} at ${slot.placeName ?? 'town'}.`,
      })),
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
    expect(result.response.suggestions).toHaveLength(prompt.suggestionSlots.length);
    const explore = result.response.suggestions.find((s) => s.kind === 'explore');
    if (explore) expect(explore.label).toBe(HOME_EXPLORE_FALLBACK_LABEL);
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
