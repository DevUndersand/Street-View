import { describe, expect, it } from 'vitest';
import { createEmptyBible } from '@/characters/bible';
import { createDefaultCity } from '@/city/city';
import {
  APARTMENT_DEFAULT_RENT,
  CUSTOM_OPTION_ID,
  CUSTOM_PACE_MAX,
  CUSTOM_TONE_MAX,
  DEFAULT_APARTMENT,
  DEFAULT_PACE,
  DEFAULT_TONE,
  MAX_RUN_PLACES,
  PROTAGONIST_RELATIONSHIP_ID,
  STARTING_STAT,
  STARTING_BALANCE,
  STAT_TOTAL,
  TONES,
  PACES,
  WIZARD_STEPS,
  allErrorMessages,
  buildNewGameSnapshot,
  createSetupDraft,
  defaultSaveTitle,
  editedPlaceIds,
  effectiveSaveTitle,
  formatRunDayDate,
  formatStartDate,
  hasManualRelationships,
  isPlaceEdited,
  isValidStartDate,
  meterFor,
  normalizeStartDate,
  normalizeStartingSkills,
  paceLabel,
  pacePrompt,
  protagonistDisplayName,
  protagonistDisplayPronouns,
  protagonistRelationshipTargetName,
  relationshipFor,
  startWeekdayId,
  toneLabel,
  tonePrompt,
  statQuality,
  statsTotal,
  stepErrorMessages,
  todayIsoDate,
  validateSetup,
  withStatValue,
  type SetupDraft,
  type SetupErrors,
} from './setup';
import tonePaceConfig from '../../config/tonePace.json';

const CAST = ['maya_chen', 'theo_park'];

function validStats() {
  return { fitness: 20, appearance: 15, smarts: 15, charm: 15 };
}

function makeDraft(overrides: Partial<SetupDraft> = {}): SetupDraft {
  const city = createDefaultCity(1);
  const base = createSetupDraft(
    city,
    CAST,
    new Date(2026, 11, 17, 12).getTime(),
    {},
    { placeIds: city.places.map((place) => place.id), characterIds: CAST },
  );
  return {
    ...base,
    stats: validStats(),
    ...overrides,
  };
}

function errorsOf(draft: SetupDraft): SetupErrors {
  return validateSetup(draft, createDefaultCity(1));
}

describe('wizard steps, defaults and date helpers', () => {
  it('lists the eight ordered steps and default tones/paces from config', () => {
    expect(TONES.map((tone) => tone.id)).toEqual(tonePaceConfig.tones.map((tone) => tone.id));
    expect(TONES.map((tone) => tone.label)).toEqual(tonePaceConfig.tones.map((tone) => tone.label));
    expect(PACES.map((pace) => pace.id)).toEqual(tonePaceConfig.paces.map((pace) => pace.id));
    expect(PACES.map((pace) => pace.label)).toEqual(tonePaceConfig.paces.map((pace) => pace.label));
    expect(DEFAULT_TONE).toBe(tonePaceConfig.defaultTone);
    expect(DEFAULT_PACE).toBe(tonePaceConfig.defaultPace);
    expect(TONES.some((tone) => tone.id === DEFAULT_TONE)).toBe(true);
    expect(PACES.some((pace) => pace.id === DEFAULT_PACE)).toBe(true);
  });

  it('creates a default draft: no places or cast selected, blank protagonist, 10s stats, today start', () => {
    const city = createDefaultCity(1);
    const now = new Date(2026, 11, 17, 12).getTime();
    const draft = createSetupDraft(city, ['maya_chen', 'theo_park', 'maya_chen'], now);

    expect(draft.city).toEqual({
      cityName: city.cityName,
      premise: city.premise,
      styleGuide: city.styleGuide,
      openingInstructions: city.openingInstructions,
    });
    // Default selection is empty; run-only copies of the library still exist so
    // places/cast can be added without touching the libraries.
    expect(draft.placeIds).toEqual([]);
    expect(draft.characterIds).toEqual([]);
    expect(draft.characters).toEqual({});
    expect(draft.meters).toEqual({});
    expect(draft.characterHomes).toEqual({});
    expect(draft.characterCalendars).toEqual({});
    expect(draft.characterSummaries).toEqual({});
    expect(draft.protagonistCalendar).toEqual([]);
    expect(Object.keys(draft.places)).toHaveLength(city.places.length);
    expect(draft.places.corner_cafe).toEqual({
      name: city.places[0]!.name,
      icon: city.places[0]!.icon,
      color: city.places[0]!.color,
      summary: city.places[0]!.summary,
      description: city.places[0]!.description,
      images: [],
      minorCharacters: [],
    });
    expect(draft.apartment).toEqual(DEFAULT_APARTMENT);
    expect(draft.apartment.name).toBe('Flat 3B, Mercer Court');
    expect(draft.apartment.rent).toBe(APARTMENT_DEFAULT_RENT);
    expect(draft.protagonist).toMatchObject({
      name: '',
      age: null,
      pronouns: '',
      accentColor: '#e0a066',
    });
    expect(draft.stats).toEqual({
      fitness: STARTING_STAT,
      appearance: STARTING_STAT,
      smarts: STARTING_STAT,
      charm: STARTING_STAT,
    });
    expect(draft.skills).toEqual([]);
    expect(draft.startDate).toBe('2026-12-17');
    expect(draft.tone).toBe(DEFAULT_TONE);
    expect(draft.customTone).toBe('');
    expect(draft.pace).toBe(DEFAULT_PACE);
    expect(draft.customPace).toBe('');
    expect(draft.relationships).toEqual({});
    expect(draft.saveTitleEdited).toBe(false);
    expect(draft.openingMessages).toEqual([]);
  });

  it('applies an explicit selection, caps places at 50, and drops duplicates/unknown ids', () => {
    const city = createDefaultCity(1);
    const many = {
      ...city,
      places: Array.from({ length: 52 }, (_, index) => ({
        ...city.places[index % city.places.length]!,
        id: `place_${index}`,
        name: `Place ${index}`,
      })),
    };
    const draft = createSetupDraft(
      many,
      ['maya_chen', 'theo_park'],
      1,
      { maya_chen: createEmptyBible() },
      {
        placeIds: [...many.places.map((place) => place.id), 'ghost'],
        characterIds: ['theo_park', 'theo_park', 'maya_chen', 'ghost'],
      },
    );
    expect(draft.placeIds).toHaveLength(50);
    expect(draft.placeIds[0]).toBe('place_0');
    expect(Object.keys(draft.places)).toHaveLength(52);
    expect(draft.characterIds).toEqual(['theo_park', 'maya_chen']);
    expect(Object.keys(draft.meters)).toEqual(['theo_park', 'maya_chen']);
    expect(Object.keys(draft.characterHomes)).toEqual(['theo_park', 'maya_chen']);
    expect(Object.keys(draft.characterCalendars)).toEqual(['theo_park', 'maya_chen']);
    expect(draft.characterCalendars.maya_chen).toEqual([]);
    expect(Object.keys(draft.characterSummaries)).toEqual(['theo_park', 'maya_chen']);
    expect(draft.characterSummaries.maya_chen).toBe('');
    expect(draft.protagonistCalendar).toEqual([]);
  });

  it('validates real calendar dates and falls back to today for blank or invalid ones', () => {
    const now = new Date(2026, 11, 17, 12).getTime();
    expect(todayIsoDate(now)).toBe('2026-12-17');
    expect(isValidStartDate('2026-12-17')).toBe(true);
    expect(isValidStartDate('2024-02-29')).toBe(true);
    expect(isValidStartDate('2025-02-29')).toBe(false);
    expect(isValidStartDate('2026-04-31')).toBe(false);
    expect(isValidStartDate('2026-13-01')).toBe(false);
    expect(isValidStartDate('17 Dec 2026')).toBe(false);
    expect(isValidStartDate('')).toBe(false);

    expect(normalizeStartDate('2026-12-17', now)).toBe('2026-12-17');
    expect(normalizeStartDate('2026-02-30', now)).toBe('2026-12-17');
    expect(normalizeStartDate('', now)).toBe('2026-12-17');
    expect(formatStartDate('2026-12-17', now)).toBe('Thursday 17 December 2026');
    expect(formatStartDate('', now)).toBe('Thursday 17 December 2026');
    expect(formatStartDate('2026-01-05', now)).toBe('Monday 5 January 2026');
  });
});

