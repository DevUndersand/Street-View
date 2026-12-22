import {
  CALENDAR_LIMITS,
  WEEKDAY_IDS,
  WEEKDAY_LABELS,
  createCalendarEvent,
  nextFreeOnceSlot,
  nextFreeRecurringSlot,
  normalizeCalendarDate,
  type CalendarEventKind,
  type CharacterCalendarEvent,
  type WeekdayId,
} from '@/characters/calendar';
import { TIME_OF_DAY_IDS, TIME_OF_DAY_LABELS, type TimeOfDayId } from '@/city/city';
import styles from './SetupWizard.module.css';

/**
 * Compact run-only Calendar editor shown in a completed calendar's result panel.
 */
export function CalendarResultEditor({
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
  const patchEntry = (index: number, patch: Partial<CharacterCalendarEvent>) => {
    onChange(entries.map((item, i) => (i === index ? ({ ...item, ...patch } as CharacterCalendarEvent) : item)));
  };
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
    const converted =
      kind === 'once'
        ? (() => {
            const slot = nextFreeOnceSlot(others, entry.time, startDate);
            return createCalendarEvent('once', {
              date: slot.date,
              time: slot.time,
              title: entry.title,
              detail: entry.detail,
              summary: '',
              locationId: entry.locationId,
              attendees: entry.attendees,
              taken,
            });
          })()
        : (() => {
            const slot = nextFreeRecurringSlot(others, entry.time);
            return createCalendarEvent('recurring', {
              weekday: slot.weekday,
              time: slot.time,
              title: entry.title,
              detail: entry.detail,
              locationId: entry.locationId,
              attendees: entry.attendees,
              taken,
            });
          })();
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
                        onChange={(event) =>
                          patchEntry(index, { weekday: event.target.value as WeekdayId })
                        }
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
                        onChange={(event) =>
                          patchEntry(index, {
                            date: normalizeCalendarDate(event.target.value) ?? entry.date,
                          })
                        }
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
                      onChange={(event) =>
                        patchEntry(index, { time: event.target.value as TimeOfDayId })
                      }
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
                        patchEntry(index, {
                          locationId: nextLocationId,
                          newLocation: nextLocationId === null,
                        });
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
                      onChange={(event) => patchEntry(index, { title: event.target.value })}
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
                                patchEntry(index, { attendees: next });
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
                      onChange={(event) => patchEntry(index, { detail: event.target.value })}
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
