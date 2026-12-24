import { describe, expect, it } from 'vitest';
import { CITY_TAG, CITY_TAG_RULE, DEFAULT_CITY_NAME, resolveCityTag, tagCityName } from './cityTag';

describe('city name tag', () => {
  it('replaces literal default city names with {{city}} (case-insensitively)', () => {
    expect(CITY_TAG).toBe('{{city}}');
    expect(DEFAULT_CITY_NAME).toBe('St. Clair Falls');
    expect(tagCityName('Moved to St. Clair Falls last spring.')).toBe(
      'Moved to {{city}} last spring.',
    );
    expect(tagCityName('Moved to Lantern City last spring.')).toBe(
      'Moved to {{city}} last spring.',
    );
    expect(tagCityName('a lantern city café on Lantern City’s east side')).toBe(
      'a {{city}} café on {{city}}’s east side',
    );
    expect(tagCityName('No city name here.')).toBe('No city name here.');
    expect(tagCityName('')).toBe('');
  });

  it('normalises tag spacing and casing to {{city}}', () => {
    expect(tagCityName('{{ city }} and {{CITY}} and {{city}}')).toBe(
      '{{city}} and {{city}} and {{city}}',
    );
    expect(tagCityName('Lantern City and {{ city }}')).toBe('{{city}} and {{city}}');
  });

  it('also replaces a custom city name without corrupting the inserted tag', () => {
    expect(tagCityName('A quiet street in Harbor City.', 'Harbor City')).toBe(
      'A quiet street in {{city}}.',
    );
    // The generated tag contains "city"; a custom name of "city" must not double-replace it.
    expect(tagCityName('city and Lantern City', 'city')).toBe('{{city}} and {{city}}');
    expect(
      resolveCityTag(tagCityName('Harbor City walks after dark', 'Harbor City'), 'Harbor City'),
    ).toBe('Harbor City walks after dark');
  });

  it('resolves {{city}} (any spacing/casing) to the given city name', () => {
    expect(resolveCityTag('Half of {{city}} knows.', 'Lantern City')).toBe(
      'Half of Lantern City knows.',
    );
    expect(resolveCityTag('{{ city }} / {{CITY}} / {{city}}', 'Harbor City')).toBe(
      'Harbor City / Harbor City / Harbor City',
    );
    expect(resolveCityTag('No tag here.', 'Lantern City')).toBe('No tag here.');
  });

  it('documents the tag rule for model prompts', () => {
    expect(CITY_TAG_RULE).toContain('{{city}}');
    expect(CITY_TAG_RULE).toContain('never write "Lantern City"');
    expect(CITY_TAG_RULE).toMatch(/literal city name/i);
  });
});
