import { afterEach, describe, expect, it, vi } from 'vitest';
import { platform } from '@/platform';
import { createEmptyBible, type CharacterBible } from '@/characters/bible';
import { CHARACTER_HOME_LIMITS } from '@/characters/home';
import { CALENDAR_LIMITS } from '@/characters/calendar';
import { CAST_SUMMARY_MAX } from '@/characters/castSummary';
import { createDefaultCity } from '@/city/city';
import { normalizeSettings } from '@/schemas';
import type { EngineConnection } from '@/engine/connections';
import {
  applyGeneratedDetails,
  generationCalendarMessages,
  generationCalendarSystemPrompt,
  generationCastSummaryMessages,
  generationCastSummarySystemPrompt,
  generationHomeMessages,
  generationHomeSystemPrompt,
  generationOpeningMessages,
  generationOpeningSystemPrompt,
  generationPlacesMessages,
  generationPlacesSystemPrompt,
  generationTaskIndex,
  generationTaskProgress,
  groupGenerationPlan,
  parseCharacterCalendar,
  parseCharacterHome,
  parseCharacterSummary,
  parseOpeningNarration,
  parsePlaceMinorCharacters,
  planGenerationPass,
  runGenerationPass,
  runGenerationTask,
  selectedGenerationPlaces,
  type GenerationProgress,
} from './generationPass';
import {
  CUSTOM_OPTION_ID,
  DEFAULT_PACE,
  DEFAULT_TONE,
  OPENING_NARRATION_MAX,
  createSetupDraft,
  pacePrompt,
  tonePrompt,
  type SetupDraft,
} from './setup';

const CONNECTION: EngineConnection = {
  id: 'test',
  name: 'Test provider',
  baseUrl: 'https://api.test/v1',
  model: 'test-model',
  apiKey: 'sk-test',
  updatedAt: 1,
};

function bible(name: string): CharacterBible {
  return {
    ...createEmptyBible(),
    name,
    birthday: '14 March',
    appearance: 'Tall, dark hair, easy smile.',
    bio: 'Works nearby and knows the regulars.',
    accentColor: '#e0a066',
    statPreference: 'charm',
    background: {
      ...createEmptyBible().background,
      rootsFamily: 'A quiet town.',
      lifeWork: 'Runs the evening shift.',
    },
  };
}

function makeDraft(overrides: Partial<SetupDraft> = {}): SetupDraft {
  const city = createDefaultCity(1);
  return {
    ...createSetupDraft(
      city,
      ['maya_chen', 'theo_park'],
      1,
      {
        maya_chen: bible('Maya Chen'),
        theo_park: bible('Theo Park'),
      },
      {
        placeIds: city.places.map((place) => place.id),
        characterIds: ['maya_chen', 'theo_park'],
      },
    ),
    stats: { fitness: 20, appearance: 15, smarts: 15, charm: 15 },
    ...overrides,
  };
}

