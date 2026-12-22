/**
 * Browser-side stores for the rolling LLM debug log.
 *
 * Under the Vite dev/preview server, entries are posted to /__sv/debug-log and
 * appended to <app>/debug.json (last 20 requests) by vite-plugin-debug-log.
 * Static hosting or tests fall back to an in-memory store.
 */
import { LLM_DEBUG_LOG_MAX_REQUESTS, type LlmDebugRequestEntry } from '@/ai/debugLogEntry';
import type { DebugLogStore } from '../types';

export const DEBUG_LOG_API_PATH = '/__sv/debug-log';

async function ensureOk(res: Response, action: string): Promise<void> {
  if (res.ok) return;
  let detail = '';
  try {
    detail = (await res.text()).slice(0, 200);
  } catch {
    /* ignore */
  }
  throw new Error(`${action} failed (${res.status})${detail ? `: ${detail}` : ''}`);
}

/** Posts entries to the Vite debug-log endpoint, which writes debug.json. */
export function createHttpDebugLog(fetchImpl?: typeof fetch): DebugLogStore {
  return {
    async record(entry) {
      const doFetch = fetchImpl ?? fetch;
      const res = await doFetch(DEBUG_LOG_API_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entry }),
      });
      await ensureOk(res, 'Writing debug.json');
    },
  };
}

export interface MemoryDebugLogStore extends DebugLogStore {
  read(): Promise<LlmDebugRequestEntry[]>;
}

/** In-memory fallback that keeps the newest 20 entries. */
export function createMemoryDebugLog(
  maxEntries: number = LLM_DEBUG_LOG_MAX_REQUESTS,
): MemoryDebugLogStore {
  let entries: LlmDebugRequestEntry[] = [];
  return {
    async record(entry) {
      entries = [...entries, entry].slice(-maxEntries);
    },
    async read() {
      return [...entries];
    },
  };
}
