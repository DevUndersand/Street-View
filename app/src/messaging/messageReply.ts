/**
 * Text-message replies.
 *
 * Builds a Markdown prompt for one contact's thread (using the same character
 * profile markup as scene/wizard prompts), asks the model for 1-3 short in-voice
 * replies via the shared structured request helper, and validates/tags them.
 * Nothing is committed to the save here; callers persist the returned texts.
 */
import { PROMPTS, renderPrompt } from '@/ai/prompts';
import { requestStructured } from '@/ai/modelRequest';
import { stripToJsonObject } from '@/ai/modelJson';
import type { ChatMessage } from '@/ai/provider';
import { DEFAULT_CITY_NAME, resolveCityTag, tagCityName } from '@/city/cityTag';
import { TIME_OF_DAY_LABELS } from '@/city/timeOfDay';
import { parseIncomingMessageInvite, type IncomingMessageInvite } from '@/director/directorV1';
import type { EngineConnection } from '@/engine/connections';
import type { GameSave } from '@/repositories/saveRepo';
import type { Settings } from '@/schemas';
import { renderCharacterProfileMarkup } from '@/templates/characterProfile';
import { normalizeRelationshipSetting, pacePrompt, tonePrompt } from '@/wizard/setup';
import {
  getMessageHistory,
  getMessageHistoryCount,
  getThreadMessages,
  MESSAGE_REPLY_MAX_TEXTS,
  MESSAGE_REPLY_TEXT_MAX,
  type PhoneMessage,
} from './messages';

export class MessageReplyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MessageReplyError';
  }
}

export interface MessageReplyResponse {
  messages: string[];
  invite?: IncomingMessageInvite;
}

export interface MessageReplyPromptOptions {
  cityName?: string;
  nsfw?: boolean;
}

export interface MessageReplyPrompt {
  systemPrompt: string;
  userPrompt: string;
  messages: ChatMessage[];
}

export function messageReplySystemPrompt(
  options: Pick<MessageReplyPromptOptions, 'nsfw'> = {},
): string {
  const nsfw = options.nsfw ?? false;
  return renderPrompt(PROMPTS.messageReply.systemPrompt, {
    contentRule: nsfw
      ? PROMPTS.sceneStart.contentRules.mature
      : PROMPTS.sceneStart.contentRules.pg13,
    replyMax: MESSAGE_REPLY_MAX_TEXTS,
    replyTextMax: MESSAGE_REPLY_TEXT_MAX,
  });
}

export function messageReplyRepairNote(): string {
  return renderPrompt(PROMPTS.messageReply.repairNote, {
    replyMax: MESSAGE_REPLY_MAX_TEXTS,
    replyTextMax: MESSAGE_REPLY_TEXT_MAX,
  });
}

function addField(lines: string[], label: string, value: string): void {
  const trimmed = value.trim();
  if (!trimmed) return;
  lines.push(`**${label}:** ${trimmed}`, '');
}

function buildCityStyleMarkup(save: GameSave, cityName: string, styleGuide = false): string {
  const snapshot = save.snapshot;
  const lines = ['## City & Style', ''];
  addField(lines, 'Premise', resolveCityTag(snapshot.city.premise, cityName));
  if (styleGuide)
    addField(lines, 'Style guide', resolveCityTag(snapshot.city.styleGuide, cityName));
  addField(lines, 'Tone', tonePrompt(snapshot.tone, snapshot.customTone));
  addField(lines, 'Pace', pacePrompt(snapshot.pace, snapshot.customPace));
  return lines.join('\n').trim();
}

function transcriptLine(message: PhoneMessage, contactName: string, cityName: string): string {
  const speaker = message.from === 'player' ? 'You' : contactName;
  return `**${speaker}:** ${resolveCityTag(message.text, cityName)}`;
}

/**
 * Build the Markdown system + user messages for one queued player message.
 * `upToMessageId` marks the player message being answered; later queued
 * messages are not shown yet.
 */
