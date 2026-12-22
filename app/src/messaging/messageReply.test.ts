import { afterEach, describe, expect, it, vi } from 'vitest';
import { platform } from '@/platform';
import { createEmptyBible, type CharacterBible } from '@/characters/bible';
import { createDefaultCity } from '@/city/city';
import type { EngineConnection } from '@/engine/connections';
import { buildGameSave, type GameSave } from '@/repositories/saveRepo';
import { normalizeSettings } from '@/schemas';
import { buildNewGameSnapshot, createSetupDraft, type SetupDraft } from '@/wizard/setup';
import {
  buildMessageReplyPrompt,
  messageReplySystemPrompt,
  parseMessageReply,
  requestMessageReply,
} from './messageReply';
import {
  appendPhoneMessage,
  createPhoneMessageId,
  getThreadMessages,
  hasUnreadMessages,
  markThreadRead,
  MESSAGE_REPLY_TEXT_MAX,
  updatePhoneMessage,
} from './messages';

const CONNECTION: EngineConnection = {
  id: 'test',
  name: 'Test provider',
  baseUrl: 'https://api.test/v1',
  model: 'test-model',
  apiKey: 'sk-test',
  updatedAt: 1,
};

function reply(content: string) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
  };
}

function makeSave(): GameSave {
  const city = createDefaultCity(1);
  const draft: SetupDraft = {
    ...createSetupDraft(city, ['maya_chen'], 1, {}, { characterIds: ['maya_chen'] }),
    characters: {
      maya_chen: {
        ...createEmptyBible(),
        name: 'Maya Chen',
        age: 27,
        pronouns: 'she/her',
        appearance: 'Flour on an apron.',
        bio: 'Runs the evening shift at the corner café in {{city}}.',
        statPreference: 'charm',
      } satisfies CharacterBible,
    },
    protagonist: {
      ...createSetupDraft(city, [], 1).protagonist,
      name: 'Wren',
      pronouns: 'she/her',
    },
  };
  const snapshot = buildNewGameSnapshot(draft, city, 1);
  const maya = snapshot.cast.maya_chen!;
  maya.metProtagonist = true;
  maya.gaveContactInfo = true;
  maya.protagonistRelationship = {
    status: 'Friend',
    summary: 'Trusts Wren with the café keys.',
    details: 'They have worked a few shifts together.',
  };
  return buildGameSave(snapshot, { id: 'save_message_test', now: 1 });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('message thread helpers', () => {
  it('appends and updates messages immutably with collision-safe ids', () => {
    const save = makeSave();
    const ids = getThreadMessages(save, 'maya_chen').map((message) => message.id);
    const firstId = createPhoneMessageId(ids, 1, 'morning');
    expect(firstId).toBe('msg_d1_morning');
    expect(createPhoneMessageId([firstId], 1, 'morning')).toBe('msg_d1_morning_2');

    const withPlayer = appendPhoneMessage(save, 'maya_chen', {
      id: firstId,
      from: 'player',
      text: 'Hi Maya.',
      day: 1,
      slot: 'morning',
      replyState: 'pending',
    });
    expect(save.threads).toBeUndefined();
    expect(getThreadMessages(withPlayer, 'maya_chen')).toHaveLength(1);

    const replied = updatePhoneMessage(withPlayer, 'maya_chen', firstId, {
      replyState: 'replied',
    });
    expect(getThreadMessages(replied, 'maya_chen')[0]).toEqual({
      id: firstId,
      from: 'player',
      text: 'Hi Maya.',
      day: 1,
      slot: 'morning',
      replyState: 'replied',
    });
    const failed = updatePhoneMessage(withPlayer, 'maya_chen', firstId, {
      replyState: 'failed',
      replyError: 'Offline.',
    });
    expect(getThreadMessages(failed, 'maya_chen')[0]!.replyError).toBe('Offline.');
    const retried = updatePhoneMessage(failed, 'maya_chen', firstId, {
      replyState: 'pending',
      replyError: undefined,
    });
    expect(getThreadMessages(retried, 'maya_chen')[0]).not.toHaveProperty('replyError');
    expect(updatePhoneMessage(withPlayer, 'maya_chen', 'missing', { replyState: 'replied' })).toBe(
      withPlayer,
    );
    expect(getThreadMessages(withPlayer, 'maya_chen')[0]).not.toHaveProperty('at');
  });

  it('tracks unread incoming messages and clears them per thread', () => {
    const save = makeSave();
    const legacy = appendPhoneMessage(save, 'maya_chen', {
      id: 'legacy_contact',
      from: 'contact',
      text: 'Old message.',
      day: 1,
      slot: 'morning',
    });
    // Legacy/reply messages without a read flag count as read.
    expect(hasUnreadMessages(legacy)).toBe(false);

    const unread = appendPhoneMessage(legacy, 'maya_chen', {
      id: 'new_contact',
      from: 'contact',
      text: 'Are you free?',
      day: 1,
      slot: 'midday',
      read: false,
    });
    expect(hasUnreadMessages(unread)).toBe(true);

    const read = markThreadRead(unread, 'maya_chen');
    expect(hasUnreadMessages(read)).toBe(false);
    expect(getThreadMessages(read, 'maya_chen')).toMatchObject([
      { id: 'legacy_contact' },
      { id: 'new_contact', read: true },
    ]);
    expect(getThreadMessages(read, 'maya_chen')[0]).not.toHaveProperty('read');
    expect(markThreadRead(read, 'maya_chen')).toBe(read);
  });

  it('anchors legacy real-time messages to the current in-game clock when reading', () => {
    const save = makeSave();
    const legacy = {
      ...save,
      clock: { day: 4, slot: 'evening' as const },
      threads: {
        maya_chen: {
          characterId: 'maya_chen',
          messages: [
            {
              id: 'old_1',
              from: 'contact' as const,
              text: 'See you soon.',
              at: 1797722233290,
            },
          ],
        },
      },
    } as unknown as GameSave;
    expect(getThreadMessages(legacy, 'maya_chen')).toEqual([
      { id: 'old_1', from: 'contact', text: 'See you soon.', day: 4, slot: 'evening' },
    ]);
    // Rewriting the thread drops the legacy real-time field.
    const updated = updatePhoneMessage(legacy, 'maya_chen', 'old_1', { text: 'Rewritten.' });
    expect(updated.threads?.maya_chen?.messages[0]).not.toHaveProperty('at');
  });
});

describe('message reply prompt and parser', () => {
  it('builds a Markdown character/contact/conversation prompt with the latest player message', () => {
    const save = makeSave();
    const first = appendPhoneMessage(save, 'maya_chen', {
      id: 'm1',
      from: 'contact',
      text: 'Hey, you around later?',
      day: 1,
      slot: 'morning',
    });
    const second = appendPhoneMessage(first, 'maya_chen', {
      id: 'm2',
      from: 'player',
      text: 'I can stop by the café in {{city}} after six.',
      day: 1,
      slot: 'midday',
      replyState: 'pending',
    });
    const queued = appendPhoneMessage(second, 'maya_chen', {
      id: 'm3',
      from: 'player',
      text: 'Also, should I bring the book?',
      day: 1,
      slot: 'afternoon',
      replyState: 'pending',
    });
    const prompt = buildMessageReplyPrompt(queued, 'maya_chen', 'm2');
    expect(prompt.systemPrompt).toBe(messageReplySystemPrompt());
    expect(prompt.messages).toHaveLength(2);
    expect(prompt.userPrompt).toContain('## City & Style');
    expect(prompt.userPrompt).toContain('**Premise:**');
    expect(prompt.userPrompt).toContain(`**Tone:**`);
    expect(prompt.userPrompt).toContain('<!-- id: maya_chen -->');
    expect(prompt.userPrompt).toContain('## Character: Maya Chen (27, she/her');
    expect(prompt.userPrompt).toContain('* **Physical:** Flour on an apron.');
    expect(prompt.userPrompt).toContain('## Contact State');
    expect(prompt.userPrompt).toContain('How Maya Chen sees Wren');
    expect(prompt.userPrompt).toContain('Friend — Trusts Wren with the café keys.');
    expect(prompt.userPrompt).toContain('**Affinity:** 0 (-100 to 100)');
    expect(prompt.userPrompt).toContain('## Message History');
    expect(prompt.userPrompt).toContain('No previous message history yet.');
    expect(prompt.userPrompt).toContain('## Recent Messages');
    expect(prompt.userPrompt).toContain('**Maya Chen:** Hey, you around later?');
    expect(prompt.userPrompt).toContain(
      '**You:** I can stop by the café in Lantern City after six.',
    );
    expect(prompt.userPrompt).not.toContain('should I bring the book');
    expect(prompt.userPrompt).not.toContain('"bible"');

    expect(() => buildMessageReplyPrompt(queued, 'ghost', 'm2')).toThrow('not part of this run');
    expect(() => buildMessageReplyPrompt(queued, 'maya_chen', 'missing')).toThrow(
      'not part of this thread',
    );
    expect(() => buildMessageReplyPrompt(queued, 'maya_chen', 'm1')).toThrow(
      'only be written for a player message',
    );
  });

  it('parses 1-3 reply texts, tags city names and clamps long messages', () => {
    const parsed = parseMessageReply(
      JSON.stringify({
        messages: [{ text: '  See you in Lantern City.  ' }, { text: 'Bring tea.' }],
      }),
      'Lantern City',
    );
    expect(parsed.messages).toEqual(['See you in {{city}}.', 'Bring tea.']);
    expect(
      parseMessageReply(JSON.stringify({ messages: [{ text: 'x'.repeat(500) }] }), 'Lantern City')
        .messages[0],
    ).toHaveLength(MESSAGE_REPLY_TEXT_MAX);

    expect(() => parseMessageReply('nope', 'Lantern City')).toThrow('not valid JSON');
    expect(() => parseMessageReply('[]', 'Lantern City')).toThrow('JSON object');
    expect(() => parseMessageReply('{}', 'Lantern City')).toThrow('"messages" array');
    expect(() => parseMessageReply('{"messages":[]}', 'Lantern City')).toThrow('1 to 3 entries');
    expect(() =>
      parseMessageReply(
        JSON.stringify({
          messages: [{ text: 'One' }, { text: 'Two' }, { text: 'Three' }, { text: 'Four' }],
        }),
        'Lantern City',
      ),
    ).toThrow('1 to 3 entries');
    expect(() => parseMessageReply('{"messages":["nope"]}', 'Lantern City')).toThrow(
      'must be an object with "text"',
    );
    expect(() => parseMessageReply('{"messages":[{"text":" "}]}', 'Lantern City')).toThrow(
      'non-empty string',
    );
  });

  it('sends the prompt, accepts a reply, and repairs one unusable reply', async () => {
    const save = makeSave();
    const withPlayer = appendPhoneMessage(save, 'maya_chen', {
      id: 'm1',
      from: 'player',
      text: 'Still on for later?',
      day: 1,
      slot: 'morning',
      replyState: 'pending',
    });
    let calls = 0;
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async () => {
      calls += 1;
      if (calls === 1) return reply('{"messages":[]}');
      return reply(
        JSON.stringify({
          messages: [{ text: 'Yes — meet me at Lantern City around six.' }],
        }),
      );
    });
    const result = await requestMessageReply({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      signal: new AbortController().signal,
      save: withPlayer,
      contactId: 'maya_chen',
      upToMessageId: 'm1',
      cityName: 'Lantern City',
    });
    expect(calls).toBe(2);
    expect(result.response.messages).toEqual(['Yes — meet me at {{city}} around six.']);
    const body = JSON.parse(requestSpy.mock.calls[0]![0].body ?? '{}') as {
      messages: { role: string; content: string }[];
    };
    expect(body.messages[0]!.content).toBe(messageReplySystemPrompt());
    expect(body.messages[1]!.content).toContain('**You:** Still on for later?');
    const repaired = JSON.parse(requestSpy.mock.calls[1]![0].body ?? '{}') as {
      messages: { role: string; content: string }[];
    };
    expect(repaired.messages).toHaveLength(4);
    expect(repaired.messages[3]!.content).toContain('messages must contain 1 to 3 entries');
  });
});
