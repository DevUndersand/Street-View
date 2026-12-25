import { createEmptyBible } from '@/characters/bible';
import {
  PROTAGONIST_CALENDAR_OWNER,
  replaceCalendarForOwner,
  type CharacterCalendarEvent,
} from '@/characters/calendar';
import { CAST_SUMMARY_MAX } from '@/characters/castSummary';
import {
  CHARACTER_HOME_LIMITS,
  characterHomeIsEmpty,
  createEmptyCharacterHome,
  normalizeCharacterHome,
} from '@/characters/home';
import {
  MINOR_CHARACTER_NAME_MAX,
  MINOR_CHARACTER_SUMMARY_HINT,
  MINOR_CHARACTER_SUMMARY_MAX,
  createMinorCharacter,
} from '@/characters/minor';
import { IMPORTANT_DATE_LIMITS, type ImportantDate } from '@/city/calendarDates';
import type { CityRecord } from '@/city/city';
import {
  generationTaskIndex,
  groupGenerationPlan,
  type GenerationProgress,
  type GenerationTask,
} from '@/wizard/generationPass';
import {
  characterHomeLocations,
  normalizeStartDate,
  runPlaceFor,
  splitOpeningNarrationIntoMessages,
  syncCharacterHomePlaces,
  type RunPlaceDraft,
  type SetupDraft,
} from '@/wizard/setup';
import { CalendarResultEditor } from './CalendarResultEditor';
import {
  GeneratePlanBranch,
  generationTaskTarget,
  type GenerateTaskStatus,
} from './SetupWizardHelpers';
import styles from './SetupWizard.module.css';

interface GenerateStepProps {
  draft: SetupDraft;
  placeById: Map<string, CityRecord['places'][number]>;
  generationPlan: GenerationTask[];
  generation: GenerationProgress | null;
  completedTaskIds: string[];
  openTaskIds: string[];
  runningTaskId: string | null;
  generateRunning: boolean;
  setOpenTaskIds: (updater: (previous: string[]) => string[]) => void;
  patchDraft: (patch: Partial<SetupDraft>) => void;
  patchRunPlace: (placeId: string, patch: Partial<RunPlaceDraft>) => void;
  mutate: (updater: (previous: SetupDraft) => SetupDraft) => void;
  startGeneration: () => void;
  cancelGeneration: () => void;
  startTaskGeneration: (task: GenerationTask) => void;
}

const STATUS_LABEL = { pending: 'Waiting', active: 'Generating', done: 'Done' } as const;

