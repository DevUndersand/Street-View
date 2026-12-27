import { useEffect, useRef, useState, type FormEvent } from 'react';
import { STAT_LABELS } from '@/characters/bible';
import { requestErrorMessage } from '@/ai/modelRequest';
import { resolveCityTag } from '@/city/cityTag';
import { TIME_OF_DAY_IDS, TIME_OF_DAY_LABELS, type TimeOfDayId } from '@/city/timeOfDay';
import { activeConnection, isConnectionConfigured } from '@/engine/connections';
import { currentHomeSuggestions, type HomeSuggestion } from '@/home/homeCheckIn';
import { platform } from '@/platform';
import type { GameSave } from '@/repositories/saveRepo';
import type { GeneratedPlaceFields } from '@/city/placeGeneration';
import { createActiveScene, type ActiveScene } from '@/scene/activeScene';
import { beatHasNewLocation, resolveBeatNewLocation } from '@/scene/beatResolution';
import { requestSceneContextSelection } from '@/scene/contextSelection';
import {
  addGeneratedPlaceToSave,
  requestSceneNewPlace,
  serializeTemporaryLocation,
} from '@/scene/newPlace';
import { buildSceneStartPrompt } from '@/scene/startScene';
import { requestSceneStart } from '@/scene/startSceneResponse';
import { useSettings } from '@/store/settingsStore';
import { formatShortDate, formatSlot, runDate } from './hubFormat';
import styles from './HomeScreen.module.css';

interface DialogueDockProps {
  save: GameSave;
  cityName: string;
  homeName: string;
  onSceneStarted: (scene: ActiveScene) => void;
  onLoadingChange: (label: string | null) => void;
  onSave: (next: GameSave) => Promise<void>;
  /** Home check-in failure from the hub boot/return flow (quiet inline note). */
  checkInError?: string | null;
  /** Retry the home check-in under the full-screen loading screen. */
  onRetryCheckIn?: () => void;
  /** Advance the clock to a later slot on the same day. */
  onWaitUntil?: (slot: TimeOfDayId) => void;
  /** Advance the clock to the next morning. */
  onSleep?: () => void;
  /** Incremented when the player clicks the home backdrop. */
  advanceSignal?: number;
}

type SceneStage = 'idle' | 'selecting' | 'newPlace' | 'starting';

/**
 * Docked dialogue panel for the home hub (not a movable window). At home it
 * shows the "You · at home · What are you doing?" prompt, Wait/Sleep, the
 * First-morning arrival card, the suggestions slot, a free-text composer and
 * the autosave footer.
 *
 * Submitting the composer runs the scene-generation pipeline: context
 * selection, an optional new-place request, then the assembled start-scene
 * prompt is sent to the model. On success the parsed opening opens the scene
 * page; failures show one inline error and nothing is committed to the save
 * yet. Suggestions, Wait and Sleep remain role-play stubs.
 */
