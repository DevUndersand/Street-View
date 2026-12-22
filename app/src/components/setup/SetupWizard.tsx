import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AGE_RANGE,
  BACKGROUND_FIELDS,
  BIBLE_LIMITS,
  DEFAULT_ACCENT_COLOR,
  DEMEANOR_FIELDS,
  PERSONALITY_FIELDS,
  ROMANCE_FIELDS,
  STAT_IDS,
  STAT_LABELS,
  cloneBible,
  createEmptyBible,
  type CharacterBible,
  type CharacterRecord,
  type StatId,
} from '@/characters/bible';
import {
  MINOR_CHARACTER_NAME_MAX,
  MINOR_CHARACTER_SUMMARY_HINT,
  MINOR_CHARACTER_SUMMARY_MAX,
  createMinorCharacter,
} from '@/characters/minor';
import {
  CHARACTER_HOME_LIMITS,
  characterHomeIsEmpty,
  createEmptyCharacterHome,
  normalizeCharacterHome,
} from '@/characters/home';
import { CAST_SUMMARY_MAX } from '@/characters/castSummary';
import {
  CALENDAR_LIMITS,
  PROTAGONIST_CALENDAR_OWNER,
  WEEKDAY_IDS,
  WEEKDAY_LABELS,
  createCalendarEvent,
  nextFreeOnceSlot,
  nextFreeRecurringSlot,
  normalizeCalendarDate,
  replaceCalendarForOwner,
  type CalendarEventKind,
  type CharacterCalendarEvent,
  type WeekdayId,
} from '@/characters/calendar';
import {
  CITY_LIMITS,
  DEFAULT_PLACE_ICON,
  PLACE_ICON_IDS,
  PLACE_ICON_LABELS,
  PLACE_LIMITS,
  TIME_OF_DAY_IDS,
  TIME_OF_DAY_LABELS,
  normalizeCityRecord,
  normalizePlaceColor,
  type TimeOfDayId,
} from '@/city/city';
import { resolveCityTag } from '@/city/cityTag';
import { isImageFile, readPlaceImageBlob } from '@/city/placeImages';
import { requestErrorMessage } from '@/ai/modelRequest';
import { PlaceIcon } from '@/components/city/PlaceIcon';
import { ColorField } from '@/components/settings/ColorField';
import { Modal } from '@/components/ui/Modal';
import { platform } from '@/platform';
import { activeConnection, isConnectionConfigured } from '@/engine/connections';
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
import { formatAffinity, formatMoney } from '@/lib/format';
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
  RELATIONSHIP_DETAILS_MAX,
  RELATIONSHIP_STATUSES,
  RELATIONSHIP_SUMMARY_MAX,
  SAVE_TITLE_MAX,
  SKILL_NAME_MAX,
  SKILL_WORD_MAX,
  STARTING_BALANCE,
  STAT_MAX,
  STAT_TOTAL,
  TONES,
  WIZARD_STEPS,
  allErrorMessages,
  buildNewGameSnapshot,
  characterHomeLocations,
  createSetupDraft,
  defaultSaveTitle,
  defaultUnknownRelationshipText,
  editedPlaceIds,
  effectiveSaveTitle,
  formatStartDate,
  hasManualRelationships,
  isPlaceEdited,
  meterFor,
  normalizeSkillName,
  normalizeStartDate,
  normalizeStartingSkills,
  paceLabel,
  protagonistDisplayName,
  protagonistDisplayPronouns,
  protagonistRelationshipTargetName,
  relationshipFor,
  runPlaceFor,
  runPlaceFromLibrary,
  splitOpeningNarrationIntoMessages,
  statQuality,
  stepErrorMessages,
  statsTotal,
  syncCharacterHomePlaces,
  toneLabel,
  validateSetup,
  withStatValue,
  type ApartmentDraft,
  type MeterDraft,
  type PlaceFieldErrors,
  type ProtagonistDraft,
  type RelationshipSetting,
  type RelationshipStatus,
  type RunPlaceDraft,
  type RunPlaceImage,
  type SetupDraft,
  type SetupDraftSelection,
  type SetupErrors,
  type WizardStepId,
} from '@/wizard/setup';
import {
  candidateRelationshipPairs,
  prefillRelationships,
  relationshipsFromPrefill,
  type PrefillCastMember,
  type RelationshipPrefillProgress,
  type RelationshipPrefillResult,
} from '@/wizard/relationshipPrefill';
import {
  applyGeneratedDetails,
  generationTaskIndex,
  generationTaskProgress,
  groupGenerationPlan,
  planGenerationPass,
  runGenerationPass,
  runGenerationTask,
  type GenerationProgress,
  type GenerationTask,
} from '@/wizard/generationPass';
import styles from './SetupWizard.module.css';

type Notice = {
  kind: 'ok' | 'error';
  text: string;
  action?: { label: string; run: () => void };
};
type Dialog = { type: 'prefill-replace' } | null;

function CollapsibleCastGroup({
  title,
  children,
  leading,
  groupLabel,
  note,
  defaultOpen = true,
}: {
  title: string;
  children: ReactNode;
  /** Optional avatar or glyph shown before the section title. */
  leading?: ReactNode;
  /** When set, the expanded body becomes a labelled group for assistive tech/tests. */
  groupLabel?: string;
  /** Optional short status note shown beside the title while collapsed or open. */
  note?: ReactNode;
  /** Initial expansion state; Characters detail groups open, Relationship sections start collapsed. */
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={styles.castGroup}>
      <button
        type="button"
        className={styles.castGroupToggle}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className={styles.castGroupHeading}>
          {leading}
          <h4 className={styles.castGroupTitle}>{title}</h4>
        </span>
        <span className={styles.castGroupAside}>
          {note ? <span className={styles.castGroupNote}>{note}</span> : null}
          <span
            className={`${styles.castGroupChevron} ${open ? styles.castGroupChevronOpen : ''}`}
            aria-hidden="true"
          >
            ▾
          </span>
        </span>
      </button>
      {open && (
        <div
          className={styles.castGroupBody}
          role={groupLabel ? 'group' : undefined}
          aria-label={groupLabel}
        >
          {children}
        </div>
      )}
    </section>
  );
}

type GenerateTaskStatus = 'pending' | 'active' | 'done';

