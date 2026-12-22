import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultCity } from '@/city/city';
import { createEmptyBible, serializeCharacter } from '@/characters/bible';
import { platform } from '@/platform';
import { useUI } from '@/store/uiStore';
import { createDefaultUiSettings } from '@/ui/uiSettings';
import { buildGameSave } from '@/repositories/saveRepo';
import { createActiveScene } from '@/scene/activeScene';
import { buildSceneStartPrompt } from '@/scene/startScene';
import { buildNewGameSnapshot, createSetupDraft } from '@/wizard/setup';
import { SceneCastStage } from './SceneCastStage';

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
  const save = buildGameSave(snapshot, { id: 'save_cast_stage', now: 5000 });
  const prompt = buildSceneStartPrompt(
    save,
    'Chat with Maya.',
    {
      characterIds: ['cast:maya_chen'],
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
          visible: ['cast:maya_chen'],
          location: 'place:corner_cafe',
          newLocation: null,
          message: 'The cafe is warm.',
        },
        {
          speaker: 'cast:maya_chen',
          mood: 'warm',
          visible: ['cast:maya_chen'],
          location: 'place:corner_cafe',
          newLocation: null,
          message: 'Hi.',
        },
        {
          speaker: 'narrator',
          mood: null,
          visible: ['cast:maya_chen'],
          location: 'place:corner_cafe',
          newLocation: null,
          message: 'She smiles.',
        },
      ],
      choices: ['Sit.', 'Order.', 'Leave.'],
    },
    '#e0a066',
  );
}

beforeEach(async () => {
  for (const path of await platform.places.listPlaceholderImages()) {
    await platform.places.deletePlaceholderImage(path);
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  useUI.setState({ uiSettings: createDefaultUiSettings() });
});

describe('SceneCastStage character placeholder', () => {
  it('shows the initials fallback when no mood image or character placeholder exists', async () => {
    const readJsonSpy = vi.spyOn(platform.characters, 'readJson').mockResolvedValue(null);
    render(<SceneCastStage scene={makeScene()} cityName="Lantern City" messageIndex={1} />);
    await waitFor(() => expect(readJsonSpy).toHaveBeenCalledWith('maya_chen'));
    const actor = screen
      .getByRole('group', { name: 'Present cast' })
      .querySelector('[data-speaker="cast:maya_chen"]') as HTMLElement;
    expect(actor.querySelector('img')).toBeNull();
    expect(screen.getByRole('img', { name: 'Maya Chen' })).toHaveTextContent('MC');
  });

  it('uses the uploaded character image placeholder for cast without a mood image', async () => {
    await platform.places.writePlaceholderImage(
      'character/image.png',
      new Blob(['placeholder'], { type: 'image/png' }),
    );
    const readJsonSpy = vi.spyOn(platform.characters, 'readJson').mockResolvedValue(null);
    const readPlaceholderSpy = vi.spyOn(platform.places, 'readPlaceholderImage');
    render(<SceneCastStage scene={makeScene()} cityName="Lantern City" messageIndex={1} />);
    await waitFor(() => expect(readJsonSpy).toHaveBeenCalledWith('maya_chen'));
    await waitFor(() => expect(readPlaceholderSpy).toHaveBeenCalledWith('character/image.png'));
    const img = await screen.findByRole('img', { name: 'Maya Chen' });
    await waitFor(() => expect(img.getAttribute('src')).toMatch(/^blob:/));
    expect(img).toHaveAttribute('data-placeholder', 'true');
    expect(img.style.transform).toBe('translateY(0%) scale(1)');
  });

  it('applies the character renderHeight modifiers to the default placeholder sprite', async () => {
    await platform.places.writePlaceholderImage(
      'character/image.png',
      new Blob(['placeholder'], { type: 'image/png' }),
    );
    const characterJson = serializeCharacter({
      id: 'maya_chen',
      bible: { ...createEmptyBible(), name: 'Maya Chen', accentColor: '#e0a066' },
      images: [],
      renderHeight: { scale: 10, offset: -5 },
      updatedAt: 1,
    });
    const readJsonSpy = vi
      .spyOn(platform.characters, 'readJson')
      .mockImplementation(async (id) => (id === 'maya_chen' ? characterJson : null));
    const readPlaceholderSpy = vi.spyOn(platform.places, 'readPlaceholderImage');
    render(<SceneCastStage scene={makeScene()} cityName="Lantern City" messageIndex={1} />);
    await waitFor(() => expect(readJsonSpy).toHaveBeenCalledWith('maya_chen'));
    await waitFor(() => expect(readPlaceholderSpy).toHaveBeenCalledWith('character/image.png'));
    const img = (await screen.findByRole('img', { name: 'Maya Chen' })) as HTMLImageElement;
    expect(img.tagName).toBe('IMG');
    expect(img).toHaveAttribute('data-placeholder', 'true');
    await waitFor(() => expect(img.style.transform).toBe('translateY(5%) scale(1.1)'));
  });

  it('prefers the character mood image over the placeholder', async () => {
    await platform.places.writePlaceholderImage(
      'character/image.png',
      new Blob(['placeholder'], { type: 'image/png' }),
    );
    const characterJson = serializeCharacter({
      id: 'maya_chen',
      bible: { ...createEmptyBible(), name: 'Maya Chen', accentColor: '#e0a066' },
      images: [
        {
          id: 'img_warm',
          kind: 'mood',
          mood: 'warm',
          file: 'warm.png',
          name: 'warm.png',
          mime: 'image/png',
          size: 1,
          addedAt: 1,
        },
      ],
      renderHeight: { scale: 10, offset: -5 },
      updatedAt: 1,
    });
    vi.spyOn(platform.characters, 'readJson').mockImplementation(async (id) =>
      id === 'maya_chen' ? characterJson : null,
    );
    const readImageSpy = vi
      .spyOn(platform.characters, 'readImage')
      .mockResolvedValue(new Blob(['warm'], { type: 'image/png' }));
    render(<SceneCastStage scene={makeScene()} cityName="Lantern City" messageIndex={1} />);
    await waitFor(() => expect(readImageSpy).toHaveBeenCalledWith('maya_chen', 'warm.png'));
    const img = await screen.findByRole('img', { name: 'Maya Chen' });
    await waitFor(() => expect(img.getAttribute('src')).toMatch(/^blob:/));
    expect(img).not.toHaveAttribute('data-placeholder');
    // Saved renderHeight scales the scene sprite and offsets it vertically.
    expect(img.style.transform).toBe('translateY(5%) scale(1.1)');
  });

  it('draws the debug border around the stage only when the Utilities toggle is on', async () => {
    vi.spyOn(platform.characters, 'readJson').mockResolvedValue(null);
    const { unmount } = render(
      <SceneCastStage scene={makeScene()} cityName="Lantern City" messageIndex={1} />,
    );
    expect(screen.getByRole('group', { name: 'Present cast' })).not.toHaveAttribute(
      'data-stage-border',
    );
    unmount();

    useUI.setState({
      uiSettings: { ...createDefaultUiSettings(), showSceneStageBorder: true },
    });
    render(<SceneCastStage scene={makeScene()} cityName="Lantern City" messageIndex={1} />);
    expect(screen.getByRole('group', { name: 'Present cast' })).toHaveAttribute(
      'data-stage-border',
      'true',
    );
  });
});
