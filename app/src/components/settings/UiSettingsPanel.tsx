import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { useUI } from '@/store/uiStore';
import { Toggle } from '@/components/ui/Toggle';
import {
  MIN_ACCENT_CONTRAST_RATIO,
  MIN_CONTRAST_RATIO,
  contrastRatio,
  type UiColors,
  type UiProfile,
} from '@/ui/theme';
import {
  PROFILE_NAME_MAX,
  UiProfileError,
  colorsEqual,
  getActiveProfile,
  isBuiltInProfile,
} from '@/ui/uiSettings';
import { ColorField } from './ColorField';
import styles from './UiSettingsPanel.module.css';

interface UiSettingsPanelProps {
  /** Colors currently being previewed (live-applied to the document). */
  preview: UiColors;
  onPreviewChange: (colors: UiColors) => void;
  /** Section-level error (e.g. trying to save over the built-in profile). */
  error: string | null;
  onErrorChange: (error: string | null) => void;
}

interface NameEditor {
  mode: 'new' | 'rename';
  value: string;
  error: string | null;
}

function optionLabel(profile: UiProfile): string {
  return isBuiltInProfile(profile) ? `${profile.name} (built-in)` : profile.name;
}

/**
 * Appearance card: active-profile selector, profile actions (Save profile,
 * Save as new profile…, Rename, Delete), three color fields, a contrast hint
 * and an unsaved-preview notice. Color edits preview live but stay uncommitted
 * until "Save profile", "Save as new profile…" or the modal's Save.
 */
