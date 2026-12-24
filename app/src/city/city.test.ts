import { describe, expect, it } from 'vitest';
import { DEFAULT_CITY } from '@/content/defaultCity';
import {
  BACKDROP_ICONS,
  BACKDROP_IDS,
  BACKDROP_LABELS,
  CITY_LIMITS,
  DEFAULT_BACKDROP,
  DEFAULT_PLACE_COLOR,
  DEFAULT_PLACE_ICON,
  PLACE_ICON_IDS,
  PLACE_ICON_LABELS,
  PLACE_LIMITS,
  TIME_OF_DAY_IDS,
  TIME_OF_DAY_LABELS,
  buildCityRecord,
  createDefaultCity,
  createPlaceDraft,
  deriveSummaryFromDescription,
  draftsFromCity,
  hasCityErrors,
  hasPlaceErrors,
  isCityDirty,
  isCountdownLow,
  isDraftPlaceUnsaved,
  isPlaceIconId,
  isValidPlaceColor,
  isValidPlaceId,
  isValidPlaceImageFile,
  normalizeCityRecord,
  normalizePlaceColor,
  normalizePlaceIcon,
  normalizePlaceImages,
  parsePlaceJson,
  placeToDraft,
  remainingChars,
  slugifyPlaceId,
  validatePlaces,
  type CityRecord,
  type PendingPlaceImage,
  type PlaceDraft,
  type PlaceImage,
} from './city';

function draft(overrides: Partial<PlaceDraft> = {}): PlaceDraft {
  return {
    key: 'key',
    id: 'test_place',
    savedId: 'test_place',
    name: 'Test Place',
    backdrop: 'cafe',
    icon: 'pin',
    color: DEFAULT_PLACE_COLOR,
    summary: 'A short summary.',
    description: 'A longer description of the place.',
    images: [],
    minorCharacters: [],
    ...overrides,
  };
}

