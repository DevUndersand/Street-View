/**
 * Phone message thread storage helpers.
 *
 * Threads live on `GameSave.threads`, keyed by raw character id. Only met cast
 * members with shared contact info can have threads. The helpers are pure and
 * immutable so UI/controller code can append messages confidently and save the
 * returned save record. Every message stores the in-game run day and time-of-day
 * slot; legacy real-world `at` timestamps are normalized to the save's current
 * clock when read.
 */
import { isTimeOfDayId, type TimeOfDayId } from '@/city/timeOfDay';
import type { IncomingMessageInvite, IncomingMessageReason } from '@/director/directorV1';
import type { GameSave } from '@/repositories/saveRepo';

export const MESSAGE_TEXT_MAX = 500;
export const MESSAGE_REPLY_MAX_TEXTS = 3;
export const MESSAGE_REPLY_TEXT_MAX = 220;
export const MESSAGE_HISTORY_MAX = 1200;

export type PhoneMessageFrom = 'player' | 'contact';
export type PhoneReplyState = 'pending' | 'replied' | 'failed';

export interface PhoneMessage {
  id: string;
  from: PhoneMessageFrom;
  text: string;
  /** In-game run day (1-based) when the message was sent. */
  day: number;
  /** In-game time-of-day slot when the message was sent. */
  slot: TimeOfDayId;
  /** Player messages only: whether a reply is pending, arrived, or failed. */
  replyState?: PhoneReplyState;
  /** Player messages only: failure text shown with the Retry prompt. */
  replyError?: string;
  /** Contact messages only: true/false once read state is tracked (missing = read legacy). */
  read?: boolean;
  /** Contact messages only: optional Director V1 reason tag. */
  reason?: IncomingMessageReason;
  /** Contact messages only: optional structured hangout/event invite payload. */
  invite?: IncomingMessageInvite;
}

export interface MessageThread {
  characterId: string;
  messages: PhoneMessage[];
  /** General summary of all messages with this character, updated when leaving the home hub. */
  messageHistory?: string;
  /**
   * Raw transcript snapshot of the latest batch summarized at the last update.
   * Used as the context fallback while no newer messages exist yet.
   */
  recentMessages?: string;
  /** Number of thread messages folded into `messageHistory` at the last update. */
  historyThroughMessageCount?: number;
}

/** Keyed by raw character id. */
export type MessageThreads = Record<string, MessageThread>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizePhoneMessage(value: unknown, save: GameSave): PhoneMessage | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== 'string' || !value.id) return null;
  if (value.from !== 'player' && value.from !== 'contact') return null;
  if (typeof value.text !== 'string' || !value.text.trim()) return null;

  let day: number;
  let slot: TimeOfDayId;
  if (
    typeof value.day === 'number' &&
    Number.isInteger(value.day) &&
    value.day >= 1 &&
    isTimeOfDayId(value.slot)
  ) {
    day = value.day;
    slot = value.slot;
  } else if (typeof value.at === 'number' && Number.isFinite(value.at)) {
    // Legacy real-time messages anchor to the current in-game clock on read;
    // they are rewritten with day/slot the next time this thread is saved.
    day = Math.max(1, Math.trunc(save.clock.day));
    slot = save.clock.slot;
  } else {
    return null;
  }

  const message: PhoneMessage = {
    id: value.id,
    from: value.from,
    text: value.text.trim(),
    day,
    slot,
  };
  if (
    value.replyState === 'pending' ||
    value.replyState === 'replied' ||
    value.replyState === 'failed'
  ) {
    message.replyState = value.replyState;
  }
  if (typeof value.replyError === 'string') message.replyError = value.replyError;
  if (typeof value.read === 'boolean') message.read = value.read;
  if (
    value.reason === 'invite' ||
    value.reason === 'follow_up' ||
    value.reason === 'check_in' ||
    value.reason === 'friendly_chat'
  ) {
    message.reason = value.reason;
  }
  if (isRecord(value.invite) && typeof value.invite.date === 'string' && isTimeOfDayId(value.invite.time) && typeof value.invite.title === 'string') {
    message.invite = {
      date: value.invite.date,
      time: value.invite.time,
      title: value.invite.title,
      locationId: typeof value.invite.locationId === 'string' ? value.invite.locationId : null,
      ...(value.invite.newLocation === true ? { newLocation: true } : null),
    };
  }
  return message;
}

/** Read one thread's messages safely, filtering/normalizing legacy entries. */
export function getThreadMessages(save: GameSave, characterId: string): PhoneMessage[] {
  const thread = save.threads?.[characterId];
  if (!thread || !Array.isArray(thread.messages)) return [];
  return thread.messages
    .map((message) => normalizePhoneMessage(message, save))
    .filter((message): message is PhoneMessage => message !== null);
}

/** True when any thread has an unread incoming (contact) message. */
export function hasUnreadMessages(save: GameSave): boolean {
  if (!save.threads) return false;
  for (const characterId of Object.keys(save.threads)) {
    if (
      getThreadMessages(save, characterId).some(
        (message) => message.from === 'contact' && message.read === false,
      )
    ) {
      return true;
    }
  }
  return false;
}

