import { useEffect, useId, useRef, useState } from 'react';
import { requestErrorMessage } from '@/ai/modelRequest';
import {
  IMAGE_GEN_WORKSHOP_KEYS,
  IMAGE_GEN_WORKSHOP_LABELS,
  requestImageGenWorkshop,
  type ImageGenWorkshopKey,
  type ImageGenWorkshopResult,
} from '@/characters/imageGenWorkshop';
import type { CharacterBible } from '@/characters/bible';
import { activeConnection, isConnectionConfigured } from '@/engine/connections';
import { Modal } from '@/components/ui/Modal';
import { useSettings } from '@/store/settingsStore';
import styles from './CharactersScreen.module.css';

interface ImageGenWorkshopModalProps {
  bible: CharacterBible;
  characterId: string;
  onClose: () => void;
}

const EMPTY_OUTPUT: ImageGenWorkshopResult = {
  appearance: '',
  outfit1: '',
  outfit2: '',
  outfit3: '',
  outfit4: '',
};

async function writeClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the legacy selection copy.
    }
  }
  if (typeof document === 'undefined') return false;
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = typeof document.execCommand === 'function' && document.execCommand('copy');
  } catch {
    copied = false;
  }
  document.body.removeChild(area);
  return copied;
}

/**
 * Image gen workshop modal: sends the current character profile to the
 * connected model and fills five editable output boxes (Appearance + Outfit
 * 1-4), each with a copy button.
 */
export function ImageGenWorkshopModal({ bible, characterId, onClose }: ImageGenWorkshopModalProps) {
  const [outputs, setOutputs] = useState<ImageGenWorkshopResult>(EMPTY_OUTPUT);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<ImageGenWorkshopKey | null>(null);
  const idPrefix = useId();
  const abortRef = useRef<AbortController | null>(null);
  const copiedTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
    },
    [],
  );

  const close = (): void => {
    abortRef.current?.abort();
    onClose();
  };

  const generate = (): void => {
    if (running) return;
    const settings = useSettings.getState().settings;
    const connection = activeConnection(settings);
    if (!connection || !isConnectionConfigured(connection)) {
      setError('No story engine is connected. Connect a provider in Settings, then try again.');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError(null);
    setCopiedKey(null);
    void (async () => {
      try {
        const result = await requestImageGenWorkshop({
          connection,
          settings,
          signal: controller.signal,
          bible,
          characterId,
        });
        if (controller.signal.aborted) return;
        setOutputs(result);
      } catch (caught) {
        if (controller.signal.aborted) return;
        setError(requestErrorMessage(caught, 'Could not generate image prompts.'));
      } finally {
        if (!controller.signal.aborted) setRunning(false);
        if (abortRef.current === controller) abortRef.current = null;
      }
    })();
  };

  const copy = async (key: ImageGenWorkshopKey): Promise<void> => {
    const text = outputs[key];
    if (!text.trim()) return;
    const ok = await writeClipboard(text);
    if (!ok) {
      setError('Could not copy to the clipboard.');
      return;
    }
    setError(null);
    setCopiedKey(key);
    if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => {
      setCopiedKey(null);
      copiedTimer.current = null;
    }, 1500);
  };

  return (
    <Modal
      wide
      labelledBy="image-gen-workshop-title"
      onClose={close}
      header={
        <div className={styles.dialogHeader}>
          <h2 id="image-gen-workshop-title" className={styles.dialogTitle}>
            Image gen workshop
          </h2>
        </div>
      }
      footer={
        <div className={styles.dialogFooter}>
          <button type="button" className={styles.btnGhost} onClick={close}>
            Close
          </button>
        </div>
      }
    >
      <div className={styles.imageGenActions}>
        <button type="button" className={styles.btnPrimary} onClick={generate} disabled={running}>
          {running ? 'Generating…' : 'Generate'}
        </button>
        {running && (
          <span className={styles.imageGenStatus} role="status">
            Writing image prompts…
          </span>
        )}
      </div>
      {error && (
        <p className={styles.imageGenError} role="alert">
          {error}
        </p>
      )}
      <div className={styles.imageGenOutputs}>
        {IMAGE_GEN_WORKSHOP_KEYS.map((key) => {
          const fieldId = `${idPrefix}-${key}`;
          const label = IMAGE_GEN_WORKSHOP_LABELS[key];
          return (
            <div key={key} className={styles.imageGenOutput}>
              <div className={styles.imageGenOutputHead}>
                <label htmlFor={fieldId} className={styles.fieldLabel}>
                  {label}
                </label>
                <button
                  type="button"
                  className={styles.tinyBtn}
                  aria-label={`Copy ${label}`}
                  disabled={!outputs[key].trim()}
                  onClick={() => void copy(key)}
                >
                  {copiedKey === key ? 'Copied' : 'Copy'}
                </button>
              </div>
              <textarea
                id={fieldId}
                className={styles.textarea}
                aria-label={label}
                rows={3}
                spellCheck={false}
                value={outputs[key]}
                onChange={(event) =>
                  setOutputs((current) => ({ ...current, [key]: event.target.value }))
                }
              />
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
