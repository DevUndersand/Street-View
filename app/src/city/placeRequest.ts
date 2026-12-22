/**
 * Model request for "Generate a place from prompt" (City & Places library).
 * Shares the structured-request helper (one repair retry) with character
 * generation and card import.
 */
import { requestStructured } from '@/ai/modelRequest';
import { PROMPTS } from '@/ai/prompts';
import type { ChatMessage } from '@/ai/provider';
import type { EngineConnection } from '@/engine/connections';
import type { Settings } from '@/schemas';
import { parseGeneratedPlace, type GeneratedPlaceFields } from './placeGeneration';

export async function requestPlace(
  connection: EngineConnection,
  settings: Settings,
  messages: ChatMessage[],
  signal: AbortSignal,
): Promise<GeneratedPlaceFields> {
  return requestStructured({
    connection,
    settings,
    messages,
    signal,
    repairNote: PROMPTS.place.repairNote,
    parse: parseGeneratedPlace,
  });
}
