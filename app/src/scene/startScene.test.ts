import { describe, expect, it } from 'vitest';
import { PROMPTS } from '@/ai/prompts';
import { createDefaultCity } from '@/city/city';
import { applyMessageHistory, appendPhoneMessage } from '@/messaging/messages';
import { buildGameSave, type GameSave } from '@/repositories/saveRepo';
import {
  DEFAULT_PACE,
  DEFAULT_TONE,
  buildNewGameSnapshot,
  createSetupDraft,
  pacePrompt,
  PROTAGONIST_RELATIONSHIP_ID,
  tonePrompt,
  type SetupDraft,
} from '@/wizard/setup';
import { buildScenePlayerContext } from './contextSelection';
import {
  buildSceneStartPrompt,
  buildSceneStartPromptPayload,
  SceneStartPromptError,
} from './startScene';

function makeSave(): GameSave {
  const city = createDefaultCity(1);
  const base = createSetupDraft(
    city,
    ['maya_chen', 'theo_park'],
    1,
    {},
    {
      placeIds: city.places.map((place) => place.id),
      characterIds: ['maya_chen', 'theo_park'],
    },
  );
  const mayaSource = base.characters.maya_chen!;
  const draft: SetupDraft = {
    ...base,
    characters: {
      ...base.characters,
      maya_chen: {
        ...mayaSource,
        name: 'Maya Chen',
        age: 27,
        pronouns: 'she/her',
        birthday: '14 March',
        bio: 'New in {{city}} and keeps late hours.',
        appearance: 'Ink on her hands and a dark apron.',
        background: {
          ...mayaSource.background,
          rootsFamily: 'Grew up outside {{city}}.',
          lifeWork: 'Runs the counter in {{city}}.',
        },
        personality: {
          ...mayaSource.personality,
          voiceHumor: 'Dry, low humor about {{city}} traffic.',
        },
        demeanorByCompany: {
          ...mayaSource.demeanorByCompany,
          strangers: 'Polite but brisk.',
        },
        romance: {
          ...mayaSource.romance,
          boundaries: 'Slow to trust.',
        },
        statPreference: 'charm',
      },
      theo_park: { ...base.characters.theo_park!, name: 'Theo Park' },
    },
    characterSummaries: {
      maya_chen: 'Keeps the café running in {{city}}.',
      theo_park: 'Fixes bikes in {{city}}.',
    },
    characterHomes: {
      maya_chen: {
        name: "Maya's Loft in {{city}}",
        summary: 'A small flat over a print shop.',
        description: 'Warm lamps and shelves of mugs in {{city}}.',
      },
    },
    characterCalendars: {
      maya_chen: [
        {
          id: 'maya_thursday_morning',
          kind: 'recurring',
          attendees: [],
          weekday: 'thursday',
          time: 'morning',
          title: 'Opening shift in {{city}}',
          detail: 'Unlocks the café.',
          locationId: 'corner_cafe',
          newLocation: false,
        },
        {
          id: 'maya_thursday_afternoon',
          kind: 'recurring',
          attendees: [],
          weekday: 'thursday',
          time: 'afternoon',
          title: 'Afternoon class',
          detail: 'Studio session.',
          locationId: null,
          newLocation: true,
        },
        {
          id: 'maya_friday_morning',
          kind: 'recurring',
          attendees: [],
          weekday: 'friday',
          time: 'morning',
          title: 'Friday plans',
          detail: 'Wrong day.',
        },
        {
          id: 'maya_once_today',
          kind: 'once',
          attendees: [],
          date: '2026-12-17',
          time: 'morning',
          title: 'Morning errand',
          detail: 'Errand.',
          summary: 'Errand done in {{city}}.',
          locationId: null,
          newLocation: true,
        },
      ],
    },
    protagonistCalendar: [
      {
        id: 'player_today_morning',
        kind: 'once',
        attendees: [],
        date: '2026-12-17',
        time: 'morning',
        title: 'Morning walk in {{city}}',
        detail: 'Down the block.',
        summary: '',
        locationId: null,
        newLocation: true,
      },
      {
        id: 'player_today_evening',
        kind: 'once',
        attendees: [],
        date: '2026-12-17',
        time: 'evening',
        title: 'Evening walk',
        detail: 'Wrong slot.',
        summary: '',
      },
    ],
    relationships: {
      maya_chen: {
        [PROTAGONIST_RELATIONSHIP_ID]: {
          status: 'Friend',
          summary: 'Trusts Wren in {{city}}.',
          details: 'Trusts Wren in {{city}}. Keeps the back door unlocked for her.',
        },
        theo_park: {
          status: 'Friend',
          summary: 'They trade shifts in {{city}}.',
          details: 'They trade shifts in {{city}}. He covers for her on Fridays.',
        },
      },
      theo_park: {
        [PROTAGONIST_RELATIONSHIP_ID]: {
          status: 'Acquaintance',
          summary: 'Knows Wren by name in {{city}}.',
          details: 'Knows Wren by name in {{city}}. Waves from the bike rack.',
        },
        maya_chen: {
          status: 'Rival',
          summary: 'Argues with Maya about {{city}} parking.',
          details: 'Argues with Maya about {{city}} parking. It is mostly banter.',
        },
      },
    },
    stats: { fitness: 20, appearance: 15, smarts: 15, charm: 15 },
    skills: ['Lockpicking'],
    startDate: '2026-12-17',
    openingMessages: ['You wake in {{city}}.'],
    protagonist: {
      ...base.protagonist,
      name: 'Wren',
      age: 27,
      pronouns: 'she/her',
      bio: 'New in town.',
      appearance: 'Tall, dark coat.',
      accentColor: '#1b3d1a',
    },
    apartment: {
      ...base.apartment,
      name: 'The Blue Loft',
      rent: 950,
      summary: 'A loft above an old print shop.',
      description: 'Two rooms and a tall window onto {{city}}.',
    },
    saveTitle: 'A Lamp in the Window',
    saveTitleEdited: true,
  };
  const snapshot = buildNewGameSnapshot(draft, city, 1);
  const maya = snapshot.cast.maya_chen!;
  maya.metProtagonist = true;
  maya.gaveContactInfo = true;
  maya.affinity = 12;
  maya.attraction = 5;
  const cafe = snapshot.city.places.find((place) => place.id === 'corner_cafe')!;
  cafe.minorCharacters = [
    { id: 'minor_toni', name: 'Old Toni', summary: 'Runs the counter in {{city}}.' },
  ];
  return buildGameSave(snapshot, { id: 'save_start_prompt', now: 5000 });
}

