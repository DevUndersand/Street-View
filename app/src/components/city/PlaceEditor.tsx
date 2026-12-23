import { useEffect, useState, type CSSProperties, type ChangeEvent } from 'react';
import {
  MINOR_CHARACTER_NAME_MAX,
  MINOR_CHARACTER_SUMMARY_HINT,
  MINOR_CHARACTER_SUMMARY_MAX,
  createMinorCharacter,
  type MinorCharacter,
} from '@/characters/minor';
import { platform } from '@/platform';
import {
  BACKDROP_IDS,
  BACKDROP_LABELS,
  DEFAULT_PLACE_COLOR,
  PLACE_ICON_IDS,
  PLACE_ICON_LABELS,
  PLACE_LIMITS,
  TIME_OF_DAY_IDS,
  TIME_OF_DAY_LABELS,
  isBackdropPreset,
  isCountdownLow,
  remainingChars,
  type PlaceDraft,
  type PlaceErrors,
  type TimeOfDayId,
} from '@/city/city';
import { readPlaceImageBlob } from '@/city/placeImages';
import { ColorField } from '@/components/settings/ColorField';
import { Modal } from '@/components/ui/Modal';
import { contrastRatio, normalizeHex, withAlpha } from '@/ui/theme';
import { PlaceIcon } from './PlaceIcon';
import styles from './CityScreen.module.css';

const TIME_SHORT: Record<TimeOfDayId, string> = {
  morning: 'AM',
  midday: 'MID',
  afternoon: 'PM',
  evening: 'EVE',
  night: 'NGT',
};