export function UiSettingsPanel({
  preview,
  onPreviewChange,
  error,
  onErrorChange,
}: UiSettingsPanelProps) {
  const uiSettings = useUI((s) => s.uiSettings);
  const selectUiProfile = useUI((s) => s.selectUiProfile);
  const saveUiProfileColors = useUI((s) => s.saveUiProfileColors);
  const createUiProfile = useUI((s) => s.createUiProfile);
  const renameUiProfile = useUI((s) => s.renameUiProfile);
  const deleteUiProfile = useUI((s) => s.deleteUiProfile);
  const locationAccent = useUI((s) => s.locationAccent);
  const setUseLocationAccent = useUI((s) => s.setUseLocationAccent);

  const [editor, setEditor] = useState<NameEditor | null>(null);

  const active = getActiveProfile(uiSettings);
  const builtIn = isBuiltInProfile(active);
  const dirty = !colorsEqual(preview, active.colors);
  const ratio = contrastRatio(preview.text, preview.primary);
  const accentRatio = contrastRatio(preview.accent, preview.primary);
  const secondaryRatio = contrastRatio(preview.secondaryAccent, preview.primary);
  const actionRatio = contrastRatio(preview.actionAccent, preview.primary);
  const lowTextContrast = ratio < MIN_CONTRAST_RATIO;
  const lowAccentContrast = accentRatio < MIN_ACCENT_CONTRAST_RATIO;
  const lowSecondaryContrast = secondaryRatio < MIN_ACCENT_CONTRAST_RATIO;
  const lowActionContrast = actionRatio < MIN_ACCENT_CONTRAST_RATIO;
  const lowContrast =
    lowTextContrast || lowAccentContrast || lowSecondaryContrast || lowActionContrast;

  const run = (action: () => void) => {
    try {
      action();
      onErrorChange(null);
      return true;
    } catch (caught) {
      if (caught instanceof UiProfileError) {
        onErrorChange(caught.message);
        return false;
      }
      throw caught;
    }
  };

  const patchPreview = (patch: Partial<UiColors>) => {
    onErrorChange(null);
    onPreviewChange({ ...preview, ...patch });
  };

  const handleSelect = (profileId: string) => {
    if (profileId === active.id) return;
    run(() => selectUiProfile(profileId));
    setEditor(null);
  };

  const openNewEditor = () => {
    onErrorChange(null);
    setEditor({ mode: 'new', value: '', error: null });
  };

  const openRenameEditor = () => {
    onErrorChange(null);
    setEditor({ mode: 'rename', value: active.name, error: null });
  };

  const submitName = (event: FormEvent) => {
    event.preventDefault();
    if (!editor) return;
    try {
      if (editor.mode === 'new') {
        createUiProfile(editor.value, preview);
      } else {
        renameUiProfile(active.id, editor.value);
      }
      setEditor(null);
      onErrorChange(null);
    } catch (caught) {
      if (caught instanceof UiProfileError) {
        setEditor({ ...editor, error: caught.message });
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
      setEditor(null);
      onErrorChange(null);
    }
  };

  const handleDelete = () => {
    run(() => deleteUiProfile(active.id));
    setEditor(null);
  };

  return (
    <div className={styles.card}>
      {error && (
        <p className={styles.formError} role="alert">
          {error}
        </p>
      )}

      <div className={styles.profileRow}>
        <div className={styles.selectWrap}>
          <label htmlFor="ui-profile-select" className={styles.smallLabel}>
            Active profile
          </label>
          <select
            id="ui-profile-select"
            className={styles.select}
            value={active.id}
            onChange={(event) => handleSelect(event.target.value)}
          >
            {uiSettings.profiles.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {optionLabel(profile)}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btnSmall}
            disabled={!dirty || builtIn}
            title={
              builtIn
                ? `${active.name} is built-in and read-only — use Save as new profile…`
                : dirty
                  ? 'Save these colors to the active profile'
                  : 'No unsaved color changes'
            }
            onClick={() => run(() => saveUiProfileColors(active.id, preview))}
          >
            Save profile
          </button>
          <button
            type="button"
            className={styles.btnSmall}
            onClick={openNewEditor}
            title="Keep the previewed colors as a new custom profile"
          >
            Save as new profile…
          </button>
          <button
            type="button"
            className={styles.btnSmall}
            disabled={builtIn}
            title={
              builtIn ? `${active.name} is built-in and cannot be renamed` : 'Rename this profile'
            }
            onClick={openRenameEditor}
          >
            Rename
          </button>
          <button
            type="button"
            className={`${styles.btnSmall} ${styles.btnDanger}`}
            disabled={builtIn}
            title={
              builtIn ? `${active.name} is built-in and cannot be deleted` : 'Delete this profile'
            }
            onClick={handleDelete}
          >
            Delete
          </button>
        </div>
      </div>

      <div className={styles.locationAccentRow}>
        <div className={styles.locationAccentCopy}>
          <span id="ui-location-accent-title" className={styles.locationAccentTitle}>
            Use Location Accent for UI
          </span>
          <span id="ui-location-accent-desc" className={styles.locationAccentDesc}>
            Tint buttons, highlights and accents with the active location’s color instead of the
            profile Accent. Falls back to the profile Accent when no location is active.
          </span>
          {uiSettings.useLocationAccent && locationAccent && (
            <span className={styles.locationAccentStatus}>
              Active location accent: {locationAccent}
            </span>
          )}
        </div>
        <Toggle
          checked={uiSettings.useLocationAccent}
          onChange={(next) => {
            onErrorChange(null);
            setUseLocationAccent(next);
          }}
          labelledBy="ui-location-accent-title"
          describedBy="ui-location-accent-desc"
        />
      </div>

      {editor && (
        <form className={styles.nameForm} onSubmit={submitName} noValidate>
          <label htmlFor="profile-name-input" className={styles.smallLabel}>
            {editor.mode === 'new' ? 'New profile name' : 'Rename profile'}
          </label>
          <div className={styles.nameRow}>
            <input
              id="profile-name-input"
              className={styles.textInput}
              type="text"
              autoFocus
              maxLength={PROFILE_NAME_MAX}
              spellCheck={false}
              autoComplete="off"
              placeholder={`Profile name (1–${PROFILE_NAME_MAX} characters)`}
              value={editor.value}
              aria-invalid={editor.error ? true : undefined}
              aria-describedby={editor.error ? 'profile-name-error' : undefined}
              onChange={(event) => setEditor({ ...editor, value: event.target.value, error: null })}
              onKeyDown={handleNameKeyDown}
            />
            <button type="submit" className={`${styles.btnSmall} ${styles.btnSmallPrimary}`}>
              {editor.mode === 'new' ? 'Create profile' : 'Rename profile'}
            </button>
            <button
              type="button"
              className={styles.btnSmall}
              aria-label="Cancel profile name editing"
              onClick={() => {
                setEditor(null);
                onErrorChange(null);
              }}
            >
              Cancel
            </button>
          </div>
          {editor.error && (
            <p id="profile-name-error" className={styles.fieldError} role="alert">
              {editor.error}
            </p>
          )}
        </form>
      )}

      <div className={styles.colorGrid}>
        <ColorField
          id="ui-primary"
          label="Primary"
          hint="Surfaces & backdrop"
          value={preview.primary}
          onPreview={(hex) => patchPreview({ primary: hex })}
        />
        <ColorField
          id="ui-accent"
          label="Accent"
          hint="HUD borders & highlights"
          value={preview.accent}
          onPreview={(hex) => patchPreview({ accent: hex })}
        />
        <ColorField
          id="ui-secondary"
          label="Secondary"
          hint="Alerts, badges & focus"
          value={preview.secondaryAccent}
          onPreview={(hex) => patchPreview({ secondaryAccent: hex })}
        />
        <ColorField
          id="ui-action"
          label="Action"
          hint="Continue, cash & send"
          value={preview.actionAccent}
          onPreview={(hex) => patchPreview({ actionAccent: hex })}
        />
        <ColorField
          id="ui-text"
          label="Text"
          hint="Main readable text"
          value={preview.text}
          onPreview={(hex) => patchPreview({ text: hex })}
        />
      </div>

      <div
        className={`${styles.contrast} ${lowContrast ? styles.contrastLow : styles.contrastOk}`}
        role={lowContrast ? 'alert' : 'status'}
      >
        <span className={styles.contrastDot} aria-hidden="true" />
        {lowContrast ? (
          <span>
            <strong>Low contrast.</strong>{' '}
            {lowTextContrast
              ? `Text on Primary is ${ratio.toFixed(1)}:1 — WCAG AA wants at least ${MIN_CONTRAST_RATIO}:1. `
              : ''}
            {lowAccentContrast
              ? `Accent on Primary is ${accentRatio.toFixed(1)}:1 — icons and headings want at least ${MIN_ACCENT_CONTRAST_RATIO}:1. `
              : ''}
            {lowSecondaryContrast
              ? `Secondary on Primary is ${secondaryRatio.toFixed(1)}:1 — wants at least ${MIN_ACCENT_CONTRAST_RATIO}:1. `
              : ''}
            {lowActionContrast
              ? `Action on Primary is ${actionRatio.toFixed(1)}:1 — wants at least ${MIN_ACCENT_CONTRAST_RATIO}:1. `
              : ''}
            You can still save.
          </span>
        ) : (
          <span>
            Text on Primary contrast: {ratio.toFixed(1)}:1 · Accent: {accentRatio.toFixed(1)}:1 ·
            Secondary: {secondaryRatio.toFixed(1)}:1 · Action: {actionRatio.toFixed(1)}:1
          </span>
        )}
      </div>

      {dirty && (
        <div className={styles.previewNote}>
          <span>Previewing unsaved colors — they are only kept once saved.</span>
          <button
            type="button"
            className={styles.linkBtn}
            onClick={() => {
              onErrorChange(null);
              onPreviewChange({ ...active.colors });
            }}
          >
            Discard preview
          </button>
        </div>
      )}
    </div>
  );
}