const EXISTING_SELECTION = {
  characterIds: ['cast:maya_chen'],
  locationId: 'place:corner_cafe',
  requestNewLocation: false,
};

describe('buildSceneStartPromptPayload', () => {
  it('expands only the selected cast and selected location with full resolved context', () => {
    const save = makeSave();
    const payload = buildSceneStartPromptPayload(
      save,
      '  Meet Maya for a morning coffee.  ',
      EXISTING_SELECTION,
    );

    expect(payload.roleplayPrompt).toBe('Meet Maya for a morning coffee.');
    expect(payload.timeOfDay).toBe('morning');
    expect(payload.style.tone).toBe(tonePrompt(DEFAULT_TONE));
    expect(payload.style.pace).toBe(pacePrompt(DEFAULT_PACE));
    expect(payload.playerContext).toEqual(buildScenePlayerContext(save));

    expect(payload.presentCast).toHaveLength(1);
    const maya = payload.presentCast[0]!;
    expect(maya).toMatchObject({
      id: 'cast:maya_chen',
      name: 'Maya Chen',
      age: 27,
      bio: 'New in Lantern City and keeps late hours.',
      appearance: 'Ink on her hands and a dark apron.',
      background: {
        rootsFamily: 'Grew up outside Lantern City.',
        lifeWork: 'Runs the counter in Lantern City.',
      },
      personality: {
        voiceHumor: 'Dry, low humor about Lantern City traffic.',
      },
      demeanorByCompany: {
        strangers: 'Polite but brisk.',
      },
      romance: {
        boundaries: 'Slow to trust.',
      },
      statPreference: 'charm',
      summary: 'Keeps the café running in Lantern City.',
      metProtagonist: true,
      gaveContactInfo: true,
      affinity: 12,
      attraction: 5,
      relationshipWithPlayer: {
        status: 'Friend',
        summary: 'Trusts Wren in Lantern City.',
        details: 'Trusts Wren in Lantern City. Keeps the back door unlocked for her.',
      },
      home: {
        name: "Maya's Loft in Lantern City",
        summary: 'A small flat over a print shop.',
        description: 'Warm lamps and shelves of mugs in Lantern City.',
      },
      relationships: {
        'cast:theo_park': {
          id: 'cast:theo_park',
          name: 'Theo Park',
          status: 'Friend',
          summary: 'They trade shifts in Lantern City.',
          details: 'They trade shifts in Lantern City. He covers for her on Fridays.',
          isInScene: false,
        },
      },
      calendar: [
        {
          time: 'Morning',
          locationName: 'The Corner Café',
          title: 'Opening shift in Lantern City',
          detail: 'Unlocks the café.',
        },
        {
          time: 'Morning',
          locationName: 'New location',
          title: 'Morning errand',
          detail: 'Errand.',
        },
        {
          time: 'Afternoon',
          locationName: 'New location',
          title: 'Afternoon class',
          detail: 'Studio session.',
        },
      ],
    });
    expect(payload.presentCast.map((entry) => entry.id)).toEqual(['cast:maya_chen']);

    expect(payload.location.id).toBe('place:corner_cafe');
    expect(payload.location.name).not.toContain('{{city}}');
    expect(payload.location.summary).not.toContain('{{city}}');
    expect(payload.location.description).not.toContain('{{city}}');
    expect(payload.location.minorCharacters).toEqual([
      { id: 'minor_toni', name: 'Old Toni', summary: 'Runs the counter in Lantern City.' },
    ]);
    expect(payload.location.home).toBe(false);
    expect(payload.location.minor).toBe(false);
    expect(payload.playerContext.calendar).toHaveLength(1);
    expect(JSON.stringify(payload)).not.toContain('{{city}}');
  });

  it('filters Known Locations to public, protagonist-home and present-cast-home places', () => {
    const save = makeSave();
    save.snapshot.city.places.push({
      id: 'home_theo_park',
      name: "Theo's Garage Loft in {{city}}",
      icon: 'home',
      color: '#8a6fa6',
      summary: 'A flat above a bike shop.',
      description: 'Tools and spare parts.',
      images: [],
      minorCharacters: [],
      backdrop: 'apartment',
      discovered: false,
    });
    save.snapshot.cast.theo_park!.homeLocationId = 'home_theo_park';

    const withMaya = buildSceneStartPromptPayload(save, 'Coffee.', EXISTING_SELECTION);
    const mayaIds = withMaya.knownLocations.map((location) => location.id);
    expect(mayaIds).toContain('place:apartment');
    expect(mayaIds).toContain('place:corner_cafe');
    expect(mayaIds).toContain('place:home_maya_chen');
    expect(mayaIds).not.toContain('place:home_theo_park');

    const withBoth = buildSceneStartPromptPayload(save, 'Coffee.', {
      ...EXISTING_SELECTION,
      characterIds: ['cast:maya_chen', 'cast:theo_park'],
    });
    expect(withBoth.knownLocations.map((location) => location.id)).toContain(
      'place:home_theo_park',
    );
  });

  it('includes relationships toward present and absent cast and marks who is in the scene', () => {
    const save = makeSave();
    const payload = buildSceneStartPromptPayload(save, 'Coffee with both of them.', {
      characterIds: ['cast:maya_chen', 'cast:theo_park'],
      locationId: 'place:apartment',
      requestNewLocation: false,
    });
    expect(payload.presentCast.map((entry) => entry.id)).toEqual([
      'cast:maya_chen',
      'cast:theo_park',
    ]);
    const [maya, theo] = payload.presentCast;
    expect(maya!.relationships).toEqual({
      'cast:theo_park': {
        id: 'cast:theo_park',
        name: 'Theo Park',
        status: 'Friend',
        summary: 'They trade shifts in Lantern City.',
        details: 'They trade shifts in Lantern City. He covers for her on Fridays.',
        isInScene: true,
      },
    });
    expect(theo!.relationships).toEqual({
      'cast:maya_chen': {
        id: 'cast:maya_chen',
        name: 'Maya Chen',
        status: 'Rival',
        summary: 'Argues with Maya about Lantern City parking.',
        details: 'Argues with Maya about Lantern City parking. It is mostly banter.',
        isInScene: true,
      },
    });
    expect(theo!.relationshipWithPlayer).toEqual({
      status: 'Acquaintance',
      summary: 'Knows Wren by name in Lantern City.',
      details: 'Knows Wren by name in Lantern City. Waves from the bike rack.',
    });
    expect(payload.location).toMatchObject({
      id: 'place:apartment',
      home: true,
      minor: false,
    });
  });

  it('uses the generated place when requestNewLocation was true', () => {
    const save = makeSave();
    const payload = buildSceneStartPromptPayload(
      save,
      'Find a quiet late-night bar.',
      { characterIds: ['cast:theo_park'], locationId: null, requestNewLocation: true },
      {
        newPlace: {
          name: 'The {{city}} Ember Room',
          backdrop: 'bar',
          icon: 'drink',
          color: '#b76e4a',
          summary: 'A low-lit room above {{city}}.',
          description: 'Warm lamps over {{city}}.',
        },
      },
    );
    expect(payload.location).toEqual({
      id: null,
      name: 'The Lantern City Ember Room',
      backdrop: 'bar',
      icon: 'drink',
      color: '#b76e4a',
      summary: 'A low-lit room above Lantern City.',
      description: 'Warm lamps over Lantern City.',
      minorCharacters: [],
      home: false,
      minor: true,
    });
    expect(payload.presentCast.map((entry) => entry.id)).toEqual(['cast:theo_park']);
  });

  it('rejects missing or unknown selected context', () => {
    const save = makeSave();
    expect(() =>
      buildSceneStartPromptPayload(save, 'Find a new place.', {
        characterIds: [],
        locationId: null,
        requestNewLocation: true,
      }),
    ).toThrow(SceneStartPromptError);
    expect(() =>
      buildSceneStartPromptPayload(save, 'Find a new place.', {
        characterIds: [],
        locationId: null,
        requestNewLocation: true,
      }),
    ).toThrow(/generated new place is required/);
    expect(() =>
      buildSceneStartPromptPayload(save, 'Visit a ghost.', {
        characterIds: [],
        locationId: 'place:ghost',
        requestNewLocation: false,
      }),
    ).toThrow(/Unknown selected location id "place:ghost"/);
    expect(() =>
      buildSceneStartPromptPayload(save, 'Meet a ghost.', {
        characterIds: ['cast:ghost'],
        locationId: 'place:apartment',
        requestNewLocation: false,
      }),
    ).toThrow(/Unknown selected cast id "cast:ghost"/);
    expect(() =>
      buildSceneStartPromptPayload(save, 'No location.', {
        characterIds: [],
        locationId: null,
        requestNewLocation: false,
      }),
    ).toThrow(/catalogue locationId is required/);
  });
});

