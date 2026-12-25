import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createDefaultCity } from '@/city/city';
import { buildGameSave } from '@/repositories/saveRepo';
import { createActiveScene } from '@/scene/activeScene';
import type { SceneEndResponse } from '@/scene/endScene';
import { buildSceneStartPrompt } from '@/scene/startScene';
import { buildNewGameSnapshot, createSetupDraft } from '@/wizard/setup';
import { SceneEndReview, normalizeSceneEndReview } from './SceneEndReview';

function makeFixture() {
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
  const draft = {
    ...base,
    characters: {
      ...base.characters,
      maya_chen: { ...base.characters.maya_chen!, name: 'Maya Chen' },
      theo_park: { ...base.characters.theo_park!, name: 'Theo Park' },
    },
    startDate: '2026-12-17',
    openingMessages: ['You wake in {{city}}.'],
    protagonist: { ...base.protagonist, name: 'Wren' },
    apartment: {
      ...base.apartment,
      name: 'The Blue Loft',
      rent: 950,
      summary: 'A loft above an old print shop.',
      description: 'Two rooms and a tall window.',
    },
  };
  const snapshot = buildNewGameSnapshot(draft, city, 1);
  const save = buildGameSave(snapshot, { id: 'save_review', now: 5000 });
  const prompt = buildSceneStartPrompt(
    save,
    'Chat with Maya and Theo.',
    {
      characterIds: ['cast:maya_chen', 'cast:theo_park'],
      locationId: 'place:granite_and_pour',
      requestNewLocation: false,
    },
    { suggestedReplies: true, nsfw: false },
  );
  const scene = createActiveScene(
    prompt,
    {
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen', 'cast:theo_park'],
          location: 'place:granite_and_pour',
          newLocation: null,
          message: 'The cafe is warm.',
        },
        {
          speaker: 'cast:maya_chen',
          mood: 'warm',
          visible: ['cast:maya_chen', 'cast:theo_park'],
          location: 'place:granite_and_pour',
          newLocation: null,
          message: 'Hi.',
        },
        {
          speaker: 'cast:theo_park',
          mood: 'neutral',
          visible: ['cast:maya_chen', 'cast:theo_park'],
          location: 'place:granite_and_pour',
          newLocation: null,
          message: 'Hey.',
        },
      ],
      choices: ['Sit.', 'Order.', 'Leave.'],
    },
    '#e0a066',
  );
  const summary: SceneEndResponse = {
    recap: 'You chatted with Maya and Theo.',
    timeAdvance: 2,
    statGrowth: { fitness: 1, appearance: 0, smarts: 1, charm: 0 },
    moneyChange: -5,
    newSkills: ['Tea brewing'],
    skillImprovements: [],
    castChanges: [
      {
        id: 'cast:maya_chen',
        affinity: 2,
        attraction: 0,
        memory: 'Wren stayed for tea.',
        contactExchange: false,
        protagonistRelationship: null,
        summary: 'Maya enjoyed the chat.',
      },
    ],
    relationshipChanges: [],
    storyFact: 'Maya likes oolong.',
    calendarChanges: [
      {
        op: 'add',
        id: null,
        kind: 'once',
        date: '2026-12-18',
        time: 'afternoon',
        title: 'Tea with Maya',
        detail: 'At the counter.',
        summary: null,
        attendees: ['theo_park'],
        locationId: null,
        newLocation: true,
      },
    ],
    placeUpdates: [
      {
        locationId: 'place:granite_and_pour',
        description: 'The cafe smells like fresh bread.',
        minorCharacters: [{ name: 'Eli', summary: 'Reads by the window.' }],
      },
    ],
    homeUpdate: 'A warm lamp by the bed.',
  };
  return { save, scene, summary };
}

