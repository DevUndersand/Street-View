/**
 * Shared helpers for background model requests that must return structured
 * JSON: one repair retry with the model's unusable previous answer and what
 * was wrong with it, plus a player-facing error message formatter.
 */
import { platform } from '@/platform';
import { chatCompletion, type ChatMessage } from '@/ai/provider';
import { PROMPTS, renderPrompt } from '@/ai/prompts';
import type { EngineConnection } from '@/engine/connections';
import type { Settings } from '@/schemas';

/** Player-facing message for a failed background request. */
export function requestErrorMessage(caught: unknown, fallback: string): string {
  if (caught && typeof caught === 'object') {
    const error = caught as { message?: unknown; code?: unknown; detail?: unknown };
    if (typeof error.message === 'string' && error.message) {
      if (error.code === 'NETWORK' && typeof error.detail === 'string' && error.detail) {
        return `${error.message} (${error.detail})`;
      }
      return error.message;
    }
  }
  return fallback;
}

export interface StructuredRequestParams<T> {
  connection: EngineConnection;
  settings: Settings;
  signal: AbortSignal;
  messages: ChatMessage[];
  /** Appended after the validation problem when asking the model to correct its reply. */
  repairNote: string;
  /** Parse + validate one assistant reply; throws an Error with a readable problem. */
  parse: (reply: string) => T;
  /** Optional observer for each raw assistant reply received (including a repair reply). */
  onRawReply?: (reply: string) => void;
}

/**
 * Send the conversation to the connected provider and parse the reply. When
 * the reply is unusable, make one repair retry that shows the model its
 * previous answer and what was wrong with it.
 */
export async function requestStructured<T>({
  connection,
  settings,
  messages,
  signal,
  repairNote,
  parse,
  onRawReply,
}: StructuredRequestParams<T>): Promise<T> {
  const call = (conversation: ChatMessage[]) =>
    chatCompletion(
      platform.http,
      { baseUrl: connection.baseUrl, model: connection.model, apiKey: connection.apiKey },
      {
        messages: conversation,
        temperature: settings.temperature,
        maxTokens: settings.maxTokens,
        timeoutSeconds: settings.timeoutSeconds,
        retryDelayMs: settings.retryDelayMs,
        maxRetryAttempts: settings.maxRetryAttempts,
        signal,
      },
    );

  const first = await call(messages);
  onRawReply?.(first);
  try {
    return parse(first);
  } catch (firstError) {
    const problem = firstError instanceof Error ? firstError.message : 'Invalid response.';
    const second = await call([
      ...messages,
      { role: 'assistant', content: first },
      {
        role: 'user',
        content: renderPrompt(PROMPTS.shared.repairUserPrefix, { problem, repairNote }),
      },
    ]);
    onRawReply?.(second);
    return parse(second);
  }
}
