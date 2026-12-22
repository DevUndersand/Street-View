import { describe, expect, it } from 'vitest';
import {
  MINOR_CHARACTER_NAME_MAX,
  MINOR_CHARACTER_SUMMARY_MAX,
  createMinorCharacter,
  createMinorCharacterId,
  minorCharactersEqual,
  normalizeMinorCharacters,
  validateMinorCharacters,
} from './minor';

describe('minor characters model', () => {
  it('creates deterministic unique ids from names', () => {
    expect(createMinorCharacterId('Mira', [])).toBe('mc_mira');
    expect(createMinorCharacterId('Mira', ['mc_mira'])).toBe('mc_mira_2');
    expect(createMinorCharacterId('  ', [])).toBe('mc_character');
    const made = createMinorCharacter('', '', ['mc_character']);
    expect(made).toEqual({ id: 'mc_character_2', name: '', summary: '' });
  });

  it('normalizes stored lists: tags city names, clamps text, drops empty rows and fixes ids', () => {
    const longName = 'N'.repeat(MINOR_CHARACTER_NAME_MAX + 20);
    const longSummary = 'S'.repeat(MINOR_CHARACTER_SUMMARY_MAX + 20);
    const normalized = normalizeMinorCharacters([
      null,
      'not a row',
      { id: 'mc_a', name: '  Mira  ', summary: '  Pulls shots in Lantern City.  ' },
      { id: 'mc_a', name: 'Duplicate id', summary: 'Fresh bread daily.' },
      { id: 'mc_empty', name: '  ', summary: '  ' },
      { name: longName, summary: longSummary },
    ]);
    expect(normalized).toHaveLength(3);
    expect(normalized[0]).toEqual({
      id: 'mc_a',
      name: 'Mira',
      summary: 'Pulls shots in {{city}}.',
    });
    expect(normalized[1]).toMatchObject({
      id: 'mc_duplicate_id',
      name: 'Duplicate id',
      summary: 'Fresh bread daily.',
    });
    expect(normalized[2]!.name).toHaveLength(MINOR_CHARACTER_NAME_MAX);
    expect(normalized[2]!.summary).toHaveLength(MINOR_CHARACTER_SUMMARY_MAX);
    expect(normalizeMinorCharacters('nope')).toEqual([]);
    expect(normalizeMinorCharacters(undefined)).toEqual([]);
  });

  it('validates required fields and maximum lengths', () => {
    expect(
      validateMinorCharacters([
        { id: 'mc_a', name: 'Mira', summary: 'Runs the counter.' },
        { id: 'mc_b', name: '', summary: '' },
        {
          id: 'mc_c',
          name: 'X'.repeat(MINOR_CHARACTER_NAME_MAX + 1),
          summary: 'Y'.repeat(MINOR_CHARACTER_SUMMARY_MAX + 1),
        },
      ]),
    ).toEqual([
      {},
      { name: 'Name is required.', summary: 'Summary is required.' },
      {
        name: `Name can be at most ${MINOR_CHARACTER_NAME_MAX} characters.`,
        summary: `Summary can be at most ${MINOR_CHARACTER_SUMMARY_MAX} characters.`,
      },
    ]);
  });

  it('compares lists by id, trimmed name and trimmed summary', () => {
    const base = [{ id: 'mc_a', name: 'Mira', summary: 'Runs the counter.' }];
    expect(
      minorCharactersEqual(base, [{ id: 'mc_a', name: ' Mira ', summary: 'Runs the counter.' }]),
    ).toBe(true);
    expect(
      minorCharactersEqual(base, [{ id: 'mc_b', name: 'Mira', summary: 'Runs the counter.' }]),
    ).toBe(false);
    expect(minorCharactersEqual(base, [])).toBe(false);
  });
});
