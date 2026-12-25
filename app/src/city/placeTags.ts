/**
 * Place background tag generation: asks the connected LLM to convert a place's
 * summary/description into concise lowercase booru-style scenery tags suitable
 * for Illustrious-XL (stripping narrative prose, people, and time-of-day
 * lighting words). Prompt text lives in config/prompts.json.
 */
import { containsJsonObject, stripToJsonObject } from '@/ai/modelJson';
import { requestStructured } from '@/ai/modelRequest';
import { PROMPTS, renderPrompt } from '@/ai/prompts';
import type { ChatMessage } from '@/ai/provider';
import type { EngineConnection } from '@/engine/connections';
import type { Settings } from '@/schemas';
import { BACKDROP_LABELS, type BackdropPreset } from './city';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface PlaceTagSource {
  name: string;
  backdrop: BackdropPreset;
  summary: string;
  description: string;
}

export function placeBackgroundTagsSystemPrompt(): string {
  return renderPrompt(PROMPTS.placeBackgroundTags.systemPrompt);
}

/** Render the place fields relevant to background visuals as Markdown. */
export function buildPlaceProfileMarkup(place: PlaceTagSource): string {
  const name = place.name.trim() || 'Unnamed place';
  const typeLabel = BACKDROP_LABELS[place.backdrop] ?? place.backdrop;
  const lines = [`## Place: ${name} (${typeLabel})`];

  const summary = place.summary.trim();
  if (summary) lines.push('', '### Summary', summary);

  const description = place.description.trim();
  if (description) lines.push('', '### Description', description);

  return lines.join('\n').replace(/\{\{city\}\}/g, 'the city');
}

/** Messages for generating environment tags from a place's description. */
export function buildPlaceBackgroundTagsMessages(place: PlaceTagSource): ChatMessage[] {
  return [
    { role: 'system', content: placeBackgroundTagsSystemPrompt() },
    { role: 'user', content: buildPlaceProfileMarkup(place) },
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

/** Parse the environment-tags reply: one non-empty tag string under "environment". */
export function parsePlaceBackgroundTagsResponse(reply: string): string {
  const raw = parseJsonObject(reply);
  const value = raw.environment;
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('environment must be a non-empty string.');
  }
  const tags = value
    .trim()
    .replace(/^\s*environment\s*:\s*/i, '')
    .trim();
  if (!tags) throw new Error('environment must be a non-empty string.');
  return tags;
}

export interface RequestPlaceBackgroundTagsParams {
  connection: EngineConnection;
  settings: Settings;
  signal: AbortSignal;
  place: PlaceTagSource;
}

export async function requestPlaceBackgroundTags({
  connection,
  settings,
  signal,
  place,
}: RequestPlaceBackgroundTagsParams): Promise<string> {
  return requestStructured<string>({
    connection,
    settings,
    signal,
    messages: buildPlaceBackgroundTagsMessages(place),
    repairNote: PROMPTS.placeBackgroundTags.repairNote,
    parse: parsePlaceBackgroundTagsResponse,
  });
}
