import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { requestErrorMessage } from '@/ai/modelRequest';
import { resolveCityTag } from '@/city/cityTag';
import { runSeasonRolloverIfNeeded } from '@/city/seasonRollover';
import { TIME_OF_DAY_IDS, type TimeOfDayId } from '@/city/timeOfDay';
import { activeConnection, isConnectionConfigured } from '@/engine/connections';
import { resolveUnansweredOnLeaveHub } from '@/director/directorV1';
import {
  applyHomeCheckInToSave,
  currentHomeSuggestions,
  requestHomeCheckIn,
} from '@/home/homeCheckIn';
import { requestMessageHistory } from '@/messaging/messageHistory';
import { applyMessageHistory, getRecentThreadMessages } from '@/messaging/messages';
import {
  autosaveGameSave,
  loadActiveGameSave,
  loadGameSave,
  saveGameSave,
  type GameSave,
} from '@/repositories/saveRepo';
import {
  applyNextBeat,
  sceneBackdropPlace,
  sceneLocationAt,
  type ActiveScene,
} from '@/scene/activeScene';
import type { SnapshotPlace } from '@/wizard/setup';
import { applySceneEnd } from '@/scene/applySceneEnd';
import { requestSceneEnd, type SceneEndResponse } from '@/scene/endScene';
import type { SceneStartResponse } from '@/scene/startSceneResponse';
import {
  createPersistedActiveSceneState,
  normalizePersistedActiveSceneState,
} from '@/scene/persistedScene';
import { SceneCastStage } from '@/components/scene/SceneCastStage';
import { SceneDock } from '@/components/scene/SceneDock';
import { SceneEndReview } from '@/components/scene/SceneEndReview';
import { SceneLoadingScreen } from '@/components/scene/SceneLoadingScreen';
import { useGame } from '@/store/gameStore';
import { useSettings } from '@/store/settingsStore';
import { useUI } from '@/store/uiStore';
import { DialogueDock } from './DialogueDock';
import { HomeBackdrop } from './HomeBackdrop';
import {
  CalendarApp,
  ContactsApp,
  InspectorApp,
  LocationsApp,
  MessagingApp,
  ProfileApp,
  SavesApp,
} from './HomeApps';
import { HomeWindow } from './HomeWindow';
import { PhoneWidget } from './PhoneWidget';
import { formatEmblemDate, formatSlot, runDate } from './hubFormat';
import { HUB_WINDOW_DEFS, HUB_WINDOW_IDS, type HubWindowId, type PhoneAppId } from './hubTypes';
import styles from './HomeScreen.module.css';

interface HubWindowState {
  open: boolean;
  collapsed: boolean;
  left: number | null;
  top: number | null;
  z: number;
}

function createInitialWindows(): Record<HubWindowId, HubWindowState> {
  const closed: HubWindowState = { open: false, collapsed: false, left: null, top: null, z: 10 };
  return {
    calendar: { open: true, collapsed: false, left: null, top: null, z: 10 },
    inspector: { ...closed },
    saves: { ...closed },
    profile: { ...closed },
    contacts: { ...closed },
    locations: { ...closed },
    messaging: { ...closed },
  };
}

/** App content rendered inside a floating window for the active save. */
function HubWindowContent({
  id,
  save,
  cityName,
  onSave,
  onSaveWritten,
  onRestoreSave,
  activeScene,
  sceneMessageIndex,
  messageTargetId,
  onMessageContact,
  onClearMessageTarget,
}: {
  id: HubWindowId;
  save: GameSave;
  cityName: string;
  onSave: (next: GameSave) => Promise<void>;
  onSaveWritten: (saved: GameSave) => void;
  onRestoreSave: (restored: GameSave) => void;
  activeScene: ActiveScene | null;
  sceneMessageIndex: number;
  messageTargetId: string | null;
  onMessageContact: (contactId: string) => void;
  onClearMessageTarget: () => void;
}) {
  switch (id) {
    case 'calendar':
      return <CalendarApp key={save.id} save={save} cityName={cityName} />;
    case 'inspector':
      return <InspectorApp key={save.id} save={save} cityName={cityName} />;
    case 'saves':
      return (
        <SavesApp
          save={save}
          activeScene={activeScene}
          sceneMessageIndex={sceneMessageIndex}
          onSaveWritten={onSaveWritten}
          onSaveRestored={onRestoreSave}
        />
      );
    case 'profile':
      return <ProfileApp key={save.id} save={save} cityName={cityName} onSave={onSave} />;
    case 'contacts':
      return (
        <ContactsApp
          key={save.id}
          save={save}
          cityName={cityName}
          onSave={onSave}
          onMessageContact={onMessageContact}
        />
      );
    case 'locations':
      return <LocationsApp key={save.id} save={save} cityName={cityName} />;
    case 'messaging':
      return (
        <MessagingApp
          key={save.id}
          save={save}
          cityName={cityName}
          onSave={onSave}
          targetContactId={messageTargetId}
          onClearTarget={onClearMessageTarget}
        />
      );
  }
}