export function GenerateStep({
  draft,
  placeById,
  generationPlan,
  generation,
  completedTaskIds,
  openTaskIds,
  runningTaskId,
  generateRunning,
  setOpenTaskIds,
  patchDraft,
  patchRunPlace,
  mutate,
  startGeneration,
  cancelGeneration,
  startTaskGeneration,
}: GenerateStepProps) {
  const generationGroups = groupGenerationPlan(generationPlan);
  const activeTaskIndex = generation ? generationTaskIndex(generationPlan, generation) : -1;
  const planRunning = generation !== null;
  const completedTaskSet = new Set(completedTaskIds);

  const calendarHomeReady = (task: GenerationTask): boolean => {
    if (task.stage !== 'characters') return true;
    const characterId = task.id.startsWith('character-') ? task.id.slice('character-'.length) : '';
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

  const completedCount =
    planRunning && !runningTaskId
      ? Math.max(0, activeTaskIndex)
      : generationPlan.filter((task) => completedTaskSet.has(task.id)).length;

  const toggleTaskOpen = (taskId: string): void => {
    setOpenTaskIds((previous) =>
      previous.includes(taskId) ? previous.filter((id) => id !== taskId) : [...previous, taskId],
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
      done === tasks.length ? '✓' : active ? <span className={styles.spinner} /> : tasks.length;
    return { status, statusText, marker };
  };

  const renderTaskResult = (task: GenerationTask) => {
    if (task.stage === 'places') {
      const placeId = task.id.startsWith('place-') ? task.id.slice('place-'.length) : '';
      const libraryPlace = placeById.get(placeId);
      const run = draft.places[placeId] ?? (libraryPlace ? runPlaceFor(draft, libraryPlace) : null);
      if (!run) {
        return <p className={styles.hint}>This location is no longer selected for the run.</p>;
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
                              item.id === minor.id ? { ...item, name: event.target.value } : item,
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
                          {Math.max(0, MINOR_CHARACTER_SUMMARY_MAX - minor.summary.length)} left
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
      return (
        <div className={styles.formGrid}>
          <div className={`${styles.field} ${styles.spanFull}`}>
            <label htmlFor={`generate-home-${characterId}-name`} className={styles.fieldLabel}>
              Home name
            </label>
            <input
              id={`generate-home-${characterId}-name`}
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
            <label htmlFor={`generate-home-${characterId}-summary`} className={styles.fieldLabel}>
              Home summary
            </label>
            <textarea
              id={`generate-home-${characterId}-summary`}
              className={styles.textarea}
              rows={2}
              value={home.summary}
              maxLength={CHARACTER_HOME_LIMITS.summary}
              spellCheck={false}
              onChange={(event) => patchHome({ summary: event.target.value })}
            />
          </div>
          <div className={`${styles.field} ${styles.spanFull}`}>
            <label
              htmlFor={`generate-home-${characterId}-description`}
              className={styles.fieldLabel}
            >
              Home description
            </label>
            <textarea
              id={`generate-home-${characterId}-description`}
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

    if (task.stage === 'seasonEvents') {
      const events = draft.importantDates ?? [];
      const placeOptions = [...new Set(draft.placeIds)].map((id) => ({
        id,
        name: draft.places[id]?.name.trim() || placeById.get(id)?.name.trim() || id,
      }));
      const updateEvent = (id: string, patch: Partial<ImportantDate>) => {
        mutate((previous) => ({
          ...previous,
          importantDates: (previous.importantDates ?? []).map((entry) =>
            entry.id === id ? { ...entry, ...patch } : entry,
          ),
        }));
      };
      const removeEvent = (id: string) => {
        mutate((previous) => ({
          ...previous,
          importantDates: (previous.importantDates ?? []).filter((entry) => entry.id !== id),
        }));
      };
      return (
        <div className={styles.field}>
          <span className={styles.fieldLabel}>Opening-season events</span>
          {events.length === 0 ? (
            <p className={styles.hint}>No seasonal events generated yet.</p>
          ) : (
            <div className={styles.stack} aria-label="Generated season events">
              {events.map((event, index) => {
                const defaultYear =
                  Number(normalizeStartDate(draft.startDate).slice(0, 4)) ||
                  new Date().getUTCFullYear();
                const dateValue = `${String(event.year ?? defaultYear).padStart(4, '0')}-${String(event.month).padStart(2, '0')}-${String(event.day).padStart(2, '0')}`;
                const locationValue = event.locationId
                  ? event.locationId
                  : event.newLocation
                    ? '__new__'
                    : '';
                return (
                  <div
                    key={event.id}
                    className={styles.cardInset ?? styles.field}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                      padding: '10px 12px',
                      border: '1px solid var(--line)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <input
                          type="date"
                          className={styles.input}
                          aria-label={`Event ${index + 1} date`}
                          value={dateValue}
                          onChange={(e) => {
                            const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e.target.value);
                            if (!match) return;
                            const nextYear = Number(match[1]);
                            const nextMonth = Number(match[2]);
                            const nextDay = Number(match[3]);
                            updateEvent(event.id, {
                              ...(event.year !== undefined ? { year: nextYear } : null),
                              month: nextMonth,
                              day: nextDay,
                            });
                          }}
                        />
                        <span className={styles.fieldLabel}>{event.scale}</span>
                      </div>
                      <button
                        type="button"
                        className={styles.btnGhostDanger}
                        aria-label={`Remove event ${index + 1}`}
                        onClick={() => removeEvent(event.id)}
                      >
                        Remove
                      </button>
                    </div>
                    <input
                      type="text"
                      className={styles.input}
                      aria-label={`Event ${index + 1} title`}
                      value={event.title}
                      maxLength={IMPORTANT_DATE_LIMITS.title}
                      spellCheck={false}
                      onChange={(e) => updateEvent(event.id, { title: e.target.value })}
                    />
                    <textarea
                      className={styles.textarea}
                      aria-label={`Event ${index + 1} detail`}
                      rows={2}
                      value={event.detail}
                      maxLength={IMPORTANT_DATE_LIMITS.detail}
                      spellCheck={false}
                      onChange={(e) => updateEvent(event.id, { detail: e.target.value })}
                    />
                    <select
                      className={styles.select}
                      aria-label={`Event ${index + 1} location`}
                      value={locationValue}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === '__new__') {
                          updateEvent(event.id, { locationId: undefined, newLocation: true });
                        } else if (!val) {
                          updateEvent(event.id, { locationId: undefined, newLocation: false });
                        } else {
                          updateEvent(event.id, { locationId: val, newLocation: false });
                        }
                      }}
                    >
                      <option value="">No specific venue</option>
                      <option value="__new__">New location (unlisted venue)</option>
                      {placeOptions.map((place) => (
                        <option key={place.id} value={place.id}>
                          {place.name}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    if (task.stage === 'specialDays') {
      const characterId = task.id.startsWith('special-days-')
        ? task.id.slice('special-days-'.length)
        : '';
      const entries = Object.entries(draft.specialDayOverrides ?? {})
        .map(([dateId, byChar]) => {
          const override = byChar[characterId];
          if (!override) return null;
          const dateEntry = (draft.importantDates ?? []).find((d) => d.id === dateId);
          return { dateId, title: dateEntry?.title ?? dateId, override };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);
      return (
        <div className={styles.field}>
          <span className={styles.fieldLabel}>Special-day reactions</span>
          {entries.length === 0 ? (
            <p className={styles.hint}>No special-day overrides generated yet.</p>
          ) : (
            <ul className={styles.reviewBullets} aria-label="Special-day overrides">
              {entries.map((item) => (
                <li key={item.dateId}>
                  <strong>{item.title}</strong>: {item.override.mode}
                  {'location' in item.override ? ` → ${item.override.location}` : ''}
                  {item.override.note ? ` (${item.override.note})` : ''}
                </li>
              ))}
            </ul>
          )}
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
          const characterCalendars = { ...(previous.characterCalendars ?? {}) };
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
      const characterId = task.id.startsWith('summary-') ? task.id.slice('summary-'.length) : '';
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
          onChange={(event) =>
            patchDraft({ openingMessages: splitOpeningNarrationIntoMessages(event.target.value) })
          }
        />
      </div>
    );
  };

  const renderTaskLi = (task: GenerationTask, itemClass: string | undefined, groupId?: string) => {
    const index = generationPlan.indexOf(task);
    const status = taskStatus(task);
    const isDone = status === 'done';
    const isOpen = openTaskIds.includes(task.id);
    const homeReady = calendarHomeReady(task);
    const target = generationTaskTarget(task);
    const actionVerb = isDone ? 'Regenerate' : 'Generate';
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
            <span className={styles.generateItemStatus}>{STATUS_LABEL[status]}</span>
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
            aria-label={`${actionVerb} ${target}`}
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
              aria-label={`${isOpen ? 'Hide' : 'Edit'} result for ${target}`}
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

  const completionPct =
    generationPlan.length > 0 ? Math.round((completedCount / generationPlan.length) * 100) : 0;

  return (
    <section className={styles.section} aria-label="Generate">
      <div className={`${styles.bentoCard} ${styles.generateHero}`}>
        <div className={styles.bentoKickerRow} aria-hidden="true">
          <span className={styles.bentoKicker}>01 // WORLD GENERATION PIPELINE</span>
          <span className={styles.bentoLine} />
        </div>
        <div className={styles.generateHeroRow}>
          <div className={styles.generateActions}>
            <button
              type="button"
              className={styles.btnPrimary}
              onClick={startGeneration}
              disabled={generateRunning}
            >
              <span className={styles.unskew}>Generate All</span>
            </button>
          </div>
          <div className={styles.generateHeroStats}>
            <span className={styles.generatePct} aria-hidden="true">
              {completionPct}%
            </span>
            <span className={styles.generatePlanCount} data-testid="generate-progress">
              {completedCount} of {generationPlan.length} complete
            </span>
          </div>
        </div>
        <div className={styles.generateBar} aria-hidden="true">
          <span
            className={`${styles.generateBarFill} ${
              completionPct === 100 ? styles.generateBarDone : ''
            }`}
            style={{ width: `${completionPct}%` }}
          />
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
              <span className={styles.unskew}>Cancel</span>
            </button>
          </div>
        ) : null}
      </div>

      <div className={`${styles.generatePlan} ${styles.bentoCard}`}>
        <div className={styles.generatePlanHead}>
          <h3 className={styles.sectionTitle}>Extra details to generate</h3>
        </div>
        <ol className={styles.generateTree} aria-label="Generation order">
          {generationGroups.map((group) => {
            const summary = groupSummary(group.tasks);
            if (group.stage === 'opening' || group.stage === 'seasonEvents') {
              return renderTaskLi(group.tasks[0]!, styles.generateLeaf, group.id);
            }
            const meta =
              group.stage === 'places'
                ? `${group.tasks.length} ${group.tasks.length === 1 ? 'location' : 'locations'}`
                : `${group.tasks.length} ${group.tasks.length === 1 ? 'character' : 'characters'}`;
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
