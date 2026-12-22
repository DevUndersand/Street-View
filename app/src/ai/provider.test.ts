import { describe, expect, it, vi } from 'vitest';
import { platform, type HttpClient, type HttpRequest, type HttpResponse } from '@/platform';
import {
  ProviderError,
  chatCompletion,
  chatCompletionsUrl,
  extractModelIds,
  listProviderModels,
  modelsUrl,
  testConnection,
  type ChatRequest,
} from './provider';

function jsonResponse(body: unknown, status = 200): HttpResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

function textResponse(body: string, status = 200): HttpResponse {
  return { ok: status >= 200 && status < 300, status, text: async () => body };
}

function mockHttp(handler: (req: HttpRequest) => Promise<HttpResponse>) {
  const request = vi.fn(handler);
  const http: HttpClient = { request };
  return { http, request };
}

const BASE_REQUEST: ChatRequest = {
  messages: [{ role: 'user', content: 'Hello' }],
  temperature: 0.9,
  maxTokens: 8000,
  timeoutSeconds: 30,
};

describe('chatCompletionsUrl', () => {
  it('appends /chat/completions and tolerates trailing slashes', () => {
    expect(chatCompletionsUrl('http://localhost:11434/v1')).toBe(
      'http://localhost:11434/v1/chat/completions',
    );
    expect(chatCompletionsUrl(' https://api.example.com/v1/// ')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
  });
});

describe('modelsUrl and extractModelIds', () => {
  it('builds the models URL and tolerates trailing slashes', () => {
    expect(modelsUrl('http://localhost:11434/v1')).toBe('http://localhost:11434/v1/models');
    expect(modelsUrl(' https://api.example.com/v1/// ')).toBe('https://api.example.com/v1/models');
  });

  it('extracts model ids from OpenAI/Ollama/array replies, deduplicating and sorting', () => {
    expect(
      extractModelIds({
        object: 'list',
        data: [{ id: 'gpt-4.1' }, { id: ' gpt-4.1-mini ' }, { id: '' }, { something: 'ignored' }],
      }),
    ).toEqual(['gpt-4.1', 'gpt-4.1-mini']);
    expect(extractModelIds({ models: [{ name: 'llama3.2:latest' }, 'mistral'] })).toEqual([
      'llama3.2:latest',
      'mistral',
    ]);
    expect(extractModelIds(['b', 'a', 'b'])).toEqual(['a', 'b']);
    expect(
      extractModelIds({ data: [{ id: 'model-b' }, { id: 'model-a' }, { id: 'model-b' }] }),
    ).toEqual(['model-a', 'model-b']);
    expect(extractModelIds({ nope: [] })).toEqual([]);
    expect(extractModelIds(null)).toEqual([]);
  });
});

describe('listProviderModels', () => {
  it('GETs /models with bearer auth and returns sorted model ids', async () => {
    const { http, request } = mockHttp(async () =>
      jsonResponse({
        object: 'list',
        data: [{ id: 'model-b' }, { id: 'model-a' }, { id: 'model-a' }],
      }),
    );

    const models = await listProviderModels(
      http,
      { baseUrl: 'https://api.example.com/v1/', model: '', apiKey: ' sk-test ' },
      { timeoutSeconds: 20 },
    );

    expect(models).toEqual(['model-a', 'model-b']);
    expect(request).toHaveBeenCalledTimes(1);
    const sent = request.mock.calls[0]![0];
    expect(sent.url).toBe('https://api.example.com/v1/models');
    expect(sent.method).toBe('GET');
    expect(sent.headers).toEqual({ Authorization: 'Bearer sk-test' });
    expect(sent.body).toBeUndefined();
  });

  it('omits Authorization when no API key is set and supports Ollama-style models arrays', async () => {
    const { http, request } = mockHttp(async () =>
      jsonResponse({ models: [{ name: 'llama3.2:latest' }, { name: 'qwen2.5:7b' }] }),
    );
    const models = await listProviderModels(
      http,
      { baseUrl: 'http://localhost:11434/v1', model: '' },
      { timeoutSeconds: 20 },
    );
    expect(models).toEqual(['llama3.2:latest', 'qwen2.5:7b']);
    expect(request.mock.calls[0]![0].headers).toEqual({});
  });

  it('retries HTTP 429 responses when loading models', async () => {
    let calls = 0;
    const { http, request } = mockHttp(async () => {
      calls += 1;
      if (calls === 1) return jsonResponse({ error: { message: 'Slow down' } }, 429);
      return jsonResponse({ data: [{ id: 'model-a' }] });
    });
    const models = await listProviderModels(
      http,
      { baseUrl: 'https://api.example.com/v1', model: '', apiKey: 'k' },
      { timeoutSeconds: 20, retryDelayMs: 0, maxRetryAttempts: 1 },
    );
    expect(models).toEqual(['model-a']);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('fails fast with an empty Base URL without calling out', async () => {
    const { http, request } = mockHttp(async () => jsonResponse({ data: [] }));
    await expect(
      listProviderModels(http, { baseUrl: '  ', model: '' }, { timeoutSeconds: 20 }),
    ).rejects.toMatchObject({ code: 'NO_PROVIDER' });
    expect(request).not.toHaveBeenCalled();
  });

  it('reports HTTP errors with the provider detail', async () => {
    const { http } = mockHttp(async () =>
      jsonResponse({ error: { message: 'Invalid API key' } }, 401),
    );
    await expect(
      listProviderModels(
        http,
        { baseUrl: 'https://api.example.com/v1', model: '', apiKey: 'bad' },
        { timeoutSeconds: 20 },
      ),
    ).rejects.toMatchObject({
      code: 'HTTP_STATUS',
      status: 401,
      message: 'Provider error (401): Invalid API key',
    });
  });

  it('reports non-JSON and empty model lists', async () => {
    const html = mockHttp(async () => textResponse('<html>not json</html>'));
    await expect(
      listProviderModels(html.http, { baseUrl: 'http://x', model: '' }, { timeoutSeconds: 20 }),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });

    const empty = mockHttp(async () => jsonResponse({ data: [] }));
    const error = await listProviderModels(
      empty.http,
      { baseUrl: 'http://x', model: '' },
      { timeoutSeconds: 20 },
    ).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'EMPTY_REPLY' });
    expect((error as Error).message).toMatch(/returned no models/i);
  });

  it('reports network failures, timeouts and cancellation', async () => {
    const network = mockHttp(async () => {
      throw new Error('Failed to fetch');
    });
    const netError = await listProviderModels(
      network.http,
      { baseUrl: 'http://localhost:11434/v1', model: '' },
      { timeoutSeconds: 20 },
    ).catch((e: unknown) => e);
    expect(netError).toMatchObject({ code: 'NETWORK', detail: 'Failed to fetch' });
    expect((netError as Error).message).toContain('http://localhost:11434/v1');

    const slow = mockHttp(
      (req) =>
        new Promise((_, reject) => {
          req.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const timeoutError = await listProviderModels(
      slow.http,
      { baseUrl: 'http://x', model: '' },
      { timeoutSeconds: 0.02 },
    ).catch((e: unknown) => e);
    expect(timeoutError).toMatchObject({ code: 'TIMEOUT' });
    expect((timeoutError as Error).message).toContain('0.02 seconds');
    expect((timeoutError as Error).message).toContain('loading models');

    const controller = new AbortController();
    controller.abort();
    await expect(
      listProviderModels(
        slow.http,
        { baseUrl: 'http://x', model: '' },
        { timeoutSeconds: 20, signal: controller.signal },
      ),
    ).rejects.toMatchObject({ code: 'ABORTED' });
  });
});

describe('chatCompletion', () => {
  it('sends an OpenAI-compatible request and returns the trimmed reply', async () => {
    const { http, request } = mockHttp(async () =>
      jsonResponse({ choices: [{ message: { content: '  Hello there.  ' } }] }),
    );

    const reply = await chatCompletion(
      http,
      { baseUrl: 'https://api.example.com/v1/', model: 'test-model', apiKey: ' sk-test ' },
      BASE_REQUEST,
    );

    expect(reply).toBe('Hello there.');
    expect(request).toHaveBeenCalledTimes(1);
    const sent = request.mock.calls[0]![0];
    expect(sent.url).toBe('https://api.example.com/v1/chat/completions');
    expect(sent.method).toBe('POST');
    expect(sent.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer sk-test',
    });
    expect(JSON.parse(sent.body ?? '')).toEqual({
      model: 'test-model',
      messages: [{ role: 'user', content: 'Hello' }],
      temperature: 0.9,
      max_tokens: 8000,
      stream: false,
    });
  });

  it('records successful calls as structured debug-log entries without auth details', async () => {
    const recordSpy = vi.spyOn(platform.debugLog, 'record').mockResolvedValue();
    try {
      const { http } = mockHttp(async () =>
        jsonResponse({ choices: [{ message: { content: '  Hello there.  ' } }] }),
      );
      await chatCompletion(
        http,
        { baseUrl: 'https://api.example.com/v1/', model: 'test-model', apiKey: 'sk-secret' },
        BASE_REQUEST,
      );
      expect(recordSpy).toHaveBeenCalledTimes(1);
      const entry = recordSpy.mock.calls[0]![0];
      expect(entry).toMatchObject({
        providerUrl: 'https://api.example.com/v1',
        ok: true,
        status: 200,
        request: {
          model: 'test-model',
          messages: [{ role: 'user', content: 'Hello' }],
          temperature: 0.9,
          max_tokens: 8000,
          stream: false,
        },
        response: { choices: [{ message: { content: '  Hello there.  ' } }] },
      });
      expect(typeof entry.timestamp).toBe('string');
      expect(typeof entry.durationMs).toBe('number');
      expect(JSON.stringify(entry)).not.toContain('sk-secret');
      expect(JSON.stringify(entry)).not.toContain('Authorization');
    } finally {
      recordSpy.mockRestore();
    }
  });

  it('records failed LLM requests with status, response and error details', async () => {
    const recordSpy = vi.spyOn(platform.debugLog, 'record').mockResolvedValue();
    try {
      const { http } = mockHttp(async () =>
        jsonResponse({ error: { message: 'Incorrect API key provided' } }, 401),
      );
      await expect(
        chatCompletion(http, { baseUrl: 'https://api.example.com/v1', model: 'm' }, BASE_REQUEST),
      ).rejects.toMatchObject({ code: 'HTTP_STATUS' });
      expect(recordSpy).toHaveBeenCalledTimes(1);
      expect(recordSpy.mock.calls[0]![0]).toMatchObject({
        providerUrl: 'https://api.example.com/v1',
        ok: false,
        status: 401,
        error: 'Provider error (401): Incorrect API key provided',
        response: { error: { message: 'Incorrect API key provided' } },
      });
    } finally {
      recordSpy.mockRestore();
    }
  });

  it('records network failures without a response body', async () => {
    const recordSpy = vi.spyOn(platform.debugLog, 'record').mockResolvedValue();
    try {
      const { http } = mockHttp(async () => {
        throw new Error('Failed to fetch');
      });
      await expect(
        chatCompletion(http, { baseUrl: 'http://localhost:11434/v1/', model: 'm' }, BASE_REQUEST),
      ).rejects.toMatchObject({ code: 'NETWORK' });
      expect(recordSpy).toHaveBeenCalledTimes(1);
      const entry = recordSpy.mock.calls[0]![0];
      expect(entry).toMatchObject({
        providerUrl: 'http://localhost:11434/v1',
        ok: false,
        request: { model: 'm' },
      });
      expect(entry.error).toContain('Could not reach the provider at http://localhost:11434/v1');
      expect(entry.error).toContain('Failed to fetch');
      expect(entry).not.toHaveProperty('status');
      expect(entry).not.toHaveProperty('response');
    } finally {
      recordSpy.mockRestore();
    }
  });

  it('omits the Authorization header when no API key is configured', async () => {
    const { http, request } = mockHttp(async () =>
      jsonResponse({ choices: [{ message: { content: 'ok' } }] }),
    );
    await chatCompletion(
      http,
      { baseUrl: 'http://localhost:1234/v1', model: 'local' },
      BASE_REQUEST,
    );
    expect(request.mock.calls[0]![0].headers).toEqual({ 'Content-Type': 'application/json' });
  });

  it('joins array-style content parts', async () => {
    const { http } = mockHttp(async () =>
      jsonResponse({
        choices: [
          {
            message: {
              content: [
                { type: 'text', text: 'Part one ' },
                { type: 'text', text: 'part two' },
              ],
            },
          },
        ],
      }),
    );
    const reply = await chatCompletion(
      http,
      { baseUrl: 'http://localhost:1234/v1', model: 'local' },
      BASE_REQUEST,
    );
    expect(reply).toBe('Part one part two');
  });

  it('fails fast without calling out when no provider is configured', async () => {
    const { http, request } = mockHttp(async () => jsonResponse({}));
    await expect(
      chatCompletion(http, { baseUrl: '  ', model: 'm' }, BASE_REQUEST),
    ).rejects.toMatchObject({ code: 'NO_PROVIDER' });
    await expect(
      chatCompletion(http, { baseUrl: 'http://x', model: '' }, BASE_REQUEST),
    ).rejects.toMatchObject({ code: 'NO_PROVIDER' });
    expect(request).not.toHaveBeenCalled();
  });

  it('reports HTTP errors with the provider detail', async () => {
    const { http } = mockHttp(async () =>
      jsonResponse({ error: { message: 'Incorrect API key provided' } }, 401),
    );
    const error = await chatCompletion(
      http,
      { baseUrl: 'https://api.example.com/v1', model: 'm' },
      BASE_REQUEST,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({
      code: 'HTTP_STATUS',
      status: 401,
      message: 'Provider error (401): Incorrect API key provided',
    });
  });

  it('falls back to raw text for non-JSON HTTP error bodies', async () => {
    const { http } = mockHttp(async () => textResponse('Bad gateway', 502));
    await expect(
      chatCompletion(http, { baseUrl: 'http://x', model: 'm' }, BASE_REQUEST),
    ).rejects.toMatchObject({ code: 'HTTP_STATUS', message: 'Provider error (502): Bad gateway' });
  });

  it('retries HTTP 429 responses up to maxRetryAttempts with the configured delay', async () => {
    let calls = 0;
    const { http, request } = mockHttp(async () => {
      calls += 1;
      if (calls < 3) {
        return jsonResponse({ error: { message: 'Rate limit reached' } }, 429);
      }
      return jsonResponse({ choices: [{ message: { content: 'Recovered.' } }] });
    });
    const started = Date.now();
    const reply = await chatCompletion(
      http,
      { baseUrl: 'http://x', model: 'm' },
      { ...BASE_REQUEST, retryDelayMs: 20, maxRetryAttempts: 2 },
    );
    expect(reply).toBe('Recovered.');
    expect(request).toHaveBeenCalledTimes(3);
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
  });

  it('stops retrying HTTP 429 responses after maxRetryAttempts', async () => {
    const { http, request } = mockHttp(async () =>
      jsonResponse({ error: { message: 'Rate limit reached' } }, 429),
    );
    await expect(
      chatCompletion(
        http,
        { baseUrl: 'http://x', model: 'm' },
        { ...BASE_REQUEST, retryDelayMs: 0, maxRetryAttempts: 1 },
      ),
    ).rejects.toMatchObject({
      code: 'HTTP_STATUS',
      status: 429,
      message: 'Provider error (429): Rate limit reached',
    });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not retry non-429 HTTP errors', async () => {
    const { http, request } = mockHttp(async () =>
      jsonResponse({ error: { message: 'Server error' } }, 500),
    );
    await expect(
      chatCompletion(
        http,
        { baseUrl: 'http://x', model: 'm' },
        { ...BASE_REQUEST, retryDelayMs: 0, maxRetryAttempts: 5 },
      ),
    ).rejects.toMatchObject({ code: 'HTTP_STATUS', status: 500 });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('reports invalid responses (non-JSON or missing choices)', async () => {
    const badJson = mockHttp(async () => textResponse('<html>not json</html>'));
    await expect(
      chatCompletion(badJson.http, { baseUrl: 'http://x', model: 'm' }, BASE_REQUEST),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });

    const wrongShape = mockHttp(async () => jsonResponse({ result: 'hi' }));
    await expect(
      chatCompletion(wrongShape.http, { baseUrl: 'http://x', model: 'm' }, BASE_REQUEST),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('reports empty replies with the reasoning-model hint', async () => {
    const { http } = mockHttp(async () =>
      jsonResponse({
        choices: [{ message: { content: '   \n ', reasoning_content: 'thinking…' } }],
      }),
    );
    const error = await chatCompletion(
      http,
      { baseUrl: 'http://x', model: 'm' },
      BASE_REQUEST,
    ).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'EMPTY_REPLY' });
    expect((error as Error).message).toMatch(/Max tokens/);
  });

  it('reports network failures with the base URL and detail', async () => {
    const { http } = mockHttp(async () => {
      throw new Error('Failed to fetch');
    });
    const error = await chatCompletion(
      http,
      { baseUrl: 'http://localhost:11434/v1/', model: 'm' },
      BASE_REQUEST,
    ).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'NETWORK', detail: 'Failed to fetch' });
    expect((error as Error).message).toContain('http://localhost:11434/v1');
  });

  it('times out after the configured number of seconds and names the setting', async () => {
    const { http } = mockHttp(
      (req) =>
        new Promise((_, reject) => {
          req.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const error = await chatCompletion(
      http,
      { baseUrl: 'http://x', model: 'm' },
      { ...BASE_REQUEST, timeoutSeconds: 0.02 },
    ).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'TIMEOUT' });
    expect((error as Error).message).toContain('0.02 seconds');
    expect((error as Error).message).toContain('Model timeout');
  });

  it('reports cancellation when the caller aborts', async () => {
    const controller = new AbortController();
    controller.abort();
    const { http } = mockHttp(async (req) => {
      if (req.signal?.aborted) throw new Error('aborted');
      return jsonResponse({ choices: [{ message: { content: 'late' } }] });
    });
    await expect(
      chatCompletion(
        http,
        { baseUrl: 'http://x', model: 'm' },
        { ...BASE_REQUEST, signal: controller.signal },
      ),
    ).rejects.toMatchObject({ code: 'ABORTED' });
  });
});

describe('testConnection', () => {
  it('sends a minimal prompt and returns the reply with elapsed time', async () => {
    const { http, request } = mockHttp(async () =>
      jsonResponse({ choices: [{ message: { content: 'OK' } }] }),
    );
    const result = await testConnection(
      http,
      { baseUrl: 'http://localhost:1234/v1', model: 'local-model' },
      { timeoutSeconds: 300, maxTokens: 8000 },
    );
    expect(result.reply).toBe('OK');
    expect(typeof result.ms).toBe('number');
    const body = JSON.parse(request.mock.calls[0]![0].body ?? '');
    expect(body.temperature).toBe(0);
    expect(body.max_tokens).toBe(1024);
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0].role).toBe('user');
    expect(body.messages[0].content).toBe('Reply only with: OK');
  });

  it('keeps the test budget bounded for small max-token settings', async () => {
    const { http, request } = mockHttp(async () =>
      jsonResponse({ choices: [{ message: { content: 'ok' } }] }),
    );
    await testConnection(
      http,
      { baseUrl: 'http://x', model: 'm' },
      { timeoutSeconds: 30, maxTokens: 128 },
    );
    expect(JSON.parse(request.mock.calls[0]![0].body ?? '').max_tokens).toBe(128);
  });
});
