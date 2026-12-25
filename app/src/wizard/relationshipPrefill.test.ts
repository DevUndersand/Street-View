import { afterEach, describe, expect, it, vi } from 'vitest';
import { platform } from '@/platform';
import { createEmptyBible, type CharacterBible } from '@/characters/bible';
import { normalizeSettings } from '@/schemas';
import type { EngineConnection } from '@/engine/connections';
import {
  candidateRelationshipPairs,
  parseRelationshipDecide,
  parseRelationshipPair,
  prefillRelationships,
  relationshipDecideMessages,
  relationshipDecideSystemPrompt,
  relationshipDensityTargetRange,
  relationshipPairMessages,
  relationshipPairSystemPrompt,
  relationshipsFromPrefill,
  type PrefillCastMember,
  type RelationshipPrefillProgress,
} from './relationshipPrefill';

const CONNECTION: EngineConnection = {
  id: 'test',
  name: 'Test provider',
  baseUrl: 'https://api.test/v1',
  model: 'test-model',
  apiKey: 'sk-test',
  updatedAt: 1,
};

function member(id: string, name: string, bible: Partial<CharacterBible> = {}): PrefillCastMember {
  return { id, name, bible: { ...createEmptyBible(), name, ...bible } };
}

const CAST = [
  member('maya_chen', 'Maya Chen', {
    age: 27,
    pronouns: 'she/her',
    appearance: 'Flour on an apron and tired eyes.',
    bio: 'Runs the evening shift at the café.',
    statPreference: 'charm',
  }),
  member('theo_park', 'Theo Park', {
    age: 29,
    pronouns: 'he/him',
    bio: 'Fixes bikes and plays chess in the park.',
  }),
  member('rin_sato', 'Rin Sato', { bio: 'Keeps the night desk at the print shop.' }),
];

