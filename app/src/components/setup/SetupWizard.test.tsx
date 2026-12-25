import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { platform } from '@/platform';
import { PLACE_ICON_IDS, createDefaultCity, type CityRecord } from '@/city/city';
import { createEmptyBible, type CharacterRecord } from '@/characters/bible';
import { shiftCalendarDate } from '@/characters/calendar';
import { normalizeSettings } from '@/schemas';
import { loadSetupSession } from '@/repositories/setupSessionRepo';
import { loadActiveSaveId, loadGameSave } from '@/repositories/saveRepo';
import { useCharacters } from '@/store/charactersStore';
import { useCity } from '@/store/cityStore';
import { useGame } from '@/store/gameStore';
import { useSettings } from '@/store/settingsStore';
import { useUI } from '@/store/uiStore';
import {
  DEFAULT_PACE,
  DEFAULT_TONE,
  PACES,
  TONES,
  todayIsoDate,
} from '@/wizard/setup';
import { SetupWizard } from './SetupWizard';

function makeCharacter(
  id: string,
  name: string,
  bio: string,
  accentColor = '#e0a066',
): CharacterRecord {
  return {
    id,
    bible: {
      ...createEmptyBible(),
      name,
      bio,
      accentColor,
      appearance: 'Tall, dark hair, easy smile.',
      statPreference: 'charm',
    },
    images: [],
    updatedAt: 1,
  };
}

const MAYA = makeCharacter(
  'maya_chen',
  'Maya Chen',
  'Runs the evening shift at the café.',
  '#e0a066',
);
const THEO = makeCharacter(
  'theo_park',
  'Theo Park',
  'Fixes bikes and plays chess in the park.',
  '#8fc4dd',
);
const RIN = makeCharacter(
  'rin_sato',
  'Rin Sato',
  'Keeps the night desk at the print shop.',
  '#b99bd9',
);

function constantCafeSummary(): string {
  return createDefaultCity(1).places[0]!.summary;
}

function runPlaceInput(label: 'Name' | 'Summary' | 'Description'): HTMLElement {
  // Use the place field ids so the per-minor-character Name/Summary fields inside the
  // same editor do not collide with the place's own fields.
  const ids = {
    Name: 'run-place-name',
    Summary: 'run-place-summary',
    Description: 'run-place-description',
  } as const;
  const editor = screen.getByLabelText('Run-only place editor');
  const input = editor.querySelector<HTMLElement>(`#${ids[label]}`);
  if (!input) throw new Error(`Missing run place field ${label}`);
  return input;
}

function reply(content: string) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
  };
}