describe('buildSceneStartPrompt', () => {
  it('assembles system and user messages with character markup instead of JSON cast', () => {
    const prompt = buildSceneStartPrompt(makeSave(), 'Meet Maya for coffee.', EXISTING_SELECTION, {
      suggestedReplies: true,
      nsfw: false,
    });

    expect(prompt.messages).toEqual([
      { role: 'system', content: prompt.systemPrompt },
      { role: 'user', content: prompt.userPrompt },
    ]);
    expect(prompt.systemPrompt).toContain(PROMPTS.sceneStart.choicesOn);
    expect(prompt.systemPrompt).not.toContain(PROMPTS.sceneStart.choicesOff);
    expect(prompt.systemPrompt).toContain(PROMPTS.sceneStart.contentRules.pg13);
    expect(prompt.systemPrompt).not.toContain(PROMPTS.sceneStart.contentRules.mature);
    expect(prompt.systemPrompt).toContain('## City & Style');
    expect(prompt.systemPrompt).toContain('## Protagonist');
    expect(prompt.systemPrompt).toContain('## Current Location');
    expect(prompt.systemPrompt).toContain('## Present Cast');
    expect(prompt.systemPrompt).toContain('## Scene Time');
    expect(prompt.systemPrompt).toContain('## Player Action');
    expect(prompt.systemPrompt).toContain('"messages"');
    expect(prompt.systemPrompt).toContain('mood');
    expect(prompt.systemPrompt).not.toMatch(/<<[a-zA-Z0-9_]+>>/);
    expect(prompt.userPrompt).not.toContain('{{city}}');
    expect(prompt.userPrompt).not.toContain('{{');

    expect(prompt.cityStyleMarkup).toContain('## City & Style');
    expect(prompt.cityStyleMarkup).toContain('**Premise:**');
    expect(prompt.cityStyleMarkup).toContain('**Style guide:**');
    expect(prompt.cityStyleMarkup).not.toContain('Opening instructions');
    expect(prompt.cityStyleMarkup).toContain(`**Tone:** ${tonePrompt(DEFAULT_TONE)}`);
    expect(prompt.cityStyleMarkup).toContain(`**Pace:** ${pacePrompt(DEFAULT_PACE)}`);
    expect(prompt.sceneTimeMarkup).toBe('## Scene Time\n\nThursday 17 December 2026 · morning');
    expect(prompt.playerActionMarkup).toBe('## Player Action\n\nMeet Maya for coffee.');
    expect(prompt.userPrompt).toBe(
      [
        prompt.cityStyleMarkup,
        prompt.protagonistMarkup,
        prompt.locationMarkup,
        prompt.knownLocationsMarkup,
        `## Present Cast\n\n${prompt.presentCastMarkup}`,
        prompt.sceneTimeMarkup,
        prompt.playerActionMarkup,
      ].join('\n\n'),
    );
    expect(prompt.protagonistMarkup).toContain('## Protagonist');
    expect(prompt.protagonistMarkup).toContain('### Wren (27, she/her)');
    expect(prompt.protagonistMarkup).toContain('* **Appearance:** Tall, dark coat.');
    expect(prompt.protagonistMarkup).toContain('* **Bio:** New in town.');
    expect(prompt.protagonistMarkup).toContain('#### Stats (silent context only)');
    expect(prompt.protagonistMarkup).toContain('* **Fitness:** Average');
    expect(prompt.protagonistMarkup).toContain('* **Appearance:** Average');
    expect(prompt.protagonistMarkup).toContain('* **Smarts:** Average');
    expect(prompt.protagonistMarkup).toContain('* **Charm:** Average');
    expect(prompt.protagonistMarkup).toContain('* **Lockpicking:** Beginner');
    expect(prompt.protagonistMarkup).toContain('* **Cash on hand:** $5000');
    expect(prompt.protagonistMarkup).toContain(
      '* **Home:** The Blue Loft — A loft above an old print shop.',
    );
    expect(prompt.protagonistMarkup).toContain("* **Today's Schedule:**");
    expect(prompt.protagonistMarkup).toContain(
      '  * **Morning – New location:** Morning walk in Lantern City — Down the block.',
    );
    expect(prompt.protagonistMarkup).not.toContain('*(silent');
    expect(prompt.protagonistMarkup).not.toContain('[Map 0');
    expect(prompt.protagonistMarkup).not.toContain('{{');
    expect(prompt.locationMarkup).toContain('## Current Location');
    expect(prompt.locationMarkup).toContain('<!-- id: place:corner_cafe -->');
    expect(prompt.locationMarkup).toContain('### The Corner Caf');
    expect(prompt.locationMarkup).toContain('#### Recurring Background Regulars');
    expect(prompt.locationMarkup).toContain('* **Old Toni:** Runs the counter in Lantern City.');
    expect(prompt.locationMarkup).not.toContain('[Omit');
    expect(prompt.locationMarkup).not.toContain('Ambient scenery');
    expect(prompt.presentCastMarkup).toContain('<!-- id: cast:maya_chen -->');
    expect(prompt.presentCastMarkup).toContain('## Character: Maya Chen (27, she/her');
    expect(prompt.presentCastMarkup).toContain('### Appearance & Style');
    expect(prompt.presentCastMarkup).toContain(
      '* **Physical:** Ink on her hands and a dark apron.',
    );
    expect(prompt.presentCastMarkup).toContain('* **Most attracted to:** Charm');
    expect(prompt.presentCastMarkup).toContain(
      '* **Toward Strangers & Acquaintances:** Polite but brisk.',
    );
    expect(prompt.presentCastMarkup).toContain(
      '* **Theo Park (Friend):** They trade shifts in Lantern City.',
    );
    expect(prompt.presentCastMarkup).toContain(
      '**Morning — The Corner Café:** Opening shift in Lantern City — Unlocks the café.',
    );
    expect(prompt.presentCastMarkup).toContain(
      '**Afternoon — New location:** Afternoon class — Studio session.',
    );
    expect(prompt.presentCastMarkup).not.toContain('Friday plans');
    expect(prompt.presentCastMarkup).not.toContain('[include for each');
    expect(prompt.presentCastMarkup).not.toContain('{{');
  });

  it('includes memories, message history and recent messages in the present-cast markup', () => {
    let save = makeSave();
    save.snapshot.cast.maya_chen!.metProtagonist = true;
    save.snapshot.cast.maya_chen!.gaveContactInfo = true;
    save.snapshot.cast.maya_chen!.memories = ['Wren stayed for a second cup in {{city}}.'];
    save = appendPhoneMessage(save, 'maya_chen', {
      id: 'msg_d1_morning',
      from: 'player',
      text: 'Old message about {{city}}.',
      day: 1,
      slot: 'morning',
      replyState: 'replied',
    });
    save = applyMessageHistory(
      save,
      'maya_chen',
      'Maya and Wren talked about meeting in {{city}}.',
      '**You:** Old message about {{city}}.',
      1,
    );
    save = appendPhoneMessage(save, 'maya_chen', {
      id: 'msg_d1_morning_2',
      from: 'player',
      text: 'New message about {{city}}.',
      day: 1,
      slot: 'morning',
      replyState: 'pending',
    });
    const prompt = buildSceneStartPrompt(save, 'Meet Maya.', {
      characterIds: ['cast:maya_chen'],
      locationId: 'place:apartment',
      requestNewLocation: false,
    });
    expect(prompt.presentCastMarkup).toContain('### Memories');
    expect(prompt.presentCastMarkup).toContain('- Wren stayed for a second cup in Lantern City.');
    expect(prompt.presentCastMarkup).toContain('### Message History');
    expect(prompt.presentCastMarkup).toContain(
      'Maya and Wren talked about meeting in Lantern City.',
    );
    expect(prompt.presentCastMarkup).toContain('### Recent Messages');
    expect(prompt.presentCastMarkup).toContain('**You:** New message about Lantern City.');
    expect(prompt.presentCastMarkup).not.toContain('Old message');
    expect(prompt.presentCastMarkup).not.toContain('{{city}}');
  });

  it('omits the Present Cast section for a solo scene', () => {
    const prompt = buildSceneStartPrompt(makeSave(), 'Sit quietly at home.', {
      characterIds: [],
      locationId: 'place:apartment',
      requestNewLocation: false,
    });
    expect(prompt.presentCastMarkup).toBe('');
    expect(prompt.userPrompt).toBe(
      [
        prompt.cityStyleMarkup,
        prompt.protagonistMarkup,
        prompt.locationMarkup,
        prompt.knownLocationsMarkup,
        prompt.sceneTimeMarkup,
        prompt.playerActionMarkup,
      ].join('\n\n'),
    );
    expect(prompt.protagonistMarkup).toContain('## Protagonist');
    expect(prompt.protagonistMarkup).not.toContain('**Home:**');
    expect(prompt.userPrompt).toContain('## Current Location');
    expect(prompt.playerActionMarkup).toBe('## Player Action\n\nSit quietly at home.');
    expect(prompt.locationMarkup).toContain('## Current Location');
    expect(prompt.locationMarkup).toContain('<!-- id: place:apartment -->');
    expect(prompt.locationMarkup).toContain('### The Blue Loft');
    expect(prompt.locationMarkup).toContain('Two rooms and a tall window onto Lantern City.');
    expect(prompt.locationMarkup).not.toContain('#### Recurring Background Regulars');
    expect(prompt.userPrompt).not.toContain('## Present Cast');
  });

  it('renders a newly generated location with id new and no background regulars', () => {
    const prompt = buildSceneStartPrompt(
      makeSave(),
      'Find a quiet late-night bar.',
      { characterIds: [], locationId: null, requestNewLocation: true },
      {
        newPlace: {
          name: 'The {{city}} Ember Room',
          backdrop: 'bar',
          icon: 'drink',
          color: '#b76e4a',
          summary: 'A low-lit room above {{city}}.',
          description: 'Warm lamps over {{city}}.',
        },
      },
    );
    expect(prompt.locationMarkup).toBe(
      [
        '## Current Location',
        '',
        '<!-- id: new -->',
        '### The Lantern City Ember Room',
        'Warm lamps over Lantern City.',
      ].join('\n'),
    );
    expect(prompt.locationMarkup).not.toContain('Recurring Background Regulars');
    expect(prompt.userPrompt).toBe(
      [
        prompt.cityStyleMarkup,
        prompt.protagonistMarkup,
        prompt.locationMarkup,
        prompt.knownLocationsMarkup,
        prompt.sceneTimeMarkup,
        prompt.playerActionMarkup,
      ].join('\n\n'),
    );
    expect(prompt.protagonistMarkup).toContain('* **Home:** The Blue Loft');
    expect(prompt.playerActionMarkup).toBe('## Player Action\n\nFind a quiet late-night bar.');
  });

  it('switches to no choices and the mature content rule from settings', () => {
    const prompt = buildSceneStartPrompt(makeSave(), 'Meet Maya for coffee.', EXISTING_SELECTION, {
      suggestedReplies: false,
      nsfw: true,
    });
    expect(prompt.systemPrompt).toContain(PROMPTS.sceneStart.choicesOff);
    expect(prompt.systemPrompt).not.toContain(PROMPTS.sceneStart.choicesOn);
    expect(prompt.systemPrompt).toContain(PROMPTS.sceneStart.contentRules.mature);
    expect(prompt.systemPrompt).not.toContain(PROMPTS.sceneStart.contentRules.pg13);
  });
});
