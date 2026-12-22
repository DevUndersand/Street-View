/**
 * Rolling debug log for LLM requests (written to debug.json).
 *
 * Every chat-completion attempt (including repair retries and failed calls) is
 * recorded as one structured entry. The local Vite server appends the entry to
 * `<app>/debug.json` and keeps only the newest 20 requests. Logging is
 * best-effort: a logging failure must never affect the model request itself.
 */
import { platform } from '@/platform';
import type { LlmDebugRequestEntry } from './debugLogEntry';

export { LLM_DEBUG_LOG_MAX_REQUESTS } from './debugLogEntry';

/** Convert a raw provider response body into a JSON-friendly value for the log. */
export function parseLlmResponseForDebug(rawBody: string): unknown {
  const trimmed = rawBody.trim();
  if (!trimmed) return '';
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return trimmed;
  }
}

/** Best-effort record of one request; failures are intentionally swallowed. */
export function recordLlmDebugRequest(entry: LlmDebugRequestEntry): void {
  try {
    void platform.debugLog.record(entry).catch(() => undefined);
  } catch {
    /* logging must never affect the model request */
  }
}
