import type { CSSProperties } from 'react';
import {
  MINOR_CHARACTER_NAME_MAX,
  MINOR_CHARACTER_SUMMARY_HINT,
  MINOR_CHARACTER_SUMMARY_MAX,
  createMinorCharacter,
} from '@/characters/minor';
import {
  SEASON_IDS,
  SEASON_LABELS,
  SEASON_NOTE_MAX,
  seasonForDate,
  seasonStartDate,
  type SeasonId,
} from '@/city/calendarDates';
import {
  CITY_LIMITS,
  PLACE_LIMITS,
  TIME_OF_DAY_IDS,
  TIME_OF_DAY_LABELS,
  normalizePlaceColor,
  type CityPlace,
  type CityRecord,
  type TimeOfDayId,
} from '@/city/city';
import { PlaceIcon } from '@/components/city/PlaceIcon';
import { ColorField } from '@/components/settings/ColorField';
import { withAlpha } from '@/ui/theme';
import {
  formatStartDate,
  isPlaceEdited,
  runPlaceFor,
  type CityFieldsDraft,
  type PlaceFieldErrors,
  type RunPlaceDraft,
  type SetupDraft,
} from '@/wizard/setup';
import { RunPlaceImagePreview } from './SetupWizardHelpers';
import styles from './SetupWizard.module.css';

interface CityStepProps {
  draft: SetupDraft;
  libraryCity: CityRecord;
  selectedPlaceRecords: readonly CityPlace[];
  focusedPlace: CityPlace | null;
  showErrors: boolean;
  dateFellBack: boolean;
  cityNameError?: string;
  premiseError?: string;
  styleGuideError?: string;
  openingError?: string;
  placesError?: string;
  placeErrors: Record<string, PlaceFieldErrors>;
  patchCity: (patch: Partial<CityFieldsDraft>) => void;
  setStartDate: (value: string) => void;
  openAddPlace: () => void;
  setFocusedPlaceId: (id: string) => void;
  setPlaceIconOpen: (open: boolean) => void;
  resetRunPlace: (placeId: string) => void;
  removePlaceFromRun: (placeId: string) => void;
  patchRunPlace: (placeId: string, patch: Partial<RunPlaceDraft>) => void;
  setRunPlaceImage: (placeId: string, time: TimeOfDayId, file: File) => void;
  removeRunPlaceImage: (placeId: string, time: TimeOfDayId) => void;
}

