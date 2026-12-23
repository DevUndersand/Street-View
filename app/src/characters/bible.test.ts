import { describe, expect, it } from 'vitest';
import {
  AGE_RANGE,
  BIBLE_LIMITS,
  CORE_ROLEPLAY_FIELDS,
  DEFAULT_ACCENT_COLOR,
  DEFAULT_OUTFIT_ID,
  VOICE_RELATIONSHIP_FIELDS,
  characterOutfits,
  cloneBible,
  createEmptyBible,
  enforceImageSlots,
  imageOutfitId,
  imageSlotKey,
  isValidCharacterId,
  normalizeBible,
  normalizeOutfits,
  normalizeRenderHeight,
  resolveOutfitId,
  normalizeStatPreference,
  parseCharacterJson,
  renderHeightTransform,
  serializeCharacter,
  slugifyCharacterId,
  validateBible,
  hasErrors,
  MOOD_IDS,
  MOOD_LABELS,
  type CharacterBible,
  type CharacterImage,
  type CharacterRecord,
} from './bible';

function validBible(overrides: Partial<CharacterBible> = {}): CharacterBible {
  return {
    ...createEmptyBible(),
    name: 'Maya Chen',
    accentColor: '#2aa198',
    appearance: 'Tall, dark bob, paint-stained sleeves.',
    bio: 'Runs the evening shift at the café and remembers everyone’s order.',
    statPreference: 'charm',
    ...overrides,
  };
}

