import { afterEach, describe, expect, it, vi } from 'vitest';
import { platform } from '@/platform';
import { normalizeSettings } from '@/schemas';
import type { EngineConnection } from '@/engine/connections';
import {
  MINOR_CHARACTERS_REQUEST_MAX,
  generateMinorCharactersForPlace,
  minorCharactersMessages,
  minorCharactersSystemPrompt,
  parseGeneratedMinorCharacters,
} from './minorGeneration';

const CONNECTION: EngineConnection = {
  id: 'test',
  name: 'Test provider',
  baseUrl: 'https://api.test/v1',
  model: 'test-model',
  apiKey: 'sk-test',
  updatedAt: 1,
};

function reply(content: string) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('gameplay minor-character generation', () => {
  it('builds a place-bound prompt with summary guidance, existing names and the city tag rule', () => {
    const prompt = minorCharactersSystemPrompt();
    expect(prompt).toContain('appearance');
    expect(prompt).toContain('relationship to that place');
    expect(prompt).toContain('personality');
    expect(prompt).toContain('{{city}}');
    expect(prompt).toContain('"minorCharacters"');

    const messages = minorCharactersMessages({
      cityName: 'Harbor City',
      place: {
        name: 'The Corner Café',
        summary: 'A neighbourhood café.',
        description: 'Warm and busy in the morning.',
        minorCharacters: [{ name: 'Old Regular' }],
      },
      majorCastNames: ['Maya Chen', '  ', 'Wren'],
      scene: 'The player asks who roasted the beans.',
      tone: 'Warm slice-of-life.',
      count: 2,
    });
    const system = messages.find((message) => message.role === 'system')!;
    const user = JSON.parse(messages.find((message) => message.role === 'user')!.content) as {
      count: number;
      place: { name: string; existingMinorCharacters: string[] };
      majorCastNames: string[];
      scene: string;
      tone: string;
    };
    expect(system.content).toBe(prompt);
    expect(user.count).toBe(2);
    expect(user.place.name).toBe('The Corner Café');
    expect(user.place.existingMinorCharacters).toEqual(['Old Regular']);
    expect(user.majorCastNames).toEqual(['Maya Chen', 'Wren']);
    expect(user.scene).toBe('The player asks who roasted the beans.');
    expect(user.tone).toBe('Warm slice-of-life.');
    // The literal city name never appears in the prompt payload.
    expect(JSON.stringify(messages)).not.toContain('Harbor City');
  });

  it('parses entries, tags city names, clamps text, and rejects unusable replies', () => {
    const parsed = parseGeneratedMinorCharacters(
      JSON.stringify({
        minorCharacters: [
          {
            name: 'Mira',
            summary:
              '  A flour-dusted baker in her fifties at home in Harbor City, quick with a joke and quicker with a free roll.  ',
          },
        ],
      }),
      {
        cityName: 'Harbor City',
        existingNames: ['Old Regular'],
        takenIds: ['mc_mira'],
        count: 1,
      },
    );
    expect(parsed).toEqual([
      {
        id: 'mc_mira_2',
        name: 'Mira',
        summary:
          'A flour-dusted baker in her fifties at home in {{city}}, quick with a joke and quicker with a free roll.',
      },
    ]);

    expect(() => parseGeneratedMinorCharacters('not json')).toThrow(
      'did not contain a JSON object',
    );
    expect(() => parseGeneratedMinorCharacters('{"minorCharacters": [}')).toThrow('not valid JSON');
    expect(() => parseGeneratedMinorCharacters('[]')).toThrow('must be a JSON object');
    expect(() => parseGeneratedMinorCharacters('{}')).toThrow('"minorCharacters" array');
    expect(() => parseGeneratedMinorCharacters('{"minorCharacters": []}')).toThrow(
      'at least one minor character',
    );
    expect(() =>
      parseGeneratedMinorCharacters(
        JSON.stringify({
          minorCharacters: [
            { name: 'A', summary: 'One.' },
            { name: 'B', summary: 'Two.' },
          ],
        }),
        { count: 1 },
      ),
    ).toThrow('at most 1 minor character');
    expect(() =>
      parseGeneratedMinorCharacters(
        JSON.stringify({ minorCharacters: [{ name: 'Old Regular', summary: 'x' }] }),
        {
          existingNames: [' old regular '],
        },
      ),
    ).toThrow('reuses an existing name');
    expect(() =>
      parseGeneratedMinorCharacters(
        JSON.stringify({ minorCharacters: [{ name: 'Mira', summary: ' ' }] }),
      ),
    ).toThrow('summary must be a non-empty string');
    expect(() =>
      parseGeneratedMinorCharacters(
        JSON.stringify({ minorCharacters: [{ name: '', summary: 'x' }] }),
      ),
    ).toThrow('name must be a non-empty string');
  });

  it('clamps the requested count and returns new entries with unique ids during gameplay', async () => {
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async (req) => {
      const body = JSON.parse(req.body ?? '{}') as {
        messages?: { role: string; content: string }[];
      };
      const user = JSON.parse(
        body.messages?.find((message) => message.role === 'user')?.content ?? '{}',
      ) as { count: number };
      return reply(
        JSON.stringify({
          minorCharacters: Array.from({ length: user.count }, (_, index) => ({
            name: `Mira ${index + 1}`,
            summary: `A warm face at the counter in Harbor City, always ready with a story (${index + 1}).`,
          })),
        }),
      );
    });

    const result = await generateMinorCharactersForPlace(
      CONNECTION,
      normalizeSettings({}),
      {
        cityName: 'Harbor City',
        place: {
          name: 'The Corner Café',
          summary: 'A neighbourhood café.',
          description: 'Warm and busy in the morning.',
          minorCharacters: [{ id: 'mc_old_regular', name: 'Old Regular' }],
        },
        majorCastNames: ['Maya Chen'],
        count: MINOR_CHARACTERS_REQUEST_MAX + 10,
        scene: 'A new face is needed behind the counter.',
        takenIds: ['mc_old_regular'],
      },
      new AbortController().signal,
    );

    expect(requestSpy).toHaveBeenCalledTimes(1);
    const requestBody = JSON.parse(requestSpy.mock.calls[0]![0].body ?? '{}') as {
      messages: { content: string }[];
    };
    const sent = JSON.parse(requestBody.messages[1]!.content) as { count: number };
    expect(sent.count).toBe(MINOR_CHARACTERS_REQUEST_MAX);
    expect(result).toHaveLength(MINOR_CHARACTERS_REQUEST_MAX);
    expect(result.map((minor) => minor.id)).toEqual(['mc_mira_1', 'mc_mira_2', 'mc_mira_3']);
    expect(result[0]!.summary).toContain('{{city}}');
    expect(result[0]!.summary).not.toContain('Harbor City');

    // Existing ids and names are respected by the parser. Both the first call
    // and the repair retry return the conflicting name, so the request rejects.
    requestSpy.mockImplementation(async () =>
      reply(
        JSON.stringify({
          minorCharacters: [{ name: 'Old Regular', summary: 'Duplicate name should fail.' }],
        }),
      ),
    );
    await expect(
      generateMinorCharactersForPlace(
        CONNECTION,
        normalizeSettings({}),
        {
          place: {
            name: 'The Corner Café',
            minorCharacters: [{ name: 'Old Regular' }],
          },
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow('reuses an existing name');
  });
});