export function CityStep({
  draft,
  libraryCity,
  selectedPlaceRecords,
  focusedPlace,
  showErrors,
  dateFellBack,
  cityNameError,
  premiseError,
  styleGuideError,
  openingError,
  placesError,
  placeErrors,
  patchCity,
  setStartDate,
  openAddPlace,
  setFocusedPlaceId,
  setPlaceIconOpen,
  resetRunPlace,
  removePlaceFromRun,
  patchRunPlace,
  setRunPlaceImage,
  removeRunPlaceImage,
}: CityStepProps) {
  return (
    <>
      <section className={`${styles.section} ${styles.bentoCard}`} aria-label="City">
        <div className={styles.bentoKickerRow} aria-hidden="true">
          <span className={styles.bentoKicker}>01 // WORLD &amp; TIMELINE</span>
          <span className={styles.bentoLine} />
        </div>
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
                <label htmlFor="start-season" className={styles.fieldLabel}>
                  Starting season
                </label>
                <span className={styles.countdown}>Day 1 · Morning</span>
              </div>
              <select
                id="start-season"
                className={styles.input}
                aria-label="Starting season"
                value={seasonForDate(draft.startDate)}
                onChange={(event) => {
                  const season = event.target.value as SeasonId;
                  const year =
                    Number(draft.startDate.slice(0, 4)) || new Date().getUTCFullYear();
                  setStartDate(seasonStartDate(season, year));
                }}
              >
                {SEASON_IDS.map((season) => (
                  <option key={season} value={season}>
                    {SEASON_LABELS[season]}
                  </option>
                ))}
              </select>
              <span className={styles.datePreviewText} aria-live="polite">
                {formatStartDate(draft.startDate)}
                {dateFellBack ? ' · default' : ''}
              </span>
            </div>
          </div>
          {(
            [
              ['wizard-city-premise', 'Premise', 'premise', premiseError, CITY_LIMITS.premise],
              [
                'wizard-city-style-guide',
                'Style guide',
                'styleGuide',
                styleGuideError,
                CITY_LIMITS.styleGuide,
              ],
              [
                'wizard-city-opening',
                'Opening',
                'openingInstructions',
                openingError,
                CITY_LIMITS.openingInstructions,
              ],
            ] as const
          ).map(([id, label, key, error, maxLength]) => (
            <div key={key} className={styles.field}>
              <label htmlFor={id} className={styles.fieldLabel}>
                {label}
                <span className={styles.req} aria-hidden="true">
                  {' '}
                  *
                </span>
              </label>
              <textarea
                id={id}
                className={`${styles.textarea} ${styles.cityTextarea} ${error ? styles.invalid : ''}`}
                rows={5}
                value={draft.city[key]}
                maxLength={maxLength}
                spellCheck={false}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${id}-error` : undefined}
                onChange={(event) => patchCity({ [key]: event.target.value })}
              />
              {error && (
                <p id={`${id}-error`} className={styles.fieldError} role="alert">
                  {error}
                </p>
              )}
            </div>
          ))}
        </div>
        <div className={styles.formGrid} aria-label="Seasonal city notes" style={{ marginTop: 14 }}>
          {SEASON_IDS.map((season) => {
            const fieldId = `wizard-city-season-${season}`;
            return (
              <div key={season} className={styles.field}>
                <label htmlFor={fieldId} className={styles.fieldLabel}>
                  City in {SEASON_LABELS[season]}
                </label>
                <textarea
                  id={fieldId}
                  className={styles.textarea}
                  rows={2}
                  value={draft.city.seasonNotes?.[season] ?? ''}
                  maxLength={SEASON_NOTE_MAX}
                  spellCheck={false}
                  placeholder={`Optional atmosphere, weather, and rhythms for ${SEASON_LABELS[season].toLowerCase()}.`}
                  onChange={(event) =>
                    patchCity({
                      seasonNotes: {
                        ...(draft.city.seasonNotes ?? {}),
                        [season]: event.target.value,
                      },
                    })
                  }
                />
              </div>
            );
          })}
        </div>
      </section>

      <section
        className={`${styles.section} ${styles.bentoCard}`}
        aria-labelledby="wizard-places-title"
      >
        <div className={styles.bentoKickerRow} aria-hidden="true">
          <span className={styles.bentoKicker}>02 // RUN DESTINATIONS</span>
          <span className={styles.bentoLine} />
        </div>
        <div className={styles.sectionHead}>
          <h3 id="wizard-places-title" className={styles.sectionTitle}>
            Places for this run
          </h3>
          <button type="button" className={styles.addBtn} onClick={openAddPlace}>
            <span className={styles.unskew}>+ Add places</span>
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
                const minorErrors = showErrors ? (fieldErrors.minorCharacterErrors ?? {}) : {};
                const minorListError = showErrors ? fieldErrors.minorCharacters : undefined;
                const summaryLeft = Math.max(0, PLACE_LIMITS.summary - run.summary.length);
                const descriptionLeft = Math.max(
                  0,
                  PLACE_LIMITS.description - run.description.length,
                );
                const displayName = run.name.trim() || focusedPlace.name;
                const iconColor = normalizePlaceColor(run.color);
                return (
                  <div
                    key={focusedPlace.id}
                    className={styles.detailAnimate}
                    style={{ '--item-accent': iconColor } as CSSProperties}
                  >
                    <div className={`${styles.castDetailHead} ${styles.spotlightHead}`}>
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
                          <p id="run-place-name-error" className={styles.fieldError} role="alert">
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
                      <div className={styles.runBgGrid} role="group" aria-label="Place backgrounds">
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
                            const labelBase = minor.name.trim() || `Minor character ${index + 1}`;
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
                        aria-describedby={summaryError ? 'run-place-summary-error' : undefined}
                        onChange={(event) =>
                          patchRunPlace(focusedPlace.id, { summary: event.target.value })
                        }
                      />
                      {summaryError && (
                        <p id="run-place-summary-error" className={styles.fieldError} role="alert">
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
                  </div>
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
