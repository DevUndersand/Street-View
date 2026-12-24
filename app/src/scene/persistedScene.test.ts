import { describe, expect, it } from 'vitest';
import { createDefaultCity } from '@/city/city';
import { createEmptyBible } from '@/characters/bible';
import { buildGameSave } from '@/repositories/saveRepo';
import { buildNewGameSnapshot, createSetupDraft } from '@/wizard/setup';
import { createActiveScene } from './activeScene';
import {
  createPersistedActiveSceneState,
  normalizePersistedActiveSceneState,
} from './persistedScene';
import { buildSceneStartPrompt } from './startScene';
import type { SceneStartResponse } from './startSceneResponse';

function makeScene() {
  const city = createDefaultCity(1);
  const base = createSetupDraft(
    city,
    ['maya_chen'],
    1,
    {},
    {
      placeIds: city.places.map((place) => place.id),
      characterIds: ['maya_chen'],
    },
  );
  const draft = {
    ...base,
    characters: {
      ...base.characters,
      maya_chen: { ...base.characters.maya_chen!, name: 'Maya Chen' },
    },
    startDate: '2026-12-17',
    protagonist: { ...base.protagonist, name: 'Wren' },
  };
  const snapshot = buildNewGameSnapshot(draft, city, 1);
  const save = buildGameSave(snapshot, { id: 'save_persisted_scene', now: 5000 });
  const prompt = buildSceneStartPrompt(
    save,
    'Chat with Maya.',
    {
      characterIds: ['cast:maya_chen'],
      locationId: 'place:granite_and_pour',
      requestNewLocation: false,
    },
    { suggestedReplies: true, nsfw: false },
  );
  const response: SceneStartResponse = {
    messages: [
      {
        speaker: 'narrator',
        mood: null,
        visible: [],
        location: 'place:granite_and_pour',
        newLocation: null,
        message: 'The cafe is warm.',
      },
      {
        speaker: 'cast:maya_chen',
        mood: 'warm',
        visible: ['cast:maya_chen'],
        location: 'place:granite_and_pour',
        newLocation: null,
        message: 'Hi.',
      },
      {
        speaker: 'narrator',
        mood: null,
        visible: ['cast:maya_chen'],
        location: 'place:granite_and_pour',
        newLocation: null,
        message: 'She smiles.',
      },
    ],
    choices: ['Sit.', 'Order.', 'Leave.'],
  };
  return createActiveScene(prompt, response, '#e0a066');
}

describe('persisted active scene state', () => {
  it('round-trips an in-progress scene with its message index through JSON', () => {
    const scene = makeScene();
    const state = createPersistedActiveSceneState(scene, 1);
    const restored = normalizePersistedActiveSceneState(JSON.parse(JSON.stringify(state)));
    expect(restored).not.toBeNull();
    expect(restored).toEqual(state);
    expect(restored!.messageIndex).toBe(1);
    expect(restored!.scene.messages.map((message) => message.message)).toEqual([
      'The cafe is warm.',
      'Hi.',
      'She smiles.',
    ]);
    expect(restored!.scene.presentCast.map((cast) => cast.id)).toEqual(['cast:maya_chen']);
  });

  it('clamps the message index into the saved scene range', () => {
    const scene = makeScene();
    expect(createPersistedActiveSceneState(scene, 99).messageIndex).toBe(2);
    expect(createPersistedActiveSceneState(scene, -4).messageIndex).toBe(0);

    const state = createPersistedActiveSceneState(scene, 1);
    expect(normalizePersistedActiveSceneState({ ...state, messageIndex: 99 })?.messageIndex).toBe(
      2,
    );
    expect(normalizePersistedActiveSceneState({ ...state, messageIndex: -3 })?.messageIndex).toBe(
      0,
    );
  });

  it('rejects malformed persisted scene state', () => {
    const scene = makeScene();
    const state = createPersistedActiveSceneState(scene, 1);
    expect(normalizePersistedActiveSceneState(undefined)).toBeNull();
    expect(normalizePersistedActiveSceneState({})).toBeNull();
    expect(normalizePersistedActiveSceneState({ ...state, messageIndex: 'one' })).toBeNull();
    expect(
      normalizePersistedActiveSceneState({
        ...state,
        scene: { ...state.scene, messages: [] },
      }),
    ).toBeNull();
    expect(
      normalizePersistedActiveSceneState({
        ...state,
        scene: { ...state.scene, timeOfDay: 'dawn' },
      }),
    ).toBeNull();
    expect(
      normalizePersistedActiveSceneState({
        ...state,
        scene: { ...state.scene, choices: 'nope' },
      }),
    ).toBeNull();
    expect(
      normalizePersistedActiveSceneState({
        ...state,
        scene: {
          ...state.scene,
          context: { ...state.scene.context, cityStyleMarkup: 5 },
        },
      }),
    ).toBeNull();
    expect(
      normalizePersistedActiveSceneState({
        ...state,
        scene: {
          ...state.scene,
          presentCast: [{ ...state.scene.presentCast[0]!, id: 'maya_chen' }],
        },
      }),
    ).toBeNull();
    expect(
      normalizePersistedActiveSceneState({
        ...state,
        scene: {
          ...state.scene,
          messages: [
            { ...state.scene.messages[0]!, speaker: 'stranger' },
            ...state.scene.messages.slice(1),
          ],
        },
      }),
    ).toBeNull();
    // Sanity check the fixture itself is valid.
    expect(createEmptyBible().name).toBe('');
  });
});
