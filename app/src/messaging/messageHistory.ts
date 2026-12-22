/**
 * Running message-history summaries.
 *
 * When the player leaves the home hub for a scene, each contact thread with
 * messages exchanged since the last update gets its general "Message History"
 * summary refreshed from the previous summary plus the recent batch. The raw
 * batch is stored alongside as "Recent Messages" so contexts can include both
 * a compact overview and the latest exchange without resending the entire
 * thread.
 */
import { PROMPTS, renderPrompt } from '@/ai/prompts';
import { requestStructured } from '@/ai/modelRequest';
import { stripToJsonObject } from '@/ai/modelJson';
import type { ChatMessage } from '@/ai/provider';
import { DEFAULT_CITY_NAME, resolveCityTag, tagCityName } from '@/city/cityTag';
import type { EngineConnection } from '@/engine/connections';
import type { GameSave } from '@/repositories/saveRepo';
import type { Settings } from '@/schemas';
import { renderCharacterProfileMarkup } from '@/templates/characterProfile';
import { pacePrompt, tonePrompt } from '@/wizard/setup';
import {
  formatThreadTranscript,
  getMessageHistory,
  getRecentThreadMessages,
  getThreadMessages,
  MESSAGE_HISTORY_MAX,
  type PhoneMessage,
} from './messages';

export class MessageHistoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MessageHistoryError';
  }
}

export interface MessageHistoryResponse {
  messageHistory: string;
}

export interface MessageHistoryPromptOptions {
  cityName?: string;
  nsfw?: boolean;
}

export interface MessageHistoryPrompt {
  systemPrompt: string;
  userPrompt: string;
  messages: ChatMessage[];
  cityName: string;
  contactName: string;
  throughMessageCount: number;
  /** Raw transcript of the recent batch (keeps {{city}} tags for storage). */
  recentTranscript: string;
}

export function messageHistorySystemPrompt(
  options: Pick<MessageHistoryPromptOptions, 'nsfw'> = {},
): string {
  const nsfw = options.nsfw ?? false;
  return renderPrompt(PROMPTS.messageHistory.systemPrompt, {
    contentRule: nsfw
      ? PROMPTS.sceneStart.contentRules.mature
      : PROMPTS.sceneStart.contentRules.pg13,
    historyMax: MESSAGE_HISTORY_MAX,
  });
}

export function messageHistoryRepairNote(): string {
  return renderPrompt(PROMPTS.messageHistory.repairNote, {
    historyMax: MESSAGE_HISTORY_MAX,
  });
}

function addField(lines: string[], label: string, value: string): void {
  const trimmed = value.trim();
  if (!trimmed) return;
  lines.push(`**${label}:** ${trimmed}`, '');
}

function buildCityStyleMarkup(save: GameSave, cityName: string): string {
  const snapshot = save.snapshot;
  const lines = ['## City & Style', ''];
  addField(lines, 'Premise', resolveCityTag(snapshot.city.premise, cityName));
  addField(lines, 'Tone', tonePrompt(snapshot.tone, snapshot.customTone));
  addField(lines, 'Pace', pacePrompt(snapshot.pace, snapshot.customPace));
  return lines.join('\n').trim();
}

function resolvedTranscript(
  messages: readonly PhoneMessage[],
  contactName: string,
  cityName: string,
): string {
  return formatThreadTranscript(messages, contactName)
    .split('\n')
    .map((line) => resolveCityTag(line, cityName))
    .join('\n');
}

/** Build the Markdown prompt that refreshes one thread's general history summary. */
export function buildMessageHistoryPrompt(
  save: GameSave,
  contactId: string,
  options: MessageHistoryPromptOptions = {},
): MessageHistoryPrompt {
  const snapshot = save.snapshot;
  const member = snapshot.cast[contactId];
  if (!member) throw new MessageHistoryError('That contact is not part of this run.');
  const cityName = options.cityName?.trim() || snapshot.city.cityName.trim() || DEFAULT_CITY_NAME;
  const contactName = resolveCityTag(member.name.trim() || contactId, cityName);
  const recent = getRecentThreadMessages(save, contactId);
  if (recent.length === 0) {
    throw new MessageHistoryError('There are no new messages to summarize.');
  }
  const previousHistory = getMessageHistory(save, contactId);
  const throughMessageCount = getThreadMessages(save, contactId).length;
  const recentTranscript = formatThreadTranscript(recent, contactName);

  const historicalMarkup = [
    '## Previous Message History',
    '',
    previousHistory ? resolveCityTag(previousHistory, cityName) : 'None yet.',
  ].join('\n');
  const recentMarkup = [
    '## Recent Messages',
    '',
    resolvedTranscript(recent, contactName, cityName),
  ].join('\n');
  const characterMarkup = [
    `<!-- id: ${contactId} -->`,
    renderCharacterProfileMarkup(member, { name: contactName }),
  ].join('\n');
  const userPrompt = [
    buildCityStyleMarkup(save, cityName),
    characterMarkup,
    historicalMarkup,
    recentMarkup,
  ]
    .filter(Boolean)
    .join('\n\n');
  const systemPrompt = messageHistorySystemPrompt({ nsfw: options.nsfw });

  return {
    systemPrompt,
    userPrompt,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    cityName,
    contactName,
    throughMessageCount,
    recentTranscript,
  };
}

/** Validate `{ messageHistory }`, tag city names and clamp length. */
export function parseMessageHistory(
  reply: string,
  cityName: string = DEFAULT_CITY_NAME,
): MessageHistoryResponse {
  let raw: unknown;
  try {
    raw = JSON.parse(stripToJsonObject(reply));
  } catch {
    throw new MessageHistoryError('The reply was not valid JSON.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new MessageHistoryError('The reply must be a JSON object.');
  }
  const value = (raw as Record<string, unknown>).messageHistory;
  if (typeof value !== 'string' || !value.trim()) {
    throw new MessageHistoryError('The reply must include a non-empty "messageHistory" string.');
  }
  return {
    messageHistory: tagCityName(value.trim(), cityName).slice(0, MESSAGE_HISTORY_MAX),
  };
}

export interface RequestMessageHistoryParams {
  connection: EngineConnection;
  settings: Settings;
  signal: AbortSignal;
  save: GameSave;
  contactId: string;
  cityName?: string;
  nsfw?: boolean;
}

export interface RequestMessageHistoryResult {
  messageHistory: string;
  recentTranscript: string;
  throughMessageCount: number;
  rawReply: string;
}

/** Request and validate one thread's updated general message-history summary. */
export async function requestMessageHistory({
  connection,
  settings,
  signal,
  save,
  contactId,
  cityName,
  nsfw,
}: RequestMessageHistoryParams): Promise<RequestMessageHistoryResult> {
  const prompt = buildMessageHistoryPrompt(save, contactId, {
    cityName,
    nsfw: nsfw ?? settings.nsfw,
  });
  let rawReply = '';
  const response = await requestStructured<MessageHistoryResponse>({
    connection,
    settings,
    signal,
    messages: prompt.messages,
    repairNote: messageHistoryRepairNote(),
    parse: (reply) => parseMessageHistory(reply, prompt.cityName),
    onRawReply: (reply) => {
      rawReply = reply;
    },
  });
  return {
    messageHistory: response.messageHistory,
    recentTranscript: prompt.recentTranscript,
    throughMessageCount: prompt.throughMessageCount,
    rawReply,
  };
}
