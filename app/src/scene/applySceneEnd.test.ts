import { describe, expect, it } from 'vitest';
import { createDefaultCity } from '@/city/city';
import { buildGameSave, type GameSave } from '@/repositories/saveRepo';
import { buildNewGameSnapshot, createSetupDraft, type SetupDraft } from '@/wizard/setup';
import { advanceSaveClock, applySceneEnd } from './applySceneEnd';
import { createActiveScene } from './activeScene';
import type { SceneEndResponse } from './endScene';
import { buildSceneStartPrompt } from './startScene';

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
  const draft: SetupDraft = {
    ...base,
    characters: {
      ...base.characters,
      maya_chen: { ...base.characters.maya_chen!, name: 'Maya Chen' },
      theo_park: { ...base.characters.theo_park!, name: 'Theo Park' },
    },
    characterSummaries: { maya_chen: 'Runs the counter.' },
    meters: {
      maya_chen: { affinity: 98, attraction: -98 },
      theo_park: { affinity: 0, attraction: 0 },
    },
    stats: { fitness: 99, appearance: 10, smarts: 15, charm: 20 },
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
    protagonistCalendar: [
      {
        id: 'ce_once_d2_morning',
        kind: 'once',
        attendees: [],
        date: '2026-12-18',
        time: 'morning',
        title: 'Meet the landlord',
        detail: 'Hand over the deposit.',
        summary: '',
      },
      {
        id: 'ce_recurring_monday_evening',
        kind: 'recurring',
        attendees: [],
        weekday: 'monday',
        time: 'evening',
        title: 'Evening class',
        detail: '',
      },
    ],
    saveTitle: 'A Lamp in the Window',
    saveTitleEdited: true,
  };
  const snapshot = buildNewGameSnapshot(draft, city, 1);
  snapshot.protagonist.skills[0]!.progress = 3;
  snapshot.cast.maya_chen!.memories = ['She remembered Wren from the counter.'];
  const café = snapshot.city.places.find((place) => place.id === 'corner_cafe')!;
  café.minorCharacters = [{ id: 'mc_eli', name: 'Eli', summary: 'Always reads by the window.' }];
  const save = buildGameSave(snapshot, { id: 'save_apply_end', now: 5000 });
  save.clock = { day: 1, slot: 'evening' };
  save.storyFacts = ['The café closes early on Sundays.'];
  return save;
}

function makeScene(save: GameSave) {
  const prompt = buildSceneStartPrompt(
    save,
    'Meet Maya at the café.',
    {
      characterIds: ['cast:maya_chen', 'cast:theo_park'],
      locationId: 'place:corner_cafe',
      requestNewLocation: false,
    },
    { suggestedReplies: true, nsfw: false },
  );
  return createActiveScene(
    prompt,
    {
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen', 'cast:theo_park'],
          location: 'place:corner_cafe',
          newLocation: null,
          message: 'The cafe is warm.',
        },
        {
          speaker: 'cast:maya_chen',
          mood: 'warm',
          visible: ['cast:maya_chen', 'cast:theo_park'],
          location: 'place:corner_cafe',
          newLocation: null,
          message: 'You came.',
        },
        {
          speaker: 'cast:theo_park',
          mood: 'neutral',
          visible: ['cast:maya_chen', 'cast:theo_park'],
          location: 'place:corner_cafe',
          newLocation: null,
          message: 'Hey.',
        },
      ],
      choices: ['Sit down.', 'Order coffee.', 'Leave.'],
    },
    '#1b3d1a',
  );
}