/** Extract the display name from a Markdown character profile section. */
function echoCharacterName(user: string): string {
  return user.match(/^## Character: (.+?)(?: \(|$)/m)?.[1]?.trim() || 'Character';
}

/** Extract the location name from the Markdown ## Location section. */
function echoLocationName(user: string): string {
  return user.match(/^\*\*Name:\*\* (.+)$/m)?.[1]?.trim() || 'Location';
}

/** Echo-style mock reply for the Generate step: minors per location, homes, light calendars. */
function echoGenerationResponse(req: { body?: string }) {
  const body = JSON.parse(req.body ?? '{}') as {
    messages?: { role: string; content: string }[];
  };
  const system = body.messages?.[0]?.content ?? '';
  const user = body.messages?.find((message) => message.role === 'user')?.content ?? '';
  const name = echoCharacterName(user);
  const openingWeek = user.match(/## Opening Week\n\n([\s\S]*?)(?:\n\n|$)/)?.[1] ?? '';
  const openingDates = [...openingWeek.matchAll(/(\d{4}-\d{2}-\d{2})/g)].map((match) => match[1]!);
  const onceDate = openingDates[2] ?? openingDates[0] ?? todayIsoDate();
  let content = '{}';
  if (system.includes('ambient background regulars')) {
    content = JSON.stringify({
      minorCharacters: [
        {
          name: `Mina of ${echoLocationName(user)}`,
          summary: 'Behind the counter, warm and brisk.',
        },
      ],
    });
  } else if (system.includes('short cast summary')) {
    content = JSON.stringify({
      summary: `${name} keeps a steady routine in St. Clair Falls and notices more than they say. They are slow to ask for help. They are saving for something they have not named.`,
    });
  } else if (system.includes('opening narration')) {
    content = JSON.stringify({
      messages: [
        {
          speaker: 'narrator',
          mood: null,
          message: 'You wake in a half-unpacked apartment as St. Clair Falls stirs outside.',
        },
        {
          speaker: 'narrator',
          mood: null,
          message: 'A tram bell rings below the window.',
        },
        {
          speaker: 'narrator',
          mood: null,
          message: 'The day is open.',
        },
      ],
    });
  } else if (system.includes('character home place')) {
    content = JSON.stringify({
      home: {
        name: `${name}'s Place`,
        summary: 'A small, lived-in home.',
        description: 'A cozy residence shaped by the character’s routines.',
      },
    });
  } else if (system.includes('seasonal local events')) {
    const assignedDates = [...user.matchAll(/^\* (\d{4}-\d{2}-\d{2}) \(/gm)].map((m) => m[1]!);
    content = JSON.stringify({
      events: assignedDates.map((date, idx) => ({
        date,
        title: `St. Clair Falls Event ${idx + 1}`,
        detail: `A seasonal gathering on ${date}.`,
        locationId: 'granite_and_pour',
      })),
    });
  } else if (system.includes('reacts to this season')) {
    const dateIds = [...user.matchAll(/^\* id: ([^ |]+)/gm)].map((m) => m[1]!);
    const overrides: Record<string, { mode: string; note?: string }> = {};
    for (const id of dateIds) {
      overrides[id] = { mode: 'ignore', note: 'Normal routine.' };
    }
    content = JSON.stringify({ overrides });
  } else if (system.includes('weekly default schedule')) {
    content = JSON.stringify({
      schedule: {
        monday: {
          evening: { location: 'granite_and_pour', activity: `${name} evening shift` },
        },
      },
      calendar: [
        {
          kind: 'once',
          attendees: [],
          date: onceDate,
          time: 'afternoon',
          title: `${name} hobby afternoon`,
          detail: 'Time for a regular hobby.',
          summary: '',
          locationId: null,
          newLocation: true,
        },
      ],
    });
  }
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
  };
}

function installGenerationEchoMock() {
  act(() => useSettings.getState().selectConnection('openai'));
  return vi
    .spyOn(platform.http, 'request')
    .mockImplementation(async (req) => echoGenerationResponse(req));
}

/** On the Generate step: click Generate All, wait for completion, then Next. */
async function runGenerationEcho(): Promise<void> {
  clickButton('Generate All');
  await screen.findByText('Details generated \u2014 Review is ready.', undefined, {
    timeout: 10000,
  });
  goNext();
}

/** Tick every available checkbox in a dialog (up to maxCount) and confirm. */
function addAllAvailableInDialog(dialogName: string, maxCount?: number): void {
  let dialog: HTMLElement | null = null;
  try {
    dialog = screen.getByRole('dialog', { name: dialogName });
  } catch {
    dialog = null;
  }
  if (!dialog) return;
  const boxes = within(dialog).queryAllByRole('checkbox');
  if (boxes.length === 0) {
    const close = within(dialog).queryByRole('button', { name: 'Close' });
    if (close) fireEvent.click(close);
    return;
  }
  // Batch the checkbox clicks so the heavy wizard tree renders once.
  act(() => {
    for (const box of boxes.slice(0, maxCount ?? boxes.length)) {
      (box as HTMLElement).click();
    }
  });
  fireEvent.click(within(dialog).getByRole('button', { name: /^Add selected/ }));
}

/**
 * Open the wizard pre-populated with the full library (all places up to the
 * 50 cap, all characters) for tests focused on steps other than the empty
 * default state. Rendering without initialSelection starts empty.
 */
async function openWizard() {
  const city = useCity.getState().city;
  const records = useCharacters.getState().records;
  const view = render(
    <SetupWizard
      initialSelection={{
        placeIds: (city?.places ?? []).map((place) => place.id),
        characterIds: records.map((record) => record.id),
      }}
    />,
  );
  await screen.findByRole('heading', { level: 2, name: 'The City' });
  return view;
}

function stepTitle(): string {
  return screen.getByRole('heading', { level: 2 }).textContent ?? '';
}

function clickButton(name: string | RegExp): void {
  fireEvent.click(screen.getByRole('button', { name }));
}

function goNext(): void {
  clickButton('Next');
}

function setStats(values: {
  fitness?: number;
  appearance?: number;
  smarts?: number;
  charm?: number;
}): void {
  const labels = {
    fitness: 'Fitness',
    appearance: 'Appearance',
    smarts: 'Smarts',
    charm: 'Charm',
  } as const;
  for (const key of ['fitness', 'appearance', 'smarts', 'charm'] as const) {
    const value = values[key];
    if (value === undefined) continue;
    fireEvent.change(screen.getByRole('slider', { name: `Adjust ${labels[key]}` }), {
      target: { value: String(value) },
    });
  }
}

function allocateBalancedStats(): void {
  setStats({ fitness: 20, appearance: 15, smarts: 15, charm: 15 });
}

async function openRelationships(): Promise<void> {
  await openWizard();
  goNext(); // Characters
  goNext(); // Protagonist
  goNext(); // Character Sheet
  allocateBalancedStats();
  goNext(); // Tone & Pace
  goNext(); // Relationships
  expect(stepTitle()).toBe('Relationships');
}

function relationshipSettings(): HTMLElement {
  return screen.getByRole('region', { name: 'Relationship settings' });
}

function relationshipToggle(name: string): HTMLElement {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return within(relationshipSettings()).getByRole('button', {
    name: new RegExp(`^${escaped}(?:\\s|$)`),
  });
}

/** Relationship sections start collapsed; expand one by its heading (target name or Protagonist). */
function openRelationshipSection(name: string): void {
  const toggle = relationshipToggle(name);
  if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
}

function setCharacterList(records: CharacterRecord[]): void {
  useCharacters.setState({ records, loaded: true, loading: false, error: null });
}

beforeEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  useCity.setState({
    city: createDefaultCity(1),
    loaded: true,
    loading: false,
    error: null,
  });
  useCharacters.setState({
    records: [MAYA, THEO, RIN],
    loaded: true,
    loading: false,
    error: null,
  });
  useGame.setState({
    library: { places: 8, characters: 3 },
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

describe('SetupWizard', () => {
  it('opens from the Main Menu New Game button, shows all eight steps and The City defaults, and returns to menu', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'New Game' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'New Game' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 2, name: 'The City' })).toBeInTheDocument();
    expect(useUI.getState().screen).toBe('setup');
    expect(screen.getAllByText('Step 1 of 8')).toHaveLength(1);

    const rail = screen.getByLabelText('Setup steps');
    const items = within(rail).getAllByRole('listitem');
    expect(items).toHaveLength(10);
    expect(items.map((item) => item.textContent)).toEqual([
      '1The City',
      '2Characters',
      '3Protagonist',
      '4Character Sheet',
      '5Tone & Pace',
      '6Relationships',
      '7Generate',
      '8Review',
    ]);
    expect(within(items[0]!).getByRole('button')).toHaveAttribute('aria-current', 'step');
    // The Review chip is right-aligned at the end of the step header.
    expect(items[7]!.className).toMatch(/stepItemEnd/);

    // The city defaults are editable for this run only (not saved back to Data/city.json).
    const defaultCity = createDefaultCity(1);
    const cityNameInput = screen.getByLabelText(/^City name/);
    expect(cityNameInput).toHaveValue('St. Clair Falls');
    expect(cityNameInput).toHaveAttribute('maxlength', '80');
    const premiseInput = screen.getByLabelText(/^Premise/) as HTMLTextAreaElement;
    expect(premiseInput).toHaveValue(defaultCity.premise);
    expect(premiseInput.value).toContain('{{city}}');
    expect(premiseInput).toHaveAttribute('maxlength', '2000');
    expect(screen.getByLabelText(/^Style guide/)).toHaveValue(defaultCity.styleGuide);
    expect(screen.getByLabelText(/^Style guide/)).toHaveAttribute('maxlength', '4000');
    expect(screen.getByLabelText(/^Opening/)).toHaveValue(defaultCity.openingInstructions);
    expect(screen.getByLabelText(/^Opening/)).toHaveAttribute('maxlength', '2000');
    expect(screen.queryByText(/One fixed city/)).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'The city' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Choose 1–50 places/)).not.toBeInTheDocument();

    // Fresh runs default to no places or characters selected.
    expect(screen.queryByRole('list', { name: 'Places for this run' })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'No places in this run yet. Use + Add places to bring in somewhere from the city library.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('No place selected.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ Add places' })).toBeInTheDocument();

    // Add all starter places through the modal: shown as a master-detail list like Characters.
    fireEvent.click(screen.getByRole('button', { name: '+ Add places' }));
    addAllAvailableInDialog('Add places');
    const placeList = screen.getByRole('list', { name: 'Places for this run' });
    expect(within(placeList).getAllByRole('listitem')).toHaveLength(10);
    expect(within(placeList).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(
      within(placeList).getByRole('button', { name: 'Edit Granite & Pour for this run' }),
    ).toBeInTheDocument();
    expect(runPlaceInput('Name')).toHaveValue('Granite & Pour');
    expect(runPlaceInput('Summary')).toHaveValue(constantCafeSummary());
    const runEditor = screen.getByLabelText('Run-only place editor');
    expect(
      within(runEditor).getByRole('heading', { level: 4, name: 'Granite & Pour' }),
    ).toBeInTheDocument();
    // Clicking another card switches the run-copy editor.
    fireEvent.click(
      within(placeList).getByRole('button', { name: 'Edit Lower Falls Green for this run' }),
    );
    expect(runPlaceInput('Name')).toHaveValue('Lower Falls Green');
    fireEvent.click(
      within(placeList).getByRole('button', { name: 'Edit Granite & Pour for this run' }),
    );
    expect(runPlaceInput('Name')).toHaveValue('Granite & Pour');
    expect(runEditor).not.toHaveTextContent('Run copy:');
    expect(runEditor).not.toHaveTextContent('Edits apply only to this run');
    expect(screen.queryByText(/Edits apply only to this run/)).not.toBeInTheDocument();

    // The add-places modal reports when every library place is already in the run.
    fireEvent.click(screen.getByRole('button', { name: '+ Add places' }));
    const addPlacesDialog = screen.getByRole('dialog', { name: 'Add places' });
    expect(addPlacesDialog).toHaveTextContent(
      'Every place in the city library is already in this run.',
    );
    fireEvent.click(within(addPlacesDialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // The apartment home base moved to the Protagonist step (not shown on The City).
    expect(screen.queryByLabelText(/^Apartment name/)).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'First home' })).not.toBeInTheDocument();

    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
    goNext();
    expect(stepTitle()).toBe('Characters');
    expect(screen.getAllByText('Step 2 of 8')).toHaveLength(1);
    expect(
      within(within(rail).getAllByRole('listitem')[0]!).getByRole('button'),
    ).not.toHaveAttribute('aria-current');
    expect(within(within(rail).getAllByRole('listitem')[1]!).getByRole('button')).toHaveAttribute(
      'aria-current',
      'step',
    );
    // No cast is selected by default either.
    expect(screen.queryByRole('list', { name: 'Major cast' })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'No characters in the cast yet. Use + Add character to bring in someone from the library.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('No character selected.')).toBeInTheDocument();
    // Add the library cast through the modal.
    fireEvent.click(screen.getByRole('button', { name: '+ Add character' }));
    addAllAvailableInDialog('Add characters');
    expect(
      within(screen.getByRole('list', { name: 'Major cast' })).getAllByRole('listitem'),
    ).toHaveLength(3);

    // Protagonist step carries the apartment home base fields.
    goNext();
    expect(stepTitle()).toBe('Protagonist');
    expect(screen.getByRole('heading', { name: 'First home' })).toBeInTheDocument();
    expect(screen.queryByText(/Defined for this run only/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Apartment name/)).toHaveValue('Flat 3B, Mercer Court');
    expect(screen.getByLabelText(/^Weekly rent/)).toHaveValue(800);
    expect(screen.getByLabelText(/^Apartment summary/)).toHaveValue(
      'A cramped, third-floor studio flat with thin walls, a single gas burner, and a lone window facing the alley.',
    );
    expect(
      (screen.getByLabelText(/^Apartment description/) as HTMLTextAreaElement).value,
    ).toContain('A drafty, bare-bones studio tucked at the back of an older walk-up');

    // The top bar has a Settings button that opens the global Settings modal.
    clickButton('Settings');
    expect(useUI.getState().settingsOpen).toBe(true);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(useUI.getState().settingsOpen).toBe(false);

    clickButton('Main Menu');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Street View' }),
    ).toBeInTheDocument();
    expect(useUI.getState().screen).toBe('mainMenu');
    expect(screen.getByRole('button', { name: 'Resume New Game' })).toBeInTheDocument();
  });

  it('saves the wizard draft and step when returning to Main Menu, and Resume New Game restores them', async () => {
    const view = await openWizard();
    const header = screen.getByLabelText('Setup steps');
    fireEvent.click(within(header).getByRole('button', { name: /Protagonist/ }));
    expect(stepTitle()).toBe('Protagonist');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Wren' } });
    fireEvent.change(screen.getByLabelText(/^Apartment name/), {
      target: { value: 'Harbor Flat' },
    });

    clickButton('Main Menu');
    expect(useUI.getState().screen).toBe('mainMenu');
    const saved = loadSetupSession();
    expect(saved).not.toBeNull();
    expect(saved!.stepIndex).toBe(2);
    expect(saved!.draft.protagonist.name).toBe('Wren');
    expect(saved!.draft.apartment.name).toBe('Harbor Flat');
    expect(saved!.draft.placeIds).toHaveLength(10);
    view.unmount();

    // Back at the Main Menu, Resume New Game reopens the wizard where it left off.
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'Street View' });
    clickButton('Resume New Game');
    await screen.findByRole('heading', { level: 2, name: 'Protagonist' });
    expect(stepTitle()).toBe('Protagonist');
    expect(screen.getAllByText('Step 3 of 8')).toHaveLength(1);
    expect(screen.getByLabelText('Name')).toHaveValue('Wren');
    expect(screen.getByLabelText(/^Apartment name/)).toHaveValue('Harbor Flat');
  });

  it('navigates directly by clicking steps in the setup header, with Review locked until Generate is done', async () => {
    await openWizard();
    const header = screen.getByLabelText('Setup steps');
    expect(within(header).queryByRole('button', { name: /When/ })).not.toBeInTheDocument();
    const reviewButton = within(header).getByRole('button', { name: /Review/ });
    expect(reviewButton).toBeDisabled();
    expect(reviewButton.closest('li')?.className).toMatch(/stepItemLocked/);
    fireEvent.click(reviewButton);
    expect(stepTitle()).toBe('The City');

    fireEvent.click(within(header).getByRole('button', { name: /Generate/ }));
    expect(stepTitle()).toBe('Generate');
    expect(within(header).getByRole('button', { name: /Review/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    fireEvent.click(within(header).getByRole('button', { name: /Character Sheet/ }));
    expect(stepTitle()).toBe('Character Sheet');
    fireEvent.click(within(header).getByRole('button', { name: /The City/ }));
    expect(stepTitle()).toBe('The City');
    expect(screen.getByLabelText(/^City name/)).toHaveValue('St. Clair Falls');
  });

  it('runs the multi-step Generate pass with LLM requests, unlocks Review only when done, and can be cancelled', async () => {
    await openWizard();
    const header = screen.getByLabelText('Setup steps');
    // Move through the steps with the defaults (fill stats to pass Character Sheet).
    goNext(); // Characters
    goNext(); // Protagonist
    goNext(); // Character Sheet
    allocateBalancedStats();
    goNext(); // Tone & Pace
    goNext(); // Relationships
    goNext(); // Generate
    expect(stepTitle()).toBe('Generate');
    expect(within(header).getByRole('button', { name: /Review/ })).toBeDisabled();

    // The ordered plan is a tree of top-level branches before it starts.
    const orderTree = () => screen.getByRole('list', { name: 'Generation order' });
    const planGroups = () =>
      Array.from(orderTree().querySelectorAll<HTMLElement>('[data-group-id]'));
    const group = (id: string) => {
      const found = planGroups().find((item) => item.getAttribute('data-group-id') === id);
      if (!found) throw new Error(`Missing generation group ${id}`);
      return found;
    };
    // The branch toggle is the first button in the group (task rows have their own buttons).
    const groupToggle = (id: string) => within(group(id)).getAllByRole('button')[0]!;
    const placesTasks = () =>
      screen.getByRole('list', { name: 'Minor characters generation tasks' });
    const homeTasks = () => screen.getByRole('list', { name: 'Character homes generation tasks' });
    const characterTasks = () =>
      screen.getByRole('list', { name: 'Schedules & calendars generation tasks' });
    const summaryTasks = () =>
      screen.getByRole('list', { name: 'Cast summaries generation tasks' });
    const allTopGroups = () => planGroups();

    // The old helper hint is cut, the action is Generate All; child descriptions are cut too.
    expect(screen.queryByText(/A multi-step generation pass/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate All' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Extra details to generate' })).toBeInTheDocument();
    expect(screen.queryByText('What will be generated')).not.toBeInTheDocument();
    // City & first home and Protagonist generation tasks are cut for now.
    expect(screen.queryByText('City & first home details')).not.toBeInTheDocument();
    expect(screen.queryByText('Protagonist details')).not.toBeInTheDocument();

    // Top-level groups in order.
    expect(allTopGroups().map((item) => item.getAttribute('data-group-id'))).toEqual([
      'places',
      'homes',
      'seasonEvents',
      'characters',
      'specialDays',
      'summaries',
      'opening',
    ]);

    // Minor characters are tracked per location: 10 locations = 8 rows, no batches.
    expect(groupToggle('places')).toHaveAttribute('aria-expanded', 'true');
    expect(groupToggle('places')).toHaveTextContent('Minor characters');
    expect(groupToggle('places')).toHaveTextContent('10 locations');
    expect(groupToggle('places')).toHaveTextContent('Waiting');
    expect(group('places')).toHaveAttribute('data-status', 'pending');
    const placeItems = within(placesTasks()).getAllByRole('listitem');
    expect(placeItems).toHaveLength(10);
    expect(
      placeItems.map((item) => item.querySelector('[class*=generateItemTitle]')?.textContent ?? ''),
    ).toEqual(createDefaultCity(1).places.map((place) => place.name));
    expect(placeItems[0]).toHaveTextContent('Granite & Pour');
    expect(placeItems[0]).toHaveTextContent('Waiting');
    expect(placeItems[0]).toHaveAttribute('data-status', 'pending');
    expect(placeItems[0]?.querySelector('[class*=generateItemDesc]')).toBeNull();
    expect(placeItems[0]).not.toHaveTextContent('Minor characters for:');
    expect(placeItems[0]).not.toHaveTextContent('Extra details');

    // Character homes sits between locations and calendars: one row per cast member.
    expect(groupToggle('homes')).toHaveAttribute('aria-expanded', 'true');
    expect(groupToggle('homes')).toHaveTextContent('Character homes');
    expect(groupToggle('homes')).toHaveTextContent('3 characters');
    expect(groupToggle('homes')).toHaveTextContent('Waiting');
    expect(group('homes')).toHaveAttribute('data-status', 'pending');
    const homeItems = within(homeTasks()).getAllByRole('listitem');
    expect(homeItems).toHaveLength(3);
    expect(homeItems.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Maya Chen'),
      expect.stringContaining('Theo Park'),
      expect.stringContaining('Rin Sato'),
    ]);
    expect(
      homeItems.every((item) => item.querySelector('[class*=generateItemDesc]') === null),
    ).toBe(true);
    expect(homeItems.every((item) => item.getAttribute('data-status') === 'pending')).toBe(true);

    // Schedules & calendars: one row per cast member, title only (description cut).
    expect(groupToggle('characters')).toHaveAttribute('aria-expanded', 'true');
    expect(groupToggle('characters')).toHaveTextContent('Schedules & calendars');
    expect(groupToggle('characters')).toHaveTextContent('3 characters');
    const characterItems = within(characterTasks()).getAllByRole('listitem');
    expect(characterItems).toHaveLength(3);
    expect(characterItems.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Maya Chen'),
      expect.stringContaining('Theo Park'),
      expect.stringContaining('Rin Sato'),
    ]);
    expect(
      characterItems.every((item) => item.querySelector('[class*=generateItemDesc]') === null),
    ).toBe(true);
    expect(characterItems.every((item) => item.getAttribute('data-status') === 'pending')).toBe(
      true,
    );

    // Cast summaries: one row per cast member, right before opening narration.
    expect(groupToggle('summaries')).toHaveAttribute('aria-expanded', 'true');
    expect(groupToggle('summaries')).toHaveTextContent('Cast summaries');
    expect(groupToggle('summaries')).toHaveTextContent('3 characters');
    expect(groupToggle('summaries')).toHaveTextContent('Waiting');
    expect(group('summaries')).toHaveAttribute('data-status', 'pending');
    const summaryItems = within(summaryTasks()).getAllByRole('listitem');
    expect(summaryItems).toHaveLength(3);
    expect(summaryItems.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Maya Chen'),
      expect.stringContaining('Theo Park'),
      expect.stringContaining('Rin Sato'),
    ]);
    expect(
      summaryItems.every((item) => item.querySelector('[class*=generateItemDesc]') === null),
    ).toBe(true);
    expect(summaryItems.every((item) => item.getAttribute('data-status') === 'pending')).toBe(true);

    // Opening narration is the final task, rendered as a single leaf row at the end.
    expect(group('opening')).toHaveTextContent('Opening narration');
    expect(group('opening')).toHaveTextContent('Waiting');
    expect(group('opening')).toHaveAttribute('data-status', 'pending');
    expect(
      within(group('opening')).getByRole('button', { name: 'Generate opening narration' }),
    ).toBeEnabled();
    // Every request row also carries its own Generate button.
    expect(
      within(placeItems[0]!).getByRole('button', {
        name: 'Generate minor characters for Granite & Pour',
      }),
    ).toBeEnabled();
    expect(
      within(homeItems[0]!).getByRole('button', { name: 'Generate home for Maya Chen' }),
    ).toBeEnabled();
    const calendarBeforeHome = within(characterItems[0]!).getByRole('button', {
      name: 'Generate schedule & calendar for Maya Chen',
    });
    expect(calendarBeforeHome).toBeDisabled();
    expect(calendarBeforeHome).toHaveAttribute('title', "Generate this character's home first.");
    expect(
      within(summaryItems[0]!).getByRole('button', { name: 'Generate summary for Maya Chen' }),
    ).toBeEnabled();
    expect(screen.getByTestId('generate-progress')).toHaveTextContent('0 of 24 complete');

    // Branches collapse and expand without losing their progress summary.
    fireEvent.click(groupToggle('places'));
    expect(groupToggle('places')).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByRole('list', { name: 'Minor characters generation tasks' }),
    ).not.toBeInTheDocument();
    expect(group('places')).toHaveAttribute('data-status', 'pending');
    expect(group('homes')).toHaveTextContent('3 characters');
    fireEvent.click(groupToggle('places'));
    expect(groupToggle('places')).toHaveAttribute('aria-expanded', 'true');
    expect(within(placesTasks()).getAllByRole('listitem')).toHaveLength(10);
    fireEvent.click(groupToggle('homes'));
    expect(groupToggle('homes')).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByRole('list', { name: 'Character homes generation tasks' }),
    ).not.toBeInTheDocument();
    fireEvent.click(groupToggle('homes'));
    expect(groupToggle('homes')).toHaveAttribute('aria-expanded', 'true');
    expect(within(homeTasks()).getAllByRole('listitem')).toHaveLength(3);
    fireEvent.click(groupToggle('characters'));
    expect(groupToggle('characters')).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByRole('list', { name: 'Schedules & calendars generation tasks' }),
    ).not.toBeInTheDocument();
    fireEvent.click(groupToggle('characters'));
    expect(groupToggle('characters')).toHaveAttribute('aria-expanded', 'true');
    expect(within(characterTasks()).getAllByRole('listitem')).toHaveLength(3);
    fireEvent.click(groupToggle('summaries'));
    expect(groupToggle('summaries')).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByRole('list', { name: 'Cast summaries generation tasks' }),
    ).not.toBeInTheDocument();
    fireEvent.click(groupToggle('summaries'));
    expect(groupToggle('summaries')).toHaveAttribute('aria-expanded', 'true');
    expect(within(summaryTasks()).getAllByRole('listitem')).toHaveLength(3);
    // The opening narration leaf stays visible below the collapsible branches.
    expect(group('opening')).toHaveTextContent('Opening narration');

    // No provider -> error with Open Settings shortcut; Review stays locked.
    clickButton('Generate All');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'No story engine is connected. Connect a provider in Settings, then try again.',
    );
    expect(within(header).getByRole('button', { name: /Review/ })).toBeDisabled();
    clickButton('Open Settings');
    expect(useUI.getState().settingsOpen).toBe(true);
    useUI.setState({ settingsOpen: false });

    act(() => useSettings.getState().selectConnection('openai'));

    // Cancel a running pass after one response: aborts the in-flight request but
    // keeps the already-generated result in the draft and marked done.
    const pending: {
      req: { body?: string };
      resolve: (value: ReturnType<typeof reply>) => void;
      signal?: AbortSignal;
    }[] = [];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation(
      (req) =>
        new Promise((resolve, reject) => {
          pending.push({ req, resolve, signal: req.signal });
          req.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    clickButton('Generate All');
    expect(
      await screen.findByText('Generating minor characters for Granite & Pour.'),
    ).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: /The City/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    // Progress is shown on the tree: the first location is active, the rest wait.
    expect(group('places')).toHaveAttribute('data-status', 'active');
    expect(group('places')).toHaveTextContent('Generating');
    expect(within(placesTasks()).getAllByRole('listitem')[0]).toHaveAttribute(
      'aria-current',
      'step',
    );
    expect(groupToggle('places')).toHaveTextContent('0 of 10 done');
    expect(group('homes')).toHaveAttribute('data-status', 'pending');
    expect(groupToggle('homes')).toHaveTextContent('Waiting');
    expect(group('characters')).toHaveAttribute('data-status', 'pending');
    expect(groupToggle('characters')).toHaveTextContent('Waiting');
    expect(group('summaries')).toHaveAttribute('data-status', 'pending');
    expect(groupToggle('summaries')).toHaveTextContent('Waiting');
    expect(group('opening')).toHaveAttribute('data-status', 'pending');
    expect(screen.getByTestId('generate-progress')).toHaveTextContent('0 of 24 complete');
    await waitFor(() => expect(pending).toHaveLength(1));
    expect(pending[0]!.signal?.aborted).toBe(false);

    // Resolve the first location; it is applied immediately and the next request starts.
    await act(async () => {
      pending[0]!.resolve(echoGenerationResponse(pending[0]!.req));
    });
    expect(
      await screen.findByText('Generating minor characters for Falls View Late Diner.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(pending[1]!.signal?.aborted).toBe(false);
    expect(groupToggle('places')).toHaveTextContent('1 of 10 done');
    expect(within(placesTasks()).getAllByRole('listitem')[0]).toHaveAttribute(
      'data-status',
      'done',
    );
    expect(screen.getByTestId('generate-progress')).toHaveTextContent('1 of 24 complete');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel generation' }));
    expect(screen.getByText('Generation cancelled.')).toBeInTheDocument();
    expect(pending[1]!.signal?.aborted).toBe(true);
    expect(
      screen.queryByText('Generating minor characters for Falls View Late Diner.'),
    ).not.toBeInTheDocument();
    expect(within(header).getByRole('button', { name: /Review/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Generate All' })).toBeEnabled();
    // The completed first location stays done; unfinished tasks remain waiting.
    expect(within(placesTasks()).getAllByRole('listitem')[0]).toHaveAttribute(
      'data-status',
      'done',
    );
    expect(within(placesTasks()).getAllByRole('listitem')[1]).toHaveAttribute(
      'data-status',
      'pending',
    );
    expect(groupToggle('places')).toHaveTextContent('1 of 10 done');
    expect(groupToggle('homes')).toHaveTextContent('Waiting');
    expect(groupToggle('characters')).toHaveTextContent('Waiting');
    expect(groupToggle('summaries')).toHaveTextContent('Waiting');
    expect(group('opening')).toHaveTextContent('Waiting');
    expect(screen.getByTestId('generate-progress')).toHaveTextContent('1 of 24 complete');
    // The generated minor character survived the cancel and can still be edited.
    fireEvent.click(
      within(within(placesTasks()).getAllByRole('listitem')[0]!).getByRole('button', {
        name: 'Edit result for minor characters for Granite & Pour',
      }),
    );
    const keptPlacePanel = within(within(placesTasks()).getAllByRole('listitem')[0]!).getByRole(
      'group',
      {
        name: 'Edit result for minor characters for Granite & Pour',
      },
    );
    expect(within(keptPlacePanel).getByLabelText('Name')).toHaveValue('Mina of Granite & Pour');

    // Generate All resumes after cancel: the kept first location is skipped, the rest run.
    requestSpy.mockClear();
    requestSpy.mockImplementation(async (req) => echoGenerationResponse(req));
    fireEvent.click(screen.getByRole('button', { name: 'Generate All' }));
    await screen.findByText('Details generated \u2014 Review is ready.', undefined, {
      timeout: 20000,
    });
    // 7 remaining locations + 3 homes + 1 season events + 3 calendars + 3 special days + 3 cast summaries + opening narration = 21 requests.
    expect(requestSpy.mock.calls.length).toBe(9 + 3 + 1 + 3 + 3 + 3 + 1);
    expect(within(header).getByRole('button', { name: /Review/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Generate All' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    // Every group and child task is marked done once the pass completes.
    expect(allTopGroups().every((item) => item.getAttribute('data-status') === 'done')).toBe(true);
    expect(groupToggle('places')).toHaveTextContent('Done');
    expect(groupToggle('homes')).toHaveTextContent('Done');
    expect(groupToggle('characters')).toHaveTextContent('Done');
    expect(groupToggle('summaries')).toHaveTextContent('Done');
    expect(group('opening')).toHaveTextContent('Done');
    expect(
      [
        ...within(placesTasks()).getAllByRole('listitem'),
        ...within(homeTasks()).getAllByRole('listitem'),
        ...within(characterTasks()).getAllByRole('listitem'),
        ...within(summaryTasks()).getAllByRole('listitem'),
      ].every(
        (item) => item.getAttribute('data-status') === 'done' && item.textContent?.includes('Done'),
      ),
    ).toBe(true);
    expect(group('places')).not.toHaveAttribute('aria-current');
    expect(group('opening')).toHaveAttribute('data-status', 'done');
    expect(screen.getByTestId('generate-progress')).toHaveTextContent('24 of 24 complete');
    goNext();
    expect(stepTitle()).toBe('Review');
    // Review shows generated homes and the calendar populated from the cast schedules.
    const homesReview = screen.getByRole('region', { name: 'Character homes' });
    expect(homesReview).toHaveTextContent("Maya Chen's Place");
    expect(homesReview).toHaveTextContent("Theo Park's Place");
    expect(homesReview).toHaveTextContent("Rin Sato's Place");
    // Review shows each character's own calendar (recurring and once-off events);
    // the Calendar app itself shows only the player's own calendar.
    const calendarReview = screen.getByRole('region', { name: 'Calendars' });
    const castCalendars = within(calendarReview).getByRole('list', { name: 'Cast calendars' });
    expect(castCalendars).toHaveTextContent('Maya Chen evening shift');
    expect(castCalendars).toHaveTextContent('Theo Park evening shift');
    expect(castCalendars).toHaveTextContent('Rin Sato hobby afternoon');
    expect(castCalendars).toHaveTextContent('Once-off');
    expect(calendarReview).toHaveTextContent('Your Calendar app shows only your own calendar.');
    // Cast summaries appear per character in Review with the city tag resolved.
    const summariesReview = screen.getByRole('region', { name: 'Cast summaries' });
    expect(summariesReview).toHaveTextContent(
      'Maya Chen keeps a steady routine in St. Clair Falls and notices more than they say.',
    );
    expect(summariesReview).toHaveTextContent('Rin Sato keeps a steady routine in St. Clair Falls');
    expect(summariesReview).not.toHaveTextContent('{{city}}');
    // Generated opening narration is shown in Review with the city tag resolved.
    const openingReview = screen.getByRole('region', { name: 'Opening narration' });
    expect(openingReview).toHaveTextContent(
      'You wake in a half-unpacked apartment as St. Clair Falls stirs outside.',
    );
    expect(openingReview).toHaveTextContent('A tram bell rings below the window.');
    expect(openingReview).not.toHaveTextContent('{{city}}');
  }, 90000);

  it('supports individual Generate/Regenerate per request and opens each completed result for manual editing', async () => {
    await openWizard();
    const header = screen.getByLabelText('Setup steps');
    fireEvent.click(within(header).getByRole('button', { name: /Generate/ }));
    expect(stepTitle()).toBe('Generate');
    const requestSpy = installGenerationEchoMock();
    const orderTree = () => screen.getByRole('list', { name: 'Generation order' });
    const taskRow = (listName: string, title: string) => {
      const list = within(orderTree()).getByRole('list', { name: listName });
      const row = within(list)
        .getAllByRole('listitem')
        .find((item) => item.textContent?.includes(title));
      if (!row) throw new Error(`Missing task row ${title}`);
      return row;
    };
    const placeRow = () => taskRow('Minor characters generation tasks', 'Granite & Pour');
    const homeRow = () => taskRow('Character homes generation tasks', 'Maya Chen');
    const calendarRow = () => taskRow('Schedules & calendars generation tasks', 'Maya Chen');
    const summaryRow = () => taskRow('Cast summaries generation tasks', 'Maya Chen');
    const openingRow = () => {
      const row = within(orderTree())
        .getAllByRole('listitem')
        .find((item) => item.textContent?.includes('Opening narration'));
      if (!row) throw new Error('Missing opening narration row');
      return row;
    };

    // Individual Generate on one location only marks that request done.
    fireEvent.click(
      within(placeRow()).getByRole('button', {
        name: 'Generate minor characters for Granite & Pour',
      }),
    );
    expect(
      await screen.findByText('Generated minor characters for Granite & Pour.'),
    ).toBeInTheDocument();
    expect(requestSpy).toHaveBeenCalledTimes(1);
    expect(
      within(placeRow()).getByRole('button', {
        name: 'Regenerate minor characters for Granite & Pour',
      }),
    ).toBeEnabled();
    expect(
      within(taskRow('Minor characters generation tasks', 'Falls View Late Diner')).getByRole(
        'button',
        { name: 'Generate minor characters for Falls View Late Diner' },
      ),
    ).toBeEnabled();
    expect(screen.getByTestId('generate-progress')).toHaveTextContent('1 of 24 complete');
    expect(within(header).getByRole('button', { name: /Review/ })).toBeDisabled();

    // Open the generated minor characters and edit them manually.
    fireEvent.click(
      within(placeRow()).getByRole('button', {
        name: 'Edit result for minor characters for Granite & Pour',
      }),
    );
    let panel = within(placeRow()).getByRole('group', {
      name: 'Edit result for minor characters for Granite & Pour',
    });
    expect(within(panel).getByLabelText('Name')).toHaveValue('Mina of Granite & Pour');
    expect(within(panel).getByLabelText('Summary')).toHaveValue(
      'Behind the counter, warm and brisk.',
    );
    fireEvent.change(within(panel).getByLabelText('Name'), { target: { value: 'Mira' } });
    expect(within(panel).getByLabelText('Name')).toHaveValue('Mira');

    // Regenerate adds a new minor character while keeping the manual edit.
    fireEvent.click(
      within(placeRow()).getByRole('button', {
        name: 'Regenerate minor characters for Granite & Pour',
      }),
    );
    expect(
      await screen.findByText('Regenerated minor characters for Granite & Pour.'),
    ).toBeInTheDocument();
    expect(requestSpy).toHaveBeenCalledTimes(2);
    panel = within(placeRow()).getByRole('group', {
      name: 'Edit result for minor characters for Granite & Pour',
    });
    const minorList = within(panel).getByRole('list', {
      name: 'Minor characters for Granite & Pour',
    });
    expect(within(minorList).getAllByRole('listitem')).toHaveLength(2);
    expect(within(minorList).getByText('Mira')).toBeInTheDocument();

    // Calendars require their character's generated home first.
    const calendarButton = within(calendarRow()).getByRole('button', {
      name: 'Generate schedule & calendar for Maya Chen',
    });
    expect(calendarButton).toBeDisabled();
    expect(calendarButton).toHaveAttribute('title', "Generate this character's home first.");

    // Home result opens and edits.
    fireEvent.click(within(homeRow()).getByRole('button', { name: 'Generate home for Maya Chen' }));
    expect(await screen.findByText('Generated home for Maya Chen.')).toBeInTheDocument();
    expect(
      within(calendarRow()).getByRole('button', { name: 'Generate schedule & calendar for Maya Chen' }),
    ).toBeEnabled();
    fireEvent.click(
      within(homeRow()).getByRole('button', { name: 'Edit result for home for Maya Chen' }),
    );
    const homePanel = within(homeRow()).getByRole('group', {
      name: 'Edit result for home for Maya Chen',
    });
    expect(within(homePanel).getByLabelText('Home name')).toHaveValue("Maya Chen's Place");
    fireEvent.change(within(homePanel).getByLabelText('Home name'), {
      target: { value: 'The Blue Loft' },
    });
    expect(within(homePanel).getByLabelText('Home name')).toHaveValue('The Blue Loft');

    // Calendar result opens and edits: strictly once-off events (Phase 1).
    fireEvent.click(
      within(calendarRow()).getByRole('button', { name: 'Generate schedule & calendar for Maya Chen' }),
    );
    expect(
      await screen.findByText('Generated schedule & calendar for Maya Chen.'),
    ).toBeInTheDocument();
    const calendarRequest = requestSpy.mock.calls.find(([req]) => {
      const body = JSON.parse(req.body ?? '{}') as {
        messages?: { role: string; content: string }[];
      };
      return (body.messages?.[0]?.content ?? '').includes('weekly default schedule');
    });
    const calendarBody = JSON.parse(calendarRequest![0].body ?? '{}') as {
      messages?: { role: string; content: string }[];
    };
    const calendarUser = calendarBody.messages?.find((message) => message.role === 'user')?.content;
    expect(calendarUser).toContain('## Character Home');
    expect(calendarUser).toContain('**Location id:** home_maya_chen');
    expect(calendarUser).toContain('**Name:** The Blue Loft');
    fireEvent.click(
      within(calendarRow()).getByRole('button', { name: 'Edit result for schedule & calendar for Maya Chen' }),
    );
    const calendarPanel = within(calendarRow()).getByRole('group', {
      name: 'Edit result for schedule & calendar for Maya Chen',
    });
    expect(
      within(calendarPanel).getByRole('list', { name: 'Calendar events for Maya Chen' }),
    ).toBeInTheDocument();
    expect(within(calendarPanel).getAllByLabelText('Date')[0]).toHaveValue(
      shiftCalendarDate(todayIsoDate(), 2),
    );
    const locationSelects = within(calendarPanel).getAllByLabelText('Location');
    expect(locationSelects.map((select) => (select as HTMLSelectElement).value)).toEqual(['']);
    const homeOption = Array.from((locationSelects[0] as HTMLSelectElement).options).find(
      (option) => option.value === 'home_maya_chen',
    );
    expect(homeOption?.textContent).toBe('The Blue Loft');
    fireEvent.change(locationSelects[0]!, { target: { value: 'granite_and_pour' } });
    expect(
      (within(calendarPanel).getAllByLabelText('Location')[0] as HTMLSelectElement).value,
    ).toBe('granite_and_pour');
    const titleInputs = within(calendarPanel).getAllByLabelText('Title');
    expect(titleInputs[0]).toHaveValue('Maya Chen hobby afternoon');
    fireEvent.change(titleInputs[0]!, { target: { value: 'Hobby afternoon' } });
    expect(within(calendarPanel).getAllByLabelText('Title')[0]).toHaveValue('Hobby afternoon');

    // Cast summary result opens and edits.
    fireEvent.click(
      within(summaryRow()).getByRole('button', { name: 'Generate summary for Maya Chen' }),
    );
    expect(await screen.findByText('Generated summary for Maya Chen.')).toBeInTheDocument();
    fireEvent.click(
      within(summaryRow()).getByRole('button', { name: 'Edit result for summary for Maya Chen' }),
    );
    const summaryPanel = within(summaryRow()).getByRole('group', {
      name: 'Edit result for summary for Maya Chen',
    });
    const summaryInput = within(summaryPanel).getByLabelText('Cast summary for Maya Chen');
    expect((summaryInput as HTMLTextAreaElement).value).toContain(
      'Maya Chen keeps a steady routine in {{city}}',
    );
    fireEvent.change(summaryInput, { target: { value: 'A changed cast summary.' } });
    expect(summaryInput).toHaveValue('A changed cast summary.');

    // Opening narration result opens and edits.
    fireEvent.click(
      within(openingRow()).getByRole('button', { name: 'Generate opening narration' }),
    );
    expect(await screen.findByText('Generated opening narration.')).toBeInTheDocument();
    fireEvent.click(
      within(openingRow()).getByRole('button', { name: 'Edit result for opening narration' }),
    );
    const openingPanel = within(openingRow()).getByRole('group', {
      name: 'Edit result for opening narration',
    });
    const narrationInput = within(openingPanel).getByLabelText('Opening narration');
    expect((narrationInput as HTMLTextAreaElement).value).toContain('{{city}}');
    fireEvent.change(narrationInput, { target: { value: 'You wake to sunlight.' } });
    expect(narrationInput).toHaveValue('You wake to sunlight.');

    expect(requestSpy).toHaveBeenCalledTimes(6);
    expect(screen.getByTestId('generate-progress')).toHaveTextContent('5 of 24 complete');
    expect(within(header).getByRole('button', { name: /Review/ })).toBeDisabled();
  });

  it('validates The City: run-only city text, requires at least one place, caps a run at 50, and leaves the library untouched when editing run copies', async () => {
    await openWizard();

    // Remove every place via its details action → Next is blocked and the offending step stays open.
    let removeGuard = 0;
    while (screen.queryByRole('list', { name: 'Places for this run' }) && removeGuard < 20) {
      const list = screen.getByRole('list', { name: 'Places for this run' });
      fireEvent.click(within(list).getAllByRole('button')[0]!);
      fireEvent.click(screen.getByRole('button', { name: /^Remove .+ from this run$/ }));
      removeGuard += 1;
    }
    expect(removeGuard).toBe(10);
    expect(screen.queryByRole('list', { name: 'Places for this run' })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'No places in this run yet. Use + Add places to bring in somewhere from the city library.',
      ),
    ).toBeInTheDocument();
    goNext();
    expect(stepTitle()).toBe('The City');
    const alerts = screen.getAllByRole('alert');
    expect(
      alerts.some((alert) =>
        alert.textContent?.includes('Select at least one place for this run.'),
      ),
    ).toBe(true);

    // Add multiple places at once through the header button modal: tick checkboxes,
    // then click Add selected.
    fireEvent.click(screen.getByRole('button', { name: '+ Add places' }));
    const addDialog = screen.getByRole('dialog', { name: 'Add places' });
    const availablePlaces = within(addDialog).getByRole('list', { name: 'Available places' });
    expect(within(availablePlaces).getAllByRole('listitem')).toHaveLength(10);
    // No instruction hint above the list; the checkboxes and Add selected button are self-explanatory.
    expect(within(addDialog).queryByText(/Select one or more places/)).not.toBeInTheDocument();
    const addSelectedPlacesBtn = within(addDialog).getByRole('button', { name: 'Add selected' });
    expect(addSelectedPlacesBtn).toBeDisabled();
    const cafeCheck = within(addDialog).getByRole('checkbox', { name: 'Select Granite & Pour' });
    const parkCheck = within(addDialog).getByRole('checkbox', { name: 'Select Lower Falls Green' });
    expect(cafeCheck).not.toBeChecked();
    expect(parkCheck).not.toBeChecked();
    fireEvent.click(cafeCheck);
    expect(cafeCheck).toBeChecked();
    expect(within(addDialog).getByRole('button', { name: 'Add selected (1)' })).toBeEnabled();
    fireEvent.click(parkCheck);
    expect(parkCheck).toBeChecked();
    fireEvent.click(within(addDialog).getByRole('button', { name: 'Add selected (2)' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const restoredPlaceList = screen.getByRole('list', { name: 'Places for this run' });
    expect(within(restoredPlaceList).getAllByRole('listitem')).toHaveLength(2);
    expect(
      within(restoredPlaceList).getByRole('button', { name: 'Edit Granite & Pour for this run' }),
    ).toBeInTheDocument();
    expect(
      within(restoredPlaceList).getByRole('button', { name: 'Edit Lower Falls Green for this run' }),
    ).toBeInTheDocument();
    // The first newly added place in library order gets focus.
    expect(runPlaceInput('Name')).toHaveValue('Granite & Pour');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    goNext();
    expect(stepTitle()).toBe('Characters');
    clickButton('Back');
    expect(stepTitle()).toBe('The City');

    // Run-only editing: update the copy, see the Edited flag, and reset it.
    const cafe = useCity.getState().city!.places[0]!;
    fireEvent.change(runPlaceInput('Name'), {
      target: { value: '  Granite & Pour (Run)  ' },
    });
    fireEvent.change(runPlaceInput('Summary'), {
      target: { value: 'Run-only summary.' },
    });
    fireEvent.change(runPlaceInput('Description'), {
      target: { value: 'Run-only description.' },
    });
    expect(screen.getByRole('button', { name: 'Reset to library' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Edit Granite & Pour \(Run\) for this run/ }),
    ).toHaveTextContent('Edited');
    expect(useCity.getState().city!.places[0]).toEqual(cafe);
    fireEvent.click(screen.getByRole('button', { name: 'Reset to library' }));
    expect(runPlaceInput('Name')).toHaveValue(cafe.name);
    expect(runPlaceInput('Summary')).toHaveValue(cafe.summary);
    expect(runPlaceInput('Description')).toHaveValue(cafe.description);
    expect(
      within(screen.getByRole('list', { name: 'Places for this run' })).queryByText('Edited'),
    ).not.toBeInTheDocument();

    // Run-only icon: the detail header icon button opens the picker; choosing a new
    // icon flags the copy as edited without touching the library place. Reset restores it.
    fireEvent.click(screen.getByRole('button', { name: 'Change icon for Granite & Pour' }));
    let iconDialog = screen.getByRole('dialog', { name: 'Choose icon' });
    let iconGroup = within(iconDialog).getByRole('group', { name: 'Place icons' });
    expect(within(iconGroup).getAllByRole('button')).toHaveLength(PLACE_ICON_IDS.length);
    expect(within(iconGroup).getByRole('button', { name: 'Coffee' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(within(iconGroup).getByRole('button', { name: 'Star' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // The list card picks up the chosen Star glyph for this run.
    expect(
      screen
        .getByRole('button', { name: 'Edit Granite & Pour for this run' })
        .querySelector('path')
        ?.getAttribute('d'),
    ).toBe('M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z');
    expect(
      within(screen.getByRole('list', { name: 'Places for this run' })).getByText('Edited'),
    ).toBeInTheDocument();
    expect(useCity.getState().city!.places[0]).toEqual(cafe);
    fireEvent.click(screen.getByRole('button', { name: 'Reset to library' }));
    expect(screen.queryByRole('button', { name: 'Reset to library' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change icon for Granite & Pour' }));
    iconDialog = screen.getByRole('dialog', { name: 'Choose icon' });
    iconGroup = within(iconDialog).getByRole('group', { name: 'Place icons' });
    expect(within(iconGroup).getByRole('button', { name: 'Coffee' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(iconGroup).getByRole('button', { name: 'Star' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    fireEvent.click(within(iconDialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Run-only accent color: the color field updates the run copy, flags Edited, and
    // leaves the library place untouched.
    const accentInput = screen.getByLabelText('Accent color');
    expect(accentInput).toHaveValue(cafe.color);
    // No hint under Accent color, and Name + Accent color share the same row.
    expect(screen.queryByText(/Tints this place/)).not.toBeInTheDocument();
    const nameAndAccentRow = accentInput.closest('[class*="runNameRow"]');
    expect(nameAndAccentRow).not.toBeNull();
    expect(runPlaceInput('Name').closest('[class*="runNameRow"]')).toBe(nameAndAccentRow);
    fireEvent.change(accentInput, { target: { value: '#38bdf8' } });
    expect(accentInput).toHaveValue('#38bdf8');
    expect(useCity.getState().city!.places[0]).toEqual(cafe);
    expect(
      within(screen.getByRole('list', { name: 'Places for this run' })).getByText('Edited'),
    ).toBeInTheDocument();

    // Background images: one per time of day, uploaded for this run only as a data URL.
    const bgGrid = screen.getByRole('group', { name: 'Place backgrounds' });
    expect(
      within(bgGrid).queryAllByRole('button', { name: /^Remove .+ background$/ }),
    ).toHaveLength(0);
    const morningInput = screen.getByLabelText('Morning background image');
    const pngFile = new File(['fake-png-bytes'], 'morning.png', { type: 'image/png' });
    fireEvent.change(morningInput, { target: { files: [pngFile] } });
    await waitFor(() => expect(within(bgGrid).getByText('morning.png')).toBeInTheDocument());
    const morningPreview = within(bgGrid).getByAltText('Morning background preview');
    expect(morningPreview.getAttribute('src')).toMatch(/^data:image\/png/);
    expect(
      within(bgGrid).getByRole('button', { name: 'Remove Morning background' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Morning background image')).toHaveValue('');
    expect(useCity.getState().city!.places[0]).toEqual(cafe);

    // Reset restores the library accent color and drops the run-only background.
    fireEvent.click(screen.getByRole('button', { name: 'Reset to library' }));
    expect(accentInput).toHaveValue(cafe.color);
    expect(within(bgGrid).queryByText('morning.png')).not.toBeInTheDocument();
    expect(within(bgGrid).queryByAltText('Morning background preview')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset to library' })).not.toBeInTheDocument();

    // Uploading again and removing the slot directly returns the copy to its library state.
    fireEvent.change(screen.getByLabelText('Morning background image'), {
      target: { files: [pngFile] },
    });
    await waitFor(() => expect(within(bgGrid).getByText('morning.png')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Reset to library' })).toBeInTheDocument();
    fireEvent.click(within(bgGrid).getByRole('button', { name: 'Remove Morning background' }));
    expect(within(bgGrid).queryByText('morning.png')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset to library' })).not.toBeInTheDocument();

    // The apartment home base is defined on the Protagonist step, not here.
    expect(screen.queryByLabelText(/^Apartment name/)).not.toBeInTheDocument();
    goNext();
    expect(stepTitle()).toBe('Characters');
    goNext();
    expect(stepTitle()).toBe('Protagonist');
    expect(screen.getByRole('heading', { name: 'First home' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Apartment name/)).toHaveValue('Flat 3B, Mercer Court');

    // Apartment validation blocks Next on Protagonist.
    fireEvent.change(screen.getByLabelText(/^Apartment name/), { target: { value: '  ' } });
    fireEvent.change(screen.getByLabelText(/^Weekly rent/), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText(/^Apartment summary/), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText(/^Apartment description/), { target: { value: '' } });
    goNext();
    expect(stepTitle()).toBe('Protagonist');
    for (const message of [
      'Apartment name is required.',
      'Rent must be a whole number from $1 to $10,000.',
      'Apartment summary is required.',
      'Apartment description is required.',
    ]) {
      expect(screen.getAllByText(message).length).toBeGreaterThan(0);
    }
  }, 120000);

  it('edits the city defaults for this run only, validates them, and reflects them in Review and the default title', async () => {
    await openWizard();
    const libraryCity = useCity.getState().city!;

    fireEvent.change(screen.getByLabelText(/^City name/), { target: { value: 'Harbor City' } });
    fireEvent.change(screen.getByLabelText(/^Premise/), {
      target: { value: 'A harbor town of ferries and salt wind.' },
    });
    fireEvent.change(screen.getByLabelText(/^Style guide/), {
      target: { value: 'Warm, grounded, a little salty.' },
    });
    fireEvent.change(screen.getByLabelText(/^Opening/), {
      target: { value: 'Open on the first ferry whistle of the morning.' },
    });

    // Editing the wizard fields never rewrites the saved city defaults.
    expect(useCity.getState().city).toBe(libraryCity);
    expect(useCity.getState().city!.cityName).toBe('St. Clair Falls');
    expect(useCity.getState().city!.premise).toBe(libraryCity.premise);

    // Blank required city fields block Next with clear errors.
    fireEvent.change(screen.getByLabelText(/^City name/), { target: { value: '   ' } });
    fireEvent.change(screen.getByLabelText(/^Premise/), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText(/^Style guide/), { target: { value: '  ' } });
    fireEvent.change(screen.getByLabelText(/^Opening/), { target: { value: '' } });
    goNext();
    expect(stepTitle()).toBe('The City');
    for (const message of [
      'City name is required.',
      'Premise is required.',
      'Style guide is required.',
      'Opening is required.',
    ]) {
      expect(screen.getAllByText(message).length).toBeGreaterThan(0);
    }

    fireEvent.change(screen.getByLabelText(/^City name/), { target: { value: 'Harbor City' } });
    fireEvent.change(screen.getByLabelText(/^Premise/), {
      target: { value: 'A harbor town of ferries and salt wind.' },
    });
    fireEvent.change(screen.getByLabelText(/^Style guide/), {
      target: { value: 'Warm, grounded, a little salty.' },
    });
    fireEvent.change(screen.getByLabelText(/^Opening/), {
      target: { value: 'Open on the first ferry whistle of the morning.' },
    });

    // Continue through the other steps with the defaults to reach Review.
    goNext(); // Characters
    goNext(); // Protagonist
    goNext(); // Character Sheet
    allocateBalancedStats();
    goNext(); // Tone & Pace
    goNext(); // Relationships
    goNext(); // Generate
    expect(stepTitle()).toBe('Generate');
    installGenerationEchoMock();
    await runGenerationEcho();
    expect(stepTitle()).toBe('Review');

    expect(screen.getByRole('region', { name: 'City & home' })).toHaveTextContent('Harbor City');
    expect(screen.getByRole('textbox', { name: 'Save title' })).toHaveValue(
      'unnamed — Harbor City',
    );
    expect(screen.getByText('Default title: unnamed — Harbor City')).toBeInTheDocument();
    // The city library defaults remain untouched.
    expect(useCity.getState().city!.cityName).toBe('St. Clair Falls');
    expect(useCity.getState().city!.premise).toBe(libraryCity.premise);
  });

  it('rejects a 51st place selection while allowing a library larger than 50', async () => {
    const base = createDefaultCity(1);
    const bigCity: CityRecord = {
      ...base,
      places: Array.from({ length: 51 }, (_, index) => ({
        ...base.places[index % base.places.length]!,
        id: `place_${index}`,
        name: `Place ${index}`,
        map: undefined,
      })),
    };
    useCity.setState({ city: bigCity, loaded: true, loading: false, error: null });

    await openWizard();
    const list = screen.getByRole('list', { name: 'Places for this run' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(50);
    expect(
      within(list).queryByRole('button', { name: 'Edit Place 50 for this run' }),
    ).not.toBeInTheDocument();

    // The add-places modal lists the remaining library place; adding a 51st is rejected.
    fireEvent.click(screen.getByRole('button', { name: '+ Add places' }));
    const dialog = screen.getByRole('dialog', { name: 'Add places' });
    const available = within(dialog).getByRole('list', { name: 'Available places' });
    expect(within(available).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Select Place 50' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add selected (1)' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Choose at most 50 places for this run.',
    );
    // The rejected selection stays in the modal so it can be unticked; nothing was added.
    expect(within(list).getAllByRole('listitem')).toHaveLength(50);
    expect(within(dialog).getByRole('checkbox', { name: 'Select Place 50' })).toBeChecked();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    goNext();
    expect(stepTitle()).toBe('Characters');
  });

  it('shows the cast as a narrow scrollable list, edits details for this run only, adds through the header button modal, and handles removal', async () => {
    await openWizard();
    goNext();
    expect(stepTitle()).toBe('Characters');

    const panelHead = screen.getByRole('heading', { level: 2, name: 'Characters' }).parentElement!;
    expect(within(panelHead).getByRole('button', { name: '+ Add character' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Major cast' })).not.toBeInTheDocument();
    expect(screen.queryByText(/3 of 3 selected/)).not.toBeInTheDocument();

    const castPane = () => screen.getByLabelText('Cast list');
    const castList = () => within(castPane()).getByRole('list', { name: 'Major cast' });
    const details = () => screen.getByRole('region', { name: 'Character details' });
    expect(within(castList()).getAllByRole('listitem')).toHaveLength(3);
    expect(within(castList()).queryByRole('checkbox')).not.toBeInTheDocument();

    // Default details pane shows the first cast card; clicking another card opens its details.
    expect(
      within(details()).getByRole('heading', { level: 3, name: 'Maya Chen' }),
    ).toBeInTheDocument();
    expect(within(details()).getByLabelText('Name')).toHaveValue('Maya Chen');
    expect(within(details()).getByLabelText('Bio')).toHaveValue(
      'Runs the evening shift at the café.',
    );

    // The header plus button opens the add modal; everyone is already in the cast.
    fireEvent.click(within(panelHead).getByRole('button', { name: '+ Add character' }));
    let dialog = screen.getByRole('dialog', { name: 'Add characters' });
    expect(dialog).toHaveTextContent('Every character in the library is already in the cast.');
    expect(within(dialog).queryByRole('list')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /Add selected/ })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Clicking Theo's card shows his details; edits stay on the run copy only.
    fireEvent.click(
      within(castList()).getByRole('button', { name: 'Edit Theo Park for this run' }),
    );
    expect(
      within(details()).getByRole('heading', { level: 3, name: 'Theo Park' }),
    ).toBeInTheDocument();
    expect(within(details()).getByLabelText('Name')).toHaveValue('Theo Park');
    expect(within(details()).getByLabelText('Birthday')).toHaveAttribute(
      'placeholder',
      'e.g. 14 March',
    );
    fireEvent.change(within(details()).getByLabelText('Name'), {
      target: { value: 'Theo Park (Run)' },
    });
    fireEvent.change(within(details()).getByLabelText('Birthday'), {
      target: { value: '2 May' },
    });
    expect(
      within(castList()).getByRole('button', { name: 'Edit Theo Park (Run) for this run' }),
    ).toBeInTheDocument();
    expect(within(castList()).getByText('Edited')).toBeInTheDocument();
    expect(
      useCharacters.getState().records.find((record) => record.id === 'theo_park')!.bible.name,
    ).toBe('Theo Park');
    expect(
      useCharacters.getState().records.find((record) => record.id === 'theo_park')!.bible.birthday,
    ).toBe('');
    expect(within(details()).getByRole('button', { name: 'Reset to library' })).toBeInTheDocument();

    // Each detail section is collapsible; Schedule is not edited here - it belongs
    // only to the Generate step.
    for (const title of [
      'Personality, Voice & Intimacy',
      'Voice by relationship',
      'Attraction & stat preference',
    ]) {
      expect(within(details()).getByRole('button', { name: title })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    }
    expect(within(details()).queryByRole('button', { name: 'Schedule' })).not.toBeInTheDocument();
    expect(within(details()).queryByText(/No regular events yet/)).not.toBeInTheDocument();
    expect(
      within(details()).queryByRole('button', { name: '+ Add event' }),
    ).not.toBeInTheDocument();
    // The run editor exposes the new field set (same labels as the library editor).
    const expectedFieldLabels = [
      'Personality',
      'Voice & Mannerisms',
      'Romance',
      'Sexuality',
      'Unknown / Strangers',
      'Acquaintances',
      'Friends',
      'Enemies',
      'Rivals',
      'Crushing',
      'Lovers',
      'Family',
    ];
    for (const label of expectedFieldLabels) {
      expect(within(details()).getByLabelText(label)).toBeInTheDocument();
    }
    expect(within(details()).getByLabelText('Personality')).toHaveAttribute(
      'placeholder',
      'Temperament, flaws, tastes/hobbies, secrets, and inner contradictions',
    );
    expect(within(details()).getByLabelText('Voice & Mannerisms')).toHaveAttribute(
      'placeholder',
      'Baseline speaking/texting style, humor, physical tells, and habits',
    );
    expect(within(details()).getByLabelText('Romance')).toHaveAttribute(
      'placeholder',
      'Romantic orientation, dating type, attachment/relationship style, emotional boundaries',
    );
    expect(within(details()).getByLabelText('Sexuality')).toHaveAttribute(
      'placeholder',
      'Sexual orientation, intimate preferences, and physical/intimate boundaries',
    );

    const coreToggle = within(details()).getByRole('button', {
      name: 'Personality, Voice & Intimacy',
    });
    expect(coreToggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(details()).getByLabelText('Personality')).toBeInTheDocument();
    fireEvent.click(coreToggle);
    expect(coreToggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(details()).queryByLabelText('Personality')).not.toBeInTheDocument();
    fireEvent.click(coreToggle);
    expect(within(details()).getByLabelText('Personality')).toBeInTheDocument();

    // Run-only edits flow into the Relationships step labels.
    const header = screen.getByLabelText('Setup steps');
    fireEvent.click(within(header).getByRole('button', { name: /Relationships/ }));
    expect(stepTitle()).toBe('Relationships');
    expect(screen.getByLabelText('Affinity for Theo Park (Run)')).toBeInTheDocument();
    fireEvent.click(within(header).getByRole('button', { name: /Characters/ }));
    expect(stepTitle()).toBe('Characters');
    expect(within(details()).getByLabelText('Name')).toHaveValue('Theo Park (Run)');
    expect(within(details()).getByLabelText('Birthday')).toHaveValue('2 May');
    fireEvent.click(within(details()).getByRole('button', { name: 'Reset to library' }));
    expect(within(details()).getByLabelText('Name')).toHaveValue('Theo Park');
    expect(within(details()).getByLabelText('Birthday')).toHaveValue('');
    expect(screen.queryByText('Edited')).not.toBeInTheDocument();

    // Remove from cast buttons live in the details header; removing everyone blocks Next.
    fireEvent.click(
      within(details()).getByRole('button', { name: 'Remove Theo Park from the cast' }),
    );
    expect(within(castList()).getAllByRole('listitem')).toHaveLength(2);
    expect(
      within(details()).getByRole('heading', { level: 3, name: 'Maya Chen' }),
    ).toBeInTheDocument();
    fireEvent.click(
      within(details()).getByRole('button', { name: 'Remove Maya Chen from the cast' }),
    );
    expect(within(castList()).getAllByRole('listitem')).toHaveLength(1);
    expect(
      within(details()).getByRole('heading', { level: 3, name: 'Rin Sato' }),
    ).toBeInTheDocument();
    fireEvent.click(
      within(details()).getByRole('button', { name: 'Remove Rin Sato from the cast' }),
    );
    expect(within(castPane()).queryByRole('list', { name: 'Major cast' })).not.toBeInTheDocument();
    expect(
      within(castPane()).getByText(
        'No characters in the cast yet. Use + Add character to bring in someone from the library.',
      ),
    ).toBeInTheDocument();
    goNext();
    expect(stepTitle()).toBe('Characters');
    expect(
      screen.getAllByText('Select at least one character for the run’s major cast.').length,
    ).toBeGreaterThan(0);

    // Add multiple characters back at once through the header modal: tick checkboxes,
    // then click Add selected.
    fireEvent.click(within(panelHead).getByRole('button', { name: '+ Add character' }));
    dialog = screen.getByRole('dialog', { name: 'Add characters' });
    const available = within(dialog).getByRole('list', { name: 'Available characters' });
    expect(within(available).getAllByRole('listitem')).toHaveLength(3);
    // No instruction hint above the list; the checkboxes and Add selected button are self-explanatory.
    expect(within(dialog).queryByText(/Select one or more characters/)).not.toBeInTheDocument();
    const addSelectedCastBtn = within(dialog).getByRole('button', { name: 'Add selected' });
    expect(addSelectedCastBtn).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Select Theo Park' }));
    expect(within(dialog).getByRole('button', { name: 'Add selected (1)' })).toBeEnabled();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Select Rin Sato' }));
    expect(within(dialog).getByRole('checkbox', { name: 'Select Theo Park' })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Select Rin Sato' })).toBeChecked();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add selected (2)' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(castList()).getAllByRole('listitem')).toHaveLength(2);
    expect(within(castList()).getByText('Theo Park')).toBeInTheDocument();
    expect(within(castList()).getByText('Rin Sato')).toBeInTheDocument();
    expect(
      within(details()).getByRole('heading', { level: 3, name: 'Theo Park' }),
    ).toBeInTheDocument();

    goNext();
    expect(stepTitle()).toBe('Protagonist');
    clickButton('Back');
    expect(stepTitle()).toBe('Characters');
    expect(within(castList()).getAllByRole('listitem')).toHaveLength(2);
    expect(within(castList()).getByText('Theo Park')).toBeInTheDocument();
    expect(within(castList()).getByText('Rin Sato')).toBeInTheDocument();
  });

  it('shows a clear empty state when the character library has no characters', async () => {
    setCharacterList([]);
    await openWizard();
    goNext();
    expect(stepTitle()).toBe('Characters');
    expect(
      within(screen.getByLabelText('Cast list')).getByText(
        /No characters in the library yet\. Add characters in the Characters screen/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Major cast' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '+ Add character' }));
    const dialog = screen.getByRole('dialog', { name: 'Add characters' });
    expect(dialog).toHaveTextContent(
      'No characters in the library yet. Add characters in the Characters screen first.',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    goNext();
    expect(stepTitle()).toBe('Characters');
    expect(
      screen.getAllByText('Select at least one character for the run’s major cast.').length,
    ).toBeGreaterThan(0);
  });

  it('keeps Protagonist fields optional, validates age, and previews the accent color live', async () => {
    await openWizard();
    goNext(); // Characters
    goNext(); // Protagonist
    expect(stepTitle()).toBe('Protagonist');

    expect(screen.queryByRole('heading', { name: 'Your protagonist' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Everything here is optional/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveAttribute('placeholder', 'unnamed');
    expect(screen.getByLabelText('Pronouns')).toHaveAttribute('placeholder', 'you');
    expect(screen.getByLabelText('Age')).toHaveValue(null);
    expect(screen.getByLabelText('Accent color')).toHaveValue('#e0a066');
    expect(screen.getByLabelText('Physical appearance')).toHaveValue('');
    expect(screen.getByLabelText('Bio')).toHaveValue('');
    expect(screen.queryByLabelText('Background')).not.toBeInTheDocument();

    // Blank fields are valid (they fall back to unnamed / you).
    goNext();
    expect(stepTitle()).toBe('Character Sheet');
    clickButton('Back');

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Wren' } });
    fireEvent.change(screen.getByLabelText('Age'), { target: { value: '17.5' } });
    fireEvent.change(screen.getByLabelText('Pronouns'), { target: { value: 'she/her' } });
    fireEvent.change(screen.getByLabelText('Physical appearance'), {
      target: { value: 'Tall, dark coat, paint-stained sleeves.' },
    });
    fireEvent.change(screen.getByLabelText('Bio'), { target: { value: 'New in town.' } });
    fireEvent.change(screen.getByLabelText('Accent color'), { target: { value: '#38bdf8' } });

    goNext();
    expect(stepTitle()).toBe('Protagonist');
    expect(screen.getAllByText('Age must be a whole number from 0 to 999.').length).toBeGreaterThan(
      0,
    );
    fireEvent.change(screen.getByLabelText('Age'), { target: { value: '27' } });
    goNext();
    expect(stepTitle()).toBe('Character Sheet');
    clickButton('Back');
    expect(screen.getByLabelText('Name')).toHaveValue('Wren');
    expect(screen.getByLabelText('Age')).toHaveValue(27);
    expect(screen.getByLabelText('Accent color')).toHaveValue('#38bdf8');
    expect(
      screen.getByText(`${800 - 'Tall, dark coat, paint-stained sleeves.'.length} left`),
    ).toBeInTheDocument();
  });

  it('validates Character Sheet stats (under-max allowed, over-max needs the checkbox, below 10 allowed) and skills (added as a list, unique, up to 3 words), with the money/rent section cut', async () => {
    await openWizard();
    goNext(); // Characters
    goNext(); // Protagonist
    goNext(); // Character Sheet
    expect(stepTitle()).toBe('Character Sheet');

    // Stats are draggable 0-100 indicator bars paired with the design-doc band +
    // stat name. Starting stats of 10 are Bad; the bar top is 100 even though creation
    // only has 65 points to spend.
    for (const label of ['Fitness', 'Appearance', 'Smarts', 'Charm']) {
      const slider = screen.getByRole('slider', { name: `Adjust ${label}` });
      expect(slider).toHaveValue('10');
      expect(slider).toHaveAttribute('max', '100');
      expect(screen.getByText(`bad ${label.toLowerCase()}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId('stat-total')).toHaveTextContent('Total 40 / 65');
    const overMaxToggle = () => screen.getByRole('checkbox', { name: 'Allow stats over maximum' });
    expect(overMaxToggle()).not.toBeChecked();
    // Explicit numbers (also 0-100) and stepper buttons exist alongside the draggable bars.
    for (const label of ['Fitness', 'Appearance', 'Smarts', 'Charm']) {
      expect(screen.getByRole('button', { name: `Decrease ${label}` })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: `Increase ${label}` })).toBeInTheDocument();
      expect(screen.getByLabelText(label)).toHaveValue(10);
      expect(screen.getByLabelText(label)).toHaveAttribute('max', '100');
    }
    // Presets, the points-left pill and the stats hint are cut.
    for (const cut of [
      'Balanced 20 / 15 / 15 / 15',
      'Focused 30 / 15 / 10 / 10',
      'Reset to 10 each',
    ]) {
      expect(screen.queryByRole('button', { name: cut })).not.toBeInTheDocument();
    }
    expect(screen.queryByText(/points? left/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Each stat starts at 10/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Up to 3 freeform skills/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Stats and money are always tracked/)).not.toBeInTheDocument();
    // The Starting money & rent section is cut from the Character Sheet step.
    expect(screen.queryByRole('region', { name: 'Starting money & rent' })).not.toBeInTheDocument();
    expect(screen.queryByText('Starting money & rent')).not.toBeInTheDocument();
    expect(screen.queryByText('$5,000', { selector: 'strong' })).not.toBeInTheDocument();
    expect(screen.queryByText('$800', { selector: 'strong' })).not.toBeInTheDocument();

    // Stepper buttons, explicit numbers and dragging all update the same stat.
    fireEvent.click(screen.getByRole('button', { name: 'Increase Fitness' }));
    expect(screen.getByRole('slider', { name: 'Adjust Fitness' })).toHaveValue('11');
    expect(screen.getByLabelText('Fitness')).toHaveValue(11);
    expect(screen.getByTestId('stat-total')).toHaveTextContent('Total 41 / 65');
    fireEvent.click(screen.getByRole('button', { name: 'Decrease Fitness' }));
    expect(screen.getByRole('slider', { name: 'Adjust Fitness' })).toHaveValue('10');
    expect(screen.getByLabelText('Fitness')).toHaveValue(10);
    fireEvent.change(screen.getByLabelText('Fitness'), { target: { value: '5' } });
    expect(screen.getByRole('slider', { name: 'Adjust Fitness' })).toHaveValue('5');
    expect(screen.getByText('bad fitness')).toBeInTheDocument();
    expect(screen.getByTestId('stat-total')).toHaveTextContent('Total 35 / 65');
    setStats({ fitness: 6 });
    expect(screen.getByLabelText('Fitness')).toHaveValue(6);
    expect(screen.getByText('bad fitness')).toBeInTheDocument();
    setStats({ fitness: 5, appearance: 25, smarts: 20, charm: 15 });
    expect(screen.getByLabelText('Appearance')).toHaveValue(25);
    expect(screen.getByText('average appearance')).toBeInTheDocument();
    expect(screen.getByText('average smarts')).toBeInTheDocument();
    expect(screen.getByText('average charm')).toBeInTheDocument();
    expect(screen.getByTestId('stat-total')).toHaveTextContent('Total 65 / 65');

    // At the 65 budget, raising a stat takes the overflow from the other stats.
    // Stepper: Fitness +1 takes one point from Appearance (the highest other stat).
    fireEvent.click(screen.getByRole('button', { name: 'Increase Fitness' }));
    expect(screen.getByLabelText('Fitness')).toHaveValue(6);
    expect(screen.getByLabelText('Appearance')).toHaveValue(24);
    expect(screen.getByLabelText('Smarts')).toHaveValue(20);
    expect(screen.getByLabelText('Charm')).toHaveValue(15);
    expect(screen.getByTestId('stat-total')).toHaveTextContent('Total 65 / 65');

    // Drag: raising Appearance to 30 drains 6 points from the highest other stats.
    setStats({ appearance: 30 });
    expect(screen.getByLabelText('Fitness')).toHaveValue(6);
    expect(screen.getByLabelText('Appearance')).toHaveValue(30);
    expect(screen.getByLabelText('Smarts')).toHaveValue(14);
    expect(screen.getByLabelText('Charm')).toHaveValue(15);
    expect(screen.getByText('decent appearance')).toBeInTheDocument();
    expect(screen.getByTestId('stat-total')).toHaveTextContent('Total 65 / 65');

    // Explicit number: typing Charm 35 takes the 20 extra points from Appearance
    // and Smarts, levelling them down together to 12 each. 35 is Decent (30-49).
    fireEvent.change(screen.getByLabelText('Charm'), { target: { value: '35' } });
    expect(screen.getByLabelText('Fitness')).toHaveValue(6);
    expect(screen.getByLabelText('Appearance')).toHaveValue(12);
    expect(screen.getByLabelText('Smarts')).toHaveValue(12);
    expect(screen.getByLabelText('Charm')).toHaveValue(35);
    expect(screen.getByText('decent charm')).toBeInTheDocument();
    expect(screen.getByTestId('stat-total')).toHaveTextContent('Total 65 / 65');

    // If every other stat is already 0, the stat cannot rise above 65 (even though the
    // bar and inputs accept up to 100). 65 falls in the Good band (50-69).
    fireEvent.change(screen.getByLabelText('Fitness'), { target: { value: '65' } });
    expect(screen.getByLabelText('Fitness')).toHaveValue(65);
    expect(screen.getByLabelText('Appearance')).toHaveValue(0);
    expect(screen.getByLabelText('Smarts')).toHaveValue(0);
    expect(screen.getByLabelText('Charm')).toHaveValue(0);
    expect(screen.getByText('good fitness')).toBeInTheDocument();
    expect(screen.getByTestId('stat-total')).toHaveTextContent('Total 65 / 65');
    expect(screen.getByRole('button', { name: 'Increase Fitness' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Increase Fitness' }));
    expect(screen.getByLabelText('Fitness')).toHaveValue(65);
    expect(screen.getByRole('slider', { name: 'Adjust Fitness' })).toHaveValue('65');

    // A total under 65 is valid: Next passes without touching the over-max checkbox.
    fireEvent.click(screen.getByRole('button', { name: 'Decrease Fitness' }));
    expect(screen.getByTestId('stat-total')).toHaveTextContent('Total 64 / 65');
    goNext();
    expect(stepTitle()).toBe('Tone & Pace');
    clickButton('Back');
    expect(stepTitle()).toBe('Character Sheet');

    allocateBalancedStats();
    expect(screen.getByRole('slider', { name: 'Adjust Fitness' })).toHaveValue('20');
    expect(screen.getByRole('slider', { name: 'Adjust Appearance' })).toHaveValue('15');
    expect(screen.getByRole('slider', { name: 'Adjust Smarts' })).toHaveValue('15');
    expect(screen.getByRole('slider', { name: 'Adjust Charm' })).toHaveValue('15');
    expect(screen.getByTestId('stat-total')).toHaveTextContent('Total 65 / 65');

    // Starting skills: a text box + Add skill button feeds a removable list with no fixed cap.
    const skillInput = screen.getByLabelText('Add a skill');
    const addSkillBtn = () => screen.getByRole('button', { name: 'Add skill' });
    const skillList = () => screen.getByRole('list', { name: 'Starting skills' });
    expect(skillInput).toHaveAttribute('maxlength', '60');
    expect(addSkillBtn()).toBeDisabled();
    expect(screen.getByText('No starting skills yet. Add one above.')).toBeInTheDocument();
    expect(screen.queryByText(/Starts at Beginner/)).not.toBeInTheDocument();

    fireEvent.change(skillInput, { target: { value: '  Cooking ' } });
    expect(addSkillBtn()).toBeEnabled();
    fireEvent.click(addSkillBtn());
    expect(within(skillList()).getAllByRole('listitem')).toHaveLength(1);
    expect(within(skillList()).getByText('Cooking')).toBeInTheDocument();
    expect(within(skillList()).getByText('Beginner')).toBeInTheDocument();
    expect(skillInput).toHaveValue('');

    // Duplicate names are rejected inline and do not join the list.
    fireEvent.change(skillInput, { target: { value: 'cooking' } });
    fireEvent.click(addSkillBtn());
    expect(screen.getByRole('alert')).toHaveTextContent('Starting skills must be unique.');
    expect(within(skillList()).getAllByRole('listitem')).toHaveLength(1);
    expect(skillInput).toHaveValue('cooking');

    // Typing clears the inline alert; more than 3 words is rejected.
    fireEvent.change(skillInput, { target: { value: 'one two three four' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(addSkillBtn());
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Use 3 words or fewer for each starting skill.',
    );
    expect(within(skillList()).getAllByRole('listitem')).toHaveLength(1);

    // Adding more skills has no hard count cap; submitting the form (Enter) adds too.
    for (const name of ['Guitar', 'Public speaking', 'Spanish', 'Painting', 'Running']) {
      fireEvent.change(skillInput, { target: { value: name } });
      fireEvent.click(addSkillBtn());
    }
    fireEvent.change(skillInput, { target: { value: 'Cycling' } });
    fireEvent.submit(skillInput.closest('form')!);
    expect(within(skillList()).getAllByRole('listitem')).toHaveLength(7);
    expect(within(skillList()).getAllByText('Beginner')).toHaveLength(7);
    expect(within(skillList()).getByText('Cycling')).toBeInTheDocument();

    // Any skill can be removed from the list.
    fireEvent.click(screen.getByRole('button', { name: 'Remove Spanish' }));
    expect(within(skillList()).getAllByRole('listitem')).toHaveLength(6);
    expect(within(skillList()).queryByText('Spanish')).not.toBeInTheDocument();

    // Over the maximum: the checkbox (unchecked by default) lets stats rise past 65
    // up to 100 each without taking points from the other stats.
    expect(overMaxToggle()).not.toBeChecked();
    fireEvent.click(overMaxToggle());
    expect(overMaxToggle()).toBeChecked();
    fireEvent.change(screen.getByLabelText('Fitness'), { target: { value: '80' } });
    expect(screen.getByLabelText('Fitness')).toHaveValue(80);
    expect(screen.getByRole('slider', { name: 'Adjust Fitness' })).toHaveValue('80');
    expect(screen.getByLabelText('Appearance')).toHaveValue(15);
    expect(screen.getByLabelText('Smarts')).toHaveValue(15);
    expect(screen.getByLabelText('Charm')).toHaveValue(15);
    expect(screen.getByTestId('stat-total')).toHaveTextContent('Total 125 / 65');
    fireEvent.change(screen.getByLabelText('Fitness'), { target: { value: '100' } });
    expect(screen.getByLabelText('Fitness')).toHaveValue(100);
    expect(screen.getByTestId('stat-total')).toHaveTextContent('Total 145 / 65');
    expect(screen.getByRole('button', { name: 'Increase Fitness' })).toBeDisabled();

    // Unchecking with a total over 65 blocks Next until the checkbox is on again.
    fireEvent.click(overMaxToggle());
    expect(overMaxToggle()).not.toBeChecked();
    goNext();
    expect(stepTitle()).toBe('Character Sheet');
    expect(
      screen.getAllByText('Stats must total at most 65 (currently 145).').length,
    ).toBeGreaterThan(0);
    fireEvent.click(overMaxToggle());
    expect(overMaxToggle()).toBeChecked();
    expect(
      screen.queryByText('Stats must total at most 65 (currently 145).'),
    ).not.toBeInTheDocument();

    goNext();
    expect(stepTitle()).toBe('Tone & Pace');
  });

  it('sets the starting season on The City step and sets tone and pace', async () => {
    await openWizard();

    const seasonSelect = () => screen.getByLabelText('Starting season');
    expect(screen.getByText('Day 1 · Morning')).toBeInTheDocument();

    fireEvent.change(seasonSelect(), { target: { value: 'spring' } });
    expect(seasonSelect()).toHaveValue('spring');
    expect(screen.getByText(/1 March/)).toBeInTheDocument();

    fireEvent.change(seasonSelect(), { target: { value: 'winter' } });
    expect(seasonSelect()).toHaveValue('winter');
    expect(screen.getByText(/1 December/)).toBeInTheDocument();

    // Optional seasonal note fields are present for all four seasons.
    expect(screen.getByLabelText('City in Spring')).toBeInTheDocument();
    expect(screen.getByLabelText('City in Summer')).toBeInTheDocument();
    expect(screen.getByLabelText('City in Autumn')).toBeInTheDocument();
    expect(screen.getByLabelText('City in Winter')).toBeInTheDocument();

    const header = screen.getByLabelText('Setup steps');
    fireEvent.click(within(header).getByRole('button', { name: /Tone & Pace/ }));
    expect(stepTitle()).toBe('Tone & Pace');
    const toneGroup = screen.getByRole('group', { name: 'Tone' });
    const paceGroup = screen.getByRole('group', { name: 'Pace' });
    // Step hints are cut, and both groups add a Write your own option.
    expect(screen.queryByText(/Colors all narration/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Guides how freely time moves/)).not.toBeInTheDocument();
    expect(within(toneGroup).getAllByRole('radio')).toHaveLength(TONES.length + 1);
    expect(within(paceGroup).getAllByRole('radio')).toHaveLength(PACES.length + 1);
    const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const radioNamed = (group: HTMLElement, label: string) =>
      within(group).getByRole('radio', { name: new RegExp(escapeRegExp(label)) });
    const defaultToneOption = TONES.find((tone) => tone.id === DEFAULT_TONE) ?? TONES[0]!;
    const defaultPaceOption = PACES.find((pace) => pace.id === DEFAULT_PACE) ?? PACES[0]!;
    const alternateTone = TONES.find((tone) => tone.id !== defaultToneOption.id) ?? TONES[0]!;
    const alternatePace = PACES.find((pace) => pace.id !== defaultPaceOption.id) ?? PACES[0]!;
    expect(radioNamed(toneGroup, defaultToneOption.label)).toBeChecked();
    expect(radioNamed(paceGroup, defaultPaceOption.label)).toBeChecked();
    for (const tone of TONES) {
      expect(radioNamed(toneGroup, tone.label)).toBeInTheDocument();
    }
    for (const pace of PACES) {
      expect(radioNamed(paceGroup, pace.label)).toBeInTheDocument();
    }
    expect(within(toneGroup).getByRole('radio', { name: /Write your own/ })).toBeInTheDocument();
    expect(within(paceGroup).getByRole('radio', { name: /Write your own/ })).toBeInTheDocument();
    fireEvent.click(radioNamed(toneGroup, alternateTone.label));
    fireEvent.click(radioNamed(paceGroup, alternatePace.label));
    expect(radioNamed(toneGroup, alternateTone.label)).toBeChecked();
    expect(radioNamed(toneGroup, defaultToneOption.label)).not.toBeChecked();
    expect(radioNamed(paceGroup, alternatePace.label)).toBeChecked();

    // Write your own reveals a text box for each choice; presets stay available.
    fireEvent.click(within(toneGroup).getByRole('radio', { name: /Write your own/ }));
    fireEvent.click(within(paceGroup).getByRole('radio', { name: /Write your own/ }));
    expect(within(toneGroup).getByRole('radio', { name: /Write your own/ })).toBeChecked();
    expect(within(paceGroup).getByRole('radio', { name: /Write your own/ })).toBeChecked();
    expect(radioNamed(paceGroup, alternatePace.label)).not.toBeChecked();
    expect(screen.getByLabelText('Custom tone')).toHaveAttribute('maxlength', '300');
    expect(screen.getByLabelText('Custom pace')).toHaveAttribute('maxlength', '300');

    // Blank custom text blocks Next with both inline errors.
    goNext();
    expect(stepTitle()).toBe('Tone & Pace');
    expect(screen.getAllByText('Describe your custom tone.').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Describe your custom pace.').length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText('Custom tone'), {
      target: { value: '  Dreamlike and wistful  ' },
    });
    fireEvent.change(screen.getByLabelText('Custom pace'), {
      target: { value: '  Quick scenes with long pauses  ' },
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    goNext();
    expect(stepTitle()).toBe('Relationships');
  });

  it('configures starting meters and relationships, summarizes everything in Review, and starts a saved first morning', async () => {
    const requestSpy = vi.spyOn(platform.http, 'request');
    useUI.setState({ screen: 'setup' });
    await openWizard();
    fireEvent.change(screen.getByLabelText('Starting season'), { target: { value: 'winter' } });
    goNext(); // Characters

    // Enter the protagonist on the way through so the Review can show it.
    goNext(); // Protagonist
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Wren' } });
    fireEvent.change(screen.getByLabelText('Age'), { target: { value: '27' } });
    fireEvent.change(screen.getByLabelText('Pronouns'), { target: { value: 'she/her' } });
    fireEvent.change(screen.getByLabelText('Physical appearance'), {
      target: { value: 'Tall, dark coat.' },
    });
    fireEvent.change(screen.getByLabelText('Bio'), { target: { value: 'New in town.' } });
    goNext(); // Character Sheet
    allocateBalancedStats();
    const mainSkillInput = screen.getByLabelText('Add a skill');
    for (const name of ['Cooking', 'Guitar']) {
      fireEvent.change(mainSkillInput, { target: { value: name } });
      fireEvent.click(screen.getByRole('button', { name: 'Add skill' }));
    }
    goNext(); // Tone & Pace
    const mainToneGroup = screen.getByRole('group', { name: 'Tone' });
    const mainPaceGroup = screen.getByRole('group', { name: 'Pace' });
    fireEvent.click(within(mainToneGroup).getByRole('radio', { name: /Write your own/ }));
    fireEvent.click(within(mainPaceGroup).getByRole('radio', { name: /Write your own/ }));
    fireEvent.change(screen.getByLabelText('Custom tone'), {
      target: { value: 'Dreamlike and wistful' },
    });
    fireEvent.change(screen.getByLabelText('Custom pace'), {
      target: { value: 'Quick scenes with long pauses' },
    });
    goNext(); // Relationships
    expect(stepTitle()).toBe('Relationships');
    expect(screen.queryByText(/How each selected character starts/)).not.toBeInTheDocument();
    expect(screen.queryByText(/How A sees B/)).not.toBeInTheDocument();

    // Starting meters default to 0. The quick buttons add or subtract 10 (clamped to
    // -100..+100) rather than setting the meter to a fixed -10/+10 value.
    expect(screen.getByLabelText('Affinity for Maya Chen')).toHaveValue('0');
    expect(screen.getByLabelText('Attraction for Maya Chen')).toHaveValue('0');
    const affinityAdjust = screen.getByRole('group', {
      name: 'Affinity quick adjustments for Maya Chen',
    });
    expect(
      within(affinityAdjust)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['-10', '+10']);
    expect(
      screen.queryByRole('button', { name: /^Set (Affinity|Attraction)/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add 10 to Affinity for Maya Chen' }));
    expect(screen.getByLabelText('Affinity for Maya Chen')).toHaveValue('10');
    fireEvent.click(screen.getByRole('button', { name: 'Add 10 to Affinity for Maya Chen' }));
    expect(screen.getByLabelText('Affinity for Maya Chen')).toHaveValue('20');
    fireEvent.click(
      screen.getByRole('button', { name: 'Subtract 10 from Affinity for Maya Chen' }),
    );
    expect(screen.getByLabelText('Affinity for Maya Chen')).toHaveValue('10');

    // Repeated subtraction keeps stepping by 10 and stops (disabled) at -100.
    const subtractAttraction = () =>
      screen.getByRole('button', { name: 'Subtract 10 from Attraction for Maya Chen' });
    for (let step = 0; step < 12; step += 1) fireEvent.click(subtractAttraction());
    expect(screen.getByLabelText('Attraction for Maya Chen')).toHaveValue('-100');
    expect(subtractAttraction()).toBeDisabled();

    // The slider still sets an exact value; +10 then adds from there and clamps at +100.
    fireEvent.change(screen.getByLabelText('Attraction for Maya Chen'), {
      target: { value: '95' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add 10 to Attraction for Maya Chen' }));
    expect(screen.getByLabelText('Attraction for Maya Chen')).toHaveValue('100');
    expect(
      screen.getByRole('button', { name: 'Add 10 to Attraction for Maya Chen' }),
    ).toBeDisabled();

    // Values used by the Review assertion below.
    fireEvent.change(screen.getByLabelText('Affinity for Maya Chen'), {
      target: { value: '15' },
    });
    fireEvent.change(screen.getByLabelText('Attraction for Maya Chen'), {
      target: { value: '-10' },
    });
    expect(screen.getByLabelText('Affinity for Maya Chen')).toHaveValue('15');
    expect(screen.getByLabelText('Attraction for Maya Chen')).toHaveValue('-10');

    // The Relationships step uses a cast side menu. For the selected character (Maya Chen
    // by default) the Protagonist options are a static, always-open section above Starting
    // meters; every other cast member gets a collapsed collapsible section.
    const relationshipCastList = screen.getByRole('list', { name: 'Cast for relationships' });
    expect(within(relationshipCastList).getAllByRole('listitem')).toHaveLength(3);
    const settings = relationshipSettings();
    // The player entered "Wren" as the protagonist's name, so the section heading uses it.
    const protagonistHeading = within(settings).getByRole('heading', {
      level: 4,
      name: 'Wren',
    });
    // The "Starting meters" heading is cut, but the meter controls remain between
    // the Protagonist section and the Relationships collapsible sections.
    expect(
      within(settings).queryByRole('heading', { level: 4, name: 'Starting meters' }),
    ).not.toBeInTheDocument();
    const relationshipsHeading = within(settings).getByRole('heading', {
      level: 4,
      name: 'Relationships',
    });
    expect(
      protagonistHeading.compareDocumentPosition(relationshipsHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const mayaAffinity = within(settings).getByLabelText('Affinity for Maya Chen');
    expect(
      protagonistHeading.compareDocumentPosition(mayaAffinity) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      mayaAffinity.compareDocumentPosition(relationshipsHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Protagonist options are not collapsible and the Protagonist label/heading is
    // replaced by the entered name.
    expect(
      within(settings).queryByRole('heading', { level: 4, name: 'Protagonist' }),
    ).not.toBeInTheDocument();
    expect(within(settings).queryByRole('button', { name: 'Wren' })).not.toBeInTheDocument();
    const mayaWrenInitial = screen.getByRole('group', { name: 'Maya Chen and Wren' });
    expect(within(mayaWrenInitial).getByLabelText('How Maya Chen sees Wren')).toHaveValue(
      'Unknown',
    );
    const mayaWrenSummary = within(mayaWrenInitial).getByLabelText('What Maya Chen thinks of Wren');
    expect(mayaWrenSummary).toHaveValue('Maya Chen has not met Wren yet.');
    expect(mayaWrenSummary).toBeDisabled();
    const mayaWrenDetails = within(mayaWrenInitial).getByLabelText(
      'Details of how Maya Chen sees Wren',
    );
    expect(mayaWrenDetails).toHaveValue('Maya Chen has not met Wren yet.');
    expect(mayaWrenDetails).toBeDisabled();
    // Only cast -> protagonist is stored; there are no fields for the protagonist's opinions.
    expect(
      within(mayaWrenInitial).queryByLabelText('How Wren sees Maya Chen'),
    ).not.toBeInTheDocument();
    expect(
      within(mayaWrenInitial).queryByLabelText('What Wren thinks of Maya Chen'),
    ).not.toBeInTheDocument();
    const theoSectionToggle = relationshipToggle('Theo Park');
    expect(theoSectionToggle).toHaveAttribute('aria-expanded', 'false');
    expect(theoSectionToggle).not.toHaveTextContent('Unknown');
    expect(theoSectionToggle.querySelector('[class*=castGroupNote]')).toBeNull();
    expect(relationshipToggle('Rin Sato')).toHaveAttribute('aria-expanded', 'false');
    expect(relationshipToggle('Rin Sato').querySelector('[class*=castGroupNote]')).toBeNull();
    expect(
      screen.queryByRole('group', { name: 'Maya Chen and Theo Park' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Maya Chen and Rin Sato' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('How Maya Chen sees Theo Park')).not.toBeInTheDocument();

    // Expanding Theo Park's section shows both directions: how X sees Y and how Y sees X.
    fireEvent.click(theoSectionToggle);
    expect(theoSectionToggle).toHaveAttribute('aria-expanded', 'true');
    const mayaTheo = screen.getByRole('group', { name: 'Maya Chen and Theo Park' });
    expect(within(mayaTheo).getByLabelText('How Maya Chen sees Theo Park')).toHaveValue('Unknown');
    expect(within(mayaTheo).getByLabelText('What Maya Chen thinks of Theo Park')).toHaveValue(
      'Maya Chen has not met Theo Park yet.',
    );
    expect(within(mayaTheo).getByLabelText('How Theo Park sees Maya Chen')).toHaveValue('Unknown');
    expect(within(mayaTheo).getByLabelText('What Theo Park thinks of Maya Chen')).toHaveValue(
      'Theo Park has not met Maya Chen yet.',
    );
    expect(within(mayaTheo).getByLabelText('Details of how Theo Park sees Maya Chen')).toHaveValue(
      'Theo Park has not met Maya Chen yet.',
    );
    fireEvent.change(within(mayaTheo).getByLabelText('How Maya Chen sees Theo Park'), {
      target: { value: 'Friend' },
    });
    expect(within(mayaTheo).getByLabelText('What Maya Chen thinks of Theo Park')).toHaveValue('');
    fireEvent.change(within(mayaTheo).getByLabelText('What Maya Chen thinks of Theo Park'), {
      target: { value: 'They share the café shifts.' },
    });
    fireEvent.change(within(mayaTheo).getByLabelText('Details of how Maya Chen sees Theo Park'), {
      target: { value: 'They have shared the counter for two years.' },
    });
    // A non-Unknown status appears as a note on the section toggle.
    expect(theoSectionToggle).toHaveTextContent('Friend');
    expect(within(theoSectionToggle).getByTitle('Maya Chen sees Theo Park')).toHaveTextContent(
      'Friend',
    );

    // Collapsing hides the fields again; expanding restores them with edits intact.
    fireEvent.click(theoSectionToggle);
    expect(theoSectionToggle).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByRole('group', { name: 'Maya Chen and Theo Park' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText('How Maya Chen sees Theo Park')).not.toBeInTheDocument();
    fireEvent.click(theoSectionToggle);
    expect(theoSectionToggle).toHaveAttribute('aria-expanded', 'true');
    expect(
      within(screen.getByRole('group', { name: 'Maya Chen and Theo Park' })).getByLabelText(
        'How Maya Chen sees Theo Park',
      ),
    ).toHaveValue('Friend');

    // Selecting Theo Park exposes his view; its sections start collapsed again. Maya Chen's
    // section shows both directions, with Maya's earlier entries already reflected.
    fireEvent.click(within(relationshipCastList).getByRole('button', { name: 'Select Theo Park' }));
    expect(relationshipToggle('Maya Chen')).toHaveAttribute('aria-expanded', 'false');
    expect(relationshipToggle('Rin Sato')).toHaveAttribute('aria-expanded', 'false');
    // Theo Park's Protagonist options are visible immediately, without expanding anything.
    expect(screen.getByRole('group', { name: 'Theo Park and Wren' })).toBeInTheDocument();
    openRelationshipSection('Maya Chen');
    const theoMaya = screen.getByRole('group', { name: 'Theo Park and Maya Chen' });
    expect(within(theoMaya).getByLabelText('How Maya Chen sees Theo Park')).toHaveValue('Friend');
    expect(within(theoMaya).getByLabelText('What Maya Chen thinks of Theo Park')).toHaveValue(
      'They share the café shifts.',
    );
    expect(within(theoMaya).getByLabelText('Details of how Maya Chen sees Theo Park')).toHaveValue(
      'They have shared the counter for two years.',
    );
    fireEvent.change(within(theoMaya).getByLabelText('How Theo Park sees Maya Chen'), {
      target: { value: 'Rival' },
    });
    fireEvent.change(within(theoMaya).getByLabelText('What Theo Park thinks of Maya Chen'), {
      target: { value: 'Wants the same shifts.' },
    });
    fireEvent.change(within(theoMaya).getByLabelText('Details of how Theo Park sees Maya Chen'), {
      target: { value: 'He resents how easily she handles the rush.' },
    });
    expect(within(theoMaya).getByLabelText('How Theo Park sees Maya Chen')).toHaveValue('Rival');

    // Back to Maya Chen: sections start collapsed again, and Theo's Rival view is mirrored.
    fireEvent.click(within(relationshipCastList).getByRole('button', { name: 'Select Maya Chen' }));
    const theoSectionAfter = relationshipToggle('Theo Park');
    expect(theoSectionAfter).toHaveAttribute('aria-expanded', 'false');
    // Both directional statuses are shown when they differ.
    expect(theoSectionAfter).toHaveTextContent('Friend · Rival');
    expect(within(theoSectionAfter).getByTitle('Maya Chen sees Theo Park')).toHaveTextContent(
      'Friend',
    );
    expect(within(theoSectionAfter).getByTitle('Theo Park sees Maya Chen')).toHaveTextContent(
      'Rival',
    );
    openRelationshipSection('Theo Park');
    const mayaTheoAgain = screen.getByRole('group', { name: 'Maya Chen and Theo Park' });
    expect(within(mayaTheoAgain).getByLabelText('How Maya Chen sees Theo Park')).toHaveValue(
      'Friend',
    );
    expect(within(mayaTheoAgain).getByLabelText('What Theo Park thinks of Maya Chen')).toHaveValue(
      'Wants the same shifts.',
    );
    expect(within(mayaTheoAgain).getByLabelText('How Theo Park sees Maya Chen')).toHaveValue(
      'Rival',
    );

    // Protagonist section (always open, above Starting meters): how Maya Chen sees and
    // what she thinks of Wren. There is no reverse direction.
    const mayaWren = screen.getByRole('group', { name: 'Maya Chen and Wren' });
    expect(within(mayaWren).getByLabelText('How Maya Chen sees Wren')).toHaveValue('Unknown');
    expect(within(mayaWren).getByLabelText('What Maya Chen thinks of Wren')).toHaveValue(
      'Maya Chen has not met Wren yet.',
    );
    expect(within(mayaWren).queryByLabelText('How Wren sees Maya Chen')).not.toBeInTheDocument();
    fireEvent.change(within(mayaWren).getByLabelText('How Maya Chen sees Wren'), {
      target: { value: 'Friend' },
    });
    fireEvent.change(within(mayaWren).getByLabelText('What Maya Chen thinks of Wren'), {
      target: { value: 'Trusts Wren with the café keys.' },
    });
    fireEvent.change(within(mayaWren).getByLabelText('Details of how Maya Chen sees Wren'), {
      target: { value: 'Leaves the back door unlocked for her.' },
    });
    expect(within(mayaWren).getByLabelText('How Maya Chen sees Wren')).toHaveValue('Friend');

    goNext(); // Generate
    expect(stepTitle()).toBe('Generate');
    act(() => useSettings.getState().selectConnection('openai'));
    requestSpy.mockImplementation(async (req) => echoGenerationResponse(req));
    await runGenerationEcho();
    expect(stepTitle()).toBe('Review');
    const callsAfterGeneration = requestSpy.mock.calls.length;

    // Every choice is summarized.
    expect(screen.getByRole('region', { name: 'City & home' })).toHaveTextContent('St. Clair Falls');
    expect(screen.getByRole('region', { name: 'City & home' })).toHaveTextContent(
      'Flat 3B, Mercer Court · $800 / week · first due Day 8',
    );
    // Echoed generation adds minor characters to each run place, so every place counts
    // as edited for this run while the library stays untouched.
    expect(screen.getByRole('region', { name: 'City & home' })).toHaveTextContent(
      'Edited for this run',
    );
    expect(screen.getByRole('region', { name: 'Major cast' })).toHaveTextContent(
      'Maya Chen, Theo Park, Rin Sato',
    );
    const protagonistSection = screen.getByRole('region', { name: 'Protagonist' });
    expect(protagonistSection).toHaveTextContent('Wren');
    expect(protagonistSection).toHaveTextContent('27');
    expect(protagonistSection).toHaveTextContent('she/her');
    expect(protagonistSection).toHaveTextContent('Tall, dark coat.');
    expect(protagonistSection).toHaveTextContent('New in town.');
    expect(protagonistSection).not.toHaveTextContent('Background');
    const sheet = screen.getByRole('region', { name: 'Character sheet' });
    expect(sheet).toHaveTextContent('Fitness 20');
    expect(sheet).toHaveTextContent('Appearance 15');
    expect(sheet).toHaveTextContent('Smarts 15');
    expect(sheet).toHaveTextContent('Charm 15');
    expect(sheet).toHaveTextContent('Total 65 / 65');
    expect(sheet).toHaveTextContent('Cooking (Beginner), Guitar (Beginner)');
    expect(sheet).toHaveTextContent('$5,000 starting cash');
    expect(sheet).toHaveTextContent('$800 weekly rent (first due Day 8)');
    const world = screen.getByRole('region', { name: 'When, tone & pace' });
    expect(world).toHaveTextContent('Day 1 · Winter ·');
    expect(world).toHaveTextContent('Morning');
    expect(world).toHaveTextContent('Dreamlike and wistful');
    expect(world).toHaveTextContent('Quick scenes with long pauses');
    const relationships = screen.getByRole('region', {
      name: 'Starting meters & relationships',
    });
    expect(relationships).toHaveTextContent('Maya Chen: Affinity +15 · Attraction -10');
    expect(relationships).toHaveTextContent('Theo Park: Affinity 0 · Attraction 0');
    expect(relationships).toHaveTextContent('Rin Sato: Affinity 0 · Attraction 0');
    expect(relationships).toHaveTextContent(
      'Maya Chen sees Theo Park: Friend — They share the café shifts. | They have shared the counter for two years.',
    );
    expect(relationships).toHaveTextContent(
      'Theo Park sees Maya Chen: Rival — Wants the same shifts. | He resents how easily she handles the rush.',
    );

    expect(relationships).toHaveTextContent(
      'Maya Chen sees Wren: Friend — Trusts Wren with the café keys. | Leaves the back door unlocked for her.',
    );
    expect(relationships).not.toHaveTextContent('Wren sees Maya Chen');
    expect(relationships).not.toHaveTextContent('Theo Park sees Wren');

    // Save title defaults to <protagonist> — <city name>; editing sticks and can be reset.
    const title = screen.getByRole('textbox', { name: 'Save title' });
    expect(title).toHaveValue('Wren — St. Clair Falls');
    expect(screen.getByText('Default title: Wren — St. Clair Falls')).toBeInTheDocument();
    fireEvent.change(title, { target: { value: 'A Lamp in the Window' } });
    expect(title).toHaveValue('A Lamp in the Window');
    expect(screen.getByText('Default title: Wren — St. Clair Falls')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use default title' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use default title' }));
    expect(title).toHaveValue('Wren — St. Clair Falls');
    expect(screen.queryByRole('button', { name: 'Use default title' })).not.toBeInTheDocument();

    // Clearing the title is invalid and blocks Start.
    fireEvent.change(title, { target: { value: '   ' } });
    clickButton('Start');
    expect(stepTitle()).toBe('Review');
    expect(screen.getAllByText('Save title is required.').length).toBeGreaterThan(0);
    expect(screen.getByText('Fix the highlighted fields before starting.')).toBeInTheDocument();

    // Valid title + Start copies the setup into the save database and opens home.
    fireEvent.change(title, { target: { value: 'A Lamp in the Window' } });
    clickButton('Start');
    await waitFor(() => expect(useUI.getState().screen).toBe('game'));
    const saveId = useGame.getState().activeSaveId;
    expect(saveId).not.toBeNull();
    expect(await loadActiveSaveId()).toBe(saveId);
    const saved = await loadGameSave(saveId!);
    expect(saved).not.toBeNull();
    expect(saved).toMatchObject({
      schemaVersion: 7,
      title: 'A Lamp in the Window',
      clock: { day: 1, slot: 'morning' },
      cash: 5000,
    });
    expect(saved).not.toHaveProperty('turn');
    expect(saved!.snapshot.saveTitle).toBe('A Lamp in the Window');
    expect(saved!.snapshot.city.cityName).toBe('St. Clair Falls');
    expect(saved!.snapshot.city.places.map((place) => place.id)).toContain('granite_and_pour');
    expect(saved!.snapshot.castIds).toEqual(['maya_chen', 'theo_park', 'rin_sato']);
    expect(saved!.snapshot.protagonist).toMatchObject({
      name: 'Wren',
      age: 27,
      pronouns: 'she/her',
      bio: 'New in town.',
      appearance: 'Tall, dark coat.',
      accentColor: '#e0a066',
    });
    expect(saved!.snapshot.protagonist).not.toHaveProperty('background');
    expect(saved!.snapshot).not.toHaveProperty('calendar');
    expect(saved!.snapshot).not.toHaveProperty('bibles');
    expect(saved!.snapshot.cast.maya_chen!.schedule.monday.evening).toEqual({
      location: 'granite_and_pour',
      activity: 'Maya Chen evening shift',
    });
    expect(saved!.snapshot.cast.maya_chen!.calendar).toHaveLength(1);
    expect(saved!.snapshot.cast.maya_chen!.calendar[0]).toMatchObject({
      kind: 'once',
      attendees: [],
      summary: '',
    });
    expect(saved!.snapshot.protagonist.calendar).toEqual([]);
    expect(saved!.snapshot.openingMessages).toHaveLength(3);
    expect(saved!.snapshot.openingMessages[0]).toContain('{{city}}');
    expect(saved!.snapshot.openingMessages[0]).toContain('half-unpacked apartment');
    expect(saved!.snapshot).not.toHaveProperty('openingNarration');
    expect(saved!.snapshot.cast.maya_chen).toMatchObject({
      name: 'Maya Chen',
      metProtagonist: false,
      gaveContactInfo: false,
    });
    expect(saved!.snapshot.cast.maya_chen!.summary).toContain(
      'Maya Chen keeps a steady routine in {{city}}',
    );
    expect(saved!.snapshot.cast.maya_chen!.relationships.theo_park).toEqual({
      status: 'Friend',
      summary: 'They share the café shifts.',
      details: 'They have shared the counter for two years.',
    });
    expect(saved!.snapshot.cast.maya_chen!.relationships.rin_sato).toEqual({
      status: 'Unknown',
      summary: 'Maya Chen has not met Rin Sato yet.',
      details: 'Maya Chen has not met Rin Sato yet.',
    });
    expect(saved!.snapshot.cast.maya_chen!.protagonistRelationship).toEqual({
      status: 'Friend',
      summary: 'Trusts Wren with the café keys.',
      details: 'Leaves the back door unlocked for her.',
    });
    expect(saved!.snapshot.city.places.find((place) => place.home)?.discovered).toBe(true);
    expect(
      saved!.snapshot.city.places
        .filter((place) => !place.home)
        .every((place) => place.discovered === false),
    ).toBe(true);
    expect(saved!.snapshot.cast.maya_chen!.homeLocationId).toBe('home_maya_chen');
    expect(saved!.snapshot.cast.maya_chen).not.toHaveProperty('home');
    expect(saved!.snapshot.city.places.find((place) => place.id === 'home_maya_chen')?.name).toBe(
      "Maya Chen's Place",
    );
    // The save appears on the Main Menu and the wizard session is cleared.
    expect(useGame.getState().recentSaves).toHaveLength(1);
    expect(useGame.getState().recentSaves[0]).toMatchObject({
      id: saveId,
      title: 'A Lamp in the Window',
      protagonist: 'Wren',
      place: 'Flat 3B, Mercer Court',
      cash: 5000,
    });
    expect(useGame.getState().recentSaves[0]!.excerpt).toContain('St. Clair Falls');
    expect(loadSetupSession()).toBeNull();
    // Start made no model requests beyond the Generate pass.
    expect(requestSpy.mock.calls.length).toBe(callsAfterGeneration);
  }, 180000);

  it('flags run-only place edits and unselected places in Review without touching the library', async () => {
    await openWizard();

    fireEvent.change(runPlaceInput('Name'), {
      target: { value: 'Granite & Pour (Run)' },
    });
    fireEvent.change(runPlaceInput('Summary'), {
      target: { value: 'Run-only summary.' },
    });
    // Remove Falls View Late Diner from the run; it should vanish from the run summary.
    fireEvent.click(screen.getByRole('button', { name: 'Edit Falls View Late Diner for this run' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove Falls View Late Diner from this run' }),
    );
    expect(
      screen.queryByRole('button', { name: 'Edit Falls View Late Diner for this run' }),
    ).not.toBeInTheDocument();

    goNext(); // Characters
    goNext(); // Protagonist
    goNext(); // Character Sheet
    allocateBalancedStats();
    goNext(); // Tone & Pace
    goNext(); // Relationships
    goNext(); // Generate
    expect(stepTitle()).toBe('Generate');
    installGenerationEchoMock();
    await runGenerationEcho();
    expect(stepTitle()).toBe('Review');

    const cityReview = screen.getByRole('region', { name: 'City & home' });
    expect(cityReview).toHaveTextContent('Granite & Pour (Run)');
    expect(cityReview).not.toHaveTextContent('Falls View Late Diner');
    expect(cityReview).toHaveTextContent('Edited for this run');
    expect(cityReview).toHaveTextContent('(7 of 8)');

    // The city library is untouched.
    expect(useCity.getState().city!.places[0]!.name).toBe('Granite & Pour');
    expect(
      useCity.getState().city!.places.find((place) => place.id === 'granite_and_pour')!.summary,
    ).toBe(createDefaultCity(1).places[0]!.summary);

    // Earlier steps remain reachable with their edits intact.
    clickButton('Back');
    expect(stepTitle()).toBe('Generate');
    clickButton('Back');
    expect(stepTitle()).toBe('Relationships');
    clickButton('Back');
    clickButton('Back');
    clickButton('Back');
    clickButton('Back');
    clickButton('Back');
    expect(stepTitle()).toBe('The City');
    expect(runPlaceInput('Name')).toHaveValue('Granite & Pour (Run)');
    expect(
      screen.queryByRole('button', { name: 'Edit Falls View Late Diner for this run' }),
    ).not.toBeInTheDocument();
  });

  it('edits minor characters for this run only, validates them, sends Markdown location/cast prompts to Generate, and shows generated ones in Review', async () => {
    await openWizard();
    const runEditor = screen.getByLabelText('Run-only place editor');
    expect(
      within(runEditor).getByText('No minor characters for this place yet.'),
    ).toBeInTheDocument();

    // Add a blank minor character row: placeholder reminders plus required validation.
    fireEvent.click(within(runEditor).getByRole('button', { name: '+ Add minor character' }));
    const runMinors = () => within(runEditor).getByRole('list', { name: 'Minor characters' });
    expect(within(runMinors()).getAllByRole('listitem')).toHaveLength(1);
    const nameField = () => screen.getByLabelText('Minor character 1 name');
    const summaryField = () => screen.getByLabelText('Minor character 1 summary');
    expect(nameField()).toHaveAttribute('placeholder', 'e.g. Mira');
    expect(summaryField()).toHaveAttribute(
      'placeholder',
      'Appearance, relationship to this place, and personality.',
    );
    goNext();
    expect(stepTitle()).toBe('The City');
    expect(await screen.findByText('Name is required.')).toBeInTheDocument();
    expect(screen.getByText('Summary is required.')).toBeInTheDocument();

    // Fill the place-bound minor character; the city library copy stays untouched.
    fireEvent.change(nameField(), { target: { value: 'Mira' } });
    fireEvent.change(summaryField(), {
      target: { value: 'Flour-dusted apron, runs the early shift, dry and warm with regulars.' },
    });
    expect(
      within(runEditor).getByRole('button', { name: 'Remove minor character Mira' }),
    ).toBeInTheDocument();
    expect(useCity.getState().city!.places[0]!.minorCharacters).toEqual([]);

    goNext(); // Characters
    goNext(); // Protagonist
    goNext(); // Character Sheet
    allocateBalancedStats();
    goNext(); // Tone & Pace
    goNext(); // Relationships
    goNext(); // Generate
    expect(stepTitle()).toBe('Generate');

    // Minor-character requests use Markdown sections: City & Style, Location, Major Cast.
    const requestSpy = installGenerationEchoMock();
    clickButton('Generate All');
    await screen.findByText('Details generated — Review is ready.');
    const placePrompts = requestSpy.mock.calls
      .map(([req]) => {
        const body = JSON.parse(req.body ?? '{}') as {
          messages?: { role: string; content: string }[];
        };
        const system = body.messages?.[0]?.content ?? '';
        if (!system.includes('ambient background regulars')) return undefined;
        return body.messages?.find((message) => message.role === 'user')?.content ?? '';
      })
      .filter((prompt): prompt is string => prompt !== undefined);
    // One request per selected location (tracked per location).
    expect(placePrompts).toHaveLength(10);
    const cafePrompt = placePrompts.find((prompt) => prompt.includes('**Name:** Granite & Pour'));
    expect(cafePrompt).toContain('## City & Style');
    expect(cafePrompt).toContain('## Location');
    expect(cafePrompt).toContain('**Name:** Granite & Pour');
    expect(cafePrompt).toContain('**Summary:**');
    expect(cafePrompt).toContain('**Description:**');
    expect(cafePrompt).toContain('## Major Cast');
    expect(cafePrompt).toContain('* Maya Chen');
    expect(cafePrompt).toContain('* Rin Sato');
    expect(cafePrompt).not.toContain('"place"');
    expect(cafePrompt).not.toContain('existingMinorCharacters');

    goNext();
    expect(stepTitle()).toBe('Review');
    const cityReview = screen.getByRole('region', { name: 'City & home' });
    const minorLines = within(cityReview).getByRole('list', { name: 'Minor characters' });
    expect(minorLines).toHaveTextContent('Mira (Granite & Pour)');
    expect(minorLines).toHaveTextContent(
      'Flour-dusted apron, runs the early shift, dry and warm with regulars.',
    );
    // Generated minor characters for the location are appended and shown too.
    expect(minorLines).toHaveTextContent('Mina of Granite & Pour');
    expect(minorLines).toHaveTextContent('Behind the counter, warm and brisk.');
    // The library place still has no minor characters.
    expect(useCity.getState().city!.places[0]!.minorCharacters).toEqual([]);
  });

  it('asks AI to pre-decide relationships: requires a provider, confirms before replacing manual details, reports progress, applies proposals, and cancels cleanly', async () => {
    await openRelationships();

    // No provider → inline error with an Open Settings shortcut.
    clickButton('Ask AI to pre-decide relationships');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'No story engine is connected. Connect a provider in Settings, then try again.',
    );
    clickButton('Open Settings');
    expect(useUI.getState().settingsOpen).toBe(true);
    useUI.setState({ settingsOpen: false });

    act(() => useSettings.getState().selectConnection('openai'));

    // Enter one manual relationship; asking the AI must confirm before replacing it.
    // Relationship sections start collapsed, so expand Theo Park's first.
    openRelationshipSection('Theo Park');
    const mayaTheo = screen.getByRole('group', { name: 'Maya Chen and Theo Park' });
    fireEvent.change(within(mayaTheo).getByLabelText('How Maya Chen sees Theo Park'), {
      target: { value: 'Enemy' },
    });
    fireEvent.change(within(mayaTheo).getByLabelText('What Maya Chen thinks of Theo Park'), {
      target: { value: 'Manual detail.' },
    });
    fireEvent.change(within(mayaTheo).getByLabelText('Details of how Maya Chen sees Theo Park'), {
      target: { value: 'Manual longer detail.' },
    });
    // With no protagonist name entered, the section heading and field labels use
    // "Protagonist" (never "unnamed").
    expect(
      within(relationshipSettings()).getByRole('heading', { level: 4, name: 'Protagonist' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Maya Chen and Protagonist' })).toBeInTheDocument();
    expect(screen.queryByLabelText('How Protagonist sees Maya Chen')).not.toBeInTheDocument();
    // A manually entered protagonist relationship (always visible above Starting meters)
    // is kept when AI proposals replace the cast-to-cast relationships.
    fireEvent.change(screen.getByLabelText('How Maya Chen sees Protagonist'), {
      target: { value: 'Acquaintance' },
    });
    fireEvent.change(screen.getByLabelText('What Maya Chen thinks of Protagonist'), {
      target: { value: 'Protagonist note.' },
    });
    fireEvent.change(screen.getByLabelText('Details of how Maya Chen sees Protagonist'), {
      target: { value: 'Protagonist longer note.' },
    });

    const pending: {
      resolve: (value: ReturnType<typeof reply>) => void;
      reject: (error: Error) => void;
      signal?: AbortSignal;
    }[] = [];
    const requestSpy = vi.spyOn(platform.http, 'request').mockImplementation((req) => {
      const body = JSON.parse(req.body ?? '{}') as {
        messages?: { role: string; content: string }[];
      };
      const system = body.messages?.[0]?.content ?? '';
      const user = body.messages?.find((message) => message.role === 'user')?.content ?? '';
      const isPrefill =
        system.includes('starting relationship') ||
        user.includes('## Selected Cast') ||
        user.includes('## Character A');
      if (!isPrefill) return Promise.resolve(echoGenerationResponse(req));
      return new Promise((resolve, reject) => {
        const entry = { resolve, reject, signal: req.signal };
        pending.push(entry);
        req.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    });

    clickButton('Ask AI to pre-decide relationships');
    let dialog = screen.getByRole('dialog', { name: 'Replace manual relationships?' });
    expect(dialog).toHaveTextContent('replace the relationship details you entered manually');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(requestSpy).not.toHaveBeenCalled();
    expect(within(mayaTheo).getByLabelText('How Maya Chen sees Theo Park')).toHaveValue('Enemy');
    expect(within(mayaTheo).getByLabelText('What Maya Chen thinks of Theo Park')).toHaveValue(
      'Manual detail.',
    );
    expect(within(mayaTheo).getByLabelText('Details of how Maya Chen sees Theo Park')).toHaveValue(
      'Manual longer detail.',
    );

    clickButton('Ask AI to pre-decide relationships');
    dialog = screen.getByRole('dialog', { name: 'Replace manual relationships?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Replace with AI proposals' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Progress: deciding → summarizing pair N of M. Navigation is locked while running.
    expect(await screen.findByText('Deciding relationships…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    expect(within(mayaTheo).getByLabelText('How Maya Chen sees Theo Park')).toBeDisabled();
    await waitFor(() => expect(pending).toHaveLength(1));

    await act(async () => {
      pending[0]!.resolve(
        reply(
          JSON.stringify({
            knownPairs: [
              { a: 'maya_chen', b: 'theo_park', aStatus: 'Friend', bStatus: 'Friend' },
              { a: 'theo_park', b: 'rin_sato', aStatus: 'Acquaintance', bStatus: 'Acquaintance' },
            ],
          }),
        ),
      );
    });
    expect(await screen.findByText('Summarizing pair 1 of 2…')).toBeInTheDocument();
    await waitFor(() => expect(pending).toHaveLength(2));

    await act(async () => {
      pending[1]!.resolve(
        reply(
          JSON.stringify({
            aSeesB: {
              status: 'Friend',
              summary: 'Likes having Theo around.',
              details: 'They have shared the early shift since spring.',
            },
            bSeesA: {
              status: 'Rival',
              summary: 'Wants the same shifts.',
              details: 'He keeps trying to beat her opening times.',
            },
          }),
        ),
      );
    });
    expect(await screen.findByText('Summarizing pair 2 of 2…')).toBeInTheDocument();
    await waitFor(() => expect(pending).toHaveLength(3));

    await act(async () => {
      pending[2]!.resolve(
        reply(
          JSON.stringify({
            aSeesB: {
              status: 'Acquaintance',
              summary: 'Knows Rin from the tram.',
              details: 'They nod on the late tram and once shared an umbrella.',
            },
            bSeesA: {
              status: 'Friend',
              summary: 'Enjoys Theo’s banter.',
              details: 'They trade jokes across the platform every morning.',
            },
          }),
        ),
      );
    });

    expect(
      await screen.findByText('AI proposed starting relationships for 2 pairs.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Deciding relationships…')).not.toBeInTheDocument();
    expect(requestSpy).toHaveBeenCalledTimes(3);

    // Proposals replaced manual relationships; unproposed pairs reset to Unknown/empty.
    // Maya Chen is still selected, and her open Theo Park section shows both directions:
    // the proposal filled both Maya → Theo and Theo → Maya.
    const mayaTheoAfter = screen.getByRole('group', { name: 'Maya Chen and Theo Park' });
    expect(within(mayaTheoAfter).getByLabelText('How Maya Chen sees Theo Park')).toHaveValue(
      'Friend',
    );
    expect(within(mayaTheoAfter).getByLabelText('What Maya Chen thinks of Theo Park')).toHaveValue(
      'Likes having Theo around.',
    );
    expect(
      within(mayaTheoAfter).getByLabelText('Details of how Maya Chen sees Theo Park'),
    ).toHaveValue('They have shared the early shift since spring.');
    expect(within(mayaTheoAfter).getByLabelText('How Theo Park sees Maya Chen')).toHaveValue(
      'Rival',
    );
    expect(within(mayaTheoAfter).getByLabelText('What Theo Park thinks of Maya Chen')).toHaveValue(
      'Wants the same shifts.',
    );
    expect(
      within(mayaTheoAfter).getByLabelText('Details of how Theo Park sees Maya Chen'),
    ).toHaveValue('He keeps trying to beat her opening times.');
    // The unproposed Maya ↔ Rin pair stays collapsed until opened, then both directions are Unknown.
    openRelationshipSection('Rin Sato');
    const mayaRin = screen.getByRole('group', { name: 'Maya Chen and Rin Sato' });
    expect(within(mayaRin).getByLabelText('How Maya Chen sees Rin Sato')).toHaveValue('Unknown');
    expect(within(mayaRin).getByLabelText('What Maya Chen thinks of Rin Sato')).toHaveValue(
      'Maya Chen has not met Rin Sato yet.',
    );
    expect(within(mayaRin).getByLabelText('How Rin Sato sees Maya Chen')).toHaveValue('Unknown');
    expect(within(mayaRin).getByLabelText('What Rin Sato thinks of Maya Chen')).toHaveValue(
      'Rin Sato has not met Maya Chen yet.',
    );
    expect(within(mayaRin).getByLabelText('Details of how Maya Chen sees Rin Sato')).toHaveValue(
      'Maya Chen has not met Rin Sato yet.',
    );
    // The protagonist relationship was not part of the proposals and survives intact.
    expect(screen.getByLabelText('How Maya Chen sees Protagonist')).toHaveValue('Acquaintance');
    expect(screen.getByLabelText('What Maya Chen thinks of Protagonist')).toHaveValue(
      'Protagonist note.',
    );
    expect(screen.getByLabelText('Details of how Maya Chen sees Protagonist')).toHaveValue(
      'Protagonist longer note.',
    );
    // No fields exist for the protagonist's opinions of the cast.
    expect(screen.queryByLabelText('How Protagonist sees Maya Chen')).not.toBeInTheDocument();

    // Switch to Theo Park: sections start collapsed. Open Maya Chen and Rin Sato.
    const castListAfter = screen.getByRole('list', { name: 'Cast for relationships' });
    fireEvent.click(within(castListAfter).getByRole('button', { name: 'Select Theo Park' }));
    expect(relationshipToggle('Maya Chen')).toHaveAttribute('aria-expanded', 'false');
    openRelationshipSection('Maya Chen');
    const theoMaya = screen.getByRole('group', { name: 'Theo Park and Maya Chen' });
    expect(within(theoMaya).getByLabelText('How Theo Park sees Maya Chen')).toHaveValue('Rival');
    expect(within(theoMaya).getByLabelText('What Theo Park thinks of Maya Chen')).toHaveValue(
      'Wants the same shifts.',
    );
    expect(within(theoMaya).getByLabelText('Details of how Theo Park sees Maya Chen')).toHaveValue(
      'He keeps trying to beat her opening times.',
    );
    // The reverse direction mirrors Maya's view of Theo.
    expect(within(theoMaya).getByLabelText('How Maya Chen sees Theo Park')).toHaveValue('Friend');
    openRelationshipSection('Rin Sato');
    const theoRin = screen.getByRole('group', { name: 'Theo Park and Rin Sato' });
    expect(within(theoRin).getByLabelText('How Theo Park sees Rin Sato')).toHaveValue(
      'Acquaintance',
    );
    expect(within(theoRin).getByLabelText('What Theo Park thinks of Rin Sato')).toHaveValue(
      'Knows Rin from the tram.',
    );
    expect(within(theoRin).getByLabelText('Details of how Theo Park sees Rin Sato')).toHaveValue(
      'They nod on the late tram and once shared an umbrella.',
    );
    expect(within(theoRin).getByLabelText('How Rin Sato sees Theo Park')).toHaveValue('Friend');
    expect(within(theoRin).getByLabelText('What Rin Sato thinks of Theo Park')).toHaveValue(
      'Enjoys Theo’s banter.',
    );
    expect(within(theoRin).getByLabelText('Details of how Rin Sato sees Theo Park')).toHaveValue(
      'They trade jokes across the platform every morning.',
    );

    // Switch to Rin Sato: open Theo Park and check both directions from her side.
    fireEvent.click(within(castListAfter).getByRole('button', { name: 'Select Rin Sato' }));
    expect(relationshipToggle('Theo Park')).toHaveAttribute('aria-expanded', 'false');
    openRelationshipSection('Theo Park');
    const rinTheo = screen.getByRole('group', { name: 'Rin Sato and Theo Park' });
    expect(within(rinTheo).getByLabelText('How Rin Sato sees Theo Park')).toHaveValue('Friend');
    expect(within(rinTheo).getByLabelText('What Rin Sato thinks of Theo Park')).toHaveValue(
      'Enjoys Theo’s banter.',
    );
    expect(within(rinTheo).getByLabelText('Details of how Rin Sato sees Theo Park')).toHaveValue(
      'They trade jokes across the platform every morning.',
    );
    expect(within(rinTheo).getByLabelText('How Theo Park sees Rin Sato')).toHaveValue(
      'Acquaintance',
    );
    expect(within(rinTheo).getByLabelText('What Theo Park thinks of Rin Sato')).toHaveValue(
      'Knows Rin from the tram.',
    );
    expect(within(rinTheo).getByLabelText('Details of how Theo Park sees Rin Sato')).toHaveValue(
      'They nod on the late tram and once shared an umbrella.',
    );

    // Review reflects the applied proposals (after running the Generate pass).
    goNext(); // Generate
    expect(stepTitle()).toBe('Generate');
    await runGenerationEcho();
    expect(stepTitle()).toBe('Review');
    const relationshipsReview = screen.getByRole('region', {
      name: 'Starting meters & relationships',
    });
    expect(relationshipsReview).toHaveTextContent(
      'Maya Chen sees Theo Park: Friend — Likes having Theo around. | They have shared the early shift since spring.',
    );
    expect(relationshipsReview).toHaveTextContent(
      'Theo Park sees Rin Sato: Acquaintance — Knows Rin from the tram. | They nod on the late tram and once shared an umbrella.',
    );
    expect(relationshipsReview).toHaveTextContent(
      'Theo Park sees Maya Chen: Rival — Wants the same shifts. | He keeps trying to beat her opening times.',
    );
    expect(relationshipsReview).toHaveTextContent(
      'Rin Sato sees Theo Park: Friend — Enjoys Theo’s banter. | They trade jokes across the platform every morning.',
    );
    expect(relationshipsReview).toHaveTextContent(
      'Maya Chen sees Protagonist: Acquaintance — Protagonist note. | Protagonist longer note.',
    );
    expect(relationshipsReview).not.toHaveTextContent('Protagonist sees Maya Chen');
    expect(relationshipsReview).not.toHaveTextContent('Manual detail.');
    clickButton('Back'); // Generate
    expect(stepTitle()).toBe('Generate');
    clickButton('Back'); // Relationships
    expect(stepTitle()).toBe('Relationships');

    // Cancelling a running prefill aborts the request and keeps existing relationships.
    clickButton('Ask AI to pre-decide relationships');
    dialog = screen.getByRole('dialog', { name: 'Replace manual relationships?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Replace with AI proposals' }));
    expect(await screen.findByText('Deciding relationships…')).toBeInTheDocument();
    await waitFor(() => expect(pending).toHaveLength(4));
    const cancelSignal = pending[3]!.signal;
    expect(cancelSignal?.aborted).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel relationship prefill' }));
    expect(screen.getByText('Relationship prefill cancelled.')).toBeInTheDocument();
    expect(screen.queryByText('Deciding relationships…')).not.toBeInTheDocument();
    expect(cancelSignal?.aborted).toBe(true);
    const castListAfterCancel = screen.getByRole('list', { name: 'Cast for relationships' });
    fireEvent.click(within(castListAfterCancel).getByRole('button', { name: 'Select Maya Chen' }));
    openRelationshipSection('Theo Park');
    const currentMayaTheo = screen.getByRole('group', { name: 'Maya Chen and Theo Park' });
    expect(within(currentMayaTheo).getByLabelText('How Maya Chen sees Theo Park')).toHaveValue(
      'Friend',
    );
    expect(within(currentMayaTheo).getByLabelText('How Theo Park sees Maya Chen')).toHaveValue(
      'Rival',
    );
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
  }, 60000);
});
