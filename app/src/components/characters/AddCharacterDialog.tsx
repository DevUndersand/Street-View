import { useState } from 'react';
import { platform } from '@/platform';
import { activeConnection, isConnectionConfigured } from '@/engine/connections';
import { useSettings } from '@/store/settingsStore';
import { useUI } from '@/store/uiStore';
import {
  characterCardName,
  flattenCharacterCard,
  readCharacterCardFile,
  type ImportedPortrait,
} from '@/characters/characterImport';
import { Modal } from '@/components/ui/Modal';
import styles from './CharactersScreen.module.css';

/** A flattened card waiting to be interpreted by the model in the background. */
export interface CardImportJob {
  cardText: string;
  cardLabel: string;
  portrait: ImportedPortrait | null;
}

interface AddCharacterDialogProps {
  onClose: () => void;
  /** "New blank character" */
  onBlank: () => void;
  /** Start interpreting the flattened character card in the background (closes this dialog). */
  onImportCard: (job: CardImportJob) => void;
  /** Start generating a character from the prompt in the background (closes this dialog). */
  onGenerate: (prompt: string) => void;
  /** Pick one or more character `.zip` archives to import (closes this dialog). */
  onImport: () => void;
}

type Step = 'choose' | 'prompt';

/**
 * "Add character" modal: four paths — a blank character, importing a character
 * card (PNG with chara/ccv3 data or JSON), generating one from a prompt, or
 * importing `.zip` archives. Both AI paths only validate + gather input here:
 * the model request runs in the background so the player can keep editing
 * while it works.
 */
export function AddCharacterDialog({
  onClose,
  onBlank,
  onImportCard,
  onGenerate,
  onImport,
}: AddCharacterDialogProps) {
  const openSettings = useUI((s) => s.openSettings);
  const [step, setStep] = useState<Step>('choose');
  const [prompt, setPrompt] = useState('');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsSettings, setNeedsSettings] = useState(false);

  /** Both AI paths require a connected provider; shows the Open Settings shortcut otherwise. */
  const requireConnection = (): boolean => {
    const settings = useSettings.getState().settings;
    const connection = activeConnection(settings);
    if (!connection || !isConnectionConfigured(connection)) {
      setNeedsSettings(true);
      setError('No story engine is connected. Connect a provider in Settings, then try again.');
      return false;
    }
    return true;
  };

  const chooseImport = async () => {
    if (reading) return;
    setError(null);
    setNeedsSettings(false);
    if (!requireConnection()) return;
    setReading(true);
    try {
      const file = await platform.files.pickFile({
        description: 'Character card (PNG or JSON)',
        extensions: ['png', 'json'],
        mimeTypes: ['image/png', 'application/json'],
      });
      if (!file) return;

      // Read + flatten locally; the model interprets it in the background.
      const { card, portrait } = readCharacterCardFile(file);
      const cardText = flattenCharacterCard(card);
      onImportCard({ cardText, cardLabel: characterCardName(card), portrait });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not import that character card.');
    } finally {
      setReading(false);
    }
  };

  const chooseGenerate = () => {
    setError(null);
    setNeedsSettings(false);
    setStep('prompt');
  };

  const generate = () => {
    if (reading) return;
    const description = prompt.trim();
    setError(null);
    setNeedsSettings(false);
    if (!description) {
      setError('Describe the character first.');
      return;
    }
    if (!requireConnection()) return;
    onGenerate(description);
  };

  return (
    <Modal
      labelledBy="add-character-title"
      onClose={onClose}
      header={
        <div className={styles.dialogHeader}>
          <h2 id="add-character-title" className={styles.dialogTitle}>
            {step === 'choose' ? 'Add character' : 'Generate from prompt'}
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
                disabled={reading}
              >
                Back
              </button>
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={generate}
                disabled={reading}
              >
                Generate character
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
          <div className={styles.pathList} role="group" aria-label="Ways to add a character">
            <button type="button" className={styles.pathCard} onClick={onBlank} disabled={reading}>
              <span className={styles.pathTitle}>New blank character</span>
              <span className={styles.pathArrow} aria-hidden="true">
                ›
              </span>
            </button>
            <button
              type="button"
              className={styles.pathCard}
              onClick={() => void chooseImport()}
              disabled={reading}
            >
              <span className={styles.pathTitle}>
                {reading ? 'Reading character card…' : 'Import from character card'}
              </span>
              <span className={styles.pathArrow} aria-hidden="true">
                ›
              </span>
            </button>
            <button
              type="button"
              className={styles.pathCard}
              onClick={chooseGenerate}
              disabled={reading}
            >
              <span className={styles.pathTitle}>Generate from prompt</span>
              <span className={styles.pathArrow} aria-hidden="true">
                ›
              </span>
            </button>
            <button
              type="button"
              className={styles.pathCard}
              onClick={onImport}
              disabled={reading}
              title="Import characters from one or more .zip archives"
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
            <label htmlFor="character-prompt" className={styles.fieldLabel}>
              Describe the character
            </label>
            <textarea
              id="character-prompt"
              className={styles.textarea}
              rows={5}
              maxLength={2000}
              value={prompt}
              placeholder="e.g. A night-shift nurse who bakes when she can’t sleep, guarded with strangers but quick to laugh once she trusts you…"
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
