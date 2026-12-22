/**
 * Shared shape of the rolling LLM debug log (debug.json), used by the browser
 * client, the Vite file-log plugin and tests. Free of runtime dependencies.
 */

export const LLM_DEBUG_LOG_MAX_REQUESTS = 20;

export interface LlmDebugChatMessage {
  role: string;
  content: string;
}

export interface LlmDebugRequestPayload {
  model: string;
  messages: LlmDebugChatMessage[];
  temperature: number;
  max_tokens: number;
  stream: boolean;
}

export interface LlmDebugRequestEntry {
  /** ISO timestamp when the request started. */
  timestamp: string;
  durationMs: number;
  providerUrl: string;
  /** Exact JSON payload sent to the provider (never includes auth headers). */
  request: LlmDebugRequestPayload;
  ok: boolean;
  status?: number;
  /** Parsed provider response when it was JSON; otherwise the raw text. */
  response?: unknown;
  error?: string;
}

export interface LlmDebugLogFile {
  requests: LlmDebugRequestEntry[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isLlmDebugRequestEntry(value: unknown): value is LlmDebugRequestEntry {
  if (!isRecord(value)) return false;
  if (typeof value.timestamp !== 'string' || !value.timestamp.trim()) return false;
  if (typeof value.durationMs !== 'number' || !Number.isFinite(value.durationMs)) return false;
  if (typeof value.providerUrl !== 'string') return false;
  if (typeof value.ok !== 'boolean') return false;
  if (value.status !== undefined && typeof value.status !== 'number') return false;
  if (value.error !== undefined && typeof value.error !== 'string') return false;
  const request = value.request;
  if (!isRecord(request)) return false;
  if (typeof request.model !== 'string') return false;
  if (typeof request.temperature !== 'number') return false;
  if (typeof request.max_tokens !== 'number') return false;
  if (typeof request.stream !== 'boolean') return false;
  if (!Array.isArray(request.messages)) return false;
  return request.messages.every(
    (message) =>
      isRecord(message) && typeof message.role === 'string' && typeof message.content === 'string',
  );
}
