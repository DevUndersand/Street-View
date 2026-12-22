import { describe, expect, it } from 'vitest';
import {
  CharacterImportError,
  characterCardImportSystemPrompt,
  extractCardFromPng,
  flattenCharacterCard,
  generationSystemPrompt,
  parseGeneratedCharacter,
  readCharacterCardFile,
} from './characterImport';

/* --------------------------------------------------------- PNG test helpers */

const encode = new TextEncoder();

function ascii(text: string): Uint8Array {
  return encode.encode(text);
}

function bytesOf(text: string): ArrayBuffer {
  const bytes = encode.encode(text);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  new DataView(out.buffer).setUint32(0, data.length);
  out.set(ascii(type), 4);
  out.set(data, 8);
  // CRC (4 zero bytes) — the parser does not verify it.
  return out;
}

function tEXt(keyword: string, value: string): Uint8Array {
  const head = ascii(keyword);
  const body = ascii(value);
  const data = new Uint8Array(head.length + 1 + body.length);
  data.set(head, 0);
  data.set(body, head.length + 1);
  return chunk('tEXt', data);
}

function iTXt(keyword: string, value: string, compressed = false): Uint8Array {
  const head = ascii(keyword);
  const lang = ascii('en');
  const text = ascii(value);
  const data = new Uint8Array(head.length + 1 + 2 + lang.length + 1 + 0 + 1 + text.length);
  let offset = 0;
  data.set(head, offset);
  offset += head.length;
  data[offset++] = 0;
  data[offset++] = compressed ? 1 : 0;
  data[offset++] = 0;
  data.set(lang, offset);
  offset += lang.length;
  data[offset++] = 0; // translated keyword (empty)
  data[offset++] = 0;
  data.set(text, offset);
  return chunk('iTXt', data);
}

function pngBytes(...chunks: Uint8Array[]): ArrayBuffer {
  const parts = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', new Uint8Array(13)),
    ...chunks,
    chunk('IEND', new Uint8Array(0)),
  ];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out.buffer;
}

function base64(text: string): string {
  let binary = '';
  for (const byte of encode.encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const V2_CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Rin Sato',
    description:
      'Short choppy hair, ink-stained fingers, {{char}} always wears the same green jacket. {{user}} will notice the careful way she watches a room.',
    personality: 'Dry, watchful, unexpectedly funny once she trusts <USER>.',
    scenario:
      '{{user}} walks into the print shop where {{char}} works nights. She is rivals with Kenji.',
    first_mes: 'The bell above the door jingles. “We’re closed,” she says.',
    mes_example: '<START>\n{{user}}: Hi\n{{char}}: “We’re closed.”',
    creator_notes: 'She warms up slowly. Written for a slow-burn rivals-to-lovers plot with Kenji.',
    system_prompt: 'Never break character. Address {{user}} directly.',
    post_history_instructions: 'Keep the rivalry with Kenji simmering.',
    alternate_greetings: ['“Looking for something?”', 'She glances up from the press.'],
    tags: ['grumpy', 'artist'],
    character_book: {
      entries: [
        {
          name: 'The print shop',
          keys: ['shop', 'press'],
          content: 'Runs the night desk at a print shop.',
        },
        { name: 'Empty', keys: [], content: '' },
      ],
    },
    extensions: {
      talkativeness: '0.6',
      avatar: 'data:image/png;base64,AAAA',
      portrait_asset: 'sprite-sheet.png',
      world: 'Some lore that fits in plain text.',
    },
  },
};

