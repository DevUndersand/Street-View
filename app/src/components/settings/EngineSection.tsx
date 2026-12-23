import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { platform } from '@/platform';
import { ProviderError, listProviderModels, testConnection } from '@/ai/provider';
import {
  CONNECTION_NAME_MAX,
  ConnectionError,
  cleanConnectionFields,
  getConnection,
  haveSameFields,
  isBuiltInConnection,
  isConnectionConfigured,
  type ConnectionFields,
} from '@/engine/connections';
import {
  MAX_RETRY_ATTEMPTS_RANGE,
  MAX_TOKENS_RANGE,
  RETRY_DELAY_RANGE,
  TEMPERATURE_RANGE,
  TIMEOUT_RANGE,
  type EnginePrefs,
} from '@/schemas';
import { useSettings } from '@/store/settingsStore';
import { NumberField } from './NumberField';
import styles from './EngineSection.module.css';

interface EngineSectionProps {
  /** Draft provider fields of the active connection. */
  fields: ConnectionFields;
  onFieldsChange: (patch: Partial<ConnectionFields>) => void;
  /** Draft sampling preferences (global, not per connection). */
  prefs: EnginePrefs;
  onPrefsChange: (patch: Partial<EnginePrefs>) => void;
  /** Refusal raised by the modal's Save (only connection/sampling errors). */
  error: string | null;
}

type TestState =
  | { status: 'idle' }
  | { status: 'testing' }
  | { status: 'ok'; message: string }
  | { status: 'error'; message: string };

interface NameEditor {
  mode: 'new' | 'rename';
  value: string;
  error: string | null;
}

type ModelsState =
  | { status: 'idle' | 'loading' | 'ok'; models: string[] }
  | { status: 'error'; models: string[]; error: string };

const IDLE: TestState = { status: 'idle' };
const IDLE_MODELS: ModelsState = { status: 'idle', models: [] };
/** Quick debounce so typing a Base URL / API key doesn't query per keystroke. */
const MODELS_DEBOUNCE_MS = 250;
/** Model discovery is a quick metadata call; don't wait the full generation timeout. */
const MODELS_TIMEOUT_CAP_SECONDS = 30;

function shorten(text: string, max: number): string {
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length > max ? `${single.slice(0, max - 1)}…` : single;
}

/**
 * Engine tab: active connection picker (built-in presets + saved custom
 * connections, managed like Appearance profiles), provider fields, sampling
 * controls and Test connection. Connection selection/create/rename/delete/Save
 * persist immediately; field and sampling edits stay draft until "Save
 * connection" or the modal's Save.
 */