function reply(content: string) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('generation pass parsers and prompts', () => {
  it('generates only minor characters for one location, tags city names, and keeps place fields untouched', () => {
    const city = createDefaultCity(1);
    const draft = makeDraft();
    const places = selectedGenerationPlaces(draft, city);
    expect(places).toHaveLength(8);
    expect(places[0]).toMatchObject({ id: 'corner_cafe', name: 'The Corner Café' });
    // Duplicate and unknown ids are skipped.
    const deduped = selectedGenerationPlaces(
      makeDraft({ placeIds: ['corner_cafe', 'corner_cafe', 'missing_place', 'harbor_market'] }),
      city,
    );
    expect(deduped.map((place) => place.id)).toEqual(['corner_cafe', 'harbor_market']);

    // Run-only icon, accent color and background overrides travel with the location,
    // but run-image data URLs never go to the model.
    const runOnlyImage = {
      time: 'morning' as const,
      name: 'cafe.png',
      dataUrl: 'data:image/png;base64,AAAA',
    };
    const iconDraft = makeDraft({
      places: {
        ...draft.places,
        corner_cafe: {
          ...draft.places.corner_cafe!,
          icon: 'star',
          color: '#38bdf8',
          images: [runOnlyImage],
        },
      },
    });
    const iconPlace = selectedGenerationPlaces(iconDraft, city)[0]!;
    expect(iconPlace).toMatchObject({
      id: 'corner_cafe',
      icon: 'star',
      color: '#38bdf8',
      images: [runOnlyImage],
    });
    const modelPrompt = generationPlacesMessages(iconDraft, iconPlace).find(
      (message) => message.role === 'user',
    )?.content;
    expect(modelPrompt).toContain('## City & Style');
    expect(modelPrompt).toContain('**Premise:**');
    expect(modelPrompt).toContain('**Tone:**');
    expect(modelPrompt).toContain('**Pace:**');
    expect(modelPrompt).toContain('## Location');
    expect(modelPrompt).toContain('**Name:** The Corner Café');
    expect(modelPrompt).toContain('**Summary:**');
    expect(modelPrompt).toContain('**Description:**');
    expect(modelPrompt).toContain('## Major Cast\n\n* Maya Chen\n* Theo Park');
    expect(modelPrompt).not.toContain('data:image');
    expect(modelPrompt).not.toContain('"images"');
    expect(modelPrompt).not.toContain('"color"');
    expect(modelPrompt).not.toContain('"icon"');
    expect(modelPrompt).not.toContain('"place"');
    const noCastPrompt = generationPlacesMessages(makeDraft({ characterIds: [] }), iconPlace).find(
      (message) => message.role === 'user',
    )?.content;
    expect(noCastPrompt).toContain('## Major Cast\n\nNone');
    const placesSystem = generationPlacesSystemPrompt();
    expect(placesSystem).toContain(
      'You invent optional minor characters (ambient background regulars) for one location',
    );
    expect(placesSystem).toContain('## City & Style: setting premise, tone, and pace.');
    expect(placesSystem).toContain("## Location: the location's name, summary, and description.");
    expect(placesSystem).toContain(
      '## Major Cast: major cast names to avoid resembling (or None).',
    );
    expect(placesSystem).toContain('Optionally add 0–2 NEW minor characters');
    expect(placesSystem).toContain(
      'Adding 0 characters is completely fine and expected whenever a location does not strongly call for a named regular',
    );
    expect(placesSystem).toContain(
      'Returning { "minorCharacters": [] } is a completely valid and acceptable response.',
    );
    expect(placesSystem).toContain('"minorCharacters"');
    expect(placesSystem).toContain('{{city}}');
    expect(placesSystem).toContain('Only generate minor characters');
    expect(placesSystem).not.toContain('rewrite its summary');

    const source = places[0]!;
    const parsed = parsePlaceMinorCharacters(
      JSON.stringify({
        minorCharacters: [
          {
            name: 'Mina',
            summary: 'Runs the counter in Lantern City, quick to laugh.',
          },
        ],
      }),
      source.minorCharacters,
      'Lantern City',
    );
    expect(parsed).toEqual([
      {
        id: 'mc_mina',
        name: 'Mina',
        summary: 'Runs the counter in {{city}}, quick to laugh.',
      },
    ]);

    // Existing minor characters are preserved; generated names must not collide.
    const withRegular = [{ id: 'mc_regular', name: 'Old Regular', summary: 'Always here.' }];
    const appended = parsePlaceMinorCharacters(
      JSON.stringify({
        minorCharacters: [
          { name: 'Mina', summary: 'Runs the counter.' },
          { name: 'Jo', summary: 'Drinks tea by the window.' },
        ],
      }),
      withRegular,
      'Lantern City',
    );
    expect(appended).toEqual([
      { id: 'mc_regular', name: 'Old Regular', summary: 'Always here.' },
      { id: 'mc_mina', name: 'Mina', summary: 'Runs the counter.' },
      { id: 'mc_jo', name: 'Jo', summary: 'Drinks tea by the window.' },
    ]);
    const long = parsePlaceMinorCharacters(
      JSON.stringify({
        minorCharacters: [
          {
            name: 'N'.repeat(100),
            summary: 'S'.repeat(300),
          },
        ],
      }),
      [],
      'Lantern City',
    );
    expect(long[0]!.name).toHaveLength(80);
    expect(long[0]!.summary).toHaveLength(200);

    expect(() => parsePlaceMinorCharacters('nope', [], 'Lantern City')).toThrow('valid JSON');
    expect(() => parsePlaceMinorCharacters('{}', [], 'Lantern City')).toThrow(
      '"minorCharacters" array',
    );
    expect(
      parsePlaceMinorCharacters(JSON.stringify({ minorCharacters: [] }), [], 'Lantern City'),
    ).toEqual([]);
    expect(
      parsePlaceMinorCharacters(
        JSON.stringify({ minorCharacters: [] }),
        withRegular,
        'Lantern City',
      ),
    ).toEqual(withRegular);
    expect(() =>
      parsePlaceMinorCharacters(
        JSON.stringify({
          minorCharacters: [
            { name: 'One', summary: 'First.' },
            { name: 'Two', summary: 'Second.' },
            { name: 'Three', summary: 'Third.' },
          ],
        }),
        [],
        'Lantern City',
      ),
    ).toThrow('at most 2 minor characters');
    expect(() =>
      parsePlaceMinorCharacters(
        JSON.stringify({ minorCharacters: [{ name: 'old regular', summary: 'Duplicate.' }] }),
        withRegular,
        'Lantern City',
      ),
    ).toThrow('duplicates an existing minor character name');
    expect(() =>
      parsePlaceMinorCharacters(
        JSON.stringify({ minorCharacters: [{ name: 'Mina', summary: '' }] }),
        [],
        'Lantern City',
      ),
    ).toThrow('summary must be a non-empty string');
    expect(() =>
      parsePlaceMinorCharacters(JSON.stringify({ minorCharacters: ['nope'] }), [], 'Lantern City'),
    ).toThrow('minorCharacters[0] must be a JSON object');
  });

  it('generates a home place for each character: prompt, parsing, validation and city tagging', () => {
    const draft = makeDraft({
      characterHomes: {
        ...makeDraft().characterHomes,
        theo_park: {
          name: 'Theo’s Garage Loft',
          summary: 'A loft over a bike shop.',
          description: 'Bikes and chess boards everywhere.',
        },
      },
    });
    const member = { id: 'maya_chen', name: 'Maya Chen', bible: bible('Maya Chen') };
    const prompt = generationHomeSystemPrompt();
    expect(prompt).toContain('character home place');
    expect(prompt).toContain('private residence');
    expect(prompt).toContain('NOT a public destination');
    expect(prompt).toContain('{{city}}');
    expect(prompt).toContain('"home"');

    const messages = generationHomeMessages(draft, member);
    const system = messages.find((message) => message.role === 'system')!;
    const user = messages.find((message) => message.role === 'user')!.content;
    expect(system.content).toBe(prompt);
    expect(user).toContain('## City & Style');
    expect(user).toContain(`**Premise:** ${draft.city.premise}`);
    expect(user).toContain(`**Tone:** ${tonePrompt(DEFAULT_TONE)}`);
    expect(user).toContain(`**Pace:** ${pacePrompt(DEFAULT_PACE)}`);
    expect(user).toContain('## Protagonist Home\n\nFlat 3B, Mercer Court');
    expect(user).toContain(`## Selected Places\n\n* ${draft.places.corner_cafe!.name}`);
    expect(user).toContain(
      `## Existing Character Homes\n\n* ${draft.characterHomes.theo_park!.name}`,
    );
    expect(user).toContain('<!-- id: maya_chen -->');
    expect(user).toContain('## Character: Maya Chen');
    expect(user).toContain('Birthday: 14 March');
    expect(user).toContain('* **Most attracted to:** Charm');
    expect(user).toContain('### Appearance & Style');
    expect(user).toContain('### Backstory');
    expect(user).not.toContain('"bible"');
    expect(user).not.toMatch(/^\s*\{/);

    const parsed = parseCharacterHome(
      JSON.stringify({
        home: {
          name: '  The Lantern Loft in Lantern City  ',
          summary: '  A narrow walk-up above a bakery in Lantern City.  ',
          description: `  ${'Warm and lived-in. '.repeat(90)}  `,
        },
      }),
      'Lantern City',
    );
    expect(parsed.name).toBe('The Lantern Loft in {{city}}');
    expect(parsed.summary).toBe('A narrow walk-up above a bakery in {{city}}.');
    expect(parsed.description).toHaveLength(CHARACTER_HOME_LIMITS.description);
    expect(parsed.description).not.toContain('Lantern City');

    expect(() => parseCharacterHome('nope', 'Lantern City')).toThrow('valid JSON');
    expect(() => parseCharacterHome('[]', 'Lantern City')).toThrow('JSON object');
    expect(() => parseCharacterHome('{}', 'Lantern City')).toThrow('home must be a JSON object');
    expect(() => parseCharacterHome('{"home":{}}', 'Lantern City')).toThrow(
      'home.name must be a non-empty string',
    );
    expect(() =>
      parseCharacterHome(
        '{"home":{"name":"Place","summary":"","description":"Desc"}}',
        'Lantern City',
      ),
    ).toThrow('home.summary must be a non-empty string');
    expect(() =>
      parseCharacterHome(
        '{"home":{"name":"Place","summary":"Summary","description":"   "}}',
        'Lantern City',
      ),
    ).toThrow('home.description must be a non-empty string');
  });

  it('builds a light personal Calendar prompt: recurring and once-off events, open days, city tag', () => {
    const baseDraft = makeDraft();
    const draft: SetupDraft = {
      ...baseDraft,
      characterHomes: {
        ...baseDraft.characterHomes,
        maya_chen: {
          name: 'The Lantern Loft',
          summary: 'A narrow walk-up above a bakery.',
          description: 'Warm lamps and a window onto the street.',
        },
        theo_park: {
          name: "Theo's Garage Loft",
          summary: 'A loft over a bike shop.',
          description: 'Bike frames and chess boards everywhere.',
        },
      },
    };
    const prompt = generationCalendarSystemPrompt();
    expect(prompt).toContain('Calendar');
    expect(prompt).toContain('work shifts');
    expect(prompt).toContain('regular hangouts or hobbies');
    expect(prompt).toContain('recurring');
    expect(prompt).toContain('once-off');
    expect(prompt).toContain('summary');
    expect(prompt).toContain('Not every day of the week needs something');
    expect(prompt).toContain('{{city}}');
    expect(prompt).toContain('"calendar"');
    expect(prompt).toContain('"kind"');
    expect(prompt).toContain('locationId');
    expect(prompt).toContain('newLocation');
    expect(prompt).toContain('## Character Home');
    expect(prompt).not.toMatch(/<<[a-zA-Z0-9_]+>>/);

    const member = { id: 'maya_chen', name: 'Maya Chen', bible: bible('Maya Chen') };
    const messages = generationCalendarMessages(draft, member);
    const system = messages.find((message) => message.role === 'system')!;
    const user = messages.find((message) => message.role === 'user')!.content;
    expect(system.content).toBe(prompt);
    expect(user).toContain('## City & Style');
    expect(user).toContain(`**Premise:** ${draft.city.premise}`);
    expect(user).toContain(`**Tone:** ${tonePrompt(DEFAULT_TONE)}`);
    expect(user).toContain(`**Pace:** ${pacePrompt(DEFAULT_PACE)}`);
    expect(user).toContain('## Character Home');
    expect(user).toContain('**Location id:** home_maya_chen');
    expect(user).toContain('**Name:** The Lantern Loft');
    expect(user).toContain('**Summary:** A narrow walk-up above a bakery.');
    expect(user).toContain('**Description:** Warm lamps and a window onto the street.');
    expect(user).toContain('## Protagonist Home\n\nFlat 3B, Mercer Court');
    expect(user).toContain(`## Selected Places\n\n* ${draft.places.corner_cafe!.name}`);
    expect(user).toContain(`* ${draft.places.corner_cafe!.name} (id: corner_cafe)`);
    expect(user).toContain("* Theo's Garage Loft (id: home_theo_park)");
    expect(user).not.toContain('* The Lantern Loft (id: home_maya_chen)');
    expect(user).toContain('* Harbor Market');
    expect(user).toContain('<!-- id: maya_chen -->');
    expect(user).toContain('## Character: Maya Chen');
    expect(user).toContain('Birthday: 14 March');
    expect(user).not.toContain('"bible"');
    expect(user).not.toMatch(/^\s*\{/);

    // Generated character home ids are valid calendar locations when allowed.
    const atHome = parseCharacterCalendar(
      JSON.stringify({
        calendar: [
          {
            kind: 'recurring',
            weekday: 'monday',
            time: 'evening',
            title: 'Quiet night in',
            detail: '',
            locationId: 'home_maya_chen',
            newLocation: false,
          },
        ],
      }),
      'Lantern City',
      ['corner_cafe', 'home_maya_chen'],
    );
    expect(atHome[0]).toMatchObject({
      locationId: 'home_maya_chen',
      newLocation: false,
    });
  });

  it('builds and parses the opening narration as narrator messages: first morning, no cast, city tag, clamped', () => {
    const draft = makeDraft({
      protagonist: {
        ...makeDraft().protagonist,
        name: 'Wren',
        pronouns: 'they/them',
        appearance: 'Tall, dark coat.',
        bio: 'New in town and still unpacking.',
      },
    });
    const prompt = generationOpeningSystemPrompt();
    expect(prompt).toContain('opening narration');
    expect(prompt).toContain('first morning');
    expect(prompt).toContain('series of narrator messages');
    expect(prompt).toContain('4-7 short narrator messages');
    expect(prompt).toContain('second person, present tense');
    expect(prompt).toContain('Do not include spoken dialogue');
    expect(prompt).toContain('"speaker": "narrator"');
    expect(prompt).toContain('"mood": null');
    expect(prompt).toContain('{{city}}');

    const messages = generationOpeningMessages(draft);
    const system = messages.find((message) => message.role === 'system')!;
    const user = messages.find((message) => message.role === 'user')!.content;
    expect(system.content).toBe(prompt);
    expect(user).toContain('## City & Style');
    expect(user).toContain(`**Premise:** ${draft.city.premise}`);
    expect(user).toContain(`**Style guide:** ${draft.city.styleGuide}`);
    expect(user).toContain(`## Opening Instructions\n\n${draft.city.openingInstructions}`);
    expect(user).toContain(`**Tone:** ${tonePrompt(DEFAULT_TONE)}`);
    expect(user).toContain(`**Pace:** ${pacePrompt(DEFAULT_PACE)}`);
    expect(user).toContain(`## Home\n\n**Name:** Flat 3B, Mercer Court`);
    expect(user).toContain(`**Summary:** ${draft.apartment.summary}`);
    expect(user).toContain(`**Description:** ${draft.apartment.description}`);
    expect(user).toContain('## Protagonist');
    expect(user).toContain('**Name:** Wren (they/them)');
    expect(user).toContain('* **Appearance:** Tall, dark coat.');
    expect(user).toContain('* **Bio:** New in town and still unpacking.');
    expect(user).not.toContain('"protagonist"');
    expect(user).not.toMatch(/^\s*\{/);
    // The arrival narrator sees no cast.
    expect(JSON.stringify(messages)).not.toContain('Maya Chen');
    expect(JSON.stringify(messages)).not.toContain('Theo Park');

    const parsed = parseOpeningNarration(
      JSON.stringify({
        messages: [
          {
            speaker: 'narrator',
            mood: null,
            message: '  You wake in a half-unpacked apartment as Lantern City stirs outside.  ',
          },
          { speaker: 'narrator', mood: null, message: 'A tram bell rings below.' },
          { speaker: 'narrator', mood: null, message: 'The day is open.' },
        ],
      }),
      'Lantern City',
    );
    expect(parsed.openingMessages).toEqual([
      'You wake in a half-unpacked apartment as {{city}} stirs outside.',
      'A tram bell rings below.',
      'The day is open.',
    ]);

    // Legacy single-string replies still parse into paragraph messages.
    const legacy = parseOpeningNarration(
      JSON.stringify({
        openingNarration:
          '  You wake in a half-unpacked apartment as Lantern City stirs outside.\n\nA tram bell rings below.  ',
      }),
      'Lantern City',
    );
    expect(legacy.openingMessages).toEqual([
      'You wake in a half-unpacked apartment as {{city}} stirs outside.',
      'A tram bell rings below.',
    ]);

    const clamped = parseOpeningNarration(
      JSON.stringify({
        messages: [0, 1, 2].map((index) => ({
          speaker: 'narrator',
          mood: null,
          message: `${index}${'x'.repeat(OPENING_NARRATION_MAX)}`,
        })),
      }),
      'Lantern City',
    );
    expect(clamped.openingMessages.join('\n\n')).toHaveLength(OPENING_NARRATION_MAX);

    expect(() => parseOpeningNarration('nope', 'Lantern City')).toThrow('valid JSON');
    expect(() => parseOpeningNarration('{}', 'Lantern City')).toThrow(
      'openingNarration must be a non-empty string',
    );
    expect(() =>
      parseOpeningNarration(JSON.stringify({ openingNarration: '   ' }), 'Lantern City'),
    ).toThrow('openingNarration must be a non-empty string');
    expect(() =>
      parseOpeningNarration(JSON.stringify({ messages: 'nope' }), 'Lantern City'),
    ).toThrow('messages must be an array.');
    const validMessage = { speaker: 'narrator', mood: null, message: 'A line.' };
    expect(() =>
      parseOpeningNarration(
        JSON.stringify({ messages: [validMessage, validMessage] }),
        'Lantern City',
      ),
    ).toThrow('messages must contain 3 to 8 entries.');
    expect(() =>
      parseOpeningNarration(
        JSON.stringify({
          messages: [
            { speaker: 'protagonist', mood: null, message: 'Hi.' },
            validMessage,
            validMessage,
          ],
        }),
        'Lantern City',
      ),
    ).toThrow('messages[0].speaker must be "narrator".');
    expect(() =>
      parseOpeningNarration(
        JSON.stringify({
          messages: [
            { speaker: 'narrator', mood: 'warm', message: 'Hi.' },
            validMessage,
            validMessage,
          ],
        }),
        'Lantern City',
      ),
    ).toThrow('messages[0].mood must be null.');
    expect(() =>
      parseOpeningNarration(
        JSON.stringify({
          messages: [
            { speaker: 'narrator', mood: null, message: '   ' },
            validMessage,
            validMessage,
          ],
        }),
        'Lantern City',
      ),
    ).toThrow('messages[0].message must be a non-empty string.');
  });

  it('parses a Calendar: recurring and once-off events, validates kinds/slots/dates, tags city names and clamps text', () => {
    const parsed = parseCharacterCalendar(
      JSON.stringify({
        calendar: [
          {
            kind: 'recurring',
            attendees: [],
            weekday: 'Monday',
            time: 'morning',
            title: '  Morning shift at The Corner Café in Lantern City.  ',
            detail: '  Opens up and serves the breakfast rush.  ',
            locationId: 'corner_cafe',
            newLocation: false,
          },
          {
            kind: 'once',
            date: '2026-12-19',
            time: 'evening',
            title: '  Dinner at the Lantern City harbor  ',
            summary: '   ',
            locationId: null,
            newLocation: true,
          },
        ],
      }),
      'Lantern City',
      ['corner_cafe'],
    );
    expect(parsed).toEqual([
      {
        id: 'ce_recurring_monday_morning',
        kind: 'recurring',
        attendees: [],
        weekday: 'monday',
        time: 'morning',
        title: 'Morning shift at The Corner Café in {{city}}.',
        detail: 'Opens up and serves the breakfast rush.',
        locationId: 'corner_cafe',
        newLocation: false,
      },
      {
        id: 'ce_once_2026-12-19_evening',
        kind: 'once',
        date: '2026-12-19',
        time: 'evening',
        title: 'Dinner at the {{city}} harbor',
        detail: '',
        summary: '',
        attendees: [],
        locationId: null,
        newLocation: true,
      },
    ]);

    const long = parseCharacterCalendar(
      JSON.stringify({
        calendar: [
          {
            kind: 'once',
            date: '2026-12-22',
            time: 'night',
            title: `${'T'.repeat(CALENDAR_LIMITS.title + 20)} in Harbor City`,
            detail: `${'D'.repeat(CALENDAR_LIMITS.detail + 20)} in Harbor City`,
            summary: '',
            locationId: null,
            newLocation: true,
          },
        ],
      }),
      'Harbor City',
    );
    expect(long[0]!.title).toHaveLength(CALENDAR_LIMITS.title);
    expect(long[0]!.detail).toHaveLength(CALENDAR_LIMITS.detail);
    expect(long[0]!.title).not.toContain('Harbor City');
    expect(long[0]!.detail).not.toContain('Harbor City');

    expect(() => parseCharacterCalendar('nope', 'Lantern City')).toThrow('valid JSON');
    expect(() => parseCharacterCalendar('[]', 'Lantern City')).toThrow('JSON object');
    expect(() => parseCharacterCalendar('{}', 'Lantern City')).toThrow('"calendar" array');
    expect(() => parseCharacterCalendar(JSON.stringify({ calendar: [] }), 'Lantern City')).toThrow(
      'at least one event',
    );
    expect(() =>
      parseCharacterCalendar(
        JSON.stringify({
          calendar: [
            { kind: 'recurring', weekday: 'monday', time: 'morning', title: 'One' },
            { kind: 'recurring', weekday: 'tuesday', time: 'morning', title: 'Two' },
            { kind: 'recurring', weekday: 'wednesday', time: 'morning', title: 'Three' },
            { kind: 'recurring', weekday: 'thursday', time: 'morning', title: 'Four' },
            { kind: 'recurring', weekday: 'friday', time: 'morning', title: 'Five' },
            { kind: 'recurring', weekday: 'saturday', time: 'morning', title: 'Six' },
            { kind: 'recurring', weekday: 'sunday', time: 'morning', title: 'Seven' },
          ],
        }),
        'Lantern City',
      ),
    ).toThrow(`at most ${CALENDAR_LIMITS.generatedMax} events`);
    expect(() =>
      parseCharacterCalendar(
        JSON.stringify({
          calendar: [{ kind: 'sometimes', weekday: 'monday', time: 'morning', title: 'Nope' }],
        }),
        'Lantern City',
      ),
    ).toThrow('kind must be "once" or "recurring"');
    expect(() =>
      parseCharacterCalendar(
        JSON.stringify({
          calendar: [{ kind: 'recurring', weekday: 'funday', time: 'morning', title: 'Nope' }],
        }),
        'Lantern City',
      ),
    ).toThrow('weekday must be one of');
    expect(() =>
      parseCharacterCalendar(
        JSON.stringify({
          calendar: [{ kind: 'once', date: '2026-12-30', time: 'morning', title: 'Nope' }],
        }),
        'Lantern City',
        [],
        { startDate: '2026-12-17' },
      ),
    ).toThrow('date must be within the opening week');
    expect(() =>
      parseCharacterCalendar(
        JSON.stringify({
          calendar: [{ kind: 'recurring', weekday: 'monday', time: 'brunch', title: 'Nope' }],
        }),
        'Lantern City',
      ),
    ).toThrow('time must be a valid time of day');
    expect(() =>
      parseCharacterCalendar(
        JSON.stringify({
          calendar: [
            {
              kind: 'recurring',
              weekday: 'monday',
              time: 'morning',
              title: 'One',
              locationId: null,
              newLocation: true,
            },
            {
              kind: 'recurring',
              weekday: 'monday',
              time: 'morning',
              title: 'Two',
              locationId: null,
              newLocation: true,
            },
          ],
        }),
        'Lantern City',
      ),
    ).toThrow('duplicates the monday morning slot');
    expect(() =>
      parseCharacterCalendar(
        JSON.stringify({
          calendar: [
            {
              kind: 'once',
              date: '2026-12-19',
              time: 'evening',
              title: 'One',
              locationId: null,
              newLocation: true,
            },
            {
              kind: 'once',
              date: '2026-12-19',
              time: 'evening',
              title: 'Two',
              locationId: null,
              newLocation: true,
            },
          ],
        }),
        'Lantern City',
      ),
    ).toThrow('duplicates the 2026-12-19 evening slot');
    expect(() =>
      parseCharacterCalendar(
        JSON.stringify({
          calendar: [
            {
              kind: 'once',
              date: '2026-12-19',
              time: 'evening',
              title: 'Done',
              summary: 'Happened',
            },
          ],
        }),
        'Lantern City',
      ),
    ).toThrow('summary must stay empty');
    expect(() =>
      parseCharacterCalendar(
        JSON.stringify({
          calendar: [{ kind: 'recurring', weekday: 'monday', time: 'morning', title: '   ' }],
        }),
        'Lantern City',
      ),
    ).toThrow('title must be a non-empty string');
    expect(() =>
      parseCharacterCalendar(
        JSON.stringify({
          calendar: [
            { kind: 'recurring', weekday: 'monday', time: 'morning', title: 'One', detail: 5 },
          ],
        }),
        'Lantern City',
      ),
    ).toThrow('detail must be a string');
    expect(() =>
      parseCharacterCalendar(
        JSON.stringify({
          calendar: [
            {
              kind: 'recurring',
              weekday: 'monday',
              time: 'morning',
              title: 'One',
              locationId: null,
              newLocation: true,
            },
            'nope',
          ],
        }),
        'Lantern City',
      ),
    ).toThrow('calendar[1] must be a JSON object');
    expect(() =>
      parseCharacterCalendar(
        JSON.stringify({
          calendar: [{ kind: 'recurring', weekday: 'monday', time: 'morning', title: 'One' }],
        }),
        'Lantern City',
        ['corner_cafe'],
      ),
    ).toThrow('needs a locationId from an allowed location or newLocation true');
    expect(() =>
      parseCharacterCalendar(
        JSON.stringify({
          calendar: [
            {
              kind: 'recurring',
              weekday: 'monday',
              time: 'morning',
              title: 'One',
              locationId: 'ghost_place',
            },
          ],
        }),
        'Lantern City',
        ['corner_cafe'],
      ),
    ).toThrow('locationId must be one of the allowed location ids or null');
    expect(() =>
      parseCharacterCalendar(
        JSON.stringify({
          calendar: [
            {
              kind: 'recurring',
              weekday: 'monday',
              time: 'morning',
              title: 'One',
              locationId: 'corner_cafe',
              newLocation: true,
            },
          ],
        }),
        'Lantern City',
        ['corner_cafe'],
      ),
    ).toThrow('cannot set both locationId and newLocation true');
  });

  it('parses a cast summary: non-empty string, tags city names, clamps and rejects blanks', () => {
    expect(
      parseCharacterSummary(
        JSON.stringify({
          summary:
            '  Maya runs the morning shift in Lantern City. She is saving for a trip. She rarely talks about home.  ',
        }),
        'Lantern City',
      ),
    ).toBe(
      'Maya runs the morning shift in {{city}}. She is saving for a trip. She rarely talks about home.',
    );
    expect(
      parseCharacterSummary(
        JSON.stringify({ summary: 'x'.repeat(CAST_SUMMARY_MAX + 30) }),
        'Lantern City',
      ),
    ).toHaveLength(CAST_SUMMARY_MAX);
    expect(() => parseCharacterSummary('nope', 'Lantern City')).toThrow('valid JSON');
    expect(() => parseCharacterSummary('{}', 'Lantern City')).toThrow(
      'summary must be a non-empty string',
    );
    expect(() => parseCharacterSummary(JSON.stringify({ summary: '   ' }), 'Lantern City')).toThrow(
      'summary must be a non-empty string',
    );
  });
});

describe('runGenerationPass orchestration', () => {
  it('runs per-location minor characters, then each character home, then each character calendar with progress', async () => {
    const city = createDefaultCity(1);
    const draft = makeDraft({ startDate: '2026-12-17' });
    const progress: GenerationProgress[] = [];
    const completedTaskIds: string[] = [];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async (req) => {
      const body = JSON.parse(req.body ?? '{}') as {
        messages?: { role: string; content: string }[];
      };
      const system = body.messages?.[0]?.content ?? '';
      const rawUser = body.messages?.find((message) => message.role === 'user')?.content ?? '{}';
      const characterId = rawUser.match(/^<!-- id: (.+?) -->$/m)?.[1]?.trim() ?? '';
      const characterName = rawUser.match(/^## Character: (.+?) \(/m)?.[1]?.trim() ?? 'Unknown';
      const locationName = rawUser.match(/^\*\*Name:\*\* (.+)$/m)?.[1]?.trim() ?? 'Unknown';
      if (system === generationPlacesSystemPrompt()) {
        return reply(
          JSON.stringify({
            minorCharacters: [
              {
                name: `Mina of ${locationName}`,
                summary: 'Works the counter, warm and brisk.',
              },
            ],
          }),
        );
      }
      if (system === generationHomeSystemPrompt()) {
        const name = characterName;
        return reply(
          JSON.stringify({
            home: {
              name: `${name}'s Walk-Up`,
              summary: 'A small place that is unmistakably theirs.',
              description: 'Lived-in, close to work, full of personal clutter.',
            },
          }),
        );
      }
      if (system === generationCalendarSystemPrompt()) {
        const name = characterName;
        return reply(
          JSON.stringify({
            calendar: [
              {
                kind: 'recurring',
                attendees: [],
                weekday: 'monday',
                time: 'morning',
                title: `${name}'s morning shift`,
                detail: 'Starts the week at The Corner Café.',
                locationId: `home_${characterId}`,
                newLocation: false,
              },
              {
                kind: 'once',
                date: '2026-12-19',
                time: 'evening',
                title: `${name}'s pottery class`,
                detail: '',
                summary: '',
                locationId: null,
                newLocation: true,
              },
            ],
          }),
        );
      }
      if (system === generationCastSummarySystemPrompt()) {
        const name = characterName;
        return reply(
          JSON.stringify({
            summary: `${name} works in Lantern City and keeps late hours. They are saving for a trip. They rarely talk about home.`,
          }),
        );
      }
      if (system === generationOpeningSystemPrompt()) {
        return reply(
          JSON.stringify({
            messages: [
              {
                speaker: 'narrator',
                mood: null,
                message: '  You wake as Lantern City stirs outside the window.  ',
              },
              { speaker: 'narrator', mood: null, message: 'A tram bell rings below.' },
              { speaker: 'narrator', mood: null, message: 'The day is open.' },
            ],
          }),
        );
      }
      throw new Error(`Unexpected system prompt: ${system}`);
    });

    const details = await runGenerationPass({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      draft,
      city,
      signal: new AbortController().signal,
      onProgress: (value) => progress.push(value),
      onTaskComplete: (outcome) => completedTaskIds.push(outcome.taskId),
    });

    // Every finished task is reported in plan order as soon as its response arrives.
    expect(completedTaskIds).toHaveLength(15);
    expect(completedTaskIds[0]).toBe('place-corner_cafe');
    expect(completedTaskIds[7]).toBe('place-harbor_market');
    expect(completedTaskIds[14]).toBe('opening');

    // 8 locations + 2 homes + 2 calendars + 2 cast summaries + 1 opening narration = 15 requests.
    expect(requestSpy).toHaveBeenCalledTimes(15);
    expect(requestSpy.mock.calls[14]![0].body).toContain('opening narration');
    expect(requestSpy.mock.calls[0]![0].url).toBe('https://api.test/v1/chat/completions');
    expect(progress).toHaveLength(15);
    expect(progress[0]).toEqual({
      stage: 'places',
      index: 1,
      total: 8,
      label: 'Generating minor characters for The Corner Café.',
    });
    expect(progress[7]).toEqual({
      stage: 'places',
      index: 8,
      total: 8,
      label: 'Generating minor characters for Harbor Market.',
    });
    expect(progress[8]).toEqual({
      stage: 'homes',
      index: 1,
      total: 2,
      label: "Generating Maya Chen's home.",
    });
    expect(progress[9]).toEqual({
      stage: 'homes',
      index: 2,
      total: 2,
      label: "Generating Theo Park's home.",
    });
    expect(progress[10]).toEqual({
      stage: 'characters',
      index: 1,
      total: 2,
      label: "Generating Maya Chen's calendar (1 of 2).",
    });
    expect(progress[11]).toEqual({
      stage: 'characters',
      index: 2,
      total: 2,
      label: "Generating Theo Park's calendar (2 of 2).",
    });
    expect(progress[12]).toEqual({
      stage: 'summaries',
      index: 1,
      total: 2,
      label: "Generating Maya Chen's summary (1 of 2).",
    });
    expect(progress[13]).toEqual({
      stage: 'summaries',
      index: 2,
      total: 2,
      label: "Generating Theo Park's summary (2 of 2).",
    });
    expect(progress[14]).toEqual({
      stage: 'opening',
      label: 'Generating the opening narration.',
    });

    expect(Object.keys(details.places)).toHaveLength(8);
    expect(details.places.corner_cafe).toMatchObject({
      name: 'The Corner Café',
      // Summary/description are not rewritten by the Generate pass.
      summary: draft.places.corner_cafe!.summary,
      description: draft.places.corner_cafe!.description,
      minorCharacters: [
        {
          id: 'mc_mina_of_the_corner_cafe',
          name: 'Mina of The Corner Café',
          summary: 'Works the counter, warm and brisk.',
        },
      ],
    });
    expect(details.homes.maya_chen).toEqual({
      name: "Maya Chen's Walk-Up",
      summary: 'A small place that is unmistakably theirs.',
      description: 'Lived-in, close to work, full of personal clutter.',
    });
    expect(details.homes.theo_park!.name).toBe("Theo Park's Walk-Up");
    const calendarRequest = requestSpy.mock.calls.find(([req]) => {
      const body = JSON.parse(req.body ?? '{}') as {
        messages?: { role: string; content: string }[];
      };
      return (body.messages?.[0]?.content ?? '').includes('personal Calendar');
    });
    const calendarBody = JSON.parse(calendarRequest![0].body ?? '{}') as {
      messages?: { role: string; content: string }[];
    };
    const calendarUser = calendarBody.messages?.find((message) => message.role === 'user')?.content;
    expect(calendarUser).toContain('## Character Home');
    expect(calendarUser).toContain('**Location id:** home_maya_chen');
    expect(calendarUser).toContain("**Name:** Maya Chen's Walk-Up");
    expect(details.calendars.maya_chen).toEqual([
      {
        id: 'ce_recurring_monday_morning',
        kind: 'recurring',
        attendees: [],
        weekday: 'monday',
        time: 'morning',
        title: "Maya Chen's morning shift",
        detail: 'Starts the week at The Corner Café.',
        locationId: 'home_maya_chen',
        newLocation: false,
      },
      {
        id: 'ce_once_2026-12-19_evening',
        kind: 'once',
        attendees: [],
        date: '2026-12-19',
        time: 'evening',
        title: "Maya Chen's pottery class",
        detail: '',
        summary: '',
        locationId: null,
        newLocation: true,
      },
    ]);
    expect(details.calendars.theo_park![0]!.title).toBe("Theo Park's morning shift");
    expect(details.calendars.theo_park![1]).toMatchObject({
      kind: 'once',
      attendees: [],
      date: '2026-12-19',
      summary: '',
    });
    expect(details.summaries.maya_chen).toBe(
      'Maya Chen works in {{city}} and keeps late hours. They are saving for a trip. They rarely talk about home.',
    );
    expect(details.summaries.theo_park).toBe(
      'Theo Park works in {{city}} and keeps late hours. They are saving for a trip. They rarely talk about home.',
    );
    expect(details.openingMessages).toEqual([
      'You wake as {{city}} stirs outside the window.',
      'A tram bell rings below.',
      'The day is open.',
    ]);

    // Applying the pass updates run copies only: places get generated minors,
    // cast entries get generated homes and per-character calendars; character
    // bibles stay untouched, and identity and other fields stay put.
    const editedDraft: SetupDraft = {
      ...draft,
      city: { ...draft.city, cityName: 'Harbor City' },
      apartment: { ...draft.apartment, name: 'My Flat', rent: 700 },
    };
    const applied = applyGeneratedDetails(editedDraft, details);
    expect(applied.city.cityName).toBe('Harbor City');
    expect(applied.apartment.name).toBe('My Flat');
    expect(applied.apartment.rent).toBe(700);
    expect(applied.apartment.summary).toBe(draft.apartment.summary);
    expect(applied.places.corner_cafe!.summary).toBe(draft.places.corner_cafe!.summary);
    expect(applied.places.corner_cafe!.minorCharacters).toEqual([
      {
        id: 'mc_mina_of_the_corner_cafe',
        name: 'Mina of The Corner Café',
        summary: 'Works the counter, warm and brisk.',
      },
    ]);
    expect(applied.characterHomes.maya_chen).toEqual(details.homes.maya_chen);
    expect(applied.characterHomes.theo_park).toEqual(details.homes.theo_park);
    // Generated homes are saved as run locations for calendar entries.
    expect(applied.places.home_maya_chen).toMatchObject({
      name: "Maya Chen's Walk-Up",
      icon: 'home',
      summary: 'A small place that is unmistakably theirs.',
      description: 'Lived-in, close to work, full of personal clutter.',
      images: [],
      minorCharacters: [],
    });
    expect(applied.characterCalendars.maya_chen).toEqual(details.calendars.maya_chen);
    expect(applied.characterCalendars.theo_park).toEqual(details.calendars.theo_park);
    expect(applied.characterSummaries.maya_chen).toBe(details.summaries.maya_chen);
    expect(applied.characterSummaries.theo_park).toBe(details.summaries.theo_park);
    expect(applied.characters.maya_chen).toMatchObject({
      name: 'Maya Chen',
      birthday: '14 March',
      appearance: draft.characters.maya_chen!.appearance,
      bio: draft.characters.maya_chen!.bio,
    });
    expect(applied.characters.maya_chen).not.toHaveProperty('schedule');
    expect(applied.protagonist).toEqual(draft.protagonist);
    expect(applied.openingMessages).toEqual([
      'You wake as {{city}} stirs outside the window.',
      'A tram bell rings below.',
      'The day is open.',
    ]);
    // The source draft stays untouched.
    expect(draft.places.corner_cafe!.minorCharacters).toEqual([]);
    expect(draft.places).not.toHaveProperty('home_maya_chen');
    expect(draft.characterHomes.maya_chen!.name).toBe('');
    expect(draft.characterCalendars.maya_chen).toEqual([]);
    expect(draft.characterSummaries.maya_chen).toBe('');
    expect(draft.openingMessages).toEqual([]);
  });

  it('requires a generated home before generating a character calendar', async () => {
    const city = createDefaultCity(1);
    const draft = makeDraft();
    const requestSpy = vi.spyOn(platform.http, 'request');
    await expect(
      runGenerationTask({
        connection: CONNECTION,
        settings: normalizeSettings({}),
        draft,
        city,
        signal: new AbortController().signal,
        task: {
          id: 'character-maya_chen',
          stage: 'characters',
          title: 'Maya Chen',
          description: '',
        },
      }),
    ).rejects.toThrow("Generate Maya Chen's home before their calendar.");
    expect(requestSpy).not.toHaveBeenCalled();
  });

  it('uses the shared repair retry when a stage reply is unusable', async () => {
    const city = createDefaultCity(1);
    const draft = makeDraft({ characterIds: ['maya_chen'], placeIds: [], startDate: '2026-12-17' });
    let homeCalls = 0;
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(async (req) => {
      const body = JSON.parse(req.body ?? '{}') as {
        messages?: { role: string; content: string }[];
      };
      const system = body.messages?.[0]?.content ?? '';
      if (system === generationHomeSystemPrompt()) {
        homeCalls += 1;
        if (homeCalls === 1) return reply('{"home":{}}');
        return reply(
          JSON.stringify({
            home: {
              name: 'Maya’s Loft',
              summary: 'A snug loft.',
              description: 'One room, plants everywhere.',
            },
          }),
        );
      }
      if (system === generationCalendarSystemPrompt()) {
        return reply(
          JSON.stringify({
            calendar: [
              {
                kind: 'recurring',
                weekday: 'wednesday',
                time: 'afternoon',
                title: 'Library shift',
                locationId: null,
                newLocation: true,
              },
            ],
          }),
        );
      }
      if (system === generationCastSummarySystemPrompt()) {
        return reply(
          JSON.stringify({
            summary:
              '  Maya Chen keeps the café running in Lantern City. She knows everyone on the block. She never stays late.  ',
          }),
        );
      }
      if (system === generationOpeningSystemPrompt()) {
        return reply(
          JSON.stringify({
            messages: [
              { speaker: 'narrator', mood: null, message: 'Morning light crosses the floor.' },
              { speaker: 'narrator', mood: null, message: 'A kettle ticks in the kitchen.' },
              { speaker: 'narrator', mood: null, message: 'The city wakes beyond the alley.' },
            ],
          }),
        );
      }
      throw new Error(`Unexpected system prompt: ${system}`);
    });

    const details = await runGenerationPass({
      connection: CONNECTION,
      settings: normalizeSettings({}),
      draft,
      city,
      signal: new AbortController().signal,
    });
    // 2 home attempts (repair) + 1 calendar + 1 cast summary + 1 opening narration; no location requests.
    expect(requestSpy).toHaveBeenCalledTimes(5);
    expect(details.places).toEqual({});
    expect(details.homes.maya_chen).toEqual({
      name: 'Maya’s Loft',
      summary: 'A snug loft.',
      description: 'One room, plants everywhere.',
    });
    expect(details.calendars.maya_chen).toEqual([
      {
        id: 'ce_recurring_wednesday_afternoon',
        kind: 'recurring',
        attendees: [],
        weekday: 'wednesday',
        time: 'afternoon',
        title: 'Library shift',
        detail: '',
        locationId: null,
        newLocation: true,
      },
    ]);
    expect(details.summaries.maya_chen).toBe(
      'Maya Chen keeps the café running in {{city}}. She knows everyone on the block. She never stays late.',
    );
    expect(details.openingMessages).toEqual([
      'Morning light crosses the floor.',
      'A kettle ticks in the kitchen.',
      'The city wakes beyond the alley.',
    ]);
  });

  it('sends custom tone and pace text to the model instead of a preset label', () => {
    const city = createDefaultCity(1);
    const draft = makeDraft({
      tone: CUSTOM_OPTION_ID,
      customTone: '  Dreamlike and wistful  ',
      pace: CUSTOM_OPTION_ID,
      customPace: '  Quick scenes with long pauses  ',
    });
    const member = { id: 'maya_chen', name: 'Maya Chen', bible: bible('Maya Chen') };
    for (const messages of [
      generationPlacesMessages(draft, selectedGenerationPlaces(draft, city)[0]!),
      generationHomeMessages(draft, member),
      generationCalendarMessages(draft, member),
      generationCastSummaryMessages(draft, member),
      generationOpeningMessages(draft),
    ]) {
      const content = messages.find((message) => message.role === 'user')?.content ?? '';
      expect(content).toContain('Custom tone: Dreamlike and wistful');
      expect(content).toContain('Custom pace: Quick scenes with long pauses');
    }
  });

  it('plans the ordered Generate list per location, then homes, then calendars, and maps progress', () => {
    const city = createDefaultCity(1);
    const draft = makeDraft();
    const plan = planGenerationPass(draft, city);

    // 8 locations, 2 homes, 2 calendars, 2 cast summaries, then opening narration.
    expect(plan).toHaveLength(15);
    expect(plan.slice(0, 8).map((task) => task.title)).toEqual(
      city.places.map((place) => place.name),
    );
    expect(plan.slice(0, 8).map((task) => task.id)).toEqual(
      city.places.map((place) => `place-${place.id}`),
    );
    expect(plan.slice(8, 10).map((task) => [task.id, task.title])).toEqual([
      ['home-maya_chen', 'Maya Chen'],
      ['home-theo_park', 'Theo Park'],
    ]);
    expect(plan.slice(10, 12).map((task) => [task.id, task.title])).toEqual([
      ['character-maya_chen', 'Maya Chen'],
      ['character-theo_park', 'Theo Park'],
    ]);
    expect(plan.slice(12, 14).map((task) => [task.id, task.title])).toEqual([
      ['summary-maya_chen', 'Maya Chen'],
      ['summary-theo_park', 'Theo Park'],
    ]);
    // The opening narration is generated last, at the end of the pass.
    expect(plan[14]).toEqual({
      id: 'opening',
      stage: 'opening',
      title: 'Opening narration',
      description: '',
    });
    expect(plan.map((task) => task.stage)).toEqual([
      ...Array.from({ length: 8 }, () => 'places'),
      'homes',
      'homes',
      'characters',
      'characters',
      'summaries',
      'summaries',
      'opening',
    ]);
    // Child descriptions are cut; only titles (and status) are shown.
    expect(plan.every((task) => task.description === '')).toBe(true);
    // City/home and protagonist tasks are cut; no batches remain.
    expect(plan.some((task) => /city|protagonist|batch/i.test(`${task.id} ${task.title}`))).toBe(
      false,
    );
    expect(plan[0]).toMatchObject({ index: 1, total: 8 });
    expect(plan[7]).toMatchObject({ index: 8, total: 8 });
    expect(plan[8]).toMatchObject({ index: 1, total: 2 });
    expect(plan[9]).toMatchObject({ index: 2, total: 2 });
    expect(plan[10]).toMatchObject({ index: 1, total: 2 });
    expect(plan[11]).toMatchObject({ index: 2, total: 2 });
    expect(plan[12]).toMatchObject({ index: 1, total: 2 });
    expect(plan[13]).toMatchObject({ index: 2, total: 2 });

    expect(generationTaskIndex(plan, { stage: 'places', index: 1, total: 8, label: 'x' })).toBe(0);
    expect(generationTaskIndex(plan, { stage: 'places', index: 8, total: 8, label: 'x' })).toBe(7);
    expect(generationTaskIndex(plan, { stage: 'homes', index: 1, total: 2, label: 'x' })).toBe(8);
    expect(generationTaskIndex(plan, { stage: 'homes', index: 2, total: 2, label: 'x' })).toBe(9);
    expect(generationTaskIndex(plan, { stage: 'characters', index: 1, total: 2, label: 'x' })).toBe(
      10,
    );
    expect(generationTaskIndex(plan, { stage: 'characters', index: 2, total: 2, label: 'x' })).toBe(
      11,
    );
    expect(generationTaskIndex(plan, { stage: 'characters', index: 9, total: 2, label: 'x' })).toBe(
      -1,
    );
    expect(generationTaskIndex(plan, { stage: 'summaries', index: 1, total: 2, label: 'x' })).toBe(
      12,
    );
    expect(generationTaskIndex(plan, { stage: 'summaries', index: 2, total: 2, label: 'x' })).toBe(
      13,
    );
    expect(generationTaskIndex(plan, { stage: 'opening', label: 'x' })).toBe(14);
    expect(generationTaskProgress(plan[0]!)).toEqual({
      stage: 'places',
      index: 1,
      total: 8,
      label: 'Generating minor characters for The Corner Café.',
    });
    expect(generationTaskProgress(plan[8]!)).toEqual({
      stage: 'homes',
      index: 1,
      total: 2,
      label: "Generating Maya Chen's home.",
    });
    expect(generationTaskProgress(plan[11]!)).toEqual({
      stage: 'characters',
      index: 2,
      total: 2,
      label: "Generating Theo Park's calendar (2 of 2).",
    });
    expect(generationTaskProgress(plan[12]!)).toEqual({
      stage: 'summaries',
      index: 1,
      total: 2,
      label: "Generating Maya Chen's summary (1 of 2).",
    });
    expect(generationTaskProgress(plan[13]!)).toEqual({
      stage: 'summaries',
      index: 2,
      total: 2,
      label: "Generating Theo Park's summary (2 of 2).",
    });
    expect(generationTaskProgress(plan[14]!)).toEqual({
      stage: 'opening',
      label: 'Generating the opening narration.',
    });

    // The tree has five groups in order: Minor characters, Character homes, Calendars, Cast summaries, Opening narration.
    const groups = groupGenerationPlan(plan);
    expect(groups.map((group) => [group.id, group.title, group.tasks.length])).toEqual([
      ['places', 'Minor characters', 8],
      ['homes', 'Character homes', 2],
      ['characters', 'Calendars', 2],
      ['summaries', 'Cast summaries', 2],
      ['opening', 'Opening narration', 1],
    ]);
    expect(groups[0]!.tasks[0]).toBe(plan[0]);
    expect(groups[1]!.tasks[0]).toBe(plan[8]);
    expect(groups[2]!.tasks[1]).toBe(plan[11]);
    expect(groups[3]!.tasks[0]).toBe(plan[12]);
    expect(groups[4]!.tasks[0]).toBe(plan[14]);
  });

  it('adapts the Generate plan to fewer places and an empty cast, keeping opening narration last', () => {
    const city = createDefaultCity(1);
    const singlePlace = planGenerationPass(
      makeDraft({ placeIds: [city.places[0]!.id], characterIds: [] }),
      city,
    );
    expect(singlePlace.map((task) => task.title)).toEqual([
      city.places[0]!.name,
      'Opening narration',
    ]);
    expect(singlePlace[0]).toMatchObject({ stage: 'places', index: 1, total: 1, description: '' });
    expect(groupGenerationPlan(singlePlace).map((group) => group.title)).toEqual([
      'Minor characters',
      'Opening narration',
    ]);

    const oneCast = planGenerationPass(
      makeDraft({ placeIds: [], characterIds: ['maya_chen'] }),
      city,
    );
    expect(oneCast.map((task) => [task.stage, task.title])).toEqual([
      ['homes', 'Maya Chen'],
      ['characters', 'Maya Chen'],
      ['summaries', 'Maya Chen'],
      ['opening', 'Opening narration'],
    ]);
    expect(groupGenerationPlan(oneCast).map((group) => group.id)).toEqual([
      'homes',
      'characters',
      'summaries',
      'opening',
    ]);

    expect(planGenerationPass(makeDraft({ placeIds: [], characterIds: [] }), city)).toEqual([
      { id: 'opening', stage: 'opening', title: 'Opening narration', description: '' },
    ]);
  });
});
