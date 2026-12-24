import { useId, useState } from 'react';
import {
  DEFAULT_OUTFIT_ID,
  RENDER_HEIGHT_LIMIT,
  normalizeRenderHeight,
  renderHeightTransform,
  type CharacterRenderHeight,
} from '@/characters/bible';
import { Modal } from '@/components/ui/Modal';
import { useCharacterImageUrl, useCharacterPlaceholderUrl } from './CharacterImages';
import type { EditorEntry } from './types';
import styles from './CharactersScreen.module.css';

export interface RenderHeightPanelProps {
  entry: EditorEntry;
  value: CharacterRenderHeight;
  onChange: (next: CharacterRenderHeight) => void;
  /** Optional footer action rendered below the Reset button (e.g. "Done — back to Studio"). */
  onDone?: () => void;
}

interface RenderHeightModalProps {
  entry: EditorEntry;
  value: CharacterRenderHeight;
  onChange: (next: CharacterRenderHeight) => void;
  onClose: () => void;
}

/** Local preview-only horizontal shift range (±100% of the sprite width). */
const X_OFFSET_LIMIT = 100;

function formatPercent(value: number): string {
  return `${value > 0 ? '+' : ''}${value}%`;
}

/**
 * Inline render-height calibration panel: shows the uploaded character
 * placeholder image as the fixed baseline next to the neutral sprite, with ±20%
 * sliders for scale and vertical height offset.
 */
export function RenderHeightPanel({ entry, value, onChange, onDone }: RenderHeightPanelProps) {
  const idPrefix = useId();
  // Preview-only horizontal shift; deliberately never stored or marked dirty.
  const [xOffset, setXOffset] = useState(0);
  const placeholderUrl = useCharacterPlaceholderUrl();
  const neutral =
    entry.images.find(
      (image) =>
        image.kind === 'mood' &&
        image.mood === 'neutral' &&
        (image.outfitId ?? DEFAULT_OUTFIT_ID) === DEFAULT_OUTFIT_ID,
    ) ?? entry.images.find((image) => image.kind === 'mood' && image.mood === 'neutral');
  const existingFile = neutral && !neutral.pending ? (neutral.existing?.file ?? null) : null;
  const existingUrl = useCharacterImageUrl(existingFile ? entry.id : null, existingFile);
  const neutralUrl = neutral?.pending ? neutral.pending.previewUrl : existingUrl;

  const current = normalizeRenderHeight(value);
  const clampValue = (next: { scale?: number; offset?: number }) =>
    onChange(normalizeRenderHeight({ ...current, ...next }));

  const scaleId = `${idPrefix}-scale`;
  const offsetId = `${idPrefix}-offset`;
  const xOffsetId = `${idPrefix}-x-offset`;
  const previewTransform = `translateX(${xOffset}%) ${renderHeightTransform(current)}`;
  const isReset = current.scale === 0 && current.offset === 0 && xOffset === 0;

  return (
    <>
      <p className={styles.renderHeightHint}>
        The character placeholder image is the baseline. Adjust the neutral sprite to match it;
        these values are saved with the character and applied to its images in scenes.
      </p>
      <div className={styles.renderHeightPreview}>
        <div className={styles.renderHeightStage}>
          <div className={styles.renderHeightItem}>
            <span className={styles.renderHeightLabel}>Placeholder baseline</span>
            {placeholderUrl ? (
              <img src={placeholderUrl} alt="Character placeholder baseline" />
            ) : (
              <span className={styles.renderHeightEmpty}>
                No character image placeholder uploaded in Settings → Placeholders.
              </span>
            )}
          </div>
          <div className={styles.renderHeightItem}>
            <span className={styles.renderHeightLabel}>Neutral image</span>
            {neutralUrl ? (
              <img
                src={neutralUrl}
                alt="Neutral image preview"
                style={{ transform: previewTransform }}
              />
            ) : (
              <span className={styles.renderHeightEmpty}>No neutral mood image yet.</span>
            )}
          </div>
          <div className={styles.renderHeightHidden} aria-hidden="true" />
          <div className={styles.renderHeightChatLine}>
            <span className={styles.renderHeightChatLabel}>
              Chatbox top — below this line is hidden in scenes
            </span>
          </div>
        </div>
      </div>
      <div className={styles.renderHeightControls}>
        <div className={styles.renderHeightRow}>
          <label htmlFor={scaleId} className={styles.fieldLabel}>
            Scale
          </label>
          <input
            id={scaleId}
            type="range"
            min={-RENDER_HEIGHT_LIMIT}
            max={RENDER_HEIGHT_LIMIT}
            step={1}
            value={current.scale}
            onChange={(event) => clampValue({ scale: Number(event.target.value) })}
          />
          <output htmlFor={scaleId} className={styles.renderHeightValue}>
            {formatPercent(current.scale)}
          </output>
        </div>
        <div className={styles.renderHeightRow}>
          <label htmlFor={offsetId} className={styles.fieldLabel}>
            Height offset
          </label>
          <input
            id={offsetId}
            type="range"
            min={-RENDER_HEIGHT_LIMIT}
            max={RENDER_HEIGHT_LIMIT}
            step={1}
            value={current.offset}
            onChange={(event) => clampValue({ offset: Number(event.target.value) })}
          />
          <output htmlFor={offsetId} className={styles.renderHeightValue}>
            {formatPercent(current.offset)}
          </output>
        </div>
        <div className={styles.renderHeightRow}>
          <label htmlFor={xOffsetId} className={styles.fieldLabel}>
            X offset
          </label>
          <input
            id={xOffsetId}
            type="range"
            min={-X_OFFSET_LIMIT}
            max={X_OFFSET_LIMIT}
            step={1}
            value={xOffset}
            onChange={(event) => setXOffset(Number(event.target.value))}
          />
          <output htmlFor={xOffsetId} className={styles.renderHeightValue}>
            {formatPercent(xOffset)}
          </output>
        </div>
        <div className={styles.renderHeightFoot}>
          <button
            type="button"
            className={styles.tinyBtn}
            disabled={isReset}
            onClick={() => {
              onChange({ scale: 0, offset: 0 });
              setXOffset(0);
            }}
          >
            Reset
          </button>
          {onDone && (
            <button type="button" className={styles.btnGhost} onClick={onDone}>
              <span className={styles.unskew}>Done — back to Studio</span>
            </button>
          )}
        </div>
      </div>
    </>
  );
}

/**
 * Render-height modal wrapper (kept for standalone use).
 */
export function RenderHeightModal({ entry, value, onChange, onClose }: RenderHeightModalProps) {
  return (
    <Modal
      wide
      className={styles.renderHeightDialog}
      bodyClassName={styles.renderHeightBody}
      labelledBy="render-height-title"
      onClose={onClose}
      header={
        <div className={styles.dialogHeader}>
          <h2 id="render-height-title" className={styles.dialogTitle}>
            Render height
          </h2>
        </div>
      }
      footer={
        <div className={styles.dialogFooter}>
          <button type="button" className={styles.btnGhost} onClick={onClose}>
            Close
          </button>
        </div>
      }
    >
      <RenderHeightPanel entry={entry} value={value} onChange={onChange} />
    </Modal>
  );
}