/** Expandable branch of the Generate plan tree (Places batches, Characters). */
function GeneratePlanBranch({
  groupId,
  title,
  meta,
  status,
  statusText,
  marker,
  children,
}: {
  groupId: string;
  title: string;
  meta: string;
  status: GenerateTaskStatus;
  statusText: string;
  marker: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const listId = `generate-group-${groupId}`;
  return (
    <li
      className={`${styles.generateBranch} ${
        status === 'active' ? styles.generateBranchActive : ''
      } ${status === 'done' ? styles.generateBranchDone : ''}`}
      data-group-id={groupId}
      data-status={status}
    >
      <button
        type="button"
        className={styles.generateBranchToggle}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
      >
        <span
          className={`${styles.generateChevron} ${open ? styles.generateChevronOpen : ''}`}
          aria-hidden="true"
        >
          ▾
        </span>
        <span className={styles.generateMarker} aria-hidden="true">
          {marker}
        </span>
        <span className={styles.generateItemCopy}>
          <span className={styles.generateItemHead}>
            <span className={styles.generateItemTitle}>{title}</span>
            <span className={styles.generateItemStatus}>{statusText}</span>
          </span>
          <span className={styles.generateItemDesc}>{meta}</span>
        </span>
      </button>
      {open && (
        <ul
          id={listId}
          className={styles.generateChildren}
          aria-label={`${title} generation tasks`}
        >
          {children}
        </ul>
      )}
    </li>
  );
}

/** Preview for a run-only place background: data URL upload or read-only library file. */
function RunPlaceImagePreview({
  placeId,
  image,
  alt,
}: {
  placeId: string;
  image: RunPlaceImage;
  alt: string;
}) {
  const [libraryUrl, setLibraryUrl] = useState<string | null>(null);
  useEffect(() => {
    setLibraryUrl(null);
    if (image.dataUrl || !image.file) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    readPlaceImageBlob(platform.places, placeId, image.file)
      .then((blob) => {
        if (cancelled || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setLibraryUrl(objectUrl);
      })
      .catch(() => {
        /* missing library image - show the empty placeholder */
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [placeId, image.dataUrl, image.file]);
  const src = image.dataUrl ?? libraryUrl;
  if (!src) return <span className={styles.placeBgEmpty} aria-hidden="true" />;
  return <img src={src} alt={alt} />;
}

function characterName(record: Pick<CharacterRecord, 'id' | 'bible'>): string {
  return record.bible.name.trim() || record.id;
}

/** Human-readable target for one Generate request (buttons, notices, labels). */
function generationTaskTarget(task: GenerationTask): string {
  switch (task.stage) {
    case 'places':
      return `minor characters for ${task.title}`;
    case 'homes':
      return `home for ${task.title}`;
    case 'characters':
      return `calendar for ${task.title}`;
    case 'summaries':
      return `summary for ${task.title}`;
    case 'opening':
      return 'opening narration';
  }
}

/**
 * Compact run-only Calendar editor shown in a completed calendar's result
 * panel. Each event is either recurring (weekday + time) or once-off (run day
 * + time); once-off summaries stay empty until the event is done in play.
 */
function CalendarResultEditor({
  characterId,
  characterName: castName,
  entries,
  places,
  startDate,
  attendeeOptions,
  onChange,
}: {
  characterId: string;
  characterName: string;
  entries: readonly CharacterCalendarEvent[];
  places: readonly { id: string; name: string }[];
  startDate: string;
  attendeeOptions: readonly { id: string; name: string }[];
  onChange: (entries: CharacterCalendarEvent[]) => void;
}) {
  const atMax = entries.length >= CALENDAR_LIMITS.maxEntries;
  const addEvent = () => {
    if (atMax) return;
    const slot = nextFreeRecurringSlot(entries);
    onChange([
      ...entries,
      createCalendarEvent('recurring', {
        weekday: slot.weekday,
        time: slot.time,
        taken: entries.map((entry) => entry.id),
      }),
    ]);
  };
  const changeKind = (index: number, kind: CalendarEventKind) => {
    const entry = entries[index];
    if (!entry || entry.kind === kind) return;
    const others = entries.filter((_, i) => i !== index);
    const taken = others.map((item) => item.id);
    let converted: CharacterCalendarEvent;
    if (kind === 'once') {
      const slot = nextFreeOnceSlot(others, entry.time, startDate);
      converted = createCalendarEvent('once', {
        date: slot.date,
        time: slot.time,
        title: entry.title,
        detail: entry.detail,
        summary: '',
        locationId: entry.locationId,
        attendees: entry.attendees,
        taken,
      });
    } else {
      const slot = nextFreeRecurringSlot(others, entry.time);
      converted = createCalendarEvent('recurring', {
        weekday: slot.weekday,
        time: slot.time,
        title: entry.title,
        detail: entry.detail,
        locationId: entry.locationId,
        attendees: entry.attendees,
        taken,
      });
    }
    onChange(entries.map((item, i) => (i === index ? converted : item)));
  };
  return (
    <div className={styles.generateScheduleEditor}>
      <div className={styles.generateResultActions}>
        <button
          type="button"
          className={styles.generateSmallBtn}
          onClick={addEvent}
          disabled={atMax}
        >
          + Add event
        </button>
      </div>
      {entries.length === 0 ? (
        <p className={styles.hint}>No events scheduled yet.</p>
      ) : (
        <div
          className={styles.generateScheduleList}
          role="list"
          aria-label={`Calendar events for ${castName}`}
        >
          {entries.map((entry, index) => {
            const idBase = `${characterId}-${index}`;
            const kindId = `generate-calendar-${idBase}-kind`;
            const weekdayId = `generate-calendar-${idBase}-weekday`;
            const dateId = `generate-calendar-${idBase}-date`;
            const timeId = `generate-calendar-${idBase}-time`;
            const locationId = `generate-calendar-${idBase}-location`;
            const titleId = `generate-calendar-${idBase}-title`;
            const detailId = `generate-calendar-${idBase}-detail`;
            const kindLabel = entry.kind === 'once' ? 'Once-off' : 'Recurring';
            const locationOptions =
              entry.locationId && !places.some((place) => place.id === entry.locationId)
                ? [{ id: entry.locationId, name: entry.locationId }, ...places]
                : places;
            return (
              <div
                key={`${entry.id}-${index}`}
                className={styles.generateScheduleCard}
                role="listitem"
              >
                <div className={styles.generateScheduleHead}>
                  <span className={styles.generateScheduleTitle}>
                    {entry.title.trim() || `Event ${index + 1}`}{' '}
                    <span className={styles.generateScheduleKind}>{kindLabel}</span>
                  </span>
                  <button
                    type="button"
                    className={styles.generateSmallDanger}
                    onClick={() => onChange(entries.filter((_, i) => i !== index))}
                    aria-label={`Remove calendar event ${index + 1} for ${castName}`}
                  >
                    Remove
                  </button>
                </div>
                <div className={styles.formGrid}>
                  <div className={styles.field}>
                    <label htmlFor={kindId} className={styles.fieldLabel}>
                      Type
                    </label>
                    <select
                      id={kindId}
                      className={styles.input}
                      value={entry.kind}
                      onChange={(event) =>
                        changeKind(index, event.target.value as CalendarEventKind)
                      }
                    >
                      <option value="recurring">Recurring</option>
                      <option value="once">Once-off</option>
                    </select>
                  </div>
                  {entry.kind === 'recurring' ? (
                    <div className={styles.field}>
                      <label htmlFor={weekdayId} className={styles.fieldLabel}>
                        Weekday
                      </label>
                      <select
                        id={weekdayId}
                        className={styles.input}
                        value={entry.weekday}
                        onChange={(event) => {
                          const weekday = event.target.value as WeekdayId;
                          onChange(
                            entries.map((item, i) =>
                              i === index && item.kind === 'recurring'
                                ? { ...item, weekday }
                                : item,
                            ),
                          );
                        }}
                      >
                        {WEEKDAY_IDS.map((day) => (
                          <option key={day} value={day}>
                            {WEEKDAY_LABELS[day]}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div className={styles.field}>
                      <label htmlFor={dateId} className={styles.fieldLabel}>
                        Date
                      </label>
                      <input
                        id={dateId}
                        className={styles.input}
                        type="date"
                        value={entry.date}
                        onChange={(event) => {
                          const date = normalizeCalendarDate(event.target.value) ?? entry.date;
                          onChange(
                            entries.map((item, i) =>
                              i === index && item.kind === 'once' ? { ...item, date } : item,
                            ),
                          );
                        }}
                      />
                    </div>
                  )}
                  <div className={styles.field}>
                    <label htmlFor={timeId} className={styles.fieldLabel}>
                      Time
                    </label>
                    <select
                      id={timeId}
                      className={styles.input}
                      value={entry.time}
                      onChange={(event) => {
                        const time = event.target.value as TimeOfDayId;
                        onChange(
                          entries.map((item, i) => (i === index ? { ...item, time } : item)),
                        );
                      }}
                    >
                      {TIME_OF_DAY_IDS.map((time) => (
                        <option key={time} value={time}>
                          {TIME_OF_DAY_LABELS[time]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className={`${styles.field} ${styles.spanFull}`}>
                    <label htmlFor={locationId} className={styles.fieldLabel}>
                      Location
                    </label>
                    <select
                      id={locationId}
                      className={styles.input}
                      value={entry.locationId ?? ''}
                      onChange={(event) => {
                        const nextLocationId = event.target.value || null;
                        onChange(
                          entries.map((item, i) =>
                            i === index
                              ? {
                                  ...item,
                                  locationId: nextLocationId,
                                  newLocation: nextLocationId === null,
                                }
                              : item,
                          ),
                        );
                      }}
                    >
                      <option value="">New location (not listed)</option>
                      {locationOptions.map((place) => (
                        <option key={place.id} value={place.id}>
                          {place.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className={`${styles.field} ${styles.spanFull}`}>
                    <label htmlFor={titleId} className={styles.fieldLabel}>
                      Title
                    </label>
                    <input
                      id={titleId}
                      className={styles.input}
                      type="text"
                      value={entry.title}
                      maxLength={CALENDAR_LIMITS.title}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => {
                        const title = event.target.value;
                        onChange(
                          entries.map((item, i) => (i === index ? { ...item, title } : item)),
                        );
                      }}
                    />
                  </div>
                  {attendeeOptions.length > 0 && (
                    <div className={`${styles.field} ${styles.spanFull}`}>
                      <span className={styles.fieldLabel}>Also there</span>
                      <div className={styles.calendarAttendees}>
                        {attendeeOptions.map((person) => (
                          <label key={person.id} className={styles.calendarAttendeeOption}>
                            <input
                              type="checkbox"
                              checked={entry.attendees.includes(person.id)}
                              onChange={(event) => {
                                const next = event.target.checked
                                  ? [...entry.attendees, person.id]
                                  : entry.attendees.filter((id) => id !== person.id);
                                onChange(
                                  entries.map((item, i) =>
                                    i === index ? { ...item, attendees: next } : item,
                                  ),
                                );
                              }}
                            />
                            {person.name}
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className={`${styles.field} ${styles.spanFull}`}>
                    <label htmlFor={detailId} className={styles.fieldLabel}>
                      Detail
                    </label>
                    <input
                      id={detailId}
                      className={styles.input}
                      type="text"
                      value={entry.detail}
                      maxLength={CALENDAR_LIMITS.detail}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => {
                        const detail = event.target.value;
                        onChange(
                          entries.map((item, i) => (i === index ? { ...item, detail } : item)),
                        );
                      }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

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
    setShowErrors(false);
    setNotice(null);
    setStepIndex(target);
  };

  const goBackStep = (): void => {
    if (prefill || generation || stepIndex === 0) return;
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

  const topBar = (
    <header className={styles.topBar}>
      <div className={styles.topLeft}>
        <button type="button" className={styles.backBtn} onClick={goMenu}>
          <span aria-hidden="true">←</span> Main Menu
        </button>
        <h1 className={styles.pageTitle}>New Game</h1>
      </div>
      <div className={styles.topActions}>
        {draft && (
          <span className={styles.stepCounter}>
            Step {stepIndex + 1} of {WIZARD_STEPS.length}
          </span>
        )}
        <button
          type="button"
          className={styles.btnGhost}
          onClick={openSettings}
          title="Open Settings"
        >
          Settings
        </button>
      </div>
    </header>
  );

  if (!draft) {
    return (
      <main className={styles.screen} aria-label="New Game setup">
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
    <section className={styles.section} aria-labelledby="wizard-apartment-title">
      <div className={styles.sectionHead}>
        <h3 id="wizard-apartment-title" className={styles.sectionTitle}>
          First home
        </h3>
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
      case 'city': {
        const placesError = visibleField('places');
        const placeErrors = showErrors ? (errors.placeErrors ?? {}) : {};
        const cityNameError = visibleField('cityName');
        const premiseError = visibleField('cityPremise');
        const styleGuideError = visibleField('cityStyleGuide');
        const openingError = visibleField('cityOpening');
        return (
          <>
            <section className={styles.section} aria-label="City">
              <div className={styles.cityEditGrid}>
                <div className={styles.cityFieldColumn}>
                  <div className={styles.field}>
                    <label htmlFor="wizard-city-name" className={styles.fieldLabel}>
                      Name
                      <span className={styles.req} aria-hidden="true">
                        {' '}
                        *
                      </span>
                    </label>
                    <input
                      id="wizard-city-name"
                      className={`${styles.input} ${cityNameError ? styles.invalid : ''}`}
                      type="text"
                      value={draft.city.cityName}
                      maxLength={CITY_LIMITS.cityName}
                      autoComplete="off"
                      spellCheck={false}
                      aria-label="City name"
                      aria-invalid={cityNameError ? true : undefined}
                      aria-describedby={cityNameError ? 'wizard-city-name-error' : undefined}
                      onChange={(event) => patchCity({ cityName: event.target.value })}
                    />
                    {cityNameError && (
                      <p id="wizard-city-name-error" className={styles.fieldError} role="alert">
                        {cityNameError}
                      </p>
                    )}
                  </div>
                  <div className={styles.field}>
                    <div className={styles.fieldHead}>
                      <label htmlFor="start-date" className={styles.fieldLabel}>
                        Start date
                      </label>
                      <span className={styles.countdown}>Day 1 · Morning</span>
                    </div>
                    <input
                      id="start-date"
                      className={styles.input}
                      type="date"
                      value={draft.startDate}
                      onChange={(event) => setStartDate(event.target.value)}
                    />
                    <span className={styles.datePreviewText} aria-live="polite">
                      {formatStartDate(draft.startDate)}
                      {dateFellBack ? ' · today' : ''}
                    </span>
                  </div>
                </div>
                <div className={styles.field}>
                  <label htmlFor="wizard-city-premise" className={styles.fieldLabel}>
                    Premise
                    <span className={styles.req} aria-hidden="true">
                      {' '}
                      *
                    </span>
                  </label>
                  <textarea
                    id="wizard-city-premise"
                    className={`${styles.textarea} ${styles.cityTextarea} ${
                      premiseError ? styles.invalid : ''
                    }`}
                    rows={5}
                    value={draft.city.premise}
                    maxLength={CITY_LIMITS.premise}
                    spellCheck={false}
                    aria-invalid={premiseError ? true : undefined}
                    aria-describedby={premiseError ? 'wizard-city-premise-error' : undefined}
                    onChange={(event) => patchCity({ premise: event.target.value })}
                  />
                  {premiseError && (
                    <p id="wizard-city-premise-error" className={styles.fieldError} role="alert">
                      {premiseError}
                    </p>
                  )}
                </div>
                <div className={styles.field}>
                  <label htmlFor="wizard-city-style-guide" className={styles.fieldLabel}>
                    Style guide
                    <span className={styles.req} aria-hidden="true">
                      {' '}
                      *
                    </span>
                  </label>
                  <textarea
                    id="wizard-city-style-guide"
                    className={`${styles.textarea} ${styles.cityTextarea} ${
                      styleGuideError ? styles.invalid : ''
                    }`}
                    rows={5}
                    value={draft.city.styleGuide}
                    maxLength={CITY_LIMITS.styleGuide}
                    spellCheck={false}
                    aria-invalid={styleGuideError ? true : undefined}
                    aria-describedby={styleGuideError ? 'wizard-city-style-guide-error' : undefined}
                    onChange={(event) => patchCity({ styleGuide: event.target.value })}
                  />
                  {styleGuideError && (
                    <p
                      id="wizard-city-style-guide-error"
                      className={styles.fieldError}
                      role="alert"
                    >
                      {styleGuideError}
                    </p>
                  )}
                </div>
                <div className={styles.field}>
                  <label htmlFor="wizard-city-opening" className={styles.fieldLabel}>
                    Opening
                    <span className={styles.req} aria-hidden="true">
                      {' '}
                      *
                    </span>
                  </label>
                  <textarea
                    id="wizard-city-opening"
                    className={`${styles.textarea} ${styles.cityTextarea} ${
                      openingError ? styles.invalid : ''
                    }`}
                    rows={5}
                    value={draft.city.openingInstructions}
                    maxLength={CITY_LIMITS.openingInstructions}
                    spellCheck={false}
                    aria-invalid={openingError ? true : undefined}
                    aria-describedby={openingError ? 'wizard-city-opening-error' : undefined}
                    onChange={(event) => patchCity({ openingInstructions: event.target.value })}
                  />
                  {openingError && (
                    <p id="wizard-city-opening-error" className={styles.fieldError} role="alert">
                      {openingError}
                    </p>
                  )}
                </div>
              </div>
            </section>

            <section className={styles.section} aria-labelledby="wizard-places-title">
              <div className={styles.sectionHead}>
                <h3 id="wizard-places-title" className={styles.sectionTitle}>
                  Places for this run
                </h3>
                <button type="button" className={styles.addBtn} onClick={openAddPlace}>
                  + Add places
                </button>
              </div>
              <div className={styles.castLayout}>
                <aside
                  className={`${styles.castListPane} ${styles.placesListPane}`}
                  aria-label="Places list"
                >
                  {selectedPlaceRecords.length === 0 ? (
                    <p className={styles.emptyNote}>
                      {libraryCity.places.length === 0
                        ? 'The city library has no places yet. Add places in City & Places first.'
                        : 'No places in this run yet. Use + Add places to bring in somewhere from the city library.'}
                    </p>
                  ) : (
                    <ul className={styles.castList} aria-label="Places for this run">
                      {selectedPlaceRecords.map((place) => {
                        const run = runPlaceFor(draft, place);
                        const edited = isPlaceEdited(draft, place);
                        const active = focusedPlace?.id === place.id;
                        const name = run.name.trim() || place.name;
                        const iconColor = normalizePlaceColor(run.color);
                        return (
                          <li key={place.id}>
                            <button
                              type="button"
                              className={`${styles.castListItem} ${active ? styles.castListItemOn : ''}`}
                              onClick={() => {
                                setFocusedPlaceId(place.id);
                                setPlaceIconOpen(false);
                              }}
                              aria-pressed={active}
                              aria-label={`Edit ${name} for this run`}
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
                                <PlaceIcon icon={run.icon} size={14} />
                              </span>
                              <span className={styles.castItemCopy}>
                                <span className={styles.castItemName}>
                                  {name}
                                  {edited && <span className={styles.editedBadge}>Edited</span>}
                                </span>
                                <span className={styles.castItemBio}>
                                  {run.summary.trim() || 'No summary yet.'}
                                </span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </aside>

                <div
                  className={`${styles.runEditor} ${styles.placesEditorPane}`}
                  aria-label="Run-only place editor"
                >
                  {focusedPlace ? (
                    (() => {
                      const run = runPlaceFor(draft, focusedPlace);
                      const edited = isPlaceEdited(draft, focusedPlace);
                      const fieldErrors: PlaceFieldErrors = placeErrors[focusedPlace.id] ?? {};
                      const nameError = showErrors ? fieldErrors.name : undefined;
                      const summaryError = showErrors ? fieldErrors.summary : undefined;
                      const descriptionError = showErrors ? fieldErrors.description : undefined;
                      const runMinorList = run.minorCharacters ?? [];
                      const minorErrors = showErrors
                        ? (fieldErrors.minorCharacterErrors ?? {})
                        : {};
                      const minorListError = showErrors ? fieldErrors.minorCharacters : undefined;
                      const summaryLeft = Math.max(0, PLACE_LIMITS.summary - run.summary.length);
                      const descriptionLeft = Math.max(
                        0,
                        PLACE_LIMITS.description - run.description.length,
                      );
                      const displayName = run.name.trim() || focusedPlace.name;
                      const iconColor = normalizePlaceColor(run.color);
                      return (
                        <>
                          <div className={styles.castDetailHead}>
                            <div className={styles.castDetailIdentity}>
                              <button
                                type="button"
                                className={`${styles.avatar} ${styles.iconEditBtn}`}
                                style={{
                                  color: iconColor,
                                  borderColor: withAlpha(iconColor, 0.5),
                                  background: withAlpha(iconColor, 0.14),
                                }}
                                aria-label={`Change icon for ${displayName}`}
                                title="Choose place icon"
                                onClick={() => setPlaceIconOpen(true)}
                              >
                                <PlaceIcon icon={run.icon} size={18} />
                              </button>
                              <h4 className={styles.runEditorTitle}>{displayName}</h4>
                            </div>
                            <div className={styles.castDetailActions}>
                              {edited && (
                                <button
                                  type="button"
                                  className={styles.linkBtn}
                                  onClick={() => resetRunPlace(focusedPlace.id)}
                                >
                                  Reset to library
                                </button>
                              )}
                              <button
                                type="button"
                                className={styles.castRemoveBtn}
                                onClick={() => removePlaceFromRun(focusedPlace.id)}
                                aria-label={`Remove ${displayName} from this run`}
                              >
                                Remove from run
                              </button>
                            </div>
                          </div>
                          <div className={styles.runNameRow}>
                            <div className={styles.field}>
                              <label htmlFor="run-place-name" className={styles.fieldLabel}>
                                Name
                                <span className={styles.req} aria-hidden="true">
                                  {' '}
                                  *
                                </span>
                              </label>
                              <input
                                id="run-place-name"
                                className={`${styles.input} ${nameError ? styles.invalid : ''}`}
                                type="text"
                                value={run.name}
                                maxLength={PLACE_LIMITS.name}
                                autoComplete="off"
                                spellCheck={false}
                                aria-invalid={nameError ? true : undefined}
                                aria-describedby={nameError ? 'run-place-name-error' : undefined}
                                onChange={(event) =>
                                  patchRunPlace(focusedPlace.id, { name: event.target.value })
                                }
                              />
                              {nameError && (
                                <p
                                  id="run-place-name-error"
                                  className={styles.fieldError}
                                  role="alert"
                                >
                                  {nameError}
                                </p>
                              )}
                            </div>
                            <ColorField
                              id="run-place-color"
                              label="Accent color"
                              value={normalizePlaceColor(run.color)}
                              onPreview={(hex) => patchRunPlace(focusedPlace.id, { color: hex })}
                            />
                          </div>
                          <div className={styles.field}>
                            <div className={styles.fieldHead}>
                              <span className={styles.fieldLabel}>Backgrounds</span>
                            </div>
                            <div
                              className={styles.runBgGrid}
                              role="group"
                              aria-label="Place backgrounds"
                            >
                              {TIME_OF_DAY_IDS.map((time) => {
                                const label = TIME_OF_DAY_LABELS[time];
                                const image = run.images.find((item) => item.time === time);
                                return (
                                  <div key={time} className={styles.runBgCard} data-slot={time}>
                                    <span className={styles.runBgLabel}>{label}</span>
                                    <div className={styles.runBgPreview}>
                                      {image ? (
                                        <RunPlaceImagePreview
                                          placeId={focusedPlace.id}
                                          image={image}
                                          alt={`${label} background preview`}
                                        />
                                      ) : (
                                        <span className={styles.placeBgEmpty} aria-hidden="true">
                                          -
                                        </span>
                                      )}
                                    </div>
                                    {image && (
                                      <span className={styles.runBgFile} title={image.name}>
                                        {image.name}
                                      </span>
                                    )}
                                    <div className={styles.runBgActions}>
                                      <label
                                        className={styles.runBgUploadBtn}
                                        title={`Choose the ${label} background image`}
                                      >
                                        {image ? 'Replace' : 'Add'}
                                        <input
                                          type="file"
                                          accept="image/*"
                                          className={styles.fileInput}
                                          aria-label={`${label} background image`}
                                          onChange={(event) => {
                                            const file = event.target.files?.[0];
                                            if (file) setRunPlaceImage(focusedPlace.id, time, file);
                                            event.target.value = '';
                                          }}
                                        />
                                      </label>
                                      {image && (
                                        <button
                                          type="button"
                                          className={styles.runBgRemoveBtn}
                                          aria-label={`Remove ${label} background`}
                                          onClick={() => removeRunPlaceImage(focusedPlace.id, time)}
                                        >
                                          Remove
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                          <div className={styles.field}>
                            <div className={styles.fieldHead}>
                              <span className={styles.fieldLabel}>Minor characters</span>
                              <button
                                type="button"
                                className={styles.runMinorAddBtn}
                                onClick={() =>
                                  patchRunPlace(focusedPlace.id, {
                                    minorCharacters: [
                                      ...runMinorList,
                                      createMinorCharacter(
                                        '',
                                        '',
                                        runMinorList.map((minor) => minor.id),
                                      ),
                                    ],
                                  })
                                }
                              >
                                + Add minor character
                              </button>
                            </div>
                            {runMinorList.length === 0 ? (
                              <p className={styles.hint}>No minor characters for this place yet.</p>
                            ) : (
                              <div
                                className={styles.runMinorList}
                                role="list"
                                aria-label="Minor characters"
                              >
                                {runMinorList.map((minor, index) => {
                                  const entryErrors = minorErrors[minor.id] ?? {};
                                  const labelBase =
                                    minor.name.trim() || `Minor character ${index + 1}`;
                                  const nameId = `run-minor-${minor.id}-name`;
                                  const summaryId = `run-minor-${minor.id}-summary`;
                                  return (
                                    <div
                                      key={minor.id}
                                      className={styles.runMinorCard}
                                      role="listitem"
                                      aria-label={labelBase}
                                    >
                                      <div className={styles.runMinorHead}>
                                        <span className={styles.runMinorTitle}>{labelBase}</span>
                                        <button
                                          type="button"
                                          className={styles.runMinorRemoveBtn}
                                          aria-label={`Remove minor character ${labelBase}`}
                                          onClick={() =>
                                            patchRunPlace(focusedPlace.id, {
                                              minorCharacters: runMinorList.filter(
                                                (item) => item.id !== minor.id,
                                              ),
                                            })
                                          }
                                        >
                                          Remove
                                        </button>
                                      </div>
                                      <div className={styles.runMinorField}>
                                        <label htmlFor={nameId} className={styles.fieldLabel}>
                                          Name
                                        </label>
                                        <input
                                          id={nameId}
                                          className={`${styles.input} ${
                                            entryErrors.name ? styles.invalid : ''
                                          }`}
                                          type="text"
                                          value={minor.name}
                                          maxLength={MINOR_CHARACTER_NAME_MAX}
                                          placeholder="e.g. Mira"
                                          autoComplete="off"
                                          spellCheck={false}
                                          aria-label={`Minor character ${index + 1} name`}
                                          onChange={(event) =>
                                            patchRunPlace(focusedPlace.id, {
                                              minorCharacters: runMinorList.map((item) =>
                                                item.id === minor.id
                                                  ? { ...item, name: event.target.value }
                                                  : item,
                                              ),
                                            })
                                          }
                                        />
                                        {entryErrors.name && (
                                          <p className={styles.fieldError} role="alert">
                                            {entryErrors.name}
                                          </p>
                                        )}
                                      </div>
                                      <div className={styles.runMinorField}>
                                        <div className={styles.runMinorSummaryHead}>
                                          <label htmlFor={summaryId} className={styles.fieldLabel}>
                                            Summary
                                          </label>
                                          <span className={styles.countdown}>
                                            {Math.max(
                                              0,
                                              MINOR_CHARACTER_SUMMARY_MAX - minor.summary.length,
                                            )}{' '}
                                            left
                                          </span>
                                        </div>
                                        <textarea
                                          id={summaryId}
                                          className={`${styles.textarea} ${
                                            entryErrors.summary ? styles.invalid : ''
                                          }`}
                                          rows={2}
                                          value={minor.summary}
                                          maxLength={MINOR_CHARACTER_SUMMARY_MAX}
                                          placeholder={MINOR_CHARACTER_SUMMARY_HINT}
                                          spellCheck={false}
                                          aria-label={`Minor character ${index + 1} summary`}
                                          onChange={(event) =>
                                            patchRunPlace(focusedPlace.id, {
                                              minorCharacters: runMinorList.map((item) =>
                                                item.id === minor.id
                                                  ? { ...item, summary: event.target.value }
                                                  : item,
                                              ),
                                            })
                                          }
                                        />
                                        {entryErrors.summary && (
                                          <p className={styles.fieldError} role="alert">
                                            {entryErrors.summary}
                                          </p>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                            {minorListError && (
                              <p className={styles.fieldError} role="alert">
                                {minorListError}
                              </p>
                            )}
                          </div>
                          <div className={styles.field}>
                            <div className={styles.fieldHead}>
                              <label htmlFor="run-place-summary" className={styles.fieldLabel}>
                                Summary
                                <span className={styles.req} aria-hidden="true">
                                  {' '}
                                  *
                                </span>
                              </label>
                              <span className={styles.countdown}>{summaryLeft} left</span>
                            </div>
                            <textarea
                              id="run-place-summary"
                              className={`${styles.textarea} ${summaryError ? styles.invalid : ''}`}
                              rows={3}
                              value={run.summary}
                              maxLength={PLACE_LIMITS.summary}
                              spellCheck={false}
                              aria-invalid={summaryError ? true : undefined}
                              aria-describedby={
                                summaryError ? 'run-place-summary-error' : undefined
                              }
                              onChange={(event) =>
                                patchRunPlace(focusedPlace.id, { summary: event.target.value })
                              }
                            />
                            {summaryError && (
                              <p
                                id="run-place-summary-error"
                                className={styles.fieldError}
                                role="alert"
                              >
                                {summaryError}
                              </p>
                            )}
                          </div>
                          <div className={styles.field}>
                            <div className={styles.fieldHead}>
                              <label htmlFor="run-place-description" className={styles.fieldLabel}>
                                Description
                                <span className={styles.req} aria-hidden="true">
                                  {' '}
                                  *
                                </span>
                              </label>
                              <span className={styles.countdown}>{descriptionLeft} left</span>
                            </div>
                            <textarea
                              id="run-place-description"
                              className={`${styles.textarea} ${styles.textareaTall} ${
                                descriptionError ? styles.invalid : ''
                              }`}
                              rows={6}
                              value={run.description}
                              maxLength={PLACE_LIMITS.description}
                              spellCheck={false}
                              aria-invalid={descriptionError ? true : undefined}
                              aria-describedby={
                                descriptionError ? 'run-place-description-error' : undefined
                              }
                              onChange={(event) =>
                                patchRunPlace(focusedPlace.id, { description: event.target.value })
                              }
                            />
                            {descriptionError && (
                              <p
                                id="run-place-description-error"
                                className={styles.fieldError}
                                role="alert"
                              >
                                {descriptionError}
                              </p>
                            )}
                          </div>
                        </>
                      );
                    })()
                  ) : (
                    <p className={styles.emptyNote}>
                      {libraryCity.places.length === 0
                        ? 'Add places in City & Places first.'
                        : 'No place selected.'}
                    </p>
                  )}
                </div>
              </div>
              {placesError && (
                <p className={styles.fieldError} role="alert">
                  {placesError}
                </p>
              )}
            </section>
          </>
        );
      }

      /* --------------------------------------------------------- characters */
      case 'characters': {
        const castError = visibleField('cast');
        const libraryCastRecord = selectedCast
          ? (characters.find((record) => record.id === selectedCast.id) ?? null)
          : null;
        const runBible = selectedCast
          ? (draft.characters[selectedCast.id] ?? selectedCast.bible)
          : null;
        const castEdited =
          Boolean(selectedCast && libraryCastRecord && runBible) &&
          JSON.stringify(runBible) !== JSON.stringify(libraryCastRecord!.bible);

        const patchBible = (patch: Partial<CharacterBible>): void => {
          if (!selectedCast || !runBible) return;
          const id = selectedCast.id;
          mutate((previous) => ({
            ...previous,
            characters: {
              ...previous.characters,
              [id]: { ...(previous.characters[id] ?? cloneBible(runBible)), ...patch },
            },
          }));
        };

        const patchBibleGroup = (
          group: 'background' | 'personality' | 'demeanorByCompany' | 'romance',
          key: string,
          value: string,
        ): void => {
          if (!selectedCast || !runBible) return;
          const id = selectedCast.id;
          mutate((previous) => {
            const current = cloneBible(previous.characters[id] ?? runBible);
            (current[group] as unknown as Record<string, string>)[key] = value;
            return { ...previous, characters: { ...previous.characters, [id]: current } };
          });
        };

        const resetSelectedCast = (): void => {
          if (!selectedCast || !libraryCastRecord) return;
          const id = selectedCast.id;
          mutate((previous) => ({
            ...previous,
            characters: { ...previous.characters, [id]: cloneBible(libraryCastRecord.bible) },
          }));
        };

        const runAccent = normalizeHex(runBible?.accentColor ?? '') ?? DEFAULT_ACCENT_COLOR;
        const runName = selectedCast ? characterName(selectedCast) : '';
        const runInitial = (runName[0] ?? '?').toUpperCase();

        return (
          <div className={styles.castStep}>
            <div className={styles.castLayout}>
              <aside className={styles.castListPane} aria-label="Cast list">
                {selectedCharacters.length === 0 ? (
                  <p className={styles.emptyNote}>
                    {characters.length === 0
                      ? 'No characters in the library yet. Add characters in the Characters screen before starting a run.'
                      : 'No characters in the cast yet. Use + Add character to bring in someone from the library.'}
                  </p>
                ) : (
                  <ul className={styles.castList} aria-label="Major cast">
                    {selectedCharacters.map((record) => {
                      const name = characterName(record);
                      const accentColor =
                        normalizeHex(record.bible.accentColor) ?? DEFAULT_ACCENT_COLOR;
                      const initial = (name[0] ?? '?').toUpperCase();
                      const meta = [
                        record.bible.age !== null ? `Age ${record.bible.age}` : null,
                        record.bible.pronouns.trim() || null,
                      ]
                        .filter(Boolean)
                        .join(' · ');
                      const original = characters.find((item) => item.id === record.id);
                      const edited = original
                        ? JSON.stringify(record.bible) !== JSON.stringify(original.bible)
                        : false;
                      const active = selectedCast?.id === record.id;
                      return (
                        <li key={record.id}>
                          <button
                            type="button"
                            className={`${styles.castListItem} ${active ? styles.castListItemOn : ''}`}
                            onClick={() => setSelectedCastId(record.id)}
                            aria-pressed={active}
                            aria-label={`Edit ${name} for this run`}
                          >
                            <span
                              className={styles.avatarSmall}
                              style={{
                                color: accentColor,
                                borderColor: withAlpha(accentColor, 0.45),
                                background: withAlpha(accentColor, 0.14),
                              }}
                              aria-hidden="true"
                            >
                              {initial}
                            </span>
                            <span className={styles.castItemCopy}>
                              <span className={styles.castItemName}>
                                {name}
                                {edited && <span className={styles.editedBadge}>Edited</span>}
                              </span>
                              {meta && <span className={styles.castItemMeta}>{meta}</span>}
                              <span className={styles.castItemBio}>
                                {record.bible.bio.trim() || 'No bio yet.'}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </aside>

              <section className={styles.castDetail} aria-label="Character details">
                {selectedCast && runBible ? (
                  <>
                    <header className={styles.castDetailHead}>
                      <div className={styles.castDetailIdentity}>
                        <span
                          className={styles.avatar}
                          style={{
                            color: runAccent,
                            borderColor: withAlpha(runAccent, 0.45),
                            background: withAlpha(runAccent, 0.14),
                          }}
                          aria-hidden="true"
                        >
                          {runInitial}
                        </span>
                        <h3 className={styles.castDetailName}>{runName}</h3>
                      </div>
                      <div className={styles.castDetailActions}>
                        {castEdited && (
                          <button
                            type="button"
                            className={styles.linkBtn}
                            onClick={resetSelectedCast}
                          >
                            Reset to library
                          </button>
                        )}
                        <button
                          type="button"
                          className={styles.castRemoveBtn}
                          onClick={() => removeCharacter(selectedCast.id)}
                          aria-label={`Remove ${runName} from the cast`}
                        >
                          Remove from cast
                        </button>
                      </div>
                    </header>

                    <div className={styles.castForm}>
                      <div className={styles.formGrid}>
                        <div className={`${styles.field} ${styles.spanFull}`}>
                          <label htmlFor="run-char-name" className={styles.fieldLabel}>
                            Name
                          </label>
                          <input
                            id="run-char-name"
                            className={styles.input}
                            type="text"
                            value={runBible.name}
                            maxLength={BIBLE_LIMITS.name}
                            autoComplete="off"
                            spellCheck={false}
                            onChange={(event) => patchBible({ name: event.target.value })}
                          />
                        </div>
                        <div className={styles.field}>
                          <label htmlFor="run-char-age" className={styles.fieldLabel}>
                            Age
                          </label>
                          <input
                            id="run-char-age"
                            className={styles.input}
                            type="number"
                            min={AGE_RANGE.min}
                            max={AGE_RANGE.max}
                            step={1}
                            value={runBible.age ?? ''}
                            onChange={(event) => {
                              const raw = event.target.value;
                              patchBible({ age: raw.trim() === '' ? null : Number(raw) });
                            }}
                          />
                        </div>
                        <div className={styles.field}>
                          <label htmlFor="run-char-pronouns" className={styles.fieldLabel}>
                            Pronouns
                          </label>
                          <input
                            id="run-char-pronouns"
                            className={styles.input}
                            type="text"
                            value={runBible.pronouns}
                            maxLength={BIBLE_LIMITS.pronouns}
                            autoComplete="off"
                            spellCheck={false}
                            onChange={(event) => patchBible({ pronouns: event.target.value })}
                          />
                        </div>
                        <div className={styles.field}>
                          <label htmlFor="run-char-birthday" className={styles.fieldLabel}>
                            Birthday
                          </label>
                          <input
                            id="run-char-birthday"
                            className={styles.input}
                            type="text"
                            value={runBible.birthday}
                            maxLength={BIBLE_LIMITS.birthday}
                            placeholder="e.g. 14 March"
                            autoComplete="off"
                            spellCheck={false}
                            onChange={(event) => patchBible({ birthday: event.target.value })}
                          />
                        </div>
                        <div className={styles.field}>
                          <ColorField
                            id="run-char-accent"
                            label="Accent color"
                            value={runAccent}
                            onPreview={(hex) => patchBible({ accentColor: hex })}
                          />
                        </div>
                        <div className={`${styles.field} ${styles.spanFull}`}>
                          <label htmlFor="run-char-appearance" className={styles.fieldLabel}>
                            Physical appearance
                          </label>
                          <textarea
                            id="run-char-appearance"
                            className={styles.textarea}
                            rows={3}
                            value={runBible.appearance}
                            maxLength={BIBLE_LIMITS.appearance}
                            spellCheck={false}
                            onChange={(event) => patchBible({ appearance: event.target.value })}
                          />
                        </div>
                        <div className={`${styles.field} ${styles.spanFull}`}>
                          <label htmlFor="run-char-bio" className={styles.fieldLabel}>
                            Bio
                          </label>
                          <textarea
                            id="run-char-bio"
                            className={styles.textarea}
                            rows={4}
                            value={runBible.bio}
                            maxLength={BIBLE_LIMITS.bio}
                            spellCheck={false}
                            onChange={(event) => patchBible({ bio: event.target.value })}
                          />
                        </div>
                      </div>

                      <CollapsibleCastGroup title="Background">
                        <div className={styles.formGrid}>
                          {BACKGROUND_FIELDS.map(({ key, label, reminder }) => (
                            <div key={key} className={styles.field}>
                              <label
                                htmlFor={`run-char-background-${key}`}
                                className={styles.fieldLabel}
                              >
                                {label}
                              </label>
                              <textarea
                                id={`run-char-background-${key}`}
                                className={styles.textarea}
                                rows={2}
                                placeholder={reminder}
                                value={runBible.background[key]}
                                maxLength={BIBLE_LIMITS.long}
                                spellCheck={false}
                                onChange={(event) =>
                                  patchBibleGroup('background', key, event.target.value)
                                }
                              />
                            </div>
                          ))}
                        </div>
                      </CollapsibleCastGroup>

                      <CollapsibleCastGroup title="Personality">
                        <div className={styles.formGrid}>
                          {PERSONALITY_FIELDS.map(({ key, label, reminder }) => (
                            <div key={key} className={styles.field}>
                              <label
                                htmlFor={`run-char-personality-${key}`}
                                className={styles.fieldLabel}
                              >
                                {label}
                              </label>
                              <textarea
                                id={`run-char-personality-${key}`}
                                className={styles.textarea}
                                rows={2}
                                placeholder={reminder}
                                value={runBible.personality[key]}
                                maxLength={BIBLE_LIMITS.long}
                                spellCheck={false}
                                onChange={(event) =>
                                  patchBibleGroup('personality', key, event.target.value)
                                }
                              />
                            </div>
                          ))}
                        </div>
                      </CollapsibleCastGroup>

                      <CollapsibleCastGroup title="Demeanor by company">
                        <div className={styles.formGrid}>
                          {DEMEANOR_FIELDS.map(({ key, label, reminder }) => (
                            <div key={key} className={styles.field}>
                              <label
                                htmlFor={`run-char-demeanor-${key}`}
                                className={styles.fieldLabel}
                              >
                                {label}
                              </label>
                              <textarea
                                id={`run-char-demeanor-${key}`}
                                className={styles.textarea}
                                rows={2}
                                placeholder={reminder}
                                value={runBible.demeanorByCompany[key]}
                                maxLength={BIBLE_LIMITS.demeanor}
                                spellCheck={false}
                                onChange={(event) =>
                                  patchBibleGroup('demeanorByCompany', key, event.target.value)
                                }
                              />
                            </div>
                          ))}
                        </div>
                      </CollapsibleCastGroup>

                      <CollapsibleCastGroup title="Romance &amp; boundaries">
                        <div className={styles.formGrid}>
                          {ROMANCE_FIELDS.map(({ key, label, reminder }) => (
                            <div key={key} className={styles.field}>
                              <label
                                htmlFor={`run-char-romance-${key}`}
                                className={styles.fieldLabel}
                              >
                                {label}
                              </label>
                              <textarea
                                id={`run-char-romance-${key}`}
                                className={styles.textarea}
                                rows={2}
                                placeholder={reminder}
                                value={runBible.romance[key]}
                                maxLength={BIBLE_LIMITS.long}
                                spellCheck={false}
                                onChange={(event) =>
                                  patchBibleGroup('romance', key, event.target.value)
                                }
                              />
                            </div>
                          ))}
                        </div>
                      </CollapsibleCastGroup>

                      <CollapsibleCastGroup title="Attraction &amp; stat preference">
                        <div
                          className={styles.statChipRow}
                          role="group"
                          aria-label="Preferred stat"
                        >
                          {STAT_IDS.map((statId) => {
                            const on = runBible.statPreference === statId;
                            return (
                              <button
                                key={statId}
                                type="button"
                                className={`${styles.statChip} ${on ? styles.statChipOn : ''}`}
                                aria-pressed={on}
                                onClick={() => patchBible({ statPreference: statId })}
                              >
                                {STAT_LABELS[statId]}
                              </button>
                            );
                          })}
                        </div>
                      </CollapsibleCastGroup>
                    </div>
                  </>
                ) : (
                  <p className={styles.emptyNote}>
                    {characters.length === 0
                      ? 'Add characters in the Characters screen first.'
                      : 'No character selected.'}
                  </p>
                )}
              </section>
            </div>
            {castError && (
              <p className={styles.fieldError} role="alert">
                {castError}
              </p>
            )}
          </div>
        );
      }

      /* -------------------------------------------------------- protagonist */
      case 'protagonist': {
        const ageError = visibleField('protagonistAge');
        const colorError = visibleField('protagonistColor');
        const safeColor = normalizeHex(draft.protagonist.accentColor) ?? DEFAULT_ACCENT_COLOR;
        return (
          <>
            <section className={styles.section} aria-label="Protagonist">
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
          </>
        );
      }

      /* ----------------------------------------------------- character sheet */
      case 'sheet': {
        const statsError = visibleField('stats');
        const skillsError = visibleField('skills');
        const allowOverStatMax = draft.allowOverStatMax === true;
        return (
          <>
            <section className={styles.section} aria-labelledby="wizard-stats-title">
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
                  <span className={styles.statTotal} data-testid="stat-total">
                    Total {statTotalNow} / {STAT_TOTAL}
                  </span>
                </div>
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

            <section className={styles.section} aria-labelledby="wizard-skills-title">
              <div className={styles.sectionHead}>
                <h3 id="wizard-skills-title" className={styles.sectionTitle}>
                  Starting skills
                </h3>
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
          </>
        );
      }

      /* --------------------------------------------------------------- tone */
      case 'tone': {
        const toneError = visibleField('tone');
        const paceError = visibleField('pace');
        const customTone = draft.tone === CUSTOM_OPTION_ID;
        const customPace = draft.pace === CUSTOM_OPTION_ID;
        return (
          <>
            <fieldset className={styles.choiceGroup}>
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

            <fieldset className={styles.choiceGroup}>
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
          </>
        );
      }

      /* ------------------------------------------------------ relationships */
      case 'relationships': {
        const meterError = visibleField('meters');
        const relationshipErrors = showErrors ? (errors.relationshipErrors ?? {}) : {};
        return (
          <>
            {prefill && (
              <div className={styles.prefillProgress} role="status">
                <span className={styles.spinner} aria-hidden="true" />
                <span>
                  {prefill.phase === 'deciding'
                    ? 'Deciding relationships…'
                    : `Summarizing pair ${prefill.index} of ${prefill.total}…`}
                </span>
                <button
                  type="button"
                  className={styles.btnGhostDanger}
                  onClick={cancelPrefill}
                  aria-label="Cancel relationship prefill"
                >
                  Cancel
                </button>
              </div>
            )}
            {selectedCharacters.length === 0 ? (
              <p className={styles.emptyNote}>
                Select at least one character in the Characters step first.
              </p>
            ) : (
              <div className={styles.castStep}>
                <div className={styles.castLayout}>
                  <aside className={styles.castListPane} aria-label="Relationships cast list">
                    <ul className={styles.castList} aria-label="Cast for relationships">
                      {selectedCharacters.map((record) => {
                        const name = characterName(record);
                        const accent =
                          normalizeHex(record.bible.accentColor) ?? DEFAULT_ACCENT_COLOR;
                        const initial = (name[0] ?? '?').toUpperCase();
                        const meta = [
                          record.bible.age !== null ? `Age ${record.bible.age}` : null,
                          record.bible.pronouns.trim() || null,
                        ]
                          .filter(Boolean)
                          .join(' · ');
                        const active = selectedCast?.id === record.id;
                        return (
                          <li key={record.id}>
                            <button
                              type="button"
                              className={`${styles.castListItem} ${active ? styles.castListItemOn : ''}`}
                              onClick={() => setSelectedCastId(record.id)}
                              aria-pressed={active}
                              aria-label={`Select ${name}`}
                            >
                              <span
                                className={styles.avatarSmall}
                                style={{
                                  color: accent,
                                  borderColor: withAlpha(accent, 0.45),
                                  background: withAlpha(accent, 0.14),
                                }}
                                aria-hidden="true"
                              >
                                {initial}
                              </span>
                              <span className={styles.castItemCopy}>
                                <span className={styles.castItemName}>{name}</span>
                                {meta && <span className={styles.castItemMeta}>{meta}</span>}
                                <span className={styles.castItemBio}>
                                  {record.bible.bio.trim() || 'No bio yet.'}
                                </span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </aside>

                  <section className={styles.castDetail} aria-label="Relationship settings">
                    {selectedCast ? (
                      (() => {
                        const castName = characterName(selectedCast);
                        const castAccent =
                          normalizeHex(selectedCast.bible.accentColor) ?? DEFAULT_ACCENT_COLOR;
                        const castInitial = (castName[0] ?? '?').toUpperCase();
                        const meter = meterFor(draft, selectedCast.id);
                        const from = selectedCast.id;
                        const otherCastTargets = selectedCharacters.filter(
                          (record) => record.id !== from,
                        );
                        const protagonistName = protagonistRelationshipTargetName(draft);
                        const protagonistAccent =
                          normalizeHex(draft.protagonist.accentColor) ?? DEFAULT_ACCENT_COLOR;
                        const protagonistInitial = (protagonistName[0] ?? '?').toUpperCase();
                        const renderDirection = (
                          fromId: string,
                          toId: string,
                          fromName: string,
                          toName: string,
                        ): ReactNode => {
                          const setting = relationshipFor(draft, fromId, toId);
                          const key = `${fromId}>${toId}`;
                          const error = relationshipErrors[key];
                          const statusId = `rel-${fromId}-${toId}-status`;
                          const summaryId = `rel-${fromId}-${toId}-summary`;
                          const detailsId = `rel-${fromId}-${toId}-details`;
                          const unknownDefault = defaultUnknownRelationshipText(fromName, toName);
                          const isUnknown = setting.status === 'Unknown';
                          const summaryValue = isUnknown ? unknownDefault : setting.summary;
                          const detailsValue = isUnknown ? unknownDefault : setting.details;
                          return (
                            <div key={key} className={styles.directionRow}>
                              <div className={styles.field}>
                                <label htmlFor={statusId} className={styles.fieldLabel}>
                                  How {fromName} sees {toName}
                                </label>
                                <select
                                  id={statusId}
                                  className={styles.select}
                                  value={setting.status}
                                  disabled={prefillRunning}
                                  onChange={(event) => {
                                    const nextStatus = event.target.value as RelationshipStatus;
                                    if (nextStatus === 'Unknown' || isUnknown) {
                                      setRelationship(fromId, toId, {
                                        status: nextStatus,
                                        summary: '',
                                        details: '',
                                      });
                                    } else {
                                      setRelationship(fromId, toId, { status: nextStatus });
                                    }
                                  }}
                                >
                                  {RELATIONSHIP_STATUSES.map((status) => (
                                    <option key={status} value={status}>
                                      {status}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div className={`${styles.field} ${styles.directionSummary}`}>
                                <label htmlFor={summaryId} className={styles.fieldLabel}>
                                  What {fromName} thinks of {toName}
                                </label>
                                <input
                                  id={summaryId}
                                  className={`${styles.input} ${error ? styles.invalid : ''}`}
                                  type="text"
                                  value={summaryValue}
                                  maxLength={RELATIONSHIP_SUMMARY_MAX}
                                  placeholder="One sentence (optional)"
                                  disabled={prefillRunning || isUnknown}
                                  autoComplete="off"
                                  spellCheck={false}
                                  aria-invalid={error ? true : undefined}
                                  onChange={(event) =>
                                    setRelationship(fromId, toId, {
                                      summary: event.target.value,
                                    })
                                  }
                                />
                              </div>
                              <div className={`${styles.field} ${styles.directionDetails}`}>
                                <label htmlFor={detailsId} className={styles.fieldLabel}>
                                  Details of how {fromName} sees {toName}
                                </label>
                                <textarea
                                  id={detailsId}
                                  className={`${styles.textarea} ${error ? styles.invalid : ''}`}
                                  value={detailsValue}
                                  maxLength={RELATIONSHIP_DETAILS_MAX}
                                  placeholder="Longer summary of this relationship (optional)"
                                  disabled={prefillRunning || isUnknown}
                                  rows={2}
                                  spellCheck={false}
                                  aria-invalid={error ? true : undefined}
                                  onChange={(event) =>
                                    setRelationship(fromId, toId, {
                                      details: event.target.value,
                                    })
                                  }
                                />
                                {error && (
                                  <p className={styles.fieldError} role="alert">
                                    {error}
                                  </p>
                                )}
                              </div>
                            </div>
                          );
                        };
                        return (
                          <>
                            <div className={styles.castDetailHead}>
                              <div className={styles.castDetailIdentity}>
                                <span
                                  className={styles.avatar}
                                  style={{
                                    color: castAccent,
                                    borderColor: withAlpha(castAccent, 0.45),
                                    background: withAlpha(castAccent, 0.14),
                                  }}
                                  aria-hidden="true"
                                >
                                  {castInitial}
                                </span>
                                <h3 className={styles.castDetailName}>{castName}</h3>
                              </div>
                            </div>
                            <div className={styles.castForm}>
                              <div className={styles.castGroup}>
                                <div className={styles.castGroupHeading}>
                                  <span
                                    className={styles.avatarSmall}
                                    style={{
                                      color: protagonistAccent,
                                      borderColor: withAlpha(protagonistAccent, 0.45),
                                      background: withAlpha(protagonistAccent, 0.14),
                                    }}
                                    aria-hidden="true"
                                  >
                                    {protagonistInitial}
                                  </span>
                                  <h4 className={styles.castGroupTitle}>{protagonistName}</h4>
                                </div>
                                <div
                                  className={`${styles.castGroupBody} ${styles.directionStack}`}
                                  role="group"
                                  aria-label={`${castName} and ${protagonistName}`}
                                >
                                  {renderDirection(
                                    from,
                                    PROTAGONIST_RELATIONSHIP_ID,
                                    castName,
                                    protagonistName,
                                  )}
                                </div>
                              </div>
                              <div className={`${styles.castGroup} ${styles.startingMeters}`}>
                                {(['affinity', 'attraction'] as const).map((field) => {
                                  const label = field === 'affinity' ? 'Affinity' : 'Attraction';
                                  const value = meter[field];
                                  return (
                                    <div key={field} className={styles.meterRow}>
                                      <label
                                        htmlFor={`meter-${selectedCast.id}-${field}`}
                                        className={styles.meterLabel}
                                      >
                                        {label}
                                      </label>
                                      <input
                                        id={`meter-${selectedCast.id}-${field}`}
                                        className={styles.range}
                                        type="range"
                                        min={-100}
                                        max={100}
                                        step={1}
                                        value={value}
                                        aria-label={`${label} for ${castName}`}
                                        onChange={(event) =>
                                          setMeter(selectedCast.id, {
                                            [field]: Math.round(Number(event.target.value)),
                                          })
                                        }
                                      />
                                      <span className={styles.meterValue}>
                                        {formatAffinity(value)}
                                      </span>
                                      <div
                                        className={styles.meterPresets}
                                        role="group"
                                        aria-label={`${label} quick adjustments for ${castName}`}
                                      >
                                        {([-10, 10] as const).map((delta) => (
                                          <button
                                            key={delta}
                                            type="button"
                                            className={styles.tinyBtn}
                                            aria-label={`${
                                              delta > 0 ? 'Add 10 to' : 'Subtract 10 from'
                                            } ${label} for ${castName}`}
                                            disabled={
                                              delta < 0 ? value <= METER_MIN : value >= METER_MAX
                                            }
                                            onClick={() => stepMeter(selectedCast.id, field, delta)}
                                          >
                                            {delta > 0 ? `+${delta}` : `${delta}`}
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  );
                                })}
                                {meterError && (
                                  <p className={styles.fieldError} role="alert">
                                    {meterError}
                                  </p>
                                )}
                              </div>

                              <div className={styles.castGroup}>
                                <h4 className={styles.castGroupTitle}>Relationships</h4>
                                {otherCastTargets.length === 0 ? (
                                  <p className={styles.hint}>
                                    Add at least two selected characters to set relationships
                                    between them.
                                  </p>
                                ) : (
                                  <div className={styles.relationshipSections}>
                                    {otherCastTargets.map((other) => {
                                      const otherName = characterName(other);
                                      const otherAccent =
                                        normalizeHex(other.bible.accentColor) ??
                                        DEFAULT_ACCENT_COLOR;
                                      const otherInitial = (otherName[0] ?? '?').toUpperCase();
                                      const forwardStatus = relationshipFor(
                                        draft,
                                        from,
                                        other.id,
                                      ).status;
                                      const reverseStatus = relationshipFor(
                                        draft,
                                        other.id,
                                        from,
                                      ).status;
                                      const statusNotes: {
                                        key: string;
                                        status: RelationshipStatus;
                                        label: string;
                                      }[] = [];
                                      if (forwardStatus !== 'Unknown') {
                                        statusNotes.push({
                                          key: 'forward',
                                          status: forwardStatus,
                                          label: `${castName} sees ${otherName}`,
                                        });
                                      }
                                      if (
                                        reverseStatus !== 'Unknown' &&
                                        reverseStatus !== forwardStatus
                                      ) {
                                        statusNotes.push({
                                          key: 'reverse',
                                          status: reverseStatus,
                                          label: `${otherName} sees ${castName}`,
                                        });
                                      }
                                      const statusNote =
                                        statusNotes.length > 0 ? (
                                          <>
                                            {statusNotes.map((item, index) => (
                                              <span key={item.key} title={item.label}>
                                                {index > 0 ? ' · ' : ''}
                                                {item.status}
                                              </span>
                                            ))}
                                          </>
                                        ) : undefined;
                                      return (
                                        <CollapsibleCastGroup
                                          key={`${from}:${other.id}`}
                                          title={otherName}
                                          groupLabel={`${castName} and ${otherName}`}
                                          note={statusNote}
                                          defaultOpen={false}
                                          leading={
                                            <span
                                              className={styles.avatarSmall}
                                              style={{
                                                color: otherAccent,
                                                borderColor: withAlpha(otherAccent, 0.45),
                                                background: withAlpha(otherAccent, 0.14),
                                              }}
                                              aria-hidden="true"
                                            >
                                              {otherInitial}
                                            </span>
                                          }
                                        >
                                          {renderDirection(from, other.id, castName, otherName)}
                                          {renderDirection(other.id, from, otherName, castName)}
                                        </CollapsibleCastGroup>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            </div>
                          </>
                        );
                      })()
                    ) : (
                      <p className={styles.emptyNote}>
                        Select a character to view their relationship settings.
                      </p>
                    )}
                  </section>
                </div>
              </div>
            )}
          </>
        );
      }

      /* ----------------------------------------------------------- generate */
      case 'generate': {
        const generationGroups = groupGenerationPlan(generationPlan);
        const activeTaskIndex = generation ? generationTaskIndex(generationPlan, generation) : -1;
        const planRunning = generation !== null;
        const completedTaskSet = new Set(completedTaskIds);
        // Calendars depend on their character's generated home: the home must
        // exist first so its saved location can be used by calendar entries.
        const calendarHomeReady = (task: GenerationTask): boolean => {
          if (task.stage !== 'characters') return true;
          const characterId = task.id.startsWith('character-')
            ? task.id.slice('character-'.length)
            : '';
          const homeTaskId = `home-${characterId}`;
          if (
            generationPlan.some((candidate) => candidate.id === homeTaskId) &&
            !completedTaskSet.has(homeTaskId)
          ) {
            return false;
          }
          const home = normalizeCharacterHome(draft.characterHomes?.[characterId]);
          return !characterHomeIsEmpty(home) && Boolean(home.name.trim());
        };
        const taskStatus = (task: GenerationTask): GenerateTaskStatus => {
          if (planRunning) {
            if (runningTaskId) {
              if (task.id === runningTaskId) return 'active';
              return completedTaskSet.has(task.id) ? 'done' : 'pending';
            }
            const index = generationPlan.indexOf(task);
            if (index === activeTaskIndex) return 'active';
            if (index < activeTaskIndex) return 'done';
            return completedTaskSet.has(task.id) ? 'done' : 'pending';
          }
          return completedTaskSet.has(task.id) ? 'done' : 'pending';
        };
        const statusLabel = { pending: 'Waiting', active: 'Generating', done: 'Done' } as const;
        const completedCount =
          planRunning && !runningTaskId
            ? Math.max(0, activeTaskIndex)
            : generationPlan.filter((task) => completedTaskSet.has(task.id)).length;
        const toggleTaskOpen = (taskId: string): void => {
          setOpenTaskIds((previous) =>
            previous.includes(taskId)
              ? previous.filter((id) => id !== taskId)
              : [...previous, taskId],
          );
        };
        const groupSummary = (tasks: readonly GenerationTask[]) => {
          const statuses = tasks.map((task) => taskStatus(task));
          const done = statuses.filter((status) => status === 'done').length;
          const active = statuses.includes('active');
          const status: GenerateTaskStatus =
            done === tasks.length ? 'done' : active ? 'active' : 'pending';
          const statusText =
            done === tasks.length
              ? 'Done'
              : active || done > 0
                ? `${done} of ${tasks.length} done`
                : 'Waiting';
          const marker =
            done === tasks.length ? (
              '✓'
            ) : active ? (
              <span className={styles.spinner} />
            ) : (
              tasks.length
            );
          return { status, statusText, marker };
        };

        const renderTaskResult = (task: GenerationTask) => {
          if (task.stage === 'places') {
            const placeId = task.id.startsWith('place-') ? task.id.slice('place-'.length) : '';
            const libraryPlace = placeById.get(placeId);
            const run =
              draft.places[placeId] ?? (libraryPlace ? runPlaceFor(draft, libraryPlace) : null);
            if (!run) {
              return (
                <p className={styles.hint}>This location is no longer selected for the run.</p>
              );
            }
            const minors = run.minorCharacters ?? [];
            return (
              <div className={styles.generateMinorEditor}>
                <div className={styles.generateResultHead}>
                  <span className={styles.fieldLabel}>Minor characters</span>
                  <button
                    type="button"
                    className={styles.runMinorAddBtn}
                    onClick={() =>
                      patchRunPlace(placeId, {
                        minorCharacters: [
                          ...minors,
                          createMinorCharacter(
                            '',
                            '',
                            minors.map((minor) => minor.id),
                          ),
                        ],
                      })
                    }
                  >
                    + Add minor character
                  </button>
                </div>
                {minors.length === 0 ? (
                  <p className={styles.hint}>No minor characters for this location yet.</p>
                ) : (
                  <div
                    className={styles.runMinorList}
                    role="list"
                    aria-label={`Minor characters for ${task.title}`}
                  >
                    {minors.map((minor, index) => {
                      const labelBase = minor.name.trim() || `Minor character ${index + 1}`;
                      const nameId = `generate-minor-${placeId}-${minor.id}-name`;
                      const summaryId = `generate-minor-${placeId}-${minor.id}-summary`;
                      return (
                        <div
                          key={minor.id}
                          className={styles.runMinorCard}
                          role="listitem"
                          aria-label={labelBase}
                        >
                          <div className={styles.runMinorHead}>
                            <span className={styles.runMinorTitle}>{labelBase}</span>
                            <button
                              type="button"
                              className={styles.runMinorRemoveBtn}
                              onClick={() =>
                                patchRunPlace(placeId, {
                                  minorCharacters: minors.filter((item) => item.id !== minor.id),
                                })
                              }
                              aria-label={`Remove minor character ${labelBase} from ${task.title}`}
                            >
                              Remove
                            </button>
                          </div>
                          <div className={styles.runMinorField}>
                            <label htmlFor={nameId} className={styles.fieldLabel}>
                              Name
                            </label>
                            <input
                              id={nameId}
                              className={styles.input}
                              type="text"
                              value={minor.name}
                              maxLength={MINOR_CHARACTER_NAME_MAX}
                              placeholder="e.g. Mira"
                              autoComplete="off"
                              spellCheck={false}
                              onChange={(event) =>
                                patchRunPlace(placeId, {
                                  minorCharacters: minors.map((item) =>
                                    item.id === minor.id
                                      ? { ...item, name: event.target.value }
                                      : item,
                                  ),
                                })
                              }
                            />
                          </div>
                          <div className={styles.runMinorField}>
                            <div className={styles.runMinorSummaryHead}>
                              <label htmlFor={summaryId} className={styles.fieldLabel}>
                                Summary
                              </label>
                              <span className={styles.countdown}>
                                {Math.max(0, MINOR_CHARACTER_SUMMARY_MAX - minor.summary.length)}{' '}
                                left
                              </span>
                            </div>
                            <textarea
                              id={summaryId}
                              className={styles.textarea}
                              rows={2}
                              value={minor.summary}
                              maxLength={MINOR_CHARACTER_SUMMARY_MAX}
                              placeholder={MINOR_CHARACTER_SUMMARY_HINT}
                              spellCheck={false}
                              onChange={(event) =>
                                patchRunPlace(placeId, {
                                  minorCharacters: minors.map((item) =>
                                    item.id === minor.id
                                      ? { ...item, summary: event.target.value }
                                      : item,
                                  ),
                                })
                              }
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }

          if (task.stage === 'homes') {
            const characterId = task.id.startsWith('home-') ? task.id.slice('home-'.length) : '';
            const home = draft.characterHomes?.[characterId] ?? createEmptyCharacterHome();
            const patchHome = (patch: Partial<typeof home>) => {
              mutate((previous) =>
                syncCharacterHomePlaces({
                  ...previous,
                  characterHomes: {
                    ...(previous.characterHomes ?? {}),
                    [characterId]: {
                      ...(previous.characterHomes?.[characterId] ?? createEmptyCharacterHome()),
                      ...patch,
                    },
                  },
                }),
              );
            };
            const nameId = `generate-home-${characterId}-name`;
            const summaryId = `generate-home-${characterId}-summary`;
            const descriptionId = `generate-home-${characterId}-description`;
            return (
              <div className={styles.formGrid}>
                <div className={`${styles.field} ${styles.spanFull}`}>
                  <label htmlFor={nameId} className={styles.fieldLabel}>
                    Home name
                  </label>
                  <input
                    id={nameId}
                    className={styles.input}
                    type="text"
                    value={home.name}
                    maxLength={CHARACTER_HOME_LIMITS.name}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => patchHome({ name: event.target.value })}
                  />
                </div>
                <div className={`${styles.field} ${styles.spanFull}`}>
                  <label htmlFor={summaryId} className={styles.fieldLabel}>
                    Home summary
                  </label>
                  <textarea
                    id={summaryId}
                    className={styles.textarea}
                    rows={2}
                    value={home.summary}
                    maxLength={CHARACTER_HOME_LIMITS.summary}
                    spellCheck={false}
                    onChange={(event) => patchHome({ summary: event.target.value })}
                  />
                </div>
                <div className={`${styles.field} ${styles.spanFull}`}>
                  <label htmlFor={descriptionId} className={styles.fieldLabel}>
                    Home description
                  </label>
                  <textarea
                    id={descriptionId}
                    className={styles.textarea}
                    rows={4}
                    value={home.description}
                    maxLength={CHARACTER_HOME_LIMITS.description}
                    spellCheck={false}
                    onChange={(event) => patchHome({ description: event.target.value })}
                  />
                </div>
              </div>
            );
          }

          if (task.stage === 'characters') {
            const characterId = task.id.startsWith('character-')
              ? task.id.slice('character-'.length)
              : '';
            const bible = draft.characters[characterId] ?? createEmptyBible();
            const entries = draft.characterCalendars?.[characterId] ?? [];
            const replaceCalendar = (next: CharacterCalendarEvent[]) => {
              mutate((previous) => {
                const owners = [
                  PROTAGONIST_CALENDAR_OWNER,
                  ...[...new Set(previous.characterIds)].filter(
                    (id) => id !== PROTAGONIST_CALENDAR_OWNER,
                  ),
                ];
                const synced = replaceCalendarForOwner(
                  {
                    [PROTAGONIST_CALENDAR_OWNER]: previous.protagonistCalendar ?? [],
                    ...(previous.characterCalendars ?? {}),
                  },
                  characterId,
                  next,
                  owners,
                  normalizeStartDate(previous.startDate),
                );
                const characterCalendars = {
                  ...(previous.characterCalendars ?? {}),
                };
                for (const id of previous.characterIds) {
                  characterCalendars[id] = synced[id] ?? [];
                }
                return {
                  ...previous,
                  characterCalendars,
                  protagonistCalendar: synced[PROTAGONIST_CALENDAR_OWNER] ?? [],
                };
              });
            };
            return (
              <CalendarResultEditor
                characterId={characterId}
                characterName={bible.name.trim() || characterId}
                entries={entries}
                places={[
                  ...[...new Set(draft.placeIds)].map((id) => ({
                    id,
                    name: draft.places[id]?.name.trim() || id,
                  })),
                  ...characterHomeLocations(draft).map((location) => ({
                    id: location.id,
                    name: location.name,
                  })),
                ]}
                startDate={normalizeStartDate(draft.startDate)}
                attendeeOptions={[
                  {
                    id: PROTAGONIST_CALENDAR_OWNER,
                    name: draft.protagonist.name.trim() || 'the protagonist',
                  },
                  ...[...new Set(draft.characterIds)]
                    .filter((id) => id !== characterId && id !== PROTAGONIST_CALENDAR_OWNER)
                    .map((id) => ({
                      id,
                      name: draft.characters[id]?.name.trim() || id,
                    })),
                ]}
                onChange={replaceCalendar}
              />
            );
          }

          if (task.stage === 'summaries') {
            const characterId = task.id.startsWith('summary-')
              ? task.id.slice('summary-'.length)
              : '';
            const bible = draft.characters[characterId] ?? createEmptyBible();
            const summaryId = `generate-cast-summary-${characterId}`;
            return (
              <div className={styles.field}>
                <label htmlFor={summaryId} className={styles.fieldLabel}>
                  Cast summary for {bible.name.trim() || characterId}
                </label>
                <textarea
                  id={summaryId}
                  className={styles.textarea}
                  rows={5}
                  value={draft.characterSummaries?.[characterId] ?? ''}
                  maxLength={CAST_SUMMARY_MAX}
                  spellCheck={false}
                  onChange={(event) => {
                    const value = event.target.value;
                    mutate((previous) => ({
                      ...previous,
                      characterSummaries: {
                        ...(previous.characterSummaries ?? {}),
                        [characterId]: value,
                      },
                    }));
                  }}
                />
              </div>
            );
          }

          return (
            <div className={styles.field}>
              <label htmlFor="generate-opening-narration" className={styles.fieldLabel}>
                Opening narration
              </label>
              <textarea
                id="generate-opening-narration"
                className={styles.textarea}
                rows={10}
                value={(draft.openingMessages ?? []).join('\n\n')}
                spellCheck={false}
                onChange={(event) => {
                  const value = event.target.value;
                  patchDraft({
                    openingMessages: splitOpeningNarrationIntoMessages(value),
                  });
                }}
              />
            </div>
          );
        };

        const renderTaskLi = (
          task: GenerationTask,
          itemClass: string | undefined,
          groupId?: string,
        ) => {
          const index = generationPlan.indexOf(task);
          const status = taskStatus(task);
          const isDone = status === 'done';
          const isOpen = openTaskIds.includes(task.id);
          const homeReady = calendarHomeReady(task);
          const target = generationTaskTarget(task);
          const actionVerb = isDone ? 'Regenerate' : 'Generate';
          const actionLabel = `${actionVerb} ${target}`;
          const editLabel = `${isOpen ? 'Hide' : 'Edit'} result for ${target}`;
          const panelId = `generate-result-${task.id}`;
          return (
            <li
              key={task.id}
              className={`${itemClass ?? ''} ${
                status === 'active' ? styles.generateItemActive : ''
              } ${status === 'done' ? styles.generateItemDone : ''}`}
              data-group-id={groupId}
              data-task-id={task.id}
              data-status={status}
              aria-current={status === 'active' ? 'step' : undefined}
            >
              <span className={styles.generateMarker} aria-hidden="true">
                {status === 'done' ? (
                  '✓'
                ) : status === 'active' ? (
                  <span className={styles.spinner} />
                ) : (
                  index + 1
                )}
              </span>
              <span className={styles.generateItemCopy}>
                <span className={styles.generateItemHead}>
                  <span className={styles.generateItemTitle}>{task.title}</span>
                  <span className={styles.generateItemStatus}>{statusLabel[status]}</span>
                </span>
                {task.description ? (
                  <span className={styles.generateItemDesc}>{task.description}</span>
                ) : null}
              </span>
              <div className={styles.generateTaskActions}>
                <button
                  type="button"
                  className={styles.generateActionBtn}
                  onClick={() => startTaskGeneration(task)}
                  disabled={planRunning || !homeReady}
                  title={homeReady ? undefined : "Generate this character's home first."}
                  aria-label={actionLabel}
                >
                  {status === 'active' ? 'Generating…' : actionVerb}
                </button>
                {isDone ? (
                  <button
                    type="button"
                    className={styles.generateEditBtn}
                    onClick={() => toggleTaskOpen(task.id)}
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    aria-label={editLabel}
                  >
                    {isOpen ? 'Hide result' : 'Edit result'}
                  </button>
                ) : null}
              </div>
              {isOpen && isDone ? (
                <div
                  id={panelId}
                  className={styles.generateResultPanel}
                  role="group"
                  aria-label={`Edit result for ${target}`}
                >
                  {renderTaskResult(task)}
                </div>
              ) : null}
            </li>
          );
        };

        return (
          <section className={styles.section} aria-label="Generate">
            <div className={styles.generateActions}>
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={startGeneration}
                disabled={generateRunning}
              >
                Generate All
              </button>
            </div>
            {generation ? (
              <div className={styles.prefillProgress} role="status">
                <span className={styles.spinner} aria-hidden="true" />
                <span>{generation.label}</span>
                <button
                  type="button"
                  className={styles.btnGhostDanger}
                  onClick={cancelGeneration}
                  aria-label="Cancel generation"
                >
                  Cancel
                </button>
              </div>
            ) : null}
            <div className={styles.generatePlan}>
              <div className={styles.generatePlanHead}>
                <h3 className={styles.sectionTitle}>Extra details to generate</h3>
                <span className={styles.generatePlanCount} data-testid="generate-progress">
                  {completedCount} of {generationPlan.length} complete
                </span>
              </div>
              <ol className={styles.generateTree} aria-label="Generation order">
                {generationGroups.map((group) => {
                  const summary = groupSummary(group.tasks);
                  if (group.stage === 'opening') {
                    // Opening narration is a single final task rendered as a leaf row.
                    return renderTaskLi(group.tasks[0]!, styles.generateLeaf, group.id);
                  }
                  const meta =
                    group.stage === 'places'
                      ? `${group.tasks.length} ${
                          group.tasks.length === 1 ? 'location' : 'locations'
                        }`
                      : `${group.tasks.length} ${
                          group.tasks.length === 1 ? 'character' : 'characters'
                        }`;
                  return (
                    <GeneratePlanBranch
                      key={group.id}
                      groupId={group.id}
                      title={group.title}
                      meta={meta}
                      status={summary.status}
                      statusText={summary.statusText}
                      marker={summary.marker}
                    >
                      {group.tasks.map((task) => renderTaskLi(task, styles.generateItem))}
                    </GeneratePlanBranch>
                  );
                })}
              </ol>
            </div>
          </section>
        );
      }

      /* ------------------------------------------------------------- review */
      case 'review': {
        const titleError = visibleField('saveTitle');
        const selectedPlaces = draft.placeIds
          .map((id) => placeById.get(id))
          .filter((place): place is NonNullable<typeof place> => Boolean(place));
        const relationshipLines: string[] = [];
        const formatRelationshipLine = (
          subjectName: string,
          targetName: string,
          setting: RelationshipSetting,
        ): string => {
          const summary = setting.summary.trim();
          const details = setting.details.trim();
          return `${subjectName} sees ${targetName}: ${setting.status}${
            summary ? ` — ${summary}` : ''
          }${details ? ` | ${details}` : ''}`;
        };
        const isManualRelationship = (setting: RelationshipSetting): boolean =>
          setting.status !== 'Unknown' ||
          setting.summary.trim() !== '' ||
          setting.details.trim() !== '';
        for (const pair of candidateRelationshipPairs(
          selectedCharacters.map((record) => record.id),
        )) {
          const a = selectedCharacters.find((record) => record.id === pair.a);
          const b = selectedCharacters.find((record) => record.id === pair.b);
          if (!a || !b) continue;
          const aName = characterName(a);
          const bName = characterName(b);
          const forward = relationshipFor(draft, pair.a, pair.b);
          const backward = relationshipFor(draft, pair.b, pair.a);
          if (isManualRelationship(forward)) {
            relationshipLines.push(formatRelationshipLine(aName, bName, forward));
          }
          if (isManualRelationship(backward)) {
            relationshipLines.push(formatRelationshipLine(bName, aName, backward));
          }
        }
        const protagonistName = protagonistRelationshipTargetName(draft);
        for (const record of selectedCharacters) {
          const setting = relationshipFor(draft, record.id, PROTAGONIST_RELATIONSHIP_ID);
          if (isManualRelationship(setting)) {
            relationshipLines.push(
              formatRelationshipLine(characterName(record), protagonistName, setting),
            );
          }
        }
        const minorCharacterLines: {
          key: string;
          place: string;
          name: string;
          summary: string;
        }[] = [];
        for (const place of selectedPlaces) {
          const placeRun = runPlaceFor(draft, place);
          const placeName = placeRun.name.trim() || place.name;
          for (const minor of placeRun.minorCharacters ?? []) {
            minorCharacterLines.push({
              key: `${place.id}:${minor.id}`,
              place: placeName,
              name: minor.name.trim() || 'Unnamed minor character',
              summary: minor.summary.trim(),
            });
          }
        }
        const openingMessages = (draft.openingMessages ?? [])
          .map((message) => resolveCityTag(message, runCityName).trim())
          .filter(Boolean);
        const safeColor = normalizeHex(draft.protagonist.accentColor) ?? DEFAULT_ACCENT_COLOR;
        return (
          <>
            <section className={styles.section} aria-labelledby="review-city-title">
              <h3 id="review-city-title" className={styles.sectionTitle}>
                City &amp; home
              </h3>
              <dl className={styles.reviewList}>
                <div className={styles.reviewRow}>
                  <dt>City</dt>
                  <dd>{runCityName}</dd>
                </div>
                <div className={styles.reviewRow}>
                  <dt>Home base</dt>
                  <dd>
                    {draft.apartment.name.trim() || 'Apartment'} ·{' '}
                    {formatMoney(draft.apartment.rent)} / week · first due Day 8
                  </dd>
                </div>
                <div className={styles.reviewRow}>
                  <dt>Places for this run</dt>
                  <dd>
                    <span className={styles.placeNames}>
                      {selectedPlaces
                        .map((place) => runPlaceFor(draft, place).name.trim() || place.name)
                        .join(', ') || 'None'}
                    </span>{' '}
                    <span className={styles.hint}>
                      ({draft.placeIds.length} of {libraryCity.places.length})
                    </span>
                  </dd>
                </div>
                <div className={styles.reviewRow}>
                  <dt>Edited for this run</dt>
                  <dd>
                    {editedNames.length > 0 ? (
                      <span className={styles.placeNames}>
                        {editedNames.map((name, index) => (
                          <span key={`${name}-${index}`} className={styles.editedBadge}>
                            {name}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className={styles.hint}>No places edited for this run.</span>
                    )}
                  </dd>
                </div>
                <div className={styles.reviewRow}>
                  <dt>Minor characters</dt>
                  <dd>
                    {minorCharacterLines.length > 0 ? (
                      <ul className={styles.reviewBullets} aria-label="Minor characters">
                        {minorCharacterLines.map((minor) => (
                          <li key={minor.key}>
                            <strong>{minor.name}</strong>{' '}
                            <span className={styles.hint}>({minor.place})</span>
                            {minor.summary ? ` — ${minor.summary}` : ''}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className={styles.hint}>None added or generated yet.</span>
                    )}
                  </dd>
                </div>
              </dl>
            </section>

            <section className={styles.section} aria-labelledby="review-cast-title">
              <h3 id="review-cast-title" className={styles.sectionTitle}>
                Major cast
              </h3>
              <p className={styles.reviewText}>
                {selectedCharacters.length > 0
                  ? selectedCharacters.map((record) => characterName(record)).join(', ')
                  : 'No characters selected.'}
              </p>
            </section>

            <section className={styles.section} aria-labelledby="review-homes-title">
              <h3 id="review-homes-title" className={styles.sectionTitle}>
                Character homes
              </h3>
              {selectedCharacters.length === 0 ? (
                <p className={styles.hint}>No characters selected.</p>
              ) : (
                <ul className={styles.reviewBullets} aria-label="Character homes">
                  {selectedCharacters.map((record) => {
                    const name = characterName(record);
                    const home = draft.characterHomes?.[record.id];
                    const homeName = home?.name.trim();
                    return (
                      <li key={record.id}>
                        <strong>{name}</strong>
                        {homeName ? (
                          <>
                            {' - '}
                            <strong>{homeName}</strong>
                            {home?.summary.trim() ? `: ${home.summary.trim()}` : ''}
                            {home?.description.trim() ? ` ${home.description.trim()}` : ''}
                          </>
                        ) : (
                          ' - No home generated yet.'
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className={styles.section} aria-labelledby="review-summaries-title">
              <h3 id="review-summaries-title" className={styles.sectionTitle}>
                Cast summaries
              </h3>
              {selectedCharacters.length === 0 ? (
                <p className={styles.hint}>No characters selected.</p>
              ) : (
                <ul className={styles.reviewBullets} aria-label="Cast summaries">
                  {selectedCharacters.map((record) => {
                    const name = resolveCityTag(characterName(record), runCityName);
                    const summary = resolveCityTag(
                      draft.characterSummaries?.[record.id]?.trim() ?? '',
                      runCityName,
                    );
                    return (
                      <li key={record.id}>
                        <strong>{name}</strong>
                        {summary ? ` - ${summary}` : ' - No summary generated yet.'}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className={styles.section} aria-labelledby="review-calendar-title">
              <h3 id="review-calendar-title" className={styles.sectionTitle}>
                Calendars
              </h3>
              <p className={styles.reviewText}>
                Your Calendar app shows only your own calendar. It starts with no personal events
                yet - rent is due on the morning of every seventh day, starting on Day 8. Each
                character&apos;s own calendar is private to them.
              </p>
              {selectedCharacters.length === 0 ? (
                <p className={styles.hint}>No characters selected.</p>
              ) : (
                <ul className={styles.reviewBullets} aria-label="Cast calendars">
                  {selectedCharacters.map((record) => {
                    const name = characterName(record);
                    const entries = draft.characterCalendars?.[record.id] ?? [];
                    return (
                      <li key={record.id}>
                        <strong>{name}</strong>
                        {entries.length === 0 ? (
                          <> - No events scheduled yet.</>
                        ) : (
                          <ul className={styles.reviewBullets}>
                            {entries.map((entry) => {
                              const when =
                                entry.kind === 'recurring'
                                  ? `${WEEKDAY_LABELS[entry.weekday]} · ${TIME_OF_DAY_LABELS[entry.time]} · Recurring`
                                  : `${entry.date} · ${TIME_OF_DAY_LABELS[entry.time]} · Once-off`;
                              const location = entry.locationId
                                ? draft.places[entry.locationId]?.name.trim() || entry.locationId
                                : 'New location';
                              const attendeeNames = entry.attendees.map((id) =>
                                id === PROTAGONIST_CALENDAR_OWNER
                                  ? draft.protagonist.name.trim() || 'the protagonist'
                                  : draft.characters[id]?.name.trim() || id,
                              );
                              return (
                                <li key={entry.id}>
                                  <span className={styles.reviewCalendarTime}>{when}</span>{' '}
                                  <strong>{entry.title.trim() || 'Untitled event'}</strong>
                                  {entry.detail ? `: ${entry.detail}` : ''}
                                  {` · ${location}`}
                                  {attendeeNames.length > 0
                                    ? ` · With: ${attendeeNames.join(', ')}`
                                    : ''}
                                  {entry.kind === 'once' && entry.summary
                                    ? ` - ${entry.summary}`
                                    : ''}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className={styles.section} aria-labelledby="review-opening-title">
              <h3 id="review-opening-title" className={styles.sectionTitle}>
                Opening narration
              </h3>
              {openingMessages.length > 0 ? (
                <div className={styles.reviewNarrationList}>
                  {openingMessages.map((message, index) => (
                    <p key={index} className={styles.reviewNarration}>
                      {message}
                    </p>
                  ))}
                </div>
              ) : (
                <p className={styles.hint}>
                  No opening narration generated yet. Run Generate All to write the first morning.
                </p>
              )}
            </section>

            <section className={styles.section} aria-labelledby="review-protagonist-title">
              <h3 id="review-protagonist-title" className={styles.sectionTitle}>
                Protagonist
              </h3>
              <dl className={styles.reviewList}>
                <div className={styles.reviewRow}>
                  <dt>Name</dt>
                  <dd>{protagonistDisplayName(draft)}</dd>
                </div>
                {draft.protagonist.age !== null && Number.isFinite(draft.protagonist.age) && (
                  <div className={styles.reviewRow}>
                    <dt>Age</dt>
                    <dd>{draft.protagonist.age}</dd>
                  </div>
                )}
                <div className={styles.reviewRow}>
                  <dt>Pronouns</dt>
                  <dd>{protagonistDisplayPronouns(draft)}</dd>
                </div>
                <div className={styles.reviewRow}>
                  <dt>Accent color</dt>
                  <dd>
                    <span className={styles.reviewColor}>
                      <span
                        className={styles.colorSwatch}
                        style={{ background: safeColor }}
                        aria-hidden="true"
                      />
                      {safeColor}
                    </span>
                  </dd>
                </div>
                {draft.protagonist.appearance.trim() && (
                  <div className={styles.reviewRow}>
                    <dt>Appearance</dt>
                    <dd>{draft.protagonist.appearance.trim()}</dd>
                  </div>
                )}
                {draft.protagonist.bio.trim() && (
                  <div className={styles.reviewRow}>
                    <dt>Bio</dt>
                    <dd>{draft.protagonist.bio.trim()}</dd>
                  </div>
                )}
              </dl>
            </section>

            <section className={styles.section} aria-labelledby="review-sheet-title">
              <h3 id="review-sheet-title" className={styles.sectionTitle}>
                Character sheet
              </h3>
              <div className={styles.summaryPills}>
                {STAT_IDS.map((id, index) => (
                  <span key={id} className={styles.infoPill}>
                    {STAT_LABELS[id]} <strong>{statValues[index]}</strong>
                  </span>
                ))}
                <span className={styles.infoPill}>
                  Total <strong>{statTotalNow}</strong> / {STAT_TOTAL}
                </span>
              </div>
              <p className={styles.reviewText}>
                <strong>Starting skills:</strong>{' '}
                {selectedSkills.length > 0
                  ? selectedSkills.map((name) => `${name} (Beginner)`).join(', ')
                  : 'None'}
              </p>
              <p className={styles.reviewText}>
                <strong>Money:</strong> {formatMoney(STARTING_BALANCE)} starting cash ·{' '}
                {formatMoney(draft.apartment.rent)} weekly rent (first due Day 8)
              </p>
            </section>

            <section className={styles.section} aria-labelledby="review-world-title">
              <h3 id="review-world-title" className={styles.sectionTitle}>
                When, tone &amp; pace
              </h3>
              <dl className={styles.reviewList}>
                <div className={styles.reviewRow}>
                  <dt>Start</dt>
                  <dd>Day 1 · {formatStartDate(draft.startDate)} · Morning</dd>
                </div>
                <div className={styles.reviewRow}>
                  <dt>Tone</dt>
                  <dd>{toneLabel(draft.tone, draft.customTone)}</dd>
                </div>
                <div className={styles.reviewRow}>
                  <dt>Pace</dt>
                  <dd>{paceLabel(draft.pace, draft.customPace)}</dd>
                </div>
              </dl>
            </section>

            <section className={styles.section} aria-labelledby="review-relationships-title">
              <h3 id="review-relationships-title" className={styles.sectionTitle}>
                Starting meters &amp; relationships
              </h3>
              {selectedCharacters.length === 0 ? (
                <p className={styles.hint}>No characters selected.</p>
              ) : (
                <>
                  <ul className={styles.reviewBullets}>
                    {selectedCharacters.map((record) => {
                      const name = characterName(record);
                      const meter = meterFor(draft, record.id);
                      return (
                        <li key={record.id}>
                          {name}: Affinity {formatAffinity(meter.affinity)} · Attraction{' '}
                          {formatAffinity(meter.attraction)}
                        </li>
                      );
                    })}
                  </ul>
                  {relationshipLines.length > 0 ? (
                    <ul className={styles.reviewBullets}>
                      {relationshipLines.map((line, index) => (
                        <li key={`${line}-${index}`}>{line}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className={styles.hint}>All starting relationships are Unknown.</p>
                  )}
                </>
              )}
            </section>

            <section className={styles.section} aria-labelledby="review-title-label">
              <h3 id="review-title-label" className={styles.sectionTitle}>
                Save title
              </h3>
              <div className={styles.field}>
                <label htmlFor="review-save-title" className={styles.fieldLabel}>
                  Save title
                </label>
                <input
                  id="review-save-title"
                  className={`${styles.input} ${titleError ? styles.invalid : ''}`}
                  type="text"
                  value={savedTitle}
                  maxLength={SAVE_TITLE_MAX}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={titleError ? true : undefined}
                  aria-describedby={titleError ? 'review-save-title-error' : undefined}
                  onChange={(event) =>
                    mutate((previous) => ({
                      ...previous,
                      saveTitle: event.target.value,
                      saveTitleEdited: true,
                    }))
                  }
                />
                {titleError && (
                  <p id="review-save-title-error" className={styles.fieldError} role="alert">
                    {titleError}
                  </p>
                )}
                {draft.saveTitleEdited && (
                  <button
                    type="button"
                    className={styles.linkBtn}
                    onClick={() =>
                      mutate((previous) => ({
                        ...previous,
                        saveTitle: '',
                        saveTitleEdited: false,
                      }))
                    }
                  >
                    Use default title
                  </button>
                )}
                <span className={styles.hint}>
                  Default title: {defaultSaveTitle(draft, runCityName)}
                </span>
              </div>
            </section>
          </>
        );
      }

      default:
        return null;
    }
  };

  return (
    <main className={styles.screen} aria-label="New Game setup">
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
                  <span className={styles.stepNum} aria-hidden="true">
                    {done ? '✓' : index + 1}
                  </span>
                  <span className={styles.stepLabel}>{item.label}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </header>

      <div className={styles.body}>
        <section className={styles.panel} aria-labelledby="wizard-step-title">
          <div className={styles.panelHead}>
            <h2 id="wizard-step-title" ref={headingRef} className={styles.panelTitle} tabIndex={-1}>
              {step.label}
            </h2>
            {step.id === 'characters' && (
              <button type="button" className={styles.addBtn} onClick={openAddCast}>
                + Add character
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
                Ask AI to pre-decide relationships
              </button>
            )}
          </div>

          <div className={styles.panelBody}>{renderStep(step.id)}</div>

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
                  Back
                </button>
              ) : (
                <span />
              )}
              {step.id === 'review' ? (
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={() => void handleStart()}
                  disabled={navBusy || starting}
                >
                  {starting ? 'Starting…' : 'Start'}
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={goNextStep}
                  disabled={navBusy || (step.id === 'generate' && !generateDone)}
                >
                  Next
                </button>
              )}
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
