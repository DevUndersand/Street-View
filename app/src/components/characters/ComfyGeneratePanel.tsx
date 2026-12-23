import { useCallback, useEffect, useId, useRef, useState } from 'react';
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
  onSelectOutfit: (outfitId: string) => void;
  onChangeOutfitDescription: (outfitId: string, value: string) => void;
  onChangeOutfitTags: (outfitId: string, value: string) => void;
  spriteJobs: SpriteGenerationJob[];
  onStartSpriteGeneration: (request: SpriteGenerationRequest) => void;
  onOpenSettings: () => void;
}

type RunningKind = 'appearance' | 'outfit' | null;
type CopyKind = 'appearance' | 'outfit';

function errorText(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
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
 * Sprite Studio → Generate tab: generates and saves reusable appearance tags,
 * and per-outfit tags from a player description. It also shows the local
 * ComfyUI connection status for the workflow generation step.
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
  onSelectOutfit,
  onChangeOutfitDescription,
  onChangeOutfitTags,
  spriteJobs,
  onStartSpriteGeneration,
  onOpenSettings,
}: ComfyGeneratePanelProps) {
  const baseUrl = useSettings((s) => s.settings.comfyui.baseUrl);
  const [status, setStatus] = useState<ComfyUiStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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
  const generationNote =
    activeJob?.status === 'done'
      ? `Generated 7 sprites for ${activeJob.outfitName} (seed ${activeJob.seed ?? '—'}).`
      : null;
  const generationErrorMessage = generationError ?? activeJob?.error ?? null;

  const check = useCallback(async () => {
    setLoading(true);
    try {
      const next = await platform.comfyui.status(baseUrl);
      setStatus(next);
      setError(null);
    } catch (caught) {
      setError(errorText(caught));
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, [baseUrl]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      try {
        const next = await platform.comfyui.status(baseUrl);
        if (!cancelled) {
          setStatus(next);
          setError(null);
        }
      } catch (caught) {
        if (!cancelled) {
          setError(errorText(caught));
          setStatus(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [baseUrl]);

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

  const generateSprites = (): void => {
    if (generating) return;
    setGenerationError(null);
    if (!connected) {
      setGenerationError('ComfyUI is not connected. Launch it from Settings → ComfyUI first.');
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

  const connected = Boolean(status?.connected);
  const appearanceId = `${idPrefix}-appearance`;
  const descriptionId = `${idPrefix}-outfit-description`;
  const outfitTagsId = `${idPrefix}-outfit-tags`;

  return (
    <div className={styles.wrap}>
      <div className={styles.card}>
        <div className={styles.head}>
          <div>
            <span className={styles.kicker}>COMFYUI // LOCAL WORKER</span>
            <h3 className={styles.title}>Generate sprites</h3>
          </div>
          <span
            className={`${styles.status} ${connected ? styles.statusOk : styles.statusOff}`}
            role="status"
          >
            {loading ? 'Checking…' : connected ? 'Connected' : 'Not connected'}
          </span>
        </div>

        <p className={styles.copy}>
          Build the appearance and outfit tag prompts for {bible.name.trim() || 'this character'},
          then generate sprites with a local ComfyUI workflow. Set up and connect ComfyUI in{' '}
          <strong>Settings → ComfyUI</strong>.
        </p>

        <div className={styles.connectionRow}>
          <code>{status?.baseUrl ?? baseUrl}</code>
          {connected && status?.serverVersion && <span>ComfyUI {status.serverVersion}</span>}
          {connected && status?.installed && <span>Installed in {status.installDir}</span>}
        </div>

        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {!loading && !connected && !error && status?.connectionError && (
          <p className={styles.muted}>Last check: {status.connectionError}</p>
        )}

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btnOutline}
            disabled={loading}
            onClick={() => void check()}
          >
            {loading ? 'Checking…' : 'Check connection'}
          </button>
          <button type="button" className={styles.btnPrimary} onClick={onOpenSettings}>
            Open ComfyUI settings
          </button>
        </div>

        {connected ? (
          <div className={styles.ready} role="status">
            <strong>ComfyUI is connected.</strong>
            <span>
              {status?.installTask && !status.installed
                ? 'Finish the ComfyUI installation in Settings.'
                : 'Use the tags below to prepare this character for sprite generation.'}
            </span>
          </div>
        ) : (
          <div className={styles.notice}>
            <strong>ComfyUI is not connected.</strong>
            <span>
              {status?.installed
                ? 'Launch ComfyUI from Settings → ComfyUI, then check the connection again.'
                : 'Download and install portable ComfyUI from Settings → ComfyUI first.'}
            </span>
          </div>
        )}
      </div>

      {llmError && (
        <p className={styles.error} role="alert">
          {llmError}
        </p>
      )}

      <div className={styles.section}>
        <div className={styles.sectionHead}>
          <div>
            <h4 className={styles.sectionTitle}>Appearance tags</h4>
            <p className={styles.copy}>
              Consistent physical tags used for every outfit and sprite. Saved with the character.
            </p>
          </div>
          <button
            type="button"
            className={styles.copyBtn}
            aria-label="Copy appearance tags"
            disabled={!appearanceTags.trim()}
            onClick={() => void copy('appearance')}
          >
            {copied === 'appearance' ? 'Copied' : 'Copy'}
          </button>
        </div>
        <label className={styles.field} htmlFor={appearanceId}>
          <span className={styles.fieldLabel}>Tags</span>
          <textarea
            id={appearanceId}
            className={styles.textarea}
            aria-label="Appearance tags"
            rows={3}
            maxLength={APPEARANCE_TAGS_MAX}
            spellCheck={false}
            value={appearanceTags}
            placeholder="e.g. light_pink_hair, light_blue_eyes, long_hair, eyelashes"
            onChange={(event) => onChangeAppearanceTags(event.target.value)}
          />
        </label>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btnOutline}
            disabled={running !== null}
            onClick={generateAppearance}
          >
            {running === 'appearance' ? 'Generating…' : 'Generate appearance tags'}
          </button>
        </div>
      </div>

      <div className={styles.section}>
        <div className={styles.sectionHead}>
          <div>
            <h4 className={styles.sectionTitle}>Outfit tags</h4>
            <p className={styles.copy}>
              Describe the outfit for the LLM, then generate its booru-style tags. The description
              and tags are saved with this outfit.
            </p>
          </div>
        </div>

        <div className={styles.outfitTabs} role="tablist" aria-label="Outfits">
          {outfits.map((outfit) => {
            const active = outfit.id === activeOutfit?.id;
            return (
              <button
                key={outfit.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`${styles.outfitTab} ${active ? styles.outfitTabActive : ''}`}
                onClick={() => onSelectOutfit(outfit.id)}
              >
                {outfit.name}
              </button>
            );
          })}
        </div>

        <label className={styles.field} htmlFor={descriptionId}>
          <span className={styles.fieldLabel}>Outfit description</span>
          <textarea
            id={descriptionId}
            className={styles.textarea}
            aria-label="Outfit description"
            rows={3}
            maxLength={OUTFIT_DESCRIPTION_MAX}
            spellCheck={false}
            value={activeDescription}
            placeholder={`Describe ${activeOutfitName} — colors, garments, materials, accessories, vibe…`}
            onChange={(event) => {
              if (activeOutfit) onChangeOutfitDescription(activeOutfit.id, event.target.value);
            }}
          />
        </label>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btnOutline}
            disabled={running !== null || !activeOutfit}
            onClick={generateOutfit}
          >
            {running === 'outfit' ? 'Generating…' : 'Generate outfit tags'}
          </button>
        </div>

        <div className={styles.sectionHead}>
          <label className={styles.fieldLabel} htmlFor={outfitTagsId}>
            {activeOutfitName} tags
          </label>
          <button
            type="button"
            className={styles.copyBtn}
            aria-label="Copy outfit tags"
            disabled={!activeTags.trim()}
            onClick={() => void copy('outfit')}
          >
            {copied === 'outfit' ? 'Copied' : 'Copy'}
          </button>
        </div>
        <textarea
          id={outfitTagsId}
          className={styles.textarea}
          aria-label="Outfit tags"
          rows={3}
          maxLength={OUTFIT_TAGS_MAX}
          spellCheck={false}
          value={activeTags}
          placeholder="Generated outfit tags appear here."
          onChange={(event) => {
            if (activeOutfit) onChangeOutfitTags(activeOutfit.id, event.target.value);
          }}
        />
      </div>

      <div className={styles.section}>
        <div className={styles.sectionHead}>
          <div>
            <h4 className={styles.sectionTitle}>Sprite generation</h4>
            <p className={styles.copy}>
              Pick a pose preset, then send the appearance tags, {activeOutfitName} tags, pose tags,
              and skeleton image to ComfyUI. All seven mood sprites are added to this outfit&apos;s
              slots.
            </p>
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
          <label className={styles.field} htmlFor={`${idPrefix}-pose`}>
            <span className={styles.fieldLabel}>Pose preset</span>
            <select
              id={`${idPrefix}-pose`}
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
                  {pose.name} — {pose.tag}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className={styles.seedRow}>
          <label className={styles.field} htmlFor={`${idPrefix}-seed`}>
            <span className={styles.fieldLabel}>Character seed</span>
            <input
              id={`${idPrefix}-seed`}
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
          </label>
          <button
            type="button"
            className={styles.btnOutline}
            disabled={generating}
            onClick={() => onChangeSpriteSeed(Math.floor(Math.random() * SPRITE_SEED_MAX) + 1)}
          >
            Randomize
          </button>
        </div>
        <p className={styles.muted}>
          Saved on this character and reused across every outfit for consistent sprites.
        </p>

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

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={generating || running !== null || posesLoading}
            onClick={generateSprites}
          >
            {generating ? 'Generating sprites…' : 'Generate sprites'}
          </button>
          {generating && (
            <span className={styles.muted}>
              Running in the background — you can close Sprite Studio and edit other characters
              while ComfyUI renders the base frame and seven expressions.
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
