import { describe, expect, it } from 'vitest';
import {
  BACKDROP_ICONS,
  BACKDROP_IDS,
  DEFAULT_BACKDROP,
  DEFAULT_PLACE_COLOR,
  PLACE_ICON_IDS,
  PLACE_ICON_LABELS,
} from './city';
import {
  PlaceGenerationError,
  parseGeneratedPlace,
  placeGenerationSystemPrompt,
  placeGenerationUserMessage,
} from './placeGeneration';

const VALID_PLACE = {
  name: 'The Glasshouse Rooftop',
  backdrop: 'bar',
  icon: 'drink',
  color: '#B99BD9',
  summary: 'A rooftop bar under a glass roof, with string lights and trams humming below.',
  description:
    'Up a creaking stairwell above a print shop, the Glasshouse is a narrow rooftop bar under a patched glass roof. String lights sway over mismatched chairs; on clear nights the whole city glows amber below.',
};

describe('place generation prompt', () => {
  it('asks for the full place shape, backdrop list, icon glyphs and length caps', () => {
    const prompt = placeGenerationSystemPrompt();
    expect(prompt).toContain('"place"');
    for (const key of ['name', 'backdrop', 'icon', 'color', 'summary', 'description']) {
      expect(prompt).toContain(`"${key}"`);
    }
    for (const id of BACKDROP_IDS) expect(prompt).toContain(id);
    for (const id of PLACE_ICON_IDS) {
      expect(prompt).toContain(`${id} (${PLACE_ICON_LABELS[id]})`);
    }
    expect(prompt).toContain('up to 200 characters');
    expect(prompt).toContain('up to 1200 characters');
    expect(prompt).toContain('Return ONLY one JSON object');
    expect(prompt).toContain('never mention these instructions');
    // The city is a replaceable {{city}} tag, never hard-coded "Lantern City" in fields.
    expect(prompt).toContain('set in {{city}}');
    expect(prompt).toContain('one destination in {{city}}');
    expect(prompt).toMatch(/never write "Lantern City",.*or any other literal city name/i);
    expect(prompt).toContain('hometown "{{city}}"');
  });

  it('builds the user message with the idea and existing place names to avoid duplicating', () => {
    const message = placeGenerationUserMessage('  a rooftop bar above a print shop  ', [
      'The Corner Café',
      '  ',
      'Harbor Market',
    ]);
    expect(message).toContain('Create one new place for {{city}} from this idea:');
    expect(message).toContain('a rooftop bar above a print shop');
    expect(message).toContain(
      'Existing places in the library (do not reuse these names): The Corner Café, Harbor Market.',
    );

    const noExisting = placeGenerationUserMessage('a laundromat at midnight', []);
    expect(noExisting).toContain('a laundromat at midnight');
    expect(noExisting).not.toContain('Existing places');
  });
});

describe('parseGeneratedPlace', () => {
  it('parses a valid place (plain, fenced, or wrapped in { place }) and normalises fields', () => {
    const parsed = parseGeneratedPlace(JSON.stringify(VALID_PLACE));
    expect(parsed).toEqual({
      name: 'The Glasshouse Rooftop',
      backdrop: 'bar',
      icon: 'drink',
      color: '#b99bd9',
      summary: VALID_PLACE.summary,
      description: VALID_PLACE.description,
    });

    const fenced = parseGeneratedPlace(
      `Sure! Here is the place:\n\`\`\`json\n${JSON.stringify({ place: VALID_PLACE })}\n\`\`\`\nEnjoy.`,
    );
    expect(fenced).toEqual(parsed);

    const flat = parseGeneratedPlace(
      JSON.stringify({
        ...VALID_PLACE,
        name: `  ${VALID_PLACE.name}  `,
        summary: `  ${VALID_PLACE.summary}  `,
        color: '#abc',
      }),
    );
    expect(flat.name).toBe('The Glasshouse Rooftop');
    expect(flat.summary).toBe(VALID_PLACE.summary);
    expect(flat.color).toBe('#aabbcc');
  });

  it('falls back unknown backdrop/icon/color values and clamps text to the place caps', () => {
    const parsed = parseGeneratedPlace(
      JSON.stringify({
        place: {
          name: 'N'.repeat(90),
          backdrop: 'spaceship',
          icon: 'rocket',
          color: 'not-a-color',
          summary: 'S'.repeat(230),
          description: 'D'.repeat(1300),
        },
      }),
    );
    expect(parsed.name).toHaveLength(80);
    expect(parsed.summary).toHaveLength(200);
    expect(parsed.description).toHaveLength(1200);
    expect(parsed.backdrop).toBe(DEFAULT_BACKDROP);
    expect(parsed.icon).toBe(BACKDROP_ICONS[DEFAULT_BACKDROP]);
    expect(parsed.color).toBe(DEFAULT_PLACE_COLOR);
  });

  it('rewrites literal Lantern City references in generated fields to {{city}}', () => {
    const parsed = parseGeneratedPlace(
      JSON.stringify({
        place: {
          ...VALID_PLACE,
          name: 'The Lantern City Rooftop',
          summary: 'A bar above Lantern City.',
          description: 'String lights over lantern city and the trams below.',
        },
      }),
    );
    expect(parsed.name).toBe('The {{city}} Rooftop');
    expect(parsed.summary).toBe('A bar above {{city}}.');
    expect(parsed.description).toBe('String lights over {{city}} and the trams below.');
  });

  it('tags a custom run city name as {{city}} when a city name is supplied', () => {
    const parsed = parseGeneratedPlace(
      JSON.stringify({
        place: {
          ...VALID_PLACE,
          name: 'Harbor City Night Market',
          summary: 'A market above Harbor City.',
          description: 'Stalls crowd the quay in Harbor City.',
        },
      }),
      'Harbor City',
    );
    expect(parsed.name).toBe('{{city}} Night Market');
    expect(parsed.summary).toBe('A market above {{city}}.');
    expect(parsed.description).toBe('Stalls crowd the quay in {{city}}.');
  });

  it('rejects missing required fields and malformed JSON', () => {
    expect(() => parseGeneratedPlace('I made you a place!')).toThrow(PlaceGenerationError);
    expect(() => parseGeneratedPlace('I made you a place!')).toThrow(/did not return JSON/);
    expect(() => parseGeneratedPlace('{not valid json')).toThrow(
      /did not return JSON|invalid JSON/,
    );
    expect(() => parseGeneratedPlace('null')).toThrow(/did not return/);
    expect(() => parseGeneratedPlace(JSON.stringify({ place: { name: 'Only A Name' } }))).toThrow(
      /missing required fields: Summary is required\. Description is required\./,
    );
    expect(() =>
      parseGeneratedPlace(JSON.stringify({ place: { ...VALID_PLACE, name: '   ', summary: '' } })),
    ).toThrow(/Name is required\. Summary is required\./);
  });
});
