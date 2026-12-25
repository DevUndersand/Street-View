import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  DEFAULT_ACCENT_COLOR,
  STAT_IDS,
  STAT_LABELS,
  cloneBible,
  createEmptyBible,
  type CharacterBible,
  type StatId,
} from '@/characters/bible';
import { createEmptyCharacterHome } from '@/characters/home';
import {
  DEFAULT_PLACE_ICON,
  PLACE_ICON_IDS,
  PLACE_ICON_LABELS,
  TIME_OF_DAY_IDS,
  TIME_OF_DAY_LABELS,
  normalizeCityRecord,
  normalizePlaceColor,
  type TimeOfDayId,
} from '@/city/city';
import { isImageFile } from '@/city/placeImages';
import { requestErrorMessage } from '@/ai/modelRequest';
import { PlaceIcon } from '@/components/city/PlaceIcon';
import { ColorField } from '@/components/settings/ColorField';
import { Modal } from '@/components/ui/Modal';
import { activeConnection, isConnectionConfigured } from '@/engine/connections';
import { formatMoney } from '@/lib/format';
import {
  clearSetupSession,
  loadSetupSession,
  saveSetupSession,
} from '@/repositories/setupSessionRepo';
import {
  createGameSave,
  listGameSaves,
  saveCardFromSave,
  setActiveSaveId as persistActiveSaveId,
} from '@/repositories/saveRepo';
import { useGame } from '@/store/gameStore';
import { useCharacters } from '@/store/charactersStore';
import { useCity } from '@/store/cityStore';
import { useSettings } from '@/store/settingsStore';
import { useUI } from '@/store/uiStore';
import { normalizeHex, withAlpha } from '@/ui/theme';
import {
  APARTMENT_LIMITS,
  CUSTOM_OPTION_ID,
  CUSTOM_PACE_MAX,
  CUSTOM_TONE_MAX,
  MAX_RUN_PLACES,
  METER_MAX,
  METER_MIN,
  PACES,
  PROTAGONIST_LIMITS,
  PROTAGONIST_RELATIONSHIP_ID,
  SKILL_NAME_MAX,
  SKILL_WORD_MAX,
  STAT_MAX,
  STAT_TOTAL,
  TONES,
  WIZARD_STEPS,
  allErrorMessages,
  buildNewGameSnapshot,
  createSetupDraft,
  editedPlaceIds,
  effectiveSaveTitle,
  hasManualRelationships,
  meterFor,
  normalizeSkillName,
  normalizeStartDate,
  normalizeStartingSkills,
  relationshipFor,
  runPlaceFor,
  runPlaceFromLibrary,
  statQuality,
  stepErrorMessages,
  statsTotal,
  validateSetup,
  withStatValue,
  type ApartmentDraft,
  type MeterDraft,
  type ProtagonistDraft,
  type RelationshipSetting,
  type RunPlaceDraft,
  type SetupDraft,
  type SetupDraftSelection,
  type SetupErrors,
  type WizardStepId,
} from '@/wizard/setup';
import {
  DEFAULT_RELATIONSHIP_DENSITY,
  prefillRelationships,
  relationshipsFromPrefill,
  type PrefillCastMember,
  type RelationshipPrefillProgress,
  type RelationshipPrefillResult,
} from '@/wizard/relationshipPrefill';
import {
  applyGeneratedDetails,
  generationTaskProgress,
  planGenerationPass,
  runGenerationPass,
  runGenerationTask,
  type GenerationProgress,
  type GenerationTask,
} from '@/wizard/generationPass';
import { CharactersStep } from './CharactersStep';
import { CityStep } from './CityStep';
import { GenerateStep } from './GenerateStep';
import { RelationshipsStep } from './RelationshipsStep';
import { ReviewStep } from './ReviewStep';
import { characterName, generationTaskTarget } from './SetupWizardHelpers';
import styles from './SetupWizard.module.css';

type Notice = {
  kind: 'ok' | 'error';
  text: string;
  action?: { label: string; run: () => void };
};
type Dialog = { type: 'prefill-replace' } | null;

/**
 * New Game setup wizard - eight ordered steps configuring a run (The City,
 * Characters, Protagonist, Character Sheet, Tone & Pace, Relationships,
 * Generate, Review). Everything is held in a local draft; the city library and
 * character folders are read once and never modified. Start on Review copies
 * the setup snapshot into the save database and opens the home screen.
 */