/**
 * Run the home-hub check-in for one save under a loading screen. Returns the
 * updated save (with suggestions + incoming texts) or the same save with a
 * quiet error message when the request fails; never throws for request errors.
 */
async function checkInHomeHubSave(
  baseSave: GameSave,
  signal: AbortSignal,
): Promise<{ save: GameSave; error: string | null }> {
  const settings = useSettings.getState().settings;
  const connection = activeConnection(settings);
  if (!connection || !isConnectionConfigured(connection)) {
    return { save: baseSave, error: null };
  }
  if (currentHomeSuggestions(baseSave).length > 0) {
    return { save: baseSave, error: null };
  }
  try {
    const rolledSave = await runSeasonRolloverIfNeeded({
      save: baseSave,
      connection,
      settings,
      signal,
    });
    if (signal.aborted) return { save: baseSave, error: null };
    const result = await requestHomeCheckIn({
      connection,
      settings,
      signal,
      save: rolledSave,
      cityName: rolledSave.snapshot.city.cityName,
      nsfw: settings.nsfw,
    });
    if (signal.aborted) return { save: rolledSave, error: null };
    return { save: applyHomeCheckInToSave(rolledSave, result.response), error: null };
  } catch (caught) {
    if (signal.aborted) return { save: baseSave, error: null };
    return {
      save: baseSave,
      error: requestErrorMessage(caught, "Couldn't check your messages or think of new ideas."),
    };
  }
}

/**
 * Home hub - the first-morning home screen shown after Start/Continue.
 *
 * Mirrors the home hub mockup: full-bleed apartment backdrop above a docked
 * dialogue panel, place name/description top-left, the floating phone device
 * (status, home widget, notifications, nine app icons), the Calendar window
 * open by default, movable/collapsible/closable app windows, and the
 * bottom-right phone toggle. All data comes from the active save.
 *
 * Role-play systems (home check-ins, scene generation, Wait/Sleep time
 * passing, messaging replies) are intentionally not implemented yet.
 */
