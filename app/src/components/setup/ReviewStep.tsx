import { DEFAULT_ACCENT_COLOR, STAT_IDS, STAT_LABELS } from '@/characters/bible';
import { PROTAGONIST_CALENDAR_OWNER } from '@/characters/calendar';
import type { CharacterRecord } from '@/characters/bible';
import { SEASON_LABELS, seasonForDate } from '@/city/calendarDates';
import { WEEKDAY_IDS, WEEKDAY_LABELS } from '@/characters/calendar';
import { TIME_OF_DAY_IDS, TIME_OF_DAY_LABELS, type CityRecord } from '@/city/city';
import { resolveCityTag } from '@/city/cityTag';
import { formatAffinity, formatMoney } from '@/lib/format';
import { normalizeHex } from '@/ui/theme';
import { candidateRelationshipPairs } from '@/wizard/relationshipPrefill';
import {
  PROTAGONIST_RELATIONSHIP_ID,
  SAVE_TITLE_MAX,
  STARTING_BALANCE,
  STAT_TOTAL,
  defaultSaveTitle,
  formatStartDate,
  paceLabel,
  protagonistDisplayName,
  protagonistDisplayPronouns,
  protagonistRelationshipTargetName,
  relationshipFor,
  runPlaceFor,
  toneLabel,
  meterFor,
  type RelationshipSetting,
  type SetupDraft,
} from '@/wizard/setup';
import { characterName } from './SetupWizardHelpers';
import styles from './SetupWizard.module.css';

interface ReviewStepProps {
  draft: SetupDraft;
  libraryCity: CityRecord;
  placeById: Map<string, CityRecord['places'][number]>;
  selectedCharacters: CharacterRecord[];
  runCityName: string;
  editedNames: string[];
  statValues: number[];
  statTotalNow: number;
  selectedSkills: string[];
  savedTitle: string;
  titleError?: string;
  mutate: (updater: (previous: SetupDraft) => SetupDraft) => void;
}

function formatRelationshipLine(
  subjectName: string,
  targetName: string,
  setting: RelationshipSetting,
): string {
  const summary = setting.summary.trim();
  const details = setting.details.trim();
  return `${subjectName} sees ${targetName}: ${setting.status}${
    summary ? ` — ${summary}` : ''
  }${details ? ` | ${details}` : ''}`;
}

function isManualRelationship(setting: RelationshipSetting): boolean {
  return (
    setting.status !== 'Unknown' || setting.summary.trim() !== '' || setting.details.trim() !== ''
  );
}

