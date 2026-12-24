import { useEffect, useId, useRef, useState } from 'react';
import { requestErrorMessage } from '@/ai/modelRequest';
import {
  APPEARANCE_TAGS_MAX,
  OUTFIT_DESCRIPTION_MAX,
  OUTFIT_TAGS_MAX,
  SPRITE_SEED_MAX,
  type CharacterBible,
  type CharacterOutfit,
} from '@/characters/bible';
import { requestAppearanceTags, requestOutfitTags } from '@/characters/spriteTags';
import { platform } from '@/platform';
import type { ComfyPosePreset, ComfyUiStatus } from '@/imagegen/comfyuiTypes';
import { activeConnection, isConnectionConfigured } from '@/engine/connections';
import { useSettings } from '@/store/settingsStore';
import type { SpriteGenerationJob, SpriteGenerationRequest } from './types';
import styles from './ComfyGeneratePanel.module.css';

interface ComfyGeneratePanelProps {
  bible: CharacterBible;
  characterId: string;
  appearanceTags: string;
  onChangeAppearanceTags: (value: string) => void;
  spriteSeed: number | null;
  onChangeSpriteSeed: (seed: number | null) => void;
  spritePoseId: string | null;
  onChangeSpritePoseId: (poseId: string | null) => void;
  outfits: CharacterOutfit[];
  activeOutfitId: string;
  activeOutfitFilledCount: number;
  onChangeOutfitDescription: (outfitId: string, value: string) => void;
  onChangeOutfitTags: (outfitId: string, value: string) => void;
  spriteJobs: SpriteGenerationJob[];
  onStartSpriteGeneration: (request: SpriteGenerationRequest) => void;
  /** ComfyUI status managed by the parent SpriteStudioModal header. */
  status: ComfyUiStatus | null;
  statusLoading: boolean;
}

type RunningKind = 'appearance' | 'outfit' | null;
type CopyKind = 'appearance' | 'outfit';

function errorText(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

function countTags(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  return trimmed
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean).length;
}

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
 * Sprite Studio right-hand 3-step generator drawer:
 *   1. Character base (shared appearance tags + seed; collapsible once set)
 *   2. Outfit prompt (description -> generated booru tags)
 *   3. Pose & sprites (pose preset + sticky readiness chips & primary CTA)
 */
