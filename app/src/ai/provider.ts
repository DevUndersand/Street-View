/**
 * OpenAI-compatible chat-completions client over PlatformAdapter.http.
 * Only the connection test lives here for now; later milestones reuse
 * `chatCompletion` for every model call.
 */
import type { HttpClient } from '@/platform';
import { PROMPTS } from '@/ai/prompts';
import { parseLlmResponseForDebug, recordLlmDebugRequest } from './debugLog';

export type ProviderErrorCode =
  | 'NO_PROVIDER'
  | 'TIMEOUT'
  | 'ABORTED'
  | 'NETWORK'
  | 'HTTP_STATUS'
  | 'INVALID_RESPONSE'
  | 'EMPTY_REPLY';

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly status?: number;
  readonly detail?: string;

  constructor(
    code: ProviderErrorCode,
    message: string,
    opts: { status?: number; detail?: string } = {},
  ) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
    this.status = opts.status;
    this.detail = opts.detail;
  }
}

export interface ProviderConfig {
  baseUrl: string;
  model: string;
  apiKey?: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  messages: ChatMessage[];
  temperature: number;
  maxTokens: number;
  timeoutSeconds: number;
  /** Delay in milliseconds before retrying an HTTP 429 response. */
  retryDelayMs?: number;
  /** Maximum retries after an HTTP 429 response (0 = no retries). */
  maxRetryAttempts?: number;
  signal?: AbortSignal;
}

/** `{baseUrl}/chat/completions`, tolerating trailing slashes on the base URL. */
export function chatCompletionsUrl(baseUrl: string): string {
  return `${baseUrl.trim().replace(/\/+$/, '')}/chat/completions`;
}

/** `{baseUrl}/models` — the OpenAI-compatible list of available models. */
export function modelsUrl(baseUrl: string): string {
  return `${baseUrl.trim().replace(/\/+$/, '')}/models`;
}

function describeUnknown(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

function truncate(text: string, max: number): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  return collapsed.length > max ? `${collapsed.slice(0, max - 1)}…` : collapsed;
}

/** Pull a short, readable provider error message out of a failed response body. */
function providerErrorDetail(body: string): string {
  if (!body.trim()) return '';
  try {
    const json: unknown = JSON.parse(body);
    if (json && typeof json === 'object') {
      const record = json as Record<string, unknown>;
      const error = record.error;
      if (typeof error === 'string' && error.trim()) return truncate(error, 200);
      if (error && typeof error === 'object') {
        const message = (error as Record<string, unknown>).message;
        if (typeof message === 'string' && message.trim()) return truncate(message, 200);
      }
      if (typeof record.message === 'string' && record.message.trim()) {
        return truncate(record.message, 200);
      }
    }
  } catch {
    /* not JSON — fall back to raw text */
  }
  return truncate(body, 200);
}

/** Extract assistant text from an OpenAI-compatible chat-completions response. */
function extractContent(json: unknown): string | null {
  if (!json || typeof json !== 'object') return null;
  const choices = (json as Record<string, unknown>).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const first = choices[0] as Record<string, unknown> | null;
  if (!first || typeof first !== 'object') return null;

  const message = first.message as Record<string, unknown> | null | undefined;
  if (message && typeof message === 'object') {
    const content = message.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      const parts = content
        .map((part) =>
          part &&
          typeof part === 'object' &&
          typeof (part as Record<string, unknown>).text === 'string'
            ? ((part as Record<string, unknown>).text as string)
            : '',
        )
        .join('');
      return parts;
    }
  }
  if (typeof first.text === 'string') return first.text;
  return null;
}

/**
 * Run one chat completion. Throws ProviderError with a player-facing message and
 * a stable code for every failure mode (timeout, network, HTTP status, empty
 * reply, malformed response, cancellation).
 */
const DEFAULT_RETRY_DELAY_MS = 500;
const DEFAULT_MAX_RETRY_ATTEMPTS = 5;

function normalizeRetryDelay(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_RETRY_DELAY_MS;
  return Math.max(0, Math.trunc(value));
}

function normalizeMaxRetryAttempts(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_MAX_RETRY_ATTEMPTS;
  return Math.max(0, Math.trunc(value));
}

function waitForRetry(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ProviderError('ABORTED', 'The request was cancelled.'));
      return;
    }
    const onAbort = () => {
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(new ProviderError('ABORTED', 'The request was cancelled.'));
    };
    const finish = () => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    };
    const timer = ms > 0 ? setTimeout(finish, ms) : null;
    signal?.addEventListener('abort', onAbort, { once: true });
    if (ms <= 0) finish();
  });
}

