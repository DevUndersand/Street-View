import { describe, expect, it } from 'vitest';
import { parseGeneratedCharacter } from '@/characters/characterImport';
import { parseGeneratedMinorCharacters } from '@/characters/minorGeneration';
import { parseGeneratedPlace } from '@/city/placeGeneration';
import { parseCharacterCalendar } from '@/wizard/generationPass';
import { parseRelationshipDecide, parseRelationshipPair } from '@/wizard/relationshipPrefill';
import { containsJsonObject, stripToJsonObject } from './modelJson';

describe('model JSON extraction', () => {
  it('drops prose before the first { and after the last }', () => {
    expect(
      stripToJsonObject('Sure! Here is the result: {"a": 1, "b": {"c": 2}} Hope that helps!'),
    ).toBe('{"a": 1, "b": {"c": 2}}');
    expect(stripToJsonObject('```json\n{"a": 1}\n```')).toBe('{"a": 1}');
    expect(stripToJsonObject('  {"a": 1} extra {not included')).toBe('{"a": 1}');
    expect(containsJsonObject('prefix {"a": 1} suffix')).toBe(true);
  });

  it('leaves responses without a braced object unchanged (trimmed)', () => {
    expect(stripToJsonObject('  not json at all  ')).toBe('not json at all');
    expect(stripToJsonObject('[]')).toBe('[]');
    expect(containsJsonObject('[]')).toBe(false);
  });

  it('ignores braces inside JSON strings and repairs missing trailing closers', () => {
    expect(
      stripToJsonObject('Result: {"bio": "Lives in {{city}}.", "nested": {"ok": true}} thanks'),
    ).toBe('{"bio": "Lives in {{city}}.", "nested": {"ok": true}}');

    // Missing outer closing brace after a nested object.
    expect(stripToJsonObject('{"bible": {"name": "Mina"}')).toBe('{"bible": {"name": "Mina"}}');
    // Missing nested object + array closers are appended in reverse order.
    expect(stripToJsonObject('{"items": [{"a": 1}, {"a": 2}')).toBe(
      '{"items": [{"a": 1}, {"a": 2}]}',
    );
    // A reply cut off mid-string is not auto-closed.
    expect(stripToJsonObject('{"bio": "truncated string')).toBe('{"bio": "truncated string');
    // Escaped quotes inside strings do not end the string early.
    expect(stripToJsonObject('{"text": "She said \\"hi\\" in {{city}}."}')).toBe(
      '{"text": "She said \\"hi\\" in {{city}}."}',
    );
  });
});

describe('truncated JSON recovery', () => {
  it('character parser accepts a reply that is only missing its final closing brace', () => {
    const json = JSON.stringify({
      bible: {
        name: 'Elle',
        appearance: 'Tall and steady.',
        bio: 'Works the counter in {{city}}.',
        statPreference: 'appearance',
      },
    });
    // Drop the root object's closing brace, keeping the nested bible object closed.
    const truncated = json.slice(0, -1);
    expect(parseGeneratedCharacter(truncated).name).toBe('Elle');
  });
});

describe('all LLM parsers tolerate prose around the JSON object', () => {
  it('character import/generation parser', () => {
    const json = JSON.stringify({
      bible: {
        name: 'Mina',
        appearance: 'Tall and steady.',
        bio: 'Works the counter.',
        statPreference: 'charm',
      },
    });
    expect(
      parseGeneratedCharacter(`Here you go:\n${json}\nLet me know if you need more!`).name,
    ).toBe('Mina');
  });

  it('place generation parser', () => {
    const json = JSON.stringify({
      place: {
        name: 'The Nook',
        backdrop: 'cafe',
        icon: 'coffee',
        color: '#e0a066',
        summary: 'A tiny café.',
        description: 'Warm light and two tables.',
      },
    });
    expect(parseGeneratedPlace(`Result:\n\`\`\`json\n${json}\n\`\`\`\nDone.`).name).toBe(
      'The Nook',
    );
  });

  it('minor character generation parser', () => {
    const json = JSON.stringify({
      minorCharacters: [{ name: 'Mina', summary: 'Runs the counter, quick to laugh.' }],
    });
    expect(parseGeneratedMinorCharacters(`Sure! ${json} Enjoy.`)[0]!.name).toBe('Mina');
  });

  it('relationship prefill parsers', () => {
    const pair = { a: 'a', b: 'b' };
    const decide = JSON.stringify({ knownPairs: [pair] });
    expect(parseRelationshipDecide(`Here: ${decide}`, [pair])).toEqual([pair]);
    const relation = JSON.stringify({
      aSeesB: {
        status: 'Friend',
        summary: 'Old friends.',
        details: 'They grew up on the same street and still trade books.',
      },
      bSeesA: { status: 'Unknown', summary: '' },
    });
    const parsed = parseRelationshipPair(`Response:\n${relation}\nThanks!`, pair);
    expect(parsed.aSeesB).toEqual({
      status: 'Friend',
      summary: 'Old friends.',
      details: 'They grew up on the same street and still trade books.',
    });
    expect(parsed.bSeesA).toEqual({ status: 'Unknown', summary: '', details: '' });
  });

  it('wizard generation parsers', () => {
    const json = JSON.stringify({
      calendar: [
        {
          kind: 'recurring',
          attendees: [],
          weekday: 'monday',
          time: 'morning',
          title: 'Morning shift',
          locationId: null,
          newLocation: true,
        },
        {
          kind: 'once',
          date: '2026-12-19',
          time: 'evening',
          title: 'Dinner with a friend',
          detail: '',
          summary: '',
          locationId: null,
          newLocation: true,
        },
      ],
    });
    expect(
      parseCharacterCalendar(`Below is your calendar:\n${json}\nGood luck!`, 'Lantern City'),
    ).toEqual([
      {
        id: 'ce_recurring_monday_morning',
        kind: 'recurring',
        attendees: [],
        weekday: 'monday',
        time: 'morning',
        title: 'Morning shift',
        detail: '',
        locationId: null,
        newLocation: true,
      },
      {
        id: 'ce_once_2026-12-19_evening',
        kind: 'once',
        date: '2026-12-19',
        attendees: [],
        time: 'evening',
        title: 'Dinner with a friend',
        detail: '',
        summary: '',
        locationId: null,
        newLocation: true,
      },
    ]);
  });
});