const VALID_BIBLE = {
  name: 'Noor Haddad',
  age: 31,
  pronouns: 'she/her',
  accentColor: '#e0a066',
  appearance: 'Cropped curls, paint-flecked overalls, a calm half-smile.',
  bio: 'Runs a tiny framing shop above the laundromat and knows everyone on the block.',
  background: {
    rootsFamily: '{{city}}; a younger brother and a close-knit, practical family.',
    lifeWork: 'Art school dropout who took over the frame shop from her uncle.',
  },
  personality: {
    voiceHumor: 'Low, unhurried and dry.',
    temperamentFlaws: 'Steady and patient, but stubborn once crossed.',
    personalStyle: 'Overalls and paint-stained hands.',
    mannerisms: 'Taps her ring twice before answering.',
    secrets: 'Is quietly in debt.',
    likesDislikes: 'Loves rain on the skylight; dislikes rushing.',
    dreamsFears: 'Wants to keep the shop open; fears being stuck.',
  },
  demeanorByCompany: {
    strangers: 'Polite and brief.',
    friends: 'Teasing.',
    earlyDating: 'Flustered and over-precise.',
    romanticPartner: 'Steady and tender.',
    family: 'Dutiful but tired.',
    dislikedRivals: 'Cool and clipped.',
  },
  romance: {
    sexuality: 'Bisexual',
    datingPreferences: 'Slow burn',
    relationshipStyle: 'Committed',
    history: 'One long relationship.',
    sexualPreferences: 'Tender, attentive',
    boundaries: 'Honesty first',
  },
  statPreference: 'Smarts',
};

describe('character card reading', () => {
  it('reads JSON card files without mapping them and rejects unusable ones', () => {
    const imported = readCharacterCardFile({
      name: 'rin.json',
      mime: 'application/json',
      bytes: bytesOf(JSON.stringify(V2_CARD)),
    });
    expect(imported.portrait).toBeNull();
    expect(imported.card).toEqual(V2_CARD);

    expect(() =>
      readCharacterCardFile({
        name: 'x.json',
        mime: 'application/json',
        bytes: bytesOf('not json'),
      }),
    ).toThrow(CharacterImportError);
    expect(() =>
      readCharacterCardFile({ name: 'x.json', mime: 'application/json', bytes: bytesOf('[1,2]') }),
    ).toThrow(/not a character card/);
    expect(() =>
      readCharacterCardFile({
        name: 'blank.json',
        mime: 'application/json',
        bytes: bytesOf(JSON.stringify({ data: { description: 'no name' } })),
      }),
    ).toThrow(/no character name/);
  });

  it('extracts tEXt chara (base64), prefers ccv3, and reads uncompressed iTXt', () => {
    const card = JSON.stringify(V2_CARD);

    const charaPng = pngBytes(tEXt('chara', base64(card)));
    expect(extractCardFromPng(charaPng)).toEqual(V2_CARD);

    const newer = { data: { name: 'Newer Card', description: 'From ccv3.' } };
    const bothPng = pngBytes(
      tEXt('chara', base64(card)),
      tEXt('ccv3', base64(JSON.stringify(newer))),
    );
    expect(extractCardFromPng(bothPng)).toEqual(newer);

    // Raw JSON string inside tEXt (not base64) also works.
    expect(extractCardFromPng(pngBytes(tEXt('chara', card)))).toEqual(V2_CARD);

    // Uncompressed iTXt.
    expect(extractCardFromPng(pngBytes(iTXt('chara', base64(card))))).toEqual(V2_CARD);

    // Compressed iTXt is ignored → reported as missing card data.
    expect(() => extractCardFromPng(pngBytes(iTXt('ccv3', base64(card), true)))).toThrow(
      /does not contain character card data/,
    );
    expect(() => extractCardFromPng(pngBytes())).toThrow(/does not contain character card data/);
    expect(() => extractCardFromPng(bytesOf('not a png at all'))).toThrow(/not a PNG image/);
    expect(() => extractCardFromPng(pngBytes(tEXt('chara', base64('{broken json'))))).toThrow(
      /not valid JSON/,
    );
  });

  it('PNG card files return the raw card plus the image itself as portrait', () => {
    const bytes = pngBytes(tEXt('chara', base64(JSON.stringify(V2_CARD))));
    const imported = readCharacterCardFile({ name: 'rin-card.png', mime: 'image/png', bytes });
    expect(imported.card).toEqual(V2_CARD);
    expect(imported.portrait).not.toBeNull();
    expect(imported.portrait?.name).toBe('rin-card.png');
    expect(imported.portrait?.mime).toBe('image/png');
    expect(new Uint8Array(imported.portrait!.bytes)).toEqual(new Uint8Array(bytes));
  });
});