describe('character bible normalisation', () => {
  it('creates an empty bible with only the accent color defaulted', () => {
    const empty = createEmptyBible();
    expect(empty).toMatchObject({
      name: '',
      age: null,
      birthday: '',
      pronouns: '',
      accentColor: DEFAULT_ACCENT_COLOR,
      appearance: '',
      bio: '',
      personality: '',
      voice: '',
      romance: '',
      sexuality: '',
      statPreference: null,
    });
    expect(empty).not.toHaveProperty('schedule');
    expect(Object.values(empty.voiceByRelationship).every((value) => value === '')).toBe(true);
  });

  it('defines the Core Roleplay and Voice-by-Relationship field lists with labels and reminders', () => {
    expect(CORE_ROLEPLAY_FIELDS.map((field) => field.label)).toEqual([
      'Personality',
      'Voice & Mannerisms',
      'Romance',
      'Sexuality',
    ]);
    expect(VOICE_RELATIONSHIP_FIELDS.map((field) => field.label)).toEqual([
      'Unknown / Strangers',
      'Acquaintances',
      'Friends',
      'Enemies',
      'Rivals',
      'Crushing',
      'Lovers',
      'Family',
    ]);
  });

  it('trims text, clamps lengths, parses age and normalises the accent color', () => {
    const normalized = normalizeBible({
      name: `  Maya Chen  `,
      age: '28',
      birthday: '  14 March  ',
      pronouns: ' she/her ',
      accentColor: '#ABC',
      appearance: '  Tall  ',
      bio: '  Bio text  ',
      personality: 'x'.repeat(1500),
      voice: '  Dry and calm  ',
      voiceByRelationship: {
        unknown: '  Lantern City  ',
        friend: 'y'.repeat(400),
        extra: 'nope',
      },
      romance: '  Slow burn  ',
      sexuality: '  Bisexual  ',
      statPreference: ['Charm', 'charm', 'nope', 'Fitness', 7],
      extraField: 'ignored',
    });
    expect(normalized.name).toBe('Maya Chen');
    expect(normalized.age).toBe(28);
    expect(normalized.birthday).toBe('14 March');
    expect(normalized).not.toHaveProperty('schedule');
    expect(normalized.pronouns).toBe('she/her');
    expect(normalized.accentColor).toBe('#aabbcc');
    expect(normalized.appearance).toBe('Tall');
    expect(normalized.bio).toBe('Bio text');
    expect(normalized.personality).toHaveLength(BIBLE_LIMITS.personality);
    expect(normalized.voice).toBe('Dry and calm');
    expect(normalized.voiceByRelationship.unknown).toBe('{{city}}');
    expect(normalized.voiceByRelationship.friend).toHaveLength(BIBLE_LIMITS.voiceRelationship);
    expect('extra' in normalized.voiceByRelationship).toBe(false);
    expect(normalized.romance).toBe('Slow burn');
    expect(normalized.sexuality).toBe('Bisexual');
    expect('extraField' in normalized).toBe(false);
    // Legacy arrays collapse to their first valid stat; strings normalise directly.
    expect(normalized.statPreference).toBe('charm');
    expect(normalizeBible({ statPreference: ' SMARTS ' }).statPreference).toBe('smarts');
    expect(normalizeBible({ statPreference: 'luck' }).statPreference).toBeNull();
  });

  it('tags literal city names in character fields as {{city}}', () => {
    const normalized = normalizeBible({
      name: 'Maya Chen',
      appearance: 'A Lantern City Arts Academy jacket.',
      bio: 'Moved to Lantern City in spring and works at a Lantern City café.',
      personality: 'Late trains through lantern city.',
      voice: 'Talks about {{ city }} markets.',
      voiceByRelationship: { friend: 'Talks about Lantern City’s markets.' },
      romance: 'Never rush a Sunday morning.',
      sexuality: 'Private.',
      birthday: 'Born in Lantern City',
    });
    expect(normalized.birthday).toBe('Born in {{city}}');
    expect(normalized.appearance).toBe('A {{city}} Arts Academy jacket.');
    expect(normalized.bio).toBe('Moved to {{city}} in spring and works at a {{city}} café.');
    expect(normalized.personality).toBe('Late trains through {{city}}.');
    expect(normalized.voice).toBe('Talks about {{city}} markets.');
    expect(normalized.voiceByRelationship.friend).toBe('Talks about {{city}}’s markets.');
    expect(normalized.romance).toBe('Never rush a Sunday morning.');
  });

  it('rejects out-of-range, fractional or non-numeric ages and bad colors', () => {
    expect(normalizeBible({ age: 1000 }).age).toBeNull();
    expect(normalizeBible({ age: -1 }).age).toBeNull();
    expect(normalizeBible({ age: 3.5 }).age).toBeNull();
    expect(normalizeBible({ age: 'old' }).age).toBeNull();
    expect(normalizeBible({ age: 0 }).age).toBe(0);
    expect(normalizeBible({ age: 999 }).age).toBe(999);
    expect(normalizeBible({ accentColor: 'not-a-color' }).accentColor).toBe(DEFAULT_ACCENT_COLOR);
    expect(normalizeBible(null).name).toBe('');
  });

  it('normalises the stat preference to a single canonical stat id', () => {
    expect(normalizeStatPreference('SMARTS')).toBe('smarts');
    expect(normalizeStatPreference('  charm ')).toBe('charm');
    expect(normalizeStatPreference('appearance')).toBe('appearance');
    expect(normalizeStatPreference('fitness')).toBe('fitness');
    expect(normalizeStatPreference('unknown')).toBeNull();
    expect(normalizeStatPreference('')).toBeNull();
    expect(normalizeStatPreference(['smarts', 'charm'])).toBe('smarts');
    expect(normalizeStatPreference(['nope', ' FITNESS ', 'charm'])).toBe('fitness');
    expect(normalizeStatPreference([])).toBeNull();
    expect(normalizeStatPreference(undefined)).toBeNull();
    expect(normalizeStatPreference(7)).toBeNull();
  });

  it('clones bibles deeply', () => {
    const original = validBible({ statPreference: 'charm' });
    const copy = cloneBible(original);
    copy.name = 'Changed';
    copy.voiceByRelationship.friend = 'Elsewhere';
    copy.statPreference = 'smarts';
    expect(original.name).toBe('Maya Chen');
    expect(original.voiceByRelationship.friend).toBe('');
    expect(original.statPreference).toBe('charm');
  });
});

