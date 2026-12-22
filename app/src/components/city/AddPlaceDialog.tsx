import { useState } from 'react';
import { activeConnection, isConnectionConfigured } from '@/engine/connections';
import { useSettings } from '@/store/settingsStore';
import { useUI } from '@/store/uiStore';
import { Modal } from '@/components/ui/Modal';
import styles from './CityScreen.module.css';

interface AddPlaceDialogProps {
  onClose: () => void;
  /** Create a blank new place draft. */
  onBlank: () => void;
  /** Start generating a place from the prompt in the background (closes this dialog). */
  onGenerate: (prompt: string) => void;
  /** Pick one or more place `.zip` archives to import (closes this dialog). */
  onImport: () => void;
}

type Step = 'choose' | 'prompt';

/**
 * "Add place" modal: three paths — a blank place, generating one from a
 * prompt, or importing `.zip` archives. The prompt path only validates +
 * gathers input here: the model request runs in the background so the player
 * can keep editing while it works.
 */
export function AddPlaceDialog({ onClose, onBlank, onGenerate, onImport }: AddPlaceDialogProps) {
  const openSettings = useUI((s) => s.openSettings);
  const [step, setStep] = useState<Step>('choose');
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [needsSettings, setNeedsSettings] = useState(false);

  const chooseGenerate = () => {
    setError(null);
    setNeedsSettings(false);
    setStep('prompt');
  };

  const generate = () => {
    const description = prompt.trim();
    setError(null);
    setNeedsSettings(false);
    if (!description) {
      setError('Describe the place first.');
      return;
    }
    const settings = useSettings.getState().settings;
    const connection = activeConnection(settings);
    if (!connection || !isConnectionConfigured(connection)) {
      setNeedsSettings(true);
      setError('No story engine is connected. Connect a provider in Settings, then try again.');
      return;
    }
    onGenerate(description);
  };

  return (
    <Modal
      labelledBy="add-place-title"
      onClose={onClose}
      header={
        <div className={styles.dialogHeader}>
          <h2 id="add-place-title" className={styles.dialogTitle}>
            {step === 'choose' ? 'Add place' : 'Generate a place from prompt'}
          </h2>
        </div>
      }
      footer={
        <div className={styles.dialogFooter}>
          {step === 'prompt' ? (
            <>
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => {
                  setStep('choose');
                  setError(null);
                  setNeedsSettings(false);
                }}
              >
                Back
              </button>
              <button type="button" className={styles.btnPrimary} onClick={generate}>
                Generate place
              </button>
            </>
          ) : (
            <button type="button" className={styles.btnGhost} onClick={onClose}>
              Cancel
            </button>
          )}
        </div>
      }
    >
      {step === 'choose' ? (
        <>
          <div className={styles.pathList} role="group" aria-label="Ways to add a place">
            <button type="button" className={styles.pathCard} onClick={onBlank}>
              <span className={styles.pathTitle}>New blank place</span>
              <span className={styles.pathArrow} aria-hidden="true">
                ›
              </span>
            </button>
            <button type="button" className={styles.pathCard} onClick={chooseGenerate}>
              <span className={styles.pathTitle}>Generate from prompt</span>
              <span className={styles.pathArrow} aria-hidden="true">
                ›
              </span>
            </button>
            <button
              type="button"
              className={styles.pathCard}
              onClick={onImport}
              title="Import places from one or more .zip archives"
            >
              <span className={styles.pathTitle}>Import .zip</span>
              <span className={styles.pathArrow} aria-hidden="true">
                ›
              </span>
            </button>
          </div>
          {error && (
            <div className={styles.dialogError} role="alert">
              <span>{error}</span>
              {needsSettings && (
                <button
                  type="button"
                  className={styles.inlineDialogBtn}
                  onClick={() => openSettings()}
                >
                  Open Settings
                </button>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          <div className={styles.field}>
            <label htmlFor="place-prompt" className={styles.fieldLabel}>
              Describe the place
            </label>
            <textarea
              id="place-prompt"
              className={styles.textarea}
              rows={5}
              maxLength={2000}
              value={prompt}
              placeholder="e.g. A tiny rooftop bar with string lights, mismatched chairs and a view over the tram lines…"
              autoFocus
              onChange={(event) => {
                setPrompt(event.target.value);
                setError(null);
                setNeedsSettings(false);
              }}
            />
          </div>
          {error && (
            <div className={styles.dialogError} role="alert">
              <span>{error}</span>
              {needsSettings && (
                <button
                  type="button"
                  className={styles.inlineDialogBtn}
                  onClick={() => openSettings()}
                >
                  Open Settings
                </button>
              )}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