describe('flattenCharacterCard', () => {
  it('flattens every text field into a clean transcript for the model', () => {
    const text = flattenCharacterCard(V2_CARD);

    expect(text).toContain('Character name: Rin Sato');
    expect(text).toContain(
      'Description:\nShort choppy hair, ink-stained fingers, Rin Sato always wears the same green jacket. the protagonist will notice',
    );
    expect(text).toContain(
      'Personality:\nDry, watchful, unexpectedly funny once she trusts the protagonist.',
    );
    expect(text).toContain(
      'Scenario from the card:\nthe protagonist walks into the print shop where Rin Sato works nights.',
    );
    expect(text).toContain('First message from the card:\nThe bell above the door jingles.');
    expect(text).toContain(
      'Example dialogue:\n<START>\nthe protagonist: Hi\nRin Sato: “We’re closed.”',
    );
    expect(text).toContain(
      'Creator notes:\nShe warms up slowly. Written for a slow-burn rivals-to-lovers plot with Kenji.',
    );
    expect(text).toContain(
      'Card system prompt:\nNever break character. Address the protagonist directly.',
    );
    expect(text).toContain(
      'Card post-history instructions:\nKeep the rivalry with Kenji simmering.',
    );
    expect(text).toContain(
      'Alternate greetings:\n“Looking for something?”\n---\nShe glances up from the press.',
    );
    expect(text).toContain('Character book entries:');
    expect(text).toContain(
      '- The print shop (keys: shop, press): Runs the night desk at a print shop.',
    );
    expect(text).not.toContain('- Empty');
    expect(text).toContain('Tags: grumpy, artist');
    expect(text).toContain('Extensions:');
    expect(text).toContain('"talkativeness":"0.6"');
    expect(text).toContain('"world":"Some lore that fits in plain text."');
    // Binary/asset fields are ignored.
    expect(text).not.toContain('data:image/png');
    expect(text).not.toContain('sprite-sheet.png');
    // Card-specific macros never survive.
    expect(text).not.toMatch(/\{\{\s*(user|char)\s*\}\}/i);
    expect(text).not.toContain('<USER>');
    expect(text).not.toContain('<BOT>');
  });

  it('handles legacy flat cards, arrays and missing fields', () => {
    const flat = flattenCharacterCard({
      name: '  June  ',
      description: ['A quiet regular.', 'Always sits in the corner booth.'],
      tags: 'regular, quiet',
    });
    expect(flat).toContain('Character name: June');
    expect(flat).toContain('Description:\nA quiet regular.\nAlways sits in the corner booth.');
    expect(flat).toContain('Tags: regular, quiet');
    expect(flat).not.toContain('Personality:');

    const unnamed = flattenCharacterCard({
      description: 'A stranger.',
      extensions: { avatar: 'x'.repeat(1000), notes: 'y'.repeat(900) },
    });
    expect(unnamed).toContain('Character name: Unnamed character');
    expect(unnamed).not.toContain('Extensions:');
    expect(() => flattenCharacterCard(null)).toThrow(/not valid/);
  });
});

