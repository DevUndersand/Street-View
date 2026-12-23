import { useEffect, useState, type KeyboardEvent } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Toggle } from '@/components/ui/Toggle';
import {
  ConnectionError,
  activeConnection,
  cleanConnectionFields,
  fieldsOf,
  haveSameFields,
  isBuiltInConnection,
  isConnectionConfigured,
  type ConnectionFields,
} from '@/engine/connections';
import { resetWindowLayout } from '@/repositories/layoutRepo';
import type { EnginePrefs } from '@/schemas';
import { useSettings } from '@/store/settingsStore';
import { useUI } from '@/store/uiStore';
import { applyThemeToDocument, resolveUiColors, type UiColors } from '@/ui/theme';
import { UiProfileError, colorsEqual, getActiveProfile, isBuiltInProfile } from '@/ui/uiSettings';
import { ComfyUiSettingsPanel } from './ComfyUiSettingsPanel';
import { EngineSection } from './EngineSection';
import { PlaceholderSettingsPanel } from './PlaceholderSettingsPanel';
import { RolePlaySection } from './RolePlaySection';
import { UiSettingsPanel } from './UiSettingsPanel';
import styles from './SettingsModal.module.css';

const TABS = [
  { id: 'engine', label: 'Engine' },
  { id: 'roleplay', label: 'Role-play' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'comfyui', label: 'ComfyUI' },
  { id: 'placeholders', label: 'Placeholders' },
  { id: 'utilities', label: 'Utilities' },
] as const;

type TabId = (typeof TABS)[number]['id'];

function prefsOf(settings: EnginePrefs): EnginePrefs {
  return {
    comfyui: { ...settings.comfyui },
    temperature: settings.temperature,
    maxTokens: settings.maxTokens,
    timeoutSeconds: settings.timeoutSeconds,
    retryDelayMs: settings.retryDelayMs,
    maxRetryAttempts: settings.maxRetryAttempts,
    nsfw: settings.nsfw,
    suggestedReplies: settings.suggestedReplies,
    previewSummaries: settings.previewSummaries,
  };
}

/**
 * Settings modal — reachable from the Main Menu and the phone's Settings app.
 * Six tabs share one footer: Engine (saved connections, sampling, Test
 * connection) · Role-play · Appearance (built-in + custom color profiles with
 * live preview) · ComfyUI (local setup + connection) · Placeholders · Utilities
 * (Reset window layout, stage border).
 *
 * Connection selection/creation/rename/delete, UI profile, placeholder, and
 * utility operations persist immediately. Field, sampling, role-play and color
 * preview edits stay draft until "Save connection" / the modal's Save;
 * Cancel/Esc/backdrop discards drafts and restores the active color profile.
 */