/** Mark every unread incoming message in one thread as read. */
export function markThreadRead(save: GameSave, characterId: string): GameSave {
  const messages = getThreadMessages(save, characterId);
  if (!messages.some((message) => message.from === 'contact' && message.read === false)) {
    return save;
  }
  const nextMessages = messages.map((message) =>
    message.from === 'contact' && message.read === false ? { ...message, read: true } : message,
  );
  const existing = save.threads?.[characterId];
  return {
    ...save,
    threads: {
      ...(save.threads ?? {}),
      [characterId]: { ...(existing ?? {}), characterId, messages: nextMessages },
    },
  };
}

/** General message-history summary for one contact thread. */
export function getMessageHistory(save: GameSave, characterId: string): string {
  const history = save.threads?.[characterId]?.messageHistory;
  return typeof history === 'string' ? history.trim() : '';
}

/** How many thread messages are covered by `messageHistory` (0 = none yet). */
export function getMessageHistoryCount(save: GameSave, characterId: string): number {
  const thread = save.threads?.[characterId];
  if (!thread) return 0;
  const messages = getThreadMessages(save, characterId);
  const raw = thread.historyThroughMessageCount;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(messages.length, Math.trunc(raw)));
}

/** Raw messages exchanged since the last message-history update. */
export function getRecentThreadMessages(save: GameSave, characterId: string): PhoneMessage[] {
  const messages = getThreadMessages(save, characterId);
  return messages.slice(getMessageHistoryCount(save, characterId));
}

/** Stored raw transcript of the latest batch from the last hub-end update. */
export function getStoredRecentMessages(save: GameSave, characterId: string): string {
  const recent = save.threads?.[characterId]?.recentMessages;
  return typeof recent === 'string' ? recent.trim() : '';
}

/** Format messages as Markdown transcript lines (text keeps its {{city}} tags). */
export function formatThreadTranscript(
  messages: readonly PhoneMessage[],
  contactName: string,
): string {
  return messages
    .map((message) => {
      const speaker = message.from === 'player' ? 'You' : contactName;
      return `**${speaker}:** ${message.text}`;
    })
    .join('\n\n');
}

/** Make a unique message id from the in-game day/slot and used thread ids. */
export function createPhoneMessageId(
  existingIds: Iterable<string>,
  day: number,
  slot: TimeOfDayId,
): string {
  const taken = new Set(existingIds);
  const base = `msg_d${Math.max(1, Math.trunc(day))}_${slot}`;
  let id = base;
  let counter = 2;
  while (taken.has(id)) id = `${base}_${counter++}`;
  return id;
}

/** Append one message to a contact's thread, returning a new save. */
export function appendPhoneMessage(
  save: GameSave,
  characterId: string,
  message: PhoneMessage,
): GameSave {
  const messages = [...getThreadMessages(save, characterId), { ...message }];
  const existing = save.threads?.[characterId];
  return {
    ...save,
    threads: {
      ...(save.threads ?? {}),
      [characterId]: { ...(existing ?? {}), characterId, messages },
    },
  };
}

/** Patch one message in a contact's thread by id, returning a new save. */
export function updatePhoneMessage(
  save: GameSave,
  characterId: string,
  messageId: string,
  patch: Partial<PhoneMessage>,
): GameSave {
  const messages = getThreadMessages(save, characterId);
  if (!messages.some((message) => message.id === messageId)) return save;
  const nextMessages = messages.map((message) => {
    if (message.id !== messageId) return message;
    const next: PhoneMessage = { ...message, ...patch };
    if (patch.replyError === undefined) delete next.replyError;
    if (patch.replyState === undefined) delete next.replyState;
    return next;
  });
  const existing = save.threads?.[characterId];
  return {
    ...save,
    threads: {
      ...(save.threads ?? {}),
      [characterId]: { ...(existing ?? {}), characterId, messages: nextMessages },
    },
  };
}

/**
 * Store an updated general message-history summary plus the raw latest batch
 * that was folded into it, advancing the "recent since last update" pointer.
 */
export function applyMessageHistory(
  save: GameSave,
  characterId: string,
  messageHistory: string,
  recentTranscript: string,
  throughMessageCount: number,
): GameSave {
  const existing = save.threads?.[characterId];
  if (!existing) return save;
  const messages = getThreadMessages(save, characterId);
  const through = Math.max(
    0,
    Math.min(
      messages.length,
      Number.isFinite(throughMessageCount) ? Math.trunc(throughMessageCount) : 0,
    ),
  );
  const next: MessageThread = {
    ...existing,
    characterId,
    messages,
    messageHistory: messageHistory.trim().slice(0, MESSAGE_HISTORY_MAX),
    historyThroughMessageCount: through,
  };
  const recent = recentTranscript.trim();
  if (recent) next.recentMessages = recent;
  else delete next.recentMessages;
  return {
    ...save,
    threads: {
      ...(save.threads ?? {}),
      [characterId]: next,
    },
  };
}