describe('model prompts', () => {
  function expectDetailedCharacterRules(prompt: string) {
    // Appearance must always include concrete body measurements, not just a look.
    expect(prompt).toMatch(/measurements/i);
    expect(prompt).toMatch(/height, build, and body measurements/i);
    expect(prompt).toMatch(/bust\/chest, waist and hips/i);
    expect(prompt).toMatch(/infer sensible measurements/i);
    // Bio must be rich and multi-paragraph, not a one-liner.
    expect(prompt).toMatch(/2–3 short paragraphs/i);
    expect(prompt).toMatch(/1000–1800 characters/i);
    expect(prompt).toMatch(/never a one-line summary/i);
    expect(prompt).toMatch(/grounding flaws/i);
    // A single stat preference as one string, never an array.
    expect(prompt).toMatch(/exactly ONE stat, written as a single string \(not an array\)/i);
    expect(prompt).toContain('"fitness", "appearance", "smarts", "charm"');
    expect(prompt).toContain('"statPreference": one string');
    expect(prompt).not.toContain('Keep each string to a sentence or two');
    // Every section is filled with concrete detail and respects the caps.
    expect(prompt).toMatch(/every section with specific, grounded prose/i);
    expect(prompt).toMatch(/240 characters max/i);
    // The city is a replaceable {{city}} tag, never hard-coded "Lantern City" in fields.
    expect(prompt).toContain('set in {{city}}');
    expect(prompt).toContain('{{city}}');
    expect(prompt).toMatch(/never write "Lantern City" or any other literal city name/i);
    expect(prompt).toContain('hometown "{{city}}"');
  }

  it('builds a generation prompt with the updated detailed rules, rating rule and full schema', () => {
    function expectGenerationPromptRules(prompt: string) {
      expect(prompt).toContain(
        'You create characters for Street View, a grounded, character-driven visual novel RPG set in {{city}}.',
      );
      expect(prompt).toContain('avoid clichés, purple prose, real brand names, and game mechanics');
      expect(prompt).toContain('City tag:');
      expect(prompt).toContain('always write the tag {{city}}');
      expect(prompt).toContain(
        'never write "Lantern City", "Retomara", or any other literal city name',
      );
      expect(prompt).toContain('No gaps:');
      expect(prompt).toContain('Physical vs. clothing:');
      expect(prompt).toContain('appearance strictly physical');
      expect(prompt).toContain('90-68-96 cm');
      expect(prompt).toContain('infer sensible values if unstated');
      expect(prompt).toContain(
        'Put all clothing, wardrobe, and grooming details in personality.personalStyle.',
      );
      expect(prompt).toContain('Bio depth:');
      expect(prompt).toContain('2–3 short paragraphs');
      expect(prompt).toContain('roughly 1000–1800 characters');
      expect(prompt).toContain('never a one-line summary');
      expect(prompt).toContain('"statPreference": one string (not an array)');
      expect(prompt).toContain('exactly one of "fitness", "appearance", "smarts", or "charm"');
      expect(prompt).not.toMatch(/<<[a-zA-Z0-9_]+>>/);
    }

    const sfw = generationSystemPrompt(false);
    expect(sfw).toContain('PG-13');
    expect(sfw).not.toContain('explicit romantic/sexual content are allowed');
    for (const key of [
      '"bible"',
      '"name"',
      '"appearance"',
      '"bio"',
      '"background"',
      '"rootsFamily"',
      '"lifeWork"',
      '"personality"',
      '"personalStyle"',
      '"mannerisms"',
      '"secrets"',
      '"likesDislikes"',
      '"dreamsFears"',
      '"demeanorByCompany"',
      '"strangers"',
      '"friends"',
      '"earlyDating"',
      '"romanticPartner"',
      '"family"',
      '"dislikedRivals"',
      '"romance"',
      '"sexuality"',
      '"datingPreferences"',
      '"relationshipStyle"',
      '"history"',
      '"sexualPreferences"',
      '"boundaries"',
      '"statPreference"',
    ]) {
      expect(sfw).toContain(key);
    }
    expect(sfw).toContain(
      '"appearance": string (required; up to 800 characters; physical description ONLY',
    );
    expect(sfw).toContain('"bio": string (required; up to 2400 characters, aim for 1000-1800;');
    expectGenerationPromptRules(sfw);

    const nsfw = generationSystemPrompt(true);
    expect(nsfw).toContain('explicit romantic/sexual content are allowed');
    expect(nsfw).not.toContain('Keep everything PG-13');
    expectGenerationPromptRules(nsfw);
  });

  it('builds a card import prompt that drops the card scenario/relationships and writes every detailed section', () => {
    const prompt = characterCardImportSystemPrompt(false);
    // New-context rules.
    expect(prompt).toContain('REMOVE the card’s scenario, plot, and all relationships');
    expect(prompt).toContain('no pre-existing partner, crush, rival, friend, enemy, family ties');
    expect(prompt).toContain('no pre-existing bond to the player');
    expect(prompt).toContain(
      'Put any scenario detail that is genuinely part of the character’s own life into the Background',
    );
    expect(prompt).toContain('must not survive into the Bible');
    expect(prompt).toContain('never as active relationships in the story');
    // Schema + rating.
    expect(prompt).toContain('"bible"');
    expect(prompt).toContain('"statPreference"');
    expect(prompt).toContain('"demeanorByCompany"');
    expect(prompt).toContain('PG-13');
    // The same richer Character Bible rules apply to card imports.
    expectDetailedCharacterRules(prompt);
    expect(characterCardImportSystemPrompt(true)).toContain(
      'explicit romantic/sexual content are allowed',
    );
    expectDetailedCharacterRules(characterCardImportSystemPrompt(true));
  });
});

