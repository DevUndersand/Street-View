import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import { requestErrorMessage } from '@/ai/modelRequest';
import { resolveOutfitId } from '@/characters/bible';
import { castOutfitId, withCastOutfit } from '@/characters/outfitState';
import { useCastOutfits } from '@/components/characters/useCharacterOutfits';
import { activeConnection, isConnectionConfigured } from '@/engine/connections';
import { resolveCityTag } from '@/city/cityTag';
import { displayCastName } from '@/wizard/setup';
import type { GameSave } from '@/repositories/saveRepo';
import type { ActiveScene } from '@/scene/activeScene';
import { resolveBeatNewLocation } from '@/scene/beatResolution';
import { requestNextBeat } from '@/scene/nextBeat';
import type { SceneStartResponse } from '@/scene/startSceneResponse';
import type { SnapshotPlace } from '@/wizard/setup';
import { useSettings } from '@/store/settingsStore';
import { normalizeHex } from '@/ui/theme';
import { formatLongDateNoYear, formatSlot, runDate } from '@/components/home/hubFormat';
import styles from './SceneDock.module.css';

interface SceneDockProps {
  scene: ActiveScene;
  save: GameSave;
  cityName: string;
  messageIndex: number;
  onAdvanceMessage: () => void;
  onRetreatMessage: () => void;
  onNextBeat: (
    action: string,
    response: SceneStartResponse,
    options?: { addedPlace?: SnapshotPlace | null; cityName?: string },
  ) => void;
  onSave?: (next: GameSave) => Promise<void>;
  onEndScene: () => void;
  /** True while the end-of-scene summary request is running. */
  ending?: boolean;
  /** Incremented when the player clicks the scene backdrop to advance. */
  advanceSignal?: number;
}

const FALLBACK_ACCENT = '#38bdf8';

function accentStyle(color: string): CSSProperties {
  const hex = normalizeHex(color) ?? FALLBACK_ACCENT;
  return { color: hex, borderColor: hex };
}

function speakerColor(scene: ActiveScene, speaker: string): string {
  if (speaker === 'protagonist') return scene.protagonist.accentColor;
  const cast = scene.presentCast.find((member) => member.id === speaker);
  return cast?.accentColor ?? FALLBACK_ACCENT;
}

function rawSceneCastId(id: string): string {
  return id.startsWith('cast:') ? id.slice('cast:'.length) : id;
}

/**
 * Bottom dock for an active scene page: shows one script message at a time
 * (click / Enter / Space advances; mouse wheel up goes back, down goes
 * forward), suggested choices, free-text composer and End scene. Submitting an
 * action sends the next-beat request (with the scene so far) and appends the
 * returned messages/choices to the scene.
 */