function reply(content: string) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('relationship prefill helpers', () => {
  it('builds every unique unordered candidate pair in cast order', () => {
    expect(candidateRelationshipPairs(['a', 'b', 'c', 'a'])).toEqual([
      { a: 'a', b: 'b' },
      { a: 'a', b: 'c' },
      { a: 'b', b: 'c' },
    ]);
    expect(candidateRelationshipPairs(['solo'])).toEqual([]);
    expect(candidateRelationshipPairs([])).toEqual([]);
  });

  it('scales interconnectedness soft target ranges and injects them into the decide prompt', () => {
    // 12 characters = 66 potential pairs
    expect(relationshipDensityTargetRange(66, 1)).toEqual({ min: 7, max: 12 });
    expect(relationshipDensityTargetRange(66, 3)).toEqual({ min: 21, max: 30 });
    expect(relationshipDensityTargetRange(66, 5)).toEqual({ min: 48, max: 59 });
    expect(relationshipDensityTargetRange(0, 3)).toEqual({ min: 0, max: 0 });

    const allowed = candidateRelationshipPairs(['maya_chen', 'theo_park', 'rin_sato']);
    const dense = relationshipDecideMessages(CAST, allowed, 5);
    expect(dense[1]!.content).toContain('Everyone knows everyone (5/5)');
    expect(dense[1]!.content).toContain('Aim for roughly 2–3 of the 3 allowed pairs');
  });

  it('writes prompts with only the allowed ids, the full status list and the JSON contract', () => {
    const allowed = candidateRelationshipPairs(['maya_chen', 'theo_park']);
    const messages = relationshipDecideMessages(CAST.slice(0, 2), allowed);
    expect(messages[0]!.role).toBe('system');
    expect(messages[0]!.content).toBe(relationshipDecideSystemPrompt());
    expect(messages[0]!.content).toContain('"knownPairs"');
    expect(messages[0]!.content).toContain('"aStatus"');
    expect(messages[0]!.content).toContain('"bStatus"');
    expect(messages[0]!.content).toContain('ONLY exact character ids');
    expect(messages[1]!.role).toBe('user');
    expect(messages[1]!.content).toContain('## Selected Cast');
    expect(messages[1]!.content).toContain('## Interconnectedness');
    expect(messages[1]!.content).toContain('Balanced (3/5)');
    expect(messages[1]!.content).toContain('## Allowed Pairs');
    expect(messages[1]!.content).toContain('* a: maya_chen | b: theo_park');
    expect(messages[1]!.content).toContain('<!-- id: maya_chen -->');
    expect(messages[1]!.content).toContain('<!-- id: theo_park -->');
    expect(messages[1]!.content).toContain('### Maya Chen (27, she/her)');
    expect(messages[1]!.content).toContain('* **Bio:** Runs the evening shift at the café.');
    expect(messages[1]!.content).not.toContain('### Appearance');
    expect(messages[1]!.content).not.toContain('Most attracted to:');
    expect(messages[1]!.content).not.toContain('"bible"');
    expect(messages[1]!.content).not.toContain('"appearance"');
    expect(messages[1]!.content).not.toMatch(/^\s*\{/);

    for (const status of [
      'Unknown',
      'Acquaintance',
      'Friend',
      'Enemy',
      'Rival',
      'Lover',
      'Family',
    ]) {
      expect(messages[0]!.content).toContain(status);
    }
    const pairMessages = relationshipPairMessages(CAST[0]!, CAST[1]!);
    expect(pairMessages[0]!.content).toBe(relationshipPairSystemPrompt());
    expect(pairMessages[0]!.content).toContain('"aSeesB"');
    expect(pairMessages[0]!.content).toContain('"bSeesA"');
    expect(pairMessages[0]!.content).toContain('"details"');
    expect(pairMessages[0]!.content).toContain('1000 characters');
    expect(pairMessages[1]!.content).toContain('## Character A');
    expect(pairMessages[1]!.content).toContain('## Character B');
    expect(pairMessages[1]!.content).toContain('<!-- id: maya_chen -->');
    expect(pairMessages[1]!.content).toContain('<!-- id: theo_park -->');
    expect(pairMessages[1]!.content).toContain('## Character: Maya Chen (27, she/her');
    expect(pairMessages[1]!.content).toContain('## Character: Theo Park (29, he/him');
    expect(pairMessages[1]!.content).toContain('Runs the evening shift at the café.');
    expect(pairMessages[1]!.content).not.toContain('"bible"');
    expect(pairMessages[1]!.content).not.toMatch(/^\s*\{/);
  });

  it('parses known pairs in canonical allowed orientation (swapping statuses) and rejects invalid replies', () => {
    const allowed = candidateRelationshipPairs(['a', 'b', 'c']);
    expect(parseRelationshipDecide('{"knownPairs":[]}', allowed)).toEqual([]);
    // Swapped ids map back to canonical orientation AND swap aStatus/bStatus.
    expect(
      parseRelationshipDecide(
        '{"knownPairs":[{"a":"b","b":"a","aStatus":"Rival","bStatus":"Friend"},{"a":"a","b":"c","aStatus":"Acquaintance","bStatus":"Unknown"}]}',
        allowed,
      ),
    ).toEqual([
      { a: 'a', b: 'b', aStatus: 'Friend', bStatus: 'Rival' },
      { a: 'a', b: 'c', aStatus: 'Acquaintance', bStatus: 'Unknown' },
    ]);

    expect(() => parseRelationshipDecide('not json', allowed)).toThrow('valid JSON');
    expect(() => parseRelationshipDecide('[]', allowed)).toThrow('JSON object');
    expect(() => parseRelationshipDecide('{}', allowed)).toThrow('"knownPairs"');
    expect(() => parseRelationshipDecide('{"knownPairs":"nope"}', allowed)).toThrow('"knownPairs"');
    expect(() =>
      parseRelationshipDecide(
        '{"knownPairs":[{"a":"a","b":"zzz","aStatus":"Friend","bStatus":"Friend"}]}',
        allowed,
      ),
    ).toThrow('not an allowed pair');
    expect(() =>
      parseRelationshipDecide(
        '{"knownPairs":[{"a":"a","b":"a","aStatus":"Friend","bStatus":"Friend"}]}',
        allowed,
      ),
    ).toThrow('two different character ids');
    expect(() =>
      parseRelationshipDecide(
        '{"knownPairs":[{"a":"a","b":"b","aStatus":"Bestie","bStatus":"Friend"}]}',
        allowed,
      ),
    ).toThrow('aStatus must be one of');
    expect(() =>
      parseRelationshipDecide(
        '{"knownPairs":[{"a":"a","b":"b","aStatus":"Friend","bStatus":"Friend"},{"a":"b","b":"a","aStatus":"Friend","bStatus":"Friend"}]}',
        allowed,
      ),
    ).toThrow('more than once');
  });

  it('parses one pair reply, normalizes summaries/details and rejects invalid directions', () => {
    const pair = { a: 'a', b: 'b' };
    const parsed = parseRelationshipPair(
      JSON.stringify({
        aSeesB: {
          status: 'Friend',
          summary: '  They   share   shifts.  ',
          details: '  They   have   worked   together   for   a   year.  ',
        },
        bSeesA: { status: 'Unknown', summary: '' },
      }),
      pair,
    );
    expect(parsed).toEqual({
      a: 'a',
      b: 'b',
      aSeesB: {
        status: 'Friend',
        summary: 'They share shifts.',
        details: 'They have worked together for a year.',
      },
      bSeesA: { status: 'Unknown', summary: '', details: '' },
    });

    // Summaries cap at 240 and details at 1000; missing fields default to empty.
    const long = parseRelationshipPair(
      JSON.stringify({
        aSeesB: {
          status: 'Rival',
          summary: 'x'.repeat(300),
          details: 'y'.repeat(1100),
        },
        bSeesA: { status: 'Family' },
      }),
      pair,
    );
    expect(long.aSeesB.summary).toHaveLength(240);
    expect(long.aSeesB.details).toHaveLength(1000);
    expect(long.bSeesA).toEqual({ status: 'Family', summary: '', details: '' });

    expect(() => parseRelationshipPair('nope', pair)).toThrow('valid JSON');
    expect(() => parseRelationshipPair('{"aSeesB":{}}', pair)).toThrow(
      'aSeesB.status must be one of',
    );
    expect(() =>
      parseRelationshipPair('{"aSeesB":{"status":"Friend","summary":""}}', pair),
    ).toThrow('bSeesA must be an object');
    expect(() =>
      parseRelationshipPair(
        JSON.stringify({ aSeesB: { status: 'Bestie', summary: '' }, bSeesA: { status: 'Friend' } }),
        pair,
      ),
    ).toThrow('aSeesB.status must be one of');
    expect(() =>
      parseRelationshipPair(
        JSON.stringify({
          aSeesB: { status: 'Friend', summary: 42 },
          bSeesA: { status: 'Friend' },
        }),
        pair,
      ),
    ).toThrow('aSeesB.summary must be a string');
    expect(() =>
      parseRelationshipPair(
        JSON.stringify({
          aSeesB: { status: 'Friend', summary: 'Fine.', details: 42 },
          bSeesA: { status: 'Friend' },
        }),
        pair,
      ),
    ).toThrow('aSeesB.details must be a string');
  });
});

describe('prefillRelationships', () => {
  it('decides pairs, then summarizes each pair in order while reporting progress', async () => {
    const progress: RelationshipPrefillProgress[] = [];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async (req) => {
      const body = JSON.parse(req.body ?? '{}') as {
        messages?: { role: string; content: string }[];
      };
      const system = body.messages?.[0]?.content ?? '';
      if (system === relationshipDecideSystemPrompt()) {
        return reply(
          JSON.stringify({
            knownPairs: [
              { a: 'theo_park', b: 'maya_chen', aStatus: 'Rival', bStatus: 'Friend' },
              { a: 'maya_chen', b: 'rin_sato', aStatus: 'Acquaintance', bStatus: 'Unknown' },
            ],
          }),
        );
      }
      if (system === relationshipPairSystemPrompt()) {
        const user = body.messages?.[1]?.content ?? '';
        const profilesOnly = user.split('## Assigned Statuses')[0] ?? user;
        if (profilesOnly.includes('Theo Park') && profilesOnly.includes('Maya Chen')) {
          return reply(
            JSON.stringify({
              aSeesB: {
                status: 'Friend',
                summary: 'Likes having Theo around the café.',
                details: 'They have shared the morning rush for a year.',
              },
              bSeesA: {
                status: 'Rival',
                summary: 'Competes with Maya for the good tables.',
                details: 'She keeps taking the window tables he wants.',
              },
            }),
          );
        }
        return reply(
          JSON.stringify({
            aSeesB: {
              status: 'Acquaintance',
              summary: 'Knows Rin from the late tram.',
              details: 'They trade newspaper sections on the late tram.',
            },
            bSeesA: { status: 'Unknown', summary: '', details: '' },
          }),
        );
      }
      throw new Error(`Unexpected system prompt: ${system}`);
    });

    const result = await prefillRelationships({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      cast: CAST,
      signal: new AbortController().signal,
      onProgress: (value) => progress.push(value),
    });

    expect(requestSpy).toHaveBeenCalledTimes(3);
    expect(requestSpy.mock.calls[0]![0].url).toBe('https://api.test/v1/chat/completions');
    expect(progress).toEqual([
      { phase: 'deciding' },
      { phase: 'summarizing', index: 1, total: 2 },
      { phase: 'summarizing', index: 2, total: 2 },
    ]);
    expect(result.knownPairs).toEqual([
      { a: 'maya_chen', b: 'theo_park', aStatus: 'Friend', bStatus: 'Rival' },
      { a: 'maya_chen', b: 'rin_sato', aStatus: 'Acquaintance', bStatus: 'Unknown' },
    ]);
    expect(result.pairs).toEqual([
      {
        a: 'maya_chen',
        b: 'theo_park',
        aSeesB: {
          status: 'Friend',
          summary: 'Likes having Theo around the café.',
          details: 'They have shared the morning rush for a year.',
        },
        bSeesA: {
          status: 'Rival',
          summary: 'Competes with Maya for the good tables.',
          details: 'She keeps taking the window tables he wants.',
        },
      },
      {
        a: 'maya_chen',
        b: 'rin_sato',
        aSeesB: {
          status: 'Acquaintance',
          summary: 'Knows Rin from the late tram.',
          details: 'They trade newspaper sections on the late tram.',
        },
        bSeesA: { status: 'Unknown', summary: '', details: '' },
      },
    ]);
    // Each pair call receives its assigned statuses and other connections for context.
    const firstPairBody = JSON.parse(requestSpy.mock.calls[1]![0].body ?? '{}') as {
      messages: { content: string }[];
    };
    expect(firstPairBody.messages[1]!.content).toContain('## Character A');
    expect(firstPairBody.messages[1]!.content).toContain('## Character B');
    expect(firstPairBody.messages[1]!.content).toContain('## Assigned Statuses');
    expect(firstPairBody.messages[1]!.content).toContain('* **Maya Chen → Theo Park:** Friend');
    expect(firstPairBody.messages[1]!.content).toContain('* **Theo Park → Maya Chen:** Rival');
    expect(firstPairBody.messages[1]!.content).toContain('## Other Connections');
    expect(firstPairBody.messages[1]!.content).toContain('* Maya Chen → Rin Sato: Acquaintance');
    expect(firstPairBody.messages[1]!.content).toContain('<!-- id: maya_chen -->');
    expect(firstPairBody.messages[1]!.content).toContain('## Character: Maya Chen');
    expect(firstPairBody.messages[1]!.content).toContain('## Character: Theo Park');
    expect(firstPairBody.messages[1]!.content).not.toContain('"bible"');
  });

  it('returns empty proposals when the model picks no pairs or fewer than two characters are selected', async () => {
    const requestSpy = vi
      .spyOn(platform.http, 'request')
      .mockResolvedValueOnce(reply('{"knownPairs":[]}'));
    const progress: RelationshipPrefillProgress[] = [];
    const result = await prefillRelationships({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      cast: CAST,
      signal: new AbortController().signal,
      onProgress: (value) => progress.push(value),
    });
    expect(result).toEqual({ knownPairs: [], pairs: [] });
    expect(progress).toEqual([{ phase: 'deciding' }]);
    expect(requestSpy).toHaveBeenCalledTimes(1);

    requestSpy.mockClear();
    const solo = await prefillRelationships({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      cast: [CAST[0]!],
      signal: new AbortController().signal,
    });
    expect(solo).toEqual({ knownPairs: [], pairs: [] });
    expect(requestSpy).not.toHaveBeenCalled();
  });

  it('repairs one unusable pair reply with a retry, then throws if it is still invalid', async () => {
    let pairCalls = 0;
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async (req) => {
      const body = JSON.parse(req.body ?? '{}') as {
        messages: { role: string; content: string }[];
      };
      if (body.messages[0]!.content === relationshipDecideSystemPrompt()) {
        return reply(
          '{"knownPairs":[{"a":"maya_chen","b":"theo_park","aStatus":"Friend","bStatus":"Friend"}]}',
        );
      }
      pairCalls += 1;
      if (pairCalls === 1) {
        return reply('{"aSeesB":{"status":"Friend","summary":42},"bSeesA":{"status":"Friend"}}');
      }
      return reply(
        '{"aSeesB":{"status":"Friend","summary":"Old friends.","details":"They have known each other since school."},"bSeesA":{"status":"Friend","summary":"Old friends."}}',
      );
    });

    const result = await prefillRelationships({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      cast: CAST.slice(0, 2),
      signal: new AbortController().signal,
    });
    expect(requestSpy).toHaveBeenCalledTimes(3);
    expect(result.pairs[0]!.aSeesB).toEqual({
      status: 'Friend',
      summary: 'Old friends.',
      details: 'They have known each other since school.',
    });
    // The repair request includes the previous reply plus the validation problem.
    const repairBody = JSON.parse(requestSpy.mock.calls[2]![0].body ?? '{}') as {
      messages: { role: string; content: string }[];
    };
    expect(repairBody.messages).toHaveLength(4);
    expect(repairBody.messages[2]!.role).toBe('assistant');
    expect(repairBody.messages[3]!.content).toContain('aSeesB.summary must be a string');

    // Still invalid after the repair retry → the prefill fails.
    pairCalls = 0;
    requestSpy.mockImplementation(async (req) => {
      const body = JSON.parse(req.body ?? '{}') as { messages: { content: string }[] };
      if (body.messages[0]!.content === relationshipDecideSystemPrompt()) {
        return reply(
          '{"knownPairs":[{"a":"maya_chen","b":"theo_park","aStatus":"Friend","bStatus":"Friend"}]}',
        );
      }
      return reply('{"aSeesB":{"status":"Friend","summary":42},"bSeesA":{"status":"Friend"}}');
    });
    await expect(
      prefillRelationships({
        connection: CONNECTION,
        settings: normalizeSettings({}),
        cast: CAST.slice(0, 2),
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('aSeesB.summary must be a string');
  });

  it('rejects a pair that references an unknown character id', async () => {
    vi.spyOn(platform.http, 'request').mockResolvedValue(
      reply('{"knownPairs":[{"a":"maya_chen","b":"ghost","aStatus":"Friend","bStatus":"Friend"}]}'),
    );
    await expect(
      prefillRelationships({
        connection: CONNECTION,
        settings: normalizeSettings({}),
        cast: CAST,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('not an allowed pair');
  });
});

describe('relationshipsFromPrefill', () => {
  it('maps both directions for selected cast only and ignores other pairs', () => {
    const mapped = relationshipsFromPrefill(
      {
        knownPairs: [
          { a: 'maya_chen', b: 'theo_park', aStatus: 'Friend', bStatus: 'Rival' },
          { a: 'theo_park', b: 'ghost', aStatus: 'Enemy', bStatus: 'Enemy' },
        ],
        pairs: [
          {
            a: 'maya_chen',
            b: 'theo_park',
            aSeesB: {
              status: 'Friend',
              summary: 'Shares shifts.',
              details: 'They have worked the same counter for years.',
            },
            bSeesA: {
              status: 'Rival',
              summary: 'Wants the window tables.',
              details: 'They compete for the sunny window tables every morning.',
            },
          },
          {
            a: 'theo_park',
            b: 'ghost',
            aSeesB: { status: 'Enemy', summary: 'Bad blood.', details: 'A long story.' },
            bSeesA: { status: 'Enemy', summary: 'Bad blood.', details: 'A long story.' },
          },
        ],
      },
      ['maya_chen', 'theo_park'],
    );
    expect(mapped).toEqual({
      maya_chen: {
        theo_park: {
          status: 'Friend',
          summary: 'Shares shifts.',
          details: 'They have worked the same counter for years.',
        },
      },
      theo_park: {
        maya_chen: {
          status: 'Rival',
          summary: 'Wants the window tables.',
          details: 'They compete for the sunny window tables every morning.',
        },
      },
    });
  });
});