export function ReviewStep({
  draft,
  libraryCity,
  placeById,
  selectedCharacters,
  runCityName,
  editedNames,
  statValues,
  statTotalNow,
  selectedSkills,
  savedTitle,
  titleError,
  mutate,
}: ReviewStepProps) {
  const selectedPlaces = draft.placeIds
    .map((id) => placeById.get(id))
    .filter((place): place is NonNullable<typeof place> => Boolean(place));

  const relationshipLines: string[] = [];
  for (const pair of candidateRelationshipPairs(selectedCharacters.map((record) => record.id))) {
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

  const minorCharacterLines: { key: string; place: string; name: string; summary: string }[] = [];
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
    <div className={styles.reviewBentoGrid}>
      <section
        className={`${styles.section} ${styles.bentoCard} ${styles.bentoCardSpan}`}
        aria-labelledby="review-city-title"
      >
        <div className={styles.bentoKickerRow} aria-hidden="true">
          <span className={styles.bentoKicker}>01 // WORLD DOSSIER</span>
          <span className={styles.bentoLine} />
        </div>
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
              {draft.apartment.name.trim() || 'Apartment'} · {formatMoney(draft.apartment.rent)} /
              week · first due Day 8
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

      <section
        className={`${styles.section} ${styles.bentoCard}`}
        aria-labelledby="review-cast-title"
      >
        <div className={styles.bentoKickerRow} aria-hidden="true">
          <span className={styles.bentoKicker}>02 // ROSTER</span>
          <span className={styles.bentoLine} />
        </div>
        <h3 id="review-cast-title" className={styles.sectionTitle}>
          Major cast
        </h3>
        <p className={styles.reviewText}>
          {selectedCharacters.length > 0
            ? selectedCharacters.map((record) => characterName(record)).join(', ')
            : 'No characters selected.'}
        </p>
      </section>

      <section
        className={`${styles.section} ${styles.bentoCard}`}
        aria-labelledby="review-homes-title"
      >
        <div className={styles.bentoKickerRow} aria-hidden="true">
          <span className={styles.bentoKicker}>03 // RESIDENCES</span>
          <span className={styles.bentoLine} />
        </div>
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

      <section
        className={`${styles.section} ${styles.bentoCard} ${styles.bentoCardSpan}`}
        aria-labelledby="review-summaries-title"
      >
        <div className={styles.bentoKickerRow} aria-hidden="true">
          <span className={styles.bentoKicker}>04 // CAST BRIEFS</span>
          <span className={styles.bentoLine} />
        </div>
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

      <section
        className={`${styles.section} ${styles.bentoCard} ${styles.bentoCardSpan}`}
        aria-labelledby="review-calendar-title"
      >
        <div className={styles.bentoKickerRow} aria-hidden="true">
          <span className={styles.bentoKicker}>05 // SCHEDULES</span>
          <span className={styles.bentoLine} />
        </div>
        <h3 id="review-calendar-title" className={styles.sectionTitle}>
          Calendars
        </h3>
        <p className={styles.reviewText}>
          Your Calendar app shows only your own calendar. It starts with no personal events yet -
          rent is due on the morning of every seventh day, starting on Day 8. Each character&apos;s
          own calendar is private to them.
        </p>
        {selectedCharacters.length === 0 ? (
          <p className={styles.hint}>No characters selected.</p>
        ) : (
          <ul className={styles.reviewBullets} aria-label="Cast calendars">
            {selectedCharacters.map((record) => {
              const name = characterName(record);
              const entries = draft.characterCalendars?.[record.id] ?? [];
              const schedule = draft.characterSchedules?.[record.id];
              const fixedSlots = schedule
                ? WEEKDAY_IDS.flatMap((wd) =>
                    TIME_OF_DAY_IDS.map((slot) => {
                      const cell = schedule[wd]?.[slot];
                      if (!cell || !cell.location || cell.location === 'floating') return null;
                      const placeName =
                        draft.places[cell.location]?.name.trim() || cell.location;
                      return `${WEEKDAY_LABELS[wd].slice(0, 3)} ${TIME_OF_DAY_LABELS[slot]}: ${placeName}${cell.activity ? ` (${cell.activity})` : ''}`;
                    }).filter((item): item is string => Boolean(item)),
                  )
                : [];
              return (
                <li key={record.id}>
                  <strong>{name}</strong>
                  {fixedSlots.length > 0 && (
                    <div className={styles.hint}>
                      Weekly routine (setup preview only): {fixedSlots.slice(0, 6).join(' · ')}
                      {fixedSlots.length > 6 ? ` · +${fixedSlots.length - 6} more` : ''}
                    </div>
                  )}
                  {entries.length === 0 ? (
                    <> - No events scheduled yet.</>
                  ) : (
                    <ul className={styles.reviewBullets}>
                      {entries.map((entry) => {
                        const when = `${entry.date} · ${TIME_OF_DAY_LABELS[entry.time]} · Once-off`;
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
                            {attendeeNames.length > 0 ? ` · With: ${attendeeNames.join(', ')}` : ''}
                            {entry.kind === 'once' && entry.summary ? ` - ${entry.summary}` : ''}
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

      <section
        className={`${styles.section} ${styles.bentoCard} ${styles.bentoCardSpan}`}
        aria-labelledby="review-opening-title"
      >
        <div className={styles.bentoKickerRow} aria-hidden="true">
          <span className={styles.bentoKicker}>06 // FIRST MORNING SCRIPT</span>
          <span className={styles.bentoLine} />
        </div>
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

      <section
        className={`${styles.section} ${styles.bentoCard}`}
        aria-labelledby="review-protagonist-title"
      >
        <div className={styles.bentoKickerRow} aria-hidden="true">
          <span className={styles.bentoKicker}>07 // PROTAGONIST</span>
          <span className={styles.bentoLine} />
        </div>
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

      <section
        className={`${styles.section} ${styles.bentoCard}`}
        aria-labelledby="review-sheet-title"
      >
        <div className={styles.bentoKickerRow} aria-hidden="true">
          <span className={styles.bentoKicker}>08 // STATS &amp; LOADOUT</span>
          <span className={styles.bentoLine} />
        </div>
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

      <section
        className={`${styles.section} ${styles.bentoCard}`}
        aria-labelledby="review-world-title"
      >
        <div className={styles.bentoKickerRow} aria-hidden="true">
          <span className={styles.bentoKicker}>09 // CAMPAIGN VIBE</span>
          <span className={styles.bentoLine} />
        </div>
        <h3 id="review-world-title" className={styles.sectionTitle}>
          When, tone &amp; pace
        </h3>
        <dl className={styles.reviewList}>
          <div className={styles.reviewRow}>
            <dt>Start</dt>
            <dd>
              Day 1 · {SEASON_LABELS[seasonForDate(draft.startDate)]} ·{' '}
              {formatStartDate(draft.startDate)} · Morning
            </dd>
          </div>
          {(draft.importantDates?.length ?? 0) > 0 && (
            <div className={styles.reviewRow}>
              <dt>Season events</dt>
              <dd>{draft.importantDates!.length} scheduled for opening season</dd>
            </div>
          )}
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

      <section
        className={`${styles.section} ${styles.bentoCard}`}
        aria-labelledby="review-relationships-title"
      >
        <div className={styles.bentoKickerRow} aria-hidden="true">
          <span className={styles.bentoKicker}>10 // INITIAL BONDS</span>
          <span className={styles.bentoLine} />
        </div>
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

      <section
        className={`${styles.section} ${styles.bentoCard} ${styles.bentoCardSpan} ${styles.reviewLaunchCard}`}
        aria-labelledby="review-title-label"
      >
        <div className={styles.bentoKickerRow} aria-hidden="true">
          <span className={styles.bentoKickerAction}>FINAL // READY FOR DAY 1</span>
          <span className={styles.bentoLine} />
        </div>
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
          <span className={styles.hint}>Default title: {defaultSaveTitle(draft, runCityName)}</span>
        </div>
      </section>
    </div>
  );
}