describe('wizard validation', () => {
  it('accepts a complete default draft, including starting stats under the maximum', () => {
    const city = createDefaultCity(1);
    const base = createSetupDraft(
      city,
      CAST,
      1,
      {},
      {
        placeIds: city.places.map((place) => place.id),
        characterIds: CAST,
      },
    );
    expect(base.allowOverStatMax).toBe(false);
    expect(statsTotal(base.stats)).toBe(40);
    const errors = errorsOf(base);
    expect(errors.stats).toBeUndefined();
    expect(allErrorMessages(errors)).toEqual([]);
    expect(stepErrorMessages('sheet', errors)).toEqual([]);
    expect(errorsOf(makeDraft())).toEqual({});
  });

  it('validates The City: run-only city text, 1–50 places and run copies; the apartment lives on Protagonist', () => {
    const city = createDefaultCity(1);
    expect(
      stepErrorMessages(
        'city',
        errorsOf(
          makeDraft({
            city: { cityName: '', premise: '   ', styleGuide: '', openingInstructions: '' },
          }),
        ),
      ),
    ).toEqual([
      'City name is required.',
      'Premise is required.',
      'Style guide is required.',
      'Opening is required.',
    ]);
    expect(
      errorsOf(
        makeDraft({
          city: {
            ...makeDraft().city,
            cityName: 'c'.repeat(81),
            premise: 'p'.repeat(2001),
            styleGuide: 's'.repeat(4001),
            openingInstructions: 'o'.repeat(2001),
          },
        }),
      ),
    ).toMatchObject({
      cityName: 'City name can be at most 80 characters.',
      cityPremise: 'Premise can be at most 2000 characters.',
      cityStyleGuide: 'Style guide can be at most 4000 characters.',
      cityOpening: 'Opening can be at most 2000 characters.',
    });
    expect(stepErrorMessages('city', errorsOf(makeDraft({ placeIds: [] })))).toEqual([
      'Select at least one place for this run.',
    ]);

    const tooMany = {
      ...city,
      places: Array.from({ length: 51 }, (_, index) => ({
        ...city.places[index % city.places.length]!,
        id: `place_${index}`,
      })),
    };
    const manyDraft = { ...makeDraft(), placeIds: tooMany.places.map((place) => place.id) };
    expect(validateSetup(manyDraft, tooMany).places).toBe('Choose at most 50 places for this run.');

    const unknown = errorsOf(makeDraft({ placeIds: ['missing_place'] }));
    expect(unknown.places).toBe('A selected place is no longer in the city library.');

    const edited = makeDraft({
      places: {
        ...makeDraft().places,
        corner_cafe: {
          ...makeDraft().places.corner_cafe!,
          name: '  ',
          summary: '',
          description: 'x'.repeat(1201),
        },
      },
    });
    const placeErrors = errorsOf(edited).placeErrors?.corner_cafe;
    expect(placeErrors).toEqual({
      name: 'Place name is required.',
      summary: 'Place summary is required.',
      description: 'Place description can be at most 1200 characters.',
    });
    expect(stepErrorMessages('city', errorsOf(edited))).toEqual([
      'Place name is required.',
      'Place summary is required.',
      'Place description can be at most 1200 characters.',
    ]);

    const badApartment = errorsOf(
      makeDraft({
        apartment: { name: '', rent: 0, summary: '', description: '' },
      }),
    );
    expect(stepErrorMessages('city', badApartment)).toEqual([]);
    expect(stepErrorMessages('protagonist', badApartment)).toEqual([
      'Apartment name is required.',
      'Rent must be a whole number from $1 to $10,000.',
      'Apartment summary is required.',
      'Apartment description is required.',
    ]);
    expect(
      errorsOf(makeDraft({ apartment: { ...DEFAULT_APARTMENT, rent: 10001 } })).apartmentRent,
    ).toBe('Rent must be a whole number from $1 to $10,000.');
    expect(
      errorsOf(makeDraft({ apartment: { ...DEFAULT_APARTMENT, rent: 12.5 } })).apartmentRent,
    ).toBe('Rent must be a whole number from $1 to $10,000.');
    expect(
      errorsOf(makeDraft({ apartment: { ...DEFAULT_APARTMENT, rent: 1 } })).apartmentRent,
    ).toBeUndefined();
    expect(
      errorsOf(makeDraft({ apartment: { ...DEFAULT_APARTMENT, rent: 10000 } })).apartmentRent,
    ).toBeUndefined();
    expect(
      errorsOf(makeDraft({ apartment: { ...DEFAULT_APARTMENT, name: 'A'.repeat(81) } }))
        .apartmentName,
    ).toBe('Apartment name can be at most 80 characters.');
    expect(
      errorsOf(makeDraft({ apartment: { ...DEFAULT_APARTMENT, summary: 's'.repeat(201) } }))
        .apartmentSummary,
    ).toBe('Apartment summary can be at most 200 characters.');
  });

  it('validates Characters: at least one selected major character', () => {
    expect(stepErrorMessages('characters', errorsOf(makeDraft({ characterIds: [] })))).toEqual([
      'Select at least one character for the run’s major cast.',
    ]);
    expect(errorsOf(makeDraft({ characterIds: ['maya_chen'] })).cast).toBeUndefined();
  });

  it('validates Protagonist: optional fields may stay blank; lengths, age and color are checked', () => {
    expect(errorsOf(makeDraft()).protagonistName).toBeUndefined();
    expect(
      errorsOf(makeDraft({ protagonist: { ...makeDraft().protagonist, age: null } }))
        .protagonistAge,
    ).toBeUndefined();

    const bad = errorsOf(
      makeDraft({
        protagonist: {
          name: 'n'.repeat(81),
          age: -1,
          pronouns: 'p'.repeat(41),
          bio: 'b'.repeat(2401),
          appearance: 'a'.repeat(801),
          accentColor: 'not-a-color',
        },
      }),
    );
    expect(stepErrorMessages('protagonist', bad)).toEqual([
      'Name can be at most 80 characters.',
      'Age must be a whole number from 0 to 999.',
      'Pronouns can be at most 40 characters.',
      'Choose a valid accent color (like #e0a066).',
      'Appearance can be at most 800 characters.',
      'Bio can be at most 2400 characters.',
    ]);
    expect(
      errorsOf(makeDraft({ protagonist: { ...makeDraft().protagonist, age: 17.5 } }))
        .protagonistAge,
    ).toBe('Age must be a whole number from 0 to 999.');
  });

  it('validates Character Sheet stats: under 65 is allowed, over 65 requires the checkbox, whole non-negative numbers only', () => {
    expect(
      errorsOf(makeDraft({ stats: { fitness: 0, appearance: 25, smarts: 20, charm: 20 } })).stats,
    ).toBeUndefined();
    expect(
      errorsOf(makeDraft({ stats: { fitness: 5, appearance: 20, smarts: 20, charm: 20 } })).stats,
    ).toBeUndefined();
    // Under the maximum is valid (starting stats of 10 each total 40).
    expect(
      errorsOf(makeDraft({ stats: { fitness: 10, appearance: 10, smarts: 10, charm: 10 } })).stats,
    ).toBeUndefined();
    expect(
      errorsOf(makeDraft({ stats: { fitness: 20, appearance: 15, smarts: 15, charm: 14 } })).stats,
    ).toBeUndefined();
    expect(
      errorsOf(makeDraft({ stats: { fitness: -1, appearance: 16, smarts: 25, charm: 25 } })).stats,
    ).toBe('Each stat must be a whole number of 0 or more.');
    expect(
      errorsOf(makeDraft({ stats: { fitness: 1.5, appearance: 20, smarts: 20, charm: 23.5 } }))
        .stats,
    ).toBe('Each stat must be a whole number of 0 or more.');
    // Over 65 is blocked while the checkbox is unchecked...
    expect(
      errorsOf(makeDraft({ stats: { fitness: 30, appearance: 15, smarts: 10, charm: 11 } })).stats,
    ).toBe('Stats must total at most 65 (currently 66).');
    // ...and allowed when checked.
    expect(
      errorsOf(
        makeDraft({
          allowOverStatMax: true,
          stats: { fitness: 80, appearance: 60, smarts: 50, charm: 40 },
        }),
      ).stats,
    ).toBeUndefined();
    expect(
      errorsOf(
        makeDraft({
          allowOverStatMax: true,
          stats: { fitness: -1, appearance: 20, smarts: 20, charm: 20 },
        }),
      ).stats,
    ).toBe('Each stat must be a whole number of 0 or more.');
    expect(STAT_TOTAL).toBe(65);
  });

  it('validates starting skills: no count cap, freeform 1-3 words, unique after normalization', () => {
    expect(normalizeStartingSkills(['  ', ' Cooking ', '  '])).toEqual(['Cooking']);
    expect(errorsOf(makeDraft({ skills: [] })).skills).toBeUndefined();
    expect(
      errorsOf(makeDraft({ skills: ['Cooking', 'Guitar', 'Spanish'] })).skills,
    ).toBeUndefined();
    // There is no hard limit on how many skills can be added.
    expect(
      errorsOf(
        makeDraft({
          skills: ['Cooking', 'Guitar', 'Spanish', 'Public speaking', 'Painting', 'Running'],
        }),
      ).skills,
    ).toBeUndefined();
    expect(
      normalizeStartingSkills([
        'Cooking',
        'Guitar',
        'Spanish',
        'Running',
        'Painting',
        'Swimming',
        'Cycling',
      ]),
    ).toHaveLength(7);
    expect(
      errorsOf(makeDraft({ skills: ['Public speaking', 'Guitar', '  '] })).skills,
    ).toBeUndefined();
    expect(errorsOf(makeDraft({ skills: ['Cooking', '  cooking ', 'Guitar'] })).skills).toBe(
      'Starting skills must be unique.',
    );
    expect(errorsOf(makeDraft({ skills: ['Cooking', 'one two three four'] })).skills).toBe(
      'Use 3 words or fewer for each starting skill.',
    );
    expect(errorsOf(makeDraft({ skills: ['x'.repeat(61), 'Cooking'] })).skills).toBe(
      'Skill names can be at most 60 characters.',
    );
  });

  it('never errors on blank/invalid dates (they fall back to today) and validates tone/pace ids', () => {
    expect(WIZARD_STEPS.map((step) => step.label)).toEqual([
      'The City',
      'Characters',
      'Protagonist',
      'Character Sheet',
      'Tone & Pace',
      'Relationships',
      'Generate',
      'Review',
    ]);
    const draft = makeDraft({ startDate: 'not-a-date' });
    expect(errorsOf(draft)).toEqual({});

    const badTone = errorsOf(makeDraft({ tone: 'nope' as never, pace: 'nope' as never }));
    expect(stepErrorMessages('tone', badTone)).toEqual(['Choose a tone.', 'Choose a pace.']);

    // “Write your own” replaces a preset with player-written text for either choice.
    const customEmpty = errorsOf(
      makeDraft({
        tone: CUSTOM_OPTION_ID,
        customTone: '   ',
        pace: CUSTOM_OPTION_ID,
        customPace: '',
      }),
    );
    expect(stepErrorMessages('tone', customEmpty)).toEqual([
      'Describe your custom tone.',
      'Describe your custom pace.',
    ]);
    const customValid = makeDraft({
      tone: CUSTOM_OPTION_ID,
      customTone: '  Dreamlike and wistful  ',
      pace: CUSTOM_OPTION_ID,
      customPace: '  Quick scenes with long pauses  ',
    });
    expect(errorsOf(customValid)).toEqual({});
    expect(
      errorsOf(
        makeDraft({
          tone: CUSTOM_OPTION_ID,
          customTone: 't'.repeat(CUSTOM_TONE_MAX + 1),
          pace: CUSTOM_OPTION_ID,
          customPace: 'p'.repeat(CUSTOM_PACE_MAX + 1),
        }),
      ),
    ).toMatchObject({
      tone: `Custom tone can be at most ${CUSTOM_TONE_MAX} characters.`,
      pace: `Custom pace can be at most ${CUSTOM_PACE_MAX} characters.`,
    });
    const sampleTone = TONES[0]!;
    const samplePace = PACES[0]!;
    expect(toneLabel(sampleTone.id)).toBe(sampleTone.label);
    expect(toneLabel(CUSTOM_OPTION_ID, 'Dreamlike and wistful')).toBe('Dreamlike and wistful');
    expect(paceLabel(samplePace.id)).toBe(samplePace.label);
    expect(paceLabel(CUSTOM_OPTION_ID, 'Quick scenes with long pauses')).toBe(
      'Quick scenes with long pauses',
    );
    expect(tonePrompt(sampleTone.id)).toBe(`${sampleTone.label}: ${sampleTone.description}`);
    expect(tonePrompt(CUSTOM_OPTION_ID, '  Dreamlike  ')).toBe('Custom tone: Dreamlike');
    expect(pacePrompt(samplePace.id)).toBe(`${samplePace.label}: ${samplePace.description}`);
    expect(pacePrompt(CUSTOM_OPTION_ID, '  Quick scenes  ')).toBe('Custom pace: Quick scenes');
  });

  it('validates Relationships: meters in −100…100 whole numbers and directional status/summary/details for selected cast', () => {
    const valid = makeDraft({
      meters: {
        maya_chen: { affinity: -100, attraction: 100 },
        theo_park: { affinity: 10, attraction: -10 },
      },
      relationships: {
        maya_chen: {
          theo_park: {
            status: 'Friend',
            summary: 'They met at the café.',
            details: 'They met at the café and still share closing shifts.',
          },
          [PROTAGONIST_RELATIONSHIP_ID]: {
            status: 'Acquaintance',
            summary: 'Knows them from the café.',
            details: 'Knows them from the café and waves across the room.',
          },
        },
        theo_park: {
          maya_chen: {
            status: 'Rival',
            summary: 'Competes for the same shifts.',
            details: 'Competes for the same shifts and keeps score.',
          },
        },
      },
    });
    expect(errorsOf(valid)).toEqual({});

    // The protagonist target is always a valid directional relationship target for the
    // selected cast (only cast -> protagonist is stored; the protagonist's own opinions
    // of characters are not).
    expect(
      errorsOf(
        makeDraft({
          characterIds: ['maya_chen'],
          relationships: {
            maya_chen: {
              [PROTAGONIST_RELATIONSHIP_ID]: {
                status: 'Bestie' as never,
                summary: '',
                details: '',
              },
            },
          },
        }),
      ).relationshipErrors,
    ).toEqual({
      [`maya_chen>${PROTAGONIST_RELATIONSHIP_ID}`]: 'Choose a valid relationship status.',
    });
    // A prototype-row entry keyed by the protagonist id is ignored, never validated.
    expect(
      errorsOf(
        makeDraft({
          characterIds: ['maya_chen'],
          relationships: {
            [PROTAGONIST_RELATIONSHIP_ID]: {
              maya_chen: { status: 'Bestie' as never, summary: 'x'.repeat(500), details: '' },
            },
          },
        }),
      ).relationshipErrors,
    ).toBeUndefined();

    expect(
      errorsOf(makeDraft({ meters: { maya_chen: { affinity: 101, attraction: 0 } } })).meters,
    ).toBe('Affinity and Attraction must be whole numbers from -100 to 100.');
    expect(
      errorsOf(makeDraft({ meters: { maya_chen: { affinity: 1.5, attraction: 0 } } })).meters,
    ).toBe('Affinity and Attraction must be whole numbers from -100 to 100.');
    expect(
      errorsOf(
        makeDraft({
          relationships: {
            maya_chen: {
              theo_park: { status: 'Bestie' as never, summary: '', details: '' },
            },
            theo_park: {
              maya_chen: { status: 'Friend', summary: 's'.repeat(241), details: '' },
            },
          },
        }),
      ).relationshipErrors,
    ).toEqual({
      'maya_chen>theo_park': 'Choose a valid relationship status.',
      'theo_park>maya_chen': 'Relationship summaries can be at most 240 characters.',
    });
    expect(
      errorsOf(
        makeDraft({
          relationships: {
            maya_chen: {
              theo_park: { status: 'Friend', summary: 'Fine.', details: 'd'.repeat(1001) },
            },
          },
        }),
      ).relationshipErrors,
    ).toEqual({
      'maya_chen>theo_park': 'Relationship details can be at most 1000 characters.',
    });
    // Relationships touching an unselected character are ignored.
    expect(
      errorsOf(
        makeDraft({
          characterIds: ['maya_chen'],
          relationships: {
            maya_chen: {
              theo_park: { status: 'Bestie' as never, summary: 'x'.repeat(500), details: '' },
            },
          },
        }),
      ).relationshipErrors,
    ).toBeUndefined();
  });

  it('validates the Review save title only when edited', () => {
    expect(errorsOf(makeDraft()).saveTitle).toBeUndefined();
    expect(errorsOf(makeDraft({ saveTitle: '', saveTitleEdited: true })).saveTitle).toBe(
      'Save title is required.',
    );
    expect(
      errorsOf(makeDraft({ saveTitle: 't'.repeat(201), saveTitleEdited: true })).saveTitle,
    ).toBe('Save title can be at most 200 characters.');
    expect(
      errorsOf(makeDraft({ saveTitle: 'A New Life', saveTitleEdited: true })).saveTitle,
    ).toBeUndefined();
  });

  it('describes stat values with the game-design status bands on a 0-100 scale', () => {
    expect([0, 14, 15, 29, 30, 49, 50, 69, 70, 89, 90, 100, 65].map(statQuality)).toEqual([
      'bad',
      'bad',
      'average',
      'average',
      'decent',
      'decent',
      'good',
      'good',
      'excellent',
      'excellent',
      'best',
      'best',
      'good',
    ]);
    expect(statQuality(Number.NaN)).toBe('bad');
  });

  it('raises a stat within the 65-point budget and takes any overflow from the other stats', () => {
    // Raising a stat while under budget leaves the other stats alone.
    expect(
      withStatValue({ fitness: 10, appearance: 10, smarts: 10, charm: 10 }, 'fitness', 20),
    ).toEqual({ fitness: 20, appearance: 10, smarts: 10, charm: 10 });

    // At the budget, a +1 step takes one point from the highest other stat (ties by stat order).
    expect(
      withStatValue({ fitness: 20, appearance: 15, smarts: 15, charm: 15 }, 'fitness', 21),
    ).toEqual({ fitness: 21, appearance: 14, smarts: 15, charm: 15 });

    // A larger jump takes the overflow from the highest other stats first.
    expect(
      withStatValue({ fitness: 6, appearance: 24, smarts: 20, charm: 15 }, 'appearance', 30),
    ).toEqual({ fitness: 6, appearance: 30, smarts: 14, charm: 15 });
    expect(statsTotal({ fitness: 6, appearance: 30, smarts: 14, charm: 15 })).toBe(STAT_TOTAL);

    // Going past 65 outright drains the others down and lands on 65.
    expect(
      withStatValue({ fitness: 6, appearance: 10, smarts: 14, charm: 35 }, 'fitness', 90),
    ).toEqual({ fitness: 65, appearance: 0, smarts: 0, charm: 0 });
    // Values below 0 clamp to 0 without touching the others.
    expect(
      withStatValue({ fitness: 20, appearance: 15, smarts: 15, charm: 15 }, 'fitness', -5),
    ).toEqual({ fitness: 0, appearance: 15, smarts: 15, charm: 15 });
  });

  it('does not raise a stat past 65 when every other stat is already 0', () => {
    expect(
      withStatValue({ fitness: 65, appearance: 0, smarts: 0, charm: 0 }, 'fitness', 66),
    ).toEqual({ fitness: 65, appearance: 0, smarts: 0, charm: 0 });
    expect(
      withStatValue({ fitness: 65, appearance: 0, smarts: 0, charm: 0 }, 'fitness', 99),
    ).toEqual({ fitness: 65, appearance: 0, smarts: 0, charm: 0 });
    // With a little room left in the budget, the stat can still rise up to 65.
    expect(
      withStatValue({ fitness: 60, appearance: 0, smarts: 0, charm: 0 }, 'fitness', 66),
    ).toEqual({ fitness: 65, appearance: 0, smarts: 0, charm: 0 });
  });

  it('allows stats over the 65-point budget when the over-max option is on, up to 100 each', () => {
    // No budget siphon: the edited stat rises and the others stay untouched.
    expect(
      withStatValue({ fitness: 20, appearance: 15, smarts: 15, charm: 15 }, 'fitness', 80, true),
    ).toEqual({ fitness: 80, appearance: 15, smarts: 15, charm: 15 });
    expect(
      withStatValue({ fitness: 100, appearance: 80, smarts: 60, charm: 40 }, 'fitness', 140, true),
    ).toEqual({ fitness: 100, appearance: 80, smarts: 60, charm: 40 });
    expect(
      withStatValue({ fitness: 20, appearance: 15, smarts: 15, charm: 15 }, 'charm', -5, true),
    ).toEqual({ fitness: 20, appearance: 15, smarts: 15, charm: 0 });
  });

  it('collects all error messages in step order without duplicates', () => {
    const city = createDefaultCity(1);
    const draft = createSetupDraft(
      city,
      [],
      1,
      {},
      {
        placeIds: city.places.map((place) => place.id),
      },
    );
    const messages = allErrorMessages(errorsOf(draft));
    expect(messages[0]).toBe('Select at least one character for the run’s major cast.');
    expect(messages).not.toContain('Stats must total at most 65 (currently 40).');
    expect(new Set(messages).size).toBe(messages.length);
  });
});