export function ComfyGeneratePanel({
  bible,
  characterId,
  appearanceTags,
  onChangeAppearanceTags,
  spriteSeed,
  onChangeSpriteSeed,
  spritePoseId,
  onChangeSpritePoseId,
  outfits,
  activeOutfitId,
  activeOutfitFilledCount,
  onChangeOutfitDescription,
  onChangeOutfitTags,
  spriteJobs,
  onStartSpriteGeneration,
  status,
  statusLoading,
}: ComfyGeneratePanelProps) {
  const baseUrl = useSettings((s) => s.settings.comfyui.baseUrl);
  const [llmError, setLlmError] = useState<string | null>(null);
  const [running, setRunning] = useState<RunningKind>(null);
  const [copied, setCopied] = useState<CopyKind | null>(null);
  const [poses, setPoses] = useState<ComfyPosePreset[]>([]);
  const [posesLoading, setPosesLoading] = useState(true);
  const [posesError, setPosesError] = useState<string | null>(null);
  const [selectedPoseId, setSelectedPoseId] = useState('');
  const [generationError, setGenerationError] = useState<string | null>(null);
  const spritePoseIdRef = useRef(spritePoseId);
  const abortRef = useRef<AbortController | null>(null);
  const copiedTimer = useRef<number | null>(null);
  const idPrefix = useId();

  const activeOutfit = outfits.find((outfit) => outfit.id === activeOutfitId) ?? outfits[0] ?? null;
  const activeOutfitName = activeOutfit?.name ?? 'Outfit';
  const activeDescription = activeOutfit?.description ?? '';
  const activeTags = activeOutfit?.tags ?? '';
  const activeJob =
    [...spriteJobs].reverse().find((job) => job.outfitId === activeOutfit?.id) ?? null;
  const generating = activeJob?.status === 'running';
  const firstRunningJob = spriteJobs.find((job) => job.status === 'running') ?? null;
  const isQueued = Boolean(
    generating && activeJob && firstRunningJob && firstRunningJob.id !== activeJob.id,
  );
  const generationNote =
    activeJob?.status === 'done'
      ? `Generated 7 sprites for ${activeJob.outfitName} (seed ${activeJob.seed ?? '—'}).`
      : null;
  const generationErrorMessage = generationError ?? activeJob?.error ?? null;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await platform.comfyui.listPoses();
        if (cancelled) return;
        setPoses(list);
        setPosesError(null);
        setSelectedPoseId((current) => {
          if (current && list.some((pose) => pose.id === current)) return current;
          if (spritePoseIdRef.current && list.some((pose) => pose.id === spritePoseIdRef.current)) {
            return spritePoseIdRef.current;
          }
          return list.find((pose) => pose.id === 'folded_hands')?.id ?? list[0]?.id ?? '';
        });
      } catch (caught) {
        if (!cancelled) setPosesError(errorText(caught));
      } finally {
        if (!cancelled) setPosesLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
    },
    [],
  );

  const startGeneration = (
    kind: Exclude<RunningKind, null>,
    task: (signal: AbortSignal) => Promise<void>,
  ) => {
    if (running) return;
    setLlmError(null);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(kind);
    void (async () => {
      try {
        await task(controller.signal);
      } catch (caught) {
        if (controller.signal.aborted) return;
        setLlmError(
          requestErrorMessage(
            caught,
            kind === 'appearance'
              ? 'Could not generate appearance tags.'
              : 'Could not generate outfit tags.',
          ),
        );
      } finally {
        if (!controller.signal.aborted) setRunning(null);
        if (abortRef.current === controller) abortRef.current = null;
      }
    })();
  };

  const generateAppearance = (): void => {
    if (running) return;
    const settings = useSettings.getState().settings;
    const connection = activeConnection(settings);
    if (!connection || !isConnectionConfigured(connection)) {
      setLlmError('No story engine is connected. Connect a provider in Settings, then try again.');
      return;
    }
    startGeneration('appearance', async (signal) => {
      const tags = await requestAppearanceTags({ connection, settings, signal, bible });
      if (signal.aborted) return;
      onChangeAppearanceTags(tags);
    });
  };

  const generateOutfit = (): void => {
    if (running || !activeOutfit) return;
    const settings = useSettings.getState().settings;
    const connection = activeConnection(settings);
    if (!connection || !isConnectionConfigured(connection)) {
      setLlmError('No story engine is connected. Connect a provider in Settings, then try again.');
      return;
    }
    startGeneration('outfit', async (signal) => {
      const tags = await requestOutfitTags({
        connection,
        settings,
        signal,
        bible,
        appearanceTags,
        outfitName: activeOutfit.name,
        description: activeDescription,
      });
      if (signal.aborted) return;
      onChangeOutfitTags(activeOutfit.id, tags);
    });
  };

  const copy = async (kind: CopyKind): Promise<void> => {
    const text = kind === 'appearance' ? appearanceTags : activeTags;
    if (!text.trim()) return;
    const ok = await writeClipboard(text);
    if (!ok) {
      setLlmError('Could not copy to the clipboard.');
      return;
    }
    setLlmError(null);
    setCopied(kind);
    if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => {
      setCopied(null);
      copiedTimer.current = null;
    }, 1500);
  };

  const connected = Boolean(status?.connected);
  const canAutoStart = !connected && Boolean(status?.installed);
  const comfyReady = connected || canAutoStart;
  const appearanceTagCount = countTags(appearanceTags);
  const outfitTagCount = countTags(activeTags);
  const appearanceOk = appearanceTagCount > 0;
  const outfitOk = outfitTagCount > 0 && Boolean(activeOutfit);
  const poseOk = Boolean(selectedPoseId);
  const allReady = comfyReady && appearanceOk && outfitOk && poseOk && !posesLoading;

  const generateSprites = (): void => {
    if (generating) return;
    setGenerationError(null);
    if (!comfyReady) {
      setGenerationError('ComfyUI is not installed. Install it from Settings → ComfyUI first.');
      return;
    }
    if (!selectedPoseId) {
      setGenerationError('Choose a pose preset. Add poses in Settings → ComfyUI.');
      return;
    }
    if (!appearanceTags.trim()) {
      setGenerationError('Generate or enter appearance tags first.');
      return;
    }
    if (!activeOutfit) {
      setGenerationError('Add an outfit first.');
      return;
    }
    if (!activeTags.trim()) {
      setGenerationError('Generate or enter outfit tags for this outfit first.');
      return;
    }
    onStartSpriteGeneration({
      baseUrl,
      characterId,
      appearanceTags: appearanceTags.trim(),
      outfitId: activeOutfit.id,
      outfitName: activeOutfit.name,
      outfitTags: activeTags.trim(),
      poseId: selectedPoseId,
      seed: spriteSeed,
    });
  };

  const appearanceId = `${idPrefix}-appearance`;
  const descriptionId = `${idPrefix}-outfit-description`;
  const outfitTagsId = `${idPrefix}-outfit-tags`;
  const poseId = `${idPrefix}-pose`;
  const seedId = `${idPrefix}-seed`;

  const activeJobLabel = canAutoStart
    ? 'Loading ComfyUI…'
    : isQueued
      ? 'In queue…'
      : 'Generating…';

  const ctaLabel = generating
    ? activeJobLabel
    : statusLoading
      ? 'Checking ComfyUI…'
      : !comfyReady
        ? 'Install ComfyUI first'
        : !appearanceOk
          ? 'Add appearance tags first'
          : !outfitOk
            ? 'Add outfit tags first'
            : !poseOk
              ? 'Choose a pose first'
              : canAutoStart
                ? 'Start ComfyUI & generate'
                : activeOutfitFilledCount >= 7
                  ? 'Regenerate 7 sprites'
                  : 'Generate sprites';

  return (
    <div className={styles.drawer}>
      <div className={styles.drawerHead}>
        <h3 className={styles.drawerTitle}>Generate</h3>
      </div>

      <div className={styles.drawerBody}>
        {llmError && (
          <p className={styles.error} role="alert">
            {llmError}
          </p>
        )}

        {/* Step 1: Shared Character Base */}
        <section
          className={`${styles.stepCard} ${appearanceOk ? styles.stepCardDone : styles.stepCardActive}`}
        >
          <div className={styles.stepHead}>
            <div className={styles.stepKicker}>
              <span className={styles.stepNum}>{appearanceOk ? '✓' : '1'}</span>
              <span>Character base</span>
            </div>
          </div>

          <div className={styles.stepFields}>
            <div className={styles.field}>
              <div className={styles.fieldLabelRow}>
                <label className={styles.fieldLabel} htmlFor={appearanceId}>
                  Appearance tags
                </label>
                <button
                  type="button"
                  className={styles.miniBtn}
                  aria-label="Copy appearance tags"
                  disabled={!appearanceTags.trim()}
                  onClick={() => void copy('appearance')}
                >
                  {copied === 'appearance' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <textarea
                id={appearanceId}
                className={`${styles.textarea} ${styles.tagsArea}`}
                aria-label="Appearance tags"
                rows={2}
                maxLength={APPEARANCE_TAGS_MAX}
                spellCheck={false}
                value={appearanceTags}
                placeholder="e.g. light_pink_hair, light_blue_eyes, long_hair"
                onChange={(event) => onChangeAppearanceTags(event.target.value)}
              />
            </div>

            <div className={styles.actions}>
              <button
                type="button"
                className={`${styles.btnOutline} ${styles.btnOutlineGrow}`}
                disabled={running !== null}
                onClick={generateAppearance}
              >
                {running === 'appearance' ? 'Generating…' : 'Generate appearance tags'}
              </button>
            </div>

            <div className={styles.seedRow}>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor={seedId}>
                  Character seed
                </label>
                <input
                  id={seedId}
                  className={styles.input}
                  type="number"
                  min={0}
                  max={SPRITE_SEED_MAX}
                  step={1}
                  aria-label="Character seed"
                  value={spriteSeed === null ? '' : String(spriteSeed)}
                  placeholder="Random on first generation"
                  disabled={generating}
                  onChange={(event) => {
                    const raw = event.target.value.trim();
                    if (raw === '') {
                      onChangeSpriteSeed(null);
                      return;
                    }
                    const next = Number(raw);
                    if (Number.isInteger(next) && next >= 0 && next <= SPRITE_SEED_MAX) {
                      onChangeSpriteSeed(next);
                    }
                  }}
                />
              </div>
              <button
                type="button"
                className={styles.btnOutline}
                disabled={generating}
                onClick={() => onChangeSpriteSeed(Math.floor(Math.random() * SPRITE_SEED_MAX) + 1)}
              >
                Randomize
              </button>
            </div>
          </div>
        </section>

        {/* Step 2: Outfit Prompt */}
        <section
          className={`${styles.stepCard} ${outfitOk ? styles.stepCardDone : styles.stepCardActive}`}
        >
          <div className={styles.stepHead}>
            <div className={styles.stepKicker}>
              <span className={styles.stepNum}>{outfitOk ? '✓' : '2'}</span>
              <span>Outfit prompt</span>
            </div>
            <span className={styles.metaText}>{activeOutfitName}</span>
          </div>

          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor={descriptionId}>
              Outfit description
            </label>
            <textarea
              id={descriptionId}
              className={styles.textarea}
              aria-label="Outfit description"
              rows={2}
              maxLength={OUTFIT_DESCRIPTION_MAX}
              spellCheck={false}
              value={activeDescription}
              placeholder={`Describe ${activeOutfitName} — colors, garments, accessories, vibe…`}
              onChange={(event) => {
                if (activeOutfit) onChangeOutfitDescription(activeOutfit.id, event.target.value);
              }}
            />
          </div>

          <div className={styles.actions}>
            <button
              type="button"
              className={`${styles.btnOutline} ${styles.btnOutlineGrow}`}
              disabled={running !== null || !activeOutfit}
              onClick={generateOutfit}
            >
              {running === 'outfit' ? 'Generating…' : 'Generate outfit tags'}
            </button>
          </div>

          <div className={styles.field}>
            <div className={styles.fieldLabelRow}>
              <label className={styles.fieldLabel} htmlFor={outfitTagsId}>
                Outfit tags
              </label>
              <div className={styles.actions}>
                <span className={styles.metaText}>
                  {outfitTagCount} {outfitTagCount === 1 ? 'tag' : 'tags'}
                </span>
                <button
                  type="button"
                  className={styles.miniBtn}
                  aria-label="Copy outfit tags"
                  disabled={!activeTags.trim()}
                  onClick={() => void copy('outfit')}
                >
                  {copied === 'outfit' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
            <textarea
              id={outfitTagsId}
              className={`${styles.textarea} ${styles.tagsArea}`}
              aria-label="Outfit tags"
              rows={2}
              maxLength={OUTFIT_TAGS_MAX}
              spellCheck={false}
              value={activeTags}
              placeholder="Generated outfit tags appear here."
              onChange={(event) => {
                if (activeOutfit) onChangeOutfitTags(activeOutfit.id, event.target.value);
              }}
            />
          </div>
        </section>

        {/* Step 3: Pose & Generation */}
        <section className={`${styles.stepCard} ${styles.stepCardActive}`}>
          <div className={styles.stepHead}>
            <div className={styles.stepKicker}>
              <span className={styles.stepNum}>3</span>
              <span>Pose &amp; sprites</span>
            </div>
          </div>

          {posesError && (
            <p className={styles.error} role="alert">
              {posesError}
            </p>
          )}
          {posesLoading ? (
            <p className={styles.muted}>Loading pose presets…</p>
          ) : poses.length === 0 ? (
            <p className={styles.muted}>
              No pose presets configured. Add pose tags and skeleton images in Settings → ComfyUI.
            </p>
          ) : (
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={poseId}>
                Pose preset
              </label>
              <select
                id={poseId}
                className={styles.select}
                aria-label="Pose preset"
                value={selectedPoseId}
                onChange={(event) => {
                  setSelectedPoseId(event.target.value);
                  onChangeSpritePoseId(event.target.value || null);
                  setGenerationError(null);
                }}
              >
                {poses.map((pose) => (
                  <option key={pose.id} value={pose.id}>
                    {pose.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </section>

        {generationErrorMessage && (
          <p className={styles.error} role="alert">
            {generationErrorMessage}
          </p>
        )}
        {generationNote && (
          <p className={styles.note} role="status">
            {generationNote}
          </p>
        )}
      </div>

      {/* Sticky Footer: Readiness + Primary CTA */}
      <div className={styles.drawerFoot}>
        <div className={styles.readiness} aria-label="Generation readiness">
          <span
            className={`${styles.checkChip} ${
              connected
                ? styles.checkOk
                : canAutoStart
                  ? styles.checkStandby
                  : styles.checkMissing
            }`}
          >
            {connected ? '✓ ComfyUI' : canAutoStart ? '● Auto-start' : '✕ ComfyUI'}
          </span>
          <span
            className={`${styles.checkChip} ${appearanceOk ? styles.checkOk : styles.checkMissing}`}
          >
            {appearanceOk ? '✓' : '✕'} Appearance
          </span>
          <span className={`${styles.checkChip} ${outfitOk ? styles.checkOk : styles.checkMissing}`}>
            {outfitOk ? '✓' : '✕'} Outfit tags
          </span>
          <span className={`${styles.checkChip} ${poseOk ? styles.checkOk : styles.checkMissing}`}>
            {poseOk ? '✓' : '✕'} Pose
          </span>
        </div>

        {generating && (
          <div className={styles.progressWrap} role="status">
            <div className={styles.progressLabel}>
              <span>{activeJobLabel}</span>
              <span>{activeOutfitName}</span>
            </div>
            <div className={styles.slashTrack} aria-hidden="true">
              <span className={`${styles.slashLine} ${styles.slashLine1}`} />
              <span className={`${styles.slashLine} ${styles.slashLine2}`} />
              <span className={`${styles.slashLine} ${styles.slashLine3}`} />
            </div>
          </div>
        )}

        <button
          type="button"
          className={styles.btnPrimary}
          disabled={generating || running !== null || !allReady}
          onClick={generateSprites}
        >
          {ctaLabel}
        </button>
      </div>
    </div>
  );
}