const SUMMARY: SceneEndResponse = {
  recap: 'You met Maya and Theo at the café in {{city}} and stayed for coffee.',
  timeAdvance: 2,
  statGrowth: { fitness: 3, appearance: 0, smarts: 2, charm: 1 },
  moneyChange: -1200,
  newSkills: ['Tea brewing', 'Lockpicking'],
  skillImprovements: ['Lockpicking', 'Unknown skill'],
  castChanges: [
    {
      id: 'cast:maya_chen',
      affinity: 5,
      attraction: -4,
      memory: 'Wren stayed for a second cup.',
      contactExchange: true,
      protagonistRelationship: {
        status: 'Friend',
        summary: 'She enjoyed the afternoon.',
        details: 'They talked for an hour at the café.',
      },
      summary: 'Runs the counter and made tea with Wren.',
    },
  ],
  relationshipChanges: [
    {
      from: 'cast:maya_chen',
      to: 'protagonist',
      status: 'Lover',
      summary: 'Something sparked.',
      details: 'They stayed close after the café emptied.',
    },
    {
      from: 'cast:maya_chen',
      to: 'cast:theo_park',
      status: 'Rival',
      summary: 'They bicker over the counter.',
      details: 'Old friction came back during the visit.',
    },
  ],
  storyFact: 'Maya keeps a spare key behind the till.',
  calendarChanges: [
    {
      op: 'add',
      id: null,
      kind: 'once',
      attendees: [],
      date: '2026-12-19',
      weekday: null,
      time: 'evening',
      title: 'Dinner with Maya',
      detail: 'Meet at the café after closing.',
      summary: null,
      locationId: 'corner_cafe',
      newLocation: false,
    },
    {
      op: 'add',
      id: null,
      kind: 'recurring',
      attendees: [],
      date: null,
      weekday: 'friday',
      time: 'afternoon',
      title: 'Friday coffee',
      detail: '',
      summary: null,
      locationId: null,
      newLocation: true,
    },
    {
      op: 'update',
      id: 'ce_once_d2_morning',
      kind: 'once',
      attendees: [],
      date: '2026-12-20',
      weekday: null,
      time: 'afternoon',
      title: 'Meet the landlord',
      detail: 'Bring the signed lease.',
      summary: 'Rescheduled after the café visit.',
      locationId: 'apartment',
      newLocation: false,
    },
    {
      op: 'cancel',
      id: 'ce_recurring_monday_evening',
      kind: null,
      date: null,
      weekday: null,
      time: null,
      title: '',
      detail: '',
      summary: null,
      attendees: [],
      locationId: null,
      newLocation: false,
    },
  ],
  placeUpdates: [
    {
      locationId: 'place:corner_cafe',
      description: 'A corner cafe with new plants by the window.',
      minorCharacters: [{ name: 'Nora', summary: 'A new regular who draws at the counter.' }],
    },
    {
      locationId: 'place:apartment',
      description: 'A conflicting home description that should be ignored.',
      minorCharacters: [{ name: 'Ghost', summary: 'Should not be appended.' }],
    },
  ],
  homeUpdate: 'A tidier loft with two clean cups by the window.',
};