export function SetupWizard({ initialSelection }: { initialSelection?: SetupDraftSelection } = {}) {
  const initialSelectionRef = useRef(initialSelection);
  const city = useCity((s) => s.city);
  const loadCity = useCity((s) => s.load);
  const characters = useCharacters((s) => s.records);
  const loadCharacters = useCharacters((s) => s.load);
  const setScreen = useUI((s) => s.setScreen);

  const [draft, setDraft] = useState<SetupDraft | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [stepDir, setStepDir] = useState<'forward' | 'backward'>('forward');
  const [showErrors, setShowErrors] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [focusedPlaceId, setFocusedPlaceId] = useState<string | null>(null);
  const [placeIconOpen, setPlaceIconOpen] = useState(false);
  const [addPlaceOpen, setAddPlaceOpen] = useState(false);
  const [addPlaceSelected, setAddPlaceSelected] = useState<string[]>([]);
  const [addPlaceError, setAddPlaceError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [addCastOpen, setAddCastOpen] = useState(false);
  const [addCastSelected, setAddCastSelected] = useState<string[]>([]);
  const [newSkill, setNewSkill] = useState('');
  const [skillDraftError, setSkillDraftError] = useState<string | null>(null);
  const [selectedCastId, setSelectedCastId] = useState<string | null>(null);
  const [completedTaskIds, setCompletedTaskIds] = useState<string[]>([]);
  const [openTaskIds, setOpenTaskIds] = useState<string[]>([]);
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [generation, setGeneration] = useState<GenerationProgress | null>(null);
  const generationController = useRef<AbortController | null>(null);
  const [prefill, setPrefill] = useState<RelationshipPrefillProgress | null>(null);
  const [relationshipDensity, setRelationshipDensity] = useState<number>(
    DEFAULT_RELATIONSHIP_DENSITY,
  );
  const prefillController = useRef<AbortController | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const libraryCity = useMemo(() => city ?? normalizeCityRecord(null), [city]);
  const placeById = useMemo(
    () => new Map(libraryCity.places.map((place) => [place.id, place])),
    [libraryCity],
  );

  // Load both libraries once, then build the wizard draft from them.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.all([loadCity(), loadCharacters()]);
      if (cancelled) return;
      const cityState = useCity.getState();
      const charState = useCharacters.getState();
      const loadedCity = cityState.city ?? normalizeCityRecord(null);
      const bibles: Record<string, CharacterBible> = {};
      for (const record of charState.records) bibles[record.id] = record.bible;
      // Resume a saved wizard session (unless Main Menu's New Game cleared it).
      const saved = loadSetupSession();
      if (saved) {
        setDraft(saved.draft);
        setStepIndex(saved.stepIndex);
        setFocusedPlaceId(saved.focusedPlaceId);
        setSelectedCastId(saved.selectedCastId);
        const savedPlan = planGenerationPass(saved.draft, loadedCity);
        setCompletedTaskIds(
          saved.completedTaskIds.length > 0
            ? saved.completedTaskIds
            : saved.generateDone
              ? savedPlan.map((task) => task.id)
              : [],
        );
        setRunningTaskId(null);
        setShowErrors(false);
      } else {
        const nextDraft = createSetupDraft(
          loadedCity,
          charState.records.map((record) => record.id),
          Date.now(),
          bibles,
          initialSelectionRef.current,
        );
        setDraft(nextDraft);
        setFocusedPlaceId(loadedCity.places[0]?.id ?? null);
      }
      const loadError = cityState.error ?? charState.error;
      if (loadError) setNotice({ kind: 'error', text: loadError });
    })();
    return () => {
      cancelled = true;
    };
  }, [loadCity, loadCharacters]);

  // Abort any relationship prefill / generation pass on leaving the screen.
  useEffect(
    () => () => {
      prefillController.current?.abort();
      prefillController.current = null;
      generationController.current?.abort();
      generationController.current = null;
    },
    [],
  );

  // Move focus to the new step heading on step changes.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [stepIndex]);

  const step = WIZARD_STEPS[stepIndex]!;

  // While on The City step, expose the focused place's accent as the active
  // location accent (used when "Use Location Accent for UI" is enabled in Settings).
  const setLocationAccent = useUI((state) => state.setLocationAccent);
  useEffect(() => {
    if (!draft || step.id !== 'city') {
      setLocationAccent(null);
      return;
    }
    const selected = draft.placeIds
      .map((id) => placeById.get(id))
      .filter((place): place is NonNullable<typeof place> => Boolean(place));
    const focused =
      (focusedPlaceId ? selected.find((place) => place.id === focusedPlaceId) : undefined) ??
      selected[0] ??
      null;
    if (!focused) {
      setLocationAccent(null);
      return;
    }
    // Prefer the run copy's accent color so a run-only color edit is reflected too.
    const runColor = draft.places[focused.id]?.color;
    setLocationAccent(normalizePlaceColor(runColor ?? focused.color));
  }, [draft, step.id, focusedPlaceId, placeById, setLocationAccent]);
  useEffect(() => () => setLocationAccent(null), [setLocationAccent]);

  const errors: SetupErrors = useMemo(
    () => (draft ? validateSetup(draft, libraryCity) : {}),
    [draft, libraryCity],
  );
  const generationPlan = useMemo(
    () => (draft ? planGenerationPass(draft, libraryCity) : []),
    [draft, libraryCity],
  );
  const generateDone =
    generationPlan.length > 0 && generationPlan.every((task) => completedTaskIds.includes(task.id));
  const selectedCharacters = useMemo(() => {
    if (!draft) return [];
    const selected = new Set(draft.characterIds);
    return characters
      .filter((record) => selected.has(record.id))
      .map((record) => ({
        ...record,
        bible: draft.characters[record.id] ?? record.bible,
      }));
  }, [characters, draft]);

  const openSettings = useUI((state) => state.openSettings);

  const mutate = (updater: (previous: SetupDraft) => SetupDraft): void => {
    setDraft((previous) => (previous ? updater(previous) : previous));
    setNotice(null);
  };

  const patchDraft = (patch: Partial<SetupDraft>): void =>
    mutate((previous) => ({ ...previous, ...patch }));
  const patchCity = (patch: Partial<SetupDraft['city']>): void =>
    mutate((previous) => ({ ...previous, city: { ...previous.city, ...patch } }));
  const patchApartment = (patch: Partial<ApartmentDraft>): void =>
    mutate((previous) => ({ ...previous, apartment: { ...previous.apartment, ...patch } }));
  const patchProtagonist = (patch: Partial<ProtagonistDraft>): void =>
    mutate((previous) => ({
      ...previous,
      protagonist: { ...previous.protagonist, ...patch },
    }));

  const patchRunPlace = (id: string, patch: Partial<RunPlaceDraft>): void =>
    mutate((previous) => {
      const place = placeById.get(id);
      const base: RunPlaceDraft =
        previous.places[id] ??
        (place
          ? runPlaceFromLibrary(place)
          : {
              name: '',
              icon: DEFAULT_PLACE_ICON,
              color: normalizePlaceColor(''),
              summary: '',
              description: '',
              images: [],
              minorCharacters: [],
            });
      return {
        ...previous,
        places: { ...previous.places, [id]: { ...base, ...patch } },
      };
    });

  const resetRunPlace = (id: string): void => {
    const place = placeById.get(id);
    if (!place) return;
    mutate((previous) => ({
      ...previous,
      places: {
        ...previous.places,
        [id]: runPlaceFromLibrary(place),
      },
    }));
  };

  const setRunPlaceImage = (id: string, time: TimeOfDayId, file: File): void => {
    if (!isImageFile(file)) {
      setNotice({ kind: 'error', text: 'Choose an image file for the background.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : null;
      if (!dataUrl) {
        setNotice({ kind: 'error', text: 'Could not read that image file.' });
        return;
      }
      setNotice(null);
      mutate((previous) => {
        const place = placeById.get(id);
        const base = previous.places[id] ?? (place ? runPlaceFromLibrary(place) : null);
        if (!base) return previous;
        const images = [
          ...base.images.filter((image) => image.time !== time),
          { time, name: file.name || `${TIME_OF_DAY_LABELS[time]} background`, dataUrl },
        ].sort((a, b) => TIME_OF_DAY_IDS.indexOf(a.time) - TIME_OF_DAY_IDS.indexOf(b.time));
        return {
          ...previous,
          places: { ...previous.places, [id]: { ...base, images } },
        };
      });
    };
    reader.onerror = () => setNotice({ kind: 'error', text: 'Could not read that image file.' });
    reader.readAsDataURL(file);
  };

  const removeRunPlaceImage = (id: string, time: TimeOfDayId): void => {
    mutate((previous) => {
      const place = placeById.get(id);
      const base = previous.places[id] ?? (place ? runPlaceFromLibrary(place) : null);
      if (!base) return previous;
      return {
        ...previous,
        places: {
          ...previous.places,
          [id]: { ...base, images: base.images.filter((image) => image.time !== time) },
        },
      };
    });
    setNotice(null);
  };

  const openAddPlace = (): void => {
    setAddPlaceSelected([]);
    setAddPlaceError(null);
    setAddPlaceOpen(true);
  };

  const closeAddPlace = (): void => {
    setAddPlaceOpen(false);
    setAddPlaceSelected([]);
    setAddPlaceError(null);
  };

  const togglePlaceSelection = (id: string): void => {
    setAddPlaceError(null);
    setAddPlaceSelected((current) =>
      current.includes(id) ? current.filter((placeId) => placeId !== id) : [...current, id],
    );
  };

  const removePlaceFromRun = (id: string): void => {
    mutate((previous) => ({
      ...previous,
      placeIds: previous.placeIds.filter((placeId) => placeId !== id),
    }));
    setFocusedPlaceId((current) => (current === id ? null : current));
  };

  const addSelectedPlaces = (): void => {
    if (!draft) return;
    const chosen = libraryCity.places
      .map((place) => place.id)
      .filter((id) => addPlaceSelected.includes(id));
    if (chosen.length === 0) return;
    if (draft.placeIds.length + chosen.length > MAX_RUN_PLACES) {
      setAddPlaceError(`Choose at most ${MAX_RUN_PLACES} places for this run.`);
      return;
    }
    mutate((previous) => {
      const selected = new Set(previous.placeIds);
      for (const id of chosen) selected.add(id);
      const placeIds = libraryCity.places
        .map((place) => place.id)
        .filter((placeId) => selected.has(placeId));
      return { ...previous, placeIds };
    });
    setFocusedPlaceId(chosen[0] ?? null);
    closeAddPlace();
  };

  const openAddCast = (): void => {
    setAddCastSelected([]);
    setAddCastOpen(true);
  };

  const closeAddCast = (): void => {
    setAddCastOpen(false);
    setAddCastSelected([]);
  };

  const toggleCastSelection = (id: string): void => {
    setAddCastSelected((current) =>
      current.includes(id) ? current.filter((characterId) => characterId !== id) : [...current, id],
    );
  };

  const addSelectedCharacters = (): void => {
    const chosen = characters
      .map((record) => record.id)
      .filter((id) => addCastSelected.includes(id));
    if (chosen.length === 0) return;
    mutate((previous) => {
      const selected = new Set(previous.characterIds);
      for (const id of chosen) selected.add(id);
      const characterIds = characters
        .map((record) => record.id)
        .filter((characterId) => selected.has(characterId));
      const meters = { ...previous.meters };
      for (const characterId of characterIds) {
        if (!meters[characterId]) meters[characterId] = { affinity: 0, attraction: 0 };
      }
      const runCharacters = { ...previous.characters };
      const characterHomes = { ...(previous.characterHomes ?? {}) };
      const characterCalendars = { ...(previous.characterCalendars ?? {}) };
      const characterSummaries = { ...(previous.characterSummaries ?? {}) };
      for (const id of chosen) {
        if (!runCharacters[id]) {
          const libraryRecord = characters.find((record) => record.id === id);
          runCharacters[id] = cloneBible(libraryRecord?.bible ?? createEmptyBible());
        }
        if (!characterHomes[id]) characterHomes[id] = createEmptyCharacterHome();
        if (!characterCalendars[id]) characterCalendars[id] = [];
        if (typeof characterSummaries[id] !== 'string') characterSummaries[id] = '';
      }
      return {
        ...previous,
        characterIds,
        characters: runCharacters,
        characterHomes,
        characterCalendars,
        characterSummaries,
        meters,
      };
    });
    setSelectedCastId(chosen[0] ?? null);
    closeAddCast();
  };

  const removeCharacter = (id: string): void => {
    mutate((previous) => ({
      ...previous,
      characterIds: previous.characterIds.filter((characterId) => characterId !== id),
    }));
    setSelectedCastId((current) => (current === id ? null : current));
  };

  const setStat = (id: StatId, value: number): void =>
    mutate((previous) => ({
      ...previous,
      stats: withStatValue(previous.stats, id, value, previous.allowOverStatMax === true),
    }));

  const stepStat = (id: StatId, delta: number): void => {
    const raw = draft?.stats[id] ?? 0;
    const base = Number.isFinite(raw) ? Math.trunc(raw) : 0;
    const max = draft?.allowOverStatMax === true ? STAT_MAX : STAT_TOTAL;
    setStat(id, Math.max(0, Math.min(max, base + delta)));
  };

  const addStartingSkill = (): void => {
    if (!draft) return;
    const name = normalizeSkillName(newSkill);
    if (!name) return;
    if (name.length > SKILL_NAME_MAX) {
      setSkillDraftError(`Skill names can be at most ${SKILL_NAME_MAX} characters.`);
      return;
    }
    if (name.split(' ').length > SKILL_WORD_MAX) {
      setSkillDraftError(`Use ${SKILL_WORD_MAX} words or fewer for each starting skill.`);
      return;
    }
    const existing = normalizeStartingSkills(draft.skills);
    if (existing.some((skill) => skill.toLowerCase() === name.toLowerCase())) {
      setSkillDraftError('Starting skills must be unique.');
      return;
    }
    mutate((previous) => ({
      ...previous,
      skills: [...normalizeStartingSkills(previous.skills), name],
    }));
    setNewSkill('');
    setSkillDraftError(null);
  };

  const removeStartingSkill = (name: string): void => {
    mutate((previous) => {
      const skills = normalizeStartingSkills(previous.skills);
      const index = skills.findIndex((skill) => skill.toLowerCase() === name.toLowerCase());
      if (index < 0) return previous;
      skills.splice(index, 1);
      return { ...previous, skills };
    });
    setSkillDraftError(null);
  };

  const setMeter = (characterId: string, patch: Partial<MeterDraft>): void =>
    mutate((previous) => {
      const current = previous.meters[characterId] ?? { affinity: 0, attraction: 0 };
      return {
        ...previous,
        meters: { ...previous.meters, [characterId]: { ...current, ...patch } },
      };
    });

  /** Add or subtract 10 from one starting meter, clamped to -100..+100. */
  const stepMeter = (
    characterId: string,
    field: 'affinity' | 'attraction',
    delta: number,
  ): void => {
    if (!draft) return;
    const current = meterFor(draft, characterId);
    setMeter(characterId, {
      [field]: Math.max(METER_MIN, Math.min(METER_MAX, current[field] + delta)),
    });
  };

  const setRelationship = (
    fromId: string,
    toId: string,
    patch: Partial<RelationshipSetting>,
  ): void =>
    mutate((previous) => {
      const current = relationshipFor(previous, fromId, toId);
      return {
        ...previous,
        relationships: {
          ...previous.relationships,
          [fromId]: { ...(previous.relationships[fromId] ?? {}), [toId]: { ...current, ...patch } },
        },
      };
    });

  const setStartDate = (value: string): void => patchDraft({ startDate: value });

  const goMenu = (): void => {
    prefillController.current?.abort();
    prefillController.current = null;
    generationController.current?.abort();
    generationController.current = null;
    // Keep the player's setup (draft + current step) so Main Menu can resume it.
    if (draft) {
      saveSetupSession({
        draft,
        stepIndex,
        focusedPlaceId,
        selectedCastId,
        generateDone,
        completedTaskIds,
      });
    }
    setScreen('mainMenu');
  };

  const goToStep = (index: number): void => {
    if (prefill || generation) return;
    const target = Math.max(0, Math.min(WIZARD_STEPS.length - 1, index));
    if (target === stepIndex) return;
    if (WIZARD_STEPS[target]?.id === 'review' && !generateDone) return;
    setStepDir(target > stepIndex ? 'forward' : 'backward');
    setShowErrors(false);
    setNotice(null);
    setStepIndex(target);
  };

  const goBackStep = (): void => {
    if (prefill || generation || stepIndex === 0) return;
    setStepDir('backward');
    setShowErrors(false);
    setNotice(null);
    setStepIndex((index) => Math.max(0, index - 1));
  };

  const goNextStep = (): void => {
    if (prefill || generation) return;
    if (step.id === 'generate' && !generateDone) return;
    if (stepErrorMessages(step.id, errors).length > 0) {
      setShowErrors(true);
      return;
    }
    setStepDir('forward');
    setShowErrors(false);
    setNotice(null);
    setStepIndex((index) => Math.min(WIZARD_STEPS.length - 1, index + 1));
  };

  const handleStart = async (): Promise<void> => {
    if (prefill || generation || starting || !draft) return;
    if (!generateDone) {
      const generateIndex = WIZARD_STEPS.findIndex((candidate) => candidate.id === 'generate');
      if (generateIndex >= 0) setStepIndex(generateIndex);
      setNotice({ kind: 'error', text: 'Finish Generate before starting the game.' });
      return;
    }
    if (allErrorMessages(errors).length > 0) {
      const firstInvalid = WIZARD_STEPS.findIndex(
        (candidate) => stepErrorMessages(candidate.id, errors).length > 0,
      );
      if (firstInvalid >= 0) setStepIndex(firstInvalid);
      setShowErrors(true);
      setNotice({ kind: 'error', text: 'Fix the highlighted fields before starting.' });
      return;
    }
    setStarting(true);
    setNotice(null);
    try {
      const now = Date.now();
      const snapshot = buildNewGameSnapshot(draft, libraryCity, now);
      const save = await createGameSave(snapshot, now);
      await persistActiveSaveId(save.id);
      const saves = await listGameSaves();
      useGame.getState().setRecentSaves(saves.map(saveCardFromSave));
      useGame.getState().setActiveSaveId(save.id);
      // The setup has become a save; Main Menu no longer offers to resume it.
      clearSetupSession();
      setScreen('game');
    } catch (caught) {
      setNotice({
        kind: 'error',
        text: requestErrorMessage(caught, 'Could not start the new game.'),
      });
    } finally {
      setStarting(false);
    }
  };

  const applyPrefillResult = (
    result: RelationshipPrefillResult,
    selectedIds: readonly string[],
  ): void => {
    const selectedSet = new Set(selectedIds);
    mutate((previous) => {
      // Replace every cast-to-cast relationship among the selected cast with the
      // proposal, keeping each character's relationship with the protagonist intact.
      const relationships: Record<string, Record<string, RelationshipSetting>> = {};
      for (const [fromId, row] of Object.entries(previous.relationships)) {
        if (!selectedSet.has(fromId)) {
          relationships[fromId] = row;
          continue;
        }
        const kept: Record<string, RelationshipSetting> = {};
        for (const [toId, setting] of Object.entries(row)) {
          if (toId === PROTAGONIST_RELATIONSHIP_ID || !selectedSet.has(toId)) {
            kept[toId] = setting;
          }
        }
        if (Object.keys(kept).length > 0) relationships[fromId] = kept;
      }
      const proposed = relationshipsFromPrefill(result, selectedIds);
      for (const [fromId, row] of Object.entries(proposed)) {
        relationships[fromId] = { ...(relationships[fromId] ?? {}), ...row };
      }
      return { ...previous, relationships };
    });
  };

  const selectedCastForPrefill = (): PrefillCastMember[] => {
    if (!draft) return [];
    const members: PrefillCastMember[] = [];
    for (const id of draft.characterIds) {
      const record = characters.find((item) => item.id === id);
      if (!record) continue;
      const bible = draft.characters[id] ?? record.bible;
      members.push({ id, name: bible.name.trim() || id, bible });
    }
    return members;
  };

  const startPrefill = (): void => {
    if (!draft || prefill) return;
    const cast = selectedCastForPrefill();
    if (cast.length < 2) return;
    const settings = useSettings.getState().settings;
    const connection = activeConnection(settings);
    if (!connection || !isConnectionConfigured(connection)) {
      setDialog(null);
      setNotice({
        kind: 'error',
        text: 'No story engine is connected. Connect a provider in Settings, then try again.',
        action: { label: 'Open Settings', run: () => useUI.getState().openSettings() },
      });
      return;
    }
    setDialog(null);
    setNotice(null);
    const controller = new AbortController();
    prefillController.current = controller;
    setPrefill({ phase: 'deciding' });
    const selectedIds = cast.map((member) => member.id);
    void (async () => {
      try {
        const result = await prefillRelationships({
          connection,
          settings,
          cast,
          density: relationshipDensity,
          city: {
            cityName: draft.city.cityName,
            premise: draft.city.premise,
            tone: draft.tone === 'Custom' ? draft.customTone : draft.tone,
            pace: draft.pace === 'Custom' ? draft.customPace : draft.pace,
          },
          signal: controller.signal,
          onProgress: (progress) => {
            if (!controller.signal.aborted) setPrefill(progress);
          },
        });
        if (controller.signal.aborted) return;
        applyPrefillResult(result, selectedIds);
        const count = result.pairs.length;
        setNotice({
          kind: 'ok',
          text:
            count > 0
              ? `AI proposed starting relationships for ${count} pair${count === 1 ? '' : 's'}.`
              : 'The AI did not propose any existing relationships.',
        });
      } catch (caught) {
        if (controller.signal.aborted) return;
        setNotice({
          kind: 'error',
          text: requestErrorMessage(caught, 'The relationship prefill failed.'),
        });
      } finally {
        if (prefillController.current === controller) prefillController.current = null;
        if (!controller.signal.aborted) setPrefill(null);
      }
    })();
  };

  const requestPrefill = (): void => {
    if (!draft || prefill || selectedCharacters.length < 2) return;
    if (hasManualRelationships(draft)) {
      setDialog({ type: 'prefill-replace' });
      return;
    }
    startPrefill();
  };

  const cancelPrefill = (): void => {
    const controller = prefillController.current;
    if (!controller) return;
    controller.abort();
    prefillController.current = null;
    setPrefill(null);
    setNotice({ kind: 'ok', text: 'Relationship prefill cancelled.' });
  };

  const cancelGeneration = (): void => {
    const controller = generationController.current;
    if (!controller) return;
    // Cancelling aborts only the in-flight request; every task that already
    // finished kept its result in the draft and stays marked done.
    controller.abort();
    generationController.current = null;
    setGeneration(null);
    setRunningTaskId(null);
    setNotice({ kind: 'ok', text: 'Generation cancelled.' });
  };

  const resolveGenerationConnection = () => {
    const settings = useSettings.getState().settings;
    const connection = activeConnection(settings);
    if (!connection || !isConnectionConfigured(connection)) {
      setNotice({
        kind: 'error',
        text: 'No story engine is connected. Connect a provider in Settings, then try again.',
        action: { label: 'Open Settings', run: () => useUI.getState().openSettings() },
      });
      return null;
    }
    return { settings, connection };
  };

  const startGeneration = (): void => {
    if (!draft || generation) return;
    const resolved = resolveGenerationConnection();
    if (!resolved) return;
    const { settings, connection } = resolved;
    setNotice(null);
    setOpenTaskIds([]);
    setRunningTaskId(null);
    const controller = new AbortController();
    generationController.current = controller;
    const sourceDraft = draft;
    const sourcePlan = planGenerationPass(sourceDraft, libraryCity);
    // Resume after a cancelled pass: skip tasks that already kept a result.
    const completedSet = new Set(completedTaskIds);
    const pendingPlan = sourcePlan.filter((task) => !completedSet.has(task.id));
    const runPlan = pendingPlan.length > 0 ? pendingPlan : sourcePlan;
    const skipTaskIds =
      pendingPlan.length > 0
        ? sourcePlan.filter((task) => completedSet.has(task.id)).map((task) => task.id)
        : [];
    setGeneration(
      runPlan[0]
        ? generationTaskProgress(runPlan[0])
        : { stage: 'places', label: 'Starting generation...' },
    );
    void (async () => {
      try {
        await runGenerationPass({
          connection,
          settings,
          draft: sourceDraft,
          city: libraryCity,
          signal: controller.signal,
          skipTaskIds,
          onProgress: (progress) => {
            if (!controller.signal.aborted) setGeneration(progress);
          },
          // Apply each finished task immediately so cancelling later keeps it.
          onTaskComplete: (outcome, task) => {
            if (controller.signal.aborted) return;
            setDraft((previous) =>
              previous ? applyGeneratedDetails(previous, outcome.details) : previous,
            );
            setCompletedTaskIds((previous) =>
              previous.includes(task.id) ? previous : [...previous, task.id],
            );
          },
        });
        if (controller.signal.aborted) return;
        setCompletedTaskIds(sourcePlan.map((task) => task.id));
        setNotice({ kind: 'ok', text: 'Details generated — Review is ready.' });
      } catch (caught) {
        if (controller.signal.aborted) return;
        setNotice({
          kind: 'error',
          text: requestErrorMessage(caught, 'The generation pass failed.'),
        });
      } finally {
        if (generationController.current === controller) generationController.current = null;
        if (!controller.signal.aborted) {
          setGeneration(null);
          setRunningTaskId(null);
        }
      }
    })();
  };

  const startTaskGeneration = (task: GenerationTask): void => {
    if (!draft || generation) return;
    const resolved = resolveGenerationConnection();
    if (!resolved) return;
    const { settings, connection } = resolved;
    setNotice(null);
    const controller = new AbortController();
    generationController.current = controller;
    const sourceDraft = draft;
    const wasDone = completedTaskIds.includes(task.id);
    const target = generationTaskTarget(task);
    setRunningTaskId(task.id);
    setGeneration(generationTaskProgress(task));
    void (async () => {
      try {
        const outcome = await runGenerationTask({
          connection,
          settings,
          draft: sourceDraft,
          city: libraryCity,
          signal: controller.signal,
          task,
          onProgress: (progress) => {
            if (!controller.signal.aborted) setGeneration(progress);
          },
        });
        if (controller.signal.aborted) return;
        setDraft((previous) =>
          previous ? applyGeneratedDetails(previous, outcome.details) : previous,
        );
        setCompletedTaskIds((previous) =>
          previous.includes(task.id) ? previous : [...previous, task.id],
        );
        setNotice({
          kind: 'ok',
          text: `${wasDone ? 'Regenerated' : 'Generated'} ${target}.`,
        });
      } catch (caught) {
        if (controller.signal.aborted) return;
        setNotice({
          kind: 'error',
          text: requestErrorMessage(caught, 'The generation request failed.'),
        });
      } finally {
        if (generationController.current === controller) generationController.current = null;
        if (!controller.signal.aborted) {
          setGeneration(null);
          setRunningTaskId(null);
        }
      }
    })();
  };

  const stepCode = String(stepIndex + 1).padStart(2, '0');
  const totalCode = String(WIZARD_STEPS.length).padStart(2, '0');

  const topBar = (
    <header className={styles.topBar}>
      <div className={styles.topLeft}>
        <button type="button" className={styles.backBtn} onClick={goMenu}>
          <span className={styles.unskew}>
            <span aria-hidden="true">← </span>Main Menu
          </span>
        </button>
        <div className={styles.titlePlate}>
          <span className={styles.titleKicker} aria-hidden="true">
            BRIEFING // {stepCode}
          </span>
          <h1 className={styles.pageTitle}>New Game</h1>
        </div>
      </div>
      <div className={styles.topActions}>
        {draft && (
          <div className={styles.progressGroup}>
            <div className={styles.progressPips} aria-hidden="true">
              {WIZARD_STEPS.map((item, idx) => (
                <span
                  key={item.id}
                  className={`${styles.progressPip} ${
                    idx < stepIndex
                      ? styles.progressPipDone
                      : idx === stepIndex
                        ? styles.progressPipCurrent
                        : ''
                  }`}
                />
              ))}
            </div>
            <span className={styles.stepCounter}>
              Step {stepIndex + 1} of {WIZARD_STEPS.length}
            </span>
          </div>
        )}
        <button
          type="button"
          className={styles.btnGhost}
          onClick={openSettings}
          title="Open Settings"
        >
          <span className={styles.unskew}>Settings</span>
        </button>
      </div>
    </header>
  );

  const backdrop = (
    <div className={styles.backdrop} aria-hidden="true">
      <div className={styles.backdropBeam} />
      <div className={styles.backdropLines} />
      <div key={step.id} className={styles.backdropWatermark}>
        {stepCode} // {step.label}
      </div>
    </div>
  );

  if (!draft) {
    return (
      <main className={styles.screen} aria-label="New Game setup">
        {backdrop}
        {topBar}
        <div className={styles.loading} role="status">
          <span className={styles.loadingSpinner} aria-hidden="true" />
          <p className={styles.loadingText}>Loading the new game setup…</p>
        </div>
      </main>
    );
  }

  const visibleField = <K extends keyof SetupErrors>(key: K): SetupErrors[K] | undefined =>
    showErrors ? errors[key] : undefined;
  const stepMessages = showErrors ? stepErrorMessages(step.id, errors) : [];
  const selectedPlaceRecords = draft.placeIds
    .map((id) => placeById.get(id))
    .filter((place): place is NonNullable<typeof place> => Boolean(place));
  const focusedPlace =
    (focusedPlaceId
      ? selectedPlaceRecords.find((place) => place.id === focusedPlaceId)
      : undefined) ??
    selectedPlaceRecords[0] ??
    null;
  const availablePlaces = libraryCity.places.filter((place) => !draft.placeIds.includes(place.id));
  const availableCast = characters.filter((record) => !draft.characterIds.includes(record.id));
  const selectedCast =
    selectedCharacters.find((record) => record.id === selectedCastId) ??
    selectedCharacters[0] ??
    null;
  const normalizedDate = normalizeStartDate(draft.startDate);
  const dateFellBack = draft.startDate.trim() !== normalizedDate;
  const runCityName = draft.city.cityName.trim() || libraryCity.cityName;
  const savedTitle = effectiveSaveTitle(draft, runCityName);
  const editedIds = editedPlaceIds(draft, libraryCity);
  const editedNames = editedIds
    .map((id) => placeById.get(id))
    .filter((place): place is NonNullable<typeof place> => Boolean(place))
    .map((place) => runPlaceFor(draft, place).name.trim() || place.name);
  const statValues = STAT_IDS.map((id) => draft.stats[id]);
  const statTotalNow = statsTotal(draft.stats);
  const selectedSkills = normalizeStartingSkills(draft.skills);
  const prefillRunning = prefill !== null;
  const generateRunning = generation !== null;
  const navBusy = prefillRunning || generateRunning;

  const renderApartmentSection = () => (
    <section
      className={`${styles.section} ${styles.bentoCard}`}
      aria-labelledby="wizard-apartment-title"
    >
      <div className={styles.bentoKickerRow} aria-hidden="true">
        <span className={styles.bentoKicker}>02 // STARTING RESIDENCE</span>
        <span className={styles.bentoLine} />
      </div>
      <div className={styles.sectionHead}>
        <h3 id="wizard-apartment-title" className={styles.sectionTitle}>
          First home
        </h3>
        <span className={styles.leaseBadge} aria-hidden="true">
          <span>
            {Number.isFinite(draft.apartment.rent) ? formatMoney(draft.apartment.rent) : '$—'} / WK
          </span>
        </span>
      </div>
      <div className={styles.leaseStrip} aria-hidden="true">
        <span className={styles.leaseTitle}>{draft.apartment.name.trim() || 'Unnamed home'}</span>
        <span className={styles.leaseMeta}>FIRST RENT DUE DAY 8</span>
      </div>
      <div className={styles.formGrid}>
        <div className={styles.field}>
          <label htmlFor="apartment-name" className={styles.fieldLabel}>
            Name
            <span className={styles.req} aria-hidden="true">
              {' '}
              *
            </span>
          </label>
          <input
            id="apartment-name"
            className={`${styles.input} ${visibleField('apartmentName') ? styles.invalid : ''}`}
            type="text"
            value={draft.apartment.name}
            maxLength={APARTMENT_LIMITS.name}
            autoComplete="off"
            spellCheck={false}
            aria-label="Apartment name"
            aria-invalid={visibleField('apartmentName') ? true : undefined}
            aria-describedby={visibleField('apartmentName') ? 'apartment-name-error' : undefined}
            onChange={(event) => patchApartment({ name: event.target.value })}
          />
          {visibleField('apartmentName') && (
            <p id="apartment-name-error" className={styles.fieldError} role="alert">
              {visibleField('apartmentName')}
            </p>
          )}
        </div>
        <div className={styles.field}>
          <label htmlFor="apartment-rent" className={styles.fieldLabel}>
            Weekly rent ($)
            <span className={styles.req} aria-hidden="true">
              {' '}
              *
            </span>
          </label>
          <input
            id="apartment-rent"
            className={`${styles.input} ${visibleField('apartmentRent') ? styles.invalid : ''}`}
            type="number"
            min={APARTMENT_LIMITS.rentMin}
            max={APARTMENT_LIMITS.rentMax}
            step={1}
            value={Number.isFinite(draft.apartment.rent) ? draft.apartment.rent : ''}
            aria-invalid={visibleField('apartmentRent') ? true : undefined}
            aria-describedby={visibleField('apartmentRent') ? 'apartment-rent-error' : undefined}
            onChange={(event) => {
              const raw = event.target.value;
              patchApartment({
                rent: raw.trim() === '' ? Number.NaN : Number(raw),
              });
            }}
          />
          {visibleField('apartmentRent') && (
            <p id="apartment-rent-error" className={styles.fieldError} role="alert">
              {visibleField('apartmentRent')}
            </p>
          )}
        </div>
        <div className={`${styles.field} ${styles.spanFull}`}>
          <div className={styles.fieldHead}>
            <label htmlFor="apartment-summary" className={styles.fieldLabel}>
              Apartment summary
              <span className={styles.req} aria-hidden="true">
                {' '}
                *
              </span>
            </label>
            <span className={styles.countdown}>
              {Math.max(0, APARTMENT_LIMITS.summary - draft.apartment.summary.length)} left
            </span>
          </div>
          <textarea
            id="apartment-summary"
            className={`${styles.textarea} ${
              visibleField('apartmentSummary') ? styles.invalid : ''
            }`}
            rows={3}
            value={draft.apartment.summary}
            maxLength={APARTMENT_LIMITS.summary}
            spellCheck={false}
            aria-invalid={visibleField('apartmentSummary') ? true : undefined}
            aria-describedby={
              visibleField('apartmentSummary') ? 'apartment-summary-error' : undefined
            }
            onChange={(event) => patchApartment({ summary: event.target.value })}
          />
          {visibleField('apartmentSummary') && (
            <p id="apartment-summary-error" className={styles.fieldError} role="alert">
              {visibleField('apartmentSummary')}
            </p>
          )}
        </div>
        <div className={`${styles.field} ${styles.spanFull}`}>
          <div className={styles.fieldHead}>
            <label htmlFor="apartment-description" className={styles.fieldLabel}>
              Apartment description
              <span className={styles.req} aria-hidden="true">
                {' '}
                *
              </span>
            </label>
            <span className={styles.countdown}>
              {Math.max(0, APARTMENT_LIMITS.description - draft.apartment.description.length)} left
            </span>
          </div>
          <textarea
            id="apartment-description"
            className={`${styles.textarea} ${styles.textareaTall} ${
              visibleField('apartmentDescription') ? styles.invalid : ''
            }`}
            rows={5}
            value={draft.apartment.description}
            maxLength={APARTMENT_LIMITS.description}
            spellCheck={false}
            aria-invalid={visibleField('apartmentDescription') ? true : undefined}
            aria-describedby={
              visibleField('apartmentDescription') ? 'apartment-description-error' : undefined
            }
            onChange={(event) => patchApartment({ description: event.target.value })}
          />
          {visibleField('apartmentDescription') && (
            <p id="apartment-description-error" className={styles.fieldError} role="alert">
              {visibleField('apartmentDescription')}
            </p>
          )}
        </div>
      </div>
    </section>
  );

  const renderStep = (stepId: WizardStepId) => {
    switch (stepId) {
      /* --------------------------------------------------------------- city */
      case 'city':
        return (
          <CityStep
            draft={draft}
            libraryCity={libraryCity}
            selectedPlaceRecords={selectedPlaceRecords}
            focusedPlace={focusedPlace}
            showErrors={showErrors}
            dateFellBack={dateFellBack}
            cityNameError={visibleField('cityName')}
            premiseError={visibleField('cityPremise')}
            styleGuideError={visibleField('cityStyleGuide')}
            openingError={visibleField('cityOpening')}
            placesError={visibleField('places')}
            placeErrors={showErrors ? (errors.placeErrors ?? {}) : {}}
            patchCity={patchCity}
            setStartDate={setStartDate}
            openAddPlace={openAddPlace}
            setFocusedPlaceId={setFocusedPlaceId}
            setPlaceIconOpen={setPlaceIconOpen}
            resetRunPlace={resetRunPlace}
            removePlaceFromRun={removePlaceFromRun}
            patchRunPlace={patchRunPlace}
            setRunPlaceImage={setRunPlaceImage}
            removeRunPlaceImage={removeRunPlaceImage}
          />
        );

      /* --------------------------------------------------------- characters */
      case 'characters':
        return (
          <CharactersStep
            draft={draft}
            characters={characters}
            selectedCharacters={selectedCharacters}
            selectedCast={selectedCast}
            castError={visibleField('cast')}
            setSelectedCastId={setSelectedCastId}
            removeCharacter={removeCharacter}
            mutate={mutate}
          />
        );

      /* -------------------------------------------------------- protagonist */
      case 'protagonist': {
        const ageError = visibleField('protagonistAge');
        const colorError = visibleField('protagonistColor');
        const safeColor = normalizeHex(draft.protagonist.accentColor) ?? DEFAULT_ACCENT_COLOR;
        const protagPreviewName = draft.protagonist.name.trim() || 'Unnamed';
        const protagInitial = (protagPreviewName[0] ?? '?').toUpperCase();
        const protagMeta = [
          draft.protagonist.age !== null && Number.isFinite(draft.protagonist.age)
            ? `AGE ${draft.protagonist.age}`
            : null,
          draft.protagonist.pronouns.trim()
            ? draft.protagonist.pronouns.trim().toUpperCase()
            : 'YOU',
        ]
          .filter(Boolean)
          .join(' // ');
        return (
          <div className={styles.bentoSplit}>
            <section
              className={`${styles.section} ${styles.bentoCard}`}
              aria-label="Protagonist"
              style={{ '--item-accent': safeColor } as CSSProperties}
            >
              <div className={styles.bentoKickerRow} aria-hidden="true">
                <span className={styles.bentoKicker}>01 // PROTAGONIST DOSSIER</span>
                <span className={styles.bentoLine} />
              </div>

              <div className={styles.protagSpotlight} aria-hidden="true">
                <span
                  className={styles.spotlightCrest}
                  style={{
                    color: safeColor,
                    borderColor: withAlpha(safeColor, 0.7),
                    background: withAlpha(safeColor, 0.16),
                  }}
                >
                  <span>{protagInitial}</span>
                </span>
                <div className={styles.spotlightCopy}>
                  <span className={styles.spotlightName}>{protagPreviewName}</span>
                  <span className={styles.spotlightMeta}>{protagMeta}</span>
                </div>
                <span
                  className={styles.speakerPreview}
                  style={{
                    borderColor: withAlpha(safeColor, 0.65),
                    color: safeColor,
                    background: withAlpha(safeColor, 0.14),
                  }}
                >
                  <span>YOU</span>
                </span>
              </div>

              <div className={styles.formGrid}>
                <div className={styles.field}>
                  <label htmlFor="protagonist-name" className={styles.fieldLabel}>
                    Name
                  </label>
                  <input
                    id="protagonist-name"
                    className={`${styles.input} ${
                      visibleField('protagonistName') ? styles.invalid : ''
                    }`}
                    type="text"
                    value={draft.protagonist.name}
                    maxLength={PROTAGONIST_LIMITS.name}
                    placeholder="unnamed"
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={visibleField('protagonistName') ? true : undefined}
                    aria-describedby={
                      visibleField('protagonistName') ? 'protagonist-name-error' : undefined
                    }
                    onChange={(event) => patchProtagonist({ name: event.target.value })}
                  />
                  {visibleField('protagonistName') && (
                    <p id="protagonist-name-error" className={styles.fieldError} role="alert">
                      {visibleField('protagonistName')}
                    </p>
                  )}
                </div>
                <div className={styles.field}>
                  <label htmlFor="protagonist-age" className={styles.fieldLabel}>
                    Age
                  </label>
                  <input
                    id="protagonist-age"
                    className={`${styles.input} ${ageError ? styles.invalid : ''}`}
                    type="number"
                    min={PROTAGONIST_LIMITS.ageMin}
                    max={PROTAGONIST_LIMITS.ageMax}
                    step={1}
                    value={
                      draft.protagonist.age !== null && Number.isFinite(draft.protagonist.age)
                        ? draft.protagonist.age
                        : ''
                    }
                    placeholder="optional"
                    aria-invalid={ageError ? true : undefined}
                    aria-describedby={ageError ? 'protagonist-age-error' : undefined}
                    onChange={(event) => {
                      const raw = event.target.value;
                      patchProtagonist({ age: raw.trim() === '' ? null : Number(raw) });
                    }}
                  />
                  {ageError && (
                    <p id="protagonist-age-error" className={styles.fieldError} role="alert">
                      {ageError}
                    </p>
                  )}
                </div>
                <div className={styles.field}>
                  <label htmlFor="protagonist-pronouns" className={styles.fieldLabel}>
                    Pronouns
                  </label>
                  <input
                    id="protagonist-pronouns"
                    className={`${styles.input} ${
                      visibleField('protagonistPronouns') ? styles.invalid : ''
                    }`}
                    type="text"
                    value={draft.protagonist.pronouns}
                    maxLength={PROTAGONIST_LIMITS.pronouns}
                    placeholder="you"
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={visibleField('protagonistPronouns') ? true : undefined}
                    aria-describedby={
                      visibleField('protagonistPronouns') ? 'protagonist-pronouns-error' : undefined
                    }
                    onChange={(event) => patchProtagonist({ pronouns: event.target.value })}
                  />
                  {visibleField('protagonistPronouns') && (
                    <p id="protagonist-pronouns-error" className={styles.fieldError} role="alert">
                      {visibleField('protagonistPronouns')}
                    </p>
                  )}
                </div>
                <div className={styles.field}>
                  <ColorField
                    id="protagonist-accent"
                    label="Accent color"
                    hint="Used for the protagonist’s “You” speaker label."
                    value={safeColor}
                    onPreview={(hex) => patchProtagonist({ accentColor: hex })}
                  />
                  {colorError && (
                    <p className={styles.fieldError} role="alert">
                      {colorError}
                    </p>
                  )}
                </div>
                <div className={`${styles.field} ${styles.spanFull}`}>
                  <div className={styles.fieldHead}>
                    <label htmlFor="protagonist-appearance" className={styles.fieldLabel}>
                      Physical appearance
                    </label>
                    <span className={styles.countdown}>
                      {Math.max(
                        0,
                        PROTAGONIST_LIMITS.appearance - draft.protagonist.appearance.length,
                      )}{' '}
                      left
                    </span>
                  </div>
                  <textarea
                    id="protagonist-appearance"
                    className={`${styles.textarea} ${
                      visibleField('protagonistAppearance') ? styles.invalid : ''
                    }`}
                    rows={3}
                    value={draft.protagonist.appearance}
                    maxLength={PROTAGONIST_LIMITS.appearance}
                    placeholder="What people see at a glance — build, hair, clothes, the way they carry themselves…"
                    spellCheck={false}
                    aria-invalid={visibleField('protagonistAppearance') ? true : undefined}
                    aria-describedby={
                      visibleField('protagonistAppearance')
                        ? 'protagonist-appearance-error'
                        : undefined
                    }
                    onChange={(event) => patchProtagonist({ appearance: event.target.value })}
                  />
                  {visibleField('protagonistAppearance') && (
                    <p id="protagonist-appearance-error" className={styles.fieldError} role="alert">
                      {visibleField('protagonistAppearance')}
                    </p>
                  )}
                </div>
                <div className={`${styles.field} ${styles.spanFull}`}>
                  <div className={styles.fieldHead}>
                    <label htmlFor="protagonist-bio" className={styles.fieldLabel}>
                      Bio
                    </label>
                    <span className={styles.countdown}>
                      {Math.max(0, PROTAGONIST_LIMITS.bio - draft.protagonist.bio.length)} left
                    </span>
                  </div>
                  <textarea
                    id="protagonist-bio"
                    className={`${styles.textarea} ${
                      visibleField('protagonistBio') ? styles.invalid : ''
                    }`}
                    rows={3}
                    value={draft.protagonist.bio}
                    maxLength={PROTAGONIST_LIMITS.bio}
                    placeholder="A few lines about who they are and what brought them here…"
                    spellCheck={false}
                    aria-invalid={visibleField('protagonistBio') ? true : undefined}
                    aria-describedby={
                      visibleField('protagonistBio') ? 'protagonist-bio-error' : undefined
                    }
                    onChange={(event) => patchProtagonist({ bio: event.target.value })}
                  />
                  {visibleField('protagonistBio') && (
                    <p id="protagonist-bio-error" className={styles.fieldError} role="alert">
                      {visibleField('protagonistBio')}
                    </p>
                  )}
                </div>
              </div>
            </section>
            {renderApartmentSection()}
          </div>
        );
      }

      /* ----------------------------------------------------- character sheet */
      case 'sheet': {
        const statsError = visibleField('stats');
        const skillsError = visibleField('skills');
        const allowOverStatMax = draft.allowOverStatMax === true;
        const budgetPct = Math.min(100, Math.max(0, (statTotalNow / STAT_TOTAL) * 100));
        const budgetOver = statTotalNow > STAT_TOTAL;
        const budgetExact = statTotalNow === STAT_TOTAL;
        return (
          <div className={styles.sheetSplit}>
            <section
              className={`${styles.section} ${styles.bentoCard}`}
              aria-labelledby="wizard-stats-title"
            >
              <div className={styles.bentoKickerRow} aria-hidden="true">
                <span className={styles.bentoKicker}>01 // ATTRIBUTE ALLOCATION</span>
                <span className={styles.bentoLine} />
              </div>
              <div className={styles.sectionHead}>
                <h3 id="wizard-stats-title" className={styles.sectionTitle}>
                  Starting stats
                </h3>
                <div className={styles.statSummary}>
                  <label className={styles.statOverMax}>
                    <input
                      type="checkbox"
                      checked={allowOverStatMax}
                      onChange={(event) => patchDraft({ allowOverStatMax: event.target.checked })}
                    />
                    <span>Allow stats over maximum</span>
                  </label>
                  <span
                    className={`${styles.statTotal} ${
                      budgetOver ? styles.statTotalOver : budgetExact ? styles.statTotalExact : ''
                    }`}
                    data-testid="stat-total"
                  >
                    Total {statTotalNow} / {STAT_TOTAL}
                  </span>
                </div>
              </div>
              <div className={styles.budgetGauge} aria-hidden="true">
                <span
                  className={`${styles.budgetGaugeFill} ${
                    budgetOver ? styles.budgetGaugeOver : budgetExact ? styles.budgetGaugeExact : ''
                  }`}
                  style={{ width: `${budgetPct}%` }}
                />
              </div>
              <div className={styles.statRows}>
                {STAT_IDS.map((id) => {
                  const label = STAT_LABELS[id];
                  const rawValue = draft.stats[id];
                  const value = Number.isFinite(rawValue)
                    ? Math.max(0, Math.min(STAT_MAX, Math.round(rawValue)))
                    : 0;
                  return (
                    <div key={id} className={styles.statRow}>
                      <div className={styles.statBarWrap}>
                        <div className={styles.statBar} aria-hidden="true">
                          <span className={styles.statBarFill} style={{ width: `${value}%` }} />
                        </div>
                        <input
                          className={styles.statRange}
                          type="range"
                          min={0}
                          max={100}
                          step={1}
                          value={value}
                          aria-label={`Adjust ${label}`}
                          aria-valuetext={`${statQuality(rawValue)} ${label.toLowerCase()}`}
                          onChange={(event) => setStat(id, Number(event.target.value))}
                        />
                      </div>
                      <span className={styles.statWord}>
                        {statQuality(rawValue)} {label.toLowerCase()}
                      </span>
                      <button
                        type="button"
                        className={styles.stepperBtn}
                        aria-label={`Decrease ${label}`}
                        disabled={value <= 0}
                        onClick={() => stepStat(id, -1)}
                      >
                        −
                      </button>
                      <input
                        className={styles.statInput}
                        type="number"
                        aria-label={label}
                        min={0}
                        max={100}
                        step={1}
                        value={Number.isFinite(rawValue) ? rawValue : ''}
                        onChange={(event) => {
                          const raw = event.target.value;
                          setStat(id, raw.trim() === '' ? 0 : Number(raw));
                        }}
                      />
                      <button
                        type="button"
                        className={styles.stepperBtn}
                        aria-label={`Increase ${label}`}
                        disabled={value >= (allowOverStatMax ? STAT_MAX : STAT_TOTAL)}
                        onClick={() => stepStat(id, 1)}
                      >
                        +
                      </button>
                    </div>
                  );
                })}
              </div>
              {statsError && (
                <p className={styles.fieldError} role="alert">
                  {statsError}
                </p>
              )}
            </section>

            <section
              className={`${styles.section} ${styles.bentoCard}`}
              aria-labelledby="wizard-skills-title"
            >
              <div className={styles.bentoKickerRow} aria-hidden="true">
                <span className={styles.bentoKicker}>02 // STARTING LOADOUT</span>
                <span className={styles.bentoLine} />
              </div>
              <div className={styles.sectionHead}>
                <h3 id="wizard-skills-title" className={styles.sectionTitle}>
                  Starting skills
                </h3>
                <span className={styles.countPill} aria-hidden="true">
                  {selectedSkills.length} EQUIPPED
                </span>
              </div>
              <form
                className={styles.field}
                onSubmit={(event) => {
                  event.preventDefault();
                  addStartingSkill();
                }}
              >
                <label htmlFor="starting-skill-input" className={styles.fieldLabel}>
                  Add a skill
                </label>
                <div className={styles.skillComposer}>
                  <input
                    id="starting-skill-input"
                    className={`${styles.input} ${styles.skillComposerInput}`}
                    type="text"
                    value={newSkill}
                    maxLength={SKILL_NAME_MAX}
                    placeholder="e.g. Cooking"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => {
                      setNewSkill(event.target.value);
                      if (skillDraftError) setSkillDraftError(null);
                    }}
                  />
                  <button
                    type="submit"
                    className={styles.skillAddBtn}
                    disabled={newSkill.trim().length === 0}
                  >
                    Add skill
                  </button>
                </div>
              </form>
              {skillDraftError && (
                <p className={styles.fieldError} role="alert">
                  {skillDraftError}
                </p>
              )}
              {selectedSkills.length === 0 ? (
                <p className={styles.emptyNote}>No starting skills yet. Add one above.</p>
              ) : (
                <ul className={styles.skillList} aria-label="Starting skills">
                  {selectedSkills.map((name) => (
                    <li key={name.toLowerCase()} className={styles.skillRow}>
                      <span className={styles.skillName}>{name}</span>
                      <span className={styles.skillLevel}>Beginner</span>
                      <button
                        type="button"
                        className={styles.skillRemoveBtn}
                        onClick={() => removeStartingSkill(name)}
                        aria-label={`Remove ${name}`}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {skillsError && (
                <p className={styles.fieldError} role="alert">
                  {skillsError}
                </p>
              )}
            </section>
          </div>
        );
      }

      /* --------------------------------------------------------------- tone */
      case 'tone': {
        const toneError = visibleField('tone');
        const paceError = visibleField('pace');
        const customTone = draft.tone === CUSTOM_OPTION_ID;
        const customPace = draft.pace === CUSTOM_OPTION_ID;
        return (
          <div className={styles.vibeStack}>
            <fieldset className={`${styles.choiceGroup} ${styles.bentoCard}`}>
              <div className={styles.bentoKickerRow} aria-hidden="true">
                <span className={styles.bentoKicker}>01 // STORY TONE</span>
                <span className={styles.bentoLine} />
              </div>
              <legend className={styles.sectionTitle}>Tone</legend>
              <div className={styles.choiceGrid}>
                {TONES.map((tone) => {
                  const checked = draft.tone === tone.id;
                  return (
                    <label
                      key={tone.id}
                      className={`${styles.choiceCard} ${checked ? styles.choiceCardOn : ''}`}
                    >
                      <input
                        type="radio"
                        name="wizard-tone"
                        className={styles.srOnly}
                        value={tone.id}
                        checked={checked}
                        onChange={() => patchDraft({ tone: tone.id })}
                      />
                      <span className={styles.choiceTitle}>{tone.label}</span>
                      <span className={styles.choiceDesc}>{tone.description}</span>
                    </label>
                  );
                })}
                <label className={`${styles.choiceCard} ${customTone ? styles.choiceCardOn : ''}`}>
                  <input
                    type="radio"
                    name="wizard-tone"
                    className={styles.srOnly}
                    value={CUSTOM_OPTION_ID}
                    checked={customTone}
                    onChange={() => patchDraft({ tone: CUSTOM_OPTION_ID })}
                  />
                  <span className={styles.choiceTitle}>Write your own</span>
                  <span className={styles.choiceDesc}>Set the tone in your own words.</span>
                </label>
              </div>
              {customTone && (
                <div className={styles.field}>
                  <div className={styles.fieldHead}>
                    <label htmlFor="wizard-custom-tone" className={styles.fieldLabel}>
                      Custom tone
                    </label>
                    <span className={styles.countdown}>
                      {Math.max(0, CUSTOM_TONE_MAX - draft.customTone.length)} left
                    </span>
                  </div>
                  <textarea
                    id="wizard-custom-tone"
                    className={`${styles.textarea} ${toneError ? styles.invalid : ''}`}
                    rows={3}
                    value={draft.customTone}
                    maxLength={CUSTOM_TONE_MAX}
                    placeholder="Describe the tone for this run"
                    spellCheck={false}
                    aria-invalid={toneError ? true : undefined}
                    onChange={(event) => patchDraft({ customTone: event.target.value })}
                  />
                </div>
              )}
              {toneError && (
                <p className={styles.fieldError} role="alert">
                  {toneError}
                </p>
              )}
            </fieldset>

            <fieldset className={`${styles.choiceGroup} ${styles.bentoCard}`}>
              <div className={styles.bentoKickerRow} aria-hidden="true">
                <span className={styles.bentoKicker}>02 // STORY PACE</span>
                <span className={styles.bentoLine} />
              </div>
              <legend className={styles.sectionTitle}>Pace</legend>
              <div className={styles.choiceGrid}>
                {PACES.map((pace) => {
                  const checked = draft.pace === pace.id;
                  return (
                    <label
                      key={pace.id}
                      className={`${styles.choiceCard} ${checked ? styles.choiceCardOn : ''}`}
                    >
                      <input
                        type="radio"
                        name="wizard-pace"
                        className={styles.srOnly}
                        value={pace.id}
                        checked={checked}
                        onChange={() => patchDraft({ pace: pace.id })}
                      />
                      <span className={styles.choiceTitle}>{pace.label}</span>
                      <span className={styles.choiceDesc}>{pace.description}</span>
                    </label>
                  );
                })}
                <label className={`${styles.choiceCard} ${customPace ? styles.choiceCardOn : ''}`}>
                  <input
                    type="radio"
                    name="wizard-pace"
                    className={styles.srOnly}
                    value={CUSTOM_OPTION_ID}
                    checked={customPace}
                    onChange={() => patchDraft({ pace: CUSTOM_OPTION_ID })}
                  />
                  <span className={styles.choiceTitle}>Write your own</span>
                  <span className={styles.choiceDesc}>Set the pace in your own words.</span>
                </label>
              </div>
              {customPace && (
                <div className={styles.field}>
                  <div className={styles.fieldHead}>
                    <label htmlFor="wizard-custom-pace" className={styles.fieldLabel}>
                      Custom pace
                    </label>
                    <span className={styles.countdown}>
                      {Math.max(0, CUSTOM_PACE_MAX - draft.customPace.length)} left
                    </span>
                  </div>
                  <textarea
                    id="wizard-custom-pace"
                    className={`${styles.textarea} ${paceError ? styles.invalid : ''}`}
                    rows={3}
                    value={draft.customPace}
                    maxLength={CUSTOM_PACE_MAX}
                    placeholder="Describe the pace for this run"
                    spellCheck={false}
                    aria-invalid={paceError ? true : undefined}
                    onChange={(event) => patchDraft({ customPace: event.target.value })}
                  />
                </div>
              )}
              {paceError && (
                <p className={styles.fieldError} role="alert">
                  {paceError}
                </p>
              )}
            </fieldset>
          </div>
        );
      }

      /* ------------------------------------------------------ relationships */
      case 'relationships':
        return (
          <RelationshipsStep
            draft={draft}
            selectedCharacters={selectedCharacters}
            selectedCast={selectedCast}
            prefill={prefill}
            prefillRunning={prefillRunning}
            relationshipDensity={relationshipDensity}
            setRelationshipDensity={setRelationshipDensity}
            meterError={visibleField('meters')}
            relationshipErrors={showErrors ? (errors.relationshipErrors ?? {}) : {}}
            setSelectedCastId={setSelectedCastId}
            setMeter={setMeter}
            stepMeter={stepMeter}
            setRelationship={setRelationship}
            cancelPrefill={cancelPrefill}
          />
        );

      /* ----------------------------------------------------------- generate */
      case 'generate':
        return (
          <GenerateStep
            draft={draft}
            placeById={placeById}
            generationPlan={generationPlan}
            generation={generation}
            completedTaskIds={completedTaskIds}
            openTaskIds={openTaskIds}
            runningTaskId={runningTaskId}
            generateRunning={generateRunning}
            setOpenTaskIds={setOpenTaskIds}
            patchDraft={patchDraft}
            patchRunPlace={patchRunPlace}
            mutate={mutate}
            startGeneration={startGeneration}
            cancelGeneration={cancelGeneration}
            startTaskGeneration={startTaskGeneration}
          />
        );

      /* ------------------------------------------------------------- review */
      case 'review':
        return (
          <ReviewStep
            draft={draft}
            libraryCity={libraryCity}
            placeById={placeById}
            selectedCharacters={selectedCharacters}
            runCityName={runCityName}
            editedNames={editedNames}
            statValues={statValues}
            statTotalNow={statTotalNow}
            selectedSkills={selectedSkills}
            savedTitle={savedTitle}
            titleError={visibleField('saveTitle')}
            mutate={mutate}
          />
        );

      default:
        return null;
    }
  };

  return (
    <main className={styles.screen} aria-label="New Game setup">
      {backdrop}
      {topBar}

      {notice && (
        <div
          className={`${styles.notice} ${notice.kind === 'error' ? styles.noticeError : ''}`}
          role={notice.kind === 'error' ? 'alert' : 'status'}
        >
          <span className={styles.noticeText}>{notice.text}</span>
          <span className={styles.noticeActions}>
            {notice.action && (
              <button
                type="button"
                className={styles.noticeAction}
                onClick={() => {
                  const action = notice.action;
                  setNotice(null);
                  action?.run();
                }}
              >
                {notice.action.label}
              </button>
            )}
            <button
              type="button"
              className={styles.noticeClose}
              aria-label="Dismiss message"
              onClick={() => setNotice(null)}
            >
              ×
            </button>
          </span>
        </div>
      )}

      <header className={styles.stepsHeader} aria-label="Setup steps">
        <ol className={styles.steps}>
          {WIZARD_STEPS.map((item, index) => {
            const current = index === stepIndex;
            const done = index < stepIndex;
            return (
              <li
                key={item.id}
                className={`${styles.stepItem} ${current ? styles.stepItemCurrent : ''} ${
                  done ? styles.stepItemDone : ''
                } ${item.id === 'review' ? styles.stepItemEnd : ''} ${
                  item.id === 'review' && !generateDone ? styles.stepItemLocked : ''
                }`}
              >
                <button
                  type="button"
                  className={styles.stepBtn}
                  aria-current={current ? 'step' : undefined}
                  onClick={() => goToStep(index)}
                  disabled={
                    prefillRunning || generateRunning || (item.id === 'review' && !generateDone)
                  }
                >
                  <span className={styles.stepBtnInner}>
                    <span className={styles.stepNum} aria-hidden="true">
                      {done ? '✓' : index + 1}
                    </span>
                    <span className={styles.stepLabel}>{item.label}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </header>

      <div className={styles.body}>
        <section className={styles.panel} aria-labelledby="wizard-step-title">
          <div className={styles.panelHead}>
            <span key={step.id} className={styles.panelStepBadge} aria-hidden="true">
              <span>{stepCode}</span>
            </span>
            <h2
              id="wizard-step-title"
              ref={headingRef}
              className={styles.panelTitle}
              data-phase={`PHASE ${stepCode} // ${totalCode}`}
              tabIndex={-1}
            >
              {step.label}
            </h2>
            {step.id === 'characters' && (
              <button type="button" className={styles.addBtn} onClick={openAddCast}>
                <span className={styles.unskew}>+ Add character</span>
              </button>
            )}
            {step.id === 'relationships' && (
              <button
                type="button"
                className={styles.addBtn}
                onClick={requestPrefill}
                disabled={selectedCharacters.length < 2 || prefillRunning || generateRunning}
                title={
                  selectedCharacters.length < 2
                    ? 'Select at least two characters to propose relationships between them.'
                    : undefined
                }
              >
                <span className={styles.unskew}>Ask AI to pre-decide relationships</span>
              </button>
            )}
          </div>

          <div className={styles.panelBody}>
            <div
              key={step.id}
              className={`${styles.stepStage} ${
                stepDir === 'forward' ? styles.stepStageForward : styles.stepStageBackward
              }`}
            >
              {renderStep(step.id)}
            </div>
          </div>

          <footer className={styles.panelFoot}>
            {stepMessages.length > 0 && (
              <div className={styles.footErrors} role="alert">
                <p className={styles.footErrorsTitle}>
                  Fix the highlighted fields before continuing.
                </p>
                <ul className={styles.footErrorList}>
                  {stepMessages.map((message) => (
                    <li key={message}>{message}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className={styles.footActions}>
              {stepIndex > 0 ? (
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={goBackStep}
                  disabled={navBusy}
                >
                  <span className={styles.unskew}>Back</span>
                </button>
              ) : (
                <span />
              )}
              <div className={styles.footRight}>
                {step.id !== 'review' && WIZARD_STEPS[stepIndex + 1] && (
                  <span className={styles.footNextHint} aria-hidden="true">
                    NEXT // {WIZARD_STEPS[stepIndex + 1]!.label}
                  </span>
                )}
                {step.id === 'review' ? (
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    onClick={() => void handleStart()}
                    disabled={navBusy || starting}
                  >
                    <span className={styles.unskew}>{starting ? 'Starting…' : 'Start'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    onClick={goNextStep}
                    disabled={navBusy || (step.id === 'generate' && !generateDone)}
                  >
                    <span className={styles.unskew}>Next</span>
                  </button>
                )}
              </div>
            </div>
          </footer>
        </section>
      </div>

      {placeIconOpen && focusedPlace && (
        <Modal
          labelledBy="wizard-place-icon-title"
          onClose={() => setPlaceIconOpen(false)}
          header={
            <div className={styles.dialogHeader}>
              <h2 id="wizard-place-icon-title" className={styles.dialogTitle}>
                Choose icon
              </h2>
            </div>
          }
          footer={
            <div className={styles.dialogFooter}>
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => setPlaceIconOpen(false)}
              >
                Close
              </button>
            </div>
          }
        >
          {(() => {
            const run = runPlaceFor(draft, focusedPlace);
            const iconColor = normalizePlaceColor(run.color);
            return (
              <div className={styles.iconGrid} role="group" aria-label="Place icons">
                {PLACE_ICON_IDS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={`${styles.iconOption} ${run.icon === id ? styles.iconOptionOn : ''}`}
                    aria-pressed={run.icon === id}
                    onClick={() => {
                      patchRunPlace(focusedPlace.id, { icon: id });
                      setPlaceIconOpen(false);
                    }}
                  >
                    <span
                      className={styles.iconOptionGlyph}
                      style={{
                        color: iconColor,
                        borderColor: withAlpha(iconColor, 0.45),
                        background: withAlpha(iconColor, 0.12),
                      }}
                      aria-hidden="true"
                    >
                      <PlaceIcon icon={id} size={20} />
                    </span>
                    <span className={styles.iconOptionLabel}>{PLACE_ICON_LABELS[id]}</span>
                  </button>
                ))}
              </div>
            );
          })()}
        </Modal>
      )}

      {addCastOpen && (
        <Modal
          labelledBy="wizard-add-character-title"
          onClose={closeAddCast}
          header={
            <div className={styles.dialogHeader}>
              <h2 id="wizard-add-character-title" className={styles.dialogTitle}>
                Add characters
              </h2>
            </div>
          }
          footer={
            <div className={styles.dialogFooter}>
              <button type="button" className={styles.btnGhost} onClick={closeAddCast}>
                Close
              </button>
              {availableCast.length > 0 && characters.length > 0 && (
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={addSelectedCharacters}
                  disabled={addCastSelected.length === 0}
                >
                  {addCastSelected.length > 0
                    ? `Add selected (${addCastSelected.length})`
                    : 'Add selected'}
                </button>
              )}
            </div>
          }
        >
          {availableCast.length === 0 || characters.length === 0 ? (
            <p className={styles.dialogText}>
              {characters.length === 0
                ? 'No characters in the library yet. Add characters in the Characters screen first.'
                : 'Every character in the library is already in the cast.'}
            </p>
          ) : (
            <>
              <ul className={styles.addCastList} aria-label="Available characters">
                {availableCast.map((record) => {
                  const name = characterName(record);
                  const accent = normalizeHex(record.bible.accentColor) ?? DEFAULT_ACCENT_COLOR;
                  const initial = (name[0] ?? '?').toUpperCase();
                  const meta = [
                    record.bible.age !== null ? `Age ${record.bible.age}` : null,
                    record.bible.pronouns.trim() || null,
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  const checked = addCastSelected.includes(record.id);
                  return (
                    <li key={record.id}>
                      <label
                        className={`${styles.addCastRow} ${checked ? styles.addCastRowOn : ''}`}
                      >
                        <span
                          className={styles.avatar}
                          style={{
                            color: accent,
                            borderColor: withAlpha(accent, 0.45),
                            background: withAlpha(accent, 0.14),
                          }}
                          aria-hidden="true"
                        >
                          {initial}
                        </span>
                        <span className={styles.castCopy}>
                          <span className={styles.checkTitle}>
                            {name}
                            {meta && <span className={styles.checkMeta}> · {meta}</span>}
                          </span>
                          <span className={styles.checkDesc}>
                            {record.bible.bio.trim() || 'No bio yet.'}
                          </span>
                        </span>
                        <input
                          type="checkbox"
                          className={styles.addCastCheckbox}
                          checked={checked}
                          onChange={() => toggleCastSelection(record.id)}
                          aria-label={`Select ${name}`}
                        />
                      </label>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </Modal>
      )}

      {addPlaceOpen && (
        <Modal
          labelledBy="wizard-add-place-title"
          onClose={closeAddPlace}
          header={
            <div className={styles.dialogHeader}>
              <h2 id="wizard-add-place-title" className={styles.dialogTitle}>
                Add places
              </h2>
            </div>
          }
          footer={
            <div className={styles.dialogFooter}>
              <button type="button" className={styles.btnGhost} onClick={closeAddPlace}>
                Close
              </button>
              {availablePlaces.length > 0 && (
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={addSelectedPlaces}
                  disabled={addPlaceSelected.length === 0}
                >
                  {addPlaceSelected.length > 0
                    ? `Add selected (${addPlaceSelected.length})`
                    : 'Add selected'}
                </button>
              )}
            </div>
          }
        >
          {addPlaceError && (
            <p className={styles.fieldError} role="alert">
              {addPlaceError}
            </p>
          )}
          {libraryCity.places.length === 0 ? (
            <p className={styles.dialogText}>
              No places in the city library yet. Add places in City &amp; Places first.
            </p>
          ) : availablePlaces.length === 0 ? (
            <p className={styles.dialogText}>
              Every place in the city library is already in this run.
            </p>
          ) : (
            <>
              <ul className={styles.addCastList} aria-label="Available places">
                {availablePlaces.map((place) => {
                  const iconColor = normalizeHex(place.color) ?? '#e0a066';
                  const checked = addPlaceSelected.includes(place.id);
                  return (
                    <li key={place.id}>
                      <label
                        className={`${styles.addCastRow} ${checked ? styles.addCastRowOn : ''}`}
                      >
                        <span
                          className={styles.avatarSmall}
                          style={{
                            color: iconColor,
                            borderColor: withAlpha(iconColor, 0.45),
                            background: withAlpha(iconColor, 0.14),
                          }}
                          aria-hidden="true"
                        >
                          <PlaceIcon icon={place.icon} size={14} />
                        </span>
                        <span className={styles.castItemCopy}>
                          <span className={styles.checkTitle}>{place.name}</span>
                          <span className={styles.checkDesc}>
                            {place.summary.trim() || 'No summary yet.'}
                          </span>
                        </span>
                        <input
                          type="checkbox"
                          className={styles.addCastCheckbox}
                          checked={checked}
                          onChange={() => togglePlaceSelection(place.id)}
                          aria-label={`Select ${place.name}`}
                        />
                      </label>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </Modal>
      )}

      {dialog?.type === 'prefill-replace' && (
        <Modal
          labelledBy="prefill-replace-title"
          onClose={() => setDialog(null)}
          header={
            <div className={styles.dialogHeader}>
              <h2 id="prefill-replace-title" className={styles.dialogTitle}>
                Replace manual relationships?
              </h2>
            </div>
          }
          footer={
            <div className={styles.dialogFooter}>
              <button type="button" className={styles.btnGhost} onClick={() => setDialog(null)}>
                Cancel
              </button>
              <button type="button" className={styles.btnPrimary} onClick={startPrefill}>
                Replace with AI proposals
              </button>
            </div>
          }
        >
          <p className={styles.dialogText}>
            Asking the AI will propose starting relationships for pairs of the selected cast and
            replace the relationship details you entered manually. Your starting meters are
            unchanged.
          </p>
        </Modal>
      )}
    </main>
  );
}