describe('character validation', () => {
  it('accepts a valid minimal character', () => {
    const errors = validateBible(validBible());
    expect(errors).toEqual({});
    expect(hasErrors(errors)).toBe(false);
  });

  it('requires name, appearance, bio, a valid color and one stat preference', () => {
    const errors = validateBible(createEmptyBible());
    expect(errors.name).toBe('Name is required.');
    expect(errors.appearance).toBe('Appearance is required.');
    expect(errors.bio).toBe('Bio is required.');
    expect(errors.statPreference).toBe('Choose one preferred stat.');
    expect(errors.accentColor).toBeUndefined();
    expect(hasErrors(errors)).toBe(true);

    const badColor = validateBible(validBible({ accentColor: 'nope' }));
    expect(badColor.accentColor).toMatch(/valid accent color/);

    const noStats = validateBible(validBible({ statPreference: null }));
    expect(noStats.statPreference).toMatch(/preferred stat/);
    expect(hasErrors(noStats)).toBe(true);

    // Unknown values are rejected even if cast past the type.
    const badStat = validateBible(validBible({ statPreference: 'luck' as never }));
    expect(badStat.statPreference).toMatch(/preferred stat/);
  });

  it('reports invalid ages', () => {
    expect(validateBible(validBible({ age: AGE_RANGE.min - 1 })).age).toMatch(/whole number/);
    expect(validateBible(validBible({ age: AGE_RANGE.max + 1 })).age).toMatch(/whole number/);
    expect(validateBible(validBible({ age: 2.5 })).age).toMatch(/whole number/);
    expect(validateBible(validBible({ age: 0 })).age).toBeUndefined();
    expect(validateBible(validBible({ age: null })).age).toBeUndefined();
  });

  it('reports field length overflows by path (defensive; the editor caps input)', () => {
    const tooLong = validateBible(
      validBible({
        name: 'n'.repeat(BIBLE_LIMITS.name + 1),
        appearance: 'a'.repeat(BIBLE_LIMITS.appearance + 1),
        bio: 'b'.repeat(BIBLE_LIMITS.bio + 1),
        personality: 'p'.repeat(BIBLE_LIMITS.personality + 1),
        voice: 'v'.repeat(BIBLE_LIMITS.voice + 1),
        voiceByRelationship: {
          ...createEmptyBible().voiceByRelationship,
          friend: 'f'.repeat(BIBLE_LIMITS.voiceRelationship + 1),
        },
        romance: 'r'.repeat(BIBLE_LIMITS.romance + 1),
        sexuality: 's'.repeat(BIBLE_LIMITS.sexuality + 1),
      }),
    );
    expect(Object.keys(tooLong).sort()).toEqual(
      [
        'appearance',
        'bio',
        'name',
        'personality',
        'romance',
        'sexuality',
        'voice',
        'voiceByRelationship.friend',
      ].sort(),
    );
  });

  it('reports birthday overflow and never validates calendars on the character bible', () => {
    const errors = validateBible(
      validBible({
        birthday: 'b'.repeat(BIBLE_LIMITS.birthday + 1),
      }),
    );
    expect(errors.birthday).toBe(`Birthday can be at most ${BIBLE_LIMITS.birthday} characters.`);
    expect(Object.keys(errors).some((key) => key.includes('schedule'))).toBe(false);
    expect(Object.keys(errors).some((key) => key.includes('calendar'))).toBe(false);
  });

  it('allows all optional fields to stay blank', () => {
    const minimal = validBible({
      age: null,
      birthday: '',
      pronouns: '',
      personality: '',
      voice: '',
      voiceByRelationship: { ...createEmptyBible().voiceByRelationship },
      romance: '',
      sexuality: '',
    });
    expect(validateBible(minimal)).toEqual({});
  });
});

describe('character ids', () => {
  it('validates ids: lowercase letters, digits, underscores, starts with a letter, max 48', () => {
    expect(isValidCharacterId('maya')).toBe(true);
    expect(isValidCharacterId('maya_chen_2')).toBe(true);
    expect(isValidCharacterId('a')).toBe(true);
    expect(isValidCharacterId('a'.repeat(48))).toBe(true);
    expect(isValidCharacterId('a'.repeat(49))).toBe(false);
    expect(isValidCharacterId('Maya')).toBe(false);
    expect(isValidCharacterId('1maya')).toBe(false);
    expect(isValidCharacterId('maya-chen')).toBe(false);
    expect(isValidCharacterId('maya chen')).toBe(false);
    expect(isValidCharacterId('../maya')).toBe(false);
    expect(isValidCharacterId('')).toBe(false);
  });

  it('slugifies names into unique folder ids', () => {
    expect(slugifyCharacterId('Maya Chen', [])).toBe('maya_chen');
    expect(slugifyCharacterId('  Maya   Chen!! ', [])).toBe('maya_chen');
    expect(slugifyCharacterId('Zoë Ångström', [])).toBe('zoe_angstrom');
    expect(slugifyCharacterId('7th Street', [])).toBe('c_7th_street');
    expect(slugifyCharacterId('', [])).toBe('character');
    expect(slugifyCharacterId('!!!', [])).toBe('character');

    expect(slugifyCharacterId('Maya Chen', ['maya_chen'])).toBe('maya_chen_2');
    expect(slugifyCharacterId('Maya Chen', ['maya_chen', 'maya_chen_2'])).toBe('maya_chen_3');

    const long = slugifyCharacterId('a'.repeat(100), []);
    expect(long.length).toBeLessThanOrEqual(48);
    expect(isValidCharacterId(long)).toBe(true);

    // Collision on a 40-char base keeps the total length within 48.
    const base = 'b'.repeat(100);
    const first = slugifyCharacterId(base, []);
    const second = slugifyCharacterId(base, [first]);
    expect(second.length).toBeLessThanOrEqual(48);
    expect(second).not.toBe(first);
    expect(isValidCharacterId(second)).toBe(true);
  });
});