describe('applySceneEnd', () => {
  it('advances the clock by whole slots and wraps days', () => {
    expect(advanceSaveClock({ day: 1, slot: 'evening' }, 2)).toEqual({
      day: 2,
      slot: 'afternoon',
    });
    // Zero (or negative) still advances by the minimum of one slot.
    expect(advanceSaveClock({ day: 1, slot: 'morning' }, 0)).toEqual({
      day: 1,
      slot: 'afternoon',
    });
    expect(advanceSaveClock({ day: 2, slot: 'evening' }, 3)).toEqual({
      day: 3,
      slot: 'evening',
    });
  });

  it('applies every effect class without mutating the input save', () => {
    const save = makeSave();
    const scene = makeScene(save);
    const before = JSON.stringify(save);

    const next = applySceneEnd(save, scene, SUMMARY);
    expect(JSON.stringify(save)).toBe(before);

    expect(next.clock).toEqual({ day: 2, slot: 'afternoon' });
    expect(next.cash).toBe(3800);
    expect(next.lastSceneRecap).toBe(SUMMARY.recap);
    expect(next.snapshot.protagonist.stats).toEqual({
      fitness: 100,
      appearance: 10,
      smarts: 17,
      charm: 21,
    });

    // Lockpicking was already known: newSkills skips it, improvement advances it once.
    const skills = next.snapshot.protagonist.skills;
    expect(skills.map((skill) => [skill.name, skill.progress])).toEqual([
      ['Lockpicking', 4],
      ['Tea brewing', 1],
    ]);

    const maya = next.snapshot.cast.maya_chen!;
    expect(maya.metProtagonist).toBe(true);
    expect(next.snapshot.cast.theo_park!.metProtagonist).toBe(true);
    expect(maya.affinity).toBe(100);
    expect(maya.attraction).toBe(-100);
    expect(maya.gaveContactInfo).toBe(true);
    expect(maya.memories).toEqual([
      'She remembered Wren from the counter.',
      'Wren stayed for a second cup.',
    ]);
    expect(maya.summary).toBe('Runs the counter and made tea with Wren.');
    expect(maya.protagonistRelationship).toEqual({
      status: 'Lover',
      summary: 'Something sparked.',
      details: 'They stayed close after the café emptied.',
    });
    expect(maya.relationships.theo_park).toEqual({
      status: 'Rival',
      summary: 'They bicker over the counter.',
      details: 'Old friction came back during the visit.',
    });
    // Theo was present so he is met, but his meters/relationships were not changed.
    expect(next.snapshot.cast.theo_park!.affinity).toBe(0);
    expect(next.storyFacts).toEqual([
      'The café closes early on Sundays.',
      'Maya keeps a spare key behind the till.',
    ]);

    const calendar = next.snapshot.protagonist.calendar;
    expect(calendar.some((entry) => entry.id === 'ce_recurring_monday_evening')).toBe(false);
    expect(calendar.find((entry) => entry.id === 'ce_once_d2_morning')).toMatchObject({
      kind: 'once',
      attendees: [],
      date: '2026-12-20',
      time: 'afternoon',
      title: 'Meet the landlord',
      detail: 'Bring the signed lease.',
      summary: 'Rescheduled after the café visit.',
      locationId: 'apartment',
      newLocation: false,
    });
    expect(calendar.find((entry) => entry.title === 'Dinner with Maya')).toMatchObject({
      kind: 'once',
      attendees: [],
      date: '2026-12-19',
      time: 'evening',
      detail: 'Meet at the café after closing.',
      locationId: 'corner_cafe',
      newLocation: false,
    });
    expect(calendar.find((entry) => entry.title === 'Friday coffee')).toMatchObject({
      kind: 'recurring',
      attendees: [],
      weekday: 'friday',
      time: 'afternoon',
      locationId: null,
      newLocation: true,
    });

    const café = next.snapshot.city.places.find((place) => place.id === 'corner_cafe')!;
    expect(café.discovered).toBe(true);
    expect(café.description).toBe('A corner cafe with new plants by the window.');
    expect(café.minorCharacters.map((minor) => minor.name)).toEqual(['Eli', 'Nora']);
    expect(new Set(café.minorCharacters.map((minor) => minor.id)).size).toBe(2);
    expect(next.snapshot.apartment.description).toBe(
      'A tidier loft with two clean cups by the window.',
    );
    expect(next.snapshot.city.places.find((place) => place.home)!.description).toBe(
      'A tidier loft with two clean cups by the window.',
    );
    expect(
      next.snapshot.city.places.find((place) => place.home)!.minorCharacters.map((m) => m.name),
    ).not.toContain('Ghost');
  });

  it('caps skill progress, ignores unknown/absent cast changes and keeps existing facts unique', () => {
    const save = makeSave();
    save.snapshot.protagonist.skills[0]!.progress = 10;
    const scene = makeScene(save);
    const response: SceneEndResponse = {
      ...SUMMARY,
      statGrowth: { fitness: 0, appearance: 0, smarts: 0, charm: 0 },
      moneyChange: 0,
      newSkills: [],
      skillImprovements: ['Lockpicking'],
      castChanges: [
        {
          id: 'cast:theo_park',
          affinity: 2,
          attraction: 2,
          memory: null,
          contactExchange: false,
          protagonistRelationship: null,
          summary: null,
        },
      ],
      relationshipChanges: [],
      storyFact: 'The café closes early on Sundays.',
      calendarChanges: [],
      placeUpdates: [],
      homeUpdate: null,
    };
    const next = applySceneEnd(save, scene, response);
    expect(next.snapshot.protagonist.skills[0]!.progress).toBe(10);
    expect(next.snapshot.cast.theo_park!.affinity).toBe(2);
    expect(next.storyFacts).toEqual(['The café closes early on Sundays.']);
  });
});