export function HomeScreen() {
  const activeSaveId = useGame((s) => s.activeSaveId);
  const setActiveSave = useGame((s) => s.setActiveSaveId);
  const phoneVisible = useUI((s) => s.phoneVisible);
  const setPhoneVisible = useUI((s) => s.setPhoneVisible);
  const openSettings = useUI((s) => s.openSettings);
  const setScreen = useUI((s) => s.setScreen);

  const [save, setSave] = useState<GameSave | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingText, setLoadingText] = useState('Loading your home.');
  const [homeCheckInError, setHomeCheckInError] = useState<string | null>(null);
  const [activeScene, setActiveScene] = useState<ActiveScene | null>(null);
  const [sceneMessageIndex, setSceneMessageIndex] = useState(0);
  const [sceneLoadingLabel, setSceneLoadingLabel] = useState<string | null>(null);
  const [sceneEnding, setSceneEnding] = useState(false);
  const [sceneEndError, setSceneEndError] = useState<string | null>(null);
  const [sceneEndReview, setSceneEndReview] = useState<SceneEndResponse | null>(null);
  const [messageTargetId, setMessageTargetId] = useState<string | null>(null);
  const [backgroundAdvanceSignal, setBackgroundAdvanceSignal] = useState(0);
  const [windows, setWindows] = useState<Record<HubWindowId, HubWindowState>>(createInitialWindows);

  const workspaceRef = useRef<HTMLElement>(null);
  const phoneVisibleRef = useRef(phoneVisible);
  phoneVisibleRef.current = phoneVisible;
  const windowsRef = useRef(windows);
  windowsRef.current = windows;
  const sceneUiSnapshotRef = useRef<{
    phoneVisible: boolean;
    windows: Record<HubWindowId, HubWindowState>;
  } | null>(null);

  /** Minimize the phone and collapse every open app window when entering a scene. */
  const minimizeForScene = useCallback((): void => {
    if (!sceneUiSnapshotRef.current) {
      sceneUiSnapshotRef.current = {
        phoneVisible: phoneVisibleRef.current,
        windows: windowsRef.current,
      };
    }
    setPhoneVisible(false);
    setWindows((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of HUB_WINDOW_IDS) {
        const win = prev[id];
        if (win.open && !win.collapsed) {
          next[id] = { ...win, collapsed: true };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [setPhoneVisible]);

  /** Restore the phone/window state captured before entering a scene. */
  const restoreHubAfterScene = useCallback((): void => {
    const snapshot = sceneUiSnapshotRef.current;
    sceneUiSnapshotRef.current = null;
    if (snapshot) {
      setPhoneVisible(snapshot.phoneVisible);
      setWindows(snapshot.windows);
    } else {
      setPhoneVisible(true);
    }
  }, [setPhoneVisible]);
  const deskRef = useRef<HTMLDivElement>(null);
  const sceneDockSlotRef = useRef<HTMLDivElement>(null);
  const saveRef = useRef<GameSave | null>(null);
  const endingRef = useRef(false);
  const endAbortRef = useRef<AbortController | null>(null);
  const endApplyRetryRef = useRef<SceneEndResponse | null>(null);
  const homeCheckInAbortRef = useRef<AbortController | null>(null);
  const zCounter = useRef(12);
  const spawnSeq = useRef(0);
  const nextZ = (): number => {
    zCounter.current += 1;
    return zCounter.current;
  };

  useEffect(
    () => () => {
      endAbortRef.current?.abort();
      homeCheckInAbortRef.current?.abort();
    },
    [],
  );

  // Keep the sprite stage anchored to the top of the scene dialog box: its
  // bottom sits at the dock's top edge, then sprites drop by a fixed offset.
  // Expose the measured dock height as a CSS variable for SceneCastStage.
  useLayoutEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const dockSlot = sceneDockSlotRef.current;
    const apply = (): void => {
      const height = dockSlot
        ? Math.max(0, Math.round(dockSlot.getBoundingClientRect().height))
        : 0;
      workspace.style.setProperty('--scene-dock-height', `${height}px`);
    };
    apply();
    if (!dockSlot || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(apply);
    observer.observe(dockSlot);
    window.addEventListener('resize', apply);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', apply);
    };
  }, [activeScene]);

  useEffect(() => {
    let cancelled = false;
    let checkInController: AbortController | null = null;
    endAbortRef.current?.abort();
    homeCheckInAbortRef.current?.abort();
    endingRef.current = false;
    setSceneEnding(false);
    setSceneEndError(null);
    setSceneEndReview(null);
    endApplyRetryRef.current = null;
    setHomeCheckInError(null);
    setLoading(true);
    setLoadingText('Loading your home.');
    setMessageTargetId(null);
    setActiveScene(null);
    setSceneMessageIndex(0);
    setSceneLoadingLabel(null);
    void (async () => {
      const byId = activeSaveId ? await loadGameSave(activeSaveId) : null;
      const loaded = byId ?? (await loadActiveGameSave());
      if (cancelled) return;
      if (!loaded) {
        saveRef.current = null;
        setSave(null);
        setLoading(false);
        return;
      }
      // A save made mid-scene reopens that scene at the saved message instead
      // of the home hub (no hub check-in or hub auto save).
      const restoredScene = normalizePersistedActiveSceneState(loaded.activeScene);
      if (restoredScene) {
        if (loaded.id !== activeSaveId) setActiveSave(loaded.id);
        minimizeForScene();
        saveRef.current = loaded;
        setSave(loaded);
        setHomeCheckInError(null);
        setActiveScene(restoredScene.scene);
        setSceneMessageIndex(restoredScene.messageIndex);
        setLoadingText('Loading your home.');
        setLoading(false);
        return;
      }
      // The home-hub check-in runs before the hub appears; while it loads the
      // full-screen loading screen is shown instead of the workspace.
      setLoadingText('Thinking of places to go and things to do…');
      checkInController = new AbortController();
      homeCheckInAbortRef.current = checkInController;
      const checked = await checkInHomeHubSave(loaded, checkInController.signal);
      if (cancelled) return;
      if (homeCheckInAbortRef.current === checkInController) {
        homeCheckInAbortRef.current = null;
      }
      let finalSave = checked.save;
      if (finalSave !== loaded) {
        const stamped: GameSave = { ...finalSave, updatedAt: Date.now() };
        try {
          await saveGameSave(stamped);
          finalSave = stamped;
        } catch {
          /* saving the check-in is best-effort; keep the in-memory result */
        }
        if (cancelled) return;
      }
      // Autosave when the home hub starts. A fallback active-id switch re-runs
      // this effect, so only autosave once the loaded id matches the target.
      if (finalSave.id === activeSaveId) {
        try {
          await autosaveGameSave(finalSave, 'Home hub');
        } catch {
          /* autosave is best-effort */
        }
        if (cancelled) return;
      }
      if (finalSave.id !== activeSaveId) setActiveSave(finalSave.id);
      saveRef.current = finalSave;
      setSave(finalSave);
      setHomeCheckInError(checked.error);
      setLoadingText('Loading your home.');
      setLoading(false);
    })();
    return () => {
      cancelled = true;
      checkInController?.abort();
      if (checkInController && homeCheckInAbortRef.current === checkInController) {
        homeCheckInAbortRef.current = null;
      }
    };
  }, [activeSaveId, setActiveSave, minimizeForScene]);

  const handleSceneStarted = (scene: ActiveScene): void => {
    minimizeForScene();
    setActiveScene(scene);
    setSceneMessageIndex(0);
    const current = saveRef.current;
    if (current) {
      const resolved = resolveUnansweredOnLeaveHub(current);
      if (resolved !== current) {
        const stamped: GameSave = { ...resolved, updatedAt: Date.now() };
        saveRef.current = stamped;
        setSave(stamped);
        void saveGameSave(stamped).catch(() => undefined);
      }
      const sceneSave: GameSave = {
        ...resolved,
        activeScene: createPersistedActiveSceneState(scene, 0),
      };
      void autosaveGameSave(sceneSave, 'Scene start').catch(() => undefined);
      void summarizeMessageHistories(resolved);
    }
  };

  const handleNextBeat = (
    action: string,
    response: SceneStartResponse,
    options?: { addedPlace?: SnapshotPlace | null; cityName?: string },
  ): void => {
    if (!activeScene) return;
    const next = applyNextBeat(activeScene, action, response, {
      addedPlace: options?.addedPlace,
      cityName: options?.cityName ?? (saveRef.current ?? save)?.snapshot.city.cityName,
    });
    setSceneMessageIndex(activeScene.messages.length);
    setActiveScene(next);
  };

  const handleEndScene = (): void => {
    if (!activeScene || endingRef.current) return;
    const currentSave = saveRef.current ?? save;
    if (!currentSave) return;
    const settings = useSettings.getState().settings;
    const connection = activeConnection(settings);
    if (!connection || !isConnectionConfigured(connection)) {
      setSceneLoadingLabel(null);
      setSceneEndError(
        'No story engine is connected. Connect a provider in Settings, then try again.',
      );
      return;
    }

    endAbortRef.current?.abort();
    const controller = new AbortController();
    endAbortRef.current = controller;
    endingRef.current = true;
    setSceneEnding(true);
    setSceneEndError(null);
    setSceneEndReview(null);
    endApplyRetryRef.current = null;
    setSceneLoadingLabel('Ending the scene \u2014 summarizing and moving time on\u2026');
    const cityName = currentSave.snapshot.city.cityName;
    void (async () => {
      try {
        const result = await requestSceneEnd({
          connection,
          settings,
          signal: controller.signal,
          save: currentSave,
          scene: activeScene,
          cityName,
          nsfw: settings.nsfw,
        });
        if (controller.signal.aborted) return;
        // Show the editable report of the summary and changes first; nothing
        // is committed to the save until the player applies it.
        setSceneEndReview(result.response);
        setSceneLoadingLabel(null);
      } catch (caught) {
        if (controller.signal.aborted) return;
        setSceneLoadingLabel(null);
        setSceneEndError(requestErrorMessage(caught, 'The scene summary could not be written.'));
      } finally {
        endingRef.current = false;
        setSceneEnding(false);
        if (endAbortRef.current === controller) endAbortRef.current = null;
      }
    })();
  };

  const handleApplySceneEnd = (editedSummary: SceneEndResponse): void => {
    if (!activeScene || endingRef.current) return;
    const currentSave = saveRef.current ?? save;
    if (!currentSave) return;
    endAbortRef.current?.abort();
    const controller = new AbortController();
    endAbortRef.current = controller;
    endingRef.current = true;
    setSceneEnding(true);
    setSceneEndError(null);
    setSceneEndReview(null);
    endApplyRetryRef.current = editedSummary;
    setSceneLoadingLabel('Applying the scene summary\u2026');
    void (async () => {
      try {
        const updated = applySceneEnd(currentSave, activeScene, editedSummary);
        // Return-home stage 2: run the home check-in for the new clock before
        // the hub appears, under the loading screen.
        setSceneLoadingLabel('Checking in with the city\u2026');
        const checkInController = new AbortController();
        homeCheckInAbortRef.current?.abort();
        homeCheckInAbortRef.current = checkInController;
        const checked = await checkInHomeHubSave(updated, checkInController.signal);
        if (controller.signal.aborted) return;
        if (homeCheckInAbortRef.current === checkInController) {
          homeCheckInAbortRef.current = null;
        }
        const stamped: GameSave = { ...checked.save, updatedAt: Date.now() };
        await saveGameSave(stamped);
        if (controller.signal.aborted) return;
        saveRef.current = stamped;
        setSave(stamped);
        setHomeCheckInError(checked.error);
        setActiveScene(null);
        restoreHubAfterScene();
        setSceneMessageIndex(0);
        setSceneEndError(null);
        setSceneLoadingLabel(null);
        endApplyRetryRef.current = null;
        void autosaveGameSave(stamped, 'Home hub').catch(() => undefined);
      } catch (caught) {
        if (controller.signal.aborted) return;
        setSceneLoadingLabel(null);
        setSceneEndError(requestErrorMessage(caught, 'The scene summary could not be applied.'));
      } finally {
        endingRef.current = false;
        setSceneEnding(false);
        if (endAbortRef.current === controller) endAbortRef.current = null;
      }
    })();
  };

  const handleRetryEndScene = (): void => {
    const retrySummary = endApplyRetryRef.current;
    if (retrySummary) {
      handleApplySceneEnd(retrySummary);
      return;
    }
    handleEndScene();
  };

  const handleBackFromSceneReview = (): void => {
    setSceneEndReview(null);
    setSceneEndError(null);
  };

  const handleRestoreSave = (restored: GameSave): void => {
    endAbortRef.current?.abort();
    homeCheckInAbortRef.current?.abort();
    endingRef.current = false;
    setSceneEnding(false);
    endApplyRetryRef.current = null;
    setSceneEndReview(null);
    setSceneEndError(null);
    const restoredScene = normalizePersistedActiveSceneState(restored.activeScene);
    if (restoredScene) {
      minimizeForScene();
      setHomeCheckInError(null);
      saveRef.current = restored;
      setSave(restored);
      setActiveScene(restoredScene.scene);
      setSceneMessageIndex(restoredScene.messageIndex);
      setSceneLoadingLabel(null);
      setLoading(false);
      return;
    }
    const settings = useSettings.getState().settings;
    const connection = activeConnection(settings);
    const needsCheckIn = Boolean(
      connection &&
      isConnectionConfigured(connection) &&
      currentHomeSuggestions(restored).length === 0,
    );
    if (!needsCheckIn) {
      setHomeCheckInError(null);
      saveRef.current = restored;
      setSave(restored);
      setActiveScene(null);
      restoreHubAfterScene();
      setSceneMessageIndex(0);
      setSceneLoadingLabel(null);
      return;
    }
    const controller = new AbortController();
    homeCheckInAbortRef.current = controller;
    setActiveScene(null);
    restoreHubAfterScene();
    setSceneMessageIndex(0);
    setSceneLoadingLabel(null);
    setHomeCheckInError(null);
    setLoadingText('Thinking of places to go and things to do…');
    setLoading(true);
    void (async () => {
      const checked = await checkInHomeHubSave(restored, controller.signal);
      if (controller.signal.aborted) return;
      if (homeCheckInAbortRef.current === controller) homeCheckInAbortRef.current = null;
      let finalSave = checked.save;
      if (finalSave !== restored) {
        const stamped: GameSave = { ...finalSave, updatedAt: Date.now() };
        try {
          await saveGameSave(stamped);
          finalSave = stamped;
        } catch {
          /* keep the in-memory result */
        }
        if (controller.signal.aborted) return;
      }
      saveRef.current = finalSave;
      setSave(finalSave);
      setHomeCheckInError(checked.error);
      setLoadingText('Loading your home.');
      setLoading(false);
    })();
  };

  /** Advance the hub clock (same-day Wait until... or Sleep to next morning). */
  const advanceClockAndCheckIn = (nextClock: GameSave['clock']): void => {
    const current = saveRef.current;
    if (!current) return;
    const stamped: GameSave = {
      ...current,
      clock: nextClock,
      updatedAt: Date.now(),
    };
    delete stamped.homeSuggestions;
    delete stamped.homeSuggestionsClock;
    saveRef.current = stamped;
    setSave(stamped);
    setHomeCheckInError(null);
    const settings = useSettings.getState().settings;
    const connection = activeConnection(settings);
    if (!connection || !isConnectionConfigured(connection)) {
      void saveGameSave(stamped).catch(() => undefined);
      return;
    }
    homeCheckInAbortRef.current?.abort();
    const controller = new AbortController();
    homeCheckInAbortRef.current = controller;
    setLoadingText('Thinking of places to go and things to do…');
    setLoading(true);
    void (async () => {
      try {
        await saveGameSave(stamped);
      } catch {
        /* keep the in-memory clock advance */
      }
      if (controller.signal.aborted) return;
      const checked = await checkInHomeHubSave(stamped, controller.signal);
      if (controller.signal.aborted) return;
      if (homeCheckInAbortRef.current === controller) homeCheckInAbortRef.current = null;
      let finalSave = checked.save;
      if (finalSave !== stamped) {
        finalSave = { ...finalSave, updatedAt: Date.now() };
        try {
          await saveGameSave(finalSave);
        } catch {
          /* keep the in-memory result */
        }
        if (controller.signal.aborted) return;
      }
      saveRef.current = finalSave;
      setSave(finalSave);
      setHomeCheckInError(checked.error);
      setLoadingText('Loading your home.');
      setLoading(false);
    })();
  };

  /** Advance the clock to a later time slot on the same day (Wait until...). */
  const handleWaitUntil = (slot: TimeOfDayId): void => {
    const current = saveRef.current;
    if (!current) return;
    const currentIndex = TIME_OF_DAY_IDS.indexOf(current.clock.slot);
    const targetIndex = TIME_OF_DAY_IDS.indexOf(slot);
    if (targetIndex <= currentIndex) return;
    advanceClockAndCheckIn({ ...current.clock, slot });
  };

  /** Sleep until the next morning (next run day, morning slot). */
  const handleSleep = (): void => {
    const current = saveRef.current;
    if (!current) return;
    advanceClockAndCheckIn({
      day: Math.max(1, Math.trunc(current.clock.day)) + 1,
      slot: 'morning',
    });
  };

  /** Retry the home check-in under the loading screen after a failure. */
  const retryHomeCheckIn = (): void => {
    const current = saveRef.current;
    if (!current) return;
    homeCheckInAbortRef.current?.abort();
    const controller = new AbortController();
    homeCheckInAbortRef.current = controller;
    setHomeCheckInError(null);
    setLoadingText('Thinking of places to go and things to do…');
    setLoading(true);
    void (async () => {
      const checked = await checkInHomeHubSave(current, controller.signal);
      if (controller.signal.aborted) return;
      if (homeCheckInAbortRef.current === controller) homeCheckInAbortRef.current = null;
      let finalSave = checked.save;
      if (finalSave !== current) {
        const stamped: GameSave = { ...finalSave, updatedAt: Date.now() };
        try {
          await saveGameSave(stamped);
          finalSave = stamped;
        } catch {
          /* keep the in-memory result */
        }
        if (controller.signal.aborted) return;
      }
      saveRef.current = finalSave;
      setSave(finalSave);
      setHomeCheckInError(checked.error);
      setLoadingText('Loading your home.');
      setLoading(false);
    })();
  };

  const commitSave = async (next: GameSave): Promise<void> => {
    const stamped: GameSave = { ...next, updatedAt: Date.now() };
    await saveGameSave(stamped);
    saveRef.current = stamped;
    setSave(stamped);
  };

  /**
   * Leaving the home hub for a scene refreshes each contact thread's general
   * message-history summary from the messages exchanged since the last update.
   * The raw batch is stored as Recent Messages alongside it; failures leave
   * the previous summaries and recent messages untouched.
   */
  async function summarizeMessageHistories(baseSave: GameSave): Promise<void> {
    const settings = useSettings.getState().settings;
    const connection = activeConnection(settings);
    if (!connection || !isConnectionConfigured(connection)) return;
    const snapshot = baseSave.snapshot;
    const cityName = snapshot.city.cityName;
    const contactIds = snapshot.castIds.filter((id) => {
      const member = snapshot.cast[id];
      if (!member?.metProtagonist || !member.gaveContactInfo) return false;
      return getRecentThreadMessages(saveRef.current ?? baseSave, id).length > 0;
    });
    for (const contactId of contactIds) {
      const current = saveRef.current;
      if (!current || current.id !== baseSave.id) return;
      if (getRecentThreadMessages(current, contactId).length === 0) continue;
      try {
        const result = await requestMessageHistory({
          connection,
          settings,
          signal: new AbortController().signal,
          save: current,
          contactId,
          cityName,
        });
        const latest = saveRef.current;
        if (!latest || latest.id !== baseSave.id) continue;
        const updated = applyMessageHistory(
          latest,
          contactId,
          result.messageHistory,
          result.recentTranscript,
          result.throughMessageCount,
        );
        await commitSave(updated);
      } catch {
        // History refresh is best-effort and never blocks the scene.
      }
    }
  }

  const raiseWindow = (id: HubWindowId): void => {
    const z = nextZ();
    setWindows((prev) => ({ ...prev, [id]: { ...prev[id], z } }));
  };

  const openWindow = (id: HubWindowId): void => {
    const z = nextZ();
    const current = windows[id];
    let left = current.left;
    let top = current.top;
    if (id !== 'calendar' && left === null) {
      const n = spawnSeq.current;
      spawnSeq.current += 1;
      const deskWidth = deskRef.current?.clientWidth ?? 960;
      const deskHeight = deskRef.current?.clientHeight ?? 680;
      left = Math.min(Math.max(12, deskWidth - 360), 46 + (n % 5) * 30);
      top = Math.min(Math.max(12, deskHeight - 280), 108 + (n % 4) * 24);
    }
    setWindows((prev) => ({
      ...prev,
      [id]: { ...prev[id], open: true, collapsed: false, left, top, z },
    }));
  };

  const handleMessageContact = (contactId: string): void => {
    setMessageTargetId(contactId);
    openWindow('messaging');
  };

  const handleOpenApp = (app: PhoneAppId): void => {
    if (app === 'settings') {
      openSettings();
      return;
    }
    if (app === 'menu') {
      setScreen('mainMenu');
      return;
    }
    if (app === 'messaging') setMessageTargetId(null);
    openWindow(app);
  };

  const moveWindow = (id: HubWindowId, left: number, top: number): void => {
    setWindows((prev) => ({
      ...prev,
      [id]: { ...prev[id], left: Math.round(left), top: Math.round(top) },
    }));
  };

  const toggleCollapse = (id: HubWindowId): void => {
    setWindows((prev) => ({
      ...prev,
      [id]: { ...prev[id], collapsed: !prev[id].collapsed },
    }));
  };

  const closeWindow = (id: HubWindowId): void => {
    if (id === 'messaging') setMessageTargetId(null);
    setWindows((prev) => ({
      ...prev,
      [id]: { ...prev[id], open: false, collapsed: false },
    }));
  };

  if (loading) {
    return (
      <main className={styles.loadingScreen} aria-label="Home hub">
        <div className={styles.loadingText} role="status">
          {loadingText}
        </div>
      </main>
    );
  }

  if (!save) {
    return (
      <main className={styles.emptyScreen} aria-label="Home hub">
        <section className={styles.emptyCard}>
          <h1 className={styles.emptyTitle}>No saved story yet</h1>
          <p className={styles.emptyText}>Start a new game from the Main Menu to move in.</p>
          <button
            type="button"
            className={styles.primaryButton}
            onClick={() => setScreen('mainMenu')}
          >
            Main Menu
          </button>
        </section>
      </main>
    );
  }

  const snapshot = save.snapshot;
  const cityName = snapshot.city.cityName;
  const homeName = resolveCityTag(snapshot.apartment.name.trim() || 'Apartment', cityName);
  const homeSummary = resolveCityTag(snapshot.apartment.summary.trim(), cityName);
  const homeDescription = resolveCityTag(snapshot.apartment.description.trim(), cityName);
  const homePlace =
    snapshot.city.places.find((place) => place.home) ?? snapshot.city.places[0] ?? null;
  const currentSceneLocation = activeScene ? sceneLocationAt(activeScene, sceneMessageIndex) : null;
  const scenePlace =
    activeScene && currentSceneLocation ? sceneBackdropPlace(save, currentSceneLocation) : null;
  const backdropPlace = scenePlace ?? homePlace;
  const backdropSlot = activeScene ? activeScene.timeOfDay : save.clock.slot;
  const placeName = currentSceneLocation
    ? resolveCityTag(currentSceneLocation.name, cityName)
    : homeName;
  const placeDescription = currentSceneLocation
    ? resolveCityTag(currentSceneLocation.summary || currentSceneLocation.description, cityName)
    : homeSummary || homeDescription;
  const emblemDate = formatEmblemDate(runDate(snapshot.startDate, save.clock.day));
  const emblemSlot = formatSlot(backdropSlot).toUpperCase();
  const dayNumber = String(Math.max(1, Math.trunc(save.clock.day))).padStart(2, '0');
  const openWindowIds = HUB_WINDOW_IDS.filter((id) => windows[id].open);
  let focusedWindowId: HubWindowId | null = null;
  let maxWindowZ = -1;
  for (const id of openWindowIds) {
    if (windows[id].z >= maxWindowZ) {
      maxWindowZ = windows[id].z;
      focusedWindowId = id;
    }
  }

  return (
    <main
      ref={workspaceRef}
      className={styles.workspace}
      data-slot={backdropSlot}
      aria-label={activeScene ? 'Scene' : 'Home hub'}
    >
      <div
        className={styles.desk}
        ref={deskRef}
        onClick={(event) => {
          // Only direct clicks on the backdrop/desk (not on windows, phone or
          // controls) advance the dialog.
          if (event.target !== event.currentTarget) return;
          setBackgroundAdvanceSignal((count) => count + 1);
        }}
      >
        <HomeBackdrop place={backdropPlace} slot={backdropSlot} />

        <div className={styles.sceneCaption}>
          <div className={styles.dateEmblem} aria-hidden="true">
            <div className={styles.dateBox}>
              <span className={styles.dateNum}>{emblemDate.day}</span>
              <span className={styles.dateSub}>
                <span>{emblemDate.month}</span>
                <small>{emblemDate.weekday}</small>
              </span>
            </div>
            <div className={styles.slotWing}>
              <strong>{emblemSlot}</strong>
              <span>{activeScene ? `DAY ${dayNumber} · IN SCENE` : `DAY ${dayNumber}`}</span>
            </div>
          </div>
          <div className={styles.placeBlock}>
            <h1 className={styles.placeName}>{placeName}</h1>
            {placeDescription && <span className={styles.placeDesc}>{placeDescription}</span>}
          </div>
        </div>

        <PhoneWidget
          save={save}
          deskRef={deskRef}
          visible={phoneVisible}
          openWindowIds={openWindowIds}
          focusedWindowId={focusedWindowId}
          onOpenApp={handleOpenApp}
          nextZ={nextZ}
        />

        {HUB_WINDOW_IDS.map((id) => {
          const win = windows[id];
          if (!win.open) return null;
          const def = HUB_WINDOW_DEFS[id];
          return (
            <HomeWindow
              key={id}
              title={def.title}
              width={def.width}
              left={win.left}
              top={win.top}
              zIndex={win.z}
              collapsed={win.collapsed}
              focused={id === focusedWindowId}
              anchoredDefault={id === 'calendar'}
              deskRef={deskRef}
              onRaise={() => raiseWindow(id)}
              onMove={(left, top) => moveWindow(id, left, top)}
              onToggleCollapse={() => toggleCollapse(id)}
              onClose={() => closeWindow(id)}
            >
              <HubWindowContent
                id={id}
                save={save}
                cityName={cityName}
                onSave={commitSave}
                onSaveWritten={(saved) => {
                  saveRef.current = saved;
                  setSave(saved);
                }}
                onRestoreSave={handleRestoreSave}
                activeScene={activeScene}
                sceneMessageIndex={sceneMessageIndex}
                messageTargetId={messageTargetId}
                onMessageContact={handleMessageContact}
                onClearMessageTarget={() => setMessageTargetId(null)}
              />
            </HomeWindow>
          );
        })}

        <button
          type="button"
          className={styles.phoneFab}
          aria-label={phoneVisible ? 'Hide phone' : 'Show phone'}
          title={phoneVisible ? 'Hide phone' : 'Show phone'}
          aria-pressed={phoneVisible}
          onClick={() => setPhoneVisible(!phoneVisible)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="7" y="3" width="10" height="18" rx="2.5" />
            <path d="M10.5 18h3" />
          </svg>
        </button>
      </div>

      {activeScene && (
        <SceneCastStage
          scene={activeScene}
          cityName={cityName}
          messageIndex={sceneMessageIndex}
          save={save}
        />
      )}

      {activeScene ? (
        <div ref={sceneDockSlotRef} className={styles.sceneDockSlot}>
          <SceneDock
            scene={activeScene}
            save={save}
            cityName={cityName}
            messageIndex={sceneMessageIndex}
            onAdvanceMessage={() =>
              setSceneMessageIndex((current) =>
                Math.min(current + 1, Math.max(0, activeScene.messages.length - 1)),
              )
            }
            onRetreatMessage={() => setSceneMessageIndex((current) => Math.max(current - 1, 0))}
            onNextBeat={handleNextBeat}
            onSave={commitSave}
            onEndScene={handleEndScene}
            ending={sceneEnding}
            advanceSignal={backgroundAdvanceSignal}
          />
        </div>
      ) : (
        <DialogueDock
          save={save}
          cityName={cityName}
          homeName={homeName}
          onSceneStarted={handleSceneStarted}
          onLoadingChange={setSceneLoadingLabel}
          onSave={commitSave}
          checkInError={homeCheckInError}
          onRetryCheckIn={retryHomeCheckIn}
          onWaitUntil={handleWaitUntil}
          onSleep={handleSleep}
          advanceSignal={backgroundAdvanceSignal}
        />
      )}

      {sceneEndReview && activeScene && (
        <SceneEndReview
          summary={sceneEndReview}
          scene={activeScene}
          save={save}
          onApply={handleApplySceneEnd}
          onBack={handleBackFromSceneReview}
        />
      )}

      <SceneLoadingScreen
        label={sceneLoadingLabel}
        error={
          sceneEndError
            ? {
                message: sceneEndError,
                onRetry: handleRetryEndScene,
                onBack: () => setSceneEndError(null),
                onOpenSettings: openSettings,
              }
            : null
        }
      />
    </main>
  );
}
