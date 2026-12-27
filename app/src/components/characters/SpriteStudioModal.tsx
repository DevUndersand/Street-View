import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import {
  DEFAULT_OUTFIT_ID,
  MOOD_IDS,
  MOOD_LABELS,
  OUTFIT_NAME_MAX,
  imageOutfitId,
  type CharacterBible,
  type CharacterOutfit,
  type CharacterRenderHeight,
  type MoodId,
} from '@/characters/bible';
import { Modal } from '@/components/ui/Modal';
import type { ComfyUiStatus } from '@/imagegen/comfyuiTypes';
import { platform } from '@/platform';
import { useSettings } from '@/store/settingsStore';
import { CharacterImage } from './CharacterImages';
import { CharacterIconEditor } from './CharacterIconEditor';
import { ComfyGeneratePanel } from './ComfyGeneratePanel';
import { RenderHeightPanel } from './RenderHeightModal';
import { SpriteMaskEditor } from './SpriteMaskEditor';
import type { EditorEntry, ImageSlot, SpriteGenerationJob, SpriteGenerationRequest } from './types';
import styles from './SpriteStudioModal.module.css';

const MOOD_SHORT: Record<MoodId, string> = {
  neutral: 'NEU',
  warm: 'HAP',
  guarded: 'GRD',
  sad: 'SAD',
  angry: 'ANG',
  surprised: 'SUR',
  aroused: 'ARO',
};

