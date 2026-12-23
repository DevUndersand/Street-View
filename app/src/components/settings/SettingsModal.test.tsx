import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { BACKDROP_IDS } from '@/city/city';
import { platform, type HttpRequest, type HttpResponse } from '@/platform';
import { normalizeSettings } from '@/schemas';
import { useSettings } from '@/store/settingsStore';
import { useUI } from '@/store/uiStore';
import { createDefaultUiSettings } from '@/ui/uiSettings';

function setup() {
  const view = render(<App />);
  const open = () => {
    fireEvent.click(screen.getByRole('button', { name: /^Settings \(/ }));
    return screen.getByRole('dialog', { name: 'Settings' });
  };
  return { ...view, open };
}

function selectTab(name: string) {
  fireEvent.click(screen.getByRole('tab', { name }));
}

function selectConnection(id: string) {
  fireEvent.change(screen.getByLabelText('Active connection'), { target: { value: id } });
}

function selectProfile(id: string) {
  fireEvent.change(screen.getByLabelText('Active profile'), { target: { value: id } });
}

function persistedSettings() {
  const raw = window.localStorage.getItem('lantern.settings.v1');
  return raw ? JSON.parse(raw) : null;
}

function persistedUi() {
  const raw = window.localStorage.getItem('lantern.ui.v1');
  return raw ? JSON.parse(raw) : null;
}

function storedConnection(name: string) {
  const settings = useSettings.getState().settings;
  return settings.connections.find((connection) => connection.name === name);
}

function rootVar(name: string): string {
  return document.documentElement.style.getPropertyValue(name);
}

/** Superset of model ids returned by the default mocked provider `/models` call. */
const ALL_MODELS = [
  'deepseek-chat',
  'deepseek-reasoner',
  'gpt-4.1',
  'gpt-4.1-mini',
  'gpt-4o-mini',
  'llama-3.1-8b-instant',
  'llama-3.3-70b-versatile',
  'llama3.2',
  'llama3.2:latest',
  'my-model',
  'my-model-2',
  'openai/gpt-4o-mini',
  'other-model',
];

function jsonResponse(body: unknown, status = 200): HttpResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

function isModelsRequest(req: HttpRequest): boolean {
  return (req.method ?? 'GET') === 'GET' && /\/models\/?$/.test(req.url);
}

function modelsResponse(ids: string[] = ALL_MODELS): HttpResponse {
  return jsonResponse({ object: 'list', data: ids.map((id) => ({ id })) });
}

/** Wait for the debounced model query to finish and return the enabled select. */
async function waitForModelSelect(expected: string[] = []): Promise<HTMLSelectElement> {
  await waitFor(
    () => {
      const select = screen.getByLabelText('Model') as HTMLSelectElement;
      expect(select).toBeEnabled();
      if (expected.length > 0) {
        const values = [...select.options].map((option) => option.value);
        expect(values).toEqual(expect.arrayContaining(expected));
      }
    },
    { timeout: 2000 },
  );
  return screen.getByLabelText('Model') as HTMLSelectElement;
}

beforeEach(async () => {
  for (const name of await platform.places.listPlaceholderImages()) {
    await platform.places.deletePlaceholderImage(name);
  }
  window.localStorage.clear();
  document.documentElement.removeAttribute('style');
  useSettings.setState({ settings: normalizeSettings({}), hydrated: false });
  useUI.setState({
    screen: 'mainMenu',
    settingsOpen: false,
    engineConnected: false,
    busy: false,
    uiSettings: createDefaultUiSettings(),
    locationAccent: null,
  });
  vi.spyOn(platform.http, 'request').mockImplementation(async (req) => {
    if (isModelsRequest(req)) return modelsResponse();
    throw new Error(`Unexpected request: ${req.method ?? 'GET'} ${req.url}`);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('SettingsModal', () => {
  it('opens on the Engine tab with one panel at a time and closes every way', () => {
    const { open } = setup();
    const dialog = open();

    expect(within(dialog).getByRole('heading', { name: 'Settings' })).toBeInTheDocument();

    // Tabs: Engine is active by default.
    const tablist = screen.getByRole('tablist', { name: 'Settings sections' });
    expect(
      within(tablist)
        .getAllByRole('tab')
        .map((t) => t.textContent?.trim()),
    ).toEqual(['Engine', 'Role-play', 'Appearance', 'ComfyUI', 'Placeholders', 'Utilities']);
    expect(screen.getByRole('tab', { name: 'Engine' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Role-play' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(screen.getByRole('tabpanel', { name: 'Engine' })).toBeInTheDocument();
    expect(screen.queryByRole('tabpanel', { name: 'Role-play' })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: /NSFW content/ })).not.toBeInTheDocument();

    // Engine tab defaults: no active connection, built-in connections listed, sampling defaults.
    const connectionSelect = screen.getByLabelText('Active connection') as HTMLSelectElement;
    expect(connectionSelect.value).toBe('');
    expect(
      within(connectionSelect)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([
      'None (not connected)',
      'Ollama (built-in)',
      'OpenAI (built-in)',
      'OpenRouter (built-in)',
      'Groq (built-in)',
      'DeepSeek (built-in)',
    ]);
    expect(screen.getByRole('button', { name: 'Save connection' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save as new connection…' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Rename' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
    expect(screen.getByLabelText('Base URL')).toHaveValue('');
    expect(screen.getByLabelText('Model')).toHaveValue('');
    expect(screen.getByLabelText(/^API key/)).toHaveValue('');
    expect(screen.getByLabelText(/^API key/)).toHaveAttribute('type', 'password');
    expect((screen.getByLabelText('Temperature') as HTMLInputElement).value).toBe('0.9');
    expect(screen.getByLabelText('Max tokens')).toHaveValue(8000);
    expect(screen.getByLabelText('Model timeout')).toHaveValue(300);
    expect(screen.getByLabelText('Retry delay')).toHaveValue(500);
    expect(screen.getByLabelText('Max retry attempts')).toHaveValue(5);
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeDisabled();

    // API key show/hide toggle.
    fireEvent.click(screen.getByRole('button', { name: 'Show API key' }));
    expect(screen.getByLabelText(/^API key/)).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByRole('button', { name: 'Hide API key' }));
    expect(screen.getByLabelText(/^API key/)).toHaveAttribute('type', 'password');

    // Role-play tab.
    selectTab('Role-play');
    expect(screen.getByRole('tab', { name: 'Role-play' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'Role-play' })).toBeInTheDocument();
    expect(screen.queryByRole('tabpanel', { name: 'Engine' })).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /NSFW content/ })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    expect(screen.getByRole('switch', { name: /Suggested replies/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByRole('switch', { name: /Preview & edit scene summaries/ })).toHaveAttribute(
      'aria-checked',
      'false',
    );

    // Appearance tab: five built-in profiles, Kinetic active.
    selectTab('Appearance');
    expect(screen.getByRole('tabpanel', { name: 'Appearance' })).toBeInTheDocument();
    const profileSelect = screen.getByLabelText('Active profile') as HTMLSelectElement;
    expect(profileSelect.value).toBe('kinetic');
    expect(
      within(profileSelect)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([
      'Kinetic (built-in)',
      'Lantern (built-in)',
      'Daylight (built-in)',
      'Ocean (built-in)',
      'Dusk (built-in)',
    ]);
    expect(screen.getByLabelText('Primary')).toHaveValue('#081024');
    expect(screen.getByLabelText('Accent')).toHaveValue('#38bdf8');
    expect(screen.getByLabelText('Secondary')).toHaveValue('#f43f5e');
    expect(screen.getByLabelText('Action')).toHaveValue('#a3e635');
    expect(screen.getByLabelText('Text')).toHaveValue('#f3f7ff');

    // Placeholders tab.
    selectTab('Placeholders');
    expect(screen.getByRole('tabpanel', { name: 'Placeholders' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Location placeholders' })).toBeInTheDocument();

    // Utilities tab.
    selectTab('Utilities');
    expect(screen.getByRole('tabpanel', { name: 'Utilities' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset window layout' })).toBeInTheDocument();

    // Cancel closes; nothing was persisted because no connection/profile operations or Save ran.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(window.localStorage.getItem('lantern.settings.v1')).toBeNull();
    expect(window.localStorage.getItem('lantern.ui.v1')).toBeNull();

    // Reopening starts on the Engine tab again.
    open();
    expect(screen.getByRole('tab', { name: 'Engine' })).toHaveAttribute('aria-selected', 'true');

    // Esc closes.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Backdrop click closes.
    const second = open();
    fireEvent.mouseDown(second.parentElement as HTMLElement);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Close button closes.
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('selects built-in connections, shows their hint, and stores an API key on a built-in', async () => {
    const { open } = setup();
    open();

    selectConnection('ollama');
    expect(screen.getByLabelText('Active connection')).toHaveValue('ollama');
    expect(screen.getByLabelText('Base URL')).toHaveValue('http://localhost:11434/v1');
    expect(screen.getByLabelText('Model')).toHaveValue('llama3.2');
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeEnabled();
    // Built-ins: URL/Model read-only, no key yet → Save connection disabled; cannot rename/delete.
    expect(screen.getByRole('button', { name: 'Save connection' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save as new connection…' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Rename' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
    // Selecting a connection is a profile-style operation: active connection persists immediately.
    expect(persistedSettings().activeConnectionId).toBe('ollama');
    expect(persistedSettings().connections).toHaveLength(5);

    selectConnection('openai');
    expect(screen.getByLabelText('Base URL')).toHaveValue('https://api.openai.com/v1');
    expect(screen.getByLabelText('Model')).toHaveValue('gpt-4.1-mini');
    expect(persistedSettings().activeConnectionId).toBe('openai');

    // An API key can be saved on a built-in connection.
    fireEvent.change(screen.getByLabelText(/^API key/), { target: { value: ' sk-live ' } });
    const saveConnection = screen.getByRole('button', { name: 'Save connection' });
    expect(saveConnection).toBeEnabled();
    fireEvent.click(saveConnection);
    expect(saveConnection).toBeDisabled();
    expect(screen.getByLabelText(/^API key/)).toHaveValue('sk-live');
    const openai = persistedSettings().connections.find((c: { id: string }) => c.id === 'openai');
    expect(openai).toMatchObject({
      name: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-live',
      builtIn: true,
    });

    // Changing a built-in's Model is draft-only and cannot be saved over it.
    await waitForModelSelect(['gpt-4.1']);
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'gpt-4.1' } });
    expect(saveConnection).toBeDisabled();

    // Switching away and back discards the draft and restores the saved built-in (with its key).
    selectConnection('groq');
    expect(screen.getByLabelText('Model')).toHaveValue('llama-3.3-70b-versatile');
    selectConnection('openai');
    expect(screen.getByLabelText('Model')).toHaveValue('gpt-4.1-mini');
    expect(screen.getByLabelText(/^API key/)).toHaveValue('sk-live');
  });

  it('refuses Save when the draft cannot be kept on the current connection', async () => {
    const { open } = setup();
    open();

    // No connection selected: non-empty fields need "Save as new connection…".
    fireEvent.change(screen.getByLabelText('Base URL'), {
      target: { value: 'http://localhost:1234/v1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'No connection is selected. Use “Save as new connection…” to keep these fields.',
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(persistedSettings()).toBeNull();

    // Editing a field clears the error; clearing the draft saves as disconnected.
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: '' } });
    expect(screen.queryByText(/No connection is selected/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(persistedSettings().activeConnectionId).toBeNull();
    expect(useUI.getState().engineConnected).toBe(false);

    // Built-in: editing Model then Save is refused until saved as a new connection.
    open();
    selectConnection('openai');
    await waitForModelSelect(['gpt-4.1']);
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'gpt-4.1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      /OpenAI is built-in: its Base URL and Model are read-only/,
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(storedConnection('OpenAI')?.model).toBe('gpt-4.1-mini');

    fireEvent.click(screen.getByRole('button', { name: 'Save as new connection…' }));
    fireEvent.change(screen.getByLabelText('New connection name'), {
      target: { value: 'My OpenAI' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create connection' }));
    expect(storedConnection('My OpenAI')).toMatchObject({
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(persistedSettings().activeConnectionId).toBe(storedConnection('My OpenAI')?.id);
    expect(useUI.getState().engineConnected).toBe(true);

    // Built-in with only a key change saves through the footer Save.
    open();
    selectConnection('openai');
    fireEvent.change(screen.getByLabelText(/^API key/), { target: { value: 'sk-abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(storedConnection('OpenAI')?.apiKey).toBe('sk-abc');
    expect(persistedSettings().activeConnectionId).toBe('openai');
    expect(screen.getByRole('button', { name: 'Settings (engine connected)' })).toBeInTheDocument();
  });

  it('saves a custom connection (cleaned fields), saves it again, and persists role-play settings', async () => {
    const { open } = setup();
    open();

    fireEvent.change(screen.getByLabelText('Base URL'), {
      target: { value: '  https://api.example.com/v1///  ' },
    });
    fireEvent.change(screen.getByLabelText(/^API key/), { target: { value: ' sk-abc ' } });
    await waitForModelSelect(['my-model', 'my-model-2']);
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'my-model' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save as new connection…' }));
    const nameInput = screen.getByLabelText('New connection name');
    expect(nameInput).toHaveFocus();
    fireEvent.change(nameInput, { target: { value: 'Work' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create connection' }));

    const work = storedConnection('Work');
    expect(work).toMatchObject({
      baseUrl: 'https://api.example.com/v1',
      model: 'my-model',
      apiKey: 'sk-abc',
    });
    expect(persistedSettings().activeConnectionId).toBe(work?.id);
    const connectionSelect = screen.getByLabelText('Active connection') as HTMLSelectElement;
    expect(connectionSelect.selectedOptions[0]?.textContent).toBe('Work');
    expect(screen.getByRole('button', { name: 'Save connection' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Rename' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled();

    // Edit + "Save connection" persists fields onto the custom connection.
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'my-model-2' } });
    const saveConnection = screen.getByRole('button', { name: 'Save connection' });
    expect(saveConnection).toBeEnabled();
    fireEvent.click(saveConnection);
    expect(saveConnection).toBeDisabled();
    expect(screen.getByLabelText('Model')).toHaveValue('my-model-2');
    expect(storedConnection('Work')?.model).toBe('my-model-2');

    selectTab('Role-play');
    fireEvent.click(screen.getByRole('switch', { name: /NSFW content/ }));
    fireEvent.click(screen.getByRole('switch', { name: /Suggested replies/ }));
    fireEvent.click(screen.getByRole('switch', { name: /Preview & edit scene summaries/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const saved = persistedSettings();
    expect(saved).toMatchObject({
      temperature: 0.9,
      maxTokens: 8000,
      timeoutSeconds: 300,
      nsfw: true,
      suggestedReplies: false,
      previewSummaries: true,
      activeConnectionId: work?.id,
    });
    expect(saved.connections.find((c: { name: string }) => c.name === 'Work')).toMatchObject({
      baseUrl: 'https://api.example.com/v1',
      model: 'my-model-2',
      apiKey: 'sk-abc',
    });
    expect(useSettings.getState().settings).toEqual(saved);
    expect(useUI.getState().engineConnected).toBe(true);
    expect(screen.getByRole('button', { name: 'Settings (engine connected)' })).toBeInTheDocument();
    expect(screen.getByText('Connected')).toBeInTheDocument();

    // Draft/saved flags survive: reopening shows the saved role-play flags and active connection.
    open();
    expect(screen.getByLabelText('Active connection')).toHaveValue(work?.id);
    selectTab('Role-play');
    expect(screen.getByRole('switch', { name: /NSFW content/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('manages saved connections: rename, name validation, save as new, delete, fall back to not connected', async () => {
    const { open } = setup();
    open();

    // Create a custom connection from manual fields.
    fireEvent.change(screen.getByLabelText('Base URL'), {
      target: { value: 'http://localhost:11434/v1' },
    });
    await waitForModelSelect(['llama3.2']);
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'llama3.2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save as new connection…' }));
    fireEvent.change(screen.getByLabelText('New connection name'), { target: { value: 'Home' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create connection' }));
    const home = storedConnection('Home')!;
    expect(home).toBeDefined();
    expect(screen.getByLabelText('Active connection')).toHaveValue(home.id);

    // Rename.
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const renameInput = screen.getByLabelText('Rename connection');
    expect(renameInput).toHaveValue('Home');
    fireEvent.change(renameInput, { target: { value: 'Desk' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename connection' }));
    expect(storedConnection('Desk')?.id).toBe(home.id);
    expect(
      (screen.getByLabelText('Active connection') as HTMLSelectElement).selectedOptions[0]
        ?.textContent,
    ).toBe('Desk');

    // Rename validation: collision with a built-in name, then cancel the editor.
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    fireEvent.change(screen.getByLabelText('Rename connection'), { target: { value: 'openai' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename connection' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'A connection named “openai” already exists.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel connection name editing' }));
    expect(screen.queryByLabelText('Rename connection')).not.toBeInTheDocument();

    // Save as new from a built-in copy: duplicate name error, then success.
    selectConnection('groq');
    await waitForModelSelect(['llama-3.1-8b-instant']);
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'llama-3.1-8b-instant' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save as new connection…' }));
    const nameInput = screen.getByLabelText('New connection name');
    fireEvent.change(nameInput, { target: { value: 'Desk' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create connection' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'A connection named “Desk” already exists.',
    );
    fireEvent.change(nameInput, { target: { value: 'Groq fast' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create connection' }));
    const fast = storedConnection('Groq fast')!;
    expect(fast).toMatchObject({
      baseUrl: 'https://api.groq.com/openai/v1',
      model: 'llama-3.1-8b-instant',
    });
    expect(useSettings.getState().settings.connections).toHaveLength(7);
    expect(useSettings.getState().settings.activeConnectionId).toBe(fast.id);

    // Delete the active custom connection → "None (not connected)", fields cleared.
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(useSettings.getState().settings.connections).toHaveLength(6);
    expect(useSettings.getState().settings.activeConnectionId).toBeNull();
    expect(screen.getByLabelText('Active connection')).toHaveValue('');
    expect(screen.getByLabelText('Base URL')).toHaveValue('');
    expect(screen.getByLabelText('Model')).toHaveValue('');
    expect(storedConnection('Desk')?.id).toBe(home.id);

    // Selecting the saved connection again restores its fields; built-ins can't be deleted.
    selectConnection(home.id);
    expect(screen.getByLabelText('Base URL')).toHaveValue('http://localhost:11434/v1');
    expect(screen.getByLabelText('Model')).toHaveValue('llama3.2');
    selectConnection('ollama');
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Rename' })).toBeDisabled();
  });

  it('tests the connection: testing state, success, clearing on edit, and error reporting', async () => {
    let resolveChat!: (response: HttpResponse) => void;
    let chatHandler: (req: HttpRequest) => Promise<HttpResponse> = () =>
      new Promise((resolve) => {
        resolveChat = resolve;
      });
    const httpMock = vi.mocked(platform.http.request);
    httpMock.mockImplementation((req) => {
      if (isModelsRequest(req)) return Promise.resolve(modelsResponse());
      return chatHandler(req);
    });
    const chatCalls = () =>
      httpMock.mock.calls.filter(([req]) => req.url.endsWith('/chat/completions'));

    const { open } = setup();
    open();
    selectConnection('ollama');

    // The Model dropdown starts disabled while it queries the provider's models.
    expect(screen.getByLabelText('Model')).toBeDisabled();
    await waitForModelSelect(['llama3.2', 'other-model']);
    expect(chatCalls()).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByRole('button', { name: 'Testing…' })).toBeDisabled();
    expect(screen.getByText('Sending a test prompt to the model…')).toBeInTheDocument();

    await act(async () => {
      resolveChat(jsonResponse({ choices: [{ message: { content: 'OK' } }] }));
    });

    expect(await screen.findByText(/Connected — llama3.2 replied “OK”/)).toBeInTheDocument();
    expect(chatCalls()).toHaveLength(1);
    expect(chatCalls()[0]![0].url).toBe('http://localhost:11434/v1/chat/completions');
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeEnabled();

    // Any provider field change clears the result.
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'other-model' } });
    expect(screen.queryByText(/Connected —/)).not.toBeInTheDocument();

    // Switching tabs does not lose the draft; the result stays cleared.
    selectTab('Role-play');
    selectTab('Engine');
    expect(screen.getByLabelText('Model')).toHaveValue('other-model');

    // Provider errors surface their message.
    chatHandler = async () => jsonResponse({ error: { message: 'Incorrect API key' } }, 401);
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText('Provider error (401): Incorrect API key')).toBeInTheDocument();
    expect(chatCalls()).toHaveLength(2);

    // Selecting another connection clears the failed result and loads its fields.
    selectConnection('deepseek');
    expect(screen.queryByText(/Provider error/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Model')).toHaveValue('deepseek-chat');
  });

  it('queries the provider for available models and presents them in the Model dropdown', async () => {
    const httpMock = vi.mocked(platform.http.request);
    const requests: HttpRequest[] = [];
    let responder: () => Promise<HttpResponse> = async () =>
      modelsResponse(['zeta-model', 'alpha-model', 'alpha-model']);
    httpMock.mockImplementation((req) => {
      requests.push(req);
      if (isModelsRequest(req)) return responder();
      throw new Error(`Unexpected request: ${req.url}`);
    });

    const { open } = setup();
    open();

    // No Base URL yet: no query, blank placeholder.
    expect(screen.getByLabelText('Model')).toHaveValue('');
    expect(requests).toHaveLength(0);

    // Typing Base URL + API key triggers one debounced GET /models with bearer auth.
    fireEvent.change(screen.getByLabelText('Base URL'), {
      target: { value: 'https://api.example.com/v1/' },
    });
    fireEvent.change(screen.getByLabelText(/^API key/), { target: { value: ' sk-test ' } });
    const select = await waitForModelSelect(['alpha-model', 'zeta-model']);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      url: 'https://api.example.com/v1/models',
      method: 'GET',
      headers: { Authorization: 'Bearer sk-test' },
    });
    expect([...select.options].map((option) => option.value)).toEqual([
      '',
      'alpha-model',
      'zeta-model',
    ]);
    expect(select).toHaveValue('');

    fireEvent.change(select, { target: { value: 'zeta-model' } });
    expect(select).toHaveValue('zeta-model');

    // Save as new connection persists the dropdown selection.
    fireEvent.click(screen.getByRole('button', { name: 'Save as new connection…' }));
    fireEvent.change(screen.getByLabelText('New connection name'), {
      target: { value: 'Models' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create connection' }));
    expect(storedConnection('Models')).toMatchObject({
      baseUrl: 'https://api.example.com/v1',
      model: 'zeta-model',
    });

    // Changing the API key re-queries; a current model missing from the new list stays selectable.
    responder = async () => modelsResponse(['alpha-model', 'mid-model']);
    fireEvent.change(screen.getByLabelText(/^API key/), { target: { value: 'sk-new' } });
    const refreshed = await waitForModelSelect(['mid-model', 'alpha-model', 'zeta-model']);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toMatchObject({
      url: 'https://api.example.com/v1/models',
      headers: { Authorization: 'Bearer sk-new' },
    });
    expect(refreshed).toHaveValue('zeta-model');
    expect([...refreshed.options].map((option) => option.value)).toEqual([
      'zeta-model',
      'alpha-model',
      'mid-model',
    ]);
  });

  it('shows a loading state and provider errors for the model list, with Retry', async () => {
    const httpMock = vi.mocked(platform.http.request);
    let calls = 0;
    let mode: 'pending' | 'error' | 'ok' = 'pending';
    let resolvePending!: (response: HttpResponse) => void;
    httpMock.mockImplementation((req) => {
      if (!isModelsRequest(req)) {
        return Promise.reject(new Error(`Unexpected request: ${req.url}`));
      }
      calls += 1;
      if (mode === 'pending') {
        return new Promise((resolve) => {
          resolvePending = resolve;
        });
      }
      if (mode === 'error') {
        return Promise.resolve(jsonResponse({ error: { message: 'Invalid API key' } }, 401));
      }
      return Promise.resolve(modelsResponse(['loaded-model']));
    });

    const { open } = setup();
    open();
    fireEvent.change(screen.getByLabelText('Base URL'), {
      target: { value: 'https://api.example.com/v1' },
    });

    // Loading starts immediately: the select is disabled and shows the loading placeholder.
    const select = screen.getByLabelText('Model') as HTMLSelectElement;
    expect(select).toBeDisabled();
    expect(select).toHaveTextContent('Loading models…');
    await waitFor(() => expect(calls).toBe(1), { timeout: 2000 });
    expect(select).toBeDisabled();

    await act(async () => {
      resolvePending(modelsResponse(['loaded-model']));
    });
    await waitFor(() => expect(select).toBeEnabled());
    expect([...select.options].map((option) => option.value)).toEqual(['', 'loaded-model']);

    // A failed query keeps the current model selectable and reports the error with Retry.
    mode = 'error';
    selectConnection('openai');
    expect(
      await screen.findByText(/Provider error \(401\): Invalid API key/, undefined, {
        timeout: 2000,
      }),
    ).toBeInTheDocument();
    expect(select).toHaveValue('gpt-4.1-mini');
    expect([...select.options].map((option) => option.value)).toEqual(['gpt-4.1-mini']);

    mode = 'ok';
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    const retried = await waitForModelSelect(['gpt-4.1-mini', 'loaded-model']);
    expect(calls).toBe(3);
    expect([...retried.options].map((option) => option.value)).toEqual([
      'gpt-4.1-mini',
      'loaded-model',
    ]);
    expect(screen.queryByText(/Provider error \(401\)/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('clamps numeric fields on blur, snaps to steps, and saves slider/number values', () => {
    const { open } = setup();
    open();

    const maxTokens = screen.getByLabelText('Max tokens');
    fireEvent.change(maxTokens, { target: { value: '50' } });
    fireEvent.blur(maxTokens);
    expect(maxTokens).toHaveValue(128);

    fireEvent.change(maxTokens, { target: { value: '99999' } });
    fireEvent.blur(maxTokens);
    expect(maxTokens).toHaveValue(32000);

    fireEvent.change(maxTokens, { target: { value: '' } });
    fireEvent.blur(maxTokens);
    expect(maxTokens).toHaveValue(32000);

    fireEvent.change(maxTokens, { target: { value: '4000' } });
    fireEvent.blur(maxTokens);
    expect(maxTokens).toHaveValue(4000);

    const timeout = screen.getByLabelText('Model timeout');
    fireEvent.change(timeout, { target: { value: '2' } });
    fireEvent.blur(timeout);
    expect(timeout).toHaveValue(5);

    fireEvent.change(timeout, { target: { value: '1234' } });
    fireEvent.blur(timeout);
    expect(timeout).toHaveValue(1235);

    fireEvent.change(timeout, { target: { value: '600' } });
    fireEvent.blur(timeout);
    expect(timeout).toHaveValue(600);

    const retryDelay = screen.getByLabelText('Retry delay');
    fireEvent.change(retryDelay, { target: { value: '-50' } });
    fireEvent.blur(retryDelay);
    expect(retryDelay).toHaveValue(0);

    fireEvent.change(retryDelay, { target: { value: '999999' } });
    fireEvent.blur(retryDelay);
    expect(retryDelay).toHaveValue(30000);

    fireEvent.change(retryDelay, { target: { value: '1200' } });
    fireEvent.blur(retryDelay);
    expect(retryDelay).toHaveValue(1200);

    const maxRetries = screen.getByLabelText('Max retry attempts');
    fireEvent.change(maxRetries, { target: { value: '-1' } });
    fireEvent.blur(maxRetries);
    expect(maxRetries).toHaveValue(0);

    fireEvent.change(maxRetries, { target: { value: '99' } });
    fireEvent.blur(maxRetries);
    expect(maxRetries).toHaveValue(10);

    fireEvent.change(maxRetries, { target: { value: '3' } });
    fireEvent.blur(maxRetries);
    expect(maxRetries).toHaveValue(3);

    const temperature = screen.getByLabelText('Temperature');
    fireEvent.change(temperature, { target: { value: '1.25' } });
    expect(screen.getByText('1.25')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(persistedSettings()).toMatchObject({
      temperature: 1.25,
      maxTokens: 4000,
      timeoutSeconds: 600,
      retryDelayMs: 1200,
      maxRetryAttempts: 3,
      activeConnectionId: null,
    });
  });

  it('previews valid hex live, reverts invalid hex with an inline error, and Cancel restores the theme', () => {
    const { open } = setup();
    open();
    selectTab('Appearance');

    const accent = screen.getByLabelText('Accent');

    // Incomplete value: no preview, no error yet.
    fireEvent.change(accent, { target: { value: '#12' } });
    expect(rootVar('--amber')).toBe('#38bdf8');

    // Invalid value on blur reverts to the last valid color with an inline error.
    fireEvent.blur(accent);
    expect(screen.getByRole('alert')).toHaveTextContent('Use a hex color like #e0a066.');
    expect(accent).toHaveValue('#38bdf8');
    expect(rootVar('--amber')).toBe('#38bdf8');

    // A complete valid value previews instantly across derived tokens.
    fireEvent.change(accent, { target: { value: '#1E90FF' } });
    expect(rootVar('--amber')).toBe('#1e90ff');
    expect(rootVar('--amber-soft')).toBe('rgba(30, 144, 255, 0.15)');
    expect(rootVar('--accent-rgb')).toBe('30, 144, 255');
    expect(screen.queryByText(/Use a hex color/)).not.toBeInTheDocument();
    expect(screen.getByText(/Previewing unsaved colors/)).toBeInTheDocument();

    // Secondary and Action roles also preview live.
    fireEvent.change(screen.getByLabelText('Secondary'), { target: { value: '#ff4488' } });
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: '#22cc66' } });
    expect(rootVar('--secondary')).toBe('#ff4488');
    expect(rootVar('--action')).toBe('#22cc66');

    // The preview survives a trip to another tab.
    selectTab('Engine');
    expect(rootVar('--amber')).toBe('#1e90ff');
    expect(rootVar('--secondary')).toBe('#ff4488');
    expect(rootVar('--action')).toBe('#22cc66');
    selectTab('Appearance');

    // 3-digit input expands on blur.
    fireEvent.change(accent, { target: { value: '#0af' } });
    fireEvent.blur(accent);
    expect(rootVar('--amber')).toBe('#00aaff');
    expect(accent).toHaveValue('#00aaff');

    // Cancel discards the preview and restores the saved active profile.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(rootVar('--amber')).toBe('#38bdf8');
    expect(rootVar('--amber-soft')).toBe('rgba(56, 189, 248, 0.15)');
    expect(rootVar('--secondary')).toBe('#f43f5e');
    expect(rootVar('--action')).toBe('#a3e635');
    expect(persistedUi()).toBeNull();
  });

  it('toggles Use Location Accent for UI: persists, tints the live theme with the active location accent, and falls back to the profile Accent', () => {
    const { open } = setup();
    // An active location supplies a runtime accent color (e.g. the focused place in The City).
    act(() => useUI.getState().setLocationAccent('#e0a066'));
    open();
    selectTab('Appearance');

    const toggle = screen.getByRole('switch', { name: 'Use Location Accent for UI' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(rootVar('--amber')).toBe('#38bdf8');
    expect(screen.queryByText(/Active location accent/)).not.toBeInTheDocument();

    // Turning it on immediately uses the location color for the Accent role only.
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(rootVar('--amber')).toBe('#e0a066');
    expect(rootVar('--accent-rgb')).toBe('224, 160, 102');
    expect(rootVar('--bg')).toBe('#081024');
    expect(rootVar('--secondary')).toBe('#f43f5e');
    expect(rootVar('--action')).toBe('#a3e635');
    expect(screen.getByText('Active location accent: #e0a066')).toBeInTheDocument();
    expect(useUI.getState().uiSettings.useLocationAccent).toBe(true);
    expect(persistedUi().useLocationAccent).toBe(true);

    // While overridden, previewing a different profile Accent does not change the UI accent...
    fireEvent.change(screen.getByLabelText('Accent'), { target: { value: '#1e90ff' } });
    expect(rootVar('--amber')).toBe('#e0a066');
    // ...until no location is active, when the preview Accent takes over.
    act(() => useUI.getState().setLocationAccent(null));
    expect(rootVar('--amber')).toBe('#1e90ff');
    expect(screen.queryByText(/Active location accent/)).not.toBeInTheDocument();

    // Cancel discards the color preview but the toggle (like profile selection) stays persisted.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(rootVar('--amber')).toBe('#38bdf8');
    expect(useUI.getState().uiSettings.useLocationAccent).toBe(true);

    // Reopening with an active location tints the UI; turning the toggle off uses the profile Accent.
    act(() => useUI.getState().setLocationAccent('#e0a066'));
    open();
    selectTab('Appearance');
    expect(rootVar('--amber')).toBe('#e0a066');
    const toggleAgain = screen.getByRole('switch', { name: 'Use Location Accent for UI' });
    expect(toggleAgain).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggleAgain);
    expect(toggleAgain).toHaveAttribute('aria-checked', 'false');
    expect(rootVar('--amber')).toBe('#38bdf8');
    expect(persistedUi().useLocationAccent).toBe(false);
  });

  it('previews from the native color picker and discards with Discard preview', () => {
    const { open } = setup();
    open();
    selectTab('Appearance');

    const picker = screen.getByLabelText('Accent color picker');
    fireEvent.change(picker, { target: { value: '#3399ff' } });
    expect(rootVar('--amber')).toBe('#3399ff');
    expect(screen.getByLabelText('Accent')).toHaveValue('#3399ff');
    expect(screen.getByText(/Previewing unsaved colors/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Discard preview' }));
    expect(rootVar('--amber')).toBe('#38bdf8');
    expect(screen.getByLabelText('Accent')).toHaveValue('#38bdf8');
    expect(screen.queryByText(/Previewing unsaved colors/)).not.toBeInTheDocument();
  });

  it('ships five built-in profiles, switches between them instantly, and keeps them read-only', () => {
    const { open } = setup();
    open();
    selectTab('Appearance');

    // Kinetic (built-in) is read-only.
    expect(screen.getByRole('button', { name: 'Save profile' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Rename' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save as new profile…' })).toBeEnabled();

    // Dirty preview on a built-in cannot be saved over.
    fireEvent.change(screen.getByLabelText('Accent'), { target: { value: '#3399ff' } });
    expect(rootVar('--amber')).toBe('#3399ff');
    expect(screen.getByRole('button', { name: 'Save profile' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Kinetic is built-in and read-only/);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(persistedSettings()).toBeNull();
    expect(persistedUi()).toBeNull();

    // Discard preview restores Kinetic's colors and clears the error.
    fireEvent.click(screen.getByRole('button', { name: 'Discard preview' }));
    expect(rootVar('--amber')).toBe('#38bdf8');
    expect(screen.queryByText(/Kinetic is built-in and read-only/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Previewing unsaved colors/)).not.toBeInTheDocument();

    // Daylight: a light built-in profile with dark text and white button text.
    selectProfile('daylight');
    expect(rootVar('--bg')).toBe('#f4efe6');
    expect(rootVar('--amber')).toBe('#b4531f');
    expect(rootVar('--ink')).toBe('#1c1712');
    expect(rootVar('--on-accent')).toBe('#ffffff');
    expect(persistedUi().activeProfileId).toBe('daylight');
    expect(persistedUi().profiles).toHaveLength(5);
    expect(
      (screen.getByLabelText('Active profile') as HTMLSelectElement).selectedOptions[0]
        ?.textContent,
    ).toBe('Daylight (built-in)');
    expect(screen.getByRole('button', { name: 'Save profile' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Rename' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
    expect(screen.getByLabelText('Primary')).toHaveValue('#f4efe6');
    expect(screen.getByLabelText('Accent')).toHaveValue('#b4531f');
    expect(screen.getByLabelText('Text')).toHaveValue('#1c1712');

    // Lantern, Ocean, and Dusk built-ins.
    selectProfile('lantern');
    expect(rootVar('--bg')).toBe('#0b1014');
    expect(rootVar('--amber')).toBe('#e0a066');
    selectProfile('ocean');
    expect(rootVar('--bg')).toBe('#06202b');
    expect(rootVar('--amber')).toBe('#38bdf8');
    expect(rootVar('--ink')).toBe('#e6f4fb');
    selectProfile('dusk');
    expect(rootVar('--bg')).toBe('#130f1f');
    expect(rootVar('--amber')).toBe('#c4a1ff');
    expect(rootVar('--ink')).toBe('#efe9fb');
    expect(persistedUi().activeProfileId).toBe('dusk');

    // Editing a non-Kinetic built-in is also blocked at Save.
    fireEvent.change(screen.getByLabelText('Accent'), { target: { value: '#ffffff' } });
    expect(rootVar('--amber')).toBe('#ffffff');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Dusk is built-in and read-only/);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(persistedSettings()).toBeNull();

    // Discard restores Dusk; switching back to Kinetic in the picker persists immediately.
    fireEvent.click(screen.getByRole('button', { name: 'Discard preview' }));
    expect(rootVar('--amber')).toBe('#c4a1ff');
    selectProfile('kinetic');
    expect(rootVar('--bg')).toBe('#081024');
    expect(rootVar('--amber')).toBe('#38bdf8');
    expect(persistedUi().activeProfileId).toBe('kinetic');
    expect(persistedUi().profiles).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(persistedSettings()).not.toBeNull();
  });

  it('creates, saves, renames, deletes and resets custom profiles alongside the built-ins', () => {
    const { open } = setup();
    open();
    selectTab('Appearance');

    fireEvent.change(screen.getByLabelText('Accent'), { target: { value: '#3399ff' } });
    fireEvent.change(screen.getByLabelText('Secondary'), { target: { value: '#ff5599' } });
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: '#44dd88' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save as new profile…' }));

    const nameInput = screen.getByLabelText('New profile name');
    expect(nameInput).toHaveFocus();
    fireEvent.change(nameInput, { target: { value: 'Harbor' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create profile' }));

    const select = screen.getByLabelText('Active profile') as HTMLSelectElement;
    expect(select.selectedOptions[0]?.textContent).toBe('Harbor');
    expect(screen.getByRole('option', { name: 'Kinetic (built-in)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Lantern (built-in)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Daylight (built-in)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save profile' })).toBeDisabled();

    const created = persistedUi();
    expect(created.profiles).toHaveLength(6);
    expect(created.activeProfileId).not.toBe('kinetic');
    const harbor = created.profiles.find((p: { name: string }) => p.name === 'Harbor');
    expect(harbor.colors).toEqual({
      primary: '#081024',
      accent: '#3399ff',
      secondaryAccent: '#ff5599',
      actionAccent: '#44dd88',
      text: '#f3f7ff',
    });
    expect(created.activeProfileId).toBe(harbor.id);
    expect(rootVar('--amber')).toBe('#3399ff');
    expect(rootVar('--secondary')).toBe('#ff5599');
    expect(rootVar('--action')).toBe('#44dd88');
    expect(useUI.getState().uiSettings.activeProfileId).toBe(harbor.id);

    // Edit + Save profile persists colors onto the custom profile.
    fireEvent.change(screen.getByLabelText('Accent color picker'), {
      target: { value: '#00aaff' },
    });
    expect(rootVar('--amber')).toBe('#00aaff');
    const saveProfile = screen.getByRole('button', { name: 'Save profile' });
    expect(saveProfile).toBeEnabled();
    fireEvent.click(saveProfile);
    expect(saveProfile).toBeDisabled();
    expect(
      persistedUi().profiles.find((p: { id: string }) => p.id === harbor.id).colors.accent,
    ).toBe('#00aaff');

    // Rename, including validation against built-in names and editor cancellation.
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const renameInput = screen.getByLabelText('Rename profile');
    expect(renameInput).toHaveValue('Harbor');
    fireEvent.change(renameInput, { target: { value: 'Lagoon' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename profile' }));
    expect(select.selectedOptions[0]?.textContent).toBe('Lagoon');
    expect(persistedUi().profiles.find((p: { id: string }) => p.id === harbor.id).name).toBe(
      'Lagoon',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    fireEvent.change(screen.getByLabelText('Rename profile'), { target: { value: 'ocean' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename profile' }));
    expect(screen.getByRole('alert')).toHaveTextContent('A profile named “ocean” already exists.');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel profile name editing' }));
    expect(screen.queryByLabelText('Rename profile')).not.toBeInTheDocument();

    // Custom profile names cannot collide with built-ins either.
    fireEvent.click(screen.getByRole('button', { name: 'Save as new profile…' }));
    fireEvent.change(screen.getByLabelText('New profile name'), { target: { value: 'Daylight' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create profile' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'A profile named “Daylight” already exists.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel profile name editing' }));

    // Delete the active custom profile → falls back to Kinetic; built-ins remain.
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(select.selectedOptions[0]?.textContent).toBe('Kinetic (built-in)');
    expect(rootVar('--amber')).toBe('#38bdf8');
    expect(persistedUi().profiles).toHaveLength(5);
    expect(persistedUi().activeProfileId).toBe('kinetic');

    // Create another custom profile; switching back to Kinetic in the picker keeps it listed.
    fireEvent.change(screen.getByLabelText('Accent'), { target: { value: '#22cc88' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save as new profile…' }));
    fireEvent.change(screen.getByLabelText('New profile name'), { target: { value: 'Sea' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create profile' }));
    expect(rootVar('--amber')).toBe('#22cc88');

    const sea = useUI.getState().uiSettings.profiles.find((p) => p.name === 'Sea');
    expect(sea).toBeDefined();

    selectProfile('kinetic');
    expect(select.selectedOptions[0]?.textContent).toBe('Kinetic (built-in)');
    expect(rootVar('--amber')).toBe('#38bdf8');
    expect(screen.getByRole('option', { name: 'Sea' })).toBeInTheDocument();
    expect(persistedUi().profiles).toHaveLength(6);

    fireEvent.change(select, { target: { value: sea!.id } });
    expect(select.selectedOptions[0]?.textContent).toBe('Sea');
    expect(rootVar('--amber')).toBe('#22cc88');
    expect(persistedUi().activeProfileId).toBe(sea!.id);
  });

  it('warns about low contrast without blocking save, and commits dirty custom colors on Save', async () => {
    const { open } = setup();
    open();
    selectTab('Appearance');

    fireEvent.change(screen.getByLabelText('Primary'), { target: { value: '#7a7a7a' } });
    const warning = screen.getByRole('alert');
    expect(warning).toHaveTextContent(/Low contrast/);
    expect(warning).toHaveTextContent(/at least 4\.5:1/);

    // Keep the low-contrast colors as a custom profile.
    fireEvent.click(screen.getByRole('button', { name: 'Save as new profile…' }));
    fireEvent.change(screen.getByLabelText('New profile name'), { target: { value: 'Mist' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create profile' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Low contrast/);

    // Additional dirty color edits, then provider fields on the Engine tab.
    fireEvent.change(screen.getByLabelText('Accent color picker'), {
      target: { value: '#ff8800' },
    });
    expect(screen.getByText(/Previewing unsaved colors/)).toBeInTheDocument();

    selectTab('Engine');
    fireEvent.change(screen.getByLabelText('Base URL'), {
      target: { value: 'http://localhost:11434/v1' },
    });
    await waitForModelSelect(['llama3.2']);
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'llama3.2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save as new connection…' }));
    fireEvent.change(screen.getByLabelText('New connection name'), { target: { value: 'Local' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create connection' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const ui = persistedUi();
    const mist = ui.profiles.find((p: { name: string }) => p.name === 'Mist');
    expect(mist.id).toBe(ui.activeProfileId);
    expect(mist.colors).toEqual({
      primary: '#7a7a7a',
      accent: '#ff8800',
      secondaryAccent: '#f43f5e',
      actionAccent: '#a3e635',
      text: '#f3f7ff',
    });
    expect(rootVar('--amber')).toBe('#ff8800');
    expect(rootVar('--bg')).toBe('#7a7a7a');
    expect(persistedSettings()).toMatchObject({
      activeConnectionId: storedConnection('Local')?.id,
    });
    expect(storedConnection('Local')).toMatchObject({
      baseUrl: 'http://localhost:11434/v1',
      model: 'llama3.2',
    });
    expect(useUI.getState().engineConnected).toBe(true);
  });

  it('toggles and persists the Scene stage border utility', () => {
    const { open } = setup();
    open();
    selectTab('Utilities');
    const toggle = screen.getByRole('switch', { name: 'Scene stage border' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(useUI.getState().uiSettings.showSceneStageBorder).toBe(true);
    expect(persistedUi().showSceneStageBorder).toBe(true);
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(useUI.getState().uiSettings.showSceneStageBorder).toBe(false);
    expect(persistedUi().showSceneStageBorder).toBe(false);
  });

  it('resets the window layout and lets Escape cancel only the inline name editor', () => {
    const removeSpy = vi.spyOn(platform.prefs, 'removeItem');
    const { open } = setup();
    open();

    selectTab('Utilities');
    fireEvent.click(screen.getByRole('button', { name: 'Reset window layout' }));
    expect(removeSpy).toHaveBeenCalledWith('lantern.layout.v1');
    expect(screen.getByText(/Window layout reset/)).toBeInTheDocument();

    selectTab('Appearance');
    fireEvent.click(screen.getByRole('button', { name: 'Save as new profile…' }));
    const input = screen.getByLabelText('New profile name');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByLabelText('New profile name')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    selectTab('Engine');
    fireEvent.click(screen.getByRole('button', { name: 'Save as new connection…' }));
    const connectionInput = screen.getByLabelText('New connection name');
    fireEvent.keyDown(connectionInput, { key: 'Escape' });
    expect(screen.queryByLabelText('New connection name')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('uploads, replaces, reloads and removes per-type/time placeholder backdrops', async () => {
    const { open } = setup();
    open();
    selectTab('Placeholders');
    let panel = screen.getByRole('tabpanel', { name: 'Placeholders' });
    expect(panel).toHaveTextContent('Data/Places/Placeholders/<type>/<time>.<ext>');
    expect(
      within(within(panel).getByRole('list', { name: 'Location placeholders' })).getAllByRole(
        'listitem',
      ),
    ).toHaveLength(BACKDROP_IDS.length);
    const cafeGroup = within(panel).getByRole('listitem', { name: 'Café placeholders' });
    expect(within(cafeGroup).getByText('cafe/')).toBeInTheDocument();
    const cafeToggle = within(panel).getByRole('button', { name: 'Café placeholders' });
    // All types start collapsed and toggle open/closed independently.
    expect(within(panel).getByRole('button', { name: 'Apartment placeholders' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(cafeToggle).toHaveAttribute('aria-expanded', 'false');
    expect(
      within(panel).queryByRole('group', { name: 'Café Morning placeholder' }),
    ).not.toBeInTheDocument();
    fireEvent.click(cafeToggle);
    expect(cafeToggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(cafeGroup).getAllByRole('group')).toHaveLength(5);
    fireEvent.click(cafeToggle);
    expect(cafeToggle).toHaveAttribute('aria-expanded', 'false');
    expect(
      within(panel).queryByRole('group', { name: 'Café Morning placeholder' }),
    ).not.toBeInTheDocument();
    fireEvent.click(cafeToggle);
    expect(cafeToggle).toHaveAttribute('aria-expanded', 'true');
    expect(
      within(panel).getByRole('group', { name: 'Café Morning placeholder' }),
    ).toBeInTheDocument();

    // Opening another type closes the previously open one (only one open at a time).
    const parkToggle = within(panel).getByRole('button', { name: 'Park placeholders' });
    fireEvent.click(parkToggle);
    expect(parkToggle).toHaveAttribute('aria-expanded', 'true');
    expect(cafeToggle).toHaveAttribute('aria-expanded', 'false');
    expect(
      within(panel).queryByRole('group', { name: 'Café Morning placeholder' }),
    ).not.toBeInTheDocument();
    expect(
      within(panel).getByRole('group', { name: 'Park Morning placeholder' }),
    ).toBeInTheDocument();
    fireEvent.click(cafeToggle);
    expect(cafeToggle).toHaveAttribute('aria-expanded', 'true');
    expect(parkToggle).toHaveAttribute('aria-expanded', 'false');

    const morningInput = within(panel).getByLabelText(
      'Café Morning placeholder image',
    ) as HTMLInputElement;
    await waitFor(() => expect(morningInput).toBeEnabled());
    let morningCard = within(panel).getByRole('group', { name: 'Café Morning placeholder' });
    expect(within(morningCard).getByText('No image')).toBeInTheDocument();

    Object.defineProperty(morningInput, 'files', {
      configurable: true,
      value: [new File(['cafe-morning-jpg'], 'My Cafe Photo.jpg', { type: 'image/jpeg' })],
    });
    fireEvent.change(morningInput);
    await waitFor(() =>
      expect(
        screen.getByText('Saved Café Morning placeholder as cafe/morning.jpg.'),
      ).toBeInTheDocument(),
    );
    expect(await platform.places.listPlaceholderImages()).toEqual(['cafe/morning.jpg']);
    expect(await (await platform.places.readPlaceholderImage('cafe/morning.jpg'))!.text()).toBe(
      'cafe-morning-jpg',
    );
    morningCard = within(panel).getByRole('group', { name: 'Café Morning placeholder' });
    expect(within(morningCard).getByText('morning.jpg')).toBeInTheDocument();
    expect(
      within(morningCard).getByRole('img', { name: 'Café Morning placeholder preview' }),
    ).toHaveAttribute('src');
    expect(within(morningCard).getByText('Replace')).toBeInTheDocument();
    expect(within(morningCard).getByRole('button', { name: 'Remove' })).toBeInTheDocument();

    // Another time in the same type saves into the same type subfolder.
    const eveningInput = within(panel).getByLabelText('Café Evening placeholder image');
    Object.defineProperty(eveningInput, 'files', {
      configurable: true,
      value: [new File(['cafe-evening'], 'evening.webp', { type: 'image/webp' })],
    });
    fireEvent.change(eveningInput);
    await waitFor(() =>
      expect(
        screen.getByText('Saved Café Evening placeholder as cafe/evening.webp.'),
      ).toBeInTheDocument(),
    );
    expect(await platform.places.listPlaceholderImages()).toEqual([
      'cafe/evening.webp',
      'cafe/morning.jpg',
    ]);

    // Non-image uploads are rejected and don't touch the stored placeholders.
    fireEvent.click(within(panel).getByRole('button', { name: 'Park placeholders' }));
    const parkInput = within(panel).getByLabelText('Park Morning placeholder image');
    Object.defineProperty(parkInput, 'files', {
      configurable: true,
      value: [new File(['notes'], 'notes.txt', { type: 'text/plain' })],
    });
    fireEvent.change(parkInput);
    await waitFor(() =>
      expect(within(panel).getByRole('alert')).toHaveTextContent(
        'Choose an image file (PNG, JPEG, WebP, GIF, SVG or AVIF).',
      ),
    );
    expect(await platform.places.listPlaceholderImages()).toEqual([
      'cafe/evening.webp',
      'cafe/morning.jpg',
    ]);

    // Closing and reopening the modal loads the saved placeholders again.
    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    open();
    selectTab('Placeholders');
    panel = screen.getByRole('tabpanel', { name: 'Placeholders' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Café placeholders' }));
    await waitFor(() => {
      const card = within(panel).getByRole('group', { name: 'Café Morning placeholder' });
      expect(
        within(card).getByRole('img', { name: 'Café Morning placeholder preview' }),
      ).toBeInTheDocument();
      expect(within(card).getByText('morning.jpg')).toBeInTheDocument();
      const eveningCard = within(panel).getByRole('group', {
        name: 'Café Evening placeholder',
      });
      expect(
        within(eveningCard).getByRole('img', { name: 'Café Evening placeholder preview' }),
      ).toBeInTheDocument();
    });

    // Replacing one slot with a different extension keeps only the new file for that slot/time.
    const replaceInput = within(panel).getByLabelText(
      'Café Morning placeholder image',
    ) as HTMLInputElement;
    await waitFor(() => expect(replaceInput).toBeEnabled());
    Object.defineProperty(replaceInput, 'files', {
      configurable: true,
      value: [new File(['cafe-morning-png'], 'morning.png', { type: 'image/png' })],
    });
    fireEvent.change(replaceInput);
    await waitFor(() =>
      expect(
        screen.getByText('Saved Café Morning placeholder as cafe/morning.png.'),
      ).toBeInTheDocument(),
    );
    expect(await platform.places.listPlaceholderImages()).toEqual([
      'cafe/evening.webp',
      'cafe/morning.png',
    ]);
    expect(await platform.places.readPlaceholderImage('cafe/morning.jpg')).toBeNull();
    expect(await (await platform.places.readPlaceholderImage('cafe/morning.png'))!.text()).toBe(
      'cafe-morning-png',
    );

    // Storage errors surface inline and keep the existing state.
    fireEvent.click(within(panel).getByRole('button', { name: 'Park placeholders' }));
    const writeSpy = vi
      .spyOn(platform.places, 'writePlaceholderImage')
      .mockRejectedValueOnce(new Error('disk full'));
    const failInput = within(panel).getByLabelText('Park Morning placeholder image');
    Object.defineProperty(failInput, 'files', {
      configurable: true,
      value: [new File(['park'], 'park.png', { type: 'image/png' })],
    });
    fireEvent.change(failInput);
    await waitFor(() =>
      expect(within(panel).getByRole('alert')).toHaveTextContent(
        'Could not save the Park Morning placeholder: disk full',
      ),
    );
    expect(writeSpy).toHaveBeenCalledTimes(1);

    // Reopen Café (opening it auto-closes Park), then remove its Morning slot.
    fireEvent.click(within(panel).getByRole('button', { name: 'Café placeholders' }));
    const morningAfter = within(panel).getByRole('group', { name: 'Café Morning placeholder' });
    fireEvent.click(within(morningAfter).getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(screen.getByText('Removed Café Morning placeholder.')).toBeInTheDocument(),
    );
    expect(await platform.places.listPlaceholderImages()).toEqual(['cafe/evening.webp']);
    expect(await platform.places.readPlaceholderImage('cafe/morning.png')).toBeNull();
    expect(within(morningAfter).queryByRole('img')).not.toBeInTheDocument();
    expect(within(morningAfter).getByText('No image')).toBeInTheDocument();
  });

  it('uploads, replaces, reloads and removes the character image placeholder', async () => {
    const { open } = setup();
    open();
    selectTab('Placeholders');
    let panel = screen.getByRole('tabpanel', { name: 'Placeholders' });
    expect(panel).toHaveTextContent('Data/Places/Placeholders/character/image.<ext>');
    const characterGroup = within(panel).getByRole('list', { name: 'Character placeholders' });
    expect(within(characterGroup).getAllByRole('listitem')).toHaveLength(1);
    const toggle = within(panel).getByRole('button', { name: 'Character image placeholders' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    const card = () => within(panel).getByRole('group', { name: 'Character image placeholder' });
    expect(within(card()).getByText('No image')).toBeInTheDocument();
    const input = within(panel).getByLabelText(
      'Character image placeholder image',
    ) as HTMLInputElement;
    await waitFor(() => expect(input).toBeEnabled());

    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [new File(['character-sprite'], 'Sprite.JPG', { type: 'image/jpeg' })],
    });
    fireEvent.change(input);
    await waitFor(() =>
      expect(
        screen.getByText('Saved Character image placeholder as character/image.jpg.'),
      ).toBeInTheDocument(),
    );
    expect(await platform.places.listPlaceholderImages()).toEqual(['character/image.jpg']);
    expect(await (await platform.places.readPlaceholderImage('character/image.jpg'))!.text()).toBe(
      'character-sprite',
    );
    expect(within(card()).getByText('image.jpg')).toBeInTheDocument();
    expect(
      within(card()).getByRole('img', { name: 'Character image placeholder preview' }),
    ).toHaveAttribute('src');
    expect(within(card()).getByText('Replace')).toBeInTheDocument();

    // Opening a location type closes the character group (one open group at a time).
    const cafeToggle = within(panel).getByRole('button', { name: 'Café placeholders' });
    fireEvent.click(cafeToggle);
    expect(cafeToggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    // Closing and reopening the modal restores the saved character placeholder.
    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }));
    open();
    selectTab('Placeholders');
    panel = screen.getByRole('tabpanel', { name: 'Placeholders' });
    const reopenedToggle = within(panel).getByRole('button', {
      name: 'Character image placeholders',
    });
    fireEvent.click(reopenedToggle);
    await waitFor(() => {
      const reopenedCard = within(panel).getByRole('group', {
        name: 'Character image placeholder',
      });
      expect(
        within(reopenedCard).getByRole('img', { name: 'Character image placeholder preview' }),
      ).toBeInTheDocument();
      expect(within(reopenedCard).getByText('image.jpg')).toBeInTheDocument();
    });

    // Replacing with another extension keeps only the new file.
    const replaceInput = within(panel).getByLabelText(
      'Character image placeholder image',
    ) as HTMLInputElement;
    await waitFor(() => expect(replaceInput).toBeEnabled());
    Object.defineProperty(replaceInput, 'files', {
      configurable: true,
      value: [new File(['character-sprite-png'], 'sprite.png', { type: 'image/png' })],
    });
    fireEvent.change(replaceInput);
    await waitFor(() =>
      expect(
        screen.getByText('Saved Character image placeholder as character/image.png.'),
      ).toBeInTheDocument(),
    );
    expect(await platform.places.listPlaceholderImages()).toEqual(['character/image.png']);
    expect(await platform.places.readPlaceholderImage('character/image.jpg')).toBeNull();

    // Non-image uploads are rejected.
    Object.defineProperty(replaceInput, 'files', {
      configurable: true,
      value: [new File(['notes'], 'notes.txt', { type: 'text/plain' })],
    });
    fireEvent.change(replaceInput);
    await waitFor(() =>
      expect(within(panel).getByRole('alert')).toHaveTextContent(
        'Choose an image file (PNG, JPEG, WebP, GIF, SVG or AVIF).',
      ),
    );
    expect(await platform.places.listPlaceholderImages()).toEqual(['character/image.png']);

    // Remove clears the placeholder.
    const currentCard = within(panel).getByRole('group', { name: 'Character image placeholder' });
    fireEvent.click(within(currentCard).getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(screen.getByText('Removed Character image placeholder.')).toBeInTheDocument(),
    );
    expect(await platform.places.listPlaceholderImages()).toEqual([]);
    expect(within(currentCard).queryByRole('img')).not.toBeInTheDocument();
    expect(within(currentCard).getByText('No image')).toBeInTheDocument();
  });

  it('supports arrow-key tab navigation and opens the tab that needs attention when Save is refused', () => {
    const { open } = setup();
    open();

    const engineTab = screen.getByRole('tab', { name: 'Engine' });
    engineTab.focus();
    fireEvent.keyDown(engineTab, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Role-play' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Role-play' })).toHaveFocus();

    fireEvent.keyDown(screen.getByRole('tab', { name: 'Role-play' }), { key: 'End' });
    expect(screen.getByRole('tab', { name: 'Utilities' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Utilities' })).toHaveFocus();

    // ArrowRight wraps from the last tab to the first.
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Utilities' }), { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Engine' })).toHaveAttribute('aria-selected', 'true');

    // ArrowLeft wraps from the first tab to the last.
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Engine' }), { key: 'ArrowLeft' });
    expect(screen.getByRole('tab', { name: 'Utilities' })).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(screen.getByRole('tab', { name: 'Utilities' }), { key: 'Home' });
    expect(screen.getByRole('tab', { name: 'Engine' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Engine' })).toHaveFocus();

    // Dirty Kinetic preview + Save from another tab → jumps to Appearance with the error.
    selectTab('Appearance');
    fireEvent.change(screen.getByLabelText('Accent'), { target: { value: '#3399ff' } });
    selectTab('Role-play');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('tab', { name: 'Appearance' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tabpanel', { name: 'Appearance' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/Kinetic is built-in and read-only/);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Discard, then provoke a connection refusal and Save from Role-play → jumps to Engine.
    fireEvent.click(screen.getByRole('button', { name: 'Discard preview' }));
    selectTab('Engine');
    fireEvent.change(screen.getByLabelText('Base URL'), {
      target: { value: 'http://localhost:1234/v1' },
    });
    selectTab('Role-play');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('tab', { name: 'Engine' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'Engine' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/No connection is selected/);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('opens the ComfyUI setup tab and saves the ComfyUI URL with the settings', async () => {
    const statusSpy = vi.spyOn(platform.comfyui, 'status').mockResolvedValue({
      baseUrl: 'http://127.0.0.1:8188',
      connected: false,
      connectionError: 'fetch failed',
      serverVersion: null,
      installed: false,
      installDir: 'Data/ComfyUI',
      launcher: null,
      installTask: null,
      models: [],
      modelsTask: null,
      customNodes: [],
      customNodesTask: null,
      updatedAt: 1,
    });
    const { open } = setup();
    open();
    selectTab('ComfyUI');
    const panel = screen.getByRole('tabpanel', { name: 'ComfyUI' });
    expect(panel).toHaveTextContent('Download & install ComfyUI');
    await waitFor(() => expect(statusSpy).toHaveBeenCalledWith('http://127.0.0.1:8188'));
    expect(await within(panel).findByText('Not connected')).toBeInTheDocument();
    fireEvent.change(within(panel).getByLabelText('ComfyUI URL'), {
      target: { value: 'http://127.0.0.1:9001' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(persistedSettings().comfyui.baseUrl).toBe('http://127.0.0.1:9001');
  });
});
