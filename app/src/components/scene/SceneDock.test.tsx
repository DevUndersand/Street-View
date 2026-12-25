import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultCity } from '@/city/city';
import { createEmptyBible, serializeCharacter } from '@/characters/bible';
import { platform } from '@/platform';
import { buildGameSave, type GameSave } from '@/repositories/saveRepo';
import { createActiveScene } from '@/scene/activeScene';
import { buildSceneStartPrompt } from '@/scene/startScene';
import { buildNewGameSnapshot, createSetupDraft } from '@/wizard/setup';
import { SceneDock } from './SceneDock';

function makeSceneAndSave(): { scene: ReturnType<typeof createActiveScene>; save: GameSave } {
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
  const save = buildGameSave(snapshot, { id: 'save_scene_dock', now: 5000 });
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
  const scene = createActiveScene(
    prompt,
    {
      messages: [
        {
          speaker: 'cast:maya_chen',
          mood: 'neutral',
          visible: ['cast:maya_chen'],
          location: 'place:granite_and_pour',
          newLocation: null,
          message: 'Hi.',
        },
      ],
      choices: [],
    },
    '#e0a066',
  );
  return { scene, save };
}

const characterJson = serializeCharacter({
  id: 'maya_chen',
  bible: { ...createEmptyBible(), name: 'Maya Chen', accentColor: '#e0a066' },
  outfits: [
    { id: 'default', name: 'Everyday' },
    { id: 'formal', name: 'Formal' },
  ],
  images: [],
  updatedAt: 1,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('SceneDock wardrobe', () => {
  it('lets the player switch a present cast member outfit mid-scene', async () => {
    const { scene, save } = makeSceneAndSave();
    const readJsonSpy = vi
      .spyOn(platform.characters, 'readJson')
      .mockImplementation(async (id) => (id === 'maya_chen' ? characterJson : null));
    const onSave = vi.fn(async (_next: GameSave) => undefined);
    render(
      <SceneDock
        scene={scene}
        save={save}
        cityName="Lantern City"
        messageIndex={0}
        onAdvanceMessage={() => undefined}
        onRetreatMessage={() => undefined}
        onNextBeat={() => undefined}
        onSave={onSave}
        onEndScene={() => undefined}
      />,
    );

    await waitFor(() => expect(readJsonSpy).toHaveBeenCalledWith('maya_chen'));
    fireEvent.click(await screen.findByRole('button', { name: 'Wardrobe' }));
    const panel = screen.getByRole('group', { name: 'Scene wardrobe' });
    expect(within(panel).getByText('Maya Chen')).toBeInTheDocument();
    const everyday = within(panel).getByRole('button', { name: 'Everyday' });
    const formal = within(panel).getByRole('button', { name: 'Formal' });
    expect(everyday).toHaveAttribute('aria-pressed', 'true');
    expect(formal).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(formal);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![0].snapshot.cast.maya_chen!.outfitId).toBe('formal');
  });

  it('hides the wardrobe when the present cast has only one outfit', async () => {
    const { scene, save } = makeSceneAndSave();
    vi.spyOn(platform.characters, 'readJson').mockResolvedValue(
      serializeCharacter({
        id: 'maya_chen',
        bible: { ...createEmptyBible(), name: 'Maya Chen' },
        outfits: [{ id: 'default', name: 'Default' }],
        images: [],
        updatedAt: 1,
      }),
    );
    render(
      <SceneDock
        scene={scene}
        save={save}
        cityName="Lantern City"
        messageIndex={0}
        onAdvanceMessage={() => undefined}
        onRetreatMessage={() => undefined}
        onNextBeat={() => undefined}
        onSave={async () => undefined}
        onEndScene={() => undefined}
      />,
    );
    await waitFor(() => expect(platform.characters.readJson).toHaveBeenCalledWith('maya_chen'));
    expect(screen.queryByRole('button', { name: 'Wardrobe' })).not.toBeInTheDocument();
  });
});