/** Resolve an existing background image from a saved place's images/ folder. */
function usePlaceImageUrl(placeId: string | null, file: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    setUrl(null);
    if (!placeId || !file) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    readPlaceImageBlob(platform.places, placeId, file)
      .then((blob) => {
        if (cancelled || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        /* missing image — show the placeholder */
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [placeId, file]);

  return url;
}

function PlaceBackgroundImage({
  placeId,
  file,
  alt,
  className,
}: {
  placeId: string | null;
  file: string | null;
  alt: string;
  className?: string;
}) {
  const url = usePlaceImageUrl(placeId, file);
  if (!url) return <span className={`${styles.bgPending} ${className ?? ''}`} aria-hidden="true" />;
  return <img src={url} alt={alt} className={className} />;
}

interface PlaceEditorProps {
  entry: PlaceDraft;
  /** Raw validation errors for this place (shown only while showErrors). */
  errors: PlaceErrors;
  showErrors: boolean;
  /** True when this place is new or differs from its saved version. */
  dirty: boolean;
  canRemove: boolean;
  /** True while any save (this place or the whole library) is in progress. */
  saving: boolean;
  savingPlace: boolean;
  duplicating: boolean;
  exporting: boolean;
  onChange: (
    patch: Partial<
      Pick<
        PlaceDraft,
        | 'id'
        | 'name'
        | 'backdrop'
        | 'icon'
        | 'color'
        | 'summary'
        | 'description'
        | 'minorCharacters'
      >
    >,
  ) => void;
  /** Set (or replace) the background image for one time-of-day slot. */
  onAddImage: (time: TimeOfDayId, file: File) => void;
  onRemoveImage: (imageKey: string) => void;
  onSave: () => void;
  onDuplicate: () => void;
  onExport: () => void;
  onRevert: () => void;
  onDiscard: () => void;
  onRemove: () => void;
}

/**
 * Kinetic JRPG Location Showcase & Atlas Studio:
 * Left stage displays the full-bleed time-of-day location backdrop with a live
 * 5-slot time switcher, oversized slanted location nameplate, icon picker and
 * action commands; right floating deck organizes identity, backgrounds, lore
 * and minor cast into modular bento tiles.
 */
export function PlaceEditor({
  entry,
  errors,
  showErrors,
  dirty,
  canRemove,
  saving,
  savingPlace,
  duplicating,
  exporting,
  onChange,
  onAddImage,
  onRemoveImage,
  onSave,
  onDuplicate,
  onExport,
  onRevert,
  onDiscard,
  onRemove,
}: PlaceEditorProps) {
  const [iconOpen, setIconOpen] = useState(false);
  const [previewSlot, setPreviewSlot] = useState<TimeOfDayId>('morning');

  useEffect(() => {
    setIconOpen(false);
  }, [entry.key]);

  const safeColor = normalizeHex(entry.color) ?? DEFAULT_PLACE_COLOR;
  const safeOnAccent =
    contrastRatio(safeColor, '#07111e') >= contrastRatio(safeColor, '#ffffff')
      ? '#07111e'
      : '#ffffff';

  const fieldError = (
    key: Exclude<keyof PlaceErrors, 'minorCharacterErrors'>,
  ): string | undefined => {
    const value = showErrors ? errors[key] : undefined;
    return typeof value === 'string' ? value : undefined;
  };

  const idError = fieldError('id');
  const nameError = fieldError('name');
  const backdropError = fieldError('backdrop');
  const colorError = fieldError('color');
  const iconError = fieldError('icon');
  const summaryError = fieldError('summary');
  const descriptionError = fieldError('description');
  const imagesError = fieldError('images');

  const savedFolderId = entry.savedId;
  const handleUpload = (event: ChangeEvent<HTMLInputElement>, time: TimeOfDayId) => {
    const files = event.target.files;
    if (files && files.length > 0) {
      onAddImage(time, files[0]!);
      setPreviewSlot(time);
    }
    event.target.value = '';
  };

  const minorList = entry.minorCharacters ?? [];
  const minorErrorMap = showErrors ? (errors.minorCharacterErrors ?? {}) : {};
  const minorError = showErrors ? errors.minorCharacters : undefined;
  const addMinorCharacter = () => {
    const taken = minorList.map((minor) => minor.id);
    onChange({
      minorCharacters: [...minorList, createMinorCharacter('', '', taken)],
    });
  };
  const patchMinorCharacter = (id: string, patch: Partial<MinorCharacter>) => {
    onChange({
      minorCharacters: minorList.map((minor) => (minor.id === id ? { ...minor, ...patch } : minor)),
    });
  };
  const removeMinorCharacter = (id: string) => {
    onChange({ minorCharacters: minorList.filter((minor) => minor.id !== id) });
  };

  const summaryRemaining = remainingChars(entry.summary, PLACE_LIMITS.summary);
  const summaryLow = isCountdownLow(entry.summary, PLACE_LIMITS.summary);
  const descriptionRemaining = remainingChars(entry.description, PLACE_LIMITS.description);
  const descriptionLow = isCountdownLow(entry.description, PLACE_LIMITS.description);

  const stageImage =
    entry.images.find((item) => item.time === previewSlot) ?? entry.images[0] ?? null;
  const activeSlot = stageImage?.time ?? previewSlot;
  const displayName = entry.name.trim() || 'New place';
  const locCode = (entry.id ?? '').trim() || (entry.savedId ?? 'NEW_PLACE');

  return (
    <div
      className={styles.studio}
      style={
        {
          '--place-accent': safeColor,
          '--place-on-accent': safeOnAccent,
        } as CSSProperties
      }
    >
      {/* Full-bleed atmospheric stage backdrop */}
      <div className={styles.studioBackdrop} aria-hidden="true">
        {stageImage?.pending ? (
          <img className={styles.studioBgImg} src={stageImage.pending.previewUrl} alt="" />
        ) : stageImage?.existing && savedFolderId ? (
          <PlaceBackgroundImage
            placeId={savedFolderId}
            file={stageImage.existing.file}
            alt=""
            className={styles.studioBgImg}
          />
        ) : null}
        <div className={styles.studioBeam} />
        <div className={styles.studioSlashAccent} />
        <div className={styles.studioWatermark}>{displayName}</div>
      </div>

      {/* LEFT COLUMN: Live Time-of-Day Location Stage */}
      <div className={styles.locationStage}>
        <div className={styles.stageSlots} aria-hidden="true">
          <span className={styles.stageSlotTitle}>TIME</span>
          {TIME_OF_DAY_IDS.map((time) => {
            const hasPhoto = entry.images.some((item) => item.time === time);
            const active = activeSlot === time;
            return (
              <button
                key={time}
                type="button"
                tabIndex={-1}
                className={`${styles.stageSlotBtn} ${active ? styles.stageSlotBtnOn : ''} ${
                  hasPhoto ? styles.stageSlotHasPhoto : ''
                }`}
                title={`Preview ${TIME_OF_DAY_LABELS[time]}`}
                onClick={() => setPreviewSlot(time)}
              >
                <span className={styles.unskew}>
                  <span className={styles.stageSlotDot} />
                  {TIME_SHORT[time]}
                </span>
              </button>
            );
          })}
        </div>

        <div className={styles.stagePreviewWrap} aria-hidden="true">
          {stageImage ? (
            <div key={`${entry.key}-${activeSlot}`} className={styles.stagePhotoFrame}>
              {stageImage.pending ? (
                <img className={styles.stagePhotoImg} src={stageImage.pending.previewUrl} alt="" />
              ) : stageImage.existing && savedFolderId ? (
                <PlaceBackgroundImage
                  placeId={savedFolderId}
                  file={stageImage.existing.file}
                  alt=""
                  className={styles.stagePhotoImg}
                />
              ) : null}
              <span className={styles.stagePhotoTag}>
                <span>{TIME_OF_DAY_LABELS[activeSlot]}</span>
              </span>
            </div>
          ) : (
            <div className={styles.stageEmptyCrest}>
              <div className={styles.crestDiamond}>
                <span>
                  <PlaceIcon icon={entry.icon} size={54} />
                </span>
              </div>
              <span className={styles.crestLabel}>
                {BACKDROP_LABELS[entry.backdrop].toUpperCase()} // NO PHOTO
              </span>
            </div>
          )}
        </div>

        {/* Lower-left dramatic slanted Location Nameplate + Quick Command Strip */}
        <header className={styles.stageOverlayCard}>
          <div className={styles.stageIdentityRow}>
            <button
              type="button"
              className={styles.iconPickerBtn}
              data-icon={entry.icon}
              style={{
                color: safeColor,
                borderColor: withAlpha(safeColor, 0.65),
                background: withAlpha(safeColor, 0.16),
              }}
              aria-label={`Change icon for ${entry.name.trim() || 'this place'}`}
              title="Choose place icon"
              disabled={saving}
              onClick={() => setIconOpen(true)}
            >
              <span className={styles.unskewIcon}>
                <PlaceIcon icon={entry.icon} size={24} />
              </span>
            </button>
            <div className={styles.stageTitleCopy}>
              <div className={styles.dossierKickerRow} aria-hidden="true">
                <span className={styles.dossierCode}>SECTOR // {locCode}</span>
                <span
                  className={`${styles.dossierStatus} ${
                    dirty ? styles.dossierStatusDirty : styles.dossierStatusSynced
                  }`}
                >
                  <span>
                    {entry.savedId === null ? 'NEW DRAFT' : dirty ? 'MODIFIED' : 'SYNCED'}
                  </span>
                </span>
              </div>
              <h2 className={styles.editorName}>{displayName}</h2>
            </div>
          </div>

          <div className={styles.dossierMeta} aria-hidden="true">
            <span className={`${styles.metaChip} ${styles.metaChipAccent}`}>
              TYPE // {BACKDROP_LABELS[entry.backdrop]}
            </span>
            <span className={styles.metaChip}>
              BACKGROUNDS {entry.images.length}/{TIME_OF_DAY_IDS.length}
            </span>
            <span className={styles.metaChip}>REGULARS {minorList.length}</span>
          </div>

          <div className={styles.editorActions}>
            <button
              type="button"
              className={styles.btnPrimary}
              onClick={onSave}
              disabled={saving || !dirty}
            >
              <span className={styles.unskew}>{savingPlace ? 'Saving…' : 'Save place'}</span>
            </button>
            <button
              type="button"
              className={styles.btnGhost}
              onClick={onDuplicate}
              disabled={saving || duplicating}
            >
              <span className={styles.unskew}>{duplicating ? 'Duplicating…' : 'Duplicate'}</span>
            </button>
            <button
              type="button"
              className={styles.btnGhost}
              onClick={onExport}
              disabled={!entry.savedId || dirty || saving || duplicating || exporting}
              title={
                !entry.savedId
                  ? 'Save the place first to export it'
                  : dirty
                    ? 'Save your changes first to export the latest version'
                    : 'Export this place as a .zip archive'
              }
            >
              <span className={styles.unskew}>
                {exporting ? 'Exporting…' : 'Export place .zip'}
              </span>
            </button>
            {entry.savedId === null ? (
              <button
                type="button"
                className={styles.btnGhost}
                onClick={onDiscard}
                disabled={saving}
              >
                <span className={styles.unskew}>Discard</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={onRevert}
                  disabled={saving || !dirty}
                >
                  <span className={styles.unskew}>Revert changes</span>
                </button>
                <button
                  type="button"
                  className={styles.btnGhostDanger}
                  onClick={onRemove}
                  disabled={!canRemove || saving}
                  title={
                    canRemove ? undefined : 'At least one place must remain in the city library'
                  }
                >
                  <span className={styles.unskew}>Remove place</span>
                </button>
              </>
            )}
          </div>
        </header>
      </div>

      {/* RIGHT COLUMN: Floating Kinetic Atlas Bento Deck */}
      <div className={styles.atlasDeck}>
        <div className={styles.editorBody}>
          {iconError && (
            <p className={styles.errorSummary} role="alert">
              {iconError}
            </p>
          )}

          {/* 01 // Location Identity */}
          <div className={styles.deckSection}>
            <div className={styles.panelBanner} aria-hidden="true">
              <span className={styles.panelBannerCode}>01 // LOCATION IDENTITY</span>
              <span className={styles.panelBannerLine} />
            </div>

            <div className={styles.form}>
              <div className={`${styles.field} ${styles.nameField}`}>
                <label htmlFor="place-name" className={styles.fieldLabel}>
                  Name
                  <span className={styles.req} aria-hidden="true">
                    {' '}
                    *
                  </span>
                </label>
                <input
                  id="place-name"
                  className={`${styles.input} ${nameError ? styles.invalid : ''}`}
                  type="text"
                  value={entry.name}
                  maxLength={PLACE_LIMITS.name}
                  placeholder="e.g. The Blue Door"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={nameError ? true : undefined}
                  aria-describedby={nameError ? 'place-name-error' : undefined}
                  onChange={(event) => onChange({ name: event.target.value })}
                />
                {nameError && (
                  <p id="place-name-error" className={styles.fieldError} role="alert">
                    {nameError}
                  </p>
                )}
              </div>

              <div className={styles.field}>
                <label htmlFor="place-id" className={styles.fieldLabel}>
                  ID
                </label>
                <input
                  id="place-id"
                  className={`${styles.input} ${idError ? styles.invalid : ''}`}
                  type="text"
                  value={entry.id ?? ''}
                  maxLength={48}
                  placeholder="auto from name"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={idError ? true : undefined}
                  aria-describedby={idError ? 'place-id-error' : undefined}
                  onChange={(event) => onChange({ id: event.target.value })}
                />
                {idError && (
                  <p id="place-id-error" className={styles.fieldError} role="alert">
                    {idError}
                  </p>
                )}
              </div>

              <div className={styles.field}>
                <label htmlFor="place-type" className={styles.fieldLabel}>
                  Location type
                </label>
                <div className={styles.selectWrap}>
                  <select
                    id="place-type"
                    className={`${styles.select} ${backdropError ? styles.invalid : ''}`}
                    value={entry.backdrop}
                    aria-invalid={backdropError ? true : undefined}
                    aria-describedby={backdropError ? 'place-type-error' : undefined}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (isBackdropPreset(value)) onChange({ backdrop: value });
                    }}
                  >
                    {BACKDROP_IDS.map((id) => (
                      <option key={id} value={id}>
                        {BACKDROP_LABELS[id]}
                      </option>
                    ))}
                  </select>
                  <span className={styles.selectChevron} aria-hidden="true">
                    ▾
                  </span>
                </div>
                {backdropError && (
                  <p id="place-type-error" className={styles.fieldError} role="alert">
                    {backdropError}
                  </p>
                )}
              </div>

              <div className={styles.field}>
                <ColorField
                  id="place-color"
                  label="Color"
                  value={safeColor}
                  onPreview={(hex) => onChange({ color: hex })}
                />
                {colorError && (
                  <p id="place-color-error" className={styles.fieldError} role="alert">
                    {colorError}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* 02 // Time-of-Day Backdrops */}
          <div className={styles.deckSection}>
            <div className={styles.panelBanner} aria-hidden="true">
              <span className={styles.panelBannerCode}>02 // TIME-OF-DAY BACKDROPS</span>
              <span className={styles.panelBannerLine} />
            </div>
            <div className={styles.field}>
              <div className={styles.fieldHead}>
                <span className={styles.fieldLabel}>Backgrounds</span>
              </div>
              <div className={styles.bgGrid} role="group" aria-label="Place backgrounds">
                {TIME_OF_DAY_IDS.map((time) => {
                  const label = TIME_OF_DAY_LABELS[time];
                  const image = entry.images.find((item) => item.time === time);
                  const isPreviewed = activeSlot === time;
                  return (
                    <div
                      key={time}
                      className={`${styles.bgCard} ${isPreviewed ? styles.bgCardActive : ''}`}
                      data-slot={time}
                      onMouseEnter={() => {
                        if (image) setPreviewSlot(time);
                      }}
                    >
                      <span className={styles.bgLabel}>{label}</span>
                      <div
                        className={styles.bgPreview}
                        onClick={() => {
                          if (image) setPreviewSlot(time);
                        }}
                      >
                        {image?.pending ? (
                          <img src={image.pending.previewUrl} alt={`${label} background preview`} />
                        ) : image?.existing && savedFolderId ? (
                          <PlaceBackgroundImage
                            placeId={savedFolderId}
                            file={image.existing.file}
                            alt={`${label} background`}
                          />
                        ) : (
                          <span className={styles.bgEmpty} aria-hidden="true">
                            —
                          </span>
                        )}
                      </div>
                      {image && (
                        <span
                          className={styles.bgFile}
                          title={image.pending ? image.pending.name : image.existing?.file}
                        >
                          {image.pending ? `${image.pending.name} · unsaved` : image.existing?.file}
                        </span>
                      )}
                      <div className={styles.bgActions}>
                        <label
                          className={styles.bgUploadBtn}
                          title={`Choose the ${label} background image`}
                        >
                          {image ? 'Replace' : 'Add'}
                          <input
                            type="file"
                            accept="image/*"
                            className={styles.fileInput}
                            aria-label={`${label} background image`}
                            onChange={(event) => handleUpload(event, time)}
                          />
                        </label>
                        {image && (
                          <button
                            type="button"
                            className={styles.bgRemoveBtn}
                            onClick={() => onRemoveImage(image.key)}
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {imagesError && (
                <p id="place-images-error" className={styles.fieldError} role="alert">
                  {imagesError}
                </p>
              )}
            </div>
          </div>

          {/* 03 // Lore & Regulars */}
          <div className={styles.deckSection}>
            <div className={styles.panelBanner} aria-hidden="true">
              <span className={styles.panelBannerCode}>03 // LORE &amp; REGULARS</span>
              <span className={styles.panelBannerLine} />
            </div>

            <div className={styles.loreBento}>
              <div className={styles.bentoTile}>
                <div className={styles.fieldHead}>
                  <label htmlFor="place-summary" className={styles.fieldLabel}>
                    Summary
                    <span className={styles.req} aria-hidden="true">
                      {' '}
                      *
                    </span>
                  </label>
                  <span
                    id="place-summary-count"
                    className={`${styles.countdown} ${summaryLow ? styles.countdownLow : ''}`}
                    data-low={summaryLow ? 'true' : 'false'}
                  >
                    {summaryRemaining} left
                  </span>
                </div>
                <textarea
                  id="place-summary"
                  className={`${styles.textarea} ${summaryError ? styles.invalid : ''}`}
                  rows={4}
                  value={entry.summary}
                  maxLength={PLACE_LIMITS.summary}
                  placeholder="A short gist for captions, lists and map hints…"
                  spellCheck={false}
                  aria-invalid={summaryError ? true : undefined}
                  aria-describedby={
                    [summaryError ? 'place-summary-error' : null, 'place-summary-count']
                      .filter(Boolean)
                      .join(' ') || undefined
                  }
                  onChange={(event) => onChange({ summary: event.target.value })}
                />
                {summaryError && (
                  <p id="place-summary-error" className={styles.fieldError} role="alert">
                    {summaryError}
                  </p>
                )}
              </div>

              <div className={styles.bentoTile}>
                <div className={styles.fieldHead}>
                  <label htmlFor="place-description" className={styles.fieldLabel}>
                    Description
                    <span className={styles.req} aria-hidden="true">
                      {' '}
                      *
                    </span>
                  </label>
                  <span
                    id="place-description-count"
                    className={`${styles.countdown} ${descriptionLow ? styles.countdownLow : ''}`}
                    data-low={descriptionLow ? 'true' : 'false'}
                  >
                    {descriptionRemaining} left
                  </span>
                </div>
                <textarea
                  id="place-description"
                  className={`${styles.textarea} ${styles.textareaTall} ${descriptionError ? styles.invalid : ''}`}
                  rows={6}
                  value={entry.description}
                  maxLength={PLACE_LIMITS.description}
                  placeholder="The fuller sense of the place for scene prompts and the place sheet…"
                  spellCheck={false}
                  aria-invalid={descriptionError ? true : undefined}
                  aria-describedby={
                    [descriptionError ? 'place-description-error' : null, 'place-description-count']
                      .filter(Boolean)
                      .join(' ') || undefined
                  }
                  onChange={(event) => onChange({ description: event.target.value })}
                />
                {descriptionError && (
                  <p id="place-description-error" className={styles.fieldError} role="alert">
                    {descriptionError}
                  </p>
                )}
              </div>
            </div>

            <div className={styles.minorWrap}>
              <div className={styles.fieldHead}>
                <span className={styles.fieldLabel}>Minor characters</span>
                <button type="button" className={styles.minorAddBtn} onClick={addMinorCharacter}>
                  <span className={styles.unskew}>+ Add minor character</span>
                </button>
              </div>
              {minorList.length === 0 ? (
                <p className={styles.minorEmpty}>No minor characters for this place yet.</p>
              ) : (
                <div className={styles.minorList} role="list" aria-label="Minor characters">
                  {minorList.map((minor, index) => {
                    const fieldErrors = minorErrorMap[minor.id] ?? {};
                    const minorNameError = fieldErrors.name;
                    const minorSummaryError = fieldErrors.summary;
                    const labelBase = minor.name.trim() || `Minor character ${index + 1}`;
                    const nameId = `place-minor-${minor.id}-name`;
                    const summaryId = `place-minor-${minor.id}-summary`;
                    return (
                      <div
                        key={minor.id}
                        className={styles.minorCard}
                        role="listitem"
                        aria-label={labelBase}
                      >
                        <div className={styles.minorCardHead}>
                          <span className={styles.minorCardTitle}>{labelBase}</span>
                          <button
                            type="button"
                            className={styles.minorRemoveBtn}
                            aria-label={`Remove minor character ${labelBase}`}
                            onClick={() => removeMinorCharacter(minor.id)}
                          >
                            Remove
                          </button>
                        </div>
                        <div className={styles.minorField}>
                          <label htmlFor={nameId} className={styles.minorLabel}>
                            Name
                          </label>
                          <input
                            id={nameId}
                            className={`${styles.input} ${minorNameError ? styles.invalid : ''}`}
                            type="text"
                            value={minor.name}
                            maxLength={MINOR_CHARACTER_NAME_MAX}
                            placeholder="e.g. Mira"
                            autoComplete="off"
                            spellCheck={false}
                            aria-label={`Minor character ${index + 1} name`}
                            aria-invalid={minorNameError ? true : undefined}
                            onChange={(event) =>
                              patchMinorCharacter(minor.id, { name: event.target.value })
                            }
                          />
                          {minorNameError && (
                            <p className={styles.fieldError} role="alert">
                              {minorNameError}
                            </p>
                          )}
                        </div>
                        <div className={styles.minorField}>
                          <div className={styles.minorSummaryHead}>
                            <label htmlFor={summaryId} className={styles.minorLabel}>
                              Summary
                            </label>
                            <span className={styles.minorCountdown}>
                              {Math.max(0, MINOR_CHARACTER_SUMMARY_MAX - minor.summary.length)} left
                            </span>
                          </div>
                          <textarea
                            id={summaryId}
                            className={`${styles.textarea} ${minorSummaryError ? styles.invalid : ''}`}
                            rows={2}
                            value={minor.summary}
                            maxLength={MINOR_CHARACTER_SUMMARY_MAX}
                            placeholder={MINOR_CHARACTER_SUMMARY_HINT}
                            spellCheck={false}
                            aria-label={`Minor character ${index + 1} summary`}
                            aria-invalid={minorSummaryError ? true : undefined}
                            onChange={(event) =>
                              patchMinorCharacter(minor.id, { summary: event.target.value })
                            }
                          />
                          {minorSummaryError && (
                            <p className={styles.fieldError} role="alert">
                              {minorSummaryError}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {minorError && (
                <p className={styles.fieldError} role="alert">
                  {minorError}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      {iconOpen && (
        <Modal
          labelledBy="place-icon-title"
          onClose={() => setIconOpen(false)}
          header={
            <div className={styles.dialogHeader}>
              <h2 id="place-icon-title" className={styles.dialogTitle}>
                Choose icon
              </h2>
            </div>
          }
          footer={
            <div className={styles.dialogFooter}>
              <button type="button" className={styles.btnGhost} onClick={() => setIconOpen(false)}>
                <span className={styles.unskew}>Close</span>
              </button>
            </div>
          }
        >
          <div className={styles.iconGrid} role="group" aria-label="Place icons">
            {PLACE_ICON_IDS.map((id) => (
              <button
                key={id}
                type="button"
                className={`${styles.iconOption} ${entry.icon === id ? styles.iconOptionOn : ''}`}
                aria-pressed={entry.icon === id}
                onClick={() => {
                  onChange({ icon: id });
                  setIconOpen(false);
                }}
              >
                <span
                  className={styles.iconOptionGlyph}
                  style={{
                    color: safeColor,
                    borderColor: withAlpha(safeColor, 0.5),
                    background: withAlpha(safeColor, 0.14),
                  }}
                  aria-hidden="true"
                >
                  <PlaceIcon icon={id} size={20} />
                </span>
                <span className={styles.iconOptionLabel}>{PLACE_ICON_LABELS[id]}</span>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
