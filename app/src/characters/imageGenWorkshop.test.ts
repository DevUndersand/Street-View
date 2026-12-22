import { describe, expect, it } from 'vitest';
import { createEmptyBible } from './bible';
import {
  IMAGE_GEN_WORKSHOP_KEYS,
  buildImageGenWorkshopMessages,
  imageGenWorkshopSystemPrompt,
  parseImageGenWorkshopResponse,
} from './imageGenWorkshop';

function makeBible() {
  const bible = createEmptyBible();
  bible.name = 'Maya Chen';
  bible.age = 27;
  bible.pronouns = 'she/her';
  bible.appearance = 'Tall, dark bob, paint-stained sleeves.';
  bible.bio = 'A private backstory that should not be sent.';
  bible.background.lifeWork = 'Runs the evening shift at a cafe in {{city}}.';
  bible.personality.personalStyle = 'Relaxed workwear with rolled sleeves.';
  bible.personality.likesDislikes = 'Loves pottery and strong black tea.';
  bible.personality.secrets = 'A secret that should not be sent.';
  bible.romance.boundaries = 'A boundary that should not be sent.';
  return bible;
}

describe('imageGenWorkshop', () => {
  it('builds the booru-tag system prompt and focused bible profile message', () => {
    const system = imageGenWorkshopSystemPrompt();
    expect(system).toContain('booru-style image-generation tags');
    expect(system).toContain('A list of comma separated appearance tags.');
    expect(system).toContain('`{shade}_{colour}_hair`');
    expect(system).toContain('A list of comma separated outfit tags.');
    expect(system).toContain('black_denim_miniskirt');
    expect(system).toContain('"appearance"');
    expect(system).toContain('"outfit1"');
    expect(system).toContain('"outfit4"');
    expect(system).not.toMatch(/<<[a-zA-Z0-9_]+>>/);

    const messages = buildImageGenWorkshopMessages(makeBible());
    expect(messages).toHaveLength(2);
    expect(messages[0]).toEqual({ role: 'system', content: system });
    expect(messages[1]!.role).toBe('user');
    const profile = messages[1]!.content;
    expect(profile).toContain('## Character: Maya Chen (27, she/her)');
    expect(profile).toContain('Tall, dark bob, paint-stained sleeves.');
    expect(profile).toContain('Relaxed workwear with rolled sleeves.');
    expect(profile).toContain('### Life & Work');
    expect(profile).toContain('Runs the evening shift at a cafe in the city.');
    expect(profile).toContain('### Likes & Dislikes');
    expect(profile).toContain('Loves pottery and strong black tea.');
    expect(profile).not.toContain('{{city}}');
    expect(profile).not.toContain('private backstory');
    expect(profile).not.toContain('secret that should not be sent');
    expect(profile).not.toContain('boundary that should not be sent');
  });

  it('parses the five prompts and rejects missing or empty fields', () => {
    const raw = {
      appearance: '  Maya is a tall woman with a dark bob.  ',
      outfit1: 'Jeans and a linen shirt.',
      outfit2: 'A dark apron over a white tee.',
      outfit3: 'A burgundy dress and ankle boots.',
      outfit4: 'A paint-splattered overshirt and shorts.',
    };
    const parsed = parseImageGenWorkshopResponse(
      ['Here you go:', '```json', JSON.stringify(raw), '```'].join('\n'),
      'maya_chen',
    );
    expect(Object.keys(parsed)).toEqual([...IMAGE_GEN_WORKSHOP_KEYS]);
    expect(parsed).toEqual({
      appearance: 'Maya is a tall woman with a dark bob.',
      outfit1: 'maya_chen-outfit1: Jeans and a linen shirt.',
      outfit2: 'maya_chen-outfit2: A dark apron over a white tee.',
      outfit3: 'maya_chen-outfit3: A burgundy dress and ankle boots.',
      outfit4: 'maya_chen-outfit4: A paint-splattered overshirt and shorts.',
    });
    // Existing prefixes from the model are not doubled.
    const alreadyPrefixed = parseImageGenWorkshopResponse(
      JSON.stringify({ ...raw, outfit1: 'maya_chen-outfit1: Jeans and a linen shirt.' }),
      'maya_chen',
    );
    expect(alreadyPrefixed.outfit1).toBe('maya_chen-outfit1: Jeans and a linen shirt.');

    expect(() => parseImageGenWorkshopResponse('nope', 'maya_chen')).toThrow('did not return JSON');
    expect(() => parseImageGenWorkshopResponse('{ "appearance": }', 'maya_chen')).toThrow(
      'returned invalid JSON',
    );
    expect(() => parseImageGenWorkshopResponse('[]', 'maya_chen')).toThrow('did not return JSON');
    expect(() =>
      parseImageGenWorkshopResponse(JSON.stringify({ ...raw, outfit2: '   ' }), 'maya_chen'),
    ).toThrow('outfit2 must be a non-empty string.');
    const incomplete: Record<string, string> = { ...raw };
    delete incomplete.outfit4;
    expect(() => parseImageGenWorkshopResponse(JSON.stringify(incomplete), 'maya_chen')).toThrow(
      'outfit4 must be a non-empty string.',
    );
  });
});
