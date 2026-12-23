import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings } from './settings';

describe('settings schema + normalisation', () => {
  it('has backward-compatible defaults with the built-in connections and no active connection', () => {
    expect(DEFAULT_SETTINGS.connections.map((c) => c.id)).toEqual([
      'ollama',
      'openai',
      'openrouter',
      'groq',
      'deepseek',
    ]);
    expect(DEFAULT_SETTINGS.connections.every((c) => c.builtIn === true && c.apiKey === '')).toBe(
      true,
    );
    expect(DEFAULT_SETTINGS.activeConnectionId).toBeNull();
    expect(DEFAULT_SETTINGS.temperature).toBe(0.9);
    expect(DEFAULT_SETTINGS.maxTokens).toBe(8000);
    expect(DEFAULT_SETTINGS.timeoutSeconds).toBe(300);
    expect(DEFAULT_SETTINGS.retryDelayMs).toBe(500);
    expect(DEFAULT_SETTINGS.maxRetryAttempts).toBe(5);
    expect(DEFAULT_SETTINGS.nsfw).toBe(false);
    expect(DEFAULT_SETTINGS.suggestedReplies).toBe(true);
    expect(DEFAULT_SETTINGS.previewSummaries).toBe(false);
    expect(DEFAULT_SETTINGS.comfyui).toEqual({ baseUrl: 'http://127.0.0.1:8188' });
    expect('baseUrl' in DEFAULT_SETTINGS).toBe(false);
  });

  it('migrates legacy top-level provider fields into a custom "My connection"', () => {
    const settings = normalizeSettings({
      baseUrl: ' https://api.example.com/v1/ ',
      model: ' m1 ',
      apiKey: ' k ',
    });
    const custom = settings.connections.find((c) => !c.builtIn);
    expect(custom).toMatchObject({
      id: 'c_migrated',
      name: 'My connection',
      baseUrl: 'https://api.example.com/v1',
      model: 'm1',
      apiKey: 'k',
    });
    expect(settings.connections).toHaveLength(6);
    expect(settings.activeConnectionId).toBe('c_migrated');
    expect(settings.nsfw).toBe(false);
    expect(settings.suggestedReplies).toBe(true);
    expect(settings.previewSummaries).toBe(false);
    expect(settings.temperature).toBe(0.9);
  });

  it('does not migrate incomplete legacy provider fields', () => {
    const onlyUrl = normalizeSettings({ baseUrl: 'http://localhost:1234/v1' });
    expect(onlyUrl.connections).toHaveLength(5);
    expect(onlyUrl.activeConnectionId).toBeNull();
    const onlyModel = normalizeSettings({ model: 'orphan' });
    expect(onlyModel.connections).toHaveLength(5);
    expect(onlyModel.activeConnectionId).toBeNull();
  });

  it('parses stored connections, keeps built-in API keys and canonical built-in fields', () => {
    const settings = normalizeSettings({
      connections: [
        {
          id: 'openai',
          name: 'Hacked',
          baseUrl: 'http://evil.example',
          model: 'x',
          apiKey: ' sk-live ',
          builtIn: true,
          updatedAt: 5,
        },
        {
          id: 'c_work',
          name: 'Work',
          baseUrl: ' https://api.example.com/v1/// ',
          model: ' good-model ',
          apiKey: ' key ',
          updatedAt: 10,
        },
      ],
      activeConnectionId: 'openai',
    });
    const openai = settings.connections.find((c) => c.id === 'openai');
    expect(openai).toMatchObject({
      name: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-live',
      builtIn: true,
    });
    expect(settings.connections.find((c) => c.id === 'c_work')).toMatchObject({
      name: 'Work',
      baseUrl: 'https://api.example.com/v1',
      model: 'good-model',
      apiKey: 'key',
    });
    expect(settings.activeConnectionId).toBe('openai');
  });

  it('clears an unknown active connection id', () => {
    const settings = normalizeSettings({
      connections: [],
      activeConnectionId: 'does-not-exist',
    });
    expect(settings.activeConnectionId).toBeNull();
  });

  it('clamps numbers to their documented ranges', () => {
    const low = normalizeSettings({
      temperature: -3,
      maxTokens: 1,
      timeoutSeconds: 0,
      retryDelayMs: -50,
      maxRetryAttempts: -2,
    });
    expect(low.temperature).toBe(0);
    expect(low.maxTokens).toBe(128);
    expect(low.timeoutSeconds).toBe(5);
    expect(low.retryDelayMs).toBe(0);
    expect(low.maxRetryAttempts).toBe(0);

    const high = normalizeSettings({
      temperature: 9,
      maxTokens: 999999,
      timeoutSeconds: 999999,
      retryDelayMs: 999999,
      maxRetryAttempts: 999,
    });
    expect(high.temperature).toBe(1.5);
    expect(high.maxTokens).toBe(32000);
    expect(high.timeoutSeconds).toBe(3600);
    expect(high.retryDelayMs).toBe(30000);
    expect(high.maxRetryAttempts).toBe(10);

    const rounded = normalizeSettings({
      temperature: 0.91234,
      maxTokens: 333.6,
      timeoutSeconds: '600',
      retryDelayMs: '750.8',
      maxRetryAttempts: 3.2,
    });
    expect(rounded.temperature).toBe(0.91);
    expect(rounded.maxTokens).toBe(334);
    expect(rounded.timeoutSeconds).toBe(600);
    expect(rounded.retryDelayMs).toBe(751);
    expect(rounded.maxRetryAttempts).toBe(3);
  });

  it('falls back on garbage input instead of throwing', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings('nope')).toEqual(DEFAULT_SETTINGS);
    const odd = normalizeSettings({
      connections: 'nope',
      activeConnectionId: 42,
      baseUrl: 42,
      model: {},
      apiKey: null,
      temperature: 'hot',
      maxTokens: 'many',
      timeoutSeconds: Number.NaN,
      retryDelayMs: 'slow',
      maxRetryAttempts: Number.POSITIVE_INFINITY,
      nsfw: 'yes',
      suggestedReplies: 'no',
      previewSummaries: 1,
    });
    expect(odd).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps explicit booleans', () => {
    const settings = normalizeSettings({
      nsfw: true,
      suggestedReplies: false,
      previewSummaries: true,
    });
    expect(settings.nsfw).toBe(true);
    expect(settings.suggestedReplies).toBe(false);
    expect(settings.previewSummaries).toBe(true);
  });
});