export async function chatCompletion(
  http: HttpClient,
  provider: ProviderConfig,
  request: ChatRequest,
): Promise<string> {
  const baseUrl = provider.baseUrl.trim().replace(/\/+$/, '');
  const model = provider.model.trim();
  if (!baseUrl || !model) {
    throw new ProviderError(
      'NO_PROVIDER',
      'No story engine is connected. Open Settings to choose a provider and model.',
    );
  }
  const maxRetryAttempts = normalizeMaxRetryAttempts(request.maxRetryAttempts);
  const retryDelayMs = normalizeRetryDelay(request.retryDelayMs);

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const apiKey = provider.apiKey?.trim();
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const requestPayload = {
    model,
    messages: request.messages,
    temperature: request.temperature,
    max_tokens: request.maxTokens,
    stream: false,
  };
  const body = JSON.stringify(requestPayload);
  const startedAt = Date.now();
  const timestamp = new Date().toISOString();
  const logRequest = (outcome: {
    ok: boolean;
    status?: number;
    response?: unknown;
    error?: string;
  }): void => {
    recordLlmDebugRequest({
      timestamp,
      durationMs: Date.now() - startedAt,
      providerUrl: baseUrl,
      request: requestPayload,
      ...outcome,
    });
  };

  let status = 0;
  let ok = false;
  let rawBody = '';
  for (let attempt = 0; ; attempt += 1) {
    const controller = new AbortController();
    let timedOut = false;
    const timeoutMs = Math.max(1, request.timeoutSeconds) * 1000;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onExternalAbort = () => controller.abort();
    if (request.signal) {
      if (request.signal.aborted) controller.abort();
      else request.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    try {
      const response = await http.request({
        url: chatCompletionsUrl(baseUrl),
        method: 'POST',
        headers,
        body,
        signal: controller.signal,
      });
      status = response.status;
      ok = response.ok;
      rawBody = await response.text();
    } catch (error) {
      if (timedOut) {
        const providerError = new ProviderError(
          'TIMEOUT',
          `The provider did not reply within ${request.timeoutSeconds} seconds. Increase Model timeout in Settings.`,
        );
        logRequest({ ok: false, error: providerError.message });
        throw providerError;
      }
      if (request.signal?.aborted) {
        const providerError = new ProviderError('ABORTED', 'The request was cancelled.');
        logRequest({ ok: false, error: providerError.message });
        throw providerError;
      }
      const providerError = new ProviderError(
        'NETWORK',
        `Could not reach the provider at ${baseUrl}. Check the Base URL and that the service allows browser requests.`,
        { detail: describeUnknown(error) },
      );
      logRequest({
        ok: false,
        error: `${providerError.message}${providerError.detail ? ` (${providerError.detail})` : ''}`,
      });
      throw providerError;
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', onExternalAbort);
    }

    if (!ok) {
      const detail = providerErrorDetail(rawBody);
      const message = `Provider error (${status})${detail ? `: ${detail}` : '.'}`;
      const providerError = new ProviderError('HTTP_STATUS', message, { status, detail });
      logRequest({
        ok: false,
        status,
        response: parseLlmResponseForDebug(rawBody),
        error: message,
      });
      if (status === 429 && attempt < maxRetryAttempts) {
        await waitForRetry(retryDelayMs, request.signal);
        continue;
      }
      throw providerError;
    }
    break;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    const message =
      'The provider replied, but not with JSON. Check that Base URL points to an OpenAI-compatible API.';
    logRequest({
      ok: false,
      status,
      response: parseLlmResponseForDebug(rawBody),
      error: message,
    });
    throw new ProviderError('INVALID_RESPONSE', message);
  }

  const content = extractContent(parsed);
  if (content === null) {
    const message =
      'The provider replied, but not with a chat-completion response. Check that Base URL points to an OpenAI-compatible API.';
    logRequest({ ok: false, status, response: parsed, error: message });
    throw new ProviderError('INVALID_RESPONSE', message);
  }
  if (!content.trim()) {
    const message =
      'The provider returned an empty reply. If this is a reasoning model, raise Max tokens in Settings.';
    logRequest({ ok: false, status, response: parsed, error: message });
    throw new ProviderError('EMPTY_REPLY', message);
  }
  const reply = content.trim();
  logRequest({ ok: true, status, response: parsed });
  return reply;
}

/** Pull model ids out of OpenAI `/models` (`data`), Ollama (`models`) or array replies. */
export function extractModelIds(payload: unknown): string[] {
  let entries: unknown[] = [];
  if (Array.isArray(payload)) {
    entries = payload;
  } else if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    if (Array.isArray(record.data)) entries = record.data;
    else if (Array.isArray(record.models)) entries = record.models;
  }
  const ids = new Set<string>();
  for (const entry of entries) {
    let candidate: unknown = entry;
    if (entry && typeof entry === 'object') {
      const record = entry as Record<string, unknown>;
      candidate = record.id ?? record.name ?? record.model;
    }
    if (typeof candidate !== 'string') continue;
    const id = candidate.trim();
    if (id) ids.add(id);
  }
  return [...ids].sort(
    (a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0),
  );
}

