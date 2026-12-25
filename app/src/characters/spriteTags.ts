/**
 * Sprite tag generation: asks the connected LLM for a character's reusable
 * appearance tags, or for booru-style tags for one named outfit (guided by the
 * player's outfit description). Prompt text lives in config/prompts.json.
 */
import { containsJsonObject, stripToJsonObject } from '@/ai/modelJson';
import { requestStructured } from '@/ai/modelRequest';
import { PROMPTS, renderPrompt } from '@/ai/prompts';
import type { ChatMessage } from '@/ai/provider';
import type { EngineConnection } from '@/engine/connections';
import type { Settings } from '@/schemas';
import type { CharacterBible } from './bible';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function markdownField(label: string, value: string): string {
  const text = value.trim();
  return text ? `* **${label}:** ${text}` : '';
}

export function spriteAppearanceTagsSystemPrompt(): string {
  return renderPrompt(PROMPTS.spriteAppearanceTags.systemPrompt);
}

export function spriteOutfitTagsSystemPrompt(): string {
  return renderPrompt(PROMPTS.spriteOutfitTags.systemPrompt);
}

/** Render the bible fields relevant to appearance/outfits as Markdown. */
export function buildSpriteProfileMarkup(bible: CharacterBible): string {
  const name = bible.name.trim() || 'Unnamed character';
  const meta = [bible.age !== null ? String(bible.age) : '', bible.pronouns.trim()]
    .filter(Boolean)
    .join(', ');
  const lines = [`## Character: ${name}${meta ? ` (${meta})` : ''}`];

  const appearance = markdownField('Appearance & Style', bible.appearance);
  if (appearance) lines.push('', '### Appearance & Style', appearance);

  const bio = bible.bio.trim();
  if (bio) lines.push('', '### Bio', bio);

  const personality = bible.personality.trim();
  if (personality) lines.push('', '### Personality', personality);

  return lines.join('\n').replace(/\{\{city\}\}/g, 'the city');
}

/** Messages for generating the reusable appearance tags. */
export function buildAppearanceTagsMessages(bible: CharacterBible): ChatMessage[] {
  return [
    { role: 'system', content: spriteAppearanceTagsSystemPrompt() },
    { role: 'user', content: buildSpriteProfileMarkup(bible) },
  ];
}

export interface OutfitTagPromptContext {
  bible: CharacterBible;
  appearanceTags: string;
  outfitName: string;
  description: string;
}

/** Messages for generating outfit tags from the player's description. */
export function buildOutfitTagsMessages({
  bible,
  appearanceTags,
  outfitName,
  description,
}: OutfitTagPromptContext): ChatMessage[] {
  const lines = [
    buildSpriteProfileMarkup(bible),
    '',
    '### Saved appearance tags',
    appearanceTags.trim() ||
      '(not generated yet — derive consistent physical traits from the profile above)',
    '',
    '### Outfit',
    `Name: ${outfitName.trim() || 'Outfit'}`,
    `Player description: ${
      description.trim() || '(none provided — design a complete outfit that fits the character)'
    }`,
  ];
  return [
    { role: 'system', content: spriteOutfitTagsSystemPrompt() },
    { role: 'user', content: lines.join('\n').replace(/\{\{city\}\}/g, 'the city') },
  ];
}

function parseJsonObject(reply: string): Record<string, unknown> {
  if (!containsJsonObject(reply)) throw new Error('The model did not return JSON.');
  let raw: unknown;
  try {
    raw = JSON.parse(stripToJsonObject(reply)) as unknown;
  } catch {
    throw new Error('The model returned invalid JSON.');
  }
  if (!isRecord(raw)) throw new Error('The reply must be a JSON object.');
  return raw;
}

/** Parse the appearance-tags reply: one non-empty tag string under "appearance". */
export function parseAppearanceTagsResponse(reply: string): string {
  const raw = parseJsonObject(reply);
  const value = raw.appearance;
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('appearance must be a non-empty string.');
  }
  const tags = value
    .trim()
    .replace(/^\s*appearance\s*:\s*/i, '')
    .trim();
  if (!tags) throw new Error('appearance must be a non-empty string.');
  return tags;
}

/** Parse the outfit-tags reply: one non-empty tag string under "outfit". */
export function parseOutfitTagsResponse(reply: string, outfitName?: string): string {
  const raw = parseJsonObject(reply);
  const value = raw.outfit;
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('outfit must be a non-empty string.');
  }
  let tags = value
    .trim()
    .replace(/^\s*(?:outfit(?:\s*\d+)?)\s*:\s*/i, '')
    .trim();
  const name = outfitName?.trim();
  if (name) {
    tags = tags.replace(new RegExp(`^\\s*${escapeRegExp(name)}\\s*:\\s*`, 'i'), '').trim();
  }
  if (!tags) throw new Error('outfit must be a non-empty string.');
  return tags;
}

export interface RequestAppearanceTagsParams {
  connection: EngineConnection;
  settings: Settings;
  signal: AbortSignal;
  bible: CharacterBible;
}

export async function requestAppearanceTags({
  connection,
  settings,
  signal,
  bible,
}: RequestAppearanceTagsParams): Promise<string> {
  return requestStructured<string>({
    connection,
    settings,
    signal,
    messages: buildAppearanceTagsMessages(bible),
    repairNote: PROMPTS.spriteAppearanceTags.repairNote,
    parse: parseAppearanceTagsResponse,
  });
}

export interface RequestOutfitTagsParams extends OutfitTagPromptContext {
  connection: EngineConnection;
  settings: Settings;
  signal: AbortSignal;
}

export async function requestOutfitTags({
  connection,
  settings,
  signal,
  bible,
  appearanceTags,
  outfitName,
  description,
}: RequestOutfitTagsParams): Promise<string> {
  return requestStructured<string>({
    connection,
    settings,
    signal,
    messages: buildOutfitTagsMessages({ bible, appearanceTags, outfitName, description }),
    repairNote: PROMPTS.spriteOutfitTags.repairNote,
    parse: (reply) => parseOutfitTagsResponse(reply, outfitName),
  });
}
