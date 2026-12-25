import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { App } from '@/App';
import { platform } from '@/platform';
import { DEFAULT_CITY } from '@/content/defaultCity';
import {
  BACKDROP_IDS,
  BACKDROP_LABELS,
  DEFAULT_PLACE_COLOR,
  DEFAULT_PLACE_ICON,
  PLACE_ICON_IDS,
  PLACE_ICON_LABELS,
  type CityRecord,
} from '@/city/city';
import { loadCityRecord, serializeCityFile, serializePlaceFile } from '@/city/cityRepo';
import { normalizeSettings } from '@/schemas';
import { useCity } from '@/store/cityStore';
import { useGame } from '@/store/gameStore';
import { useSettings } from '@/store/settingsStore';
import { useUI } from '@/store/uiStore';
import { CityScreen } from './CityScreen';

async function openCityScreen() {
  const view = render(<CityScreen />);
  await waitFor(() => {
    expect(useCity.getState().loaded).toBe(true);
    expect(screen.queryByText('Loading the city…')).not.toBeInTheDocument();
    expect(screen.getByRole('listbox', { name: 'Places' })).toBeInTheDocument();
  });
  return view;
}

function optionsRoot(): HTMLElement {
  return screen.getByRole('listbox', { name: 'Places' });
}

function options(): HTMLElement[] {
  return within(optionsRoot()).getAllByRole('option');
}

async function resetCityStores(): Promise<void> {
  await platform.city.remove();
  for (const id of await platform.places.listIds()) await platform.places.removeFolder(id);
}

async function seedCityStore(city: CityRecord): Promise<void> {
  await platform.city.write(serializeCityFile(city));
  for (const place of city.places) {
    await platform.places.writeJson(place.id, serializePlaceFile(place));
  }
}

async function readStoredCity(): Promise<CityRecord> {
  return loadCityRecord(platform.city, platform.places);
}

function optionNames(): string[] {
  return options().map((option) => option.querySelector('[class*=itemName]')?.textContent ?? '');
}

function selectedOption(): HTMLElement {
  const option = options().find((item) => item.getAttribute('aria-selected') === 'true');
  if (!option) throw new Error('No selected place option');
  return option;
}

function selectPlace(name: string | RegExp): void {
  const target = options().find((option) =>
    typeof name === 'string'
      ? (option.textContent ?? '').includes(name)
      : name.test(option.textContent ?? ''),
  );
  if (!target) throw new Error(`No place option matching ${String(name)}`);
  fireEvent.click(target);
}

function editorPane(): HTMLElement {
  return screen.getByRole('region', { name: 'Place editor' });
}

function headerButton(name: string | RegExp): HTMLElement {
  return within(editorPane()).getByRole('button', { name });
}

const nameInput = () => screen.getByLabelText(/^Name/);
const idInput = () => screen.getByLabelText('ID');
const summaryInput = () => screen.getByLabelText(/^Summary/);
const descriptionInput = () => screen.getByLabelText(/^Description/);
const locationTypeSelect = () => screen.getByLabelText('Location type') as HTMLSelectElement;
const colorInput = () => screen.getByLabelText('Color');
const iconButton = () => headerButton(/^Change icon for/);

function bgSlot(label: string): HTMLElement {
  const group = screen.getByRole('group', { name: 'Place backgrounds' });
  const match = [...group.querySelectorAll<HTMLElement>('[data-slot]')].find(
    (card) => card.querySelector('[class*=bgLabel]')?.textContent === label,
  );
  if (!match) throw new Error(`No background slot ${label}`);
  return match;
}

function uploadBackground(
  label: string,
  name: string,
  type = 'image/png',
  bytes = 'image-bytes',
): void {
  const input = screen.getByLabelText(`${label} background image`);
  const file = new File([bytes], name, { type });
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  fireEvent.change(input);
}

function removeBackground(label: string): void {
  fireEvent.click(within(bgSlot(label)).getByRole('button', { name: 'Remove' }));
}

function openAddPlaceDialog(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: '+ Add place' }));
  return screen.getByRole('dialog', { name: 'Add place' });
}

function addBlankPlace(): void {
  const dialog = openAddPlaceDialog();
  fireEvent.click(within(dialog).getByRole('button', { name: /New blank place/ }));
}

function startArchiveImport(): void {
  const dialog = openAddPlaceDialog();
  fireEvent.click(within(dialog).getByRole('button', { name: /Import \.zip/ }));
}

function fillPlace(values: { name?: string; summary?: string; description?: string }): void {
  if (values.name !== undefined) fireEvent.change(nameInput(), { target: { value: values.name } });
  if (values.summary !== undefined) {
    fireEvent.change(summaryInput(), { target: { value: values.summary } });
  }
  if (values.description !== undefined) {
    fireEvent.change(descriptionInput(), { target: { value: values.description } });
  }
}

function u8(text: string): Uint8Array {
  return new Uint8Array(strToU8(text));
}

function bytesOf(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

function replies(...contents: string[]) {
  return contents.map((content) => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
  }));
}