describe('SceneEndReview', () => {
  it('lets every part of the summary be edited before applying', () => {
    const { save, scene, summary } = makeFixture();
    const onApply = vi.fn();
    const onBack = vi.fn();
    render(
      <SceneEndReview
        summary={summary}
        scene={scene}
        save={save}
        onApply={onApply}
        onBack={onBack}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: 'Scene summary review' });
    expect(dialog).toHaveTextContent('Nothing is saved until you apply the changes.');

    fireEvent.change(within(dialog).getByLabelText('Recap'), {
      target: { value: '  A quiet tea with Maya.  ' },
    });
    fireEvent.change(within(dialog).getByLabelText('Time advance (slots, 1-21)'), {
      target: { value: '4' },
    });
    fireEvent.change(within(dialog).getByLabelText('Money change'), {
      target: { value: '-12' },
    });
    fireEvent.change(within(dialog).getByLabelText('Fitness (0-3)'), {
      target: { value: '3' },
    });
    fireEvent.change(within(dialog).getByLabelText('New skill 1'), {
      target: { value: 'Tea ceremony' },
    });
    fireEvent.change(within(dialog).getByLabelText('Affinity shift'), {
      target: { value: '5' },
    });
    fireEvent.change(within(dialog).getByLabelText('Attraction shift'), {
      target: { value: '1' },
    });
    fireEvent.click(within(dialog).getByLabelText('Exchanged contact info'));
    fireEvent.change(within(dialog).getByLabelText('Memory'), {
      target: { value: 'Wren made the perfect cup.' },
    });
    fireEvent.change(within(dialog).getByLabelText('Cast summary'), {
      target: { value: 'Maya wants a second tea date.' },
    });
    fireEvent.change(within(dialog).getByLabelText('Story fact'), {
      target: { value: 'Maya prefers oolong tea.' },
    });
    fireEvent.change(within(dialog).getByLabelText('Title'), {
      target: { value: 'Oolong with Maya' },
    });
    fireEvent.change(within(dialog).getByLabelText('Date'), {
      target: { value: '2026-12-19' },
    });
    fireEvent.click(within(dialog).getByLabelText('Wren'));
    fireEvent.change(within(dialog).getByLabelText('Place update 1 description'), {
      target: { value: 'The cafe smells like fresh pastries.' },
    });
    fireEvent.change(within(dialog).getByLabelText('Place update 1 background regular 1 name'), {
      target: { value: 'Eli Stone' },
    });
    fireEvent.change(within(dialog).getByLabelText('Place update 1 background regular 1 summary'), {
      target: { value: 'Always grades papers by the window.' },
    });
    fireEvent.change(within(dialog).getByLabelText('Home update'), {
      target: { value: 'A warm lamp and a new rug.' },
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply changes' }));
    expect(onApply).toHaveBeenCalledTimes(1);
    const applied = onApply.mock.calls[0]![0] as SceneEndResponse;
    expect(applied).toMatchObject({
      recap: 'A quiet tea with Maya.',
      timeAdvance: 4,
      statGrowth: { fitness: 3, appearance: 0, smarts: 1, charm: 0 },
      moneyChange: -12,
      newSkills: ['Tea ceremony'],
      storyFact: 'Maya prefers oolong tea.',
      placeUpdates: [
        {
          locationId: 'place:granite_and_pour',
          description: 'The cafe smells like fresh pastries.',
          minorCharacters: [{ name: 'Eli Stone', summary: 'Always grades papers by the window.' }],
        },
      ],
      homeUpdate: 'A warm lamp and a new rug.',
    });
    expect(applied.castChanges[0]).toMatchObject({
      id: 'cast:maya_chen',
      affinity: 5,
      attraction: 1,
      contactExchange: true,
      memory: 'Wren made the perfect cup.',
      summary: 'Maya wants a second tea date.',
    });
    expect(applied.calendarChanges[0]).toMatchObject({
      op: 'add',
      kind: 'once',
      date: '2026-12-19',
      title: 'Oolong with Maya',
      attendees: ['theo_park', 'protagonist'],
      newLocation: true,
    });
    expect(onBack).not.toHaveBeenCalled();
  });

  it('adds and removes report entries and rejects invalid required fields', () => {
    const { save, scene, summary } = makeFixture();
    const onApply = vi.fn();
    render(
      <SceneEndReview
        summary={{ ...summary, placeUpdates: [], homeUpdate: null }}
        scene={scene}
        save={save}
        onApply={onApply}
        onBack={() => undefined}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: 'Scene summary review' });
    expect(dialog).toHaveTextContent('No place updates.');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Add place update' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add regular' }));
    fireEvent.change(within(dialog).getByLabelText('Place update 1 background regular 1 name'), {
      target: { value: 'Nora' },
    });
    fireEvent.change(within(dialog).getByLabelText('Place update 1 background regular 1 summary'), {
      target: { value: 'Runs the book stall.' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add calendar change' }));
    // The added calendar change has no title/date yet, so applying is blocked.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply changes' }));
    expect(onApply).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Every calendar entry needs a title.',
    );

    // Remove the blank calendar entry and the added place update, then apply.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove calendar change 2' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove place update 1' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply changes' }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect((onApply.mock.calls[0]![0] as SceneEndResponse).placeUpdates).toEqual([]);
  });

  it('normalizes invalid numbers and drops unknown entries', () => {
    const { save, scene, summary } = makeFixture();
    const result = normalizeSceneEndReview(
      {
        ...summary,
        recap: '   ',
        timeAdvance: 999,
        moneyChange: 50000,
        statGrowth: { fitness: 99, appearance: -5, smarts: 2, charm: 1 },
        castChanges: [
          ...summary.castChanges,
          { ...summary.castChanges[0]!, id: 'cast:not_present' },
        ],
        calendarChanges: [
          {
            ...summary.calendarChanges[0]!,
            attendees: ['not_present', 'theo_park'],
            newLocation: false,
            locationId: 'missing_place',
          },
        ],
      },
      { scene, save },
    );
    expect(result).toEqual({ error: 'Recap is required.' });

    const normalized = normalizeSceneEndReview(
      {
        ...summary,
        timeAdvance: 999,
        moneyChange: 50000,
        statGrowth: { fitness: 99, appearance: -5, smarts: 2, charm: 1 },
        castChanges: [
          ...summary.castChanges,
          { ...summary.castChanges[0]!, id: 'cast:not_present' },
        ],
        calendarChanges: [
          {
            ...summary.calendarChanges[0]!,
            attendees: ['not_present', 'theo_park'],
            newLocation: false,
            locationId: 'missing_place',
          },
        ],
      },
      { scene, save },
    );
    if ('error' in normalized) throw new Error(normalized.error);
    expect(normalized.summary.timeAdvance).toBe(21);
    expect(normalized.summary.moneyChange).toBe(10000);
    expect(normalized.summary.statGrowth).toEqual({
      fitness: 3,
      appearance: 0,
      smarts: 2,
      charm: 1,
    });
    expect(normalized.summary.castChanges).toHaveLength(1);
    expect(normalized.summary.calendarChanges[0]).toMatchObject({
      attendees: ['theo_park'],
      locationId: null,
      newLocation: true,
    });
  });
});