function errorText(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

interface SpriteStudioModalProps {
  entry: EditorEntry;
  draft: CharacterBible;
  outfits: CharacterOutfit[];
  activeOutfitId: string;
  previewMood: MoodId;
  onSelectOutfit: (outfitId: string) => void;
  onAddOutfit: () => void;
  onRenameOutfit: (outfitId: string, name: string) => void;
  onRemoveOutfit: (outfitId: string) => void;
  onUpload: (event: ChangeEvent<HTMLInputElement>, slot: ImageSlot) => void;
  onSaveEditedSprites: (outfitId: string, updates: { mood: MoodId; file: File }[]) => void;
  onSaveIcon: (file: File) => void;
  onRemoveImage: (imageKey: string) => void;
  onChangeAppearanceTags: (value: string) => void;
  onChangeSpriteSeed: (seed: number | null) => void;
  onChangeSpritePoseId: (poseId: string | null) => void;
  onChangeOutfitDescription: (outfitId: string, value: string) => void;
  onChangeOutfitTags: (outfitId: string, value: string) => void;
  spriteJobs: SpriteGenerationJob[];
  onStartSpriteGeneration: (request: SpriteGenerationRequest) => void;
  onChangeRenderHeight: (next: CharacterRenderHeight) => void;
  onOpenSettings: () => void;
  onClose: () => void;
  /** Start directly in a sub-view if requested. */
  initialView?: 'studio' | 'height' | 'mask' | 'icon';
}

/**
 * Redesigned unified Sprite Studio modal:
 *   - Compact header with live ComfyUI pill (and slim offline banner only when down)
 *   - Persistent left outfit rail with x/7 counts + shared Character Base shortcut
 *   - Center live mood preview + 7-slot horizontal filmstrip
 *   - Right 3-step generator drawer with readiness checklist
 *   - In-place Render Height calibration view (never kicks you out of Studio)
 */
export function SpriteStudioModal({
  entry,
  draft,
  outfits,
  activeOutfitId,
  previewMood: initialPreviewMood,
  onSelectOutfit,
  onAddOutfit,
  onRenameOutfit,
  onRemoveOutfit,
  onUpload,
  onSaveEditedSprites,
  onSaveIcon,
  onRemoveImage,
  onChangeAppearanceTags,
  onChangeSpriteSeed,
  onChangeSpritePoseId,
  onChangeOutfitDescription,
  onChangeOutfitTags,
  spriteJobs,
  onStartSpriteGeneration,
  onChangeRenderHeight,
  onOpenSettings,
  onClose,
  initialView = 'studio',
}: SpriteStudioModalProps) {
  const baseUrl = useSettings((s) => s.settings.comfyui.baseUrl);
  const [view, setView] = useState<'studio' | 'height' | 'mask' | 'icon'>(initialView);
  const [previewMood, setPreviewMood] = useState<MoodId>(initialPreviewMood);
  const [status, setStatus] = useState<ComfyUiStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const activeOutfit = outfits.find((outfit) => outfit.id === activeOutfitId) ?? outfits[0]!;
  const activeOutfitImages = entry.images.filter(
    (item) => item.kind === 'mood' && imageOutfitId(item, outfits) === activeOutfitId,
  );
  const iconImage = entry.images.find((item) => item.kind === 'icon') ?? null;
  const activeJob =
    [...spriteJobs].reverse().find((job) => job.outfitId === activeOutfitId) ?? null;
  const activeGenerating = activeJob?.status === 'running';

  const previewImage =
    activeOutfitImages.find((item) => item.mood === previewMood) ??
    activeOutfitImages.find((item) => item.mood === 'neutral') ??
    activeOutfitImages[0] ??
    null;
  const activePreviewMood = previewImage?.mood ?? previewMood;

  const checkStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const next = await platform.comfyui.status(baseUrl);
      setStatus(next);
      setStatusError(null);
    } catch (caught) {
      setStatusError(errorText(caught));
      setStatus(null);
    } finally {
      setStatusLoading(false);
    }
  }, [baseUrl]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setStatusLoading(true);
      try {
        const next = await platform.comfyui.status(baseUrl);
        if (!cancelled) {
          setStatus(next);
          setStatusError(null);
        }
      } catch (caught) {
        if (!cancelled) {
          setStatusError(errorText(caught));
          setStatus(null);
        }
      } finally {
        if (!cancelled) setStatusLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [baseUrl]);

  const connected = Boolean(status?.connected);
  const installed = Boolean(status?.installed);
  const standby = !connected && installed;
  const displayName = draft.name.trim() || 'Character';
  const titleId =
    view === 'height'
      ? 'render-height-title'
      : view === 'mask'
        ? 'mask-editor-title'
        : 'sprite-studio-title';

  const statusText = statusLoading
    ? 'Checking…'
    : connected
      ? status?.serverVersion
        ? `ComfyUI ${status.serverVersion}`
        : `ComfyUI · ${status?.baseUrl ?? baseUrl}`
      : standby
        ? 'ComfyUI · Standby'
        : 'ComfyUI · Not installed';

  return (
    <Modal
      wide
      className={styles.dialog}
      bodyClassName={styles.body}
      labelledBy={titleId}
      onClose={onClose}
      header={
        <div className={styles.header}>
          <div className={styles.headLeft}>
            {view !== 'studio' && (
              <button type="button" className={styles.headBtn} onClick={() => setView('studio')}>
                ← Back to Studio
              </button>
            )}
            <h2 id={titleId} className={styles.title}>
              {view === 'height'
                ? 'Render height'
                : view === 'mask'
                  ? 'Touch up mask'
                  : view === 'icon'
                    ? 'Character icon'
                    : 'Sprite Studio'}
            </h2>
            <span className={styles.charChip}>
              <span>{displayName}</span>
            </span>
          </div>

          <div className={styles.headRight}>
            <span
              className={`${styles.comfyPill} ${
                connected
                  ? styles.comfyOnline
                  : standby
                    ? styles.comfyStandby
                    : !statusLoading
                      ? styles.comfyOffline
                      : ''
              }`}
              role="status"
              title={
                standby
                  ? 'ComfyUI is installed and will start silently on generate (stops after 5 min idle).'
                  : (status?.baseUrl ?? baseUrl)
              }
            >
              <span className={styles.comfyDot} aria-hidden="true" />
              <span>{statusText}</span>
            </span>
            <button
              type="button"
              className={styles.headBtn}
              disabled={statusLoading}
              aria-label="Check connection"
              title="Refresh ComfyUI connection"
              onClick={() => void checkStatus()}
            >
              ↻
            </button>
            <button type="button" className={styles.headBtn} onClick={onOpenSettings}>
              Settings
            </button>
            <button type="button" className={styles.headBtn} onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      }
    >
      {!statusLoading && !connected && !installed && (
        <div className={styles.offlineBanner} role="status">
          <div className={styles.offlineBannerText}>
            <strong>ComfyUI is not installed.</strong>
            <span>Install portable ComfyUI from Settings to generate sprites automatically.</span>
            {(statusError ?? status?.connectionError) && (
              <span className={styles.offlineDetail}>
                ({statusError ?? status?.connectionError})
              </span>
            )}
          </div>
          <button type="button" className={styles.headBtn} onClick={onOpenSettings}>
            Open ComfyUI settings
          </button>
        </div>
      )}

      {view === 'height' ? (
        <div className={styles.heightView}>
          <RenderHeightPanel
            entry={entry}
            value={entry.renderHeight}
            onChange={onChangeRenderHeight}
            onDone={() => setView('studio')}
          />
        </div>
      ) : view === 'icon' ? (
        <CharacterIconEditor
          characterId={entry.id}
          characterName={displayName}
          accentColor={draft.accentColor}
          iconImage={iconImage}
          spriteImage={previewImage}
          onUploadIcon={(event) => onUpload(event, { kind: 'icon' })}
          onCaptureIcon={onSaveIcon}
          onRemoveIcon={onRemoveImage}
          onDone={() => setView('studio')}
        />
      ) : view === 'mask' && previewImage ? (
        <SpriteMaskEditor
          characterId={entry.id}
          draftCharacterId={entry.draftId}
          outfitId={activeOutfitId}
          outfitName={activeOutfit.name}
          targetImage={previewImage}
          targetMood={activePreviewMood}
          outfitImages={activeOutfitImages}
          onSave={(updates) => {
            onSaveEditedSprites(activeOutfitId, updates);
            setView('studio');
          }}
          onCancel={() => setView('studio')}
        />
      ) : (
        <div className={styles.workspace}>
          {/* Left Rail: Single Outfit List + Shared Character Base */}
          <aside className={styles.rail}>
            <div className={styles.railLabel}>Outfits</div>
            <div className={styles.outfitList} role="tablist" aria-label="Outfits">
              {outfits.map((outfit) => {
                const active = outfit.id === activeOutfitId;
                const filled = entry.images.filter(
                  (item) => item.kind === 'mood' && imageOutfitId(item, outfits) === outfit.id,
                ).length;
                const isRunning = spriteJobs.some(
                  (job) => job.outfitId === outfit.id && job.status === 'running',
                );
                const pillClass = isRunning
                  ? styles.countRunning
                  : filled >= 7
                    ? styles.countFull
                    : filled > 0
                      ? styles.countPartial
                      : '';
                return (
                  <button
                    key={outfit.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`${styles.outfitItem} ${active ? styles.outfitItemActive : ''}`}
                    onClick={() => onSelectOutfit(outfit.id)}
                  >
                    <span className={styles.outfitName}>{outfit.name}</span>
                    <span className={`${styles.countPill} ${pillClass}`}>
                      {isRunning ? `${filled}/7 ↻` : `${filled}/7`}
                    </span>
                  </button>
                );
              })}
            </div>
            <button type="button" className={styles.addOutfit} onClick={onAddOutfit}>
              + Add outfit
            </button>
          </aside>

          {/* Center: Inline Outfit Header + Live Preview + 7-Mood Filmstrip */}
          <main className={styles.center}>
            <div className={styles.centerTop}>
              <input
                id={`outfit-name-${entry.key}`}
                className={styles.outfitNameInput}
                type="text"
                aria-label="Outfit name"
                value={activeOutfit.name}
                maxLength={OUTFIT_NAME_MAX}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => onRenameOutfit(activeOutfitId, event.target.value)}
              />
              <div className={styles.centerTools}>
                <button
                  type="button"
                  className={styles.headBtn}
                  onClick={() => setView('icon')}
                >
                  Icon
                </button>
                <button
                  type="button"
                  className={styles.headBtn}
                  onClick={() => setView('height')}
                >
                  Set height
                </button>
                <button
                  type="button"
                  className={`${styles.headBtn} ${styles.headBtnDanger}`}
                  disabled={outfits.length <= 1}
                  title={
                    outfits.length <= 1
                      ? 'A character needs at least one outfit'
                      : `Remove ${activeOutfit.name} and its images`
                  }
                  onClick={() => onRemoveOutfit(activeOutfitId)}
                >
                  Remove outfit
                </button>
              </div>
            </div>

            <div className={styles.previewWrap}>
              <div className={styles.previewFrame}>
                <div className={styles.previewBadgeTop}>
                  <span className={styles.moodPill}>{MOOD_LABELS[activePreviewMood]}</span>
                  <span
                    className={styles.fileChip}
                    title={
                      previewImage?.pending
                        ? previewImage.pending.name
                        : previewImage?.existing?.file
                    }
                  >
                    {previewImage
                      ? previewImage.pending
                        ? `${previewImage.pending.name} · unsaved`
                        : previewImage.existing?.file
                      : activeGenerating
                        ? 'rendering…'
                        : 'empty slot'}
                  </span>
                </div>

                {previewImage ? (
                  previewImage.pending ? (
                    <img
                      className={styles.previewImg}
                      src={previewImage.pending.previewUrl}
                      alt={`${MOOD_LABELS[activePreviewMood]} sprite preview`}
                    />
                  ) : previewImage.existing && entry.id ? (
                    <CharacterImage
                      characterId={entry.id}
                      file={previewImage.existing.file}
                      alt={`${MOOD_LABELS[activePreviewMood]} sprite preview`}
                      className={styles.previewImg}
                    />
                  ) : null
                ) : activeGenerating ? (
                  <>
                    <div className={styles.shimmer} aria-hidden="true" />
                    <div className={styles.emptyStage}>
                      <strong>Rendering {MOOD_LABELS[activePreviewMood]}…</strong>
                      <p>ComfyUI is generating sprites in the background.</p>
                    </div>
                  </>
                ) : (
                  <div className={styles.emptyStage}>
                    <strong>No {MOOD_LABELS[activePreviewMood]} sprite yet</strong>
                    <p>Upload an image directly, or generate all 7 moods from the right panel.</p>
                    <label className={styles.slotActionLabel}>
                      Upload image
                      <input
                        type="file"
                        accept="image/*"
                        className={styles.fileInput}
                        onChange={(event) =>
                          onUpload(event, {
                            kind: 'mood',
                            mood: activePreviewMood,
                            outfitId: activeOutfitId,
                          })
                        }
                      />
                    </label>
                  </div>
                )}

                {previewImage && (
                  <div className={styles.previewActions}>
                    <button
                      type="button"
                      className={styles.slotActionLabel}
                      onClick={() => setView('mask')}
                    >
                      Touch up
                    </button>
                    <label className={styles.slotActionLabel}>
                      Replace
                      <input
                        type="file"
                        accept="image/*"
                        className={styles.fileInput}
                        onChange={(event) =>
                          onUpload(event, {
                            kind: 'mood',
                            mood: activePreviewMood,
                            outfitId: activeOutfitId,
                          })
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className={styles.slotActionBtn}
                      onClick={() => onRemoveImage(previewImage.key)}
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className={styles.filmstrip} aria-label="Mood sprites">
              {MOOD_IDS.map((mood) => {
                const image = activeOutfitImages.find((item) => item.mood === mood);
                const isSelected = previewMood === mood;
                return (
                  <div
                    key={mood}
                    className={`${styles.slotCard} ${isSelected ? styles.slotCardActive : ''}`}
                    data-slot={
                      activeOutfitId === DEFAULT_OUTFIT_ID
                        ? `mood:${mood}`
                        : `mood:${activeOutfitId}:${mood}`
                    }
                    data-outfit={activeOutfitId}
                    onMouseEnter={() => {
                      if (image) setPreviewMood(mood);
                    }}
                  >
                    <div
                      className={styles.slotThumb}
                      onClick={() => setPreviewMood(mood)}
                      title={MOOD_LABELS[mood]}
                    >
                      {activeGenerating && !image && (
                        <div className={styles.shimmer} aria-hidden="true" />
                      )}
                      {image ? (
                        image.pending ? (
                          <img src={image.pending.previewUrl} alt="" />
                        ) : image.existing && entry.id ? (
                          <CharacterImage
                            characterId={entry.id}
                            file={image.existing.file}
                            alt={`${MOOD_LABELS[mood]} sprite`}
                          />
                        ) : null
                      ) : (
                        <span className={styles.slotEmpty} aria-hidden="true">
                          {activeGenerating ? '…' : '—'}
                        </span>
                      )}
                    </div>

                    <div className={styles.slotCodeRow}>
                      <span>{MOOD_SHORT[mood]}</span>
                      <span
                        className={`${styles.slotDot} ${
                          image ? styles.slotDotOk : activeGenerating ? styles.slotDotRun : ''
                        }`}
                        aria-hidden="true"
                      />
                    </div>

                    <div className={styles.slotFooter}>
                      <label
                        className={styles.slotMiniBtn}
                        title={`Choose the ${MOOD_LABELS[mood]} mood image`}
                      >
                        {image ? 'Replace' : 'Add'}
                        <input
                          type="file"
                          accept="image/*"
                          className={styles.fileInput}
                          aria-label={`${MOOD_LABELS[mood]} mood image`}
                          onChange={(event) =>
                            onUpload(event, { kind: 'mood', mood, outfitId: activeOutfitId })
                          }
                        />
                      </label>
                      {image && (
                        <button
                          type="button"
                          className={styles.slotMiniBtn}
                          aria-label={`Remove ${MOOD_LABELS[mood]} mood image`}
                          title={`Remove ${MOOD_LABELS[mood]} mood image`}
                          onClick={() => onRemoveImage(image.key)}
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </main>

          {/* Right Drawer: 3-Step Generator */}
          <aside className={styles.drawerHost}>
            <ComfyGeneratePanel
              bible={draft}
              characterId={entry.draftId.trim() || entry.id || 'character'}
              appearanceTags={entry.appearanceTags}
              onChangeAppearanceTags={onChangeAppearanceTags}
              spriteSeed={entry.spriteSeed}
              onChangeSpriteSeed={onChangeSpriteSeed}
              spritePoseId={entry.spritePoseId}
              onChangeSpritePoseId={onChangeSpritePoseId}
              outfits={outfits}
              activeOutfitId={activeOutfitId}
              activeOutfitFilledCount={activeOutfitImages.length}
              onChangeOutfitDescription={onChangeOutfitDescription}
              onChangeOutfitTags={onChangeOutfitTags}
              spriteJobs={spriteJobs}
              onStartSpriteGeneration={onStartSpriteGeneration}
              status={status}
              statusLoading={statusLoading}
            />
          </aside>
        </div>
      )}
    </Modal>
  );
}