describe('wizard accessors and run copy flags', () => {
  it('falls back to “unnamed” and “you”, and derives/locks the save title', () => {
    const draft = makeDraft();
    expect(protagonistDisplayName(draft)).toBe('unnamed');
    expect(protagonistDisplayPronouns(draft)).toBe('you');
    // Relationship labels fall back to "Protagonist" (never "unnamed") until a name is entered.
    expect(protagonistRelationshipTargetName(draft)).toBe('Protagonist');
    expect(defaultSaveTitle(draft, 'Lantern City')).toBe('unnamed — Lantern City');
    expect(effectiveSaveTitle(draft, 'Lantern City')).toBe('unnamed — Lantern City');

    const named = makeDraft({
      protagonist: { ...draft.protagonist, name: '  Wren  ', pronouns: 'she/her' },
    });
    expect(protagonistDisplayName(named)).toBe('Wren');
    expect(protagonistDisplayPronouns(named)).toBe('she/her');
    expect(protagonistRelationshipTargetName(named)).toBe('Wren');
    expect(effectiveSaveTitle(named, 'Lantern City')).toBe('Wren — Lantern City');

    const edited = { ...named, saveTitle: 'A Lamp in the Window', saveTitleEdited: true };
    expect(effectiveSaveTitle(edited, 'Lantern City')).toBe('A Lamp in the Window');
  });

  it('reads default meters/relationships and detects manual relationships for selected cast and the protagonist', () => {
    const draft = makeDraft({
      meters: { maya_chen: { affinity: 12, attraction: -3 } },
      relationships: {
        maya_chen: {
          theo_park: {
            status: 'Friend',
            summary: 'Old friends.',
            details: 'Old friends from school.',
          },
        },
      },
    });
    expect(meterFor(draft, 'maya_chen')).toEqual({ affinity: 12, attraction: -3 });
    expect(meterFor(draft, 'theo_park')).toEqual({ affinity: 0, attraction: 0 });
    expect(relationshipFor(draft, 'maya_chen', 'theo_park')).toEqual({
      status: 'Friend',
      summary: 'Old friends.',
      details: 'Old friends from school.',
    });
    expect(relationshipFor(draft, 'theo_park', 'maya_chen')).toEqual({
      status: 'Unknown',
      summary: '',
      details: '',
    });
    expect(relationshipFor(draft, 'maya_chen', PROTAGONIST_RELATIONSHIP_ID)).toEqual({
      status: 'Unknown',
      summary: '',
      details: '',
    });
    expect(hasManualRelationships(draft)).toBe(true);
    expect(hasManualRelationships(makeDraft())).toBe(false);
    expect(hasManualRelationships({ ...draft, characterIds: ['theo_park'] })).toBe(false);
    // A protagonist-only relationship counts as manual, and stays counted even if the
    // other cast member is the only one selected.
    const withProtagonist = makeDraft({
      characterIds: ['maya_chen'],
      relationships: {
        maya_chen: {
          [PROTAGONIST_RELATIONSHIP_ID]: {
            status: 'Friend',
            summary: 'Trusts them.',
            details: 'Trusts them with the shop keys.',
          },
        },
      },
    });
    expect(relationshipFor(withProtagonist, 'maya_chen', PROTAGONIST_RELATIONSHIP_ID)).toEqual({
      status: 'Friend',
      summary: 'Trusts them.',
      details: 'Trusts them with the shop keys.',
    });
    expect(hasManualRelationships(withProtagonist)).toBe(true);
    // A protagonist-opinion row is never created/stored and is ignored by manual detection.
    expect(
      hasManualRelationships(
        makeDraft({
          characterIds: ['maya_chen'],
          relationships: {
            [PROTAGONIST_RELATIONSHIP_ID]: {
              maya_chen: { status: 'Rival', summary: 'Sees them as a rival.', details: '' },
            },
          },
        }),
      ),
    ).toBe(false);
    expect(
      hasManualRelationships(
        makeDraft({
          relationships: {
            maya_chen: { theo_park: { status: 'Unknown', summary: '   ', details: '' } },
          },
        }),
      ),
    ).toBe(false);
    expect(
      hasManualRelationships(
        makeDraft({
          relationships: {
            maya_chen: {
              [PROTAGONIST_RELATIONSHIP_ID]: { status: 'Unknown', summary: '   ', details: '' },
            },
          },
        }),
      ),
    ).toBe(false);
  });

  it('flags run-only place edits against the library copy', () => {
    const city = createDefaultCity(1);
    const draft = makeDraft();
    const cafe = city.places[0]!;
    expect(isPlaceEdited(draft, cafe)).toBe(false);
    expect(editedPlaceIds(draft, city)).toEqual([]);

    const edited: SetupDraft = {
      ...draft,
      places: {
        ...draft.places,
        corner_cafe: {
          ...draft.places.corner_cafe!,
          name: 'The Corner Café (Run)',
          summary: 'Run summary.',
          description: 'Run description.',
        },
      },
    };
    expect(isPlaceEdited(edited, cafe)).toBe(true);
    expect(editedPlaceIds(edited, city)).toEqual(['corner_cafe']);
    // Editing the run copy never touches the library.
    expect(cafe.name).toBe('The Corner Café');
    expect(draft.places.corner_cafe).toEqual({
      name: cafe.name,
      icon: cafe.icon,
      color: cafe.color,
      summary: cafe.summary,
      description: cafe.description,
      images: [],
      minorCharacters: [],
    });
    expect(editedPlaceIds(edited, city)).toEqual(['corner_cafe']);
    // Changing only the run icon still marks the copy as edited and leaves the library icon alone.
    const iconEdited: SetupDraft = {
      ...draft,
      places: {
        ...draft.places,
        corner_cafe: { ...draft.places.corner_cafe!, icon: 'star' },
      },
    };
    expect(isPlaceEdited(iconEdited, cafe)).toBe(true);
    expect(editedPlaceIds(iconEdited, city)).toEqual(['corner_cafe']);
    expect(draft.places.corner_cafe!.icon).toBe(cafe.icon);
    expect(cafe.icon).not.toBe('star');
    // Changing only the run accent color or adding a run-only background also counts.
    const colorEdited: SetupDraft = {
      ...draft,
      places: {
        ...draft.places,
        corner_cafe: { ...draft.places.corner_cafe!, color: '#38bdf8' },
      },
    };
    expect(isPlaceEdited(colorEdited, cafe)).toBe(true);
    expect(editedPlaceIds(colorEdited, city)).toEqual(['corner_cafe']);
    expect(cafe.color).toBe('#e0a066');
    const imageEdited: SetupDraft = {
      ...draft,
      places: {
        ...draft.places,
        corner_cafe: {
          ...draft.places.corner_cafe!,
          images: [{ time: 'morning', name: 'morning.png', dataUrl: 'data:image/png;base64,AAAA' }],
        },
      },
    };
    expect(isPlaceEdited(imageEdited, cafe)).toBe(true);
    expect(editedPlaceIds(imageEdited, city)).toEqual(['corner_cafe']);
    // The library place's own images (none by default) are untouched by the run upload.
    expect(cafe.images).toEqual([]);
    // A library image reference copied into the run is not an edit until it changes.
    const withLibraryImage = {
      ...city,
      places: city.places.map((place, index) =>
        index === 0
          ? {
              ...place,
              images: [
                {
                  id: 'img_morning',
                  time: 'morning' as const,
                  file: 'morning-cafe.png',
                  name: 'cafe.png',
                  mime: 'image/png',
                  size: 12,
                  addedAt: 1,
                },
              ],
            }
          : place,
      ),
    };
    const copiedDraft = createSetupDraft(withLibraryImage, [], 1);
    expect(copiedDraft.places.corner_cafe!.images).toEqual([
      { time: 'morning', name: 'cafe.png', file: 'morning-cafe.png' },
    ]);
    expect(isPlaceEdited(copiedDraft, withLibraryImage.places[0]!)).toBe(false);
    expect(
      isPlaceEdited(
        {
          ...copiedDraft,
          places: {
            ...copiedDraft.places,
            corner_cafe: { ...copiedDraft.places.corner_cafe!, images: [] },
          },
        },
        withLibraryImage.places[0]!,
      ),
    ).toBe(true);
    // Unselected places are not reported even when their copy differs.
    expect(editedPlaceIds({ ...edited, placeIds: ['marlowe_park'] }, city)).toEqual([]);
  });
});

