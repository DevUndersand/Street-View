import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultCity } from '@/city/city';
import { createEmptyBible, serializeCharacter } from '@/characters/bible';
import { platform } from '@/platform';
import { buildGameSave, type GameSave } from '@/repositories/saveRepo';
import { buildNewGameSnapshot, createSetupDraft } from '@/wizard/setup';
import { ContactsApp } from './ContactsApp';

function makeSave(): GameSave {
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
  const save = buildGameSave(snapshot, { id: 'save_contacts_outfits', now: 5000 });
  save.snapshot.cast.maya_chen!.metProtagonist = true;
  save.snapshot.cast.maya_chen!.knowsName = true;
  save.snapshot.cast.maya_chen!.gaveContactInfo = true;
  return save;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ContactsApp wardrobe', () => {
  it('lets the player change a met contact outfit from the home hub', async () => {
    const save = makeSave();
    const readJsonSpy = vi.spyOn(platform.characters, 'readJson').mockResolvedValue(
      serializeCharacter({
        id: 'maya_chen',
        bible: { ...createEmptyBible(), name: 'Maya Chen' },
        outfits: [
          { id: 'default', name: 'Everyday' },
          { id: 'formal', name: 'Formal' },
        ],
        images: [],
        updatedAt: 1,
      }),
    );
    const onSave = vi.fn(async (_next: GameSave) => undefined);
    render(<ContactsApp save={save} cityName="Lantern City" onSave={onSave} />);

    fireEvent.click(screen.getByRole('button', { name: "Open Maya Chen's profile" }));
    await waitFor(() => expect(readJsonSpy).toHaveBeenCalledWith('maya_chen'));
    const group = await screen.findByRole('group', { name: "Maya Chen's outfits" });
    const everyday = within(group).getByRole('button', { name: 'Everyday' });
    const formal = within(group).getByRole('button', { name: 'Formal' });
    expect(everyday).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(formal);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![0].snapshot.cast.maya_chen!.outfitId).toBe('formal');
  });
});