describe('default starter city', () => {
  it('ships a valid, cast-agnostic city with eight starter destinations', () => {
    const city = createDefaultCity(1234);

    expect(city.schemaVersion).toBe(1);
    expect(city.updatedAt).toBe(1234);
    expect(city.cityName).toBe('St. Clair Falls');
    // Descriptive fields use the {{city}} tag instead of the literal city name.
    expect(city.premise).toContain('{{city}}');
    expect(city.premise).not.toContain('St. Clair Falls');
    expect(city.openingInstructions).toContain('{{city}}');
    expect(city.openingInstructions).not.toContain('St. Clair Falls');
    const athenaeum = city.places.find((place) => place.id === 'st_clair_athenaeum')!;
    expect(athenaeum.description).toContain('{{city}}');
    expect(athenaeum.description).not.toContain('St. Clair Falls');
    expect(city.styleGuide).not.toContain('St. Clair Falls');
    expect(city.places.filter((place) => place.summary.includes('St. Clair Falls'))).toEqual([]);
    for (const place of city.places) {
      expect(place.name).not.toContain('St. Clair Falls');
      expect(place.description).not.toContain('St. Clair Falls');
    }
    expect(city.districts).toHaveLength(4);
    expect(city.importantDates).toHaveLength(9);
    expect(city.seasonNotes?.spring).toBeTruthy();
    expect(city.seasonNotes?.summer).toBeTruthy();
    expect(city.seasonNotes?.autumn).toBeTruthy();
    expect(city.seasonNotes?.winter).toBeTruthy();
    expect(city.premise.length).toBeGreaterThan(80);
    expect(city.premise.length).toBeLessThanOrEqual(CITY_LIMITS.premise);
    expect(city.styleGuide.length).toBeGreaterThan(200);
    expect(city.styleGuide.length).toBeLessThanOrEqual(CITY_LIMITS.styleGuide);
    expect(city.openingInstructions.length).toBeGreaterThan(80);
    expect(city.openingInstructions.length).toBeLessThanOrEqual(CITY_LIMITS.openingInstructions);
    expect(city.places).toHaveLength(10);

    expect(new Set(city.places.map((place) => place.id)).size).toBe(10);
    expect(new Set(city.places.map((place) => place.name.toLowerCase())).size).toBe(10);

    for (const place of city.places) {
      expect(isValidPlaceId(place.id)).toBe(true);
      expect(place.name.trim().length).toBeGreaterThan(0);
      expect(place.name.length).toBeLessThanOrEqual(PLACE_LIMITS.name);
      expect(place.summary.trim().length).toBeGreaterThan(0);
      expect(place.summary.length).toBeLessThanOrEqual(PLACE_LIMITS.summary);
      expect(place.description.trim().length).toBeGreaterThan(0);
      expect(place.description.length).toBeLessThanOrEqual(PLACE_LIMITS.description);
      expect(BACKDROP_IDS).toContain(place.backdrop);
      expect(place.backdrop).not.toBe('apartment');
      expect(PLACE_ICON_IDS).toContain(place.icon);
      expect(isValidPlaceColor(place.color)).toBe(true);
      expect(place.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(place).not.toHaveProperty('map');
      // The apartment and run-only home fields never live in the library.
      expect(place).not.toHaveProperty('home');
      expect(place).not.toHaveProperty('locked');
      expect(place).not.toHaveProperty('rent');
      expect(place).not.toHaveProperty('minor');
    }

    expect(city.places[0]).toMatchObject({
      id: 'granite_and_pour',
      icon: 'coffee',
      color: '#e0a066',
      districtId: 'market_square',
    });
    expect(BACKDROP_ICONS.cafe).toBe('coffee');
    expect(PLACE_ICON_LABELS.pin).toBe('Pin');
    expect(BACKDROP_LABELS.cafe).toBe('Café');
    expect(validatePlaces(draftsFromCity(city))).toEqual({ places: {} });
  });
});

describe('normalisation', () => {
  it('migrates legacy records: removes the apartment/minor places, strips home fields, derives summaries and fills gaps', () => {
    const longDescription = `  ${'Old brick and late trams. '.repeat(12)}  `;
    const raw = {
      cityName: '  Harbor City  ',
      premise: '',
      styleGuide: 'Custom style guide.',
      openingInstructions: '',
      updatedAt: 42,
      places: [
        {
          id: 'apartment',
          home: true,
          locked: true,
          rent: 800,
          name: 'Apartment',
          description: 'Boxes.',
        },
        { id: 'stray_minor', minor: true, name: 'Alley Stall', description: 'x' },
        {
          id: 'legacy_cafe',
          name: 'Legacy Café',
          backdrop: 'cafe',
          description: longDescription,
          home: false,
          locked: false,
          rent: 999,
          minor: false,
        },
        {
          id: 'spaceship',
          name: 'Odd Spot',
          backdrop: 'spaceship',
          icon: 'nope',
          color: 'not-a-color',
          summary: '  Spaced out.  ',
          description: 'Somewhere odd.',
          map: { x: 20, y: 80 },
        },
        {
          id: 'home_locked',
          locked: true,
          name: 'Locked Flat',
          icon: 'star',
          color: '#ABC',
          description: 'Still a place.',
        },
        {
          id: 'legacy_cafe',
          name: 'Second Cafe',
          backdrop: 'diner',
          summary: 'Second.',
          description: 'More.',
        },
        {
          name: 'No Id Place',
          summary: 'No id.',
          description: 'Has no id.',
          map: { x: 500, y: 12 },
        },
        'junk',
      ],
    };

    const city = normalizeCityRecord(raw);

    expect(city.cityName).toBe('Harbor City');
    expect(city.premise).toBe(DEFAULT_CITY.premise);
    expect(city.styleGuide).toBe('Custom style guide.');
    expect(city.openingInstructions).toBe(DEFAULT_CITY.openingInstructions);
    expect(city.updatedAt).toBe(42);

    expect(city.places.map((place) => place.name)).toEqual([
      'Legacy Café',
      'Odd Spot',
      'Locked Flat',
      'Second Cafe',
      'No Id Place',
    ]);
    expect(
      city.places.some(
        (place) =>
          place.id === 'apartment' || place.id === 'stray_minor' || place.name === 'Apartment',
      ),
    ).toBe(false);

    const legacy = city.places[0]!;
    expect(legacy.id).toBe('legacy_cafe');
    expect(legacy.icon).toBe('coffee'); // fallback to the backdrop's suggested icon
    expect(legacy.color).toBe(DEFAULT_PLACE_COLOR);
    expect(legacy.summary).toBe(deriveSummaryFromDescription(longDescription));
    expect(legacy.summary).toHaveLength(PLACE_LIMITS.summary);
    expect(legacy.description).toBe(longDescription.trim());
    expect(legacy).not.toHaveProperty('home');
    expect(legacy).not.toHaveProperty('locked');
    expect(legacy).not.toHaveProperty('rent');
    expect(legacy).not.toHaveProperty('minor');

    const odd = city.places[1]!;
    expect(odd.id).toBe('spaceship');
    expect(odd.backdrop).toBe(DEFAULT_BACKDROP);
    expect(odd.icon).toBe(BACKDROP_ICONS[DEFAULT_BACKDROP]);
    expect(odd.color).toBe(DEFAULT_PLACE_COLOR);
    expect(odd.summary).toBe('Spaced out.');
    expect(odd).not.toHaveProperty('map');

    const locked = city.places[2]!;
    expect(locked.id).toBe('home_locked');
    expect(locked.icon).toBe('star');
    expect(locked.color).toBe('#aabbcc');
    expect(locked).not.toHaveProperty('locked');

    const duplicateId = city.places[3]!;
    expect(duplicateId.id).toBe('second_cafe');
    expect(duplicateId.id).not.toBe('legacy_cafe');

    const noId = city.places[4]!;
    expect(noId.id).toBe('no_id_place');
    expect(noId).not.toHaveProperty('map');

    for (const place of city.places) {
      expect(isValidPlaceId(place.id)).toBe(true);
      expect(place).not.toHaveProperty('map');
    }
  });

  it('seeds the built-in city when stored data is missing, corrupt, or left with no places', () => {
    const fromNull = normalizeCityRecord(null, 500);
    expect(fromNull.cityName).toBe(DEFAULT_CITY.cityName);
    expect(fromNull.places).toHaveLength(10);
    expect(fromNull.updatedAt).toBe(500);
    // Freshly seeded content is valid as-is.
    expect(hasCityErrors(validatePlaces(draftsFromCity(fromNull)))).toBe(false);

    const onlyApartment = normalizeCityRecord({
      places: [{ id: 'apartment', home: true, name: 'Apartment', description: 'Home.' }],
    });
    expect(onlyApartment.cityName).toBe(DEFAULT_CITY.cityName);
    expect(onlyApartment.places).toHaveLength(10);
    expect(onlyApartment.places[0]!.id).toBe('granite_and_pour');

    const noPlaces = normalizeCityRecord({ cityName: '   ' });
    expect(noPlaces.cityName).toBe('St. Clair Falls');
    expect(noPlaces.places).toHaveLength(10);

    expect(normalizeCityRecord('not-an-object').places).toHaveLength(10);
  });

  it('rewrites literal city names in setup and places to the {{city}} tag', () => {
    const city = normalizeCityRecord({
      cityName: 'Harbor City',
      premise: 'You have just moved to Harbor City.',
      styleGuide: 'Write about Lantern City with warmth.',
      openingInstructions: 'A first morning in {{ city }}.',
      places: [
        {
          id: 'pier',
          name: 'Harbor City Pier',
          backdrop: 'street',
          summary: 'A pier in Harbor City.',
          description: 'A pier in Harbor City with a view back toward Lantern City.',
        },
      ],
    });
    expect(city.cityName).toBe('Harbor City');
    expect(city.premise).toBe('You have just moved to {{city}}.');
    expect(city.styleGuide).toBe('Write about {{city}} with warmth.');
    expect(city.openingInstructions).toBe('A first morning in {{city}}.');
    expect(city.places[0]).toMatchObject({
      id: 'pier',
      name: '{{city}} Pier',
      summary: 'A pier in {{city}}.',
      description: 'A pier in {{city}} with a view back toward {{city}}.',
    });
  });
});

describe('place icons and colors', () => {
  it('normalises per-place icons and colors with backdrop and default fallbacks', () => {
    expect(isPlaceIconId('coffee')).toBe(true);
    expect(isPlaceIconId('rocket')).toBe(false);
    expect(isPlaceIconId(7)).toBe(false);
    expect(isPlaceIconId(undefined)).toBe(false);
    expect(normalizePlaceIcon('star', 'park')).toBe('star');
    expect(normalizePlaceIcon('nope', 'park')).toBe('park');
    expect(normalizePlaceIcon(undefined, 'bar')).toBe('drink');
    expect(normalizePlaceIcon('', 'market')).toBe('market');
    expect(normalizePlaceIcon('nope', 'not-a-backdrop' as never)).toBe(DEFAULT_PLACE_ICON);

    expect(isValidPlaceColor('#abc')).toBe(true);
    expect(isValidPlaceColor('#AABBCC')).toBe(true);
    expect(isValidPlaceColor('red')).toBe(false);
    expect(isValidPlaceColor(7)).toBe(false);
    expect(normalizePlaceColor('#ABC')).toBe('#aabbcc');
    expect(normalizePlaceColor('not-a-color')).toBe(DEFAULT_PLACE_COLOR);
    expect(normalizePlaceColor(undefined)).toBe(DEFAULT_PLACE_COLOR);
  });
});

describe('place ids', () => {
  it('generates unique, valid ids from names', () => {
    expect(slugifyPlaceId('The Blue Door', [])).toBe('the_blue_door');
    expect(slugifyPlaceId('Café déjà vu!', [])).toBe('cafe_deja_vu');
    expect(slugifyPlaceId('42 Lanterns', [])).toBe('p_42_lanterns');
    expect(slugifyPlaceId('   ', [])).toBe('place');
    expect(slugifyPlaceId('The Corner Café', ['the_corner_cafe'])).toBe('the_corner_cafe_2');
    expect(slugifyPlaceId('A', ['a', 'a_2', 'a_3'])).toBe('a_4');
    expect(slugifyPlaceId('x'.repeat(80), [])).toHaveLength(40);
    expect(slugifyPlaceId('x'.repeat(80), ['x'.repeat(40)])).toHaveLength(42);

    const taken: string[] = [];
    for (let index = 0; index < 25; index += 1) {
      const id = slugifyPlaceId('Café', taken);
      expect(isValidPlaceId(id)).toBe(true);
      expect(id.length).toBeLessThanOrEqual(48);
      expect(taken).not.toContain(id);
      taken.push(id);
    }
    expect(taken.slice(0, 3)).toEqual(['cafe', 'cafe_2', 'cafe_3']);
  });
});

describe('validatePlaces', () => {
  it('requires at least one place and reports a library-level error', () => {
    const errors = validatePlaces([]);
    expect(errors.library).toBe('Add at least one place before saving.');
    expect(errors.places).toEqual({});
    expect(hasCityErrors(errors)).toBe(true);
  });

  it('requires name, summary and description on every place', () => {
    const errors = validatePlaces([
      draft({ key: 'n1', id: null, savedId: null, name: '', summary: '', description: '' }),
    ]);
    expect(errors.library).toBeUndefined();
    expect(errors.places.n1).toEqual({
      name: 'Name is required.',
      summary: 'Summary is required.',
      description: 'Description is required.',
    });
    expect(hasCityErrors(errors)).toBe(true);
    expect(hasPlaceErrors(errors.places.n1!)).toBe(true);
  });

  it('rejects values over their caps and accepts values at the cap (trimmed)', () => {
    const errors = validatePlaces([
      draft({
        name: 'N'.repeat(81),
        summary: 's'.repeat(201),
        description: 'd'.repeat(1201),
      }),
    ]);
    expect(errors.places.key).toEqual({
      name: 'Name can be at most 80 characters.',
      summary: 'Summary can be at most 200 characters.',
      description: 'Description can be at most 1200 characters.',
    });

    const atCap = validatePlaces([
      draft({
        name: `  ${'N'.repeat(80)}  `,
        summary: ` ${'s'.repeat(200)} `,
        description: `\n${'d'.repeat(1200)}\n`,
      }),
    ]);
    expect(atCap.places).toEqual({});
    expect(hasCityErrors(atCap)).toBe(false);
  });

  it('marks later duplicates by name (case-insensitive, trimmed) and by id, and rejects unknown backdrops', () => {
    const errors = validatePlaces([
      draft({ key: 'a', id: 'one', name: 'The Blue Door', backdrop: 'cafe' }),
      draft({ key: 'b', id: 'two', name: '  the blue door ', backdrop: 'cafe' }),
      draft({ key: 'c', id: 'one', name: 'Another Place', backdrop: 'rocket' as never }),
      draft({ key: 'd', id: 'four', name: 'Fine Place', backdrop: 'park' }),
    ]);

    expect(errors.places.a).toBeUndefined();
    expect(errors.places.b?.name).toBe('Another place already uses this name.');
    expect(errors.places.c?.id).toBe('This place id is already used by another place.');
    expect(errors.places.c?.backdrop).toBe('Choose a valid backdrop preset.');
    expect(errors.places.d).toBeUndefined();
    expect(hasCityErrors(errors)).toBe(true);
  });

  it('validates manually editable ids: new drafts may stay blank, saved places need a valid unique id', () => {
    // A new draft with no name/id yet has no ID error (it auto-generates from the name).
    expect(
      validatePlaces([draft({ key: 'new', id: null, savedId: null, name: 'Somewhere' })]).places,
    ).toEqual({});

    const bad = validatePlaces([
      draft({ key: 'bad', id: 'Silly-Id', savedId: 'bad', name: 'Bad Id' }),
      draft({ key: 'blank', id: '  ', savedId: 'blank', name: 'Blank Id' }),
      draft({
        key: 'dup1',
        id: 'same_id',
        savedId: 'dup1',
        name: 'First',
      }),
      draft({ key: 'dup2', id: 'same_id', savedId: 'dup2', name: 'Second' }),
    ]);
    expect(bad.places.bad?.id).toBe(
      'Use lowercase letters, digits and underscores, starting with a letter (max 48 characters).',
    );
    expect(bad.places.blank?.id).toBe('ID is required.');
    expect(bad.places.dup1).toBeUndefined();
    expect(bad.places.dup2?.id).toBe('This place id is already used by another place.');
  });

  it('accepts valid drafts and reports bad icons and colors', () => {
    const valid = validatePlaces([draft()]);
    expect(valid).toEqual({ places: {} });
    expect(hasCityErrors(valid)).toBe(false);

    const badMeta = validatePlaces([draft({ icon: 'rocket' as never, color: 'red' })]);
    expect(badMeta.places.key).toEqual({
      icon: 'Choose a valid icon.',
      color: 'Choose a valid color (like #e0a066).',
    });
    expect(hasCityErrors(badMeta)).toBe(true);

    // Hex colors are accepted in any case/short form; saving normalises them.
    expect(validatePlaces([draft({ color: '#ABC' })]).places).toEqual({});
  });
});

describe('countdowns', () => {
  it('computes remaining characters and the low threshold (under ~8% remaining)', () => {
    expect(remainingChars('', 200)).toBe(200);
    expect(remainingChars('abc', 200)).toBe(197);
    expect(remainingChars('x'.repeat(250), 200)).toBe(0);

    expect(isCountdownLow('x'.repeat(184), 200)).toBe(false); // 16 left = 8%
    expect(isCountdownLow('x'.repeat(185), 200)).toBe(true); // 15 left < 8%
    expect(isCountdownLow('x'.repeat(1104), 1200)).toBe(false); // 96 left = 8%
    expect(isCountdownLow('x'.repeat(1105), 1200)).toBe(true); // 95 left < 8%
    expect(isCountdownLow('x'.repeat(200), 200)).toBe(true);
    expect(isCountdownLow('x'.repeat(250), 200)).toBe(true);
    expect(isCountdownLow('', 0)).toBe(false);
  });
});

describe('drafts, dirtiness and save building', () => {
  it('maps saved places to drafts, creates blank new drafts, and detects edits', () => {
    const city = createDefaultCity(1);
    const drafts = draftsFromCity(city);
    expect(drafts).toHaveLength(10);
    expect(drafts[0]).toMatchObject({
      key: 'granite_and_pour',
      id: 'granite_and_pour',
      name: 'Granite & Pour',
      backdrop: 'cafe',
    });

    const blank = createPlaceDraft('new_1');
    expect(blank).toMatchObject({
      key: 'new_1',
      id: null,
      savedId: null,
      name: '',
      summary: '',
      description: '',
      backdrop: DEFAULT_BACKDROP,
      icon: DEFAULT_PLACE_ICON,
      color: DEFAULT_PLACE_COLOR,
    });

    expect(isCityDirty(city, drafts)).toBe(false);
    expect(isCityDirty(city, [...drafts, blank])).toBe(true);
    expect(isCityDirty(city, drafts.slice(1))).toBe(true);

    const renamed = drafts.map((item, index) =>
      index === 0 ? { ...item, name: 'The Corner Café (new)' } : item,
    );
    expect(isCityDirty(city, renamed)).toBe(true);
    expect(isCityDirty(city, [...drafts].reverse())).toBe(true);

    expect(isDraftPlaceUnsaved(city.places[0], drafts[0]!)).toBe(false);
    expect(isDraftPlaceUnsaved(city.places[0], renamed[0]!)).toBe(true);
    expect(isDraftPlaceUnsaved(undefined, blank)).toBe(true);
    expect(isDraftPlaceUnsaved(city.places[0], { ...drafts[0]!, summary: 'x' })).toBe(true);
    expect(isDraftPlaceUnsaved(city.places[0], { ...drafts[0]!, backdrop: 'bar' })).toBe(true);
    expect(isDraftPlaceUnsaved(city.places[0], { ...drafts[0]!, icon: 'star' })).toBe(true);
    expect(isDraftPlaceUnsaved(city.places[0], { ...drafts[0]!, color: '#38bdf8' })).toBe(true);
    expect(
      isCityDirty(
        city,
        drafts.map((item, i) => (i === 0 ? { ...item, icon: 'star' } : item)),
      ),
    ).toBe(true);
    expect(
      isCityDirty(
        city,
        drafts.map((item, i) => (i === 0 ? { ...item, color: '#38bdf8' } : item)),
      ),
    ).toBe(true);
  });

  it('keeps saved ids immutable, generates unique ids for new places, trims/clamps fields and lays out missing pins', () => {
    const base = createDefaultCity(1);
    const drafts = draftsFromCity(base);
    drafts[1] = {
      ...drafts[1]!,
      name: '  Renamed Diner  ',
      summary: ` ${'S'.repeat(250)} `,
      description: ` ${'D'.repeat(1300)} `,
    };
    drafts.push({
      key: 'new_1',
      id: null,
      savedId: null,
      name: 'Café',
      backdrop: 'cafe',
      icon: 'star',
      color: '#123ABC',
      summary: '  New café summary.  ',
      description: '  A tiny new café.  ',
      images: [],
      minorCharacters: [],
    });
    drafts.push({
      key: 'new_2',
      id: null,
      savedId: null,
      name: 'Cafe!',
      backdrop: 'bar',
      icon: 'nope' as never,
      color: 'not-a-color',
      summary: 'Second café.',
      description: 'Another café.',
      images: [],
      minorCharacters: [],
    });
    drafts.push({
      key: 'new_3',
      id: null,
      savedId: null,
      name: 'Blank Summary',
      backdrop: 'market',
      icon: 'market',
      color: '#ABC',
      summary: '',
      description: 'Derived from this description.',
      images: [],
      minorCharacters: [],
    });

    const built = buildCityRecord(base, drafts, 777);
    expect(built.updatedAt).toBe(777);
    expect(built.schemaVersion).toBe(1);
    expect(built.cityName).toBe(base.cityName);
    expect(built.premise).toBe(base.premise);
    expect(built.places).toHaveLength(13);

    expect(built.places[1]).toMatchObject({
      id: 'falls_view_diner',
      name: 'Renamed Diner',
      backdrop: 'diner',
      summary: 'S'.repeat(200),
      description: 'D'.repeat(1200),
    });

    expect(built.places[10]).toMatchObject({
      id: 'cafe',
      name: 'Café',
      backdrop: 'cafe',
      icon: 'star',
      color: '#123abc',
      summary: 'New café summary.',
      description: 'A tiny new café.',
    });
    expect(built.places[11]).toMatchObject({
      id: 'cafe_2',
      icon: BACKDROP_ICONS.bar,
      color: DEFAULT_PLACE_COLOR,
    });
    expect(built.places[12]).toMatchObject({
      id: 'blank_summary',
      icon: 'market',
      color: '#aabbcc',
      summary: 'Derived from this description.',
    });

    for (const place of built.places) {
      expect(place).not.toHaveProperty('map');
    }

    // Draft text is saved with the {{city}} tag rather than a literal city name.
    const taggedDraft: PlaceDraft = {
      ...createPlaceDraft('new_4'),
      name: 'Lantern City Museum',
      backdrop: 'classroom',
      icon: 'star',
      color: '#e0a066',
      summary: 'A museum in Lantern City.',
      description: 'Displays the history of Lantern City on Lantern City’s oldest street.',
    };
    const taggedCity = buildCityRecord(base, [...drafts.slice(0, 8), taggedDraft], 900);
    expect(taggedCity.places[8]).toMatchObject({
      id: 'lantern_city_museum',
      name: '{{city}} Museum',
      summary: 'A museum in {{city}}.',
      description: 'Displays the history of {{city}} on {{city}}’s oldest street.',
    });
  });

  it('preserves fixed city fields from the base record', () => {
    const base = normalizeCityRecord({
      cityName: 'Harbor City',
      premise: 'Custom premise.',
      styleGuide: 'Custom style.',
      openingInstructions: 'Custom opening.',
      places: [{ id: 'pier', name: 'Pier', description: 'A quiet pier.', summary: 'A pier.' }],
    });
    const built = buildCityRecord(base, draftsFromCity(base), 5);
    expect(built).toMatchObject({
      cityName: 'Harbor City',
      premise: 'Custom premise.',
      styleGuide: 'Custom style.',
      openingInstructions: 'Custom opening.',
      updatedAt: 5,
    });
    expect(built.places).toHaveLength(1);
  });
});

describe('place background images', () => {
  const existingImage: PlaceImage = {
    id: 'img_1',
    time: 'morning',
    file: 'morning-window.png',
    name: 'window.png',
    mime: 'image/png',
    size: 10,
    addedAt: 1,
  };

  function pending(
    time: PlaceImage['time'],
    overrides: Partial<PendingPlaceImage> = {},
  ): PendingPlaceImage {
    return {
      blob: new Blob(['img'], { type: 'image/png' }),
      name: 'photo.png',
      mime: 'image/png',
      file: `${time}-photo.png`,
      id: `img_${time}`,
      addedAt: 2,
      previewUrl: 'blob:mock',
      ...overrides,
    };
  }

  it('defines the three ordered time-of-day slots and labels', () => {
    expect(TIME_OF_DAY_IDS).toEqual(['morning', 'afternoon', 'evening']);
    expect(TIME_OF_DAY_IDS.map((id) => TIME_OF_DAY_LABELS[id])).toEqual([
      'Morning',
      'Afternoon',
      'Evening',
    ]);
  });

  it('normalises stored image metadata: valid slots/files only and one image per time of day', () => {
    expect(normalizePlaceImages(undefined)).toEqual([]);
    expect(normalizePlaceImages('nope')).toEqual([]);
    const normalized = normalizePlaceImages([
      existingImage,
      { ...existingImage, time: 'morning', file: 'morning-later.png' }, // duplicate slot ignored
      { id: 'bad_time', time: 'dawn', file: 'dawn.png' },
      { id: 'bad_file', time: 'afternoon', file: '../escape.png' },
      { id: 'bad_file2', time: 'evening', file: 'has space.png' },
      { time: 'afternoon', file: 'afternoon.png' }, // missing id/name/mime/size/defaults
      'nope',
    ]);
    expect(normalized).toEqual([
      existingImage,
      {
        id: 'img_afternoon',
        time: 'afternoon',
        file: 'afternoon.png',
        name: 'afternoon.png',
        mime: 'image/png',
        size: 0,
        addedAt: 0,
      },
    ]);
    expect(isValidPlaceImageFile('morning-window.png')).toBe(true);
    expect(isValidPlaceImageFile('../secret.png')).toBe(false);
    expect(isValidPlaceImageFile('')).toBe(false);
  });

  it('reads images from place JSON', () => {
    const parsed = parsePlaceJson(
      'corner_cafe',
      JSON.stringify({
        name: 'Corner Café',
        backdrop: 'cafe',
        icon: 'coffee',
        color: '#e0a066',
        summary: 'A café.',
        description: 'A café on the corner.',
        images: [existingImage, { time: 'morning', file: 'dupe.png' }],
      }),
    )!;
    expect(parsed.images).toEqual([existingImage]);
  });

  it('maps saved images into drafts and detects added/removed/replaced images as dirty', () => {
    const base = createDefaultCity(1);
    const withImage: CityRecord = {
      ...base,
      places: base.places.map((place, index) =>
        index === 0 ? { ...place, images: [existingImage] } : place,
      ),
    };
    const drafts = draftsFromCity(withImage);
    const first = drafts[0]!;
    expect(first.images).toEqual([
      { key: 'img_1', time: 'morning', name: 'window.png', existing: existingImage },
    ]);
    expect(placeToDraft(withImage.places[0]!).images).toHaveLength(1);
    expect(isDraftPlaceUnsaved(withImage.places[0], first)).toBe(false);
    expect(isCityDirty(withImage, drafts)).toBe(false);

    // Removing the image makes the place dirty.
    const removed = drafts.map((item, index) => (index === 0 ? { ...item, images: [] } : item));
    expect(isDraftPlaceUnsaved(withImage.places[0], removed[0]!)).toBe(true);
    expect(isCityDirty(withImage, removed)).toBe(true);

    // A pending upload (even for the same slot) is unsaved until saved.
    const replaced = drafts.map((item, index) =>
      index === 0
        ? {
            ...item,
            images: [
              {
                key: 'pending_1',
                time: 'morning' as const,
                name: 'photo.png',
                pending: pending('morning'),
              },
            ],
          }
        : item,
    );
    expect(isDraftPlaceUnsaved(withImage.places[0], replaced[0]!)).toBe(true);
    expect(isCityDirty(withImage, replaced)).toBe(true);
  });

  it('validates one image per time of day, safe file names and image MIME types', () => {
    const ok = validatePlaces([
      draft({
        key: 'a',
        images: [{ key: 'k', time: 'morning', name: 'a.png', pending: pending('morning') }],
      }),
    ]);
    expect(ok.places).toEqual({});

    const duplicate = validatePlaces([
      draft({
        key: 'a',
        images: [
          { key: 'k1', time: 'morning', name: 'a.png', pending: pending('morning') },
          {
            key: 'k2',
            time: 'morning',
            name: 'b.png',
            pending: pending('morning', { file: 'morning-b.png' }),
          },
        ],
      }),
    ]);
    expect(duplicate.places.a?.images).toBe(
      'Only one background image is allowed per time of day.',
    );

    const badName = validatePlaces([
      draft({
        key: 'a',
        images: [
          {
            key: 'k',
            time: 'evening',
            name: 'x.png',
            pending: pending('evening', { file: '../x.png' }),
          },
        ],
      }),
    ]);
    expect(badName.places.a?.images).toBe('Background image file name is invalid.');

    const badMime = validatePlaces([
      draft({
        key: 'a',
        images: [
          {
            key: 'k',
            time: 'evening',
            name: 'x.txt',
            pending: pending('evening', { mime: 'text/plain' }),
          },
        ],
      }),
    ]);
    expect(badMime.places.a?.images).toBe('Backgrounds must be image files.');
  });

  it('builds saved images from pending uploads and existing files in time-of-day order', () => {
    const base = createDefaultCity(1);
    const drafts = draftsFromCity(base);
    drafts[0] = {
      ...drafts[0]!,
      images: [
        { key: 'p_evening', time: 'evening', name: 'evening.png', pending: pending('evening') },
        { key: 'p_morning', time: 'morning', name: 'morning.png', pending: pending('morning') },
      ],
    };
    const built = buildCityRecord(base, drafts, 10);
    expect(built.places[0]!.images).toEqual([
      {
        id: 'img_morning',
        time: 'morning',
        file: 'morning-photo.png',
        name: 'photo.png',
        mime: 'image/png',
        size: 3,
        addedAt: 2,
      },
      {
        id: 'img_evening',
        time: 'evening',
        file: 'evening-photo.png',
        name: 'photo.png',
        mime: 'image/png',
        size: 3,
        addedAt: 2,
      },
    ]);

    // Other places have no images.
    expect(built.places[1]!.images).toEqual([]);

    // Existing images are kept through a save rebuild.
    const second = draftsFromCity(built);
    second[0] = { ...second[0]!, name: 'The Corner Café (renamed)' };
    const rebuilt = buildCityRecord(built, second, 11);
    expect(rebuilt.places[0]!.images).toEqual(built.places[0]!.images);
  });
});