describe('buildNewGameSnapshot', () => {
  const now = new Date(2026, 11, 17, 12).getTime();

  it('builds the apartment home base, copies selected destinations with run edits, and leaves the library untouched', () => {
    const city = createDefaultCity(1);
    const draft = makeDraft({
      placeIds: ['marlowe_park', 'corner_cafe'],
      places: {
        ...makeDraft().places,
        marlowe_park: {
          ...makeDraft().places.marlowe_park!,
          name: '  Marlowe Green  ',
          icon: 'star',
          color: '#38bdf8',
          summary: '  A greener run-only park.  ',
          description: '  Run-only description for {{city}}.  ',
          images: [{ time: 'evening', name: 'park.png', dataUrl: 'data:image/png;base64,AAAA' }],
        },
      },
      apartment: {
        name: '  The Blue Door Loft  ',
        rent: 950,
        summary: '  A loft above the old print shop.  ',
        description: '  Two rooms in Lantern City with a tram view.  ',
      },
      startDate: '2026-12-17',
      tone: TONES.find((tone) => tone.id !== DEFAULT_TONE)?.id ?? TONES[0]!.id,
      pace: PACES.find((pace) => pace.id !== DEFAULT_PACE)?.id ?? PACES[0]!.id,
    });

    const snapshot = buildNewGameSnapshot(draft, city, now);

    expect(snapshot.saveTitle).toBe('unnamed — Lantern City');
    expect(snapshot.startDate).toBe('2026-12-17');
    expect(snapshot.tone).toBe(draft.tone);
    expect(snapshot.pace).toBe(draft.pace);
    expect(snapshot.startingBalance).toBe(STARTING_BALANCE);
    expect(snapshot.rent).toBe(950);
    expect(snapshot.apartment).toEqual({
      name: 'The Blue Door Loft',
      rent: 950,
      summary: 'A loft above the old print shop.',
      description: 'Two rooms in {{city}} with a tram view.',
    });

    expect(snapshot.city.startingHomePlaceId).toBe('apartment');
    expect(snapshot.city.places.map((place) => place.id)).toEqual([
      'apartment',
      'marlowe_park',
      'corner_cafe',
    ]);
    expect(snapshot.city.places[0]).toEqual({
      id: 'apartment',
      name: 'The Blue Door Loft',
      icon: 'home',
      color: '#e0a066',
      summary: 'A loft above the old print shop.',
      description: 'Two rooms in {{city}} with a tram view.',
      images: [],
      minorCharacters: [],
      backdrop: 'apartment',
      home: true,
      locked: true,
      rent: 950,
      discovered: true,
    });
    const park = snapshot.city.places[1]!;
    expect(park).toMatchObject({
      id: 'marlowe_park',
      name: 'Marlowe Green',
      icon: 'star',
      color: '#38bdf8',
      summary: 'A greener run-only park.',
      description: 'Run-only description for {{city}}.',
      images: [{ time: 'evening', name: 'park.png', dataUrl: 'data:image/png;base64,AAAA' }],
      backdrop: 'park',
      discovered: false,
    });
    expect(park).not.toHaveProperty('map');
    expect(park).not.toHaveProperty('home');
    expect(park).not.toHaveProperty('rent');

    // The unedited destination keeps its library copy.
    const cafe = snapshot.city.places[2]!;
    const libraryCafe = city.places.find((place) => place.id === 'corner_cafe')!;
    expect(cafe).toMatchObject({
      id: 'corner_cafe',
      name: libraryCafe.name,
      icon: libraryCafe.icon,
      color: libraryCafe.color,
      summary: libraryCafe.summary,
      description: libraryCafe.description,
      images: [],
      backdrop: 'cafe',
      discovered: false,
    });
    // Library is untouched, including the park icon/color/images changed only for this run.
    const libraryPark = city.places.find((place) => place.id === 'marlowe_park')!;
    expect(libraryPark.name).toBe('Marlowe Park');
    expect(libraryPark.icon).not.toBe('star');
    expect(libraryPark.color).not.toBe('#38bdf8');
    expect(libraryPark.images).toEqual([]);
    expect(city.places.find((place) => place.id === 'corner_cafe')!.name).toBe('The Corner Café');
  });

  it('uses run-only city text in the snapshot (with the city tag) without changing the library city', () => {
    const city = createDefaultCity(1);
    const draft = makeDraft({
      city: {
        cityName: '  Harbor City  ',
        premise: '  Welcome to Harbor City — ferries, salt wind and late trams.  ',
        styleGuide: '  Warm and grounded, with {{city}} humor.  ',
        openingInstructions: '  Open on the first ferry whistle in Harbor City.  ',
      },
    });

    const snapshot = buildNewGameSnapshot(draft, city, now);
    expect(snapshot.city.cityName).toBe('Harbor City');
    expect(snapshot.city.premise).toBe('Welcome to {{city}} — ferries, salt wind and late trams.');
    expect(snapshot.city.styleGuide).toBe('Warm and grounded, with {{city}} humor.');
    expect(snapshot.city.openingInstructions).toBe('Open on the first ferry whistle in {{city}}.');

    // The authored city record is untouched.
    expect(city.cityName).toBe('Lantern City');
    expect(city.premise).toBe(makeDraft().city.premise);
    expect(city.styleGuide).toBe(makeDraft().city.styleGuide);
  });

  it('caps destinations at 50, skips unknown/duplicate ids, and uses today for blank/invalid dates', () => {
    const city = createDefaultCity(1);
    const places = Array.from({ length: 55 }, (_, index) => ({
      ...city.places[index % city.places.length]!,
      id: `place_${index}`,
      name: `Place ${index}`,
    }));
    const manyCity = { ...city, places };
    const draft = {
      ...makeDraft(),
      placeIds: ['unknown', ...places.map((place) => place.id), 'place_0'],
      startDate: '2026-02-30',
    };
    const snapshot = buildNewGameSnapshot(draft, manyCity, now);
    expect(snapshot.city.places).toHaveLength(1 + MAX_RUN_PLACES);
    expect(snapshot.city.places[1]!.id).toBe('place_0');
    expect(snapshot.city.places[50]!.id).toBe('place_49');
    expect(snapshot.startDate).toBe('2026-12-17');
  });

  it('normalises the protagonist and cast: fallbacks, accent, stats, skills, meters and directional relationships', () => {
    const city = createDefaultCity(1);
    const draft = makeDraft({
      protagonist: {
        name: '  Wren  ',
        age: 27,
        pronouns: '  ',
        bio: '  New in Lantern City.  ',
        appearance: '  Tall, dark coat.  ',
        accentColor: '#ABC',
      },
      stats: { fitness: 5, appearance: 20, smarts: 20, charm: 20 },
      skills: ['  Cooking ', 'cooking', 'Public   speaking', 'Guitar', 'Fourth'],
      characterIds: ['maya_chen', 'theo_park'],
      meters: {
        maya_chen: { affinity: 12, attraction: -3 },
        theo_park: { affinity: 500, attraction: -500 },
      },
      relationships: {
        maya_chen: {
          theo_park: {
            status: 'Friend',
            summary: '  They   share shifts.  ',
            details: '  They   share   shifts   every   week.  ',
          },
          [PROTAGONIST_RELATIONSHIP_ID]: {
            status: 'Acquaintance',
            summary: '  Curious   about them.  ',
            details: '  Curious   about   them   and   their   quiet   routine.  ',
          },
          ghost: { status: 'Enemy', summary: 'Ignored.', details: '' },
        },
      },
      tone: 'bad-tone' as never,
      pace: 'bad-pace' as never,
      saveTitle: '  A Lamp in the Window  ',
      saveTitleEdited: true,
    });

    const snapshot = buildNewGameSnapshot(draft, city, now);
    expect(snapshot.saveTitle).toBe('A Lamp in the Window');
    expect(snapshot.tone).toBe(DEFAULT_TONE);
    expect(snapshot.customTone).toBe('');
    expect(snapshot.pace).toBe(DEFAULT_PACE);
    expect(snapshot.customPace).toBe('');
    expect(snapshot.protagonist).toEqual({
      name: 'Wren',
      age: 27,
      pronouns: 'you',
      bio: 'New in {{city}}.',
      appearance: 'Tall, dark coat.',
      accentColor: '#aabbcc',
      stats: { fitness: 5, appearance: 20, smarts: 20, charm: 20 },
      skills: [
        { id: 'skill_1', name: 'Cooking', progress: 1 },
        { id: 'skill_2', name: 'Public speaking', progress: 1 },
        { id: 'skill_3', name: 'Guitar', progress: 1 },
        { id: 'skill_4', name: 'Fourth', progress: 1 },
      ],
      calendar: [],
    });
    expect(snapshot.protagonist).not.toHaveProperty('relationships');
    expect(snapshot).not.toHaveProperty('bibles');
    expect(snapshot).not.toHaveProperty('calendar');
    expect(snapshot.castIds).toEqual(['maya_chen', 'theo_park']);
    expect(snapshot.cast.maya_chen).toMatchObject({
      name: '',
      affinity: 12,
      attraction: -3,
      relationships: {
        theo_park: {
          status: 'Friend',
          summary: 'They share shifts.',
          details: 'They share shifts every week.',
        },
      },
      protagonistRelationship: {
        status: 'Acquaintance',
        summary: 'Curious about them.',
        details: 'Curious about them and their quiet routine.',
      },
      homeLocationId: null,
      calendar: [],
      summary: '',
      metProtagonist: false,
      gaveContactInfo: false,
    });
    expect(snapshot.cast.theo_park).toMatchObject({
      affinity: 100,
      attraction: -100,
      relationships: {
        maya_chen: {
          status: 'Unknown',
          summary: 'theo_park has not met maya_chen yet.',
          details: 'theo_park has not met maya_chen yet.',
        },
      },
      protagonistRelationship: {
        status: 'Unknown',
        summary: 'theo_park has not met Wren yet.',
        details: 'theo_park has not met Wren yet.',
      },
      homeLocationId: null,
      calendar: [],
      summary: '',
      metProtagonist: false,
      gaveContactInfo: false,
    });
    // The starting apartment is discovered; selected destinations start undiscovered.
    expect(snapshot.city.places.find((place) => place.home)?.discovered).toBe(true);
    expect(
      snapshot.city.places.filter((place) => !place.home).every((place) => !place.discovered),
    ).toBe(true);
    expect(snapshot.cast.maya_chen!.relationships).not.toHaveProperty('ghost');
    expect(snapshot.cast.maya_chen!.relationships).not.toHaveProperty(PROTAGONIST_RELATIONSHIP_ID);
  });

  it('defaults Unknown relationship summaries and details to "X has not met Y yet."', () => {
    const city = createDefaultCity(1);
    const base = makeDraft();
    const draft: SetupDraft = {
      ...base,
      protagonist: { ...base.protagonist, name: '  Wren  ' },
      characters: {
        ...base.characters,
        maya_chen: { ...createEmptyBible(), name: 'Maya Chen' },
        theo_park: { ...createEmptyBible(), name: 'Theo Park' },
      },
    };
    const snapshot = buildNewGameSnapshot(draft, city, now);
    const fallback = 'Maya Chen has not met Theo Park yet.';
    expect(snapshot.cast.maya_chen!.relationships.theo_park).toEqual({
      status: 'Unknown',
      summary: fallback,
      details: fallback,
    });
    expect(snapshot.cast.maya_chen!.protagonistRelationship).toEqual({
      status: 'Unknown',
      summary: 'Maya Chen has not met Wren yet.',
      details: 'Maya Chen has not met Wren yet.',
    });
    expect(snapshot.cast.theo_park!.relationships.maya_chen).toEqual({
      status: 'Unknown',
      summary: 'Theo Park has not met Maya Chen yet.',
      details: 'Theo Park has not met Maya Chen yet.',
    });
    expect(snapshot.cast.theo_park!.protagonistRelationship).toEqual({
      status: 'Unknown',
      summary: 'Theo Park has not met Wren yet.',
      details: 'Theo Park has not met Wren yet.',
    });
  });

  it('omits age when blank and drops orphaned relationships when cast is narrowed', () => {
    const city = createDefaultCity(1);
    const draft = makeDraft({
      protagonist: { ...makeDraft().protagonist, name: '', age: 5000, accentColor: 'nope' },
      characterIds: ['maya_chen'],
      meters: {
        maya_chen: { affinity: 4, attraction: 2 },
        theo_park: { affinity: 9, attraction: 9 },
      },
      relationships: {
        maya_chen: {
          theo_park: { status: 'Enemy', summary: 'Should be dropped.', details: '' },
          [PROTAGONIST_RELATIONSHIP_ID]: { status: 'Friend', summary: 'Kept.', details: '' },
        },
      },
      startDate: '',
    });
    const snapshot = buildNewGameSnapshot(draft, city, now);
    expect(snapshot.protagonist.name).toBe('unnamed');
    expect(snapshot.protagonist).not.toHaveProperty('age');
    expect(snapshot.protagonist.accentColor).toBe('#e0a066');
    expect(snapshot.protagonist.bio).toBe('');
    expect(snapshot.protagonist).not.toHaveProperty('relationships');
    expect(snapshot.castIds).toEqual(['maya_chen']);
    expect(snapshot.cast.maya_chen).toMatchObject({
      affinity: 4,
      attraction: 2,
      relationships: {},
      protagonistRelationship: { status: 'Friend', summary: 'Kept.', details: '' },
      homeLocationId: null,
      calendar: [],
      summary: '',
    });
    expect(snapshot.cast).not.toHaveProperty('theo_park');
    expect(snapshot.startDate).toBe('2026-12-17');
  });

  it('carries generated homes and per-character calendars inside the cast, with an own calendar for the protagonist', () => {
    const city = createDefaultCity(1);
    const base = makeDraft({
      startDate: '2026-12-17', // Thursday
      characterIds: ['maya_chen', 'theo_park'],
      characterHomes: {
        ...makeDraft().characterHomes,
        maya_chen: {
          name: "Maya's Lantern Loft",
          summary: 'A snug loft above a bakery in Lantern City.',
          description: 'Warm, cluttered and always smelling of bread.',
        },
        theo_park: {
          name: "Theo's Garage Loft",
          summary: 'A loft over a bike shop.',
          description: 'Bike frames and chess boards everywhere.',
        },
      },
    });
    const draft: SetupDraft = {
      ...base,
      characters: {
        ...base.characters,
        maya_chen: { ...base.characters.maya_chen!, name: 'Maya Chen' },
        theo_park: { ...base.characters.theo_park!, name: 'Theo Park' },
      },
      characterSummaries: {
        maya_chen: '  Keeps the pottery studio in Lantern City open late.  ',
        theo_park: 'Fixes bikes and talks chess in Lantern City.',
      },
      characterCalendars: {
        maya_chen: [
          {
            id: 'ce_recurring_thursday_evening',
            kind: 'recurring',
            attendees: [],
            weekday: 'thursday',
            time: 'evening',
            title: 'Pottery class',
            detail: 'Wheel-throwing with the regulars.',
            locationId: 'corner_cafe',
            newLocation: false,
          },
          {
            id: 'ce_once_d2_evening',
            kind: 'once',
            attendees: [],
            date: '2026-12-18',
            time: 'evening',
            title: 'Gallery opening in Lantern City',
            detail: 'Meet a friend.',
            summary: '',
            locationId: null,
            newLocation: true,
          },
        ],
        theo_park: [
          {
            id: 'ce_recurring_saturday_afternoon',
            kind: 'recurring',
            attendees: [],
            weekday: 'saturday',
            time: 'afternoon',
            title: 'Chess in the park',
            detail: '',
            locationId: null,
            newLocation: true,
          },
        ],
      },
      protagonistCalendar: [
        {
          id: 'ce_once_d1_afternoon',
          kind: 'once',
          attendees: [],
          date: '2026-12-17',
          time: 'afternoon',
          title: 'Landlord check-in',
          detail: 'Hand over the deposit.',
          summary: 'The landlord was kind in Lantern City.',
          locationId: null,
          newLocation: true,
        },
        {
          id: 'ce_recurring_thursday_morning',
          kind: 'recurring',
          attendees: [],
          weekday: 'thursday',
          time: 'morning',
          title: 'Morning journal',
          detail: '',
          locationId: null,
          newLocation: true,
        },
      ],
    };

    const snapshot = buildNewGameSnapshot(draft, city, now);
    // Character profiles live directly inside each cast member (no bibles map).
    expect(snapshot).not.toHaveProperty('bibles');
    expect(snapshot.cast.maya_chen).toMatchObject({
      name: 'Maya Chen',
      summary: 'Keeps the pottery studio in {{city}} open late.',
      metProtagonist: false,
      gaveContactInfo: false,
    });
    expect(snapshot.cast.theo_park!.summary).toBe('Fixes bikes and talks chess in {{city}}.');
    expect(snapshot.cast.maya_chen).not.toHaveProperty('schedule');
    expect(snapshot.cast.theo_park!.name).toBe('Theo Park');
    // Homes are referenced by location id; the details live once in city.places.
    expect(snapshot.cast.maya_chen!.homeLocationId).toBe('home_maya_chen');
    expect(snapshot.cast.theo_park!.homeLocationId).toBe('home_theo_park');
    expect(snapshot.cast.maya_chen).not.toHaveProperty('home');
    // Generated character homes are saved as run locations for calendar entries.
    expect(snapshot.city.places.find((place) => place.id === 'home_maya_chen')).toMatchObject({
      id: 'home_maya_chen',
      name: "Maya's Lantern Loft",
      icon: 'home',
      color: '#e0a066',
      summary: 'A snug loft above a bakery in {{city}}.',
      description: 'Warm, cluttered and always smelling of bread.',
      images: [],
      minorCharacters: [],
      backdrop: 'apartment',
      discovered: false,
    });
    expect(snapshot.city.places.find((place) => place.id === 'home_theo_park')).toMatchObject({
      name: "Theo's Garage Loft",
      summary: 'A loft over a bike shop.',
      description: 'Bike frames and chess boards everywhere.',
    });
    expect(snapshot.city.places.find((place) => place.id === 'home_maya_chen')).not.toHaveProperty(
      'home',
    );

    // Each character owns their calendar inside the cast structure; text is
    // city-tagged and once-off summaries are preserved on the once-off event.
    expect(snapshot.cast.maya_chen!.calendar).toEqual([
      {
        id: 'ce_recurring_thursday_evening',
        kind: 'recurring',
        attendees: [],
        weekday: 'thursday',
        time: 'evening',
        title: 'Pottery class',
        detail: 'Wheel-throwing with the regulars.',
        locationId: 'corner_cafe',
        newLocation: false,
      },
      {
        id: 'ce_once_d2_evening',
        kind: 'once',
        attendees: [],
        date: '2026-12-18',
        time: 'evening',
        title: 'Gallery opening in {{city}}',
        detail: 'Meet a friend.',
        summary: '',
        locationId: null,
        newLocation: true,
      },
    ]);
    expect(snapshot.cast.theo_park!.calendar).toEqual([
      {
        id: 'ce_recurring_saturday_afternoon',
        kind: 'recurring',
        attendees: [],
        weekday: 'saturday',
        time: 'afternoon',
        title: 'Chess in the park',
        detail: '',
        locationId: null,
        newLocation: true,
      },
    ]);

    // The protagonist has their own separate calendar (the only one the Calendar app shows).
    expect(snapshot.protagonist.calendar).toEqual([
      {
        id: 'ce_once_d1_afternoon',
        kind: 'once',
        attendees: [],
        date: '2026-12-17',
        time: 'afternoon',
        title: 'Landlord check-in',
        detail: 'Hand over the deposit.',
        summary: 'The landlord was kind in {{city}}.',
        locationId: null,
        newLocation: true,
      },
      {
        id: 'ce_recurring_thursday_morning',
        kind: 'recurring',
        attendees: [],
        weekday: 'thursday',
        time: 'morning',
        title: 'Morning journal',
        detail: '',
        locationId: null,
        newLocation: true,
      },
    ]);
    // Run-only copies: editing the snapshot does not mutate the wizard draft.
    snapshot.cast.maya_chen!.calendar[0]!.title = 'Changed';
    expect(draft.characterCalendars.maya_chen![0]!.title).toBe('Pottery class');

    // Date helpers still reflect the real start date.
    expect(formatRunDayDate('2026-12-17', 1)).toBe('Thursday 17 Dec');
    expect(formatRunDayDate('2026-12-17', 5)).toBe('Monday 21 Dec');
    expect(startWeekdayId('2026-12-17')).toBe('thursday');
  });

  it('omits generated homes and leaves every calendar empty when none were generated', () => {
    const city = createDefaultCity(1);
    const snapshot = buildNewGameSnapshot(makeDraft(), city, now);
    expect(snapshot.cast.maya_chen!.homeLocationId).toBeNull();
    expect(snapshot.cast.maya_chen!.calendar).toEqual([]);
    expect(snapshot.cast.maya_chen!.summary).toBe('');
    expect(snapshot.cast.theo_park!.calendar).toEqual([]);
    expect(snapshot.cast.theo_park!.summary).toBe('');
    expect(snapshot.protagonist.calendar).toEqual([]);
    expect(snapshot.openingMessages).toEqual([]);
  });

  it('keeps the generated opening narration messages in the snapshot with the city tag', () => {
    const city = createDefaultCity(1);
    const base = makeDraft();
    const snapshot = buildNewGameSnapshot(
      {
        ...base,
        city: { ...base.city, cityName: 'Harbor City' },
        openingMessages: [
          '  You wake in Harbor City as trams ring below.  ',
          '  A kettle ticks.  ',
        ],
      },
      city,
      now,
    );
    expect(snapshot.openingMessages).toEqual([
      'You wake in {{city}} as trams ring below.',
      'A kettle ticks.',
    ]);
    expect(snapshot).not.toHaveProperty('openingNarration');

    // Older drafts without openingMessages split legacy narration into paragraphs.
    const legacy = buildNewGameSnapshot(
      {
        ...base,
        city: { ...base.city, cityName: 'Harbor City' },
        openingNarration: '  You wake in Harbor City.\n\nA tram bell rings.  ',
      } as unknown as SetupDraft,
      city,
      now,
    );
    expect(legacy.openingMessages).toEqual(['You wake in {{city}}.', 'A tram bell rings.']);
    expect(legacy).not.toHaveProperty('openingNarration');
  });

  it('copies run-only cast bibles into the snapshot without touching the library bibles', () => {
    const city = createDefaultCity(1);
    const libraryBible = {
      ...createEmptyBible(),
      name: 'Maya Chen',
      appearance: 'Original look.',
      bio: 'Original bio.',
      statPreference: 'charm' as const,
    };
    const base = createSetupDraft(
      city,
      ['maya_chen'],
      1,
      { maya_chen: libraryBible },
      {
        placeIds: city.places.map((place) => place.id),
        characterIds: ['maya_chen'],
      },
    );
    const draft: SetupDraft = {
      ...base,
      stats: validStats(),
      characters: {
        ...base.characters,
        maya_chen: { ...libraryBible, bio: 'Run-only bio in Lantern City.' },
      },
    };
    const snapshot = buildNewGameSnapshot(draft, city, now);
    expect(snapshot.castIds).toEqual(['maya_chen']);
    expect(snapshot).not.toHaveProperty('bibles');
    expect(snapshot.cast.maya_chen).toMatchObject({
      name: 'Maya Chen',
      appearance: 'Original look.',
      bio: 'Run-only bio in {{city}}.',
      statPreference: 'charm',
      calendar: [],
      summary: '',
    });
    expect(snapshot.cast).not.toHaveProperty('theo_park');
    expect(libraryBible.bio).toBe('Original bio.');
  });

  it('keeps custom tone and pace text in the snapshot, trimmed, and clears it for presets', () => {
    const city = createDefaultCity(1);
    const custom = buildNewGameSnapshot(
      makeDraft({
        tone: CUSTOM_OPTION_ID,
        customTone: '  Dreamlike and wistful  ',
        pace: CUSTOM_OPTION_ID,
        customPace: '  Quick scenes with long pauses  ',
      }),
      city,
      now,
    );
    expect(custom.tone).toBe(CUSTOM_OPTION_ID);
    expect(custom.customTone).toBe('Dreamlike and wistful');
    expect(custom.pace).toBe(CUSTOM_OPTION_ID);
    expect(custom.customPace).toBe('Quick scenes with long pauses');

    const presetTone = TONES[0]!;
    const presetPace = PACES[0]!;
    const preset = buildNewGameSnapshot(
      makeDraft({
        tone: presetTone.id,
        customTone: 'Ignored leftover text',
        pace: presetPace.id,
        customPace: 'Ignored leftover text',
      }),
      city,
      now,
    );
    expect(preset.tone).toBe(presetTone.id);
    expect(preset.customTone).toBe('');
    expect(preset.pace).toBe(presetPace.id);
    expect(preset.customPace).toBe('');
  });
});