export function DialogueDock({
  save,
  cityName,
  homeName,
  onSceneStarted,
  onLoadingChange,
  onSave,
  checkInError = null,
  onRetryCheckIn,
  onWaitUntil,
  onSleep,
  advanceSignal = 0,
}: DialogueDockProps) {
  const [hint, setHint] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [sceneStage, setSceneStage] = useState<SceneStage>('idle');
  const [sceneError, setSceneError] = useState<string | null>(null);
  const [openingIndex, setOpeningIndex] = useState(0);
  const [waitMenuOpen, setWaitMenuOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const waitMenuRef = useRef<HTMLDivElement>(null);
  const openingRef = useRef<HTMLElement>(null);
  const openingStageRef = useRef<HTMLDivElement>(null);
  const scenePending = sceneStage !== 'idle';
  const homeSuggestions = currentHomeSuggestions(save);
  const pendingLabel =
    sceneStage === 'selecting'
      ? 'Setting the scene…'
      : sceneStage === 'newPlace'
        ? 'Finding a new place…'
        : sceneStage === 'starting'
          ? 'Writing the opening…'
          : null;

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  useEffect(() => {
    if (!waitMenuOpen) return;
    const handlePointerDown = (event: PointerEvent): void => {
      if (waitMenuRef.current?.contains(event.target as Node)) return;
      setWaitMenuOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setWaitMenuOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [waitMenuOpen]);

  useEffect(() => {
    onLoadingChange(pendingLabel);
  }, [pendingLabel, onLoadingChange]);

  useEffect(
    () => () => {
      onLoadingChange(null);
    },
    [onLoadingChange],
  );

  const snapshot = save.snapshot;
  const openingMessages = (Array.isArray(snapshot.openingMessages) ? snapshot.openingMessages : [])
    .filter((message): message is string => typeof message === 'string')
    .map((message) => resolveCityTag(message, cityName).trim())
    .filter(Boolean);
  const firstMorningMessages =
    openingMessages.length > 0
      ? openingMessages
      : ['The apartment is quiet, and the city is waiting outside.'];
  const safeOpeningIndex = Math.min(openingIndex, firstMorningMessages.length - 1);
  const currentOpening = firstMorningMessages[safeOpeningIndex]!;
  const canAdvanceOpening = safeOpeningIndex < firstMorningMessages.length - 1;
  const lastScene = resolveCityTag(save.lastSceneRecap ?? '', cityName).trim();
  const hasLastScene = lastScene.length > 0;
  const paragraphs = lastScene
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const dayDate = runDate(snapshot.startDate, save.clock.day);
  const shortDate = formatShortDate(dayDate);
  const slotLabel = formatSlot(save.clock.slot);
  const currentSlotIndex = TIME_OF_DAY_IDS.indexOf(save.clock.slot);
  const laterSlots = TIME_OF_DAY_IDS.filter((_, index) => index > currentSlotIndex);

  useEffect(() => {
    setOpeningIndex(0);
  }, [save.id]);

  // Clicking the apartment backdrop advances the First-morning narration card.
  const lastAdvanceSignal = useRef(advanceSignal);
  useEffect(() => {
    if (advanceSignal === lastAdvanceSignal.current) return;
    lastAdvanceSignal.current = advanceSignal;
    if (hasLastScene || scenePending) return;
    setOpeningIndex((index) => Math.min(index + 1, firstMorningMessages.length - 1));
  }, [advanceSignal, hasLastScene, scenePending, firstMorningMessages.length]);

  useEffect(() => {
    const node = openingRef.current;
    if (!node || hasLastScene) return;
    const handleWheel = (event: WheelEvent): void => {
      if (event.ctrlKey || event.deltaY === 0) return;
      const scrollingUp = event.deltaY < 0;
      const nextIndex = scrollingUp ? safeOpeningIndex - 1 : safeOpeningIndex + 1;
      if (nextIndex < 0 || nextIndex >= firstMorningMessages.length) return;
      const stage = openingStageRef.current;
      if (stage && stage.scrollHeight > stage.clientHeight) {
        const atTop = stage.scrollTop <= 0;
        const atBottom = stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 1;
        if ((scrollingUp && !atTop) || (!scrollingUp && !atBottom)) return;
      }
      event.preventDefault();
      setOpeningIndex(nextIndex);
    };
    node.addEventListener('wheel', handleWheel, { passive: false });
    return () => node.removeEventListener('wheel', handleWheel);
  }, [hasLastScene, safeOpeningIndex, firstMorningMessages.length]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    runSceneAction(text);
  };

function suggestionBadgeLabel(suggestion: HomeSuggestion): string {
  if (suggestion.kind === 'calendar') return 'Plan';
  if (suggestion.kind === 'explore') return 'Explore';
  if (suggestion.stat) return STAT_LABELS[suggestion.stat];
  return 'Outing';
}

function runSceneAction(rawAction: string, suggestion?: HomeSuggestion): void {
    if (scenePending) return;
    const action = resolveCityTag(rawAction.trim(), cityName);
    if (!action) {
      setHint('Type where to go, or what to do at home.');
      return;
    }
    const settings = useSettings.getState().settings;
    const connection = activeConnection(settings);
    if (!connection || !isConnectionConfigured(connection)) {
      setSceneError(
        'No story engine is connected. Connect a provider in Settings, then try again.',
      );
      setHint(null);
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const hasDirectPlace =
      Boolean(suggestion) &&
      suggestion!.kind !== 'explore' &&
      Boolean(suggestion!.placeId) &&
      !suggestion!.newLocation &&
      save.snapshot.city.places.some((place) => place.id === suggestion!.placeId);
    setSceneStage(hasDirectPlace ? 'starting' : 'selecting');
    setSceneError(null);
    setHint(null);
    void (async () => {
      let stage: SceneStage = hasDirectPlace ? 'starting' : 'selecting';
      let handedOff = false;
      try {
        let updatedSave = save;
        let generatedPlace: GeneratedPlaceFields | null = null;
        let sceneSelection: Awaited<ReturnType<typeof requestSceneContextSelection>>['selection'];
        if (hasDirectPlace && suggestion?.placeId) {
          const castIds = (suggestion.presentCastIds ?? []).filter((id) =>
            Boolean(save.snapshot.cast[id]),
          );
          sceneSelection = {
            characterIds: castIds.map((id) => `cast:${id}`),
            locationId: `place:${suggestion.placeId}`,
            requestNewLocation: false,
          };
        } else {
          const result = await requestSceneContextSelection({
            connection,
            settings,
            signal: controller.signal,
            save,
            roleplayPrompt: action,
          });
          if (controller.signal.aborted) return;
          sceneSelection = result.selection;
          if (result.selection.requestNewLocation) {
            stage = 'newPlace';
            setSceneStage('newPlace');
            const generated = await requestSceneNewPlace({
              connection,
              settings,
              signal: controller.signal,
              save,
              roleplayPrompt: action,
              selection: result.selection,
            });
            if (controller.signal.aborted) return;
            generatedPlace = generated.place;
            const added = addGeneratedPlaceToSave(updatedSave, generatedPlace);
            updatedSave = added.save;
            try {
              await platform.places.writeTemporaryLocation(
                added.place.id,
                serializeTemporaryLocation(added.place),
              );
              await onSave(updatedSave);
            } catch {
              throw new Error('Could not save the new place to the city.');
            }
            if (controller.signal.aborted) return;
            sceneSelection = {
              characterIds: result.selection.characterIds,
              locationId: `place:${added.place.id}`,
              requestNewLocation: false,
            };
          }
        }
        const prompt = buildSceneStartPrompt(updatedSave, action, sceneSelection, {
          newPlace: generatedPlace,
          suggestedReplies: settings.suggestedReplies,
          nsfw: settings.nsfw,
          ...(suggestion?.stat ? { statFocus: suggestion.stat } : null),
        });
        if (controller.signal.aborted) return;
        stage = 'starting';
        setSceneStage('starting');
        const start = await requestSceneStart({
          connection,
          settings,
          signal: controller.signal,
          prompt,
          cityName,
          suggestedReplies: settings.suggestedReplies,
        });
        if (controller.signal.aborted) return;
        let startResponse = start.response;
        let finalSave = updatedSave;
        let addedPlace: Awaited<ReturnType<typeof resolveBeatNewLocation>>['addedPlace'] = null;
        if (beatHasNewLocation(start.response)) {
          stage = 'newPlace';
          setSceneStage('newPlace');
          const resolved = await resolveBeatNewLocation({
            beat: start.response,
            save: updatedSave,
            connection,
            settings,
            signal: controller.signal,
            roleplayPrompt: action,
            characterIds: sceneSelection.characterIds,
            presentCast: prompt.payload.presentCast,
            cityName,
          });
          if (controller.signal.aborted) return;
          startResponse = resolved.response;
          finalSave = resolved.save;
          addedPlace = resolved.addedPlace;
          if (addedPlace) {
            try {
              await onSave(finalSave);
            } catch {
              throw new Error('Could not save the new place to the city.');
            }
            if (controller.signal.aborted) return;
          }
        }
        handedOff = true;
        onSceneStarted(
          createActiveScene(prompt, startResponse, finalSave.snapshot.protagonist.accentColor, {
            addedPlace,
            cityName,
          }),
        );
      } catch (caught) {
        if (controller.signal.aborted) return;
        const message = requestErrorMessage(
          caught,
          stage === 'newPlace'
            ? 'Could not generate a new place.'
            : stage === 'starting'
              ? 'Could not write the scene opening.'
              : 'Could not request the scene context.',
        );
        setSceneError(message);
      } finally {
        if (!controller.signal.aborted && !handedOff) setSceneStage('idle');
      }
    })();
  }

  useEffect(() => {
    const handleKey = (event: KeyboardEvent): void => {
      if (scenePending) return;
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
      if (index < 0 || index >= homeSuggestions.length) return;
      event.preventDefault();
      const suggestion = homeSuggestions[index]!;
      runSceneAction(resolveCityTag(suggestion.label, cityName), suggestion);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  });

  return (
    <section className={styles.dialogueDock} aria-label="Dialogue panel">
      <div className={styles.hubHead}>
        <div className={styles.hubPrompt} aria-label="You · at home · What are you doing?">
          <span className={styles.you}>
            <span>You</span>
          </span>
          <span className={styles.sep} aria-hidden="true">
            ·
          </span>
          <span className={styles.atHome}>at home</span>
          <span className={styles.sep} aria-hidden="true">
            ·
          </span>
          <span className={styles.q}>What are you doing?</span>
        </div>
        <div className={styles.hubActions}>
          <div className={styles.waitMenuWrap} ref={waitMenuRef}>
            <button
              type="button"
              className={styles.ghost}
              aria-haspopup="menu"
              aria-expanded={waitMenuOpen}
              disabled={laterSlots.length === 0 || scenePending}
              onClick={() => setWaitMenuOpen((open) => !open)}
            >
              <span>Wait until...</span>
            </button>
            {waitMenuOpen && laterSlots.length > 0 && (
              <div className={styles.waitMenu} role="menu" aria-label="Wait until later today">
                {laterSlots.map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    role="menuitem"
                    className={styles.waitMenuItem}
                    onClick={() => {
                      setWaitMenuOpen(false);
                      onWaitUntil?.(slot);
                    }}
                  >
                    {TIME_OF_DAY_LABELS[slot]}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            className={`${styles.ghost} ${styles.sleepBtn}`}
            disabled={scenePending}
            onClick={() => {
              setWaitMenuOpen(false);
              onSleep?.();
            }}
          >
            <span>Sleep</span>
          </button>
        </div>
      </div>

      <section
        ref={openingRef}
        className={styles.recap}
        aria-label={hasLastScene ? 'Last scene' : 'First morning'}
      >
        <div className={styles.recapLabel}>
          {hasLastScene ? 'Last scene' : 'First morning'} · {shortDate} · {slotLabel} · {homeName}
        </div>
        {hasLastScene ? (
          <div className={styles.recapScroll}>
            {paragraphs.length > 0 ? (
              paragraphs.map((paragraph, index) => (
                <p key={index} className={styles.recapP}>
                  {paragraph}
                </p>
              ))
            ) : (
              <p className={styles.recapP}>{lastScene}</p>
            )}
          </div>
        ) : (
          <>
            <div
              ref={openingStageRef}
              className={`${styles.openingStage} ${canAdvanceOpening ? styles.openingClickable : ''}`}
              role="button"
              tabIndex={canAdvanceOpening ? 0 : -1}
              aria-disabled={!canAdvanceOpening || undefined}
              aria-label={`First morning narration (${safeOpeningIndex + 1} of ${firstMorningMessages.length})${
                canAdvanceOpening ? ' — click to continue' : ''
              }`}
              onClick={() => {
                if (canAdvanceOpening) setOpeningIndex(safeOpeningIndex + 1);
              }}
              onKeyDown={(event) => {
                if ((event.key === 'Enter' || event.key === ' ') && canAdvanceOpening) {
                  event.preventDefault();
                  setOpeningIndex(safeOpeningIndex + 1);
                }
              }}
            >
              <p className={styles.openingLine}>{currentOpening}</p>
            </div>
            <div className={styles.openingMeta}>
              <span className={styles.openingCount}>
                {safeOpeningIndex + 1} of {firstMorningMessages.length}
              </span>
              <span className={styles.openingHint}>
                {canAdvanceOpening
                  ? 'Click or press Enter / Space to continue'
                  : 'The day is yours.'}
              </span>
            </div>
          </>
        )}
      </section>

      <div className={styles.suggLabel}>
        <span>Suggested next</span>
        <span className={styles.suggKeys}>1 – 4</span>
      </div>
      {homeSuggestions.length > 0 ? (
        <div className={styles.suggGrid} role="group" aria-label="Suggested next actions">
          {homeSuggestions.map((suggestion, index) => {
            const label = resolveCityTag(suggestion.label, cityName);
            const badge = suggestionBadgeLabel(suggestion);
            return (
              <button
                key={suggestion.id}
                type="button"
                className={styles.suggBtn}
                disabled={scenePending}
                onClick={() => runSceneAction(label, suggestion)}
              >
                <span className={styles.suggMeta}>
                  <span className={styles.suggNum}>{index + 1}</span>
                  <span className={styles.suggBadge}>{badge}</span>
                </span>
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className={styles.suggEmpty}>
          {checkInError ? (
            <>
              <span>{checkInError}</span>{' '}
              {onRetryCheckIn && (
                <button type="button" className={styles.suggRetry} onClick={onRetryCheckIn}>
                  Retry
                </button>
              )}
            </>
          ) : (
            "No suggested actions yet. Type what you'd like to do below."
          )}
        </div>
      )}

      {sceneError !== null && (
        <p className={`${styles.sceneResponseError} ${styles.dockError}`} role="alert">
          {sceneError}
        </p>
      )}

      <form
        className={styles.compose}
        onSubmit={handleSubmit}
        autoComplete="off"
        noValidate
        aria-busy={scenePending}
      >
        <input
          type="text"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Or go somewhere — or do something at home…"
          aria-label="Go somewhere or do something at home"
          disabled={scenePending}
        />
        <button type="submit" className={styles.send} disabled={scenePending}>
          Send
        </button>
      </form>

      <div className={styles.foot}>
        <span
          className={`${styles.hint} ${hint ? styles.hintActive : ''}`}
          role="status"
          aria-live="polite"
        >
          {hint ?? 'Press 1–4 to choose · Enter to set out or act'}
        </span>
        <span className={styles.turn}>autosaved</span>
      </div>
    </section>
  );
}