export function SettingsModal() {
  const closeSettings = useUI((s) => s.closeSettings);
  const uiSettings = useUI((s) => s.uiSettings);
  const showSceneStageBorder = useUI((s) => s.uiSettings.showSceneStageBorder);
  const setShowSceneStageBorder = useUI((s) => s.setShowSceneStageBorder);
  const locationAccent = useUI((s) => s.locationAccent);
  const saveProfileColors = useUI((s) => s.saveUiProfileColors);
  const setEngineConnected = useUI((s) => s.setEngineConnected);
  const savedSettings = useSettings((s) => s.settings);
  const saveSettings = useSettings((s) => s.save);
  const updateConnectionFields = useSettings((s) => s.updateConnectionFields);

  const [tab, setTab] = useState<TabId>('engine');
  const [draft, setDraft] = useState<EnginePrefs>(() => prefsOf(useSettings.getState().settings));
  const [fields, setFields] = useState<ConnectionFields>(() =>
    fieldsOf(activeConnection(useSettings.getState().settings)),
  );
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [uiError, setUiError] = useState<string | null>(null);
  const [layoutNote, setLayoutNote] = useState<string | null>(null);

  const activeConn = activeConnection(savedSettings);
  const active = getActiveProfile(uiSettings);
  const savedColors = active.colors;
  const activeBuiltIn = isBuiltInProfile(active);
  const [preview, setPreview] = useState<UiColors>(() => ({ ...savedColors }));
  const dirtyColors = !colorsEqual(preview, savedColors);

  // Selecting, creating, renaming, deleting or saving a connection restarts the
  // draft fields from the active connection and clears any stale engine error.
  useEffect(() => {
    setFields(fieldsOf(activeConn));
    setConnectionError(null);
  }, [activeConn]);

  // Switching, creating, deleting or saving a profile restarts the preview from
  // that profile's saved colors and clears any stale appearance error.
  useEffect(() => {
    setPreview({ ...savedColors });
    setUiError(null);
  }, [savedColors, active.id]);

  // Live preview across the whole interface while the modal is open. When the
  // location accent override is on, the active location tints the preview too.
  const useLocationAccent = uiSettings.useLocationAccent;
  useEffect(() => {
    applyThemeToDocument(resolveUiColors(preview, locationAccent, useLocationAccent));
  }, [preview, locationAccent, useLocationAccent]);

  // Leaving the modal without committing restores the persisted active profile
  // (and its effective location accent) and re-syncs the engine connection indicator
  // with the saved active connection.
  useEffect(
    () => () => {
      const live = useUI.getState();
      applyThemeToDocument(
        resolveUiColors(
          getActiveProfile(live.uiSettings).colors,
          live.locationAccent,
          live.uiSettings.useLocationAccent,
        ),
      );
      const current = useSettings.getState().settings;
      live.setEngineConnected(isConnectionConfigured(activeConnection(current)));
    },
    [],
  );

  const handlePrefsChange = (patch: Partial<EnginePrefs>) => {
    setDraft((previous) => ({ ...previous, ...patch }));
  };

  const handleFieldsChange = (patch: Partial<ConnectionFields>) => {
    setFields((previous) => ({ ...previous, ...patch }));
    setConnectionError(null);
  };

  const handleResetLayout = () => {
    resetWindowLayout();
    setLayoutNote('Window layout reset. Floating windows will reopen at their default positions.');
  };

  const focusTab = (id: TabId) => {
    setTab(id);
    document.getElementById(`settings-tab-${id}`)?.focus();
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = TABS.length - 1;
    else return;
    event.preventDefault();
    const nextTab = TABS[nextIndex];
    if (nextTab) focusTab(nextTab.id);
  };

  /** Validate and commit the draft fields according to the active connection's rules. */
  const commitConnectionDraft = (cleaned: ConnectionFields): boolean => {
    const refuse = (message: string) => {
      setConnectionError(message);
      setTab('engine');
      return false;
    };

    if (!activeConn) {
      if (cleaned.baseUrl !== '' || cleaned.model !== '' || cleaned.apiKey !== '') {
        return refuse(
          'No connection is selected. Use “Save as new connection…” to keep these fields.',
        );
      }
      return true;
    }

    if (isBuiltInConnection(activeConn)) {
      if (cleaned.baseUrl !== activeConn.baseUrl || cleaned.model !== activeConn.model) {
        return refuse(
          `${activeConn.name} is built-in: its Base URL and Model are read-only. Use “Save as new connection…” to keep your changes, or restore its default fields.`,
        );
      }
      if (cleaned.apiKey !== activeConn.apiKey) {
        try {
          updateConnectionFields(activeConn.id, cleaned);
        } catch (caught) {
          if (caught instanceof ConnectionError) return refuse(caught.message);
          throw caught;
        }
      }
      return true;
    }

    if (!haveSameFields(cleaned, activeConn)) {
      try {
        updateConnectionFields(activeConn.id, cleaned);
      } catch (caught) {
        if (caught instanceof ConnectionError) return refuse(caught.message);
        throw caught;
      }
    }
    return true;
  };

  const submit = () => {
    const cleaned = cleanConnectionFields(fields);
    if (!commitConnectionDraft(cleaned)) return;

    if (dirtyColors) {
      if (activeBuiltIn) {
        setUiError(
          `${active.name} is built-in and read-only. Use “Save as new profile…” to keep these colors, or discard the preview.`,
        );
        setTab('appearance');
        return;
      }
      try {
        saveProfileColors(active.id, preview);
      } catch (caught) {
        if (caught instanceof UiProfileError) {
          setUiError(caught.message);
          setTab('appearance');
          return;
        }
        throw caught;
      }
    }

    const latest = useSettings.getState().settings;
    const saved = saveSettings({
      ...latest,
      comfyui: draft.comfyui,
      temperature: draft.temperature,
      maxTokens: draft.maxTokens,
      timeoutSeconds: draft.timeoutSeconds,
      retryDelayMs: draft.retryDelayMs,
      maxRetryAttempts: draft.maxRetryAttempts,
      nsfw: draft.nsfw,
      suggestedReplies: draft.suggestedReplies,
      previewSummaries: draft.previewSummaries,
    });
    setEngineConnected(isConnectionConfigured(activeConnection(saved)));
    closeSettings();
  };

  const cancel = () => closeSettings();

  return (
    <Modal
      labelledBy="settings-title"
      onClose={cancel}
      wide
      fixedHeight
      header={
        <div className={styles.top}>
          <header className={styles.header}>
            <div className={styles.headerBeam} aria-hidden="true" />
            <div className={styles.headerWatermark} aria-hidden="true">
              CONFIG
            </div>
            <div className={styles.heading}>
              <span className={styles.kicker} aria-hidden="true">
                SYSTEM // CONFIG
              </span>
              <h2 id="settings-title" className={styles.title}>
                Settings
              </h2>
            </div>
            <button
              type="button"
              className={styles.closeButton}
              aria-label="Close settings"
              onClick={cancel}
            >
              <span className={styles.unskew}>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="square"
                  aria-hidden="true"
                >
                  <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
                </svg>
              </span>
            </button>
          </header>

          <div role="tablist" aria-label="Settings sections" className={styles.tabs}>
            {TABS.map((item, index) => {
              const selected = tab === item.id;
              return (
                <button
                  key={item.id}
                  id={`settings-tab-${item.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`settings-panel-${item.id}`}
                  tabIndex={selected ? 0 : -1}
                  data-index={String(index + 1).padStart(2, '0')}
                  className={`${styles.tab} ${selected ? styles.tabActive : ''}`}
                  onClick={() => setTab(item.id)}
                  onKeyDown={(event) => handleTabKeyDown(event, index)}
                >
                  <span className={styles.tabText}>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      }
      footer={
        <footer className={styles.footer}>
          <span className={styles.footerHint}>
            Profile, placeholder &amp; utility actions apply immediately.
          </span>
          <div className={styles.footerActions}>
            <button type="button" className={styles.btnGhost} onClick={cancel}>
              <span className={styles.unskew}>Cancel</span>
            </button>
            <button type="button" className={styles.btnPrimary} onClick={submit}>
              <span className={styles.unskew}>Save</span>
            </button>
          </div>
        </footer>
      }
    >
      <div
        role="tabpanel"
        id="settings-panel-engine"
        aria-labelledby="settings-tab-engine"
        hidden={tab !== 'engine'}
        className={styles.panel}
      >
        <EngineSection
          fields={fields}
          onFieldsChange={handleFieldsChange}
          prefs={draft}
          onPrefsChange={handlePrefsChange}
          error={connectionError}
        />
      </div>

      <div
        role="tabpanel"
        id="settings-panel-roleplay"
        aria-labelledby="settings-tab-roleplay"
        hidden={tab !== 'roleplay'}
        className={styles.panel}
      >
        <RolePlaySection settings={draft} onChange={handlePrefsChange} />
      </div>

      <div
        role="tabpanel"
        id="settings-panel-appearance"
        aria-labelledby="settings-tab-appearance"
        hidden={tab !== 'appearance'}
        className={styles.panel}
      >
        <UiSettingsPanel
          preview={preview}
          onPreviewChange={setPreview}
          error={uiError}
          onErrorChange={setUiError}
        />
      </div>

      <div
        role="tabpanel"
        id="settings-panel-comfyui"
        aria-labelledby="settings-tab-comfyui"
        hidden={tab !== 'comfyui'}
        className={styles.panel}
      >
        {tab === 'comfyui' && (
          <ComfyUiSettingsPanel
            baseUrl={draft.comfyui.baseUrl}
            onBaseUrlChange={(baseUrl) =>
              handlePrefsChange({ comfyui: { ...draft.comfyui, baseUrl } })
            }
          />
        )}
      </div>

      <div
        role="tabpanel"
        id="settings-panel-placeholders"
        aria-labelledby="settings-tab-placeholders"
        hidden={tab !== 'placeholders'}
        className={styles.panel}
      >
        {tab === 'placeholders' && <PlaceholderSettingsPanel />}
      </div>

      <div
        role="tabpanel"
        id="settings-panel-utilities"
        aria-labelledby="settings-tab-utilities"
        hidden={tab !== 'utilities'}
        className={styles.panel}
      >
        <div className={styles.layoutCard}>
          <div className={styles.layoutCopy}>
            <span className={styles.layoutTitle}>Window layout</span>
            <span className={styles.layoutDesc}>
              Move phone app windows back to their default positions, sizes and expanded state.
            </span>
            {layoutNote && (
              <span className={styles.layoutNote} role="status">
                {layoutNote}
              </span>
            )}
          </div>
          <button type="button" className={styles.btnOutline} onClick={handleResetLayout}>
            <span className={styles.unskew}>Reset window layout</span>
          </button>
        </div>
        <div className={styles.layoutCard}>
          <div className={styles.layoutCopy}>
            <span id="utilities-scene-stage-border-title" className={styles.layoutTitle}>
              Scene stage border
            </span>
            <span id="utilities-scene-stage-border-desc" className={styles.layoutDesc}>
              Draw a visible border around the scene character stage to check where sprites are
              positioned.
            </span>
          </div>
          <Toggle
            checked={showSceneStageBorder}
            onChange={setShowSceneStageBorder}
            labelledBy="utilities-scene-stage-border-title"
            describedBy="utilities-scene-stage-border-desc"
          />
        </div>
      </div>
    </Modal>
  );
}