export function buildMessageReplyPrompt(
  save: GameSave,
  contactId: string,
  upToMessageId: string,
  options: MessageReplyPromptOptions = {},
): MessageReplyPrompt {
  const snapshot = save.snapshot;
  const member = snapshot.cast[contactId];
  if (!member) throw new MessageReplyError('That contact is not part of this run.');
  const cityName = options.cityName?.trim() || snapshot.city.cityName.trim() || DEFAULT_CITY_NAME;
  const contactName = resolveCityTag(member.name.trim() || contactId, cityName);
  const protagonistName = resolveCityTag(
    snapshot.protagonist.name.trim() || 'the protagonist',
    cityName,
  );

  const thread = getThreadMessages(save, contactId);
  const targetIndex = thread.findIndex((message) => message.id === upToMessageId);
  if (targetIndex < 0) throw new MessageReplyError('That message is not part of this thread.');
  const target = thread[targetIndex]!;
  if (target.from !== 'player') {
    throw new MessageReplyError('Replies can only be written for a player message.');
  }
  const historyThrough = getMessageHistoryCount(save, contactId);
  const recentStart = targetIndex >= historyThrough ? historyThrough : targetIndex;
  const transcript = thread.slice(recentStart, targetIndex + 1);
  const messageHistory = getMessageHistory(save, contactId);

  const relationship = normalizeRelationshipSetting(member.protagonistRelationship, {
    fromName: contactName,
    toName: protagonistName,
  });
  const relationshipLine = [
    relationship.summary ? resolveCityTag(relationship.summary, cityName) : '',
    relationship.details ? resolveCityTag(relationship.details, cityName) : '',
  ]
    .filter(Boolean)
    .join(' ');
  const stateLines = ['## Contact State', ''];
  addField(
    stateLines,
    `How ${contactName} sees ${protagonistName}`,
    `${relationship.status}${relationshipLine ? ` — ${relationshipLine}` : ''}`,
  );
  addField(
    stateLines,
    'Affinity',
    `${member.affinity} (-100 to 100) | **Attraction:** ${member.attraction} (-100 to 100)`,
  );
  addField(
    stateLines,
    'Current time',
    `Day ${save.clock.day} · ${TIME_OF_DAY_LABELS[save.clock.slot] ?? save.clock.slot}`,
  );
  const memories = (member.memories ?? [])
    .map((memory) => resolveCityTag(memory.trim(), cityName))
    .filter(Boolean);
  if (memories.length > 0) {
    stateLines.push('**Memories:**', '');
    for (const memory of memories) stateLines.push(`* ${memory}`);
    stateLines.push('');
  }
  const recap = resolveCityTag(save.lastSceneRecap?.trim() ?? '', cityName);
  if (recap) addField(stateLines, 'Last scene', recap);

  const historyLines = [
    '## Message History',
    '',
    messageHistory ? resolveCityTag(messageHistory, cityName) : 'No previous message history yet.',
  ];
  const recentLines = ['## Recent Messages', ''];
  for (const message of transcript) {
    recentLines.push(transcriptLine(message, contactName, cityName), '');
  }

  const characterMarkup = [
    `<!-- id: ${contactId} -->`,
    renderCharacterProfileMarkup(member, { name: contactName }),
  ].join('\n');
  const userPrompt = [
    buildCityStyleMarkup(save, cityName, true),
    characterMarkup,
    stateLines.join('\n').trim(),
    historyLines.join('\n').trim(),
    recentLines.join('\n').trim(),
  ]
    .filter(Boolean)
    .join('\n\n');

  return {
    systemPrompt: messageReplySystemPrompt({ nsfw: options.nsfw }),
    userPrompt,
    messages: [
      { role: 'system', content: messageReplySystemPrompt({ nsfw: options.nsfw }) },
      { role: 'user', content: userPrompt },
    ],
  };
}

/** Validate `{ messages: [{ text }], invite?: {...} }`, tag city names and clamp text. */
export function parseMessageReply(
  reply: string,
  cityName: string = DEFAULT_CITY_NAME,
  allowedPlaceIds: readonly string[] = [],
): MessageReplyResponse {
  let raw: unknown;
  try {
    raw = JSON.parse(stripToJsonObject(reply));
  } catch {
    throw new MessageReplyError('The reply was not valid JSON.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new MessageReplyError('The reply must be a JSON object.');
  }
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.messages)) {
    throw new MessageReplyError('The reply must include a "messages" array.');
  }
  if (record.messages.length < 1 || record.messages.length > MESSAGE_REPLY_MAX_TEXTS) {
    throw new MessageReplyError(`messages must contain 1 to ${MESSAGE_REPLY_MAX_TEXTS} entries.`);
  }
  const messages = record.messages.map((item, index) => {
    const label = `messages[${index}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new MessageReplyError(`${label} must be an object with "text".`);
    }
    const text = (item as Record<string, unknown>).text;
    if (typeof text !== 'string' || !text.trim()) {
      throw new MessageReplyError(`${label}.text must be a non-empty string.`);
    }
    return tagCityName(text.trim(), cityName).slice(0, MESSAGE_REPLY_TEXT_MAX);
  });
  let invite: IncomingMessageInvite | undefined;
  if (record.invite !== undefined && record.invite !== null) {
    try {
      invite = parseIncomingMessageInvite(record.invite, allowedPlaceIds, cityName, 'invite');
    } catch (err) {
      throw new MessageReplyError(err instanceof Error ? err.message : 'invite is invalid.');
    }
  }
  return invite ? { messages, invite } : { messages };
}

export interface RequestMessageReplyParams {
  connection: EngineConnection;
  settings: Settings;
  signal: AbortSignal;
  save: GameSave;
  contactId: string;
  upToMessageId: string;
  cityName?: string;
  nsfw?: boolean;
}

export interface RequestMessageReplyResult {
  response: MessageReplyResponse;
  rawReply: string;
}

/** Request and validate one contact's text-message reply. */
export async function requestMessageReply({
  connection,
  settings,
  signal,
  save,
  contactId,
  upToMessageId,
  cityName,
  nsfw,
}: RequestMessageReplyParams): Promise<RequestMessageReplyResult> {
  const resolvedCityName =
    cityName?.trim() || save.snapshot.city.cityName.trim() || DEFAULT_CITY_NAME;
  const prompt = buildMessageReplyPrompt(save, contactId, upToMessageId, {
    cityName: resolvedCityName,
    nsfw: nsfw ?? settings.nsfw,
  });
  const allowedPlaceIds = save.snapshot.city.places
    .filter((place) => !place.home)
    .map((place) => place.id);
  let rawReply = '';
  const response = await requestStructured<MessageReplyResponse>({
    connection,
    settings,
    signal,
    messages: prompt.messages,
    repairNote: messageReplyRepairNote(),
    parse: (reply) => parseMessageReply(reply, resolvedCityName, allowedPlaceIds),
    onRawReply: (reply) => {
      rawReply = reply;
    },
  });
  return { response, rawReply };
}