beforeEach(async () => {
  vi.restoreAllMocks();
  await resetCityStores();
  window.localStorage.clear();
  useCity.setState({ city: null, loaded: false, loading: false, error: null });
  useGame.setState({
    library: { places: 0, characters: 0 },
    recentSaves: [],
    activeSaveId: null,
  });
  useSettings.setState({ settings: normalizeSettings({}), hydrated: false });
  useUI.setState({
    screen: 'mainMenu',
    settingsOpen: false,
    engineConnected: false,
    busy: false,
    locationAccent: null,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CityScreen', () => {
  it('opens from the Main Menu City button, shows the editable Default Setup and the starter places, and returns', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'City' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'City & Places' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Loading the city…')).not.toBeInTheDocument());
    expect(useUI.getState().screen).toBe('authoringCity');
    expect(screen.getByRole('listbox', { name: 'Places' })).toBeInTheDocument();

    // City core details live in the Default Setup modal, behind an Edit details button.
    const setup = screen.getByRole('region', { name: 'Default setup' });
    expect(
      within(setup).getByRole('heading', { level: 2, name: 'Default Setup' }),
    ).toBeInTheDocument();
    expect(within(setup).queryByText('Fixed · read-only')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('City Premise')).not.toBeInTheDocument();

    const editBtn = within(setup).getByRole('button', { name: 'Edit details' });
    expect(editBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(editBtn);

    const modal = screen.getByRole('dialog', { name: 'Default Setup' });
    expect(within(modal).getByLabelText('City name')).toHaveValue(DEFAULT_CITY.cityName);
    expect(within(modal).getByLabelText('City name')).toHaveAttribute('maxlength', '80');
    const premise = within(modal).getByLabelText('City Premise') as HTMLTextAreaElement;
    expect(premise).toHaveValue(DEFAULT_CITY.premise);
    expect(premise.value).toContain('{{city}}');
    expect(premise.value).not.toContain(DEFAULT_CITY.cityName);
    expect(premise).toHaveAttribute('maxlength', '2000');
    expect(within(modal).getByLabelText('Style guide')).toHaveValue(DEFAULT_CITY.styleGuide);
    expect(within(modal).getByLabelText('Style guide')).toHaveAttribute('maxlength', '4000');
    const opening = within(modal).getByLabelText(
      'Opening narration prompt',
    ) as HTMLTextAreaElement;
    expect(opening).toHaveValue(DEFAULT_CITY.openingInstructions);
    expect(opening.value).toContain('{{city}}');
    expect(opening).toHaveAttribute('maxlength', '2000');
    expect(within(modal).getByLabelText('Spring')).toHaveValue(DEFAULT_CITY.seasonNotes?.spring);
    expect(within(modal).getByLabelText('Summer')).toHaveValue(DEFAULT_CITY.seasonNotes?.summer);
    expect(within(modal).getByLabelText('Autumn')).toHaveValue(DEFAULT_CITY.seasonNotes?.autumn);
    expect(within(modal).getByLabelText('Winter')).toHaveValue(DEFAULT_CITY.seasonNotes?.winter);

    fireEvent.click(within(modal).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog', { name: 'Default Setup' })).not.toBeInTheDocument();

    // Starter destinations: ten places, with the apartment never listed.
    expect(optionNames()).toEqual(DEFAULT_CITY.places.map((place) => place.name));
    expect(options()).toHaveLength(DEFAULT_CITY.places.length);
    expect(
      within(optionsRoot()).queryByRole('option', { name: /Apartment/ }),
    ).not.toBeInTheDocument();
    expect(selectedOption()).toHaveTextContent(DEFAULT_CITY.places[0]!.name);
    expect(selectedOption()).toHaveTextContent(DEFAULT_CITY.places[0]!.summary);
    expect(selectedOption().querySelector('[data-icon]')).toHaveAttribute('data-icon', 'coffee');
    expect(useGame.getState().library).toEqual({ places: 8, characters: 0 });

    // Clean state: nothing to save or revert yet.
    expect(screen.getByRole('button', { name: 'Revert all' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save all' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '+ Add place' })).toBeEnabled();
    expect(headerButton('Save place')).toBeDisabled();
    expect(headerButton('Duplicate')).toBeEnabled();
    expect(headerButton('Revert changes')).toBeDisabled();
    expect(headerButton('Remove place')).toBeEnabled();
    expect(within(editorPane()).queryByRole('button', { name: 'Discard' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Main Menu' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Street View' }),
    ).toBeInTheDocument();
    expect(useUI.getState().screen).toBe('mainMenu');
  });

  it('edits the selected place with live countdowns, reverts that place, and saves it individually', async () => {
    await openCityScreen();
    const corner = DEFAULT_CITY.places[0]!;
    const park = DEFAULT_CITY.places.find((place) => place.id === 'marlowe_park')!;

    expect(nameInput()).toHaveValue('The Corner Café');
    expect(screen.getByRole('group', { name: 'Place backgrounds' })).toBeInTheDocument();
    expect(screen.queryByText(/One image per time of day/)).not.toBeInTheDocument();
    expect(colorInput()).toHaveValue('#e0a066');
    expect(summaryInput()).toHaveValue(corner.summary);
    expect(descriptionInput()).toHaveValue(corner.description);
    expect(nameInput()).toHaveAttribute('maxlength', '80');
    expect(summaryInput()).toHaveAttribute('maxlength', '200');
    expect(descriptionInput()).toHaveAttribute('maxlength', '1200');
    expect(screen.getByText(`${200 - corner.summary.length} left`)).toBeInTheDocument();
    expect(screen.getByText(`${1200 - corner.description.length} left`)).toBeInTheDocument();

    selectPlace('Marlowe Park');
    expect(selectedOption()).toHaveTextContent('Marlowe Park');
    expect(nameInput()).toHaveValue('Marlowe Park');
    expect(colorInput()).toHaveValue(park.color);
    expect(park.description).toContain('{{city}}');
    expect(descriptionInput()).toHaveValue(park.description);
    expect(nameInput()).toHaveValue('Marlowe Park');

    fireEvent.change(nameInput(), { target: { value: 'Marlowe Green' } });
    fireEvent.change(summaryInput(), {
      target: { value: 'A pocket park with a new name and a pond.' },
    });
    expect(
      screen.getByText(`${200 - 'A pocket park with a new name and a pond.'.length} left`),
    ).toBeInTheDocument();
    fireEvent.change(descriptionInput(), {
      target: { value: 'Still the same cherry trees.' },
    });
    expect(
      screen.getByText(`${1200 - 'Still the same cherry trees.'.length} left`),
    ).toBeInTheDocument();

    expect(within(selectedOption()).getByText('Unsaved')).toBeInTheDocument();
    expect(selectedOption()).toHaveTextContent('A pocket park with a new name and a pond.');
    expect(headerButton('Save place')).toBeEnabled();
    expect(headerButton('Revert changes')).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Save all' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Revert all' })).toBeEnabled();

    // Low-countdown state turns on under 8% remaining (under 16 left of 200).
    fireEvent.change(summaryInput(), { target: { value: 's'.repeat(185) } });
    expect(screen.getByText('15 left')).toHaveAttribute('data-low', 'true');
    fireEvent.change(summaryInput(), { target: { value: 's'.repeat(184) } });
    expect(screen.getByText('16 left')).toHaveAttribute('data-low', 'false');

    // Revert changes restores just the selected place.
    fireEvent.click(headerButton('Revert changes'));
    expect(screen.getByText('Reverted changes to “Marlowe Park”.')).toBeInTheDocument();
    expect(nameInput()).toHaveValue('Marlowe Park');
    expect(colorInput()).toHaveValue(park.color);
    expect(summaryInput()).toHaveValue(park.summary);
    expect(descriptionInput()).toHaveValue(park.description);
    expect(headerButton('Save place')).toBeDisabled();
    expect(headerButton('Revert changes')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save all' })).toBeDisabled();
    expect(within(selectedOption()).queryByText('Unsaved')).not.toBeInTheDocument();

    // Edit again and save just this place.
    fireEvent.change(nameInput(), { target: { value: 'Marlowe Green' } });
    fireEvent.change(colorInput(), { target: { value: '#38bdf8' } });
    fireEvent.change(summaryInput(), { target: { value: '  A green with a pond.  ' } });
    fireEvent.change(descriptionInput(), {
      target: { value: '  New cherry trees and a repaired fountain.  ' },
    });
    fireEvent.click(headerButton('Save place'));

    await waitFor(() =>
      expect(screen.getByText('Saved “Marlowe Green” to the city library.')).toBeInTheDocument(),
    );
    const stored = await readStoredCity();
    expect(stored?.places).toHaveLength(8);
    const saved = stored!.places.find((place) => place.id === 'marlowe_park')!;
    expect(saved).toMatchObject({
      id: 'marlowe_park',
      name: 'Marlowe Green',
      color: '#38bdf8',
      icon: 'park',
      summary: 'A green with a pond.',
      description: 'New cherry trees and a repaired fountain.',
    });
    expect(selectedOption()).toHaveTextContent('Marlowe Green');
    expect(within(selectedOption()).queryByText('Unsaved')).not.toBeInTheDocument();
    expect(nameInput()).toHaveValue('Marlowe Green');
    expect(colorInput()).toHaveValue('#38bdf8');
    expect(headerButton('Save place')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save all' })).toBeDisabled();
    expect(useCity.getState().city?.places.find((place) => place.id === 'marlowe_park')?.name).toBe(
      'Marlowe Green',
    );
    expect(useGame.getState().library.places).toBe(8);
  });

  it('selects a per-place icon and color from the editor and persists them', async () => {
    await openCityScreen();
    const cornerIcon = () => headerButton('Change icon for The Corner Café');
    expect(cornerIcon()).toHaveAttribute('data-icon', 'coffee');
    expect(colorInput()).toHaveValue('#e0a066');

    fireEvent.click(cornerIcon());
    let dialog = screen.getByRole('dialog', { name: 'Choose icon' });
    const iconButtons = within(dialog)
      .getByRole('group', { name: 'Place icons' })
      .querySelectorAll('button');
    expect(iconButtons).toHaveLength(PLACE_ICON_IDS.length);
    expect([...iconButtons].map((button) => button.textContent)).toEqual(
      PLACE_ICON_IDS.map((id) => PLACE_ICON_LABELS[id]),
    );
    expect(within(dialog).getByRole('button', { name: 'Coffee' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(dialog).getByRole('button', { name: 'Pin' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    fireEvent.click(within(dialog).getByRole('button', { name: 'Star' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(cornerIcon()).toHaveAttribute('data-icon', 'star');
    expect(selectedOption().querySelector('[data-icon]')).toHaveAttribute('data-icon', 'star');
    expect(within(selectedOption()).getByText('Unsaved')).toBeInTheDocument();

    // Color picker and hex field both update the place color.
    fireEvent.change(screen.getByLabelText('Color color picker'), {
      target: { value: '#123456' },
    });
    expect(colorInput()).toHaveValue('#123456');
    fireEvent.change(colorInput(), { target: { value: '#38bdf8' } });
    expect(colorInput()).toHaveValue('#38bdf8');

    fireEvent.click(headerButton('Save place'));
    await waitFor(() =>
      expect(screen.getByText('Saved “The Corner Café” to the city library.')).toBeInTheDocument(),
    );
    const stored = await readStoredCity();
    expect(stored!.places[0]).toMatchObject({
      id: 'corner_cafe',
      icon: 'star',
      color: '#38bdf8',
    });
    expect(selectedOption().querySelector('[data-icon]')).toHaveAttribute('data-icon', 'star');
    expect(cornerIcon()).toHaveAttribute('data-icon', 'star');

    // Reopen the picker: Star is now the current selection.
    fireEvent.click(cornerIcon());
    dialog = screen.getByRole('dialog', { name: 'Choose icon' });
    expect(within(dialog).getByRole('button', { name: 'Star' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(dialog).getByRole('button', { name: 'Coffee' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('selects a location type from the editor and persists it', async () => {
    await openCityScreen();
    const select = locationTypeSelect();
    expect(select).toHaveValue('cafe');
    expect([...select.options].map((option) => option.value)).toEqual([...BACKDROP_IDS]);
    expect([...select.options].map((option) => option.textContent)).toEqual(
      BACKDROP_IDS.map((id) => BACKDROP_LABELS[id]),
    );

    fireEvent.change(select, { target: { value: 'park' } });
    expect(select).toHaveValue('park');
    expect(within(selectedOption()).getByText('Unsaved')).toBeInTheDocument();

    fireEvent.click(headerButton('Save place'));
    await waitFor(() =>
      expect(screen.getByText('Saved “The Corner Café” to the city library.')).toBeInTheDocument(),
    );
    const stored = await readStoredCity();
    expect(stored!.places[0]).toMatchObject({
      id: 'corner_cafe',
      backdrop: 'park',
      icon: 'coffee',
    });
    expect(locationTypeSelect()).toHaveValue('park');
    expect(within(selectedOption()).queryByText('Unsaved')).not.toBeInTheDocument();
    expect(headerButton('Save place')).toBeDisabled();

    // Switching places shows that place's own type; a draft starts on the default.
    selectPlace('Marlowe Park');
    expect(locationTypeSelect()).toHaveValue('park');
    addBlankPlace();
    expect(locationTypeSelect()).toHaveValue('cafe');
  });

  it('saves one place individually while other edits stay unsaved, and gives new drafts generated ids', async () => {
    await openCityScreen();
    fireEvent.change(summaryInput(), { target: { value: 'Edited corner summary.' } });

    addBlankPlace();
    expect(selectedOption()).toHaveTextContent('Untitled place');
    expect(within(editorPane()).getByRole('button', { name: 'Discard' })).toBeEnabled();
    expect(
      within(editorPane()).queryByRole('button', { name: 'Remove place' }),
    ).not.toBeInTheDocument();
    expect(
      within(editorPane()).queryByRole('button', { name: 'Revert changes' }),
    ).not.toBeInTheDocument();
    fillPlace({
      name: 'The Blue Door',
      summary: 'A narrow blue door.',
      description: 'Behind it, a stairwell that smells of cardamom.',
    });

    fireEvent.click(headerButton('Save place'));
    await waitFor(() =>
      expect(screen.getByText('Saved “The Blue Door” to the city library.')).toBeInTheDocument(),
    );
    let stored = await readStoredCity();
    expect(stored!.places).toHaveLength(9);
    expect(stored!.places[8]).toMatchObject({
      id: 'the_blue_door',
      name: 'The Blue Door',
      icon: DEFAULT_PLACE_ICON,
      color: DEFAULT_PLACE_COLOR,
    });
    // The other draft edit was NOT saved by the individual save.
    expect(stored!.places[0]!.summary).toBe(DEFAULT_CITY.places[0]!.summary);

    expect(selectedOption()).toHaveTextContent('The Blue Door');
    expect(within(selectedOption()).queryByText('New')).not.toBeInTheDocument();
    expect(within(editorPane()).queryByRole('button', { name: 'Discard' })).not.toBeInTheDocument();
    expect(headerButton('Revert changes')).toBeDisabled();
    expect(headerButton('Save place')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save all' })).toBeEnabled();
    expect(screen.getByRole('option', { name: /The Corner Café/ })).toHaveTextContent('Unsaved');
    expect(useGame.getState().library.places).toBe(9);

    selectPlace('The Corner Café');
    expect(summaryInput()).toHaveValue('Edited corner summary.');
    fireEvent.click(headerButton('Save place'));
    await waitFor(() =>
      expect(screen.getByText('Saved “The Corner Café” to the city library.')).toBeInTheDocument(),
    );
    stored = await readStoredCity();
    expect(stored!.places).toHaveLength(9);
    expect(stored!.places[0]!.summary).toBe('Edited corner summary.');
    expect(screen.getByRole('button', { name: 'Save all' })).toBeDisabled();
    expect(
      within(screen.getByRole('option', { name: /The Corner Café/ })).queryByText('Unsaved'),
    ).not.toBeInTheDocument();
  });

  it('opens the Add place modal, creates a blank place, validates required fields, and saves the library', async () => {
    await openCityScreen();

    // The modal offers a blank place, a prompt-driven one, or a .zip import; Cancel/Escape close it.
    let dialog = openAddPlaceDialog();
    expect(within(dialog).getByRole('heading', { name: 'Add place' })).toBeInTheDocument();
    const paths = within(dialog)
      .getByRole('group', { name: 'Ways to add a place' })
      .querySelectorAll('button');
    expect([...paths].map((button) => button.textContent?.trim())).toEqual([
      'New blank place›',
      'Generate from prompt›',
      'Import .zip›',
    ]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    dialog = openAddPlaceDialog();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(options()).toHaveLength(8);

    addBlankPlace();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(options()).toHaveLength(9);
    expect(selectedOption()).toHaveTextContent('Untitled place');
    expect(selectedOption()).toHaveTextContent('New');
    expect(selectedOption()).toHaveTextContent('No summary yet');
    expect(screen.getByRole('heading', { level: 2, name: 'New place' })).toBeInTheDocument();
    expect(nameInput()).toHaveValue('');
    expect(screen.getByRole('group', { name: 'Place backgrounds' })).toBeInTheDocument();
    expect(colorInput()).toHaveValue(DEFAULT_PLACE_COLOR);
    expect(iconButton()).toHaveAttribute('data-icon', DEFAULT_PLACE_ICON);
    expect(summaryInput()).toHaveValue('');
    expect(descriptionInput()).toHaveValue('');
    expect(screen.getByText('200 left')).toBeInTheDocument();
    expect(screen.getByText('1200 left')).toBeInTheDocument();
    expect(headerButton('Save place')).toBeEnabled();
    expect(within(editorPane()).getByRole('button', { name: 'Discard' })).toBeEnabled();

    // Nothing is saved until validation passes.
    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
    expect(
      await screen.findByText('Fix the highlighted fields before saving.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Name is required.')).toBeInTheDocument();
    expect(screen.getByText('Summary is required.')).toBeInTheDocument();
    expect(screen.getByText('Description is required.')).toBeInTheDocument();
    expect(within(selectedOption()).getByRole('img', { name: 'Has errors' })).toBeInTheDocument();
    expect(await platform.city.read()).toBeNull();
    expect(await platform.places.listIds()).toEqual([]);
    expect(useCity.getState().city?.places).toHaveLength(8);

    // Fixing fields clears their inline errors live.
    fireEvent.change(nameInput(), { target: { value: 'The Blue Door' } });
    expect(screen.queryByText('Name is required.')).not.toBeInTheDocument();
    expect(screen.queryByText('Fix the highlighted fields before saving.')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'The Blue Door' })).toBeInTheDocument();
    expect(selectedOption()).toHaveTextContent('The Blue Door');
    expect(screen.getByText('Summary is required.')).toBeInTheDocument();

    fillPlace({
      summary: 'A narrow blue door between a bakery and a locksmith.',
      description: 'Behind the blue door is a stairwell that smells of cardamom and rain.',
    });
    expect(
      within(selectedOption()).queryByRole('img', { name: 'Has errors' }),
    ).not.toBeInTheDocument();
    expect(selectedOption()).toHaveTextContent(
      'A narrow blue door between a bakery and a locksmith.',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
    await waitFor(() =>
      expect(screen.getByText('Saved 9 places to the city library.')).toBeInTheDocument(),
    );

    const stored = await readStoredCity();
    expect(stored?.places).toHaveLength(9);
    const added = stored!.places[8]!;
    expect(added).toMatchObject({
      id: 'the_blue_door',
      name: 'The Blue Door',
      icon: DEFAULT_PLACE_ICON,
      color: DEFAULT_PLACE_COLOR,
      summary: 'A narrow blue door between a bakery and a locksmith.',
      description: 'Behind the blue door is a stairwell that smells of cardamom and rain.',
    });
    expect(added).not.toHaveProperty('home');
    expect(added).not.toHaveProperty('locked');
    expect(added).not.toHaveProperty('rent');
    expect(added).not.toHaveProperty('map');

    expect(options()).toHaveLength(9);
    expect(selectedOption()).toHaveTextContent('The Blue Door');
    expect(within(selectedOption()).queryByText('New')).not.toBeInTheDocument();
    expect(useGame.getState().library.places).toBe(9);
    expect(screen.getByRole('button', { name: 'Save all' })).toBeDisabled();
  });

  it('refuses duplicate place names, selects the offending place and keeps the saved library untouched', async () => {
    await openCityScreen();
    addBlankPlace();
    fillPlace({
      name: '  the corner café ',
      summary: 'A copy.',
      description: 'A copied description.',
    });

    // Selecting another place first: a failed save must jump back to the offending draft.
    selectPlace('Marlowe Park');
    expect(nameInput()).toHaveValue('Marlowe Park');
    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

    expect(
      await screen.findByText('Fix the highlighted fields before saving.'),
    ).toBeInTheDocument();
    expect(nameInput()).toHaveValue('  the corner café ');
    expect(screen.getByText('Another place already uses this name.')).toBeInTheDocument();
    expect(within(selectedOption()).getByRole('img', { name: 'Has errors' })).toBeInTheDocument();
    expect(within(optionsRoot()).getAllByRole('img', { name: 'Has errors' })).toHaveLength(2);
    expect(await platform.city.read()).toBeNull();
    expect(await platform.places.listIds()).toEqual([]);
    expect(useCity.getState().city?.places).toHaveLength(8);

    fireEvent.change(nameInput(), { target: { value: 'The Corner Café Annex' } });
    expect(screen.queryByText('Another place already uses this name.')).not.toBeInTheDocument();
    expect(
      within(optionsRoot()).queryByRole('img', { name: 'Has errors' }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
    await waitFor(() =>
      expect(screen.getByText('Saved 9 places to the city library.')).toBeInTheDocument(),
    );
    const stored = await readStoredCity();
    expect(stored!.places[8]!.id).toBe('the_corner_cafe_annex');
    expect(stored!.places[8]!.name).toBe('The Corner Café Annex');
  });

  it('removes a saved place only after confirmation, supports Revert all, and discards new drafts', async () => {
    await openCityScreen();

    // Cancel first.
    fireEvent.click(headerButton('Remove place'));
    let dialog = screen.getByRole('dialog', { name: 'Remove place?' });
    expect(dialog).toHaveTextContent('Remove The Corner Café from the city library?');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(options()).toHaveLength(8);

    // Confirm removes from the draft only; Revert all restores it.
    fireEvent.click(headerButton('Remove place'));
    dialog = screen.getByRole('dialog', { name: 'Remove place?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove place' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(options()).toHaveLength(7);
    expect(screen.getByText(/Removed “The Corner Café” from the draft/)).toBeInTheDocument();
    expect(selectedOption()).toHaveTextContent('The Old Town Diner');
    expect(screen.getByRole('button', { name: 'Save all' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Revert all' }));
    expect(options()).toHaveLength(8);
    expect(screen.getByRole('option', { name: /The Corner Café/ })).toBeInTheDocument();
    expect(screen.getByText('Reverted to the saved city.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save all' })).toBeDisabled();

    // Remove and save: the persisted library has 7 places and the café is gone.
    selectPlace('The Corner Café');
    fireEvent.click(headerButton('Remove place'));
    dialog = screen.getByRole('dialog', { name: 'Remove place?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove place' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
    await waitFor(() =>
      expect(screen.getByText('Saved 7 places to the city library.')).toBeInTheDocument(),
    );
    const stored = await readStoredCity();
    expect(stored!.places).toHaveLength(7);
    expect(stored!.places.map((place) => place.id)).not.toContain('corner_cafe');
    expect(useGame.getState().library.places).toBe(7);
    expect(options()).toHaveLength(7);

    // Removing a brand-new, unsaved draft happens immediately via Discard.
    addBlankPlace();
    expect(options()).toHaveLength(8);
    fireEvent.click(within(editorPane()).getByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(options()).toHaveLength(7);
    expect(screen.getByText('Draft discarded.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save all' })).toBeDisabled();
  });

  it('keeps the final place: Remove place is disabled when only one place remains', async () => {
    const singlePlace: CityRecord = {
      schemaVersion: 1,
      cityName: DEFAULT_CITY.cityName,
      premise: DEFAULT_CITY.premise,
      styleGuide: DEFAULT_CITY.styleGuide,
      openingInstructions: DEFAULT_CITY.openingInstructions,
      updatedAt: 1,
      places: [
        {
          id: 'lonely_cafe',
          name: 'Lonely Café',
          backdrop: 'cafe',
          icon: 'coffee',
          color: '#e0a066',
          summary: 'Only place left.',
          description: 'The only café in town.',
          images: [],
          minorCharacters: [],
        },
      ],
    };
    await seedCityStore(singlePlace);
    await openCityScreen();

    expect(options()).toHaveLength(1);
    const remove = headerButton('Remove place');
    expect(remove).toBeDisabled();
    expect(remove).toHaveAttribute('title', 'At least one place must remain in the city library');
    expect(useGame.getState().library.places).toBe(1);
  });

  it('duplicates the selected place into a new draft that can be saved with its own generated id', async () => {
    await openCityScreen();
    fireEvent.click(headerButton('Duplicate'));

    expect(options()).toHaveLength(9);
    expect(selectedOption()).toHaveTextContent('The Corner Café (copy)');
    expect(selectedOption()).toHaveTextContent('New');
    expect(nameInput()).toHaveValue('The Corner Café (copy)');
    expect(colorInput()).toHaveValue('#e0a066');
    expect(iconButton()).toHaveAttribute('data-icon', 'coffee');
    expect(summaryInput()).toHaveValue(DEFAULT_CITY.places[0]!.summary);
    expect(descriptionInput()).toHaveValue(DEFAULT_CITY.places[0]!.description);
    expect(within(editorPane()).getByRole('button', { name: 'Discard' })).toBeEnabled();
    expect(
      within(editorPane()).queryByRole('button', { name: 'Remove place' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save all' })).toBeEnabled();
    expect(await platform.city.read()).toBeNull();
    expect(await platform.places.listIds()).toEqual([]);
    expect(useCity.getState().city?.places).toHaveLength(8);

    fireEvent.click(headerButton('Save place'));
    await waitFor(() =>
      expect(
        screen.getByText('Saved “The Corner Café (copy)” to the city library.'),
      ).toBeInTheDocument(),
    );
    const stored = await readStoredCity();
    expect(stored!.places).toHaveLength(9);
    expect(stored!.places[8]).toMatchObject({
      id: 'the_corner_cafe_copy',
      name: 'The Corner Café (copy)',
      backdrop: 'cafe',
      icon: 'coffee',
      color: '#e0a066',
    });
    expect(stored!.places[8]).not.toHaveProperty('map');
    expect(selectedOption()).toHaveTextContent('The Corner Café (copy)');
    expect(within(selectedOption()).queryByText('New')).not.toBeInTheDocument();
  });

  it('asks before leaving with unsaved changes and discards them on confirm', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'City' }));
    await screen.findByRole('heading', { level: 1, name: 'City & Places' });
    await waitFor(() => expect(screen.queryByText('Loading the city…')).not.toBeInTheDocument());

    fireEvent.change(nameInput(), { target: { value: 'The Corner Café (edited)' } });
    expect(within(selectedOption()).getByText('Unsaved')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Main Menu' }));
    let dialog = screen.getByRole('dialog', { name: 'Leave with unsaved changes?' });
    expect(dialog).toHaveTextContent(
      'Your changes to the city’s default setup and places will be discarded',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'City & Places' })).toBeInTheDocument();
    expect(nameInput()).toHaveValue('The Corner Café (edited)');

    fireEvent.click(screen.getByRole('button', { name: 'Main Menu' }));
    dialog = screen.getByRole('dialog', { name: 'Leave with unsaved changes?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Discard & leave' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Street View' }),
    ).toBeInTheDocument();
    expect(useUI.getState().screen).toBe('mainMenu');
    expect(useCity.getState().city?.places[0]?.name).toBe('The Corner Café');
    expect(useCity.getState().city?.places).toHaveLength(8);
    expect(await platform.city.read()).toBeNull();
    expect(await platform.places.listIds()).toEqual([]);
  });

  it('loads a saved city from storage and migrates legacy records (apartment removed, summaries derived, icon/color defaults)', async () => {
    const rawDescription = 'Stalls under the iron canopy. '.repeat(10).trim();
    await platform.city.write(
      JSON.stringify({
        schemaVersion: 1,
        cityName: 'Lantern City',
        premise: 'Old premise.',
        styleGuide: 'Old guide.',
        openingInstructions: 'Old opening.',
        updatedAt: 5,
        places: [
          {
            id: 'apartment',
            name: 'Apartment',
            home: true,
            locked: true,
            rent: 800,
            backdrop: 'apartment',
            description: 'Boxes half-unpacked.',
            summary: 'Home.',
          },
          {
            id: 'old_market',
            name: 'Old Market',
            backdrop: 'market',
            description: rawDescription,
            rent: 500,
            locked: false,
            minor: false,
          },
          {
            id: 'tiny_kiosk',
            name: 'Tiny Kiosk',
            backdrop: 'spaceship',
            icon: 'rocket',
            color: 'not-a-color',
            summary: '  Magazines and bus passes.  ',
            description: 'A kiosk near the tram stop.',
          },
        ],
      }),
    );

    await openCityScreen();
    expect(optionNames()).toEqual(['Old Market', 'Tiny Kiosk']);
    expect(screen.getByRole('option', { name: /Old Market/ })).toHaveTextContent(
      'Stalls under the iron canopy.',
    );
    expect(selectedOption()).toHaveTextContent('Old Market');
    expect(summaryInput()).toHaveValue(rawDescription.slice(0, 200));
    expect(descriptionInput()).toHaveValue(rawDescription.slice(0, 1200));
    expect(iconButton()).toHaveAttribute('data-icon', 'market');
    expect(colorInput()).toHaveValue(DEFAULT_PLACE_COLOR);
    expect(useGame.getState().library.places).toBe(2);

    expect(screen.getByLabelText('City name')).toHaveValue('Lantern City');
    expect(screen.getByLabelText('City Premise')).toHaveValue('Old premise.');
    expect(screen.getByLabelText('Style guide')).toHaveValue('Old guide.');
    expect(screen.getByLabelText('Opening narration prompt')).toHaveValue('Old opening.');

    selectPlace('Tiny Kiosk');
    expect(iconButton()).toHaveAttribute('data-icon', 'coffee'); // icon falls back to backdrop
    expect(colorInput()).toHaveValue(DEFAULT_PLACE_COLOR);
    expect(summaryInput()).toHaveValue('Magazines and bus passes.');
    // Normalised on read, so there is nothing dirty to save yet.
    expect(screen.getByRole('button', { name: 'Save all' })).toBeDisabled();
  });

  it('keeps the draft dirty and reports a save failure', async () => {
    await openCityScreen();
    fireEvent.change(nameInput(), { target: { value: 'The Corner Café (draft)' } });
    const setSpy = vi
      .spyOn(platform.city, 'write')
      .mockRejectedValueOnce(new Error('quota exceeded'));

    fireEvent.click(screen.getByRole('button', { name: 'Save all' }));

    expect(await screen.findByText('Could not save the city: quota exceeded')).toBeInTheDocument();
    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(useCity.getState().city?.places[0]?.name).toBe('The Corner Café');
    expect(nameInput()).toHaveValue('The Corner Café (draft)');
    expect(within(selectedOption()).getByText('Unsaved')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save all' })).toBeEnabled();
    expect(headerButton('Save place')).toBeEnabled();
  });

  it('generates a place from a prompt in the background, then lets the player review and save it', async () => {
    await openCityScreen();
    const dialog = openAddPlaceDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: /Generate from prompt/ }));
    expect(
      screen.getByRole('dialog', { name: 'Generate a place from prompt' }),
    ).toBeInTheDocument();
    const promptBox = screen.getByLabelText('Describe the place');
    expect(promptBox).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Generate place' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Describe the place first.');
    fireEvent.change(promptBox, { target: { value: 'A rooftop bar above a print shop.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate place' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/No story engine is connected/);
    fireEvent.click(screen.getByRole('button', { name: 'Open Settings' }));
    expect(useUI.getState().settingsOpen).toBe(true);
    useUI.setState({ settingsOpen: false });
    expect(
      screen.getByRole('dialog', { name: 'Generate a place from prompt' }),
    ).toBeInTheDocument();

    useSettings.getState().selectConnection('openai');
    const respond: { resolve?: (value: ReturnType<typeof replies>[number]) => void } = {};
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          respond.resolve = resolve;
        }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Generate place' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const jobs = await screen.findByLabelText('Background work');
    expect(jobs).toHaveTextContent('Generating a place from your prompt…');
    // The job note is cut; the bar only shows the job label and Cancel.
    expect(jobs).not.toHaveTextContent('Runs in the background');
    expect(within(jobs).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    await waitFor(() => expect(requestSpy).toHaveBeenCalledTimes(1));

    const firstBody = JSON.parse(requestSpy.mock.calls[0]![0].body ?? '{}');
    expect(requestSpy.mock.calls[0]![0].url).toBe('https://api.openai.com/v1/chat/completions');
    expect(firstBody.messages[0].role).toBe('system');
    expect(firstBody.messages[0].content).toContain('"place"');
    expect(firstBody.messages[0].content).toContain('set in {{city}}');
    expect(firstBody.messages[0].content).toMatch(/never write "Lantern City"/i);
    expect(firstBody.messages[0].content).toContain('coffee (Coffee)');
    expect(firstBody.messages[1].role).toBe('user');
    expect(firstBody.messages[1].content).toContain('Create one new place for {{city}}');
    expect(firstBody.messages[1].content).toContain('A rooftop bar above a print shop.');
    expect(firstBody.messages[1].content).toContain('The Corner Café');

    // The player keeps editing while the request runs; selection is not stolen.
    fireEvent.change(nameInput(), { target: { value: 'The Corner Café (editing)' } });
    expect(nameInput()).toHaveValue('The Corner Café (editing)');
    expect(screen.getByLabelText('Background work')).toBeInTheDocument();

    respond.resolve!(
      replies(
        JSON.stringify({
          place: {
            name: 'The Glasshouse Rooftop',
            backdrop: 'bar',
            icon: 'drink',
            color: '#B99BD9',
            summary: 'A rooftop bar under a glass roof.',
            description: 'Up a creaking stairwell, string lights sway over mismatched chairs.',
          },
        }),
      )[0]!,
    );

    await screen.findByText(/Generated “The Glasshouse Rooftop” from your prompt/);
    expect(screen.queryByLabelText('Background work')).not.toBeInTheDocument();
    expect(selectedOption()).toHaveTextContent('The Corner Café (editing)');
    expect(nameInput()).toHaveValue('The Corner Café (editing)');
    expect(screen.getByRole('option', { name: /The Glasshouse Rooftop/ })).toHaveTextContent('New');
    expect(screen.getByRole('button', { name: 'Review' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    expect(selectedOption()).toHaveTextContent('The Glasshouse Rooftop');
    expect(nameInput()).toHaveValue('The Glasshouse Rooftop');
    expect(colorInput()).toHaveValue('#b99bd9');
    expect(summaryInput()).toHaveValue('A rooftop bar under a glass roof.');
    expect(descriptionInput()).toHaveValue(
      'Up a creaking stairwell, string lights sway over mismatched chairs.',
    );
    expect(iconButton()).toHaveAttribute('data-icon', 'drink');
    expect(within(editorPane()).getByRole('button', { name: 'Discard' })).toBeEnabled();

    fireEvent.click(headerButton('Save place'));
    await waitFor(() =>
      expect(
        screen.getByText('Saved “The Glasshouse Rooftop” to the city library.'),
      ).toBeInTheDocument(),
    );
    const stored = await readStoredCity();
    expect(stored!.places).toHaveLength(9);
    expect(stored!.places[8]).toMatchObject({
      id: 'the_glasshouse_rooftop',
      name: 'The Glasshouse Rooftop',
      backdrop: 'bar',
      icon: 'drink',
      color: '#b99bd9',
      summary: 'A rooftop bar under a glass roof.',
      description: 'Up a creaking stairwell, string lights sway over mismatched chairs.',
    });
    // The other edit was not part of the individual save and stays dirty.
    expect(stored!.places[0]!.name).toBe('The Corner Café');
    expect(screen.getByRole('button', { name: 'Save all' })).toBeEnabled();
  });

  it('lets the player cancel a background generation, guards leaving while it runs, and reports provider errors', async () => {
    await openCityScreen();
    useSettings.getState().selectConnection('openai');

    const startGeneration = (prompt: string) => {
      const dialog = openAddPlaceDialog();
      fireEvent.click(within(dialog).getByRole('button', { name: /Generate from prompt/ }));
      fireEvent.change(screen.getByLabelText('Describe the place'), {
        target: { value: prompt },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Generate place' }));
    };

    const captured: { signal?: AbortSignal } = {};
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementationOnce(
      (req) =>
        new Promise((_resolve, reject) => {
          captured.signal = req.signal;
          req.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    startGeneration('A night market under the bridge.');
    const jobs = await screen.findByLabelText('Background work');
    expect(jobs).toHaveTextContent('Generating a place from your prompt…');

    // Leaving with a request running asks first.
    fireEvent.click(screen.getByRole('button', { name: 'Main Menu' }));
    const leave = screen.getByRole('dialog', { name: 'Leave while a request is running?' });
    expect(leave).toHaveTextContent(
      'A background request is still running and will be cancelled if you leave.',
    );
    fireEvent.click(within(leave).getByRole('button', { name: 'Stay' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Background work')).toBeInTheDocument();

    // Cancel from the background bar aborts the request and adds no draft.
    fireEvent.click(
      within(screen.getByLabelText('Background work')).getByRole('button', { name: 'Cancel' }),
    );
    expect(screen.queryByLabelText('Background work')).not.toBeInTheDocument();
    expect(screen.getByText('Background request cancelled.')).toBeInTheDocument();
    expect(captured.signal?.aborted).toBe(true);
    expect(options()).toHaveLength(8);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // A provider failure surfaces as an error notice and leaves no draft.
    requestSpy.mockResolvedValueOnce({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ error: { message: 'Incorrect API key' } }),
    });
    startGeneration('A tiny library annex.');
    expect(await screen.findByText('Provider error (401): Incorrect API key')).toBeInTheDocument();
    expect(screen.queryByLabelText('Background work')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(options()).toHaveLength(8);
  });

  it('uploads one background per time of day, saves the images in the place folder, and prunes replaced/removed files', async () => {
    await openCityScreen();
    const group = screen.getByRole('group', { name: 'Place backgrounds' });
    expect(
      [...group.querySelectorAll<HTMLElement>('[data-slot]')].map((card) => card.dataset.slot),
    ).toEqual(['morning', 'afternoon', 'evening']);
    for (const label of ['Morning', 'Afternoon', 'Evening']) {
      const input = screen.getByLabelText(`${label} background image`);
      expect(input).toHaveAttribute('type', 'file');
      expect(input).toHaveAttribute('accept', 'image/*');
    }

    uploadBackground('Morning', 'window.png');
    expect(within(bgSlot('Morning')).getByText('window.png · unsaved')).toBeInTheDocument();
    expect(within(bgSlot('Morning')).getByAltText('Morning background preview')).toHaveAttribute(
      'src',
      expect.stringMatching(/^blob:/),
    );
    expect(within(bgSlot('Morning')).getByText('Replace')).toBeInTheDocument();
    expect(within(selectedOption()).getByText('Unsaved')).toBeInTheDocument();
    expect(headerButton('Save place')).toBeEnabled();

    // Replacing the same slot keeps a single image per time of day.
    uploadBackground('Morning', 'window-2.jpg', 'image/jpeg', 'morning-bytes');
    expect(within(bgSlot('Morning')).queryByText('window.png · unsaved')).not.toBeInTheDocument();
    expect(within(bgSlot('Morning')).getByText('window-2.jpg · unsaved')).toBeInTheDocument();
    expect(within(bgSlot('Morning')).getAllByRole('img')).toHaveLength(1);

    // A non-image file is refused without touching the slot.
    uploadBackground('Afternoon', 'notes.txt', 'text/plain');
    expect(
      screen.getByText('Choose an image file (PNG, JPEG, WebP, GIF, SVG or AVIF).'),
    ).toBeInTheDocument();
    expect(within(bgSlot('Afternoon')).queryByRole('img')).not.toBeInTheDocument();
    expect(
      within(bgSlot('Afternoon')).queryByRole('button', { name: 'Remove' }),
    ).not.toBeInTheDocument();

    uploadBackground('Evening', 'evening.png', 'image/png', 'evening-bytes');
    fireEvent.click(headerButton('Save place'));
    await waitFor(() =>
      expect(screen.getByText('Saved “The Corner Café” to the city library.')).toBeInTheDocument(),
    );

    expect(await platform.places.listImages('corner_cafe')).toEqual(['evening.png', 'morning.jpg']);
    expect(await (await platform.places.readImage('corner_cafe', 'morning.jpg'))!.text()).toBe(
      'morning-bytes',
    );
    expect(await (await platform.places.readImage('corner_cafe', 'evening.png'))!.text()).toBe(
      'evening-bytes',
    );
    let stored = await readStoredCity();
    expect(stored!.places[0]!.images.map((image) => [image.time, image.file])).toEqual([
      ['morning', 'morning.jpg'],
      ['evening', 'evening.png'],
    ]);
    const placeJson = JSON.parse((await platform.places.readJson('corner_cafe'))!) as {
      images: unknown[];
    };
    expect(placeJson.images).toHaveLength(2);
    // Saved drafts now show the stored files as existing images.
    expect(within(bgSlot('Morning')).getByText('morning.jpg')).toBeInTheDocument();
    expect(within(bgSlot('Morning')).getByAltText('Morning background')).toBeInTheDocument();
    expect(within(selectedOption()).queryByText('Unsaved')).not.toBeInTheDocument();
    expect(headerButton('Save place')).toBeDisabled();

    // Removing the evening background and replacing the morning one prunes old files on save.
    removeBackground('Evening');
    expect(within(bgSlot('Evening')).queryByRole('img')).not.toBeInTheDocument();
    expect(within(selectedOption()).getByText('Unsaved')).toBeInTheDocument();
    uploadBackground('Morning', 'dawn.webp', 'image/webp', 'dawn-bytes');
    fireEvent.click(headerButton('Save place'));
    await waitFor(() =>
      expect(within(bgSlot('Morning')).getByText('morning.webp')).toBeInTheDocument(),
    );
    expect(await platform.places.listImages('corner_cafe')).toEqual(['morning.webp']);
    expect(await (await platform.places.readImage('corner_cafe', 'morning.webp'))!.text()).toBe(
      'dawn-bytes',
    );
    stored = await readStoredCity();
    expect(stored!.places[0]!.images.map((image) => [image.time, image.file])).toEqual([
      ['morning', 'morning.webp'],
    ]);
  });

  it('renames a place folder with its backgrounds and duplicates backgrounds into a new place', async () => {
    await openCityScreen();
    uploadBackground('Afternoon', 'terrace.png', 'image/png', 'terrace-bytes');
    fireEvent.click(headerButton('Save place'));
    await waitFor(() =>
      expect(within(bgSlot('Afternoon')).getByText('afternoon.png')).toBeInTheDocument(),
    );
    expect(await platform.places.listImages('corner_cafe')).toEqual(['afternoon.png']);

    // Editing the ID renames the persisted folder on save, carrying existing images.
    fireEvent.change(idInput(), { target: { value: 'Bad-Id' } });
    fireEvent.click(headerButton('Save place'));
    expect(
      await screen.findByText('Fix the highlighted fields before saving.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Use lowercase letters, digits and underscores, starting with a letter (max 48 characters).',
      ),
    ).toBeInTheDocument();
    expect(await platform.places.listIds()).toContain('corner_cafe');
    expect(await platform.places.listIds()).not.toContain('Bad-Id');

    fireEvent.change(idInput(), { target: { value: 'marlowe_park' } });
    fireEvent.click(headerButton('Save place'));
    expect(
      await screen.findByText('This place id is already used by another place.'),
    ).toBeInTheDocument();
    expect(await platform.places.listIds()).toContain('corner_cafe');
    expect(await platform.places.listImages('corner_cafe')).toEqual(['afternoon.png']);

    fireEvent.change(idInput(), { target: { value: 'corner_cafe_annex' } });
    fireEvent.click(headerButton('Save place'));
    await waitFor(() =>
      expect(screen.getByText('Saved “The Corner Café” to the city library.')).toBeInTheDocument(),
    );
    expect(await platform.places.listIds()).not.toContain('corner_cafe');
    expect(await platform.places.listIds()).toContain('corner_cafe_annex');
    expect(await platform.places.listImages('corner_cafe_annex')).toEqual(['afternoon.png']);
    expect(
      await (await platform.places.readImage('corner_cafe_annex', 'afternoon.png'))!.text(),
    ).toBe('terrace-bytes');
    expect(await platform.places.listImages('corner_cafe')).toEqual([]);
    expect(selectedOption()).toHaveTextContent('The Corner Café');
    expect(within(bgSlot('Afternoon')).getByText('afternoon.png')).toBeInTheDocument();
    expect(idInput()).toHaveValue('corner_cafe_annex');

    // Duplicate: existing backgrounds are copied as pending uploads and saved into the copy's folder.
    fireEvent.click(headerButton('Duplicate'));
    await waitFor(() => expect(options()).toHaveLength(9));
    expect(selectedOption()).toHaveTextContent('The Corner Café (copy)');
    await waitFor(() =>
      expect(within(bgSlot('Afternoon')).getByText('terrace.png · unsaved')).toBeInTheDocument(),
    );
    fireEvent.click(headerButton('Save place'));
    await waitFor(() =>
      expect(
        screen.getByText('Saved “The Corner Café (copy)” to the city library.'),
      ).toBeInTheDocument(),
    );
    const stored = await readStoredCity();
    const copy = stored!.places.find((place) => place.name === 'The Corner Café (copy)')!;
    expect(copy.id).toBe('the_corner_cafe_copy');
    expect(copy.images.map((image) => [image.time, image.file])).toEqual([
      ['afternoon', 'afternoon.png'],
    ]);
    expect(await platform.places.listImages(copy.id)).toEqual(['afternoon.png']);
    expect(await (await platform.places.readImage(copy.id, 'afternoon.png'))!.text()).toBe(
      'terrace-bytes',
    );
    expect(await platform.places.listImages('corner_cafe_annex')).toEqual(['afternoon.png']);
  });

  it('adds, validates, saves, reverts and duplicates minor characters tied to a place', async () => {
    await openCityScreen();
    expect(screen.getByText('No minor characters for this place yet.')).toBeInTheDocument();
    expect(headerButton('+ Add minor character')).toBeEnabled();

    // Adding a blank row marks the place dirty; saving shows required errors.
    fireEvent.click(headerButton('+ Add minor character'));
    const minorList = () => screen.getByRole('list', { name: 'Minor characters' });
    expect(within(minorList()).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByLabelText('Minor character 1 name')).toHaveAttribute(
      'placeholder',
      'e.g. Mira',
    );
    const summaryField = screen.getByLabelText('Minor character 1 summary');
    expect(summaryField).toHaveAttribute(
      'placeholder',
      'Appearance, relationship to this place, and personality.',
    );
    expect(summaryField).toHaveAttribute('maxlength', '200');
    expect(within(selectedOption()).getByText('Unsaved')).toBeInTheDocument();
    fireEvent.click(headerButton('Save place'));
    expect(await screen.findByText('Name is required.')).toBeInTheDocument();
    expect(screen.getByText('Summary is required.')).toBeInTheDocument();
    expect(await platform.places.readJson('corner_cafe')).toBeNull();

    // Fill and save: the minor character persists inside Data/Places/<id>/place.json.
    fireEvent.change(screen.getByLabelText('Minor character 1 name'), {
      target: { value: '  Mira  ' },
    });
    fireEvent.change(summaryField, {
      target: {
        value: 'Flour-dusted apron, runs the early shift, dry and generous with regulars.',
      },
    });
    expect(screen.getByRole('button', { name: 'Remove minor character Mira' })).toBeInTheDocument();
    fireEvent.click(headerButton('Save place'));
    await waitFor(() =>
      expect(screen.getByText('Saved “The Corner Café” to the city library.')).toBeInTheDocument(),
    );
    const stored = await readStoredCity();
    const savedCorner = stored!.places.find((place) => place.id === 'corner_cafe')!;
    expect(savedCorner.minorCharacters).toEqual([
      {
        id: 'mc_character',
        name: 'Mira',
        summary: 'Flour-dusted apron, runs the early shift, dry and generous with regulars.',
      },
    ]);
    const placeJson = JSON.parse((await platform.places.readJson('corner_cafe'))!) as {
      minorCharacters: unknown;
    };
    expect(placeJson.minorCharacters).toEqual(savedCorner.minorCharacters);

    // Reverting an unsaved minor-character edit restores the saved list.
    fireEvent.click(screen.getByRole('button', { name: 'Remove minor character Mira' }));
    expect(screen.getByText('No minor characters for this place yet.')).toBeInTheDocument();
    expect(within(selectedOption()).getByText('Unsaved')).toBeInTheDocument();
    fireEvent.click(headerButton('Revert changes'));
    expect(within(minorList()).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByLabelText('Minor character 1 name')).toHaveValue('Mira');

    // Duplicating the place copies its minor characters into the new place.
    fireEvent.click(headerButton('Duplicate'));
    await waitFor(() => expect(options()).toHaveLength(9));
    fireEvent.click(headerButton('Save place'));
    await waitFor(() =>
      expect(
        screen.getByText('Saved “The Corner Café (copy)” to the city library.'),
      ).toBeInTheDocument(),
    );
    const withCopy = await readStoredCity();
    const copy = withCopy!.places.find((place) => place.name === 'The Corner Café (copy)')!;
    expect(copy.minorCharacters).toEqual([
      {
        id: 'mc_character',
        name: 'Mira',
        summary: 'Flour-dusted apron, runs the early shift, dry and generous with regulars.',
      },
    ]);
  });

  it('keeps .zip import inside the Add place modal and export on the place editor instead of the header', async () => {
    await openCityScreen();
    expect(screen.queryByRole('button', { name: 'Import .zip' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export .zip' })).not.toBeInTheDocument();
    const dialog = openAddPlaceDialog();
    expect(within(dialog).getByRole('button', { name: /Import \.zip/ })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(headerButton('Export place .zip')).toBeEnabled();
  });

  it('imports places and images from a .zip archive without overwriting existing ids', async () => {
    await openCityScreen();
    const importedCorner = {
      schemaVersion: 1,
      id: 'corner_cafe',
      name: 'Corner Cafe Imported',
      backdrop: 'cafe',
      icon: 'coffee',
      color: '#e0a066',
      summary: 'An imported cafe in Lantern City.',
      description: 'A cozy imported cafe in Lantern City.',
      images: [
        {
          id: 'img_morning',
          time: 'morning',
          file: 'morning.png',
          name: 'morning.png',
          mime: 'image/png',
          size: 13,
          addedAt: 1,
        },
      ],
      minorCharacters: [],
    };
    const arcade = {
      schemaVersion: 1,
      id: 'moonlit_arcade',
      name: 'Moonlit Arcade',
      backdrop: 'cafe',
      icon: 'pin',
      color: '#8fd3ff',
      summary: 'Neon cabinets humming late.',
      description: 'A narrow arcade of humming cabinets and neon in {{city}}.',
      images: [],
      minorCharacters: [],
    };
    const archive = zipSync({
      'corner_cafe/place.json': u8(JSON.stringify(importedCorner)),
      'corner_cafe/images/morning.png': u8('imported-bg'),
      'moonlit_arcade/place.json': u8(JSON.stringify(arcade)),
    });
    const pickSpy = vi.spyOn(platform.files, 'pickFiles').mockResolvedValueOnce([
      {
        name: 'places.zip',
        mime: 'application/zip',
        bytes: bytesOf(archive),
      },
    ]);

    startArchiveImport();

    await waitFor(() =>
      expect(screen.getByRole('option', { name: /Moonlit Arcade/ })).toBeInTheDocument(),
    );
    expect(pickSpy).toHaveBeenCalledWith(
      expect.objectContaining({ extensions: ['zip'], mimeTypes: ['application/zip'] }),
    );
    expect(options()).toHaveLength(10);
    expect(await platform.places.listIds()).toContain('corner_cafe_2');
    expect(await platform.places.listIds()).toContain('moonlit_arcade');
    const existingCorner = JSON.parse((await platform.places.readJson('corner_cafe'))!) as {
      name: string;
    };
    expect(existingCorner.name).toBe(
      DEFAULT_CITY.places.find((place) => place.id === 'corner_cafe')!.name,
    );
    const importedCornerJson = JSON.parse((await platform.places.readJson('corner_cafe_2'))!) as {
      id: string;
      name: string;
      description: string;
    };
    expect(importedCornerJson).toMatchObject({
      id: 'corner_cafe_2',
      name: 'Corner Cafe Imported',
      description: 'A cozy imported cafe in {{city}}.',
    });
    expect(await (await platform.places.readImage('corner_cafe_2', 'morning.png'))!.text()).toBe(
      'imported-bg',
    );
    const stored = await readStoredCity();
    expect(stored.places).toHaveLength(10);
    expect(stored.places.some((place) => place.id === 'moonlit_arcade')).toBe(true);
    expect(useGame.getState().library.places).toBe(10);
    expect(selectedOption()).toHaveTextContent('Corner Cafe Imported');
    expect(screen.getByRole('status')).toHaveTextContent('Imported 2 places from places.zip.');
  });

  it('exports the selected saved place with its backgrounds as a .zip and requires saved edits first', async () => {
    await openCityScreen();
    const exportButton = () => headerButton('Export place .zip');
    expect(exportButton()).toBeEnabled();

    uploadBackground('Morning', 'window.png', 'image/png', 'window-bytes');
    expect(exportButton()).toBeDisabled();
    fireEvent.click(headerButton('Save place'));
    await waitFor(() => expect(exportButton()).toBeEnabled());

    const saveSpy = vi.spyOn(platform.files, 'saveFile').mockImplementation(() => undefined);
    fireEvent.click(exportButton());
    await waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(1));
    expect(saveSpy.mock.calls[0]![0]).toBe('corner_cafe.zip');
    expect(saveSpy.mock.calls[0]![2]).toBe('application/zip');
    const files = unzipSync(await readBlobBytes(saveSpy.mock.calls[0]![1] as Blob));
    expect(Object.keys(files).sort()).toEqual([
      'corner_cafe/images/morning.png',
      'corner_cafe/place.json',
    ]);
    expect(strFromU8(files['corner_cafe/images/morning.png']!)).toBe('window-bytes');
    const exportedPlace = JSON.parse(strFromU8(files['corner_cafe/place.json']!)) as Record<
      string,
      unknown
    >;
    expect(exportedPlace).toMatchObject({ id: 'corner_cafe' });
    expect(exportedPlace).not.toHaveProperty('order');
    expect(exportedPlace).not.toHaveProperty('map');
    expect(await screen.findByRole('status')).toHaveTextContent(
      /Exported .* to corner_cafe\.zip\./,
    );

    fireEvent.change(nameInput(), { target: { value: 'Corner Edited' } });
    expect(exportButton()).toBeDisabled();
  });

  it('shows an alert for an unreadable place .zip archive and imports nothing', async () => {
    await openCityScreen();
    const notZip = u8('not a zip');
    vi.spyOn(platform.files, 'pickFiles').mockResolvedValueOnce([
      {
        name: 'broken.zip',
        mime: 'application/zip',
        bytes: bytesOf(notZip),
      },
    ]);

    startArchiveImport();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not import broken.zip: That file is not a readable .zip archive.',
    );
    expect(options()).toHaveLength(8);
    expect(await platform.places.listIds()).toEqual([]);
    expect(await platform.city.read()).toBeNull();
  });

  it('imports places from several .zip archives at once and avoids collisions between them', async () => {
    await openCityScreen();
    const makePlace = (id: string, name: string) => ({
      schemaVersion: 1,
      id,
      name,
      backdrop: 'cafe',
      icon: 'pin',
      color: '#8fd3ff',
      summary: 'A small stop in {{city}}.',
      description: 'A small stop in {{city}} where people linger.',
      images: [],
      minorCharacters: [],
    });
    const first = zipSync({
      'harbor_kiosk/place.json': u8(JSON.stringify(makePlace('harbor_kiosk', 'Harbor Kiosk'))),
    });
    const second = zipSync({
      'harbor_kiosk/place.json': u8(JSON.stringify(makePlace('harbor_kiosk', 'Harbor Kiosk Two'))),
      'night_market/place.json': u8(JSON.stringify(makePlace('night_market', 'Night Market'))),
    });
    const pickSpy = vi.spyOn(platform.files, 'pickFiles').mockResolvedValueOnce([
      { name: 'first.zip', mime: 'application/zip', bytes: bytesOf(first) },
      { name: 'second.zip', mime: 'application/zip', bytes: bytesOf(second) },
    ]);

    startArchiveImport();

    await waitFor(() =>
      expect(screen.getByRole('option', { name: /Night Market/ })).toBeInTheDocument(),
    );
    expect(pickSpy).toHaveBeenCalledWith(
      expect.objectContaining({ extensions: ['zip'], mimeTypes: ['application/zip'] }),
    );
    expect(options()).toHaveLength(11);
    expect(await platform.places.listIds()).toEqual(
      expect.arrayContaining(['harbor_kiosk', 'harbor_kiosk_2', 'night_market']),
    );
    const firstJson = JSON.parse((await platform.places.readJson('harbor_kiosk'))!) as {
      name: string;
      order: number;
    };
    const secondJson = JSON.parse((await platform.places.readJson('harbor_kiosk_2'))!) as {
      id: string;
      name: string;
      order: number;
    };
    const thirdJson = JSON.parse((await platform.places.readJson('night_market'))!) as {
      name: string;
      order: number;
    };
    expect(firstJson).toMatchObject({ name: 'Harbor Kiosk', order: 8 });
    expect(secondJson).toMatchObject({ id: 'harbor_kiosk_2', name: 'Harbor Kiosk Two', order: 9 });
    expect(thirdJson).toMatchObject({ name: 'Night Market', order: 10 });
    const stored = await readStoredCity();
    expect(stored.places).toHaveLength(11);
    expect(useGame.getState().library.places).toBe(11);
    expect(selectedOption()).toHaveTextContent('Harbor Kiosk');
    expect(screen.getByRole('status')).toHaveTextContent('Imported 3 places from 2 archives.');
  });

  it('keeps importing valid place archives and reports failed ones when several are picked', async () => {
    await openCityScreen();
    const kiosk = {
      schemaVersion: 1,
      id: 'harbor_kiosk',
      name: 'Harbor Kiosk',
      backdrop: 'cafe',
      icon: 'pin',
      color: '#8fd3ff',
      summary: 'A small stop in {{city}}.',
      description: 'A small stop in {{city}} where people linger.',
      images: [],
      minorCharacters: [],
    };
    const good = zipSync({ 'harbor_kiosk/place.json': u8(JSON.stringify(kiosk)) });
    vi.spyOn(platform.files, 'pickFiles').mockResolvedValueOnce([
      { name: 'good.zip', mime: 'application/zip', bytes: bytesOf(good) },
      { name: 'broken.zip', mime: 'application/zip', bytes: bytesOf(u8('not a zip')) },
    ]);

    startArchiveImport();

    await waitFor(() =>
      expect(screen.getByRole('option', { name: /Harbor Kiosk/ })).toBeInTheDocument(),
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Imported 1 place from 1 of 2 archives.');
    expect(alert).toHaveTextContent(
      'Could not import broken.zip: That file is not a readable .zip archive.',
    );
    expect(options()).toHaveLength(9);
    expect(await platform.places.listIds()).toContain('harbor_kiosk');
    expect(await readStoredCity()).toMatchObject({
      places: expect.arrayContaining([expect.objectContaining({ id: 'harbor_kiosk' })]),
    });
    expect(await readStoredCity()).not.toBeNull();
    expect(useGame.getState().library.places).toBe(9);
  });

  it('keeps unsaved backgrounds dirty until reverted, discarded, or left with confirmation', async () => {
    await openCityScreen();
    uploadBackground('Evening', 'lights.png');
    expect(within(selectedOption()).getByText('Unsaved')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save all' })).toBeEnabled();
    fireEvent.click(headerButton('Revert changes'));
    expect(within(bgSlot('Evening')).queryByRole('img')).not.toBeInTheDocument();
    expect(within(selectedOption()).queryByText('Unsaved')).not.toBeInTheDocument();
    expect(screen.getByText('Reverted changes to “The Corner Café”.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save all' })).toBeDisabled();

    // Leaving with only a pending background asks first.
    uploadBackground('Morning', 'window.png');
    fireEvent.click(screen.getByRole('button', { name: 'Main Menu' }));
    const dialog = screen.getByRole('dialog', { name: 'Leave with unsaved changes?' });
    expect(dialog).toHaveTextContent(
      'Your changes to the city’s default setup and places will be discarded',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
    expect(within(bgSlot('Morning')).getByText('window.png · unsaved')).toBeInTheDocument();

    // Revert all also drops pending backgrounds.
    fireEvent.click(screen.getByRole('button', { name: 'Revert all' }));
    expect(within(bgSlot('Morning')).queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('Reverted to the saved city.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save all' })).toBeDisabled();

    // A new draft with a pending background can be discarded.
    addBlankPlace();
    uploadBackground('Evening', 'rooftop.png');
    fireEvent.click(within(editorPane()).getByRole('button', { name: 'Discard' }));
    expect(options()).toHaveLength(8);
    expect(screen.getByText('Draft discarded.')).toBeInTheDocument();
    expect(await platform.places.listIds()).toEqual([]);
    expect(await platform.city.read()).toBeNull();
  });
});