export interface ListModelsOptions {
  timeoutSeconds: number;
  /** Delay in milliseconds before retrying an HTTP 429 response. */
  retryDelayMs?: number;
  /** Maximum retries after an HTTP 429 response (0 = no retries). */
  maxRetryAttempts?: number;
  signal?: AbortSignal;
}

/**
 * Ask an OpenAI-compatible provider which models it offers (`GET /models`)
 * and return the sorted, de-duplicated model ids. Uses the same error
 * taxonomy as chatCompletion (timeout, network, HTTP status, invalid/empty).
 */
export async function listProviderModels(
  http: HttpClient,
  provider: ProviderConfig,
  options: ListModelsOptions,
): Promise<string[]> {
  const baseUrl = provider.baseUrl.trim().replace(/\/+$/, '');
  if (!baseUrl) {
    throw new ProviderError(
      'NO_PROVIDER',
      'Enter a Base URL to load the available models from the provider.',
    );
  }
  if (options.signal?.aborted) {
    throw new ProviderError('ABORTED', 'The request was cancelled.');
  }
  const maxRetryAttempts = normalizeMaxRetryAttempts(options.maxRetryAttempts);
  const retryDelayMs = normalizeRetryDelay(options.retryDelayMs);

  const headers: Record<string, string> = {};
  const apiKey = provider.apiKey?.trim();
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  let status = 0;
  let ok = false;
  let rawBody = '';
  for (let attempt = 0; ; attempt += 1) {
    const controller = new AbortController();
    let timedOut = false;
    const timeoutMs = Math.max(1, options.timeoutSeconds) * 1000;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onExternalAbort = () => controller.abort();
    if (options.signal) {
      if (options.signal.aborted) controller.abort();
      else options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    try {
      const response = await http.request({
        url: modelsUrl(baseUrl),
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      status = response.status;
      ok = response.ok;
      rawBody = await response.text();
    } catch (error) {
      if (timedOut) {
        throw new ProviderError(
          'TIMEOUT',
          `The provider did not reply within ${options.timeoutSeconds} seconds while loading models.`,
        );
      }
      if (options.signal?.aborted) {
        throw new ProviderError('ABORTED', 'The request was cancelled.');
      }
      throw new ProviderError(
        'NETWORK',
        `Could not reach the provider at ${baseUrl}. Check the Base URL and that the service allows browser requests.`,
        { detail: describeUnknown(error) },
      );
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onExternalAbort);
    }

    if (!ok) {
      const detail = providerErrorDetail(rawBody);
      const providerError = new ProviderError(
        'HTTP_STATUS',
        `Provider error (${status})${detail ? `: ${detail}` : '.'}`,
        { status, detail },
      );
      if (status === 429 && attempt < maxRetryAttempts) {
        await waitForRetry(retryDelayMs, options.signal);
        continue;
      }
      throw providerError;
    }
    break;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new ProviderError(
      'INVALID_RESPONSE',
      'The provider\u2019s model list was not JSON. Check that Base URL points to an OpenAI-compatible API.',
    );
  }

  const models = extractModelIds(parsed);
  if (models.length === 0) {
    throw new ProviderError(
      'EMPTY_REPLY',
      'The provider returned no models. Check your API key or Base URL.',
    );
  }
  return models;
}

export interface TestConnectionResult {
  reply: string;
  ms: number;
}

/**
 * Test connection: send a minimal prompt and return the model's reply.
 * Uses the configured model timeout (including for slow reasoning models).
 */
export async function testConnection(
  http: HttpClient,
  provider: ProviderConfig,
  options: {
    timeoutSeconds: number;
    maxTokens?: number;
    retryDelayMs?: number;
    maxRetryAttempts?: number;
    signal?: AbortSignal;
  },
): Promise<TestConnectionResult> {
  const started = Date.now();
  const reply = await chatCompletion(http, provider, {
    messages: [{ role: 'user', content: PROMPTS.shared.testConnectionPrompt }],
    temperature: 0,
    maxTokens: Math.min(Math.max(options.maxTokens ?? 512, 128), 1024),
    timeoutSeconds: options.timeoutSeconds,
    retryDelayMs: options.retryDelayMs,
    maxRetryAttempts: options.maxRetryAttempts,
    signal: options.signal,
  });
  return { reply, ms: Date.now() - started };
}