describe('character.json shape', () => {
  const images: CharacterImage[] = [
    {
      id: 'img_1',
      kind: 'mood',
      mood: 'neutral',
      file: 'maya-neutral.png',
      name: 'maya-neutral.png',
      mime: 'image/png',
      size: 10,
      addedAt: 5,
    },
    {
      id: 'img_2',
      kind: 'home',
      file: 'maya-home.jpg',
      name: 'maya-home.jpg',
      mime: 'image/jpeg',
      size: 20,
      addedAt: 6,
    },
  ];
  const record: CharacterRecord = {
    id: 'maya_chen',
    bible: validBible({ age: 27, statPreference: 'smarts' }),
    images,
    updatedAt: 1234,
  };

  it('serializes to readable JSON with schema version, flat bible fields and the image list', () => {
    const text = serializeCharacter(record);
    expect(text.endsWith('\n')).toBe(true);
    const parsed = JSON.parse(text);
    expect(parsed).toMatchObject({
      schemaVersion: 2,
      id: 'maya_chen',
      updatedAt: 1234,
      name: 'Maya Chen',
      age: 27,
      accentColor: '#2aa198',
      appearance: record.bible.appearance,
      bio: record.bible.bio,
      statPreference: 'smarts',
      images: [
        {
          id: 'img_1',
          kind: 'mood',
          mood: 'neutral',
          file: 'maya-neutral.png',
          name: 'maya-neutral.png',
          mime: 'image/png',
          size: 10,
        },
        { id: 'img_2', kind: 'home', file: 'maya-home.jpg', name: 'maya-home.jpg' },
      ],
    });
    expect(parsed.personality).toEqual(record.bible.personality);
    expect(parsed.voice).toEqual(record.bible.voice);
    expect(parsed.voiceByRelationship).toEqual(record.bible.voiceByRelationship);
    expect(parsed.romance).toEqual(record.bible.romance);
    expect(parsed.sexuality).toEqual(record.bible.sexuality);
    // Calendars live on the run's cast, never on library characters.
    expect(parsed).not.toHaveProperty('schedule');
    expect(parsed).not.toHaveProperty('calendar');
  });

  it('ignores legacy schedule or calendar fields when reading a library character file', () => {
    const parsed = parseCharacterJson(
      'maya_chen',
      JSON.stringify({
        name: 'Maya Chen',
        schedule: [
          {
            id: 'se_monday_morning',
            day: 'monday',
            time: 'morning',
            title: 'Pre-defined shift',
            detail: '',
          },
        ],
        calendar: [
          { kind: 'once', day: 2, time: 'evening', title: 'Pre-defined plan', summary: '' },
        ],
      }),
    );
    expect(parsed?.bible).not.toHaveProperty('schedule');
    expect(parsed?.bible).not.toHaveProperty('calendar');
    expect(parsed?.bible.name).toBe('Maya Chen');
  });

  it('round-trips through parseCharacterJson', () => {
    const parsed = parseCharacterJson('maya_chen', serializeCharacter(record));
    expect(parsed).toEqual(record);
    // The folder id wins over anything written inside the file.
    expect(parseCharacterJson('other_id', serializeCharacter(record))?.id).toBe('other_id');
  });

  it('stores renderHeight adjustments within ±20% and renders a matching transform', () => {
    // Default renderHeight is omitted from character.json.
    expect(JSON.parse(serializeCharacter(record))).not.toHaveProperty('renderHeight');
    const adjusted: CharacterRecord = { ...record, renderHeight: { scale: 15, offset: -10 } };
    const parsed = parseCharacterJson('maya_chen', serializeCharacter(adjusted));
    expect(parsed?.renderHeight).toEqual({ scale: 15, offset: -10 });
    expect(JSON.parse(serializeCharacter(adjusted)).renderHeight).toEqual({
      scale: 15,
      offset: -10,
    });

    expect(normalizeRenderHeight({ scale: 99, offset: -99 })).toEqual({
      scale: 20,
      offset: -20,
    });
    expect(normalizeRenderHeight({ scale: 2.6, offset: 'nope' })).toEqual({
      scale: 3,
      offset: 0,
    });
    expect(normalizeRenderHeight(null)).toEqual({ scale: 0, offset: 0 });
    expect(renderHeightTransform({ scale: 10, offset: -5 })).toBe('translateY(5%) scale(1.1)');
    expect(renderHeightTransform(undefined)).toBe('translateY(0%) scale(1)');
  });

  it('returns null for unusable JSON and normalises missing/garbage fields', () => {
    expect(parseCharacterJson('maya', 'not json')).toBeNull();
    expect(parseCharacterJson('maya', '[1,2,3]')).toBeNull();
    const loose = parseCharacterJson(
      'maya',
      JSON.stringify({ name: '  Maya ', statPreference: ['Charm'], updatedAt: 'soon' }),
    );
    expect(loose).toMatchObject({ id: 'maya', updatedAt: 0 });
    expect(loose?.bible.name).toBe('Maya');
    // Legacy array values collapse to the first valid stat.
    expect(loose?.bible.statPreference).toBe('charm');
    expect(loose?.images).toEqual([]);

    const legacyMultiple = parseCharacterJson(
      'maya',
      JSON.stringify({ name: 'Maya', statPreference: ['nope', 'Smarts', 'charm'] }),
    );
    expect(legacyMultiple?.bible.statPreference).toBe('smarts');

    // Stored character fields also adopt the {{city}} tag on read.
    const storedCity = parseCharacterJson(
      'maya',
      JSON.stringify({
        name: 'Maya',
        bio: 'Runs the evening shift at the Lantern City café.',
        voiceByRelationship: { friend: 'Knows everyone in Lantern City.' },
      }),
    );
    expect(storedCity?.bible.bio).toBe('Runs the evening shift at the {{city}} café.');
    expect(storedCity?.bible.voiceByRelationship.friend).toBe('Knows everyone in {{city}}.');
  });

  it('drops malformed/duplicate image entries, maps legacy portraits and keeps one image per slot', () => {
    const parsed = parseCharacterJson(
      'maya',
      JSON.stringify({
        name: 'Maya',
        images: [
          {
            id: 'a',
            kind: 'mood',
            mood: 'warm',
            file: 'one.png',
            name: 'One',
            mime: 'image/png',
            size: 5,
            addedAt: 1,
          },
          {
            id: 'b',
            kind: 'mood',
            mood: 'warm',
            file: 'two.png',
            name: 'Two',
            mime: 'image/png',
            size: 6,
            addedAt: 2,
          },
          {
            id: 'c',
            kind: 'home',
            file: 'home.jpg',
            name: 'Home',
            mime: 'image/jpeg',
            size: 7,
            addedAt: 3,
          },
          { id: 'd', kind: 'home', file: 'home2.jpg', name: 'Home 2', mime: 'image/jpeg' },
          { id: 'e', kind: 'mood', mood: 'not-a-mood', file: 'bad.png' },
          { id: 'f', kind: 'gallery', file: 'legacy-gallery.png' },
          { id: 'g', kind: 'portrait', file: 'legacy-portrait.png', name: 'Legacy portrait' },
          { id: 'h', kind: 'portrait', file: 'legacy-portrait-2.png' },
          { id: 'a', kind: 'home', file: 'dup-id.png' },
          { id: 'i', kind: 'home', file: 'one.png' },
          { id: 'j', kind: 'home', file: '../evil.png' },
          { id: 'k', kind: 'home', file: 'bad name.png' },
          { id: '', kind: 'home', file: 'empty-id.png' },
          'nonsense',
        ],
      }),
    );
    expect(
      parsed?.images.map((image) => [image.id, image.kind, image.mood ?? null, image.file]),
    ).toEqual([
      ['a', 'mood', 'warm', 'one.png'],
      ['c', 'home', null, 'home.jpg'],
      ['g', 'mood', 'neutral', 'legacy-portrait.png'],
    ]);
    expect(parsed?.images[1]?.mime).toBe('image/jpeg');
  });

  it('exposes the mood list and slot keys / single-image-per-slot enforcement', () => {
    expect(MOOD_IDS).toEqual([
      'neutral',
      'warm',
      'guarded',
      'sad',
      'angry',
      'surprised',
      'aroused',
    ]);
    expect(MOOD_IDS.map((mood) => MOOD_LABELS[mood])).toEqual([
      'Neutral',
      'Happy',
      'Embarrassed',
      'Sad',
      'Angry',
      'Surprised',
      'Aroused',
    ]);
    expect(imageSlotKey({ kind: 'home' })).toBe('home');
    expect(imageSlotKey({ kind: 'mood', mood: 'warm' })).toBe('mood:warm');

    const result = enforceImageSlots([
      { ...images[0]!, id: 'p1' },
      { ...images[0]!, id: 'p2', file: 'second-neutral.png' },
      { ...images[1]!, id: 'h1' },
      { ...images[1]!, id: 'h2', file: 'second-home.jpg' },
    ]);
    expect(result.map((image) => [image.id, image.kind, image.mood ?? null])).toEqual([
      ['p1', 'mood', 'neutral'],
      ['h1', 'home', null],
    ]);
  });

  it('supports named outfits with one mood image per outfit and falls back to Default', () => {
    expect(DEFAULT_OUTFIT_ID).toBe('default');
    expect(imageSlotKey({ kind: 'mood', mood: 'warm', outfitId: 'casual' })).toBe(
      'mood:casual:warm',
    );
    expect(imageSlotKey({ kind: 'mood', mood: 'warm', outfitId: 'default' })).toBe('mood:warm');

    const withOutfits: CharacterRecord = {
      ...record,
      outfits: [
        { id: 'default', name: 'Everyday' },
        { id: 'formal', name: 'Formal' },
      ],
      images: [
        ...images,
        {
          id: 'img_3',
          kind: 'mood',
          mood: 'warm',
          outfitId: 'formal',
          file: 'formal-warm.png',
          name: 'formal-warm.png',
          mime: 'image/png',
          size: 11,
          addedAt: 7,
        },
      ],
    };
    const parsed = parseCharacterJson('maya_chen', serializeCharacter(withOutfits));
    expect(parsed?.outfits).toEqual(withOutfits.outfits);
    expect(parsed?.images.map((image) => [image.mood, image.outfitId ?? null])).toEqual([
      ['neutral', null],
      [undefined, null],
      ['warm', 'formal'],
    ]);

    const normalized = normalizeOutfits(
      [
        { id: 'default', name: ' Everyday ' },
        { id: 'formal', name: 'Formal' },
        { id: 'formal', name: 'Duplicate' },
        { id: 'Bad Id', name: 'Nope' },
      ],
      ['casual'],
    );
    expect(normalized).toEqual([
      { id: 'default', name: 'Everyday' },
      { id: 'formal', name: 'Formal' },
    ]);
    expect(normalizeOutfits(undefined, ['casual'])).toEqual([
      { id: 'default', name: 'Default' },
      { id: 'casual', name: 'Casual' },
    ]);

    expect(characterOutfits(record)).toEqual([{ id: 'default', name: 'Default' }]);
    expect(resolveOutfitId(normalized, 'missing')).toBe('default');
    expect(resolveOutfitId(normalized, 'formal')).toBe('formal');
    expect(imageOutfitId({ kind: 'mood' }, normalized)).toBe('default');
    expect(imageOutfitId({ kind: 'mood', outfitId: 'formal' }, normalized)).toBe('formal');

    // A file declaring outfit ids only on its images still gets matching outfits.
    const derived = parseCharacterJson(
      'maya',
      JSON.stringify({
        name: 'Maya',
        images: [
          {
            id: 'a',
            kind: 'mood',
            mood: 'neutral',
            outfitId: 'formal',
            file: 'formal.png',
            name: 'formal.png',
          },
        ],
      }),
    );
    expect(derived?.outfits).toEqual([
      { id: 'default', name: 'Default' },
      { id: 'formal', name: 'Formal' },
    ]);
    expect(derived?.images[0]?.outfitId).toBe('formal');

    // Legacy mood images stay on the default outfit; duplicates per outfit collapse.
    expect(
      enforceImageSlots([
        { ...images[0]!, id: 'a', outfitId: 'formal' },
        { ...images[0]!, id: 'b', outfitId: 'formal', file: 'dup.png' },
        { ...images[0]!, id: 'c', outfitId: 'casual', file: 'casual.png' },
      ]).map((image) => [image.id, image.outfitId ?? 'default']),
    ).toEqual([
      ['a', 'formal'],
      ['c', 'casual'],
    ]);
  });
});
