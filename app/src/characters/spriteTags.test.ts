import { describe, expect, it } from 'vitest';
import { createEmptyBible } from './bible';
import {
  buildAppearanceTagsMessages,
  buildOutfitTagsMessages,
  parseAppearanceTagsResponse,
  parseOutfitTagsResponse,
  spriteAppearanceTagsSystemPrompt,
  spriteOutfitTagsSystemPrompt,
} from './spriteTags';

function makeBible() {
  const bible = createEmptyBible();
  bible.name = 'Maya Chen';
  bible.age = 27;
  bible.pronouns = 'she/her';
  bible.appearance = 'Tall, dark bob, paint-stained sleeves, relaxed workwear.';
  bible.bio = 'Runs the evening shift at a cafe in {{city}}.';
  bible.personality = 'Loves pottery and strong black tea.';
  bible.voice = 'Warm and understated.';
  bible.romance = 'Slow to open up.';
  bible.sexuality = 'Private boundary that should not be sent.';
  return bible;
}

describe('spriteTags', () => {
  it('builds the appearance-tags prompt and focused profile message', () => {
    const system = spriteAppearanceTagsSystemPrompt();
    expect(system).toContain('booru-style image-generation tags');
    expect(system).toContain('A list of comma separated appearance tags.');
    expect(system).toContain('`{shade}_{colour}_hair`');
    expect(system).toContain('"appearance"');
    expect(system).not.toContain('"outfit4"');

    const messages = buildAppearanceTagsMessages(makeBible());
    expect(messages).toHaveLength(2);
    expect(messages[0]).toEqual({ role: 'system', content: system });
    expect(messages[1]!.role).toBe('user');
    const profile = messages[1]!.content;
    expect(profile).toContain('## Character: Maya Chen (27, she/her)');
    expect(profile).toContain('Tall, dark bob, paint-stained sleeves, relaxed workwear.');
    expect(profile).toContain('### Bio');
    expect(profile).toContain('Runs the evening shift at a cafe in the city.');
    expect(profile).toContain('### Personality');
    expect(profile).toContain('Loves pottery and strong black tea.');
    expect(profile).not.toContain('{{city}}');
    expect(profile).not.toContain('Warm and understated');
    expect(profile).not.toContain('Private boundary that should not be sent');
  });

  it('builds the outfit-tags prompt with saved appearance tags and the outfit description', () => {
    const system = spriteOutfitTagsSystemPrompt();
    expect(system).toContain('A list of comma separated outfit tags.');
    expect(system).toContain('black_denim_miniskirt');
    expect(system).toContain('"outfit"');
    expect(system).toContain('outfit description');

    const messages = buildOutfitTagsMessages({
      bible: makeBible(),
      appearanceTags: 'dark_brown_hair, brown_eyes, medium_hair',
      outfitName: 'Rainy Day',
      description: 'Navy trench coat, yellow rain boots, and a plaid scarf.',
    });
    expect(messages[0]).toEqual({ role: 'system', content: system });
    const profile = messages[1]!.content;
    expect(profile).toContain('### Saved appearance tags');
    expect(profile).toContain('dark_brown_hair, brown_eyes, medium_hair');
    expect(profile).toContain('### Outfit');
    expect(profile).toContain('Name: Rainy Day');
    expect(profile).toContain(
      'Player description: Navy trench coat, yellow rain boots, and a plaid scarf.',
    );
    expect(profile).not.toContain('{{city}}');

    const blank = buildOutfitTagsMessages({
      bible: makeBible(),
      appearanceTags: '',
      outfitName: 'Everyday',
      description: '   ',
    });
    expect(blank[1]!.content).toContain('not generated yet');
    expect(blank[1]!.content).toContain('none provided');
  });

  it('parses appearance and outfit tag replies and rejects empty/invalid JSON', () => {
    expect(
      parseAppearanceTagsResponse(
        [
          'Here you go:',
          '```json',
          JSON.stringify({ appearance: '  dark_bob, brown_eyes  ' }),
          '```',
        ].join('\n'),
      ),
    ).toBe('dark_bob, brown_eyes');
    expect(
      parseAppearanceTagsResponse(
        JSON.stringify({ appearance: 'appearance: dark_bob, brown_eyes' }),
      ),
    ).toBe('dark_bob, brown_eyes');

    expect(
      parseOutfitTagsResponse(
        JSON.stringify({ outfit: 'outfit: red_dress, black_heels' }),
        'Formal',
      ),
    ).toBe('red_dress, black_heels');
    expect(
      parseOutfitTagsResponse(
        JSON.stringify({ outfit: 'Formal: red_dress, black_heels' }),
        'Formal',
      ),
    ).toBe('red_dress, black_heels');
    expect(parseOutfitTagsResponse(JSON.stringify({ outfit: 'red_dress, black_heels' }))).toBe(
      'red_dress, black_heels',
    );

    expect(() => parseAppearanceTagsResponse('nope')).toThrow('did not return JSON');
    expect(() => parseAppearanceTagsResponse('{ "appearance": }')).toThrow('returned invalid JSON');
    expect(() => parseAppearanceTagsResponse('[]')).toThrow('did not return JSON');
    expect(() => parseAppearanceTagsResponse(JSON.stringify({ appearance: '   ' }))).toThrow(
      'appearance must be a non-empty string.',
    );
    expect(() => parseOutfitTagsResponse(JSON.stringify({ outfit: '' }))).toThrow(
      'outfit must be a non-empty string.',
    );
    expect(() => parseOutfitTagsResponse(JSON.stringify({ appearance: 'x' }))).toThrow(
      'outfit must be a non-empty string.',
    );
  });
});
