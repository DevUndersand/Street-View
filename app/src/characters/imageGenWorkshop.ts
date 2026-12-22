/**
 * Image gen workshop: asks the connected model for five image-generation
 * prompts for one character (physical appearance plus four outfits). Prompt
 * text lives in config/prompts.json; the reply is a strict JSON object with
 * five non-empty strings.
 */
import { containsJsonObject, stripToJsonObject } from '@/ai/modelJson';
import { requestStructured } from '@/ai/modelRequest';
import { PROMPTS } from '@/ai/prompts';
import type { ChatMessage } from '@/ai/provider';
import type { EngineConnection } from '@/engine/connections';
import type { Settings } from '@/schemas';
import type { CharacterBible } from './bible';

export const IMAGE_GEN_WORKSHOP_KEYS = [
  'appearance',
  'outfit1',
  'outfit2',
  'outfit3',
  'outfit4',
] as const;

export type ImageGenWorkshopKey = (typeof IMAGE_GEN_WORKSHOP_KEYS)[number];

export type ImageGenWorkshopResult = Record<ImageGenWorkshopKey, string>;

export const IMAGE_GEN_WORKSHOP_LABELS: Record<ImageGenWorkshopKey, string> = {
  appearance: 'Appearance',
  outfit1: 'Outfit 1',
  outfit2: 'Outfit 2',
  outfit3: 'Outfit 3',
  outfit4: 'Outfit 4',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** System prompt for the image-generation workshop request. */
export function imageGenWorkshopSystemPrompt(): string {
  return PROMPTS.imageGenWorkshop.systemPrompt;
}

function markdownField(label: string, value: string): string {
  const text = value.trim();
  return text ? `* **${label}:** ${text}` : '';
}

/**
 * Render only the current bible fields relevant to appearance and outfits as
 * Markdown (physical appearance, personal style, life/work and likes).
 */
export function buildImageGenWorkshopProfileMarkup(bible: CharacterBible): string {
  const name = bible.name.trim() || 'Unnamed character';
  const meta = [bible.age !== null ? String(bible.age) : '', bible.pronouns.trim()]
    .filter(Boolean)
    .join(', ');
  const lines = [`## Character: ${name}${meta ? ` (${meta})` : ''}`];

  const appearanceLines = [
    markdownField('Physical', bible.appearance),
    markdownField('Personal style', bible.personality.personalStyle),
  ].filter(Boolean);
  if (appearanceLines.length > 0) {
    lines.push('', '### Appearance & Style', ...appearanceLines);
  }

  const lifeWork = bible.background.lifeWork.trim();
  if (lifeWork) lines.push('', '### Life & Work', lifeWork);

  const likes = bible.personality.likesDislikes.trim();
  if (likes) lines.push('', '### Likes & Dislikes', likes);

  return lines.join('\n').replace(/\{\{city\}\}/g, 'the city');
}

/** Build the Markdown profile message sent with the workshop prompt. */
export function buildImageGenWorkshopMessages(bible: CharacterBible): ChatMessage[] {
  return [
    { role: 'system', content: imageGenWorkshopSystemPrompt() },
    { role: 'user', content: buildImageGenWorkshopProfileMarkup(bible) },
  ];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Parse and validate the workshop reply: five non-empty prompt strings. */
export function parseImageGenWorkshopResponse(
  reply: string,
  characterId: string,
): ImageGenWorkshopResult {
  if (!containsJsonObject(reply)) throw new Error('The model did not return JSON.');
  let raw: unknown;
  try {
    raw = JSON.parse(stripToJsonObject(reply)) as unknown;
  } catch {
    throw new Error('The model returned invalid JSON.');
  }
  if (!isRecord(raw)) throw new Error('The reply must be a JSON object.');
  const id = characterId.trim() || 'character';
  const out = {} as ImageGenWorkshopResult;
  for (const key of IMAGE_GEN_WORKSHOP_KEYS) {
    const value = raw[key];
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error(`${key} must be a non-empty string.`);
    }
    const text = value.trim();
    if (key === 'appearance') {
      out[key] = text;
    } else {
      // Outfit boxes are prefixed in the parser so the model doesn't have to do it.
      const prefixed = `${id}-${key}`;
      const bare = text.replace(
        new RegExp(`^(?:${escapeRegExp(prefixed)}|${escapeRegExp(key)})\\s*:\\s*`, 'i'),
        '',
      );
      out[key] = `${prefixed}: ${bare}`;
    }
  }
  return out;
}

export interface RequestImageGenWorkshopParams {
  connection: EngineConnection;
  settings: Settings;
  signal: AbortSignal;
  bible: CharacterBible;
  characterId: string;
}

/** Send the character profile and return the five generated prompts. */
export async function requestImageGenWorkshop({
  connection,
  settings,
  signal,
  bible,
  characterId,
}: RequestImageGenWorkshopParams): Promise<ImageGenWorkshopResult> {
  return requestStructured<ImageGenWorkshopResult>({
    connection,
    settings,
    signal,
    messages: buildImageGenWorkshopMessages(bible),
    repairNote: PROMPTS.imageGenWorkshop.repairNote,
    parse: (reply) => parseImageGenWorkshopResponse(reply, characterId),
  });
}
