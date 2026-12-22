import { afterEach, describe, expect, it, vi } from 'vitest';
import { platform } from '@/platform';
import type { EngineConnection } from '@/engine/connections';
import { normalizeSettings } from '@/schemas';
import { requestPlace } from './placeRequest';
import { PlaceGenerationError } from './placeGeneration';

const connection: EngineConnection = {
  id: 'c_test',
  name: 'Test',
  baseUrl: 'https://example.test/v1',
  model: 'place-model',
  apiKey: 'key-123',
  updatedAt: 0,
};

const settings = normalizeSettings({ temperature: 0.5, maxTokens: 1200, timeoutSeconds: 30 });

function replies(...contents: string[]) {
  return contents.map((content) => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
  }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('requestPlace', () => {
  it('retries once with the previous reply and a repair note when the first reply is unusable', async () => {
    const generated = {
      name: 'The Glasshouse Rooftop',
      backdrop: 'bar',
      icon: 'drink',
      color: '#b99bd9',
      summary: 'A rooftop bar under a glass roof.',
      description:
        'Up a creaking stairwell above a print shop, string lights sway over mismatched chairs.',
    };
    const requestSpy = vi
      .spyOn(platform.http, 'request')
      .mockResolvedValueOnce(replies('not json at all')[0]!)
      .mockResolvedValueOnce(replies(JSON.stringify({ place: generated }))[0]!);
    const messages = [
      { role: 'system' as const, content: 'system prompt' },
      { role: 'user' as const, content: 'a rooftop bar above a print shop' },
    ];

    const result = await requestPlace(connection, settings, messages, new AbortController().signal);

    expect(result).toEqual(generated);
    expect(requestSpy).toHaveBeenCalledTimes(2);
    expect(requestSpy.mock.calls[0]![0].url).toBe('https://example.test/v1/chat/completions');
    const firstBody = JSON.parse(requestSpy.mock.calls[0]![0].body ?? '{}');
    expect(firstBody.model).toBe('place-model');
    expect(firstBody.messages).toEqual(messages);
    expect(firstBody.max_tokens).toBe(1200);
    expect(firstBody.temperature).toBe(0.5);

    const retryBody = JSON.parse(requestSpy.mock.calls[1]![0].body ?? '{}');
    expect(retryBody.messages).toHaveLength(4);
    expect(retryBody.messages[2]).toMatchObject({ role: 'assistant', content: 'not json at all' });
    expect(retryBody.messages[3].role).toBe('user');
    expect(retryBody.messages[3].content).toContain('That reply was not usable');
    expect(retryBody.messages[3].content).toContain('ONLY the corrected JSON object { "place"');
    expect(retryBody.messages[3].content).toContain('summary up to 200 characters');
    expect(retryBody.messages[3].content).toContain('description up to 1200 characters');
    expect(retryBody.messages[3].content).toContain('Write the city as {{city}}');
    expect(retryBody.messages[3].content).toContain('never "Lantern City"');
  });

  it('rejects when both replies are unusable (no third attempt)', async () => {
    const requestSpy = vi
      .spyOn(platform.http, 'request')
      .mockResolvedValueOnce(replies('still not json')[0]!)
      .mockResolvedValueOnce(replies(JSON.stringify({ place: { name: 'No Summary' } }))[0]!);

    await expect(
      requestPlace(
        connection,
        settings,
        [{ role: 'user', content: 'a kiosk' }],
        new AbortController().signal,
      ),
    ).rejects.toThrow(PlaceGenerationError);
    expect(requestSpy).toHaveBeenCalledTimes(2);
  });
});