export function SceneDock({
  scene,
  save,
  cityName,
  messageIndex,
  onAdvanceMessage,
  onRetreatMessage,
  onNextBeat,
  onSave,
  onEndScene,
  ending = false,
  advanceSignal = 0,
}: SceneDockProps) {
  const [text, setText] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [wardrobeOpen, setWardrobeOpen] = useState(false);
  const [wardrobeBusyId, setWardrobeBusyId] = useState<string | null>(null);
  const [wardrobeError, setWardrobeError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dockRef = useRef<HTMLElement>(null);
  const scriptRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const busy = pending || ending;
  const safeIndex = Math.min(Math.max(0, messageIndex), Math.max(0, scene.messages.length - 1));
  const currentMessage = scene.messages[safeIndex] ?? null;
  const isComplete = safeIndex >= scene.messages.length - 1;
  const canContinue = !isComplete;
  const canGoBack = safeIndex > 0;
  const dateLabel = formatLongDateNoYear(runDate(save.snapshot.startDate, save.clock.day));
  const slotLabel = formatSlot(scene.timeOfDay);
  const protagonistName = resolveCityTag(scene.protagonist.name.trim() || 'You', cityName);
  const outfitsById = useCastOutfits(scene.presentCast.map((member) => rawSceneCastId(member.id)));
  const switchableCast = scene.presentCast.filter(
    (member) => (outfitsById[rawSceneCastId(member.id)]?.length ?? 0) > 1,
  );

  const chooseOutfit = async (characterId: string, outfitId: string): Promise<void> => {
    if (!onSave || wardrobeBusyId) return;
    const next = withCastOutfit(save, characterId, outfitId);
    if (next === save) return;
    setWardrobeBusyId(characterId);
    setWardrobeError(null);
    try {
      await onSave(next);
    } catch {
      setWardrobeError('Could not save the outfit change.');
    } finally {
      setWardrobeBusyId(null);
    }
  };

  useEffect(() => {
    const node = scriptRef.current;
    if (node) node.scrollTop = 0;
  }, [safeIndex]);

  // Default to generous script text, shrinking only as much as needed so the
  // current message fits inside the script box without overflowing.
  useLayoutEffect(() => {
    const node = scriptRef.current;
    if (!node) return;
    const applyScale = (scale: number): void => {
      const setSize = (name: string, base: number, floor: number): void => {
        node.style.setProperty(name, `${Math.max(floor, base * scale).toFixed(2)}px`);
      };
      setSize('--script-narrator-size', 19, 11.5);
      setSize('--script-spoken-size', 21, 12.5);
      setSize('--script-speaker-size', 15, 10);
      setSize('--script-speaker-sub-size', 12, 9);
    };
    const fitText = (): void => {
      applyScale(1);
      let scale = 1;
      for (let attempt = 0; attempt < 12; attempt += 1) {
        if (node.clientHeight <= 0 || node.scrollHeight <= node.clientHeight + 1) break;
        if (scale <= 0.55) break;
        const ratio = node.clientHeight / node.scrollHeight;
        scale = Math.max(0.55, Math.min(scale - 0.03, scale * Math.min(0.98, ratio)));
        applyScale(scale);
      }
    };
    fitText();
    window.addEventListener('resize', fitText);
    return () => window.removeEventListener('resize', fitText);
  }, [safeIndex, currentMessage?.message, currentMessage?.speaker, cityName]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  // Mouse wheel navigation: scroll up = previous message, scroll down = next message.
  useEffect(() => {
    const node = dockRef.current;
    if (!node) return;
    const handleWheel = (event: WheelEvent): void => {
      if (busy || event.ctrlKey || event.deltaY === 0) return;
      const scrollingUp = event.deltaY < 0;
      if (scrollingUp && !canGoBack) return;
      if (!scrollingUp && !canContinue) return;
      const script = scriptRef.current;
      if (script && event.target instanceof Node && script.contains(event.target)) {
        // Let a long message scroll normally before using the wheel for navigation.
        if (script.scrollHeight > script.clientHeight) {
          const atTop = script.scrollTop <= 0;
          const atBottom = script.scrollTop + script.clientHeight >= script.scrollHeight - 1;
          if ((scrollingUp && !atTop) || (!scrollingUp && !atBottom)) return;
        }
      }
      event.preventDefault();
      setHint(null);
      if (scrollingUp) onRetreatMessage();
      else onAdvanceMessage();
    };
    node.addEventListener('wheel', handleWheel, { passive: false });
    return () => node.removeEventListener('wheel', handleWheel);
  });

  const advance = (): void => {
    if (busy || !canContinue) return;
    setHint(null);
    onAdvanceMessage();
  };

  // Clicking the scene backdrop advances the script, mirroring the script box.
  const lastAdvanceSignal = useRef(advanceSignal);
  useEffect(() => {
    if (advanceSignal === lastAdvanceSignal.current) return;
    lastAdvanceSignal.current = advanceSignal;
    if (busy || !canContinue) return;
    setHint(null);
    onAdvanceMessage();
  }, [advanceSignal, busy, canContinue, onAdvanceMessage]);

  const submitAction = (rawAction: string): void => {
    if (busy) return;
    const action = rawAction.trim();
    if (!action) {
      setHint('Type what you want to do.');
      return;
    }
    const settings = useSettings.getState().settings;
    const connection = activeConnection(settings);
    if (!connection || !isConnectionConfigured(connection)) {
      setActionError(
        'No story engine is connected. Connect a provider in Settings, then try again.',
      );
      setHint(null);
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPending(true);
    setActionError(null);
    setHint(null);
    void (async () => {
      try {
        const result = await requestNextBeat({
          connection,
          settings,
          signal: controller.signal,
          scene,
          action,
          cityName,
          suggestedReplies: settings.suggestedReplies,
          nsfw: settings.nsfw,
        });
        if (controller.signal.aborted) return;
        const resolved = await resolveBeatNewLocation({
          beat: result.response,
          save,
          connection,
          settings,
          signal: controller.signal,
          roleplayPrompt: action,
          characterIds: scene.presentCast.map((cast) => cast.id),
          presentCast: scene.presentCast,
          cityName,
        });
        if (controller.signal.aborted) return;
        if (resolved.addedPlace) {
          if (!onSave) throw new Error('Could not save the new place to the city.');
          try {
            await onSave(resolved.save);
          } catch {
            throw new Error('Could not save the new place to the city.');
          }
          if (controller.signal.aborted) return;
        }
        setText('');
        onNextBeat(action, resolved.response, {
          addedPlace: resolved.addedPlace,
          cityName,
        });
      } catch (caught) {
        if (controller.signal.aborted) return;
        setActionError(requestErrorMessage(caught, 'Could not write the next beat.'));
      } finally {
        if (!controller.signal.aborted) setPending(false);
      }
    })();
  };

  useEffect(() => {
    const handleKey = (event: KeyboardEvent): void => {
      if (busy) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const index = Number(event.key) - 1;
      if (index < 0 || index >= scene.choices.length) return;
      event.preventDefault();
      submitAction(scene.choices[index]!);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    submitAction(text);
  };

  return (
    <section ref={dockRef} className={styles.sceneDock} aria-label="Scene panel" aria-busy={busy}>
      <div className={styles.sceneHead}>
        <div className={styles.stepNav}>
          <span className={styles.beatCounter}>
            {String(safeIndex + 1).padStart(2, '0')} /{' '}
            {String(Math.max(1, scene.messages.length)).padStart(2, '0')}
          </span>
          <button
            type="button"
            className={styles.stepBtn}
            aria-label="Previous line"
            disabled={busy || !canGoBack}
            onClick={() => {
              setHint(null);
              onRetreatMessage();
            }}
          >
            <span aria-hidden="true">‹</span>
          </button>
          <button
            type="button"
            className={styles.stepBtn}
            aria-label="Next line"
            disabled={busy || !canContinue}
            onClick={advance}
          >
            <span aria-hidden="true">›</span>
          </button>
        </div>
        <div className={styles.sceneHeadRight}>
          {switchableCast.length > 0 && (
            <button
              type="button"
              className={`${styles.wardrobeBtn} ${wardrobeOpen ? styles.wardrobeBtnOpen : ''}`}
              aria-expanded={wardrobeOpen}
              onClick={() => {
                setWardrobeOpen((open) => !open);
                setWardrobeError(null);
              }}
            >
              Wardrobe
            </button>
          )}
          <span className={styles.sceneTime}>
            {dateLabel} · {slotLabel}
          </span>
        </div>
      </div>

      {wardrobeOpen && switchableCast.length > 0 && (
        <div className={styles.wardrobePanel} role="group" aria-label="Scene wardrobe">
          {switchableCast.map((member) => {
            const characterId = rawSceneCastId(member.id);
            const outfits = outfitsById[characterId] ?? [];
            const selected = resolveOutfitId(outfits, castOutfitId(save, characterId));
            const name = resolveCityTag(member.name, cityName);
            return (
              <div key={characterId} className={styles.wardrobeRow} data-character={characterId}>
                <span className={styles.wardrobeName}>{name}</span>
                <div className={styles.wardrobeOutfits}>
                  {outfits.map((outfit) => {
                    const active = outfit.id === selected;
                    return (
                      <button
                        key={outfit.id}
                        type="button"
                        className={`${styles.wardrobeOutfit} ${
                          active ? styles.wardrobeOutfitActive : ''
                        }`}
                        aria-pressed={active}
                        disabled={!onSave || wardrobeBusyId === characterId}
                        onClick={() => void chooseOutfit(characterId, outfit.id)}
                      >
                        {outfit.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {wardrobeError && (
            <p className={styles.wardrobeError} role="alert">
              {wardrobeError}
            </p>
          )}
        </div>
      )}

      <div
        className={`${styles.script} ${canContinue ? styles.scriptClickable : ''}`}
        ref={scriptRef}
        role="button"
        tabIndex={canContinue ? 0 : -1}
        aria-disabled={!canContinue || undefined}
        aria-label={`Scene script (${safeIndex + 1} of ${scene.messages.length})${
          canContinue ? ' — click to continue' : ''
        }`}
        onClick={advance}
        onKeyDown={(event) => {
          if ((event.key === 'Enter' || event.key === ' ') && canContinue) {
            event.preventDefault();
            advance();
          }
        }}
      >
        {currentMessage?.speaker === 'narrator' && (
          <p className={styles.narratorLine} data-speaker="narrator">
            {resolveCityTag(currentMessage.message, cityName)}
          </p>
        )}
        {currentMessage?.speaker === 'protagonist' && (
          <div className={styles.spokenBlock} data-speaker="protagonist">
            <div className={styles.speakerRow}>
              <span
                className={styles.speakerName}
                style={accentStyle(scene.protagonist.accentColor)}
              >
                You
              </span>
              {protagonistName !== 'You' && protagonistName !== 'unnamed' && (
                <span className={styles.speakerSub}>{protagonistName}</span>
              )}
            </div>
            <p className={styles.spokenLine}>{resolveCityTag(currentMessage.message, cityName)}</p>
          </div>
        )}
        {currentMessage &&
          currentMessage.speaker !== 'narrator' &&
          currentMessage.speaker !== 'protagonist' &&
          (() => {
            const cast = scene.presentCast.find((member) => member.id === currentMessage.speaker);
            const name = cast
              ? resolveCityTag(displayCastName(cast), cityName)
              : currentMessage.speaker.replace(/^cast:/, '');
            return (
              <div className={styles.spokenBlock} data-speaker={currentMessage.speaker}>
                <div className={styles.speakerRow}>
                  <span
                    className={styles.speakerName}
                    style={accentStyle(speakerColor(scene, currentMessage.speaker))}
                  >
                    {name}
                  </span>
                  {!currentMessage.visible.includes(currentMessage.speaker) && (
                    <span className={styles.speakerSub}>off-screen</span>
                  )}
                </div>
                <p className={styles.spokenLine}>
                  {resolveCityTag(currentMessage.message, cityName)}
                </p>
              </div>
            );
          })()}
      </div>

      {scene.choices.length > 0 && (
        <div className={styles.choicesBlock}>
          <div className={styles.choicesLabel}>
            <span>Suggested next</span>
            <span className={styles.choicesKeys}>1 – {scene.choices.length}</span>
          </div>
          <div className={styles.choices} role="group" aria-label="Suggested choices">
            {scene.choices.map((choice, index) => (
              <button
                key={`${index}-${choice}`}
                type="button"
                className={styles.choiceBtn}
                disabled={busy}
                onClick={() => submitAction(choice)}
              >
                <span className={styles.choiceKey} aria-hidden="true">
                  {index + 1}
                </span>
                <span>{resolveCityTag(choice, cityName)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {actionError !== null && (
        <p className={styles.actionError} role="alert">
          {actionError}
        </p>
      )}

      <form className={styles.compose} onSubmit={handleSubmit} aria-busy={busy}>
        <input
          ref={inputRef}
          type="text"
          value={text}
          maxLength={280}
          disabled={busy}
          onChange={(event) => {
            setText(event.target.value);
            setHint(null);
            setActionError(null);
          }}
          placeholder="What do you do?"
          aria-label="Your action"
        />
        <button type="submit" className={styles.send} disabled={busy}>
          Send
        </button>
      </form>

      <div className={styles.footer}>
        <span
          className={`${styles.hint} ${busy ? styles.loadingHint : hint ? styles.hintActive : ''}`}
          role="status"
          aria-live="polite"
        >
          {ending ? 'Ending the scene…' : pending ? 'Writing the next beat…' : (hint ?? '')}
        </span>
        <button type="button" className={styles.endScene} disabled={busy} onClick={onEndScene}>
          <span>End scene</span>
        </button>
      </div>
    </section>
  );
}