describe('parseGeneratedCharacter', () => {
  it('parses a valid character (plain, fenced, or wrapped in { bible })', () => {
    const plain = parseGeneratedCharacter(JSON.stringify(VALID_BIBLE));
    expect(plain.name).toBe('Noor Haddad');
    expect(plain.age).toBe(31);
    expect(plain.statPreference).toBe('smarts');
    expect(plain.background.lifeWork).toContain('frame shop');
    expect(plain.personality.voiceHumor).toBe('Low, unhurried and dry.');
    expect(plain.demeanorByCompany.earlyDating).toBe('Flustered and over-precise.');
    expect(plain.romance.history).toBe('One long relationship.');
    expect(plain.romance.boundaries).toBe('Honesty first');

    const fenced = parseGeneratedCharacter(
      `Sure! Here is the character:\n\`\`\`json\n${JSON.stringify({ bible: VALID_BIBLE })}\n\`\`\`\nEnjoy.`,
    );
    expect(fenced).toEqual(plain);
  });

  it('defaults a missing stat preference to Charm and a missing color to amber', () => {
    const { statPreference: _omitted, accentColor: _color, ...withoutBoth } = VALID_BIBLE;
    void _omitted;
    void _color;
    const parsed = parseGeneratedCharacter(JSON.stringify({ bible: withoutBoth }));
    expect(parsed.statPreference).toBe('charm');
    expect(parsed.accentColor).toBe('#e0a066');

    // An invalid value also falls back; a legacy array keeps its first valid entry.
    expect(
      parseGeneratedCharacter(JSON.stringify({ bible: { ...VALID_BIBLE, statPreference: 'luck' } }))
        .statPreference,
    ).toBe('charm');
    expect(
      parseGeneratedCharacter(
        JSON.stringify({ bible: { ...VALID_BIBLE, statPreference: ['Charm', 'Smarts'] } }),
      ).statPreference,
    ).toBe('charm');
  });

  it('rewrites literal Lantern City in generated fields to the {{city}} tag', () => {
    const fromPrompt = parseGeneratedCharacter(JSON.stringify(VALID_BIBLE));
    expect(fromPrompt.background.rootsFamily).toContain('{{city}}');
    const literal = parseGeneratedCharacter(
      JSON.stringify({
        bible: {
          ...VALID_BIBLE,
          appearance: 'A Lantern City Arts Academy jacket.',
          bio: 'Moved to Lantern City in spring and works at a Lantern City café.',
          background: { ...VALID_BIBLE.background, rootsFamily: 'Lantern City roots.' },
          personality: {
            ...VALID_BIBLE.personality,
            likesDislikes: 'Late trains through lantern city.',
          },
        },
      }),
    );
    expect(literal.bio).toBe('Moved to {{city}} in spring and works at a {{city}} café.');
    expect(literal.background.rootsFamily).toBe('{{city}} roots.');
    expect(literal.personality.likesDislikes).toBe('Late trains through {{city}}.');
    expect(literal.appearance).toBe('A {{city}} Arts Academy jacket.');
  });

  it('rejects replies that still refer to {{user}}, missing fields, and malformed JSON', () => {
    expect(() =>
      parseGeneratedCharacter(
        JSON.stringify({ bible: { ...VALID_BIBLE, bio: '{{user}} walks in and she smiles.' } }),
      ),
    ).toThrow(/user\}?\}? placeholder|placeholder/i);
    expect(() =>
      parseGeneratedCharacter(
        JSON.stringify({
          bible: {
            ...VALID_BIBLE,
            demeanorByCompany: {
              ...VALID_BIBLE.demeanorByCompany,
              earlyDating: 'Flustered around {{USER}}.',
            },
          },
        }),
      ),
    ).toThrow(/placeholder/i);

    expect(() => parseGeneratedCharacter('I made you a character!')).toThrow(/did not return JSON/);
    expect(() => parseGeneratedCharacter('{not valid json')).toThrow(
      /did not return JSON|invalid JSON/,
    );
    expect(() => parseGeneratedCharacter('null')).toThrow(/did not return/);
    expect(() => parseGeneratedCharacter(JSON.stringify({ name: 'Only A Name' }))).toThrow(
      /missing required fields/,
    );
    expect(() =>
      parseGeneratedCharacter(JSON.stringify({ bible: { ...VALID_BIBLE, name: '' } })),
    ).toThrow(/Name is required/);
  });
});