export function EngineSection({
  fields,
  onFieldsChange,
  prefs,
  onPrefsChange,
  error,
}: EngineSectionProps) {
  const settings = useSettings((s) => s.settings);
  const selectConnection = useSettings((s) => s.selectConnection);
  const updateConnectionFields = useSettings((s) => s.updateConnectionFields);
  const createConnection = useSettings((s) => s.createConnection);
  const renameConnection = useSettings((s) => s.renameConnection);
  const deleteConnection = useSettings((s) => s.deleteConnection);

  const [testState, setTestState] = useState<TestState>(IDLE);
  const [modelsState, setModelsState] = useState<ModelsState>(IDLE_MODELS);
  const [modelsAttempt, setModelsAttempt] = useState(0);
  const [manualModel, setManualModel] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [nameEditor, setNameEditor] = useState<NameEditor | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const modelsAbortRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      abortRef.current = null;
      modelsAbortRef.current?.abort();
      modelsAbortRef.current = null;
    },
    [],
  );

  const connections = settings.connections;
  const activeConn = getConnection(connections, settings.activeConnectionId);
  const builtIns = connections.filter(isBuiltInConnection);
  const customs = connections.filter((connection) => !isBuiltInConnection(connection));

  const cleaned = cleanConnectionFields(fields);
  const connected = isConnectionConfigured(cleaned);
  const testing = testState.status === 'testing';

  const builtIn = !!activeConn && isBuiltInConnection(activeConn);
  const custom = !!activeConn && !builtIn;
  const urlModelDirty =
    !!activeConn && (cleaned.baseUrl !== activeConn.baseUrl || cleaned.model !== activeConn.model);
  const apiKeyDirty = !!activeConn && cleaned.apiKey !== activeConn.apiKey;
  const anyFieldDirty = activeConn
    ? !haveSameFields(cleaned, activeConn)
    : cleaned.baseUrl !== '' || cleaned.model !== '' || cleaned.apiKey !== '';
  const canSaveConnection = custom
    ? anyFieldDirty
    : builtIn
      ? apiKeyDirty && !urlModelDirty
      : false;

  const shownError = localError ?? error;

  // Query the provider's /models endpoint whenever the Base URL or API key
  // draft changes (or Retry is pressed) and present the returned ids as options.
  const modelsBaseUrl = cleaned.baseUrl.trim();
  const modelsApiKey = cleaned.apiKey.trim();
  const modelsTimeoutSeconds = Math.min(prefs.timeoutSeconds, MODELS_TIMEOUT_CAP_SECONDS);
  useEffect(() => {
    modelsAbortRef.current?.abort();
    modelsAbortRef.current = null;
    if (!modelsBaseUrl) {
      setModelsState(IDLE_MODELS);
      return;
    }
    const controller = new AbortController();
    modelsAbortRef.current = controller;
    setModelsState({ status: 'loading', models: [] });
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const models = await listProviderModels(
            platform.http,
            { baseUrl: modelsBaseUrl, model: '', apiKey: modelsApiKey },
            {
              timeoutSeconds: modelsTimeoutSeconds,
              retryDelayMs: prefs.retryDelayMs,
              maxRetryAttempts: prefs.maxRetryAttempts,
              signal: controller.signal,
            },
          );
          if (controller.signal.aborted) return;
          if (modelsAbortRef.current === controller) modelsAbortRef.current = null;
          setModelsState({ status: 'ok', models });
        } catch (caught) {
          if (controller.signal.aborted) return;
          if (modelsAbortRef.current === controller) modelsAbortRef.current = null;
          const message =
            caught instanceof ProviderError
              ? caught.code === 'NETWORK' && caught.detail
                ? `${caught.message} (${caught.detail})`
                : caught.message
              : 'Could not load models from the provider.';
          setModelsState({ status: 'error', models: [], error: message });
        }
      })();
    }, MODELS_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      if (modelsAbortRef.current === controller) modelsAbortRef.current = null;
    };
  }, [
    modelsBaseUrl,
    modelsApiKey,
    modelsTimeoutSeconds,
    prefs.retryDelayMs,
    prefs.maxRetryAttempts,
    modelsAttempt,
  ]);

  const modelsLoading = modelsState.status === 'loading';
  const fetchedModels = modelsState.models;
  const modelOptions =
    fields.model.trim() !== '' && !fetchedModels.includes(fields.model)
      ? [fields.model, ...fetchedModels]
      : fetchedModels;
  const modelPlaceholder = modelsLoading
    ? 'Loading models…'
    : modelsState.status === 'error'
      ? 'Models unavailable'
      : 'Select a model…';

  const cancelTest = () => {
    abortRef.current?.abort();
    abortRef.current = null;
  };

  /** Any provider-related edit cancels a running test and clears its result. */
  const resetTest = () => {
    cancelTest();
    setTestState(IDLE);
  };

  const editFields = (patch: Partial<ConnectionFields>) => {
    resetTest();
    setLocalError(null);
    onFieldsChange(patch);
  };

  const editPrefs = (patch: Partial<EnginePrefs>) => {
    resetTest();
    onPrefsChange(patch);
  };

  const runAction = (action: () => void): boolean => {
    try {
      action();
      setLocalError(null);
      return true;
    } catch (caught) {
      if (caught instanceof ConnectionError) {
        setLocalError(caught.message);
        return false;
      }
      throw caught;
    }
  };

  const handleSelect = (raw: string) => {
    resetTest();
    setLocalError(null);
    setNameEditor(null);
    runAction(() => selectConnection(raw === '' ? null : raw));
  };

  const saveActiveConnection = () => {
    if (!activeConn) return;
    runAction(() => updateConnectionFields(activeConn.id, cleaned));
  };

  const openNewEditor = () => {
    setLocalError(null);
    setNameEditor({ mode: 'new', value: '', error: null });
  };

  const openRenameEditor = () => {
    if (!activeConn || builtIn) return;
    setLocalError(null);
    setNameEditor({ mode: 'rename', value: activeConn.name, error: null });
  };

  const submitName = (event: FormEvent) => {
    event.preventDefault();
    if (!nameEditor) return;
    try {
      if (nameEditor.mode === 'new') {
        createConnection(nameEditor.value, fields);
      } else if (activeConn) {
        renameConnection(activeConn.id, nameEditor.value);
      }
      setNameEditor(null);
      setLocalError(null);
    } catch (caught) {
      if (caught instanceof ConnectionError) {
        setNameEditor({ ...nameEditor, error: caught.message });
        return;
      }
      throw caught;
    }
  };

  const handleNameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      event.nativeEvent.stopImmediatePropagation();
      setNameEditor(null);
      setLocalError(null);
    }
  };

  const handleDelete = () => {
    if (!activeConn || builtIn) return;
    if (runAction(() => deleteConnection(activeConn.id))) setNameEditor(null);
  };

  const runTest = async () => {
    if (!connected || testing) return;
    cancelTest();
    const controller = new AbortController();
    abortRef.current = controller;
    setLocalError(null);
    setTestState({ status: 'testing' });
    try {
      const result = await testConnection(
        platform.http,
        { baseUrl: cleaned.baseUrl, model: cleaned.model, apiKey: cleaned.apiKey },
        {
          timeoutSeconds: prefs.timeoutSeconds,
          maxTokens: prefs.maxTokens,
          retryDelayMs: prefs.retryDelayMs,
          maxRetryAttempts: prefs.maxRetryAttempts,
          signal: controller.signal,
        },
      );
      if (abortRef.current === controller) abortRef.current = null;
      if (controller.signal.aborted) return;
      setTestState({
        status: 'ok',
        message: `Connected — ${cleaned.model} replied “${shorten(result.reply, 140)}” (${result.ms} ms)`,
      });
    } catch (caught) {
      if (abortRef.current === controller) abortRef.current = null;
      if (controller.signal.aborted) return;
      const message =
        caught instanceof ProviderError
          ? caught.code === 'NETWORK' && caught.detail
            ? `${caught.message} (${caught.detail})`
            : caught.message
          : 'The connection test failed unexpectedly.';
      setTestState({ status: 'error', message });
    }
  };

  const handleBaseUrl = (event: ChangeEvent<HTMLInputElement>) =>
    editFields({ baseUrl: event.target.value });
  const handleModel = (event: ChangeEvent<HTMLSelectElement>) =>
    editFields({ model: event.target.value });
  const handleKey = (event: ChangeEvent<HTMLInputElement>) =>
    editFields({ apiKey: event.target.value });
  const handleTemperature = (event: ChangeEvent<HTMLInputElement>) =>
    editPrefs({ temperature: Number(event.target.value) });

  return (
    <div className={styles.card}>
      <div className={styles.connectionBlock}>
        <div className={styles.profileRow}>
          <div className={styles.selectWrap}>
            <label htmlFor="engine-connection-select" className={styles.smallLabel}>
              Active connection
            </label>
            <select
              id="engine-connection-select"
              className={styles.select}
              value={activeConn?.id ?? ''}
              onChange={(event) => handleSelect(event.target.value)}
            >
              <option value="">None (not connected)</option>
              <optgroup label="Built-in">
                {builtIns.map((connection) => (
                  <option key={connection.id} value={connection.id}>
                    {connection.name} (built-in)
                  </option>
                ))}
              </optgroup>
              {customs.length > 0 && (
                <optgroup label="Saved connections">
                  {customs.map((connection) => (
                    <option key={connection.id} value={connection.id}>
                      {connection.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          <div className={styles.actions}>
            <button
              type="button"
              className={styles.btnSmall}
              disabled={!canSaveConnection}
              title={
                builtIn
                  ? urlModelDirty
                    ? `${activeConn?.name ?? 'This connection'} is built-in: Base URL and Model are read-only — use Save as new connection… to change them.`
                    : apiKeyDirty
                      ? 'Save this API key on the built-in connection'
                      : 'No changes to save'
                  : custom
                    ? anyFieldDirty
                      ? 'Save these fields to the active connection'
                      : 'No unsaved changes'
                    : 'Select a connection first'
              }
              onClick={saveActiveConnection}
            >
              Save connection
            </button>
            <button
              type="button"
              className={styles.btnSmall}
              title="Keep these fields as a new saved connection"
              onClick={openNewEditor}
            >
              Save as new connection…
            </button>
            <button
              type="button"
              className={styles.btnSmall}
              disabled={!custom}
              title={
                custom
                  ? 'Rename this connection'
                  : builtIn
                    ? 'Built-in connections cannot be renamed'
                    : 'Select a saved connection first'
              }
              onClick={openRenameEditor}
            >
              Rename
            </button>
            <button
              type="button"
              className={`${styles.btnSmall} ${styles.btnDanger}`}
              disabled={!custom}
              title={
                custom
                  ? 'Delete this connection'
                  : builtIn
                    ? 'Built-in connections cannot be deleted'
                    : 'Select a saved connection first'
              }
              onClick={handleDelete}
            >
              Delete
            </button>
          </div>
        </div>

        {nameEditor && (
          <form className={styles.nameForm} onSubmit={submitName} noValidate>
            <label htmlFor="connection-name-input" className={styles.smallLabel}>
              {nameEditor.mode === 'new' ? 'New connection name' : 'Rename connection'}
            </label>
            <div className={styles.nameRow}>
              <input
                id="connection-name-input"
                className={styles.textInput}
                type="text"
                autoFocus
                maxLength={CONNECTION_NAME_MAX}
                spellCheck={false}
                autoComplete="off"
                placeholder={`Connection name (1–${CONNECTION_NAME_MAX} characters)`}
                value={nameEditor.value}
                aria-invalid={nameEditor.error ? true : undefined}
                aria-describedby={nameEditor.error ? 'connection-name-error' : undefined}
                onChange={(event) =>
                  setNameEditor({ ...nameEditor, value: event.target.value, error: null })
                }
                onKeyDown={handleNameKeyDown}
              />
              <button type="submit" className={`${styles.btnSmall} ${styles.btnSmallPrimary}`}>
                {nameEditor.mode === 'new' ? 'Create connection' : 'Rename connection'}
              </button>
              <button
                type="button"
                className={styles.btnSmall}
                aria-label="Cancel connection name editing"
                onClick={() => {
                  setNameEditor(null);
                  setLocalError(null);
                }}
              >
                Cancel
              </button>
            </div>
            {nameEditor.error && (
              <p id="connection-name-error" className={styles.fieldError} role="alert">
                {nameEditor.error}
              </p>
            )}
          </form>
        )}
      </div>

      <div className={styles.grid2}>
        <div className={`${styles.field} ${styles.span2}`}>
          <label htmlFor="set-base-url" className={styles.fieldLabel}>
            Base URL
          </label>
          <input
            id="set-base-url"
            className={styles.input}
            type="text"
            inputMode="url"
            spellCheck={false}
            autoComplete="off"
            placeholder="https://api.openai.com/v1"
            value={fields.baseUrl}
            onChange={handleBaseUrl}
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="set-model" className={styles.fieldLabel}>
            Model
          </label>
          <div className={styles.modelWrap}>
            {manualModel ? (
              <input
                id="set-model"
                type="text"
                className={styles.input}
                placeholder="e.g. gpt-4o-mini or llama-3.3-70b"
                value={fields.model}
                onChange={(event) => editFields({ model: event.target.value })}
              />
            ) : (
              <>
                <select
                  id="set-model"
                  className={styles.modelSelect}
                  value={fields.model}
                  disabled={modelsLoading}
                  aria-busy={modelsLoading}
                  aria-describedby={modelsState.status === 'error' ? 'set-model-error' : undefined}
                  onChange={handleModel}
                >
                  {fields.model.trim() === '' && (
                    <option value="" disabled>
                      {modelPlaceholder}
                    </option>
                  )}
                  {modelOptions.map((model) => (
                    <option key={model} value={model}>
                      {model}
                    </option>
                  ))}
                </select>
                <span className={styles.modelChevron} aria-hidden="true">
                  ▾
                </span>
              </>
            )}
          </div>
          {modelsLoading && fields.model.trim() !== '' && (
            <p className={styles.fieldHint} role="status">
              Loading models…
            </p>
          )}
          {modelsState.status === 'error' && (
            <p id="set-model-error" className={styles.modelError} role="alert">
              {modelsState.error}{' '}
              <button
                type="button"
                className={styles.retryLink}
                onClick={() => setModelsAttempt((attempt) => attempt + 1)}
              >
                Retry
              </button>
              {' · '}
              <button
                type="button"
                className={styles.retryLink}
                onClick={() => setManualModel((prev) => !prev)}
              >
                {manualModel ? 'Use model list' : 'Enter manually'}
              </button>
            </p>
          )}
          {modelsState.status !== 'error' &&
            (modelsState.status === 'ok' && modelOptions.length === 0 ? (
              <p className={styles.fieldHint}>
                No models returned.{' '}
                <button
                  type="button"
                  className={styles.retryLink}
                  onClick={() => setManualModel((prev) => !prev)}
                >
                  {manualModel ? 'Use model list' : 'Enter manually'}
                </button>
              </p>
            ) : manualModel ? (
              <p className={styles.fieldHint}>
                <button
                  type="button"
                  className={styles.retryLink}
                  onClick={() => setManualModel(false)}
                >
                  Use model list
                </button>
              </p>
            ) : null)}
        </div>

        <div className={styles.field}>
          <label htmlFor="set-api-key" className={styles.fieldLabel}>
            API key <span className={styles.optional}>(optional)</span>
          </label>
          <div className={styles.keyWrap}>
            <input
              id="set-api-key"
              className={`${styles.input} ${styles.keyInput}`}
              type={showKey ? 'text' : 'password'}
              spellCheck={false}
              autoComplete="off"
              placeholder="sk-…"
              value={fields.apiKey}
              onChange={handleKey}
            />
            <button
              type="button"
              className={styles.keyToggle}
              aria-pressed={showKey}
              aria-label={showKey ? 'Hide API key' : 'Show API key'}
              onClick={() => setShowKey((v) => !v)}
            >
              {showKey ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>
      </div>

      <div className={styles.grid3}>
        <div className={styles.field}>
          <div className={styles.sliderHead}>
            <label htmlFor="set-temperature" className={styles.fieldLabel}>
              Temperature
            </label>
            <span className={styles.sliderValue}>{prefs.temperature.toFixed(2)}</span>
          </div>
          <input
            id="set-temperature"
            className={styles.range}
            type="range"
            min={TEMPERATURE_RANGE.min}
            max={TEMPERATURE_RANGE.max}
            step={TEMPERATURE_RANGE.step}
            value={prefs.temperature}
            aria-valuetext={prefs.temperature.toFixed(2)}
            onChange={handleTemperature}
          />
          <p className={styles.fieldHint}>Lower is steadier; higher is more varied.</p>
        </div>

        <NumberField
          id="set-max-tokens"
          label="Max tokens"
          hint={`${MAX_TOKENS_RANGE.min}–${MAX_TOKENS_RANGE.max}. Raise it if replies come back empty.`}
          value={prefs.maxTokens}
          min={MAX_TOKENS_RANGE.min}
          max={MAX_TOKENS_RANGE.max}
          step={MAX_TOKENS_RANGE.step}
          onChange={(value) => editPrefs({ maxTokens: value })}
        />

        <NumberField
          id="set-timeout"
          label="Model timeout"
          hint={`${TIMEOUT_RANGE.min}–${TIMEOUT_RANGE.max} seconds for any single model request.`}
          value={prefs.timeoutSeconds}
          min={TIMEOUT_RANGE.min}
          max={TIMEOUT_RANGE.max}
          step={TIMEOUT_RANGE.step}
          suffix="s"
          onChange={(value) => editPrefs({ timeoutSeconds: value })}
        />
      </div>

      <div className={styles.grid2}>
        <NumberField
          id="set-retry-delay"
          label="Retry delay"
          hint={`${RETRY_DELAY_RANGE.min}–${RETRY_DELAY_RANGE.max} ms to wait before retrying a 429 response.`}
          value={prefs.retryDelayMs}
          min={RETRY_DELAY_RANGE.min}
          max={RETRY_DELAY_RANGE.max}
          step={RETRY_DELAY_RANGE.step}
          suffix="ms"
          onChange={(value) => editPrefs({ retryDelayMs: value })}
        />
        <NumberField
          id="set-max-retry-attempts"
          label="Max retry attempts"
          hint={`${MAX_RETRY_ATTEMPTS_RANGE.min}–${MAX_RETRY_ATTEMPTS_RANGE.max} retries after the initial request when a provider returns 429.`}
          value={prefs.maxRetryAttempts}
          min={MAX_RETRY_ATTEMPTS_RANGE.min}
          max={MAX_RETRY_ATTEMPTS_RANGE.max}
          step={MAX_RETRY_ATTEMPTS_RANGE.step}
          onChange={(value) => editPrefs({ maxRetryAttempts: value })}
        />
      </div>

      {shownError && (
        <p className={styles.formError} role="alert">
          {shownError}
        </p>
      )}

      <div className={styles.testRow}>
        <button
          type="button"
          className={styles.testButton}
          disabled={!connected || testing}
          onClick={() => void runTest()}
        >
          {testing ? 'Testing…' : 'Test connection'}
        </button>
        <div className={styles.testResult} aria-live="polite">
          {testState.status === 'testing' && (
            <span className={styles.testPending}>Sending a test prompt to the model…</span>
          )}
          {testState.status === 'ok' && (
            <span className={styles.testOk}>
              <span aria-hidden="true">✓ </span>
              {testState.message}
            </span>
          )}
          {testState.status === 'error' && (
            <span className={styles.testError} role="alert">
              {testState.message}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
