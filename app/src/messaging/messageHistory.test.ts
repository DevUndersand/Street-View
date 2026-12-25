import { afterEach, describe, expect, it, vi } from 'vitest';
import { platform } from '@/platform';
import { createEmptyBible } from '@/characters/bible';
import { createDefaultCity } from '@/city/city';
import type { EngineConnection } from '@/engine/connections';
import { buildGameSave, type GameSave } from '@/repositories/saveRepo';
import { normalizeSettings } from '@/schemas';
import { buildNewGameSnapshot, createSetupDraft, type SetupDraft } from '@/wizard/setup';
import {
  buildMessageHistoryPrompt,
  messageHistorySystemPrompt,
  parseMessageHistory,
  requestMessageHistory,
} from './messageHistory';
import {
  applyMessageHistory,
  appendPhoneMessage,
  getMessageHistory,
  getMessageHistoryCount,
  getRecentThreadMessages,
  getStoredRecentMessages,
  MESSAGE_HISTORY_MAX,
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
        bio: 'Runs the evening shift at a café in {{city}}.',
        statPreference: 'charm',
      },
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
  return buildGameSave(snapshot, { id: 'save_history_test', now: 1 });
}

function threadWithMessages(): GameSave {
  let save = makeSave();
  save = appendPhoneMessage(save, 'maya_chen', {
    id: 'm1',
    from: 'player',
    text: 'Hey Maya, how is the café?',
    day: 1,
    slot: 'morning',
    replyState: 'replied',
  });
  save = appendPhoneMessage(save, 'maya_chen', {
    id: 'm2',
    from: 'contact',
    text: 'Busy but good in {{city}}.',
    day: 1,
    slot: 'morning',
  });
  save = appendPhoneMessage(save, 'maya_chen', {
    id: 'm3',
    from: 'player',
    text: 'Want to meet at The Corner Café tomorrow?',
    day: 1,
    slot: 'afternoon',
    replyState: 'replied',
  });
  return save;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('message history storage and recent batches', () => {
  it('tracks messages since the last update and preserves summaries when appending', () => {
    let save = threadWithMessages();
    expect(getMessageHistory(save, 'maya_chen')).toBe('');
    expect(getMessageHistoryCount(save, 'maya_chen')).toBe(0);
    expect(getRecentThreadMessages(save, 'maya_chen')).toHaveLength(3);
    expect(getStoredRecentMessages(save, 'maya_chen')).toBe('');

    // Fold the first three messages into history at home-hub end.
    save = applyMessageHistory(
      save,
      'maya_chen',
      'Maya chatted with Wren about the café and they planned to meet there tomorrow.',
      '**You:** Hey Maya, how is the café?\n\n**Maya Chen:** Busy but good in {{city}}.\n\n**You:** Want to meet at The Corner Café tomorrow?',
      3,
    );
    expect(getMessageHistory(save, 'maya_chen')).toContain('planned to meet');
    expect(getMessageHistoryCount(save, 'maya_chen')).toBe(3);
    expect(getRecentThreadMessages(save, 'maya_chen')).toEqual([]);
    expect(getStoredRecentMessages(save, 'maya_chen')).toContain('Busy but good');

    // New messages after the update form the next recent batch; summary fields survive.
    save = appendPhoneMessage(save, 'maya_chen', {
      id: 'm4',
      from: 'player',
      text: 'See you at six.',
      day: 2,
      slot: 'afternoon',
      replyState: 'pending',
    });
    expect(getMessageHistory(save, 'maya_chen')).toContain('planned to meet');
    expect(getMessageHistoryCount(save, 'maya_chen')).toBe(3);
    expect(getRecentThreadMessages(save, 'maya_chen').map((m) => m.id)).toEqual(['m4']);
    expect(getStoredRecentMessages(save, 'maya_chen')).toContain('Busy but good');
  });
});

describe('message history prompt and parser', () => {
  it('builds a Markdown prompt from previous history and only the recent batch', () => {
    let save = threadWithMessages();
    save = applyMessageHistory(
      save,
      'maya_chen',
      'Maya and Wren talked about the café and planned to meet at The Corner Café tomorrow.',
      '**You:** Hey Maya, how is the café?\n\n**Maya Chen:** Busy but good in {{city}}.',
      2,
    );
    const prompt = buildMessageHistoryPrompt(save, 'maya_chen');
    expect(prompt.systemPrompt).toBe(messageHistorySystemPrompt());
    expect(prompt.messages).toHaveLength(2);
    expect(prompt.cityName).toBe('St. Clair Falls');
    expect(prompt.contactName).toBe('Maya Chen');
    expect(prompt.throughMessageCount).toBe(3);
    expect(prompt.recentTranscript).toContain('Want to meet at The Corner Café tomorrow?');
    expect(prompt.userPrompt).toContain('## City & Style');
    expect(prompt.userPrompt).toContain('<!-- id: maya_chen -->');
    expect(prompt.userPrompt).toContain('## Character: Maya Chen (27, she/her)');
    expect(prompt.userPrompt).toContain('## Previous Message History');
    expect(prompt.userPrompt).toContain('planned to meet at The Corner Café tomorrow');
    expect(prompt.userPrompt).toContain('## Recent Messages');
    expect(prompt.userPrompt).toContain('**You:** Want to meet at The Corner Café tomorrow?');
    // Older messages already folded into history are not repeated verbatim.
    expect(prompt.userPrompt).not.toContain('**Maya Chen:** Busy but good');
    expect(prompt.userPrompt).not.toContain('"bible"');

    expect(() => buildMessageHistoryPrompt(makeSave(), 'maya_chen')).toThrow('no new messages');
    expect(() => buildMessageHistoryPrompt(save, 'ghost')).toThrow('not part of this run');
  });

  it('parses and tags the updated history and clamps its length', () => {
    expect(
      parseMessageHistory(
        JSON.stringify({ messageHistory: '  They plan to meet in Lantern City at six.  ' }),
        'Lantern City',
      ).messageHistory,
    ).toBe('They plan to meet in {{city}} at six.');
    expect(
      parseMessageHistory(
        JSON.stringify({ messageHistory: 'x'.repeat(MESSAGE_HISTORY_MAX + 50) }),
        'Lantern City',
      ).messageHistory,
    ).toHaveLength(MESSAGE_HISTORY_MAX);

    expect(() => parseMessageHistory('nope', 'Lantern City')).toThrow('not valid JSON');
    expect(() => parseMessageHistory('[]', 'Lantern City')).toThrow('JSON object');
    expect(() => parseMessageHistory('{}', 'Lantern City')).toThrow(
      'non-empty "messageHistory" string',
    );
    expect(() => parseMessageHistory('{"messageHistory":"   "}', 'Lantern City')).toThrow(
      'non-empty "messageHistory" string',
    );
  });

  it('requests the summary, repairs once, and returns the recent transcript and count', async () => {
    const save = threadWithMessages();
    let calls = 0;
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async () => {
      calls += 1;
      if (calls === 1) return reply('{"messageHistory":""}');
      return reply(
        JSON.stringify({
          messageHistory: 'Maya and Wren talked about her shift and made plans.',
        }),
      );
    });
    const result = await requestMessageHistory({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      signal: new AbortController().signal,
      save,
      contactId: 'maya_chen',
      cityName: 'Lantern City',
    });
    expect(calls).toBe(2);
    expect(result.messageHistory).toBe('Maya and Wren talked about her shift and made plans.');
    expect(result.throughMessageCount).toBe(3);
    expect(result.recentTranscript).toContain('**Maya Chen:** Busy but good in {{city}}.');
    const firstBody = JSON.parse(requestSpy.mock.calls[0]![0].body ?? '{}') as {
      messages: { role: string; content: string }[];
    };
    expect(firstBody.messages[0]!.content).toBe(messageHistorySystemPrompt());
    expect(firstBody.messages[1]!.content).toContain('## Recent Messages');
    const secondBody = JSON.parse(requestSpy.mock.calls[1]![0].body ?? '{}') as {
      messages: { role: string; content: string }[];
    };
    expect(secondBody.messages).toHaveLength(4);
    expect(secondBody.messages[3]!.content).toContain('non-empty "messageHistory" string');
  });
});
