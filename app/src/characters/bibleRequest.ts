/**
 * Model request for a Character Bible (used by background card import and
 * "Generate from prompt"). Sends the conversation to the connected provider
 * and, when the reply is unusable, makes one automatic repair retry that shows
 * the model its previous answer and what was wrong with it.
 */
import { requestStructured } from '@/ai/modelRequest';
import { PROMPTS } from '@/ai/prompts';
import type { ChatMessage } from '@/ai/provider';
import type { EngineConnection } from '@/engine/connections';
import type { Settings } from '@/schemas';
import { parseGeneratedCharacter } from './characterImport';
import type { CharacterBible } from './bible';

export async function requestBible(
  connection: EngineConnection,
  settings: Settings,
  messages: ChatMessage[],
  signal: AbortSignal,
): Promise<CharacterBible> {
  return requestStructured({
    connection,
    settings,
    messages,
    signal,
    repairNote: PROMPTS.bible.repairNote,
    parse: parseGeneratedCharacter,
  });
}
