import { describe, expect, it } from 'vitest';
import { LLM_DEBUG_LOG_MAX_REQUESTS, parseLlmResponseForDebug } from './debugLog';
import { isLlmDebugRequestEntry, type LlmDebugRequestEntry } from './debugLogEntry';

function validEntry(): LlmDebugRequestEntry {
  return {
    timestamp: '2026-12-19T10:00:00.000Z',
    durationMs: 42,
    providerUrl: 'https://api.example.com/v1',
    request: {
      model: 'test-model',
      messages: [{ role: 'user', content: 'Hello' }],
      temperature: 0.9,
      max_tokens: 8000,
      stream: false,
    },
    ok: true,
    status: 200,
    response: { choices: [{ message: { content: 'Hi' } }] },
  };
}

describe('LLM debug log helpers', () => {
  it('keeps the rolling window at 20 requests', () => {
    expect(LLM_DEBUG_LOG_MAX_REQUESTS).toBe(20);
  });

  it('parses JSON responses for debug.json and keeps raw text or empty text as strings', () => {
    expect(parseLlmResponseForDebug('{"choices":[]}')).toEqual({ choices: [] });
    expect(parseLlmResponseForDebug('  <html>oops</html>  ')).toBe('<html>oops</html>');
    expect(parseLlmResponseForDebug('   ')).toBe('');
  });

  it('validates structured debug entries from storage or the network', () => {
    expect(isLlmDebugRequestEntry(validEntry())).toBe(true);
    expect(isLlmDebugRequestEntry({ ...validEntry(), status: undefined })).toBe(true);
    expect(isLlmDebugRequestEntry({ ...validEntry(), error: 'Provider error' })).toBe(true);

    expect(isLlmDebugRequestEntry(null)).toBe(false);
    expect(isLlmDebugRequestEntry([])).toBe(false);
    expect(isLlmDebugRequestEntry({ ...validEntry(), timestamp: '' })).toBe(false);
    expect(isLlmDebugRequestEntry({ ...validEntry(), durationMs: Number.NaN })).toBe(false);
    expect(isLlmDebugRequestEntry({ ...validEntry(), ok: 'yes' })).toBe(false);
    expect(isLlmDebugRequestEntry({ ...validEntry(), status: '200' })).toBe(false);
    expect(isLlmDebugRequestEntry({ ...validEntry(), request: { model: 'm' } })).toBe(false);
    expect(
      isLlmDebugRequestEntry({
        ...validEntry(),
        request: { ...validEntry().request, messages: [{ role: 'user', content: 4 }] },
      }),
    ).toBe(false);
  });
});
